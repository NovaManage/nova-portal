/*
  Each Rent Manager property's status, and properties that count under another (owner's spreadsheet,
  Dec 15 2026; portal consistency sweep B6, agreed with the Insurance session B1 and the parent session).

  1. properties.status, chosen per Rent Manager property on Administration › Properties:
       managed          Nova manages it (everything else, the default);
       insurance_only   Nova carries its insurance but doesn't manage it: left out of every module but Insurance;
       not_managed      No longer managed: left out of every module (Insurance still shows a property it insures,
                        by its own records).
     "Our own" (the company's own property or unit) stays where it is: module_exclusions with module 'all', set
     on Administration › Permissions, left out of every module but Insurance. "Not a property" stays
     rm_properties.is_property. The code asks one question for all of them: excludedFrom
     (lib/property-foundation.ts).
     properties.active keeps meaning "managed" for every page that still reads it: the trigger keeps the two in
     step whichever is written (the older switch writes active; the new choice writes status). An Insurance-made
     property (source 'insurance') starts insurance_only.
     A part has a status of its own too (a part kept only for the policies bound on it is insurance_only). Whatever
     is insurance only, or sits under one, is in no portfolio or group (owner: "Insurance-only properties follow the
     same rules as the others, just not part of the portfolios and groups"): a trigger refuses the membership, and
     becoming insurance only takes it, and everything under it, out of them.

  2. properties.counts_under_id: a Rent Manager property that counts as another Rent Manager property in the same
     location (30 Evergreen Basement under 30 Evergreen Avenue). Every record Rent Manager names by it is placed
     at the other: private.property_for_rm follows it, and so does the code (propertyForRm). Only a top-level
     Rent Manager property, never one in another location, never one that itself counts under a third.

  3. private.part_for_street(property, street): the database's partForStreet. The part of a Rent Manager property
     whose street address a unit's address is, or begins with (the longest wins), else the property itself.

  Apply on the test project, then the live project, after 2027-01-29-shared-insurance-properties.sql, and run
  check-security.sql after each.
*/
begin;

/* ------------------------------------------------------------------ 1. status */
alter table public.properties add column if not exists status text;
update public.properties set status = case when source = 'insurance' then 'insurance_only'
                                           when active is false then 'not_managed' else 'managed' end
 where status is null;
alter table public.properties alter column status set default 'managed';
alter table public.properties alter column status set not null;
alter table public.properties drop constraint if exists properties_status_kind;
alter table public.properties add constraint properties_status_kind check (status in ('managed', 'insurance_only', 'not_managed'));
comment on column public.properties.status is
  'managed | insurance_only (insured, not managed: only Insurance) | not_managed (No longer managed). Kept in step with active by trigger.';

create or replace function private.sync_property_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.source = 'insurance' and new.status = 'managed' then new.status := 'insurance_only'; end if;
    if new.active is false and new.status = 'managed' then new.status := 'not_managed'; end if;
  elsif new.status is distinct from old.status then
    null;  -- the status was chosen: active follows below
  elsif new.active is distinct from old.active then
    new.status := case when new.active then 'managed' else 'not_managed' end;
  end if;
  new.active := new.status = 'managed';
  return new;
end $$;
revoke all on function private.sync_property_status() from public, anon, authenticated;
drop trigger if exists properties_status on public.properties;
create trigger properties_status before insert or update of status, active on public.properties
  for each row execute function private.sync_property_status();

/* ------------------------------------------------------------------ 2. counts under */
alter table public.properties add column if not exists counts_under_id uuid references public.properties (id);
comment on column public.properties.counts_under_id is
  'A Rent Manager property that counts as another in the same location: its records are placed at that one (private.property_for_rm).';

