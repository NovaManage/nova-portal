/**
 * Unit paints from the make-ready board's Paint tasks (owner, Dec 8 2026): the painter is paid the
 * rate for the unit type, the Cost typed on the task says one coat or two, and anything that does not
 * agree — a Cost that is no rate, a written type that is not Rent Manager's — is flagged, never paid
 * as typed. The owner is billed the pay plus $150 to 5203 with a PAINT charge.
 *
 * Run with: npm run test:paint
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rmUnitTypeOf,
  unitTypesIn, unitTypeIn, costOf, paintPrice, coatsFromCost, decidePaint, paintRatesFrom, withPaintAcceptances, paintBlocker,
  paintComment, paintIncludedText, isPaintCategory, isPaintConcern, samePaintUnitFlag, woPaintItem, isPaintOrder, paintRef, PaintRef, orderCost, type PaintRates,
} from '../lib/appwork-paint-core.ts';
import { paintBills } from '../lib/payroll-engine.ts';
import { workPayTie } from '../lib/payroll-work-tie.ts';
import { painterEntries, painterNumbers } from '../lib/payroll-work-entry.ts';
import { missingJobAccounts } from '../lib/payroll-setup-checks.ts';
import { buildViews, type RunSlice } from '../lib/payroll-insights.ts';
import { invoiceFileName } from '../lib/payroll.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

// The owner's rates, Dec 8 2026, as rate rows newest first.
const RATES: PaintRates = paintRatesFrom([
  { kind_key: 'paint_pay_studio', value: 600 }, { kind_key: 'paint_pay_1br', value: 700 },
  { kind_key: 'paint_pay_2br', value: 900 }, { kind_key: 'paint_pay_3br', value: 1100 },
  { kind_key: 'paint_pay_second_coat', value: 100 }, { kind_key: 'paint_bill_upcharge', value: 150 },
]);

check('the rates read from their rows', () => {
  assert.deepEqual(RATES, { pay: { studio: 600, '1br': 700, '2br': 900, '3br': 1100 }, secondCoat: 100, upcharge: 150 });
  // The newest row wins: the list comes newest first.
  const r = paintRatesFrom([{ kind_key: 'paint_pay_studio', value: 650 }, { kind_key: 'paint_pay_studio', value: 600 }]);
  assert.equal(r.pay.studio, 650);
  assert.equal(r.pay['1br'], null);
});

check('every price in the owner’s table, and the bill is pay plus $150', () => {
  const want: Array<[any, 1 | 2, number, number]> = [
    ['studio', 1, 600, 750], ['1br', 1, 700, 850], ['2br', 1, 900, 1050], ['3br', 1, 1100, 1250],
    ['studio', 2, 700, 850], ['1br', 2, 800, 950], ['2br', 2, 1000, 1150], ['3br', 2, 1200, 1350],
  ];
  for (const [t, c, pay, bill] of want) assert.deepEqual(paintPrice(t, c, RATES), { pay, bill }, `${t} ${c}`);
  assert.deepEqual(paintPrice(null, 1, RATES), { pay: null, bill: null });
  // A missing rate prices nothing rather than a part.
  assert.deepEqual(paintPrice('2br', 2, { ...RATES, secondCoat: null }), { pay: null, bill: null });
  assert.deepEqual(paintPrice('2br', 1, { ...RATES, upcharge: null }), { pay: 900, bill: null });
});

check('Rent Manager’s unit types as Nova’s locations write them: bedrooms/baths', () => {
  // Every form on the live board on Dec 8 2026.
  const cases: Array<[string, string | null]> = [['1Bed/ 1 bath', '1br'], ['1/1', '1br'], ['2/1', '2br'], ['0/1', 'studio'],
    ['2Bd/BR', '2br'], ['2Bd/1BR', '2br'], ['Studio', 'studio'], ['1/1 CF', '1br'], ['3bd/2br', '3br'], ['3/1.5', '3br'],
    ['2Bd/2BR', '2br'], ['2/1 CF', '2br'], ['3Bd/1BR', '3br'], ['4/2', null], ['3/1', '3br'], ['Store', null], ['2br w den', '2br'],
    ['STU', 'studio'], ['1BR', '1br'], ['', null]];
  for (const [t, want] of cases) assert.equal(rmUnitTypeOf(t), want, t);
});

check('unit types as people write them, in English and Spanish', () => {
  const cases: Array<[string, string[]]> = [
    ['Studio', ['studio']], ['estudio', ['studio']], ['STU', ['studio']], ['Efficiency unit', ['studio']],
    ['1 bedroom', ['1br']], ['1BR', ['1br']], ['1 br', ['1br']], ['one bedroom', ['1br']], ['1-bed', ['1br']],
    ['2 bedrooms', ['2br']], ['2bd', ['2br']], ['two bed', ['2br']], ['2 habitaciones', ['2br']], ['dos cuartos', ['2br']],
    ['3 Bedroom', ['3br']], ['3BR', ['3br']], ['tres dormitorios', ['3br']], ['3 recámaras', ['3br']],
    ['Paint 2 bedroom and the studio closet', ['studio', '2br']],
    // A bare number, a unit name or a coat count is no unit type.
    ['Unit 2, two coats', []], ['30-C2', []], ['Paint', []], ['study room', []], ['21 bedrooms', []],
  ];
  for (const [text, want] of cases) assert.deepEqual(unitTypesIn(text), want, text);
  assert.equal(unitTypeIn('2 bedroom'), '2br');
  assert.equal(unitTypeIn('studio and 1 bedroom'), null);
  assert.equal(unitTypeIn(null), null);
});

check('the Cost as AppWork may give it', () => {
  assert.equal(costOf(700), 700);
  assert.equal(costOf('700'), 700);
  assert.equal(costOf('$1,100.00'), 1100);
  assert.equal(costOf('800.5'), 800.5);
  for (const v of [null, undefined, '', 0, '0', 'seven hundred', '7oo', -5, NaN]) assert.equal(costOf(v), null, String(v));
});

check('the coats come from the Cost for the unit type', () => {
  assert.equal(coatsFromCost(700, '1br', RATES), 1);
  assert.equal(coatsFromCost(800, '1br', RATES), 2);
  assert.equal(coatsFromCost(600, 'studio', RATES), 1);
  assert.equal(coatsFromCost(700, 'studio', RATES), 2);
  assert.equal(coatsFromCost(1200, '3br', RATES), 2);
  // Not a rate for that type, or no type: not read as either.
  assert.equal(coatsFromCost(900, '1br', RATES), null);
  assert.equal(coatsFromCost(750, '1br', RATES), null);
  assert.equal(coatsFromCost(700, null, RATES), null);
  assert.equal(coatsFromCost(null, '1br', RATES), null);
});

const base = { rates: RATES, beforePeriod: false, unitMatched: true, chosenType: null, chosenCoats: null, rmTypeText: '1BR' } as const;

check('a clean job: written type agrees with Rent Manager, Cost is the one-coat rate', () => {
  const d = decidePaint({ ...base, cost: 700, typesWritten: ['1br'], rmType: '1br' });
  assert.equal(d.type, '1br');
  assert.equal(d.coats, 1);
  assert.deepEqual(d.price, { pay: 700, bill: 850 });
  assert.deepEqual(d.flags, []);
});

check('two coats from the Cost, and billed $150 over the pay', () => {
  const d = decidePaint({ ...base, cost: 1000, typesWritten: ['2br'], rmType: '2br', rmTypeText: '2BR' });
  assert.equal(d.coats, 2);
  assert.deepEqual(d.price, { pay: 1000, bill: 1150 });
  assert.deepEqual(d.flags, []);
});

check('a Cost that is no rate is flagged, priced at one coat, never paid as typed', () => {
  const d = decidePaint({ ...base, cost: 950, typesWritten: ['1br'], rmType: '1br' });
  assert.deepEqual(d.price, { pay: 700, bill: 850 });
  const f = d.flags.find((x) => x.key === 'cost_off')!;
  assert.ok(f, 'flagged');
  assert.match(f.text, /\$950/);
  assert.match(f.text, /\$700 for one coat and \$800 for two/);
  // The plain words carry no amount: for anyone who may not see the painter's pay.
  assert.doesNotMatch(f.plain!, /\$|\d{3}/);
  assert.ok(isPaintConcern('cost_off'));
});

check('a written type that is not Rent Manager’s is a concern; the written one is priced', () => {
  const d = decidePaint({ ...base, cost: 900, typesWritten: ['2br'], rmType: '1br', rmTypeText: '1BR' });
  assert.equal(d.type, '2br');
  assert.equal(d.coats, 1);
  const f = d.flags.find((x) => x.key === 'type_differs')!;
  assert.match(f.text, /2 bedroom; Rent Manager has the unit as a 1 bedroom \(1BR\)/);
  assert.ok(isPaintConcern('type_differs'));
  // Set by hand, the person's type settles it: no flag, and the Cost is read for that type.
  const set = decidePaint({ ...base, cost: 900, typesWritten: ['2br'], rmType: '1br', chosenType: '1br' });
  assert.equal(set.type, '1br');
  assert.ok(set.flags.some((x) => x.key === 'cost_off'), 'now the Cost is no 1 bedroom rate');
  assert.ok(!set.flags.some((x) => x.key === 'type_differs'));
});

check('no type written: Rent Manager’s is used and said; with neither, nothing is priced', () => {
  const d = decidePaint({ ...base, cost: 1100, typesWritten: [], rmType: '3br' });
  assert.equal(d.type, '3br');
  assert.deepEqual(d.price, { pay: 1100, bill: 1250 });
  assert.ok(d.flags.some((x) => x.key === 'no_type' && /Rent Manager’s 3 bedroom/.test(x.text)));
  assert.ok(!isPaintConcern('no_type'), 'Rent Manager’s type is the unit’s own: said, not held');
  const none = decidePaint({ ...base, cost: 700, typesWritten: [], rmType: null, rmTypeText: null });
  assert.equal(none.type, null);
  assert.deepEqual(none.price, { pay: null, bill: null });
  assert.equal(paintBlocker({ ...none, unitMatched: true }), 'Say the unit type first, with Change the unit type.');
});

check('two types written is stopped until a person says which', () => {
  const d = decidePaint({ ...base, cost: 700, typesWritten: ['studio', '1br'], rmType: '1br' });
  assert.ok(d.flags.some((x) => x.key === 'types'));
  assert.match(paintBlocker({ ...d, unitMatched: true })!, /more than one unit type/);
});

check('no Cost: priced as one coat, held until accepted or the coats are set', () => {
  const d = decidePaint({ ...base, cost: null, typesWritten: ['studio'], rmType: 'studio', rmTypeText: 'STU' });
  assert.deepEqual(d.price, { pay: 600, bill: 750 });
  assert.ok(d.flags.some((x) => x.key === 'no_cost'));
  const set = decidePaint({ ...base, cost: null, typesWritten: ['studio'], rmType: 'studio', chosenCoats: 2 });
  assert.deepEqual(set.price, { pay: 700, bill: 850 });
  assert.ok(!set.flags.some((x) => x.key === 'no_cost'));
});

check('coats set by hand against the Cost are said', () => {
  const d = decidePaint({ ...base, cost: 800, typesWritten: ['1br'], rmType: '1br', chosenCoats: 1 });
  assert.equal(d.coats, 1);
  assert.ok(d.flags.some((x) => x.key === 'coats_set'));
});

check('before the period, an unmatched unit, a missing rate', () => {
  const d = decidePaint({ ...base, cost: 700, typesWritten: ['1br'], rmType: '1br', beforePeriod: true, unitMatched: false });
  assert.ok(d.flags.some((x) => x.key === 'earlier'));
  assert.ok(d.flags.some((x) => x.key === 'unit'));
  assert.match(paintBlocker({ ...d, unitMatched: false })!, /Match the unit/);
  const noRate = decidePaint({ ...base, cost: 700, typesWritten: ['1br'], rmType: '1br', rates: { ...RATES, upcharge: null } });
  assert.ok(noRate.flags.some((x) => x.key === 'no_rate'));
  assert.match(paintBlocker({ ...noRate, unitMatched: true })!, /no paint rate/);
});

check('concerns are accepted one at a time', () => {
  const flags = [...decidePaint({ ...base, cost: 950, typesWritten: ['2br'], rmType: '1br' }).flags, samePaintUnitFlag([{ itemId: 9, completedDay: '2026-12-01' }])];
  const none = withPaintAcceptances(flags, [], () => null);
  assert.equal(none.toAccept, 3); // the Cost, the type, the same unit
  const one = withPaintAcceptances(flags, [{ key: 'type_differs', by: 'u1', at: 'x' }], (id) => (id === 'u1' ? 'Bella' : null));
  assert.equal(one.toAccept, 2);
  assert.deepEqual(one.flags.find((f) => f.key === 'type_differs')!.accepted, { by: 'Bella', at: 'x' });
});

check('the bill line and the history', () => {
  assert.equal(paintComment({ unitCode: '30-C6', type: '2br', coats: 2, itemId: 81234 }), 'Unit Turn Paint 30-C6 2 bedroom, 2 coats MR 81234');
  assert.equal(paintComment({ unitCode: '4D', type: 'studio', coats: 1, itemId: 5 }), 'Unit Turn Paint 4D studio MR 5');
  // What it bills, never what the painter is paid.
  assert.equal(paintIncludedText({ unitNumber: '4D', type: '1br', coats: 2, bill: 950 }, 7), 'Included unit paint 4D (task 7): 1 bedroom, two coats, bills $950');
  assert.ok(isPaintCategory('Paint'));
  assert.ok(isPaintCategory('Painting'));
  assert.ok(!isPaintCategory('Trash Out'));
});

check('paint bills: one bill per location to 5203, a PAINT charge per line, nothing for a problem or zero', () => {
  const period = { startsOn: '2026-12-06', endsOn: '2026-12-19', processOn: '2026-12-21' } as any;
  const groups = [{ key: 'paint_nova', location: 'Nova', label: 'Nova South Paint Bill' }, { key: 'paint_cra', location: 'CRA', label: 'Carriage Paint Bill' }];
  const l = (orderId: number, unitCode: string, location: string, bill: number, problem: string | null = null) =>
    ({ orderId, unitCode, rmUnit: unitCode, shortName: 'X', location, bill, comment: `Unit Turn Paint ${unitCode}`, problem });
  const { bills, invoices } = paintBills([l(2, '4D', 'Nova', 850), l(1, '2F', 'Nova', 1150), l(3, '9A', 'CRA', 750, 'no unit'), l(4, '9B', 'CRA', 0)], period, groups, '5203');
  assert.equal(bills.length, 3);
  assert.deepEqual(bills[0], { group: 'paint_nova', kind: 'H', accountName: 'Nova Realty Management', postDate: '2026-12-21', billDate: '2026-12-21', amount: 2000, comment: '' });
  assert.deepEqual(bills.slice(1).map((b: any) => [b.unit, b.gl, b.amount]), [['2F', '5203', 1150], ['4D', '5203', 850]]);
  assert.deepEqual(invoices.map((i) => [i.chargeType, i.amount, i.location]), [['PAINT', 1150, 'Nova'], ['PAINT', 850, 'Nova']]);
});

/* A painter's Fingercheck pay against the paints included (lib/payroll-work-tie), to the cent (owner,
   Dec 8 2026: paints marked paid outside the portal do not count towards it). */
