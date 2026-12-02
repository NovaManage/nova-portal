/*
 * Permissions: a field can never be more than its area.
 *
 * Found right after going live: an administrator who was not given Collections had
 * every Collections area set to None, but the all-access template still put every
 * Collections field at Edit. The area rules kept the data hidden, but field-level
 * checks (permissions part 3) look at fields on their own, so this must hold first.
 *
 * Fields now: own setting, else the template's grant for that field, else the area;
 * and never above the area. All-access no longer reaches fields directly; they follow
 * their area, which all-access already sets to Edit. lib/permissions/resolve.ts does
 * the same for the screen.
 */
begin;

create or replace function private.perm_level_for(uid uuid, k text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  me record;
  cat record;
  lvl text;
  area_lvl text;
begin
  select id, active, perm_template into me from profiles where id = uid;
  if me.id is null or not me.active then return 'none'; end if;

  select kind, area_key into cat from perm_catalog where key = k;
  if not found then return 'none'; end if;     -- an unknown key grants nothing

  if cat.kind = 'field' then
    area_lvl := private.perm_level_for(uid, cat.area_key);
    select level into lvl from perm_overrides where profile_id = uid and perm_key = k;
    if lvl is null then
      select level into lvl from perm_template_grants where template_key = me.perm_template and perm_key = k;
    end if;
    if lvl is null then return area_lvl; end if;
    return case when private.perm_rank(lvl) <= private.perm_rank(area_lvl) then lvl else area_lvl end;
  end if;

  select level into lvl from perm_overrides where profile_id = uid and perm_key = k;
  if lvl is not null then return lvl; end if;

  if exists (select 1 from perm_templates t where t.key = me.perm_template and t.all_access) then
    return case when cat.kind = 'action' then 'allow' else 'edit' end;
  end if;

  select level into lvl from perm_template_grants where template_key = me.perm_template and perm_key = k;
  return coalesce(lvl, 'none');
end;
$$;

create or replace function private.perm_levels_for(uid uuid)
returns table (key text, level text, source text)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.active, p.perm_template, coalesce(t.all_access, false) as all_access
      from profiles p left join perm_templates t on t.key = p.perm_template
     where p.id = uid
  ), base as (
    select c.key, c.kind, c.area_key,
           o.level as own,
           case when c.kind <> 'field' and (select all_access from me)
                then case when c.kind = 'action' then 'allow' else 'edit' end
                else g.level end as tpl
      from perm_catalog c
      left join perm_overrides o on o.profile_id = uid and o.perm_key = c.key
      left join perm_template_grants g on g.template_key = (select perm_template from me) and g.perm_key = c.key
  ), areas as (
    select key, coalesce(own, tpl, 'none') as lvl from base where kind = 'area'
  )
  select b.key,
         case when not coalesce((select active from me), false) then 'none'
              when b.kind <> 'field' then coalesce(b.own, b.tpl, 'none')
              when coalesce(b.own, b.tpl) is null then a.lvl
              when private.perm_rank(coalesce(b.own, b.tpl)) <= private.perm_rank(a.lvl) then coalesce(b.own, b.tpl)
              else a.lvl end,
         case when b.own is not null then 'override' when b.tpl is not null then 'template'
              when b.kind = 'field' then 'area' else 'template' end
    from base b left join areas a on a.key = b.area_key and b.kind = 'field';
$$;

revoke execute on function private.perm_level_for(uuid, text), private.perm_levels_for(uuid) from public, anon, authenticated;

commit;
