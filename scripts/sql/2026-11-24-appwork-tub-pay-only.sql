/*
 * Rowan's tubs: a job can be paid in a run without billing the owner, because the office
 * already billed that unit for it by hand (a TUBS charge in Rent Manager after he finished).
 * Before this, an included job was always billed — a bill line to 6052 and a TUBS charge —
 * so paying a job the office had billed by hand would have billed the owner twice
 * (owner, Nov 24 2026).
 *
 * bill_owner  true: the run bills the owner (the default, as before). false: the run pays
 *             him and bills nobody; nothing for this job goes to Rent Manager.
 *
 * Only a column is added; the table's policies and grants are unchanged.
 */
alter table public.appwork_tub_jobs add column if not exists bill_owner boolean not null default true;
