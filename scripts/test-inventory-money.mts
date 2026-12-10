/**
 * Inventory's money rules, each against a figure worked out by hand (docs/inventory-plan.md 3.1, 3.3, 3.4).
 *
 * Integer cents throughout. Extras (tax, shipping, discounts, lines that aren't stock) spread over the stock
 * lines by the largest remainder; a line's cost spread over its pieces with at most two piece prices; oldest
 * stock first; a price per piece by the item's rule; the week's lines cut into bills of at most the cap,
 * per location, customer and item type. Every total ties to the penny.
 *
 * Figures are invented, in the shapes of real vendor documents.
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import * as M from '../lib/inventory-money.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
const pieceSum = (ps: { qty: number; cents: number }[]) => sum(ps.map((p) => p.qty * p.cents));

/* ------------------------------------------------------------ spreading extras */

check('extras spread in proportion to each line, and add up to the extras', () => {
  const s = M.spreadExtras([{ key: 'a', cents: 30000 }, { key: 'b', cents: 10000 }], 4000);
  assert.deepEqual(s, { a: 3000, b: 1000 });
});
check('odd cents go to the largest remainders, and still tie', () => {
  // 100 over three equal lines: 33.33… each; one line takes the extra cent
  const s = M.spreadExtras([{ key: 'a', cents: 1000 }, { key: 'b', cents: 1000 }, { key: 'c', cents: 1000 }], 100);
  assert.equal(sum(Object.values(s)), 100);
  assert.deepEqual(Object.values(s).sort(), [33, 33, 34]);
});
check('ties in remainder go to the earlier line, so the answer never changes between runs', () => {
  const s = M.spreadExtras([{ key: 'a', cents: 1000 }, { key: 'b', cents: 1000 }], 1);
  assert.deepEqual(s, { a: 1, b: 0 });
});
check('a discount (negative extras) spreads the same way and ties', () => {
  const s = M.spreadExtras([{ key: 'a', cents: 20485 }, { key: 'b', cents: 20485 }], -4097);
  assert.equal(sum(Object.values(s)), -4097);
  assert.ok(Math.abs(s.a - s.b) <= 1);
});
check('a zero-cost line takes no share of the extras', () => {
  const s = M.spreadExtras([{ key: 'a', cents: 0 }, { key: 'b', cents: 5000 }], 300);
  assert.deepEqual(s, { a: 0, b: 300 });
});
check('all lines at zero: the extras spread by quantity instead', () => {
  const s = M.spreadExtras([{ key: 'a', cents: 0, qty: 1 }, { key: 'b', cents: 0, qty: 3 }], 400);
  assert.deepEqual(s, { a: 100, b: 300 });
});
check('no lines with extras is refused', () => {
  assert.throws(() => M.spreadExtras([], 100), /no stock line/i);
});

/* ------------------------------------------------------------ piece costs */

check('a line divides into pieces with at most two prices; the first pieces take the odd cents', () => {
  // 30 pieces for $459.38: 8 × $15.32 + 22 × $15.31
  assert.deepEqual(M.pieceCosts(45938, 30), [{ qty: 8, cents: 1532 }, { qty: 22, cents: 1531 }]);
});
check('an even line has one price', () => {
  assert.deepEqual(M.pieceCosts(66200, 20), [{ qty: 20, cents: 3310 }]);
});
check('one piece takes the whole line', () => {
  assert.deepEqual(M.pieceCosts(52317, 1), [{ qty: 1, cents: 52317 }]);
});
check('a prime number of pieces still ties', () => {
  const p = M.pieceCosts(100000, 7);
  assert.equal(pieceSum(p), 100000);
  assert.ok(p.length <= 2);
});
check('zero pieces, or a negative cost, is refused', () => {
  assert.throws(() => M.pieceCosts(100, 0), /quantity/i);
  assert.throws(() => M.pieceCosts(-1, 2), /negative/i);
});

/* ------------------------------------------------------------ a whole document */

