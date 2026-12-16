/**
 * A limited person's part of records that cover several properties (permissions part 4,
 * owner Nov 2026): their readers return only their properties' rows; every total equals the
 * sum of those rows; an unlimited person's results are unchanged; an unknown scope returns
 * nothing. And every check of an area shown as "their part" refuses a limited person unless
 * the reader says it cuts down to their part.
 *
 * Run with: npm run test:scope
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  NO_SCOPE, billLinesCents, hasPayrollShort, hasProperty, hasRmLocation, hasRmName, partAllocations, partBills, partByProperty,
  partPolicies, seesAll, sumCents, toCents, type Scope,
} from '../lib/permissions/scope-part.ts';
import { performancePart } from '../lib/collections-performance-data.ts';
import { LIMITED_CAP, PART_AREAS } from '../lib/permissions/catalog.ts';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const ALL: Scope = { all: true };
/** Limited to Maple Court (p0, Nova South location 3, Payroll "Maple Ct") and its part p0a. */
const MAPLE: Scope = { all: false, property_ids: ['p0', 'p0a'], rm_locations: [], rm_codes: [[3, 'MAP']],
  rm_names: [[3, 'MAPLE COURT']], appwork_ids: [101], payroll_shorts: ['MAPLE CT'] };
/** Limited to the whole Carriage – Regency location (12). */
const CARRIAGE: Scope = { all: false, property_ids: ['p9'], rm_locations: [12], rm_codes: [], rm_names: [[12, 'CARRIAGE-REGENCY APARTMENTS']],
  appwork_ids: [], payroll_shorts: ['CARRIAGE'] };
/** Every way a scope can be unknown: none of them may match anything. */
const UNKNOWN: Array<[string, any]> = [['NO_SCOPE', NO_SCOPE], ['null', null], ['undefined', undefined], ['{}', {}],
  ['all as text', { all: 'true' }], ['all: false, nothing listed', { all: false }]];

/* ------------------------------------------------------------------ matching */

await check('matching: by property id, Payroll short name, Rent Manager location + name, exactly', () => {
  assert.equal(hasProperty(MAPLE, 'p0'), true);
  assert.equal(hasProperty(MAPLE, 'p0a'), true, 'a part under their property');
  assert.equal(hasProperty(MAPLE, 'p1'), false);
  assert.equal(hasProperty(MAPLE, null), false, 'an entity-level line with no property is never theirs');
  assert.equal(hasPayrollShort(MAPLE, 'Maple Ct'), true);
  assert.equal(hasPayrollShort(MAPLE, ' maple ct '), true);
  assert.equal(hasPayrollShort(MAPLE, 'Harbor'), false);
  assert.equal(hasPayrollShort(MAPLE, ''), false);
  assert.equal(hasRmName(MAPLE, 3, 'Maple Court'), true);
  // The same name in another Rent Manager location is another property.
  assert.equal(hasRmName(MAPLE, 17, 'Maple Court'), false);
  assert.equal(hasRmName(MAPLE, 3, 'Harbor View Apartments'), false);
  // A code is not a name: MAP is Maple Court's code, not its name.
  assert.equal(hasRmName(MAPLE, 3, 'MAP'), false);
  assert.equal(hasRmName(CARRIAGE, 12, 'Any property in the location'), true, 'a whole location gives every property in it');
  assert.equal(hasRmLocation(CARRIAGE, 12), true);
  assert.equal(hasRmLocation(MAPLE, 3), false, 'one property is not the whole location');
});

await check('matching: an unknown scope matches nothing; only all: true is unlimited', () => {
  for (const [name, s] of UNKNOWN) {
    assert.equal(seesAll(s), false, name);
    assert.equal(hasProperty(s, 'p0'), false, name);
    assert.equal(hasPayrollShort(s, 'Maple Ct'), false, name);
    assert.equal(hasRmName(s, 3, 'Maple Court'), false, name);
    assert.equal(hasRmLocation(s, 3), false, name);
  }
  assert.equal(seesAll(ALL), true);
  assert.equal(hasProperty(ALL, 'anything'), true);
});

await check('money: cents, and zero is a value', () => {
  assert.equal(toCents('1234.565'), 123457);
  assert.equal(toCents(null), 0);
  assert.equal(toCents('0'), 0);
  assert.equal(sumCents([{ a: '0.10' }, { a: '0.20' }], (r) => r.a), 30);
});

