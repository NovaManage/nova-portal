/**
 * The commission run: rows left out by hand, and the check against Rent Manager.
 * Fixtures are shaped on real Carriage - Regency units (Nov 2026), names changed.
 *
 * Run with: npm run test:commission
 */
import assert from 'node:assert/strict';
import { dropApplies, pinCorrections, readRowDrop, rowIdentity, editApplies, readRowEdit } from '../lib/payroll.ts';
import {
  analyseCommission, billType, isRentType, monthsBetween, moveInRent, type LineTarget, type RmLocationRead,
} from '../lib/payroll-commission-rm.ts';
import * as E from '../lib/payroll-engine.ts';
import { commissionChecks, checksTie } from '../lib/payroll-commission-fc.ts';
import { commissionSummary } from '../lib/payroll-commission-summary.ts';
import { proposeLocation } from '../lib/rm-mapping-propose.ts';
import { buildDocuments, commissionTwins, mapFor, mappingIndex, postingGate, bodyOf } from '../lib/rm-post.ts';
// The setting live reads (PAYROLL_NEVER_BACK_BILLED), with the invented agent these checks use.
process.env.PAYROLL_NEVER_BACK_BILLED = 'Ivan Varga';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* ------------------------------------------------- rows left out by hand */

const a = { sourceRow: 35, employee: 'Ann Agent', jobCode: '101-209', code1: 'R', amount: 15, note: 'renewal' };
const b = { sourceRow: 35, employee: 'Ben Broker', jobCode: '34-S321', code1: 'R', amount: 25, note: null };

check('a row left out records what it read, not where it sat', () => {
  assert.deepEqual(rowIdentity(a), { employee: 'Ann Agent', jobCode: '101-209', code1: 'R', amount: 15, note: 'renewal' });
});

check('a left-out row stays out only while the row in its place is the same row', () => {
  const v = JSON.stringify({ was: rowIdentity(a) });
  assert.equal(dropApplies(a, v), true);
  assert.equal(dropApplies({ ...a, sourceRow: 40 }, v), true);       // moved down the file: still that row
  assert.equal(dropApplies(b, v), false);                             // a stranger in its place is counted
});

check('one left out before drops recorded the row still applies (closed runs keep their figures)', () => {
  assert.equal(dropApplies(b, 'yes'), true);
  assert.deepEqual(readRowDrop('yes'), {});
  assert.equal(readRowDrop(null), null);
  assert.equal(dropApplies(b, null), false);
});

check('replacing the file pins old corrections to the rows they were made against', () => {
  const oldRows = [a, b];
  const pins = pinCorrections([
    { kind: 'row_drop', key: 'commission|0', value: 'yes' },
    { kind: 'row_edit', key: 'commission|1', value: JSON.stringify({ amount: 20 }) },
    { kind: 'row_drop', key: 'contractor|0', value: 'yes' },              // another source: untouched
    { kind: 'rent_amount', key: '101-209|R', value: '50' },              // not a row correction
  ], 'commission', oldRows);
  assert.equal(pins.length, 2);
  const drop = pins.find((p) => p.kind === 'row_drop')!;
  // The Nov 2026 bug: the new file has a different row at place 0. Pinned, it is not left out.
  assert.equal(dropApplies(b, drop.value), false);
  assert.equal(dropApplies(a, drop.value), true);
  const edit = readRowEdit(pins.find((p) => p.kind === 'row_edit')!.value);
  assert.deepEqual(edit, { set: { amount: 20 }, was: { amount: 25 } });
  assert.equal(editApplies(a, edit.was), false);
});

check('a correction already pinned is left as it is', () => {
  const v = JSON.stringify({ was: rowIdentity(a) });
  assert.deepEqual(pinCorrections([{ kind: 'row_drop', key: 'commission|0', value: v }], 'commission', [b]), []);
});

/* ------------------------------------------------- the engine keeps the rows */

