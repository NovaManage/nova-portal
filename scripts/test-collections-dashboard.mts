/**
 * The Collections Dashboard formulas, checked without Rent Manager. The cases
 * are real ones from 11/8/2026, where the portal's numbers were held against
 * the emailed Report Writer reports and matched to the cent.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  keyed, getWithRetry, openCharges, leaseMonth, tenantCalc, buildDashboard, dashboardPlaces, dashboardLocations, pullLocation, NoOwesReport,
  parseTypeLists, monthsBack, monthEndOf, dayBefore,
  type Charge, type RawLocation, type TypeLists,
} from '@/lib/collections-dashboard';
import { buildFoundation } from '@/lib/property-foundation';
import { describeDashboardRun } from '@/lib/collections-dashboard-notify';

let n = 0;
const t = (name: string, f: () => void) => { f(); n++; console.log('ok', name); };

const SBM: TypeLists = { rentOpen: ['RC', 'U&O', 'CONDO'], rent: ['RC', 'U&O'], other: ['INS', 'LC', 'BD', 'DP'] };
const ch = (id: number, tenant: number, unit: number, date: string, amount: number, code: string, allocs: Charge['allocs'] = []): Charge =>
  ({ id, tenant, unit, date, amount, code, allocs });

/*
 * The portal's properties and portfolio groups for these Rent Manager properties (owner, Dec 15 2026:
 * a property's portfolio is its group). Location 3's Wethersfield is in "Riverbend"; Carriage-Regency in
 * "Carriage-Regency"; a location 3 property in the SBM group counts under SBM, as 231 Farmington Avenue
 * does; "Staff Personal" is not a portal property; a property not managed is never on the dashboard.
 */
const prop = (id: string, name: string, loc: number, rm: number, active = true) =>
  ({ id, name, parent_property_id: null, rm_location_id: loc, rm_property_id: rm, active });
const FOUNDATION = buildFoundation([
  prop('weth', 'Wethersfield Apartments', 3, 10), prop('test', 'test property phones', 3, 27), prop('farm', 'Farmington Avenue', 3, 31),
  prop('gone', 'Towers', 3, 40, false), prop('elm', 'Elm Court', 3, 41), prop('cra', 'Carriage-Regency Apartments', 12, 18),
  { id: 'cra-w', name: '50 Willard', parent_property_id: 'cra', rm_location_id: null, rm_property_id: null, active: true },
], [
  { id: 'g1', name: 'Riverbend', kind: 'portfolio', members: ['weth', 'elm'] },
  { id: 'g2', name: 'Carriage-Regency', kind: 'portfolio', members: ['cra'] },
  { id: 'g3', name: 'SBM Portfolio', kind: 'portfolio', members: ['farm'] },
  { id: 'g4', name: 'Willard Square', kind: 'portfolio', members: ['cra-w'] },
  { id: 'g5', name: 'Northside', kind: 'location', members: ['weth', 'farm'] },
], []);
const PLACES = dashboardPlaces(FOUNDATION);

