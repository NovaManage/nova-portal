/*
 * Permissions, part 3: tables that hold notes people type in payroll.
 *
 * A typed note can say pay any way ("give him 350", "52k", "twenty-five an hour"), so
 * masking amounts out of it is never airtight. Owner's decision: anyone who can't see all
 * pay sees typed notes as "Note hidden". The app does that on read; these tables hold the
 * notes, so they are readable with the person's own session only by people who see all
 * pay. Everyone else is served by the server, which checks first and hides the notes.
 *
 *   payroll_run_guide      tick notes, override reasons, approval note, bills paid by hand
 *   payroll_approvals      the approver's question
 *   payroll_review_rows    the reviewer's needs-change notes (and each person's gas Yes/No)
 *   appwork_tub_jobs       why a job was left out or paid elsewhere
 *   appwork_tub_orders     the tub contractor's own notes, with what he says he is owed
 *   appwork_translations   the same notes, translated
 *
 * Writes are unchanged.
 */
begin;

create or replace function pg_temp.gate(t text, cond text) returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on public.%I', t || '_read', t);
  execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, cond);
end;
$$;

select pg_temp.gate('payroll_run_guide', $c$(select private.can('payroll.runs', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_approvals', $c$(select private.can('payroll.runs', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_review_rows', $c$(select private.can('payroll.exceptions', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('appwork_tub_jobs', $c$(select private.can('payroll.tubs', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('appwork_tub_orders', $c$(select private.can('payroll.tubs', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('appwork_translations', $c$(select private.can('payroll.tubs', 'view')) and (select private.sees_all_pay())$c$);

commit;