check('each review line lists the file rows it was built from', () => {
  const types = new Map<string, E.CommissionType>([['R', { code: 'R', label: 'Renewal', chargeMode: 'fixed', fixedAmount: 50,
    percentOfRent: null, percentFloor: null, needsRent: false, verifyPaidOver: 40, bills: true }]]);
  const units = new Map<string, E.UnitRef>([['48-c8', { code: '48-C8', rmUnit: '48-C8', shortName: 'CRA' }]]);
  const props = new Map<string, E.PropertyRef>([['CRA', { shortName: 'CRA', payrollLocation: 'C', commissionLocation: 'C', units: 1 } as any]]);
  const out = E.computeCommissionReview([
    { employee: 'Ann Agent', jobCode: '48-C8', code1: 'R', amount: 15, sourceRow: 19 },
    { employee: 'Sam Manager', jobCode: '48-C8', code1: 'R', amount: 25, sourceRow: 103 },
  ], types, units, props, new Map(), new Map(), (e) => e);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].sourceRows, [19, 103]);
  assert.equal(out[0].paid, 40);
});

/* ---------------------------------------------------- reading Rent Manager */

check('rent charge types are read by name, never by id', () => {
  assert.equal(isRentType('RC', 'Rent Charge'), true);
  assert.equal(isRentType('SEC8', 'Section 8 Rent'), true);
  assert.equal(isRentType('LNDSNW', 'Landscaping/Snow Plowing'), false);   // id 89 in Nova South
  assert.equal(isRentType('LATE', 'Late Rent Fee'), false);
  assert.equal(isRentType('DP', 'Security Deposits'), false);
});

check('a bill line says what it was for', () => {
  assert.equal(billType('Renewal'), 'R');
  assert.equal(billType('Move In'), 'MI');
  assert.equal(billType('Move-In 45%'), 'MI');
  assert.equal(billType('Transfer'), 'T');
  assert.equal(billType(''), null);
});

check('months between dates count whole months', () => {
  assert.equal(monthsBetween('2026-09-09', '2026-11-01'), 1);
  assert.equal(monthsBetween('2025-11-01', '2026-11-01'), 12);
});

check('move-in rent: tenant and subsidy together, at the move-in or the first set after it', () => {
  const lines = [
    { tenantId: 1, unitId: 10, amount: 120, from: '2024-11-01', to: '2025-10-31', type: 'Rent Charge' },
    { tenantId: 1, unitId: 10, amount: 955, from: '2024-11-01', to: '2025-10-31', type: 'Section 8 Rent' },
    { tenantId: 1, unitId: 10, amount: 108, from: '2025-11-01', to: null, type: 'Rent Charge' },
    { tenantId: 2, unitId: 11, amount: 1195, from: '2026-12-01', to: null, type: 'Rent Charge' },
  ];
  assert.deepEqual(moveInRent(lines, 1, 10, '2024-11-01'), { amount: 1075, from: '2024-11-01', types: ['Rent Charge', 'Section 8 Rent'] });
  // Moved in Nov 1; the recurring rent starts Dec 1 (the first month was charged by hand).
  assert.equal(moveInRent(lines, 2, 11, '2026-11-01')?.amount, 1195);
  assert.equal(moveInRent(lines, 3, 11, '2026-11-01'), null);
});

