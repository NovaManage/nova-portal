/*
 * The receptionist knows a caller by the number they call from (owner, Jan 1 2027; lib/phone-account-core), and can
 * text as well as email (lib/phone-sends). phone_accounts is a copy of what she may say, filled every 20 minutes by
 * /api/cron/phone-directory; phone_live_calls is Telebroad's own word on who is calling, and phone_lookups keeps who was told.
 * All of it is the server's only, like the other phone tables.
 */
begin;

create table if not exists public.phone_accounts (
  location_id integer not null,
  tenant_id   integer not null,
  phones      text[] not null,
  text_phones text[] not null default '{}',
  data        jsonb not null,
  read_at     timestamptz not null,
  primary key (location_id, tenant_id)
);
create index if not exists phone_accounts_phones_idx on public.phone_accounts using gin (phones);

create table if not exists public.phone_live_calls (
  id         bigint generated always as identity primary key,
  number     text not null,
  started_at timestamptz not null default now()
);
create index if not exists phone_live_calls_number_idx on public.phone_live_calls (number, started_at desc);

-- Each time an account was opened to a caller: which, and never what was said.
create table if not exists public.phone_lookups (
  id          bigint generated always as identity primary key,
  number      text not null,
  result      text not null check (result in ('known', 'not-on-file', 'more-than-one', 'no-number')),
  location_id integer,
  tenant_id   integer,
  at          timestamptz not null default now()
);
create index if not exists phone_lookups_at_idx on public.phone_lookups (at);

alter table public.phone_accounts enable row level security;
alter table public.phone_live_calls enable row level security;
alter table public.phone_lookups enable row level security;
revoke all on public.phone_accounts, public.phone_live_calls, public.phone_lookups from public, anon, authenticated;
grant select, insert, update, delete on public.phone_accounts, public.phone_live_calls, public.phone_lookups to service_role;

-- Nobody signed in reads these; if a grant is ever added, still nobody does until this is decided.
drop policy if exists phone_accounts_scope on public.phone_accounts;
create policy phone_accounts_scope on public.phone_accounts as restrictive for all to authenticated using (false) with check (false);
drop policy if exists phone_lookups_scope on public.phone_lookups;
create policy phone_lookups_scope on public.phone_lookups as restrictive for all to authenticated using (false) with check (false);

alter table public.phone_sends add column if not exists via text not null default 'email' check (via in ('email', 'text'));
alter table public.phone_sends add column if not exists to_phone text;
alter table public.phone_sends add column if not exists location_id integer;
alter table public.phone_sends add column if not exists tenant_id integer;
alter table public.phone_sends alter column street_address drop not null;
alter table public.phone_sends drop constraint if exists phone_sends_what_check;
alter table public.phone_sends add constraint phone_sends_what_check check (what in ('statement', 'lease', 'repairs', 'payment_options', 'app_setup', 'cashpay', 'office'));
alter table public.phone_sends drop constraint if exists phone_sends_status_check;
alter table public.phone_sends add constraint phone_sends_status_check check (status in ('new', 'sent', 'needs_person', 'test', 'failed'));

-- Off: only the test callers are known by their number. On: every tenant is.
alter table public.phone_settings add column if not exists accounts_live boolean not null default false;
alter table public.phone_settings add column if not exists test_callers jsonb not null default '{}';
alter table public.phone_settings add column if not exists text_line text;
-- Numbers that go straight to the emergency line when the office is closed, such as the alarm monitoring company.
alter table public.phone_settings add column if not exists alarm_numbers text[] not null default '{}';

-- cron_call's fixed list gains /api/cron/phone-directory; otherwise unchanged from 2027-02-23-phone-unreturned.sql.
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
    '/api/cron/phone-unreturned',
    '/api/cron/phone-directory'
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

create or replace function public.trigger_phone_directory()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/phone-directory', 290000); end; $$;
revoke execute on function public.trigger_phone_directory() from public, anon, authenticated;

select cron.unschedule('phone-directory') where exists (select 1 from cron.job where jobname = 'phone-directory');
select cron.schedule('phone-directory', '8,28,48 * * * *', 'select public.trigger_phone_directory()');

commit;
