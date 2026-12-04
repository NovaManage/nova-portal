/*
 * Leasing: a new module (owner, Dec 3–4 2026; docs/leasing-plan.md).
 *
 * Zillow's emails to the leasing inbox become leads (lib/leasing-inbox.ts, every five minutes and on
 * "Read the inbox now"), and the leasing team adds a lead by hand from a call, a text, an email, a
 * walk-in or another site. Each lead moves New → Contacted → Showing booked → Showed → Applied →
 * Approved → Moved in, or is Lost with a reason from a list. Nothing is written to Rent Manager:
 * a prospect is made there only once a unit is chosen, and the credit-check service already pushes
 * applicants in, so the portal would only make duplicates.
 *
 * Pages and parts (lib/permissions/pages.ts):
 *   leasing.today     /leasing          part leasing.today.queue (reads only)
 *   leasing.leads     /leasing/leads    part leasing.leads.leads owns leasing_leads, leasing_events
 *                                       (and may dismiss an unreadable email: leasing_inbox_skipped)
 *   leasing.settings  /leasing/setup    parts general (leasing_settings), listings (leasing_listings),
 *                                       agents (leasing_agents, leasing_agent_properties), inbox
 *                                       (leasing_inbox_runs, leasing_inbox_skipped); action
 *                                       leasing.read_inbox (needs Edit)
 *   admin.changelog.leasing             Leasing's rows in the change log
 *
 * Reads with View on a part that shows the table; writes with Edit on the part that owns it. The
 * settings, listings and agents are Leasing's reference lists: any Leasing page reads them. A lead
 * follows a person's property limit; a lead not yet tied to a property (a new Zillow listing) is seen
 * by everyone with the page, so it is never lost between people.
 */
begin;

/* ------------------------------------------------------------------ the module */
insert into public.modules (key, label, blurb, icon, home_path, sort_order, default_grant, active)
values ('leasing', 'Leasing', 'Zillow inquiries and walk-ins as leads, worked from the first answer to the move-in.', '⌂', '/leasing', 50, false, true)
on conflict (key) do nothing;

/* ------------------------------------------------------------------ tables */
create table if not exists public.leasing_settings (
  id                     int primary key default 1 check (id = 1),
  mailbox                text,
  import_label           text not null default 'Portal/Imported',
  first_contact_minutes  int not null default 60 check (first_contact_minutes between 5 and 1440),
  follow_up_days         int not null default 2 check (follow_up_days between 1 and 30),
  lost_reasons           text[] not null default array['No answer after several tries', 'Rented elsewhere', 'Price too high',
                           'Unit not suitable', 'Not interested any more', 'Doesn’t qualify', 'Duplicate'],
  updated_at             timestamptz not null default now(),
  updated_by             uuid default auth.uid()
);
insert into public.leasing_settings (id) values (1) on conflict (id) do nothing;

-- A listing as Zillow names it; tied in Leasing setup to the portal property it is for.
create table if not exists public.leasing_listings (
  id             uuid primary key default gen_random_uuid(),
  name           text not null unique,
  property_id    uuid references public.properties (id) on delete set null,
  first_seen_at  timestamptz not null default now(),
  last_seen_at   timestamptz not null default now()
);

create table if not exists public.leasing_agents (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  email       text,
  phone       text,
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);

create table if not exists public.leasing_agent_properties (
  agent_id     uuid not null references public.leasing_agents (id) on delete cascade,
  property_id  uuid not null references public.properties (id) on delete cascade,
  primary key (agent_id, property_id)
);

create table if not exists public.leasing_leads (
  id                uuid primary key default gen_random_uuid(),
  -- One Zillow conversation is one lead (lib/leasing-zillow.ts leadKey); a lead added by hand has none.
  lead_key          text unique,
  source            text not null check (source in ('zillow', 'phone', 'text', 'email', 'walk_in', 'referral', 'other_site', 'other')),
  source_detail     text,
  listing_id        uuid references public.leasing_listings (id) on delete set null,
  property_id       uuid references public.properties (id) on delete set null,
  name              text,
  email             text,
  phone             text,                -- ten digits, so a call can find its lead
  message           text,
  about             jsonb,               -- what Zillow's renter profile said: credit, income, pets, move-in...
  conversation_url  text,
  stage             text not null default 'new'
                      check (stage in ('new', 'contacted', 'booked', 'showed', 'applied', 'approved', 'moved', 'lost')),
  lost_reason       text,
  agent_id          uuid references public.leasing_agents (id) on delete set null,
  received_at       timestamptz not null default now(),
  first_contact_at  timestamptz,
  last_activity_at  timestamptz not null default now(),
  -- The renter wrote again in Zillow and no one has answered yet.
  waiting_since     timestamptz,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid default auth.uid(),
  check (stage <> 'lost' or lost_reason is not null)
);
create index if not exists leasing_leads_stage on public.leasing_leads (stage);
create index if not exists leasing_leads_received on public.leasing_leads (received_at desc);
create index if not exists leasing_leads_phone on public.leasing_leads (phone) where phone is not null;
create index if not exists leasing_leads_email on public.leasing_leads (email) where email is not null;
create index if not exists leasing_leads_property on public.leasing_leads (property_id);

