/*
  cron_call is the scheduler's own, and nobody else's.

  It was callable through the public API by anyone holding the publishable key —
  which ships in the browser bundle. That let an outsider run any scheduled job
  whenever they liked, and, because the path was pasted straight onto the host,
  send the scheduler's bearer secret to a host of their choosing
  ('@elsewhere.example/' makes the portal's name the user part of the URL).

  Two changes, either of which closes it on its own:
    1. Only the listed job paths are accepted.
    2. EXECUTE is taken from PUBLIC, anon and authenticated. pg_cron runs the
       trigger_* functions as their owner, which keeps its right to call this.

  After applying: rotate CRON_SECRET in Vercel and the vault's
  renewal_cron_secret together. The old value has to be treated as known.

  Applied 2026-11-10 as migration cron_call_lockdown.
*/

create or replace function public.cron_call(path text, timeout_ms int default 290000)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  -- The canonical host. Never an alias that redirects: the header is dropped.
  base constant text := 'https://nova-realty-portal.vercel.app';
  req bigint;
begin
  if cron_call.path is null or cron_call.path not in (
    '/api/cron/renewal-reminders',
    '/api/cron/fingercheck-pull',
    '/api/cron/payroll-watch',
    '/api/cron/collections',
    '/api/cron/collections-import',
    '/api/cron/collections-dashboard'
  ) then
    raise exception 'cron_call: not a scheduled job path';
  end if;

  /*
    Last call's answer first, before pg_net prunes it. Every path is settled
    here, not only this one: payroll-watch runs every two minutes, so it is the
    one that settles the three calls that run once a day.
  */
  update public.cron_calls c
     set status_code = r.status_code,
         error_msg = r.error_msg,
         settled_at = now()
    from net._http_response r
   where c.settled_at is null
     and c.request_id = r.id;

  /* An answer that never arrived and can no longer be read: the request itself
     gives up after five minutes, so an hour means there is nothing to wait for.
     Settled with no status and no error says exactly that — unknown, not 200. */
  update public.cron_calls
     set settled_at = now()
   where settled_at is null
     and called_at < now() - interval '1 hour';

  delete from public.cron_calls where called_at < now() - interval '30 days';

  select decrypted_secret into token
    from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then
    raise exception 'renewal_cron_secret is not in the vault';
  end if;
  select net.http_get(
    url := base || cron_call.path || '?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  ) into req;

  insert into public.cron_calls (path, request_id) values (cron_call.path, req);
end;
$$;

revoke execute on function public.cron_call(text, int) from public, anon, authenticated;
revoke execute on function public.trigger_collections_dashboard() from public, anon, authenticated;
