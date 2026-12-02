/**
 * The approval page's regular payroll by pay type and time card (lib/payroll-approval-paytypes),
 * against Fingercheck's own reports for the Nov 8 – 21 2026 payroll.
 *
 * Javier Selby's Weekly Time Card paid $1,936.98; the Payroll Preview Register had $3,480.49 gross,
 * the rest being 42 hours of on-call at $36.75 (1.5 × his $24.50) from expense requests. The portal
 * showed him about $1,800 over his time card: the on-call plus the employer tax on his whole gross.
 *
 * Run with: npm run test:approval-paytypes
 */
import assert from 'node:assert/strict';
import { approvalPayTypes, readGap, clock, payTypeName } from '../lib/payroll-approval-paytypes.ts';
import { linesFromPages, registerFromLines, keepLines, type PdfItem } from '../lib/register-lines.ts';
import { registerTies } from '../lib/preview-register.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* Jose's paid hours as Fingercheck keeps them: whole minutes (the register prints them to four places). */
const SELBY = { EmployeeID: 501, EmployeeNumber: '3719' };
const work: [string, string, number][] = [
  ['2026-11-10', 'RG1', 8 + 11 / 60], ['2026-11-11', 'RG1', 7 + 58 / 60], ['2026-11-12', 'RG1', 7 + 58 / 60], ['2026-11-13', 'RG1', 7 + 58 / 60],
  ['2026-11-16', 'RG2', 8 + 4 / 60], ['2026-11-17', 'RG2', 7 + 54 / 60], ['2026-11-18', 'RG2', 8 + 8 / 60], ['2026-11-19', 'RG2', 8 + 5 / 60],
  ['2026-11-20', 'RG2', 7 + 49 / 60], ['2026-11-20', 'OT2', 3 + 7 / 60],
];
const gas: [string, number, number][] = [
  ['2026-11-10', 8 + 11 / 60, 6.14], ['2026-11-11', 7 + 58 / 60, 5.98], ['2026-11-12', 7 + 58 / 60, 5.98], ['2026-11-13', 7 + 58 / 60, 5.98],
  ['2026-11-16', 8 + 4 / 60, 6.05], ['2026-11-17', 7 + 54 / 60, 5.93], ['2026-11-18', 8 + 8 / 60, 6.10], ['2026-11-19', 8 + 5 / 60, 6.06],
  ['2026-11-20', 10 + 56 / 60, 8.20],
];
const paidHours = [
  ...work.map(([d, code, h]) => ({ ...SELBY, DateWorked: `${d}T00:00:00`, EarningCode: code, Hours: h, Rate: 24.5, cc1Code: 'NS', JobPunch: 'NV2' })),
  ...gas.map(([d, h, a]) => ({ ...SELBY, DateWorked: `${d}T00:00:00`, EarningCode: 'Gas', Hours: h, Rate: 0.75, Amount: a, cc1Code: 'NS' })),
  // A line Fingercheck is told not to send to payroll is not on the time card's pay.
  { ...SELBY, DateWorked: '2026-11-21T00:00:00', EarningCode: 'RG2', Hours: 4, Rate: 24.5, DoNotTransferHoursToPayroll: true },
];
const data: Record<string, any[]> = {
  employees: [
    { ...SELBY, LastFirst: 'Selby, Javier', CostCenter1: 'NS', PayType: 'Hourly', EETaxType: 'W2' },
    { EmployeeID: 502, EmployeeNumber: '1013', LastFirst: 'Ostrom, Adam', CostCenter1: 'NM', PayType: 'Salary' },
    { EmployeeID: 503, EmployeeNumber: '000099', LastFirst: 'Contractor, Carl', CostCenter1: 'NS', PayType: 'Hourly' },
  ],
  rates: [{ EmployeeID: 501, RateCode: 'Base', Rate: 24.5, StartDate: '2024-01-01T00:00:00' }],
  paid_hours: paidHours,
  raw_punches: [
    { ...SELBY, Date: '2026-11-10T00:00:00', ActualTime: '2026-11-10T08:09:00', PunchType: 0, JobPunch: 'NV2', CostCenter1PunchCode: 'NS' },
    { ...SELBY, Date: '2026-11-10T00:00:00', ActualTime: '2026-11-10T17:20:00', PunchType: 1, JobPunch: 'NV2', CostCenter1PunchCode: 'NS' },
    // A day with only an in punch: the out shows as missing.
    { ...SELBY, Date: '2026-11-11T00:00:00', ActualTime: '2026-11-11T08:02:00', PunchType: 0, JobPunch: 'NV2' },
  ],
};
const people = [
  { employee: 'Selby, Javier', number: '3719', department: 'NS', gross: 3480.49, erTax: 261.94 },
  { employee: 'Ostrom, Adam', number: '1013', department: 'NM', gross: 1110, erTax: 84.91 },
  { employee: 'Contractor, Carl', number: '000099', department: 'NS', gross: 500, erTax: 0 },
];
const run = approvalPayTypes({ people, data, departments: new Map([['NS', 'NOVA SOUTH'], ['NM', 'NOVA MGMT']]),
  leaveOut: new Set(['Contractor, Carl']), fromChecks: false, periodEnd: '2026-11-21' });
