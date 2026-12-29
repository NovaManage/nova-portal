/**
 * Inventory: finding an appliance by its serial (look-alike characters forgiven) and classing a vendor's
 * wording into the catalog's type and size (docs/inventory-plan.md 3.2, 3.6). Invented serials and wording.
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import * as S from '../lib/inventory-serial.ts';
import * as C from '../lib/inventory-classify.ts';
import { DOC_SCHEMA, STICKER_SCHEMA } from '../lib/inventory-read-schema.ts';
import * as P from '../lib/inventory-scope.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* ------------------------------------------------------------ serials */

const known = [
  { id: 'a', serial: '9GA1234567B' },
  { id: 'b', serial: '9GA7654321X' },
  { id: 'c', serial: 'XX00112' },
  { id: 'd', serial: 'XX0O113' },
];

check('a serial is stored in capitals, letters and digits only, without its label', () => {
  assert.equal(S.cleanSerial(' s/n: 9ga-123 4567b '), '9GA1234567B');
  assert.equal(S.cleanSerial('Serial No. 4a1 23'), '4A123');
});
check('an exact read opens the appliance', () => {
  assert.deepEqual(S.matchSerial('9GA1234567B', known), { kind: 'exact', id: 'a' });
});
check('look-alike characters (0/O, 1/I, 5/S, 8/B) are forgiven', () => {
  assert.deepEqual(S.matchSerial('9GAI234567B', known), { kind: 'near', id: 'a' });
  assert.deepEqual(S.matchSerial('9GA12345678', known), { kind: 'near', id: 'a' });
});
check('one smudged character still finds exactly one', () => {
  assert.deepEqual(S.matchSerial('9GA1234X67B', known), { kind: 'near', id: 'a' });
});
check('a missing character still finds it', () => {
  assert.deepEqual(S.matchSerial('9GA123467B', known), { kind: 'near', id: 'a' });
});
check('two near matches are shown to pick from, never guessed', () => {
  const r = S.matchSerial('XX0O114', known); // one off from both c and d
  assert.equal(r.kind, 'choose');
});
check('nothing close: none', () => {
  assert.deepEqual(S.matchSerial('9ZZ9999999', known), { kind: 'none' });
});
check('a short read is never guessed at', () => {
  assert.deepEqual(S.matchSerial('9GA12', known), { kind: 'none' });
});
check('the last 4 characters find every appliance ending that way', () => {
  assert.deepEqual(S.matchLast('567B', known), ['a']);
  assert.deepEqual(S.matchLast('56', known), []);
});

/* ------------------------------------------------------------ type and size */

