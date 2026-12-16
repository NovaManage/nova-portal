/**
 * Each rule of check:properties on a planted violation, and the foundation itself left alone.
 *
 * Run with: npm run test:check-properties
 */
import assert from 'node:assert/strict';
import { findingsIn } from './check-properties.mts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const rules = (file: string, src: string) => findingsIn(file, src).map((f) => f.rule);

check('a page reading the property list itself is refused', () => {
  assert.deepEqual(rules('app/x/page.tsx', "const { data } = await sb.from('properties').select('id, name');"), ['properties-read']);
  assert.deepEqual(rules('lib/x.ts', "await sb.from( 'properties' )\n  .select('id')"), ['properties-read']);
});

check('writing a property, or reading one through a record, is not a read of the list', () => {
  assert.deepEqual(rules('lib/x.ts', "await sb.from('properties').update({ name }).eq('id', id);"), []);
  assert.deepEqual(rules('lib/x.ts', "sb.from('policy_allocations').select('premium, properties(name)')"), []);
});

check('group membership read by hand is refused, as a table or embedded', () => {
  assert.deepEqual(rules('lib/x.ts', "sb.from('property_group_members').select('group_id, property_id')"), ['groups-read']);
  assert.deepEqual(rules('app/x/page.tsx', "sb.from('property_groups').select('name, property_group_members(properties(name))')"), ['groups-read']);
  assert.deepEqual(rules('lib/x.ts', "await sb.from('property_group_members').delete().eq('group_id', id);"), [], 'saving a group is not a read');
});

check('a hand-written walk up the part tree is refused', () => {
  assert.deepEqual(rules('lib/x.ts', 'for (let p = id, i = 0; p && i < 10; p = parent.get(p), i++) out.add(p);'), ['part-walk']);
  assert.deepEqual(rules('lib/x.ts', 'for (let q = p; q; q = q.parent_property_id ? byId.get(q.parent_property_id) : null) {}'), ['part-walk']);
});

check('hard-coded locations, portfolios and exclusions are refused', () => {
  assert.deepEqual(rules('lib/x.ts', "const LOCATIONS = [{ id: 3, key: 'nova' }];"), ['hardcoded-places']);
  assert.deepEqual(rules('lib/x.ts', "export const NOVA_PORTFOLIO: Array<[RegExp, string]> = [];"), ['hardcoded-places']);
  assert.deepEqual(rules('lib/x.ts', "const EXCLUDE_PROPS = /test/i;"), ['hardcoded-places']);
  assert.deepEqual(rules('lib/x.ts', "const name = { 3: 'East Office', 12: 'West Office' }[loc];"), ['hardcoded-places']);
  assert.deepEqual(rules('lib/x.ts', "const KIND = { 0: 'In', 1: 'Out' };"), [], 'a map from 0 is not a location map');
});

check('the foundation, the Rent Manager read and the ties page keep the property list, so they read it', () => {
  for (const f of ['lib/property-foundation-load.ts', 'lib/rm-properties.ts', 'lib/property-link-actions.ts', 'app/users/properties/page.tsx']) {
    assert.deepEqual(rules(f, "sb.from('properties').select('id'); sb.from('property_group_members').select('*');"), [], f);
  }
});

check('a property, portfolio, location or group drop-down built by hand is refused', () => {
  assert.deepEqual(rules('app/x/View.tsx', '<option value="">Every property</option>'), ['own-filter']);
  assert.deepEqual(rules('app/x/View.tsx', '<option value="">All portfolios</option>'), ['own-filter']);
  assert.deepEqual(rules('app/x/View.tsx', '<option value="">Every stage</option>'), [], 'other filters are not places');
});

check('own-exclusion: a module\'s own list of what it leaves out, never the foundation\'s table', () => {
  assert.deepEqual(rules('lib/x.ts', "const skip = new Set(settings.excluded_properties);"), ['own-exclusion']);
  assert.deepEqual(rules('lib/x.ts', "s.performance_excluded_properties.includes(k)"), ['own-exclusion']);
  assert.deepEqual(rules('lib/x.ts', "await sb.from('inventory_excluded').select('*')"), ['own-exclusion']);
  assert.deepEqual(rules('lib/x.ts', "if (DEAD_LOCATIONS.has(loc)) continue;"), ['own-exclusion']);
  assert.deepEqual(rules('lib/x.ts', "if (excludedProperty(p.name)) continue;"), ['own-exclusion']);
  assert.deepEqual(rules('lib/x.ts', "if (excludedFrom(f, 'collections', c.property_id, c.rm_unit_id)) continue;"), [], 'the foundation\'s question is the way');
  assert.deepEqual(rules('lib/x.ts', "await sb.from('module_exclusions').insert(row)"), []);
  assert.deepEqual(rules('lib/permissions/catalog.ts', "collections_settings: 'excluded_properties paid_threshold'"), [], 'a column list is not an exclusion');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall ok');
