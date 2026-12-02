/*
 * Rent Manager is the source of every property in the portal (owner, Nov 2026).
 *
 *   - Every property in the portal ties to one Rent Manager property (its location and
 *     PropertyID; Rent Manager locations are separate databases, so the pair names it).
 *   - A part of one (a condo section, a building, Willard Square under Carriage-Regency, 426
 *     West Main under West Main Street) stays in the portal under its Rent Manager property
 *     and ties back through it. Parts are the only properties added in the portal by hand.
 *   - Its name is Rent Manager's, kept in step: a rename in Rent Manager reaches the portal.
 *   - A property added in Rent Manager appears in the portal by itself (read every morning,
 *     and whenever someone reads the list again). Rent Manager entries that aren't real
 *     buildings (All Locations, a test property...) are marked once and stay out.
 *   - Future modules: anything that names a property names a portal property (and so a Rent
 *     Manager one) or a Rent Manager location and property directly. check-security.sql
 *     rule 9 holds the portal to it.
 *
 * rm_properties mirrors Rent Manager; it is written only by the portal's own read of Rent
 * Manager (the service client), apart from marking an entry "not a real property".
 *
 * Until every property already in the portal has been tied to its Rent Manager property
 * (Administration > Properties), new Rent Manager properties wait on that page instead of
 * being added, so a property already here is never added a second time.
 *
 * This replaces the Rent Manager half of property_links (2026-11-17-property-links.sql):
 * the tie now lives on the property itself. AppWork and Payroll keep their links.
 */
begin;

/* ---------------------------------------------------------------- Rent Manager's list */

create table if not exists public.rm_properties (
  location_id   integer not null,
  property_id   integer not null,
  location_name text,
  short_name    text,
  name          text not null,
  -- false: not a real building (All Locations, a test property, a catch-all); kept out of the portal.
  is_property   boolean not null default true,
  marked_by     uuid references auth.users(id),
  marked_at     timestamptz,
  seen_at       timestamptz not null default now(),
  -- set when Rent Manager no longer has it; the portal property stays (records point at it) and is flagged.
  gone_at       timestamptz,
  primary key (location_id, property_id)
);

alter table public.rm_properties enable row level security;
revoke all on public.rm_properties from public, anon;
grant select on public.rm_properties to authenticated;
grant update (is_property, marked_by, marked_at) on public.rm_properties to authenticated;

drop policy if exists rm_properties_read on public.rm_properties;
create policy rm_properties_read on public.rm_properties for select to authenticated
  using ((select private.can('admin.properties', 'view')) or (select private.is_perm_admin()));
drop policy if exists rm_properties_mark on public.rm_properties;
create policy rm_properties_mark on public.rm_properties for update to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));

-- Who marked it is always the signed-in person, never what the page sent.
create or replace function private.note_rm_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_property is distinct from old.is_property then
    new.marked_by := auth.uid();
    new.marked_at := now();
    insert into perm_audit (actor, profile_id, what, perm_key, before, after)
    values (auth.uid(), null, 'rm_property', new.location_id || ':' || new.property_id,
            case when old.is_property then 'property' else 'not a property' end,
            case when new.is_property then 'property' else 'not a property' end);
  end if;
  return new;
end;
$$;
revoke execute on function private.note_rm_mark() from public, anon;
drop trigger if exists rm_properties_mark on public.rm_properties;
create trigger rm_properties_mark before update on public.rm_properties
  for each row execute function private.note_rm_mark();

/* ---------------------------------------------------------------- the tie */

alter table public.properties add column if not exists rm_location_id integer;
alter table public.properties add column if not exists rm_property_id integer;
alter table public.properties drop constraint if exists properties_rm_pair;
alter table public.properties add constraint properties_rm_pair
  check ((rm_location_id is null) = (rm_property_id is null));
-- A part ties through its parent. A part that Rent Manager also keeps as a property of its own
-- (Willard Square, say) is tied to it too, so its Rent Manager records follow it and the
-- morning read never adds it a second time; the parent takes nothing from the part's tie.
alter table public.properties drop constraint if exists properties_part_inherits;
alter table public.properties drop constraint if exists properties_rm_fk;
alter table public.properties add constraint properties_rm_fk
  foreign key (rm_location_id, rm_property_id) references public.rm_properties (location_id, property_id);
