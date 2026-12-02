/**
 * Writes scripts/sql/2026-11-25-permissions-shared-reads.sql from lib/permissions/pages.ts: every
 * table's row level security moved from areas to pages and parts (docs/permissions-plan.md §4.4).
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/permissions-pages-policies.mts \
 *     > scripts/sql/2026-11-25-permissions-shared-reads.sql
 *
 * Policies are rewritten in place, not replaced, so whatever else they hold stays: the property
 * limit (restrictive _scope policies are not touched), Pay and rates (sees_all_pay), actions, and
 * row conditions. In each permissive policy of a table, the check on the table's old area becomes:
 *   View  → any part that shows the table (its owner and every part that reads it, rule 2), and for
 *           a reference list, any page of its module (or any page at all);
 *   Edit  → Edit on the part that owns it.
 */
import { AREAS } from '@/lib/permissions/catalog';
import { PAGES as PAGES_NOW, REFERENCE, tableRules } from '@/lib/permissions/pages';
import { AREA_TABLES_REMOVED_LATER, MADE_LATER, pagesAsOfNov25 } from './permissions-made-later.mts';

/* The applied file was written from the catalog as it was on Nov 25 (scripts/permissions-made-later.mts). */
const { owner: TABLE_OWNER, writers: WRITERS, readersOf } = tableRules(pagesAsOfNov25(PAGES_NOW));

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (xs: string[]) => `array[${xs.map(q).join(', ')}]`;

/** The area each table's policies check today (catalog, plus tables added after it). */
const OLD_AREA = new Map<string, string>(AREAS.flatMap((a) => [...a.tables, ...(AREA_TABLES_REMOVED_LATER[a.key] ?? [])]
  .map((t) => [t, a.key] as [string, string])));
for (const [t, a] of Object.entries({
  rm_properties: 'admin.properties', compliance_tech_inspections: 'compliance.technicians', payroll_period_notes: 'payroll.runs',
  payroll_run_demos: 'payroll.runs', rec_submission_items: 'insurance.recommendations', property_group_members: 'insurance.lists',
  collections_previews: 'collections.review', renewal_briefs: 'insurance.renewals', renewal_comparisons: 'insurance.renewals',
  renewal_side_by_side: 'insurance.renewals', renewal_runs: 'insurance.renewals', quote_comparisons: 'insurance.renewals',
  recommendation_documents: 'insurance.recommendations', collections_share_sessions: 'collections.performance',
})) if (!OLD_AREA.has(t)) OLD_AREA.set(t, a);

/* Rule 2's reads: a part that shows a table without owning it, or a module whose pages all read it. */
const RULE2 = [...TABLE_OWNER.keys()].filter((t) => !(t in MADE_LATER)).sort().flatMap((t) => [
  ...readersOf(t).filter((r) => r !== TABLE_OWNER.get(t)).map((r) => `(${q(t)}, ${q(r)})`),
  ...(REFERENCE[t] ? [`(${q(t)}, ${q(`module:${REFERENCE[t]}`)})`] : []),
]);
export const RULE2_BLOCK = `-- The data-level proof (security review M1): as each person, how many rows of each table they can read,
-- before the rewrite and after it. More rows afterwards is refused unless rule 2 explains it: they hold a
-- part that shows the table, or it is a reference list of a module they work in (or of any page).
create temp table perm_rule2 (tbl text, reader text) on commit drop;
insert into perm_rule2 values
${RULE2.join(',\n')};
create temp table perm_seen (id uuid, tbl text, phase text, n bigint) on commit drop;
create or replace function pg_temp.count_as_everyone(phase text) returns void language plpgsql as $c$
declare p record; t text; k bigint; ns bigint[]; ts text[]; me text := current_user;
  tbls text[] := (select array_agg(tbl order by tbl) from perm_rls);
begin
  for p in select id from public.profiles where active loop
    ns := '{}'; ts := '{}';
    perform set_config('request.jwt.claims', json_build_object('sub', p.id, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    foreach t in array tbls loop
      begin
        execute format('select count(*) from public.%I', t) into k;
      exception when insufficient_privilege then k := 0;
      end;
      ns := ns || k; ts := ts || t;
    end loop;
    perform set_config('role', me, true);
    perform set_config('request.jwt.claims', '', true);
    insert into perm_seen select p.id, x.t, phase, x.n from unnest(ts, ns) as x(t, n);
  end loop;
end $c$;
select pg_temp.count_as_everyone('before');
`;
export const RULE2_PROOF = `
-- The data-level proof: nobody reads more of any table than rule 2 gives them.
select pg_temp.count_as_everyone('after');
do $$
declare bad text;
begin
  select string_agg(p.full_name || ' ' || a.tbl || ' ' || b.n || '→' || a.n, '; ') into bad
    from perm_seen a join perm_seen b on b.id = a.id and b.tbl = a.tbl and b.phase = 'before'
    join public.profiles p on p.id = a.id
   where a.phase = 'after' and a.n > b.n
     and not exists (select 1 from perm_rule2 r where r.tbl = a.tbl and (
           (r.reader not like 'module:%' and private.perm_rank(private.perm_level_for(a.id, r.reader)) >= 1)
        or (r.reader = 'module:any' and exists (select 1 from public.perm_catalog c where c.kind = 'page' and c.module <> 'admin'
                                                  and private.perm_rank(private.perm_level_for(a.id, c.key)) >= 1))
        or (r.reader like 'module:%' and r.reader <> 'module:any' and exists (select 1 from public.perm_catalog c
              where c.kind = 'page' and c.module = substr(r.reader, 8) and private.perm_rank(private.perm_level_for(a.id, c.key)) >= 1))));
  if bad is not null then raise exception 'The new read rules would show people more than rule 2 gives: %', left(bad, 3000); end if;
end $$;
`;

