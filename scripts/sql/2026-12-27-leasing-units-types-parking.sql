/*
 * Leasing: units, what kind and size each one is, why one is off the market, and parking
 * (owner, Dec 7 2026).
 *
 * Each Rent Manager location names its unit types its own way ("2/1", "2Bd/1BR", "1br w den", a code
 * with the size in the comment, "Store", "Commercial"), and the Bedrooms and Bathrooms fields are often
 * 0 or wrong. The reader now works out the kind (apartment, store or office, garage, storage), the
 * bedrooms, the bathrooms (every apartment has one, a studio too), a den and whether heat is included,
 * from the type's words first and the fields after (lib/leasing-units-core.ts readUnitType).
 *
 * A unit in a Rent Manager unit status keeps that status's name as the reason: one Rent Manager marks
 * as vacant (Make Ready, a turn) is a vacant unit being made ready; any other (Down, Unrentable,
 * Inactive, Construction) is off the market until the office ends it in Rent Manager.
 *
 * The team's facts gain parking: whether a space comes with the unit and what kind, from a list kept on
 * Leasing setup (leasing_settings.parking_types).
 */
begin;

alter table public.leasing_units
  add column if not exists kind text not null default 'residential' check (kind in ('residential', 'commercial', 'parking', 'storage')),
  add column if not exists den boolean not null default false,
  add column if not exists heat_included boolean,
  add column if not exists rm_status text,          -- the Rent Manager unit status's name: why it is off the market, or "Make Ready"
  add column if not exists rm_status_note text,     -- the office's comment on that status
  add column if not exists rm_status_until date;    -- when the status is set to end, if the office gave a date

alter table public.leasing_unit_facts
  add column if not exists parking_included boolean,
  add column if not exists parking_type text check (parking_type is null or length(parking_type) <= 60);

alter table public.leasing_settings
  add column if not exists parking_types text[] not null default array['Off-street lot', 'Driveway', 'Garage', 'Carport', 'Street parking only'];

commit;
