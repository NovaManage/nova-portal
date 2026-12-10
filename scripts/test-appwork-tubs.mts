/**
 * Rowan's tubs, read from AppWork: the money only from his own words, the scope from the
 * words or their English, AppWork's AI never, and anything doubtful flagged rather than
 * guessed. The two orders are shaped on the real 38315 (69-301) and 37774 (30-C6).
 *
 * Run with: npm run test:tubs
 */
import assert from 'node:assert/strict';
import {
  slimOrder, parseOrder, amountsIn, scopeIn, countIn, tubComment, photosOf, priceOf, flagsOf, isTechs, commentNamesUnit, ownNotes,
  aiNotes, nyDay, finishedSince, mrTubOrder, tubRef, TubRef, isTubCategory, isMakeReadyJob, appworkLink, sameUnitFlag, tubIncludedText, mergeOrder, isConcern, withAcceptances, type TubRates,
} from '../lib/appwork-tubs-core.ts';
import { tubBills } from '../lib/payroll-engine.ts';

import { looksHeic } from '../lib/heic.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const ROWAN = 'Rowan Redd Pike';
const img = (n: number) => Array.from({ length: n }, (_, i) => ({ uuid: `u${i}-xxxxxx`, content_type: 'image/jpeg', url: `https://s3/x${i}?sig` }));
const ev = (name: string, at: string, by: string, description: string, attachments: any[] = []) =>
  ({ id: Math.floor(Math.random() * 1e6), event_name: name, datetime: at, created_by: by, description, attachments, language: 'es' });

const o38315 = slimOrder({
  id: 38315, property_id: 7, property_name: 'Carriage-Regency Apartments', unit_id: 501, unit_number: '69-301',
  category: 'AC Issues', subcategory: 'Other', description: 'Pintar bañera', assigned_to: ROWAN, assigned_to_id: 88,
  completed_at: '2026-10-02T19:40:00Z',
  events: [
    ev('created', '2026-09-29T13:00:00Z', 'Office', 'Pintar bañera'),
    ev('comment', '2026-09-29T13:01:00Z', 'AppWork AI - BETA', 'Step 1: sand the tub. Step 2: apply primer. Cost about $250 in materials.'),
    ev('comment', '2026-10-01T15:00:00Z', ROWAN, 'Antes', img(8)),
    ev('completed', '2026-10-02T19:40:00Z', ROWAN, 'Pintar bañera mas envolvente $300', img(8)),
  ],
});
const o37774 = slimOrder({
  id: 37774, property_id: 7, property_name: 'Carriage-Regency Apartments', unit_id: 502, unit_number: '30-C6',
  category: 'AC Issues', description: 'Pintar bañera', assigned_to: ROWAN, assigned_to_id: 88,
  completed_at: '2026-09-17T20:10:00Z',
  events: [ev('completed', '2026-09-17T20:10:00Z', ROWAN, 'Esta listo', img(1))],
});

const rates: TubRates = {
  pay: { tub: 200, surround: 300, full: 400, tile: 100 },
  bill: { tub: 550, surround: 550, full: 800, tile: 150 },
};

check('the photo addresses are not kept, only the id and type', () => {
  const a = o38315.events[3].attachments[0] as any;
  assert.deepEqual(Object.keys(a).sort(), ['type', 'uuid']);
});

check('his orders are found by who they were assigned to, by id once it is known', () => {
  assert.ok(isTechs({ assigned_to: 'rówan rédd píke' }, { id: null, name: ROWAN }));
  assert.ok(isTechs({ assigned_to: 'Someone else', assigned_to_id: 88 }, { id: 88, name: ROWAN }));
  assert.ok(!isTechs({ assigned_to: ROWAN, assigned_to_id: 12 }, { id: 88, name: ROWAN }));
});

check('dollar figures: $300, $ 1,100.00 and 300$ — a bare number is not money', () => {
  assert.deepEqual(amountsIn('Pintar bañera mas envolvente $300'), [300]);
  assert.deepEqual(amountsIn('total $ 1,100.00'), [1100]);
  assert.deepEqual(amountsIn('baño completo 400$'), [400]);
  assert.deepEqual(amountsIn('unidad 30-C6 piso 3'), []);
});