/* The run: Oct 15 to Nov 14, 2026. */
const period = { startsOn: '2026-10-15', endsOn: '2026-11-14' };
const CRA = { locationId: 12, propertyId: 18 };
const SBM = { locationId: 17, propertyId: 69 };
const carriage = (over: Partial<RmLocationRead> = {}): RmLocationRead => ({
  locationId: 12, locationName: 'Carriage - Regency',
  units: [
    { unitId: 1548, name: '34-S404', propertyId: 18 }, { unitId: 1384, name: '48-C8', propertyId: 18 },
    { unitId: 1640, name: '1-A01', propertyId: 18 }, { unitId: 1543, name: '34-S321', propertyId: 18 },
    { unitId: 1700, name: '50-N215', propertyId: 18 },
  ],
  leases: [
    { leaseId: 1251, tenantId: 2181, unitId: 1548, propertyId: 18, moveIn: '2024-09-09', moveOut: '2026-07-31' },
    { leaseId: 1527, tenantId: 2849, unitId: 1548, propertyId: 18, moveIn: '2026-10-15', moveOut: null },
    { leaseId: 657, tenantId: 900, unitId: 1384, propertyId: 18, moveIn: '2021-11-01', moveOut: null },
    { leaseId: 1531, tenantId: 2872, unitId: 1640, propertyId: 18, moveIn: '2026-11-01', moveOut: null },
    { leaseId: 1600, tenantId: 3000, unitId: 1543, propertyId: 18, moveIn: '2026-09-01', moveOut: null },
    { leaseId: 1610, tenantId: 3100, unitId: 1700, propertyId: 18, moveIn: '2026-10-20', moveOut: null },
  ],
  terms: [
    { leaseId: 657, unitId: 1384, start: '2021-11-01', end: '2022-10-31', created: '2021-10-20' },
    { leaseId: 657, unitId: 1384, start: '2025-11-01', end: '2026-10-31', created: '2025-10-01' },
    { leaseId: 657, unitId: 1384, start: '2026-11-01', end: '2027-10-31', created: '2026-10-28' },
    { leaseId: 1600, unitId: 1543, start: '2026-09-01', end: '2027-08-31', created: '2026-09-01' },
    { leaseId: 1600, unitId: 1543, start: '2026-11-01', end: '2027-10-31', created: '2026-10-30' },
  ],
  moveOuts: [
    // Norma moved out of another Carriage unit three days before moving into 1-A01.
    { leaseId: 1400, tenantId: 2872, unitId: 1500, propertyId: 18, moveIn: '2023-01-01', moveOut: '2026-10-29' },
  ],
  places: [{ unitId: 1500, unit: '50-B2', propertyId: 18, property: 'CRA' }],
  tenants: [
    { tenantId: 2849, first: 'Iris', last: 'Bramwell' }, { tenantId: 900, first: 'Omar', last: 'Long' },
    { tenantId: 2872, first: 'Norma', last: 'Camacho' }, { tenantId: 3000, first: 'Rita', last: 'Soon' },
    { tenantId: 3100, first: 'Pat', last: 'Lane' },
  ],
  rents: [
    { tenantId: 2849, unitId: 1548, amount: 1395, from: '2026-10-15', to: null, type: 'Rent Charge' },
    { tenantId: 2872, unitId: 1640, amount: 1195, from: '2026-12-01', to: null, type: 'Rent Charge' },
    { tenantId: 3100, unitId: 1700, amount: 1395, from: '2026-10-20', to: null, type: 'Rent Charge' },
  ],
  backBills: [
    { unitId: 1700, date: '2026-10-16', amount: 627.75, type: 'Move In', bill: 'Commission 09/15/2026 - 10/14/2026' },
    { unitId: 1384, date: '2025-11-17', amount: 50, type: 'Renewal', bill: 'Commission 10/15/2025 - 11/14/2025' },
  ],
  ...over,
});
const target = (code: string, typeCode: string, rm: any = CRA, extra: Partial<LineTarget> = {}): LineTarget => ({
  key: `${code}|${typeCode}`, code, typeCode, unitName: code, shortName: 'CRA', portfolio: 'Carriage-Regency', rm, ...extra });
const run = (targets: LineTarget[], reads = [carriage()]) =>
  analyseCommission(targets, reads, period, (loc) => (loc === 12 ? 'Carriage-Regency' : loc === 17 ? 'SBM Portfolio' : null));
const kinds = (f: any) => f.flags.map((x: any) => x.kind).sort();

check('a clean move-in: found, its rent suggested, nothing flagged', () => {
  const [f] = run([target('34-S404', 'MI')]);
  assert.deepEqual(kinds(f), []);
  assert.equal(f.tenant?.name, 'Iris Bramwell');
  assert.equal(f.rent?.amount, 1395);
  assert.deepEqual(f.suggest, { rent: 1395, why: 'The rent the tenant moved in at, from Rent Manager.' });
});

check('a move-in that is a transfer says why, in words', () => {
  const [f] = run([target('1-A01', 'MI')]);
  assert.deepEqual(kinds(f), ['transfer']);
  assert.match(f.transfer!.reason, /the same tenant record moving out of Carriage - Regency · CRA · 50-B2 on Oct 29, 2026, 3 days before moving into .* 1-A01 on Nov 1, 2026/);
  assert.equal(f.transfer!.samePortfolio, true);
});

check('a transfer within the portfolio suggests the $50 charge', () => {
  const [f] = run([target('1-A01', 'T')]);
  assert.deepEqual(kinds(f), []);
  assert.equal(f.suggest?.rent, 50);
});