create or replace function private.guard_counts_under() returns trigger
language plpgsql security definer set search_path = public as $$
declare t properties%rowtype;
begin
  if new.counts_under_id is null then return new; end if;
  if auth.uid() is not null and not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions says a property counts under another.';
  end if;
  select * into t from properties where id = new.counts_under_id;
  if new.parent_property_id is not null or new.rm_property_id is null then
    raise exception 'Only a Rent Manager property can count under another; a part already sits under its property.';
  end if;
  if t.id is null or t.parent_property_id is not null or t.rm_property_id is null then
    raise exception '% can count only under a Rent Manager property.', new.name;
  end if;
  if t.id = new.id then raise exception '% can''t count under itself.', new.name; end if;
  if t.rm_location_id is distinct from new.rm_location_id then
    raise exception '% is in another Rent Manager location from %: a property counts only under one in its own location.', new.name, t.name;
  end if;
  if t.counts_under_id is not null then
    raise exception '% itself counts under another property: pick that one.', t.name;
  end if;
  return new;
end $$;
revoke all on function private.guard_counts_under() from public, anon, authenticated;
drop trigger if exists properties_counts_under on public.properties;
create trigger properties_counts_under before insert or update of counts_under_id on public.properties
  for each row execute function private.guard_counts_under();

-- The one resolver for a Rent Manager record, as before (PropertyID, else short code, else a name no other
-- property in that location has), now following counts_under.
create or replace function private.property_for_rm(loc integer, rm_id integer, short text, nm text)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(p.counts_under_id, x.id)
    from (select coalesce(
      (select p.id from properties p where loc is not null and rm_id is not null
          and p.rm_location_id = loc and p.rm_property_id = rm_id),
      (select min(p.id::text)::uuid from rm_properties r
          join properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
         where loc is not null and nullif(trim(short), '') is not null
           and r.location_id = loc and upper(trim(r.short_name)) = upper(trim(short))
        having count(*) = 1),
      (select min(p.id::text)::uuid from rm_properties r
          join properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
         where loc is not null and private.name_key(nm) <> ''
           and r.location_id = loc and private.name_key(r.name) = private.name_key(nm)
        having count(*) = 1)) as id) x
    left join properties p on p.id = x.id;
$$;

