/*
 * Compliance › Make-ready board: a week's units carry on until they are finished (owner, Dec 3 2026).
 *
 * "The uncompleted units from last week should be included in this week's plan." A week's units are
 * now the units picked for it and every unit of the week before still not finished, worked out when the
 * board is read (lib/compliance-make-ready-core.ts weekUnits), whether or not the week was planned
 * already. A unit carried over can still be taken off a week: that is kept here as a row with left_off,
 * so it stays off that week (and so does not carry on to the next) without being finished.
 *
 * A row's left_off changes from the plan (picked, then taken off), so the table now takes update too,
 * with Edit on the board, as insert and delete do (2026-12-22-compliance-make-ready-week-units.sql).
 */
begin;

alter table public.compliance_mr_week_units add column if not exists left_off boolean not null default false;

drop policy if exists compliance_mr_week_units_update on public.compliance_mr_week_units;
create policy compliance_mr_week_units_update on public.compliance_mr_week_units for update to authenticated
  using ((select private.can('compliance.make_ready.board', 'edit')))
  with check ((select private.can('compliance.make_ready.board', 'edit')));
grant update on public.compliance_mr_week_units to authenticated;

commit;
