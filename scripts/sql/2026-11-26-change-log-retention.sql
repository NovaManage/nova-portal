/*
 * The change log and the housekeeping logs delete their old rows every night (owner, Nov 26 2026: "auto
 * deletes after a normal time frame to make sure my Supabase account does not run out of memory too
 * fast"). Step 3 of 3, after 2026-11-26-change-log-administration.sql and …-sections.sql.
 *
 * On live (Nov 26): the change log held 25,098 rows since Aug 27, 9.4 MB, about 3 MB a month; the whole
 * database 108 MB of the free plan's 500 MB. Recording Collections and Compliance adds people's edits only
 * (the morning reads are left out), so the log levels off at roughly a year of rows, about 40 MB.
 *
 *   - The change log keeps 12 months, the owner's "normal time frame" and the year the page shows. The
 *     number is set in one place, public.change_log_kept_months(); the page reads it for its period and
 *     footnote. To change it, redefine that function in a new dated file.
 *   - pg_cron's own run history (cron.job_run_details) and the portal's record of its scheduled calls
 *     (public.cron_calls) keep 30 days: they are only for looking into a job that failed lately. cron_call()
 *     already trims cron_calls on each call; this also covers the days nothing calls it.
 *   - payroll_fc_snapshots (25 MB on live: 201 pulls for 5 runs since Oct 25, up to 99 for one run) is NOT
 *     trimmed. Each row is one Fingercheck pull for a run, as read (punches, checks and pay, 100–200 kB). A
 *     run's figures, closed runs included, are worked out again from its latest pull and its estimate pull
 *     (lib/payroll-run-inputs.ts, lib/payroll-guide.ts, the approval page), and Fingercheck's own history
 *     can change afterwards, so those can't be read back the same: they are the run's record, not a cache.
 *     The pulls in between are probably redundant once a run is closed, but nothing records which pull a
 *     run's stored state points at in one place, so deciding that is its own change.
 *
 * Every night at 07:20 UTC (2:20 AM New York in winter, 3:20 AM in summer), pg_cron runs
 * private.prune_logs(), a security definer function in private: nobody signed in can call it, and
 * signed-in people still cannot delete a change log row (no grant, no policy). Each run's counts are kept in
 * pg_cron's run history.
 */
begin;

do $$ begin
  if not exists (select 1 from pg_proc where proname = 'log_listed_changes' and pronamespace = 'private'::regnamespace) then
    raise exception 'Apply 2026-11-26-change-log-sections.sql first.';
  end if;
end $$;

-- How long the change log keeps its rows, in months: the one place this is set.
create or replace function public.change_log_kept_months() returns int
language sql immutable set search_path = public as $$ select 12 $$;
comment on function public.change_log_kept_months() is
  'How long the change log keeps its rows, in months (owner, Nov 26 2026). The nightly private.prune_logs() deletes older ones; the change log page reads it.';
revoke all on function public.change_log_kept_months() from public, anon;
grant execute on function public.change_log_kept_months() to authenticated, service_role;

-- The nightly cleanup. Deletes in batches so one night never holds a long lock on the log, and says what it did.
create or replace function private.prune_logs() returns jsonb
language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare
  cutoff timestamptz := now() - make_interval(months => public.change_log_kept_months());
  n bigint; log_rows bigint := 0; run_rows bigint := 0; call_rows bigint := 0;
begin
  loop
    delete from public.change_log where id in (select id from public.change_log where changed_at < cutoff limit 5000);
    get diagnostics n = row_count;
    log_rows := log_rows + n;
    exit when n < 5000;
  end loop;
  delete from cron.job_run_details where end_time < now() - interval '30 days';
  get diagnostics run_rows = row_count;
  delete from public.cron_calls where called_at < now() - interval '30 days';
  get diagnostics call_rows = row_count;
  return jsonb_build_object('change_log', log_rows, 'cron_job_run_details', run_rows, 'cron_calls', call_rows, 'kept_since', cutoff);
end;
$$;
revoke all on function private.prune_logs() from public, anon, authenticated, service_role;

-- Every night at 07:20 UTC.
select cron.unschedule('prune-logs') where exists (select 1 from cron.job where jobname = 'prune-logs');
select cron.schedule('prune-logs', '20 7 * * *', 'select private.prune_logs()');

-- Signed-in people can't delete the change log: no grant, and no policy that would let them.
do $$ begin
  if has_table_privilege('authenticated', 'public.change_log', 'DELETE') or has_table_privilege('anon', 'public.change_log', 'DELETE') then
    raise exception 'Signed-in people can delete change log rows; they must not.';
  end if;
  if has_function_privilege('authenticated', 'private.prune_logs()', 'EXECUTE') then
    raise exception 'Signed-in people can run the cleanup; they must not.';
  end if;
end $$;

commit;