const jose = run.people.find((p) => p.employee === 'Selby, Javier')!;
const line = (name: string) => jose.lines.find((l) => l.name === name);

check('contractors are left out; everyone else is listed once', () => {
  assert.deepEqual(run.people.map((p) => p.employee).sort(), ['Ostrom, Adam', 'Selby, Javier']);
});

check('Jose\'s pay types tie to his Weekly Time Card, line by line', () => {
  // Line by line, as the register pays it: 200.49 + 195.18 × 3 = $786.03 (the card's footer prices the hours once: $786.04).
  assert.equal(line('Regular 1')!.amount, 78603);
  assert.equal(line('Regular 2')!.amount, 98000);       // $980.00, 40.00 h
  assert.equal(line('Overtime 2')!.amount, 11454);      // $114.54, 3.12 h
  assert.equal(line('Gas reimbursement')!.amount, 5642); // the gas lines as paid
  assert.equal(line('Regular 2')!.hours, 40);
});

check('his time card total is $1,936.98 or within a few cents of it', () => {
  assert.ok(Math.abs(jose.listed - 193698) <= 5, `listed ${jose.listed}`);
});

check('the rest of his gross is 42 h of on-call at $36.75, not a bare difference', () => {
  assert.ok(jose.notOnCard, 'no line for the gap');
  assert.equal(jose.notOnCard!.kind, 'on_call');
  assert.equal(jose.notOnCard!.hours, 42);
  assert.equal(jose.notOnCard!.rate, 36.75);
  assert.equal(jose.notOnCard!.amount, 154350);
});

check('his pay types, the on-call and the rounding add up to his gross to the cent', () => {
  assert.equal(jose.listed + jose.notOnCard!.amount + jose.rounding, 348049);
  assert.ok(Math.abs(jose.rounding) <= 10);
  assert.equal(jose.cost, 348049 + 26194);
});

check('his hours leave gas out (it is the same hours again) and add the on-call', () => {
  assert.equal(jose.hours, Math.round((32.08 + 40 + 3.12 + 42) * 100) / 100);
});

check('a salaried person is one Salary line at their gross', () => {
  const adam = run.people.find((p) => p.employee === 'Ostrom, Adam')!;
  assert.deepEqual(adam.lines, [{ name: 'Salary', hours: 0, amount: 111000 }]);
  assert.equal(adam.notOnCard, null);
});

check('the totals by pay type add up to everyone\'s gross to the cent', () => {
  assert.equal(run.totals.lines.reduce((t, l) => t + l.amount, 0), run.totals.gross);
  assert.equal(run.totals.gross, 348049 + 111000);
  assert.ok(run.totals.lines.some((l) => l.name === 'On-call (not on the time card)' && l.amount === 154350));
});

check('the time card shows each in and out at the time written, a missing out said as missing', () => {
  const d10 = jose.days.find((d) => d.date === '2026-11-10')!;
  assert.deepEqual(d10.punches[0], { in: '8:09 AM', out: '5:20 PM', job: 'NV2', department: 'NS', hours: 9.18 });
  const d11 = jose.days.find((d) => d.date === '2026-11-11')!;
  assert.equal(d11.punches[0].in, '8:02 AM');
  assert.equal(d11.punches[0].out, null);
  assert.ok(d10.paid.some((p) => p.name === 'Regular 1' && p.amount === 20049));
  assert.ok(!jose.days.some((d) => d.date === '2026-11-21'), 'a line not sent to payroll is on the card');
});