check('scope: a surround outranks a tub, a full bathroom outranks both; tiles are on top', () => {
  assert.equal(scopeIn('Pintar bañera mas envolvente').scope, 'surround');
  assert.equal(scopeIn('pintar banera').scope, 'tub');
  assert.equal(scopeIn('Baño completo y losas').scope, 'full');
  assert.equal(scopeIn('Baño completo y losas').tile, true);
  assert.equal(scopeIn('Esta listo').scope, null);
});

check('38315: $300, tub and surround — the AI comment is set apart and never read for money', () => {
  assert.equal(aiNotes(o38315).length, 1);
  assert.ok(ownNotes(o38315).every((n) => !/AppWork AI/.test(n.by)));
  const p = parseOrder(o38315);
  assert.equal(p.amount, 300);
  assert.deepEqual(p.amounts, [300]);           // not the AI's $250
  assert.equal(p.scope, 'surround');
  assert.equal(p.amountFrom, 'Pintar bañera mas envolvente $300');
});

check('38315: all sixteen photos, in the order they were taken', () => {
  const ph = photosOf(o38315);
  assert.equal(ph.length, 16);
  assert.ok(ph.every((x, i) => i === 0 || ph[i - 1].at <= x.at));
});

check('38315: nothing flagged at the rates — pays $300, bills $550', () => {
  const p = parseOrder(o38315);
  const price = priceOf(p.scope, p.tile, rates);
  assert.deepEqual(price, { pay: 300, bill: 550 });
  const flags = flagsOf({ parsed: p, price, images: 16, beforePeriod: false, priorTubs: [], unitMatched: true, unitText: '69-301' });
  assert.deepEqual(flags, []);
});

check('37774: "Esta listo" — no amount and fewer than two photos, both flagged, nothing guessed', () => {
  const p = parseOrder(o37774, (t) => (t === 'Esta listo' ? 'It is ready' : null));
  assert.equal(p.amount, null);
  assert.equal(p.scope, null);
  const flags = flagsOf({ parsed: p, price: priceOf(p.scope, p.tile, rates), images: 1, beforePeriod: true,
    priorTubs: [{ date: '2026-10-07', amount: 800, comment: 'Bathtub Refinishings 30-C6 full bathroom' }],
    unitMatched: true, unitText: '30-C6' });
  const keys = flags.map((f) => f.key);
  assert.ok(keys.includes('no_amount'));
  assert.ok(keys.includes('photos'));
  assert.ok(keys.includes('no_scope'));
  assert.ok(keys.includes('earlier'));
  assert.ok(keys.some((k) => k.startsWith('prior:')));
});

check('a tub billed in the unit after he finished is this job billed by hand; one before is a second tub', () => {
  const p = parseOrder(o38315);
  const price = priceOf(p.scope, p.tile, rates);
  const keys = (date: string) => flagsOf({ parsed: p, price, images: 16, beforePeriod: false, unitMatched: true, unitText: '69-301',
    completedDay: '2026-10-02', priorTubs: [{ date, amount: 550, comment: 'Bathtub Refinishings 69-301' }] }).map((f) => f.key);
  assert.deepEqual(keys('2026-10-07'), ['billed:2026-10-07']);
  assert.deepEqual(keys('2026-10-02'), ['billed:2026-10-02']);
  assert.deepEqual(keys('2026-03-01'), ['prior:2026-03-01']);
});

check('the scope may come from the English; the amount never does', () => {
  const o = slimOrder({ id: 1, property_id: 1, unit_id: 1, unit_number: 'X', assigned_to: ROWAN, completed_at: '2026-10-01T12:00:00Z',
    events: [ev('completed', '2026-10-01T12:00:00Z', ROWAN, 'trabajo hecho trescientos')] });
  const p = parseOrder(o, () => 'full bathroom done, $300');
  assert.equal(p.scope, 'full');
  assert.equal(p.amount, null);
});

