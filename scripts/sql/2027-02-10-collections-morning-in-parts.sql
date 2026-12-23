/*
 * The Collections morning is called three times, at :20, :35 and :55 (Dec 23 2026).
 *
 * It was one call of up to five minutes, and on a long morning the server stopped it before it was done: no
 * email of what is due, and the payments not all checked (Dec 15, 16 and 23 2026). Now each call does what fits,
 * keeps what it finished, and the next carries on (lib/collections-morning.ts, MORNING_CALLS); one with nothing
 * left answers at once. The times keep clear of Compliance at :45. Still 290 seconds a call: while one waits for
 * its answer, the scheduler was seen to send no other job, so a longer call would hold up the rest.
 *
 * Only an existing job is changed: a database without it (the test project) gets no new one.
 */
do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  perform cron.alter_job(job_id := jobid, schedule := '20,35,55 11 * * *') from cron.job where jobname = 'collections-daily';
end $$;