const rows: string[] = [];
for (const [table, area] of OLD_AREA) {
  if (table === 'change_log' || table === 'portal_credentials' || table === 'ai_usage') continue;
  const owner = TABLE_OWNER.get(table);
  if (!owner) throw new Error(`No part owns ${table}`);
  const readers = readersOf(table);
  const ref = REFERENCE[table];
  const view = `(private.can_any(${arr(readers)}, 'view')${ref ? ` or ${ref === 'any' ? 'private.works_in_a_module()' : `private.sees_module(${q(ref)})`}` : ''})`;
  const edit = WRITERS[table] ? `private.can_any(${arr(WRITERS[table])}, 'edit')` : `private.can(${q(owner)}, 'edit')`;
  rows.push(`(${q(table)}, ${q(area)}, ${q(view)}, ${q(edit)})`);
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(`/*
 * Permissions: pages and parts, step 3 of 4. Row level security on pages and parts.
 * Generated by scripts/permissions-pages-policies.mts from lib/permissions/pages.ts. Do not edit by hand.
 *
 * Until now each table belonged to one area, and a page that needed another area's table (the
 * settings, a case's PM note, the run types) broke or quietly showed defaults for anyone without
 * that area. The owner's rule 2: no page or part is restricted by another page's permission. So:
 *   - a table is readable by anyone who can see a part that shows it (lib/permissions/pages.ts:
 *     its owner and every part that reads it); a reference list (names, pickers, the property list,
 *     each module's settings) by anyone with a page in its module, or any page;
 *   - a table is written only with Edit on the part that owns it (a settings row: any of its sections,
 *     each section's fields are checked on the server);
 *   - a part at None hides its tables in the database too, not only on screen.
 * Policies are rewritten in place, so everything else in them stays (the property limit, Pay and
 * rates, actions, row conditions). The time-card reviewer holds no page, so no policy lets her in:
 * her pages read and write through the server (check-security rule 7).
 *
 * The checks used here look up one key at a time (private.perm_level_one), so each is quick.
 */
begin;

-- Any of several keys, one at a time (fast); any page of a module; any page at all.
create or replace function private.can_any(ks text[], need text default 'view')
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from unnest(ks) k
                  where private.perm_rank(private.perm_level_for(auth.uid(), k)) >= private.perm_rank(need));
$$;
create or replace function private.sees_module(m text, but_not text[] default '{}') returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from perm_catalog c where c.kind = 'page' and c.module = m and c.key <> all (but_not)
                    and private.perm_rank(private.perm_level_for(auth.uid(), c.key)) >= 1);
$$;
create or replace function private.works_in_a_module()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perm_catalog c where c.kind = 'page' and c.module <> 'admin'
                    and private.perm_rank(private.perm_level_for(auth.uid(), c.key)) >= 1);
$$;

create temp table perm_rls (tbl text, area text, view_expr text, edit_expr text) on commit drop;
insert into perm_rls values
${rows.join(',\n')};

${RULE2_BLOCK}
do $$
declare r record; pol record; qual text; chk text; v text; e text;
begin
  for r in select * from perm_rls loop
    for pol in select * from pg_policies where schemaname = 'public' and tablename = r.tbl and permissive = 'PERMISSIVE' loop
      qual := pol.qual; chk := pol.with_check;
      v := 'private.can(' || quote_literal(r.area) || '::text, ''view''::text)';
      e := 'private.can(' || quote_literal(r.area) || '::text, ''edit''::text)';
      qual := replace(replace(qual, v, r.view_expr), e, r.edit_expr);
      chk := replace(replace(chk, v, r.view_expr), e, r.edit_expr);
      -- A second older area in the same rule (the data stamp named Pay runs and Time-card exceptions).
      qual := replace(qual, 'private.can(''payroll.exceptions''::text, ''view''::text)', r.view_expr);
      -- A pay period's dates were "any Payroll area but the reviewer's" (2026-11-22): now any Payroll page.
      qual := replace(qual, 'private.sees_module(''payroll''::text, ARRAY[''payroll.exceptions''::text])', r.view_expr);
      -- The payroll emails are their own section now; "Change payroll settings" was the employees'.
      if r.tbl in ('payroll_settings', 'payroll_options') then
        qual := replace(qual, '( SELECT private.can(''payroll.manage_settings''::text, ''allow''::text) AS can)', 'true');
        chk := replace(chk, '( SELECT private.can(''payroll.manage_settings''::text, ''allow''::text) AS can)', 'true');
      end if;
      if qual is distinct from pol.qual or chk is distinct from pol.with_check then
        execute format('alter policy %I on public.%I %s %s', pol.policyname, r.tbl,
          case when qual is not null then 'using (' || qual || ')' else '' end,
          case when chk is not null then 'with check (' || chk || ')' else '' end);
      end if;
    end loop;
  end loop;
end $$;

${RULE2_PROOF}
-- Every permissive policy on these tables now names a page or part, never an older area alone.
do $$
declare bad text;
begin
  select string_agg(distinct p.tablename || ': ' || m[1], ', ') into bad
    from pg_policies p cross join lateral regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                                                         'private\\.can\\(''([a-z_.]+)''::text, ''(?:view|edit)''::text\\)', 'g') m
    join perm_rls r on r.tbl = p.tablename
    join public.perm_catalog c on c.key = m[1] and c.derived and c.kind = 'area'
   where p.schemaname = 'public' and p.permissive = 'PERMISSIVE';
  if bad is not null then raise exception 'Policies still checking an older area: %', bad; end if;
end $$;

-- The change log: Insurance rows with Change log › Insurance changes, payroll rows with › Payroll
-- changes. Claims rows keep needing the adjuster contact to be read whole (claims.adjuster now).
do $$
declare pol record; qual text;
begin
  for pol in select * from pg_policies where schemaname = 'public' and tablename = 'change_log' and permissive = 'PERMISSIVE' loop
    qual := replace(replace(pol.qual,
      'private.can(''payroll.runs''::text, ''view''::text)', 'private.can(''insurance.changelog.payroll''::text, ''view''::text)'),
      'private.can(''insurance.policies''::text, ''view''::text)', 'private.can(''insurance.changelog.insurance''::text, ''view''::text)');
    qual := replace(qual, 'private.can(''insurance.claims''::text, ''view''::text)', 'private.can(''insurance.changelog.insurance''::text, ''view''::text)');
    if qual is distinct from pol.qual then execute format('alter policy %I on public.change_log using (%s)', pol.policyname, qual); end if;
  end loop;
end $$;

-- The AI budget: anyone who can open a page may read what was spent and log their own call; the cap
-- is set with Renewals › Reminder settings (owner, answer 7).
do $$
declare pol record; qual text; chk text;
begin
  for pol in select * from pg_policies where schemaname = 'public' and tablename in ('ai_usage', 'ai_settings') and permissive = 'PERMISSIVE' loop
    qual := replace(replace(pol.qual, 'private.can(''admin.ai''::text, ''view''::text)', 'private.works_in_a_module()'),
                    'private.can(''admin.ai''::text, ''edit''::text)', 'private.can(''insurance.renewals.reminders''::text, ''edit''::text)');
    chk := replace(replace(pol.with_check, 'private.can(''admin.ai''::text, ''view''::text)', 'private.works_in_a_module()'),
                   'private.can(''admin.ai''::text, ''edit''::text)', 'private.can(''insurance.renewals.reminders''::text, ''edit''::text)');
    if qual is distinct from pol.qual or chk is distinct from pol.with_check then
      execute format('alter policy %I on public.%I %s %s', pol.policyname, pol.tablename,
        case when qual is not null then 'using (' || qual || ')' else '' end,
        case when chk is not null then 'with check (' || chk || ')' else '' end);
    end if;
  end loop;
end $$;

-- Files: a policy's documents with the parts that show them; a case's files with its details and filings.
do $$
declare pol record; qual text; chk text;
begin
  for pol in select * from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'PERMISSIVE' loop
    qual := pol.qual; chk := pol.with_check;
    qual := replace(qual, 'private.can(''insurance.policies''::text, ''view''::text)',
      'private.can_any(ARRAY[''insurance.policies.documents'', ''insurance.recommendations.letters'', ''insurance.renewals.work''], ''view'')');
    chk := replace(chk, 'private.can(''insurance.policies''::text, ''edit''::text)', 'private.can(''insurance.policies.documents''::text, ''edit''::text)');
    qual := replace(qual, 'private.can(''insurance.policies''::text, ''edit''::text)', 'private.can(''insurance.policies.documents''::text, ''edit''::text)');
    qual := replace(qual, 'private.can(''collections.cases''::text, ''view''::text)',
      'private.can_any(ARRAY[''collections.cases.details'', ''collections.cases.filings''], ''view'')');
    chk := replace(chk, 'private.can(''collections.cases''::text, ''edit''::text)',
      'private.can_any(ARRAY[''collections.cases.details'', ''collections.cases.filings''], ''edit'')');
    if qual is distinct from pol.qual or chk is distinct from pol.with_check then
      execute format('alter policy %I on storage.objects %s %s', pol.policyname,
        case when qual is not null then 'using (' || qual || ')' else '' end,
        case when chk is not null then 'with check (' || chk || ')' else '' end);
    end if;
  end loop;
end $$;

commit;`);
