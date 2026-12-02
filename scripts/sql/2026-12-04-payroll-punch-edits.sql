/*
 * Payroll: punches changed in Fingercheck from the time card in the portal (owner, Nov 23 2026).
 *
 * Until now the portal only read Fingercheck. The owner decided that the time-card reviewer should
 * fix a punch where she reads it, so the time card adds, changes and deletes punches in Fingercheck
 * through its API (POST v1/Punch/AddPunch, POST v1/Punch/EditPunch, DELETE v1/Punch/DeletePunch, and
 * nothing else; lib/fingercheck-write.ts). Every one of them is written here first, then sent, then
 * checked against Fingercheck's own copy, the way the Rent Manager writes are kept
 * (payroll_rm_jobs, collections_rm_writes).
 *
 *   payroll_punch_edits   one row per change asked for: the run and the person, what was asked
 *                         (add / edit / delete), the punch before and after, who asked, what
 *                         Fingercheck answered, and whether the change was seen in Fingercheck after.
 *
 * The rows are written by the server after the action's own checks (the reviewer holds nothing on the
 * payroll tables), read with View on Pay runs › Hours and time cards, and changed in the database only
 * with Edit on it. A new action, "Change punches in Fingercheck" (payroll.edit_punches), lets someone
 * other than the reviewer do it; it is off for everyone but the Administrator until allowed.
 */
begin;

-- The catalog: the action straight after Start a test run, needing Edit on the page.
update public.perm_catalog set sort = sort + 1
 where sort > (select sort from public.perm_catalog where key = 'payroll.test_runs');
insert into public.perm_catalog (key, kind, module, area_key, label, description, sensitive, sort, limited_cap, needs, default_off)
select 'payroll.edit_punches', 'action', 'payroll', 'payroll.runs', 'Change punches in Fingercheck',
       'Adds, changes and deletes punches on a time card, in Fingercheck.', false, sort + 1, null, 'edit', false
  from public.perm_catalog where key = 'payroll.test_runs'
on conflict (key) do nothing;

create table if not exists public.payroll_punch_edits (
  id               uuid primary key default gen_random_uuid(),
  run_id           uuid not null references public.payroll_runs(id) on delete cascade,
  employee_id      text not null,
  employee_number  text not null,
  action           text not null check (action in ('add', 'edit', 'delete')),
  -- Fingercheck's id for the punch changed or deleted; for an added punch, the id it was given if Fingercheck said.
  punch_id         text,
  work_date        date not null,
  -- The punch as it stood (edit, delete) and as asked for (add, edit): time, type, department, position, job, task, note.
  before           jsonb,
  after            jsonb,
  status           text not null default 'asked' check (status in ('asked', 'sent', 'done', 'failed', 'refused')),
  -- What Fingercheck answered: its HTTP status and the first of its words.
  response_status  int,
  error            text,
  -- Seen in Fingercheck when the card was read again straight after.
  verified         boolean,
  requested_by     uuid not null,
  requested_at     timestamptz not null default now(),
  finished_at      timestamptz
);
create index if not exists payroll_punch_edits_run on public.payroll_punch_edits (run_id, employee_id, requested_at desc);

alter table public.payroll_punch_edits enable row level security;

drop policy if exists payroll_punch_edits_read on public.payroll_punch_edits;
create policy payroll_punch_edits_read on public.payroll_punch_edits for select to authenticated
  using ((select private.can('payroll.runs.hours', 'view')));
drop policy if exists payroll_punch_edits_insert on public.payroll_punch_edits;
create policy payroll_punch_edits_insert on public.payroll_punch_edits for insert to authenticated
  with check ((select private.can('payroll.runs.hours', 'edit')));
drop policy if exists payroll_punch_edits_update on public.payroll_punch_edits;
create policy payroll_punch_edits_update on public.payroll_punch_edits for update to authenticated
  using ((select private.can('payroll.runs.hours', 'edit'))) with check ((select private.can('payroll.runs.hours', 'edit')));
drop policy if exists payroll_punch_edits_delete on public.payroll_punch_edits;
create policy payroll_punch_edits_delete on public.payroll_punch_edits for delete to authenticated
  using ((select private.can('payroll.runs.hours', 'edit')));
-- As every payroll table: not for someone limited to certain properties.
drop policy if exists payroll_punch_edits_scope on public.payroll_punch_edits;
create policy payroll_punch_edits_scope on public.payroll_punch_edits as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));

grant select, insert, update, delete on public.payroll_punch_edits to authenticated;
grant select, insert, update, delete on public.payroll_punch_edits to service_role;
revoke all on public.payroll_punch_edits from anon;

commit;
