/**
 * The one property foundation (docs/property-foundation-plan.md): Rent Manager properties are the base,
 * parts sit under them, groups hold a property's parts at every level, and a filter that picks a
 * property shows its parts.
 *
 * Run with: npm run test:property-foundation
 */
import assert from 'node:assert/strict';
import {
  buildFoundation, matchesPick, pickOptions, withParts, topOf, isUnder, propertyForRm, propertyLabel, groupNamesOf,
  pickerChoices, nodeOf, NO_PICK, statusOf, STATUS_LABEL, PROPERTY_STATUSES, UNDER, managed, onlyManaged, locationsOf, excludedFrom, keepFor, exclusionsOf, EXCLUSION_MODULES, OUR_OWN, streetKey, partForStreet, levelChoices, LEVEL_KIND, pickFromNames, pickNames, pickFromAddress, PICK_ADDRESS, type PropertyPick,
} from '@/lib/property-foundation';
import { readFileSync } from 'node:fs';
import { MODULE_EXCLUSION_WRITER } from '@/lib/module-exclusions';
import { syncPlan } from '@/lib/property-links';
import { PART_BY_KEY } from '@/lib/permissions/pages';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

// Invented properties in two Rent Manager locations (900 and 901), not Nova's.
const P = (id: string, name: string, parent: string | null, loc: number | null = null, rmId: number | null = null, active = true) =>
  ({ id, name, parent_property_id: parent, rm_location_id: loc, rm_property_id: rmId, active });
const props = [
  P('maple', 'Maple Court', null, 900, 1),
  P('maple-n', 'North Wing', 'maple'),
  P('maple-n-a', 'Building A', 'maple-n'),
  P('maple-s', 'South Wing', 'maple'),
  P('elm', '12 Elm Street', null, 900, 2),
  P('birch', 'Birch Plaza', null, 901, 1),
  P('birch-old', 'Birch Annex', null, 901, 3, false),
  P('twin-a', 'Twin House', null, 901, 4),
];
const rm = [
  { location_id: 900, property_id: 1, location_name: 'East Office', short_name: 'MC', name: 'Maple Court' },
  { location_id: 900, property_id: 2, location_name: 'East Office', short_name: 'ELM', name: '12 Elm Street' },
  { location_id: 901, property_id: 1, location_name: 'West Office', short_name: 'MC', name: 'Birch Plaza' },
  { location_id: 901, property_id: 3, location_name: 'West Office', short_name: 'BA', name: 'Birch Annex' },
  { location_id: 901, property_id: 4, location_name: 'West Office', short_name: 'TW', name: 'Twin House' },
];
const groups = [
  { id: 'g-east', name: 'East Portfolio', kind: 'portfolio', members: ['maple', 'elm'] },
  { id: 'g-west', name: 'West Portfolio', kind: 'portfolio', members: ['birch'] },
  { id: 'g-north', name: 'North Wing Group', kind: 'location', members: ['maple-n'] },
  { id: 'g-old', name: 'Retired Group', kind: 'portfolio', active: false, members: ['elm'] },
];
const f = buildFoundation(props, groups, rm);
const pick = (p: Partial<PropertyPick>): PropertyPick => ({ ...NO_PICK, ...p });

check('every property sits under its Rent Manager property, at any depth', () => {
  assert.equal(topOf(f, 'maple-n-a'), 'maple');
  assert.deepEqual(nodeOf(f, 'maple-n-a')!.path, ['maple', 'maple-n', 'maple-n-a']);
  assert.equal(nodeOf(f, 'maple-n-a')!.depth, 2);
  assert.equal(nodeOf(f, 'maple')!.isPart, false);
  assert.ok(isUnder(f, 'maple-n-a', 'maple-n'));
  assert.ok(!isUnder(f, 'maple-s', 'maple-n'));
});

check('a part takes its Rent Manager property\'s location, never another', () => {
  assert.equal(nodeOf(f, 'maple-n-a')!.locationId, 900);
  assert.equal(nodeOf(f, 'maple-n-a')!.locationName, 'East Office');
  assert.equal(nodeOf(f, 'maple-n-a')!.shortName, null, 'a part has no short code of its own');
  assert.equal(nodeOf(f, 'maple')!.shortName, 'MC');
});

check('one label everywhere: a part is named under its Rent Manager property', () => {
  assert.equal(propertyLabel(f, 'maple-n-a'), `Building A${UNDER}Maple Court`);
  assert.equal(propertyLabel(f, 'elm'), '12 Elm Street');
  assert.equal(propertyLabel(f, null), 'No property');
});

check('tree order: each Rent Manager property by name, its parts after it', () => {
  assert.deepEqual(f.properties.map((p) => p.id), ['elm', 'birch-old', 'birch', 'maple', 'maple-n', 'maple-n-a', 'maple-s', 'twin-a']);
});

