/*
 * Permissions, part 3: payroll setup tables that hold typed notes.
 *
 * Owner's rule: notes people type in payroll are hidden whole from anyone who can't see
 * all pay. The app hides them on these setup pages, but these tables were readable with
 * the person's own session, so the notes could be read straight from the database. Like
 * the other tables holding typed notes, they are now readable directly only by people who
 * see all pay; everyone else is served by the server, which checks first and hides notes.
 *
 * The three field-gated tables below keep their own field and gain the same all-pay rule,
 * because their typed reason and note columns follow it.
 */
begin;

create or replace function pg_temp.gate(t text, cond text) returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on public.%I', t || '_read', t);
  execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, cond);
end;
$$;

select pg_temp.gate('payroll_units',               $c$(select private.can('payroll.setup', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_locations',           $c$(select private.can('payroll.setup', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_manager_assignments', $c$(select private.can('payroll.setup', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_invoice_targets',     $c$(select private.can('payroll.setup', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_properties',          $c$(select private.can('payroll.setup', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_periods',             $c$(select private.can('payroll.runs', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_rates',               $c$(select private.can('payroll.setup', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_ctsavings_roster',    $c$(select private.can('payroll.people', 'view')) and (select private.sees_all_pay())$c$);
select pg_temp.gate('payroll_employee_settings',   $c$(select private.can('payroll.people', 'view')) and (select private.sees_all_pay())$c$);

commit;
