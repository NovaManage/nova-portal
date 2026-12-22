/**
 * The payroll engine's money rules, each against a figure worked out by hand.
 *
 * Run with: npm run test:engine
 */
import assert from 'node:assert/strict';
import * as E from '../lib/payroll-engine.ts';
import { approvalBreakdown } from '../lib/payroll-approval-breakdown.ts';
// The setting live reads (PAYROLL_NEVER_BACK_BILLED), with the invented agent these checks use.
process.env.PAYROLL_NEVER_BACK_BILLED = 'Ivan Varga';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const cents = (n: number) => Math.round(n * 100);

const rates: E.Rates = { employerTaxPct: 0.09, managementFeePct: 0.15, workersCompHourly: 0,
  otMultiplier: 1.5, otThresholdHours: 40, weekStartsOn: 0 };
const units = new Map<string, E.UnitRef>([
  ['a1', { code: 'A1', rmUnit: 'Apt 1', shortName: 'PropA' }],
  ['b1', { code: 'B1', rmUnit: 'Apt 9', shortName: 'PropB' }],
]);
const props = new Map<string, E.PropertyRef>([
  ['PropA', { shortName: 'PropA', payrollLocation: 'Nova', commissionLocation: 'Nova', units: 10 }],
  ['PropB', { shortName: 'PropB', payrollLocation: 'Nova', commissionLocation: 'Nova', units: 10 }],
]);
const period = { startsOn: '2026-10-25', endsOn: '2026-11-07', processOn: '2026-11-09' };

/* ------------------------------------------------------------ contractors */

/* One week, Sunday 10/25 to Saturday 10/31: 30 h on A1 and 16 h on B1 at $25. */
const week = (extra: Record<string, unknown> = {}) => [
  ...['2026-10-26', '2026-10-27', '2026-10-28'].map((date) =>
    ({ employee: 'Doe, J', date, code: 'A1', item: 'RG1', hours: 10, rate: 25, ...extra })),
  ...['2026-10-29', '2026-10-30'].map((date) =>
    ({ employee: 'Doe, J', date, code: 'B1', item: 'RG1', hours: 8, rate: 25, ...extra })),
];
const billOf = (punches: any[], r = rates) => {
  const lines = E.computeContractorLines({ punches, rates: r, units, properties: props,
    employeeRates: new Map(), employeeNames: new Map() });
  const { bills } = E.contractorBills(lines, period,
    [{ key: 'nova_c', location: 'Nova', label: 'Nova Contractor Bill' }], (e) => e);
  return { lines, bills,
    H: bills.filter((b) => b.kind === 'H').reduce((t, b) => t + cents(b.amount), 0),
    D: bills.filter((b) => b.kind === 'D').reduce((t, b) => t + cents(b.amount), 0) };
};

/* A contractor's punch at Nova's own office billed the owner of the building it is in, with nothing
   said (owner, Dec 22 2026). It waits for a person to say what the work was and who pays. */
