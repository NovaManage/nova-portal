/*
 * Payroll: Nova's own office is not a unit to back-charge (owner, Dec 22 2026).
 *
 * The office is on the codes-and-units list as a unit of the property it is in, so a contractor's
 * punch there went on that property's bill like any apartment, with nothing said. A code marked
 * is_office bills no owner by itself: the run holds the hours until a person says what the work was
 * and who pays (payroll_run_adjustments, kind office_unit). Set on Payroll setup > Properties & codes;
 * loading the listing again does not change it.
 *
 * Additive, and applied before the code that reads it is deployed. The table's rules and its
 * table-wide grants cover the column as they cover is_property.
 */
alter table public.payroll_units add column if not exists is_office boolean not null default false;

comment on column public.payroll_units.is_office is
  'Nova''s own office. Contractor hours here are never billed to the property''s owner by themselves: the run holds them until someone says what the work was and who pays.';

update public.payroll_units set is_office = true where code_norm = '36-2ofce';
