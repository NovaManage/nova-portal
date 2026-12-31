/*
 * The phones hand their work to the portal (owner, Dec 31 2026).
 *
 * The after-hours receptionist saves each repair to phone_maintenance_requests; /api/cron/phone-watch, every
 * two minutes, makes it an AppWork work order or tells the All PM group why it could not (lib/phone-watch),
 * and passes each All PM voicemail to the whole group. The tables the phone system's own calls fill
 * (phone_events, phone_route_checks, phone_hook_config: which caller has not been answered, so a repeat caller
 * reaches All PM) were made on live the same day and are written down here, so every database has them.
 *
 * All of it is for the server only: no signed-in person reads or writes any of these tables. They name an
 * address as a caller said it, not a property of ours, so no property rule applies. phone_settings names real
 * people, so its row is typed into the database, never here.
 */
begin;

create table if not exists public.phone_events (
  id          bigint generated always as identity primary key,
  call_id     text not null,
  kind        text not null check (kind in ('incoming', 'outgoing', 'queue')),
  party       text,
  queue_id    text,
  outcome     text,
  answered    boolean not null default false,
  started_at  timestamptz not null,
  ended_at    timestamptz,
  received_at timestamptz not null default now()
);
create index if not exists phone_events_party_idx on public.phone_events (party, started_at desc);
create index if not exists phone_events_call_idx on public.phone_events (call_id);

create table if not exists public.phone_route_checks (
  id         bigint generated always as identity primary key,
  caller     text,
  pm         text,
  result     text,
  reason     text,
  checked_at timestamptz not null default now()
);

create table if not exists public.phone_hook_config (
  id       boolean primary key default true check (id),
  path_key text not null default replace(gen_random_uuid()::text, '-', '')
);

create table if not exists public.phone_maintenance_requests (
  id                  bigint generated always as identity primary key,
  caller_name         text,
  callback_number     text,
  street_address      text not null,
  city                text,
  unit                text,
  problem             text not null,
  location_in_unit    text,
  permission_to_enter text,
  status              text not null default 'new',
  appwork_ref         text,
  note                text,
  created_at          timestamptz not null default now(),
  processed_at        timestamptz
);
create index if not exists phone_maintenance_requests_status_idx on public.phone_maintenance_requests (status, created_at);
-- The AppWork property an order was sent to, so one AppWork never answered for can be looked up.
alter table public.phone_maintenance_requests add column if not exists aw_property integer;
-- "sending": claimed and sent, waiting for AppWork's answer. It is never sent twice.
alter table public.phone_maintenance_requests drop constraint if exists phone_maintenance_requests_status_check;
alter table public.phone_maintenance_requests add constraint phone_maintenance_requests_status_check
  check (status in ('new', 'sending', 'created', 'duplicate', 'needs_person', 'test'));

create table if not exists public.phone_repair_writes (
  id         bigint generated always as identity primary key,
  request_id bigint not null references public.phone_maintenance_requests (id) on delete cascade,
  at         timestamptz not null default now(),
  request    jsonb not null,
  ok         boolean,
  status     integer,
  response   jsonb
);
create index if not exists phone_repair_writes_request_idx on public.phone_repair_writes (request_id);

create table if not exists public.phone_settings (
  id                boolean primary key default true check (id),
  all_pm_emails     text[] not null default '{}',
  voicemail_mailbox text,
  voicemail_box     text
);

alter table public.phone_events enable row level security;
alter table public.phone_route_checks enable row level security;
alter table public.phone_hook_config enable row level security;
alter table public.phone_maintenance_requests enable row level security;
alter table public.phone_repair_writes enable row level security;
alter table public.phone_settings enable row level security;
revoke all on public.phone_events, public.phone_route_checks, public.phone_hook_config, public.phone_maintenance_requests, public.phone_repair_writes, public.phone_settings from public, anon, authenticated;
grant select, insert, update, delete on public.phone_events, public.phone_route_checks, public.phone_hook_config, public.phone_maintenance_requests, public.phone_repair_writes, public.phone_settings to service_role;

-- cron_call's fixed list gains /api/cron/phone-watch; otherwise unchanged from 2027-02-12-compliance-move-out-report.sql.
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
    '/api/cron/move-out-report',
    '/api/cron/phone-watch'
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

create or replace function public.trigger_phone_watch()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/phone-watch', 120000); end; $$;
revoke execute on function public.trigger_phone_watch() from public, anon, authenticated;

-- Odd minutes, away from the payroll watcher's even ones.
select cron.unschedule('phone-watch') where exists (select 1 from cron.job where jobname = 'phone-watch');
select cron.schedule('phone-watch', '1-59/2 * * * *', 'select public.trigger_phone_watch()');

commit;