check('hours at Nova’s own office bill nobody until decided, then the owner chosen or Nova', () => {
  const withOffice = new Map(units).set('ofc', { code: 'OFC', rmUnit: 'OFC', shortName: 'PropA', office: true });
  const run = (decisions: [string, E.OfficeDecision][] = [], aliases: [string, string][] = []) => {
    const lines = E.computeContractorLines({ rates, units: withOffice, properties: props, employeeRates: new Map(), employeeNames: new Map(),
      punches: ['2026-10-26', '2026-10-27'].map((date) => ({ employee: 'Doe, J', date, code: 'OFC', item: 'RG1', hours: 8, rate: 25 })),
      officeDecisions: new Map(decisions), codeAliases: new Map(aliases) });
    const { bills, invoices } = E.contractorBills(lines, period, [{ key: 'c', location: 'Nova', label: 'Bill' }], (e) => e);
    return { lines, invoices, detail: bills.filter((b) => b.kind === 'D') };
  };
  const [mon, tue] = ['Doe, J|2026-10-26|OFC', 'Doe, J|2026-10-27|OFC'];
  const open = run();
  assert.ok(open.lines.every((l) => /Nova’s own office/.test(l.problem ?? '')));
  assert.equal(open.detail.length + open.invoices.length, 0);
  // Reading the code as another for the whole run carries no note, so it decides nothing.
  assert.ok(run([], [['OFC', 'B1']]).lines.every((l) => l.problem));

  // One day for an owner's unit, the other for Nova: 8 h x $25 x 1.24 = $248.00, on the chosen unit only.
  const split = run([[mon, { billAs: 'B1', note: 'Loaded cabinets for B1' }], [tue, { billAs: null, note: 'Painted the office' }]]);
  assert.ok(split.lines.every((l) => !l.problem));
  assert.deepEqual(split.detail.map((b) => [b.shortName, b.unit, cents(b.amount)]), [['PropB', 'Apt 9', 24800]]);
  assert.match(split.detail[0].comment, /^B1: /);
  assert.equal(split.invoices.reduce((t, i) => t + cents(i.amount), 0), 24800);
  const nova = split.lines.find((l) => l.novaCost)!;
  assert.equal(nova.total, 0);
  assert.equal(nova.regularPay, 200);   // still paid
  // Two units decided on two days stay two lines.
  assert.equal(run([[mon, { billAs: 'A1', note: 'x' }], [tue, { billAs: 'B1', note: 'y' }]]).detail.length, 2);
  // Back to an office is no answer, and neither is a decision with no note.
  assert.ok(run([[mon, { billAs: 'OFC', note: 'x' }]]).lines[0].problem);
  assert.equal(E.parseOfficeDecision(JSON.stringify({ billAs: 'B1', note: ' ' })), null);
});

check('an on-call row in a punch file is not billed: Nova never pays on-call, the owner does', () => {
  const plain = billOf(week());
  const withOnCall = billOf([...week(), { employee: 'Doe, J', date: '2026-10-27', code: 'A1', item: 'OC', hours: 2, rate: 50 },
    { employee: 'Doe, J', date: '2026-10-28', code: 'B1', item: 'On Call', hours: 1, rate: 50 }]);
  assert.equal(withOnCall.H, plain.H);
  assert.equal(withOnCall.lines.length, plain.lines.length);
  // Its rate is not read as the time card's rate either.
  assert.ok(withOnCall.lines.every((l) => l.cardRate === null));
});

check('46 hours over two job codes: 6 hours of overtime, spread by hours, loaded 24%', () => {
  const { lines, H, D } = billOf(week());
  // 40 × $25 + 6 × $37.50 = $1,225.00; × 1.24 = $1,519.00
  assert.equal(H, 151900);
  assert.equal(D, H, 'every D row ties to its H row');
  // The overtime is spread pro rata: A1 has 30 of the 46 hours, B1 has 16.
  const ot = (code: string) => lines.filter((l) => l.code === code).reduce((t, l) => t + l.overtime, 0);
  assert.ok(Math.abs(ot('A1') - 6 * 30 / 46) < 1e-9);
  assert.ok(Math.abs(ot('B1') - 6 * 16 / 46) < 1e-9);
});
check('the same week on a 1099: straight time, no overtime premium billed', () => {
  const { lines, H, D } = billOf(week({ ten99: true }));
  // 46 × $25 = $1,150.00; × 1.24 = $1,426.00
  assert.equal(H, 142600);
  assert.equal(D, H);
  assert.ok(lines.every((l) => l.overtime === 0));
});
check('under 40 hours there is no overtime', () => {
  const { H, lines } = billOf(week().slice(0, 3));          // 30 hours
  assert.equal(H, cents(30 * 25 * 1.24));                   // $930.00
  assert.ok(lines.every((l) => l.overtime === 0));
});
check('many small lines still tie to the cent', () => {
  const many: any[] = [];
  for (let i = 0; i < 37; i++) {
    many.push({ employee: `E${i % 5}`, date: '2026-10-26', code: i % 2 ? 'A1' : 'B1', item: 'RG1',
      hours: 1.3333 + i * 0.0167, rate: 23.37 });
  }
  const { H, D } = billOf(many, { ...rates, workersCompHourly: 1 });
  assert.equal(D, H);
});