const PAINT = { one: 'unit paint', many: 'unit paints' };
const FIX = 'Include them on the Unit paints page: Fingercheck has to pay exactly what the included paints pay.';
check('paid with nothing included fails, and says what to do', () => {
  const t = workPayTie({ label: 'A', paid: 3500, owed: 0, included: 0, job: PAINT, fix: FIX });
  assert.equal(t.ok, false); assert.equal(t.difference, 3500);
  assert.equal(t.note, 'no unit paints included; Fingercheck pays 3500.00. ' + FIX);
});
check('paid more than the included paints fails: it has to match to the penny', () => {
  const t = workPayTie({ label: 'A', paid: 2300, owed: 1400, included: 2, job: PAINT, fix: FIX });
  assert.equal(t.ok, false); assert.equal(t.difference, 900);
  assert.match(t.note, /^2 unit paints included at the rates; Fingercheck pays 2300\.00, the included ones 1400\.00\./);
});
check('paid less than the included paints fails', () => {
  const t = workPayTie({ label: 'A', paid: 700, owed: 1400, included: 2, job: PAINT, fix: FIX });
  assert.equal(t.ok, false); assert.equal(t.difference, -700);
});
check('paid exactly the included paints ties, to the cent', () => {
  const t = workPayTie({ label: 'A', paid: 1400.004, owed: 1400, included: 2, job: PAINT, fix: FIX });
  assert.equal(t.ok, true); assert.equal(t.note, '2 unit paints included at the rates');
  assert.equal(workPayTie({ label: 'A', paid: 1400.01, owed: 1400, included: 2, job: PAINT, fix: FIX }).ok, false);
});

