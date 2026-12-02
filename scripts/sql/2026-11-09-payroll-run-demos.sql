/*
 * A sandbox copy of one person's way through a past run.
 *
 * The run itself is only ever read: everything a click would have changed is kept here
 * instead, and the guide is worked out against this state rather than the run's own.
 *
 * Deliberately WITHOUT the payroll_touch trigger: a sandbox click must not move the stamp
 * that every real run's stored figures hang on, or testing would quietly rebuild them all.
 *
 * Applied to the live database on 2026-11-09; kept here as the record.
 */
create table if not exists public.payroll_run_demos (
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  run_id      uuid not null references public.payroll_runs(id) on delete cascade,
  state       jsonb not null default '{}'::jsonb,
  log         jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (profile_id, run_id)
);

alter table public.payroll_run_demos enable row level security;

drop policy if exists payroll_run_demos_own on public.payroll_run_demos;
create policy payroll_run_demos_own on public.payroll_run_demos for all
  using (profile_id = auth.uid() and (select private.has_module('payroll')))
  with check (profile_id = auth.uid() and (select private.has_module('payroll')));

grant select, insert, update, delete on public.payroll_run_demos to anon, authenticated, service_role;
