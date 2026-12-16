/**
 * The owner's approved property structure, from the spreadsheet to a migration (owner, Dec 15 2026: the
 * owner reviews the final property, portfolio, group and building lists in a spreadsheet, and the live
 * change is a migration made from it). Export the sheet as CSV with these columns (any order, a header row):
 *
 *   type          part | member | status | own | not_a_property | counts_under | rename_group | remove_group |
 *                 no_other_parts
 *   location_id   the Rent Manager location (LocationID)
 *   rm_property   the Rent Manager PropertyID in that location
 *   part          for a part: its name path under the property, "North Wing > Building A"; for a member,
 *                 the part it holds, or empty for the whole property
 *   streets       for a part: its street addresses, separated by ";"
 *   group         for a member, rename_group or remove_group: the portfolio or group's name
 *   group_kind    for a member: portfolio | group
 *   status        for status: managed | insurance_only | not_managed; for a part: its own status, such as insurance_only
 *                 for a part kept only for the policies bound on it (no streets, so no unit lands in it)
 *   target_rm     for counts_under: the Rent Manager PropertyID it counts under, in the same location
 *   was           for rename_group: the group's name now; for a part: the name of the existing part under the same
 *                 Rent Manager property that it is (renamed and moved, keeping its id, so nothing pointing at it moves)
 *
 * A property with parts in the sheet keeps exactly those parts: any other part under it is deleted (what
 * points at it moves up). A part Insurance records point at stops the migration, naming it with its record counts,
 * for the owner to decide. A no_other_parts row (no other columns)
 * does the same for every other Rent Manager property: "not listed means one building, no parts". Last, every
 * unit, Collections case and review and Compliance move-out is placed again (private.structure_place_again).
 *
 * Every row names its Rent Manager location and property, so everything traces back to Rent Manager and
 * nothing top-level is made. The migration calls private.structure_part and private.structure_group
 * (2027-01-28-shared-property-structure.sql), which make what is missing, set each part's streets and each
 * group's members to exactly the sheet's, and stop the whole migration on any property not in the portal.
 * Groups the sheet doesn't name are left as they are.
 *
 *   npm run property:structure -- sheet.csv 2027-02-01            writes scripts/sql/2027-02-01-shared-property-structure-owner.sql
 *   npm run property:structure -- --dry-run sheet.csv 2027-02-01  writes its read-only dry run, scripts/sql/dry-run-property-structure-owner.sql
 *
 * Tried first on the test project; the parent session applies it to live.
 */
import { readFileSync, writeFileSync } from 'node:fs';