check('a painter\'s work order is a paint job when it says paint, and is laid out as a task under minus its id', () => {
  assert.equal(isPaintOrder({ category: 'General', subcategory: 'Paint Needed', description: 'Unit turn' }), true);
  assert.equal(isPaintOrder({ category: 'General', subcategory: 'Other', description: 'pintar la unidad' }), true);
  assert.equal(isPaintOrder({ category: 'Plumbing', subcategory: 'Leak', description: 'Fixed the kitchen sink' }), false);
  assert.equal(orderCost({ cost_in_cents: 95000 }), 950);
  assert.equal(orderCost({ cost: '$700.00' }), 700);
  assert.equal(orderCost({ cost_in_cents: 0 }), null);
  const { item, card } = woPaintItem({
    order_id: 64001, property_id: 7, property_name: 'Elm Court', unit_id: 501, unit_number: '4D', category: 'General', subcategory: 'Paint Needed',
    description: 'Paint the unit', assigned_to: 'Pat Example', assigned_to_id: 59, completed_at: '2026-12-04T02:30:00Z', cost: 700,
    events: [
      { name: 'comment', at: '2026-12-03T20:00:00Z', by: 'Pat Example', text: 'Painted 1 bedroom, one coat', attachments: [{ uuid: 'p1', type: 'image/jpeg' }] },
      { name: 'comment', at: '2026-12-03T20:01:00Z', by: 'AppWork AI', text: 'Summary: unit painted', attachments: [] },
      { name: 'status', at: '2026-12-01T12:00:00Z', by: 'Office', text: 'Assigned to Pat Example', attachments: [] },
    ],
  }, '1 Bedroom');
  assert.equal(item.item_id, -64001);
  assert.equal(item.card_id, -64001);
  // Finished at 9:30 PM in New York on Dec 3: the day is New York's, not the server's.
  assert.equal(item.completed, '2026-12-03');
  assert.equal(item.assignee_kind, 'tech');
  assert.equal(item.assignee_id, 59);
  assert.equal(item.cost, 700);
  assert.deepEqual(item.comments.map((c) => c.text), ['Painted 1 bedroom, one coat']);
  assert.deepEqual(item.photos.map((p) => p.uuid), ['p1']);
  assert.equal(card.rm_unit_type, '1 Bedroom');
  assert.equal(card.unit_number, '4D');
});

