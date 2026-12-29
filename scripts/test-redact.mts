/**
 * Field-level hiding (lib/permissions/redact): for every standard template, what survives
 * on representative payloads. Bills, hours and totals always stay; a pay figure the person
 * may not see is null (shown as Hidden), never 0; the Time-card reviewer's view is exactly
 * what it was before stripExceptions existed.
 *
 * Run with: npm run test:redact
 */
import assert from 'node:assert/strict';
import { AREAS, ACTIONS, FIELDS } from '@/lib/permissions/catalog';
import { TEMPLATES } from '@/lib/permissions/templates';
import { resolveAll } from '@/lib/permissions/resolve';
import { isSignInOnly } from '@/lib/change-log';
import {
  redactAgentView, redactFull, redactGuide, stripExceptions, stripColumns, stripCalls, stripClaim, redactInsightSlices,
  insightHides, maskMoney, seesAllPay, levelsHash, lockedInSource, HIDDEN, F, can, type Perms,
  redactTubs, redactTubStep, reviewerViewFor, gasPlainFor, redactSetupChecks, fieldsSetBy, GATED_TABLES,
  GAS_PLAIN, PAYROLL_SENSITIVE, maskPayText, maskPay, redactChangeRow, seesChangeLogPay, isGasRow, redactResult,
  hideTypedRows, guideWithoutReview, gasEntryTodo, dropFields, entryPayOf, stripWorkStates, stripClaimPolicy, redactInputs,
  redactAdjustments, INSIGHT_PROBLEM, NOTE_HIDDEN, isHiddenText, reopenNoteToStore, hideTyped, hideTypedIn, hideTypedInHistory,
  seesReviewNotes, isTypedColumn, plainHidden, guideWithoutTubs, redactClaimChangeRow, CLAIM_LOG_TABLES,
  keptNote, keptNoteBy, noteSeed, noteToSend, redactTrace, applySwaps, redactRef,
  historyFixed, noteTooLong, NOTE_MAX, stripServerOnly, SERVER_ONLY,
} from '@/lib/permissions/redact';
import { readdirSync, statSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { CODE, madeByThisCode, REDACT_HASH } from '@/lib/payroll-cache-code';
import { createHash } from 'node:crypto';
import { crossCheck } from '@/lib/ctsavings-crosscheck';
import { RULES } from '@/lib/payroll-exceptions';
import { rowId, withRowIds, rowAt, rowEditValue } from '@/lib/permissions/row-id';
import { readRowEdit, editApplies } from '@/lib/payroll';
import { APPROVAL_EMAIL_HIDDEN, emailTextFor } from '@/lib/permissions/redact';
import { FIELD_BY_KEY } from '@/lib/permissions/catalog';
import { tubIncludedText, flagsOf } from '@/lib/appwork-tubs-core';
import { markHistoryText } from '@/lib/payroll-words';
import { reviewerView } from '@/lib/payroll-exceptions-load';
import { buildViews } from '@/lib/payroll-insights';
import { checkIssue } from '@/lib/payroll-issues';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/**
 * A role's levels for every key, worked out as the database does (resolveAll). 'time_card_reviewer'
 * is the reviewer switch on No access (owner, Nov 2026): her pages go by reviewerView whatever she holds.
 */
const permsOf = (key: string): Perms => {
  const t = TEMPLATES.find((x) => x.key === (key === 'time_card_reviewer' ? 'no_access' : key))!;
  const r = resolveAll({ all_access: !!t.allAccess }, new Map(Object.entries(t.grants)), new Map());
  const out: Perms = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.level]));
  out.time_card_reviewer = key === 'time_card_reviewer' ? 'allow' : 'none';
  return out;
};
const P: Record<string, Perms> = Object.fromEntries([...TEMPLATES.map((t) => t.key), 'time_card_reviewer'].map((k) => [k, permsOf(k)]));

/* ------------------------------------------------------------- fixtures */

const bills = [
  { group: 'ns_contractor', kind: 'H', accountName: 'Nova South', amount: 1240, comment: 'Contractors' },
  { group: 'ns_contractor', kind: 'D', shortName: 'ELM', gl: '6057', unit: '4B', amount: 1240,
    comment: 'Javier Moran 31.00 h' },
  { group: 'ns_payroll', kind: 'D', shortName: 'ELM', gl: '5051', amount: 812.5, comment: 'Alma Reyes (manager)' },
];
const fullFixture = () => ({
  run: { id: 'r1', run_type: 'regular', status: 'open' },
  period: { startsOn: '2026-11-01', endsOn: '2026-11-14', processOn: '2026-11-18' },
  ref: { groups: [], properties: [], employeeRates: new Map([['Moran, Javier', 25]]),
    wcTypes: [{ code: 'A', rate_per_100: 3.1 }], rates: [{ kind_key: 'employer_tax_pct', value: 0.09 }],
    engineRates: { employerTaxPct: 0.09 }, rateOf: () => 0.09, headMaintenancePerUnit: 1 },
  adjustments: [{ kind: 'row_edit', key: 'contractor|0',
    value: JSON.stringify({ set: { rate: 26, hours: 8 }, was: { rate: 25, hours: 7.5 } }) }],
  bySource: { contractor: [{ employee: 'Moran, Javier', hours: 8, rate: 25 }] },
  forView: [
    { source: 'contractor', rows: [{ employee: 'Moran, Javier', hours: 8, rate: 25 },
      { employee: 'Moran, Javier', item: 'Gas', hours: 1, rate: 12 }] },
    { source: 'property_manager', rows: [{ name: 'Alma Reyes', gross: 2000, erTax: 180, total: 2180 }] },
    { source: 'department', rows: [{ code: 'NS', gross: 9000, erTax: 810, total: 9810 }] },
    { source: 'commission', rows: [{ employee: 'Leah', jobCode: 'ELM4B', code1: 'MI', amount: 300 }] },
  ],
  fc: { mode: 'actual', people: [{ employee: 'Alma Reyes', number: '7', gross: 2000, erTax: 180 }],
    estimate: null, checks: [], assumptions: ['Moran, Javier: rate assumed $25.00 from the kept list'],
    remap: { employees: 1, hours: 4, amount: 96, pmWith: 100, pmWithout: 4 },
    register: { contractorDiffs: [{ name: 'Jose', register: 200, punches: 200, difference: 0 }] } },
  result: {
    kind: 'regular', bills, invoices: [{ amount: 1240, kind: 'contractor' }],
    lines: [{ employee: 'Moran, Javier', hours: 31, regular: 31, overtime: 0, rate: 25, cardRate: 23,
      regularPay: 775, overtimePay: 0, gas: 12, load: 220, total: 1240, problem: null }],
    trace: [
      { key: 'rate', title: 'Rates', what: 'priced $23 while paid $25', columns: [{ key: 'employee', label: 'C' },
        { key: 'rate', label: 'Rate', kind: 'money' }], rows: [{ employee: 'Moran, Javier', rate: 25 }] },
      { key: 'lines', title: 'Lines', what: 'x', columns: [{ key: 'regular', label: 'h', kind: 'hours' },
        { key: 'regularPay', label: 'Pay', kind: 'money' }, { key: 'total', label: 'Line total', kind: 'money' }],
        rows: [{ regular: 31, regularPay: 775, total: 1240 }], total: { label: 'Contractors', value: 1240 } },
      { key: 'gas', title: 'Gas', what: 'x', columns: [{ key: 'gas', label: 'Gas', kind: 'money' }],
        rows: [{ gas: 12 }], total: { label: 'Gas', value: 12 } },
      { key: 'managers', title: 'Managers', what: 'x', columns: [{ key: 'wage', label: 'Wage', kind: 'money' },
        { key: 'comp', label: 'Comp', kind: 'money' }], rows: [{ wage: 812.5, comp: 1 }], note: 'Paid in the file: Alma Reyes $2000.00.' },
    ],
    rateNotes: { 'Moran, Javier': 'Time card priced at $23.00, paid at $25.00' },
    checks: [{ label: 'Contractors', expected: 1240, billed: 1240, ok: true }],
    problems: ['Javier Moran was paid $12.00 gas with no hours in this run, so there is no property to bill it to.',
      'Department NS (x) is in the file but is not the department of any property, so nothing bills it'],
  },
  estimateResult: null,
});

/* ------------------------------------------------------------ the run */

check('Administrator and Office editor see every pay figure, untouched', () => {
  for (const t of ['administrator', 'office_editor']) {
    const p = P[t];
    assert.ok(seesAllPay(p), t);
    const r: any = redactFull(fullFixture(), p);
    const f = fullFixture();
    assert.deepEqual(r.result.lines, f.result.lines, t);
    assert.deepEqual(r.result.trace, f.result.trace, t);
    assert.deepEqual(r.result.rateNotes, f.result.rateNotes, t);
    assert.deepEqual(r.result.problems, f.result.problems, t);
    assert.deepEqual(r.fc.people, f.fc.people, t);
    assert.deepEqual(r.adjustments, f.adjustments, t);
    assert.equal(r.forView[0].rows[0].rate, 25, t);
    assert.equal(r.forView[1].rows[0].gross, 2000, t);
    assert.equal(r.ref.employeeRates.get('Moran, Javier'), 25, t);
    assert.deepEqual(r.result.hiddenFields, [], t);
  }
});

check('Read-only sees every pay figure (it changes none)', () => {
  assert.ok(seesAllPay(P.read_only));
  const r: any = redactFull(fullFixture(), P.read_only);
  assert.equal(r.result.lines[0].regularPay, 775);
  assert.deepEqual(lockedInSource('contractor', P.read_only), ['rate', 'amount']);
});

check('Back-charges: bills, hours and totals stay exactly; no rate, gross, net, tax, deductions or commission', () => {
  const p = P.back_charges;
  assert.ok(!seesAllPay(p));
  const f = fullFixture();
  const r: any = redactFull(f, p);
  // Owner bills and back-charges are not sensitive (owner, Nov 2026): untouched, hours on the line included.
  assert.deepEqual(r.result.bills, f.result.bills);
  assert.deepEqual(r.result.invoices, f.result.invoices);
  assert.deepEqual(r.result.checks, f.result.checks);
  const l = r.result.lines[0];
  assert.equal(l.hours, 31); assert.equal(l.total, 1240);
  // Hidden is null — never 0, because zero is a value.
  for (const k of ['rate', 'cardRate', 'regularPay', 'overtimePay', 'load', 'gas']) assert.equal(l[k], null, k);
  // The working: hidden columns say so, totals of bills stay, gas total goes.
  const rate = r.result.trace.find((s: any) => s.key === 'rate');
  assert.equal(rate.columns.find((c: any) => c.key === 'rate').hidden, true);
  assert.equal(rate.rows[0].rate, null);
  assert.ok(!rate.what.includes('$23') && rate.what.includes(HIDDEN));
  const lines = r.result.trace.find((s: any) => s.key === 'lines');
  assert.equal(lines.rows[0].regularPay, null); assert.equal(lines.rows[0].total, 1240); assert.equal(lines.total.value, 1240);
  const gas = r.result.trace.find((s: any) => s.key === 'gas');
  assert.equal(gas.total.value, null); assert.equal(gas.total.hidden, true);
  const mgr = r.result.trace.find((s: any) => s.key === 'managers');
  assert.equal(mgr.rows[0].wage, null); assert.equal(mgr.rows[0].comp, 1);
  assert.ok(!mgr.note.includes('2000'));
  assert.ok(!JSON.stringify(r.result.rateNotes).includes('25.00'));
  assert.ok(!r.result.problems[0].includes('$12.00'));
  assert.equal(r.result.problems[1], f.result.problems[1]);
  // Source rows: the rate and each manager's pay are taken out and named; departments are totals.
  const [c, pm, dept, com] = r.forView;
  assert.equal(c.rows[0].rate, null); assert.deepEqual(c.rows[0].__hidden, ['rate', 'amount']);
  assert.equal(c.rows[0].hours, 8);
  assert.equal(pm.rows[0].gross, null); assert.equal(pm.rows[0].erTax, null); assert.equal(pm.rows[0].total, null);
  assert.equal(dept.rows[0].gross, 9000);
  assert.equal(com.rows[0].amount, null);
  // A correction to a rate keeps neither the rate it set nor the one it replaced.
  const adj = JSON.parse(r.adjustments[0].value);
  assert.equal(adj.set.rate, null); assert.equal(adj.was.rate, null); assert.equal(adj.set.hours, 8);
  // Fingercheck's people, the bill-as move and what an estimate assumed.
  assert.equal(r.fc.people[0].gross, null); assert.equal(r.fc.people[0].erTax, null);
  // The managers' total with the move and without it differ by exactly the pay moved.
  assert.equal(r.fc.remap.amount, null); assert.equal(r.fc.remap.pmWith, null); assert.equal(r.fc.remap.pmWithout, null);
  assert.equal(r.fc.remap.hours, 4);
  assert.ok(!r.fc.assumptions[0].includes('$25'));
  assert.equal(r.fc.register.contractorDiffs[0].register, null);
  // Reference data: nobody's hourly rate, no setup rate values.
  assert.equal(r.ref.employeeRates.size, 0);
  assert.equal(r.ref.wcTypes[0].rate_per_100, null);
  assert.equal(r.ref.rates[0].value, null);
  assert.deepEqual(r.result.hiddenFields.sort(), ['commissions', 'contractor', 'deductions', 'erTax', 'gas', 'gross', 'net', 'rates']);
  // And the original is never changed: the server keeps working from it.
  assert.equal(f.result.lines[0].regularPay, 775);
});

check('the Time-card reviewer and the others without pay get the same stripped run', () => {
  for (const t of ['time_card_reviewer', 'insurance_data_entry', 'collections_staff']) {
    const r: any = redactFull(fullFixture(), P[t]);
    assert.equal(r.result.lines[0].regularPay, null, t);
    assert.deepEqual(r.result.bills, bills, t);
  }
});

check('a commission run: what was paid goes, the owner charge stays', () => {
  const f: any = { result: { kind: 'commission', bills, review: [{ unit: '4B', paid: 300, charge: 450,
    verify: 'Verify 4B - Move In: also paid $300.00 in the run for ...' }], trace: [] } };
  const r: any = redactFull(f, P.back_charges);
  assert.equal(r.result.review[0].paid, null); assert.equal(r.result.review[0].charge, 450);
  assert.ok(!r.result.review[0].verify.includes('$300'));
  assert.equal(redactFull(f, P.office_editor).result.review[0].paid, 300);
});

check('the agent paid by check: amounts and typed reasons go, the owner’s back-charge stays', () => {
  const view = () => ({ who: { vendorName: 'Ivan Varga', amountCents: 5000 }, list: { other: ['Total $400'], count: 1 },
    judged: { payCents: 5000, leftCents: 5000, needs: 0, done: false, wrong: [], rows: [{ code: '65-208', raw: '65-208 $50', cents: 5000,
      backCharge: { charge: 450 }, decision: { pay: true, reason: 'fifty is fine' } }] } });
  const r: any = redactAgentView(view(), P.back_charges);
  const said = JSON.stringify(r);
  assert.equal(r.judged.payCents, null); assert.equal(r.judged.rows[0].cents, null); assert.equal(r.who.amountCents, null);
  assert.ok(!said.includes('$50') && !said.includes('$400') && !said.includes('fifty'));
  assert.equal(r.judged.rows[0].backCharge.charge, 450);
  assert.deepEqual(redactAgentView(view(), P.office_editor), view());
  assert.equal(redactAgentView(null, P.back_charges), null);
});

/* ------------------------------------------------------------- guide */

const guideFixture = () => ({ steps: [
  { key: 'entry', did: [], todo: [{ key: 'hand:1', text: 'Last run: flat pay for Ana, $250.00', pay: ['gross'] },
    { key: 'gas:Jose', text: 'Remove the gas for Jose (2 h / $24.00)', pay: ['gas'] },
    { key: 'weekly', text: 'Download the Weekly Time Card' }],
    groups: [{ key: 'ctsavings', items: [{ key: 'cts:1', text: 'Change: Ana. Active at 5%, $40.00 a check', pay: ['deductions'] }] }],
    data: { ctsAdds: [], ctsInfo: [{ who: 'Ana', detail: '6% from 11/1' }] } },
  { key: 'figures', did: [], todo: [{ key: 'h0', bill: true, text: 'NS Payroll Bill: $5,000.00, up 12% on last run ($4,400.00) — More than 10% off the last run.' },
    { key: 'h1', text: 'Ana: $900.00 with no time card — Pay entered by hand', pay: ['gross'] }],
    data: { rows: [{ label: 'NS', amount: 5000 }], total: 20000, charged: 15000, remainder: 5000,
      highlights: [{ text: 'Ana: $900.00 with no time card', why: 'x', pay: ['gross'] }] } },
  { key: 'process', did: [], todo: [], data: { tieOut: { bills: [{ label: 'NS', register: 1, actual: 2, diff: 1 }],
    explain: ['Ana: $40.00 more in NS on the checks'], noEffect: [] } } },
  { key: 'gl', did: [], todo: [], data: { bad: [{ name: 'Ana', gross: 2000, why: 'net $1,500.00 not found' }],
    otherPeriod: [{ name: 'Ana', gross: 300 }], retirement: [{ account: 1, amount: 120 }],
    notInService: { amount: 15, codes: ['SDI'], people: ['Ana'] }, extra: [], twice: [], diffs: [{ account: 5051, diff: 3 }] } },
  { key: 'post', did: [], todo: [], data: { docs: [{ amount: 1240 }], bills: 1240, invoices: 1240 } },
] });

check('the guide: per-person lines lose their amounts for Back-charges; bills and totals stay', () => {
  const g: any = redactGuide(guideFixture(), P.back_charges);
  const entry = g.steps[0];
  assert.ok(!entry.todo[0].text.includes('$250') && entry.todo[0].text.includes(HIDDEN));
  assert.ok(!entry.todo[1].text.includes('$24'));
  assert.equal(entry.todo[2].text, 'Download the Weekly Time Card');
  assert.ok(!entry.groups[0].items[0].text.includes('5%') && !entry.groups[0].items[0].text.includes('$40'));
  assert.ok(!entry.data.ctsInfo[0].detail.includes('6%'));
  const fig = g.steps[1];
  assert.ok(fig.todo[0].text.includes('$5,000.00'), 'a bill highlight keeps its figures');
  assert.ok(!fig.todo[1].text.includes('$900'));
  assert.ok(!fig.data.highlights[0].text.includes('$900'));
  assert.equal(fig.data.total, 20000); assert.equal(fig.data.charged, 15000);
  const proc = g.steps[2];
  assert.equal(proc.data.tieOut.bills[0].diff, 1);
  assert.ok(!proc.data.tieOut.explain[0].includes('$40'));
  const gl = g.steps[3];
  assert.equal(gl.data.bad[0].gross, null); assert.ok(!gl.data.bad[0].why.includes('1,500'));
  assert.equal(gl.data.otherPeriod[0].gross, null);
  assert.equal(gl.data.retirement[0].amount, null);
  assert.equal(gl.data.notInService.amount, null);
  // Each account's figures against the rebuild are one kind of pay each (owner, Nov 2026): Hidden; that it differs stays.
  assert.equal(gl.data.diffs[0].diff, null); assert.equal(gl.data.diffs[0].account, 5051); assert.ok(gl.data.diffs[0].hidden);
  assert.deepEqual(g.steps[4], guideFixture().steps[4]);
});

check('the guide is untouched for everyone who sees all pay', () => {
  for (const t of ['administrator', 'office_editor', 'read_only']) {
    const g: any = redactGuide(guideFixture(), P[t]);
    assert.deepEqual(g.steps, guideFixture().steps, t);
  }
});

check('stored copies are shared only between identical payroll access', () => {
  const keys = Object.keys(P.administrator);
  assert.equal(levelsHash(P.back_charges, keys), levelsHash(permsOf('back_charges'), keys));
  const hashes = TEMPLATES.map((t) => levelsHash(P[t.key], keys));
  assert.equal(new Set(hashes).size, hashes.length);
  const one = { ...P.office_editor, [F.gross]: 'none' };
  assert.notEqual(levelsHash(one, keys), levelsHash(P.office_editor, keys));
});

/* --------------------------------------------------------- exceptions */

