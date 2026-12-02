/*
 * Permissions, part 4 (property scope), step 2: who may see which properties.
 *
 * Owner's rules (Nov 2026):
 *   - Everyone sees every property unless limited. A person with no rows here is not limited.
 *   - A person can be limited to any mix of properties, property groups (portfolios and
 *     locations as Insurance keeps them) and Rent Manager locations; they then see the
 *     union of them.
 *   - Every module, and every future one, follows the limit. A record that covers several
 *     properties shows only the person's part (the modules' job, step 3).
 *
 * How a record's property is known (step 1, property_links):
 *   - A portal property: directly. Picking a property also gives the properties under it.
 *   - A Rent Manager record: its location, plus the property's code or name, through a
 *     CONFIRMED link. A Rent Manager location in the limit covers every record there, linked
 *     or not. Locations are separate databases: a code is only ever matched inside its own
 *     location.
 *   - AppWork and Payroll records: through a confirmed link.
 * Anything that can't be tied to an allowed property is hidden from a limited person.
 *
 * The functions return sets so a policy can ask once per query, not once per row.
 */
begin;

create table if not exists public.perm_scope (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('property', 'group', 'rm_location')),
  ref        text not null,
  set_by     uuid references auth.users(id),
  set_at     timestamptz not null default now(),
  primary key (profile_id, kind, ref),
  constraint perm_scope_ref_shape check (
    (kind in ('property', 'group') and ref ~ '^[0-9a-f-]{36}$') or (kind = 'rm_location' and ref ~ '^[0-9]+$'))
);

alter table public.perm_scope enable row level security;
revoke all on public.perm_scope from public, anon;
grant select on public.perm_scope to authenticated;
-- Read by people who manage permissions, and by each person for their own limit.
-- Nobody writes it directly (no write grant): only apply_access_changes changes a limit,
-- after checking the person manages permissions, and records the change in perm_audit.
drop policy if exists perm_scope_read on public.perm_scope;
create policy perm_scope_read on public.perm_scope for select to authenticated
  using (profile_id = (select auth.uid()) or (select private.is_perm_admin()));

/* ---------------------------------------------------------------- resolving a limit */

-- No rows: not limited.
create or replace function private.scope_all_for(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from perm_scope where profile_id = uid);
$$;