/* ---------------------------------------------------------------- insurance */

const policies = [
  { id: 'polA', policy_number: 'PKG-1', total_premium: '100000.00' },  // two properties: theirs and someone else's
  { id: 'polB', policy_number: 'UMB-2', total_premium: '5000.00' },    // someone else's only
  { id: 'polC', policy_number: 'GL-3', total_premium: '2400.50' },     // theirs, with a line not yet priced
];
const allocs = [
  { id: 'a1', policy_id: 'polA', property_id: 'p0', premium: '12345.67' },
  { id: 'a2', policy_id: 'polA', property_id: 'p1', premium: '87654.33' },
  { id: 'a3', policy_id: 'polB', property_id: 'p1', premium: '5000.00' },
  { id: 'a4', policy_id: 'polC', property_id: 'p0a', premium: '2400.50' },
  { id: 'a5', policy_id: 'polC', property_id: 'p0', premium: null },
  { id: 'a6', policy_id: 'polA', property_id: null, premium: '0.01' },   // entity level
];

await check('insurance: a limited person gets only their policies, their lines, and their share as the premium', () => {
  const out = partPolicies(policies, allocs, MAPLE);
  assert.deepEqual(out.map((p) => p.id), ['polA', 'polC']);
  const a = out.find((p) => p.id === 'polA')!;
  assert.deepEqual(a.policy_allocations.map((x) => x.id), ['a1']);
  assert.equal(a.total_premium, '12345.67', 'never the policy’s own $100,000');
  const c = out.find((p) => p.id === 'polC')!;
  assert.equal(c.total_premium, '2400.50');
  assert.equal(c.premium_missing, true);
  // The total of the list is the sum of their rows.
  assert.equal(sumCents(out, (p) => p.total_premium), sumCents(partAllocations(allocs, MAPLE), (x) => x.premium));
  assert.equal(sumCents(out, (p) => p.total_premium), 1474617);
});

await check('insurance: unlimited is unchanged (every policy with a line, every line); unknown is nothing', () => {
  const out = partPolicies(policies, allocs, ALL);
  assert.deepEqual(out.map((p) => p.id), ['polA', 'polB', 'polC']);
  assert.equal(out[0].policy_allocations.length, 3);
  assert.equal(partAllocations(allocs, ALL).length, allocs.length);
  for (const [name, s] of UNKNOWN) {
    assert.deepEqual(partPolicies(policies, allocs, s), [], name);
    assert.deepEqual(partByProperty([{ property_id: 'p0', amount: '1' }], s), [], name);
  }
});

await check('insurance: accruals at their properties only, and their months add up to their rows', () => {
  const rows = [
    { property_id: 'p0', period_month: '2026-12-01', amount: '1028.81' },
    { property_id: 'p1', period_month: '2026-12-01', amount: '7304.53' },
    { property_id: 'p0a', period_month: '2027-01-01', amount: '200.04' },
  ];
  const mine = partByProperty(rows, MAPLE);
  assert.deepEqual(mine.map((r) => r.property_id), ['p0', 'p0a']);
  assert.equal(sumCents(mine, (r) => r.amount), 122885);
  assert.equal(partByProperty(rows, ALL).length, 3);
});

/* ------------------------------------------------------------------ payroll */

const bills = [
  { group: 'c_nova', kind: 'H' as const, accountName: 'Nova Realty Management', amount: 1500.25, comment: '' },
  { group: 'c_nova', kind: 'D' as const, shortName: 'Maple Ct', unit: '1A', gl: '6057', amount: 1000.1, comment: 'MC1: A Worker: 20 Hours' },
  { group: 'c_nova', kind: 'D' as const, shortName: 'Harbor', unit: '2B', gl: '6057', amount: 500.15, comment: 'HV2: B Worker: 10 Hours' },
  { group: 'p_nova', kind: 'H' as const, accountName: 'Nova Realty Management', amount: 300, comment: 'Payroll 11/01/2026 - 11/14/2026' },
  { group: 'p_nova', kind: 'D' as const, shortName: 'Harbor', gl: '6010', amount: 300, comment: 'Maintenance' },
  { group: 't_nova', kind: 'H' as const, accountName: 'Nova Realty Management', amount: 650, comment: '' },
  { group: 't_nova', kind: 'D' as const, shortName: 'MAPLE CT', unit: '3C', gl: '6070', amount: 350, comment: 'TUB 3C' },
  { group: 't_nova', kind: 'D' as const, shortName: 'Maple Ct', unit: '4D', gl: '6070', amount: 300, comment: 'TUB 4D' },
];

