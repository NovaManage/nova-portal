/*
 * Leasing: each Rent Manager unit type matched to a portal unit type, the team's reason for holding a
 * unit back, and the Telebroad link for calls and texts (owner, Dec 7 2026: "recheck every single unit
 * type in RM to match it to a portal unit type"; "add the reason why the unit is off market"; "phone call
 * or text should have a link to it in Telebroad").
 *
 *   leasing_unit_types   every unit type of every Rent Manager location the portal reads, what the reader
 *                        makes of it (read_*), and what the team set instead (team_*, null = the reader's).
 *                        A unit takes its type's size; a type that says nothing ("Apartment", "TBD") leaves
 *                        each unit's own Bedrooms and Bathrooms. Each location is its own database: a type
 *                        is its location and UnitTypeID together, never matched across locations.
 *   leasing_units.rm_unit_type_id   the unit's type in its own location.
 *   leasing_unit_facts.held_reason  why the team holds a vacant unit back (offer = false).
 *   leasing_settings.telebroad_link a link with {id} (the call's id) and {phone}, to open a call in Telebroad.
 *
 * Part leasing.units.units owns leasing_unit_types: View reads it, Edit changes it, and only for a person
 * who sees every property, since one type covers every unit of its kind at its location.
 */
begin;

create table if not exists public.leasing_unit_types (
  id               uuid primary key default gen_random_uuid(),
  rm_location_id   int not null,
  rm_unit_type_id  int not null,
  name             text not null,
  comment          text,
  rm_bedrooms      numeric,          -- Rent Manager's own fields on the type, as they are
  rm_bathrooms     numeric,
  read_kind        text not null default 'residential' check (read_kind in ('residential', 'commercial', 'parking', 'storage')),
  read_bedrooms    numeric,          -- null: the type doesn't say; each unit's own fields are used
  read_bathrooms   numeric,
  read_den         boolean not null default false,
  team_kind        text check (team_kind is null or team_kind in ('residential', 'commercial', 'parking', 'storage')),
  team_bedrooms    numeric check (team_bedrooms is null or team_bedrooms between 0 and 12),
  team_bathrooms   numeric check (team_bathrooms is null or team_bathrooms between 0 and 12),
  team_den         boolean,
  team_units_own   boolean not null default false,   -- the team says: use each unit's own size, not the type's
  set_by           uuid,
  set_at           timestamptz,
  seen_at          timestamptz not null default now(),
  unique (rm_location_id, rm_unit_type_id)
);

alter table public.leasing_units add column if not exists rm_unit_type_id int;
alter table public.leasing_unit_facts add column if not exists held_reason text check (held_reason is null or length(held_reason) <= 200);
alter table public.leasing_settings add column if not exists telebroad_link text check (telebroad_link is null or length(telebroad_link) <= 300);

alter table public.leasing_unit_types enable row level security;

drop policy if exists leasing_unit_types_read on public.leasing_unit_types;
create policy leasing_unit_types_read on public.leasing_unit_types for select to authenticated
  using ((select private.can('leasing.units.units', 'view')));
drop policy if exists leasing_unit_types_update on public.leasing_unit_types;
create policy leasing_unit_types_update on public.leasing_unit_types for update to authenticated
  using ((select private.can('leasing.units.units', 'edit')) and (select private.scope_all()))
  with check ((select private.can('leasing.units.units', 'edit')) and (select private.scope_all()));
grant select on public.leasing_unit_types to authenticated;
grant update (team_kind, team_bedrooms, team_bathrooms, team_den, team_units_own, set_by, set_at) on public.leasing_unit_types to authenticated;

commit;
