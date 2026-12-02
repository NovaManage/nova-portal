/*
 * Step 10, the general ledger in Rent Manager: what the portal last found, per run.
 *
 * `result` is the tie of Nova South's journals for the check date against Fingercheck's
 * checks, with the ledger rebuilt from them. `fc_file` is Fingercheck's own ledger file
 * when its API hands one over (text, or base64 when `fc_file_base64`); `fc_error` is
 * what it said when it would not.
 *
 * Applied to the live database on 2026-11-11; kept here as the record.
 */
create table if not exists public.payroll_gl (
  run_id          uuid primary key references public.payroll_runs(id) on delete cascade,
  check_date      date,
  checked_at      timestamptz not null default now(),
  checked_by      uuid references public.profiles(id),
  result          jsonb not null default '{}'::jsonb,
  fc_file         text,
  fc_file_type    text,
  fc_file_name    text,
  fc_file_base64  boolean not null default false,
  fc_error        text,
  fc_tried_at     timestamptz
);

alter table public.payroll_gl enable row level security;

drop policy if exists payroll_gl_read on public.payroll_gl;
create policy payroll_gl_read on public.payroll_gl for select
  using ((select private.has_module('payroll'))
     and (select private.current_role_is(array['admin','editor','viewer']::user_role[])));

drop policy if exists payroll_gl_write on public.payroll_gl;
create policy payroll_gl_write on public.payroll_gl for all
  using ((select private.current_role_is(array['admin','editor']::user_role[])))
  with check ((select private.current_role_is(array['admin','editor']::user_role[])));

grant select, insert, update, delete on public.payroll_gl to authenticated, service_role;

drop trigger if exists payroll_touch on public.payroll_gl;
create trigger payroll_touch after insert or update or delete or truncate
  on public.payroll_gl for each statement execute function private.payroll_touch('guide_only');
