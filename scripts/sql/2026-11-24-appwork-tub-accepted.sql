/*
 * Rowan's tubs: a job with a concerning alert — a tub billed in the unit within the year, another
 * work order in the same unit, a job finished before the pay period, no before-and-after photos —
 * cannot be paid until a person accepts each alert on its own and says to pay anyway (owner,
 * Nov 24 2026). Each acceptance is kept here with who and when, and written to the run's history.
 *
 * accepted_flags  [{ key, by, at }]: the flag's key (e.g. "prior:2026-03-04", "same_unit"), the
 *                 profile that accepted it and when. A flag not listed is not accepted.
 *
 * Only a column is added; the table's policies and grants are unchanged.
 */
alter table public.appwork_tub_jobs add column if not exists accepted_flags jsonb not null default '[]'::jsonb;
