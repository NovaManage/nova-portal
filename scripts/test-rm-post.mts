/**
 * What the portal may put in Rent Manager, and when.
 *
 * Run with: npm run test:rm
 */
import assert from 'node:assert/strict';
import { buildDocuments, postingGate, bodyOf } from '../lib/rm-post.ts';
import { contractorBills, computeContractorLines } from '../lib/payroll-engine.ts';
import { activeOverrides, withOverriddenAccounts, lineKeys } from '../lib/rm-overrides.ts';
import { RmClient } from '../lib/rm-client.ts';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const groups = [
  { key: 'payroll_ns', kind: 'payroll', run_type: 'regular', location_key: 'Nova', label: 'Nova South Payroll Bill' },
  { key: 'payroll_cra', kind: 'payroll', run_type: 'regular', location_key: 'CRA', label: 'Carriage-Regency Payroll Bill' },
  { key: 'contractor_cra', kind: 'contractor', run_type: 'regular', location_key: 'CRA', label: 'Carriage Contractor Bill' },
  { key: 'contractor_gs', kind: 'contractor', run_type: 'regular', location_key: 'GS', label: 'Garden Contractor Bill' },
];
const H = (group: string, amount: number) => ({ group, kind: 'H', accountName: 'Nova Realty Management',
  postDate: '2026-10-26', billDate: '2026-10-26', amount, comment: '' });
const D = (group: string, shortName: string, gl: string, amount: number, unit: string | null = null) =>
  ({ group, kind: 'D', shortName, gl, unit, amount, comment: `${shortName} ${gl}` });

const bills = [
  H('payroll_ns', 100), D('payroll_ns', 'WF', '5051', 60), D('payroll_ns', 'WF', '5052', 40),
  H('payroll_cra', 16938.23), D('payroll_cra', 'CRA', '5051', 15782.38), D('payroll_cra', 'CRA', '5052', 964.01),
  D('payroll_cra', 'CRA', '5355', 191.84),
  H('contractor_cra', 153.61), D('contractor_cra', 'CRA', '6057', 153.61, '34-AA2'),
  H('contractor_gs', 50), D('contractor_gs', 'GS', '6057', 50, '1-A'),
];
const invoices = [
  { kind: 'contractor', account: '771', date: '2026-10-26', chargeType: 'CNTRNG', amount: 153.61, comment: '34-AA2', location: 'CRA' },
  { kind: 'commission', account: '900', date: '2026-10-26', chargeType: 'Commi', amount: 10, comment: 'x', location: 'Nova' },
];
const full = (run: any, extra: any = {}) => ({
  run: { run_type: 'regular', input_source: 'api', ...run },
  fc: { mode: 'actual', ...(extra.fc ?? {}) },
  ref: { groups },
  result: { bills, invoices, problems: [], checks: [{ ok: true }], ...(extra.result ?? {}) },
});

const confirmed = '2026-10-26T12:00:00Z';
const m = (location_id: number, kind: string, portal_key: string, rm_id: string) =>
  ({ location_id, location_name: location_id === 3 ? 'Nova South' : 'Carriage - Regency',
    kind, portal_key, rm_id, confirmed_at: confirmed });
const mappings = [
  m(3, 'location', 'Nova', '3'), m(3, 'vendor', 'Nova Realty Management', '133'),
  m(3, 'property', 'WF', '10'), m(3, 'gl_account', '5051', '53'), m(3, 'gl_account', '5052', '295'),
  m(3, 'gl_account', '6057', '466'),
  m(12, 'location', 'CRA', '12'), m(12, 'vendor', 'Nova Realty Management', '1374'),
  m(12, 'property', 'CRA', '18'), m(12, 'gl_account', '5051', '458'), m(12, 'gl_account', '5052', '459'),
  m(12, 'gl_account', '5355', '533'),
];

await check('a run worked from files is never posted: it was imported from those files', () => {
  assert.ok(postingGate(full({ input_source: 'upload' })).some((r) => /files/.test(r)));
});
await check('ESTIMATE and PREVIEW wait; only ACTUAL may post', () => {
  assert.ok(postingGate(full({}, { fc: { mode: 'estimate' } })).some((r) => /ESTIMATE/.test(r)));
  assert.ok(postingGate(full({}, { fc: { mode: 'preview' } })).some((r) => /PREVIEW/.test(r)));
  assert.deepEqual(postingGate(full({})), []);
});
await check('a run that does not tie, or has open rows, is not posted', () => {
  assert.ok(postingGate(full({}, { result: { checks: [{ ok: false }] } })).length > 0);
  assert.ok(postingGate(full({}, { result: { problems: [{}] } })).length > 0);
});
await check('commission runs are not posted', () => {
  assert.ok(postingGate(full({ run_type: 'commission' })).length > 0);
});