await check('payroll: a limited person gets only their lines, and each bill’s total is theirs alone', () => {
  const mine = partBills(bills, MAPLE);
  assert.deepEqual(mine.filter((b) => b.kind === 'D').map((b) => b.unit), ['1A', '3C', '4D']);
  assert.deepEqual([...new Set(mine.map((b) => b.group))], ['c_nova', 't_nova'], 'a bill with none of their lines is left out whole');
  const head = (g: string) => mine.find((b) => b.group === g && b.kind === 'H')!;
  assert.equal(head('c_nova').amount, 1000.1, 'not the whole bill’s 1,500.25');
  assert.equal(head('t_nova').amount, 650);
  for (const g of ['c_nova', 't_nova']) {
    assert.equal(toCents(head(g).amount), sumCents(mine.filter((b) => b.group === g && b.kind === 'D'), (b) => b.amount));
  }
  assert.equal(billLinesCents(mine), 165010);
  assert.ok(!mine.some((b) => /Harbor|B Worker/.test(`${b.shortName} ${b.comment}`)), 'nothing of another property');
});

await check('payroll: unlimited is unchanged; unknown is nothing', () => {
  assert.equal(partBills(bills, ALL), bills);
  for (const [name, s] of UNKNOWN) assert.deepEqual(partBills(bills, s), [], name);
  assert.equal(billLinesCents(partBills(bills, ALL)), 245025);
});

/* -------------------------------------------------------------- collections */

const run = {
  as_of: '2026-11-14', trigger: 'cron', finished_at: '2026-11-15T11:30:00Z',
  counts: { owes_rows: 3, owed: 4000, collections_rows: 4, subsidy_rows: 2, subsidy_open: 900 },
  issues: { problems: ['Somewhere Else: no manager'], investigate: [], left_out: [] },
  data: {
    month: 'November 2026', through: '11/14/2026',
    collections: [
      { portfolio: 'CT', property: 'Maple Court', manager: 'Elena', rent_charged: 1000, s8_charged: 0, other_charged: 0, rent_open: 100, s8_open: 0, other_open: 0 },
      { portfolio: 'CT', property: 'Harbor View Apartments', manager: 'Elena', rent_charged: 9000, s8_charged: 0, other_charged: 0, rent_open: 900, s8_open: 0, other_open: 0 },
      { portfolio: 'SBM', property: 'Maple Court', manager: 'Rivka', rent_charged: 5000, s8_charged: 0, other_charged: 0, rent_open: 500, s8_open: 0, other_open: 0 },
      { portfolio: 'CRA', property: 'Carriage-Regency Apartments', manager: 'Marcus', rent_charged: 7000, s8_charged: 0, other_charged: 0, rent_open: 700, s8_open: 0, other_open: 0 },
    ],
    owes: [
      { id: 1, tenant: 'T One', property: 'Maple Court', loc: 'nova', balance: 1234.56 },
      { id: 2, tenant: 'T Two', property: 'Harbor View Apartments', loc: 'nova', balance: 2000 },
      { id: 3, tenant: 'T Three', property: 'Carriage-Regency Apartments', loc: 'carriage', balance: 765.44 },
    ],
    subsidy: [
      { id: 1, tenant: 'T One', property: 'Maple Court', loc: 'nova', s_total: 400.01 },
      { id: 2, tenant: 'T Two', property: 'Harbor View Apartments', loc: 'nova', s_total: 499.99 },
    ],
    issues: { problems: ['Somewhere Else: no manager'], investigate: [], left_out: [] },
  },
};

await check('collections: a limited person gets only their rows, matched by location and name, and totals from them', () => {
  const out: any = performancePart(run as any, MAPLE);
  // Maple Court in Nova South (3) only: the SBM portfolio's "Maple Court" is location 17, another property.
  assert.deepEqual(out.data.collections.map((r: any) => `${r.portfolio}|${r.property}`), ['CT|Maple Court']);
  assert.deepEqual(out.data.owes.map((r: any) => r.tenant), ['T One']);
  assert.deepEqual(out.data.subsidy.map((r: any) => r.tenant), ['T One']);
  assert.equal(out.counts.owed, 1234.56);
  assert.equal(out.counts.owes_rows, 1);
  assert.equal(out.counts.subsidy_open, 400.01);
  assert.deepEqual(out.issues, { problems: [], investigate: [], left_out: [] }, 'issues across every property are never theirs');
  assert.deepEqual(out.data.issues, { problems: [], investigate: [], left_out: [] });
  assert.equal(run.data.collections.length, 4, 'the stored day is not changed');
});