check('fridges class to the nearest size by cubic feet', () => {
  assert.deepEqual(C.classify('Midea 14.2-cu ft Top-Freezer Refrigerator (White)'), { kind: 'fridge', size: '14' });
  assert.deepEqual(C.classify('Frigidaire 18 cu. ft. top freezer refrigerator'), { kind: 'fridge', size: '18' });
  assert.deepEqual(C.classify('Apartment fridge 10.1 cubic feet'), { kind: 'fridge', size: '9.8' });
  assert.deepEqual(C.classify('Refrigerator 16.6 CF'), { kind: 'fridge', size: '16.6' });
  assert.deepEqual(C.classify('Refrigerator 17.5 cu ft'), { kind: 'fridge', size: '18' });
  assert.deepEqual(C.classify('Refrigerator 11.9 cu ft'), { kind: 'fridge', size: '9.8' });
});
check('ranges class by width and fuel', () => {
  assert.deepEqual(C.classify('30 in. 4-burner gas range, white'), { kind: 'range_gas', size: '30' });
  assert.deepEqual(C.classify('Range 24" electric coil'), { kind: 'range_electric', size: '24' });
  assert.deepEqual(C.classify('20-inch freestanding electric range'), { kind: 'range_electric', size: '20' });
});
check('the fuel the line names wins over a hint: an electric glass top can have "burners", a gas range "elements"', () => {
  // A vendor's estimate (Dec 10 2026) had a 20" electric glass-top range "with 4 burners": left unmatched.
  assert.deepEqual(C.classify('20" Glass Top 4 Burner Electric Range (White)'), { kind: 'range_electric', size: '20' });
  assert.deepEqual(C.classify('30-in 4 Burners 4.8-cu ft Freestanding Natural Gas Range'), { kind: 'range_gas', size: '30' });
  assert.deepEqual(C.classify('30" gas range, 5 heating elements'), { kind: 'range_gas', size: '30' });
  assert.deepEqual(C.classify('24" range, 4 burners'), { kind: 'range_gas', size: '24' }); // only a hint: still gas
  assert.equal(C.classify('30" gas or electric range'), null); // names both: the reviewer decides
});
check('what cannot be classed with certainty is left for the reviewer', () => {
  assert.equal(C.classify('Refrigerator, white'), null); // no size
  assert.equal(C.classify('30" range'), null); // no fuel
  assert.equal(C.classify('36" gas range'), null); // a width the catalog does not have
  assert.equal(C.classify('Haul away fee'), null);
  // Never a size much bigger than the fridge (owner, Dec 29 2026): an 8.6 cu ft fridge is not the 9.8.
  assert.equal(C.classify('LG 8.6-cu ft Counter-Depth Top-Freezer Refrigerator ( White )'), null);
  assert.deepEqual(C.newSize('LG 8.6-cu ft Counter-Depth Top-Freezer Refrigerator ( White )'), { kind: 'fridge', size: '8.6' });
  assert.equal(C.classify('Refrigerator 13 cu ft'), null);
  assert.deepEqual(C.classify('Refrigerator 9.4 cu ft'), { kind: 'fridge', size: '9.8' });
  assert.deepEqual(C.newSize('36" gas range'), { kind: 'range_gas', size: '36' });
  assert.equal(C.newSize('Midea 14.2-cu ft Top-Freezer Refrigerator (White)'), null); // classed already
  assert.equal(C.newSize('Haul away fee'), null);
  // A new size is named like the catalog's and the billing location's own.
  assert.deepEqual(C.applianceNames('fridge', '8.6'), { name: 'Fridge 8.6 CF', nameEs: 'Refrigerador 8.6 pies', rmName: '8.6 CF Fridge', rmDescription: '8.6 Cubic Feet Refrigerator' });
  assert.deepEqual(C.applianceNames('range_gas', '36'), { name: 'Range 36" gas', nameEs: 'Estufa de gas 36"', rmName: 'Stove 36" G', rmDescription: '36" Gas Stoves' });
  assert.equal(C.applianceNames('fridge', 'big'), null);
  assert.equal(C.applianceNames('range_electric', '8.6'), null);
});
check('a vendor line is remembered by its model, else by its wording', () => {
  assert.equal(C.lineKey({ model: 'mrt-14 2ab', description: 'x' }), 'id:MRT142AB');
  assert.equal(C.lineKey({ description: 'Vinyl Plank  Oak, 20 sq ft/case' }), 'text:vinyl plank oak 20 sq ft case');
});

/* ------------------------------------------------------------ a document's lines to the catalog */

const items = [
  { id: 'f14', category: 'appliances', appliance_kind: 'fridge', size: '14' },
  { id: 'f18', category: 'appliances', appliance_kind: 'fridge', size: '18' },
  { id: 'r30e', category: 'appliances', appliance_kind: 'range_electric', size: '30' },
  { id: 'vinyl', category: 'flooring', appliance_kind: null, size: null },
];
check('dollars become cents exactly, from text or numbers', () => {
  assert.equal(C.toCents('1,234.56'), 123456);
  assert.equal(C.toCents(12.345), 1235);      // half up, not 1234 from 1234.4999…
  assert.equal(C.toCents('$33.10'), 3310);
  assert.equal(C.toCents('-5.005'), -501);
  assert.equal(C.toCents('(12.50)'), -1250);  // accounting minus
  assert.equal(C.toCents(0), 0);
  assert.equal(C.toCents(''), null);
  assert.equal(C.toCents('abc'), null);
});
check('a vendor is known under one key however the document spells it', () => {
  assert.equal(C.vendorKey('The Home Supply Co. #4412'), C.vendorKey('HOME SUPPLY CO'));
  assert.notEqual(C.vendorKey('Floor Mart'), C.vendorKey('Floor Depot'));
});
check('a line matched before is matched the same way again', () => {
  const learned = new Map([['id:MRT142AB', { item_id: 'f18', not_stock: false }]]);
  // the remembered choice wins over the class the wording suggests
  assert.deepEqual(C.proposeItem({ model: 'MRT14-2AB', description: '14.2 cu ft top freezer refrigerator' }, items, learned),
    { itemId: 'f18', stock: true, how: 'learned' });
});
check('a fee remembered as not inventory stays not inventory', () => {
  const learned = new Map([['text:haul away', { item_id: null, not_stock: true }]]);
  assert.deepEqual(C.proposeItem({ description: 'Haul Away' }, items, learned), { itemId: null, stock: false, how: 'learned' });
});
check('an appliance is matched by its type and size', () => {
  assert.deepEqual(C.proposeItem({ description: 'Midea 14.2-cu ft Top-Freezer Refrigerator' }, items, new Map()),
    { itemId: 'f14', stock: true, how: 'class' });
});
check('a fee or service line is proposed as not inventory', () => {
  for (const d of ['Delivery fee', 'Haul away old appliance', 'Installation labor', 'Extended protection plan']) {
    assert.deepEqual(C.proposeItem({ description: d }, items, new Map()), { itemId: null, stock: false, how: 'fee' }, d);
  }
});
check('anything else waits for the reviewer to pick', () => {
  assert.deepEqual(C.proposeItem({ description: 'Vinyl plank, oak' }, items, new Map()), { itemId: null, stock: true, how: 'none' });
  // a class the catalog has no item for is not guessed into a neighbour
  assert.deepEqual(C.proposeItem({ description: '24" electric range' }, items, new Map()),
    { itemId: null, stock: true, how: 'none', missing: { kind: 'range_electric', size: '24' } });
  // A size the catalog doesn't have is flagged with what to add, never matched to the nearest (Dec 29 2026).
  assert.deepEqual(C.proposeItem({ description: 'LG 8.6-cu ft Top-Freezer Refrigerator' }, items, new Map()),
    { itemId: null, stock: true, how: 'none', missing: { kind: 'fridge', size: '8.6' } });
});

