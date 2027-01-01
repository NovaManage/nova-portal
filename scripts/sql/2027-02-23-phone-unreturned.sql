/*
 * Callers nobody has got back to, emailed by the portal (owner, Jan 1 2027; lib/phone-unreturned), and the
 * leasing reservations read let back onto cron_call's list: 2027-02-17-leasing-reservations-read.sql scheduled it
 * without adding its path, so every run since was refused ("not a scheduled job path").
 */
begin;

alter table public.job_assignments drop constraint if exists job_assignments_job_key_check;
alter table public.job_assignments add constraint job_assignments_job_key_check
  check (job_key in ('exception_reviewer', 'run_preparer', 'approver', 'overseer', 'inventory_lead', 'move_out_report', 'unreturned_callers'));

-- Telebroad's queue ids and what people call them, the queues whose day is shown, our own numbers, the closed days.
-- Repairs taken by phone are kept as tests until this is on (read by the phone service as each one is saved).
alter table public.phone_settings add column if not exists repairs_live boolean not null default false;
alter table public.phone_settings add column if not exists queue_names jsonb not null default '{}';
alter table public.phone_settings add column if not exists watched_queues text[] not null default '{}';
alter table public.phone_settings add column if not exists own_numbers text[] not null default '{}';
alter table public.phone_settings add column if not exists holidays date[] not null default '{}';

-- cron_call's fixed list gains /api/cron/leasing-reservations and /api/cron/phone-unreturned; otherwise unchanged from 2027-02-22-phone-watch.sql.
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
    '/api/cron/leasing-reservations',
    '/api/cron/inventory-weekly',
    '/api/cron/inventory-watch',
    '/api/cron/collections-stipulations',
    '/api/cron/compliance-daytime',
    '/api/cron/overseer-watch',
    '/api/cron/move-out-report',
    '/api/cron/phone-watch',
    '/api/cron/phone-unreturned'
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

create or replace function public.trigger_phone_unreturned()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/phone-unreturned', 120000); end; $$;
revoke execute on function public.trigger_phone_unreturned() from public, anon, authenticated;

-- 3:27 PM New York is 20:27 UTC in winter and 19:27 in summer; the route answers only the one that is 3 PM.
select cron.unschedule('phone-unreturned') where exists (select 1 from cron.job where jobname = 'phone-unreturned');
select cron.schedule('phone-unreturned', '27 19,20 * * 1-5', 'select public.trigger_phone_unreturned()');

commit;