check('gas on a day with hours rides on that day; gas on a day without is shared over all the hours', () => {
  const sameDay = billOf([
    { employee: 'Doe, J', date: '2026-10-26', code: 'A1', item: 'RG1', hours: 8, rate: 25 },
    { employee: 'Doe, J', date: '2026-10-26', code: '', item: 'Gas', hours: 1, rate: 20 },
  ]);
  assert.equal(sameDay.H, cents((8 * 25 + 20) * 1.24));     // $272.80
  const otherDay = billOf([
    { employee: 'Doe, J', date: '2026-10-26', code: 'A1', item: 'RG1', hours: 6, rate: 25 },
    { employee: 'Doe, J', date: '2026-10-27', code: 'B1', item: 'RG1', hours: 2, rate: 25 },
    { employee: 'Doe, J', date: '2026-10-29', code: '', item: 'Gas', hours: 1, rate: 20 },
  ]);
  assert.equal(otherDay.H, cents((8 * 25 + 20) * 1.24));    // the $20 is billed, not dropped
  assert.equal(otherDay.D, otherDay.H);
  const gasOn = (code: string) => otherDay.lines.filter((l) => l.code === code).reduce((t, l) => t + l.gas, 0);
  assert.ok(Math.abs(gasOn('A1') - 15) < 1e-9);             // 6 of the 8 hours
  assert.ok(Math.abs(gasOn('B1') - 5) < 1e-9);
});
check('gas for someone with no hours at all is named, since nothing can carry it', () => {
  const none = E.gasWithNoHours([{ employee: 'Roe, R', date: '2026-10-26', code: '', item: 'Gas', hours: 1, rate: 20 } as any]);
  assert.deepEqual(none, [{ employee: 'Roe, R', amount: 20 }]);
  assert.deepEqual(E.gasWithNoHours(week() as any), []);
});

/* ------------------------------------------------------------ commissions */

const type = (code: string, o: Partial<E.CommissionType>): [string, E.CommissionType] => [code, {
  code, label: code, chargeMode: 'none', fixedAmount: null, percentOfRent: null, percentFloor: null,
  needsRent: false, verifyPaidOver: null, bills: true, ...o }];
const types = new Map<string, E.CommissionType>([
  type('MI', { label: 'Move In', chargeMode: 'percent', percentOfRent: 0.45, needsRent: true, verifyPaidOver: 40 }),
  type('RN', { label: 'Renewal', chargeMode: 'fixed', fixedAmount: 50, verifyPaidOver: 40 }),
]);
const review = (rows: E.CommissionRow[], rent: [string, number][] = [], notes: [string, string][] = []) =>
  E.computeCommissionReview(rows, types, units, props, new Map(rent), new Map(notes), (e) => e);
const billed = (rows: E.CommissionReviewRow[]) => E.commissionBills(rows, period,
  [{ key: 'nova_comm', location: 'Nova' }], '6050');

