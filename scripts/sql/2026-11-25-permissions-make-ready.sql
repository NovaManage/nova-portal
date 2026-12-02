/*
 * Permissions: the make-ready board as a page with its part (Nov 2026).
 * Step 14 of the pages-and-parts migrations: apply after 2026-11-25-permissions-column-parts.sql.
 *
 * The board got its own permission on live after pages and parts were written
 * (scripts/sql/2026-11-30-compliance-make-ready-permission.sql, PR #96): compliance.make_ready and its
 * action compliance.change_tasks. Step 1 carries both, as a page and an action needing Edit, with each
 * person's level from their own setting. This adds the board's one part, The board, which owns its
 * tables, and moves the tables' rules onto it, so Edit on the part (not only the page) is what writes
 * them, as for every other table (check-security rule 11). Where step 1 already added the part
 * (a database that took this branch's step 1 after #96), the insert does nothing.
 */
begin;

do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 13) then
    raise exception 'Apply the pages-and-parts migrations in order: step 13 (2026-11-25-permissions-column-parts.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 14) then
    raise exception 'Step 14 (2026-11-25-permissions-make-ready.sql) is already applied.';
  end if;
  if not exists (select 1 from public.perm_catalog where key = 'compliance.make_ready' and kind = 'page') then
    raise exception 'The make-ready board is not a page here: apply 2026-11-30-compliance-make-ready-permission.sql first.';
  end if;
end $$;

insert into public.perm_catalog (key, kind, module, area_key, label, description, sensitive, sort, limited_cap, needs, default_off)
values ('compliance.make_ready.board', 'part', 'compliance', 'compliance.make_ready', 'The board',
        'The week plan, crews and units set aside.', false, 130, null, null, false)
on conflict (key) do nothing;
update public.perm_catalog set kind = 'action', area_key = 'compliance.make_ready', needs = 'edit'
 where key = 'compliance.change_tasks';

-- The board's tables: read with View on the part, written with Edit on it.
do $$
declare pol record; q text; c text;
begin
  for pol in select * from pg_policies where schemaname = 'public' and permissive = 'PERMISSIVE'
                and tablename in ('compliance_make_readies', 'compliance_mr_cards', 'compliance_mr_items',
                                  'compliance_mr_crews', 'compliance_mr_writes', 'compliance_mr_state') loop
    q := replace(replace(pol.qual, 'private.can(''compliance.make_ready''::text, ''view''::text)',
                         'private.can(''compliance.make_ready.board''::text, ''view''::text)'),
                 'private.can(''compliance.make_ready''::text, ''edit''::text)', 'private.can(''compliance.make_ready.board''::text, ''edit''::text)');
    c := replace(pol.with_check, 'private.can(''compliance.make_ready''::text, ''edit''::text)',
                 'private.can(''compliance.make_ready.board''::text, ''edit''::text)');
    if q is distinct from pol.qual or c is distinct from pol.with_check then
      execute format('alter policy %I on public.%I %s %s', pol.policyname, pol.tablename,
        case when q is not null then 'using (' || q || ')' else '' end,
        case when c is not null then 'with check (' || c || ')' else '' end);
    end if;
  end loop;
  if exists (select 1 from pg_policies where tablename like 'compliance_m%' and tablename <> 'compliance_move_outs'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%''compliance.make_ready''::text%') then
    raise exception 'A make-ready rule still checks the page instead of its part.';
  end if;
end $$;

insert into private.perm_migrations (step, name) values (14, '2026-11-25-permissions-make-ready.sql');

commit;