check('a transfer between portfolios bills as a move-in on the new rent (same name, other location)', () => {
  const sbm: RmLocationRead = { ...carriage(), locationId: 17, locationName: 'SBM Portfolio',
    units: [{ unitId: 77, name: '101-209', propertyId: 69 }],
    leases: [{ leaseId: 5, tenantId: 55, unitId: 77, propertyId: 69, moveIn: '2026-10-20', moveOut: null }],
    terms: [], moveOuts: [], places: [], tenants: [{ tenantId: 55, first: 'Omar', last: 'Lóng' }],
    rents: [{ tenantId: 55, unitId: 77, amount: 1100, from: '2026-10-20', to: null, type: 'Rent Charge' }], backBills: [] };
  const cr = carriage({ moveOuts: [{ leaseId: 657, tenantId: 900, unitId: 1384, propertyId: 18, moveIn: '2021-11-01', moveOut: '2026-10-10' }],
    places: [{ unitId: 1384, unit: '48-C8', propertyId: 18, property: 'CRA' }] });
  const [f] = run([target('101-209', 'T', SBM, { shortName: '101 Benton', portfolio: 'SBM Portfolio' })], [cr, sbm]);
  assert.match(f.transfer!.reason, /the same name \(Omar Long\)/);
  assert.equal(f.transfer!.samePortfolio, false);
  assert.equal(f.suggest?.rent, 1100);
});

check('a transfer with no move-out elsewhere is flagged', () => {
  const [f] = run([target('34-S404', 'T')]);
  assert.deepEqual(kinds(f), ['not_a_transfer']);
});

check('a unit already back-billed for a move-in this tenancy is flagged', () => {
  const [f] = run([target('50-N215', 'MI')]);
  assert.deepEqual(kinds(f), ['back_billed']);
  assert.match(f.flags[0].text, /already back-billed for Move In on Oct 16, 2026, \$627\.75/);
});

check('a renewal with a renewed term near the period is clean; an old renewal bill is history', () => {
  const [f] = run([target('48-C8', 'R')]);
  assert.deepEqual(kinds(f), []);
  assert.deepEqual(f.term, { start: '2026-11-01', end: '2027-10-31' });
  assert.equal(f.backBilled.length, 0);                                  // last year's, before this term
});

check('a renewal that starts months before the lease term ends is flagged, from the lease dates', () => {
  const [f] = run([target('34-S321', 'R')]);
  assert.deepEqual(kinds(f), ['renewal_too_soon']);
  assert.match(f.flags[0].text, /renewal starts Nov 1, 2026, but the lease term before it runs Sep 1, 2026 to Aug 31, 2027, with 9 months still to go/);
});

check('a renewal claimed mid-term, with no renewed term, says the term is not up yet', () => {
  const read = carriage({ terms: [{ leaseId: 1600, unitId: 1543, start: '2026-09-01', end: '2027-08-31', created: '2026-09-01' }] });
  const [f] = run([target('34-S321', 'R')], [read]);
  assert.deepEqual(kinds(f), ['renewal_too_soon']);
  assert.match(f.flags[0].text, /lease term runs Sep 1, 2026 to Aug 31, 2027: a renewal is not due until it ends/);
});

check('a renewed term that starts a few days before the old one ends is on time', () => {
  const read = carriage({ terms: [
    { leaseId: 657, unitId: 1384, start: '2025-11-01', end: '2026-11-15', created: '2025-10-01' },
    { leaseId: 657, unitId: 1384, start: '2026-11-01', end: '2027-10-31', created: '2026-10-28' }] });
  const [f] = run([target('48-C8', 'R')], [read]);
  assert.deepEqual(kinds(f), []);
});

check('a renewal with no renewed term when the term is ending is "no renewed lease"', () => {
  const read = carriage({ terms: [{ leaseId: 657, unitId: 1384, start: '2025-11-01', end: '2026-10-31', created: null }] });
  const [f] = run([target('48-C8', 'R')], [read]);
  assert.deepEqual(kinds(f), ['no_renewal']);
});