create unique index if not exists properties_rm_one on public.properties (rm_location_id, rm_property_id)
  where rm_property_id is not null;

-- A person limited to certain properties sees only theirs: a location of theirs, or one tied to
-- a property of theirs.
drop policy if exists rm_properties_scope on public.rm_properties;
create policy rm_properties_scope on public.rm_properties as restrictive for all to authenticated
  using ((select private.scope_all()) or location_id in (select private.scoped_rm_locations())
         or exists (select 1 from properties p where p.rm_location_id = rm_properties.location_id
                      and p.rm_property_id = rm_properties.property_id and p.id in (select private.scoped_property_ids())))
  with check ((select private.scope_all()));


/*
 * The rules a write must keep (the portal's own read of Rent Manager runs with no signed-in
 * person and keeps the names in step):
 *   - a top-level property is a Rent Manager property; one not yet tied (from before this
 *     file) may be edited, but nothing new may be added untied and nothing tied untied;
 *   - a signed-in person adds only parts, unless they manage permissions and are adding a
 *     Rent Manager property (Administration > Properties);
 *   - only someone who manages permissions ties a property, and only one not yet tied;
 *   - a tied property's name is Rent Manager's: nobody signed in changes it.
 */
create or replace function private.guard_property_source() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  person uuid := auth.uid();
  rm_name text;
begin
  if new.parent_property_id is null and new.rm_property_id is null
     and (tg_op = 'INSERT' or old.rm_property_id is not null or old.parent_property_id is not null) then
    raise exception 'A property in the portal must be a Rent Manager property, or a part under one.';
  end if;
  -- A tie is for good: untying would let the morning read add the property a second time.
  if tg_op = 'UPDATE' and old.rm_property_id is not null
     and (new.rm_property_id is null or new.rm_location_id is distinct from old.rm_location_id
          or new.rm_property_id is distinct from old.rm_property_id) then
    raise exception 'This property is already tied to Rent Manager, and stays tied.';
  end if;
  if person is null then return new; end if;

  if tg_op = 'INSERT' and new.parent_property_id is null and not private.is_perm_admin() then
    raise exception 'Properties come from Rent Manager. Add the property there, or add a part under a property here.';
  end if;
  -- Which property a part is under decides who sees it (property limits): only someone who
  -- manages permissions moves it, and a Rent Manager property never becomes a part by hand.
  if tg_op = 'UPDATE' and new.parent_property_id is distinct from old.parent_property_id then
    if not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions moves a part to another property.';
    end if;
    if old.parent_property_id is null and old.rm_property_id is not null then
      raise exception 'A Rent Manager property can''t be made a part of another.';
    end if;
  end if;
  if new.rm_property_id is not null and (tg_op = 'INSERT' or old.rm_property_id is null) then
    if not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions ties a property to Rent Manager.';
    end if;
    -- Tying takes Rent Manager's name.
    select name into rm_name from rm_properties where location_id = new.rm_location_id and property_id = new.rm_property_id;
    if rm_name is null then raise exception 'That Rent Manager property is not on the list.'; end if;
    new.name := rm_name;
    new.in_rent_manager := true;
  elsif tg_op = 'UPDATE' and old.rm_property_id is not null and new.name is distinct from old.name then
    raise exception 'This name comes from Rent Manager. Rename the property there.';
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_property_source() from public, anon;
drop trigger if exists properties_source on public.properties;
create trigger properties_source before insert or update on public.properties
  for each row execute function private.guard_property_source();

/* ---------------------------------------------------------------- property limits */