t('the morning email: silent on a clean day, problems every day, other lines once, a failure only on the last try', () => {
  const clean = describeDashboardRun({ asOf: '2026-12-08', ok: true, issues: { problems: [], investigate: [], left_out: [] } });
  assert.equal(clean.send, false);
  const before = { problems: ['P1'], investigate: ['old check'], left_out: ['old out'] };
  const now = { problems: ['P1'], investigate: ['old check', 'new check'], left_out: ['old out'] };
  const n = describeDashboardRun({ asOf: '2026-12-08', ok: true, issues: now, before });
  assert.equal(n.send, true);
  assert.equal(n.subject, 'Collections Performance – 12/8 needs a look');
  assert.deepEqual(n.groups, [{ title: 'Problems', lines: ['P1'] }, { title: 'To check', lines: ['new check'] }]);
  // Nothing new and no problems: nothing to send.
  assert.equal(describeDashboardRun({ asOf: '2026-12-08', ok: true, issues: { investigate: ['old check'] }, before }).send, false);
  // No earlier day kept: every line is new.
  assert.equal(describeDashboardRun({ asOf: '2026-12-08', ok: true, issues: { left_out: ['x'] }, before: null }).groups[0].title, 'Left out');
  // A left-out tenant whose balance moved is the same tenant: not sent again. A new tenant is.
  const out1 = { left_out: ['SBM Pat Example (4B): no lease active this month, balance $412.50'] };
  const out2 = { left_out: ['SBM Pat Example (4B): no lease active this month, balance $437.50', 'SBM Lee Sample (2A): no lease active this month, balance $90.00'] };
  assert.deepEqual(describeDashboardRun({ asOf: '2026-12-08', ok: true, issues: out2, before: out1 }).groups,
    [{ title: 'Left out', lines: ['SBM Lee Sample (2A): no lease active this month, balance $90.00'] }]);
  assert.equal(describeDashboardRun({ asOf: '2026-12-08', ok: true, issues: { left_out: [out2.left_out[0]] }, before: out1 }).send, false);
  assert.equal(describeDashboardRun({ asOf: '2026-12-08', ok: false, error: 'boom', lastTry: false }).send, false);
  const f = describeDashboardRun({ asOf: '2026-12-08', ok: false, error: 'boom', lastTry: true });
  assert.equal(f.send, true);
  assert.deepEqual(f.groups[0].lines, ['boom']);
});

t('dates', () => {
  assert.equal(monthsBack('2026-11-08', 1), '2026-10-01');
  assert.equal(monthsBack('2026-01-15', 2), '2025-11-01');
  assert.equal(monthEndOf('2026-02-10'), '2026-02-28');
  assert.equal(dayBefore('2026-11-01'), '2026-10-31');
});

t('type lists are read from the report script', () => {
  const s = '[\n$_end=$_asof;\n$rentTypes="RC,U&O,CONDO";\n]\n[\n$cRent="RC,U&O";\n$cOther="BB,DP,NSFFEE";\n]';
  assert.deepEqual(parseTypeLists(s), { rentOpen: ['RC', 'U&O', 'CONDO'], rent: ['RC', 'U&O'], other: ['BB', 'DP', 'NSFFEE'] });
  assert.equal(parseTypeLists('[$x=1;]'), null);
});

// 15 Colonial Street (SBM) on 11/8: rent charged 4,880, open 2,835; Section 8 1,050 paid by prepayment; other 120, open 80.
const colonial: Charge[] = [
  ch(1, 8, 5, '2026-11-01', 800, 'RC'),
  ch(2, 9, 6, '2026-11-01', 985, 'RC', [{ date: '2026-11-07', amount: 985, src: 'PR' }]),
  ch(3, 27241, 2, '2026-11-01', 1060, 'RC', [{ date: '2026-11-07', amount: 1060, src: 'PR' }]),
  ch(4, 31902, 4, '2026-11-01', 985, 'RC'),
  ch(5, 37788, 1, '2026-11-01', 1050, 'SEC8', [{ date: '2026-11-01', amount: 1050, src: 'PR' }]),
  ch(6, 37895, 3, '2026-11-01', 1050, 'RC'),
  ...[[8, 5], [9, 6], [27241, 2], [31902, 4], [37788, 1], [37895, 3]].map(([tn, u], i) =>
    ch(10 + i, tn, u, '2026-11-02', 20, 'INS', tn === 9 || tn === 27241 ? [{ date: '2026-11-07', amount: 20, src: 'PR' }] : [])),
];

t('15 Colonial Street ties to the 11/8 Collections by Property line', () => {
  const tot = { cR: 0, cS: 0, cO: 0, oR: 0, oS: 0, oO: 0 };
  for (const [u] of [[5], [6], [2], [4], [1], [3]]) {
    const m = leaseMonth(colonial, u, SBM, '2026-11-08');
    for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += m[k];
  }
  assert.deepEqual(tot, { cR: 4880, cS: 1050, cO: 120, oR: 2835, oS: 0, oO: 80 });
});

