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
  pickerChoices, nodeOf, NO_PICK, UNDER, managed, onlyManaged, locationsOf, type PropertyPick,
} from '@/lib/property-foundation';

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

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall ok');
