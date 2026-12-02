/*
 * Permissions: the reviewer switch is read with everything else (owner, Nov 2026).
 *
 * Every page load reads my_permissions() once (middleware, layouts, the rail). The time-card reviewer
 * switch decides which pages open too (/review), so it is returned there as one more row,
 * 'time_card_reviewer' = 'allow' or 'none', for the signed-in person (and by permissions_of for the
 * Permissions screen). It is not in perm_catalog: nothing can grant it but the switch itself, and no
 * row level security rule can name it (check-security rule 7).
 */
begin;

-- Step 5 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 4) then
    raise exception 'Apply the pages-and-parts migrations in order: step 4 (2026-11-25-permissions-no-roles.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 5) then
    raise exception 'Step 5 (2026-11-25-permissions-reviewer-key.sql) is already applied.';
  end if;
end $$;

create or replace function public.my_permissions()
returns table (key text, level text)
language sql stable security definer set search_path = public as $$
  select key, level from private.perm_levels_for(auth.uid())
  union all
  select 'time_card_reviewer', case when p.active and p.time_card_reviewer then 'allow' else 'none' end
    from profiles p where p.id = auth.uid();
$$;

create or replace function public.permissions_of(uid uuid)
returns table (key text, level text, source text)
language sql stable security definer set search_path = public as $$
  select * from private.perm_levels_for(uid) where private.is_perm_admin()
  union all
  select 'time_card_reviewer', case when p.active and p.time_card_reviewer then 'allow' else 'none' end, 'switch'
    from profiles p where p.id = uid and private.is_perm_admin();
$$;

insert into private.perm_migrations (step, name) values (5, '2026-11-25-permissions-reviewer-key.sql');

commit;