t('a payment after the as-of day leaves the charge open on that day', () => {
  assert.equal(leaseMonth(colonial, 6, SBM, '2026-11-06').oR, 985);
  assert.equal(leaseMonth(colonial, 6, SBM, '2026-11-07').oR, 0);
});

t('ordinary credits reduce charged; write-offs stay open; payments are collected', () => {
  const cs = [ch(1, 1, 1, '2026-11-01', 1000, 'RC', [
    { date: '2026-11-02', amount: 100, src: 'CR' },   // a rent credit: not charged, not open
    { date: '2026-11-03', amount: 300, src: 'WO' },   // a write-off: still open, still charged
    { date: '2026-11-04', amount: 400, src: 'PR' },   // a payment: collected
  ])];
  assert.deepEqual(leaseMonth(cs, 1, SBM, '2026-11-08'), { cR: 900, cS: 0, cO: 0, oR: 500, oS: 0, oO: 0 });
});

t('charges later in the month count as charged; open counts only through the day', () => {
  const cs = [ch(1, 1, 1, '2026-11-30', 500, 'LC')];
  assert.equal(leaseMonth(cs, 1, SBM, '2026-11-08').cO, 500);
  assert.equal(openCharges(cs, null, '2026-11-01', '2026-11-08', '2026-11-08'), 0);
});

