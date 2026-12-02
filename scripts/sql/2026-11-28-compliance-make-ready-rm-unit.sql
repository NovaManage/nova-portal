/*
 * Compliance › Make-ready board: the unit type from the unit in Rent Manager (owner, Nov 18 2026).
 *
 * The type was read from Compliance's move-outs, matched by inspection or unit number, and came out
 * wrong. It is now read from the unit itself: AppWork's unit carries Rent Manager's UnitID
 * (external_id, AppWork being connected to Rent Manager), its AppWork property is tied to a portal
 * property on Administration › Properties, and that property names the Rent Manager location. The
 * unit's UnitTypeID is looked up in that location's own unit types (never another location's).
 * Each card keeps what was found, so Rent Manager is asked only for cards not looked up yet.
 */
begin;

alter table public.compliance_mr_cards add column if not exists rm_location_id integer;
alter table public.compliance_mr_cards add column if not exists rm_unit_id bigint;
alter table public.compliance_mr_cards add column if not exists rm_unit_name text;
alter table public.compliance_mr_cards add column if not exists rm_unit_type text;
alter table public.compliance_mr_cards add column if not exists rm_checked_at timestamptz;

commit;