check('different amounts in his notes are flagged, not added up or picked', () => {
  const o = slimOrder({ id: 2, property_id: 1, unit_id: 1, unit_number: 'X', assigned_to: ROWAN, completed_at: '2026-10-01T12:00:00Z',
    events: [ev('comment', '2026-10-01T11:00:00Z', ROWAN, 'bañera $200'), ev('completed', '2026-10-01T12:00:00Z', ROWAN, 'bañera $300')] });
  const p = parseOrder(o);
  assert.equal(p.amount, null);
  const f = flagsOf({ parsed: p, price: priceOf(p.scope, p.tile, rates), images: 4, beforePeriod: false, priorTubs: [], unitMatched: true, unitText: 'X' });
  assert.ok(f.some((x) => x.key === 'amounts'));
});

check('a note amount that is not the rate is flagged', () => {
  const o = slimOrder({ id: 3, property_id: 1, unit_id: 1, unit_number: 'X', assigned_to: ROWAN, completed_at: '2026-10-01T12:00:00Z',
    events: [ev('completed', '2026-10-01T12:00:00Z', ROWAN, 'bañera $250')] });
  const p = parseOrder(o);
  const f = flagsOf({ parsed: p, price: priceOf(p.scope, p.tile, rates), images: 4, beforePeriod: false, priorTubs: [], unitMatched: true, unitText: 'X' });
  assert.ok(f.some((x) => x.key === 'amount_off'));
});

check('the one-year check finds the unit in the office’s own wording, and only that unit', () => {
  assert.ok(commentNamesUnit('Bathtub Refinishings 30-C6 full bathroom', '30-C6'));
  assert.ok(commentNamesUnit('Bathtub Refinishings140-1', '140-1'));
  assert.ok(commentNamesUnit('73-C06, 221-204, 221-205, 9-402', '221-204'));
  assert.ok(!commentNamesUnit('Bathtub Refinishings 30-C60', '30-C6'));
  assert.ok(!commentNamesUnit('Bathtub Refinishings 130-C6', '30-C6'));
});

check('how many tubs: a number or number word before a tub or bathroom word, never a unit number', () => {
  assert.equal(countIn('Pintar 2 bañera mas envolvente  en el mismo apartamento $600'), 2);
  assert.equal(countIn('2 baños.  Pintar 2 boñas mas envolvente $600'), 2);
  assert.equal(countIn('dos baños completos $800'), 2);
  assert.equal(countIn('two full bathrooms'), 2);
  assert.equal(countIn('Pintar bañera mas envolvente $300'), null);
  assert.equal(countIn('30-2 bañera $200'), null);
  assert.equal(countIn('Pintar solo bañera $200'), null);
});

check('32836 and 37859: two tubs and surrounds in one unit, $600 — the rate twice, nothing flagged', () => {
  for (const [id, notes] of [
    [32836, ['Pintar 2 bañera mas envolvente  en el mismo apartamento $600']],
    [37859, ['2 baños.  Pintar 2 boñas mas envolvente $600', '2 baños. Pintar 2 bañera mas envolvente $600']],
  ] as [number, string[]][]) {
    const o = slimOrder({ id, property_id: 1, unit_id: 1, unit_number: 'X', assigned_to: ROWAN, completed_at: '2026-10-01T12:00:00Z',
      events: notes.map((t, i) => ev(i === notes.length - 1 ? 'completed' : 'comment', `2026-10-01T1${i}:00:00Z`, ROWAN, t)) });
    const p = parseOrder(o);
    assert.equal(p.count, 2);
    assert.equal(p.scope, 'surround');
    const price = priceOf(p.scope, p.tile, rates, p.count!);
    assert.deepEqual(price, { pay: 600, bill: 1100 });
    assert.deepEqual(flagsOf({ parsed: p, price, images: 6, beforePeriod: false, priorTubs: [], unitMatched: true, unitText: 'X', count: 2 }), []);
  }
});

check('notes that disagree on how many are flagged until a person says', () => {
  const o = slimOrder({ id: 4, property_id: 1, unit_id: 1, unit_number: 'X', assigned_to: ROWAN, completed_at: '2026-10-01T12:00:00Z',
    events: [ev('comment', '2026-10-01T11:00:00Z', ROWAN, 'bañera mas envolvente $300'), ev('completed', '2026-10-01T12:00:00Z', ROWAN, '2 bañeras mas envolvente $600')] });
  const p = parseOrder(o);
  assert.equal(p.count, null);
  const price = priceOf(p.scope, p.tile, rates, 1);
  const keys = (chosen: boolean) => flagsOf({ parsed: p, price, images: 4, beforePeriod: false, priorTubs: [], unitMatched: true, unitText: 'X',
    count: 1, countChosen: chosen }).map((f) => f.key);
  assert.ok(keys(false).includes('counts'));
  assert.ok(!keys(true).includes('counts'));
});

