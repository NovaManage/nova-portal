/*
 * Anything that goes wrong is emailed to the Overseer (owner, Dec 22 2026).
 *
 * /api/cron/overseer-watch looks every half hour at what went wrong since the last look (every scheduled
 * job's failed call in public.cron_calls, and Compliance's failed reads and differences from AppWork) and
 * emails whoever holds the Overseer job, each thing once (lib/notify/overseer-watch). cron_call's fixed list
 * gains its path.
 *
 * The Collections morning waits up to 290 seconds for its answer, like the other jobs. It waited 55: the
 * morning takes about four minutes, so every call was kept as no answer (seven of seven, Dec 16 to 22 2026)
 * though the morning finished, and a morning that did fail could not be told from one that worked.
 */
begin;

-- cron_call's fixed list gains /api/cron/overseer-watch; otherwise unchanged from 2027-02-07-compliance-order-history.sql.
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
    '/api/cron/overseer-watch'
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

create or replace function public.trigger_overseer_watch()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/overseer-watch', 60000); end; $$;
revoke execute on function public.trigger_overseer_watch() from public, anon, authenticated;

-- At :10 and :40 past every hour: away from the jobs on the hour, the quarter and :20.
select cron.unschedule('overseer-watch') where exists (select 1 from cron.job where jobname = 'overseer-watch');
select cron.schedule('overseer-watch', '10,40 * * * *', 'select public.trigger_overseer_watch()');

create or replace function public.trigger_collections_daily()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/collections', 290000); end; $$;
revoke execute on function public.trigger_collections_daily() from public, anon, authenticated;

commit;
