/*
 * Rowan's tubs, read from AppWork instead of checked by hand.
 *
 * appwork_tub_orders  each of his completed work orders as AppWork last gave it: the unit,
 *                     the notes, and each photo's id and type. Never a photo's address — those
 *                     are presigned and expire, so the portal asks AppWork for a fresh one each
 *                     time a photo is opened.
 * appwork_tub_jobs    the decision on an order, one row per order, so no order can be paid
 *                     twice: included in a run, left out of one, or paid outside the portal.
 * appwork_rm_units    which unit on the portal's codes list an AppWork unit is, confirmed once.
 * appwork_translations every note translated once, by the hash of its text.
 *
 * The operations lead's tub rates go in as rates like any other, so a change is a new dated row, not a
 * deploy: what Rowan is paid (from 1 January 2026) and what the owner is billed (from
 * 7 October 2026). The tub bills post to 6052, Bathroom Expenses (UT), as the office's own
 * tub bills always have.
 *
 * Applied to the live database on 2026-11-10; kept here as the record.
 */
create table if not exists public.appwork_tub_orders (
  order_id        integer primary key,
  property_id     integer not null,
  property_name   text,
  unit_id         integer,
  unit_number     text,
  category        text,
  subcategory     text,
  description     text,
  assigned_to     text,
  assigned_to_id  integer,
  created_at_aw   timestamptz,
  completed_at    timestamptz not null,
  events          jsonb not null default '[]'::jsonb,
  pulled_at       timestamptz not null default now()
);
create index if not exists appwork_tub_orders_completed on public.appwork_tub_orders (completed_at);

create table if not exists public.appwork_tub_jobs (
  order_id     integer primary key references public.appwork_tub_orders(order_id) on delete cascade,
  run_id       uuid references public.payroll_runs(id) on delete set null,
  decision     text check (decision in ('include', 'exclude', 'paid_elsewhere')),
  photos_ok    boolean,
  scope        text check (scope in ('tub', 'surround', 'full')),
  tile         boolean,
  note         text,
  decided_by   uuid references public.profiles(id),
  decided_at   timestamptz
);
create index if not exists appwork_tub_jobs_run on public.appwork_tub_jobs (run_id);

create table if not exists public.appwork_rm_units (
  aw_property_id   integer not null,
  aw_unit_id       integer not null,
  aw_property_name text,
  aw_unit_number   text,
  unit_code        text,
  confirmed_by     uuid references public.profiles(id),
  confirmed_at     timestamptz,
  primary key (aw_property_id, aw_unit_id)
);

create table if not exists public.appwork_translations (
  hash        text primary key,
  original    text not null,
  translated  text not null,
  source_lang text,
  created_at  timestamptz not null default now()
);

alter table public.appwork_tub_orders enable row level security;
alter table public.appwork_tub_jobs enable row level security;
alter table public.appwork_rm_units enable row level security;
alter table public.appwork_translations enable row level security;