/** One CSV line set to rows: quotes, doubled quotes inside them and commas inside them. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  const [head, ...body] = rows;
  const keys = (head ?? []).map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (xs: string[]) => (xs.length ? `array[${xs.map(lit).join(', ')}]` : `array[]::text[]`);
const path = (s: string) => s.split('>').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
const id = (s: string, what: string, line: number) => {
  if (!/^\d+$/.test(s)) throw new Error(`Line ${line}: ${what} must be a whole number, not "${s}".`);
  return Number(s);
};

/** The migration's SQL for the sheet. Throws, naming the line, on anything it can't read. */
export function structureSql(csv: string, title = 'The property structure the owner approved'): string {
  const rows = parseCsv(csv);
  const parts: string[] = [];
  const keep = new Map<string, { loc: number; rm: number; names: Set<string> }>();
  const groups = new Map<string, { name: string; kind: string; members: string[] }>();
  const statuses: string[] = [];
  const own: string[] = [];
  const notProps: string[] = [];
  const counts: string[] = [];
  const renames: string[] = [];
  const removes: string[] = [];
  let noOtherParts = false;
  // What the sheet makes insurance only (a property's status, or a part's own): it is in no portfolio or group
  // (owner, Dec 15 2026), nor is anything under it, so a member row naming one stops the sheet.
  const ioTop = new Set<string>();
  const ioPart = new Set<string>();
  for (const r of rows) {
    const t = (r.type ?? '').toLowerCase();
    if ((r.status ?? '').toLowerCase() !== 'insurance_only') continue;
    if (t === 'status') ioTop.add(`${r.location_id}|${r.rm_property}`);
    if (t === 'part') for (const x of path(r.part ?? '')) ioPart.add(`${r.location_id}|${r.rm_property}|${x.toLowerCase()}`);
  }
  rows.forEach((r, i) => {
    const line = i + 2;
    const type = (r.type ?? '').toLowerCase();
    if (type === 'no_other_parts') { noOtherParts = true; return; }
    if (type === 'rename_group' || type === 'remove_group') {
      const name = (r.group ?? '').replace(/\s+/g, ' ').trim();
      if (!name) throw new Error(`Line ${line}: ${type} needs the group's name in "group".`);
      if (type === 'remove_group') { removes.push(`select private.structure_remove_group(${lit(name)});`); return; }
      const was = (r.was ?? '').replace(/\s+/g, ' ').trim();
      if (!was) throw new Error(`Line ${line}: rename_group needs the group's name now in "was".`);
      renames.push(`select private.structure_rename_group(${lit(was)}, ${lit(name)});`);
      return;
    }
    const loc = id(r.location_id ?? '', 'location_id', line);
    const rm = id(r.rm_property ?? '', 'rm_property', line);
    const p = path(r.part ?? '');
    if (type === 'part') {
      if (!p.length) throw new Error(`Line ${line}: a part needs its name in "part".`);
      const streets = (r.streets ?? '').split(';').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
      // "was": the existing part under the same Rent Manager property that this one is, renamed (it keeps its id).
      const was = (r.was ?? '').replace(/\s+/g, ' ').trim();
      if (was && was.toLowerCase() !== p[p.length - 1].toLowerCase()) parts.push(`select private.structure_rename_part(${loc}, ${rm}, ${lit(was)}, ${lit(p[p.length - 1])});`);
      parts.push(`select private.structure_part(${loc}, ${rm}, ${arr(p)}, ${arr(streets)});`);
      // A part kept only for the policies bound on it is insurance only (and carries no streets, so no unit lands in it).
      const ps = (r.status ?? '').toLowerCase();
      if (ps) {
        if (!['managed', 'insurance_only', 'not_managed'].includes(ps)) throw new Error(`Line ${line}: status is managed, insurance_only or not_managed, not "${r.status}".`);
        parts.push(`select private.structure_part_status(${loc}, ${rm}, ${lit(p[p.length - 1])}, ${lit(ps)});`);
      }
      const k = keep.get(`${loc}|${rm}`) ?? { loc, rm, names: new Set<string>() };
      for (const x of p) k.names.add(x);
      keep.set(`${loc}|${rm}`, k);
    } else if (type === 'member') {
      const name = (r.group ?? '').replace(/\s+/g, ' ').trim();
      const kind = (r.group_kind ?? '').toLowerCase();
      if (!name) throw new Error(`Line ${line}: a member needs the group's name in "group".`);
      if (ioTop.has(`${loc}|${rm}`) || p.some((x) => ioPart.has(`${loc}|${rm}|${x.toLowerCase()}`))) {
        throw new Error(`Line ${line}: ${p.length ? p.join(' > ') : `Rent Manager property ${rm} in location ${loc}`} is insurance only, so it can't be in ${name}: insurance-only properties and parts aren't in portfolios or groups.`);
      }
      if (kind !== 'portfolio' && kind !== 'group') throw new Error(`Line ${line}: group_kind is portfolio or group, not "${r.group_kind ?? ''}".`);
      const g = groups.get(name.toLowerCase()) ?? { name, kind, members: [] };
      if (g.kind !== kind) throw new Error(`Line ${line}: ${name} is a ${g.kind} above and a ${kind} here.`);
      g.members.push(JSON.stringify(p.length ? { loc, rm, path: p } : { loc, rm }));
      groups.set(name.toLowerCase(), g);
    } else if (type === 'status') {
      const st = (r.status ?? '').toLowerCase();
      if (!['managed', 'insurance_only', 'not_managed'].includes(st)) throw new Error(`Line ${line}: status is managed, insurance_only or not_managed, not "${r.status ?? ''}".`);
      statuses.push(`select private.structure_status(${loc}, ${rm}, ${lit(st)});`);
    } else if (type === 'own') {
      own.push(`select private.structure_own(${loc}, ${rm});`);
    } else if (type === 'not_a_property') {
      notProps.push(`select private.structure_not_a_property(${loc}, ${rm});`);
    } else if (type === 'counts_under') {
      const target = id(r.target_rm ?? '', 'target_rm', line);
      if (target === rm) throw new Error(`Line ${line}: a property can't count under itself.`);
      counts.push(`select private.structure_counts_under(${loc}, ${rm}, ${target});`);
    } else {
      throw new Error(`Line ${line}: type is part, member, status, own, not_a_property, counts_under, rename_group, remove_group or no_other_parts, not "${r.type ?? ''}".`);
    }
  });
  const only = [...keep.values()].map((k) => `select private.structure_only_parts(${k.loc}, ${k.rm}, ${arr([...k.names])});`);
  const listed = [...keep.values()].map((k) => `(${k.loc}, ${k.rm})`);
  const everyOther = noOtherParts ? `
-- Not listed means one building, no parts: every other Rent Manager property keeps no parts (except one Insurance
-- records point at, which stays).
do $structure$
declare r record;
begin
  for r in select rm_location_id as loc, rm_property_id as rm from properties
            where parent_property_id is null and rm_property_id is not null
              and exists (select 1 from properties c where c.parent_property_id = properties.id)
              ${listed.length ? `and (rm_location_id, rm_property_id) not in (${listed.join(', ')})` : ''}
  loop
    perform private.structure_only_parts(r.loc, r.rm, '{}');
  end loop;
end $structure$;
` : '';
  const groupSql = [...groups.values()].map((g) =>
    `select private.structure_group(${lit(g.name)}, ${lit(g.kind)}, ${lit(`[${g.members.join(', ')}]`)}::jsonb);`);
  return `/*
  ${title} (generated by scripts/property-structure-sql.mts from the owner's sheet: ${parts.length} part${parts.length === 1 ? '' : 's'},
  ${groups.size} portfolio${groups.size === 1 ? '' : 's'} and group${groups.size === 1 ? '' : 's'}, ${statuses.length} status${statuses.length === 1 ? '' : 'es'}). Each row names its Rent Manager location and
  property; a property not in the portal stops the whole migration. Apply after the shared property migrations
  (2027-01-28 to 2027-01-30) and the Collections session's 2027-01-26-collections-unit-parts.sql, on the test
  project first only if it has these Rent Manager properties, then live; run check-security.sql after.
*/
begin;

-- Statuses: insured but not managed, no longer managed; the company's own; not a property; counts under another.
${[...statuses, ...own, ...notProps, ...counts].join('\n')}

-- Building breakdowns: each part by its name path under its Rent Manager property, with its street addresses
-- (a part already under that property, at any level, is reused and moved, keeping its id).
${parts.join('\n')}

-- Each listed property keeps exactly its listed parts.
${only.join('\n')}
${everyOther}
-- Portfolios and groups: renamed, removed, then each holds exactly these properties and parts.
${[...renames, ...removes].join('\n')}
${groupSql.join('\n')}

-- Every unit into its part by street, then cases, reviews and move-outs from their units.
select private.structure_place_again();

commit;
`;
}

