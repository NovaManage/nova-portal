/*
 * Permissions, part 3: the last three typed-note columns in payroll.
 *
 * payroll_runs.note: nothing in the portal writes it and no run has one (checked on live
 * on 2026-11-16). Rather than gate every read of the runs table, the column is kept empty
 * from now on, so it can never hold a note that someone without all pay could read.
 *
 * payroll_wc_types and payroll_rm_location_checks hold typed notes (two and three today).
 * Like the other tables with typed payroll notes, they are readable with the person's own
 * session only by people who see all pay; everyone else is served by the server, which
 * checks first and hides the notes. Writes are unchanged.
 */
begin;

alter table public.payroll_runs drop constraint if exists payroll_runs_note_unused;
-- NOT VALID: applies to every new or changed row and leaves existing rows untouched (live has
-- none with a note; this never clears anyone's data).
alter table public.payroll_runs add constraint payroll_runs_note_unused check (note is null) not valid;

create or replace function pg_temp.gate(t text, cond text) returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on public.%I', t || '_read', t);
  execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, cond);
end;
$$;

select pg_temp.gate('payroll_wc_types', $c$(select private.can('payroll.setup', 'view'))
  and (select private.can('payroll.setup.payroll_wc_types.rate_per_100', 'view'))
  and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_rm_location_checks', $c$(select private.can('payroll.setup', 'view'))
  and (select private.sees_all_pay())$c$);

commit;