check('a group holds its members\' parts at every level; an inactive group holds nothing', () => {
  assert.deepEqual(nodeOf(f, 'maple-n-a')!.groupIds.sort(), ['g-east', 'g-north']);
  assert.deepEqual(nodeOf(f, 'maple-s')!.groupIds, ['g-east']);
  assert.deepEqual(nodeOf(f, 'elm')!.groupIds, ['g-east']);
  assert.ok(!f.groups.some((g) => g.id === 'g-old'));
  assert.deepEqual(groupNamesOf(f, 'maple-n-a'), { portfolios: ['East Portfolio'], groups: ['North Wing Group'] });
});

check('picking a property takes its parts; picking a part takes only that part and below', () => {
  assert.deepEqual([...withParts(f, ['maple-n'])].sort(), ['maple-n', 'maple-n-a']);
  assert.ok(matchesPick(f, 'maple-n-a', pick({ properties: ['maple'] })));
  assert.ok(matchesPick(f, 'maple-n-a', pick({ properties: ['maple-n'] })));
  assert.ok(!matchesPick(f, 'maple-s', pick({ properties: ['maple-n'] })));
  assert.ok(!matchesPick(f, 'maple', pick({ properties: ['maple-n'] })), 'a record on the whole property is not in one part');
});

check('dimensions are all required; within one, any ticked', () => {
  assert.ok(matchesPick(f, 'birch', pick({ portfolios: ['g-east', 'g-west'] })));
  assert.ok(!matchesPick(f, 'birch', pick({ portfolios: ['g-west'], locations: ['900'] })));
  assert.ok(matchesPick(f, 'maple-s', pick({ locations: ['900'], portfolios: ['g-east'] })));
  assert.ok(!matchesPick(f, 'maple-s', pick({ groups: ['g-north'] })));
});

check('a record with no property passes only an empty pick', () => {
  assert.ok(matchesPick(f, null, NO_PICK));
  assert.ok(!matchesPick(f, null, pick({ locations: ['900'] })));
  assert.ok(!matchesPick(f, 'not-a-property', pick({ portfolios: ['g-east'] })));
});

check('options offer only what has records under the other picks, with counts; what is ticked stays', () => {
  const rows = ['maple', 'maple-n-a', 'maple-s', 'elm', 'birch', null];
  const o = pickOptions(f, rows, pick({ portfolios: ['g-east'] }));
  assert.deepEqual(o.locations, [{ key: '900', label: 'East Office', count: 4 }]);
  // The portfolio list ignores its own pick, so both portfolios are offered.
  assert.deepEqual(o.portfolios.map((x) => [x.label, x.count]), [['East Portfolio', 4], ['West Portfolio', 1]]);
  assert.deepEqual(o.groups.map((x) => [x.label, x.count]), [['North Wing Group', 1]]);
  // A property counts its parts' records; parts follow their property.
  assert.deepEqual(o.properties.map((x) => [x.key, x.count]), [['elm', 1], ['maple', 3], ['maple-n', 1], ['maple-n-a', 1], ['maple-s', 1]]);
  const kept = pickOptions(f, ['elm'], pick({ properties: ['twin-a'] }));
  assert.ok(kept.properties.some((x) => x.key === 'twin-a' && x.count === 0), 'a ticked property with no records stays to untick');
});

check('a Rent Manager record finds its portal property in its own location only', () => {
  assert.equal(propertyForRm(f, 900, { rmPropertyId: 1 }), 'maple');
  assert.equal(propertyForRm(f, 901, { rmPropertyId: 1 }), 'birch', 'the same PropertyID in another location is another property');
  assert.equal(propertyForRm(f, 901, { short: 'mc ' }), 'birch', 'short codes are per location, case and spaces aside');
  assert.equal(propertyForRm(f, 900, { short: 'MC' }), 'maple');
  assert.equal(propertyForRm(f, 900, { name: '12 elm street' }), 'elm');
  assert.equal(propertyForRm(f, 900, { name: 'Birch Plaza' }), null, 'never a name from another location');
  assert.equal(propertyForRm(f, 900, { short: 'NOPE', name: 'Maple Court' }), 'maple', 'falls back from code to name');
  assert.equal(propertyForRm(f, null, { rmPropertyId: 1 }), null);
});

check('a name two properties share in one location is no answer', () => {
  const g = buildFoundation([P('a', 'Twin House', null, 901, 4), P('b', 'Twin  house', null, 901, 5)], [], rm);
  assert.equal(propertyForRm(g, 901, { name: 'Twin House' }), null);
  assert.equal(propertyForRm(g, 901, { rmPropertyId: 5 }), 'b');
});

check('a picker leaves inactive properties out unless asked, and can offer Rent Manager properties only', () => {
  assert.ok(!pickerChoices(f).some((p) => p.id === 'birch-old'));
  assert.ok(pickerChoices(f, { inactive: true }).some((p) => p.id === 'birch-old'));
  assert.ok(!pickerChoices(f, { topOnly: true }).some((p) => p.depth > 0));
});