await check('collections: Carriage’s by-manager rows only with the whole location; its owers by property', () => {
  const out: any = performancePart(run as any, CARRIAGE);
  assert.deepEqual(out.data.collections.map((r: any) => r.portfolio), ['CRA']);
  assert.deepEqual(out.data.owes.map((r: any) => r.tenant), ['T Three']);
  const one: Scope = { ...CARRIAGE, rm_locations: [] };
  const o2: any = performancePart(run as any, one);
  assert.deepEqual(o2.data.collections, [], 'one Carriage property is not the whole location');
  assert.deepEqual(o2.data.owes.map((r: any) => r.tenant), ['T Three']);
});

// Days worked out since Dec 15 2026: the portfolio is a property group's name and each row says its location.
await check('collections: a day worked out with portfolio groups is cut by each row\'s own location', () => {
  const now = { ...run, data: { ...run.data, collections: [
    { portfolio: 'Riverbend', property: 'Maple Court', manager: 'Elena', loc_id: 3, rent_charged: 1000, s8_charged: 0, other_charged: 0, rent_open: 100, s8_open: 0, other_open: 0 },
    { portfolio: 'SBM Portfolio', property: 'Maple Court', manager: 'Rivka', loc_id: 17, rent_charged: 5000, s8_charged: 0, other_charged: 0, rent_open: 500, s8_open: 0, other_open: 0 },
    { portfolio: 'Carriage-Regency', property: 'Carriage-Regency Apartments', manager: 'Marcus', loc_id: 12, by_manager: true, rent_charged: 7000, s8_charged: 0, other_charged: 0, rent_open: 700, s8_open: 0, other_open: 0 },
  ] } };
  assert.deepEqual((performancePart(now as any, MAPLE) as any).data.collections.map((r: any) => r.portfolio), ['Riverbend']);
  assert.deepEqual((performancePart(now as any, CARRIAGE) as any).data.collections.map((r: any) => r.portfolio), ['Carriage-Regency']);
  assert.deepEqual((performancePart(now as any, { ...CARRIAGE, rm_locations: [] }) as any).data.collections, [], 'by manager needs the whole location');
});

await check('collections: unlimited is unchanged; unknown is nothing', () => {
  assert.equal(performancePart(run as any, ALL), run);
  assert.equal(performancePart(null, MAPLE), null);
  for (const [name, s] of UNKNOWN) {
    const o: any = performancePart(run as any, s);
    assert.deepEqual([o.data.collections.length, o.data.owes.length, o.data.subsidy.length, o.counts.owed], [0, 0, 0, 0], name);
  }
});

/* ------------------------------------------------- the refusal (fails closed) */

/** A stand-in session: signed in, the database says yes to `i_can`, and the given scope. */
const session = (scope: any, can = true, fieldLevel = 'view') => ({
  auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) },
  rpc: async (n: string) => n === 'i_can' ? { data: can, error: null }
    : n === 'my_property_scope' ? { data: scope, error: null }
    : n === 'my_permissions' ? { data: [{ key: 'payroll.runs.data.gross_pay', level: fieldLevel }], error: null }
    : { data: null, error: { message: 'no' } },
});

/* lib/permissions/server.ts reaches next/headers through the Supabase client; plain Node finds it
   only by its file name. Never called here: every check below is given its own session. */
const { register } = await import('node:module');
register(`data:text/javascript,${encodeURIComponent(
  "export async function resolve(s, c, n) { return n(s === 'next/headers' ? 'next/headers.js' : s, c); }")}`, import.meta.url);
let server: any = null;
try { server = await import('../lib/permissions/server.ts'); } catch (e: any) { console.log('     cannot load lib/permissions/server.ts:', e.message); }