check('a paint is named by where it came from, on screen and on the bill', () => {
  assert.equal(paintRef(81234), 'task 81234');
  assert.equal(paintRef(-64001), 'order 64001');
  assert.equal(PaintRef(-64001), 'Order 64001');
  assert.equal(paintComment({ unitCode: '4D', type: '1br', coats: 1, itemId: -64001 }), 'Unit Turn Paint 4D 1 bedroom WO 64001');
  assert.equal(paintIncludedText({ unitNumber: '4D', type: '1br', coats: 1, bill: 850 }, -64001), 'Included unit paint 4D (order 64001): 1 bedroom, one coat, bills $850');
  assert.match(samePaintUnitFlag([{ itemId: -64001, completedDay: '2026-12-03' }]).text, /^2 paint jobs for this unit: order 64001, finished 2026-12-03\./);
});

check('Payroll Entry has a line for each painter: the pay of what is included, never in the words without pay', () => {
  const job = (itemId: number, painter: string, pay: number, status = 'included') =>
    ({ itemId, painter, status, unitNumber: `U${itemId}`, type: '1br', coats: 1, price: { pay, bill: pay + 150 } }) as any;
  const jobs = [job(1, 'Pat Lee', 700), job(2, 'Sam Roe', 900), job(3, 'Pat Lee', 800), job(4, 'Pat Lee', 700, 'open')];
  const e = painterEntries({ jobs });
  assert.equal(e.length, 2);
  assert.match(e[0].text, /^Enter Pat Lee’s unit paints: \$1,500\.00 as flat pay for 2 unit paints \(U1, U3\)/);
  assert.ok(!/1,500|\$/.test(e[0].plain) && !/1500/.test(e[0].key), 'neither the plain words nor the key say the pay');
  assert.deepEqual(e[0].pay, ['contractor', 'rateValue']);
  // The tick is asked for again when what is included changes, whatever order the paints are read in.
  assert.equal(painterEntries({ jobs: [...jobs].reverse() }).find((x) => /Pat Lee/.test(x.text))!.key, e[0].key);
  assert.notEqual(painterEntries({ jobs: jobs.slice(0, 2) })[0].key, e[0].key);
  assert.deepEqual(painterEntries({ jobs: [] }), []);
  // Without their Fingercheck number the register cannot be held to the paints, so the line says so.
  assert.match(painterEntries({ jobs, painters: [{ name: 'Pat Lee', fcNumber: null }] })[0].plain, /No Fingercheck number is set/);
  assert.match(painterEntries({ jobs, painters: [{ name: 'Pat Lee', fcNumber: '0471' }] })[0].plain, /Step 5 checks the register/);
  // Leading zeros off, as the numbers on last run's pay are compared; none set, none left out.
  assert.deepEqual(painterNumbers([{ fcNumber: '0471' }, { fcNumber: null }] as any), ['471']);
});

