/**
 * The property structure (owner, Dec 15 2026): the spreadsheet-to-migration generator, the database rules
 * the editor relies on, and the group kinds. The editor's own behaviour on the test project is in the PR.
 *
 * Run with: npm run test:property-structure
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, structureSql } from './property-structure-sql.mts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const SQL = readFileSync('scripts/sql/2027-01-28-shared-property-structure.sql', 'utf8');

// An invented sheet: location 900, Rent Manager properties 1 and 2.
const SHEET = `type,location_id,rm_property,part,streets,group,group_kind
part,900,1,North Wing,"7 Woodland Street; 9 Woodland Street",,
part,900,1,North Wing > Building A,7 Woodland Street Rear,,
member,900,1,,,East Portfolio,portfolio
member,900,2,,,East Portfolio,portfolio
member,900,1,North Wing,,"Downtown, North",group
`;

check('the sheet is read with quotes and commas inside them', () => {
  const rows = parseCsv(SHEET);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].streets, '7 Woodland Street; 9 Woodland Street');
  assert.equal(rows[4].group, 'Downtown, North');
});

check('each part by its Rent Manager property and name path, with its streets; each group with exactly its members', () => {
  const sql = structureSql(SHEET);
  assert.match(sql, /select private\.structure_part\(900, 1, array\['North Wing'\], array\['7 Woodland Street', '9 Woodland Street'\]\);/);
  assert.match(sql, /select private\.structure_part\(900, 1, array\['North Wing', 'Building A'\], array\['7 Woodland Street Rear'\]\);/);
  assert.match(sql, /select private\.structure_group\('East Portfolio', 'portfolio', '\[\{"loc":900,"rm":1\}, \{"loc":900,"rm":2\}\]'::jsonb\);/);
  assert.match(sql, /select private\.structure_group\('Downtown, North', 'group', '\[\{"loc":900,"rm":1,"path":\["North Wing"\]\}\]'::jsonb\);/);
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^commit;$/m);
  // Parts come before the groups that hold them.
  assert.ok(sql.indexOf('structure_part') < sql.indexOf('structure_group'));
});

check('a quote in a name is escaped, and a bad row stops with its line number', () => {
  assert.match(structureSql(`type,location_id,rm_property,part\npart,900,1,O'Neil House\n`), /array\['O''Neil House'\]/);
  assert.throws(() => structureSql(`type,location_id,rm_property,part\npart,nine,1,A\n`), /Line 2: location_id must be a whole number/);
  assert.throws(() => structureSql(`type,location_id,rm_property,part\npart,900,1,\n`), /Line 2: a part needs its name/);
  assert.throws(() => structureSql(`type,location_id,rm_property,group,group_kind\nmember,900,1,X,location\n`), /group_kind is portfolio or group/);
  assert.throws(() => structureSql(`type,location_id,rm_property,group,group_kind\nmember,900,1,X,portfolio\nmember,900,2,X,group\n`), /Line 3: X is a portfolio above and a group here/);
  assert.throws(() => structureSql(`type,location_id,rm_property\nproperty,900,1\n`), /type is part or member/);
});

check('the database: two kinds of group, Nova South a group, and the loaders never make a top-level property', () => {
  assert.match(SQL, /update public\.property_groups set kind = 'group' where kind is distinct from 'portfolio' or name = 'Nova South';/);
  assert.match(SQL, /check \(kind in \('portfolio', 'group'\)\)/);
  const part = SQL.slice(SQL.indexOf('function private.structure_part'), SQL.indexOf('$$;', SQL.indexOf('function private.structure_part')));
  assert.match(part, /rm_location_id = loc and rm_property_id = rm_property and parent_property_id is null/);
  assert.match(part, /raise exception 'Rent Manager property % in location % is not in the portal\.'/);
  assert.doesNotMatch(part, /insert into properties \(name, rm_location_id/, 'never a top-level property');
  assert.match(part, /insert into properties \(name, parent_property_id\) values \(nm, cur\)/);
});

check('deleting a part moves what points at it up, takes its own descriptions with it, and only for a manager', () => {
  const fn = SQL.slice(SQL.indexOf('function public.delete_property_part'), SQL.indexOf('$$;', SQL.indexOf('function public.delete_property_part')));
  assert.match(fn, /not private\.is_perm_admin\(\)/);
  assert.match(fn, /if p\.parent_property_id is null then/, 'a Rent Manager property is never deleted');
  assert.match(fn, /if p\.rm_property_id is not null then/, 'a part tied to Rent Manager stays');
  assert.match(fn, /update properties set parent_property_id = p\.parent_property_id where parent_property_id = part;/);
  assert.match(fn, /c\.contype = 'f' and c\.confrelid = 'public\.properties'::regclass/, 'every column naming a property, found by its foreign key');
  assert.match(fn, /delete from property_group_members where property_id = part;/);
  // Insurance's records stay on their part (B1): those tables block the delete instead of moving.
  for (const t of ['policy_allocations', 'accrual_entries', 'claims', 'recommendations', 'policy_notices']) assert.match(fn, new RegExp(`from ${t} where property_id = part`), t);
  assert.ok(fn.indexOf('blockers is not null') < fn.indexOf('update properties set parent_property_id'), 'it refuses before it moves anything');
  assert.match(SQL, /revoke all on function public\.delete_property_part\(uuid\) from public, anon;/);
});

check('a street belongs to one part of its Rent Manager property, and only a part has streets', () => {
  assert.match(SQL, /create unique index if not exists property_streets_one_part on public\.property_streets \(top_property_id, street_key\);/);
  assert.match(SQL, /Street addresses belong to a part/);
  assert.match(SQL, /property_streets_scope on public\.property_streets as restrictive/);
});

check('Insurance-only properties: the source is worked out from the row, a location alone is allowed for them only, and tying keeps the row', () => {
  const sql = readFileSync('scripts/sql/2027-01-29-shared-insurance-properties.sql', 'utf8');
  assert.match(sql, /check \(source in \('rent_manager', 'part', 'insurance'\)\)/);
  assert.match(sql, /rm_location_id is null or rm_property_id is not null or source = 'insurance'/);
  const g = sql.slice(sql.indexOf('function private.guard_property_source'), sql.indexOf('$$;', sql.indexOf('function private.guard_property_source')));
  assert.match(g, /new\.source := case when new\.parent_property_id is not null then 'part'/);
  assert.match(g, /if tg_op = 'INSERT' and asked is distinct from 'insurance' then/, 'a top-level row is Insurance\'s only when asked for');
  assert.match(g, /new\.source = 'insurance' and private\.can\('insurance\.lists\.properties', 'edit'\)/, 'made with Edit on Insurance\'s property list');
  assert.match(g, /is in another Rent Manager location: tie it to a property there/);
  // The weekly check and check-security.sql don't call it untied.
  assert.match(sql, /and active and source is distinct from 'insurance'/);
  assert.match(readFileSync('scripts/sql/check-security.sql', 'utf8'), /and active and source is distinct from 'insurance'/);
  assert.match(sql, /create or replace function private\.security_check\(\)/, 'the weekly check is carried whole');
  // A part's name is unique across the portal, and the loader says how to name it.
  assert.match(SQL, /Name it with its property, such as/);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