const docs = buildDocuments(full({}), mappings);

await check('Carriage-Regency payroll is a bill to vendor 1374, property 18, in location 12', () => {
  const d = docs.find((x) => x.key === 'bill:payroll_cra')!;
  assert.equal(d.kind, 'bill');
  assert.equal(d.locationId, 12);
  assert.equal(d.vendor!.id, 1374);
  assert.deepEqual(d.lines.map((l) => [l.propertyId, l.glId, l.amount]),
    [[18, 458, 15782.38], [18, 459, 964.01], [18, 533, 191.84]]);
  assert.deepEqual(d.blockers, []);
});
await check('nothing is built for Garden', () => {
  assert.ok(!docs.some((x) => x.locationKey === 'GS'));
});
await check('no document is a check or a payment', () => {
  assert.ok(docs.every((x) => x.kind === 'bill' || x.kind === 'charge'));
});
await check('invoices are charges in Nova South; commission invoices are left out', () => {
  const c = docs.filter((x) => x.kind === 'charge');
  assert.equal(c.length, 1);
  assert.equal(c[0].locationId, 3);
  assert.equal(c[0].charge!.account, '771');
});
await check('an ID is never carried from one location to another', () => {
  // 6057 is mapped in Nova South only; Carriage's contractor bill must not borrow it.
  const d = docs.find((x) => x.key === 'bill:contractor_cra')!;
  assert.equal(d.lines[0].glId, null);
  assert.ok(d.blockers.some((b) => /6057/.test(b)));
});
await check('an unconfirmed location blocks its documents', () => {
  const d = buildDocuments(full({}), mappings.filter((x) => x.location_id !== 12))
    .find((x) => x.key === 'bill:payroll_cra')!;
  assert.equal(d.locationId, null);
  assert.ok(d.blockers.some((b) => /not confirmed/.test(b)));
});
await check('a mapping row that is proposed but not confirmed is not used', () => {
  const d = buildDocuments(full({}), mappings.map((x) => x.kind === 'vendor' && x.location_id === 3
    ? { ...x, confirmed_at: null } : x)).find((x) => x.key === 'bill:payroll_ns')!;
  assert.equal(d.vendor!.id, null);
  assert.ok(d.blockers.some((b) => /Vendor/.test(b)));
});
await check('lines that do not add to the bill block it', () => {
  const bad = { ...full({}), result: { ...full({}).result,
    bills: [H('payroll_ns', 101), D('payroll_ns', 'WF', '5051', 60), D('payroll_ns', 'WF', '5052', 40)] } };
  const d = buildDocuments(bad, mappings).find((x) => x.key === 'bill:payroll_ns')!;
  assert.ok(d.blockers.some((b) => /add to/.test(b)));
});

/* ------------------------------------------- expense-account overrides */

const sbmGroups = [{ key: 'contractor_sbm', kind: 'contractor', run_type: 'regular', location_key: 'SBM',
  label: 'SBM Portfolio Contractor Bill' }];
const sbmBills = [
  H('contractor_sbm', 1000), D('contractor_sbm', '101Vine', '6057', 400, '101-03'),
  D('contractor_sbm', '101Vine', '6057', 350, '101-20'), D('contractor_sbm', '85-87Everg', '6057', 250, '87-B3'),
];
const sbmFull = { ...full({}), ref: { groups: sbmGroups }, result: { ...full({}).result, bills: sbmBills, invoices: [] } };
const sbmMap = [
  { location_id: 17, location_name: 'SBM Portfolio', kind: 'location', portal_key: 'SBM', rm_id: '17', confirmed_at: confirmed },
  { location_id: 17, location_name: 'SBM Portfolio', kind: 'vendor', portal_key: 'Nova Realty Management', rm_id: '37179', confirmed_at: confirmed },
  { location_id: 17, location_name: 'SBM Portfolio', kind: 'property', portal_key: '101Vine', rm_id: '10', confirmed_at: confirmed },
  { location_id: 17, location_name: 'SBM Portfolio', kind: 'property', portal_key: '85-87Everg', rm_id: '79', confirmed_at: confirmed },
  { location_id: 17, location_name: 'SBM Portfolio', kind: 'gl_account', portal_key: '6057', rm_id: '358', confirmed_at: confirmed },
];
const plain = buildDocuments(sbmFull, sbmMap)[0];
const paintKey = plain.lines[1].key;
const paint = { doc_key: 'bill:contractor_sbm', line_key: paintKey, location_id: 17,
  old_gl_id: 358, old_gl_ref: '6057', new_gl_id: 886, new_gl_ref: '6108', new_gl_label: '6108 Painting Common Areas (CapEx)' };

