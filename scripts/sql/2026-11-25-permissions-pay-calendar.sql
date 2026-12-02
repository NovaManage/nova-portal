/*
 * Permissions: the pay calendar writes the pay periods (owner, Nov 2026).
 *
 * Payroll setup › Pay calendar adds, changes and removes pay periods. They belong to Pay runs ›
 * Approvals, posting and close (a closed run opens the next one), so until now only Edit there
 * could write them: the calendar was restricted by another page's permission (owner's rule 2).
 * Either part's Edit now writes them (lib/permissions/pages.ts: the calendar's alsoWrites). The
 * typed note still needs Pay and rates too, as every typed payroll note does.
 */
begin;

-- Step 8 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 7) then
    raise exception 'Apply the pages-and-parts migrations in order: step 7 (2026-11-25-permissions-manager-emails.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 8) then
    raise exception 'Step 8 (2026-11-25-permissions-pay-calendar.sql) is already applied.';
  end if;
end $$;

do $$
declare pol record; qual text; chk text;
begin
  for pol in select * from pg_policies where schemaname = 'public' and tablename in ('payroll_periods', 'payroll_period_notes')
                                         and permissive = 'PERMISSIVE' and cmd <> 'SELECT' loop
    qual := replace(pol.qual, 'private.can(''payroll.runs.approvals''::text, ''edit''::text)',
      'private.can_any(ARRAY[''payroll.runs.approvals'', ''payroll.setup.calendar''], ''edit'')');
    chk := replace(pol.with_check, 'private.can(''payroll.runs.approvals''::text, ''edit''::text)',
      'private.can_any(ARRAY[''payroll.runs.approvals'', ''payroll.setup.calendar''], ''edit'')');
    if qual is distinct from pol.qual or chk is distinct from pol.with_check then
      execute format('alter policy %I on public.%I %s %s', pol.policyname, pol.tablename,
        case when qual is not null then 'using (' || qual || ')' else '' end,
        case when chk is not null then 'with check (' || chk || ')' else '' end);
    end if;
  end loop;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'payroll_periods'
                  and cmd = 'INSERT' and with_check like '%payroll.setup.calendar%') then
    raise exception 'The pay calendar still can''t add a pay period.';
  end if;
end $$;

insert into private.perm_migrations (step, name) values (8, '2026-11-25-permissions-pay-calendar.sql');

commit;