create table if not exists public.leasing_events (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leasing_leads (id) on delete cascade,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('zillow', 'zillow_reply', 'call', 'text', 'email', 'visit', 'note', 'stage', 'assigned', 'answered')),
  body        text,
  detail      jsonb,
  source      text not null default 'person' check (source in ('inbox', 'person', 'telebroad', 'rm')),
  -- The Gmail message it came from: an email is read once.
  gmail_id    text unique,
  by          uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists leasing_events_lead on public.leasing_events (lead_id, at desc);

create table if not exists public.leasing_inbox_runs (
  id           uuid primary key default gen_random_uuid(),
  trigger      text not null check (trigger in ('schedule', 'person')),
  by           uuid,
  status       text not null check (status in ('running', 'done', 'failed')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  counts       jsonb,
  error        text
);
create index if not exists leasing_inbox_runs_started on public.leasing_inbox_runs (started_at desc);

-- Zillow's emails that are not a lead (left alone), or that the reader couldn't read (Today lists them).
create table if not exists public.leasing_inbox_skipped (
  gmail_id      text primary key,
  received_at   timestamptz not null,
  from_addr     text,
  subject       text,
  reason        text not null check (reason in ('not_a_lead', 'unreadable')),
  dismissed_at  timestamptz,
  dismissed_by  uuid
);

/* ------------------------------------------------------------------ row level security */
alter table public.leasing_settings enable row level security;
alter table public.leasing_listings enable row level security;
alter table public.leasing_agents enable row level security;
alter table public.leasing_agent_properties enable row level security;
alter table public.leasing_leads enable row level security;
alter table public.leasing_events enable row level security;
alter table public.leasing_inbox_runs enable row level security;
alter table public.leasing_inbox_skipped enable row level security;

-- Leasing's reference lists: any Leasing page reads them; Edit on their own part of setup writes them.
do $$
declare t text;
begin
  foreach t in array array['leasing_settings', 'leasing_listings', 'leasing_agents', 'leasing_agent_properties'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.sees_module(''leasing'')))', t || '_read', t);
  end loop;
end $$;

drop policy if exists leasing_settings_update on public.leasing_settings;
create policy leasing_settings_update on public.leasing_settings for update to authenticated
  using ((select private.can('leasing.settings.general', 'edit'))) with check ((select private.can('leasing.settings.general', 'edit')));
grant select, update on public.leasing_settings to authenticated;

drop policy if exists leasing_listings_update on public.leasing_listings;
create policy leasing_listings_update on public.leasing_listings for update to authenticated
  using ((select private.can('leasing.settings.listings', 'edit'))) with check ((select private.can('leasing.settings.listings', 'edit')));
grant select, update on public.leasing_listings to authenticated;
-- A listing names a property: a person limited to some properties sees untied listings and their own.
drop policy if exists leasing_listings_scope on public.leasing_listings;
create policy leasing_listings_scope on public.leasing_listings as restrictive for all to authenticated
  using (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()));

drop policy if exists leasing_agents_insert on public.leasing_agents;
create policy leasing_agents_insert on public.leasing_agents for insert to authenticated
  with check ((select private.can('leasing.settings.agents', 'edit')));
drop policy if exists leasing_agents_update on public.leasing_agents;
create policy leasing_agents_update on public.leasing_agents for update to authenticated
  using ((select private.can('leasing.settings.agents', 'edit'))) with check ((select private.can('leasing.settings.agents', 'edit')));
drop policy if exists leasing_agents_delete on public.leasing_agents;
create policy leasing_agents_delete on public.leasing_agents for delete to authenticated
  using ((select private.can('leasing.settings.agents', 'edit')));
grant select, insert, update, delete on public.leasing_agents to authenticated;

drop policy if exists leasing_agent_properties_insert on public.leasing_agent_properties;
create policy leasing_agent_properties_insert on public.leasing_agent_properties for insert to authenticated
  with check ((select private.can('leasing.settings.agents', 'edit')));
drop policy if exists leasing_agent_properties_delete on public.leasing_agent_properties;
create policy leasing_agent_properties_delete on public.leasing_agent_properties for delete to authenticated
  using ((select private.can('leasing.settings.agents', 'edit')));
