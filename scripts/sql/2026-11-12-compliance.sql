/*
 * Compliance: a fourth section of the portal (lib/compliance-*.ts, /compliance).
 *
 *  - Move-outs: every tenant who moved out of Rent Manager, held to its move-out inspection in
 *    AppWork, who it is assigned to, and the deposit deadline; why they left, and how long they
 *    stayed.
 *  - Technicians: every AppWork work order, so completed work can be counted per technician per
 *    day, week and month, timed, ranked, and open work orders flagged.
 *
 * Written by the morning job (service client) for the day before, and by Refresh. People with
 * the compliance module read everything, and any of them (viewers too) may Refresh. On a move-out
 * they may set the reason, a note and the inspection: only those columns are granted, so nothing a pull writes can be changed by
 * hand, and a pull never overwrites what a person set. Settings are an admin's.
 *
 * Applied once, 2026-11-12, as migration compliance.
 */

/* ------------------------------------------------------------------ module */
insert into public.modules (key, label, blurb, icon, home_path, sort_order, default_grant, active)
values ('compliance', 'Compliance', 'Move-out inspections and deposit deadlines, and technician work orders.', '✓', '/compliance', 40, false, true)
on conflict (key) do nothing;

/* ---------------------------------------------------------------- settings */
create table if not exists public.compliance_settings (
  id               boolean primary key default true check (id),
  deposit_days     int not null default 21 check (deposit_days between 1 and 90),
  inspection_words text[] not null default array['move out','move-out','moveout','turnover','turn over','make ready','vacancy inspection'],
  open_limit       int not null default 10 check (open_limit >= 1),
  stale_days       int not null default 7 check (stale_days >= 1),
  min_to_rank      int not null default 3 check (min_to_rank >= 1),
  exclude_techs    text[] not null default '{}',
  since            date not null default '2026-01-01',
  updated_by       uuid references public.profiles(id),
  updated_at       timestamptz not null default now()
);
insert into public.compliance_settings (id) values (true) on conflict do nothing;

/* -------------------------------------------------------------------- runs */
create table if not exists public.compliance_runs (
  id           uuid primary key default gen_random_uuid(),
  as_of        date not null,
  trigger      text not null check (trigger in ('schedule', 'refresh')),
  started_by   uuid references public.profiles(id),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status       text not null default 'running' check (status in ('running', 'done', 'failed')),
  counts       jsonb,
  issues       jsonb,
  error        text
);
create index if not exists compliance_runs_latest on public.compliance_runs (status, started_at desc);

/* --------------------------------------------------------------- move-outs */
create table if not exists public.compliance_move_outs (
  location_id      int not null,
  lease_id         int not null,
  loc              text not null check (loc in ('sbm', 'carriage', 'nova')),
  tenant_id        int not null,
  tenant           text not null,
  portfolio        text not null,
  property         text not null,
  unit             text,
  unit_type        text,
  manager          text,
  move_in          date,
  move_out         date not null,
  notice_date      date,
  eviction         text not null check (eviction in ('eviction', 'during_case', 'no')),
  eviction_detail  text,
  transfer         boolean not null default false,
  reason_auto      text not null,
  reason_evidence  text,
  notes            jsonb not null default '[]',
  inspection       jsonb,
  unit_orders      jsonb not null default '[]',
  pulled_at        timestamptz not null default now(),
  /* What a person says. A pull never writes these. */
  reason_set       text,
  reason_note      text,
  inspection_order int,
  inspection_id    int,
  set_by           uuid references public.profiles(id),
  set_at           timestamptz,
  primary key (location_id, lease_id)
);
create index if not exists compliance_move_outs_by_day on public.compliance_move_outs (move_out desc);

/* ------------------------------------------------------------- work orders */
create table if not exists public.compliance_work_orders (
  order_id         bigint primary key,
  property_id      bigint,
  property_name    text,
  unit_id          bigint,
  unit_number      text,
  category         text,
  subcategory      text,
  description      text,
  priority         text,
  status           text,
  state            text not null check (state in ('open', 'completed', 'cancelled')),
  assigned_to      text,
  assigned_to_id   bigint,
  assigned_to_type text,
  created_at_aw    timestamptz,
  assigned_at      timestamptz,
  started_at       timestamptz,
  completed_at     timestamptz,
  work_minutes     numeric,
  work_from        text,
  detail           boolean not null default false,
  /* The timer and start events as AppWork sent them (no photos): what the hands-on time is read from. */
  timing_raw       jsonb,
  seen_at          timestamptz not null default now()
);
create index if not exists compliance_wo_completed on public.compliance_work_orders (completed_at desc);
create index if not exists compliance_wo_open on public.compliance_work_orders (state, assigned_to);