const exFixture = () => ({
  run: { id: 'r1' }, period: {}, snap: { pulled_at: 'x' }, pull: { day: '2026-11-15' }, confirmOpensOn: null,
  rules: [
    { key: 'gas', title: '7. Gas', fix: 'Remove it', reviewer: true, reveals: ['gas'], tableReveals: { 2: ['gasEligible'], 3: ['gas'] },
      table: { columns: ['Employee', 'Tax', 'Gas eligible', 'Gas hours / amount', 'Days'],
        rows: [{ key: 'gas:1', flagged: true, result: 'Gas paid to an employee marked not eligible',
          cells: ['Jose', 'W2', 'No', '2 h / $24.00', '1'] }] },
      flags: [{ key: 'gas:1', who: 'Jose', date: null, emp: '1', detail: 'Gas paid (2 h / $24.00, 1 day)',
        plain: 'Got gas, but is marked not to get gas', state: 'open', note: null, by: null, at: null }],
      quiet: [] },
    { key: 'dead_property', title: '9. Garden', fix: 'Move it', reviewer: true, reveals: ['gross'],
      flags: [{ key: 'cd:1', who: 'Ana', date: '2026-11-03', detail: 'Paid RG1 $120.00 at G1', plain: 'Paid on Garden at G1', state: 'sent' },
        { key: 'ph:2', who: 'Ana', date: '2026-11-04', detail: 'RG1 8.00 h at G1', state: 'open' },
        { key: 'ph:3', who: 'Ana', date: '2026-11-05', detail: 'RG1 4.00 h', state: 'ok' }], quiet: [] },
    { key: 'stale_rate', title: '10. Stale rate', fix: 'Fix', reviewer: false, reveals: ['rates'],
      flags: [{ key: 'ph:9', who: 'Jose', date: '2026-11-02', detail: 'RG1: card $23.00, Base in effect $25.00', state: 'open' }], quiet: [] },
    { key: 'cts_refunds', title: 'Refunds', fix: 'x', reviewer: false, reveals: ['deductions'], flags: [],
      quiet: [{ key: 'ctsr:1', who: 'Ana', detail: 'Refund of $55.00 (401KP)' }] },
    { key: 'missing_punch', title: '2. Missing punch', fix: 'Add it', reviewer: true, reveals: [], flags: [
      /* `noteBy` is the stored row's author (lib/payroll-exceptions-load): this note is the reviewer's own,
         so her page shows it exactly as before. */
      { key: 'mp:1', who: 'Leah', date: '2026-11-06', time: '7:00 AM', detail: 'No punch out', todo: 'Add the out', state: 'open', note: 'asked', noteBy: 'u-reviewer', by: 'Kim', at: 'z' }],
      quiet: [{ who: 'Leah', date: '2026-11-15', time: '7:00 AM' }] },
  ],
  information: [{ key: 'cts_refunds', title: 'Refunds', items: [{ key: 'ctsr:1', who: 'Ana', detail: 'Refund of $55.00 (401KP)' }] }],
  stillOnClock: [{ who: 'Leah', date: '2026-11-15', time: '7:00 AM', key: 'q' }],
  cards: { 1: { name: 'Jose', position: 'Maint', department: 'NS', locations: ['Nova South'], ten99: false } },
  reference: [{ emp: '1', name: 'Jose', worked: [] }], jobPlaces: { G1: { property: 'Garden' } },
  confirmRows: [{ emp: '1', name: 'Jose', gas: 'yes', positions: ['Maint'], departments: ['NS'], properties: [], deptProperties: [],
    differs: [], answer: null, note: null, answeredBy: null, answeredAt: null, changedSinceAnswer: false, extra: 'x' }],
  sends: [], confirms: [], reviewEmail: null, excluded: [], ctsUpload: null,
});

/** The Time-card reviewer as her page knows her: her own id and her template. */
const REVIEWER = { id: 'u-reviewer', perms: P.time_card_reviewer };
/** reviewerView exactly as it was before stripExceptions existed (Nov 2026), kept as the reference. */
function reviewerViewBefore(x: any) {
  const rules = x.rules.filter((r: any) => r.reviewer !== false).map((r: any) => ({
    key: r.key, title: r.title.replace(/^\d+\.\s*/, ''), fix: r.fix,
    flags: r.flags.filter((f: any) => f.state !== 'ok').map((f: any) => ({
      key: f.key, who: f.who, emp: f.emp ?? null, date: f.date, time: f.time ?? null, job: f.job ?? null,
      detail: f.plain ?? f.detail, todo: f.todo ?? null, state: f.state, note: f.note, by: f.by, at: f.at })),
  })).filter((r: any) => r.flags.length);
  const cards = Object.fromEntries(Object.entries(x.cards).map(([id, c]: any) => [id,
    { name: c.name, position: c.position, department: c.department, locations: c.locations }]));
  return { rules, cards, reference: x.reference, jobPlaces: x.jobPlaces, stillOnClock: x.stillOnClock.map((f: any) => ({ who: f.who, date: f.date, time: f.time ?? null })),
    pull: x.pull, confirmOpensOn: x.confirmOpensOn,
    confirmRows: x.confirmRows.map((r: any) => ({ emp: r.emp, name: r.name, gas: r.gas, positions: r.positions,
      departments: r.departments, properties: r.properties, deptProperties: r.deptProperties, differs: r.differs, answer: r.answer, note: r.note,
      answeredBy: r.answeredBy, answeredAt: r.answeredAt, changedSinceAnswer: r.changedSinceAnswer,
      /* Added with the owner's Nov 23 2026 sign-off: what she asked to change, and the office's "done". The
         office's note is typed, so it is held as hers are (its own test below); nothing else is added. */
      fields: r.fields ?? [], fixedAt: r.fixedAt ?? null, fixedBy: r.fixedBy ?? null, fixNote: r.fixNote ?? null })) };
}

check('reviewerView is exactly what it was, for the Time-card reviewer', () => {
  assert.deepEqual(reviewerView(exFixture() as any, REVIEWER), reviewerViewBefore(exFixture()));
  /* And the same again after her template's own stripping. Without all pay only one's own notes are
     kept (owner, Nov 2026), so the stripping is told who she is — as her page tells reviewerView. */
  assert.deepEqual(reviewerView(stripExceptions(exFixture(), P.time_card_reviewer, { viewerId: 'u-reviewer' }) as any, REVIEWER),
    reviewerViewBefore(exFixture()));
  assert.ok(!JSON.stringify(reviewerView(exFixture() as any, REVIEWER)).includes('$'));
});

check('a reopened answer: the office\'s note reaches the reviewer, without amounts; other notes stay hidden', () => {
  /* The office reopened the reviewer's "not an error" with a note for them (owner, Dec 1 2026). */
  const x: any = exFixture();
  x.rules.find((r: any) => r.key === 'missing_punch').flags.push({ key: 'mp:2', who: 'Leah', date: '2026-11-07', detail: 'No punch in',
    state: 'sent', note: 'he worked from home', noteBy: 'u-reviewer', by: 'Rev', at: 'z',
    officeNote: 'He was at the office; add the punch. Gas was $24 too much.', officeNoteBy: 'u-office', reopenedBy: 'Kim Office', reopenedAt: 'y' });
  const v: any = reviewerView(x, REVIEWER);
  const f = v.rules.find((r: any) => r.key === 'missing_punch').flags.find((g: any) => g.key === 'mp:2');
  assert.equal(f.note, 'he worked from home');
  assert.ok(f.officeNote.startsWith('He was at the office; add the punch.'));
  assert.ok(!f.officeNote.includes('$24'));
  assert.equal(f.reopenedAt, 'y');
  // The reviewer page through the reviewer template's stripping: the same.
  const v2: any = reviewerView(stripExceptions(x, P.time_card_reviewer, { viewerId: 'u-reviewer', reviewerPage: true }) as any, REVIEWER);
  assert.equal(v2.rules.find((r: any) => r.key === 'missing_punch').flags.find((g: any) => g.key === 'mp:2').officeNote, f.officeNote);
  // Anyone else without all pay, on the office's pages: hidden whole, like every typed note; its writer sees it.
  const other: any = stripExceptions(x, P.back_charges);
  assert.equal(other.rules.find((r: any) => r.key === 'missing_punch').flags[1].officeNote, NOTE_HIDDEN);
  const writer: any = stripExceptions(x, P.back_charges, { viewerId: 'u-office' });
  assert.ok(writer.rules.find((r: any) => r.key === 'missing_punch').flags[1].officeNote.startsWith('He was at the office'));
  // Every pay figure: as written.
  assert.equal(stripExceptions(x, P.administrator).rules.find((r: any) => r.key === 'missing_punch').flags[1].officeNote, x.rules[4].flags[1].officeNote);
  // Stored without dollar amounts; nothing, the marker or blanks are no note.
  assert.equal(reopenNoteToStore('  '), null); assert.equal(reopenNoteToStore(null), null);
  assert.equal(reopenNoteToStore(NOTE_HIDDEN), null);
  assert.ok(!reopenNoteToStore('Gas was $24 too much')!.includes('$24'));
  assert.equal(reopenNoteToStore(' Add the 8:00 AM punch on Oct 27 '), 'Add the 8:00 AM punch on Oct 27');
});

check('stripExceptions: Back-charges keeps every flag, said without pay; an admin sees it all', () => {
  const x: any = stripExceptions(exFixture(), P.back_charges);
  const gas = x.rules.find((r: any) => r.key === 'gas');
  assert.equal(gas.flags[0].detail, 'Got gas, but is marked not to get gas');
  assert.equal(gas.table.rows[0].cells[3], HIDDEN); assert.equal(gas.table.rows[0].cells[2], HIDDEN);
  assert.equal(gas.table.rows[0].cells[0], 'Jose');
  const stale = x.rules.find((r: any) => r.key === 'stale_rate');
  assert.equal(stale.flags.length, 1); assert.ok(!stale.flags[0].detail.includes('$'));
  const dead = x.rules.find((r: any) => r.key === 'dead_property');
  assert.equal(dead.flags[0].detail, 'Paid on Garden at G1'); assert.equal(dead.flags[1].detail, 'RG1 8.00 h at G1');
  assert.ok(!JSON.stringify(x.information).includes('$55'));
  assert.ok(!JSON.stringify(x.rules.find((r: any) => r.key === 'cts_refunds')).includes('$55'));
  assert.equal(x.rules.find((r: any) => r.key === 'missing_punch').flags[0].detail, 'No punch out');
  assert.deepEqual(stripExceptions(exFixture(), P.administrator), { ...exFixture() });
});

/* ------------------------------------------------- columns, calls, claims */

check('columns: gas eligibility, SUI, MyCTSavings rates and setup rates follow their fields', () => {
  const s = stripColumns([{ employee_id: '1', gas_eligible: 'yes', bill_as_position: 'PM' }], 'payroll_employee_settings', P.back_charges);
  assert.equal(s[0].gas_eligible, null); assert.equal(s[0].bill_as_position, 'PM'); assert.deepEqual((s[0] as any).__hidden, ['gas_eligible']);
  const w = stripColumns([{ employee_id: '1', state: 'CT', sui_code: 'CTSUI' }], 'payroll_employee_work_state', P.back_charges);
  assert.equal(w[0].sui_code, null); assert.equal(w[0].state, 'CT');
  const r = stripColumns([{ contribution_pct: 5, flat_amount: null, status: 'enrolled' }], 'payroll_ctsavings_roster', P.back_charges);
  assert.equal(r[0].contribution_pct, null); assert.equal(r[0].status, 'enrolled');
  assert.equal(stripColumns([{ kind_key: 'x', value: 0.09 }], 'payroll_rates', P.back_charges)[0].value, null);
  assert.equal(stripColumns([{ kind_key: 'x', value: 0.09 }], 'payroll_rates', P.read_only)[0].value, 0.09);
  // Zero is a value: shown for someone who may see it.
  assert.equal(stripColumns([{ kind_key: 'x', value: 0 }], 'payroll_rates', P.office_editor)[0].value, 0);
});

check('calls and claims: only the fields go, the record stays', () => {
  const calls = [{ call_id: 1, tenant_number: '2035551234', recorded: true, transcript: 'done', transcript_text: 'hello', summary: 's' }];
  assert.deepEqual(stripCalls(calls, P.collections_staff), calls);
  const none = { ...P.collections_staff, [F.transcript]: 'none', [F.tenantNumber]: 'none', [F.recorded]: 'none' };
  const c: any = stripCalls(calls, none)[0];
  assert.equal(c.transcript_text, null); assert.equal(c.tenant_number, null); assert.equal(c.recorded, null);
  assert.equal(c.transcript, 'done'); assert.equal(c.summary, 's');
  const claim = { id: 'c', adjuster_name: 'Bo', adjuster_email: 'bo@x.com', adjuster_phone: '1' };
  assert.deepEqual(stripClaim(claim, P.insurance_data_entry), claim);
  const cl: any = stripClaim(claim, { ...P.insurance_data_entry, [F.adjusterEmail]: 'none' });
  assert.equal(cl.adjuster_email, null); assert.equal(cl.adjuster_phone, '1'); assert.equal(cl.adjuster_name, 'Bo');
  assert.ok(!can(P.back_charges, 'adjusterEmail'));
});

/* ------------------------------------------------------------- insights */

check('insights: without Cost by person, no line or view names a person', () => {
  const slices = [{ id: 'r', runType: 'regular', label: 'Nov', startsOn: '2026-11-01', endsOn: '2026-11-14',
    result: { bills, review: [], lines: [
      { employee: 'Jose', code: '4B', rmUnit: '4B', shortName: 'ELM', location: 'NS', hours: 10, regular: 10, overtime: 0, regularPay: 250, overtimePay: 0, gas: 0, load: 60, total: 310, problem: null },
      { employee: 'Ana', code: '4B', rmUnit: '4B', shortName: 'ELM', location: 'NS', hours: 5, regular: 5, overtime: 0, regularPay: 100, overtimePay: 0, gas: 0, load: 24, total: 124, problem: null }],
      managerSlices: [{ manager: 'Alma Reyes', property: 'ELM', units: 10, wage: 800, tax: 72, comp: 1 }] },
    inputs: { department: [], property_manager: [{ name: 'Alma Reyes', department: 'NM', gross: 2000, erTax: 180, total: 2180 }] } }];
  const noPerson = { ...P.read_only, [F.costByPerson]: 'none' };
  const s: any = redactInsightSlices(slices, noPerson);
  // (The bills keep their own comments: they are not sensitive.)
  const named = JSON.stringify([s[0].result.lines, s[0].result.managerSlices, s[0].inputs]);
  assert.ok(!named.includes('Jose') && !named.includes('Ana'));
  assert.equal(s[0].result.lines.length, 1); assert.equal(s[0].result.lines[0].total, 434); assert.equal(s[0].result.lines[0].hours, 15);
  assert.equal(s[0].inputs.property_manager[0].total, 2180);
  const views = buildViews(s, [], insightHides(noPerson));
  assert.ok(!views.some((v) => v.key === 'c-employee' || v.key === 'managers'));
  assert.equal(views.find((v) => v.key === 'c-property')!.rows[0].total, 434);
  // Everyone who holds it sees every view as before.
  const all = buildViews(redactInsightSlices(slices, P.read_only) as any, [], insightHides(P.read_only));
  assert.deepEqual(all.map((v) => v.key), buildViews(slices as any, []).map((v) => v.key));
});

check('maskMoney takes out amounts and only amounts', () => {
  assert.equal(maskMoney('Paid $1,234.50 and -$3 on 8.00 h'), `Paid ${HIDDEN} and ${HIDDEN} on 8.00 h`);
  assert.equal(maskMoney('at 5% of', { percent: true }), `at ${HIDDEN} of`);
  assert.equal(maskMoney('at 5% of'), 'at 5% of');
});


/* ------------------------------------------- review findings (Nov 2026) */

check('source rows: an allow-list per source, so a column nobody named is hidden by default', () => {
  // Fingercheck's contractor rows carry the base rate (effectiveRate) and the check pay (paidAmount).
  const fc = { sourceRow: 1, rowKey: 'cd:1:2', employeeNumber: '7', employee: 'Moran, Javier', date: '2026-11-03',
    hours: 8, code: 'ELM4B', item: 'RG1', rate: 25, effectiveRate: 25, paidAmount: 200, ten99: true, someNewPay: 99 };
  const f: any = { ...fullFixture(), forView: [{ source: 'contractor', rows: [fc] },
    { source: 'preview_register', rows: [{ name: 'Ana', number: '7', type: 'R', hours: 80, gross: 2000, eeTax: 150, erTax: 180,
      deductions: 40, directDeposit: 1700, net: 1810 }] }],
    bySource: { contractor: [fc] } };
  const r: any = redactFull(f, P.back_charges);
  const row = r.forView[0].rows[0];
  for (const k of ['rate', 'effectiveRate', 'paidAmount', 'someNewPay']) {
    assert.equal(row[k], null, k); assert.ok(row.__hidden.includes(k), k);
  }
  for (const k of ['employee', 'hours', 'date', 'code', 'item', 'rowKey', 'ten99']) assert.equal(row[k], fc[k as keyof typeof fc], k);
  assert.equal(r.bySource.contractor[0].paidAmount, null);
  const reg = r.forView[1].rows[0];
  for (const k of ['gross', 'eeTax', 'erTax', 'deductions', 'directDeposit', 'net']) assert.equal(reg[k], null, k);
  assert.equal(reg.hours, 80); assert.equal(reg.name, 'Ana');
  // Someone who holds every pay figure sees the row exactly as it is.
  assert.deepEqual(redactFull(f, P.office_editor).forView[0].rows[0], fc);
  // The editable columns are what they were.
  assert.deepEqual(lockedInSource('contractor', P.read_only), ['rate', 'amount']);
});

const tubCheck = () => ({ label: 'Rowan Dyer: Fingercheck pay against the tubs included',
  note: '2 jobs included at the pay rate; Fingercheck pays 812.40. Type the tubs in at Payroll Entry as the Tubs step says, or change what is included.',
  expected: 700, billed: 812.4, difference: 112.4, ok: false });

check('Rowan\'s tubs: his Fingercheck pay, what he is owed and each tub line\'s pay go; the bills stay', () => {
  const f: any = fullFixture();
  f.result.checks = [...f.result.checks, tubCheck(),
    { label: 'Rowan Dyer: Fingercheck pay against the tubs included', note: 'Fingercheck pays 812.40 and no tubs are included: include his jobs on the Tubs step, or mark them paid outside the portal.',
      expected: 0, billed: 812.4, difference: 812.4, ok: false }];
  f.result.tubLines = [{ orderId: 9, unitCode: '4B', scope: 'tub', count: 1, pay: 350, bill: 500, comment: 'Tub 4B' }];
  f.bySource.tubs = [{ orderId: 9, unitCode: '4B', shortName: 'ELM', scope: 'tub', tile: false, count: 1, pay: 350, bill: 500, comment: 'Tub 4B', problem: null }];
  f.bySource.paint = [{ orderId: 8, unitCode: '4C', shortName: 'ELM', type: '1br', coats: 1, painter: 'Pat Lee', pay: 700, bill: 850, comment: 'Paint 4C', problem: null }];
  const r: any = redactFull(f, P.back_charges);
  assert.equal(r.bySource.paint[0].pay, null); assert.equal(r.bySource.paint[0].bill, 850); assert.equal(r.bySource.paint[0].unitCode, '4C');
  for (const c of r.result.checks.slice(1)) {
    assert.equal(c.expected, null); assert.equal(c.billed, null); assert.equal(c.difference, null);
    assert.ok(!/812/.test(c.note), c.note); assert.equal(c.ok, false);
  }
  assert.ok(/a different amount/.test(r.result.checks[1].note));
  assert.equal(r.result.tubLines[0].pay, null); assert.equal(r.result.tubLines[0].bill, 500);
  assert.equal(r.bySource.tubs[0].pay, null); assert.equal(r.bySource.tubs[0].bill, 500); assert.equal(r.bySource.tubs[0].unitCode, '4B');
  // Untouched for someone who holds them.
  const o: any = redactFull(f, P.office_editor);
  assert.deepEqual(o.result.checks, f.result.checks); assert.equal(o.result.tubLines[0].pay, 350);
});

check('a painter\'s check is their pay, as the tub man\'s is: gone without contractor pay, in both wordings', () => {
  const f: any = fullFixture();
  f.result.checks = [...f.result.checks,
    { label: 'Pat Lee: Fingercheck pay against the unit paints included', note: 'no unit paints included; Fingercheck pays 3500.00. Include them on the Unit paints page, or mark them paid outside the portal.',
      expected: 0, billed: 3500, difference: 3500, ok: false },
    { label: 'Pat Lee: Fingercheck pay against the unit paints included', note: '2 unit paints included at the rates; Fingercheck pays 700.00, the included ones 1400.00. Type the paints in.',
      expected: 1400, billed: 700, difference: -700, ok: false }];
  const r: any = redactFull(f, P.back_charges);
  for (const c of r.result.checks.slice(-2)) {
    assert.equal(c.expected, null); assert.equal(c.billed, null); assert.equal(c.difference, null);
    assert.ok(!/3500|700|1400/.test(c.note), c.note);
  }
  assert.match(r.result.checks.at(-2).note, /Fingercheck pays a different amount\./);
  assert.match(r.result.checks.at(-1).note, /Fingercheck pays a different amount\./);
  const o: any = redactFull(f, P.office_editor);
  assert.deepEqual(o.result.checks, f.result.checks);
});

check('maskMoney can take out a bare amount, and leaves hours alone', () => {
  assert.equal(maskMoney('Fingercheck pays 812.40 for 8.00 h, 1,204.10 in all', { bare: true }),
    `Fingercheck pays ${HIDDEN} for 8.00 h, ${HIDDEN} in all`);
  assert.equal(maskMoney('Fingercheck pays 812.40'), 'Fingercheck pays 812.40');
});

const tubGuide = () => ({ history: [
  { at: 'x', who: 'Kim', step: 'tubs', text: 'Included tub 4B (order 9): Tub, pays $350, bills $500' },
  { at: 'y', who: 'Kim', step: 'start', text: 'Pulled' }],
  steps: [
  { key: 'tubs', statusText: 'Done: 2 jobs included, $812.40 to pay and $1,200.00 to bill',
    did: [{ text: 'Included 2: $812.40 to pay, $1,200.00 to bill', plain: 'Included 2: $1,200.00 to bill', pay: ['contractor', 'rateValue'] }],
    todo: [], gate: { ok: false, reasons: ['2 jobs not decided'] }, data: { totals: { included: 2, pay: 812.4, bill: 1200 } } },
  { key: 'entry', did: [], todo: [], groups: [{ key: 'fc', items: [{ key: 'tubs_enter:9.tub.1.0', tick: true, pay: ['contractor', 'rateValue'],
    text: 'Enter Rowan’s tubs: $812.40 as a flat 1099 payment for 2 jobs (4B). Step 5 checks the register against it.',
    plain: 'Enter Rowan’s tubs as a flat 1099 payment for 2 jobs (4B). Step 5 checks the register against it.' }] }], data: {} },
  { key: 'register', statusText: 'Needs you: Rowan’s pay on the register is not the tubs included',
    did: [{ pay: ['contractor'], text: 'Rowan’s pay on the register is $812.40; the tubs included come to $700.00',
      plain: 'Rowan’s pay on the register does not match the tubs included' }], todo: [],
    gate: { ok: false, reasons: ['Rowan’s pay on the register ($812.40) is not the tubs included at Step 3 ($700.00): correct it at Payroll Entry'] }, data: {} },
] });