await check('a GL override on one line changes that line’s account in the built bill, and nothing else', () => {
  const moved = buildDocuments(sbmFull, sbmMap, [paint])[0];
  const before = bodyOf({ ...plain, lines: plain.lines.map((l) => ({ ...l, unitId: 1 })) });
  const after = bodyOf({ ...moved, lines: moved.lines.map((l) => ({ ...l, unitId: 1 })) });
  assert.equal(after.BillDetails[1].GLAccountID, 886);
  assert.equal(before.BillDetails[1].GLAccountID, 358);
  // Everything else — header, the other lines, every amount — is exactly as it was.
  const strip = (b: any) => ({ ...b, BillDetails: b.BillDetails.map((x: any, i: number) =>
    i === 1 ? { ...x, GLAccountID: null } : x) });
  assert.deepEqual(strip(after), strip(before));
  assert.equal(moved.amount, plain.amount);
  assert.deepEqual(moved.lines.map((l) => l.amount), plain.lines.map((l) => l.amount));
  assert.equal(moved.lines[1].defaultGlId, 358);
});
await check('the import file carries the overridden account on that line only', () => {
  const rows = withOverriddenAccounts(sbmBills as any[], activeOverrides([paint], 'bill:contractor_sbm'));
  assert.deepEqual(rows.map((r: any) => r.gl ?? null), [undefined, '6057', '6108', '6057'].map((x) => x ?? null));
  assert.deepEqual(rows.map((r: any) => r.amount), sbmBills.map((r: any) => r.amount));
});
await check('an override set in another location is never applied', () => {
  const elsewhere = buildDocuments(sbmFull, sbmMap, [{ ...paint, location_id: 3 }])[0];
  assert.equal(elsewhere.lines[1].glId, 358);
  assert.equal(elsewhere.lines[1].override, null);
});
await check('a reset (cleared) override is not applied', () => {
  const cleared = buildDocuments(sbmFull, sbmMap, [{ ...paint, cleared_at: '2026-10-26T13:00:00Z' }])[0];
  assert.equal(cleared.lines[1].glId, 358);
});
await check('an override whose line changed is not moved onto another line', () => {
  const changed = { ...sbmFull, result: { ...sbmFull.result, bills: [H('contractor_sbm', 1010),
    D('contractor_sbm', '101Vine', '6057', 400, '101-03'), D('contractor_sbm', '101Vine', '6057', 360, '101-20'),
    D('contractor_sbm', '85-87Everg', '6057', 250, '87-B3')] } };
  const d = buildDocuments(changed, sbmMap, [paint])[0];
  assert.ok(d.lines.every((l) => l.glId === 358));
  assert.ok(d.notes.some((n) => /no longer match/.test(n)));
});

await check('a line key carries its account and comment where an account change reads them', () => {
  const [k] = lineKeys([{ shortName: '101Vine', gl: '6057', unit: '101-03', comment: '101-03: Axel Quist: 11 Hours', amount: 347.1 }]);
  assert.equal(k.split('|')[1], '6057');
  assert.equal(k.split('|')[3], '101-03: Axel Quist: 11 Hours');
});

process.env.RM_BASE_URL = 'https://rm.invalid';
process.env.RM_USERNAME = 'test';
process.env.RM_PASSWORD = 'test';

await check('with posting off, every write is refused before Rent Manager is reached', async () => {
  delete process.env.RM_ENABLE_POSTING;
  await assert.rejects(new RmClient().request('POST', 'Bills', { locationId: 3, body: [{}] }), /switched off/);
});
await check('with posting on, only new Bills and Charges may be written', async () => {
  process.env.RM_ENABLE_POSTING = 'true';
  for (const p of ['Checks', 'Payments', 'BillPayments', 'Bills/13493', 'Charges/49470', 'Tenants']) {
    await assert.rejects(new RmClient().request('POST', p, { locationId: 3, body: [{}] }), /does not write/, p);
  }
  delete process.env.RM_ENABLE_POSTING;
});
await check('a write that names no location is refused', async () => {
  process.env.RM_ENABLE_POSTING = 'true';
  await assert.rejects(new RmClient().request('POST', 'Bills', { body: [{}] }), /location/);
  delete process.env.RM_ENABLE_POSTING;
});