check('a cycle or a missing parent never loops', () => {
  const g = buildFoundation([P('x', 'X', 'y'), P('y', 'Y', 'x'), P('z', 'Z', 'gone')], [], []);
  assert.ok(nodeOf(g, 'x') && nodeOf(g, 'z'));
  assert.equal(topOf(g, 'z'), 'z');
});

check('"No longer managed" leaves a property and every part under it out of counts, runs and pickers', () => {
  // Invented: Oak Row is no longer managed; its wing and the wing's building go with it.
  const g = buildFoundation([
    P('oak', 'Oak Row', null, 902, 1, false), P('oak-w', 'West Wing', 'oak'), P('oak-w-1', 'Building 1', 'oak-w'),
    P('pine', 'Pine Terrace', null, 902, 2), P('pine-s', 'Pine South', 'pine', null, null, false),
    P('cedar', 'Cedar Hall', null, 903, 1, false),
  ], [], [
    { location_id: 902, property_id: 1, location_name: 'North Office', short_name: 'OAK', name: 'Oak Row' },
    { location_id: 902, property_id: 2, location_name: 'North Office', short_name: 'PT', name: 'Pine Terrace' },
    { location_id: 903, property_id: 1, location_name: 'Harbor Office', short_name: 'CH', name: 'Cedar Hall' },
    { location_id: 904, property_id: 1, location_name: 'New Office', short_name: 'NO', name: 'Not In The Portal Yet' },
  ]);
  assert.deepEqual(['oak', 'oak-w', 'oak-w-1', 'pine', 'pine-s', 'cedar'].map((id) => managed(g, id)), [false, false, false, true, false, false]);
  // A part keeps its own switch: the part is off even though its property is managed.
  assert.equal(nodeOf(g, 'oak-w')!.active, true);
  // Unknown or no property is not known to be unmanaged, so it counts.
  assert.equal(managed(g, null), true);
  assert.equal(managed(g, 'not-in-the-foundation'), true);
  const rows = [{ p: 'oak-w-1' }, { p: 'pine' }, { p: null }, { p: 'pine-s' }];
  assert.deepEqual(onlyManaged(g, rows, (r) => r.p).map((r) => r.p), ['pine', null]);
  assert.deepEqual(pickerChoices(g).map((c) => c.id), ['pine']);
  assert.deepEqual(pickerChoices(g, { inactive: true }).map((c) => c.id).sort(), ['cedar', 'oak', 'oak-w', 'oak-w-1', 'pine', 'pine-s']);
  // One list of locations: a location where nothing is managed any more says so; one with nothing in the portal yet stays.
  assert.deepEqual(g.locations.map((l) => [l.name, l.managed]), [['Harbor Office', false], ['New Office', true], ['North Office', true]]);
  assert.deepEqual(locationsOf(g, { managedOnly: true }).map((l) => l.id), [904, 902]);
});

check('a module leaves out a property (with its parts) or one unit, and only that module; no longer managed is every module', () => {
  // Invented: Collections leaves out North Wing; Compliance leaves out unit 7 of Maple Court; Birch Annex is no longer managed.
  const g = buildFoundation(props, groups, rm, [
    { module: 'collections', property_id: 'maple-n', rm_unit_id: null },
    { module: 'compliance', property_id: 'maple', rm_unit_id: 7, unit_name: '7B' },
    { module: 'nonsense' as any, property_id: 'elm', rm_unit_id: null },
  ]);
  assert.equal(excludedFrom(g, 'collections', 'maple-n'), true);
  assert.equal(excludedFrom(g, 'collections', 'maple-n-a'), true, 'a part goes with its property');
  assert.equal(excludedFrom(g, 'collections', 'maple-s'), false, 'a sister part stays');
  assert.equal(excludedFrom(g, 'collections', 'maple'), false, 'the property above stays');
  assert.equal(excludedFrom(g, 'payroll', 'maple-n'), false, 'only that module');
  assert.equal(excludedFrom(g, 'compliance', 'maple', 7), true, 'the unit');
  assert.equal(excludedFrom(g, 'compliance', 'maple-n-a', 7), true, 'the unit, wherever in the property its record sits');
  assert.equal(excludedFrom(g, 'compliance', 'maple', 8), false, 'another unit stays');
  assert.equal(excludedFrom(g, 'compliance', 'maple'), false, 'a unit left out is not the whole property');
  assert.equal(excludedFrom(g, 'compliance', 'elm', 7), false, 'a unit id belongs to its own property and location only');
  for (const m of EXCLUSION_MODULES) if (m !== 'insurance') assert.equal(excludedFrom(g, m, 'birch-old'), true, `no longer managed is out of ${m}`);
  // Insurance is the exception (owner, Dec 15 2026): its records are there because the property is insured.
  assert.equal(excludedFrom(g, 'insurance', 'birch-old'), false, 'Insurance keeps its records at a property no longer managed');
  assert.ok(!pickerChoices(g, { module: 'insurance' }).some((c) => c.id === 'birch-old'), 'but offers it for new work only when asked');
  assert.equal(excludedFrom(g, 'collections', null), false, 'a record with no property is never left out');
  assert.equal(g.exclusions.length, 2, 'an unknown module is dropped');
  const rows = [{ p: 'maple-n-a', u: 1 }, { p: 'maple', u: 7 }, { p: 'maple', u: 8 }, { p: 'elm', u: null }];
  assert.deepEqual(keepFor(g, 'collections', rows, (r) => r.p, (r) => r.u).map((r) => `${r.p}:${r.u}`), ['maple:7', 'maple:8', 'elm:null']);
  assert.deepEqual(keepFor(g, 'compliance', rows, (r) => r.p, (r) => r.u).map((r) => `${r.p}:${r.u}`), ['maple-n-a:1', 'maple:8', 'elm:null']);
  assert.ok(!pickerChoices(g, { module: 'collections' }).some((c) => c.id === 'maple-n' || c.id === 'maple-n-a'));
  assert.ok(pickerChoices(g, { module: 'payroll' }).some((c) => c.id === 'maple-n'));
  assert.deepEqual(exclusionsOf(g, 'collections').map((e) => e.label), [`North Wing${UNDER}Maple Court`]);
  // With no exclusions (the table not made yet), nothing is left out but what is no longer managed.
  assert.equal(excludedFrom(buildFoundation(props, groups, rm), 'collections', 'maple-n'), false);
});