check('the guide: Rowan\'s tubs are said without his pay; the bills stay', () => {
  const g: any = redactGuide(tubGuide(), P.back_charges);
  const [tubs, entry, reg] = g.steps;
  assert.equal(tubs.statusText, 'Done: 2 jobs included, $1,200.00 to bill');
  assert.equal(tubs.did[0].text, 'Included 2: $1,200.00 to bill');
  assert.equal(tubs.data.totals.pay, null); assert.equal(tubs.data.totals.bill, 1200);
  assert.ok(!entry.groups[0].items[0].text.includes('812') && entry.groups[0].items[0].key === 'tubs_enter:9.tub.1.0');
  assert.ok(!JSON.stringify(reg).includes('812') && !JSON.stringify(reg).includes('700.00'));
  assert.ok(!g.history[0].text.includes('350') && g.history[0].text.includes('bills $500'));
  // The money-free words go to nobody else, and the rest is as it was.
  const o: any = redactGuide(tubGuide(), P.office_editor);
  assert.equal(o.steps[0].did[0].text, tubGuide().steps[0].did[0].text);
  assert.ok(!JSON.stringify(o).includes('"plain"'));
  assert.deepEqual(o.history, tubGuide().history);
  assert.equal(o.steps[2].gate.reasons[0], tubGuide().steps[2].gate.reasons[0]);
});

const tubsView = () => ({ runId: 'r1', closed: false, rates: { pay: { tub: 350, surround: 450, full: 900, tile: 50 },
  bill: { tub: 500, surround: 650, full: 1300, tile: 80 } },
  totals: { included: 1, pay: 350, bill: 500, waiting: 1, flagged: 1, ready: 0, billedByHand: 0 },
  cards: [{ key: 'k', propertyName: 'Elm', unitNumber: '4B', jobs: [{ orderId: 9, price: { pay: 350, bill: 500 },
    flags: [{ key: 'amount_off', text: 'His note says $300; the rate for this is $350.' }, { key: 'photos', text: 'No photos' }] }] }],
  done: [{ orderId: 8, price: { pay: 350, bill: 500 }, flags: [] }] });

check('the Tubs page: his pay, the pay rates and the total of his pay go; what owners are billed stays', () => {
  const v: any = redactTubs(tubsView(), P.back_charges);
  assert.equal(v.hidden.pay, true);
  assert.deepEqual(v.rates.pay, { tub: null, surround: null, full: null, tile: null });
  assert.deepEqual(v.rates.bill, tubsView().rates.bill);
  assert.equal(v.totals.pay, null); assert.equal(v.totals.bill, 500);
  const j = v.cards[0].jobs[0];
  assert.equal(j.price.pay, null); assert.equal(j.price.bill, 500);
  assert.ok(!j.flags[0].text.includes('$')); assert.equal(j.flags[1].text, 'No photos');
  assert.equal(v.done[0].price.pay, null);
  assert.ok(!JSON.stringify(v).includes('350'));
  assert.deepEqual(redactTubs(tubsView(), P.office_editor), tubsView());
  const step = { text: 'Done: 1 job included, $350 to pay and $500 to bill' };
  assert.equal(redactTubStep(step, P.back_charges).text, 'Done: 1 job included, $500 to bill');
  assert.equal(redactTubStep(step, P.office_editor).text, step.text);
});

check('the working: a commission query says what was paid only to someone who may see it', () => {
  const f: any = { result: { kind: 'commission', bills, review: [], trace: [{ key: 'review', title: 'Line by line', what: 'x',
    columns: [{ key: 'unit', label: 'Unit' }, { key: 'paid', label: 'Paid out', kind: 'money' }, { key: 'verify', label: 'Query' }],
    rows: [{ unit: 'A1', paid: 950, verify: 'Verify A1 - Lease paid $950.00' }] }] } };
  const r: any = redactFull(f, P.back_charges);
  const row = r.result.trace[0].rows[0];
  assert.equal(row.paid, null); assert.ok(!row.verify.includes('950'), row.verify); assert.ok(row.verify.startsWith('Verify A1'));
  assert.equal(redactFull(f, P.office_editor).result.trace[0].rows[0].verify, 'Verify A1 - Lease paid $950.00');
});

/** The gas rule as lib/payroll-exceptions now has it: its plain words reveal gas eligibility. */
const exGas = () => {
  const x: any = exFixture();
  x.rules[0].reveals = ['gas', 'gasEligible'];
  x.confirmRows[0].differs = ['gas for a 1099 employee', 'position Maint (usually PM)'];
  return x;
};

check('gas eligibility: hidden from anyone without the field; the reviewer still sees gas Yes/No', () => {
  const x: any = stripExceptions(exGas(), P.back_charges);
  const gas = x.rules.find((r: any) => r.key === 'gas');
  assert.equal(gas.flags[0].detail, GAS_PLAIN); assert.equal(gas.flags[0].plain, GAS_PLAIN);
  assert.ok(!JSON.stringify(gas).includes('not eligible') && !JSON.stringify(gas).includes('marked not'));
  assert.equal(gas.table.rows[0].result, HIDDEN); assert.equal(gas.table.rows[0].cells[2], HIDDEN);
  assert.equal(x.confirmRows[0].gas, null);
  assert.deepEqual(x.confirmRows[0].differs, ['position Maint (usually PM)']);
  // Someone who may see gas pay but not eligibility: the same.
  const gasOnly = { ...P.office_editor, [F.gasEligible]: 'none' };
  const y: any = stripExceptions(exGas(), gasOnly);
  assert.equal(y.confirmRows[0].gas, null); assert.equal(y.rules[0].flags[0].detail, GAS_PLAIN);
  assert.equal(y.rules[0].table.rows[0].cells[3], '2 h / $24.00');
  // The reviewer answers the confirmations, so hers stay exactly as before — on her page and off it.
  const t: any = stripExceptions(exGas(), P.time_card_reviewer);
  assert.equal(t.confirmRows[0].gas, 'yes'); assert.equal(t.rules[0].flags[0].detail, 'Got gas, but is marked not to get gas');
  assert.deepEqual(reviewerView(exGas() as any, REVIEWER).confirmRows, reviewerViewBefore(exGas()).confirmRows);
  assert.deepEqual(reviewerView(exGas() as any, REVIEWER), reviewerViewBefore(exGas()));
  // Her page looked at by someone without the field (View as the reviewer).
  const seen: any = reviewerViewFor(reviewerView(exGas() as any, REVIEWER), P.back_charges);
  assert.equal(seen.confirmRows[0].gas, null);
  assert.equal(seen.rules.find((r: any) => r.key === 'gas').flags[0].detail, GAS_PLAIN);
  assert.deepEqual(reviewerViewFor(reviewerView(exGas() as any, REVIEWER), P.time_card_reviewer), reviewerView(exGas() as any, REVIEWER));
  assert.equal(gasPlainFor(exGas().rules, P.back_charges)[0].flags[0].plain, GAS_PLAIN);
  // An admin: everything.
  assert.deepEqual(stripExceptions(exGas(), P.administrator), exGas());
  // The setup checklist names who has no eligibility set only to someone who may see it.
  const items = [{ key: 'gas', ok: false, title: 'Gas eligibility', detail: '1 paid gas with eligibility "Not set": Reyes, Alma', people: [{ id: '1', name: 'Ana' }] }];
  const s0: any = redactSetupChecks(items, P.back_charges)[0];
  assert.deepEqual(s0.people, []); assert.ok(!s0.detail.includes('Ana')); assert.equal(s0.ok, false);
  assert.deepEqual(redactSetupChecks(items, P.office_editor), items);
});

check('insights: a manager\'s total and net pay are hidden by the same allow-list; the run totals stay', () => {
  const slices = [{ id: 'r', runType: 'regular', label: 'Nov', startsOn: '2026-11-01', endsOn: '2026-11-14',
    result: { bills, review: [], lines: [], managerSlices: [] },
    inputs: { department: [{ code: 'NM', gross: 9000, erTax: 810, total: 9810 }],
      property_manager: [{ name: 'Alma Reyes', department: 'NM', gross: 2000, erTax: 180, total: 2180, net: 1500 },
        { name: 'Bo Li', department: 'NM', gross: 1000, erTax: 90, total: 1090, net: 800 }] } }];
  const noGross = { ...P.read_only, [F.gross]: 'none', [F.net]: 'none' };
  const s: any = redactInsightSlices(slices, noGross);
  for (const m of s[0].inputs.property_manager) {
    assert.equal(m.gross, null); assert.equal(m.total, null); assert.equal(m.net, null);
  }
  assert.equal(s[0].inputs.property_manager[0].name, 'Alma Reyes');
  assert.ok(!JSON.stringify(s).includes('2180') && !JSON.stringify(s).includes('1500'));
  // What payroll costs against what is recovered is a run total: the same either way.
  const rec = (x: any, p: Perms) => buildViews(x, [], insightHides(p)).find((v) => v.key === 'recovery');
  assert.deepEqual(rec(s, noGross)!.rows, rec(redactInsightSlices(slices, P.read_only), P.read_only)!.rows);
  const mgr = buildViews(s, [], insightHides(noGross)).find((v) => v.key === 'managers')!;
  assert.ok(mgr.rows.every((r: any) => r.total == null));
});

check('an uploaded file needs Edit on every pay figure its source sets', () => {
  assert.deepEqual(fieldsSetBy('preview_register').sort(), ['deductions', 'erTax', 'gross', 'net']);
  assert.deepEqual(fieldsSetBy('contractor').sort(), ['contractor', 'rates']);
  assert.deepEqual(fieldsSetBy('commission'), ['commissions']);
  assert.deepEqual(fieldsSetBy('department'), []);
  assert.ok(fieldsSetBy('preview_register').some((f) => !can(P.back_charges, f, 'edit')));
  assert.ok(fieldsSetBy('preview_register').every((f) => can(P.office_editor, f, 'edit')));
});

check('the gated tables name real fields, in their own area, as the database file does', () => {
  for (const [t, g] of Object.entries(GATED_TABLES)) {
    const fields = g.fields === 'allPay' ? PAYROLL_SENSITIVE : g.fields;
    assert.ok(fields.length, t);
    for (const k of fields) {
      const f = FIELD_BY_KEY.get(k);
      assert.ok(f, `${t}: ${k}`);
      if (g.fields !== 'allPay') { assert.equal(f!.area, g.area, `${t}: ${k}`); assert.equal(f!.column?.table, t === 'claims' ? 'claims' : t, k); }
    }
  }
  assert.equal(GATED_TABLES.payroll_run_adjustments.fields, 'allPay');
});

/* ------------------------------------- second review: free text is default-deny */

check('maskPayText: every amount goes for anyone without all pay; hours, dates, counts and codes stay', () => {
  const p = P.back_charges;
  const m = (s: string) => maskPayText(s, p);
  assert.equal(m('gross 812.4 is not on the journal'), `gross ${HIDDEN} is not on the journal`);
  assert.equal(m('Jane Doe 45.00'), `Jane Doe ${HIDDEN}`);
  assert.equal(m('Fingercheck pays 812.40.'), `Fingercheck pays ${HIDDEN}.`);
  assert.equal(m('Base 24, card 22; the rate for this is 300'), `Base ${HIDDEN}, card ${HIDDEN}; the rate for this is ${HIDDEN}`);
  assert.equal(m('401KP $45.00 on this check; 5% of $900.00'), `401KP ${HIDDEN} on this check; ${HIDDEN} of ${HIDDEN}`);
  assert.equal(m('deduct 45 from net 1,500'), `deduct ${HIDDEN} from net ${HIDDEN}`);
  for (const keep of ['RG1 8.00 h at G1 on 11/03/2026, 7:00 AM', 'Jose: 45.5 contractor hours, against 30 last run',
    'Code A1, deduction 401KP for Ana, step 5, order 9', 'Tub order 9.tub.1.0']) assert.equal(m(keep), keep);
  // The money-free words win where there are some; and nothing changes for someone with all pay.
  assert.equal(maskPayText('Jane Doe 45.00', p, { plain: 'Jane Doe' }), 'Jane Doe');
  assert.equal(maskPayText('Jane Doe 45.00', P.office_editor, { plain: 'x' }), 'Jane Doe 45.00');
  // A bill line keeps its dollar figures and loses only what is said as pay.
  assert.equal(maskPayText('NS Payroll Bill: $5,000.00, up 12% on last run', p, { bill: true }), 'NS Payroll Bill: $5,000.00, up 12% on last run');
  assert.equal(maskPayText('Tub, pays $350, bills $500', p, { bill: true }), `Tub, pays ${HIDDEN}, bills $500`);
});

check('the ledger step: a check\'s gross or net and each person\'s 401(k) are not said without the fields', () => {
  const g: any = redactGuide({ steps: [{ key: 'gl', did: [], todo: [], data: {
    bad: [{ name: 'Doe, Jane', gross: 812.4, why: 'gross 812.4 is not on the journal' }, { name: 'Ana', gross: 1, why: 'net 700.1 is not on the journal' }],
    retirement: [{ account: 5, amount: 45, people: ['Jane Doe 45.00', 'Alma Reyes 12.5'] }],
    ach: { ok: false, why: 'the direct deposits (812.40) are not on it' } } }] }, P.back_charges);
  const d = g.steps[0].data;
  assert.equal(d.bad[0].why, 'its gross pay is not on the journal'); assert.equal(d.bad[1].why, 'its net pay is not on the journal');
  assert.deepEqual(d.retirement[0].people, ['Jane Doe', 'Alma Reyes']);
  assert.ok(!d.ach.why.includes('812'));
  // Someone with every pay figure keeps them.
  const o: any = redactGuide({ steps: [{ key: 'gl', did: [], todo: [], data: { bad: [{ why: 'gross 812.4 is not on the journal' }],
    retirement: [{ people: ['Jane Doe 45.00'] }] } }] }, P.office_editor);
  assert.equal(o.steps[0].data.bad[0].why, 'gross 812.4 is not on the journal');
  assert.deepEqual(o.steps[0].data.retirement[0].people, ['Jane Doe 45.00']);
});

check('an accepted register gap: the reason typed for it is hidden whole from anyone without every pay figure', () => {
  const guide = () => ({ steps: [{ key: 'register', did: [], todo: [], data: { working: [
    { name: 'Doe, Jo', difference: 300, accepted: true, accept: { cents: 30000, reason: 'A $300 bonus Nova pays', by: 'Kim', at: 'x' } }] } }] });
  // Contractor pay seen, but not every pay figure (gross taken away): the reason goes.
  const all = Object.fromEntries(PAYROLL_SENSITIVE.map((k) => [k, 'view']));
  const other = PAYROLL_SENSITIVE.find((k) => k !== F.contractor)!;
  const some = { ...P.office_editor, ...all, [other]: 'none' } as Perms;
  assert.ok(can(some, 'contractor') && !seesAllPay(some));
  const full = { ...P.office_editor, ...all } as Perms;
  const g: any = redactGuide(guide(), some);
  assert.equal(g.steps[0].data.working[0].accept.reason, NOTE_HIDDEN);
  // Every pay figure: kept as typed.
  assert.equal((redactGuide(guide(), full) as any).steps[0].data.working[0].accept.reason, 'A $300 bonus Nova pays');
  // No contractor pay at all: no working.
  assert.deepEqual((redactGuide(guide(), P.back_charges) as any).steps[0].data.working, []);
});

const tieGuide = () => ({ history: [
  { step: 'review', who: 'Kim', text: 'Fixed: Jane Doe 401KP $45.00 on this check; 5% of $900.00 is $45.00' },
  { step: 'tubs', who: 'Kim', text: 'Included tub 4B (order 9): Tub, pays $350, bills $500. Looked past: His note says $300; the rate for this is $350.' },
  { step: 'start', who: 'Portal', text: 'Pulled 4:31 PM: 12 checks for 11/1–11/14' }],
  steps: ['figures', 'tovi', 'post'].map((key) => ({ key, did: [], data: { tieFail: [
    { label: 'Rowan: Fingercheck pay against the tubs included', gap: '$462.40' }, { label: 'Bills against invoices', gap: '$12.00' }] },
    todo: [
      // As lib/payroll-guide builds it now.
      { key: 'tie:0', tie: true, bill: true, pay: ['contractor', 'rateValue'],
        plain: 'Rowan: Fingercheck pay against the tubs included: does not tie. Find the gap before the figures go further.',
        text: 'Rowan: Fingercheck pay against the tubs included: out by $462.40 (3 jobs included at the pay rate; Fingercheck pays 812.40. Type...). Find the gap before the figures go further.' },
      // A line nobody tagged, as the guide used to build it: masked by default now.
      { key: 'tie:x', tie: true, text: 'Rowan: Fingercheck pay against the tubs included: out by $462.40 (Fingercheck pays 812.40).' },
      { key: 'tie:1', tie: true, bill: true, text: 'Bills against invoices: out by $12.00 (ELM are billed but reach no invoice).' },
    ], gate: { ok: false, reasons: ['Rowan’s pay on the register (812.40) is not the tubs'] } })) });

check('a failed tub check, repeated on Steps 6, 7 and 9, is said without his pay; the bills\' checks stay', () => {
  const g: any = redactGuide(tieGuide(), P.back_charges);
  for (const s of g.steps) {
    const [tub, untagged, bill] = s.todo;
    assert.equal(tub.text, 'Rowan: Fingercheck pay against the tubs included: does not tie. Find the gap before the figures go further.', s.key);
    assert.ok(!/462|812/.test(untagged.text), untagged.text);
    assert.ok(bill.text.includes('$12.00'), bill.text);
    assert.equal(s.data.tieFail[0].gap, null); assert.equal(s.data.tieFail[1].gap, '$12.00');
    assert.ok(!/812/.test(s.gate.reasons[0]));
  }
  // Contractor pay without setup rate values: the tubs' pay is still hidden.
  const noRates = { ...P.office_editor, [F.rateValue]: 'none' };
  assert.equal(redactGuide(tieGuide(), noRates).steps[0].data.tieFail[0].gap, null);
  // Untouched for someone with all pay.
  const o: any = redactGuide(tieGuide(), P.office_editor);
  assert.equal(o.steps[0].todo[0].text, tieGuide().steps[0].todo[0].text); assert.equal(o.steps[0].data.tieFail[0].gap, '$462.40');
  assert.ok(!JSON.stringify(o).includes('"plain"'));
});

check('what stops a step (lib/payroll-issues) hides pay as its to-do lines do: plain words, no figures', () => {
  const t = tieGuide();
  const checks = [{ label: 'Rowan: Fingercheck pay against the tubs included', ok: false, difference: 462.4, note: 'Fingercheck pays 812.40' },
    { label: 'Bills against invoices', ok: false, difference: -12, note: 'ELM are billed but reach no invoice' }];
  const lines = [t.steps[0].todo[0], t.steps[0].todo[2]];
  const g0: any = { ...t, background: [{ key: 'bg:pull', tone: 'stop', text: 'The last pull was not kept',
    detail: 'Fingercheck did not answer: gross 812.40 for Jane Doe', fix: { label: 'Pull again', href: '/x' } }],
    steps: t.steps.map((s: any) => ({ ...s, issues: [
      ...checks.map((c, i) => checkIssue(c, lines[i], i)),
      { key: 'register:gap:7', tone: 'stop', pay: ['contractor'], text: 'Jane Doe: the register pay is not their punch pay',
        plain: 'Jane Doe: the register pay is not their punch pay', detail: 'Differs by $40.00. Their working shows where.',
        plainDetail: 'Their working shows where the gap is.', figures: ['Register $840.00', 'Punches $800.00'], fix: { label: 'Open', href: '#w' } },
      { key: 'untagged', tone: 'stop', text: 'Something paid $45.00', detail: 'gross 812.40', figures: ['net 700.10'], fix: { label: 'Go', href: '/y' } },
      { key: 'tovi:question', tone: 'stop', text: 'The approver sent a question back', detail: '“Why is Jane at $900?”. Answer it.',
        typed: ['Why is Jane at $900?'], fix: { label: 'Send', href: '#run-action' } },
    ] })) };
  const g: any = redactGuide(g0, P.back_charges);
  for (const s of g.steps) {
    const [tub, bill, gap, untagged, q] = s.issues;
    assert.equal(tub.text, 'Rowan: Fingercheck pay against the tubs included: doesn’t match');
    assert.ok(!/462|812/.test(tub.detail), tub.detail);
    assert.ok(bill.detail.includes('$12.00'), bill.detail);
    assert.equal(gap.detail, 'Their working shows where the gap is.'); assert.equal(gap.figures, undefined);
    assert.ok(!/45|812|700/.test(JSON.stringify(untagged)), JSON.stringify(untagged));
    assert.ok(!/900/.test(q.detail), q.detail);
    assert.ok(!JSON.stringify(s.issues).match(/"(plain|plainDetail|typed|swap)"/), 'server-only tags never leave');
  }
  assert.ok(!/812/.test(g.background[0].detail), g.background[0].detail);
  // Someone with every pay figure reads them whole, with the working.
  const o: any = redactGuide(g0, P.office_editor);
  assert.ok(o.steps[0].issues[0].detail.includes('$462.40'));
  assert.deepEqual(o.steps[0].issues[2].figures, ['Register $840.00', 'Punches $800.00']);
  // A step cut down for someone (the review not shared) says nothing of its own problems.
  const cut: any = guideWithoutReview({ steps: [{ key: 'review', n: 2, title: 'Review', statusText: 'Needs you: 3 open', gate: { ok: false, reasons: ['3 open'] },
    issues: [{ key: 'rule:x', tone: 'stop', text: 'Missing punch: 3 open', fix: null }] }] });
  assert.deepEqual(cut.steps[0].issues, []);
});