check('two tubs is one bill line and one charge, worded as the office did 50-N224', () => {
  assert.equal(tubComment({ unitCode: '50-N224', scope: 'surround', tile: false, count: 2, orderId: 32836 }),
    'Bathtub Refinishings 50-N224 2 bathrooms, tub and surround WO 32836');
  assert.equal(tubComment({ unitCode: '30-C5', scope: 'full', tile: false, count: 2, orderId: 1 }), 'Bathtub Refinishings 30-C5 2 full bathrooms WO 1');
  assert.equal(tubComment({ unitCode: '69-301', scope: 'surround', tile: false, orderId: 38315 }), 'Bathtub Refinishings 69-301 tub and surround WO 38315');
  assert.equal(tubComment({ unitCode: '386-A1', scope: 'full', tile: true, orderId: 37357 }), 'Bathtub Refinishings 386-A1 full bathroom plus tile repair WO 37357');
  assert.equal(tubComment({ unitCode: 'X', scope: 'full', tile: true, count: 2, tiles: 1, orderId: 2 }), 'Bathtub Refinishings X 2 full bathrooms plus tile repair in 1 bathroom WO 2');
  assert.equal(tubComment({ unitCode: 'X', scope: 'full', tile: true, count: 2, tiles: 2, orderId: 2 }), 'Bathtub Refinishings X 2 full bathrooms plus tile repair in both WO 2');
});

check('two tubs and tile: nothing priced and nothing included until a person says in how many bathrooms', () => {
  const o = slimOrder({ id: 5, property_id: 1, unit_id: 1, unit_number: 'X', assigned_to: ROWAN, completed_at: '2026-10-01T12:00:00Z',
    events: [ev('completed', '2026-10-01T12:00:00Z', ROWAN, '2 baños completos mas Reparaciones de azulejos $900')] });
  const p = parseOrder(o);
  assert.equal(p.count, 2);
  assert.equal(p.tile, true);
  assert.deepEqual(priceOf(p.scope, true, rates, 2), { pay: null, bill: null });
  const open = flagsOf({ parsed: p, price: priceOf(p.scope, true, rates, 2), images: 6, beforePeriod: false, priorTubs: [],
    unitMatched: true, unitText: 'X', count: 2 }).map((f) => f.key);
  assert.ok(open.includes('count_tile'));
  assert.ok(!open.includes('no_rate'));
  // Tile in one of the two: the rate twice, the tile once.
  assert.deepEqual(priceOf('full', true, rates, 2, 1), { pay: 900, bill: 1750 });
  assert.deepEqual(priceOf('full', true, rates, 2, 2), { pay: 1000, bill: 1900 });
  const said = flagsOf({ parsed: p, price: priceOf('full', true, rates, 2, 1), images: 6, beforePeriod: false, priorTubs: [],
    unitMatched: true, unitText: 'X', count: 2, tiles: 1 }).map((f) => f.key);
  assert.deepEqual(said, []);
  // One tub with tile needs no question.
  assert.deepEqual(priceOf('full', true, rates), { pay: 500, bill: 950 });
});

check('a finish late in the evening is that day in New York, not the next', () => {
  assert.equal(nyDay('2026-11-08T02:30:00Z'), '2026-11-07');
});

