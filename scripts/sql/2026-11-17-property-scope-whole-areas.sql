/*
 * Permissions, part 4 (property scope), step 3b: what a limit does to areas that are not
 * about one property.
 *
 * Owner's rule: a record that covers several properties shows a limited person only their
 * part. Two kinds of area can't do that yet, and get a cap for anyone limited to certain
 * properties (perm_catalog.limited_cap):
 *
 *   'none' - areas made only of records that cover every property at once, which the
 *            portal can't yet cut down: every Payroll area (a run, its bills, its people and
 *            setup cover all properties), Insurance policies and renewals (a policy's
 *            premium, taxes, schedule and quotes are for every property it covers, shown
 *            whole on ~20 pages), Insurance reports, Collections performance (the
 *            dashboard) and Compliance technicians (a ranking across every property).
 *            Closed entirely.
 *   'view' - settings that apply to every property: Insurance lists & settings (carriers,
 *            and property groups, whose membership decides other people's limits),
 *            Properties & entities, Collections setup and Compliance setup. A limited
 *            person's own work reads them (the quit-day rules, the letter's signer, the
 *            property list itself), so they stay readable, but nobody limited may change
 *            them for everyone. Edit becomes View; the area's actions are not allowed.
 *
 * This is done where every check already looks, the person's permission level: pages, the
 * menu, every action and every database rule then agree. Unlimited people are unaffected.
 * An area loses its cap once it can show a limited person only their part (a new dated
 * file).
 *
 * Someone who manages permissions is never limited (they set everyone's limits and the
 * property list): scope_all_for says so for them whatever perm_scope holds, so no route to
 * Permissions (a template, an override) can leave a limited person able to lift their own.
 */
begin;

alter table public.perm_catalog add column if not exists limited_cap text
  check (limited_cap in ('none', 'view'));
update public.perm_catalog set limited_cap = 'none'
 where kind = 'area' and (key like 'payroll.%' or key in ('insurance.policies', 'insurance.renewals', 'insurance.reports',
                                                         'collections.performance', 'compliance.technicians'));
update public.perm_catalog set limited_cap = 'view'
 where kind = 'area' and key in ('insurance.lists', 'admin.properties', 'collections.settings', 'compliance.settings');

-- The cap on this key's area for a limited person: 'none', 'view' or null.
create or replace function private.limited_cap(k text)
returns text language sql stable security definer set search_path = public as $$
  select a.limited_cap from perm_catalog c join perm_catalog a on a.key = coalesce(c.area_key, c.key) where c.key = k;
$$;

-- The levels as worked out so far are kept under new names; the old names add the cap.
do $$
begin
  if not exists (select 1 from pg_proc where proname = 'perm_level_raw' and pronamespace = 'private'::regnamespace) then
    alter function private.perm_level_for(uuid, text) rename to perm_level_raw;
  end if;
  if not exists (select 1 from pg_proc where proname = 'perm_levels_raw' and pronamespace = 'private'::regnamespace) then
    alter function private.perm_levels_for(uuid) rename to perm_levels_raw;
  end if;
end $$;

-- Unlimited when nothing limits them, or when they manage permissions. Read from the raw
-- level: the capped one asks this function, and must not ask itself.
create or replace function private.scope_all_for(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from perm_scope where profile_id = uid)
      or private.perm_level_raw(uid, 'admin.permissions') = 'edit';
$$;

-- One level after the cap: 'none' closes; 'view' caps an area or field at View and refuses its actions.
create or replace function private.capped(lvl text, cap text, kind text)
returns text language sql immutable as $$
  select case when cap is null then lvl
              when cap = 'none' or kind = 'action' then 'none'
              when lvl = 'edit' then 'view'
              else lvl end;
$$;

create or replace function private.perm_level_for(uid uuid, k text)
returns text language sql stable security definer set search_path = public as $$
  select case when private.limited_cap(k) is null or private.scope_all_for(uid) then private.perm_level_raw(uid, k)
              else private.capped(private.perm_level_raw(uid, k), private.limited_cap(k),
                                  (select kind from perm_catalog where key = k)) end;
$$;

create or replace function private.perm_levels_for(uid uuid)
returns table (key text, level text, source text)
language sql stable security definer set search_path = public as $$
  with limited as (select not private.scope_all_for(uid) as yes)
  select r.key,
         case when (select yes from limited) and a.limited_cap is not null
              then private.capped(r.level, a.limited_cap, c.kind) else r.level end,
         case when (select yes from limited) and a.limited_cap is not null
                   and private.capped(r.level, a.limited_cap, c.kind) <> r.level
              then 'property_limit' else r.source end
    from private.perm_levels_raw(uid) r
    join perm_catalog c on c.key = r.key
    left join perm_catalog a on a.key = coalesce(c.area_key, c.key);
$$;

-- As before: answering for any person, these are called only by the portal's own functions.
do $$
declare f text;
begin
  foreach f in array array['private.perm_level_raw(uuid, text)', 'private.perm_levels_raw(uuid)',
    'private.perm_level_for(uuid, text)', 'private.perm_levels_for(uuid)', 'private.scope_all_for(uuid)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['private.limited_cap(text)', 'private.capped(text, text, text)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