check('a gap at the Base rate is hours typed in; anything else is a flat amount; a few cents is rounding', () => {
  assert.deepEqual(readGap(19600, 24.5, 10), { notOnCard: { kind: 'at_rate', amount: 19600, hours: 8, rate: 24.5 }, rounding: 0 });
  assert.equal(readGap(12345, 24.5, 10).notOnCard!.kind, 'other');
  assert.deepEqual(readGap(-3, 24.5, 10), { notOnCard: null, rounding: -3 });
  assert.equal(readGap(50000, null, 10).notOnCard!.kind, 'other');
  // Less than the time card is never called on-call: hours taken off or held back.
  assert.equal(readGap(-19600, 24.5, 10).notOnCard!.kind, 'held');
});

check('once processed, the pay types are the checks\' own lines, on-call with its day and job', () => {
  const processed = approvalPayTypes({ people: people.slice(0, 1), departments: new Map(), leaveOut: new Set(), fromChecks: true, periodEnd: '2026-11-21',
    data: { ...data, check_details: [
      { ...SELBY, RecordType: 'E', Code: 'RG1', Hours: 32.08, Amount: 786.04 },
      { ...SELBY, RecordType: 'E', Code: 'OC', Hours: 2, Amount: 73.5, ChargeDate: '2026-11-14T00:00:00', JobCode: 'NV6' },
      { ...SELBY, RecordType: 'T', Code: 'FED', Amount: 413.65 },
    ] } });
  const p = processed.people[0];
  assert.deepEqual(p.lines.map((l) => l.name), ['Regular 1', 'On-call']);
  assert.deepEqual(p.onCall, [{ date: '2026-11-14', job: 'NV6', hours: 2, amount: 7350 }]);
  assert.equal(p.notOnCard, null);
});

check('words: times read as written, pay types as the reports name them', () => {
  assert.equal(clock('2026-11-20T20:00:00'), '8:00 PM');
  assert.equal(clock('2026-11-20T00:05:00'), '12:05 AM');
  assert.equal(payTypeName('OT2'), 'Overtime 2');
  assert.equal(payTypeName('Gas'), 'Gas reimbursement');
  assert.equal(payTypeName('OC'), 'On-call');
});


/* ------------------------------------------- the register PDF's line items (lib/register-lines) */

/* A page laid out as Fingercheck's Payroll Preview Register lays it out (x and y as pdf.js gives them):
   the header, two people, and on a last page the Report Totals with the codes in the employee column. */
const header = (y: number): PdfItem[] => [
  { x: 14, y, str: 'Employee' }, { x: 123, y, str: 'Earnings' }, { x: 184, y, str: 'Hours' }, { x: 214, y, str: 'Rate' },
  { x: 256, y, str: 'Amount' }, { x: 316, y, str: 'Employee' }, { x: 403, y, str: 'Amount' }];
const pdfLine = (y: number, name: string, h: string, r: string, a: string, who?: string): PdfItem[] => [
  ...(who ? [{ x: 16, y, str: who }] : []), { x: 120, y, str: name }, { x: 184, y, str: h }, { x: 218, y, str: r }, { x: 265, y, str: a },
  { x: 316, y, str: 'Social Sec.' }, { x: 403, y, str: '99.99' }];