check('who may leave a property out of a module is the same in the app and the database', () => {
  const sql = readFileSync('scripts/sql/2027-01-27-shared-module-exclusions.sql', 'utf8');
  assert.deepEqual(Object.keys(MODULE_EXCLUSION_WRITER).sort(), [...EXCLUSION_MODULES, OUR_OWN].sort());
  for (const [m, part] of Object.entries(MODULE_EXCLUSION_WRITER)) {
    assert.ok(PART_BY_KEY.has(part), `${part} is a part`);
    // A module's own setup part; the company's own is set on Permissions (Administration).
    assert.equal(PART_BY_KEY.get(part)!.module, m === OUR_OWN ? 'admin' : m, `${m}'s writer`);
    assert.match(sql, new RegExp(`when '${m}' then '${part.replace(/\./g, '\\.')}'`), m);
  }
  assert.match(sql, /module_exclusions_scope on public\.module_exclusions as restrictive/);
  assert.match(sql, /references public\.properties \(id\) on delete cascade/);
  assert.doesNotMatch(sql.slice(sql.indexOf('module_exclusions_insert')), /'view'/, 'a write never needs only View');
  // The company's own is written only from Permissions, never by the property list's editors.
  assert.match(sql, /module <> 'all' and \(select private\.can\('insurance\.lists\.properties', 'edit'\)\)/);
});

check('the company\'s own property or unit is left out of every module', () => {
  const g = buildFoundation(props, groups, rm, [
    { module: OUR_OWN, property_id: 'elm', rm_unit_id: null },
    { module: OUR_OWN, property_id: 'birch', rm_unit_id: 12, unit_name: 'Office' },
  ]);
  for (const m of EXCLUSION_MODULES) {
    // Insurance still shows the company's own buildings it insures (owner, Dec 15 2026).
    assert.equal(excludedFrom(g, m, 'elm'), m !== 'insurance', m);
    assert.equal(excludedFrom(g, m, 'birch', 12), m !== 'insurance', m);
    assert.equal(excludedFrom(g, m, 'birch', 13), false, `${m}: another unit stays`);
    assert.equal(excludedFrom(g, m, 'birch'), false, `${m}: the property stays`);
  }
  assert.deepEqual(exclusionsOf(g, OUR_OWN).map((e) => e.label), ['12 Elm Street', 'Birch Plaza']);
});

check('one street rule, and a unit is placed in the part whose street it is at, within its own property only', () => {
  assert.equal(streetKey(' 7 Woodland  Street, Unit 2 '), '7 woodland st unit 2');
  assert.equal(streetKey('101-107 Vine Avenue'), '101 107 vine ave');
  assert.equal(streetKey(null), '');
  const g = buildFoundation(props, groups, rm, [], [
    { property_id: 'maple-n', street: '7 Woodland Street' },
    { property_id: 'maple-n-a', street: '7 Woodland Street Rear' },
    { property_id: 'maple-s', street: '9 Woodland St' },
  ]);
  assert.deepEqual(nodeOf(g, 'maple-n')!.streets, ['7 Woodland Street']);
  assert.equal(partForStreet(g, 'maple', '7 Woodland St Unit 2'), 'maple-n');
  assert.equal(partForStreet(g, 'maple', '7 woodland street rear apt 1'), 'maple-n-a', 'the longest address wins');
  assert.equal(partForStreet(g, 'maple-s', '9 Woodland Street'), 'maple-s', 'any part of the property finds its sisters');
  assert.equal(partForStreet(g, 'maple', '70 Woodland Street'), 'maple', 'no match is the Rent Manager property');
  assert.equal(partForStreet(g, 'elm', '7 Woodland Street'), 'elm', 'never another property\'s part');
  assert.equal(partForStreet(g, 'maple', ''), 'maple');
  assert.equal(partForStreet(g, null, '7 Woodland Street'), null);
  // The database's rule is the same, word for word (private.street_key).
  const sql = readFileSync('scripts/sql/2027-01-28-shared-property-structure.sql', 'utf8');
  const fn = sql.slice(sql.indexOf('function private.street_key'), sql.indexOf('$$;', sql.indexOf('function private.street_key')));
  const pairs = [...fn.matchAll(/'\\m(\w+)\\M', '(\w+)'/g)].map((m) => `${m[1]}>${m[2]}`);
  const tsPairs = [...streetKey.toString().matchAll(/\\b(\w+)\\b\/g, '(\w+)'/g)].map((m) => `${m[1]}>${m[2]}`);
  assert.deepEqual(pairs.sort(), tsPairs.sort());
  assert.equal(pairs.length, 8);
  assert.match(fn, /'\[\^a-z0-9 \]\+', ' '/);
});

