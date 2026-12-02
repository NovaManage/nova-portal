/*
 * Permissions: my_permissions also says whether the person is limited to certain properties.
 *
 * A page or part capped 'part' (a run, a policy) shows a limited person only their properties' part,
 * and only on the pages built to cut it down. The pages that read the whole (a run's time-card
 * exceptions, its comparison) must stay closed to them, as refusal() refuses those reads. The menu and
 * the middleware decide that from my_permissions, so it now carries 'property_limited' = 'allow' for a
 * limited person, beside the reviewer switch. Nothing can grant it: it is the person's limit itself.
 */
begin;

-- Step 9 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 8) then
    raise exception 'Apply the pages-and-parts migrations in order: step 8 (2026-11-25-permissions-pay-calendar.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 9) then
    raise exception 'Step 9 (2026-11-25-permissions-limited-key.sql) is already applied.';
  end if;
end $$;

create or replace function public.my_permissions()
returns table (key text, level text)
language sql stable security definer set search_path = public as $$
  select key, level from private.perm_levels_for(auth.uid())
  union all
  select 'time_card_reviewer', case when p.active and p.time_card_reviewer then 'allow' else 'none' end
    from profiles p where p.id = auth.uid()
  union all
  select 'property_limited', case when private.scope_all_for(auth.uid()) then 'none' else 'allow' end
   where auth.uid() is not null;
$$;

insert into private.perm_migrations (step, name) values (9, '2026-11-25-permissions-limited-key.sql');

commit;