check('a renewal on a unit that just had a move-in is a move-in', () => {
  const [f] = run([target('34-S404', 'R')]);
  assert.ok(kinds(f).includes('looks_like_move_in'));
});

check('a move-in with no move-in in the period is flagged', () => {
  const [f] = run([target('48-C8', 'MI')]);
  assert.deepEqual(kinds(f), ['no_move_in']);
});

check('a unit Rent Manager does not have, or a property not tied, is said plainly', () => {
  assert.deepEqual(kinds(run([target('99-Z9', 'MI')])[0]), ['not_found']);
  assert.deepEqual(kinds(run([target('34-S404', 'MI', null, { why: 'X is not tied.' })])[0]), ['not_found']);
  assert.deepEqual(kinds(run([target('34-S404', 'INS')])[0]), []);       // inspections bill nobody
});

check('ids never cross locations: the same unit id in another location is not this unit', () => {
  const other: RmLocationRead = { ...carriage(), locationId: 3, locationName: 'Nova South', backBills: [
    { unitId: 1548, date: '2026-10-20', amount: 600, type: 'Move In', bill: 'elsewhere' }] };
  const [f] = run([target('34-S404', 'MI')], [carriage(), other]);
  assert.deepEqual(kinds(f), []);
});

/* ------------------------------------------- after the review: Fingercheck */

const fcRows = [
  { CheckHeaderID: 1, LastFirst: 'Stanton, Nerys', PeriodBegin: '2026-10-15T00:00:00', PeriodEnd: '2026-11-14T00:00:00',
    CheckDate: '2026-11-16T00:00:00', GrossAmount: 425, NetPay: 380.1, TotalEmployerTaxes: 32.51, RunNumber: 1 },
  { CheckHeaderID: 2, LastFirst: 'Penhale, Sofia', PeriodBegin: '2026-10-15', PeriodEnd: '2026-11-14',
    CheckDate: '2026-11-16', GrossAmount: 300.05, NetPay: 270, TotalEmployerTaxes: 22.95, RunNumber: 1 },
  { CheckHeaderID: 3, LastFirst: 'Payroll, Regular', PeriodBegin: '2026-11-01', PeriodEnd: '2026-11-14',
    CheckDate: '2026-11-20', GrossAmount: 1000, NetPay: 800, TotalEmployerTaxes: 76.5, RunNumber: 1 },
  { CheckHeaderID: 4, LastFirst: 'Stanton, Nerys', PeriodBegin: '2026-10-15', PeriodEnd: '2026-11-14',
    CheckDate: '2026-11-16', GrossAmount: 50, NetPay: 45, TotalEmployerTaxes: 3.83, RunNumber: 1, VoidCheckNumber: '9' },
];

check('the commission payroll is found by its own period, voids left out, summed in cents', () => {
  const c = commissionChecks(fcRows, period)!;
  assert.equal(c.count, 2);
  assert.equal(c.checkDate, '2026-11-16');
  assert.equal(c.grossCents, 72505);
  assert.equal(c.erTaxCents, 5546);
  assert.deepEqual(c.people, [{ name: 'Nerys Stanton', grossCents: 42500 }, { name: 'Sofia Penhale', grossCents: 30005 }]);
  assert.equal(commissionChecks(fcRows.slice(2, 3), period), null);
});

check('Fingercheck’s gross ties to the file to the cent, or says by how much', () => {
  const c = commissionChecks(fcRows, period)!;
  assert.deepEqual(checksTie(c, 72505), { ok: true, fingercheckCents: 72505, fileCents: 72505, difference: 0 });
  assert.equal(checksTie(c, 74005)!.difference, -1500);
  assert.equal(checksTie(null, 100), null);
});

/* ------------------------------------------------------ The approver's summary */