check('a tub or paint account missing from a location’s confirmed mapping is named before posting day', () => {
  const groups = [{ run_type: 'regular', kind: 'paint', location_key: 'North' }, { run_type: 'regular', kind: 'paint', location_key: 'South' },
    { run_type: 'regular', kind: 'tubs', location_key: 'North' }];
  const loc = (id: number, key: string) => ({ kind: 'location', location_id: id, portal_key: key, confirmed_at: 'x' });
  const gl = (id: number, code: string, o = {}) => ({ kind: 'gl_account', location_id: id, portal_key: code, rm_id: 9, confirmed_at: 'x', ...o });
  const accounts = [{ code: '6052', label: 'Bathroom', role: 'tubs' }, { code: '5203', label: 'Paint', role: 'paint' }];
  const maps = [loc(1, 'North'), loc(2, 'South'), gl(1, '6052'), gl(1, '5203')];
  assert.deepEqual(missingJobAccounts(groups, maps, accounts).map((g) => [g.code, g.locations]), [['5203', ['South']]]);
  assert.deepEqual(missingJobAccounts(groups, [...maps, gl(2, '5203')], accounts), []);
  // Suggested but not confirmed is not enough.
  assert.equal(missingJobAccounts(groups, [...maps, gl(2, '5203', { confirmed_at: null })], accounts).length, 1);
});