check('Insurance\'s own property is in the foundation, can be left out of pickers, and never holds up the morning\'s additions', () => {
  const g = buildFoundation([...props, { ...P('ins', 'Harbor Lot', null, 900, null), rm_property_id: null, source: 'insurance' },
    { ...P('ins-a', 'Harbor Lot Garage', 'ins'), source: 'part' }], groups, rm);
  assert.equal(nodeOf(g, 'ins')!.insuranceOnly, true);
  assert.equal(nodeOf(g, 'ins-a')!.insuranceOnly, true, 'its parts are Insurance\'s own too');
  assert.equal(nodeOf(g, 'maple')!.insuranceOnly, false);
  assert.ok(pickerChoices(g, { module: 'insurance' }).some((c) => c.id === 'ins'), 'Insurance\'s picker offers it');
  assert.ok(!pickerChoices(g).some((c) => c.id === 'ins'), 'it is insurance only, so no other picker does');
  assert.ok(!pickerChoices(g, { module: 'insurance', rmOnly: true }).some((c) => c.id === 'ins' || c.id === 'ins-a'));
  const plan = syncPlan([{ location_id: 900, property_id: 9, location_name: 'East Office', short_name: 'N', name: 'New Place', is_property: true, gone_at: null } as any],
    [{ id: 'ins', name: 'Harbor Lot', rm_location_id: 900, rm_property_id: null, parent_property_id: null, source: 'insurance' },
     { id: 'maple', name: 'Maple Court', rm_location_id: 900, rm_property_id: 1, parent_property_id: null, source: 'rent_manager' }]);
  assert.equal(plan.untied, 0);
  assert.deepEqual(plan.add.map((r: any) => r.name), ['New Place'], 'added in the morning although Harbor Lot waits to be tied');
});

check('a status per Rent Manager property: insurance only is out of every module but Insurance, and its parts go with it', () => {
  const g = buildFoundation([...props, { ...P('lake', 'Lake House', null, 900, 5), status: 'insurance_only' }, P('lake-a', 'Lake House Barn', 'lake'),
    { ...P('elm2', 'Old Elm', null, 900, 6), status: 'not_managed' }], groups, rm);
  assert.deepEqual([...PROPERTY_STATUSES], ['managed', 'insurance_only', 'not_managed']);
  assert.equal(STATUS_LABEL.insurance_only, 'Insurance only');
  assert.equal(statusOf(g, 'lake'), 'insurance_only');
  assert.equal(statusOf(g, 'lake-a'), 'insurance_only', 'a part has its property\'s status');
  assert.equal(statusOf(g, 'birch-old'), 'not_managed', 'the older switch (active off) is no longer managed');
  assert.equal(statusOf(g, 'elm2'), 'not_managed');
  assert.equal(statusOf(g, 'maple-n-a'), 'managed');
  assert.equal(statusOf(g, 'unknown'), 'managed', 'one the foundation doesn\'t know is not known to be unmanaged');
  assert.equal(managed(g, 'lake'), false, 'insurance only is not managed');
  for (const m of EXCLUSION_MODULES) {
    assert.equal(excludedFrom(g, m, 'lake'), m !== 'insurance', m);
    assert.equal(excludedFrom(g, m, 'lake-a'), m !== 'insurance', `${m}: the part`);
  }
  assert.ok(pickerChoices(g, { module: 'insurance' }).some((c) => c.id === 'lake'), 'Insurance\'s picker offers it');
  assert.ok(!pickerChoices(g, { module: 'collections' }).some((c) => c.id === 'lake'));
  assert.ok(!pickerChoices(g).some((c) => c.id === 'lake'), 'a picker with no module is managed only');
  // An Insurance-made property is insurance only too.
  const h = buildFoundation([...props, { ...P('ins', 'Harbor Lot', null, 900, null), source: 'insurance' }], groups, rm);
  assert.equal(statusOf(h, 'ins'), 'insurance_only');
  assert.equal(excludedFrom(h, 'payroll', 'ins'), true);
  // An insurance-only property with an Insurance exclusion is still left out of Insurance.
  const k = buildFoundation([...props, { ...P('lake', 'Lake House', null, 900, 5), status: 'insurance_only' }], groups, rm,
    [{ module: 'insurance', property_id: 'lake', rm_unit_id: null }]);
  assert.equal(excludedFrom(k, 'insurance', 'lake'), true);
  // The app and the database agree on the three statuses and that `active` means managed.
  const sql = readFileSync('scripts/sql/2027-01-30-shared-property-status.sql', 'utf8');
  assert.match(sql, /status in \('managed', 'insurance_only', 'not_managed'\)/);
  assert.match(sql, /when source = 'insurance' then 'insurance_only'/);
});

