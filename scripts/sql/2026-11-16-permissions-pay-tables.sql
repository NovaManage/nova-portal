/*
 * Permissions, part 3 (database side): the tables that are mostly individual pay.
 *
 * Row level security hides rows, not parts of a row. These four tables hold little
 * besides pay (gross, net, rates, taxes, deductions, inside their JSON), so only people
 * who may see ALL of it read them directly. Everyone else who can see Pay runs gets the
 * same figures from the server, worked out in full and then stripped of what they may
 * not see (lib/permissions/redact.ts). The server reads them with the service-role
 * client only after checking the person's permission.
 *
 * Writes are unchanged: the rules for inserting and updating stay as part 2 set them.
 *
 * Also: Rent Manager posting amounts are owner bills, which the owner decided are not
 * sensitive, so they lose the sensitive mark and the templates stop hiding them.
 */
begin;

-- Every sensitive payroll field in the catalog, read from the catalog itself, so this can
-- never fall out of step with the app's own rule (seesAllPay in lib/permissions/redact.ts):
-- the run's pay figures, hourly and setup rates, workers' comp rates, MyCTSavings amounts,
-- gas eligibility, SUI codes and cost by person.
create or replace function private.sees_all_pay()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from perm_catalog c
     where c.kind = 'field' and c.sensitive and c.key like 'payroll.%'
       and not private.can(c.key, 'view'));
$$;
revoke execute on function private.sees_all_pay() from public, anon;
grant execute on function private.sees_all_pay() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['payroll_fc_snapshots', 'payroll_run_inputs', 'payroll_gl', 'payroll_ctsavings_uploads'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format($f$create policy %I on public.%I for select to authenticated
      using ((select private.can('payroll.runs', 'view')) and (select private.sees_all_pay()))$f$, t || '_read', t);
  end loop;
end $$;

update public.perm_catalog set sensitive = false where key = 'payroll.runs.payroll_rm_postings.amount';
delete from public.perm_template_grants where perm_key = 'payroll.runs.payroll_rm_postings.amount';

commit;
