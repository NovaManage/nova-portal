/*
 * Leasing: a showing can be for several units (owner, Dec 14 2026: "the option to add more units to the showing, for
 * when a lead wants to see more than one unit").
 *
 * leasing_showings.unit_ids holds the units in the order they are seen; unit_id stays the first of them, so what
 * reads one unit (reports, the calendar import, Rent Manager outcomes) reads as before. Showings booked before this
 * hold their one unit in the list. The table's policies and grants cover the new column (grants are table-wide).
 * Applied once; never edited afterwards.
 */
alter table public.leasing_showings add column if not exists unit_ids uuid[] not null default '{}';
alter table public.leasing_showings drop constraint if exists leasing_showings_unit_ids_size;
alter table public.leasing_showings add constraint leasing_showings_unit_ids_size check (cardinality(unit_ids) <= 6);
-- The first of the list is written as unit_id by the portal; not a constraint, because a unit removed from
-- leasing_units sets unit_id to null (on delete set null) while the list keeps it, and that must not fail.
alter table public.leasing_showings drop constraint if exists leasing_showings_unit_ids_first;
comment on column public.leasing_showings.unit_ids is
  'The units the showing is for, in the order they are seen; the first is unit_id. Empty for a showing with no unit (imported from a calendar).';

update public.leasing_showings set unit_ids = array[unit_id] where unit_id is not null and cardinality(unit_ids) = 0;