const page1: PdfItem[] = [
  ...header(575),
  ...pdfLine(551, 'Regular 1', '8.1833', '24.5000', '200.49', '3719 - Selby, Javier'),
  { x: 694, y: 549.5, str: 'Net Pay:' }, { x: 732, y: 549.2, str: '1500.13' },
  { x: 694, y: 539.4, str: 'Check' }, { x: 732, y: 539.4, str: '0.0' },
  ...pdfLine(543, 'Gas Reimburseme', '8.1833', '0.7500', '6.14'),
  { x: 16, y: 535, str: '11/08/26 - 11/21/26' },   // the period, in the employee column: not a person
  ...pdfLine(535, 'On Call', '2.0000', '36.7500', '73.50'),
  ...pdfLine(527, 'On Call', '40.0000', '36.7500', '1,470.00'),
  { x: 107, y: 420.6, str: 'Total Earning' }, { x: 193, y: 418, str: '52.1833' }, { x: 265, y: 418, str: '1750.13' },
  { x: 316, y: 418, str: 'Total EE Tax' }, { x: 403, y: 418, str: '200.00' }, { x: 454, y: 418, str: 'Total ER Tax' },
  { x: 564, y: 418, str: '133.89' }, { x: 603, y: 418, str: 'Total Deductions' }, { x: 667, y: 418, str: '50.00' },
  ...pdfLine(400, 'Salary', '0', '2,000.0000', '2,000.00', '0003 - Dumont, Alvaro'),
  { x: 694, y: 398.5, str: 'Net Pay:' }, { x: 732, y: 398.2, str: '1600.39' },
  { x: 107, y: 390.6, str: 'Total Earning' }, { x: 193, y: 388, str: '0.0' }, { x: 265, y: 388, str: '2000.00' },
  { x: 316, y: 388, str: 'Total EE Tax' }, { x: 403, y: 388, str: '399.61' }, { x: 454, y: 388, str: 'Total ER Tax' },
  { x: 564, y: 388, str: '153.00' }, { x: 603, y: 388, str: 'Total Deductions' }, { x: 667, y: 388, str: '0.0' },
];
const page2: PdfItem[] = [
  ...header(575),
  { x: 23, y: 415, str: 'Report Totals' }, { x: 106, y: 415, str: 'RG1' }, { x: 185, y: 415, str: '8.1833' }, { x: 248, y: 415, str: '200.49' },
  { x: 695, y: 415.1, str: 'NetPay:' }, { x: 728, y: 414.4, str: '3100.52' },
  { x: 106, y: 407, str: 'Gas' }, { x: 185, y: 407, str: '8.1833' }, { x: 248, y: 407, str: '6.14' },
  { x: 106, y: 399, str: 'On Call' }, { x: 185, y: 399, str: '42.0000' }, { x: 248, y: 399, str: '1543.50' },
  { x: 106, y: 391, str: 'SA' }, { x: 185, y: 391, str: '0.0' }, { x: 248, y: 391, str: '2000.00' },
  { x: 106, y: 331, str: 'Total Earnings' }, { x: 184, y: 328.4, str: '58.3666' }, { x: 256, y: 328.4, str: '3750.13' },
  { x: 316, y: 328.4, str: 'Total EE Tax' }, { x: 403, y: 328.4, str: '599.61' }, { x: 460, y: 328.4, str: 'Total ER Tax' },
  { x: 564, y: 328.4, str: '286.89' }, { x: 603, y: 328.4, str: 'Total Deductions' }, { x: 647, y: 328.4, str: '50.00' },
];
const pdf = linesFromPages([page1, page2]);

check('the register PDF: each person and their lines, the period not taken for a person', () => {
  assert.deepEqual(pdf.problems, []);
  assert.deepEqual(pdf.people.map((p) => [p.number, p.name, p.lines.length, p.total]), [['3719', 'Selby, Javier', 4, 175013], ['0003', 'Dumont, Alvaro', 1, 200000]]);
  assert.deepEqual(pdf.people[0].lines[1], { name: 'Gas reimbursement', hours: 8.1833, rate: 0.75, amount: 614 });
  assert.equal(pdf.people[0].lines[3].amount, 147000);
  assert.equal(pdf.reportTotal, 375013);
  assert.deepEqual(pdf.reportTotals.map((t) => t.name), ['RG1', 'Gas', 'On Call', 'SA']);
});

check('the register PDF is refused when a person’s lines miss their Total Earning, or a code its report total', () => {
  const short = page1.map((i) => (i.str === '1,470.00' ? { ...i, str: '1,460.00' } : i));
  const r = linesFromPages([short, page2]);
  assert.ok(r.problems.some((p) => /Selby, Javier: the lines come to \$1740\.13/.test(p)), r.problems.join(' | '));
  assert.ok(r.problems.some((p) => /On-call: the lines come to \$1533\.50/.test(p)), r.problems.join(' | '));
});

check('the PDF alone is the whole register: every check’s gross, taxes, deductions and net, tied to the report’s totals', () => {
  const { rows, totals } = registerFromLines(pdf);
  const jose = rows[0];
  assert.deepEqual([jose.number, jose.gross, jose.eeTax, jose.erTax, jose.deductions, jose.net], ['3719', 1750.13, 200, 133.89, 50, 1500.13]);
  // Hours paid by the hour and on-call; gas is the same hours again, so it is left out.
  assert.equal(jose.hours, 50.1833);
  assert.equal(rows[1].net, 1600.39);
  assert.deepEqual([totals.checks, totals.gross, totals.eeTax, totals.erTax, totals.deductions, totals.net], [2, 3750.13, 599.61, 286.89, 50, 3100.52]);
  assert.ok(registerTies(rows as any, totals as any).ok);
});