check('tub bills: one per location, a line per job, a TUBS charge each, nothing loaded on top', () => {
  const period = { startsOn: '2026-10-25', endsOn: '2026-11-07', processOn: '2026-11-09' };
  const groups = [{ key: 'tubs_cra', location: 'CRA', label: 'Carriage Tub Bill' }, { key: 'tubs_sbm', location: 'SBM', label: 'SBM' }];
  const { bills, invoices } = tubBills([
    { orderId: 38315, unitCode: '69-301', rmUnit: '69-301', shortName: 'CRA', location: 'CRA', bill: 550, comment: 'Bathtub Refinishings 69-301 WO 38315', problem: null },
    { orderId: 40856, unitCode: '34-B11', rmUnit: '34-B11', shortName: 'CRA', location: 'CRA', bill: 950, comment: 'c', problem: null },
    { orderId: 1, unitCode: 'Z', rmUnit: null, shortName: 'CRA', location: 'CRA', bill: 550, comment: 'c', problem: 'no unit' },
  ], period, groups, '6052');
  assert.deepEqual(bills.filter((b) => b.kind === 'H').map((b) => [b.group, b.amount]), [['tubs_cra', 1500]]);
  assert.deepEqual(bills.filter((b) => b.kind === 'D').map((b) => [b.unit, b.gl, b.amount]), [['34-B11', '6052', 950], ['69-301', '6052', 550]]);
  assert.deepEqual(invoices.map((i) => [i.chargeType, i.amount]), [['TUBS', 950], ['TUBS', 550]]);
});

/* The pull reads every order and picks the finished ones itself: asked for only "completed" ones,
   AppWork left out all of his at four properties (8-3S, 15V-402, 212-C01, 87-A3, 87-B3; 11/2026). */
check('finished since: the completion date decides, open and cancelled orders do not count', () => {
  const since = '2026-09-01';
  // 8-3S, order 33966: finished 09/20 in New York.
  assert.equal(finishedSince({ status: 'completed', completed_at: '2026-09-20T15:04:57Z' }, since), true);
  // A completion date with any status word still counts: the date is what was done.
  assert.equal(finishedSince({ status: 'Closed', completed_at: '2026-09-09T15:27:22Z' }, since), true);
  // Before the start date, as New York reads it: 11:30 PM on 08/31 is 03:30 on 09/01 in UTC.
  assert.equal(finishedSince({ status: 'completed', completed_at: '2026-09-01T03:30:00Z' }, since), false);
  assert.equal(finishedSince({ status: 'completed', completed_at: '2026-09-01T04:30:00Z' }, since), true);
  // Open, assigned, cancelled: not his finished work.
  assert.equal(finishedSince({ status: 'assigned', completed_at: null }, since), false);
  assert.equal(finishedSince({ status: 'open' }, since), false);
  assert.equal(finishedSince({ status: 'cancelled', completed_at: '2026-09-20T15:00:00Z' }, since), false);
  // Completed with no date on the list: kept for its full read to settle.
  assert.equal(finishedSince({ status: 'completed' }, since), true);
});

check('two work orders in one unit: each says so, naming the other, with nothing typed and no amounts', () => {
  const f = sameUnitFlag([{ orderId: 36963, completedDay: '2026-09-09', status: 'open' }]);
  assert.equal(f.key, 'same_unit');
  assert.match(f.text, /^Two jobs for this unit: order 36963, finished Sep 9(, 2026)? \(not decided\)\./);
  assert.match(f.text, /decline the other/);
  assert.doesNotMatch(f.text, /\$/);
  const g = sameUnitFlag([{ orderId: 1, completedDay: '2026-09-02', status: 'paid' }, { orderId: 2, completedDay: '2026-09-03', status: 'included' }]);
  assert.match(g.text, /^3 jobs for this unit: order 1, finished Sep 2(, 2026)? \(paid already\); order 2, finished Sep 3(, 2026)? \(in this run\)\./);
});

/* A job the office billed by hand already is paid in the run and never billed again: the line goes
   to the engine with a bill of nothing, which makes no bill line and no TUBS charge (owner, Nov 24 2026). */
