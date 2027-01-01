/*
 * The phone watcher leaves :23 to the AppWork daytime read, which starts in a minute when no other scheduled
 * job does (owner, Dec 23 2026; 2027-02-12-compliance-daytime-own-minute.sql). It took every odd minute, and the
 * payroll watcher has every even one, so no minute was free. Otherwise unchanged: every two minutes, and once
 * an hour four (:21 to :25).
 * The test project has no phone-watch schedule (2027-02-22-phone-watch.sql), so there is nothing to apply there.
 */
begin;

select cron.unschedule('phone-watch') where exists (select 1 from cron.job where jobname = 'phone-watch');
select cron.schedule('phone-watch', '1-21/2,25-59/2 * * * *', 'select public.trigger_phone_watch()');

commit;
