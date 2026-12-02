/*
 * Compliance: anyone with any Compliance area may ask when data was last read (owner, Nov 2026).
 *
 * compliance_runs (each daily read, with its counts and issues across every property) is readable
 * only with Compliance setup. Someone with only Technicians couldn't read it, so /compliance and
 * /compliance/technicians said nothing had ever been read. compliance_run_times() answers just the
 * times and status of the last read and the last good one (no counts, issues or errors); it was
 * open to Move-outs only, and now opens to anyone who can see a Compliance area.
 *
 * Needs private.sees_module from 2026-11-22-payroll-period-dates.sql: apply that one first.
 */
begin;

create or replace function public.compliance_run_times()
returns table (which text, as_of date, status text, trigger text, started_at timestamptz, finished_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from (
    (select 'last'::text, r.as_of, r.status, r.trigger, r.started_at, r.finished_at from compliance_runs r
      order by r.started_at desc limit 1)
    union all
    (select 'good'::text, r.as_of, r.status, r.trigger, r.started_at, r.finished_at from compliance_runs r
      where r.status = 'done' order by r.finished_at desc limit 1)
  ) x where private.sees_module('compliance');
$$;
revoke execute on function public.compliance_run_times() from public, anon;
grant execute on function public.compliance_run_times() to authenticated;

commit;
