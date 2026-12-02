/*
 * Permissions, part 4 (property scope), step 1: one property list.
 *
 * Each module names a property its own way: Insurance by its own property list, Collections
 * and Compliance by the Rent Manager location and the property's short code, Compliance's
 * work orders by AppWork's property id, Payroll by its own short names. Nothing ties them
 * together, so "this person may see these properties" could not be checked anywhere but
 * Insurance.
 *
 * property_links ties each outside name to one property in `properties` (the portal's
 * list). Only a link someone who manages permissions has CONFIRMED counts; a proposed one
 * (matched by name or code by the portal) does nothing until confirmed. A record whose
 * property has no confirmed link is hidden from anyone limited to certain properties, so a
 * missed match fails closed, never open.
 *
 * Rent Manager locations are separate databases, so a Rent Manager property is always
 * named by its location AND its PropertyID (the same number names different buildings in
 * different locations); its short code is kept only to match the records that store it.
 *
 * Nothing here limits anyone yet: that is the next step (perm_scope).
 */
begin;

create table if not exists public.property_links (
  id            uuid primary key default gen_random_uuid(),
  system        text not null check (system in ('rent_manager', 'appwork', 'payroll')),
  -- Rent Manager only: the location the property lives in. Null for AppWork and Payroll.
  location_id   integer,
  location_name text,           -- as Rent Manager names the location, for reading the list
  -- Rent Manager PropertyID, AppWork property id, or the Payroll short name.
  ext_id        text not null,
  ext_code      text,           -- Rent Manager ShortName, as Collections and Compliance store it
  ext_name      text not null,
  -- A property deleted from the list takes its links with it (a confirmed link must name one).
  property_id   uuid references public.properties(id) on delete cascade,
  status        text not null default 'proposed'
                check (status in ('proposed', 'confirmed', 'not_a_property')),
  proposed_how  text check (proposed_how in ('name', 'code', 'manual')),
  seen_at       timestamptz not null default now(),
  confirmed_by  uuid references auth.users(id),
  confirmed_at  timestamptz,
  constraint property_links_rm_has_location check ((system = 'rent_manager') = (location_id is not null)),
  -- A confirmed link names a property; "not a property" (a test or catch-all record) names none.
  constraint property_links_confirmed_names check (
    status <> 'confirmed' or property_id is not null),
  constraint property_links_not_property_names_none check (
    status <> 'not_a_property' or property_id is null)
);
-- One row per outside property (AppWork and Payroll rows have no location; nulls count as equal).
alter table public.property_links drop constraint if exists property_links_one;
alter table public.property_links add constraint property_links_one
  unique nulls not distinct (system, location_id, ext_id);
create index if not exists property_links_property on public.property_links (property_id) where status = 'confirmed';
create index if not exists property_links_rm_code on public.property_links (location_id, upper(ext_code))
  where system = 'rent_manager';

alter table public.property_links enable row level security;
revoke all on public.property_links from public, anon;
grant select, insert, update, delete on public.property_links to authenticated;

-- Only people who manage permissions see and change the list: it decides what scoped people see.
drop policy if exists property_links_read on public.property_links;
create policy property_links_read on public.property_links for select to authenticated
  using ((select private.is_perm_admin()));
drop policy if exists property_links_write on public.property_links;
create policy property_links_write on public.property_links for all to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));

-- Every confirmation is recorded in the permissions history, with what it was before.
create or replace function private.note_property_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- A refresh that only updates the name or last-seen time changes nothing anyone sees.
  if tg_op = 'UPDATE' and new.status is not distinct from old.status
     and new.property_id is not distinct from old.property_id then
    new.confirmed_by := old.confirmed_by;
    new.confirmed_at := old.confirmed_at;
    return new;
  end if;
  -- Who confirmed is always the signed-in person, never what the page sent.
  new.confirmed_by := case when new.status = 'proposed' then null else auth.uid() end;
  new.confirmed_at := case when new.status = 'proposed' then null else now() end;
  -- A new proposal is the portal's guess, not a decision: not worth a history line.
  if tg_op = 'INSERT' and new.status = 'proposed' then
    return new;
  end if;
  insert into perm_audit (actor, profile_id, what, perm_key, before, after)
  values (auth.uid(), null, 'property_link',
          new.system || ':' || coalesce(new.location_id::text || ':', '') || new.ext_id,
          case when tg_op = 'UPDATE' then old.status || coalesce(' ' || old.property_id::text, '') end,
          new.status || coalesce(' ' || new.property_id::text, ''));
  return new;
end;
$$;
revoke execute on function private.note_property_link() from public, anon;
drop trigger if exists property_links_note on public.property_links;
create trigger property_links_note before insert or update on public.property_links
  for each row execute function private.note_property_link();

commit;
