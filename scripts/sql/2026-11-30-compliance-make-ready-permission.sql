/*
 * Compliance › Make-ready board gets its own permission (owner, Nov 18 2026).
 *
 * Until now the board was opened and changed under Move-out inspections. It becomes an area of its
 * own on Permissions, "Make-ready board" (None / View / Edit), with one action, "Change tasks in
 * AppWork" (adding a task, its day, who has it, complete, N/A, undo and comments: each one is written
 * to AppWork, an outside system).
 *
 * Nobody's access changes on the day: every template and every person's own setting gets the same
 * level on the new area as they have on Move-out inspections, and the action wherever that is Edit.
 * Each person's copied setting is written to the permissions audit with a note saying so. Then the
 * board's tables are read and changed under the new area.
 */
begin;

-- The catalog: the area beside Move-out inspections, the action after Refresh compliance data.
update public.perm_catalog set sort = sort + 1 where kind = 'area' and sort > 19;
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort)
values ('compliance.make_ready', 'area', 'compliance', null, null, 'Make-ready board',
        'Units being turned after their move-out inspection: their tasks in AppWork, crews, the week plan and units set aside.', false, 20)
on conflict (key) do nothing;
update public.perm_catalog set sort = sort + 1 where kind = 'action' and sort > 67;
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort)
values ('compliance.change_tasks', 'action', 'compliance', 'compliance.make_ready', null, 'Change tasks in AppWork',
        'Adds tasks to a unit''s card in AppWork, and changes their day, who has them, done or N/A, and comments.', false, 68)
on conflict (key) do nothing;

/* The permissions rewrite in progress (pages and parts, 2026-11-25-permissions-pages.sql and after) calls
   an area a "page" and gives an action the page level it needs. Where that rewrite is already applied,
   the board is a page and its action needs Edit on it; until then they are an area and its action.
   That rewrite lists every page by name, so it must list these two keys as well, or it retires them. */
do $$
declare rewritten boolean := false;
begin
  -- Asked only where the rewrite's table exists: a plain reference would fail where it doesn't.
  if to_regclass('private.perm_migrations') is not null then
    execute 'select exists (select 1 from private.perm_migrations where step = 1)' into rewritten;
  end if;
  if rewritten then
    update public.perm_catalog set kind = 'page' where key = 'compliance.make_ready';
    execute $q$update public.perm_catalog set needs = 'edit' where key = 'compliance.change_tasks'$q$;
  end if;
end $$;

-- Templates: the same level as on Move-out inspections; the action where that is Edit.
insert into public.perm_template_grants (template_key, perm_key, level)
select template_key, 'compliance.make_ready', level from public.perm_template_grants where perm_key = 'compliance.move_outs'
on conflict (template_key, perm_key) do nothing;
insert into public.perm_template_grants (template_key, perm_key, level)
select template_key, 'compliance.change_tasks', case when level = 'edit' then 'allow' else 'none' end
  from public.perm_template_grants where perm_key = 'compliance.move_outs'
on conflict (template_key, perm_key) do nothing;

-- People who differ from their template on Move-out inspections differ the same way here.
with copied as (
  insert into public.perm_overrides (profile_id, perm_key, level, note, set_by)
  select profile_id, 'compliance.make_ready', level, 'Copied from Move-out inspections when the make-ready board got its own permission', null
    from public.perm_overrides where perm_key = 'compliance.move_outs'
  on conflict (profile_id, perm_key) do nothing
  returning profile_id, perm_key, level, note)
insert into public.perm_audit (actor, profile_id, what, perm_key, before, after, note)
select null, profile_id, 'override', perm_key, null, level, note from copied;
with copied as (
  insert into public.perm_overrides (profile_id, perm_key, level, note, set_by)
  select profile_id, 'compliance.change_tasks', case when level = 'edit' then 'allow' else 'none' end,
         'Copied from Move-out inspections when the make-ready board got its own permission', null
    from public.perm_overrides where perm_key = 'compliance.move_outs'
  on conflict (profile_id, perm_key) do nothing
  returning profile_id, perm_key, level, note)
insert into public.perm_audit (actor, profile_id, what, perm_key, before, after, note)
select null, profile_id, 'override', perm_key, null, level, note from copied;

-- The board's tables, under the new area.
do $$
declare t text;
begin
  foreach t in array array['compliance_mr_cards', 'compliance_mr_items', 'compliance_mr_crews', 'compliance_make_readies',
                           'compliance_mr_writes', 'compliance_mr_state'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can(''compliance.make_ready'', ''view'')))', t || '_read', t);
  end loop;
end $$;

drop policy if exists compliance_make_readies_insert on public.compliance_make_readies;
create policy compliance_make_readies_insert on public.compliance_make_readies for insert to authenticated
  with check ((select private.can('compliance.make_ready', 'edit')));
drop policy if exists compliance_make_readies_update on public.compliance_make_readies;
create policy compliance_make_readies_update on public.compliance_make_readies for update to authenticated
  using ((select private.can('compliance.make_ready', 'edit'))) with check ((select private.can('compliance.make_ready', 'edit')));
drop policy if exists compliance_mr_crews_insert on public.compliance_mr_crews;
create policy compliance_mr_crews_insert on public.compliance_mr_crews for insert to authenticated
  with check ((select private.can('compliance.make_ready', 'edit')));
drop policy if exists compliance_mr_crews_update on public.compliance_mr_crews;
create policy compliance_mr_crews_update on public.compliance_mr_crews for update to authenticated
  using ((select private.can('compliance.make_ready', 'edit'))) with check ((select private.can('compliance.make_ready', 'edit')));

commit;