check('flooring sales order: cases plus a shipping line; every case carries its share', () => {
  // 240 cases × $33.10 + $300.00 shipping = $8,244.00
  const r = M.costDocument({
    lines: [{ key: 'floor', qty: 240, cents: 794400, stock: true }],
    extras: [{ kind: 'shipping', cents: 30000 }],
    totalCents: 824400,
  });
  assert.equal(r.ok, true);
  const line = r.lines[0];
  assert.equal(line.shareCents, 30000);
  assert.equal(line.totalCents, 824400);
  assert.deepEqual(line.pieces, [{ qty: 240, cents: 3435 }]);
});
check('appliance estimate: six lines and tax; tax spread over all, the document ties', () => {
  const lines = [
    { key: 'r30', qty: 4, cents: 220000, stock: true },
    { key: 'r24', qty: 2, cents: 98000, stock: true },
    { key: 'f14', qty: 4, cents: 196000, stock: true },
    { key: 'f18', qty: 2, cents: 118000, stock: true },
    { key: 'f10', qty: 2, cents: 76000, stock: true },
    { key: 'r20', qty: 2, cents: 79200, stock: true },
  ];
  const r = M.costDocument({ lines, extras: [{ kind: 'tax', cents: 49987 }], totalCents: 837187 });
  assert.equal(r.ok, true);
  assert.equal(sum(r.lines.map((l) => pieceSum(l.pieces))), 837187);
  assert.equal(sum(r.lines.map((l) => l.shareCents)), 49987);
});
check('online lock order: subtotal, multibuy discount and tax', () => {
  // 10 × $40.97 = $409.70, − $40.97, + $23.40 = $392.13
  const r = M.costDocument({
    lines: [{ key: 'lock', qty: 10, cents: 40970, stock: true }],
    extras: [{ kind: 'discount', cents: -4097 }, { kind: 'tax', cents: 2340 }],
    totalCents: 39213,
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.lines[0].pieces, [{ qty: 3, cents: 3922 }, { qty: 7, cents: 3921 }]);
});
check('a line that is not stock (haul-away) is spread like an extra and has no pieces', () => {
  const r = M.costDocument({
    lines: [
      { key: 'fridge', qty: 1, cents: 60000, stock: true },
      { key: 'haul', qty: 1, cents: 2500, stock: false },
    ],
    extras: [{ kind: 'tax', cents: 3810 }],
    totalCents: 66310,
  });
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  assert.deepEqual(r.lines[0].pieces, [{ qty: 1, cents: 66310 }]);
});
check('a document that does not add up says by how much, and gives no costs', () => {
  const r = M.costDocument({
    lines: [{ key: 'a', qty: 2, cents: 1000, stock: true }],
    extras: [{ kind: 'tax', cents: 64 }],
    totalCents: 1100,
  });
  assert.equal(r.ok, false);
  assert.equal(r.differenceCents, 36); // the document says 36 cents more than its lines and extras
  assert.deepEqual(r.lines, []);
});
check('a discount bigger than everything (a negative stock total) is refused', () => {
  const r = M.costDocument({
    lines: [{ key: 'a', qty: 1, cents: 1000, stock: true }],
    extras: [{ kind: 'discount', cents: -2000 }],
    totalCents: -1000,
  });
  assert.equal(r.ok, false);
  assert.match(r.problem, /less than zero/i);
});
check('a document with no stock line is refused', () => {
  const r = M.costDocument({ lines: [{ key: 'fee', qty: 1, cents: 500, stock: false }], extras: [], totalCents: 500 });
  assert.equal(r.ok, false);
  assert.match(r.problem, /no stock/i);
});
check('a quantity that is not a whole positive number is refused', () => {
  const r = M.costDocument({ lines: [{ key: 'a', qty: 1.5, cents: 1000, stock: true }], extras: [], totalCents: 1000 });
  assert.equal(r.ok, false);
  assert.match(r.problem, /whole/i);
});
check('the input is never changed', () => {
  const input = { lines: [{ key: 'a', qty: 2, cents: 1000, stock: true }], extras: [{ kind: 'tax' as const, cents: 64 }], totalCents: 1064 };
  const copy = JSON.parse(JSON.stringify(input));
  M.costDocument(input);
  assert.deepEqual(input, copy);
});

/* ------------------------------------------------------------ lots, oldest first */

const lots = [
  { id: 'new', order: 2, onHand: 10, cents: 3500 },
  { id: 'old', order: 1, onHand: 3, cents: 3400 },
];
check('a take uses the oldest stock first and says what each piece cost', () => {
  const r = M.takeOldestFirst(lots, 5);
  assert.deepEqual(r.used, [{ lotId: 'old', qty: 3, cents: 3400 }, { lotId: 'new', qty: 2, cents: 3500 }]);
  assert.deepEqual(r.lots.find((l) => l.id === 'old')!.onHand, 0);
  assert.deepEqual(r.lots.find((l) => l.id === 'new')!.onHand, 8);
});
check('a take larger than what is on hand is refused, saying what is on hand', () => {
  assert.throws(() => M.takeOldestFirst(lots, 14), /13 on hand/);
});
check('taking never changes the lots it was given', () => {
  const copy = JSON.parse(JSON.stringify(lots));
  M.takeOldestFirst(lots, 4);
  assert.deepEqual(lots, copy);
});
check('a return goes back at the cost of the newest pieces that unit took', () => {
  // the unit took 3 old + 2 new; bringing back 3 returns 2 new and 1 old
  const taken = [{ lotId: 'old', qty: 3, cents: 3400 }, { lotId: 'new', qty: 2, cents: 3500 }];
  assert.deepEqual(M.returnNewestFirst(taken, 3), [{ lotId: 'new', qty: 2, cents: 3500 }, { lotId: 'old', qty: 1, cents: 3400 }]);
});
check('bringing back more than the unit took is refused', () => {
  assert.throws(() => M.returnNewestFirst([{ lotId: 'a', qty: 2, cents: 100 }], 3), /only 2/);
});
check('on hand is received minus taken plus returned, plus or minus counts', () => {
  assert.equal(M.onHand([
    { kind: 'receive', qty: 20 }, { kind: 'take', qty: -7 }, { kind: 'return', qty: 2 }, { kind: 'count', qty: -1 },
  ]), 14);
});

/* ------------------------------------------------------------ prices */

check('percent markup: worked out per piece, rounded to the cent', () => {
  // $34.35 + 10% = $3.435 → $3.44 (half up)
  assert.deepEqual(M.priceOf({ rule: 'percent', basisPoints: 1000 }, 3435), { unitCents: 3435, markupCents: 344 });
});
check('flat amount added (appliances + $25)', () => {
  assert.deepEqual(M.priceOf({ rule: 'add', cents: 2500 }, 52317), { unitCents: 52317, markupCents: 2500 });
});
check('flat price (door locks $45), whatever the lock cost', () => {
  assert.deepEqual(M.priceOf({ rule: 'flat', cents: 4500 }, 3921), { unitCents: 4500, markupCents: 0 });
});
check('no markup (smoke detectors at cost)', () => {
  assert.deepEqual(M.priceOf({ rule: 'none' }, 2500), { unitCents: 2500, markupCents: 0 });
});
check('a zero cost is a value: percent of zero is zero, add still adds', () => {
  assert.deepEqual(M.priceOf({ rule: 'percent', basisPoints: 1000 }, 0), { unitCents: 0, markupCents: 0 });
  assert.deepEqual(M.priceOf({ rule: 'add', cents: 2500 }, 0), { unitCents: 0, markupCents: 2500 });
});

/* ------------------------------------------------------------ the week */

check('the week runs Monday to Sunday', () => {
  assert.deepEqual(M.weekOf('2026-12-09'), { start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(M.weekOf('2026-12-13'), { start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(M.weekOf('2026-12-14'), { start: '2026-12-14', end: '2026-12-20' });
});
check('the run on a Monday bills the week before', () => {
  assert.deepEqual(M.weekToBill('2026-12-14'), { start: '2026-12-07', end: '2026-12-13' });
});

/* ------------------------------------------------------------ the weekly bills */

const entry = (o: Partial<M.BillEntry>): M.BillEntry => ({
  locationId: 17, customerId: 1650, category: 'flooring', propertyKey: 'P1', unitKey: 'U1', unitLabel: '30-307',
  rmItemId: 46, qty: 1, unitCents: 3435, markupCents: 344, moveIds: ['m'], ...o,
});

check('lines group by location, customer and item type', () => {
  const r = M.cutBills([
    entry({ category: 'flooring' }),
    entry({ category: 'door_locks', unitCents: 4500, markupCents: 0 }),
    entry({ locationId: 1, customerId: 1102 }),
  ], 500000);
  assert.equal(r.bills.length, 3);
});
check('a unit with the same price on two takes becomes one line with both quantities', () => {
  const r = M.cutBills([entry({ qty: 10, moveIds: ['a'] }), entry({ qty: 5, moveIds: ['b'] })], 500000);
  assert.equal(r.bills.length, 1);
  assert.equal(r.bills[0].lines.length, 1);
  assert.equal(r.bills[0].lines[0].qty, 15);
  assert.deepEqual(r.bills[0].lines[0].moveIds, ['a', 'b']);
  assert.equal(r.bills[0].totalCents, 15 * (3435 + 344));
});
check('pieces of one unit at different costs stay separate lines', () => {
  const r = M.cutBills([entry({ qty: 3, unitCents: 3400, markupCents: 340 }), entry({ qty: 2 })], 500000);
  assert.equal(r.bills[0].lines.length, 2);
});
check('a bill never passes the cap; whole units fill in order, property then unit', () => {
  // each unit 40 cases × $37.79 = $1,511.60; the cap $5,000 holds three units
  const es = ['U4', 'U2', 'U3', 'U1'].map((u) => entry({ unitKey: u, unitLabel: u, qty: 40 }));
  const r = M.cutBills(es, 500000);
  assert.equal(r.bills.length, 2);
  assert.deepEqual(r.bills[0].lines.map((l) => l.unitKey), ['U1', 'U2', 'U3']);
  assert.deepEqual(r.bills[1].lines.map((l) => l.unitKey), ['U4']);
  assert.deepEqual(r.bills.map((b) => [b.part, b.parts]), [[1, 2], [2, 2]]);
  r.bills.forEach((b) => assert.ok(b.totalCents <= 500000));
});
check('a single unit over the cap is split by quantity, and the quantities add back up', () => {
  // 200 cases × $37.79 = $7,558; the cap allows 132 cases a bill
  const r = M.cutBills([entry({ qty: 200 })], 500000);
  assert.deepEqual(r.bills.map((b) => b.lines[0].qty), [132, 68]);
  r.bills.forEach((b) => assert.ok(b.totalCents <= 500000));
});
check('one piece priced over the cap cannot be billed and is listed for a person', () => {
  const r = M.cutBills([entry({ category: 'appliances', unitCents: 520000, markupCents: 2500 })], 500000);
  assert.equal(r.bills.length, 0);
  assert.equal(r.overCap.length, 1);
});
check('a bring-back after billing is a credit on the unit; a group that nets to a credit is listed, not billed', () => {
  const r = M.cutBills([
    entry({ unitKey: 'U1', qty: 10 }), entry({ unitKey: 'U1', qty: -2, moveIds: ['ret'] }),
    entry({ customerId: 1191, unitKey: 'U9', qty: -1, moveIds: ['ret2'] }),
  ], 500000);
  assert.equal(r.bills.length, 1);
  assert.equal(r.bills[0].lines[0].qty, 8);
  assert.equal(r.credits.length, 1);
  assert.equal(r.credits[0].customerId, 1191);
});
check('every cent of the week is on exactly one bill, credit or over-cap list', () => {
  const es = Array.from({ length: 37 }, (_, i) => entry({ unitKey: `U${String(i).padStart(2, '0')}`, qty: 1 + (i * 7) % 23 }));
  const r = M.cutBills(es, 500000);
  const want = sum(es.map((e) => e.qty * (e.unitCents + e.markupCents)));
  assert.equal(sum(r.bills.map((b) => b.totalCents)), want);
  assert.equal(sum(r.bills.map((b) => sum(b.lines.map((l) => l.qty * (l.unitCents + l.markupCents))))), want);
});
check('a cap of zero or less is refused', () => {
  assert.throws(() => M.cutBills([entry({})], 0), /cap/i);
});

/* ------------------------------------------------------------ refunds */

check('an appliance moved after billing: refund what the first owner paid, bill the new unit in full', () => {
  const r = M.moveAfterBilling({ billedUnitCents: 52317, billedMarkupCents: 2500 });
  assert.equal(r.refundCents, 54817);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
