/*
 * The Fingercheck pulls kept with each pay run stop growing without limit (owner, Nov 26 2026: "have the
 * Fingercheck copies cleanup done"). After 2026-11-26-change-log-retention.sql, whose nightly
 * private.prune_logs() now also calls private.prune_fc_pulls().
 *
 * On live (Nov 26): payroll_fc_snapshots held 201 pulls for 5 runs since Oct 25, up to 99 for one run,
 * 25 MB of the database's 108 MB. Each pull is one read of Fingercheck for a run (punches, checks and pay,
 * 100-200 kB). The payroll watcher pulls again every few minutes while a fix is unverified or the checks
 * are awaited, so most of them are copies nothing will read again.
 *
 * WHAT READS A RUN'S PULLS (every reader in lib/ and app/, Nov 26 2026). A run's pages, figures, approval,
 * packet, GL, MyCTSavings, exceptions, time cards, position audit and the watcher read only:
 *   1. its LATEST pull (by pulled_at), and the latest pull of any run (the employee lists);
 *   2. the run's inputs (lib/payroll-run-inputs.ts, everything that works a run out): its latest 12, and of
 *      those the newest with mode 'estimate' (the estimate the actual figures are held against; the step 8
 *      tie-out reads it again by that id);
 *   3. Fingercheck compare (app/payroll/runs/[id]/compare): its latest 40, and of those the newest pull of
 *      each kind (estimate, preview, actual), the kind worked out from the pull's own checks
 *      (lib/fingercheck-classify.ts classifyChecks; private.fc_pull_kind says the same);
 *   4. the guide: whether the run has any pull at all (latest 40).
 * No stored record names a pull: the pull log points at one (payroll_fc_pull_log.snapshot_id, set to null
 * when the pull goes, the log row kept), but nothing reads a pull through it; approvals, postings, bills,
 * the guide, the stored copies and test runs all work from the latest pull and the estimate above.
 *
 * WHAT IS KEPT, for each run: its newest pulls, from the latest down to the deepest pull any reader picks
 * (the estimate the run's inputs read (2), the pulls compare shows (3), and any pull stored as an estimate in
 * its latest 40), all of them, with no gap. A gap would let an older kept pull slide into a reader's window
 * sooner once the run is pulled again (an open run, or a closed one reopened). So a run keeps at most 40. Also:
 *   - every pull of an open run from the last 7 days;
 *   - every pull of a closed run until 30 days after it closed (and of any run whose close time isn't known);
 *   - every pull of a run where two pulls share a time, since "latest" would be a toss-up.
 * Everything older is deleted. Every reader looks from the newest down, so what it picks, and everything newer
 * than that, is still there, and nothing it could have picked is gone; as the run gets new pulls the windows
 * only move to newer ones, so a deleted pull would never have been read again. scripts/test-fingercheck-prune.mts
 * proves this on thousands of made-up histories, before and after new pulls, against the readers' own code
 * (lib/payroll-run-inputs.ts on the full and on the pruned pulls: the same figures, the same estimate), and
 * scripts/sql/test-fingercheck-prune.sql runs this file's functions on the test project against the same
 * expectations.
 *
 * Deleting a pull marks payroll data changed (the payroll_touch trigger), so stored copies are worked out
 * again once; the cleanup deletes only when there is something to delete.
 */
begin;

do $$ begin
  if not exists (select 1 from pg_proc where proname = 'prune_logs' and pronamespace = 'private'::regnamespace) then
    raise exception 'Apply 2026-11-26-change-log-retention.sql first.';
  end if;
end $$;

-- A pull's kind from its own checks, exactly as lib/fingercheck-classify.ts classifyChecks works it out:
-- no checks, an estimate; a pull from before ProcessedDate was kept, its stored mode (actual, else preview);
-- otherwise each check is processed when it has detail lines and every one is dated, and the pull is actual
-- when every check is, preview when none is, mixed between.
create or replace function private.fc_pull_kind(d jsonb, stored text) returns text
language sql immutable set search_path = public as $$
  with c as (
    select coalesce(case when jsonb_typeof(d->'checks') = 'array' then d->'checks' end, '[]'::jsonb) as checks,
           coalesce(case when jsonb_typeof(d->'check_details') = 'array' then d->'check_details' end, '[]'::jsonb) as det
  ), lines as (
    select case when not (l ? 'CheckHeaderID') then 'undefined' when l->'CheckHeaderID' = 'null'::jsonb then 'null'
                else l->>'CheckHeaderID' end as k,
           (l ? 'ProcessedDate') as has_key,
           (l->>'ProcessedDate' is not null and regexp_replace(l->>'ProcessedDate', '^\s+|\s+$', '', 'g') <> '') as dated
      from c, jsonb_array_elements(c.det) l
  ), per_check as (
    select case when not (h ? 'CheckHeaderID') then 'undefined' when h->'CheckHeaderID' = 'null'::jsonb then 'null'
                else h->>'CheckHeaderID' end as k
      from c, jsonb_array_elements(c.checks) h
  ), done as (
    select p.k, exists (select 1 from lines l where l.k = p.k and l.dated)
                and not exists (select 1 from lines l where l.k = p.k and not l.dated) as processed
      from per_check p
  )
  select case
    when jsonb_array_length((select checks from c)) = 0 then 'estimate'
    when jsonb_array_length((select det from c)) > 0 and not exists (select 1 from lines where has_key)
      then case when stored = 'actual' then 'actual' else 'preview' end
    when (select bool_and(processed) from done) then 'actual'
    when not (select bool_or(processed) from done) then 'preview'
    else 'mixed'
  end;
