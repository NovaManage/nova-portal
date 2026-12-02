/*
 * Permissions, part 3: tub data kept in payroll_settings.
 *
 * The tubs work keeps several rows in payroll_settings under keys starting appwork_tub_
 * (the pull, the jobs and orders read from AppWork, and 15 months of Rent Manager tub
 * charges with their comments, which can name what the tub contractor was paid). Anyone
 * with Payroll setup view could read every settings row, so those comments could be read
 * straight from the database.
 *
 * Those rows are now readable with the person's own session only by people who see all
 * pay; everyone else is served by the server, which checks first and hides quoted text.
 * Every other payroll setting reads as before. Writes are unchanged.
 */
begin;

drop policy if exists payroll_settings_read on public.payroll_settings;
create policy payroll_settings_read on public.payroll_settings for select to authenticated
  using ((select private.can('payroll.setup', 'view'))
         and (key not like 'appwork\_tub\_%' or (select private.sees_all_pay())));

commit;
