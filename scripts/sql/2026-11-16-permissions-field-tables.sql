/*
 * Permissions, part 3: tables with sensitive columns.
 *
 * An independent review found that some tables mix ordinary columns with sensitive ones
 * (an employee's hourly rate, a rate's value, a call's transcript, a claim adjuster's
 * contact). Row level security can't hide a column, so someone with View on the area but
 * not on the field could read the value straight from the database API, around the
 * portal's own stripping.
 *
 * So each of these tables is now readable with the person's own session only if they hold
 * its sensitive fields. Anyone else gets the rows from the server, which checks the area
 * first and strips those columns (lib/permissions/pay-reader.ts). The same rule the four
 * all-pay tables follow. Writes are unchanged.
 *
 * The time-card reviewer still sees each person's gas Yes/No on their own review page: that
 * page is built by the server for them (reviewerView), not read from these tables.
 */
begin;

create or replace function pg_temp.gate(t text, cond text) returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on public.%I', t || '_read', t);
  execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, cond);
end;
$$;

select pg_temp.gate('payroll_employees', $c$(select private.can('payroll.people', 'view'))
  and (select private.can('payroll.people.payroll_employees.hourly_rate', 'view'))$c$);
select pg_temp.gate('payroll_rates', $c$(select private.can('payroll.setup', 'view'))
  and (select private.can('payroll.setup.payroll_rates.value', 'view'))$c$);
select pg_temp.gate('payroll_wc_types', $c$(select private.can('payroll.setup', 'view'))
  and (select private.can('payroll.setup.payroll_wc_types.rate_per_100', 'view'))$c$);
select pg_temp.gate('payroll_ctsavings_roster', $c$(select private.can('payroll.people', 'view'))
  and (select private.can('payroll.people.payroll_ctsavings_roster.contribution_pct', 'view'))
  and (select private.can('payroll.people.payroll_ctsavings_roster.flat_amount', 'view'))$c$);
select pg_temp.gate('payroll_employee_settings', $c$(select private.can('payroll.people', 'view'))
  and (select private.can('payroll.people.payroll_employee_settings.gas_eligible', 'view'))$c$);
select pg_temp.gate('payroll_employee_work_state', $c$(select private.can('payroll.exceptions', 'view'))
  and (select private.can('payroll.exceptions.payroll_employee_work_state.sui_code', 'view'))$c$);
select pg_temp.gate('payroll_run_adjustments', $c$(select private.can('payroll.runs', 'view'))
  and (select private.sees_all_pay())$c$);
select pg_temp.gate('collections_calls', $c$(select private.can('collections.cases', 'view'))
  and (select private.can('collections.cases.collections_calls.transcript', 'view'))
  and (select private.can('collections.cases.collections_calls.recorded', 'view'))
  and (select private.can('collections.cases.collections_calls.tenant_number', 'view'))$c$);
select pg_temp.gate('claims', $c$(select private.can('insurance.claims', 'view'))
  and (select private.can('insurance.claims.claims.adjuster_email', 'view'))
  and (select private.can('insurance.claims.claims.adjuster_phone', 'view'))$c$);

commit;