const lines = [
  { code: '34-S404', typeCode: 'MI', type: 'Move In', paid: 125, charge: 627.75, who: 'Nerys Stanton - Move In - $100\nInes Talbot - Move In - $25', noBill: false },
  { code: '48-C8', typeCode: 'R', type: 'Renewal', paid: 40, charge: 50, who: 'Paloma Bardo - Renewal - $15\nSofia Penhale - Renewal - $25', noBill: false },
  { code: '1-A01', typeCode: 'T', type: 'Transfer', paid: 50, charge: 0, override: 'k by the owner', who: 'Nerys Stanton - Transfer - $50', noBill: false },
  { code: '9-A1', typeCode: 'MI', type: 'Move In', paid: 50, charge: 0, who: 'Ivan Varga - Move In - $50', noBill: true },
];
const sumBills = [{ group: 'commission_cra', kind: 'H', amount: 677.75 }, { group: 'commission_cra', kind: 'D', amount: 627.75 }];
const sumGroups = [{ key: 'commission_cra', label: 'Carriage Comission Bill', location: 'CRA' },
  { key: 'commission_nova', label: 'Nova South Comission Bill', location: 'Nova' }];
for (const l of lines as any[]) l.location = l.code === '9-A1' ? 'Nova' : 'CRA';

check('The approver’s summary: what owners were charged, what agents were paid, and what Nova made, in cents', () => {
  const s = commissionSummary({ review: lines, bills: sumBills, groups: sumGroups, checks: null });
  assert.deepEqual(s.rows.map((r) => [r.label, r.cents]), [
    ['Charged to owners', 67775],
    ['Carriage', 67775],
    ['Paid to agents', 26500],
    ['of which by check from 1491, not on payroll', 5000],
    ['Nova made', 41275],
  ]);
  // By portfolio, as the contractors' breakdown shows it: charged, paid, made.
  assert.deepEqual(s.portfolios, [
    { label: 'Carriage', lines: 3, paidCents: 21500, chargedCents: 67775, madeCents: 46275 },
    { label: 'Nova South', lines: 1, paidCents: 5000, chargedCents: 0, madeCents: -5000 },
  ]);
  assert.deepEqual(s.mix.map((m) => [m.label, m.count, m.billedCents]), [['Move-ins', 2, 62775], ['Transfers', 1, 0], ['Renewals', 1, 5000]]);
  assert.deepEqual(s.agents[0], { name: 'Nerys Stanton', cents: 15000 });
  assert.deepEqual(s.byCheck, [{ name: 'Ivan Varga', cents: 5000 }]);
  assert.equal(s.notes.length, 3);
});

check('once processed, the summary’s cost is Fingercheck’s gross and employer tax, and its people', () => {
  const s = commissionSummary({ review: lines, bills: sumBills, groups: sumGroups, checks: commissionChecks(fcRows, period) });
  assert.deepEqual(s.rows.find((r) => /Employer tax/.test(r.label)), { label: 'Employer tax on the commission payroll', cents: 5546 });
  // Made: charged, less Fingercheck's gross and employer tax, less what was paid by check.
  // 677.75 charged − (725.05 gross + 55.46 employer tax) − 50.00 by check = a loss of 152.76, said as one.
  assert.deepEqual(s.rows[s.rows.length - 1], { label: 'Nova lost', cents: 15276 });
  assert.equal(s.agents.length, 2);
  assert.ok(!s.notes.some((n) => /not processed/.test(n)));
});

/* -------------------------------------------- posting the commission run */

const mappings = [
  { kind: 'location', portal_key: 'CRA', location_id: 12, location_name: 'Carriage - Regency', rm_id: 12, confirmed_at: 'x' },
  { kind: 'location', portal_key: 'SBM', location_id: 17, location_name: 'SBM Portfolio', rm_id: 17, confirmed_at: 'x' },
  { kind: 'location', portal_key: 'Nova', location_id: 3, location_name: 'Nova South', rm_id: 3, confirmed_at: 'x' },
  { kind: 'property', portal_key: 'CRA', location_id: 12, rm_id: 18, confirmed_at: 'x' },
  { kind: 'property', portal_key: '101 Benton', location_id: 17, rm_id: 69, confirmed_at: 'x' },
  { kind: 'vendor', portal_key: 'Nova Realty Management', location_id: 12, rm_id: 1374, confirmed_at: 'x' },
  { kind: 'vendor', portal_key: 'Nova Realty Management', location_id: 17, rm_id: 37179, confirmed_at: 'x' },
];
const locations = [{ key: 'CRA', rm_account: '771' }, { key: 'SBM', rm_account: '1034' }, { key: 'SBM Portfolio', rm_account: '1034' },
  { key: 'Nova', rm_account: '770' }];