check('a part kept only for its policies is insurance only: Insurance keeps it, every other module leaves it out', () => {
  const g = buildFoundation([...props.map((p) => (p.id === 'maple-s' ? { ...p, status: 'insurance_only' } : p))], groups, rm);
  assert.equal(statusOf(g, 'maple-s'), 'insurance_only');
  assert.equal(statusOf(g, 'maple'), 'managed', 'its property stays managed');
  assert.equal(statusOf(g, 'maple-n'), 'managed', 'a sister part too');
  assert.equal(excludedFrom(g, 'insurance', 'maple-s'), false);
  assert.equal(excludedFrom(g, 'collections', 'maple-s'), true);
  assert.ok(pickerChoices(g, { module: 'insurance' }).some((c) => c.id === 'maple-s'));
  assert.ok(!pickerChoices(g, { module: 'leasing' }).some((c) => c.id === 'maple-s'));
});

check('insurance only is in no portfolio or group: a group filter leaves out an insurance-only part of a member, which shows under its own name', () => {
  // Invented: East Portfolio holds Maple Court; Maple Court's South Wing is kept only for its policies.
  const g = buildFoundation([...props.map((p) => (p.id === 'maple-s' ? { ...p, status: 'insurance_only' } : p))], groups, rm);
  assert.deepEqual(nodeOf(g, 'maple-s')!.groupIds, [], 'not through the property above it');
  assert.ok(nodeOf(g, 'maple-n')!.groupIds.includes('g-east'), 'a sister building keeps the portfolio');
  const east = pick({ portfolios: ['g-east'] });
  assert.ok(matchesPick(g, 'maple-n-a', east));
  assert.ok(!matchesPick(g, 'maple-s', east), 'the portfolio filter leaves it out');
  assert.ok(matchesPick(g, 'maple-s', pick({ properties: ['maple-s'] })), 'it shows under its own name');
  assert.ok(matchesPick(g, 'maple-s', pick({ properties: ['maple'] })), 'and under its property, the same as any part');
  // A direct membership is ignored too (the database refuses it), and an insurance-only property has none.
  const h = buildFoundation([...props.map((p) => (p.id === 'elm' ? { ...p, status: 'insurance_only' } : p))], groups, rm);
  assert.deepEqual(nodeOf(h, 'elm')!.groupIds, []);
  assert.ok(!matchesPick(h, 'elm', pick({ portfolios: ['g-east'] })));
  const sql = readFileSync('scripts/sql/2027-01-30-shared-property-status.sql', 'utf8');
  assert.match(sql, /create trigger property_group_members_insurance_only before insert or update of property_id on public\.property_group_members/);
  assert.match(sql, /create trigger properties_insurance_only_groups after update of status on public\.properties/);
});

