/**
 * Inventory: the week's entries become priced bill lines (docs/inventory-plan.md 3.4): takes at the cost of
 * the lots they used, bring-backs as credits, an appliance billed where it ended up, a move after billing
 * refunded to the first owner, and anything Setup is missing held back with the reason. Invented figures.
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import { checkRefs, entriesOf, plansBareAppliance, refundsPaidBy, runWindow, type RunMove, type RunContext } from '../lib/inventory-run-core.ts';
import { weekOf, weekToBill } from '../lib/inventory-money.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const ctx: RunContext = {
  items: new Map([
    ['floor', { category: 'flooring', rmItemId: 46, rule: { rule: 'percent', basisPoints: 1000 } }],
    ['lock', { category: 'door_locks', rmItemId: 47, rule: { rule: 'flat', cents: 4500 } }],
    ['fridge', { category: 'appliances', rmItemId: 60, rule: { rule: 'add', cents: 2500 } }],
    ['norm', { category: 'smoke_detectors', rmItemId: null, rule: { rule: 'none' } }],
  ]),
  units: new Map([['u1', { label: '30-307', propertyId: 'p1' }], ['u2', { label: '30-308', propertyId: 'p1' }], ['u3', { label: '9-A1', propertyId: 'p2' }]]),
  properties: new Map([['p1', { label: 'Elm Court', locationId: 17, customerId: 501 }], ['p2', { label: 'Oak Row', locationId: 14, customerId: null }]]),
};
const take = (id: string, item: string, unit: string, costs: { qty: number; cents: number }[]): RunMove =>
  ({ id, kind: 'take', itemId: item, pieceId: null, unitId: unit, propertyId: null, costs, pieceCents: null, priorBilled: null });

check('a take is priced at the cost of each lot it used', () => {
  const r = entriesOf([take('m1', 'floor', 'u1', [{ qty: 3, cents: 3435 }, { qty: 2, cents: 3500 }])], ctx);
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.entries.map((e) => [e.qty, e.unitCents, e.markupCents]), [[3, 3435, 344], [2, 3500, 350]]);
  assert.equal(r.entries[0].locationId, 17);
  assert.equal(r.entries[0].customerId, 501);
  assert.equal(r.entries[0].unitLabel, '30-307');
});
check('a bring-back is a credit at the cost it was taken at', () => {
  const r = entriesOf([{ ...take('m2', 'floor', 'u1', [{ qty: -1, cents: 3435 }]), kind: 'return' }], ctx);
  assert.deepEqual(r.entries.map((e) => [e.qty, e.unitCents, e.markupCents]), [[-1, 3435, 344]]);
});
check('a flat price ignores the cost', () => {
  const r = entriesOf([take('m3', 'lock', 'u2', [{ qty: 2, cents: 2199 }])], ctx);
  assert.deepEqual(r.entries.map((e) => [e.qty, e.unitCents, e.markupCents]), [[2, 4500, 0]]);
});
check('a common area is billed to its property', () => {
  const r = entriesOf([{ ...take('m4', 'lock', '', [{ qty: 1, cents: 2000 }]), unitId: null, propertyId: 'p1' }], ctx);
  assert.equal(r.entries[0].unitLabel, 'Common area');
  assert.equal(r.entries[0].customerId, 501);
});
check('an installed appliance is its cost plus the amount added', () => {
  const r = entriesOf([{ id: 'i1', kind: 'install', itemId: 'fridge', pieceId: 'pc1', unitId: 'u1', propertyId: null, costs: [], pieceCents: 73148, priorBilled: null }], ctx);
  assert.deepEqual(r.entries.map((e) => [e.qty, e.unitCents, e.markupCents, e.unitLabel]), [[1, 73148, 2500, '30-307']]);
});
check('installed then moved in the same week: billed once, where it ended up', () => {
  const r = entriesOf([
    { id: 'i1', kind: 'install', itemId: 'fridge', pieceId: 'pc1', unitId: 'u1', propertyId: null, costs: [], pieceCents: 73148, priorBilled: null },
    { id: 'v1', kind: 'move', itemId: 'fridge', pieceId: 'pc1', unitId: 'u2', propertyId: null, costs: [], pieceCents: 73148, priorBilled: null },
  ], ctx);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].unitLabel, '30-308');
  assert.deepEqual(r.entries[0].moveIds.sort(), ['i1', 'v1']);
  assert.equal(r.refunds.length, 0);
});
check('moved after it was billed: the first owner is refunded what they paid, the new unit is billed', () => {
  const r = entriesOf([{ id: 'v2', kind: 'move', itemId: 'fridge', pieceId: 'pc1', unitId: 'u2', propertyId: null, costs: [], pieceCents: 73148,
    priorBilled: { unitCents: 73148, markupCents: 2500, unitId: 'u1', runId: 'r0' } }], ctx);
  assert.equal(r.refunds.length, 1);
  assert.equal(r.refunds[0].cents, 75648);
  assert.equal(r.refunds[0].customerId, 501);
  assert.equal(r.refunds[0].unitLabel, '30-307');
  assert.deepEqual(r.entries.map((e) => [e.qty, e.unitLabel]), [[1, '30-308']]);
});
check('what Setup is missing is held back with the reason, never billed to a guess', () => {
  const r = entriesOf([take('m5', 'floor', 'u3', [{ qty: 1, cents: 3400 }]), take('m6', 'norm', 'u1', [{ qty: 1, cents: 1531 }])], ctx);
  assert.equal(r.entries.length, 0);
  assert.equal(r.blocked.length, 2);
  assert.match(r.blocked[0].why, /Oak Row.*customer account/);
  assert.match(r.blocked[1].why, /Rent Manager item/);
});
check('an entry for a unit the portal no longer knows is held back', () => {
  const r = entriesOf([take('m7', 'floor', 'gone', [{ qty: 1, cents: 3400 }])], ctx);
  assert.equal(r.blocked.length, 1);
});

// Billed early to the planned unit (owner, Dec 23 2026).
const pc = (id: string, kind: RunMove['kind'], unitId: string | null, priorBilled: RunMove['priorBilled'] = null): RunMove =>
  ({ id, kind, itemId: 'fridge', pieceId: 'pe1', unitId, propertyId: null, costs: [], pieceCents: 73148, priorBilled });
const paid = { unitCents: 73148, markupCents: 2500, unitId: 'u1', runId: 'r1' };
check('an early bill to the planned unit is billed like an install', () => {
  const r = entriesOf([pc('e1', 'planned', 'u1')], ctx);
  assert.deepEqual(r.entries.map((e) => [e.qty, e.unitCents, e.markupCents, e.unitLabel]), [[1, 73148, 2500, '30-307']]);
  assert.deepEqual(r.refunds, []);
});
check('billed early, then installed in that unit: nothing more is billed, and the install is settled', () => {
  const r = entriesOf([pc('i9', 'install', 'u1', paid)], ctx);
  assert.deepEqual(r.entries, []);
  assert.deepEqual(r.refunds, []);
  assert.deepEqual(r.settled, ['i9']);
});
check('billed early, then installed in another unit: the owner who paid is refunded and the new unit billed', () => {
  const r = entriesOf([pc('i9', 'install', 'u2', paid)], ctx);
  assert.deepEqual(r.refunds.map((x) => [x.moveId, x.unitLabel, x.cents, x.customerId]), [['i9', '30-307', 75648, 501]]);
  assert.deepEqual(r.entries.map((e) => [e.unitLabel, e.unitCents, e.markupCents]), [['30-308', 73148, 2500]]);
});
check('billed early, then written off: the owner is refunded and nobody is billed', () => {
  for (const kind of ['damage', 'vendor_return'] as const) {
    const r = entriesOf([pc('w9', kind, null, paid)], ctx);
    assert.deepEqual(r.entries, []);
    assert.deepEqual(r.refunds.map((x) => [x.moveId, x.unitLabel, x.cents]), [['w9', '30-307', 75648]]);
    assert.deepEqual(r.settled, ['w9']);
  }
});
check('an early bill and a write-off in the same week: nothing billed, nothing refunded, both settled', () => {
  const r = entriesOf([pc('e1', 'planned', 'u1'), pc('w1', 'damage', null)], ctx);
  assert.deepEqual(r.entries, []);
  assert.deepEqual(r.refunds, []);
  assert.deepEqual(r.settled, ['e1', 'w1']);
});
check('an early bill and an install elsewhere in the same week: billed once, where it went', () => {
  const r = entriesOf([pc('e1', 'planned', 'u1'), pc('i1', 'install', 'u2')], ctx);
  assert.deepEqual(r.entries.map((e) => [e.unitLabel, e.moveIds]), [['30-308', ['e1', 'i1']]]);
  assert.deepEqual(r.refunds, []);
});
check('a refund that can’t be worked out holds the write-off back, unsettled', () => {
  const r = entriesOf([pc('w9', 'damage', null, { ...paid, unitId: 'u3' })], ctx);
  assert.deepEqual(r.refunds, []);
  assert.deepEqual(r.settled, []);
  assert.equal(r.blocked.length, 1);
  assert.match(r.blocked[0].why, /refund/);
});

// Bill now (owner, Dec 23 2026).
check('a Monday run bills the week before', () => {
  assert.deepEqual(runWindow('2026-12-23', false, weekOf, weekToBill), { start: '2026-12-14', end: '2026-12-20' });
});
check('a run made now bills up to today, filed under this week', () => {
  assert.deepEqual(runWindow('2026-12-23', true, weekOf, weekToBill), { start: '2026-12-21', end: '2026-12-23' });
  assert.deepEqual(runWindow('2026-12-21', true, weekOf, weekToBill), { start: '2026-12-21', end: '2026-12-21' });
  assert.deepEqual(runWindow('2026-12-27', true, weekOf, weekToBill), { start: '2026-12-21', end: '2026-12-27' });
});
// A planned unit per appliance, serial first at the save.
check('a planned unit on an appliance with its serial typed is fine', () => {
  assert.equal(plansBareAppliance(2, ['u1', 'u2', null]), false);
  assert.equal(plansBareAppliance(0, [null, null]), false);
});
check('a planned unit past the serials typed is on an appliance with no serial', () => {
  assert.equal(plansBareAppliance(1, ['u1', 'u2']), true);
  assert.equal(plansBareAppliance(0, [null, 'u2']), true);
});

// The check that pays a bill is the refund that came with it (owner, Dec 23 2026).
check('a refund whose entry is on the bill is paid by that bill’s check', () => {
  assert.deepEqual(refundsPaidBy([{ id: 'r1', moveIds: ['i1'] }, { id: 'r2', moveIds: ['w9'] }], ['i1', 'i2']), ['r1']);
});
check('the billing rules pair a moved appliance’s refund with the new unit’s bill, and a write-off’s with none', () => {
  const moved = entriesOf([pc('i9', 'install', 'u2', paid)], ctx);
  assert.deepEqual(refundsPaidBy(moved.refunds.map((x) => ({ id: x.moveId, moveIds: [x.moveId] })), moved.entries.flatMap((e) => e.moveIds)), ['i9']);
  const off = entriesOf([pc('w9', 'damage', null, paid)], ctx);
  assert.deepEqual(refundsPaidBy(off.refunds.map((x) => ({ id: x.moveId, moveIds: [x.moveId] })), off.entries.flatMap((e) => e.moveIds)), []);
});
check('a write-off’s refund, or one with no lines, is never matched', () => {
  assert.deepEqual(refundsPaidBy([{ id: 'r2', moveIds: ['w9'] }, { id: 'r3', moveIds: [] }], ['i1']), []);
});
check('the check numbers kept: each once, blanks left out', () => {
  assert.equal(checkRefs([{ Reference: '1043' }, { Reference: ' 1043 ' }, { Reference: '' }, { Reference: '1044' }]), '1043, 1044');
  assert.equal(checkRefs([]), '');
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