const cfull = (over: any = {}) => ({
  run: { run_type: 'commission', input_source: 'file' },
  ref: { locations, groups: [
    { key: 'commission_cra', run_type: 'commission', label: 'Carriage Comission Bill', location_key: 'CRA', kind: 'commission' },
    { key: 'commission_sbm', run_type: 'commission', label: 'SBM Portfolio Comission Bill', location_key: 'SBM Portfolio', kind: 'commission' }] },
  result: {
    bills: [
      { group: 'commission_cra', kind: 'H', accountName: 'Nova Realty Management', postDate: '2026-11-15', amount: 677.75, comment: 'Commission 10/15/2026 - 11/14/2026' },
      { group: 'commission_cra', kind: 'D', shortName: 'CRA', gl: '5003', unit: '34-S404', amount: 627.75, comment: 'Move In' },
      { group: 'commission_cra', kind: 'D', shortName: 'CRA', gl: '5003', unit: '48-C8', amount: 50, comment: 'Renewal' },
      { group: 'commission_sbm', kind: 'H', accountName: 'Nova Realty Management', postDate: '2026-11-15', amount: 50, comment: 'Commission 10/15/2026 - 11/14/2026' },
      { group: 'commission_sbm', kind: 'D', shortName: '101 Benton', gl: '5003', unit: '101-209', amount: 50, comment: 'Renewal' }],
    invoices: [
      { kind: 'commission', account: '771', date: '2026-11-15', chargeType: 'Commi', amount: 627.75, comment: 'Move In 34-S404', location: 'CRA' },
      { kind: 'commission', account: '771', date: '2026-11-15', chargeType: 'Commi', amount: 50, comment: 'Renewal 48-C8', location: 'CRA' },
      { kind: 'commission', account: '1034', date: '2026-11-15', chargeType: 'Commi', amount: 50, comment: 'Renewal 101-209', location: 'SBM Portfolio' }],
    checks: [], problems: [] },
  commissionChecks: { checks: { count: 2 }, tie: { ok: true, fingercheckCents: 1, fileCents: 1, difference: 0 } },
  ...over,
});

check('commission names SBM by another key than payroll: it takes the mapping of the same account, never by name', () => {
  const maps = mappingIndex(mappings);
  assert.equal(mapFor(maps, 'SBM Portfolio', locations)?.id, 17);
  assert.equal(mapFor(maps, 'HT', locations), undefined);
  // Two keys sharing an account with a mapping each: no guess.
  assert.equal(mapFor(maps, 'X', [...locations, { key: 'X', rm_account: '9' }, { key: 'Y', rm_account: '9' }]), undefined);
});

check('commission documents: a bill per location (5003 found in its own location), an invoice charge per account for its total', () => {
  const docs = buildDocuments(cfull(), mappings);
  assert.deepEqual(docs.map((d) => [d.key, d.kind, d.locationId, d.amount]), [
    ['bill:commission_cra', 'bill', 12, 677.75], ['bill:commission_sbm', 'bill', 17, 50],
    ['charge:commission:771', 'charge', 3, 677.75], ['charge:commission:1034', 'charge', 3, 50]]);
  const cra = docs[0];
  assert.deepEqual(cra.blockers, []);                          // 5003 is not mapped, and is not a blocker yet
  assert.ok(cra.lines.every((l) => l.glByNumber && l.glId == null));
  assert.ok(docs.every((d) => d.commission));
  assert.equal(docs[2].comment, 'Commission 10/15/2026 - 11/14/2026');
});

check('a commission invoice is posted as the fortnightly run’s are: one charge of the total', () => {
  const d: any = buildDocuments(cfull(), mappings)[2];
  d.charge.accountId = 1193; d.charge.chargeTypeId = 86; d.charge.propertyId = 9; d.charge.unitId = 287;
  const b = bodyOf(d);
  assert.deepEqual([b.AccountID, b.ChargeTypeID, b.Amount, b.UnitID], [1193, 86, 677.75, 287]);
});

check('a regular run’s documents are unchanged: no commission invoices, no lookup by number', () => {
  const docs = buildDocuments({ ...cfull(), run: { run_type: 'regular', input_source: 'api' },
    ref: { locations, groups: [] } }, mappings);
  assert.equal(docs.filter((d) => d.commission).length, 0);
});

