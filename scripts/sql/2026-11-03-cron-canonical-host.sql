/*
  The scheduler's calls stopped arriving on Thursday 29 October at 5:15 PM.

  Until then the four trigger functions called nova-realty-insurance.vercel.app.
  That afternoon the project's production name became nova-realty-portal and the
  old name became a 307 redirect to it. pg_net is curl, and curl drops the
  Authorization header when a redirect crosses to another host — so every call
  landed on the portal with no bearer token and was answered 401, every two
  minutes, for four days, in silence. Nothing was wrong with the token: Vercel's
  own cron, which resolves the production name itself, went on working.

  The host lives in one place now, so the next rename is one line, and it must
  never be a name that redirects.

  Applied by hand (this project has no migrations folder); kept here as the record.
*/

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
begin
  select decrypted_secret into token
    from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then
    raise exception 'renewal_cron_secret is not in the vault';
  end if;
  perform net.http_get(
    url := base || path || '?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  );
end;
$$;

create or replace function public.trigger_fingercheck_pull()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/fingercheck-pull', 290000); end; $$;

create or replace function public.trigger_payroll_watch()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/payroll-watch', 290000); end; $$;

create or replace function public.trigger_renewal_reminders()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/renewal-reminders', 55000); end; $$;

create or replace function public.trigger_collections_daily()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/collections', 55000); end; $$;

/*
  Five chances each weekday morning instead of one. 11:00-15:00 UTC is
  7:00-11:00 in New York in summer and 6:00-10:00 in winter; the route lets
  through the ones that are 7:00 or later there, and the first call of the
  morning does the work — the reviewer's list goes out once a day and each
  notice once per run, so the rest find it done.
*/
select cron.alter_job((select jobid from cron.job where jobname = 'fingercheck-pull'),
  schedule := '0 11-15 * * 1-5');
