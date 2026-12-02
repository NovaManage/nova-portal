/*
 * Rowan's tubs: a work order can be declined — it is not a tub job to pay, or it is the
 * second order for the same work in a unit. Declined is decided once, like paid outside the
 * portal: it never comes back on a run, and the reason is kept with who and when.
 *
 * The table, its policies and grants are unchanged (2026-11-10-appwork-tubs.sql); only the
 * values the decision may take grow by one.
 */
alter table public.appwork_tub_jobs drop constraint if exists appwork_tub_jobs_decision_check;
alter table public.appwork_tub_jobs add constraint appwork_tub_jobs_decision_check
  check (decision in ('include', 'exclude', 'paid_elsewhere', 'decline'));