check('a move-in back-charges 45% of the rent, and the bill ties', () => {
  const r = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'MI', amount: 40 }], [['A1|MI', 2000]]);
  assert.equal(r[0].charge, 900);                            // 45% of $2,000
  const { bills } = billed(r);
  assert.equal(cents(bills.find((b) => b.kind === 'H')!.amount), 90000);
  assert.equal(bills.filter((b) => b.kind === 'D').reduce((t, b) => t + cents(b.amount), 0), 90000);
});
check('pay of exactly $40 is not flagged; $40.01 is; a note of "k" waives it', () => {
  const at = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'MI', amount: 40 }], [['A1|MI', 2000]]);
  assert.equal(at[0].verify, null);
  const over = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'MI', amount: 40.01 }], [['A1|MI', 2000]]);
  assert.match(over[0].verify ?? '', /paid \$40\.01/);
  const waived = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'MI', amount: 40.01 }],
    [['A1|MI', 2000]], [['A1|MI', 'k']]);
  assert.equal(waived[0].verify, null);
});
check('a set charge of exactly $50 is not flagged; over $50 is; "k" waives it; a share of the rent never is', () => {
  const at = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'RN', amount: 30 }]);
  assert.equal(at[0].charge, 50);
  assert.equal(at[0].verify, null);
  const over = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'RN', amount: 30 }], [['A1|RN', 75]]);
  assert.match(over[0].verify ?? '', /charges the owner \$75\.00/);
  const waived = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'RN', amount: 30 }],
    [['A1|RN', 75]], [['A1|RN', 'k']]);
  assert.equal(waived[0].verify, null);
  const moveIn = review([{ employee: 'Agent, A', jobCode: 'A1', code1: 'MI', amount: 30 }], [['A1|MI', 2000]]);
  assert.equal(moveIn[0].verify, null);                      // $900 to the owner, by design
});
check('Ivan Varga is paid and never back-billed, however his name is written', () => {
  for (const name of ['Ivan Varga', 'Varga, Ivan', 'VARGA  IVAN']) {
    const r = review([{ employee: name, jobCode: 'A1', code1: 'MI', amount: 500 }], [['A1|MI', 2000]]);
    assert.equal(r.length, 1);
    assert.equal(r[0].paid, 500);
    assert.equal(r[0].charge, 0);
    const { bills, invoices } = billed(r);
    assert.equal(bills.length, 0);
    assert.equal(invoices.length, 0);
  }
});
check('someone who merely shares a name with him is billed as usual', () => {
  const r = review([{ employee: 'Varga, Ivan Jr', jobCode: 'A1', code1: 'MI', amount: 40 }], [['A1|MI', 2000]]);
  assert.equal(r[0].charge, 900);
});
check('Varga and another agent on the same unit and type: only the other agent is back-billed', () => {
  const r = review([
    { employee: 'Varga, Ivan', jobCode: 'A1', code1: 'MI', amount: 500 },
    { employee: 'Agent, A', jobCode: 'A1', code1: 'MI', amount: 40 },
  ], [['A1|MI', 2000]]);
  assert.equal(r.length, 2);
  assert.equal(r.reduce((t, x) => t + (x.charge ?? 0), 0), 900);   // once, not twice
  assert.equal(r.reduce((t, x) => t + x.paid, 0), 540);
  const { bills } = billed(r);
  assert.equal(bills.filter((b) => b.kind === 'D').length, 1);
});

/* ------------------------------------------------- the approval page's breakdowns */

check('approval page: contracting billed ties to the contractor bill, paid is what was actually paid, made is the difference', () => {
  const punches = [...week(), { employee: 'Doe, J', date: '2026-10-27', code: '', item: 'Gas', hours: 1, rate: 12.5 }];
  const { lines, H } = billOf(punches);
  const b = approvalBreakdown({ lines, people: [], departments: [], contractorCharged: H / 100, totalPayroll: null,
    locationLabel: (k) => (k === 'Nova' ? 'Nova Management' : null) });
  const sum = (f: 'paid' | 'billed') => b.contracting.reduce((t, l) => t + l[f], 0);
  assert.equal(sum('billed'), H, 'the lines bill exactly what the bill header says');
  assert.deepEqual(b.contractingTie, { breakdown: H, page: H, ok: true });
  // 40 h × $25 + 6 h overtime × $37.50, plus $12.50 gas: what Nova actually paid.
  assert.equal(sum('paid'), 40 * 2500 + 6 * 3750 + 1250);
  assert.equal(b.contracting.reduce((t, l) => t + l.billed - l.paid, 0), H - sum('paid'), 'made is billed minus paid, to the cent');
  assert.ok(b.contracting.every((l) => Number.isInteger(l.paid) && Number.isInteger(l.billed)), 'cents, never dollars');
  assert.ok(b.contracting.every((l) => l.portfolio === 'Nova Management'), 'the location is said by its label');
  assert.deepEqual([...new Set(b.contracting.map((l) => `${l.property}|${l.unit}`))].sort(), ['PropA|Apt 1', 'PropB|Apt 9']);
  assert.equal(b.contracting.reduce((t, l) => t + Math.round(l.hours * 100), 0), 4600);
});

check('approval page: on a week over 40 hours, paid includes the overtime premium, so it exceeds hours × rate', () => {
  const { lines, H } = billOf(week());
  const b = approvalBreakdown({ lines, people: [], departments: [], contractorCharged: H / 100, totalPayroll: null });
  const paid = b.contracting.reduce((t, l) => t + l.paid, 0);
  assert.equal(paid, 122500);                                // $1,225.00, not 46 × $25 = $1,150.00
  assert.ok(paid > 46 * 2500);
  assert.equal(b.contractingTie?.ok, true);
  // On a 1099 the same week is straight time: paid is exactly hours × rate.
  const t = billOf(week({ ten99: true }));
  const b2 = approvalBreakdown({ lines: t.lines, people: [], departments: [], contractorCharged: t.H / 100, totalPayroll: null });
  assert.equal(b2.contracting.reduce((x, l) => x + l.paid, 0), 46 * 2500);
});

