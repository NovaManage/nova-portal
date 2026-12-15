-- Compliance: one read at a time (consistency sweep, Compliance workstream).
--
-- runCompliance (lib/compliance-run.ts) looked for a running read and then inserted one, so two calls
-- at once (the morning schedule and a person's Refresh) could both start and both write the move-outs.
-- The database now holds at most one running row; the second insert fails with a unique violation,
-- which the portal reads as "already being read".

-- A read left running by a function that timed out is closed first, so the index can be built and
-- so it does not hold the door shut.
update public.compliance_runs
   set status = 'failed', finished_at = coalesce(finished_at, now()), error = coalesce(error, 'It stopped before it finished.')
 where status = 'running'
   and started_at < now() - interval '6 minutes';

-- Two still running within the last six minutes: keep the newest.
update public.compliance_runs r
   set status = 'failed', finished_at = now(), error = 'It stopped before it finished.'
 where r.status = 'running'
   and exists (select 1 from public.compliance_runs n where n.status = 'running' and n.started_at > r.started_at);

create unique index if not exists compliance_runs_one_running on public.compliance_runs ((true)) where status = 'running';
