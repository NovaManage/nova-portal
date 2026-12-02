/*
 * Permissions: an Office editor keeps "Start a test case" (owner, Nov 18, 2026).
 *
 * Starting a test case writes the test tenant's NTQ to Rent Manager, so it needs Edit on Collections
 * setup (owner's rule: Rent Manager writes need Edit on their page). An Office editor saw Collections
 * setup at View, and would have lost it. The owner: give Collections setup › Testing at Edit, and
 * nothing else changes. A part can't be above its page, so:
 *   - Office editor: Collections setup at Edit, every section but Testing at View, Testing at Edit
 *     (so "Start a test case", already allowed on the role, works again);
 *   - Testing writes nothing of the settings row itself: the row's writers become the five real
 *     sections only, and the server saves the test tenant after checking Testing (setTestTenant). So
 *     Edit on Testing changes no other setting, in the app or straight through the database.
 *
 * Live: Carmen Holt (Office editor, Collections) is the one person this changes. The proof at the end
 * refuses to commit if anyone else, or anything else, changes.
 *
 * Apply after 2026-11-25-permissions-limited-key.sql.
 */
begin;

-- Step 10 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 9) then
    raise exception 'Apply the pages-and-parts migrations in order: step 9 (2026-11-25-permissions-limited-key.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 10) then
    raise exception 'Step 10 (2026-11-25-permissions-office-editor-testing.sql) is already applied.';
  end if;
end $$;

create temp table perm_before_testing on commit drop as
select p.id, l.key, l.level from public.profiles p cross join lateral private.perm_levels_for(p.id) l where p.active;

-- The role.
update public.perm_template_grants set level = 'edit'
 where template_key = 'office_editor' and perm_key = 'collections.settings';
insert into public.perm_template_grants (template_key, perm_key, level)
select 'office_editor', k, 'view' from unnest(array['collections.settings.timeline', 'collections.settings.people',
  'collections.settings.letters', 'collections.settings.payments', 'collections.settings.automation']) k
on conflict (template_key, perm_key) do update set level = excluded.level;

-- The settings row is written by its five sections, never by Testing alone.
do $$
declare pol record; q text; c text;
  old_w text := 'private.can_any(ARRAY[''collections.settings.timeline''::text, ''collections.settings.people''::text, ''collections.settings.letters''::text, ''collections.settings.payments''::text, ''collections.settings.automation''::text, ''collections.settings.testing''::text], ''edit''::text)';
  new_w text := 'private.can_any(ARRAY[''collections.settings.timeline'', ''collections.settings.people'', ''collections.settings.letters'', ''collections.settings.payments'', ''collections.settings.automation''], ''edit'')';
begin
  for pol in select * from pg_policies where schemaname = 'public' and tablename = 'collections_settings'
                                         and permissive = 'PERMISSIVE' and cmd <> 'SELECT' loop
    q := replace(pol.qual, old_w, new_w);
    c := replace(pol.with_check, old_w, new_w);
    if q is distinct from pol.qual or c is distinct from pol.with_check then
      execute format('alter policy %I on public.collections_settings %s %s', pol.policyname,
        case when q is not null then 'using (' || q || ')' else '' end,
        case when c is not null then 'with check (' || c || ')' else '' end);
    end if;
  end loop;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'collections_settings'
              and permissive = 'PERMISSIVE' and cmd <> 'SELECT'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%collections.settings.testing%') then
    raise exception 'Collections setup › Testing can still write the settings row.';
  end if;
end $$;

insert into public.perm_audit (actor, profile_id, what, perm_key, before, after, note)
values (null, null, 'role_changed', 'office_editor', 'collections.settings view', 'collections.settings edit; Testing edit; other sections view',
        'An Office editor keeps Start a test case (owner, Nov 18, 2026)');

/* The proof: the only changes are, for people on Office editor who see Collections setup unlimited and
   have no setting of their own there, Collections setup View → Edit, its Testing part View → Edit, and
   Start a test case None → Allowed. Nothing else, for anyone. */
do $$
declare bad text;
begin
  select string_agg(p.email || ' ' || b.key || ' ' || b.level || '→' || coalesce(a.level, 'none'), '; ') into bad
    from perm_before_testing b
    join public.profiles p on p.id = b.id
    left join lateral (select level from private.perm_levels_for(b.id) n where n.key = b.key) a on true
   where b.level is distinct from coalesce(a.level, 'none')
     and not (p.perm_template = 'office_editor'
              and ((b.key in ('collections.settings', 'collections.settings.testing') and b.level = 'view' and a.level = 'edit')
                   or (b.key = 'collections.setup_test_case' and b.level = 'none' and a.level = 'allow')));
  if bad is not null then raise exception 'This would change more than the owner approved: %', left(bad, 3000); end if;
end $$;

insert into private.perm_migrations (step, name) values (10, '2026-11-25-permissions-office-editor-testing.sql');

commit;
