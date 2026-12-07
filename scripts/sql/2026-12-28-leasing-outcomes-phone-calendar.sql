/*
 * Leasing: outcomes from Rent Manager, calls from Telebroad, showings on the leasing calendar, and
 * reports (owner, Dec 7 2026; docs/leasing-plan.md phases 6 to 9).
 *
 *   leasing_lead_rm    the Rent Manager prospect a lead became (matched by email or phone in the lead's
 *                      own location), its prospect stage, and when it applied. A lead moves to Applied,
 *                      Approved or Moved in from it, never back.
 *   leasing_calls      calls from Telebroad's account-wide call records that touch leasing: to or from a
 *                      lead's phone, or through a leasing queue. A call through a leasing queue from a
 *                      number that is no lead waits on Today to be made a lead or set aside.
 *   leasing_showings   a showing booked for a lead, with its agent and unit, and the event on the leasing
 *                      Google Calendar (the agent is invited, so it is on their own calendar too).
 *   leasing_job_runs   each read of Telebroad and Rent Manager, and what it found.
 *
 * leasing_events gains ext_id: the call, prospect stage or showing a line came from, so each is written
 * once however often the readers run. Reports (/leasing/reports) read what the other pages read.
 *
 * Telebroad and Rent Manager are only read. Google Calendar is written: an event on the leasing
 * calendar per showing, changed or deleted with it.
 */
begin;

/* ------------------------------------------------------------------ the timeline */
alter table public.leasing_events add column if not exists ext_id text unique;
alter table public.leasing_events drop constraint if exists leasing_events_kind_check;
alter table public.leasing_events add constraint leasing_events_kind_check
  check (kind in ('zillow', 'zillow_reply', 'call', 'text', 'email', 'visit', 'note', 'stage', 'assigned', 'answered', 'showing', 'rm'));
alter table public.leasing_events drop constraint if exists leasing_events_source_check;
alter table public.leasing_events add constraint leasing_events_source_check
  check (source in ('inbox', 'person', 'telebroad', 'rm', 'calendar', 'sheet'));

alter table public.leasing_settings
  add column if not exists calendar text,                                   -- the leasing calendar; empty is the inbox address
  add column if not exists showing_minutes int not null default 30 check (showing_minutes between 10 and 180),
  add column if not exists phone_read_until timestamptz;                    -- Telebroad's calls are read up to here

/* ------------------------------------------------------------------ outcomes */
create table if not exists public.leasing_lead_rm (
  id               uuid primary key references public.leasing_leads (id) on delete cascade,
  rm_location_id   int not null,
  rm_prospect_id   int not null,
  matched_by       text not null check (matched_by in ('email', 'phone')),
  rm_stage         text,          -- the location's prospect stage name ("Application Completed", "Lease Completed")
  rm_status        text,          -- Prospect or Customer (a tenant now)
  applied_on       date,
  created_on       date,
  seen_at          timestamptz not null default now(),
  unique (rm_location_id, rm_prospect_id)
);

/* ------------------------------------------------------------------ calls */
create table if not exists public.leasing_calls (
  id              uuid primary key default gen_random_uuid(),
  tb_call_id      text not null unique,
  at              timestamptz not null,
  direction       text not null check (direction in ('incoming', 'outgoing')),
  outside_number  text not null,     -- ten digits
  line            text,              -- the account's number it came in on or went out from
  status          text not null,     -- answered, missed, voicemail
  talk_sec        int not null default 0,
  leasing_queue   boolean not null default false,
  agent_name      text,              -- the extension that took or made it, as Telebroad names it
  lead_id         uuid references public.leasing_leads (id) on delete set null,
  dismissed_at    timestamptz,
  dismissed_by    uuid
);
create index if not exists leasing_calls_number on public.leasing_calls (outside_number);
create index if not exists leasing_calls_open on public.leasing_calls (at desc) where lead_id is null and dismissed_at is null and leasing_queue;

/* ------------------------------------------------------------------ showings */
create table if not exists public.leasing_showings (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid not null references public.leasing_leads (id) on delete cascade,
  agent_id         uuid references public.leasing_agents (id) on delete set null,
  unit_id          uuid references public.leasing_units (id) on delete set null,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  status           text not null default 'booked' check (status in ('booked', 'showed', 'no_show', 'cancelled')),
  note             text check (note is null or length(note) <= 500),
  google_event_id  text,
  calendar_error   text,             -- why the calendar couldn't be written, shown on the showing
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid default auth.uid(),
  check (ends_at > starts_at)
);
create index if not exists leasing_showings_starts on public.leasing_showings (starts_at);
create index if not exists leasing_showings_lead on public.leasing_showings (lead_id);

/* ------------------------------------------------------------------ the readers' runs */
create table if not exists public.leasing_job_runs (
  id           uuid primary key default gen_random_uuid(),
  job          text not null check (job in ('phone', 'outcomes')),
  trigger      text not null check (trigger in ('schedule', 'person')),
  status       text not null check (status in ('running', 'done', 'failed')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  counts       jsonb,
  error        text
);
create index if not exists leasing_job_runs_started on public.leasing_job_runs (job, started_at desc);

alter table public.leasing_lead_rm enable row level security;
alter table public.leasing_calls enable row level security;
alter table public.leasing_showings enable row level security;
alter table public.leasing_job_runs enable row level security;

/* ------------------------------------------------------------------ who reads and writes */
-- Leads and their timelines are read by Reports too.
drop policy if exists leasing_leads_read on public.leasing_leads;
create policy leasing_leads_read on public.leasing_leads for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_events_read on public.leasing_events;
create policy leasing_events_read on public.leasing_events for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_units_read on public.leasing_units;
create policy leasing_units_read on public.leasing_units for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));