check('an umbrella within an umbrella: picking any level shows everything beneath it, four levels deep, and the picker indents each level', () => {
  // Invented: Harbor Point (Rent Manager) > Harbor Condo > North Court > 9 Quay Street > Rear Building.
  const tree = [...props, P('hp', 'Harbor Point', null, 900, 9), P('hc', 'Harbor Condo', 'hp'), P('nc', 'North Court', 'hc'),
    P('q9', '9 Quay Street', 'nc'), P('qa', 'Rear Building', 'q9'), P('ws', 'West Square', 'hp'), P('w4', '4 West Street', 'ws')];
  const g = buildFoundation(tree, [...groups, { id: 'g-harbor', name: 'Harbor Portfolio', kind: 'portfolio', members: ['hp'] }], rm);
  assert.deepEqual(nodeOf(g, 'qa')!.path, ['hp', 'hc', 'nc', 'q9', 'qa']);
  assert.equal(nodeOf(g, 'qa')!.depth, 4);
  assert.equal(nodeOf(g, 'qa')!.topId, 'hp');
  for (const [picked, inside, outside] of [['hp', ['hc', 'nc', 'q9', 'qa', 'ws', 'w4'], ['maple']], ['hc', ['nc', 'q9', 'qa'], ['ws', 'w4', 'hp']],
    ['nc', ['q9', 'qa'], ['hc', 'ws']], ['q9', ['qa'], ['nc', 'w4']]] as Array<[string, string[], string[]]>) {
    for (const x of [picked, ...inside]) assert.ok(matchesPick(g, x, pick({ properties: [picked] })), `${picked} shows ${x}`);
    for (const x of outside) assert.ok(!matchesPick(g, x, pick({ properties: [picked] })), `${picked} leaves out ${x}`);
  }
  assert.ok(matchesPick(g, 'qa', pick({ portfolios: ['g-harbor'] })), 'the portfolio holds every level');
  assert.deepEqual([...withParts(g, ['hc'])].sort(), ['hc', 'nc', 'q9', 'qa']);
  // The picker: tree order, each level indented under the one above, the name alone in the list.
  const opts = pickOptions(g, ['qa', 'w4', 'q9'], NO_PICK).properties.filter((o) => ['hp', 'hc', 'nc', 'q9', 'qa', 'ws', 'w4'].includes(o.key));
  assert.deepEqual(opts.map((o) => `${'  '.repeat(o.depth ?? 0)}${o.short}`), ['Harbor Point', '  Harbor Condo', '    North Court', '      9 Quay Street', '        Rear Building', '  West Square', '    4 West Street']);
  assert.deepEqual(opts.map((o) => o.count), [3, 2, 2, 2, 1, 1, 1], 'each level counts what is beneath it');
  assert.equal(opts.find((o) => o.key === 'qa')!.label, `Rear Building${UNDER}Harbor Point`, 'the button keeps where it sits');
  assert.deepEqual(pickerChoices(g).filter((c) => c.id.startsWith('q') || c.id === 'hc' || c.id === 'nc').map((c) => c.depth), [1, 2, 3, 4]);
});

check('a Rent Manager property that counts under another in its location: its records go to that one', () => {
  // Invented: Maple Basement is its own Rent Manager property (900 #7) but counts as Maple Court.
  const g = buildFoundation([...props, { ...P('maple-b', 'Maple Basement', null, 900, 7), counts_under_id: 'maple' }], groups,
    [...rm, { location_id: 900, property_id: 7, location_name: 'East Office', short_name: 'MB', name: 'Maple Basement' }]);
  const n = nodeOf(g, 'maple-b')!;
  assert.equal(n.countsUnder, 'maple');
  assert.equal(n.topId, 'maple');
  assert.equal(n.isPart, false, 'not a part: Rent Manager keeps it as its own property');
  assert.deepEqual(n.path, ['maple', 'maple-b']);
  assert.equal(n.label, `Maple Basement${UNDER}Maple Court`);
  assert.ok(n.groupIds.includes('g-east'), 'in Maple Court\'s portfolio');
  assert.equal(propertyForRm(g, 900, { rmPropertyId: 7 }), 'maple', 'by PropertyID');
  assert.equal(propertyForRm(g, 900, { short: 'MB' }), 'maple', 'by short code');
  assert.equal(propertyForRm(g, 901, { rmPropertyId: 7 }), null, 'never in another location');
  assert.ok(matchesPick(g, 'maple-b', pick({ properties: ['maple'] })), 'a filter on Maple Court shows its records');
  assert.ok(!matchesPick(g, 'maple-b', pick({ properties: ['elm'] })), 'and another filter does not');
  assert.ok(!pickerChoices(g).some((c) => c.id === 'maple-b'), 'never offered in a picker');
  const order = g.properties.map((p) => p.id);
  assert.equal(order.indexOf('maple-b'), order.indexOf('maple') + 1, 'listed under Maple Court');
  // It takes Maple Court's status.
  const h = buildFoundation([...props.map((p) => (p.id === 'maple' ? { ...p, status: 'insurance_only' } : p)),
    { ...P('maple-b', 'Maple Basement', null, 900, 7), counts_under_id: 'maple' }], groups, rm);
  assert.equal(statusOf(h, 'maple-b'), 'insurance_only');
  // A target that is itself a part is ignored (the database refuses it): it stays its own property.
  const bad = buildFoundation([...props, { ...P('x', 'Odd', null, 900, 8), counts_under_id: 'maple-n' }], groups, rm);
  assert.equal(nodeOf(bad, 'x')!.countsUnder, null);
  assert.equal(nodeOf(bad, 'x')!.topId, 'x');
});

// Owner, Dec 16 2026: a level (a part with parts under it, here North Wing over Building A) is a property only
// for Insurance; everywhere else it is a group of what is under it, and pickers offer Rent Manager properties
// with their buildings folded in.
const lv = buildFoundation(props, groups, rm, [], [], { levels: 'groups' });
check('a part with parts under it is a level; a building is not', () => {
  assert.equal(nodeOf(f, 'maple-n')!.isLevel, true);
  assert.equal(nodeOf(f, 'maple-n-a')!.isLevel, false);
  assert.equal(nodeOf(f, 'maple-s')!.isLevel, false);
  assert.equal(nodeOf(f, 'maple')!.isLevel, false, 'a Rent Manager property is never a level');
});