check('paid only: a job billed by hand already makes no bill line and no TUBS charge', () => {
  const period = { startsOn: '2026-11-08', endsOn: '2026-11-21', processOn: '2026-11-24' };
  const groups = [{ key: 'tubs_cra', location: 'CRA', label: 'Carriage Tub Bill' }];
  const { bills, invoices } = tubBills([
    { orderId: 36966, unitCode: '30-C6', rmUnit: '30-C6', shortName: 'CRA', location: 'CRA', bill: 0, comment: 'Bathtub Refinishings 30-C6 WO 36966', problem: null },
    { orderId: 37358, unitCode: '48-A10', rmUnit: '48-A10', shortName: 'CRA', location: 'CRA', bill: 550, comment: 'Bathtub Refinishings 48-A10 WO 37358', problem: null },
  ], period, groups, '6052');
  assert.deepEqual(bills.filter((b) => b.kind === 'D').map((b) => b.unit), ['48-A10']);
  assert.deepEqual(bills.filter((b) => b.kind === 'H').map((b) => b.amount), [550]);
  assert.deepEqual(invoices.map((i) => i.comment), ['Bathtub Refinishings 48-A10 WO 37358']);
  // Only paid-only jobs: no bill at all.
  const none = tubBills([{ orderId: 36966, unitCode: '30-C6', rmUnit: '30-C6', shortName: 'CRA', location: 'CRA', bill: 0, comment: 'c', problem: null }],
    period, groups, '6052');
  assert.equal(none.bills.length, 0);
  assert.equal(none.invoices.length, 0);
});

check('paid only: the history says nothing is billed, and never his pay', () => {
  const job = { unitNumber: '30-C6', count: 1, scope: 'tub' as const, tile: false, price: { bill: 550 }, flags: [] };
  assert.match(tubIncludedText(job, 36966), /bills \$550$/);
  const t = tubIncludedText(job, 36966, false);
  assert.match(t, /paid only: the owner was billed by hand already, so nothing is billed$/);
  assert.doesNotMatch(t, /\$/);
});

check('a full read without a completion date keeps the one the list gave', () => {
  const listed = { id: 33966, unit_number: '8-3S', status: 'completed', completed_at: '2026-09-20T15:04:57Z', assigned_to_id: 44 };
  const full = { id: 33966, completed_at: null, status: '', events: [{ event_name: 'Completed' }], description: 'Pintar bañera' };
  const m = mergeOrder(listed, full);
  assert.equal(m.completed_at, '2026-09-20T15:04:57Z');
  assert.equal(m.status, 'completed');
  assert.equal(m.description, 'Pintar bañera');
  assert.equal(m.events.length, 1);
  // What the full read does say wins.
  assert.equal(mergeOrder(listed, { completed_at: '2026-09-21T10:00:00Z' }).completed_at, '2026-09-21T10:00:00Z');
  assert.equal(slimOrder(m).completedAt, '2026-09-20T15:04:57Z');
});

/* A concerning alert holds the pay buttons until a person accepts it, each one on its own, with who
   and when kept (owner, Nov 24 2026). */
check('concerns: a tub within the year, another order, an earlier job and missing photos must each be accepted', () => {
  for (const k of ['prior:2026-03-04', 'billed:2026-10-01', 'same_unit', 'earlier', 'photos']) assert.equal(isConcern(k), true, k);
  for (const k of ['amount_off', 'amounts', 'no_amount', 'no_scope', 'scopes', 'counts', 'count_tile', 'no_rate', 'unit']) assert.equal(isConcern(k), false, k);
  const flags = [
    { key: 'prior:2026-03-04', text: 'A tub was billed in this unit on Mar 4 …' },
    { key: 'photos', text: 'Only one photo …' },
    { key: 'amount_off', text: 'His note says $350; the rate for this is $300.' },
  ];
  const none = withAcceptances(flags, [], () => null);
  assert.equal(none.toAccept, 2);
  assert.equal(none.flags.find((f) => f.key === 'amount_off')!.concern, undefined);
  // One accepted: the other still holds the pay button.
  const one = withAcceptances(flags, [{ key: 'photos', by: 'u1', at: '2026-11-24T18:00:00Z' }], (id) => (id === 'u1' ? 'Bella' : null));
  assert.equal(one.toAccept, 1);
  assert.deepEqual(one.flags.find((f) => f.key === 'photos')!.accepted, { by: 'Bella', at: '2026-11-24T18:00:00Z' });
  assert.equal(one.flags.find((f) => f.key === 'prior:2026-03-04')!.accepted, null);
  // An acceptance is for that flag only: a new tub charge on another date is a new alert to accept.
  const other = withAcceptances([{ key: 'prior:2026-06-01', text: '…' }], [{ key: 'prior:2026-03-04', by: 'u1', at: 'x' }], () => null);
  assert.equal(other.toAccept, 1);
  const both = withAcceptances(flags, [{ key: 'photos', by: 'u1', at: 'x' }, { key: 'prior:2026-03-04', by: 'u2', at: 'y' }], () => null);
  assert.equal(both.toAccept, 0);
});

