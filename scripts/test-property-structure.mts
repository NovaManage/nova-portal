/**
 * The property structure (owner, Dec 15 2026): the spreadsheet-to-migration generator, the database rules
 * the editor relies on, and the group kinds. The editor's own behaviour on the test project is in the PR.
 *
 * Run with: npm run test:property-structure
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dryRunSql, parseCsv, structureSql } from './property-structure-sql.mts';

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
  assert.throws(() => structureSql(`type,location_id,rm_property\nproperty,900,1\n`), /type is part, member, status/);
  assert.throws(() => structureSql(`type,location_id,rm_property,status\nstatus,900,1,closed\n`), /Line 2: status is managed, insurance_only or not_managed/);
  assert.throws(() => structureSql(`type,location_id,rm_property,target_rm\ncounts_under,900,1,1\n`), /can't count under itself/);
  assert.throws(() => structureSql(`type,group\nrename_group,New\n`), /rename_group needs the group's name now in "was"/);
});

check('the owner\'s statuses, the company\'s own, not a property, counts under, keep-only parts, group renames, and placing again', () => {
  const sql = structureSql(`type,location_id,rm_property,part,streets,group,group_kind,status,target_rm,was
status,901,11,,,,,insurance_only,,
status,914,20,,,,,not_managed,,
own,903,9,,,,,,,
not_a_property,903,19,,,,,,,
counts_under,917,93,,,,,,77,
part,917,10,101 Vine Street,101 Vine Street,,,,,
part,917,10,107 Vine Street,107 Vine Street,,,,,
rename_group,,,,,Alden Dean,,,,Alden-Dean
remove_group,,,,,Nova Realty,,,,
member,903,17,,,Alden Dean,portfolio,,,
no_other_parts,,,,,,,,,
`);
  assert.match(sql, /select private\.structure_status\(901, 11, 'insurance_only'\);/);
  assert.match(sql, /select private\.structure_status\(914, 20, 'not_managed'\);/);
  assert.match(sql, /select private\.structure_own\(903, 9\);/);
  assert.match(sql, /select private\.structure_not_a_property\(903, 19\);/);
  assert.match(sql, /select private\.structure_counts_under\(917, 93, 77\);/);
  assert.match(sql, /select private\.structure_only_parts\(917, 10, array\['101 Vine Street', '107 Vine Street'\]\);/);
  assert.match(sql, /and \(rm_location_id, rm_property_id\) not in \(\(917, 10\)\)/, 'every other property keeps no parts');
  assert.match(sql, /select private\.structure_rename_group\('Alden-Dean', 'Alden Dean'\);/);
  assert.match(sql, /select private\.structure_remove_group\('Nova Realty'\);/);
  // Order: statuses, parts, keep-only, groups, then placing again last.
  const at = (x: string) => sql.indexOf(x);
  assert.ok(at('structure_status') < at('structure_part(') && at('structure_part(') < at('structure_only_parts')
    && at('structure_only_parts') < at('structure_rename_group') && at('structure_rename_group') < at('structure_group(')
    && at('structure_group(') < at('structure_place_again'));
  const st = readFileSync('scripts/sql/2027-01-30-shared-property-status.sql', 'utf8');
  assert.match(st, /check \(status in \('managed', 'insurance_only', 'not_managed'\)\)/);
  assert.match(st, /new\.active := new\.status = 'managed';/, 'active keeps meaning managed');
  assert.match(st, /a property counts only under one in its own location/);
  assert.match(st, /select coalesce\(p\.counts_under_id, x\.id\)/, 'property_for_rm follows counts under');
  assert.match(st, /Insurance records/, 'keep-only never deletes a part Insurance records point at');
  assert.match(st, /update collections_cases c set property_id/);
  assert.match(st, /update compliance_move_outs m set property_id/);
});

check('a part the sheet renames keeps its id; the migration and its dry run agree, and the dry run only reads', () => {
  const csv = `type,location_id,rm_property,part,streets,group,group_kind,status,target_rm,was
part,917,18,34-50 Willard Street,34 Willard Street; 50 Willard Street,,,,,Willard Square Condominium
part,917,18,7 Woodland Street,7 Woodland Street,,,,,
status,903,24,,,,,insurance_only,,
not_a_property,903,19,,,,,,,
counts_under,917,93,,,,,,77,
member,917,18,7 Woodland Street,,Woodland & Farmington,group,,,
rename_group,,,,,West Main,,,,West Main Street
remove_group,,,,,Nova Realty,,,,
`;
  const sql = structureSql(csv);
  assert.match(sql, /select private\.structure_rename_part\(917, 18, 'Willard Square Condominium', '34-50 Willard Street'\);\nselect private\.structure_part\(917, 18, array\['34-50 Willard Street'\]/,
    'renamed first, then placed');
  assert.doesNotMatch(sql, /structure_rename_part\(917, 18, '', /, 'no rename without a "was"');
  const dry = dryRunSql(csv);
  assert.match(dry, /^begin transaction read only;$/m);
  assert.match(dry, /^rollback;$/m);
  assert.doesNotMatch(dry.replace(/'[^']*'/g, "''"), /\b(insert|update|delete|truncate|alter|create|drop|grant)\b/i, 'only SELECTs');
  assert.doesNotMatch(dry.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, ''), /private\.|counts_under_id|\.status\b|\bsource\b|property_streets/, 'needs none of the new functions, columns or tables');
  assert.match(dry, /\(917, 18, '34-50 Willard Street', 'Willard Square Condominium', '50 Willard Street'\)/);
  assert.match(dry, /\(903, 24, 'status'\)/, 'a status may bring a property in from Rent Manager\'s list');
  assert.match(dry, /\(903, 19, 'rm'\)/, 'not a property needs only Rent Manager\'s list');
  assert.match(dry, /\(917, 77, 'portal'\)/, 'a counts-under target must be in the portal');
  for (const s of ['missing', 'blocked', 'needs a decision', 'brought in', 'part renamed', 'part moved', 'part deleted', 'units placed', 'records follow', 'group renamed', 'group removed'])
    assert.ok(dry.includes(`'${s}'`), s);
  // private.street_key, written out word for word.
  for (const w of ['street', 'avenue', 'road', 'boulevard', 'place', 'court', 'drive', 'lane']) assert.ok(dry.includes(`'\\m${w}\\M'`), w);
  const st = readFileSync('scripts/sql/2027-01-30-shared-property-status.sql', 'utf8');
  assert.match(st, /function private\.structure_rename_part/);
  assert.match(st, /need the owner''s decision before they go/, 'a part with Insurance records stops the migration');
  assert.match(st, /insert into properties \(name, rm_location_id, rm_property_id, status\)/, 'a status brings a property in from Rent Manager\'s list');
  // A SQL function prefers a column to its own argument: the unit's street argument is never called "street".
  const pfs = st.slice(st.indexOf('function private.part_for_street'), st.indexOf('$$;', st.indexOf('function private.part_for_street')));
  assert.doesNotMatch(pfs, /\(prop uuid, street text\)/);
  assert.match(pfs, /part_for_street\.unit_street/);
});

check('a part kept only for its policies is insurance only, and a counts-under property Rent Manager does not list as a rental is brought in', () => {
  const csv = `type,location_id,rm_property,part,streets,group,group_kind,status,target_rm,was
part,917,18,Old Condo Level,,,,insurance_only,,
counts_under,917,93,,,,,,77,
`;
  const sql = structureSql(csv);
  assert.match(sql, /select private\.structure_part\(917, 18, array\['Old Condo Level'\], array\[\]::text\[\]\);\nselect private\.structure_part_status\(917, 18, 'Old Condo Level', 'insurance_only'\);/);
  assert.match(sql, /structure_only_parts\(917, 18, array\['Old Condo Level'\]\)/, 'kept, so not deleted');
  assert.throws(() => structureSql(`type,location_id,rm_property,part,status\npart,917,18,X,kept\n`), /Line 2: status is managed, insurance_only or not_managed/);
  const dry = dryRunSql(csv);
  assert.match(dry, /\(917, 93, 'status'\)/, 'the counts-under property may be brought in from Rent Manager\'s list');
  assert.match(dry, /\(917, 77, 'portal'\)/, 'its target must be in the portal');
  assert.match(dry, /part_status\(loc, rm, part, st\) as \(values\n    \(917, 18, 'Old Condo Level', 'insurance_only'\)\)/);
  const st = readFileSync('scripts/sql/2027-01-30-shared-property-status.sql', 'utf8');
  assert.match(st, /function private\.structure_bring_in/);
  // Live's cases and reviews have no rm_unit_id yet: the estimate matches them by unit name, never by that column.
  const body = dry.slice(dry.indexOf('with recursive'));
  assert.doesNotMatch(body, /c\.rm_unit_id/);
  assert.match(st, /function private\.structure_part_status/);
  // An UPDATE whose WHERE calls a function that inserts runs it per row and never sees the row it made: look it up first.
  assert.doesNotMatch(st, /where id = private\.structure_(bring_in|top)\(/);
});

check('the sheet can\'t put an insurance-only property or part in a portfolio or group, and the dry run lists who leaves one', () => {
  const head = 'type,location_id,rm_property,part,streets,group,group_kind,status,target_rm,was\n';
  assert.throws(() => structureSql(`${head}member,917,18,Old Condo Level,,Corner Group,group,,,\npart,917,18,Old Condo Level,,,,insurance_only,,\n`),
    /Line 2: Old Condo Level is insurance only, so it can't be in Corner Group/, 'whatever the order of the rows');
  assert.throws(() => structureSql(`${head}status,901,11,,,,,insurance_only,,\nmember,901,11,,,Lake Portfolio,portfolio,,,\n`),
    /Line 3: Rent Manager property 11 in location 901 is insurance only/);
  assert.throws(() => structureSql(`${head}status,901,11,,,,,insurance_only,,\nmember,901,11,Boathouse,,Lake Portfolio,portfolio,,,\n`),
    /insurance only/, 'nor a part under one');
  assert.doesNotThrow(() => structureSql(`${head}part,917,18,Old Condo Level,,,,insurance_only,,\nmember,917,18,7 Woodland Street,,Corner Group,group,,,\n`));
  const dry = dryRunSql(`${head}part,917,18,Old Condo Level,,,,insurance_only,,\n`);
  assert.ok(dry.includes("'left a group'"));
  assert.ok(dry.includes("'insurance only, so it can''t be in a portfolio or group'"));
});

check('nested levels: each part names its whole path, and the dry run knows the level above each one, so it reports a part that moves', () => {
  const csv = `type,location_id,rm_property,part,streets,group,group_kind,status,target_rm,was
part,917,18,Harbor Condo,,,,,,Harbor Condo Level
part,917,18,Harbor Condo > North Court,,,,,,
part,917,18,Harbor Condo > North Court > 9 Quay Street,9 Quay Street,,,,,9 Quay St.
`;
  const sql = structureSql(csv);
  assert.match(sql, /structure_rename_part\(917, 18, 'Harbor Condo Level', 'Harbor Condo'\);\nselect private\.structure_part\(917, 18, array\['Harbor Condo'\], array\[\]::text\[\]\);/);
  assert.match(sql, /structure_part\(917, 18, array\['Harbor Condo', 'North Court', '9 Quay Street'\], array\['9 Quay Street'\]\);/, 'placed under its level');
  assert.match(sql, /structure_only_parts\(917, 18, array\['Harbor Condo', 'North Court', '9 Quay Street'\]\)/, 'every level is kept');
  const dry = dryRunSql(csv);
  assert.match(dry, /sheet_parent\(loc, rm, part, up\) as \(values\n    \(917, 18, 'Harbor Condo', null\),\n    \(917, 18, 'North Court', 'Harbor Condo'\),\n    \(917, 18, '9 Quay Street', 'North Court'\)\)/);
  // A level the sheet only renames is the same level: its parts don't count as moved.
  assert.match(dry, /lower\(k\.was\) = lower\(now_up\.name\)/);
  const st = readFileSync('scripts/sql/2027-01-28-shared-property-structure.sql', 'utf8');
  assert.match(st, /if nxt is not null then update properties set parent_property_id = cur where id = nxt; end if;/, 'a part found elsewhere under its property moves under its level');
  assert.match(st, /delete from property_group_members where group_id = g and property_id <> all \(ids\);/, 'a group holds exactly its listed members');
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