check('Insurance keeps the whole tree: a level is a property and no group', () => {
  assert.equal(f.levels, 'properties');
  assert.ok(!f.groups.some((g) => g.kind === LEVEL_KIND));
  assert.ok(pickerChoices(f).some((c) => c.id === 'maple-n'));
  assert.ok(pickOptions(f, ['maple-n-a'], NO_PICK).properties.some((o) => o.key === 'maple-n'));
  assert.deepEqual(levelChoices(f), []);
});

check('elsewhere a level is a group holding itself and everything under it', () => {
  assert.deepEqual(lv.groups.find((g) => g.id === 'maple-n'), { id: 'maple-n', name: 'North Wing', kind: LEVEL_KIND });
  assert.ok(nodeOf(lv, 'maple-n-a')!.groupIds.includes('maple-n'));
  assert.ok(nodeOf(lv, 'maple-n')!.groupIds.includes('maple-n'), 'a record still on the level counts in it');
  assert.ok(!nodeOf(lv, 'maple-s')!.groupIds.includes('maple-n'));
  assert.ok(matchesPick(lv, 'maple-n-a', pick({ groups: ['maple-n'] })));
  assert.ok(!matchesPick(lv, 'maple-s', pick({ groups: ['maple-n'] })));
  const o = pickOptions(lv, ['maple-n-a', 'maple-n', 'maple-s'], NO_PICK);
  assert.deepEqual(o.groups.find((g) => g.key === 'maple-n')!.count, 2);
  assert.deepEqual(levelChoices(lv), [{ id: 'maple-n', label: 'North Wing', under: 'Maple Court' }]);
});

check('elsewhere pickers offer the Rent Manager property and its buildings, never the level', () => {
  const o = pickOptions(lv, ['maple-n-a', 'maple-n', 'maple-s', 'elm'], NO_PICK);
  assert.deepEqual(o.properties.map((x) => x.key), ['elm', 'maple', 'maple-n-a', 'maple-s']);
  const a = o.properties.find((x) => x.key === 'maple-n-a')!;
  assert.equal(a.parent, 'maple', 'a building under a level sits straight under its Rent Manager property');
  assert.equal(a.depth, 1);
  assert.equal(o.properties.find((x) => x.key === 'maple')!.count, 3, 'the property counts the record still on the level');
  assert.equal(o.properties.find((x) => x.key === 'maple')!.parent, null);
  const c = pickerChoices(lv);
  assert.ok(!c.some((x) => x.id === 'maple-n'));
  assert.deepEqual(c.find((x) => x.id === 'maple-n-a'), { id: 'maple-n-a', label: `Building A${UNDER}Maple Court`, parent: 'maple', depth: 1 });
  // A level still ticked from an older pick stays on the list, to untick.
  assert.ok(pickOptions(lv, ['maple-n-a'], pick({ properties: ['maple-n'] })).properties.some((x) => x.key === 'maple-n'));
});

check('an insurance-only property\'s levels are no group', () => {
  const io = buildFoundation(props.map((p) => (p.id === 'maple' ? { ...p, status: 'insurance_only' } : p)), groups, rm, [], [], { levels: 'groups' });
  assert.ok(!io.groups.some((g) => g.id === 'maple-n'));
  assert.deepEqual(nodeOf(io, 'maple-n-a')!.groupIds, []);
});

check('a pick kept in the address by name comes back the same, and a name nothing has is left out', () => {
  const p = pick({ locations: ['900'], portfolios: ['g-east', 'g-west'], groups: ['g-north'], properties: ['maple-n-a'] });
  const names = Object.fromEntries(PICK_ADDRESS.map(([, d]) => [d, pickNames(f, d, p[d])]));
  assert.equal(names.portfolios, 'East Portfolio|West Portfolio', 'several names are joined by "|"');
  assert.equal(names.properties, propertyLabel(f, 'maple-n-a'), 'a part is named by its label, so two parts called the same stay apart');
  assert.deepEqual(pickFromNames(f, names), p);
  // By the property's own name too, any case, spaces around; an unknown name and an empty list pick nothing.
  assert.deepEqual(pickFromNames(f, { properties: ' maple court | Nowhere ' }).properties, ['maple']);
  assert.deepEqual(pickFromNames(f, { portfolios: 'Nowhere' }), NO_PICK);
  assert.deepEqual(pickFromNames(f, {}), NO_PICK);
  assert.equal(pickNames(f, 'groups', []), null, 'nothing picked: nothing in the address');
  // From a page's search params: ?portfolio=&location=; an array (a repeated key) is ignored.
  assert.deepEqual(pickFromAddress(f, { portfolio: 'West Portfolio', location: 'East Office', group: ['North Wing Group'] }),
    pick({ portfolios: ['g-west'], locations: ['900'] }));
  assert.ok(matchesPick(f, 'maple-n-a', pickFromAddress(f, { property: 'Maple Court' })), 'a part counts under its property picked by name');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall ok');
