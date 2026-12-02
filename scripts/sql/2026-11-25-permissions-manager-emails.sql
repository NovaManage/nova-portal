/*
 * Permissions: "an admin" on Payroll's notices means someone who manages permissions (owner, Nov 2026).
 *
 * Payroll setup warns when no administrator's own address gets the payroll notices. It picked the
 * administrators by the old role (profiles.role = 'admin'), which decides nothing any more. The
 * database now says whose they are: the active people who manage permissions. Only their email
 * addresses, and only to someone who can see Payroll setup › Emails and notices.
 */
begin;

-- Step 7 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 6) then
    raise exception 'Apply the pages-and-parts migrations in order: step 6 (2026-11-25-permissions-portal-readers.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 7) then
    raise exception 'Step 7 (2026-11-25-permissions-manager-emails.sql) is already applied.';
  end if;
end $$;

create or replace function public.permission_manager_emails()
returns setof text language sql stable security definer set search_path = public as $$
  select p.email from profiles p
   where p.active and p.email is not null and private.manages_permissions(p.id)
     and private.can('payroll.setup.emails', 'view');
$$;
revoke execute on function public.permission_manager_emails() from public, anon;
grant execute on function public.permission_manager_emails() to authenticated;

insert into private.perm_migrations (step, name) values (7, '2026-11-25-permissions-manager-emails.sql');

commit;