-- Every portal property the person may see: the ones picked, the members of each group
-- picked, the properties confirmed-linked to a Rent Manager property in a location picked,
-- and everything under any of those.
create or replace function private.scoped_property_ids_for(uid uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  with recursive picked as (
    select ref::uuid as id from perm_scope where profile_id = uid and kind = 'property'
    union
    select m.property_id from perm_scope s join property_group_members m on m.group_id = s.ref::uuid
     where s.profile_id = uid and s.kind = 'group'
    union
    select l.property_id from perm_scope s join property_links l
        on l.system = 'rent_manager' and l.location_id = s.ref::int and l.status = 'confirmed'
     where s.profile_id = uid and s.kind = 'rm_location'
  ), under as (
    select id from picked where id is not null
    union
    select p.id from properties p join under u on p.parent_property_id = u.id
  )
  select id from under;
$$;

create or replace function private.scoped_rm_locations_for(uid uuid)
returns setof integer language sql stable security definer set search_path = public as $$
  select ref::int from perm_scope where profile_id = uid and kind = 'rm_location';
$$;

-- Rent Manager properties the person may see, as (location, CODE) and (location, NAME) in
-- capitals, kept apart: Collections stores the code, Compliance's move-outs the name, and one
-- property's code must never match another's name in the same location.
create or replace function private.scoped_rm_codes_for(uid uuid)
returns table (location_id integer, key text) language sql stable security definer set search_path = public as $$
  select l.location_id, upper(l.ext_code) from property_links l
   where l.system = 'rent_manager' and l.status = 'confirmed' and l.ext_code is not null
     and l.property_id in (select private.scoped_property_ids_for(uid));
$$;
create or replace function private.scoped_rm_names_for(uid uuid)
returns table (location_id integer, key text) language sql stable security definer set search_path = public as $$
  select l.location_id, upper(l.ext_name) from property_links l
   where l.system = 'rent_manager' and l.status = 'confirmed'
     and l.property_id in (select private.scoped_property_ids_for(uid));
$$;

create or replace function private.scoped_appwork_ids_for(uid uuid)
returns setof bigint language sql stable security definer set search_path = public as $$
  select l.ext_id::bigint from property_links l
   where l.system = 'appwork' and l.status = 'confirmed' and l.ext_id ~ '^[0-9]+$'
     and l.property_id in (select private.scoped_property_ids_for(uid));
$$;

create or replace function private.scoped_payroll_shorts_for(uid uuid)
returns setof text language sql stable security definer set search_path = public as $$
  select upper(l.ext_id) from property_links l
   where l.system = 'payroll' and l.status = 'confirmed'
     and l.property_id in (select private.scoped_property_ids_for(uid));
$$;

-- The signed-in person's, for policies.
create or replace function private.scope_all() returns boolean language sql stable security definer
  set search_path = public as $$ select private.scope_all_for(auth.uid()); $$;
create or replace function private.scoped_property_ids() returns setof uuid language sql stable security definer
  set search_path = public as $$ select private.scoped_property_ids_for(auth.uid()); $$;
create or replace function private.scoped_rm_locations() returns setof integer language sql stable security definer
  set search_path = public as $$ select private.scoped_rm_locations_for(auth.uid()); $$;
create or replace function private.scoped_rm_codes() returns table (location_id integer, key text) language sql stable
  security definer set search_path = public as $$ select * from private.scoped_rm_codes_for(auth.uid()); $$;
create or replace function private.scoped_rm_names() returns table (location_id integer, key text) language sql stable
  security definer set search_path = public as $$ select * from private.scoped_rm_names_for(auth.uid()); $$;
create or replace function private.scoped_appwork_ids() returns setof bigint language sql stable security definer
  set search_path = public as $$ select private.scoped_appwork_ids_for(auth.uid()); $$;
create or replace function private.scoped_payroll_shorts() returns setof text language sql stable security definer
  set search_path = public as $$ select private.scoped_payroll_shorts_for(auth.uid()); $$;

/* One-row checks, for a policy on a table that holds one property per row. Each asks the
   unlimited case first, so for everyone not limited it is a single cheap lookup. */
create or replace function private.property_ok(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or pid in (select private.scoped_property_ids());
$$;
-- A Rent Manager record by the property's code (Collections) or its name (Compliance's move-outs).
create or replace function private.rm_code_ok(loc integer, code text)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all()
      or loc in (select private.scoped_rm_locations())
      or (loc, upper(code)) in (select location_id, key from private.scoped_rm_codes());
$$;
create or replace function private.rm_name_ok(loc integer, name text)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all()
      or loc in (select private.scoped_rm_locations())
      or (loc, upper(name)) in (select location_id, key from private.scoped_rm_names());
$$;
create or replace function private.appwork_ok(aw bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or aw in (select private.scoped_appwork_ids());
$$;
create or replace function private.payroll_ok(short text)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or upper(short) in (select private.scoped_payroll_shorts());
$$;

-- For server code that reads with the service client and must apply the same limit:
-- everything the signed-in person's limit resolves to, in one call.
create or replace function public.my_property_scope()
returns jsonb language sql stable security definer set search_path = public as $$
  select case when private.scope_all() then jsonb_build_object('all', true)
  else jsonb_build_object(
    'all', false,
    'property_ids', coalesce((select jsonb_agg(x) from private.scoped_property_ids() x), '[]'::jsonb),
    'rm_locations', coalesce((select jsonb_agg(x) from private.scoped_rm_locations() x), '[]'::jsonb),
    'rm_codes', coalesce((select jsonb_agg(jsonb_build_array(location_id, key)) from private.scoped_rm_codes()), '[]'::jsonb),
    'rm_names', coalesce((select jsonb_agg(jsonb_build_array(location_id, key)) from private.scoped_rm_names()), '[]'::jsonb),
    'appwork_ids', coalesce((select jsonb_agg(x) from private.scoped_appwork_ids() x), '[]'::jsonb),
    'payroll_shorts', coalesce((select jsonb_agg(x) from private.scoped_payroll_shorts() x), '[]'::jsonb))
  end;
$$;

/* ---------------------------------------------------------------- changing a limit */

/*
 * The People & permissions draft, applied whole: template, own settings and the property
 * limit in one transaction, so a refusal anywhere undoes all of it.
 * p_scope: null leaves the limit as it is; [] removes it (all properties);
 * [{"kind":"group","ref":"<uuid>"}, ...] replaces it.
 */
-- Whether a person manages permissions, for the rule below (says only yes or no).
create or replace function private.manages_permissions(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.perm_level_for(uid, 'admin.permissions') = 'edit';
$$;
revoke execute on function private.manages_permissions(uuid) from public, anon;
grant execute on function private.manages_permissions(uuid) to authenticated;

create or replace function public.apply_access_changes(p_profile uuid, p_template text, p_changes jsonb,
  p_scope jsonb default null, p_note text default null)
returns int language plpgsql security invoker set search_path = public as $$
declare
  me uuid := auth.uid();
  n int;
  before_scope text;
  after_scope text;
  item jsonb;
begin
  n := public.apply_permission_changes(p_profile, p_template, p_changes, p_note);
  -- Someone who manages permissions sees every property (they set everyone's limits and the
  -- property list), so they can't be limited, and a limited person can't be made one.
  if private.manages_permissions(p_profile)
     and ((p_scope is not null and jsonb_typeof(p_scope) = 'array' and jsonb_array_length(p_scope) > 0)
          or (p_scope is null and exists (select 1 from perm_scope where profile_id = p_profile))) then
    raise exception 'Someone who manages permissions sees every property. Leave them on All properties, or take Permissions away first.';
  end if;
  if p_scope is null then return n; end if;
  if jsonb_typeof(p_scope) <> 'array' then raise exception 'The property limit was not understood.'; end if;

  select string_agg(kind || ':' || ref, ',' order by kind, ref) into before_scope
    from perm_scope where profile_id = p_profile;

  for item in select * from jsonb_array_elements(p_scope) loop
    if item->>'kind' = 'property' and not exists (select 1 from properties where id::text = item->>'ref') then
      raise exception 'A property in the limit is not on the list.';
    elsif item->>'kind' = 'group' and not exists (select 1 from property_groups where id::text = item->>'ref') then
      raise exception 'A group in the limit is not on the list.';
    elsif item->>'kind' not in ('property', 'group', 'rm_location') then
      raise exception 'The property limit was not understood.';
    end if;
  end loop;

  select string_agg(k || ':' || r, ',' order by k, r) into after_scope
    from (select distinct e->>'kind' k, e->>'ref' r from jsonb_array_elements(p_scope) e) x;

  if before_scope is not distinct from after_scope then return n; end if;

  -- Security definer helper does the write after the same check, so nobody can write
  -- perm_scope directly (authenticated holds no write grant on it).
  perform private.replace_scope(p_profile, p_scope);
  insert into perm_audit (actor, profile_id, what, perm_key, before, after, note)
  values (me, p_profile, 'scope', 'properties', coalesce(before_scope, 'all'), coalesce(after_scope, 'all'), p_note);
  return n + 1;
end;
$$;
revoke execute on function public.apply_access_changes(uuid, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.apply_access_changes(uuid, text, jsonb, jsonb, text) to authenticated;

create or replace function private.replace_scope(p_profile uuid, p_scope jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions can change access.';
  end if;
  delete from perm_scope where profile_id = p_profile;
  insert into perm_scope (profile_id, kind, ref, set_by)
  select distinct p_profile, e->>'kind', e->>'ref', auth.uid() from jsonb_array_elements(p_scope) e;
end;
$$;
revoke execute on function private.replace_scope(uuid, jsonb) from public, anon;
grant execute on function private.replace_scope(uuid, jsonb) to authenticated;

-- Functions are callable by everyone unless revoked: only signed-in people may call these.
do $$
declare f text;
begin
  -- The _for(uid) forms answer for anyone, so nobody calls them directly: only the
  -- signed-in person's own forms below (which run as their owner) use them.
  foreach f in array array[
    'private.scope_all_for(uuid)', 'private.scoped_property_ids_for(uuid)', 'private.scoped_rm_locations_for(uuid)',
    'private.scoped_rm_codes_for(uuid)', 'private.scoped_rm_names_for(uuid)', 'private.scoped_appwork_ids_for(uuid)', 'private.scoped_payroll_shorts_for(uuid)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'private.scope_all()', 'private.scoped_property_ids()', 'private.scoped_rm_locations()', 'private.scoped_rm_codes()', 'private.scoped_rm_names()',
    'private.scoped_appwork_ids()', 'private.scoped_payroll_shorts()', 'private.property_ok(uuid)',
    'private.rm_code_ok(integer, text)', 'private.rm_name_ok(integer, text)', 'private.appwork_ok(bigint)', 'private.payroll_ok(text)',
    'public.my_property_scope()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
