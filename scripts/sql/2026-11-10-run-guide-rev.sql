/*
  A revision number on a run's guide state.

  The state is one JSON document that a person's click, the two-minute watcher
  and the approver's answer all write. Each read it whole and wrote it whole, so two at
  the same moment kept only the second. Every write now names the revision it
  read and is taken only if the row is still there (lib/payroll-guide-state.ts).

  Applied 2026-11-10 as migration payroll_run_guide_rev. Safe before the code:
  the column has a default and the old code never mentions it.
*/
alter table public.payroll_run_guide add column if not exists rev bigint not null default 0;