/* ------------------------------------------------------------------ 2b. insurance only is in no portfolio or group */
-- Owner, Dec 15 2026: "Insurance-only properties follow the same rules as the others, just not part of the portfolios
-- and groups." A property or part that is insurance only, or sits under one (an Insurance-made property is too), is
-- never a member, and a filter by portfolio or group doesn't count it under its parent's membership either
-- (lib/property-foundation.ts gives it no groups).
create or replace function private.insurance_only_here(p uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare cur uuid := p; r record; hops int := 0;
begin
  loop
    select id, parent_property_id, status, source into r from properties where id = cur;
    if r.id is null then return false; end if;
    if r.status = 'insurance_only' or (r.parent_property_id is null and r.source = 'insurance') then return true; end if;
    exit when r.parent_property_id is null or hops > 12;
    cur := r.parent_property_id; hops := hops + 1;
  end loop;
  return false;
end $$;
revoke all on function private.insurance_only_here(uuid) from public, anon;
grant execute on function private.insurance_only_here(uuid) to authenticated, service_role;

create or replace function private.guard_group_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if private.insurance_only_here(new.property_id) then
    raise exception '% is insurance only, so it isn''t in any portfolio or group.', (select name from properties where id = new.property_id);
  end if;
  return new;
end $$;
revoke all on function private.guard_group_member() from public, anon, authenticated;
drop trigger if exists property_group_members_insurance_only on public.property_group_members;
create trigger property_group_members_insurance_only before insert or update of property_id on public.property_group_members
  for each row execute function private.guard_group_member();

-- A property or part that becomes insurance only leaves every portfolio and group, with everything under it, so the
-- rule holds whichever is written first (the owner's sheet sets statuses before it sets the groups' members).
create or replace function private.leave_groups_when_insurance_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'insurance_only' and old.status is distinct from 'insurance_only' then
    with recursive under(id) as (select new.id union all select p.id from properties p join under on p.parent_property_id = under.id)
    delete from property_group_members where property_id in (select id from under);
  end if;
  return null;
end $$;
revoke all on function private.leave_groups_when_insurance_only() from public, anon, authenticated;
drop trigger if exists properties_insurance_only_groups on public.properties;
create trigger properties_insurance_only_groups after update of status on public.properties
  for each row execute function private.leave_groups_when_insurance_only();

-- Today's memberships already breaking the rule (an Insurance-made property in a group) are taken out.
delete from public.property_group_members m where private.insurance_only_here(m.property_id);

/* ------------------------------------------------------------------ 3. a unit's part by its street */
-- A property that counts under another is placed in that one (and its parts), the way property_for_rm places
-- a new Rent Manager record: the basement's unit lands in the building's property.
-- The unit's street is worked out once, by name (unit_street): a bare "street" here would be property_streets.street,
-- which a SQL function prefers to its own argument, and every part would match itself.
create or replace function private.part_for_street(prop uuid, unit_street text) returns uuid
language sql stable security definer set search_path = public as $$
  with top as (select coalesce(p.counts_under_id, p.id) as id from properties p where p.id = private.top_property(prop)),
  unit as (select private.street_key(part_for_street.unit_street) as k),
  hit as (
    select s.property_id, length(s.street_key) as len from property_streets s, top, unit
     where s.top_property_id = top.id and s.street_key <> ''
       and (unit.k = s.street_key or unit.k like s.street_key || ' %'))
  select coalesce((select property_id from hit order by len desc, property_id limit 1), (select id from top));
$$;
revoke all on function private.part_for_street(uuid, text) from public, anon;
grant execute on function private.part_for_street(uuid, text) to authenticated, service_role;

/* ------------------------------------------------------------------ 4. loading the owner's lists */
-- Each finds its Rent Manager property by location and PropertyID; none makes a top-level property. Used by the
-- migration scripts/property-structure-sql.mts writes from the owner's sheet.
create or replace function private.structure_top(loc int, rm_property int) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare t uuid;
begin
  select id into t from properties where rm_location_id = loc and rm_property_id = rm_property and parent_property_id is null;
  if t is null then raise exception 'Rent Manager property % in location % is not in the portal.', rm_property, loc; end if;
  return t;
end $$;
revoke all on function private.structure_top(int, int) from public, anon, authenticated;

-- A Rent Manager property the sheet names that the portal doesn't have yet, because the morning read skips it (Rent
-- Manager calls it not a rental property, such as an insured lot with no units, or a basement kept as its own
-- property), is brought in from Rent Manager's own list, tied to it in its own location: it is a Rent Manager
-- property, never one typed by hand (parent, Dec 15 2026: Memphis, and 30 Evergreen Basement under #77).
create or replace function private.structure_bring_in(loc int, rm_property int, st text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid; r rm_properties%rowtype;
begin
  select id into t from properties where rm_location_id = loc and rm_property_id = rm_property and parent_property_id is null;
  if t is not null then return t; end if;
  select * into r from rm_properties where location_id = loc and property_id = rm_property and gone_at is null;
  if r.location_id is null then
    raise exception 'Rent Manager property % in location % is neither in the portal nor on Rent Manager''s list.', rm_property, loc;
  end if;
  update rm_properties set is_property = true where location_id = loc and property_id = rm_property;
  insert into properties (name, rm_location_id, rm_property_id, status)
  values (coalesce(nullif(btrim(r.name), ''), nullif(btrim(r.short_name), ''), format('Property %s', rm_property)), loc, rm_property, st)
  returning id into t;
  return t;
end $$;
revoke all on function private.structure_bring_in(int, int, text) from public, anon, authenticated;

-- Each loader looks the property up once, into a variable, before it updates: a function that may insert, called in
-- an UPDATE's WHERE, runs once per row scanned, and the row it inserts is never seen by that UPDATE.
create or replace function private.structure_status(loc int, rm_property int, st text) returns void
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if st not in ('managed', 'insurance_only', 'not_managed') then raise exception 'A status is managed, insurance_only or not_managed, not %.', st; end if;
  t := private.structure_bring_in(loc, rm_property, st);
  update properties set status = st where id = t;
end $$;
revoke all on function private.structure_status(int, int, text) from public, anon, authenticated;

-- The property that counts under another may be one Rent Manager doesn't call a rental (a basement): brought in.
-- The target must already be in the portal.
create or replace function private.structure_counts_under(loc int, rm_property int, target_rm int) returns void
language plpgsql security definer set search_path = public as $$
declare t uuid; target uuid;
begin
  target := private.structure_top(loc, target_rm);
  t := private.structure_bring_in(loc, rm_property, 'managed');
  update properties set counts_under_id = target where id = t;
end $$;
revoke all on function private.structure_counts_under(int, int, int) from public, anon, authenticated;

-- "Not a property" (All Locations, a test entry): Rent Manager's own mark, and switched off if it was added.
create or replace function private.structure_not_a_property(loc int, rm_property int) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rm_properties set is_property = false where location_id = loc and property_id = rm_property;
  if not found then raise exception 'Rent Manager property % in location % is not on Rent Manager''s list.', rm_property, loc; end if;
  update properties set status = 'not_managed' where rm_location_id = loc and rm_property_id = rm_property;
end $$;
revoke all on function private.structure_not_a_property(int, int) from public, anon, authenticated;

-- Every part under a Rent Manager property but the ones named (deepest first, so what points at a part moves up
-- through its parents to the nearest one kept). A part Insurance records point at is never deleted here: each part's
-- premium is its own posted line, so the owner decides (parent, Dec 15 2026: "needs a decision"). The whole
-- migration stops and names them, with their record counts, before anything is deleted.
create or replace function private.structure_only_parts(loc int, rm_property int, keep text[]) returns text
language plpgsql security definer set search_path = public as $$
declare t uuid := private.structure_top(loc, rm_property); going uuid[]; r record; blocked text := ''; x uuid;
begin
  with recursive tree(id, depth) as (
    select id, 1 from properties where parent_property_id = t
    union all select p.id, tree.depth + 1 from properties p join tree on p.parent_property_id = tree.id)
  select coalesce(array_agg(p.id order by tree.depth desc), '{}') into going from tree join properties p on p.id = tree.id
   where lower(p.name) <> all (select lower(btrim(k)) from unnest(coalesce(keep, '{}')) k);
  for r in select p.name,
      (select count(*) from policy_allocations x where x.property_id = p.id) a, (select count(*) from accrual_entries x where x.property_id = p.id) e,
      (select count(*) from claims x where x.property_id = p.id) c, (select count(*) from recommendations x where x.property_id = p.id) rc,
      (select count(*) from policy_notices x where x.property_id = p.id) n
    from properties p where p.id = any (going) loop
    if r.a + r.e + r.c + r.rc + r.n > 0 then
      blocked := blocked || format('%s (%s allocations, %s accruals, %s claims, %s recommendations, %s notices); ', r.name, r.a, r.e, r.c, r.rc, r.n);
    end if;
  end loop;
  if blocked <> '' then
    raise exception 'These parts of Rent Manager property % in location % have Insurance records and need the owner''s decision before they go: %',
      rm_property, loc, blocked;
  end if;
  foreach x in array going loop
    perform public.delete_property_part(x);
  end loop;
  return null;
end $$;
revoke all on function private.structure_only_parts(int, int, text[]) from public, anon, authenticated;

-- A part the sheet renames (its "was" column): the existing part of that name anywhere under the same Rent Manager
-- property takes the new name and keeps its id, so nothing pointing at it moves; private.structure_part then places
-- it where the sheet puts it. No part of the old name (already renamed, or never there) is not an error.
create or replace function private.structure_rename_part(loc int, rm_property int, was text, now text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid := private.structure_top(loc, rm_property); x uuid;
begin
  select p.id into x from properties p
   where p.parent_property_id is not null and lower(p.name) = lower(btrim(was)) and private.top_property(p.id) = t limit 1;
  if x is null then return null; end if;
  if exists (select 1 from properties where lower(name) = lower(btrim(now)) and id <> x) then
    raise exception 'Can''t rename "%" to "%": another property or part already has that name.', was, now;
  end if;
  update properties set name = btrim(now) where id = x;
  return x;
end $$;
revoke all on function private.structure_rename_part(int, int, text, text) from public, anon, authenticated;

-- A part's own status (parent, Dec 15 2026): a part kept only for the policies bound on it (it carries no streets, so
-- no unit lands in it) is insurance only, left out of every module but Insurance, like an insurance-only property.
create or replace function private.structure_part_status(loc int, rm_property int, part_name text, st text) returns void
language plpgsql security definer set search_path = public as $$
declare t uuid := private.structure_top(loc, rm_property); x uuid;
begin
  if st not in ('managed', 'insurance_only', 'not_managed') then raise exception 'A status is managed, insurance_only or not_managed, not %.', st; end if;
  select p.id into x from properties p where p.parent_property_id is not null and lower(p.name) = lower(btrim(part_name)) and private.top_property(p.id) = t;
  if x is null then raise exception 'No part "%" under Rent Manager property % in location %.', part_name, rm_property, loc; end if;
  update properties set status = st where id = x;
end $$;
revoke all on function private.structure_part_status(int, int, text, text) from public, anon, authenticated;

-- The company's own (module 'all'), for a whole property: left out of every module but Insurance.
create or replace function private.structure_own(loc int, rm_property int) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into module_exclusions (module, property_id, why) values ('all', private.structure_top(loc, rm_property), 'The company''s own (owner''s sheet).')
  on conflict (module, property_id) where rm_unit_id is null do nothing;
end $$;
revoke all on function private.structure_own(int, int) from public, anon, authenticated;

create or replace function private.structure_rename_group(was text, now text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from property_groups where lower(name) = lower(btrim(now))) then return; end if;
  update property_groups set name = btrim(now) where lower(name) = lower(btrim(was));
end $$;
revoke all on function private.structure_rename_group(text, text) from public, anon, authenticated;

create or replace function private.structure_remove_group(group_name text) returns void
language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  select id into g from property_groups where lower(name) = lower(btrim(group_name));
  if g is null then return; end if;
  if exists (select 1 from perm_scope where kind = 'group' and ref = g::text) then
    raise exception '% sets someone''s property limit: change that limit on Permissions first.', group_name;
  end if;
  delete from property_groups where id = g;
end $$;
revoke all on function private.structure_remove_group(text) from public, anon, authenticated;

/* ------------------------------------------------------------------ 5. placing again after a change */
-- Every unit into its part by street, then each table that places by unit (Collections cases and reviews,
-- Compliance move-outs) from the units, all rows, since units also move between parts that stay. Returns the
-- number of rows each moved. The Collections and move-out steps run only once their resolvers exist
-- (2027-01-26-collections-unit-parts.sql, the Collections session).
create or replace function private.structure_place_again() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int; out jsonb := '{}'::jsonb;
begin
  update leasing_units u set property_id = x.pid
    from (select id, private.part_for_street(property_id, street) as pid from leasing_units where property_id is not null) x
   where u.id = x.id and u.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('leasing_units', n);
  if to_regprocedure('private.collections_place(integer, text, text, integer, text)') is null then
    raise exception 'private.collections_place is not here yet: apply 2027-01-26-collections-unit-parts.sql first.';
  end if;
  update collections_cases c set property_id = x.pid
    from (select id, private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) as pid from collections_cases) x
   where c.id = x.id and c.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('collections_cases', n);
  update collections_reviews r set property_id = x.pid
    from (select id, private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) as pid from collections_reviews) x
   where r.id = x.id and r.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('collections_reviews', n);
  update compliance_move_outs m set property_id = x.pid
    from (select id, coalesce(private.part_for_rm_unit(location_id, rm_property_id, rm_unit_id, unit), property_id) as pid
            from compliance_move_outs where rm_property_id is not null) x
   where m.id = x.id and m.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('compliance_move_outs', n);
  return out;
end $$;
revoke all on function private.structure_place_again() from public, anon, authenticated;

commit;