check('the PDF is refused when everyone’s tax or net does not add up to the report’s own total', () => {
  const off = page2.map((i) => (i.str === '286.89' ? { ...i, str: '286.90' } : i));
  const r = linesFromPages([page1, off]);
  assert.ok(r.problems.some((p) => /employer tax comes to \$286\.89; the report’s total is \$286\.90/.test(p)), r.problems.join(' | '));
  const noNet = page1.filter((i) => i.str !== '1600.39');
  assert.ok(linesFromPages([noNet, page2]).problems.some((p) => /No net pay was found for Dumont, Alvaro/.test(p)));
});

check('a newer .xls keeps each person’s lines only while they still add up to the new gross', () => {
  const prior = [{ number: '3719', gross: 1750.13, lines: pdf.people[0].lines }, { number: '0003', gross: 2000, lines: pdf.people[1].lines }];
  const k = keepLines(prior, [{ number: '3719', gross: 1750.13 }, { number: '0003', gross: 2100 }]);
  assert.equal(k.count, 1);
  assert.ok(k.rows[0].lines?.length === 4 && !k.rows[1].lines);
});

check('with the register’s lines: on-call is the register’s own, not guessed, and set against the time card', () => {
  const lines = new Map(pdf.people.map((p) => [p.number.replace(/^0+(?=\d)/, ''), p.lines]));
  const r = approvalPayTypes({ people: [{ employee: 'Selby, Javier', number: '3719', department: 'NS', gross: 1750.13, erTax: 100 }],
    data: { ...data, paid_hours: paidHours.filter((p) => p.DateWorked.startsWith('2026-11-10')) },
    departments: new Map(), leaveOut: new Set(), fromChecks: false, periodEnd: '2026-11-21', registerLines: lines });
  const j = r.people[0];
  assert.equal(j.source, 'register');
  assert.equal(j.notOnCard, null);
  const oc = j.compare!.find((c) => c.name === 'On-call')!;
  assert.deepEqual([oc.cardHours, oc.hours, oc.amount, oc.differs, oc.extra], [0, 42, 154350, true, 154350]);
  assert.match(oc.note!, /Not on the time card: 42\.00 h of on-call/);
  const rg = j.compare!.find((c) => c.name === 'Regular 1')!;
  assert.equal(rg.differs, false);
  assert.equal(j.extra, 154350);
  assert.equal(j.listed + j.rounding, j.gross);
  assert.equal(r.totals.cardHours['Regular 1'], 8.18);
});

/* Alvaro Dumont (owner, Nov 24 2026): a $2,000 salary, and he punches. Fingercheck pays his punched hours
   $0.00; the page priced 71 of them at his $2,000 Base as if by the hour and showed $140,366.60 "not paid". */
const ALVARO = { EmployeeID: 777, EmployeeNumber: '0003' };
const alonsoData: Record<string, any[]> = {
  employees: [{ ...ALVARO, LastFirst: 'Dumont, Alvaro', CostCenter1: 'SPM1', PayType: 'Hourly' }],
  rates: [{ EmployeeID: 777, RateCode: 'Base', Rate: 2000, StartDate: '2024-01-01T00:00:00' }],
  paid_hours: [
    { ...ALVARO, DateWorked: '2026-11-09T00:00:00', EarningCode: 'RG1', Hours: 36.52, Rate: 0 },
    { ...ALVARO, DateWorked: '2026-11-16T00:00:00', EarningCode: 'RG2', Hours: 34.67, Rate: 0 },
  ],
};
const alvaro = [{ employee: 'Dumont, Alvaro', number: '0003', department: 'SPM1', gross: 2000, erTax: 153 }];

check('a salaried person who punches: no hours priced at the salary, and nothing said to be unpaid', () => {
  const r = approvalPayTypes({ people: alvaro, data: alonsoData, departments: new Map(), leaveOut: new Set(), fromChecks: false, periodEnd: '2026-11-21' });
  const a = r.people[0];
  assert.equal(a.notOnCard, null);
  assert.equal(a.extra, 0);
  assert.ok(a.lines.some((l) => l.name === 'Salary' && l.amount === 200000), JSON.stringify(a.lines));
  assert.equal(a.listed + a.rounding, 200000);
  assert.ok(Math.abs(a.rounding) === 0);
});