drop policy if exists leasing_unit_facts_read on public.leasing_unit_facts;
create policy leasing_unit_facts_read on public.leasing_unit_facts for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));

-- The prospect a lead became: the server writes it; whoever sees leads reads it.
drop policy if exists leasing_lead_rm_read on public.leasing_lead_rm;
create policy leasing_lead_rm_read on public.leasing_lead_rm for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_lead_rm_scope on public.leasing_lead_rm;
create policy leasing_lead_rm_scope on public.leasing_lead_rm as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_leads l where l.id = leasing_lead_rm.id))
  with check (exists (select 1 from public.leasing_leads l where l.id = leasing_lead_rm.id));
grant select on public.leasing_lead_rm to authenticated;

-- Calls: the server writes them; Edit on Leads ties one to a lead or sets it aside.
drop policy if exists leasing_calls_read on public.leasing_calls;
create policy leasing_calls_read on public.leasing_calls for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_calls_update on public.leasing_calls;
create policy leasing_calls_update on public.leasing_calls for update to authenticated
  using ((select private.can('leasing.leads.leads', 'edit'))) with check ((select private.can('leasing.leads.leads', 'edit')));
-- A call on a lead follows the lead's property; a call to the leasing line not yet a lead is for anyone in Leasing.
drop policy if exists leasing_calls_scope on public.leasing_calls;
create policy leasing_calls_scope on public.leasing_calls as restrictive for all to authenticated
  using (lead_id is null or exists (select 1 from public.leasing_leads l where l.id = leasing_calls.lead_id))
  with check (lead_id is null or exists (select 1 from public.leasing_leads l where l.id = leasing_calls.lead_id));
grant select on public.leasing_calls to authenticated;
grant update (lead_id, dismissed_at, dismissed_by) on public.leasing_calls to authenticated;

-- Showings: Edit on Leads books and changes them, for leads the person can see.
drop policy if exists leasing_showings_read on public.leasing_showings;
create policy leasing_showings_read on public.leasing_showings for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_showings_insert on public.leasing_showings;
create policy leasing_showings_insert on public.leasing_showings for insert to authenticated
  with check ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_showings_update on public.leasing_showings;
create policy leasing_showings_update on public.leasing_showings for update to authenticated
  using ((select private.can('leasing.leads.leads', 'edit'))) with check ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_showings_scope on public.leasing_showings;
create policy leasing_showings_scope on public.leasing_showings as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_leads l where l.id = leasing_showings.lead_id))
  with check (exists (select 1 from public.leasing_leads l where l.id = leasing_showings.lead_id));
grant select, insert, update on public.leasing_showings to authenticated;

drop policy if exists leasing_job_runs_read on public.leasing_job_runs;
create policy leasing_job_runs_read on public.leasing_job_runs for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.settings.inbox'], 'view')));
grant select on public.leasing_job_runs to authenticated;

revoke all on public.leasing_lead_rm, public.leasing_calls, public.leasing_showings, public.leasing_job_runs from anon;
grant select, insert, update, delete on public.leasing_lead_rm, public.leasing_calls, public.leasing_showings, public.leasing_job_runs to service_role;

-- What people change is logged: showings, and calls tied or set aside.
drop trigger if exists leasing_showings_log on public.leasing_showings;
create trigger leasing_showings_log after insert or update or delete on public.leasing_showings
  for each row execute function private.log_changes();

/* ------------------------------------------------------------------ the catalog */
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('leasing.reports', 'page', 'leasing', null, null, 'Leasing reports',
   'How leads turn into move-ins, by property, source, agent and month, how fast they are answered, why they are lost, and what stands out.', false, 414, null, null, false),
  ('leasing.reports.reports', 'part', 'leasing', 'leasing.reports', null, 'Reports',
   'The funnel, answer times, lost reasons, calls and showings, and the insights drawn from them.', false, 415, null, null, false)
on conflict (key) do nothing;

insert into public.perm_template_grants (template_key, perm_key, level)
values ('office_editor', 'leasing.reports', 'view'), ('read_only', 'leasing.reports', 'view')
on conflict (template_key, perm_key) do nothing;

/* ------------------------------------------------------------------ Telebroad and Rent Manager, every five minutes */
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
    '/api/cron/leasing-sync'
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

create or replace function public.trigger_leasing_sync()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/leasing-sync', 290000); end; $$;
revoke execute on function public.trigger_leasing_sync() from public, anon, authenticated;

-- Every five minutes: Telebroad's new calls each time, Rent Manager's prospects every two hours in the day
-- (the route decides).
select cron.unschedule('leasing-sync') where exists (select 1 from cron.job where jobname = 'leasing-sync');
select cron.schedule('leasing-sync', '2-59/5 * * * *', 'select public.trigger_leasing_sync()');

commit;
