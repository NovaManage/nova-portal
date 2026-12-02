/*
 * Permissions: pages and parts, step 2. One key at a time, fast.
 *
 * private.perm_levels_new (2026-11-25-permissions-pages.sql) works out every key a person holds in
 * one query (~20 ms). That is right for the screen and my_permissions, but every row level security
 * rule asks one key (private.can), and a page runs many queries. private.perm_level_one works out a
 * single key by the same rules, looking up only what that key needs. The answer must be the same as
 * perm_levels_new for every person and key; the check at the end of this file proves it, and
 * scripts/sql/test-permissions-access.sql checks it again.
 */
begin;

-- Step 2 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 1) then
    raise exception 'Apply the pages-and-parts migrations in order: step 1 (2026-11-25-permissions-pages.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 2) then
    raise exception 'Step 2 (2026-11-25-permissions-one-key.sql) is already applied.';
  end if;
end $$;

create or replace function private.perm_level_one(uid uuid, k text, with_cap boolean)
returns text language plpgsql stable security definer set search_path = public as $$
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
    end if;
  end if;
  if with_cap and cap is not null and not private.scope_all_for(uid) then
    lvl := private.capped(lvl, cap, case when c.kind = 'action' then 'action' else c.kind end);
  end if;
  return lvl;
end;
$$;

create or replace function private.perm_level_raw(uid uuid, k text)
returns text language sql stable security definer set search_path = public as $$
  select private.perm_level_one(uid, k, false);
$$;
create or replace function private.perm_level_for(uid uuid, k text)
returns text language sql stable security definer set search_path = public as $$
  select private.perm_level_one(uid, k, true);
$$;
revoke execute on function private.perm_level_one(uuid, text, boolean) from public, anon, authenticated;

-- The proof: one key at a time says exactly what the whole set says, for everyone and every key.
do $$
declare bad text;
begin
  select string_agg(p.email || ' ' || l.key || ' ' || l.level || '≠' || private.perm_level_one(p.id, l.key, w), '; ') into bad
    from public.profiles p cross join (values (true), (false)) as v(w)
    cross join lateral private.perm_levels_new(p.id, v.w) l
   where l.level <> private.perm_level_one(p.id, l.key, v.w);
  if bad is not null then raise exception 'One key at a time disagrees with the whole set: %', left(bad, 3000); end if;
end $$;

insert into private.perm_migrations (step, name) values (2, '2026-11-25-permissions-one-key.sql');

commit;