check('the run\'s history: every entry is masked for anyone without all pay; a tub\'s bill stays', () => {
  const g: any = redactGuide(tieGuide(), P.back_charges);
  const [review, tubs, pull] = g.history;
  assert.ok(!/45\.00|5%|900/.test(review.text), review.text);
  assert.ok(!/350|300/.test(tubs.text) && tubs.text.includes('bills $500'), tubs.text);
  assert.equal(pull.text, tieGuide().history[2].text);
  assert.deepEqual(redactGuide(tieGuide(), P.office_editor).history, tieGuide().history);
  // Read-only sees all pay, and so its history as written.
  assert.deepEqual(redactGuide(tieGuide(), P.read_only).history, tieGuide().history);
});

check('what the history is written with carries no pay: a mark, and a tub included', () => {
  const t = markHistoryText('Fixed', [{ rule: 'cts_wrong_rate', who: 'Jane Doe', detail: '401KP $45.00 on this check; 5% of $900.00 is $45.00' } as any],
    'took it off', () => 'MyCTSavings: wrong rate');
  assert.equal(t, 'Fixed: MyCTSavings: wrong rate — Jane Doe — “took it off”');
  assert.equal(markHistoryText('Not an error', [{ rule: 'gas', who: 'Jose' }, { rule: 'gas', who: 'Jose' }], null, () => 'Gas'),
    'Not an error: Gas — 2 items for Jose');
  const tub = tubIncludedText({ unitNumber: '4B', count: 1, scope: 'tub' as any, tile: false, price: { bill: 500, pay: 350 } as any,
    flags: [{ key: 'amount_off', text: 'His note says $300; the rate for this is $350.' },
      { key: 'amounts', text: 'His notes give different amounts: $300, $350.' }, { key: 'photos', text: 'No photos' }] }, 9);
  assert.ok(tub.includes('bills $500') && !/350|300/.test(tub), tub);
  assert.ok(tub.includes('No photos'));
});

check('the Tubs page: the amounts in his notes go with his pay', () => {
  const v: any = redactTubs({ ...tubsView(), cards: [{ key: 'k', jobs: [{ orderId: 9, price: { pay: 350, bill: 500 },
    flags: [{ key: 'amounts', text: 'His notes give different amounts: $300, $350.' }] }] }] }, P.back_charges);
  assert.equal(v.cards[0].jobs[0].flags[0].text, 'His notes give different amounts.');
});

check('the time-card review: flags of a rule that names no field lose their amounts; typed notes are hidden whole', () => {
  const x = exFixture();
  // A fix verified from an older copy that kept the flag's words, and a note with an amount in it.
  x.rules.find((r: any) => r.key === 'missing_punch')!.flags.push({ key: 'mp:2', who: 'Ana', date: '2026-11-07',
    detail: 'Paid $120.00 with no punch out', state: 'verified', note: 'paid her $40 by hand', by: 'Kim', at: 'z' } as any);
  (x.confirmRows[0] as any).note = 'gas $24.00 is right';
  const s: any = stripExceptions(x, P.back_charges);
  const mp = s.rules.find((r: any) => r.key === 'missing_punch');
  assert.ok(!mp.flags[1].detail.includes('120'), JSON.stringify(mp.flags[1]));
  // A note is typed by a person: hidden whole, whatever it says (owner, Nov 2026).
  assert.equal(mp.flags[1].note, NOTE_HIDDEN); assert.equal(mp.flags[0].note, NOTE_HIDDEN);
  assert.equal(mp.flags[0].detail, 'No punch out');
  assert.equal(s.confirmRows[0].note, NOTE_HIDDEN);
  // Without all pay, only one's own notes (by the stored author): the reviewer keeps hers, not the office's.
  const rv: any = stripExceptions(x, P.time_card_reviewer, { viewerId: 'u-reviewer' });
  assert.equal(rv.rules.find((r: any) => r.key === 'missing_punch').flags[0].note, 'asked');
  assert.equal(rv.rules.find((r: any) => r.key === 'missing_punch').flags[1].note, NOTE_HIDDEN);
  assert.equal(stripExceptions(x, P.time_card_reviewer).rules.find((r: any) => r.key === 'missing_punch').flags[0].note, NOTE_HIDDEN);
  assert.deepEqual(stripExceptions(x, P.administrator), { ...x });
  // The reviewer's own page is what it was (the frozen reference above), on the standard fixture.
  assert.deepEqual(reviewerView(exFixture() as any, REVIEWER), reviewerViewBefore(exFixture()));
});

check('the sign-off: the office’s note on a change it made is typed and hidden like hers; the gas setting follows the field', () => {
  const x = exFixture();
  Object.assign(x.confirmRows[0] as any, { answer: 'needs_change', note: 'should be janitor', noteBy: 'u-reviewer', fields: ['position'],
    fixedAt: 'z', fixedBy: 'Kim', fixNote: 'moved to janitor, $24 gas left', fixNoteBy: 'u-office', billAs: 'JAN', gasSetting: 'no' });
  // Without all pay the office's note goes whole; with it, it stays.
  const s: any = stripExceptions(x, P.back_charges);
  assert.equal(s.confirmRows[0].fixNote, NOTE_HIDDEN);
  assert.equal(s.confirmRows[0].gasSetting, null);       // gas eligibility is a field of its own
  assert.deepEqual(s.confirmRows[0].fields, ['position']);
  assert.equal((stripExceptions(x, P.administrator) as any).confirmRows[0].fixNote, 'moved to janitor, $24 gas left');
  // The reviewer: her own note stays, the office's is hidden, and she is never handed the settings.
  const rv: any = reviewerView(stripExceptions(x, P.time_card_reviewer, { viewerId: 'u-reviewer' }) as any, REVIEWER);
  assert.equal(rv.confirmRows[0].note, 'should be janitor');
  assert.equal(rv.confirmRows[0].fixNote, NOTE_HIDDEN);
  assert.equal(rv.confirmRows[0].fixedBy, 'Kim');
  assert.ok(!('billAs' in rv.confirmRows[0]) && !('gasSetting' in rv.confirmRows[0]));
});

check('Fingercheck\'s bill-as move: the managers\' totals with and without it go with the pay moved', () => {
  const r: any = redactFull(fullFixture(), P.back_charges);
  assert.equal(r.fc.remap.pmWith, null); assert.equal(r.fc.remap.pmWithout, null); assert.equal(r.fc.remap.employees, 1);
  assert.equal(redactFull(fullFixture(), P.office_editor).fc.remap.pmWithout, 4);
});

check('the run\'s checks and problems: a bill\'s figures stay, anything said as pay goes', () => {
  const r: any = redactResult({ checks: [{ label: 'Contractors', note: 'Fingercheck pays 812.40 more than the punches', expected: 1, billed: 1, ok: true },
    { label: 'Bills against invoices', note: 'ELM $40.00 reaches no invoice', expected: 1, billed: 1, ok: true }],
    problems: ['2 properties are on a bill but on no invoice, worth $80.00: ELM $40.00', 'Ana at base 24 is not on any property'] }, P.back_charges);
  assert.ok(!r.checks[0].note.includes('812')); assert.equal(r.checks[1].note, 'ELM $40.00 reaches no invoice');
  assert.equal(r.problems[0], '2 properties are on a bill but on no invoice, worth $80.00: ELM $40.00');
  assert.ok(!r.problems[1].includes('24'));
});

check('on-call marked at the register against the checks: one person’s pay, said without it', () => {
  const c = { label: 'On-call marked at the register, against the processed checks',
    note: 'Doe, Jo: marked $292.53 on-call at the register, the checks pay $195.00 on-call', expected: 292.53, billed: 195, difference: -97.53, ok: false };
  const r: any = redactResult({ checks: [c], problems: [] }, P.back_charges);
  assert.ok(!/292|195/.test(JSON.stringify(r.checks[0])), JSON.stringify(r.checks[0]));
  assert.equal(r.checks[0].ok, false);
  assert.equal((redactResult({ checks: [c], problems: [] }, P.administrator) as any).checks[0].billed, 195);
});

check('the change log: payroll rows lose the rate columns and every amount for anyone without them', () => {
  const rows = () => [
    { table_name: 'payroll_employees', detail: [{ field: 'hourly_rate', old: '24', new: '25' }, { field: 'full_name', old: 'Ana', new: 'Ana R' }] },
    { table_name: 'payroll_rates', detail: [{ field: 'value', old: '0.09', new: '0.1' }] },
    { table_name: 'payroll_wc_types', detail: [{ field: null, old: '{"code":"A","rate_per_100":3.1}', new: null }] },
    { table_name: 'payroll_run_adjustments', detail: [{ field: 'value', old: null, new: '{"set":{"rate":26}}' }] },
    { table_name: 'payroll_runs', detail: [{ field: 'note', old: null, new: 'paid Ana $40 by hand' }] },
    { table_name: 'policies', detail: [{ field: 'premium', old: '1200.00', new: '1300.00' }] },
  ];
  const out: any[] = rows().map((r) => redactChangeRow(r, P.back_charges));
  assert.equal(out[0].detail[0].old, HIDDEN); assert.equal(out[0].detail[0].new, HIDDEN); assert.equal(out[0].detail[1].new, 'Ana R');
  assert.equal(out[1].detail[0].new, HIDDEN);
  assert.ok(!out[2].detail[0].old.includes('3.1') && out[2].detail[0].old.includes('"code":"A"'), out[2].detail[0].old);
  assert.equal(out[3].detail[0].new, HIDDEN);
  assert.ok(!out[4].detail[0].new.includes('40'));
  assert.deepEqual(out[5], rows()[5], 'an insurance row is not payroll');
  assert.ok(seesChangeLogPay(P.office_editor) && !seesChangeLogPay(P.back_charges));
  assert.deepEqual(rows().map((r) => redactChangeRow(r, P.office_editor)), rows());
});

check('a contractor\'s gas punch is gas money in its rate', () => {
  assert.ok(isGasRow({ item: ' Gas ' })); assert.ok(!isGasRow({ item: 'RG1' }));
  assert.equal(maskPay('Jane Doe 45.00'), `Jane Doe ${HIDDEN}`);
});

/* ------------------------------------------- third leak review (Nov 2026) */

check('typed text in the guide: skip notes, override reasons, the approver\'s question, the close-out summary', () => {
  const guide = () => ({ steps: [
    { key: 'tovi', statusText: 'Needs you', did: [], gate: { ok: false, reasons: [] },
      todo: [{ key: 'weekly_time_card', text: 'Download', note: 'Jane gross 812.40', done: true }],
      override: null, data: { link: { note: 'Why is Jane at $1,240.00?', answer: 'question' } } },
    { key: 'entry', statusText: 'Done (overridden: Rowan $350 cash, Jane 812.40)', did: [], todo: [], gate: { ok: false, reasons: [] },
      groups: [{ key: 'fingercheck', items: [{ key: 'pm:Ana', text: 'Ana still shows CT Office', done: true, note: 'paid her $40 by hand' }] }],
      override: { reason: 'Rowan $350 cash, Jane 812.40', by: 'Kim', at: 'z' }, data: {} },
    { key: 'close', statusText: 'Needs you', did: [], todo: [], gate: { ok: false, reasons: [] },
      data: { summary: { figures: { total: 1, charged: 1, remainder: 0 }, tovi: { at: 'z', note: 'ok but Rowan $812.40 is high' },
        overrides: [{ step: 'Tubs', reason: 'Rowan paid $350 cash', by: 'Kim', at: 'z' }], rmIds: [] } } },
  ] });
  const g: any = redactGuide(guide(), P.back_charges);
  const [tovi, entry, close] = g.steps;
  const all = JSON.stringify(g);
  for (const amt of ['812', '1,240', '350', '$40']) assert.ok(!all.includes(amt), `${amt} in ${all}`);
  for (const w of ['Rowan', 'Jane', 'cash', 'high']) assert.ok(!all.includes(w), `${w} in ${all}`);
  // Typed text is hidden whole (owner, Nov 2026).
  assert.equal(tovi.todo[0].note, NOTE_HIDDEN); assert.equal(tovi.data.link.note, NOTE_HIDDEN);
  // The override's reason, in its own field and in the status that repeats it; the rest of the status stays.
  assert.equal(entry.override.reason, NOTE_HIDDEN);
  assert.equal(entry.statusText, `Done (overridden: ${NOTE_HIDDEN})`);
  assert.equal(entry.groups[0].items[0].note, NOTE_HIDDEN);
  assert.equal(close.data.summary.tovi.note, NOTE_HIDDEN); assert.equal(close.data.summary.overrides[0].reason, NOTE_HIDDEN);
  assert.equal(close.data.summary.figures.total, 1);
  // A status with no override sent says its reason all the same (an older stored copy).
  const st: any = redactGuide({ steps: [{ key: 'gl', statusText: 'Done (overridden: Rowan $350 cash)', did: [], todo: [], data: null }] }, P.back_charges);
  assert.equal(st.steps[0].statusText, `Done (overridden: ${NOTE_HIDDEN})`);
  assert.deepEqual(redactGuide(guide(), P.office_editor).steps, guide().steps);
});

check('typed text says amounts in more ways than the portal does', () => {
  assert.equal(maskPay('Jane Doe: 40 contractor hours at 25 an hour'), `Jane Doe: 40 contractor hours at ${HIDDEN} an hour`);
  assert.equal(maskPay('Jane Doe rate is 25 not 22'), `Jane Doe rate is ${HIDDEN} not ${HIDDEN}`);
  assert.equal(maskPay('Commission 950 for A1'), `Commission ${HIDDEN} for A1`);
  assert.equal(maskPay('Jane Doe — 2,400 this week'), `Jane Doe — ${HIDDEN} this week`);
  assert.equal(maskPay('employer tax: 1,234'), `employer tax: ${HIDDEN}`);
  assert.equal(maskPay('25 dollars'), `${HIDDEN} dollars`);
  // Hours, days, counts and dates stay.
  for (const t of ['gas for 3 days', 'paid on 11/15', '2 tubs paid', '1,200 units', 'check 1042 paid 45.5 hours']) assert.equal(maskPay(t), t);
});

check('rate notes, setup notes and reasons are hidden whole for anyone without every pay figure', () => {
  const rows = [{ id: 1, value: null, note: 'Was $25 until March' }, { id: 2, note: 'twenty-five an hour from March' }, { id: 3, note: null }];
  const m: any[] = hideTypedRows(rows, P.back_charges);
  assert.equal(m[0].note, NOTE_HIDDEN); assert.deepEqual(m[0].__masked, ['note']);
  // A note with no figure in it is hidden too: typed text can say pay in words.
  assert.equal(m[1].note, NOTE_HIDDEN); assert.deepEqual(m[2], rows[2]);
  const why: any[] = hideTypedRows([{ offhours_reason: 'paid 40.00 extra for the early shift', cts_reason: 'flat $50 agreed' }], P.back_charges,
    ['offhours_reason', 'cts_reason']);
  assert.deepEqual([why[0].offhours_reason, why[0].cts_reason], [NOTE_HIDDEN, NOTE_HIDDEN]);
  // The marker comes back from a form as hidden text, so the stored note is kept.
  assert.ok(isHiddenText(NOTE_HIDDEN) && isHiddenText(HIDDEN) && !isHiddenText('Note hidden by me'));
  assert.deepEqual(hideTypedRows(rows, P.office_editor), rows);
});

check('a commission row\'s note is hidden whole; the correction it is kept with is not changed', () => {
  const a = [{ kind: 'note', key: 'A1|MI', value: 'paid $950 by check' }, { kind: 'note', key: 'A2|MI', value: 'k' }];
  const r: any[] = redactAdjustments(a, P.back_charges);
  assert.equal(r[0].value, NOTE_HIDDEN); assert.equal(r[1].value, NOTE_HIDDEN);
  assert.equal(r[0].key, 'A1|MI');
  assert.deepEqual(redactAdjustments(a, P.office_editor), a);
  // The note on hours at Nova's office is typed: it goes, and who pays stays.
  const office = [{ kind: 'office_unit', key: 'k', value: JSON.stringify({ billAs: 'B1', note: 'owes him $40', by: 'u' }) }];
  assert.deepEqual(JSON.parse(redactAdjustments(office, P.back_charges)[0].value), { billAs: 'B1', note: NOTE_HIDDEN });
});

check('the Tubs page: his notes, the request, why a job was left out and the amount read from his note', () => {
  const view = () => ({ ...tubsView(), cards: [{ key: 'k', jobs: [{ orderId: 9, price: { pay: 350, bill: 500 }, flags: [],
    statusText: 'Left out of the 11/1 run: paid $350 cash', description: 'Tub reglaze, quoted $500',
    notes: [{ text: 'Listo, son 350$', english: 'Done, it is $350', by: 'Rowan' }], ai: [],
    parsed: { amount: 350, amounts: [350], amountFrom: 'Listo, son 350$', scopeFrom: null },
    decision: { decision: 'exclude', note: 'paid $350 cash', by: 'Kim' } }] }], done: [] });
  // Even someone who sees his pay but not every pay figure gets the typed words masked.
  const some = { ...P.office_editor, [F.deductions]: 'none' };
  for (const perms of [P.back_charges, some]) {
    const j = (redactTubs(view(), perms) as any).cards[0].jobs[0];
    const said = JSON.stringify([j.statusText, j.description, j.notes, j.decision, j.parsed.amountFrom]);
    assert.ok(!said.includes('350') && !said.includes('$500'), said);
  }
  assert.equal((redactTubs(view(), P.back_charges) as any).cards[0].jobs[0].parsed.amounts, null);
  assert.deepEqual((redactTubs(view(), some) as any).cards[0].jobs[0].parsed.amounts, [350]);
  assert.deepEqual(redactTubs(view(), P.office_editor), view());
});

check('the gas to-do at Payroll Entry says neither eligibility nor 1099 to someone who may not be told', () => {
  const x = exFixture();
  x.rules[0].table.rows.push({ key: 'gas:2', flagged: true, result: '1099 with gas: a 1099 gets gas only where it is agreed for them by name',
    cells: ['Rufus', '1099', 'No (1099)', '1 h / $12.00', '1'] } as any);
  const stripped: any = stripExceptions(x, P.back_charges);
  const texts = stripped.rules[0].table.rows.map(gasEntryTodo);
  assert.deepEqual(texts, ['Check the gas for Jose: see the time-card flag.', 'Check the gas for Rufus: see the time-card flag.']);
  // Whoever may be told keeps the reason, a 1099's too.
  const full: any = stripExceptions(exFixture(), P.office_editor);
  assert.equal(gasEntryTodo(full.rules[0].table.rows[0]), 'Remove the gas for Jose (2 h / $24.00): marked not to get gas.');
  assert.ok(gasEntryTodo(x.rules[0].table.rows[1]).endsWith('1099 employees never get gas.'));
  // A stored guide that still says why is said neutrally too.
  const g: any = redactGuide({ steps: [{ key: 'entry', did: [], todo: [], data: {}, groups: [{ key: 'fingercheck', items: [
    { key: 'gas:Jose', text: 'Remove the gas for Jose (Hidden): marked not to get gas.', pay: ['gas'] }] }] }] }, P.back_charges);
  assert.equal(g.steps[0].groups[0].items[0].text, 'Check the gas for Jose: see the time-card flag.');
});

check('the ledger step: the direct deposits, the tax service and each account\'s figures go; that one differs stays', () => {
  const gl = () => ({ steps: [{ key: 'gl', did: [], todo: [], data: { checkedAt: 'z',
    ach: { journalId: 1, ok: false, why: 'x', note: null, deposits: 812.4, taxes: 210.5 },
    diffs: [{ account: 5000, accountName: '5000 Wages', expected: 812.4, actual: 0, diff: -812.4 }],
    fileCheck: { ok: false, lines: 3, references: 1, unknown: [], diffs: [{ account: 5000, accountName: '5000 Wages', file: 812.4, rm: 0 }] } } }] });
  const d: any = redactGuide(gl(), P.back_charges).steps[0].data;
  assert.equal(d.ach.deposits, null); assert.equal(d.ach.taxes, null); assert.equal(d.ach.journalId, 1);
  assert.deepEqual([d.diffs[0].expected, d.diffs[0].actual, d.diffs[0].diff, d.diffs[0].accountName], [null, null, null, '5000 Wages']);
  assert.deepEqual([d.fileCheck.diffs[0].file, d.fileCheck.diffs[0].rm, d.fileCheck.ok], [null, null, false]);
  // Net pay alone hides the deposits; employer tax alone the tax service.
  const noNet: any = redactGuide(gl(), { ...P.office_editor, [F.net]: 'none' }).steps[0].data.ach;
  assert.deepEqual([noNet.deposits, noNet.taxes], [null, 210.5]);
  const noTax: any = redactGuide(gl(), { ...P.office_editor, [F.erTax]: 'none' }).steps[0].data.ach;
  assert.deepEqual([noTax.deposits, noTax.taxes], [812.4, null]);
  assert.deepEqual(redactGuide(gl(), P.office_editor).steps, gl().steps);
});

check('the work state goes with the SUI code', () => {
  const rows = [{ employee_id: '1', state: 'CT', sui_code: 'CT-SUI', check_date: '2026-11-07' }];
  const noSui = { ...P.office_editor, [F.sui]: 'none' };
  const s: any[] = stripWorkStates(rows, noSui);
  assert.equal(s[0].state, null); assert.equal(s[0].sui_code, null); assert.ok(s[0].__hidden.includes('state'));
  assert.equal(s[0].check_date, '2026-11-07');
  assert.deepEqual(stripWorkStates(rows, P.office_editor), rows);
});