check('approval page: a stopped line bills nothing, so the breakdown still ties to the bills', () => {
  const { lines, H } = billOf([...week(), { employee: 'Roe, K', date: '2026-10-26', code: 'ZZ9', item: 'RG1', hours: 5, rate: 30 }]);
  assert.ok(lines.some((l) => l.problem));
  const b = approvalBreakdown({ lines, people: [], departments: [], contractorCharged: H / 100, totalPayroll: null });
  assert.equal(b.contractingTie?.ok, true);
  assert.equal(b.contracting.find((l) => l.employee === 'Roe, K')?.billed, 0);
  // A breakdown that does not match the page is said to, with both figures.
  const off = approvalBreakdown({ lines, people: [], departments: [], contractorCharged: H / 100 + 0.01, totalPayroll: null });
  assert.deepEqual(off.contractingTie, { breakdown: H, page: H + 1, ok: false });
});

check('approval page: payroll person by person, plus contractors, plus rounding, is the total payroll to the cent', () => {
  const { lines } = billOf(week());
  /* Three people in one department whose cents round differently one by one than in total. */
  const people = [
    { employee: 'Ann, A', number: '0007', department: 'NS', role: 'Leasing', gross: 100.004, erTax: 7.654 },
    { employee: 'Bee, B', number: '0008', department: 'NS', role: 'Maintenance', gross: 200.004, erTax: 15.304 },
    { employee: 'Doe, J', number: '0009', department: 'NS', role: 'Contractor', gross: 1225, erTax: 93.71 },
  ];
  const deptGross = 100.004 + 200.004 + 1225, deptEr = 7.654 + 15.304 + 93.71;
  const total = Math.round((Math.round(deptGross * 100) + Math.round(deptEr * 100))) / 100;
  const departments = [{ code: 'NS', description: 'Nova South office', total }];
  const b = approvalBreakdown({ lines, people, departments, contractorCharged: null, totalPayroll: total });
  assert.deepEqual(b.payroll.map((p) => p.employee), ['Ann, A', 'Bee, B'], 'contractors are under Contracting, not here');
  assert.equal(b.contractorsPayroll, 122500 + 9371);
  assert.equal(b.rounding, 2, 'two cents of Fingercheck rounding, said as its own line');
  assert.equal(b.payroll.reduce((t, p) => t + p.cost, 0) + b.contractorsPayroll + b.rounding, Math.round(total * 100));
  assert.equal(b.payrollTie?.ok, true);
  assert.equal(b.payroll[0].portfolio, 'Nova South');
  assert.equal(b.payroll[0].department, 'Nova South office');
  // Names, roles, places and cost only: no employee number, no gross/tax split, nothing else about a person.
  for (const p of b.payroll) assert.deepEqual(Object.keys(p).sort(), ['cost', 'department', 'employee', 'portfolio', 'role']);
  for (const l of b.contracting) assert.deepEqual(Object.keys(l).sort(), ['billed', 'employee', 'hours', 'paid', 'portfolio', 'property', 'unit']);
});

check('approval page: a gap wider than rounding is not called rounding', () => {
  const people = [{ employee: 'Ann, A', number: '1', department: 'NS', role: 'Leasing', gross: 100, erTax: 7.65 }];
  const b = approvalBreakdown({ lines: [], people, departments: [{ code: 'NS', total: 207.65 }], contractorCharged: null, totalPayroll: 207.65 });
  assert.equal(b.rounding, 0);
  assert.deepEqual(b.payrollTie, { breakdown: 10765, page: 20765, ok: false });
  // No per-person figures (a run worked from files): no list, and no claim that it ties.
  assert.equal(approvalBreakdown({ lines: [], people: [], departments: [], contractorCharged: 0, totalPayroll: 207.65 }).payrollTie, null);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