do $$
declare t text;
begin
  foreach t in array array['appwork_tub_orders', 'appwork_tub_jobs', 'appwork_rm_units', 'appwork_translations'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using ((select private.has_module(''payroll''))
      and (select private.current_role_is(array[''admin'',''editor'',''viewer'']::user_role[])))', t);
    execute format('drop policy if exists %1$s_write on public.%1$s', t);
    execute format('create policy %1$s_write on public.%1$s for all
      using ((select private.current_role_is(array[''admin'',''editor'']::user_role[])))
      with check ((select private.current_role_is(array[''admin'',''editor'']::user_role[])))', t);
    execute format('grant select, insert, update, delete on public.%1$s to authenticated, service_role', t);
  end loop;
end $$;

/* A decision or a unit match changes the run's bills, so it moves the stamp the stored
   figures hang on. A fresh pull of the orders does too: a note may now carry an amount. */
drop trigger if exists payroll_touch on public.appwork_tub_jobs;
create trigger payroll_touch after insert or update or delete or truncate
  on public.appwork_tub_jobs for each statement execute function private.payroll_touch();
drop trigger if exists payroll_touch on public.appwork_rm_units;
create trigger payroll_touch after insert or update or delete or truncate
  on public.appwork_rm_units for each statement execute function private.payroll_touch();
drop trigger if exists payroll_touch on public.appwork_tub_orders;
create trigger payroll_touch after insert or update or delete or truncate
  on public.appwork_tub_orders for each statement execute function private.payroll_touch();

insert into public.payroll_rate_kinds (key, label, blurb, unit, sort_order, active) values
  ('tub_pay_tub', 'Tub — paid', 'What the tub man is paid for a tub only.', 'money_per_unit', 200, true),
  ('tub_pay_surround', 'Tub and surround — paid', 'Paid for a tub plus its surround.', 'money_per_unit', 201, true),
  ('tub_pay_full', 'Full bathroom — paid', 'Paid for a full bathroom.', 'money_per_unit', 202, true),
  ('tub_pay_tile', 'Tile repair — paid', 'Paid on top of the tub, bathroom or surround when tiles are repaired too.', 'money_per_unit', 203, true),
  ('tub_bill_tub', 'Tub — billed', 'What the owner is billed for a tub only.', 'money_per_unit', 210, true),
  ('tub_bill_surround', 'Tub and surround — billed', 'Billed for a tub plus its surround.', 'money_per_unit', 211, true),
  ('tub_bill_full', 'Full bathroom — billed', 'Billed for a full bathroom.', 'money_per_unit', 212, true),
  ('tub_bill_tile', 'Tile repair — billed', 'Billed on top when tiles are repaired too.', 'money_per_unit', 213, true)
on conflict (key) do nothing;

insert into public.payroll_rates (kind_key, value, effective_from, note)
select k, v, d::date, n from (values
  ('tub_pay_tub', 200, '2026-01-01', 'The operations lead, 13 January 2026: paid regardless of who does it, only with before and after photos in AppWork.'),
  ('tub_pay_surround', 300, '2026-01-01', 'The operations lead, 13 January 2026.'),
  ('tub_pay_full', 400, '2026-01-01', 'The operations lead, 13 January 2026.'),
  ('tub_pay_tile', 100, '2026-01-01', 'The operations lead, 13 January 2026: tile repairs, additional.'),
  ('tub_bill_tub', 550, '2026-10-07', 'The operations lead, 7 October 2026: tub only or tub plus surround.'),
  ('tub_bill_surround', 550, '2026-10-07', 'The operations lead, 7 October 2026: tub only or tub plus surround.'),
  ('tub_bill_full', 800, '2026-10-07', 'The operations lead, 7 October 2026.'),
  ('tub_bill_tile', 150, '2026-10-07', 'The operations lead, 7 October 2026.')
) as x(k, v, d, n)
where not exists (select 1 from public.payroll_rates r where r.kind_key = x.k and r.effective_from = x.d::date);

insert into public.payroll_gl_accounts (code, label, used_for, sort_order, role, active)
select '6052', 'Bathroom expenses (unit turn)', 'Tub bill lines', 80, 'tubs', true
where not exists (select 1 from public.payroll_gl_accounts where role = 'tubs');

insert into public.payroll_bill_groups (key, run_type, label, location_key, account_name, has_unit, kind, sort_order, active) values
  ('tubs_nova', 'regular', 'Nova South Tub Bill', 'Nova', 'Nova Realty Management', true, 'tubs', 80, true),
  ('tubs_cra', 'regular', 'Carriage Tub Bill', 'CRA', 'Nova Realty Management', true, 'tubs', 81, true),
  ('tubs_sbm', 'regular', 'SBM Portfolio Tub Bill', 'SBM', 'Nova Realty Management', true, 'tubs', 82, true)
on conflict (key) do nothing;

insert into public.payroll_settings (key, value) values
  ('appwork_tub_tech', '{"name":"Rowan Redd Pike","id":null,"fcNumber":"0064"}'),
  ('appwork_tub_since', '2026-09-01')
on conflict (key) do nothing;
