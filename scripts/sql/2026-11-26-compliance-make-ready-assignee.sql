/*
 * Compliance › Make-ready board: a task is AppWork's, a crew is the whole unit's (owner, Nov 18 2026).
 *
 * A crew takes a whole unit's turnover, never a single task; a task shows who it is assigned to in
 * AppWork (a technician, a vendor or an office user). So:
 *   - compliance_mr_items keeps AppWork's assignee, as read from the board;
 *   - compliance_mr_item_crews (a crew per task, from 2026-11-25) goes. It was created the same day
 *     and nothing was ever written to it.
 */
begin;

alter table public.compliance_mr_items add column if not exists assignee text;

drop table if exists public.compliance_mr_item_crews;

commit;