grant select, insert, delete on public.leasing_agent_properties to authenticated;
drop policy if exists leasing_agent_properties_scope on public.leasing_agent_properties;
create policy leasing_agent_properties_scope on public.leasing_agent_properties as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));

-- Leads and their timelines: Today and Leads show them; Edit on Leads changes them.
drop policy if exists leasing_leads_read on public.leasing_leads;
create policy leasing_leads_read on public.leasing_leads for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads'], 'view')));
drop policy if exists leasing_leads_insert on public.leasing_leads;
create policy leasing_leads_insert on public.leasing_leads for insert to authenticated
  with check ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_leads_update on public.leasing_leads;
create policy leasing_leads_update on public.leasing_leads for update to authenticated
  using ((select private.can('leasing.leads.leads', 'edit'))) with check ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_leads_delete on public.leasing_leads;
create policy leasing_leads_delete on public.leasing_leads for delete to authenticated
  using ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_leads_scope on public.leasing_leads;
create policy leasing_leads_scope on public.leasing_leads as restrictive for all to authenticated
  using (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()));
grant select, insert, update, delete on public.leasing_leads to authenticated;

drop policy if exists leasing_events_read on public.leasing_events;
create policy leasing_events_read on public.leasing_events for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads'], 'view')));
drop policy if exists leasing_events_insert on public.leasing_events;
create policy leasing_events_insert on public.leasing_events for insert to authenticated
  with check ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_events_scope on public.leasing_events;
create policy leasing_events_scope on public.leasing_events as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_leads l where l.id = leasing_events.lead_id))
  with check (exists (select 1 from public.leasing_leads l where l.id = leasing_events.lead_id));
-- A timeline is a record: a line is added, never changed or taken away by a person.
grant select, insert on public.leasing_events to authenticated;

-- The inbox reads are written by the server alone; people read them.
drop policy if exists leasing_inbox_runs_read on public.leasing_inbox_runs;
create policy leasing_inbox_runs_read on public.leasing_inbox_runs for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.settings.inbox'], 'view')));
grant select on public.leasing_inbox_runs to authenticated;

drop policy if exists leasing_inbox_skipped_read on public.leasing_inbox_skipped;
create policy leasing_inbox_skipped_read on public.leasing_inbox_skipped for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.settings.inbox'], 'view')));
-- Setting an unreadable email aside once a person has dealt with it (from Today or setup).
drop policy if exists leasing_inbox_skipped_update on public.leasing_inbox_skipped;
create policy leasing_inbox_skipped_update on public.leasing_inbox_skipped for update to authenticated
  using ((select private.can_any(array['leasing.settings.inbox', 'leasing.leads.leads'], 'edit')))
  with check ((select private.can_any(array['leasing.settings.inbox', 'leasing.leads.leads'], 'edit')));
grant select on public.leasing_inbox_skipped to authenticated;
grant update (dismissed_at, dismissed_by) on public.leasing_inbox_skipped to authenticated;

revoke all on public.leasing_settings, public.leasing_listings, public.leasing_agents, public.leasing_agent_properties,
  public.leasing_leads, public.leasing_events, public.leasing_inbox_runs, public.leasing_inbox_skipped from anon;
grant select, insert, update, delete on public.leasing_settings, public.leasing_listings, public.leasing_agents,
  public.leasing_agent_properties, public.leasing_leads, public.leasing_events, public.leasing_inbox_runs,
  public.leasing_inbox_skipped to service_role;

/* ------------------------------------------------------------------ the change log */
-- What people change: leads and setup. A timeline line is its own record; the inbox reads are the reader's.
do $$
declare t text;
begin
  foreach t in array array['leasing_settings', 'leasing_listings', 'leasing_agents', 'leasing_agent_properties', 'leasing_leads'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_log', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.log_changes()', t || '_log', t);
  end loop;
end $$;

-- Leasing is a section of the change log (lib/change-log.ts says the same).
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t like 'payroll\_%' then 'payroll'
    when t like 'collections\_%' then 'collections'
    when t like 'compliance\_%' then 'compliance'
    when t like 'leasing\_%' then 'leasing'
    when t like 'perm\_%' or t in ('profiles', 'module_access', 'signup_invites', 'modules', 'job_assignments', 'property_links') then 'admin'
    else 'insurance'
  end;
$$;
revoke all on function private.change_log_section(text) from public, anon;
grant execute on function private.change_log_section(text) to authenticated, service_role;