check('stored run states made by an older release are never shown', () => {
  assert.ok(madeByThisCode(`c${CODE}|12|2026-11-15`));
  assert.ok(!madeByThisCode(`c${CODE - 1}|12|2026-11-15`) && !madeByThisCode(`c${CODE}0|1|x`) && !madeByThisCode(null));
});

check('insights: a problem line\'s group is not keyed on the sentence that names the person', () => {
  const line = (employee: string, problem: string | null, total: number) => ({ employee, code: '4B', rmUnit: '4B', shortName: 'ELM', location: 'NS',
    hours: 1, regular: 1, overtime: 0, regularPay: total, overtimePay: 0, gas: 0, load: 0, total, problem });
  const slices = [{ id: 'r', runType: 'regular', label: 'Nov', startsOn: '2026-11-01', endsOn: '2026-11-14',
    result: { bills, review: [], managerSlices: [], lines: [line('Joel', 'Javier Moran has no rate on file', 100),
      line('Alma', 'Alma Reyes is on a closed property', 50), line('Leah', null, 30)] }, inputs: { department: [], property_manager: [] } }];
  const noPerson = { ...P.read_only, [F.costByPerson]: 'none' };
  const out: any[] = (redactInsightSlices(slices, noPerson) as any)[0].result.lines;
  assert.ok(!JSON.stringify(out).includes('Jose') && !JSON.stringify(out).includes('Ana'), JSON.stringify(out));
  const withProblem = out.filter((l) => l.problem);
  assert.equal(withProblem.length, 1); assert.equal(withProblem[0].total, 150); assert.equal(withProblem[0].problem, INSIGHT_PROBLEM);
  assert.equal(out.find((l) => !l.problem).total, 30);
});

check('a MyCTSavings wrong-rate to-do needs gross as well as the deductions', () => {
  const pay = entryPayOf({ reveals: ['deductions', 'gross'] });
  assert.deepEqual(pay.sort(), ['deductions', 'gross']);
  assert.deepEqual(entryPayOf(null), ['deductions']);
  const dedNoGross = { ...P.back_charges, [F.deductions]: 'view' };
  const g: any = redactGuide({ steps: [{ key: 'entry', did: [], todo: [], data: {}, groups: [{ key: 'fingercheck', items: [
    { key: 'cts_wrong_amount:1', pay, text: 'MyCTSavings deduction — Ana: deducted 40.00, 5% of gross 812.40 is 40.62' }] }] }] }, dedNoGross);
  assert.ok(!g.steps[0].groups[0].items[0].text.includes('812'), g.steps[0].groups[0].items[0].text);
});

check('leaving a row out needs Edit on every pay column of the row, and on gas for a gas punch', () => {
  assert.deepEqual(dropFields('contractor', { item: 'RG1' }).sort(), ['contractor', 'rates']);
  assert.deepEqual(dropFields('contractor', { item: 'Gas' }).sort(), ['contractor', 'gas', 'rates']);
  assert.ok(dropFields('contractor', null).includes('gas'), 'a row that cannot be found is treated as gas');
  assert.deepEqual(dropFields('property_manager', {}).sort(), ['erTax', 'gross', 'net']);
  assert.deepEqual(dropFields('department', {}), []);
});

check('the guide for someone without the time-card review keeps where it stands, not what it says', () => {
  const g = { steps: [
    { key: 'review', statusText: 'Needs you: 3 open, 1 employees not confirmed', status: 'needs_you', did: [{ text: 'Sent 3 to x@y' }],
      todo: [{ key: 'rc:1', text: 'The reviewer: Jose needs change — “wrong dept”' }], cta: { label: 'Open', href: '/x' },
      details: [{ label: 'The time-card review', href: '/x' }], gate: { ok: false, reasons: ['3 exceptions not done'] }, data: { open: 3 } },
    { key: 'entry', statusText: 'Needs you', did: [], todo: [], data: {}, groups: [{ key: 'fingercheck', left: 3, items: [
      { key: 'gas:Jose', text: 'Check the gas for Jose', tick: true }, { key: 'pm:Ana', text: 'Ana still shows CT Office', tick: true, done: true },
      { key: 'hand:1', text: 'Last run: flat pay for Leah', tick: true }] }] },
  ], history: [{ step: 'review', text: 'Fixed: Jose (Gas)' }, { step: 'tubs', text: 'Included order 9' }] };
  const o: any = guideWithoutReview(g);
  const review = o.steps[0];
  assert.equal(review.status, 'needs_you'); assert.ok(review.statusText.startsWith('Needs you:'));
  assert.ok(!JSON.stringify(review).includes('Jose') && !JSON.stringify(review).includes('3 open'));
  const items = o.steps[1].groups[0].items;
  assert.deepEqual(items.map((i: any) => i.key), ['hand:1', 'from_review']);
  assert.ok(items[1].text.startsWith('2 to-dos') && items[1].text.includes('(1 not done)'));
  assert.deepEqual(o.history.map((h: any) => h.step), ['tubs']);
});

check('a claim\'s policy: its details only for someone who may see Policies', () => {
  const claim = { id: 'c', policies: { id: 'p', policy_number: 'GL-1', effective_date: '2026-01-01', policy_types: { code: 'GL' }, carriers: { name: 'X' } } };
  const noPol = { ...P.insurance_data_entry, 'insurance.policies': 'none', 'insurance.claims': 'view' };
  assert.deepEqual((stripClaimPolicy(claim, noPol) as any).policies, { policy_number: 'GL-1', hidden: true });
  assert.deepEqual(stripClaimPolicy(claim, P.administrator), claim);
});

check('rows a file had that the run did not read lose their numbers for anyone without the pay', () => {
  const inputs = [{ source: 'contractor', rows: [], excluded: [{ sourceRow: 4, reason: 'No employee on the row', cells: ['', '', '4B', '8', '25', '200.00', 'paid $200'] }] },
    { source: 'department', rows: [], excluded: [{ sourceRow: 2, reason: 'Total', cells: ['Total', '9000.00'] }] }];
  const r: any[] = redactInputs(inputs, P.back_charges);
  assert.deepEqual(r[0].excluded[0].cells, ['', '', '4B', HIDDEN, HIDDEN, HIDDEN, `paid ${HIDDEN}`]);
  assert.deepEqual(r[1].excluded, inputs[1].excluded);
  assert.deepEqual(redactInputs(inputs, P.office_editor)[0].excluded, inputs[0].excluded);
});

check('the approval email is shown only to someone who sees all pay', () => {
  const g = () => ({ steps: [{ key: 'tovi', did: [], todo: [], data: { email: 'Hello,\nTotal payroll: $20,000.00', exact: true } }] });
  const d: any = redactGuide(g(), P.back_charges).steps[0].data;
  assert.equal(d.email, null); assert.equal(d.emailHidden, true);
  assert.equal(redactGuide(g(), P.office_editor).steps[0].data.email, g().steps[0].data.email);
  assert.equal(emailTextFor('Total payroll: $20,000.00', P.back_charges), APPROVAL_EMAIL_HIDDEN);
  assert.equal(emailTextFor('Total payroll: $20,000.00', P.office_editor), 'Total payroll: $20,000.00');
});

check('a commission row\'s note: masked on the way out, and a correction still applies to its row', () => {
  const secret = 'test-secret';
  const forView = [{ source: 'commission', rows: [
    { sourceRow: 2, employee: 'Leah', jobCode: 'ELM4B', code1: 'MI', amount: 300, note: 'paid $950 by check' },
    { sourceRow: 3, employee: 'Ana', jobCode: 'ELM5C', code1: 'MI', amount: 200, note: 'k' }] }];
  const sent: any[] = redactInputs(withRowIds(forView, secret), P.back_charges);
  const row = sent[0].rows[0];
  // The masked note is all that reaches the page; the id says nothing of the row.
  assert.ok(!JSON.stringify(sent).includes('950'), JSON.stringify(sent));
  assert.equal(row.note, NOTE_HIDDEN);
  assert.equal(row.__id, rowId(forView[0].rows[0], secret)); assert.ok(!row.__hidden?.includes('__id'));
  assert.ok(!/950|Leah|ELM4B/.test(row.__id));
  // The person changes the job code; the server records what the row read from its own copy.
  const built: any = rowEditValue(rowAt(forView[0].rows, 0), row.__id, { jobCode: 'ELM4C' }, secret);
  const e = readRowEdit(built.value);
  assert.ok(editApplies(forView[0].rows[0], e.was), 'the correction applies to the real row');
  // Editing the note itself: recorded against the real note, so it applies too.
  const note: any = rowEditValue(rowAt(forView[0].rows, 0), row.__id, { note: 'k' }, secret);
  assert.equal(readRowEdit(note.value).was!.note, 'paid $950 by check');
  assert.ok(editApplies(forView[0].rows[0], readRowEdit(note.value).was));
  // The kept correction reaches the page masked, and the page still reads it as in force.
  const adj: any[] = redactAdjustments([{ kind: 'row_edit', key: 'commission|0', value: note.value }], P.back_charges);
  assert.ok(!adj[0].value.includes('950'));
  assert.ok(editApplies(row, readRowEdit(adj[0].value).was), 'in force on the page as well');
  // A page showing rows that have since moved is refused rather than writing against the wrong row.
  assert.ok('error' in rowEditValue(rowAt(forView[0].rows, 1), row.__id, { jobCode: 'X' }, secret));
  // Someone who sees all pay gets the note as written.
  assert.equal(redactInputs(withRowIds(forView, secret), P.office_editor)[0].rows[0].note, 'paid $950 by check');
});

/* ------------------------------------------- fourth leak review (Nov 2026) */

check('hideTyped: anything a person typed is hidden whole for anyone without every pay figure', () => {
  for (const t of ['give him 350', 'twenty-five an hour', '52k', 'ok', 'k']) assert.equal(hideTyped(t, P.back_charges), NOTE_HIDDEN, t);
  assert.equal(hideTyped('', P.back_charges), null); assert.equal(hideTyped('  ', P.back_charges), null);
  assert.equal(hideTyped(null, P.back_charges), null);
  assert.equal(hideTyped('give him 350', P.office_editor), 'give him 350');
  // One pay field short of all is enough to hide it.
  assert.equal(hideTyped('give him 350', { ...P.office_editor, [F.deductions]: 'none' }), NOTE_HIDDEN);
  assert.equal(plainHidden(`a ${HIDDEN} and ${NOTE_HIDDEN}`), 'a Hidden and Note hidden');
});

check('P0: the commission review carries the row\'s note, hidden whole whatever else is held', () => {
  const result = { review: [{ unit: 'A1', type: 'Lease', paid: 950, charge: 500, note: 'paid 950 by check, rent 1500', verify: null },
    { unit: 'A2', type: 'Lease', paid: 100, charge: null, note: 'Paid by check from 1491; never back-billed', verify: null },
    { unit: 'A3', type: 'Lease', paid: 100, charge: 45, note: null, verify: null }], bills: [], lines: [], checks: [], problems: [] };
  const allButGross = { ...P.office_editor, [F.gross]: 'none' };
  for (const perms of [P.back_charges, allButGross]) {
    const r: any = redactResult(result, perms);
    assert.equal(r.review[0].note, NOTE_HIDDEN, JSON.stringify(r.review[0]));
    assert.ok(!JSON.stringify(r.review).includes('950 by') && !JSON.stringify(r.review).includes('1500'));
    // What the portal itself writes on a never-billed row stays; no note stays none.
    assert.equal(r.review[1].note, 'Paid by check from 1491; never back-billed'); assert.equal(r.review[2].note, null);
    assert.equal(r.review[0].charge, 500);
  }
  // Commissions held: what was paid stays, the note still goes.
  assert.equal((redactResult(result, allButGross) as any).review[0].paid, 950);
  assert.deepEqual(redactResult(result, P.office_editor).review, result.review);
  // And on Insights, where the same rows travel.
  const slices = [{ id: 'r', result: { lines: [], review: result.review, managerSlices: [] }, inputs: { property_manager: [] } }];
  assert.equal((redactInsightSlices(slices, P.back_charges) as any)[0].result.review[0].note, NOTE_HIDDEN);
  // Through redactFull, as the run page and the packet get it.
  const full: any = redactFull({ ...fullFixture(), result: { ...fullFixture().result, review: result.review } }, P.back_charges);
  assert.equal(full.result.review[0].note, NOTE_HIDDEN);
});

check('P1: the time-card review\'s left-out list hides why each person is left out', () => {
  const x: any = { ...exFixture(), excluded: [{ id: '1', name: 'Jose', reason: 'paid 40.00 extra for the early shift', from: '2026-11-01' }] };
  const s: any = stripExceptions(x, P.back_charges);
  assert.deepEqual(s.excluded, [{ id: '1', name: 'Jose', reason: NOTE_HIDDEN, from: '2026-11-01' }]);
  assert.deepEqual(stripExceptions(x, P.office_editor).excluded, x.excluded);
  // The confirmations' gas Yes/No and what the reviewer saw are not sent to anyone without gas eligibility.
  const noGas: any = stripExceptions(exFixture(), P.back_charges);
  assert.equal(noGas.confirmRows[0].gas, null); assert.ok(!('seen' in noGas.confirmRows[0]));
});

check('the reviewer sees only the notes she wrote; an office note on the same flag is Note hidden', () => {
  const x: any = exFixture();
  const mp = x.rules.find((r: any) => r.key === 'missing_punch');
  // An office user's answer on her flag can say pay; its author comes from the stored row.
  mp.flags.push({ key: 'mp:2', who: 'Ana', date: '2026-11-07', detail: 'No punch in', state: 'not_error',
    note: 'Not an error: rate should be 25', noteBy: 'u-office', by: 'Kim', at: 'z' });
  x.confirmRows[0].note = 'gas is wrong, he gets 40'; x.confirmRows[0].answer = 'needs_change'; x.confirmRows[0].noteBy = 'u-reviewer';
  const v: any = reviewerView(x, REVIEWER);
  const notes = v.rules.find((r: any) => r.key === 'missing_punch').flags.map((f: any) => f.note);
  assert.deepEqual(notes, ['asked', NOTE_HIDDEN]);
  assert.equal(v.confirmRows[0].note, 'gas is wrong, he gets 40');
  assert.ok(!JSON.stringify(v).includes('noteBy') && !JSON.stringify(v).includes('rate should'));
  // A note with no stored author is nobody's own: hidden.
  const anon: any = exFixture(); delete anon.rules.find((r: any) => r.key === 'missing_punch').flags[0].noteBy;
  assert.equal(reviewerView(anon, REVIEWER).rules.find((r: any) => r.key === 'missing_punch').flags[0].note, NOTE_HIDDEN);
  // An office viewer without all pay: their own only; with all pay: everyone's.
  const office: any = reviewerViewFor(reviewerView(x, { id: 'u-office', perms: P.back_charges }), P.back_charges);
  assert.deepEqual(office.rules.find((r: any) => r.key === 'missing_punch').flags.map((f: any) => f.note), [NOTE_HIDDEN, 'Not an error: rate should be 25']);
  assert.equal(office.confirmRows[0].note, NOTE_HIDDEN);
  const admin: any = reviewerView(x, { id: 'u-admin', perms: P.administrator });
  assert.deepEqual(admin.rules.find((r: any) => r.key === 'missing_punch').flags.map((f: any) => f.note), ['asked', 'Not an error: rate should be 25']);
  assert.ok(seesReviewNotes(P.office_editor) && !seesReviewNotes(P.time_card_reviewer) && !seesReviewNotes(P.back_charges));
});

check('the guide: lines quoting a typed note, the needs-change to-do, and the history say Note hidden', () => {
  const g = () => ({ steps: [
    { key: 'review', statusText: 'Needs you', gate: { ok: false, reasons: [] }, did: [], data: {},
      todo: [{ key: 'rc:1', text: 'The reviewer: Jose needs change — “he gets 40 gas”', typed: ['he gets 40 gas'] }] },
    { key: 'tovi', statusText: 'Needs you', gate: { ok: false, reasons: [] }, data: {},
      did: [{ text: 'He sent a question back: “why is Jane so high this week”', typed: ['why is Jane so high this week'] },
        { text: 'The approver approved: “fine, but Rowan gets the bonus”', typed: ['fine, but Rowan gets the bonus'] }],
      todo: [{ key: 'tovi_question', text: 'The approver asked about this payroll: “why is Jane so high this week”. Answer it, then send him the link again.',
        typed: ['why is Jane so high this week'] }] },
    { key: 'pay', statusText: 'Needs you', gate: { ok: false, reasons: [] }, did: [], todo: [],
      data: { bills: [{ rmId: 7, manual: { note: 'paid by the approver, check 1042' } }] } },
  ], history: [
    { step: 'entry', text: 'Skipped at Payroll Entry: gas:Jose — he gets it as cash' },
    { step: 'tovi', text: 'The approver approved: “ok but the bonus”' },
    { step: 'tovi', text: 'The approver sent a question back from his link: “why is Jane so high”' },
    { step: 'entry', text: 'Passed “entry” without its check: Rowan cash this week' },
    { step: 'pay', text: 'Marked Bill #7: paid' },
    { step: 'pay', text: 'Marked Bill #7 paid: the approver paid it by check' },
    { step: 'entry', text: 'MyCTSavings set to not required for Doe, Jane: agreed with her, flat later' },
    { step: 'review', text: 'Left Doe, Jane out of the early/late punch check from 2026-11-01: early shift for extra' },
    { step: 'tubs', text: 'Left out: tub 30-C6 (order 123). he says 350 is owed' },
    { step: 'tubs', text: 'Marked paid outside the portal, already billed by hand: 30-C6 (order 123), 4B (order 124). The approver paid cash' },
    { step: 'review', text: 'Fixed: Gas — Jose — “gave him 40 back”' },
    { step: 'review', text: 'Bulk action: Correct: 3 employees — “all fine” (reason: they get gas pay)' },
    { step: 'review', text: 'Sent 3 exceptions to x@y.com' },
  ] });
  const r: any = redactGuide(g(), P.back_charges);
  const all = JSON.stringify(r);
  for (const w of ['40 gas', 'so high', 'bonus', 'cash', 'check 1042', 'flat later', 'extra', 'is owed', 'gave him', 'all fine', 'gas pay', 'by check'])
    assert.ok(!all.includes(w), `${w} in ${all}`);
  assert.ok(!all.includes('"typed"'), 'the typed words themselves never leave');
  assert.equal(r.steps[0].todo[0].text, `The reviewer: Jose needs change — “${NOTE_HIDDEN}”`);
  assert.equal(r.steps[1].did[0].text, `He sent a question back: “${NOTE_HIDDEN}”`);
  assert.equal(r.steps[2].data.bills[0].manual.note, NOTE_HIDDEN);
  const h = r.history.map((x: any) => x.text);
  /* Each entry holding typed words is said whole in fixed words (eleventh review), not cut. */
  assert.equal(h[0], `Skipped a Payroll Entry to-do (${NOTE_HIDDEN})`);
  assert.equal(h[1], `The approver approved the payroll (${NOTE_HIDDEN})`);
  assert.equal(h[2], `The approver sent a question back from his link (${NOTE_HIDDEN})`);
  assert.equal(h[3], `Passed a step without its check (${NOTE_HIDDEN})`);
  assert.equal(h[4], 'Marked Bill #7: paid');
  assert.equal(h[5], `Marked Bill #7 paid (${NOTE_HIDDEN})`);
  assert.equal(h[6], `MyCTSavings set to not required for someone (${NOTE_HIDDEN})`);
  assert.equal(h[7], `Left someone out of the early/late punch check (${NOTE_HIDDEN})`);
  assert.equal(h[8], `Left a tub out of this run (${NOTE_HIDDEN})`);
  assert.equal(h[9], `Marked tubs paid outside the portal, already billed by hand (${NOTE_HIDDEN})`);
  assert.equal(h[10], `Marked fixed (${NOTE_HIDDEN})`);
  assert.equal(h[11], `Answered a confirmation row: Correct (${NOTE_HIDDEN})`);
  assert.equal(h[12], 'Sent 3 exceptions to x@y.com');
  // Every line the actions write that quotes a note is one the history knows (the same wording).
  assert.equal(hideTypedInHistory(markHistoryText('Not an error', [{ rule: 'gas', who: 'Jose' }], 'he is owed 40', (x) => x), P.back_charges),
    `Not an error: gas — Jose — “${NOTE_HIDDEN}”`);
  // Someone who sees all pay: the words as typed, and no `typed` sent either.
  const full: any = redactGuide(g(), P.office_editor);
  assert.equal(full.steps[1].did[0].text, 'He sent a question back: “why is Jane so high this week”');
  assert.ok(!JSON.stringify(full.steps).includes('"typed"'));
  assert.deepEqual(full.history, g().history);
  assert.equal(hideTypedIn('a “b c” d', ['b c', 'b'], P.back_charges), `a “${NOTE_HIDDEN}” d`);
});

check('the Tubs page: notes as written and translated, AI notes, the request and why a job was left out are hidden whole', () => {
  const view = () => ({ ...tubsView(), cards: [{ key: 'k', jobs: [{ orderId: 9, price: { pay: 350, bill: 500 }, flags: [],
    statusText: 'Left out of the 11/1 run: The approver paid him separately', description: 'Reglaze the tub',
    descriptionEnglish: 'Reglaze the tub (en)',
    notes: [{ text: 'Listo, trescientos cincuenta', english: 'Done, three hundred fifty', by: 'Rowan' }],
    ai: [{ text: 'Technician says job complete', english: null, by: 'AppWork AI' }],
    parsed: { amount: 350, amounts: [350], amountFrom: 'Listo, trescientos cincuenta', scopeFrom: 'tub only' },
    decision: { decision: 'exclude', note: 'The approver paid him separately', by: 'Kim' } }] }], done: [] });
  const some = { ...P.office_editor, [F.deductions]: 'none' };
  for (const perms of [P.back_charges, some]) {
    const j = (redactTubs(view(), perms) as any).cards[0].jobs[0];
    assert.equal(j.statusText, `Left out of the 11/1 run: ${NOTE_HIDDEN}`);
    assert.deepEqual([j.description, j.descriptionEnglish, j.notes[0].text, j.notes[0].english, j.ai[0].text, j.decision.note,
      j.parsed.amountFrom, j.parsed.scopeFrom], Array(8).fill(NOTE_HIDDEN));
    assert.equal(j.ai[0].english, null);
  }
  assert.deepEqual(redactTubs(view(), P.office_editor), view());
});

