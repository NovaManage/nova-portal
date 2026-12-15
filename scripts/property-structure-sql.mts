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
 *   status        for status: managed | insurance_only | not_managed
 *   target_rm     for counts_under: the Rent Manager PropertyID it counts under, in the same location
 *   was           for rename_group: the group's name now
 *
 * A property with parts in the sheet keeps exactly those parts: any other part under it is deleted (what
 * points at it moves up), except one Insurance records point at. A no_other_parts row (no other columns)
 * does the same for every other Rent Manager property: "not listed means one building, no parts". Last, every
 * unit, Collections case and review and Compliance move-out is placed again (private.structure_place_again).
 *
 * Every row names its Rent Manager location and property, so everything traces back to Rent Manager and
 * nothing top-level is made. The migration calls private.structure_part and private.structure_group
 * (2027-01-28-shared-property-structure.sql), which make what is missing, set each part's streets and each
 * group's members to exactly the sheet's, and stop the whole migration on any property not in the portal.
 * Groups the sheet doesn't name are left as they are.
 *
 *   npm run property:structure -- sheet.csv 2027-02-01      writes scripts/sql/2027-02-01-property-structure.sql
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
      parts.push(`select private.structure_part(${loc}, ${rm}, ${arr(p)}, ${arr(streets)});`);
      const k = keep.get(`${loc}|${rm}`) ?? { loc, rm, names: new Set<string>() };
      for (const x of p) k.names.add(x);
      keep.set(`${loc}|${rm}`, k);
    } else if (type === 'member') {
      const name = (r.group ?? '').replace(/\s+/g, ' ').trim();
      const kind = (r.group_kind ?? '').toLowerCase();
      if (!name) throw new Error(`Line ${line}: a member needs the group's name in "group".`);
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

if (process.argv[1] && /property-structure-sql\.mts$/.test(process.argv[1])) {
  const [file, day] = process.argv.slice(2);
  if (!file || !/^\d{4}-\d\d-\d\d$/.test(day ?? '')) {
    console.log('npm run property:structure -- <sheet.csv> <YYYY-MM-DD>');
    process.exit(1);
  }
  const out = `scripts/sql/${day}-property-structure.sql`;
  writeFileSync(out, structureSql(readFileSync(file, 'utf8')));
  console.log(`Wrote ${out}.`);
}