/**
 * A dry run of the sheet's migration on a database as it is: SELECTs only, in a read-only transaction, needing none of
 * the structure functions, so it runs on live before anything is applied (parent, Dec 15 2026: "send me the dry-run
 * counts from live, read-only, before any apply"). One result, section | item | detail; "missing", "blocked" and
 * "needs a decision" are what would stop the migration. Street keys are private.street_key, written out.
 */
export function dryRunSql(csv: string, migration = 'the property structure migration'): string {
  const rows = parseCsv(csv);
  const num = (x: string | undefined) => (x && /^\d+$/.test(x) ? Number(x) : null);
  // What each Rent Manager property the sheet names must be: in the portal (parts, groups, the company's own, counts
  // under), in the portal or on Rent Manager's list (a status brings it in), or only on Rent Manager's list (not a property).
  const need = new Map<string, number>();
  const NEEDS = ['rm', 'status', 'portal'];
  const want = (loc: number | null, rm: number | null, n: 'rm' | 'status' | 'portal') => {
    if (loc == null || rm == null) return;
    const k = `(${loc}, ${rm}`;
    need.set(k, Math.max(need.get(k) ?? 0, NEEDS.indexOf(n)));
  };
  const status: string[] = [];
  const parts: string[] = [];
  const partStatus: string[] = [];
  const parent: string[] = [];
  const listed = new Set<string>();
  const members: string[] = [];
  const renames: Array<[string, string]> = [];
  const removes: string[] = [];
  for (const r of rows) {
    const type = (r.type ?? '').toLowerCase();
    const loc = num(r.location_id), rm = num(r.rm_property);
    // A status or a counts-under row brings its property in from Rent Manager's list when the portal lacks it.
    want(loc, rm, type === 'not_a_property' ? 'rm' : type === 'status' || type === 'counts_under' ? 'status' : 'portal');
    if (type === 'status' || type === 'own' || type === 'not_a_property' || type === 'counts_under') {
      const says = type === 'status' ? r.status : type === 'counts_under' ? r.target_rm : type;
      if (type === 'counts_under') want(loc, num(r.target_rm), 'portal');
      status.push(`(${loc}, ${rm}, ${lit(type)}, ${lit(says ?? '')})`);
    } else if (type === 'part') {
      const name = path(r.part ?? '').at(-1) ?? '';
      const was = (r.was ?? '').replace(/\s+/g, ' ').trim();
      listed.add(`(${loc}, ${rm})`);
      const streets = (r.streets ?? '').split(';').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (r.status) partStatus.push(`(${loc}, ${rm}, ${lit(name)}, ${lit(r.status.toLowerCase())})`);
      // Where the sheet puts it: the level above it (null: right under its Rent Manager property).
      const up = path(r.part ?? '').slice(0, -1).at(-1);
      parent.push(`(${loc}, ${rm}, ${lit(name)}, ${up ? lit(up) : 'null'})`);
      for (const st of streets.length ? streets : ['']) parts.push(`(${loc}, ${rm}, ${lit(name)}, ${was ? lit(was) : 'null'}, ${lit(st)})`);
    } else if (type === 'member') {
      const part = path(r.part ?? '').at(-1);
      members.push(`(${lit(r.group ?? '')}, ${loc}, ${rm}, ${part ? lit(part) : 'null'})`);
    } else if (type === 'rename_group') renames.push([r.was ?? '', r.group ?? '']);
    else if (type === 'remove_group') removes.push(r.group ?? '');
  }
  const values = (cols: string, xs: string[], empty: string) => `${cols} as (${xs.length ? `values\n    ${xs.join(',\n    ')}` : empty})`;
  // private.street_key, written out: lower case, punctuation to spaces, the common words shortened, spaces squeezed.
  const sk = (e: string) => `btrim(regexp_replace(${[['street', 'st'], ['avenue', 'ave'], ['road', 'rd'], ['boulevard', 'blvd'], ['place', 'pl'], ['court', 'ct'], ['drive', 'dr'], ['lane', 'ln']]
    .reduce((acc, [a, b]) => `regexp_replace(${acc}, '\\m${a}\\M', '${b}', 'g')`, `regexp_replace(lower(coalesce(${e}, '')), '[^a-z0-9 ]+', ' ', 'g')`)}, '\\s+', ' ', 'g'))`;
  const exists = (n: string) => `case when exists (select 1 from property_groups where lower(name) = lower(${lit(n)})) then 'exists' else 'absent' end`;
  return `/*
  Dry run of ${migration}: what it would do to this database, made from the owner's sheet by
  scripts/property-structure-sql.mts (npm run property:structure -- --dry-run). Read-only: only SELECTs, in a
  read-only transaction, and it needs none of the new functions, so it runs on live as it is today.
  One result: section | item | detail. "missing", "blocked" and "needs a decision" stop the migration; read them first.
  The Collections and move-out counts are an estimate through each record's Rent Manager unit and that unit's street;
  the migration places them with the Collections session's private.collections_place. Counts here are the whole effect;
  the migration's own last line counts only its final placing, after deleted parts have already moved theirs up.
*/
begin transaction read only;

with recursive
${values('sheet_keys(loc, rm, need)', [...need].map(([k, n]) => `${k}, ${lit(NEEDS[n])})`), 'select null::int, null::int, null::text where false')},
${values('sheet_status(loc, rm, kind, says)', status, 'select null::int, null::int, null::text, null::text where false')},
${values('sheet_parts(loc, rm, part, was, street)', parts, 'select null::int, null::int, null::text, null::text, null::text where false')},
${values('sheet_parent(loc, rm, part, up)', parent, 'select null::int, null::int, null::text, null::text where false')},
${values('part_status(loc, rm, part, st)', partStatus, 'select null::int, null::int, null::text, null::text where false')},
${values('listed(loc, rm)', [...listed], 'select null::int, null::int where false')},
${values('sheet_members(grp, loc, rm, part)', members, 'select null::text, null::int, null::int, null::text where false')},
tree(id, top_id) as materialized (
  select id, id from properties where parent_property_id is null
  union all select p.id, t.top_id from properties p join tree t on p.parent_property_id = t.id),
tops as materialized (select p.id, p.name, p.rm_location_id loc, p.rm_property_id rm, p.active from properties p
  where p.parent_property_id is null and p.rm_property_id is not null),
parts_now as materialized (select p.id, p.name, t.top_id, tp.loc, tp.rm from properties p join tree t on t.id = p.id join tops tp on tp.id = t.top_id
  where p.parent_property_id is not null),
keep_names as materialized (select distinct loc, rm, part, was from sheet_parts),
-- Each sheet part's existing part: by its name, else by its "was" (renamed, keeping its id).
matched as materialized (select k.*, coalesce(
    (select n.id from parts_now n where n.loc = k.loc and n.rm = k.rm and lower(n.name) = lower(k.part) limit 1),
    (select n.id from parts_now n where n.loc = k.loc and n.rm = k.rm and lower(n.name) = lower(k.was) limit 1)) as id from keep_names k),
going as materialized (select n.* from parts_now n where n.id not in (select id from matched where id is not null)),
key_clean as materialized (select loc, rm, part, ${sk('street')} k from sheet_parts),
units as materialized (select u.id, u.rm_location_id, u.rm_unit_id, u.name unit_name, u.property_id, tp.loc, tp.rm, tp.id top_id, ${sk('u.street')} k
  from leasing_units u join tree t on t.id = u.property_id join tops tp on tp.id = t.top_id where u.property_id is not null),
placed as materialized (select u.*, (select c.part from key_clean c where c.loc = u.loc and c.rm = u.rm and c.k <> '' and (u.k = c.k or u.k like c.k || ' %')
  order by length(c.k) desc limit 1) as new_part from units u),
unit_moves as materialized (select p.*, coalesce(p.new_part, tp.name) as goes_to,
    case when p.new_part is not null then m.id is distinct from p.property_id
         else p.property_id <> p.top_id and (p.property_id in (select id from going)
           or not exists (select 1 from listed l where l.loc = p.loc and l.rm = p.rm)) end as moves
  from placed p join tops tp on tp.id = p.top_id
  left join matched m on m.loc = p.loc and m.rm = p.rm and lower(m.part) = lower(p.new_part)),
-- What the sheet makes insurance only (a property's status or a part's own), with everything under it: it leaves
-- every portfolio and group (owner, Dec 15 2026).
io_now as materialized (
  select t.id from tops t join sheet_status s on s.loc = t.loc and s.rm = t.rm and s.kind = 'status' and s.says = 'insurance_only'
  union select m.id from matched m join part_status ps on ps.loc = m.loc and ps.rm = m.rm and lower(ps.part) = lower(m.part)
   where ps.st = 'insurance_only' and m.id is not null),
io_under(id) as (select id from io_now
  union all select p.id from properties p join io_under u on p.parent_property_id = u.id),
insurance as materialized (select g.id, g.loc, g.rm, g.name,
    (select count(*) from policy_allocations x where x.property_id = g.id) a, (select count(*) from accrual_entries x where x.property_id = g.id) e,
    (select count(*) from claims x where x.property_id = g.id) c, (select count(*) from recommendations x where x.property_id = g.id) rc,
    (select count(*) from policy_notices x where x.property_id = g.id) n from going g),
out(section, item, detail, ord) as (
  select 'missing', format('location %s #%s', k.loc, k.rm),
    case when k.need = 'portal' then 'not in the portal: the migration stops here'
         else 'neither in the portal nor on Rent Manager''s list: the migration stops here' end, 1
    from sheet_keys k where not exists (select 1 from tops t where t.loc = k.loc and t.rm = k.rm)
      and (k.need = 'portal' or not exists (select 1 from rm_properties r where r.location_id = k.loc and r.property_id = k.rm and r.gone_at is null))
  union all select 'brought in', format('location %s #%s %s', k.loc, k.rm, r.name), 'not in the portal yet: made from Rent Manager''s list, tied to it', 2
    from sheet_keys k join rm_properties r on r.location_id = k.loc and r.property_id = k.rm and r.gone_at is null
   where k.need = 'status' and not exists (select 1 from tops t where t.loc = k.loc and t.rm = k.rm)
  union all select 'units placed', format('location %s #%s counts under #%s', s.loc, s.rm, s.says),
    format('%s units, %s cases, %s move-outs move to #%s', (select count(*) from leasing_units u where u.property_id = f.id),
      (select count(*) from collections_cases c where c.property_id = f.id), (select count(*) from compliance_move_outs c where c.property_id = f.id), s.says), 5
    from sheet_status s join tops f on f.loc = s.loc and f.rm = s.rm where s.kind = 'counts_under'
  union all select 'blocked', format('counts under: location %s #%s', s.loc, s.rm), 'the target is missing', 1
    from sheet_status s where s.kind = 'counts_under' and not exists (select 1 from tops t where t.loc = s.loc and t.rm = s.says::int)
  union all select 'blocked', format('location %s #%s %s', m.loc, m.rm, m.part), 'another property or part already has this name: rename one first', 1
    from matched m where exists (select 1 from properties o where lower(o.name) = lower(m.part) and o.id is distinct from m.id)
  union all select 'needs a decision', format('location %s #%s %s', i.loc, i.rm, i.name),
    format('would go, but has Insurance records: %s allocations, %s accruals, %s claims, %s recommendations, %s notices', i.a, i.e, i.c, i.rc, i.n), 1
    from insurance i where i.a + i.e + i.c + i.rc + i.n > 0
  union all select 'status', format('location %s #%s %s', s.loc, s.rm, coalesce(t.name, '(missing)')),
    format('%s → %s (now %s)', s.kind, s.says, case when t.active then 'managed' else 'switched off' end), 2
    from sheet_status s left join tops t on t.loc = s.loc and t.rm = s.rm
  union all select case when m.id is null then 'part new' when lower(n.name) = lower(m.part) then 'part reused' else 'part renamed' end,
    format('location %s #%s %s', m.loc, m.rm, m.part),
    case when m.id is null then 'made' when lower(n.name) = lower(m.part) then 'keeps its id' else format('from "%s", keeps its id', n.name) end
      || case when ps.st is null then '' else ', kept as ' || ps.st end, 3
    from matched m left join parts_now n on n.id = m.id left join part_status ps on ps.loc = m.loc and ps.rm = m.rm and lower(ps.part) = lower(m.part)
  -- An existing part the sheet puts under another level (or right under its property) is moved there, keeping its id.
  union all select 'part moved', format('location %s #%s %s', m.loc, m.rm, m.part),
    format('from under %s to under %s', coalesce(now_up.name, 'its property'), coalesce(sp.up, 'its property')), 3
    from matched m join parts_now n on n.id = m.id join properties cur on cur.id = n.id
    left join properties now_up on now_up.id = cur.parent_property_id and now_up.parent_property_id is not null
    join sheet_parent sp on sp.loc = m.loc and sp.rm = m.rm and lower(sp.part) = lower(m.part)
   where lower(coalesce(now_up.name, '')) is distinct from lower(coalesce(sp.up, ''))
     -- a level renamed by the sheet counts as the same level
     and not exists (select 1 from keep_names k where k.loc = m.loc and k.rm = m.rm and lower(k.part) = lower(sp.up) and lower(k.was) = lower(now_up.name))
  union all select 'part deleted', format('location %s #%s %s', i.loc, i.rm, i.name),
    format('%s units, %s cases, %s reviews, %s move-outs move up', (select count(*) from leasing_units x where x.property_id = i.id),
      (select count(*) from collections_cases x where x.property_id = i.id), (select count(*) from collections_reviews x where x.property_id = i.id),
      (select count(*) from compliance_move_outs x where x.property_id = i.id)), 4
    from insurance i where i.a + i.e + i.c + i.rc + i.n = 0
  union all select 'units placed', goes_to, format('%s units move here', count(*)), 5 from unit_moves where moves group by goes_to
  -- Cases and reviews by their unit's name within the same Rent Manager property (live has no rm_unit_id on them yet).
  union all select 'records follow', 'Collections cases (estimate)', count(*)::text, 6 from collections_cases c join tree t on t.id = c.property_id
    join unit_moves m on m.top_id = t.top_id and lower(btrim(m.unit_name)) = lower(btrim(c.unit)) and m.moves
  union all select 'records follow', 'Collections reviews (estimate)', count(*)::text, 6 from collections_reviews c join tree t on t.id = c.property_id
    join unit_moves m on m.top_id = t.top_id and lower(btrim(m.unit_name)) = lower(btrim(c.unit)) and m.moves
  union all select 'records follow', 'Compliance move-outs (estimate)', count(*)::text, 6 from compliance_move_outs mo
    join unit_moves m on m.rm_location_id = mo.location_id and m.rm_unit_id = mo.rm_unit_id and m.moves
  union all select 'records follow', 'Units with no street (stay on their property)', count(*)::text, 6 from units where k = ''
  union all select 'blocked', format('%s: location %s #%s%s', sm.grp, sm.loc, sm.rm, coalesce(' ' || sm.part, '')),
    'insurance only, so it can''t be in a portfolio or group', 1
    from sheet_members sm where exists (select 1 from sheet_status s where s.loc = sm.loc and s.rm = sm.rm and s.kind = 'status' and s.says = 'insurance_only')
      or exists (select 1 from part_status ps where ps.loc = sm.loc and ps.rm = sm.rm and lower(ps.part) = lower(sm.part) and ps.st = 'insurance_only')
  union all select 'left a group', format('%s: %s', g.name, p.name), 'becomes insurance only, so it leaves this portfolio or group', 7
    from property_group_members gm join property_groups g on g.id = gm.group_id join properties p on p.id = gm.property_id
   where gm.property_id in (select id from io_under)
  union all select 'group', x.grp, case when g.id is null and lower(x.grp) in (${renames.length ? renames.map(([, n]) => `lower(${lit(n)})`).join(', ') : "''"}) then 'renamed (below)'
      when g.id is null then 'made' else format('now %s members, the sheet %s',
      (select count(*) from property_group_members m where m.group_id = g.id), x.n) end, 7
    from (select grp, count(*) n from sheet_members group by grp) x left join property_groups g on lower(g.name) = lower(x.grp)
${renames.map(([was, now]) => `  union all select 'group renamed', ${lit(`${was} → ${now}`)}, format('%s: %s; %s: %s', ${lit(was)}, ${exists(was)}, ${lit(now)}, ${exists(now)}), 7`).join('\n')}
${removes.map((g) => `  union all select case when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower(${lit(g)}))
      then 'blocked' else 'group removed' end, ${lit(g)},
    case when not exists (select 1 from property_groups where lower(name) = lower(${lit(g)})) then 'not there'
         when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower(${lit(g)}))
         then 'sets someone''s property limit: the migration stops' else 'removed' end, 7`).join('\n')}
)
select section, item, detail from out order by ord, section, item;

rollback;
`;
}

if (process.argv[1] && /property-structure-sql\.mts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const [file, day] = args.filter((a) => a !== '--dry-run');
  if (!file || !/^\d{4}-\d\d-\d\d$/.test(day ?? '')) {
    console.log('npm run property:structure -- [--dry-run] <sheet.csv> <YYYY-MM-DD>');
    process.exit(1);
  }
  const name = `${day}-shared-property-structure-owner`;
  const out = dry ? 'scripts/sql/dry-run-property-structure-owner.sql' : `scripts/sql/${name}.sql`;
  writeFileSync(out, dry ? dryRunSql(readFileSync(file, 'utf8'), `${name}.sql`) : structureSql(readFileSync(file, 'utf8')));
  console.log(`Wrote ${out}.`);
}
