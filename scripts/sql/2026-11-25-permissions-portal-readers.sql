/*
 * Permissions: who may get links into the portal in an email (owner, Nov 2026).
 *
 * Collections' emails carry portal links only when every recipient has an active login that can
 * open a Collections page (lib/collections-run.ts portalReaders). That used to be worked out in
 * the app from the permission tables, falling back to the old module switch, and with a person's
 * own session it saw only their own settings. Now the database answers, with the same resolver as
 * everything else: true when every address is an active person who can open a page of the module.
 * It says only yes or no, and only to the morning job (no one signed in) or someone who can open
 * that module themselves.
 */
begin;

-- Step 6 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 5) then
    raise exception 'Apply the pages-and-parts migrations in order: step 5 (2026-11-25-permissions-reviewer-key.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 6) then
    raise exception 'Step 6 (2026-11-25-permissions-portal-readers.sql) is already applied.';
  end if;
end $$;

create or replace function public.portal_readers(p_emails text[], p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select case when auth.uid() is not null and not private.sees_module(p_module) then false
              when coalesce(array_length(p_emails, 1), 0) = 0 then false
              else (select count(distinct lower(e)) from unnest(p_emails) e) = (
                     select count(distinct lower(p.email)) from profiles p
                      where lower(p.email) = any (select lower(e) from unnest(p_emails) e) and p.active
                        and exists (select 1 from perm_catalog c where c.kind = 'page' and c.module = p_module
                                      and private.perm_rank(private.perm_level_for(p.id, c.key)) >= 1)) end;
$$;
revoke execute on function public.portal_readers(text[], text) from public, anon;
grant execute on function public.portal_readers(text[], text) to authenticated, service_role;

insert into private.perm_migrations (step, name) values (6, '2026-11-25-permissions-portal-readers.sql');

commit;
