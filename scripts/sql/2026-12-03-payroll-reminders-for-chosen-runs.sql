/*
 * Payroll: a reminder can be for chosen runs only (owner, Nov 23 2026: "add the option to add a
 * reminder to a specific run or custom choice of runs").
 *
 *   period_ids   The pay periods whose runs show the reminder. Empty (null) is every run of its kind
 *                (run_type), as before. A run is one period's, so this names this run, or any number
 *                of runs to come: the pay calendar holds the periods ahead.
 *
 * A commission run has no Payroll Entry step: it shows its reminders on its own wire step.
 */
begin;

alter table public.payroll_reminders add column if not exists period_ids uuid[];
alter table public.payroll_reminders drop constraint if exists payroll_reminders_period_ids_check;
alter table public.payroll_reminders add constraint payroll_reminders_period_ids_check
  check (period_ids is null or cardinality(period_ids) between 1 and 60);

commit;
