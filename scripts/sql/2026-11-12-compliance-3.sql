/*
 * Compliance, third pass (the owner, 11/12/2026): a move-out whose unit has been let again is past the
 * inspection question and leaves the Inspections tab. The read keeps the day a new tenant moved
 * into the unit after the move-out.
 *
 * Applied once, 2026-11-12, as migration compliance_3.
 */
alter table public.compliance_move_outs add column if not exists reoccupied_on date;
