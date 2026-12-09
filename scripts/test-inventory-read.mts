/**
 * Inventory: finding an appliance by its serial (look-alike characters forgiven) and classing a vendor's
 * wording into the catalog's type and size (docs/inventory-plan.md 3.2, 3.6). Invented serials and wording.
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import * as S from '../lib/inventory-serial.ts';
import * as C from '../lib/inventory-classify.ts';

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
check('what cannot be classed with certainty is left for the reviewer', () => {
  assert.equal(C.classify('Refrigerator, white'), null); // no size
  assert.equal(C.classify('30" range'), null); // no fuel
  assert.equal(C.classify('36" gas range'), null); // a width the catalog does not have
  assert.equal(C.classify('Haul away fee'), null);
});
check('a vendor line is remembered by its model, else by its wording', () => {
  assert.equal(C.lineKey({ model: 'mrt-14 2ab', description: 'x' }), 'id:MRT142AB');
  assert.equal(C.lineKey({ description: 'Vinyl Plank  Oak, 20 sq ft/case' }), 'text:vinyl plank oak 20 sq ft case');
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
