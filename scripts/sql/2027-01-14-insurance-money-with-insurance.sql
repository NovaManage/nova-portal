/*
 * Insurance: anyone with an Insurance page sees Money and accruals and a claim's Amounts (owner,
 * Dec 10 2026: "insurance access means money access"; claim amounts included the same day).
 *
 * Until now Money and accruals followed the Policies page and could be set to None on its own, so
 * someone with Renewals, Overview or Analytics but not Money (or Policies at None) saw every policy
 * without its premium. Now the part is at least View for anyone who holds View on any Insurance page,
 * whatever its own setting, its role's, or its page's. Edit is unchanged: it still follows Policies,
 * the role and the person's own setting, so changing money stays with the people given it.
 *
 * The rule lives on the catalog (perm_catalog.with_module, lib/permissions/pages.ts `withModule`) and in
 * the two places the database works out a level: the set-based list (private.perm_levels_new, and
 * perm_levels_as_active for a switched-off person's settings, now one body: private.perm_levels_core)
 * and the one-key path every row rule uses (private.perm_level_one, behind private.can and can_any).
 * lib/permissions/resolve.ts mirrors it. The property limit still applies after it (a limited
 * person's Insurance parts are View at most). The hidden-column machinery (private.hidden_columns, the
 * <table>_seen views) stays: it now hides Money and accruals and claim amounts only from someone with
 * no Insurance page, who can't read those tables anyway. A claim's Adjuster contact stays its own part.
 *
 * Applied once. The function bodies are the ones live before this file, plus the `with_module` step.
 */
begin;

alter table public.perm_catalog add column if not exists with_module boolean not null default false;
comment on column public.perm_catalog.with_module is
  'For a part: at least View for anyone who can see any page of its module (Money and accruals; owner, Dec 10 2026).';

-- Money and accruals, and a claim's Amounts (reserve, paid, deductible; owner, Dec 10 2026).
update public.perm_catalog
   set with_module = true
 where key in ('insurance.policies.money', 'insurance.claims.amounts');
do $$ begin
  if (select count(*) from public.perm_catalog where key in ('insurance.policies.money', 'insurance.claims.amounts') and with_module) <> 2 then
    raise exception 'insurance.policies.money or insurance.claims.amounts is not in perm_catalog.';
  end if;
end $$;

