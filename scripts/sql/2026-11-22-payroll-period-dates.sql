/*
 * Payroll: anyone who can see Payroll can read the pay period dates (owner, Nov 2026).
 *
 * A viewer could read pay runs but not their pay periods: payroll_periods was readable with
 * one's own session only with all pay (2026-11-16-permissions-setup-notes.sql), because each
 * period carries a typed note, and the owner's rule hides typed payroll notes from anyone who
 * doesn't see all pay. So a viewer's runs came back with no dates, and /payroll, Insights, a
 * run and its Tubs page failed to load.
 *
 * The owner decided viewers may see the dates. The note still follows the typed-notes rule, so
 * it moves to a table of its own, payroll_period_notes, readable only with all pay like before.
 * payroll_periods is then dates only (run type, start, end, process date) and is readable by
 * anyone who can see a Payroll area other than Time-card exceptions. That one is left out because
 * the time-card reviewer holds it and must hold nothing on any payroll table (she reads only
 * through the server; check-security rule 7); the office's review pages read with the server too.
 * A person's property limit still applies (payroll_periods_scope is unchanged).
 *
 * private.sees_module(m, but_not) is true when the person can see at least one area of module m
 * other than those named; it is what "the module opens to them" means in lib/access.ts, worked
 * out in the database.
 *
 * Apply this together with the code that reads the note from payroll_period_notes.
 */
begin;

create or replace function private.sees_module(m text, but_not text[] default '{}') returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from perm_catalog c
     where c.kind = 'area' and c.key like m || '.%' and c.key <> all (but_not)
       and private.can(c.key, 'view'));
$$;
revoke all on function private.sees_module(text, text[]) from public, anon;
grant execute on function private.sees_module(text, text[]) to authenticated;

create table public.payroll_period_notes (
  -- The period's own id, so the change log ties a note's changes to its period.
  id         uuid primary key references public.payroll_periods(id) on delete cascade,
  note       text not null,
  updated_at timestamptz not null default now()
);
comment on table public.payroll_period_notes is
  'A pay period''s typed note. Kept apart from payroll_periods so the dates can be read by every Payroll viewer while the note stays with all pay.';

insert into public.payroll_period_notes (id, note)
select id, note from public.payroll_periods where note is not null and btrim(note) <> '';

alter table public.payroll_period_notes enable row level security;

create policy payroll_period_notes_read on public.payroll_period_notes for select to authenticated
  using ((select private.can('payroll.runs', 'view')) and (select private.sees_all_pay()));
create policy payroll_period_notes_insert on public.payroll_period_notes for insert to authenticated
  with check ((select private.can('payroll.runs', 'edit')) and (select private.sees_all_pay()));
create policy payroll_period_notes_update on public.payroll_period_notes for update to authenticated
  using ((select private.can('payroll.runs', 'edit')) and (select private.sees_all_pay()))
  with check ((select private.can('payroll.runs', 'edit')) and (select private.sees_all_pay()));
create policy payroll_period_notes_delete on public.payroll_period_notes for delete to authenticated
  using ((select private.can('payroll.runs', 'edit')) and (select private.sees_all_pay()));
create policy payroll_period_notes_scope on public.payroll_period_notes as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));

revoke all on public.payroll_period_notes from anon, authenticated;
grant select, insert, update, delete on public.payroll_period_notes to authenticated;

create trigger payroll_period_notes_log after insert or delete or update on public.payroll_period_notes
  for each row execute function private.log_changes();
create trigger payroll_touch after insert or delete or update or truncate on public.payroll_period_notes
  for each statement execute function private.payroll_touch();

alter table public.payroll_periods drop column note;

drop policy if exists payroll_periods_read on public.payroll_periods;
create policy payroll_periods_read on public.payroll_periods for select to authenticated
  using ((select private.sees_module('payroll', array['payroll.exceptions'])));

commit;