check('the change log: a note or reason column is Note hidden before and after; the guide state too', () => {
  const row = { table_name: 'payroll_employee_settings', detail: [
    { field: 'offhours_reason', old: null, new: 'paid extra for the early shift' }, { field: 'cts_reason', old: 'flat', new: 'none' },
    { field: 'bill_as_position', old: 'MAINT', new: 'JAN' }] };
  const r: any = redactChangeRow(row, P.back_charges);
  assert.deepEqual(r.detail.map((d: any) => [d.old, d.new]), [[null, NOTE_HIDDEN], [NOTE_HIDDEN, NOTE_HIDDEN], ['MAINT', 'JAN']]);
  const ins: any = redactChangeRow({ table_name: 'payroll_rates', detail: [{ field: null, old: null,
    new: JSON.stringify({ kind_key: 'fee', note: 'was 15 until March', effective_from: '2026-01-01' }) }] }, P.back_charges);
  assert.ok(!ins.detail[0].new.includes('March') && ins.detail[0].new.includes(NOTE_HIDDEN), ins.detail[0].new);
  const guide: any = redactChangeRow({ table_name: 'payroll_run_guide', detail: [{ field: 'state', old: '{}', new: '{"tovi":{"note":"Jane 812"}}' }] }, P.back_charges);
  assert.equal(guide.detail[0].new, NOTE_HIDDEN);
  assert.ok(isTypedColumn('payroll_rates', 'note') && isTypedColumn('x', 'offhours_reason') && !isTypedColumn('x', 'notes_count'));
  assert.deepEqual(redactChangeRow(row, P.administrator), row);
});