check('Payroll Insights keeps tubs and unit paints apart from payroll and contractors, whatever account they use', () => {
  const bill = (gl: string, amount: number, work: string | null = null) => ({ kind: 'D', shortName: 'ELM', gl, amount, work });
  const run = (id: string, endsOn: string): RunSlice => ({ id, runType: 'regular', label: id, startsOn: endsOn, endsOn, inputs: { department: [{ code: 'NS', total: 1000 }], property_manager: [] },
    result: { lines: [], review: [], managerSlices: [], bills: [bill('5051', 600), bill('6057', 300, 'contractor'), bill('6057', 550, 'tubs'), bill('5203', 850, 'paint')] } });
  const views = buildViews([run('a', '2026-11-07'), run('b', '2026-11-21')], []);
  const v = (k: string) => views.find((x) => x.key === k)!;
  assert.deepEqual(v('recovery').headline!.map((h) => h.value), ['$2,000.00', '$1,200.00', '$800.00', '$600.00', '$2,800.00']);
  const row = v('property').rows[0];
  assert.deepEqual([row.wages, row.contractors, row.jobs, row.comp, row.total], [1200, 600, 2800, 0, 4600]);
  assert.deepEqual([v('trend').rows[0].other, v('trend').rows[0].contractors, v('trend').rows[0].jobs, v('trend').rows[0].total], [600, 300, 1400, 2300]);
});

check('everything that works a run’s bills out from its inputs adds the tubs and paints first', () => {
  // Dec 22 2026: the downloads and Insights did not, so a tub or paint bill came out empty and Insights left both out.
  for (const f of ['lib/payroll-run-compute.ts', 'app/payroll/runs/[id]/export/route.ts', 'app/payroll/insights/page.tsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    const add = src.indexOf('await withWorkLines('), work = src.indexOf(' computeRun(');
    assert.ok(add > 0 && work > add, `${f} adds them before it works the bills out`);
  }
});

check('the invoices to download are called what they are', () => {
  assert.equal(invoiceFileName('paint'), 'Unit Paint Invoices');
  assert.equal(invoiceFileName('tubs'), 'Tub Invoices');
  assert.equal(invoiceFileName('commission'), 'Commission Invoices');
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