/* ------------------------------------------------------------- inspections */
/* AppWork's inspections (GET /inspections) for the move-out templates: the move-out inspection itself. */
create table if not exists public.compliance_inspections (
  inspection_id    bigint primary key,
  template_id      bigint,
  template         text,
  property_id      bigint,
  property_name    text,
  unit_id          bigint,
  unit_number      text,
  tenant           text,
  status           text,
  state            text not null check (state in ('open', 'completed', 'cancelled')),
  assigned_to      text,
  tech_id          bigint,
  created_at_aw    timestamptz,
  completed_at     timestamptz,
  due_date         text,
  scheduled_for    text,
  seen_at          timestamptz not null default now()
);

/* --------------------------------------------------------------- security */
alter table public.compliance_settings   enable row level security;
alter table public.compliance_runs       enable row level security;
alter table public.compliance_move_outs  enable row level security;
alter table public.compliance_work_orders enable row level security;
alter table public.compliance_inspections enable row level security;

drop policy if exists compliance_settings_read on public.compliance_settings;
create policy compliance_settings_read on public.compliance_settings for select
  using ((select private.has_module('compliance')));
drop policy if exists compliance_settings_write on public.compliance_settings;
create policy compliance_settings_write on public.compliance_settings for update
  using ((select private.has_module('compliance')) and (select private.current_role_is(array['admin'::user_role])))
  with check ((select private.has_module('compliance')) and (select private.current_role_is(array['admin'::user_role])));

drop policy if exists compliance_runs_read on public.compliance_runs;
create policy compliance_runs_read on public.compliance_runs for select
  using ((select private.has_module('compliance')));

drop policy if exists compliance_move_outs_read on public.compliance_move_outs;
create policy compliance_move_outs_read on public.compliance_move_outs for select
  using ((select private.has_module('compliance')));
drop policy if exists compliance_move_outs_mark on public.compliance_move_outs;
create policy compliance_move_outs_mark on public.compliance_move_outs for update
  using ((select private.has_module('compliance')) and (select private.current_role_is(array['admin'::user_role, 'editor'::user_role, 'viewer'::user_role])))
  with check ((select private.has_module('compliance')) and (select private.current_role_is(array['admin'::user_role, 'editor'::user_role, 'viewer'::user_role])));

drop policy if exists compliance_work_orders_read on public.compliance_work_orders;
create policy compliance_work_orders_read on public.compliance_work_orders for select
  using ((select private.has_module('compliance')));

drop policy if exists compliance_inspections_read on public.compliance_inspections;
create policy compliance_inspections_read on public.compliance_inspections for select
  using ((select private.has_module('compliance')));

grant select on public.compliance_settings, public.compliance_runs, public.compliance_move_outs, public.compliance_work_orders,
  public.compliance_inspections to authenticated;
grant update (deposit_days, inspection_words, open_limit, stale_days, min_to_rank, exclude_techs, since, updated_by, updated_at)
  on public.compliance_settings to authenticated;
/* Only what a person says on a move-out; never what the pull wrote. */
grant update (reason_set, reason_note, inspection_order, inspection_id, set_by, set_at) on public.compliance_move_outs to authenticated;
grant select, insert, update, delete on public.compliance_settings, public.compliance_runs, public.compliance_move_outs,
  public.compliance_work_orders, public.compliance_inspections to service_role;

/* ---------------------------------------------------------------- schedule */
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
    '/api/cron/compliance'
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

create or replace function public.trigger_compliance()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/compliance', 290000); end; $$;
revoke execute on function public.trigger_compliance() from public, anon, authenticated;

/*
 * 10:45 and 11:45 UTC (5:45/6:45 New York in winter): after the collections dashboard has had
 * Rent Manager's one session. The first call does yesterday; the second finds it done.
 */
select cron.unschedule('compliance') where exists (select 1 from cron.job where jobname = 'compliance');
select cron.schedule('compliance', '45 10,11 * * *', 'select public.trigger_compliance()');

/* The operations lead and the owner. */
insert into public.module_access (profile_id, module_key)
  select id, 'compliance' from public.profiles where full_name in ('Dana Marsh', 'Avery Ostrom')
  on conflict do nothing;
