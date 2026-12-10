-- Inventory: places left out of Inventory (owner, Dec 2026). A whole Rent Manager location, one property,
-- or one unit can be left out from Setup. A place left out isn't offered to the field, can't be given
-- stock or an appliance, and its location isn't read from Rent Manager or asked about in Setup. Its
-- history stays: what was already moved there is still billed and shown.
begin;

create table if not exists public.inventory_excluded (
  id           uuid primary key default gen_random_uuid(),
  location_id  int,                                                              -- a whole location
  property_id  uuid references public.properties (id) on delete cascade,         -- a property, or the unit's
  unit_id      uuid references public.inventory_units (id) on delete cascade,    -- one unit of that property
  at           timestamptz not null default now(),
  by           uuid default auth.uid() references public.profiles (id),
  check ((location_id is not null and property_id is null and unit_id is null)
      or (location_id is null and property_id is not null))
);
create unique index if not exists inventory_excluded_location on public.inventory_excluded (location_id) where location_id is not null;
create unique index if not exists inventory_excluded_property on public.inventory_excluded (property_id) where property_id is not null and unit_id is null;
create unique index if not exists inventory_excluded_unit on public.inventory_excluded (unit_id) where unit_id is not null;

alter table public.inventory_excluded enable row level security;

-- Every Inventory page reads it (the phone pages leave these places out); Setup's Rent Manager part writes it.
drop policy if exists inventory_excluded_read on public.inventory_excluded;
create policy inventory_excluded_read on public.inventory_excluded for select to authenticated
  using ((select private.can_any(array['inventory.setup.rm'], 'view')) or (select private.sees_module('inventory')));
drop policy if exists inventory_excluded_insert on public.inventory_excluded;
create policy inventory_excluded_insert on public.inventory_excluded for insert to authenticated
  with check ((select private.can('inventory.setup.rm', 'edit')));
drop policy if exists inventory_excluded_delete on public.inventory_excluded;
create policy inventory_excluded_delete on public.inventory_excluded for delete to authenticated
  using ((select private.can('inventory.setup.rm', 'edit')));

-- Property limits: a location by the person's locations, a property or unit by its property.
drop policy if exists inventory_excluded_scope on public.inventory_excluded;
create policy inventory_excluded_scope on public.inventory_excluded as restrictive for all to authenticated
  using ((select private.scope_all()) or location_id in (select private.scoped_rm_locations())
         or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or location_id in (select private.scoped_rm_locations())
         or property_id in (select private.scoped_property_ids()));

revoke all on public.inventory_excluded from anon;
grant select, insert, delete on public.inventory_excluded to authenticated;
grant select, insert, update, delete on public.inventory_excluded to service_role;

drop trigger if exists inventory_excluded_log on public.inventory_excluded;
create trigger inventory_excluded_log after insert or update or delete on public.inventory_excluded
  for each row execute function private.log_changes();

commit;