-- A Rent Manager location in someone's limit covers every portal property tied there, and
-- the parts under them. Codes and names now come from Rent Manager's own list.
create or replace function private.scoped_property_ids_for(uid uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  with recursive picked as (
    select ref::uuid as id from perm_scope where profile_id = uid and kind = 'property'
    union
    select m.property_id from perm_scope s join property_group_members m on m.group_id = s.ref::uuid
     where s.profile_id = uid and s.kind = 'group'
    union
    select p.id from perm_scope s join properties p on p.rm_location_id = s.ref::int
     where s.profile_id = uid and s.kind = 'rm_location'
  ), under as (
    select id from picked where id is not null
    union
    select p.id from properties p join under u on p.parent_property_id = u.id
  )
  select id from under;
$$;
create or replace function private.scoped_rm_codes_for(uid uuid)
returns table (location_id integer, key text) language sql stable security definer set search_path = public as $$
  select r.location_id, upper(r.short_name) from rm_properties r
    join properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
   where r.short_name is not null and p.id in (select private.scoped_property_ids_for(uid));
$$;
create or replace function private.scoped_rm_names_for(uid uuid)
returns table (location_id integer, key text) language sql stable security definer set search_path = public as $$
  select r.location_id, upper(r.name) from rm_properties r
    join properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
   where p.id in (select private.scoped_property_ids_for(uid));
$$;
revoke execute on function private.scoped_property_ids_for(uuid) from public, anon, authenticated;
revoke execute on function private.scoped_rm_codes_for(uuid) from public, anon, authenticated;
revoke execute on function private.scoped_rm_names_for(uuid) from public, anon, authenticated;

-- The Rent Manager half of property_links is gone: the tie is on the property.
delete from public.property_links where system = 'rent_manager';
alter table public.property_links drop constraint if exists property_links_system_check;
alter table public.property_links add constraint property_links_system_check check (system in ('appwork', 'payroll'));
alter table public.property_links drop constraint if exists property_links_rm_has_location;
alter table public.property_links add constraint property_links_rm_has_location check (location_id is null);

/* ---------------------------------------------------------------- what else a limit hides */

-- Owning entities: a limited person sees the owners of their own properties only.
drop policy if exists entities_scope on public.entities;
create policy entities_scope on public.entities as restrictive for all to authenticated
  using ((select private.scope_all()) or exists (select 1 from properties p where p.entity_id = entities.id))
  with check ((select private.scope_all()));
-- Property managers' contacts: those of the managers on cases and reviews they can see.
drop policy if exists collections_pm_contacts_scope on public.collections_pm_contacts;
create policy collections_pm_contacts_scope on public.collections_pm_contacts as restrictive for all to authenticated
  using ((select private.scope_all())
         -- a case can name two managers as "A / B": each of them counts
         or exists (select 1 from collections_cases c
                     where ' / ' || c.manager_name || ' / ' like '% / ' || collections_pm_contacts.manager_name || ' / %')
         or exists (select 1 from collections_reviews r
                     where ' / ' || r.manager_name || ' / ' like '% / ' || collections_pm_contacts.manager_name || ' / %'))
  with check ((select private.scope_all()));
-- Compliance's daily runs count every property: unlimited people only. Everyone with Move-out
-- inspections may still ask when data was last read (no counts, issues or errors), so a
-- limited person's pages say how fresh their records are.
drop policy if exists compliance_runs_scope on public.compliance_runs;
create policy compliance_runs_scope on public.compliance_runs as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));
create or replace function public.compliance_run_times()
returns table (which text, as_of date, status text, trigger text, started_at timestamptz, finished_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from (
    (select 'last'::text, r.as_of, r.status, r.trigger, r.started_at, r.finished_at from compliance_runs r
      order by r.started_at desc limit 1)
    union all
    (select 'good'::text, r.as_of, r.status, r.trigger, r.started_at, r.finished_at from compliance_runs r
      where r.status = 'done' order by r.finished_at desc limit 1)
  ) x where private.can('compliance.move_outs', 'view');
$$;
revoke execute on function public.compliance_run_times() from public, anon;
grant execute on function public.compliance_run_times() to authenticated;

/* ---------------------------------------------------------------- every morning */

create or replace function public.trigger_rm_properties()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/rm-properties', 290000); end; $$;
revoke execute on function public.trigger_rm_properties() from public, anon, authenticated;

-- 9:40 UTC, before the collections and compliance reads take Rent Manager's one session.
select cron.unschedule('rm-properties') where exists (select 1 from cron.job where jobname = 'rm-properties');
select cron.schedule('rm-properties', '40 9 * * *', 'select public.trigger_rm_properties()');

commit;
