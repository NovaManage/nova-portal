/*
 * Leasing: available units (owner, Dec 7 2026; docs/leasing-plan.md phase 5).
 *
 * The units of every property, read from Rent Manager (lib/leasing-units.ts, every two hours in the
 * day and on "Read units now"): type, beds, baths, size, address, asking rent, and whether the unit is
 * vacant, on notice, held for an applicant, occupied or off the market. Each unit is placed in the
 * portal property it belongs to: the Rent Manager property itself or a part under it, by the building
 * whose street begins the unit's address (lib/leasing-units-core.ts placeUnit). Rent Manager is only
 * read, never written.
 *
 * What Rent Manager doesn't hold, the leasing team keeps in the portal: the floor, an elevator, step-free
 * access, a note, and whether to offer the unit or hold it back.
 *
 *   leasing_units        a unit as Rent Manager last had it (the server writes it; people read it)
 *   leasing_unit_facts   the portal's own facts about a unit (Edit on Units writes them)
 *   leasing_unit_reads   each read of Rent Manager's units, and what it found
 *
 * Page leasing.units (/leasing/units), part leasing.units.units owns all three; action
 * leasing.read_units (needs Edit). A unit follows a person's property limit by its property.
 */
begin;

create table if not exists public.leasing_units (
  id              uuid primary key default gen_random_uuid(),
  rm_location_id  int not null,
  rm_unit_id      int not null,
  rm_property_id  int not null,
  property_id     uuid not null references public.properties (id) on delete cascade,
  building_id     uuid references public.buildings (id) on delete set null,
  placed_by       text not null check (placed_by in ('address', 'unit name', 'property')),
  name            text not null,
  street          text,
  unit_type       text,
  unit_type_note  text,
  bedrooms        numeric,
  bathrooms       numeric,
  sqft            int,
  rent_cents      int check (rent_cents is null or rent_cents >= 0),   -- the asking rent today; null when Rent Manager has none
  status          text not null check (status in ('vacant', 'reserved', 'notice', 'occupied', 'off')),
  status_since    date,
  notice_date     date,
  move_out_date   date,               -- the expected move-out of a unit on notice
  last_move_out   date,               -- a vacant unit's last move-out, for the days it has stood empty
  seen_at         timestamptz not null default now(),
  gone_at         timestamptz,        -- no longer in Rent Manager's list; kept so its facts aren't lost
  unique (rm_location_id, rm_unit_id)
);
create index if not exists leasing_units_property on public.leasing_units (property_id);
create index if not exists leasing_units_status on public.leasing_units (status) where gone_at is null;

-- Keyed by the unit's own id, so the change log ties each change to its unit (private.log_changes reads `id`).
create table if not exists public.leasing_unit_facts (
  id          uuid primary key references public.leasing_units (id) on delete cascade,
  floor       int check (floor is null or floor between -2 and 60),
  elevator    boolean,
  step_free   boolean,
  -- Held back: not to be offered (a unit kept for a transfer, an owner's family, a renovation).
  offer       boolean not null default true,
  note        text check (note is null or length(note) <= 500),
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);

create table if not exists public.leasing_unit_reads (
  id           uuid primary key default gen_random_uuid(),
  trigger      text not null check (trigger in ('schedule', 'person')),
  by           uuid,
  status       text not null check (status in ('running', 'done', 'failed')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  counts       jsonb,
  error        text
);
create index if not exists leasing_unit_reads_started on public.leasing_unit_reads (started_at desc);

alter table public.leasing_units enable row level security;
alter table public.leasing_unit_facts enable row level security;
alter table public.leasing_unit_reads enable row level security;

-- Units: the server writes them; View on Units reads them, within a person's properties.
drop policy if exists leasing_units_read on public.leasing_units;
create policy leasing_units_read on public.leasing_units for select to authenticated
  using ((select private.can('leasing.units.units', 'view')));
drop policy if exists leasing_units_scope on public.leasing_units;
create policy leasing_units_scope on public.leasing_units as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
grant select on public.leasing_units to authenticated;

-- The portal's facts: Edit on Units writes them, for units the person can see.
drop policy if exists leasing_unit_facts_read on public.leasing_unit_facts;
create policy leasing_unit_facts_read on public.leasing_unit_facts for select to authenticated
  using ((select private.can('leasing.units.units', 'view')));
drop policy if exists leasing_unit_facts_insert on public.leasing_unit_facts;
create policy leasing_unit_facts_insert on public.leasing_unit_facts for insert to authenticated
  with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_unit_facts_update on public.leasing_unit_facts;
create policy leasing_unit_facts_update on public.leasing_unit_facts for update to authenticated
  using ((select private.can('leasing.units.units', 'edit'))) with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_unit_facts_scope on public.leasing_unit_facts;
create policy leasing_unit_facts_scope on public.leasing_unit_facts as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_units u where u.id = leasing_unit_facts.id))
  with check (exists (select 1 from public.leasing_units u where u.id = leasing_unit_facts.id));
grant select, insert, update on public.leasing_unit_facts to authenticated;

drop policy if exists leasing_unit_reads_read on public.leasing_unit_reads;
create policy leasing_unit_reads_read on public.leasing_unit_reads for select to authenticated
  using ((select private.can('leasing.units.units', 'view')));
grant select on public.leasing_unit_reads to authenticated;

revoke all on public.leasing_units, public.leasing_unit_facts, public.leasing_unit_reads from anon;
grant select, insert, update, delete on public.leasing_units, public.leasing_unit_facts, public.leasing_unit_reads to service_role;

-- What people change (the facts) is logged; Rent Manager's copy is the reader's.
drop trigger if exists leasing_unit_facts_log on public.leasing_unit_facts;
create trigger leasing_unit_facts_log after insert or update or delete on public.leasing_unit_facts
  for each row execute function private.log_changes();

/* ------------------------------------------------------------------ the catalog */
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('leasing.units', 'page', 'leasing', null, null, 'Units',
   'Every unit from Rent Manager: what is vacant or on notice, its type, size and asking rent, and what the team knows about it.', false, 411, null, null, false),
  ('leasing.units.units', 'part', 'leasing', 'leasing.units', null, 'Units',
   'Each unit’s status, type and rent from Rent Manager, and its floor, elevator, step-free access and whether to offer it.', false, 412, null, null, false),
  ('leasing.read_units', 'action', 'leasing', 'leasing.units', null, 'Read units now',
   'Reads every property’s units from Rent Manager now (it never writes there).', false, 413, null, 'edit', false)
on conflict (key) do nothing;

insert into public.perm_template_grants (template_key, perm_key, level)
values ('office_editor', 'leasing.units', 'edit'), ('office_editor', 'leasing.read_units', 'allow'),
       ('read_only', 'leasing.units', 'view')
on conflict (template_key, perm_key) do nothing;

/* ------------------------------------------------------------------ the read, every two hours in the day */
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
    '/api/cron/leasing-units'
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

create or replace function public.trigger_leasing_units()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/leasing-units', 290000); end; $$;
revoke execute on function public.trigger_leasing_units() from public, anon, authenticated;

-- 6:40 AM to 6:40 PM New York time in winter (11:40 to 23:40 UTC), every two hours: notices and
-- move-outs are entered in the office's day.
select cron.unschedule('leasing-units') where exists (select 1 from cron.job where jobname = 'leasing-units');
select cron.schedule('leasing-units', '40 11-23/2 * * *', 'select public.trigger_leasing_units()');

commit;