/* Javier Moran's 11/6 was on SP19, the whole of 15-17 Evergreen. The code had been loaded
   with itself as the Rent Manager unit, so the hours went out as unit turn; a code that is
   the property carries no unit now, and the account says so. */
await check('a contractor on the property itself bills to the property account, with no unit', () => {
  const line = (code: string, rmUnit: string | null, hours: number) => ({
    employee: 'Moran, Javier', date: '2026-11-06', code, rmUnit, shortName: '15-17Everg',
    location: 'Nova', hours, split: 1, effectiveHours: hours, weekStart: '2026-11-01',
    weekHours: hours, regular: hours, overtime: 0, gas: 0, regularPay: hours * 30,
    overtimePay: 0, load: 0, total: hours * 30, rate: 30, rateSource: 'list' as const,
    cardRate: null, problem: null });
  const { bills } = contractorBills(
    [line('SP19', null, 8), line('30-C5', '30-C5', 4)],
    { startsOn: '2026-10-25', endsOn: '2026-11-07', processOn: '2026-11-10' } as any,
    [{ key: 'contractor_ns', location: 'Nova', label: 'Nova Contractor Bill' }],
    (e) => e);
  const detail = bills.filter((b: any) => b.kind === 'D');
  const onProperty = detail.find((b: any) => /SP19/.test(b.comment))!;
  const onUnit = detail.find((b: any) => /30-C5/.test(b.comment))!;
  assert.equal(onProperty.unit, null);
  assert.equal(onProperty.gl, '5151');          // Labor Expense (Maintenance)
  assert.equal(onUnit.unit, '30-C5');
  assert.equal(onUnit.gl, '6057');              // Labor Expense (UT)
  // The two never merge, so one account is never used for the other's money.
  assert.equal(detail.length, 2);
  assert.equal(bills.find((b: any) => b.kind === 'H')!.amount, 360);
});

/* Rosa Ilves worked 58.57 hours one week and 48.57 the next, every hour on straight time:
   Fingercheck puts no overtime code on a 1099 card at all. The premium here is worked out
   from the week's hours instead, so owners were billed for overtime nobody was paid. */
await check('a 1099 contractor is billed no overtime premium, however long the week', () => {
  const rates = { employerTaxPct: 0, managementFeePct: 0, workersCompHourly: 0,
    otMultiplier: 1.5, otThresholdHours: 40, weekStartsOn: 0 };
  const day = (n: number) => `2026-11-0${n}`;      // 11-01 is a Sunday: one week
  const input = (ten99: boolean) => ({
    punches: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ employee: 'Ilves, Rosa', date: day(d),
      code: 'SP19', item: 'RG1', hours: 7, rate: 22, effectiveRate: 22, ten99 })),
    rates,
    units: new Map([['sp19', { code: 'SP19', rmUnit: null, shortName: '15-17Everg' }]]),
    properties: new Map([['15-17Everg', { shortName: '15-17Everg', payrollLocation: 'Nova',
      commissionLocation: null, units: 21 }]]),
    employeeRates: new Map([['Ilves, Rosa', 22]]),
    employeeNames: new Map<string, string>(),
  });
  const pay = (ten99: boolean) => {
    const lines = computeContractorLines(input(ten99) as any);
    return { ot: lines.reduce((t, l) => t + l.overtime, 0),
      total: Math.round(lines.reduce((t, l) => t + l.total, 0) * 100) / 100 };
  };
  const on1099 = pay(true), onPayroll = pay(false);
  // 49 hours in the week: 9 of them would have been overtime.
  assert.equal(Math.round(onPayroll.ot * 100) / 100, 9);
  // The premium is half the rate again on those 9 hours, to the cent each line rounds to.
  assert.ok(Math.abs(onPayroll.total - (49 * 22 + 9 * 11)) < 0.05, String(onPayroll.total));
  assert.equal(on1099.ot, 0);
  assert.equal(on1099.total, 49 * 22);                    // straight time throughout
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