check('his finished Tub Reglazing task on the make-ready board is a tub job, under minus its id', () => {
  assert.equal(isTubCategory('Tub Reglazing'), true);
  assert.equal(isTubCategory('Paint'), false);
  const o = mrTubOrder({
    item_id: 6304, aw_property_id: 7, name: 'Tub Reglazing', description: '', completed: '2026-12-05', assignee: ROWAN, assignee_id: 88,
    cost: 300, comments: [{ at: '2026-12-05T15:00:00Z', by: ROWAN, text: 'Bañera y pared' }],
    photos: [{ uuid: 'mr1', type: 'image/jpeg', at: '2026-12-05T15:01:00Z', by: ROWAN }, { uuid: 'mr2', type: 'image/jpeg', at: '2026-12-05T15:02:00Z', by: ROWAN }],
  }, { aw_property_id: 7, property_name: 'Elm Court', unit_id: 404, unit_number: '100-404' });
  assert.equal(o.orderId, -6304);
  assert.equal(isMakeReadyJob(o.orderId), true);
  assert.equal(o.unitNumber, '100-404');
  assert.equal(o.unitId, 404);
  // A day without a time reads as that day in New York.
  assert.equal(nyDay(o.completedAt), '2026-12-05');
  assert.equal(photosOf(o).filter((p) => p.image).length, 2);
  // The Cost on the task is read as an amount of his, against the rate.
  const p = parseOrder(o, () => null);
  assert.deepEqual(p.amounts, [300]);
  assert.equal(tubRef(-6304), 'make-ready task 6304');
  assert.equal(TubRef(64849), 'Order 64849');
  assert.equal(tubComment({ unitCode: '100-404', scope: 'tub', tile: false, orderId: -6304 }), 'Bathtub Refinishings 100-404 MR 6304');
  assert.match(sameUnitFlag([{ orderId: -6304, completedDay: '2026-12-05', status: 'open' }]).text, /^Two jobs for this unit: make-ready task 6304, finished Dec 5/);
});

check("each job opens in AppWork: an order at its own page, a make-ready task at its unit's make-ready list", () => {
  assert.deepEqual(appworkLink(64849, null, '100-404'), { href: 'https://admin.appworkco.com/orders/64849', label: 'Open in AppWork', hint: null });
  assert.deepEqual(appworkLink(null, 7397, '101-306'), { href: 'https://admin.appworkco.com/make_ready/7397', label: 'Open in AppWork', hint: null });
  // A task whose card is unknown falls back to the board, with the unit to search for.
  const t = appworkLink(null, null, '100-404');
  assert.equal(t.href, 'https://admin.appworkco.com/make_ready');
  assert.equal(t.hint, 'search for 100-404');
  // A make-ready job's own (negative) number never becomes an order link; nor does a work order's negative card.
  assert.equal(appworkLink(-6304, 9110, '100-404').href, 'https://admin.appworkco.com/make_ready/9110');
  assert.equal(appworkLink(null, -64849, '100-404').href, 'https://admin.appworkco.com/make_ready');
});

check('an iPhone photo (HEIC) is known by its type or its own bytes, so it can be shown as JPEG', () => {
  const ftyp = (brand: string) => new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftyp' + brand)]);
  assert.equal(looksHeic('image/heic', new Uint8Array()), true);
  assert.equal(looksHeic('image/HEIF; charset=binary', new Uint8Array()), true);
  assert.equal(looksHeic('application/octet-stream', ftyp('heic')), true);
  assert.equal(looksHeic('', ftyp('mif1')), true);
  assert.equal(looksHeic('image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), false);
  // An AVIF or an MP4 has an ftyp box too, with its own brand: not converted.
  assert.equal(looksHeic('application/octet-stream', ftyp('avif')), false);
  assert.equal(looksHeic('video/mp4', ftyp('isom')), false);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