-- One body for both set-based lists (they differed only in whether a switched-off person counts as active).
create or replace function private.perm_levels_core(uid uuid, with_cap boolean, as_active boolean)
 returns table(key text, level text, source text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with me as (
    select p.id, case when as_active then true else coalesce(p.active, false) end as active, p.perm_template, coalesce(t.all_access, false) as all_access,
           case when with_cap then not private.scope_all_for(p.id) else false end as limited
      from profiles p left join perm_templates t on t.key = p.perm_template where p.id = uid
  ), who as (
    select coalesce((select active from me), false) as active, coalesce((select all_access from me), false) as all_access,
           coalesce((select limited from me), false) as limited, (select perm_template from me) as tpl
  ), c as (select * from perm_catalog where not derived),
  own as (select perm_key as k, level from perm_overrides where profile_id = uid),
  tpl as (select perm_key as k, level from perm_template_grants where template_key = (select tpl from who)),
  pay as (
    select coalesce((select level from own where k = 'sensitive.pay'),
                    case when (select all_access from who) then 'allow' end,
                    (select level from tpl where k = 'sensitive.pay'), 'none') as lvl,
           exists (select 1 from own where k = 'sensitive.pay') as is_own
  ), pg as (
    select c.key, c.module, coalesce(o.level, case when (select all_access from who) then 'edit' end, g.level, 'none') as lvl,
           case when o.level is not null then 'own' else 'role' end as src, c.limited_cap as cap
      from c left join own o on o.k = c.key left join tpl g on g.k = c.key where c.kind = 'page'
  ), seen_modules as (
    -- The modules this person sees any page of (for a with_module part).
    select distinct pg.module from pg where private.perm_rank(pg.lvl) >= 1
  ), pt as (
    select c.key, c.kind, c.needs, c.default_off, c.sensitive, c.limited_cap, c.with_module, c.module,
           pg.lvl as page_lvl, pg.cap as page_cap, o.level as own_l, g.level as tpl_l
      from c join pg on pg.key = c.area_key left join own o on o.k = c.key left join tpl g on g.k = c.key
     where c.kind in ('part', 'action')
  ), ptl as (
    select pt.*,
           case when pt.kind = 'action' then
                  case when private.perm_rank(pt.page_lvl) >= private.perm_rank(coalesce(pt.needs, 'view'))
                       then coalesce(pt.own_l, case when (select all_access from who) then 'allow' end, pt.tpl_l, 'none')
                       else 'none' end
                when pt.sensitive and (select lvl from pay) <> 'allow' then 'none'
                else private.perm_min(coalesce(pt.own_l, pt.tpl_l,
                       case when pt.default_off then case when (select all_access from who) then 'edit' else 'none' end
                            else pt.page_lvl end), pt.page_lvl) end as lvl0,
           case when pt.own_l is not null then 'own' when pt.tpl_l is not null then 'role'
                when pt.kind = 'part' and not pt.default_off then 'page' else 'role' end as src0
      from pt
  ), raw as (
    select c.key, 'sensitive'::text as kind, (select lvl from pay) as lvl,
           case when (select is_own from pay) then 'own' else 'role' end as src, null::text as cap
      from c where c.kind = 'sensitive'
    union all
    select pg.key, 'page', pg.lvl, pg.src, pg.cap from pg
    union all
    -- A with_module part is at least View for anyone who sees a page of its module (Money and accruals).
    select ptl.key, ptl.kind,
           case when ptl.kind = 'part' and ptl.with_module and private.perm_rank(ptl.lvl0) < 1
                     and ptl.module in (select module from seen_modules) then 'view' else ptl.lvl0 end,
           case when ptl.kind = 'part' and ptl.with_module and private.perm_rank(ptl.lvl0) < 1
                     and ptl.module in (select module from seen_modules) then 'module' else ptl.src0 end,
           coalesce(ptl.limited_cap, ptl.page_cap)
      from ptl
  ), capped as (
    select r.key,
           case when not (select active from who) then 'none'
                when (select limited from who) and r.cap is not null
                  then private.capped(r.lvl, r.cap, case when r.kind = 'action' then 'action' else r.kind end)
                else r.lvl end as lvl,
           case when (select active from who) and (select limited from who) and r.cap is not null
                     and private.capped(r.lvl, r.cap, case when r.kind = 'action' then 'action' else r.kind end) <> r.lvl
                then 'property_limit' else r.src end as src
      from raw r
  )
  select capped.key, capped.lvl, capped.src from capped
  union all
  select d.key,
         case when (select limited from who) and d.cap is not null
              then private.capped(d.lvl, d.cap, d.kind) else d.lvl end,
         'derived'
    from (
      select l.key, l.kind, l.limited_cap as cap,
             case when l.source is null then 'none'
                  when l.kind = 'action' and l.need is not null
                    then case when private.perm_rank(s.lvl) >= private.perm_rank(l.need) then 'allow' else 'none' end
                  -- Only payroll's sensitive fields are Pay and rates (owner, answer 10).
                  when l.sensitive and l.kind = 'field' and l.key like 'payroll.%'
                       and coalesce((select lvl from capped where capped.key = 'sensitive.pay'), 'none') <> 'allow' then 'none'
                  else coalesce(s.lvl, 'none') end as lvl
        from perm_catalog l left join capped s on s.key = l.source
       where l.derived) d;
$function$;

revoke all on function private.perm_levels_core(uuid, boolean, boolean) from public, anon, authenticated;

create or replace function private.perm_levels_new(uid uuid, with_cap boolean)
 returns table(key text, level text, source text)
 language sql stable security definer set search_path to 'public'
as $function$
  select * from private.perm_levels_core(uid, with_cap, false);
$function$;

create or replace function private.perm_levels_as_active(uid uuid, with_cap boolean)
 returns table(key text, level text, source text)
 language sql stable security definer set search_path to 'public'
as $function$
  select * from private.perm_levels_core(uid, with_cap, true);
$function$;

-- The one-key path (private.can, can_any): the same with_module step, before the property cap.
create or replace function private.perm_level_one(uid uuid, k text, with_cap boolean)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  me record; c record; pg record; lvl text; own_l text; tpl_l text; page_l text; cap text; src text; pay text;
begin
  select p.active, p.perm_template, coalesce(t.all_access, false) as all_access into me
    from profiles p left join perm_templates t on t.key = p.perm_template where p.id = uid;
  if not found or not coalesce(me.active, false) then return 'none'; end if;
  select * into c from perm_catalog where key = k;
  if not found then return 'none'; end if;

  if c.derived then
    if c.source is null then return 'none'; end if;
    src := private.perm_level_one(uid, c.source, with_cap);
    if c.kind = 'action' and c.need is not null then
      lvl := case when private.perm_rank(src) >= private.perm_rank(c.need) then 'allow' else 'none' end;
    elsif c.sensitive and c.kind = 'field' and c.key like 'payroll.%'
          and private.perm_level_one(uid, 'sensitive.pay', with_cap) <> 'allow' then
      lvl := 'none';
    else
      lvl := src;
    end if;
    if with_cap and c.limited_cap is not null and not private.scope_all_for(uid) then
      lvl := private.capped(lvl, c.limited_cap, c.kind);
    end if;
    return lvl;
  end if;

  select level into own_l from perm_overrides where profile_id = uid and perm_key = k;
  select level into tpl_l from perm_template_grants where template_key = me.perm_template and perm_key = k;

  if c.kind = 'sensitive' then
    return coalesce(own_l, case when me.all_access then 'allow' end, tpl_l, 'none');
  end if;

  if c.kind = 'page' then
    lvl := coalesce(own_l, case when me.all_access then 'edit' end, tpl_l, 'none');
    cap := c.limited_cap;
  else
    -- parts and actions: their page's level before any cap, then their own cap or the page's
    page_l := private.perm_level_one(uid, c.area_key, false);
    select limited_cap into cap from perm_catalog where key = c.area_key;
    cap := coalesce(c.limited_cap, cap);
    if c.kind = 'action' then
      lvl := case when private.perm_rank(page_l) >= private.perm_rank(coalesce(c.needs, 'view'))
                  then coalesce(own_l, case when me.all_access then 'allow' end, tpl_l, 'none') else 'none' end;
    else
      if c.sensitive then pay := private.perm_level_one(uid, 'sensitive.pay', false); end if;
      if c.sensitive and pay <> 'allow' then
        lvl := 'none';
      else
        lvl := private.perm_min(coalesce(own_l, tpl_l,
                 case when c.default_off then case when me.all_access then 'edit' else 'none' end else page_l end), page_l);
      end if;
      -- Seen with its module (Money and accruals): at least View with any page of the module.
      if c.with_module and private.perm_rank(lvl) < 1
         and exists (select 1 from perm_catalog m where m.kind = 'page' and not m.derived and m.module = c.module
                       and private.perm_rank(private.perm_level_one(uid, m.key, false)) >= 1) then
        lvl := 'view';
      end if;
    end if;
  end if;
  if with_cap and cap is not null and not private.scope_all_for(uid) then
    lvl := private.capped(lvl, cap, case when c.kind = 'action' then 'action' else c.kind end);
  end if;
  return lvl;
end;
$function$;

commit;