check('P0/P1: the tables holding typed notes are gated for all pay and read through the reader in the app', () => {
  const want: Record<string, string> = { payroll_run_guide: 'payroll.runs', payroll_approvals: 'payroll.runs',
    payroll_review_rows: 'payroll.exceptions', appwork_tub_jobs: 'payroll.tubs', appwork_tub_orders: 'payroll.tubs',
    appwork_translations: 'payroll.tubs' };
  for (const [t, area] of Object.entries(want)) {
    const g: any = (GATED_TABLES as any)[t];
    assert.ok(g, t); assert.equal(g.area, area, t); assert.equal(g.fields, 'allPay', t);
  }
  // The database file gates the same six on sees_all_pay.
  const sql = readFileSync('scripts/sql/2026-11-16-permissions-typed-notes.sql', 'utf8');
  for (const [t, area] of Object.entries(want)) assert.ok(sql.includes(`gate('${t}', $c$(select private.can('${area}', 'view')) and (select private.sees_all_pay())$c$)`), t);
  /* No action or page reads or writes them with the person's own session (`sb`, `u.sb`): each goes
     through the reader (or the service client after its own check). */
  const files = ['lib/payroll-guide-actions.ts', 'lib/payroll-run-actions.ts', 'lib/appwork-tub-actions.ts', 'lib/payroll-approval-actions.ts',
    'lib/payroll-review-actions.ts', 'lib/fingercheck-run-actions.ts', 'lib/payroll-next-run.ts', 'app/payroll/runs/[id]/panels.tsx',
    'app/api/appwork/photo/[orderId]/[uuid]/route.ts', 'lib/rm-post-actions.ts'];
  const own = new RegExp(String.raw`\b(?:u\.)?sb\.from\('(?:${Object.keys(want).join('|')})'\)`);
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const lines = src.split('\n').filter((l) => own.test(l) && !/^\s*(\/\/|\*)/.test(l));
    // ctsavingsMissing's `sb` is the reader's client its one caller passes (setRunStatus).
    assert.deepEqual(lines.filter((l) => !/sb\.from\('payroll_run_guide'\)\.select\('state'\)\.eq\('run_id', runId\)\.maybeSingle\(\),$/.test(l.trim()) || f !== 'lib/payroll-run-actions.ts'), [], f);
    // Nothing hands the guide or the tubs the person's own session either (the tub actions' own
    // loadTubs(sb, …) is their wrapper, which goes through the reader).
    assert.ok(!/changeGuideState\(sb,|loadTubsWith\(sb,/.test(src), f);
    if (f !== 'lib/appwork-tub-actions.ts') assert.ok(!/loadTubs\(sb,/.test(src), f);
  }
  assert.ok(/ctsavingsMissing\(db, runId\)/.test(readFileSync('lib/payroll-run-actions.ts', 'utf8')));
  assert.ok(/loadTubsWith\(await tubDb\(sb\), runId/.test(readFileSync('lib/appwork-tub-actions.ts', 'utf8')));
});

check('P1: taking a file off needs the same Edit on its pay figures as loading it', () => {
  const body = (f: string, fn: string) => {
    const src = readFileSync(f, 'utf8');
    const at = src.indexOf(`export async function ${fn}(`);
    assert.ok(at >= 0, fn);
    const next = src.indexOf('\nexport async function ', at + 10);
    return src.slice(at, next < 0 ? undefined : next);
  };
  const clear = body('lib/payroll-run-actions.ts', 'clearImport');
  assert.ok(/fileEditRefusal\(sb, source\)/.test(clear) && clear.indexOf('fileEditRefusal') < clear.indexOf('.delete()'));
  const reg = body('lib/fingercheck-run-actions.ts', 'clearPreviewRegister');
  assert.ok(/fileEditRefusal\(sb, 'preview_register'\)/.test(reg) && reg.indexOf('fileEditRefusal') < reg.indexOf('.delete()'));
  // Back-charges may edit Pay runs but not the register's figures: refused, as the upload is.
  assert.ok(fieldsSetBy('preview_register').some((f) => !can(P.back_charges, f, 'edit')));
});

check('the guide for someone without the Tubs step keeps where it stands, not what the tubs say', () => {
  const g = { steps: [
    { key: 'tubs', title: 'Rowan’s tubs', status: 'needs_you', statusText: 'Needs you: 2 jobs to decide',
      did: [{ text: 'Read AppWork: 3 jobs of his among 40 orders' }, { text: 'Included 1: $500 to bill', more: '30-C6 (order 9)' }],
      todo: [], cta: { label: 'Go through Rowan’s tubs', href: '/x/tubs' }, details: [],
      gate: { ok: false, reasons: ['2 jobs not decided'] }, data: { totals: { included: 1, bill: 500 }, units: ['30-C6'], tech: 'Rowan Dyer' } },
    { key: 'entry', statusText: 'Needs you', did: [], todo: [], data: {} },
  ], history: [{ step: 'tubs', text: 'Left out: tub 30-C6 (order 9). why' }, { step: 'entry', text: 'Ticked' }] };
  const o: any = guideWithoutTubs(g);
  const t = o.steps[0];
  assert.equal(t.status, 'needs_you'); assert.equal(t.statusText, 'Needs you: the tubs and unit paints are not shared with you');
  assert.deepEqual([t.did, t.todo, t.cta, t.data], [[], [], null, null]);
  assert.deepEqual(t.gate, { ok: false, reasons: ['The tubs and unit paints are not decided yet'] });
  assert.ok(!/30-C6|AppWork|500|order 9/.test(JSON.stringify(o)), JSON.stringify(o));
  assert.deepEqual(o.steps[1], g.steps[1]);
  assert.deepEqual(o.history.map((h: any) => h.step), ['entry']);
  // The run page applies it to whoever lacks Tubs, after the review's own.
  const page = readFileSync('app/payroll/runs/[id]/page.tsx', 'utf8');
  assert.ok(/holds\(perms, 'payroll\.tubs', 'view'\)/.test(page) && /guideWithoutTubs\(r\)/.test(page));
});

check('the change log\'s claims rows: the adjuster\'s email and phone are Hidden for anyone without them', () => {
  const row = { table_name: 'claims', detail: [{ field: 'adjuster_email', old: 'a@x.com', new: 'b@x.com' },
    { field: 'adjuster_phone', old: null, new: '555-1234' }, { field: 'status', old: 'open', new: 'closed' },
    { field: null, old: null, new: JSON.stringify({ claim_number: 'C-1', adjuster_email: 'a@x.com', adjuster_phone: '555', adjuster_name: 'Al' }) }] };
  const noBoth = { ...P.administrator, [F.adjusterEmail]: 'none', [F.adjusterPhone]: 'none' };
  const r: any = redactClaimChangeRow(row, noBoth);
  assert.deepEqual(r.detail.slice(0, 3).map((d: any) => [d.old, d.new]), [[HIDDEN, HIDDEN], [null, HIDDEN], ['open', 'closed']]);
  const whole = JSON.parse(r.detail[3].new);
  assert.deepEqual([whole.adjuster_email, whole.adjuster_phone, whole.adjuster_name, whole.claim_number], [HIDDEN, HIDDEN, 'Al', 'C-1']);
  // Each field on its own.
  const noPhone: any = redactClaimChangeRow(row, { ...P.administrator, [F.adjusterPhone]: 'none' });
  assert.deepEqual([noPhone.detail[0].new, noPhone.detail[1].new], ['b@x.com', HIDDEN]);
  assert.deepEqual(redactClaimChangeRow(row, P.administrator), row);
  assert.deepEqual(redactClaimChangeRow({ ...row, table_name: 'policies' }, noBoth).detail, row.detail);
  assert.deepEqual(CLAIM_LOG_TABLES, ['claims', 'claim_communications']);
  // The page: own claims rows only with Claims and both fields; otherwise through the reader, or none.
  const page = readFileSync('app/changelog/page.tsx', 'utf8');
  assert.ok(/tableReader\(sb, 'claims'\)/.test(page) && /!isClaim\(r\) \|\| \(!claimReader\.refused && claimReader\.full\)/.test(page)
    && /redactClaimChangeRow\(r, claimReader\.perms\)/.test(page));
});


/* ------------------------------------------------------- fifth review */

const src = (f: string) => readFileSync(f, 'utf8');
const bodyOf = (f: string, fn: string) => {
  const s = src(f);
  const at = s.indexOf(`export async function ${fn}(`);
  assert.ok(at >= 0, `${f}: ${fn}`);
  const next = s.indexOf('\nexport async function ', at + 10);
  return s.slice(at, next < 0 ? undefined : next);
};

check('P1: an office note the reviewer marks again with the marker stays the office\'s, and hidden from her', () => {
  // The rule: a note kept because the marker came back keeps its author.
  assert.equal(keptNote(NOTE_HIDDEN, 'rate should be 25'), 'rate should be 25');
  assert.equal(keptNoteBy(NOTE_HIDDEN, 'rate should be 25', 'u-office', 'u-reviewer'), 'u-office');
  assert.equal(keptNoteBy('my own words', 'rate should be 25', 'u-office', 'u-reviewer'), 'u-reviewer');
  assert.equal(keptNoteBy(NOTE_HIDDEN, null, 'u-office', 'u-reviewer'), 'u-reviewer');
  assert.equal(keptNote('  typed  ', 'old'), 'typed'); assert.equal(keptNote('', 'old'), null);
  // Her box never starts from the marker; left empty over a hidden note it sends the marker back (keep).
  assert.equal(noteSeed(NOTE_HIDDEN), ''); assert.equal(noteSeed('mine'), 'mine'); assert.equal(noteSeed(null), '');
  assert.equal(noteToSend('', NOTE_HIDDEN), NOTE_HIDDEN); assert.equal(noteToSend('new', NOTE_HIDDEN), 'new');
  assert.equal(noteToSend('', 'mine'), null);
  /* End to end on the view: the office wrote the note; she sees "Note hidden"; she marks it fixed with
     what her box sends; the stored row's author is worked out as markExceptions does; she still sees
     "Note hidden". */
  const officeNote = 'Not an error: his rate is $25 now';
  const withNote = () => { const x: any = exFixture(); const f = x.rules.find((r: any) => r.key === 'missing_punch').flags[0];
    f.note = officeNote; f.noteBy = 'u-office'; return { x, f }; };
  const before = withNote();
  const seen = reviewerView(before.x as any, REVIEWER).rules.find((r: any) => r.key === 'missing_punch').flags[0];
  assert.equal(seen.note, NOTE_HIDDEN);
  const sent = noteToSend(noteSeed(seen.note), seen.note);
  assert.equal(sent, NOTE_HIDDEN);
  const after = withNote();
  after.f.note = keptNote(sent, officeNote);
  after.f.noteBy = keptNoteBy(sent, officeNote, 'u-office', 'u-reviewer');
  const again = reviewerView(after.x as any, REVIEWER).rules.find((r: any) => r.key === 'missing_punch').flags[0];
  assert.equal(again.note, NOTE_HIDDEN);
  assert.ok(!JSON.stringify(reviewerView(after.x as any, REVIEWER)).includes('$25'));
  // The actions write the author that way, and the board never seeds a box with the stored note.
  const mark = bodyOf('lib/payroll-review-actions.ts', 'markExceptions');
  assert.ok(/reviewed_by: noteByFor\(i\)/.test(mark) && /keptNoteBy\(note, priorOf\(i\)\?\.note, priorOf\(i\)\?\.reviewed_by, u\.id\)/.test(mark), 'markExceptions');
  assert.ok(!/reviewed_by: u\.id/.test(mark));
  const ans = bodyOf('lib/payroll-review-actions.ts', 'answerReviewRows');
  assert.ok(/answered_by: keptNoteBy\(/.test(ans) && !/answered_by: u\.id/.test(ans) && !/r\.note \?\? null/.test(ans), 'answerReviewRows');
  assert.ok(!/reviewed_by: u\.id/.test(bodyOf('lib/payroll-review-actions.ts', 'settleNotError')), 'settleNotError keeps her as the author');
  const rex = bodyOf('lib/fingercheck-run-actions.ts', 'reviewException');
  assert.ok(/note: keptNote\(note, prior\?\.note\)/.test(rex) && /reviewed_by: keptNoteBy\(/.test(rex), 'reviewException');
  const board = src('components/payroll/ExceptionsBoard.tsx');
  /* Every note box on the board (the "Not an error…" and the note drawers, office and reviewer alike)
     starts from noteSeed, and none starts from a stored note any other way. */
  assert.ok(!/useState\([a-zA-Z.]*\.note\b/.test(board), 'no box seeded with a stored note');
  assert.ok((board.match(/useState\(noteSeed\(item\.note\)\)/g) ?? []).length >= 2, 'both note boxes start from noteSeed');
  assert.ok(!/value=\{[a-zA-Z.]*\.note\b/.test(board), 'no field shows a stored note as its value');
  assert.ok(/noteToSend\(why, item\.note\)/.test(board) && /noteToSend\(note, item\.note\)/.test(board), 'what a box sends goes through noteToSend');
  assert.ok(!/'fixed', note \|\| null\)\; if \(r\.ok\)/.test(board), 'I fixed it instead sends what the box means');
  // No setup form starts from a stored note either.
  for (const f of readdirSync('app/payroll/setup').filter((x) => x.endsWith('.tsx'))) {
    assert.ok(!/defaultValue=\{[^}]*\.note \?\? ''\}|value=\{[a-zA-Z]+\.note \?\? ''\}/.test(src(`app/payroll/setup/${f}`)), f);
  }
});

const SETUP_NOTE_TABLES: Record<string, string> = {
  payroll_units: 'payroll.setup', payroll_locations: 'payroll.setup', payroll_manager_assignments: 'payroll.setup',
  payroll_invoice_targets: 'payroll.setup', payroll_properties: 'payroll.setup',
  payroll_rates: 'payroll.setup', payroll_ctsavings_roster: 'payroll.people', payroll_employee_settings: 'payroll.people',
};
/** Every .ts/.tsx file under these folders. */
const filesIn = (dirs: string[]): string[] => dirs.flatMap((d) => readdirSync(d).flatMap((n) => {
  const p = `${d}/${n}`;
  return statSync(p).isDirectory() ? filesIn([p]) : /\.tsx?$/.test(n) ? [p] : [];
}));

check('P1: the setup tables are gated for all pay, and no page or action reads them with one\'s own session', () => {
  const sql = src('scripts/sql/2026-11-16-permissions-setup-notes.sql');
  for (const [t, area] of Object.entries(SETUP_NOTE_TABLES)) {
    const g: any = (GATED_TABLES as any)[t];
    assert.ok(g, t); assert.equal(g.area, area, t); assert.equal(g.fields, 'allPay', t);
    assert.ok(sql.includes(`gate('${t}',`) && sql.includes(`private.can('${area}', 'view')) and (select private.sees_all_pay())`), t);
  }
  const names = [...Object.keys(SETUP_NOTE_TABLES), 'v_payroll_properties'].join('|');
  const own = new RegExp(String.raw`\b(?:u\.sb|sb|supabase)\.from\('(?:${names})'\)`);
  const files = filesIn(['app', 'lib', 'components']);
  /* Where `sb` is not the person's own session: the page's `const sb = reader.db`, or a loader whose
     callers all pass the reader's client (loadGuide and loadRunInputs, both from computeRunFull). */
  const readerSb = (f: string) => /const sb = reader\.db;/.test(src(f)) || ['lib/payroll-guide.ts', 'lib/payroll-run-inputs.ts'].includes(f);
  const bad = files.filter((f) => !readerSb(f)).flatMap((f) => src(f).split('\n')
    .filter((l) => own.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(bad, []);
  // computeRunFull, loadGuide and loadRunInputs are handed a reader's client (or the service client), never `sb` straight from the session.
  for (const f of files.filter((x) => x.startsWith('app/'))) {
    assert.ok(!/(?:computeRunFull|loadGuide|loadRunInputs)\((?:await supabaseServer\(\)|supabase)\b/.test(src(f)), f);
  }
  /* A period's typed note is in payroll_period_notes (all pay); nothing reads it with one's own session
     or embeds it in another read, where it would come back for whoever the database lets in. */
  for (const f of files) {
    const s = src(f);
    assert.ok(!/payroll_period_notes\(/.test(s), `${f}: embeds payroll_period_notes`);
    for (const m of s.matchAll(/([\w.]+)\.from\('payroll_period_notes'\)/g)) {
      assert.ok(!/^(?:u\.sb|sb|supabase)$/.test(m[1]), `${f}: ${m[0]}`);
    }
  }
  for (const f of files) {
    const s = src(f);
    for (const m of s.matchAll(/pullFingercheckForRun\((\w+),/g)) {
      assert.ok(m[1] === 'db' || (m[1] === 'sb' && /const sb = supabaseAdmin\(\)/.test(s)), `${f}: pullFingercheckForRun(${m[1]}`);
    }
  }
  // loadReference is never left to read with the person's own session.
  assert.ok(/export async function loadReference\(onDate: string, client: any\)/.test(src('lib/payroll-load.ts')));
  assert.ok(!/loadReference\([^,()]+\)/.test(files.map(src).join('\n')), 'every loadReference call passes its client');
  // The tub rates are read on the all-pay rule, not the rate value alone (the rates table is all pay now).
  assert.ok(!/fieldReader\(sb, 'payroll\.tubs', \[F\.rateValue\]\)/.test(src('lib/appwork-tub-actions.ts') + src('app/payroll/runs/[id]/panels.tsx')));
  // Setup writes go through the reader and are read back.
  const actions = src('lib/payroll-actions.ts');
  assert.ok(!/\bsb\.from\('(?:payroll_units|payroll_locations|payroll_manager_assignments|payroll_invoice_targets|payroll_properties|payroll_period_notes|payroll_rates)'\)/.test(actions));
  // A period's dates are saved with one's own session; its note through the reader, and read back.
  const savePeriod = bodyOf('lib/payroll-actions.ts', 'savePeriod');
  assert.ok(/await writer\(sb, 'payroll_period_notes'\)/.test(savePeriod) && /kept\?\.note !== n\.note/.test(savePeriod));
  assert.ok(!/\.update\(\{[^}]*noteOf/.test(savePeriod), 'the dates update carries no note');
  for (const fn of ['saveUnit', 'deleteUnit', 'setUnitActive', 'saveLocation', 'deleteLocation', 'saveProperty', 'deleteProperty',
    'savePeriod', 'deletePeriod', 'deletePayrollRate', 'savePayrollRate', 'saveManagerAssignment', 'deleteManagerAssignment',
    'saveInvoiceTarget', 'deleteInvoiceTarget', 'setInvoiceTargetActive', 'savePropertySetting', 'setPropertyActive', 'setLocationActive']) {
    assert.ok(/return NOT_TAKEN/.test(bodyOf('lib/payroll-actions.ts', fn)), fn);
  }
  // A run's own note is still hidden whole; its period is dates only and passes as it is.
  const run: any = redactFull({ run: { id: 'r', note: 'Jane paid 812 by hand', payroll_periods: { starts_on: '2026-11-01', ends_on: '2026-11-14' } },
    ref: { locations: [], rates: [], invoiceTargets: [], managerAssignments: [] }, result: {}, estimateResult: null,
    forView: [], adjustments: [], bySource: {}, fc: null } as any, P.back_charges).run;
  assert.deepEqual([run.note, run.payroll_periods], [NOTE_HIDDEN, { starts_on: '2026-11-01', ends_on: '2026-11-14' }]);
});

check('P1b: pay periods are dates only, readable by anyone with a Payroll area but the reviewer\'s; their notes stay with all pay', () => {
  const sql = src('scripts/sql/2026-11-22-payroll-period-dates.sql');
  assert.ok(/alter table public\.payroll_periods drop column note;/.test(sql));
  assert.ok(/create policy payroll_periods_read on public\.payroll_periods for select to authenticated\s+using \(\(select private\.sees_module\('payroll', array\['payroll\.exceptions'\]\)\)\);/.test(sql));
  assert.ok(/create policy payroll_period_notes_read [^;]*private\.can\('payroll\.runs', 'view'\)\) and \(select private\.sees_all_pay\(\)\)\);/.test(sql));
  for (const op of ['insert', 'update', 'delete']) assert.ok(new RegExp(`payroll_period_notes_${op}[^;]*sees_all_pay`).test(sql), op);
  assert.ok(/payroll_period_notes_scope[^;]*as restrictive/.test(sql) && /enable row level security/.test(sql));
  assert.ok(/insert into public\.payroll_period_notes \(id, note\)\s+select id, note from public\.payroll_periods/.test(sql), 'the notes are kept');
  assert.deepEqual((GATED_TABLES as any).payroll_period_notes, { area: 'payroll.runs', fields: 'allPay' });
  assert.equal((GATED_TABLES as any).payroll_periods, undefined, 'the dates need no reader');
  // The reviewer holds nothing on a payroll table: no policy names her, and her area is left out.
  assert.ok(!/reviewer/.test(sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '')));
});

check('P2: a typed note or reason is kept or refused, never saved over with the marker, and the history never quotes it', () => {
  const g = src('lib/payroll-guide-actions.ts');
  assert.ok(/import \{ isHiddenText, keptNote(?:, noteTooLong)? \} from '@\/lib\/permissions\/redact'/.test(g));
  const paid = bodyOf('lib/payroll-guide-actions.ts', 'markBillPaid');
  assert.ok(/paid\$\{kept \? `: \$\{kept\}` : ''\}/.test(paid) && !/note\.trim\(\)/.test(paid), 'markBillPaid');
  assert.ok(!/note\.trim\(\)/.test(bodyOf('lib/payroll-guide-actions.ts', 'tickItem')), 'tickItem');
  assert.ok(!/note\.trim\(\)/.test(bodyOf('lib/payroll-guide-actions.ts', 'approvalReceived')), 'approvalReceived');
  assert.ok(/keptNote\(note, stored\)/.test(bodyOf('lib/payroll-guide-actions.ts', 'continueAfterFirstBill')));
  const cts = bodyOf('lib/payroll-review-actions.ts', 'setCtsRequired');
  assert.ok(/keptNote\(reason, cur\?\.cts_reason\)/.test(cts) && !/reason!\.trim\(\)/.test(cts), 'setCtsRequired');
  const off = bodyOf('lib/payroll-review-actions.ts', 'setOffHoursExclusion');
  assert.ok(/keptNote\(reason, cur\?\.offhours_reason\)/.test(off) && !/reason!\.trim\(\)/.test(off), 'setOffHoursExclusion');
  assert.ok(/isHiddenText\(entry\.note\)/.test(bodyOf('lib/payroll-review-actions.ts', 'addCtSavingsEntry')));
  assert.ok(/isHiddenText\(why\)/.test(bodyOf('lib/appwork-tub-actions.ts', 'leaveOutTub')));
  assert.ok(/isHiddenText\(why\)/.test(bodyOf('lib/appwork-tub-actions.ts', 'billedByHandPaid')));
  /* No payroll action stores a typed note straight from what was sent. */
  for (const f of ['lib/payroll-guide-actions.ts', 'lib/payroll-review-actions.ts', 'lib/fingercheck-run-actions.ts', 'lib/appwork-tub-actions.ts']) {
    assert.ok(!/\b(?:note|reason|cts_reason|offhours_reason): (?:note|reason)\?\.trim\(\) \|\| null/.test(src(f)), f);
  }
});

check('P2: the Close step\'s to-dos for the review and the tubs say the cut-down status, not theirs', () => {
  const g = { steps: [
    { key: 'review', n: 3, title: 'Time-card review', statusText: 'Needs you: Jane rate 25 not an error', did: [], todo: [], gate: { ok: false } },
    { key: 'tubs', n: 4, title: 'Rowan’s tubs', statusText: 'Needs you: 30-C6 $500 to bill', did: [], todo: [], gate: { ok: false },
      override: { reason: 'paid him 300 cash' } },
    { key: 'close', n: 12, title: 'Close', statusText: 'Locked', todo: [
      { key: 'review', tick: false, text: '3. Time-card review: Needs you: Jane rate 25 not an error' },
      { key: 'tubs', tick: false, text: '4. Rowan’s tubs: Needs you: 30-C6 $500 to bill' },
      { key: 'entry', tick: false, text: '5. Payroll Entry: Needs you' }],
      data: { summary: { overrides: [{ step: 'Rowan’s tubs', reason: 'paid him 300 cash' }] } } },
  ] };
  const r: any = guideWithoutReview(g);
  const close = r.steps.find((s: any) => s.key === 'close');
  assert.equal(close.todo[0].text, '3. Time-card review: Needs you: the time-card review is not shared with you');
  assert.equal(close.todo[2].text, '5. Payroll Entry: Needs you');
  const t: any = guideWithoutTubs(g);
  const c2 = t.steps.find((s: any) => s.key === 'close');
  assert.equal(c2.todo[1].text, '4. Rowan’s tubs: Needs you: the tubs and unit paints are not shared with you');
  assert.equal(c2.data.summary.overrides[0].reason, NOTE_HIDDEN);
  const both: any = guideWithoutTubs(guideWithoutReview(g));
  assert.ok(!/Jane|30-C6|\$500|300 cash/.test(JSON.stringify(both.steps.find((s: any) => s.key === 'close'))));
});

check('P2: the compare page\'s contractor pay row is Hidden without contractor pay', () => {
  const page = src('app/payroll/runs/[id]/compare/page.tsx');
  assert.ok(/const seesContractorPay = can\(reader\.perms, 'contractor'\)/.test(page));
  assert.ok(/\{seesContractorPay \? money\(pay\(c\.result\)\) : <Hidden \/>\}/.test(page));
  assert.ok(!can(P.back_charges, 'contractor') || !can(P.time_card_reviewer, 'contractor'));
});


/* ------------------------------------------- fifth review, second pass (probe) */

const probePerms = (key: string, over: Perms = {}) => ({ ...permsOf(key), ...over });

check('probe: a tub billed by hand never quotes the Rent Manager charge, and his note against the rate is fixed words', () => {
  const tubView = () => ({ rates: { pay: { tub: 300 }, bill: { tub: 500 } }, totals: { pay: 300, bill: 500 }, cards: [{ jobs: [{
    price: { pay: 300, bill: 500 }, parsed: { amount: 350, amounts: [350], amountFrom: 'cobro 350', scopeFrom: 'tub' },
    notes: [], ai: [], description: 'tub', statusText: 'Open', decision: null, flags: [
      { key: 'amount_off', text: 'His note says $350; the rate for this is $300.' },
      // As flagsOf builds them: the charge's own words named beside the flag (`quoted`).
      { key: 'billed:2026-01-01', quoted: ['WO 1 tub refinish paid Rowan $300'], text: 'Already billed by hand on 1/1, after he finished ($500: “WO 1 tub refinish paid Rowan $300”). If this is that job, it was paid outside the portal.' },
      { key: 'prior:2025-06-01', quoted: ['paid Rowan 300'], text: 'A tub was billed in this unit on 6/1, before this job ($500: “paid Rowan 300”): a second one within a year.' }] }] }], done: [] });
  for (const p of [probePerms('office_editor', { [F.contractor]: 'none' }), probePerms('office_editor', { [F.gross]: 'none' }), P.back_charges]) {
    const out = JSON.stringify((redactTubs(tubView(), p) as any).cards[0].jobs[0].flags);
    assert.ok(!/Rowan|\$300|\$350|refinish/.test(out), out);
    assert.ok(out.includes('$500') && out.includes(NOTE_HIDDEN), out);
  }
  // Someone with all pay is told exactly what the flags say (less what they quote, which stays on the server).
  const bare = tubView(); bare.cards[0].jobs[0].flags = bare.cards[0].jobs[0].flags.map(({ quoted, ...f }: any) => f) as any;
  assert.deepEqual(redactTubs(tubView(), P.administrator), bare);
  // The history's "Looked past" never quotes the charge either.
  const line = tubIncludedText({ unitNumber: '4B', count: 1, scope: 'tub' as any, tile: false, price: { bill: 500 },
    flags: tubView().cards[0].jobs[0].flags }, 9);
  assert.ok(!/Rowan|\$300|\$350/.test(line) && line.includes('$500'), line);
});

check('probe: a flag\'s to-do is held to its fields — no gas amount without gas pay, and masked without all pay', () => {
  const x = () => ({ rules: [
    { key: 'gas', reveals: ['gas', 'gasEligible'], flags: [{ key: 'a', who: 'Jane', detail: 'Got $40 gas; marked No', plain: 'Got gas, marked No', todo: 'Remove $40 gas' }], quiet: [] },
    { key: 'misc', reveals: [], flags: [{ key: 'b', who: 'Ana', detail: 'Paid $25.00', plain: 'Paid 812.40 extra', todo: 'Take $25.00 off' }], quiet: [] }],
    confirmRows: [], information: [], excluded: [], stillOnClock: [] });
  const noGas = probePerms('office_editor', { [F.gas]: 'none' });
  for (const p of [P.back_charges, noGas]) {
    if (can(p, 'gas')) continue;
    const r: any = stripExceptions(x(), p);
    assert.equal(r.rules[0].flags[0].todo, 'Check the gas for Jane: see the time-card flag.');
  }
  assert.ok(!can(noGas, 'gas'));
  const r: any = stripExceptions(x(), P.back_charges);
  assert.ok(!/\$|25\.00|812/.test(JSON.stringify(r.rules[1].flags[0])), JSON.stringify(r.rules[1].flags[0]));
  assert.deepEqual(stripExceptions(x(), P.administrator).rules, x().rules);
});

check('generatePeriods runs the security-invoker function after the Edit check and reads the periods back', () => {
  const b = bodyOf('lib/payroll-actions.ts', 'generatePeriods');
  // The periods are readable with one's own session now (2026-11-22), so it runs with it.
  assert.ok(/const db = sb;/.test(b) && /db\.rpc\('generate_payroll_periods'/.test(b));
  assert.ok(b.indexOf("refusal(sb, 'payroll.runs', 'edit')") < b.indexOf('db.rpc(') && /added < n/.test(b));
});


/* ------------------------------------------------------- sixth review */

check('P0: the position audit shows a paid-hours rate only with pay rates (and gas pay), and punch notes as Note hidden', () => {
  const page = src('app/payroll/runs/[id]/position-audit/page.tsx');
  assert.ok(/const \{ db, perms \} = await payReader\(sb\)/.test(page));
  assert.ok(/!can\(perms, 'rates'\) \|\| \(isGasRow\(ph\) && !can\(perms, 'gas'\)\)/.test(page), 'rate gate');
  assert.ok(!/r\.ph\?\.Rate \?\?/.test(page) && !/\{r\.ph\?\.Rate\}/.test(page), 'no raw rate reaches the page');
  assert.ok(/\.\.\.\(can\(perms, 'rates'\) \? \[\{ attr: 'Paid-hours rate'/.test(page), 'the tally needs rates');
  assert.ok(/InNote: typed\(c\.InNote\), OutNote: typed\(c\.OutNote\), Notes: typed\(c\.Notes\)/.test(page) && /hideTyped\(v, perms\)/.test(page));
  assert.ok(!/no pay is shown here/.test(page), 'the comment says what the page now does');
});

check('P1: a run\'s own note and its period\'s note never reach someone without all pay', () => {
  const whole: any = { run: { id: 'r', status: 'open', note: 'Jane paid 812 by hand', payroll_periods: { starts_on: '2026-11-01', note: 'paid Rowan $300' } },
    ref: { locations: [{ key: 'ns', note: 'rate 25 until March' }], rates: [{ kind_key: 'fee', value: 1, note: 'was 15' }], invoiceTargets: [], managerAssignments: [] },
    result: {}, estimateResult: null, forView: [], adjustments: [], bySource: {}, fc: null };
  const out: any = redactFull(whole, P.back_charges);
  assert.deepEqual([out.run.note, out.run.payroll_periods.note, out.run.payroll_periods.starts_on], [NOTE_HIDDEN, NOTE_HIDDEN, '2026-11-01']);
  assert.deepEqual([out.ref.locations[0].note, out.ref.rates[0].note], [NOTE_HIDDEN, NOTE_HIDDEN]);
  const all: any = redactFull(whole, P.administrator);
  assert.equal(all.run.note, 'Jane paid 812 by hand');
  // The run page hands RunView only the run fields it uses, never the row itself.
  const page = src('app/payroll/runs/[id]/page.tsx');
  assert.ok(!/run=\{run\}/.test(page) && /run=\{\{ id: run\.id, status: run\.status/.test(page));
  assert.ok(/redactRunRow\(r, perms\)/.test(src('app/payroll/runs/page.tsx')));
});

check('P1: redaction cannot change without raising the stored copies\' CODE', () => {
  const hash = createHash('sha256').update(readFileSync('lib/permissions/redact.ts')).digest('hex');
  assert.equal(REDACT_HASH, hash, `lib/permissions/redact.ts changed: raise CODE in lib/payroll-cache-code.ts and set REDACT_HASH to ${hash}`);
  assert.ok(CODE >= 41);
  // The payroll home shows only stored copies made by this code (stored() refuses older ones).
  assert.ok(/export async function stored<T>[\s\S]*?if \(!row \|\| !madeByThisCode\(row\.stamp\)\) return null;/.test(src('lib/payroll-cache.ts')));
  assert.ok(/await stored<any>\('guide', r\.id, audience\)/.test(src('app/payroll/page.tsx')));
});

check('P2: looking writes nothing for someone who may only view', () => {
  const guide = src('lib/payroll-guide.ts');
  assert.ok(/if \(keep\) await changeGuideState\(sb, runId/.test(guide) && /runFigures\(sb, prevRun\.id, opts\.keep !== false\)/.test(guide));
  const page = src('app/payroll/runs/[id]/page.tsx');
  assert.ok(/const keep = holds\(perms, 'payroll\.runs', 'edit'\)/.test(page) && (page.match(/, keep \}/g) ?? []).length >= 1 && /exceptionsFor, keep \}/.test(page));
  /* The tubs and the time-card review are read in ./panels, shared by their pages and the run's workspace. */
  const tubs = src('app/payroll/runs/[id]/panels.tsx');
  assert.ok(/const mayKeep = holds\(perms, 'payroll\.tubs', 'edit'\)/.test(tubs) && /translate: mayKeep/.test(tubs) && !/translate: true/.test(tubs));
  // The AppWork unit suggestions are written only by the pull, which the Edit check (or the cron) guards.
  const acts = src('lib/appwork-tub-actions.ts');
  assert.ok(/export async function pullTubsNow[\s\S]*?const \{ sb, id, name, error \} = await editor\(runId\);/.test(acts));
});


/* ----------------------------------------------------- seventh review */

check('P0: the MyCTSavings cross-check never says the work state to someone without the SUI code', () => {
  const emp = (id: string, name: string) => ({ id, number: id, name, lastFirst: name, tax: 'W2', hireDate: '2026-11-02', terminationDate: null, position: 'Maint' });
  const lines = crossCheck({ matches: [
      { participant: { id: 'p2', status: 'Active', first: 'Bo', last: 'Ny', ratePct: 3 } as any, employeeId: '2', how: 'payroll_id', proposal: null }],
    employees: [emp('1', 'Ct, Al'), emp('2', 'Ny, Bo')] as any,
    workState: new Map([['1', 'CT'], ['2', 'NY']]), overrides: new Map(), paid: new Set(['1', '2']), newSince: '2026-11-01' });
  const add = lines.find((l) => l.kind === 'add')!, ny = lines.find((l) => l.kind === 'ny')!;
  assert.ok(/Connecticut/.test(add.detail) && /NY/.test(ny.detail));
  assert.deepEqual([add.reveals, ny.reveals], [['sui'], ['sui']]);
  assert.ok(!/Connecticut|NY\b/.test(add.plain!) && !/Connecticut|\bNY\b/.test(ny.plain!), `${add.plain} | ${ny.plain}`);
  // The guide: the to-dos are tagged with it, and the data lines said plainly without it.
  assert.ok(/pay: \['deductions', \.\.\.\(l\.reveals \?\? \[\]\)\]/.test(src('lib/payroll-guide.ts')));
  const g = { steps: [{ key: 'entry', statusText: 'Needs you', did: [], gate: { ok: false, reasons: [] },
    todo: [{ key: 'cts:add:1', pay: ['deductions', 'sui'], text: `Add to MyCTSavings: Ct, Al. ${add.detail}`, plain: `Add to MyCTSavings: Ct, Al. ${add.plain}` }],
    data: { ctsAdds: [add], ctsInfo: [ny] } }] };
  const noSui = { ...P.administrator, [F.sui]: 'none' };
  for (const p of [noSui, P.back_charges]) {
    if (can(p, 'sui')) continue;
    const out = JSON.stringify(redactGuide(g, p));
    assert.ok(!/Connecticut|works in NY/.test(out), out);
  }
  assert.ok(JSON.stringify(redactGuide(g, P.administrator)).includes('Connecticut'));
});

check('P0: payroll settings rows reach a page only by the keys it uses; the tub settings go through the tub reader', () => {
  for (const f of filesIn(['app'])) {
    const s = src(f);
    // A page that reads payroll_settings names its keys.
    for (const m of s.matchAll(/from\('payroll_settings'\)\.select\([^)]*\)([^\n]*)/g)) {
      assert.ok(/\.(?:in|eq|like)\('key'/.test(m[1] + s.slice(m.index! + m[0].length, m.index! + m[0].length + 200)), `${f}: ${m[0]}`);
    }
  }
  assert.ok(!/allSettings=\{settings \?\? \[\]\}/.test(src('app/payroll/setup/employees/page.tsx')) || /\.in\('key', \['notify_email'/.test(src('app/payroll/setup/employees/page.tsx')));
  for (const f of ['lib/payroll-exceptions-load.ts', 'lib/payroll-setup-checks.ts']) {
    assert.ok(!/from\('payroll_settings'\)\.select\('key, value'\),/.test(src(f)), f);
  }
  /* The tub settings (history, jobs, orders, pull, since, tech) are read with whatever client loadTubs
     and computeRunFull are given — always a reader's or the service client — and written only by the
     pull, after the Tubs Edit check or from the cron. */
  const files = filesIn(['app', 'lib']);
  for (const f of files) {
    const s = src(f);
    // computeRunFull's `sb` is the reader's client every caller passes (checked above).
    if (f !== 'lib/payroll-run-compute.ts') assert.ok(!/\b(?:sb|u\.sb|supabase)\.from\('payroll_settings'\)[^\n]*appwork_tub_/.test(s), f);
    for (const m of s.matchAll(/\b(loadTubs|tubSettings|pullTubs)\((\w+(?:\.\w+)?)/g)) {
      const ok = ['db', 'tubs.db'].includes(m[2]) || (m[2] === 'sb' && (/const sb = supabaseAdmin\(\)/.test(s)
        || ['lib/payroll-guide.ts', 'lib/appwork-tub-actions.ts'].includes(f))) || m[2] === 'supabaseAdmin';
      assert.ok(ok, `${f}: ${m[0]}`);
    }
  }
  assert.ok(/const loadTubs = async \(sb: any, runId: string\) =>\s*loadTubsWith\(await tubDb\(sb\)/.test(src('lib/appwork-tub-actions.ts')));
  assert.ok(/pullTubs\(supabaseAdmin\(\) \?\? sb/.test(bodyOf('lib/appwork-tub-actions.ts', 'pullTubsNow')));
});

check('P2: the position audit says Hidden for a rate that is there but withheld', () => {
  assert.ok(/r\.ph\?\.Rate == null \? '' : rateOf\(r\.ph\) \?\? <Hidden \/>/.test(src('app/payroll/runs/[id]/position-audit/page.tsx')));
});


/* ------------------------------------------------------ eighth review */

check('P0: the MyCTSavings rate rules are tagged with the contribution % and said plainly without it', () => {
  for (const k of ['cts_not_deducted', 'cts_wrong_amount']) {
    const r: any = (RULES as any[]).find((x: any) => x.key === k);
    assert.ok(r.reveals.includes('ctsPct') && r.reveals.includes('deductions'), k);
  }
  assert.ok((RULES as any[]).find((x: any) => x.key === 'cts_wrong_amount').reveals.includes('gross'));
  const x = () => ({ rules: [
    { key: 'cts_not_deducted', reveals: ['deductions', 'ctsPct'], flags: [{ key: 'a', who: 'Jane', detail: 'Active in MyCTSavings at 6%; no 401KP on this check', plain: 'Active in MyCTSavings; no 401KP on this check' }], quiet: [] },
    { key: 'cts_wrong_amount', reveals: ['deductions', 'gross', 'ctsPct'], flags: [{ key: 'b', who: 'Bo', detail: '401KP $50.00 on this check; 6% of $1,000.00 is $60.00', plain: '401KP on this check is not their MyCTSavings election of gross' }], quiet: [] }],
    confirmRows: [], information: [], excluded: [], stillOnClock: [] });
  const noPct = { ...P.administrator, [F.ctsPct]: 'none' };
  for (const p of [noPct, P.back_charges]) {
    const out: any = stripExceptions(x(), p);
    const words = JSON.stringify(out.rules.map((r: any) => r.flags.map((f: any) => f.detail)));
    assert.ok(!/%|\$|1,000|60\.00|50\.00/.test(words), words);
  }
  // The guide's Payroll Entry lines carry the same plain words and tags.
  assert.ok(/\.\.\.\(f\.plain \? \{ plain: `MyCTSavings deduction — \$\{f\.who\}: \$\{f\.plain\}` \} : \{\}\)/.test(src('lib/payroll-guide.ts')));
  assert.ok(entryPayOf({ reveals: ['deductions', 'ctsPct'] }).includes('ctsPct'));
  // Every flag of a rule that names a pay field in its wording has fixed words where the rule says a rate.
  for (const r of RULES as any[]) {
    const body = String(r.run);
    if (/ratePct/.test(body)) assert.ok((r.reveals ?? []).includes('ctsPct'), `${r.key} says the MyCTSavings rate`);
    if (/\.Rate\b/.test(body) && /detail:/.test(body)) assert.ok((r.reveals ?? []).includes('rates'), `${r.key} says a pay rate`);
  }
});

check('P1: workers\' comp types and location checks are gated for all pay and read through the reader', () => {
  const sql = src('scripts/sql/2026-11-16-permissions-last-notes.sql');
  for (const t of ['payroll_wc_types', 'payroll_rm_location_checks']) {
    const g: any = (GATED_TABLES as any)[t];
    assert.ok(g && g.area === 'payroll.setup' && g.fields === 'allPay', t);
    assert.ok(sql.includes(`gate('${t}', $c$(select private.can('payroll.setup', 'view'))`) && sql.includes('sees_all_pay'), t);
  }
  const own = /\b(?:u\.sb|sb|supabase)\.from\('(?:payroll_wc_types|payroll_rm_location_checks)'\)/;
  const bad = filesIn(['app', 'lib', 'components']).filter((f) => !['lib/payroll-guide.ts'].includes(f))
    .filter((f) => own.test(src(f)));
  assert.deepEqual(bad, []);
  // The guide's `sb` is the reader's client (loadGuide's callers); it takes only whether a location was checked.
  assert.ok(/firstChecked: Boolean\(firstChecked\)/.test(src('lib/payroll-guide.ts')));
  const ref: any = redactFull({ run: null, ref: { wcTypes: [{ code: 'A', rate_per_100: 1.2, note: 'was 0.9 for Jane' }] },
    result: {}, forView: [], adjustments: [], bySource: {} } as any, P.back_charges);
  assert.equal(ref.ref.wcTypes[0].note, NOTE_HIDDEN);
});

check('P2: the working\'s head maintenance formula says no rate without setup rate values', () => {
  const steps = [{ key: 'head', formula: 'units × $12.5', columns: [], rows: [] }, { key: 'x', formula: 'pay × $3 a unit', columns: [], rows: [] }];
  const noRate = { ...P.administrator, [F.rateValue]: 'none' };
  const out: any = redactTrace(steps, noRate);
  assert.ok(!/12\.5/.test(out[0].formula) && out[0].formula.includes(HIDDEN), out[0].formula);
  assert.ok(!/\$3/.test(redactTrace(steps, P.back_charges)[1].formula));
  assert.deepEqual(redactTrace(steps, P.administrator), steps);
});


/* ------------------------------------------------------- ninth review */

check('P1: the departments check says the head maintenance rate only to someone with setup rate values', () => {
  const check1 = { label: 'Departments and managers', note: '4 departments, 2 managers, plus $120 head maintenance at 12 a unit',
    expected: 900, billed: 900, swap: [{ field: 'rateValue', text: 'at 12 a unit', without: `at ${HIDDEN} a unit` }] };
  const noRate = { ...P.administrator, [F.rateValue]: 'none' };
  for (const p of [noRate, P.back_charges]) {
    if (can(p, 'rateValue')) continue;
    const c: any = redactResult({ checks: [check1] }, p).checks[0];
    assert.ok(c.note.includes(`at ${HIDDEN} a unit`) && !/at 12 a unit/.test(c.note) && c.note.includes('$120'), c.note);
    assert.ok(!('swap' in c));
  }
  const all: any = redactResult({ checks: [check1] }, P.administrator).checks[0];
  assert.ok(all.note.includes('at 12 a unit') && !('swap' in all));
  // The loader carries the rate as a tagged part, and the guide's tie-out lines carry it on.
  assert.ok(/swap: \[\{ field: 'rateValue' as const, text: `at \$\{ref\.headMaintenancePerUnit\} a unit`/.test(src('lib/payroll-load.ts')));
  assert.ok(/\.\.\.\(Array\.isArray\(c\.swap\) \? \{ swap: c\.swap \} : \{\}\)/.test(src('lib/payroll-guide.ts')));
  const g = { steps: [{ key: 'figures', statusText: 'Needs you', did: [], gate: { ok: false, reasons: [] }, data: {},
    todo: [{ key: 'tie:0', tick: false, tie: true, bill: true, text: `Departments and managers: out by $5.00 (${check1.note}). Find the gap.`, swap: check1.swap }] }] };
  const out: any = redactGuide(g, noRate);
  assert.ok(!/at 12 a unit/.test(JSON.stringify(out)) && !JSON.stringify(out).includes('"swap"'), JSON.stringify(out));
  assert.ok(JSON.stringify(redactGuide(g, P.administrator)).includes('at 12 a unit'));
});

check('P1/P2: a location named by its typed note is said by its label to anyone without all pay', () => {
  const sw = [{ field: 'allPay' as const, text: 'Carriage-Regency', without: 'CR block' }];
  assert.equal(applySwaps('a Carriage-Regency unit', sw, P.back_charges), 'a CR block unit');
  assert.equal(applySwaps('a Carriage-Regency unit', sw, P.administrator), 'a Carriage-Regency unit');
  // The guide's tie-out.
  const g = { steps: [{ key: 'process', statusText: 'Needs you', did: [], todo: [], gate: { ok: true, reasons: [] },
    data: { tieOut: { bills: [], explain: ['$5.00 moved from SBM to CR: Jane, pay (a Carriage-Regency unit).'], noEffect: [], swap: sw } } }] };
  const out: any = redactGuide(g, P.back_charges);
  assert.ok(!/Carriage-Regency/.test(JSON.stringify(out)) && JSON.stringify(out).includes('CR block'), JSON.stringify(out));
  assert.ok(!JSON.stringify(redactGuide(g, P.administrator)).includes('"swap"'));
  assert.ok(/swap \};$/m.test(src('lib/payroll-guide.ts')) || /registerTotal: [^\n]*, swap \}/.test(src('lib/payroll-guide.ts')));
  // The time-card review: cards and job places, on office pages and on her own.
  const x: any = { ...exFixture(), cards: { 1: { name: 'Jose', position: 'Maint', department: 'NS', locations: ['Carriage-Regency'], ten99: false } },
    jobPlaces: { G1: { property: 'Elm', location: 'Carriage-Regency' } }, placeNames: sw };
  for (const v of [stripExceptions(x, P.back_charges), reviewerView(x as any, REVIEWER)] as any[]) {
    const j = JSON.stringify(v);
    assert.ok(!/Carriage-Regency/.test(j) && j.includes('CR block') && !j.includes('placeNames'), j.slice(0, 300));
  }
  const all: any = stripExceptions(x, P.administrator);
  assert.ok(all.cards[1].locations[0] === 'Carriage-Regency' && !('placeNames' in all));
  assert.ok(/placeNames,\n  \};/.test(src('lib/payroll-exceptions-load.ts')));
});


/* ------------------------------------------------------- tenth review */

check('P1: a Rent Manager charge comment is taken out whole, whatever quotes it holds, and the history never quotes it', () => {
  const comments = ['Tub 4B 60” tub, paid Rowan $300', 'Tub “4B” refinish, paid Rowan $300', 'Tub 4B refinish paid Rowan 300'];
  const parsed = { amounts: [500], amount: 500, scopes: ['tub'], scope: 'tub', counts: [1], count: 1, tile: false } as any;
  for (const comment of comments) {
    const flags = flagsOf({ parsed, price: { pay: 500, bill: 500 }, images: 2, beforePeriod: false, unitMatched: true, unitText: '4B',
      completedDay: '2026-11-01', count: 1, priorTubs: [{ date: '2026-11-03', amount: 500, comment }, { date: '2026-01-03', amount: 450, comment }] } as any);
    const billed = flags.find((f) => f.key.startsWith('billed:'))!;
    assert.deepEqual(billed.quoted, [comment]);
    const view = { rates: { pay: { tub: 300 }, bill: { tub: 500 } }, totals: { pay: 300, bill: 500 }, done: [],
      cards: [{ jobs: [{ price: { pay: 300, bill: 500 }, parsed: { amount: null, amounts: [] }, notes: [], ai: [], flags }] }] };
    for (const p of [{ ...P.office_editor, [F.contractor]: 'none' }, { ...P.office_editor, [F.gross]: 'none' }, P.back_charges]) {
      const out = JSON.stringify((redactTubs(view, p) as any).cards[0].jobs[0].flags);
      assert.ok(!/Rowan|300|refinish|60”/.test(out) && out.includes('$500') && out.includes(NOTE_HIDDEN), out);
      assert.ok(!/"quoted"|"plain"/.test(out), out);
    }
    // Someone with all pay sees the comment, but never the server-only parts.
    const all = JSON.stringify((redactTubs(view, P.administrator) as any).cards[0].jobs[0].flags);
    assert.ok(all.includes('Rowan') && !/"quoted"|"plain"/.test(all), all);
    // The history is built from the date and amount only.
    const line = tubIncludedText({ unitNumber: '4B', count: 1, scope: 'tub' as any, tile: false, price: { bill: 500 }, flags }, 9);
    assert.ok(!/Rowan|300|refinish|”|“/.test(line) && line.includes('$500') && line.includes('$450'), line);
  }
  assert.ok(!/f\.text\.replace\(/.test(src('lib/appwork-tubs-core.ts')) && !/“\[\^”\]\*”/.test(src('lib/permissions/redact.ts').replace(/^\s*\/\^\(Passed “\[\^”\]\*”.*$/m, '')));
});

check('P1: history entries name what was typed into them, and the guide hides it by what it is', () => {
  const tricky = 'He said “fine” — paid 25 an hour';
  const g = { steps: [], history: [
    { step: 'pay', text: `Marked Bill #12 paid: ${tricky}`, typed: [tricky] },
    { step: 'entry', text: `Skipped at Payroll Entry: x — ${tricky}`, typed: [tricky] },
    { step: 'tovi', text: 'Sent the packet to the approver' }] };
  const out: any = redactGuide(g, P.back_charges);
  const j = JSON.stringify(out.history);
  assert.ok(!/fine|25 an hour/.test(j) && j.includes(NOTE_HIDDEN) && !j.includes('"typed"'), j);
  const all: any = redactGuide(g, P.administrator);
  assert.ok(JSON.stringify(all.history).includes('fine') && !JSON.stringify(all.history).includes('"typed"'));
  // Every action that quotes typed text names it for the history.
  for (const [f, n] of [['lib/payroll-guide-actions.ts', 4], ['lib/payroll-review-actions.ts', 4], ['lib/appwork-tub-actions.ts', 2], ['lib/payroll-approval-actions.ts', 1]] as const) {
    assert.ok((src(f).match(/\{ typed: \[/g) ?? []).length >= n, f);
  }
  assert.ok(/typed: e\.data\.typed/.test(src('lib/payroll-guide.ts')));
});

check('P2: the reference carries no head maintenance rate without setup rate values', () => {
  const r: any = redactRef({ rates: [], engineRates: {}, headMaintenancePerUnit: 12.5 }, { ...P.administrator, [F.rateValue]: 'none' });
  assert.equal(r.headMaintenancePerUnit, null);
  assert.equal(redactRef({ rates: [], engineRates: {}, headMaintenancePerUnit: 12.5 }, P.administrator).headMaintenancePerUnit, 12.5);
});


/* ---------------------------------------------------- eleventh review */

check('P1: a history entry holding typed words is replaced whole for anyone without all pay, even cut off mid-note', () => {
  const long = 'paid Jane 25 an hour ' + 'x'.repeat(2100);
  const cut = (t: string) => t.slice(0, 2000);
  const entries = [
    { step: 'tovi', text: cut(`The approver approved: “${long}”`), typed: [long], want: 'The approver approved the payroll' },
    { step: 'tovi', text: cut(`The approver approved: “${long}”`), want: 'The approver approved the payroll' },                   // older, no typed, unterminated
    { step: 'pay', text: `Marked Bill #77 paid: he said “fine” for 25`, typed: ['he said “fine” for 25'], want: 'Marked Bill #77 paid' },
    { step: 'review', text: cut(`Fixed: Missing punch — Jane — “${long}`), want: 'Marked fixed' },
    { step: 'review', text: `Bulk action: Needs change: 3 employees (reason: rate 25 for all`, want: 'Answered a confirmation row: Needs change' },
    { step: 'entry', text: `Skipped at Payroll Entry: x — ${long}`, typed: [long], want: 'Skipped a Payroll Entry to-do' },
    { step: 'tubs', text: `Left out: tub 4B (order 9). paid him 300 cash`, typed: ['paid him 300 cash'], want: 'Left a tub out of this run' },
    { step: 'x', text: 'Something new: paid 25', typed: ['paid 25'], want: 'An entry with a note' },
  ];
  const g = { steps: [], history: entries.map(({ want, ...e }) => e) };
  const out: any = redactGuide(g, P.back_charges);
  entries.forEach((e, i) => {
    const t = out.history[i].text;
    assert.ok(t.startsWith(e.want) && t.includes(NOTE_HIDDEN) && !/Jane|25|fine|300|xxx/.test(t), `${i}: ${t}`);
  });
  assert.equal(historyFixed('The approver approved'), null);
  /* Entries saved before Dec 2 2026 name the approver by first name instead of the role: their
     typed words are hidden all the same ("Dana" stands for any first name). */
  assert.equal(historyFixed('Dana approved: “fine, but the bonus”'), `The approver approved the payroll (${NOTE_HIDDEN})`);
  const old = redactGuide({ steps: [], history: [{ step: 'tovi', text: 'Dana approved: “fine, but the bonus”' }] }, P.back_charges);
  assert.ok(!old.history[0].text.includes('bonus'), old.history[0].text);
  assert.equal(redactGuide({ steps: [], history: [{ step: 'tovi', text: 'The approver approved' }] }, P.back_charges).history[0].text, 'The approver approved');
  // People with all pay read the entries as written.
  assert.ok(JSON.stringify(redactGuide(g, P.administrator).history).includes('he said “fine” for 25'));
});

check('P1: every typed note, reason and question is capped where it is accepted', () => {
  assert.equal(NOTE_MAX, 1000);
  assert.ok(noteTooLong('x'.repeat(1001)) && !noteTooLong('x'.repeat(1000)) && !noteTooLong(null));
  const fns: [string, string][] = [['lib/payroll-guide-actions.ts', 'tickItem'], ['lib/payroll-guide-actions.ts', 'approvalReceived'],
    ['lib/payroll-guide-actions.ts', 'overrideStep'], ['lib/payroll-guide-actions.ts', 'continueAfterFirstBill'], ['lib/payroll-guide-actions.ts', 'markBillPaid'],
    ['lib/payroll-review-actions.ts', 'setCtsRequired'], ['lib/payroll-review-actions.ts', 'setOffHoursExclusion'], ['lib/payroll-review-actions.ts', 'addCtSavingsEntry'],
    ['lib/payroll-review-actions.ts', 'markExceptions'], ['lib/payroll-review-actions.ts', 'answerReviewRows'], ['lib/fingercheck-run-actions.ts', 'reviewException']];
  for (const [f, fn] of fns) assert.ok(/noteTooLong\(/.test(bodyOf(f, fn)), `${f} ${fn}`);
  assert.ok(/noteTooLong\(note, bulkReason\)/.test(bodyOf('lib/payroll-review-actions.ts', 'answerReviewRows')));
  for (const fn of ['leaveOutTub', 'billedByHandPaid']) assert.ok(/why\.length > 500/.test(bodyOf('lib/appwork-tub-actions.ts', fn)), fn);
  assert.ok(/note\.trim\(\)\.length > 1000/.test(bodyOf('lib/payroll-approval-actions.ts', 'answerApproval')));
  // A commission note and the reason a Rent Manager flag was overridden are both typed, both capped.
  const adj = bodyOf('lib/payroll-run-actions.ts', 'setAdjustment');
  assert.ok(/const typedKind = kind === 'note' \|\| kind === 'override';/.test(adj)
    && /typedKind && typeof value === 'string' && value\.trim\(\)\.length > 1000/.test(adj));
  // Every setup action that saves a note refuses a long one.
  const setup = src('lib/payroll-actions.ts').split(/\nexport async function /).filter((b) => b.includes('noteOf(fd)'));
  assert.ok(setup.length >= 8 && setup.every((b) => b.includes('noteLong(fd)')));
});

check('P1: no stored copy or page hand-off carries what never leaves the server', () => {
  const v = { a: 1, typed: ['x'], swap: [{}], list: [{ quoted: ['y'], keep: 2, placeNames: [] }], plain: 'stays' };
  assert.deepEqual(stripServerOnly(v), { a: 1, list: [{ keep: 2 }], plain: 'stays' });
  assert.deepEqual([...SERVER_ONLY].sort(), ['placeNames', 'quoted', 'swap', 'typed']);
  // The admin's copies are stored as the admin's page stores them, and every non-service copy is stripped.
  const cache = src('lib/payroll-cache.ts');
  assert.ok(/redactGuide\(await loadGuide\(admin, runId, null, \{ exceptions: ex \}\), ADMIN_LEVELS\)/.test(cache));
  assert.ok(/stripExceptions\(await loadRunExceptions\(admin, runId\), ADMIN_LEVELS\)/.test(cache));
  assert.ok(/forAudience\(audience, row\.payload as T\)/.test(cache) && (cache.match(/forAudience\(audience,/g) ?? []).length >= 3);
  const cron = src('app/api/cron/payroll-watch/route.ts');
  assert.ok(/redactGuide\(await loadGuide\(db, run\.id/.test(cron) && /stripExceptions\(await loadRunExceptions\(db, run\.id\), ADMIN_LEVELS\)/.test(cron));
  assert.ok(!/cached\('(?:guide|exceptions)', [^,]+, 'admin', \(\) => load/.test(cron + cache));
  // The pages hand on stripped payloads.
  assert.ok((src('app/payroll/runs/[id]/page.tsx').match(/stripServerOnly\(/g) ?? []).length >= 2);
  assert.ok(/stripServerOnly\(x\)/.test(src('app/payroll/runs/[id]/panels.tsx')));
  assert.ok(/stripServerOnly\(view\)/.test(src('app/payroll/runs/[id]/panels.tsx')));
  // A guide made from parts that carry them, redacted for the admin's levels, carries none of them.
  const g = { steps: [{ key: 'figures', statusText: 'Needs you', did: [], gate: { ok: true, reasons: [] }, data: {},
    todo: [{ key: 't', text: 'x at 12 a unit', swap: [{ field: 'rateValue', text: 'at 12 a unit', without: 'at Hidden a unit' }], typed: ['x'] }] },
    { key: 'process', statusText: 'Done', did: [], todo: [], gate: { ok: true, reasons: [] }, data: { tieOut: { explain: [], noEffect: [], swap: [] } } }],
    history: [{ step: 'pay', text: 'Marked Bill #1 paid: x', typed: ['x'] }] };
  const j = JSON.stringify(stripServerOnly(redactGuide(g, P.administrator)));
  for (const k of SERVER_ONLY) assert.ok(!j.includes(`"${k}"`), k);
});

check('Low: AppWork\'s unit as typed there is not shown to anyone without all pay', () => {
  const parsed = { amounts: [500], amount: 500, scopes: ['tub'], scope: 'tub', counts: [1], count: 1, tile: false } as any;
  const flags = flagsOf({ parsed, price: { pay: 500, bill: 500 }, images: 2, beforePeriod: false, unitMatched: false,
    unitText: '4B (Jane paid 300) at Elm', priorTubs: [], count: 1 } as any);
  const unit = flags.find((f) => f.key === 'unit')!;
  assert.deepEqual(unit.quoted, ['4B (Jane paid 300) at Elm']);
  const view = (code: string | null) => ({ cards: [{ jobs: [{ price: { pay: 300, bill: 500 }, unit: { code }, notes: [], ai: [], flags }] }], done: [] });
  const a = JSON.stringify((redactTubs(view(null), P.back_charges) as any).cards[0].jobs[0].flags);
  assert.ok(!/Jane|300|Elm/.test(a) && /not matched/.test(a) && !/"quoted"|"plain"/.test(a), a);
  const b = JSON.stringify((redactTubs(view('30-C6'), P.back_charges) as any).cards[0].jobs[0].flags);
  assert.ok(!/Jane|Elm/.test(b) && b.includes('30-C6'), b);
  assert.ok(JSON.stringify((redactTubs(view(null), P.administrator) as any).cards[0].jobs[0].flags).includes('Jane paid 300'));
});

check('the change log tells a sign-in time from an edit to a person', () => {
  assert.equal(isSignInOnly({ table_name: 'profiles', operation: 'UPDATE', fields: ['last_sign_in_at'] }), true);
  // An edit made in the same second as a sign-in is an edit: it shows.
  assert.equal(isSignInOnly({ table_name: 'profiles', operation: 'UPDATE', fields: ['last_sign_in_at', 'perm_template'] }), false);
  assert.equal(isSignInOnly({ table_name: 'profiles', operation: 'UPDATE', fields: ['active'] }), false);
  assert.equal(isSignInOnly({ table_name: 'profiles', operation: 'INSERT', fields: null }), false);
  assert.equal(isSignInOnly({ table_name: 'policies', operation: 'UPDATE', fields: ['last_sign_in_at'] }), false);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