check('with the register’s lines, his salary is the register’s and his punched hours are said as paid by salary', () => {
  const r = approvalPayTypes({ people: alvaro, data: alonsoData, departments: new Map(), leaveOut: new Set(), fromChecks: false,
    periodEnd: '2026-11-21', registerLines: new Map([['3', pdf.people[1].lines]]) });
  const a = r.people[0];
  assert.equal(a.extra, 0);
  assert.ok(!a.compare!.some((c) => c.differs), JSON.stringify(a.compare));
  assert.equal(a.compare!.find((c) => c.name === 'Regular 1')!.note, 'Punched, but paid by salary, not by the hour');
});

/* Every payroll's register is laid out by what was paid (owner, Nov 24 2026): a person with many lines
   runs on to the next page, a pay type this register never had appears, the columns sit a little
   elsewhere. None of that may change what is read. */
check('a register laid out differently reads the same: a person carried onto the next page, a new pay type, columns moved', () => {
  const dx = 9;   // every column a little to the right on these pages
  const shift = (items: PdfItem[], y0: number) => items.map((i) => ({ ...i, x: i.x + dx, y: i.y - y0 }));
  const first: PdfItem[] = shift([
    ...header(575),
    ...pdfLine(551, 'Regular 1', '8.0000', '20.0000', '160.00', '0101 - Long, Person'),
    { x: 694, y: 549.5, str: 'Net Pay:' }, { x: 732, y: 549.2, str: '500.00' },
    ...pdfLine(543, 'Holiday', '8.0000', '20.0000', '160.00'),
  ], 0);
  const second: PdfItem[] = shift([
    ...header(575),
    // No name on this page: the lines are still Long, Person's, until their Total Earning.
    ...pdfLine(551, 'Bonus', '0', '250.0000', '250.00'),
    { x: 107, y: 520.6, str: 'Total Earning' }, { x: 193, y: 518, str: '16.0' }, { x: 265, y: 518, str: '570.00' },
    { x: 316, y: 518, str: 'Total EE Tax' }, { x: 403, y: 518, str: '50.00' }, { x: 454, y: 518, str: 'Total ER Tax' },
    { x: 564, y: 518, str: '43.61' }, { x: 603, y: 518, str: 'Total Deductions' }, { x: 667, y: 518, str: '20.00' },
    { x: 23, y: 415, str: 'Report Totals' }, { x: 106, y: 415, str: 'RG1' }, { x: 185, y: 415, str: '8.0' }, { x: 248, y: 415, str: '160.00' },
    { x: 695, y: 415.1, str: 'NetPay:' }, { x: 728, y: 414.4, str: '500.00' },
    { x: 106, y: 407, str: 'HO' }, { x: 185, y: 407, str: '8.0' }, { x: 248, y: 407, str: '160.00' },
    { x: 106, y: 399, str: 'Bonus' }, { x: 185, y: 399, str: '0.0' }, { x: 248, y: 399, str: '250.00' },
    { x: 106, y: 331, str: 'Total Earnings' }, { x: 184, y: 328.4, str: '16.0' }, { x: 256, y: 328.4, str: '570.00' },
    { x: 316, y: 328.4, str: 'Total EE Tax' }, { x: 403, y: 328.4, str: '50.00' }, { x: 460, y: 328.4, str: 'Total ER Tax' },
    { x: 564, y: 328.4, str: '43.61' }, { x: 603, y: 328.4, str: 'Total Deductions' }, { x: 647, y: 328.4, str: '20.00' },
  ], 0);
  const r = linesFromPages([first, second]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.people.length, 1);
  assert.deepEqual(r.people[0].lines.map((l) => [l.name, l.amount]), [['Regular 1', 16000], ['Holiday', 16000], ['Bonus', 25000]]);
  const { rows, totals } = registerFromLines(r);
  assert.deepEqual([rows[0].gross, rows[0].net, rows[0].erTax, totals.gross], [570, 500, 43.61, 570]);
});

check('a register the reader gets wrong is refused, never read short: a line dropped leaves the totals apart', () => {
  const lost = page1.filter((i) => !(i.y === 527));   // one of Jose's on-call lines missing
  assert.ok(linesFromPages([lost, page2]).problems.length > 0);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