check('a commission run is posted once Fingercheck has paid it and it ties; no approval is asked', () => {
  assert.deepEqual(postingGate(cfull()), []);
  assert.match(postingGate(cfull({ commissionChecks: null }))[0], /not processed in Fingercheck yet/);
  assert.match(postingGate(cfull({ commissionChecks: { checks: { count: 1 },
    tie: { ok: false, fingercheckCents: 70000, fileCents: 72500, difference: -2500 } } }))[0], /Fingercheck paid 700\.00 but the file says 725\.00/);
});

check('already in Rent Manager: the very same document is taken as this run’s; a different one stops the post', () => {
  const bill = { kind: 'bill' as const, amount: 677.75, body: { AccountID: 1374 } };
  assert.equal(commissionTwins(bill, [{ ID: 9001, AccountID: 1374, Amount: 677.75, Comment: 'Commission 10/15/2026 - 11/14/2026' }]).adopt, 9001);
  const clash = commissionTwins(bill, [{ ID: 9002, AccountID: 1374, Amount: 627.75, Comment: 'Commission 10/15/2026 - 11/14/2026' }]);
  assert.equal(clash.adopt, null); assert.equal(clash.same.length, 1);
  // Imported by hand with no comment at all (SBM, Nov 2026): known by its 5003 lines.
  const coded = { ...bill, body: { AccountID: 1374, BillDetails: [{ GLAccountID: 602 }] } };
  assert.equal(commissionTwins(coded, [{ ID: 9004, AccountID: 1374, Amount: 677.75, Comment: '', BillDetails: [{ GLAccountID: 602 }] }]).adopt, 9004);
  assert.equal(commissionTwins(coded, [{ ID: 9005, AccountID: 1374, Amount: 5000, Comment: '', BillDetails: [{ GLAccountID: 458 }] }]).same.length, 0);
  // The payroll bill to the same vendor that day is not a commission bill: neither twin nor clash.
  assert.equal(commissionTwins(bill, [{ ID: 9003, AccountID: 1374, Amount: 5000, Comment: 'Payroll 10/25/2026 - 11/07/2026' }]).same.length, 0);
  const inv = { kind: 'charge' as const, amount: 1790, body: { AccountID: 1650, ChargeTypeID: 86 } };
  assert.equal(commissionTwins(inv, [{ ID: 7001, AccountID: 1650, ChargeTypeID: 86, Amount: 1790 }]).adopt, 7001);
  // This month: imported by hand a charge per unit, adding up to the invoice: taken as it.
  const perUnit = [{ ID: 50533, AccountID: 1650, ChargeTypeID: 86, Amount: 1740 }, { ID: 50536, AccountID: 1650, ChargeTypeID: 86, Amount: 50 }];
  assert.deepEqual(commissionTwins(inv, perUnit).adoptAll, [50533, 50536]);
  // The run's 1,740.00 (a renewal left out) against 1,790.00 in Rent Manager: would go in twice without this.
  const sbm = commissionTwins({ ...inv, amount: 1740 }, perUnit);
  assert.equal(sbm.adopt, null); assert.equal(sbm.adoptAll, null); assert.equal(sbm.same.length, 2);
  // A contractor invoice charge to the same account that day is not a commission one.
  assert.equal(commissionTwins(inv, [{ ID: 48079, AccountID: 1650, ChargeTypeID: 95, Amount: 1790 }]).same.length, 0);
});

check('the Rent Manager mapping reads 5003 from each location’s own chart of accounts', () => {
  const rows = [{ kind: 'lookup', path: 'GLAccounts', records: [{ GLAccountID: 602, Reference: '5003', Name: 'Commission Expense' },
    { GLAccountID: 458, Reference: '5051', Name: 'Payroll' }] }];
  const lines = proposeLocation({ locationId: 12, name: 'Carriage - Regency', portal: 'CRA', rows, properties: [],
    glRoles: [{ role: 'commission', number: '5003' }, { role: 'payroll_wages', number: '5051' }] });
  assert.deepEqual(lines.filter((l) => l.kind === 'gl_account').map((l) => [l.portal_key, l.rm_id]), [['5003', '602'], ['5051', '458']]);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