$$;
revoke all on function private.fc_pull_kind(jsonb, text) from public, anon, authenticated;

-- The pulls the nightly cleanup would delete now, and why each other pull of a run is kept. One place for
-- the rule: the cleanup deletes what this returns, and the tests and the live count read it.
create or replace function private.fc_pulls_to_drop(open_days int default 7, closed_days int default 30)
returns table (id uuid, run_id uuid, pulled_at timestamptz, bytes bigint)
language sql stable security definer set search_path = public as $$
  with ranked as (
    select s.id, s.run_id, s.pulled_at, s.mode,
           row_number() over (partition by s.run_id order by s.pulled_at desc, s.id) as rn
      from payroll_fc_snapshots s
  ), kinds as (
    -- Worked out only where compare looks: a run's latest 40.
    select r.id, private.fc_pull_kind(s.data, s.mode) as kind
      from ranked r join payroll_fc_snapshots s on s.id = r.id
     where r.rn <= 40
  ), picks as (
    -- est12: the run's inputs (the stored mode, as lib/payroll-run-inputs.ts reads it). est40, prev40, act40:
    -- compare (an estimate by its stored mode and its checks; a preview or actual never stored as an estimate).
    select r.run_id,
           min(r.rn) filter (where r.rn <= 12 and r.mode = 'estimate') as est12,
           min(r.rn) filter (where r.rn <= 40 and r.mode = 'estimate' and k.kind = 'estimate') as est40,
           min(r.rn) filter (where r.rn <= 40 and r.mode is distinct from 'estimate' and k.kind = 'preview') as prev40,
           min(r.rn) filter (where r.rn <= 40 and r.mode is distinct from 'estimate' and k.kind = 'actual') as act40,
           min(r.rn) filter (where r.rn <= 40 and r.mode = 'estimate') as any_est40
      from ranked r left join kinds k on k.id = r.id
     group by r.run_id
  ), runs_ok as (
    -- Runs whose pulls may be thinned: closed 30 days ago or more, or open; never one with two pulls at one time.
    select p.id as run_id, p.status = 'closed' as closed
      from payroll_runs p
     where (p.status <> 'closed' or (p.closed_at is not null and p.closed_at < now() - make_interval(days => closed_days)))
       and not exists (select 1 from payroll_fc_snapshots a join payroll_fc_snapshots b on b.run_id = a.run_id and b.id <> a.id
                        and b.pulled_at = a.pulled_at where a.run_id = p.id)
  )
  select r.id, r.run_id, r.pulled_at, pg_column_size(s.*)::bigint
    from ranked r
    join picks k on k.run_id = r.run_id
    join runs_ok o on o.run_id = r.run_id
    join payroll_fc_snapshots s on s.id = r.id
   where r.rn > greatest(1, k.est12, k.est40, k.prev40, k.act40, k.any_est40)
     and not (not o.closed and r.pulled_at >= now() - make_interval(days => open_days));
$$;
revoke all on function private.fc_pulls_to_drop(int, int) from public, anon, authenticated, service_role;

-- Deletes them, a few at a time (each is 100-200 kB), and says what went.
create or replace function private.prune_fc_pulls() returns jsonb
language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare ids uuid[]; n bigint := 0; bytes bigint := 0; runs int := 0; chunk uuid[];
begin
  select coalesce(array_agg(d.id), '{}'), coalesce(sum(d.bytes), 0), count(distinct d.run_id)
    into ids, bytes, runs from private.fc_pulls_to_drop() d;
  -- Nothing to delete: no delete at all, so payroll data isn't marked changed for nothing.
  if cardinality(ids) = 0 then
    return jsonb_build_object('fc_pulls', 0, 'fc_pull_bytes', 0, 'fc_pull_runs', 0);
  end if;
  for i in 1 .. cardinality(ids) by 50 loop
    chunk := ids[i : i + 49];
    delete from public.payroll_fc_snapshots where id = any (chunk);
    n := n + cardinality(chunk);
  end loop;
  return jsonb_build_object('fc_pulls', n, 'fc_pull_bytes', bytes, 'fc_pull_runs', runs);
end;
$$;
revoke all on function private.prune_fc_pulls() from public, anon, authenticated, service_role;

-- The nightly cleanup, as before, and the Fingercheck pulls with it.
create or replace function private.prune_logs() returns jsonb
language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare
  cutoff timestamptz := now() - make_interval(months => public.change_log_kept_months());
  n bigint; log_rows bigint := 0; run_rows bigint := 0; call_rows bigint := 0; pulls jsonb;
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
  pulls := private.prune_fc_pulls();
  return jsonb_build_object('change_log', log_rows, 'cron_job_run_details', run_rows, 'cron_calls', call_rows,
                            'kept_since', cutoff) || pulls;
end;
$$;
revoke all on function private.prune_logs() from public, anon, authenticated, service_role;

do $$ begin
  if has_function_privilege('authenticated', 'private.prune_fc_pulls()', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.fc_pulls_to_drop(int, int)', 'EXECUTE') then
    raise exception 'Signed-in people can reach the pull cleanup; they must not.';
  end if;
end $$;

commit;
