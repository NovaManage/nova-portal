/*
 * A code that is the property itself, not an apartment in it.
 *
 * Fingercheck keeps one general job per property — its description is the property
 * address, with no unit in it — and those codes were loaded onto the codes-and-units
 * list with the code repeated as the Rent Manager unit. So a contractor's hours on a
 * whole building went out as unit turn (6057) with a unit against them, and the rule
 * that is meant to catch "a general property job, not a unit" could never fire,
 * because the code was on the list.
 *
 * Applied to the live database on 2026-11-09; kept here as the record.
 */

alter table public.payroll_units
  add column if not exists is_property boolean not null default false;

comment on column public.payroll_units.is_property is
  'The code is the property itself — a general job, a common area, a roof — and not an apartment in it. Those hours bill to the property''s labour account, never to unit turn, and a contractor on one is flagged so the punch can be read.';

/* The SP codes are Fingercheck's general job per property: their job description is the
   property address with no unit in it, unlike every real unit on the list. */
update public.payroll_units set is_property = true where code ~ '^SP[0-9]+$';
