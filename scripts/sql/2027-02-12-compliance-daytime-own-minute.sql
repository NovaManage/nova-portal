/*
 * The AppWork daytime read starts at :23, a minute when no other scheduled job does (owner, Dec 23 2026).
 * At :20 it started in the same second as payroll-watch (every 2 minutes), leasing-inbox and make-ready (every
 * 5), and the 12:20 PM read on Dec 23 failed on the database's time limit. :23 is also clear of leasing-sync
 * (:02, :07 ... :57) and the hourly jobs. The hours stay as they were.
 */
begin;

select cron.unschedule('compliance-daytime') where exists (select 1 from cron.job where jobname = 'compliance-daytime');
select cron.schedule('compliance-daytime', '23 14,17,20,23 * * *', 'select public.trigger_compliance_daytime()');

commit;