await check('refusal: an area shown as their part refuses a limited person unless the reader cuts down to their part', async () => {
  assert.ok(server, 'lib/permissions/server.ts loads');
  const { refusal, PART_REFUSAL } = server;
  for (const area of PART_AREAS) {
    assert.ok(await refusal(session(MAPLE), area, 'view'), `${area}: refused whole`);
    assert.equal(await refusal(session(MAPLE), area, 'view', { part: true }), null, `${area}: their part`);
    assert.equal(await refusal(session(ALL), area, 'view'), null, `${area}: unlimited unchanged`);
    for (const [name, s] of UNKNOWN) assert.ok(await refusal(session(s), area, 'view'), `${area}: unknown scope (${name}) refused`);
  }
  assert.equal(await refusal(session(MAPLE), 'payroll.runs', 'view'), PART_REFUSAL('Pay runs'));
  // A field under such an area follows it.
  assert.ok(await refusal(session(MAPLE), 'payroll.runs.data.gross_pay', 'view'));
  assert.equal(await refusal(session(ALL), 'payroll.runs.data.gross_pay', 'view'), null);
  // An area that isn't shown as a part is untouched by the rule.
  assert.equal(await refusal(session(MAPLE), 'collections.cases', 'view'), null);
  // Nothing they could change: the database refuses (i_can is false), and the words say why.
  assert.match(await refusal(session(MAPLE, false), 'insurance.policies', 'edit'), /only their properties’ part/);
  assert.match(await refusal(session(MAPLE, false), 'payroll.setup', 'view'), /isn’t open to people limited/);
});

await check('every reader of a part area cuts down to the scope (no part: true without it)', () => {
  // Each file that passes part: true must also read the scope (myScope) and cut down with scope-part / performancePart.
  const files = ['lib/insurance-part.ts', 'lib/payroll-part.ts', 'app/collections/performance/page.tsx'];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /part: true/, f);
    assert.match(src, /myScope\(/, f);
    assert.match(src, /partPolicies|partBills|performancePart/, f);
  }
  const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? all(`${dir}/${d.name}`) : /\.tsx?$/.test(d.name) ? [`${dir}/${d.name}`] : []);
  /* Old addresses that only send a person on to the page that now holds them (owner, Nov 26 2026: History
     into Reports, the Worklist into Today). They read nothing, so there is nothing to cut down: they say
     part: true only so a limited person reaches the page that does, which is on the list above. */
  const redirects = ['app/history/page.tsx', 'app/worklist/page.tsx'];
  for (const f of redirects) {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /\bredirect\(/, `${f} still only redirects`);
    assert.doesNotMatch(src, /\.from\(|\.rpc\(|myScope\(|fetch\(/, `${f} reads data now: cut it down and list it with the readers`);
  }
  /* Readers the database cuts down (Inventory's field pages, Dec 16 2026): they read only with the person's own
     session, the one they passed to refusal, so row level security and the property limit narrow every row; no
     service-role client anywhere in the page or the loaders it reads through. */
  const dbCut = ['app/inventory/field/page.tsx', 'app/inventory/field/count/page.tsx', 'app/inventory/field/find/page.tsx',
    'app/inventory/field/mine/page.tsx', 'app/inventory/field/take/page.tsx'];
  const ADMIN = /supabaseAdmin|\badmin\(\)|supabase\/admin/;
  for (const f of dbCut) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, ADMIN, `${f} uses the service-role client: cut it down to the scope and list it with the readers`);
    assert.match(src, /const sb = await supabaseServer\(\);/, `${f} reads with the person's own session`);
    assert.match(src, /refusal\(sb, 'inventory\.field', '(view|edit)', \{ part: true \}\)/, `${f} checks with that same session`);
    // Every module the page reads data through, followed one step: none of them uses the service-role client either.
    for (const [, spec] of src.matchAll(/^import [^;]+ from '([^']+)';$/gm)) {
      const path = spec.startsWith('@/lib/') ? `${spec.slice(2)}.ts` : spec.startsWith('.') && /lang$/.test(spec) ? `app/inventory/field/lang.ts` : null;
      if (path) assert.doesNotMatch(fs.readFileSync(path, 'utf8'), ADMIN, `${f} reads through ${path}, which uses the service-role client`);
    }
  }
  const users = [...all('app'), ...all('lib')].filter((f) => /part:\s*true/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(users.sort(), [...files, ...redirects, ...dbCut].sort(), 'a new reader that shows a limited person their part is added here, with its tests');
  for (const k of PART_AREAS) assert.equal(LIMITED_CAP[k], 'part');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
