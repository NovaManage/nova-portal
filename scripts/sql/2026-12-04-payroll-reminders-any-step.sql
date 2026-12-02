/*
 * Payroll: a reminder can be ticked on any step of the run, not only Payroll Entry and the wire
 * (owner, Nov 23 2026: "give the user the option to choose any step in the payroll process").
 * The keys are the run's steps (lib/payroll-steps GUIDE_STEPS). A commission run shows a reminder on
 * its own step of the same name where it has one (approval, processing, posting, the ledger, paying
 * the bills, the wire, closing), and with its wire otherwise.
 */
begin;

alter table public.payroll_reminders drop constraint if exists payroll_reminders_step_key_check;
alter table public.payroll_reminders add constraint payroll_reminders_step_key_check
  check (step_key in ('start', 'review', 'tubs', 'entry', 'register', 'figures', 'tovi', 'process', 'post', 'gl', 'pay', 'wire', 'close'));

commit;
