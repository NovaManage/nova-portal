/*
 * The monthly move-out report (owner, Dec 23 2026; lib/compliance-move-out-report).
 *
 * A job on Permissions › Jobs, Move-out report: whoever holds it is emailed last month's move-outs on the 5th,
 * or the Monday after when the 5th is a weekend. Nobody holds it until someone is chosen there, and until then
 * nothing is sent. cron_call's fixed list gains the path.
 */
begin;

alter table public.job_assignments drop constraint if exists job_assignments_job_key_check;
alter table public.job_assignments add constraint job_assignments_job_key_check
  check (job_key in ('exception_reviewer', 'run_preparer', 'approver', 'overseer', 'inventory_lead', 'move_out_report'));

-- cron_call's fixed list gains /api/cron/move-out-report; otherwise unchanged from 2027-02-08-overseer-watch.sql.
create or replace function public.cron_call(path text, timeout_ms int default 290000)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  base constant text := 'https://nova-realty-portal.vercel.app';
  req bigint;
begin
  if cron_call.path is null or cron_call.path not in (
    '/api/cron/renewal-reminders',
    '/api/cron/fingercheck-pull',
    '/api/cron/payroll-watch',
    '/api/cron/collections',
    '/api/cron/collections-import',
    '/api/cron/collections-dashboard',
    '/api/cron/compliance',
    '/api/cron/rm-properties',
    '/api/cron/security-check',
    '/api/cron/leasing-inbox',
    '/api/cron/leasing-units',
    '/api/cron/leasing-sync',
    '/api/cron/inventory-weekly',
    '/api/cron/inventory-watch',
    '/api/cron/collections-stipulations',
    '/api/cron/compliance-daytime',
    '/api/cron/overseer-watch',
    '/api/cron/move-out-report'
  ) then
    raise exception 'cron_call: not a scheduled job path';
  end if;

  update public.cron_calls c
     set status_code = r.status_code, error_msg = r.error_msg, settled_at = now()
    from net._http_response r
   where c.settled_at is null and c.request_id = r.id;

  update public.cron_calls set settled_at = now()
   where settled_at is null and called_at < now() - interval '1 hour';

  delete from public.cron_calls where called_at < now() - interval '30 days';

  select decrypted_secret into token from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then raise exception 'renewal_cron_secret is not in the vault'; end if;
  select net.http_get(
    url := base || cron_call.path || '?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  ) into req;

  insert into public.cron_calls (path, request_id) values (cron_call.path, req);
end;
$$;
revoke execute on function public.cron_call(text, int) from public, anon, authenticated;

create or replace function public.trigger_move_out_report()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/move-out-report', 120000); end; $$;
revoke execute on function public.trigger_move_out_report() from public, anon, authenticated;

/* Every day from the 5th to the 11th; the route goes on only on a weekday, from 8 AM New York, for a report due
   and not sent. Not "1-5" here as well: with both a day of the month and a weekday, cron runs on either. */
select cron.unschedule('move-out-report') where exists (select 1 from cron.job where jobname = 'move-out-report');
select cron.schedule('move-out-report', '25 12-15 5-11 * *', 'select public.trigger_move_out_report()');

commit;
