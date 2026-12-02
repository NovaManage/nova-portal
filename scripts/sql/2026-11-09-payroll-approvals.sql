/*
 * The link the approver follows to look a run over and approve it.
 *
 * He has no account here, so the link carries its own secret: the page is served to
 * whoever holds the token and to nobody else. The token is never readable through a
 * signed-in session — only the service client looks a row up by it — so an account
 * that can see the run cannot lift somebody else's link out of the table.
 *
 * The figures as they stood when the link was made are kept with it, so an approval
 * can be held against them afterwards: if the run moves, the approval no longer stands.
 *
 * Applied to the live database on 2026-11-09; kept here as the record.
 */
create table if not exists public.payroll_approvals (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid not null references public.payroll_runs(id) on delete cascade,
  token         text not null unique,
  for_email     text not null,
  for_name      text,
  fingerprint   text,
  sent_by       uuid references public.profiles(id),
  sent_at       timestamptz not null default now(),
  opened_at     timestamptz,
  answered_at   timestamptz,
  answer        text check (answer in ('approved', 'question')),
  note          text,
  notified_at   timestamptz,
  revoked_at    timestamptz
);

create index if not exists payroll_approvals_run on public.payroll_approvals (run_id, sent_at desc);

alter table public.payroll_approvals enable row level security;

drop policy if exists payroll_approvals_read on public.payroll_approvals;
create policy payroll_approvals_read on public.payroll_approvals for select
  using ((select private.has_module('payroll'))
     and (select private.current_role_is(array['admin','editor','viewer']::user_role[])));

drop policy if exists payroll_approvals_write on public.payroll_approvals;
create policy payroll_approvals_write on public.payroll_approvals for all
  using ((select private.current_role_is(array['admin','editor']::user_role[])))
  with check ((select private.current_role_is(array['admin','editor']::user_role[])));

grant select, insert, update, delete on public.payroll_approvals to anon, authenticated, service_role;

drop trigger if exists payroll_touch on public.payroll_approvals;
create trigger payroll_touch after insert or update or delete or truncate
  on public.payroll_approvals for each statement execute function private.payroll_touch('guide_only');
