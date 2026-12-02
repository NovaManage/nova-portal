/*
 * Permissions, part 3: tables whose free text can carry pay.
 *
 * A second leak review found pay written into sentences that are stored and read back:
 * run history ("pays $350, bills $500"), the detail of an answered exception ("card
 * $22.00, Base $24.00", "401KP $45.00"), and the change log's old and new values for
 * payroll tables that hold rates (employees, rates, workers' comp classes, row edits).
 *
 * The app now stops writing amounts into history and answers and masks what is shown,
 * but older rows already hold them. So, like the pay tables, these are readable with the
 * person's own session only by people who see all pay; anyone else is served by the
 * server, which checks first and masks the text. Writes are unchanged.
 */
begin;

create or replace function pg_temp.gate(t text, cond text) returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on public.%I', t || '_read', t);
  execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, cond);
end;
$$;

select pg_temp.gate('payroll_run_events', $c$(select private.can('payroll.runs', 'view'))
  and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_exception_reviews', $c$(select private.can('payroll.exceptions', 'view'))
  and (select private.sees_all_pay())$c$);

-- Payroll rows of the change log show old and new values of every sensitive payroll field,
-- so they need all of them (sees_all_pay covers every sensitive payroll field).
-- Claims rows show the adjuster's email and phone, so they need Claims and both fields.
select pg_temp.gate('change_log', $c$(case
  when table_name like 'payroll\_%'
    then (select private.can('payroll.runs', 'view')) and (select private.sees_all_pay())
  when table_name in ('claims', 'claim_communications')
    then (select private.can('insurance.claims', 'view'))
     and (select private.can('insurance.claims.claims.adjuster_email', 'view'))
     and (select private.can('insurance.claims.claims.adjuster_phone', 'view'))
  else (select private.can('insurance.policies', 'view')) end)$c$);

commit;
