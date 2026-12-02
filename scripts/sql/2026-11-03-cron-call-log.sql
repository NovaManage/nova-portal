/*
  A refused scheduler call, visible in the portal.

  When the production hostname changed on 29 October the scheduler's calls were
  answered 401 every two minutes for four days and nothing said so. pg_cron's
  history was no help: it records that the SQL ran, not what the HTTP call came
  back with, and every one of those runs says "succeeded". pg_net knows the
  answer — net._http_response has the status code — but it prunes that table
  after about six hours, so by the time anyone looked there was nothing left.

  So cron_call keeps its own row per call and settles it from net._http_response
  on the next call, while the answer is still there. The row is the durable part;
  pg_net's is the window it is copied through.

  Read-only from the app, through the service client, on pages that are hot.

  Applied by hand (this project has no migrations folder); kept here as the record.
*/

create table if not exists public.cron_calls (
  id bigint generated always as identity primary key,
  path text not null,
  /* net.http_get's request id: the only thing tying this row to pg_net's answer. */
  request_id bigint,
  called_at timestamptz not null default now(),
  status_code int,
  /* pg_net's own words (a timeout, a name that would not resolve). Kept for
     whoever reads this table in SQL; the portal never shows it to anyone. */
  error_msg text,
  /* Set once the answer has been looked for, whether or not one was found: an
     unsettled row is a call still in flight, not a call that went unanswered. */
  settled_at timestamptz
);

create index if not exists cron_calls_called_at_idx on public.cron_calls (called_at desc);
create index if not exists cron_calls_unsettled_idx on public.cron_calls (request_id) where settled_at is null;

/* Written by cron_call, which runs as its owner; read by the service client
   alone, which is also all row level security with no policy allows. A table
   with neither the grant nor the policy is invisible to the app — it has bitten
   this project before. */
alter table public.cron_calls enable row level security;
grant select on public.cron_calls to service_role;

create or replace function public.cron_call(path text, timeout_ms int default 290000)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  token text;
  -- The canonical host. Never an alias that redirects: the header is dropped.
  base constant text := 'https://nova-realty-portal.vercel.app';
  req bigint;
begin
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

/*
  The four trigger functions are unchanged: they call cron_call, which now keeps
  the log as well. Left here so this file reads as the whole of what the
  scheduler does.

    trigger_fingercheck_pull   /api/cron/fingercheck-pull    weekday mornings
    trigger_payroll_watch      /api/cron/payroll-watch       every two minutes
    trigger_renewal_reminders  /api/cron/renewal-reminders    weekdays at noon
    trigger_collections_daily  /api/cron/collections                     daily
*/