/* ------------------------------------------------------------ the AI's answer shape */

// The AI service refuses a schema whose enum holds a value its declared type doesn't allow: an enum with null
// under type ['string', 'null'] stopped every document from being read (Dec 10 2026). Walk every node.
function enumProblems(node: any, path = '$'): string[] {
  if (!node || typeof node !== 'object') return [];
  const out: string[] = [];
  if (Array.isArray(node.enum)) {
    const types = node.type === undefined ? null : [].concat(node.type);
    for (const v of node.enum) {
      const t = v === null ? 'null' : typeof v;
      if (v === null || !types || !types.includes(t)) out.push(`${path}: ${JSON.stringify(v)} under type ${JSON.stringify(node.type)}`);
    }
  }
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') out.push(...enumProblems(v, `${path}.${k}`));
  return out;
}

check('every enum in the reading schemas holds only values of its own declared type, never null', () => {
  assert.deepEqual(enumProblems(DOC_SCHEMA), []);
  assert.deepEqual(enumProblems(STICKER_SCHEMA), []);
});

check('a document kind may still be left empty (null), through anyOf', () => {
  const k = (DOC_SCHEMA as any).properties.doc_kind;
  assert.ok(k.anyOf.some((x: any) => x.type === 'null'));
  assert.ok(k.anyOf.some((x: any) => x.enum?.includes('estimate')));
});

/* ------------------------------------------------------------ places left out, location names */

const x = P.excludedFrom([
  { location_id: 7, property_id: null, unit_id: null },
  { location_id: null, property_id: 'prop-a', unit_id: null },
  { location_id: null, property_id: 'prop-b', unit_id: 'unit-b2' },
]);

check('a location, a property or a unit can be left out, each on its own', () => {
  assert.equal(P.leftOut(x, { unitId: 'u1', propertyId: 'prop-z', locationId: 7 }), true, 'its location is out');
  assert.equal(P.leftOut(x, { unitId: 'u1', propertyId: 'prop-a', locationId: 3 }), true, 'its property is out');
  assert.equal(P.leftOut(x, { propertyId: 'prop-a', locationId: 3 }), true, 'a common area of a property left out');
  assert.equal(P.leftOut(x, { unitId: 'unit-b2', propertyId: 'prop-b', locationId: 3 }), true, 'the unit itself is out');
  assert.equal(P.leftOut(x, { unitId: 'unit-b1', propertyId: 'prop-b', locationId: 3 }), false, 'its neighbour is still in');
  assert.equal(P.leftOut(P.NOTHING_EXCLUDED, { unitId: 'unit-b2', propertyId: 'prop-a', locationId: 7 }), false, 'nothing left out');
});

check('a unit left out never leaves out its whole property', () => {
  assert.equal(x.properties.has('prop-b'), false);
  assert.equal(P.leftOut(x, { propertyId: 'prop-b', locationId: 3 }), false, 'its common areas are still in');
});

check('a location is named as people know it, not by its database name', () => {
  assert.equal(P.locationName({ FriendlyName: 'Elm Park - East', Name: 'elmparkeast' }, 12), 'Elm Park - East');
  assert.equal(P.locationName({ FriendlyName: '  ', Name: 'elmparkeast' }, 12), 'elmparkeast');
  assert.equal(P.locationName({}, 1), 'Location 1');
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