// Bennett Rook, 65 Sumner 65-308 (SBM): $12,825 owed on 11/8 — a year of unpaid Section 8 and a key charge.
const rivers = [
  ...['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
    .map((m, i) => ch(100 + i, 594, 639, `${m}-01`, 1050, 'SEC8')),
  ch(200, 594, 639, '2026-06-12', 225, 'KC'),
];
const units = new Map([[639, { id: 639, name: '65-308', property: 19, pm: '' }]]);

t('Bennett Rook: the Who Still Owes line and the Section 8 aging', () => {
  const c = tenantCalc({ id: 594, name: 'Rook, Bennett', status: 'Current', balance: 12825,
    leases: [{ unit: 639, moveIn: '2019-10-01', moveOut: null }] }, rivers, units, SBM, '2026-11-08');
  assert.equal(c.listed, true);
  assert.deepEqual([c.open_rent, c.open_s8, c.open_other, c.open_prior, c.unapplied, c.balance], [0, 1050, 0, 11775, 0, 12825]);
  // this month, 1, 2, 3–5, 6–11, 12+ months ago
  assert.deepEqual(c.s8, [1050, 1050, 1050, 3150, 6300, 0]);
});

t('a past tenant is listed only when charged this month', () => {
  const tn = { id: 1, name: 'A, B', status: 'Past', balance: 50, leases: [{ unit: 639, moveIn: '2020-01-01', moveOut: '2026-10-15' }] };
  assert.equal(tenantCalc(tn, [ch(1, 1, 639, '2026-10-01', 50, 'RC')], units, SBM, '2026-11-08').listed, false);
  assert.equal(tenantCalc(tn, [ch(1, 1, 639, '2026-11-02', 50, 'LC')], units, SBM, '2026-11-08').listed, true);
});

t('the dashboard: portfolios, managers, moved-out tenants and Carriage by the unit’s manager', () => {
  const nova: RawLocation = {
    key: 'nova', id: 3, asOf: '2026-11-08', types: SBM, agencies: { 7: ['Hartford Housing Authority'] },
    properties: [{ id: 10, name: 'Wethersfield Apartments', manager: 'Delia Penhale' }, { id: 25, name: 'Staff Personal', manager: '' }],
    units: [{ id: 1, name: '217-A6', property: 10, pm: '' }, { id: 2, name: 'TP-1', property: 25, pm: '' }],
    tenants: [
      { id: 7, name: 'Stanton, Tobias', status: 'Current', balance: 1867, leases: [{ unit: 1, moveIn: '2024-01-01', moveOut: null }] },
      { id: 8, name: 'Gone, Moved', status: 'Past', balance: 400, leases: [{ unit: 1, moveIn: '2023-01-01', moveOut: '2026-11-03' }] },
      { id: 9, name: 'Owner, Own', status: 'Current', balance: 900, leases: [{ unit: 2, moveIn: '2024-01-01', moveOut: null }] },
    ],
    charges: [
      ch(1, 7, 1, '2026-11-01', 817, 'SEC8'), ch(2, 7, 1, '2026-10-01', 1050, 'SEC8'),
      ch(3, 8, 1, '2026-11-01', 400, 'RC'), ch(4, 9, 2, '2026-11-01', 900, 'RC'),
    ],
  };
  const cra: RawLocation = {
    key: 'carriage', id: 12, asOf: '2026-11-08', types: SBM, agencies: {},
    properties: [{ id: 18, name: 'Carriage-Regency Apartments', manager: '' }],
    units: [{ id: 5, name: '34-B7', property: 18, pm: 'Paloma Bardo' }, { id: 6, name: '69-220', property: 18, pm: 'Nerys Stanton' }],
    tenants: [
      { id: 1, name: 'P, One', status: 'Current', balance: 1000, leases: [{ unit: 5, moveIn: '2025-01-01', moveOut: null }] },
      { id: 2, name: 'N, Two', status: 'Current', balance: 0, leases: [{ unit: 6, moveIn: '2025-01-01', moveOut: null }] },
    ],
    charges: [ch(1, 1, 5, '2026-11-01', 1000, 'RC'), ch(2, 2, 6, '2026-11-01', 1100, 'RC', [{ date: '2026-11-03', amount: 1100, src: 'PR' }])],
  };
  const d = buildDashboard([cra, nova], '2026-11-08', [], PLACES);
  assert.equal(d.month, 'November 2026'); assert.equal(d.through, '11/8/2026');
  assert.deepEqual(d.collections.map((r) => [r.portfolio, r.property, r.manager, r.rent_charged, r.rent_open, r.s8_charged]), [
    ['Carriage-Regency', 'Carriage-Regency Apartments', 'Nerys', 1100, 0, 0],
    ['Carriage-Regency', 'Carriage-Regency Apartments', 'Paloma', 1000, 1000, 0],
    ['Riverbend', 'Wethersfield Apartments', 'Delia', 400, 400, 817],
  ]);
  // Each row names its portal property and location, so a limited person's part and a property filter can use it.
  assert.deepEqual(d.collections.map((r) => [r.property_id, r.loc_id, Boolean(r.by_manager)]),
    [['cra', 12, true], ['cra', 12, true], ['weth', 3, false]]);
  // The owners' own property (no manager) is not on the dashboard, and not a problem.
  assert.equal(d.owes.some((o) => o.tenant === 'Owner, Own'), false);
  assert.deepEqual(d.issues.problems.filter((p) => !p.startsWith('No collections rows')), []);
  const gone = d.owes.find((o) => o.tenant === 'Gone, Moved')!;
  assert.equal(gone.moved_out, 'moved out 11/03/2026');
  assert.equal(gone.portfolio, 'Riverbend');
  assert.equal(gone.property_id, 'weth');
  const st = d.subsidy.find((s) => s.tenant === 'Stanton, Tobias')!;
  assert.deepEqual([st.s_month, st.s_1, st.s_total, st.agency], [817, 1050, 1867, 'Hartford Housing Authority']);
  assert.equal(d.owes[0].balance >= d.owes[d.owes.length - 1].balance, true);
});

t('a property left out in Setup is off every figure and never reported (a test property with a manager)', () => {
  const nova: RawLocation = {
    key: 'nova', id: 3, asOf: '2026-11-08', types: SBM, agencies: {},
    properties: [{ id: 10, name: 'Wethersfield Apartments', manager: 'Delia Penhale' }, { id: 27, name: 'test property phones', manager: 'Delia Penhale' }],
    units: [{ id: 1, name: '217-A6', property: 10, pm: '' }, { id: 2, name: 'T-1', property: 27, pm: '' }],
    tenants: [
      { id: 7, name: 'Stanton, Tobias', status: 'Current', balance: 400, leases: [{ unit: 1, moveIn: '2024-01-01', moveOut: null }] },
      { id: 8, name: 'Test, Tenant', status: 'Current', balance: 50, leases: [{ unit: 2, moveIn: '2024-01-01', moveOut: null }] },
    ],
    charges: [ch(1, 7, 1, '2026-11-01', 400, 'RC'), ch(2, 8, 2, '2026-11-01', 50, 'RC')],
  };
  const flagged = (d: ReturnType<typeof buildDashboard>) => d.issues.problems.filter((p) => p.includes('test property phones'));
  // Not left out: no portfolio, so it is off the figures but reported every morning (what the owner kept getting).
  const before = buildDashboard([nova], '2026-11-08', [], PLACES);
  assert.equal(flagged(before).length, 1);
  // Left out in Setup: not reported, and nothing of it on the dashboard; another location's same id is untouched.
  const after = buildDashboard([nova], '2026-11-08', ['3:27', '17:10'], PLACES);
  assert.deepEqual(flagged(after), []);
  assert.equal(after.owes.some((o) => o.tenant === 'Test, Tenant'), false);
  assert.deepEqual(after.collections.map((r) => r.property), ['Wethersfield Apartments']);
  assert.equal(after.owes.find((o) => o.tenant === 'Stanton, Tobias')!.balance, 400);
});

t('each property counts under its portfolio group; one not managed is never on the dashboard (owner, Dec 15 2026)', () => {
  const nova: RawLocation = {
    key: 'nova', id: 3, asOf: '2026-11-08', types: SBM, agencies: {},
    properties: [{ id: 31, name: '231 Farmington Ave', manager: 'Delia Penhale' }, { id: 40, name: 'Towers', manager: 'Delia Penhale' }],
    units: [{ id: 1, name: 'F-1', property: 31, pm: '' }, { id: 2, name: 'T-1', property: 40, pm: '' }],
    tenants: [
      { id: 7, name: 'Farm, Tenant', status: 'Current', balance: 300, leases: [{ unit: 1, moveIn: '2024-01-01', moveOut: null }] },
      { id: 8, name: 'Tower, Tenant', status: 'Current', balance: 500, leases: [{ unit: 2, moveIn: '2024-01-01', moveOut: null }] },
    ],
    charges: [ch(1, 7, 1, '2026-11-01', 300, 'RC'), ch(2, 8, 2, '2026-11-01', 500, 'RC')],
  };
  const d = buildDashboard([nova], '2026-11-08', [], PLACES);
  // Found by Rent Manager's PropertyID, whatever Rent Manager calls it: counted under the group that holds it.
  assert.deepEqual(d.collections.map((r) => [r.portfolio, r.property]), [['SBM Portfolio', '231 Farmington Ave']]);
  assert.equal(d.owes.find((o) => o.tenant === 'Farm, Tenant')!.portfolio, 'SBM Portfolio');
  // Not managed: off every figure and never reported.
  assert.equal(d.owes.some((o) => o.tenant === 'Tower, Tenant'), false);
  assert.equal(d.issues.problems.some((p) => p.includes('Towers')), false);
  // Every portfolio group holding a managed Rent Manager property in the locations read is expected to have rows (a part's own group is not: its cases count under its property).
  assert.deepEqual(PLACES.portfolios, ['Carriage-Regency', 'Riverbend', 'SBM Portfolio']);
  // A property with a manager in no portfolio group is a problem, said by its name (the morning email keys on it).
  const loose = dashboardPlaces(buildFoundation([prop('weth', 'Wethersfield Apartments', 3, 10)], [], []));
  const p = buildDashboard([{ ...nova, properties: [{ id: 10, name: 'Wethersfield Apartments', manager: 'Delia Penhale' }],
    units: [{ id: 1, name: 'W-1', property: 10, pm: '' }], tenants: [nova.tenants[0]], charges: [ch(1, 7, 1, '2026-11-01', 300, 'RC')] }],
    '2026-11-08', [], loose);
  assert.deepEqual(p.issues.problems, ['Wethersfield Apartments: has a manager but is in no portfolio (Lists › Property groups); it is left off the dashboard']);
  // No hard-coded portfolio list is left in the dashboard (npm run check:properties).
  const src = readFileSync('lib/collections-dashboard.ts', 'utf8');
  for (const gone of ['NOVA_PORTFOLIO', 'EXCLUDE_PROPS', 'PORTFOLIOS', 'novaPortfolio', 'DASH_LOCATIONS', "L.key === 'carriage'"]) assert.ok(!src.includes(gone), gone);
  assert.ok(!readFileSync('lib/collections-performance-data.ts', 'utf8').includes('PORTFOLIO_LOC'));
});

t('Performance reads every location holding a managed property, and splits a property by manager only when its units name several (owner, Dec 15 2026)', () => {
  const f = buildFoundation([
    prop('a', 'A', 3, 1), prop('b', 'B', 12, 2), prop('c', 'C', 17, 3), prop('gone', 'Towers', 14, 4, false),
    { id: 'part', name: 'A part', parent_property_id: 'a', rm_location_id: null, rm_property_id: null, active: true },
  ], [], [{ location_id: 3, property_id: 1, location_name: 'Nova South', short_name: null, name: 'A' },
    { location_id: 12, property_id: 2, location_name: 'Carriage', short_name: null, name: 'B' },
    { location_id: 17, property_id: 3, location_name: 'SBM', short_name: null, name: 'C' },
    { location_id: 14, property_id: 4, location_name: 'Hartford', short_name: null, name: 'Towers' }]);
  // Location 14 holds only a property not managed: not read.
  assert.deepEqual(dashboardLocations(f).map((l) => [l.id, l.name]), [[3, 'Nova South'], [12, 'Carriage'], [17, 'SBM']]);
  // One Nova South property whose units all name the same PM: one row under the property; a property whose
  // units name two: a row each, marked by manager (only for someone with the whole location).
  const loc: RawLocation = {
    key: 'Nova South', id: 3, asOf: '2026-11-08', types: SBM, agencies: {},
    properties: [{ id: 10, name: 'Wethersfield Apartments', manager: 'Delia Penhale' }, { id: 31, name: 'Farmington Avenue', manager: '' },
      { id: 41, name: 'Elm Court', manager: 'Nerys Stanton' }],
    units: [{ id: 1, name: 'W-1', property: 10, pm: 'Delia Penhale' }, { id: 2, name: 'W-2', property: 10, pm: 'Delia Penhale' },
      { id: 3, name: 'F-1', property: 31, pm: 'Paloma Bardo' }, { id: 4, name: 'F-2', property: 31, pm: 'Nerys Stanton' },
      // No unit at Elm Court names a PM: one row, under the property's own manager.
      { id: 5, name: 'E-1', property: 41, pm: '' }, { id: 6, name: 'E-2', property: 41, pm: '' }],
    tenants: [1, 2, 3, 4, 5, 6].map((u) => ({ id: u, name: `T, ${u}`, status: 'Current', balance: 100, leases: [{ unit: u, moveIn: '2024-01-01', moveOut: null }] })),
    charges: [1, 2, 3, 4, 5, 6].map((u) => ch(u, u, u, '2026-11-01', 100, 'RC')),
  };
  const d = buildDashboard([loc], '2026-11-08', [], PLACES);
  assert.deepEqual(d.collections.map((r) => [r.property, r.manager, Boolean(r.by_manager), r.rent_charged]), [
    ['Elm Court', 'Nerys', false, 200], ['Wethersfield Apartments', 'Delia', false, 200], ['Farmington Avenue', 'Nerys', true, 100], ['Farmington Avenue', 'Paloma', true, 100]]);
  assert.equal(d.owes[0].loc, 'Nova South');
});

await (async () => {
  // A location whose Rent Manager has no Owes report is left off and said, not a failed run.
  const rm: any = { async request() { return { status: 200, data: [] }; } };
  await assert.rejects(pullLocation(rm, { key: 'Tucker Pond', id: 1 }, '2026-11-08'), (e) => e instanceof NoOwesReport && /Tucker Pond: Rent Manager has no "Dashboard Owes \(Daily\)" report/.test(e.message));
  const run = readFileSync('lib/collections-dashboard-run.ts', 'utf8');
  assert.match(run, /catch \(e\) \{ if \(e instanceof NoOwesReport\) notRead\.push\(e\.message\); else throw e; \}/);
  assert.match(run, /dash\.issues\.investigate\.push\(\.\.\.notRead\)/);
  n++; console.log('ok a location without the Owes report is left off and said once; any other failure still fails the run');
})();

// A fake Rent Manager: 2,500 records, a thousand a page, the total on the first answer.
// `sorted: false` is what happened on 11/9 with SBM's charges: the answer was not in ID order.
const fakeRm = (ids: number[], { sorted = true, total = ids.length } = {}) => {
  const seen: Record<string, string | number>[] = [];
  const order = sorted ? ids : [...ids].sort((a, b) => (a * 7919) % 2503 - (b * 7919) % 2503);
  return { seen, rm: { async request(_m: string, _p: string, o: any) {
    seen.push(o.query);
    const after = Number(/ChargeID,gt,(\d+)/.exec(o.query.filters ?? '')?.[1] ?? 0);
    const pool = order.filter((id) => id > after);
    const start = (Number(o.query.pagenumber) - 1) * o.query.pagesize;
    const page = pool.slice(start, start + o.query.pagesize).map((id) => ({ ChargeID: id }));
    return { status: 200, data: page, total: seen.length === 1 || !o.query.filters?.includes(',gt,') ? total : null };
  } } };
};

await (async () => {
  const ids = Array.from({ length: 2500 }, (_, i) => i + 1);
  const a = fakeRm(ids);
  assert.equal((await keyed(a.rm as any, 'Charges', 17, 'ChargeID', { fields: 'Amount' })).length, 2500);
  assert.equal(a.seen.length, 3);
  assert.equal(a.seen.every((q) => q.orderby === 'ChargeID' && !('orderingOptions' in q)), true);
  assert.equal(a.seen[0].fields, 'ChargeID,Amount');

  // Not in ID order: paging by ID would have read 1,014 of 1,455; it starts again by page number.
  const b = fakeRm(ids, { sorted: false });
  const got = await keyed(b.rm as any, 'Charges', 17, 'ChargeID');
  assert.equal(new Set(got.map((x: any) => x.ChargeID)).size, 2500);
  assert.equal(b.seen.slice(1).every((q) => !('orderby' in q)), true);

  // Short of Rent Manager's own total: stop, keep nothing.
  await assert.rejects(keyed(fakeRm(ids, { total: 2600 }).rm as any, 'Charges', 17, 'ChargeID'), /read 2500 of 2600/);
  n++; console.log('ok paging: by ID when sorted, by page number when not, and stops when short');
})();

await (async () => {
  const err = (status: number) => Object.assign(new Error(`Rent Manager returned HTTP ${status}`), { status });
  // 11/9: "HTTP 502 for GET ReportWriterReports" — the same read worked a minute later.
  let calls = 0;
  const flaky = { async request() { calls++; if (calls <= 2) throw err(502); return { status: 200, data: [{ ok: 1 }], total: 1 }; } };
  assert.deepEqual((await getWithRetry(flaky as any, 'ReportWriterReports', 12, {}, [0, 0, 0])).data, [{ ok: 1 }]);
  assert.equal(calls, 3);
  // A real refusal is not retried.
  let c404 = 0;
  const refuses = { async request() { c404++; throw err(404); } };
  await assert.rejects(getWithRetry(refuses as any, 'ChargeTypes', 17, {}, [0, 0, 0]), /404/);
  assert.equal(c404, 1);
  // A gateway that never comes back fails the run after three more tries.
  let cDown = 0;
  const down = { async request() { cDown++; throw err(502); } };
  await assert.rejects(getWithRetry(down as any, 'Charges', 3, {}, [0, 0, 0]), /502/);
  assert.equal(cDown, 4);
  n++; console.log('ok a 502 from Rent Manager is tried again; a 404 is not');
})();

console.log(`\n${n} passed`);