drop policy if exists change_log_read on public.change_log;
create policy change_log_read on public.change_log for select to authenticated using (
  case private.change_log_section(table_name)
    when 'payroll' then (select private.can('admin.changelog.payroll', 'view')) and (select private.sees_module('payroll'))
                        and (select private.sees_all_pay())
    when 'collections' then (select private.can('admin.changelog.collections', 'view')) and (select private.sees_module('collections'))
                        and (table_name <> 'collections_cases'
                             or ((select private.can('collections.cases.balances', 'view')) and (select private.can('collections.cases.identity', 'view'))))
    when 'compliance' then (select private.can('admin.changelog.compliance', 'view')) and (select private.sees_module('compliance'))
    when 'leasing' then (select private.can('admin.changelog.leasing', 'view')) and (select private.sees_module('leasing'))
    when 'admin' then (select private.can('admin.changelog.admin', 'view')) and (select private.sees_module('admin', array['admin.changelog']))
    else (select private.can('admin.changelog.insurance', 'view')) and (select private.sees_module('insurance'))
         and (table_name <> all (array['claims', 'claim_communications'])
              or ((select private.can('insurance.claims.claims.adjuster_email', 'view')) and (select private.can('insurance.claims.claims.adjuster_phone', 'view'))))
  end);

/* ------------------------------------------------------------------ the catalog */
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('leasing.today', 'page', 'leasing', null, null, 'Leasing today',
   'New leads waiting for a first answer, renters who wrote again, and leads to follow up.', false, 400, null, null, false),
  ('leasing.today.queue', 'part', 'leasing', 'leasing.today', null, 'Leads needing someone',
   'New, waiting and follow-up leads, and how fast they were answered.', false, 401, null, null, false),
  ('leasing.leads', 'page', 'leasing', null, null, 'Leads',
   'Every lead, its details and timeline, and adding a lead by hand.', false, 402, null, null, false),
  ('leasing.leads.leads', 'part', 'leasing', 'leasing.leads', null, 'Leads',
   'Each lead, its stage, agent and timeline.', false, 403, null, null, false),
  ('leasing.settings', 'page', 'leasing', null, null, 'Leasing setup',
   'The leasing inbox, Zillow listings and their properties, agents, targets and lost reasons.', false, 404, 'view', null, false),
  ('leasing.settings.general', 'part', 'leasing', 'leasing.settings', null, 'Inbox and targets',
   'The inbox read, its label, the answer target and the lost reasons.', false, 405, null, null, false),
  ('leasing.settings.listings', 'part', 'leasing', 'leasing.settings', null, 'Listings',
   'Each Zillow listing and the property it is for.', false, 406, null, null, false),
  ('leasing.settings.agents', 'part', 'leasing', 'leasing.settings', null, 'Agents',
   'Leasing agents and the properties each covers.', false, 407, null, null, false),
  ('leasing.settings.inbox', 'part', 'leasing', 'leasing.settings', null, 'Inbox reads',
   'Each read of the inbox and the emails it couldn’t read.', false, 408, null, null, false),
  ('leasing.read_inbox', 'action', 'leasing', 'leasing.settings', null, 'Read the inbox now',
   'Reads the leasing inbox for Zillow emails now, and archives the ones it reads when archiving is on.', false, 409, null, 'edit', false),
  ('admin.changelog.leasing', 'part', 'admin', 'admin.changelog', null, 'Leasing changes',
   'Changes to leads and Leasing setup.', false, 410, null, null, false)
on conflict (key) do nothing;

-- The built-in roles, as lib/permissions/templates.ts has them: an editor changes everything in
-- Leasing and may read the inbox now; Read-only sees it all. The Administrator has everything already.
insert into public.perm_template_grants (template_key, perm_key, level)
values ('office_editor', 'leasing.today', 'edit'), ('office_editor', 'leasing.leads', 'edit'),
       ('office_editor', 'leasing.settings', 'edit'), ('office_editor', 'leasing.read_inbox', 'allow'),
       ('read_only', 'leasing.today', 'view'), ('read_only', 'leasing.leads', 'view'), ('read_only', 'leasing.settings', 'view')
on conflict (template_key, perm_key) do nothing;

/* ------------------------------------------------------------------ the inbox read, every five minutes */
-- pg_cron's one way out: the fixed list as 2026-12-01-security-check-weekly.sql left it, with the leasing inbox.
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
    '/api/cron/leasing-inbox'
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

create or replace function public.trigger_leasing_inbox()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/leasing-inbox', 120000); end; $$;
revoke execute on function public.trigger_leasing_inbox() from public, anon, authenticated;

-- Every five minutes, day and night: a renter's inquiry is answered fastest. Until the inbox address is
-- set in Leasing setup and the Google key is in Vercel, each call returns at once and reads nothing.
select cron.unschedule('leasing-inbox') where exists (select 1 from cron.job where jobname = 'leasing-inbox');
select cron.schedule('leasing-inbox', '*/5 * * * *', 'select public.trigger_leasing_inbox()');

commit;
