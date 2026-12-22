/**
 * The Preview register as a source of exact figures, and what an estimate
 * says about what it cannot see.
 *
 * Run with: npm run test:register
 * With REGISTER_SAMPLE=<path to Check Reg.xls> it also reads Fingercheck's own file.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRegister, registerTies, inputsFromRegister, splitEmployee, contractorDifferences, explainGap, parseOnCall, parseAccept, withOnCall, onCallAgainstChecks } from '../lib/preview-register.ts';
import { signOffFixedAfter, figuresConfirmedByApproval } from '../lib/payroll-guide.ts';
import { inputsFromSnapshot, isOnCallCode } from '../lib/fingercheck-inputs.ts';
import { pullSummary, hasChecks } from '../lib/fingercheck-classify.ts';
import { figures, packetEmail, packetSummary, packetWorkbook } from '../lib/payroll-packet.ts';
import { approvedCents, finalAgainstApproved, finalBreakdown } from '../lib/payroll-final-changes.ts';
import { readXlsRows } from '../lib/xls-read.ts';
import { gapAudit } from '../lib/payroll-gap-audit.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const HEADER = [' ', 'Employee', 'Type', 'Total<br>Hours', 'Gross Pay', 'Deductions', 'EE Taxes', 'ER Taxes', 'Direct<br>Deposit', 'Net Pay'];
const sheet = [
  HEADER,
  [-1, 'Quist, Axel   - 000070', 'Standard', 101.15, 2124.15, 0, 0, 0, 2124.15, 2124.15],
  [-2, 'Torrisi, Emilio Ferro F - 0039', 'Standard', 94.67, 2142.17, 107.11, 200, 223.85, 1800, 1835.06],
  [-3, 'Bardo, Paloma   - 6795', 'Standard', 79.13, 1823.71, 0, 150, 139.51, 1600, 1673.71],
  [-4, 'Faraday Benton, Ernesto   - 6798', 'Standard', 78.8, 2120, -225.07, 150, 150.7, 2000, 2195.07],
  [-5, 'Redd Pike, Rowan   - 0064', 'Standard', 0, 2100, 0, 0, 0, 2100, 2100],
  ['5', '5', null, '353.75', '10310.03', '-117.96', '500', '514.06', '9624.15', '9927.99'],
];

check('employee and number split on the last " - ", leading zeros kept', () => {
  assert.deepEqual(splitEmployee('Quist, Axel   - 000070'), { name: 'Quist, Axel', number: '000070' });
  assert.deepEqual(splitEmployee('Torrisi, Emilio Ferro F - 0039'), { name: 'Torrisi, Emilio Ferro F', number: '0039' });
});
const parsed = parseRegister(sheet);
check('the register reads: one row per check, the last row is the totals, negative deductions keep their sign', () => {
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.rows.length, 5);
  assert.equal(parsed.totals!.gross, 10310.03);
  assert.equal(parsed.totals!.erTax, 514.06);
  assert.equal(parsed.rows[3].deductions, -225.07);
  assert.ok(registerTies(parsed.rows, parsed.totals).ok);
});
check('a register whose rows do not add up to its totals row does not tie', () => {
  const bad = parseRegister([...sheet.slice(0, -1), ['5', '5', null, '0', '10310.04', '0', '0', '514.06', '0', '0']]);
  assert.equal(registerTies(bad.rows, bad.totals).ok, false);
});

const E = (id: number, num: string, name: string, cc1: string, cc2: string, extra: any = {}) =>
  ({ EmployeeID: id, EmployeeNumber: num, LastFirst: name, CostCenter1: cc1, CostCenter2: cc2, PayType: 'Hourly', EETaxType: 'W2', ...extra });
const employees = [
  E(1, '000070', 'Quist, Axel', 'NM', 'Contractor', { EETaxType: 'NEC1099' }),
  E(2, '0039', 'Torrisi, Emilio ferro F', 'SP M5', 'Maintenance'),
  E(3, '6795', 'Bardo, Paloma', 'NM', 'PM'),
  E(4, '6798', 'Faraday benton, Ernesto', 'SP M3', 'Maintenance'),
  E(5, '0064', 'Redd pike, Rowan', 'NM', 'Tub', { EETaxType: 'NEC1099' }),
];
const ph = (id: number, cc1: string, cc2: string, h: number, code = 'RG1') =>
  ({ TimeClockPaidHourID: Math.random(), EmployeeID: id, LastFirst: '', EarningCode: code, Hours: h,
    DateWorked: '2026-10-12', cc1Code: cc1, cc2Code: cc2 });
const data = {
  employees,
  paid_hours: [ph(1, 'NM', 'Contractor', 10), ph(2, 'SP M5', 'Maintenance', 60), ph(2, 'SP M6', 'Maintenance', 20),
    ph(3, 'NM', 'CT Office', 40), ph(4, 'SP M3', 'Maintenance', 78.8)],
};
const est = inputsFromSnapshot({ mode: 'estimate', data, period_end: '2026-10-24' }, { otMultiplier: 1.5, managerNames: ['Paloma Bardo'] });
const fromReg = inputsFromRegister(est, data, parsed, { managerNames: ['Paloma Bardo'] });

check('departments: register pay in the department the hours sit in; no hours → home department', () => {
  const d = Object.fromEntries(fromReg.bySource.department.map((x: any) => [x.code, x.gross]));
  assert.equal(d['SP M3'], 2120);
  assert.equal(d['NM'], 6047.86);    // 2124.15 + 1823.71 + 2100: Quist's hours, Bardo's hours, Redd Pike by home
});
check('hours in two departments: pay split by hours to the cent, and said', () => {
  const d = Object.fromEntries(fromReg.bySource.department.map((x: any) => [x.code, x]));
  assert.equal(d['SP M5'].gross, 1606.63);           // 2142.17 × 60/80
  assert.equal(d['SP M6'].gross, 535.54);            // the rest, so the two add back to 2142.17
  assert.equal(Math.round((d['SP M5'].erTax + d['SP M6'].erTax) * 100), 22385);
  assert.equal(fromReg.splits.length, 1);
  assert.match(fromReg.splits[0].name, /Torrisi/);
});
check('property managers: PM by position — whatever the hours say — and by the owner’s setting', () => {
  assert.deepEqual(fromReg.bySource.property_manager.map((p: any) => [p.name, p.gross, p.erTax]),
    [['Paloma Bardo', 1823.71, 139.51]]);
  const withSetting = inputsFromRegister(est, data, parsed, { managerNames: [], billAs: new Map([['4', 'PM']]) });
  assert.equal(withSetting.bySource.property_manager.length, 2);
});
check('contractors stay on punches; the register only checks them', () => {
  assert.deepEqual(fromReg.bySource.contractor, est.bySource.contractor);
  // As Fingercheck pays: RG at the Base rate, OT at half again, gas as paid — no weekly overtime premium.
  const cdata = { employees, paid_hours: [
    { EmployeeID: 1, EarningCode: 'RG1', Hours: 50, DateWorked: '2026-10-12', cc2Code: 'Contractor' },
    { EmployeeID: 1, EarningCode: 'RG2', Hours: 50, DateWorked: '2026-10-19', cc2Code: 'Contractor' },
    { EmployeeID: 1, EarningCode: 'Gas', Hours: 0, Amount: 24.15, DateWorked: '2026-10-19', cc2Code: 'Contractor' }] };
  const diffs = contractorDifferences(parsed.rows, cdata, () => 21);
  assert.deepEqual(diffs.map((x) => [x.punches, x.difference]), [[2124.15, 0]]);
});
check('tie-out: register totals to the cent and every employee found, or the run is held', () => {
  assert.ok(fromReg.checks.every((c) => c.ok));
  const missing = inputsFromRegister(est, { ...data, employees: employees.slice(0, 4) }, parsed, { managerNames: [] });
  const found = missing.checks.find((c) => /found in Fingercheck/.test(c.label))!;
  assert.equal(found.ok, false);
  assert.match(found.note!, /0064/);
  assert.equal(missing.checks.find((c) => /gross/.test(c.label))!.ok, false);   // its pay is then missing too
});

check('an earlier punch paid with this run counts in the register check and is billed as the contractor’s', () => {
  const cdata: any = { employees, paid_hours: [
    { EmployeeID: 1, EarningCode: 'RG1', Hours: 100, DateWorked: '2026-10-12', cc1Code: 'NM', cc2Code: 'Contractor', JobPunch: 'A1' }],
    carried_hours: [{ TimeClockPaidHourID: 77, EmployeeID: 1, LastFirst: 'Quist, Axel', EarningCode: 'RG1', Hours: 4,
      DateWorked: '2026-09-30', cc1Code: 'NM', cc2Code: 'Contractor', JobPunch: 'A1', carried: 'pay_with_payroll' }] };
  const diffs = contractorDifferences(parsed.rows, cdata, () => 20.2125);
  // 104 hours at 20.2125 = 2102.10; without the carried 4 hours it would be 2021.25.
  assert.equal(diffs[0].punches, 2102.1);
  const e = inputsFromSnapshot({ mode: 'estimate', data: cdata, period_end: '2026-10-24' }, { otMultiplier: 1.5, managerNames: [] });
  const carried = e.bySource.contractor.find((r: any) => r.rowKey === 'ph:77');
  assert.ok(carried, 'the carried punch is a contractor row');
  assert.equal(carried.date, '2026-09-30');
  assert.equal(carried.hours, 4);
});
check('processed checks: an earlier punch on this run’s check is matched to its hour, not reported as unplaced', () => {
  const cdata: any = { employees,
    carried_hours: [{ EmployeeID: 1, EarningCode: 'RG1', Hours: 4.25, DateWorked: '2026-09-30', cc2Code: 'Contractor', JobPunch: 'A1' }],
    check_details: [{ CheckHeaderID: 1, SourceRecordID: 1, EmployeeID: 1, RecordType: 'E', Code: 'RG1', CodeType: 'GROSS',
      Rate: 20, Hours: 4.25, Amount: 85, CC1Code: 'NM', CC2Code: 'Contractor', JobCode: 'A1', ChargeDate: '2026-09-30' }],
    checks: [{ CheckHeaderID: 1, EmployeeID: 1, GrossAmount: 85, TotalEmployerTaxes: 0, CheckDate: '2026-10-27' }] };
  const a = inputsFromSnapshot({ mode: 'actual', data: cdata, period_end: '2026-10-24' }, { otMultiplier: 1.5, managerNames: [] });
  assert.equal(a.bySource.contractor.length, 1);
  assert.ok(!a.unmatched.some((u) => /no paid hour behind it/.test(u)), a.unmatched.join('; '));
});
check('contractor on-call: never on the contractor bill; in a property’s department it stays with that department', () => {
  const line = (cc1: string, code: string, amt: number, id = 1) => ({ CheckHeaderID: 1, SourceRecordID: Math.random(), EmployeeID: id,
    RecordType: 'E', Code: code, CodeType: 'GROSS', Rate: amt, Hours: 1, Amount: amt, CC1Code: cc1, CC2Code: 'Contractor',
    JobCode: 'A1', ChargeDate: '2026-10-12' });
  const cdata: any = { employees, paid_hours: [{ EmployeeID: 1, EarningCode: 'RG1', Hours: 1, DateWorked: '2026-10-12', cc2Code: 'Contractor', JobPunch: 'A1' }],
    check_details: [line('NM', 'RG1', 20), line('SP M5', 'OC', 50)],
    checks: [{ CheckHeaderID: 1, EmployeeID: 1, GrossAmount: 70, TotalEmployerTaxes: 0, CheckDate: '2026-10-27' }] };
  const a = inputsFromSnapshot({ mode: 'actual', data: cdata, period_end: '2026-10-24' }, { otMultiplier: 1.5, managerNames: [] });
  assert.deepEqual(a.bySource.contractor.map((r: any) => r.item), ['RG1']);
  const dept = Object.fromEntries(a.bySource.department.map((d: any) => [d.code, d.gross]));
  assert.equal(dept['SP M5'], 50);     // the owner's department carries it
  assert.ok(a.checks.find((c) => /on-call/.test(c.label))!.ok);
});
check('contractor on-call in Nova’s department holds the run: Nova never pays on-call', () => {
  const cdata: any = { employees, check_details: [{ CheckHeaderID: 1, SourceRecordID: 1, EmployeeID: 1, RecordType: 'E', Code: 'OC',
      CodeType: 'GROSS', Amount: 60, Hours: 1, CC1Code: 'NM', CC2Code: 'Contractor', JobCode: 'A1', ChargeDate: '2026-10-14' }],
    checks: [{ CheckHeaderID: 1, EmployeeID: 1, GrossAmount: 60, TotalEmployerTaxes: 0, CheckDate: '2026-10-27' }] };
  const a = inputsFromSnapshot({ mode: 'actual', data: cdata, period_end: '2026-10-24' }, { otMultiplier: 1.5, managerNames: [] });
  const c = a.checks.find((x) => /on-call/.test(x.label))!;
  assert.equal(c.ok, false);
  assert.equal(c.billed, 60);
  assert.match(c.note!, /Axel Quist 2026-10-14 at A1 \$60\.00/);
  assert.equal(a.bySource.contractor.length, 0);
});

check('a contractor who does not match: every punch as hours × rate, and the gap said as what it looks like', () => {
  // Nov 23 2026, as on live: 69.1331 h at $26 on the time cards; the register pays 76.6331 h, $2,089.99.
  const hours = [7.3167, 7.6, 7.8833, 6.7333, 0.5333, 7.2333, 7.5333, 8.1333, 8.4833, 7.6833];
  const cdata: any = { employees: [E(7, '0063', 'Doe, Jo', 'NM', 'Contractor', { EETaxType: 'NEC1099' })],
    paid_hours: hours.map((h, i) => ({ EmployeeID: 7, EarningCode: i < 5 ? 'RG1' : 'RG2', Hours: h,
      DateWorked: `2026-11-${String(9 + i).padStart(2, '0')}`, cc2Code: 'Contractor', JobPunch: 'SP19' })) };
  const reg = [{ name: 'Doe, Jo', number: '0063', type: 'Standard', hours: 76.6331, gross: 2089.99, deductions: 0,
    eeTax: 0, erTax: 0, directDeposit: 2089.99, net: 2089.99 }];
  const [d] = contractorDifferences(reg, cdata, () => 26);
  assert.equal(d.punches, 1797.46);
  assert.equal(d.difference, 292.53);
  assert.equal(d.lines.length, 10);
  assert.deepEqual([d.lines[0].hours, d.lines[0].rate, d.lines[0].times, d.lines[0].amount], [7.3167, 26, 1, 190.23]);
  assert.equal(d.punchHours, 69.13);
  // A 1099 is never paid overtime: extra hours at time and a half are on-call, from expense requests (owner, Nov 23 2026).
  assert.match(d.explain[0], /7\.5 h more than the time cards, paid at about \$39\.00 an hour \(\$26\.00 × 1\.5: on-call\)/);
  assert.match(d.explain[1], /Jo Doe’s approved expense requests in Fingercheck \(on-call\)/);
  assert.match(d.explain[1], /never on the contractor back bill/);
  // On a W-2 the same gap may be overtime as well.
  const w2 = explainGap({ name: 'A', difference: 292.53, registerHours: 76.6331, punchHours: 69.1331, rate: 26 });
  assert.match(w2[0], /on-call or overtime/);
});
check('with the register PDF’s lines, a contractor gap that is the on-call on the register is accounted for, no mark needed', () => {
  // The same contractor, now with the Payroll Preview Register's own lines (Nov 24 2026): ten punched lines
  // and six On Call lines, 7.5 h at $39.00. Fingercheck rounds each line, so the regular pay is $0.03 over.
  const hours = [7.3167, 7.6, 7.8833, 6.7333, 0.5333, 7.2333, 7.5333, 8.1333, 8.4833, 7.6833];
  const cdata: any = { employees: [E(7, '0063', 'Doe, Jo', 'NM', 'Contractor', { EETaxType: 'NEC1099' })],
    paid_hours: hours.map((h, i) => ({ EmployeeID: 7, EarningCode: i < 5 ? 'RG1' : 'RG2', Hours: h,
      DateWorked: `2026-11-${String(9 + i).padStart(2, '0')}`, cc2Code: 'Contractor', JobPunch: 'SP19' })) };
  const regular = [19023, 19760, 20497, 17507, 1387, 18807, 19587, 21147, 22057, 19977];
  const lines = [...regular.map((a, i) => ({ name: i < 5 ? 'Regular 1' : 'Regular 2', hours: hours[i], rate: 26, amount: a })),
    ...[1, 1, 1, 1, 1, 2.5].map((h) => ({ name: 'On-call', hours: h, rate: 39, amount: Math.round(h * 3900) }))];
  const reg = [{ name: 'Doe, Jo', number: '0063', type: 'Standard', hours: 76.6331, gross: 2089.99, deductions: 0,
    eeTax: 0, erTax: 0, directDeposit: 2089.99, net: 2089.99, lines }];
  const [d] = contractorDifferences(reg as any, cdata, () => 26);
  assert.equal(d.difference, 292.53);
  assert.equal(d.onCallOnRegister, 29250);
  assert.equal(d.onCallExplains, true);
  assert.match(d.explain[0], /^On-call: \$292\.50 on the register \(7\.5 h\), from Jo Doe’s expense requests/);
  assert.match(d.explain[d.explain.length - 1], /whole gap is the on-call on the register’s own lines/);
  // No mark at the register: it is explained all the same, so the step and the alert are clear.
  assert.equal(withOnCall([d], [])[0].explained, true);

  // A gap that is not on-call is named by the pay type it is in, and still holds the run.
  const short = [{ ...reg[0], gross: 2089.99 - 13.87 + 300, lines: [...lines.filter((l) => l.amount !== 1387 && l.name !== 'On-call'),
    { name: 'Bonus', hours: 0, rate: 300, amount: 30000 }, ...lines.filter((l) => l.name === 'On-call')] }];
  const [e] = contractorDifferences(short as any, cdata, () => 26);
  assert.equal(e.onCallExplains, false);
  assert.equal(withOnCall([e], [])[0].explained, false);
  assert.ok(e.explain.some((t) => /^Bonus: \$300\.00 on the register, not on any punch: typed in at Payroll Entry/.test(t)), e.explain.join(' | '));
  assert.ok(e.explain.some((t) => /^Regular 1: \$767\.87 on the register \(29\.53 h\), \$781\.74 on the punches \(30\.07 h\)/.test(t)), e.explain.join(' | '));
});
check('holiday pay on the register is standard pay: it accounts for the gap and holds nothing (Dec 7 2026)', () => {
  const cdata: any = { employees: [E(7, '0063', 'Doe, Jo', 'NM', 'Contractor', { EETaxType: 'NEC1099' })],
    paid_hours: [{ EmployeeID: 7, EarningCode: 'RG1', Hours: 40, DateWorked: '2026-11-23', cc2Code: 'Contractor', JobPunch: 'SP19' }] };
  const lines = [{ name: 'Regular 1', hours: 40, rate: 20, amount: 80000 }, { name: 'Holiday', hours: 8, rate: 20, amount: 16000 }];
  const reg = [{ name: 'Doe, Jo', number: '0063', type: 'Standard', hours: 48, gross: 960, deductions: 0,
    eeTax: 0, erTax: 0, directDeposit: 960, net: 960, lines }];
  const [d] = contractorDifferences(reg as any, cdata, () => 20);
  assert.equal(d.difference, 160);
  assert.equal(d.holidayOnRegister, 16000);
  assert.equal(d.onCallExplains, true);
  assert.equal(withOnCall([d], [])[0].explained, true);
  assert.match(d.explain[0], /^Holiday: \$160\.00 on the register \(8 h\): standard holiday pay/);
  assert.match(d.explain[d.explain.length - 1], /whole gap is the holiday pay/);
  // Holiday and on-call together, to five cents.
  const both = [{ ...reg[0], gross: 960 + 39, lines: [...lines, { name: 'On-call', hours: 1, rate: 39, amount: 3900 }] }];
  assert.equal(contractorDifferences(both as any, cdata, () => 20)[0].onCallExplains, true);
  // Anything beyond the holiday still holds the run.
  const more = [{ ...reg[0], gross: 960 + 50, lines: [...lines, { name: 'Bonus', hours: 0, rate: 50, amount: 5000 }] }];
  assert.equal(contractorDifferences(more as any, cdata, () => 20)[0].onCallExplains, false);
});
check('the gap said: same hours means money (a flat amount, or hours at the rate); nothing to say when it ties', () => {
  assert.deepEqual(explainGap({ name: 'A', difference: 0.03, registerHours: 10, punchHours: 10, rate: 20 }), []);
  assert.match(explainGap({ name: 'A', difference: 660, registerHours: 10, punchHours: 10, rate: 22 })[0], /flat amount of \$660\.00/);
  assert.match(explainGap({ name: 'A', difference: 660, registerHours: 10, punchHours: 10, rate: 22 })[0], /also exactly 30 h at their \$22\.00 rate/);
  assert.ok(!/also exactly/.test(explainGap({ name: 'A', difference: 292.53, registerHours: 10, punchHours: 10, rate: 26 })[0]));
  assert.match(explainGap({ name: 'A', difference: -40, registerHours: 8, punchHours: 10, rate: 20 })[0], /2 h fewer .* \(their Base rate\)/);
  assert.match(explainGap({ name: 'A', difference: -40, registerHours: 8, punchHours: 10, rate: 20 })[1], /not being paid/);
  // An earlier punch brought in is marked in the working.
  const cdata: any = { employees, paid_hours: [], carried_hours: [{ EmployeeID: 1, EarningCode: 'RG1', Hours: 2, DateWorked: '2026-09-30', cc2Code: 'Contractor' }] };
  const [c] = contractorDifferences(parsed.rows, cdata, () => 20);
  assert.equal(c.lines[0].carried, true);
});
check('a sign-off change marked done after the register was loaded asks for a new register', () => {
  const ex = { confirmRows: [{ answer: 'needs_change', fixedAt: '2026-11-23T20:30:00Z' }, { answer: 'needs_change', fixedAt: null },
    { answer: 'needs_change', fixedAt: '2026-11-23T17:00:00Z' }, { answer: 'correct', fixedAt: null }] };
  assert.equal(signOffFixedAfter(ex, '2026-11-23T18:24:44Z'), 1);
  assert.equal(signOffFixedAfter(ex, '2026-11-23T21:00:00Z'), 0);
  assert.equal(signOffFixedAfter(ex, null), 0);
});

check('a register gap marked as on-call stops holding the step only while it is that amount, to the cent', () => {
  const diff = (n: number) => ({ name: 'Doe, Jo', number: '0063', register: 2089.99, punches: 2089.99 - n, difference: n,
    registerHours: 0, punchHours: 0, lines: [], explain: [] });
  const mark = parseOnCall('63', JSON.stringify({ cents: 29253, by: 'u1', at: '2026-11-23T21:00:00Z' }))!;
  assert.equal(mark.cents, 29253);
  assert.equal(parseOnCall('63', 'not json'), null);
  assert.equal(withOnCall([diff(292.53)], [mark])[0].explained, true);      // '0063' and '63' are the same person
  assert.equal(withOnCall([diff(292.54)], [mark])[0].explained, false);     // a new register, a new gap
  assert.equal(withOnCall([diff(292.53)], [])[0].explained, false);
  assert.ok(withOnCall([diff(292.54)], [mark])[0].onCall);                  // the mark is still shown, as not explaining it
});
check('after processing: each on-call mark is held to the on-call on that person’s checks', () => {
  const marks = [parseOnCall('0063', JSON.stringify({ cents: 29253, at: 'x' }))!, parseOnCall('0074', JSON.stringify({ cents: 66000, at: 'x' }))!];
  const ok = onCallAgainstChecks(marks, [{ number: '63', name: 'Doe, Jo', cents: 29253 }, { number: '0074', name: 'Roe, Al', cents: 66000 }], (n) => n);
  assert.equal(ok.ok, true);
  assert.match(ok.note, /Doe, Jo: \$292\.53 on-call on the checks, as marked/);
  const off = onCallAgainstChecks(marks, [{ number: '0063', name: 'Doe, Jo', cents: 19500 }], (n) => `employee ${n}`);
  assert.equal(off.ok, false);
  assert.equal(off.difference, -757.53);
  assert.match(off.note, /Doe, Jo: marked \$292\.53 on-call at the register, the checks pay \$195\.00 on-call/);
  assert.match(off.note, /employee 0074: marked \$660\.00 on-call at the register, the checks pay \$0\.00/);
  // Nov 24 2026, live: the mark was the whole gap, $292.53, which is $292.50 of on-call and 3 cents of Fingercheck rounding.
  const rounded = onCallAgainstChecks([marks[0]], [{ number: '0063', name: 'Doe, Jo', cents: 29250 }], (n) => n);
  assert.equal(rounded.ok, true);
  assert.equal(onCallAgainstChecks([marks[0]], [{ number: '0063', name: 'Doe, Jo', cents: 29247 }], (n) => n).ok, false);
});
check('on-call is found on the checks by either code: "On Call", as Nova’s Fingercheck has it, or "OC"', () => {
  for (const c of ['On Call', 'ON CALL', 'OnCall', 'oc', 'OC']) assert.equal(isOnCallCode(c), true, c);
  for (const c of ['OT1', 'Gas', 'Overtime 1', '', null]) assert.equal(isOnCallCode(c), false, String(c));
});

check('final figures against what the approver approved: read back from his fingerprint, portfolio by portfolio, to the cent', () => {
  assert.deepEqual([...approvedCents('preview-register|ns_p:100050,ns_c:20000,cra_p:5000')!], [['ns_p', 100050], ['ns_c', 20000], ['cra_p', 5000]]);
  assert.equal(approvedCents(null), null);
  const groups = [{ key: 'ns_p', label: 'NS Department', location_key: 'Nova' }, { key: 'ns_c', label: 'NS Contractor Bill', location_key: 'Nova' },
    { key: 'cra_p', label: 'CRA Department', location_key: 'CRA' }, { key: 'sbm_p', label: 'SBM Department', location_key: 'SBM' }];
  const portfolioOf = (k: string | null) => ({ Nova: 'Nova South', CRA: 'Carriage-Regency', SBM: 'SBM' } as any)[k ?? ''] ?? 'Other';
  const r = finalAgainstApproved({ approvedFingerprint: 'preview-register|ns_p:100050,ns_c:20000,cra_p:5000', groups, portfolioOf,
    bills: [{ group: 'ns_p', kind: 'H', amount: 1000.5 }, { group: 'ns_c', kind: 'H', amount: 229.25 }, { group: 'ns_c', kind: 'D', amount: 229.25 },
      { group: 'cra_p', kind: 'H', amount: 50 }, { group: 'sbm_p', kind: 'H', amount: 12.34 }] })!;
  assert.equal(r.changed, true);
  const ns = r.portfolios.find((p) => p.portfolio === 'Nova South')!;
  assert.deepEqual([ns.approved, ns.final, ns.diff], [1200.5, 1229.75, 29.25]);       // the contractor bill moved
  assert.equal(r.portfolios.find((p) => p.portfolio === 'Carriage-Regency')!.diff, 0);
  assert.deepEqual(r.portfolios.find((p) => p.portfolio === 'SBM')!.bills[0], { group: 'sbm_p', label: 'SBM Department', approved: 0, final: 12.34, diff: 12.34 });
  const same = finalAgainstApproved({ approvedFingerprint: 'actual|ns_p:100050', groups, portfolioOf, bills: [{ group: 'ns_p', kind: 'H', amount: 1000.5 }] })!;
  assert.equal(same.changed, false);
});

check('final figures laid out as the approver\'s approval email: each bill under its back-charge, totals and remainder, to the cent', () => {
  const final = { total: 1000, sections: [
    { label: 'Contractor back-charge', bills: [{ key: 'ns_c', label: 'Nova South Contractor Bill', amount: 229.25 }, { key: 'sbm_c', label: 'SBM Contractor Bill', amount: 0 }] },
    { label: 'Payroll back-charge', bills: [{ key: 'ns_p', label: 'Nova South Payroll Bill', amount: 500.5 }] }] };
  const rows = finalBreakdown({ approvedFingerprint: 'preview-register|ns_c:20000,ns_p:50050', approvedTotal: 990, final })!;
  assert.deepEqual(rows.map((r) => r.label), ['Total payroll (gross and employer tax)', 'Contractor back-charge', 'Nova South Contractor Bill',
    'SBM Contractor Bill', 'Payroll back-charge', 'Nova South Payroll Bill', 'Total back-charged', 'Nova’s remainder']);
  const at = (l: string) => rows.find((r) => r.label === l)!;
  assert.deepEqual([at('Total payroll (gross and employer tax)').approved, at('Total payroll (gross and employer tax)').diff], [990, 10]);
  assert.deepEqual([at('Contractor back-charge').approved, at('Contractor back-charge').final, at('Contractor back-charge').diff], [200, 229.25, 29.25]);
  assert.equal(at('Nova South Contractor Bill').indent, true);
  assert.deepEqual([at('Total back-charged').approved, at('Total back-charged').final], [700.5, 729.75]);
  assert.deepEqual([at('Nova’s remainder').approved, at('Nova’s remainder').final, at('Nova’s remainder').diff], [289.5, 270.25, -19.25]);
  // An approval from before the total was kept: the bills still compare; total and remainder have no approved figure.
  const old = finalBreakdown({ approvedFingerprint: 'actual|ns_c:22925,ns_p:50050', approvedTotal: null, final })!;
  assert.equal(old[0].approved, null);
  assert.equal(old[0].diff, null);
  assert.equal(old.find((r) => r.label === 'Nova’s remainder')!.approved, null);
  assert.equal(old.find((r) => r.label === 'Total back-charged')!.diff, 0);
  assert.equal(finalBreakdown({ approvedFingerprint: null, approvedTotal: 1, final }), null);
});

check('the approver\'s packet counts tubs and unit paints as back-charged, never as Nova\'s remainder (owner, Dec 22 2026)', () => {
  const g = (key: string, kind: string, label: string) => ({ key, kind, label, run_type: 'regular' });
  const groups = [g('c', 'contractor', 'SBM Contractor Bill'), g('p', 'payroll', 'SBM Payroll Bill'), g('t', 'tubs', 'SBM Tub Bill'),
    g('t2', 'tubs', 'Carriage Tub Bill'), g('pa', 'paint', 'SBM Paint Bill'), { ...g('cm', 'commission', 'Commission Bill'), run_type: 'commission' }];
  const H = (group: string, amount: number) => ({ group, kind: 'H', amount });
  const bills = [H('c', 100.1), H('p', 200.2), H('t', 300), H('pa', 50),
    { group: 't', kind: 'D', shortName: 'ALDEN', unit: '5A', amount: 300, comment: 'Tub reglazed' }];
  const full: any = { period: { startsOn: '2026-12-06', endsOn: '2026-12-19' }, ref: { groups }, bySource: { department: [{ total: 1000 }] },
    result: { bills }, estimateResult: { bills: [H('c', 90), H('t', 300)] },
    fc: { mode: 'preview', previewSource: 'register', estimate: { bySource: { department: [{ total: 900 }] } } } };
  const s = packetSummary(full);
  const at = (l: string) => s.rows.find((r) => r.label === l)!;
  assert.deepEqual(s.rows.map((r) => r.label), ['Total payroll (gross and employer tax)', 'Contractor back-charge', 'SBM Contractor Bill',
    'Payroll back-charge', 'SBM Payroll Bill', 'Tub back-charge', 'SBM Tub Bill', 'Carriage Tub Bill', 'Unit paint back-charge', 'SBM Paint Bill',
    'Total back-charged', 'Nova’s remainder']);
  assert.deepEqual([at('Tub back-charge').actual, at('Tub back-charge').estimate, at('Unit paint back-charge').actual], [300, 300, 50]);
  assert.deepEqual([at('Total back-charged').actual, at('Nova’s remainder').actual, at('Nova’s remainder').estimate], [650.3, 349.7, 510]);
  // The total is the sum of every bill the run makes, whatever its kind.
  assert.equal(s.main.charged, 650.3);
  const text = packetEmail(full);
  assert.match(text, /Tub back-charge: \$300\.00 \(SBM \$300\.00\)/);
  assert.match(text, /Unit paint back-charge: \$50\.00/);
  assert.match(text, /Nova's remainder: \$349\.70/);
  const book = packetWorkbook(full);
  assert.deepEqual(book.find((x) => x.name === 'Tubs')!.rows.at(-1), ['Total', null, null, null, 300]);
  assert.equal(book.some((x) => x.name === 'Unit Paints'), false);
  // A kind of bill added later is counted before anyone names it here.
  const later = figures({ bills: [...bills, H('n', 25)] }, [{ total: 1000 }], [...groups.slice(0, 5), g('n', 'new_kind', 'New Bill')]);
  assert.deepEqual([later.charged, later.sections.at(-1)!.label], [675.3, 'Other back-charge']);
  // The final figures against the approval: his fingerprint held the tubs all along.
  const rows = finalBreakdown({ approvedFingerprint: 'preview-register|c:10010,p:20020,pa:5000,t:30000', approvedTotal: 1000, final: s.main })!;
  assert.deepEqual([rows.at(-1)!.approved, rows.at(-1)!.final], [349.7, 349.7]);
});

check('an estimate lists a 1099 payee with no time card and no earlier check as not in the estimate', () => {
  assert.equal(est.notInEstimate!.length, 1);
  assert.match(est.notInEstimate![0], /Redd pike, Rowan \(NM\/Tub\)/);
});
check('salaried staff who punch are never priced by the hour: their pay is their salary', () => {
  const sal = { employees: [E(9, '0003', 'Dumont, Alvaro', 'SP M1', 'Maintenance', { PayType: 'Salary' })],
    paid_hours: [ph(9, 'SP M1', 'Maintenance', 40)],
    rates: [{ EmployeeID: 9, RateCode: 'Base', Rate: 2000, StartDate: '2026-01-01' }],
    prior_checks: [{ EmployeeID: 9, CheckDate: '2026-10-14', GrossAmount: 2000, TotalEmployerTaxes: 153 }] };
  const inp = inputsFromSnapshot({ mode: 'estimate', data: sal, period_end: '2026-10-24' }, { otMultiplier: 1.5, managerNames: [] });
  // 40 punched hours at a "rate" of 2000 would be 80,000; the salary is 2,000.
  assert.equal(inp.bySource.department[0].gross, 2000);
});

check('the pull line says what was found, and why there were no checks', () => {
  const line = pullSummary({ pulled_at: '2026-10-26T19:01:00Z', checks_count: 0, check_date: '2026-10-27',
    check_date_source: 'upcoming', searched_from: '2026-10-25', searched_to: '2026-11-03' },
    { starts_on: '2026-10-11', ends_on: '2026-10-24' });
  assert.match(line, /^Pulled 3:01 PM: 0 checks for 10\/11–10\/24 \(looked 10\/25–11\/03\)/);
  assert.match(line, /Load the Preview register for exact figures/);
});

const sample = process.env.REGISTER_SAMPLE;
if (sample && fs.existsSync(sample)) {
  check('Fingercheck’s own register file: 48 checks, gross $94,745.81, ER $6,078.42, adding up to its totals row', () => {
    const r = parseRegister(readXlsRows(fs.readFileSync(sample)));
    assert.deepEqual(r.problems, []);
    assert.equal(r.rows.length, 48);
    assert.equal(r.totals!.gross, 94745.81);
    assert.equal(r.totals!.erTax, 6078.42);
    assert.ok(registerTies(r.rows, r.totals).ok);
    assert.ok(r.rows.some((x) => x.number === '000070'));
  });
}

check('a gap accepted as it is, with a reason, stops holding the run only while it is that amount to the cent', () => {
  const diff = (difference: number) => ({ name: 'Doe, Jo', number: '0063', register: 0, punches: 0, difference, registerHours: 0,
    punchHours: 0, lines: [], explain: [] });
  const value = JSON.stringify({ cents: 30000, by: 'u1', at: '2026-11-24T18:00:00Z', reason: 'A $300 bonus Nova pays, not billed' });
  const a = parseAccept('63', value)!;
  assert.equal(a.reason, 'A $300 bonus Nova pays, not billed');
  // No reason, no acceptance: it has to say why.
  assert.equal(parseAccept('63', JSON.stringify({ cents: 30000, by: 'u1', at: 'x', reason: '  ' })), null);
  const [ok] = withOnCall([diff(300)], [], [a]);
  assert.deepEqual([ok.accepted, ok.explained], [true, true]);
  const [moved] = withOnCall([diff(310)], [], [a]);
  assert.deepEqual([moved.accepted, moved.explained, Boolean(moved.accept)], [false, false, true]);   // shown, as no longer covering it
  // Held back: a negative gap can be accepted too, for its own amount.
  const held = parseAccept('63', JSON.stringify({ cents: -4000, by: 'u1', at: 'x', reason: 'Held for the next payroll' }))!;
  assert.equal(withOnCall([diff(-40)], [], [held])[0].explained, true);
});

check('The approver’s approval confirms Step 6 when nobody confirmed it on these figures, and leaves a confirmation that stands', () => {
  const fp = 'preview-register|C:100';
  const fresh: any = {};
  assert.equal(figuresConfirmedByApproval(fresh, fp, '2026-11-24T18:00:00Z', null), true);
  assert.deepEqual([fresh.steps.figures.done_at, fresh.steps.figures.fingerprint, fresh.steps.figures.by_approval], ['2026-11-24T18:00:00Z', fp, true]);
  const confirmed: any = { steps: { figures: { done_at: '2026-11-24T17:00:00Z', done_by: 'u2', fingerprint: fp } } };
  assert.equal(figuresConfirmedByApproval(confirmed, fp, '2026-11-24T18:00:00Z', null), false);
  assert.equal(confirmed.steps.figures.done_by, 'u2');
  // Confirmed on figures that have since moved: his approval of the new ones confirms them.
  const old: any = { steps: { figures: { done_at: '2026-11-24T16:00:00Z', done_by: 'u2', fingerprint: 'preview-register|C:90' } } };
  assert.equal(figuresConfirmedByApproval(old, fp, '2026-11-24T18:00:00Z', 'u3'), true);
  assert.equal(old.steps.figures.fingerprint, fp);
});

check('an on-call mark is held to the checks only once there are checks, never to a register loaded before processing', () => {
  // Nov 24 2026: the register set the run to 'preview', and a $292.53 mark was held to $0.00 of on-call on no checks.
  assert.equal(hasChecks({ classification: { mode: 'estimate' }, register: { used: true } }), false);
  assert.equal(hasChecks({ classification: { mode: 'estimate' }, register: null }), false);
  assert.equal(hasChecks({ classification: { mode: 'preview' }, register: { used: false } }), true);
  assert.equal(hasChecks({ classification: { mode: 'actual' }, register: { used: false } }), true);
  assert.equal(hasChecks(null), false);
});

/* The guided audit of a register gap (owner, Dec 7 2026): one step at a time, ending in the one fix. */
const P = { start: '2026-11-22', end: '2026-12-05' };
const L = (date: string, hours: number, rate = 20, carried = false) => ({ date, code: 'RG1', job: 'SP19', hours, amount: hours * rate, carried });
check('audit: earlier punches that are the whole gap are named as the cause, with the pull as the fix', () => {
  const a = gapAudit({ name: 'Jo Doe', register: 800, punches: 960, difference: -160, registerHours: 40, punchHours: 48,
    lines: [L('2026-11-14', 8, 20, true), L('2026-11-24', 10), L('2026-11-25', 10), L('2026-12-01', 10), L('2026-12-02', 10)] }, P);
  assert.deepEqual(a.steps.map((s) => s.key), ['flag', 'earlier', 'register_only', 'days', 'fix']);
  assert.equal(a.cause, 'earlier');
  assert.match(a.steps[0].says[1], /\$160\.00 less than the punches/);
  assert.match(a.steps[1].says[1], /whole gap/);
  assert.match(a.steps[1].check!, /11\/14\/2026/);
  assert.equal(a.steps[3].tone, 'ok');                       // this period's 40 h are all paid
  assert.match(a.fix, /^Pull from Fingercheck again/);
});
check('audit: holiday pay on the register is expected and fixes nothing', () => {
  const a = gapAudit({ name: 'Jo Doe', register: 960, punches: 800, difference: 160, registerHours: 48, punchHours: 40,
    lines: [L('2026-11-24', 40)], byType: [{ name: 'Regular 1', register: 80000, punches: 80000, registerHours: 40, punchHours: 40 },
      { name: 'Holiday', register: 16000, punches: 0, registerHours: 8, punchHours: 0 }] }, P);
  assert.equal(a.cause, 'register_only');
  assert.match(a.steps[2].says[0], /^Holiday pay \$160\.00: standard pay/);
  assert.equal(a.steps[3].tone, 'ok');                       // 48 h less 8 h holiday is the 40 h punched
});
check('audit: hours on the time cards the register does not pay are found, and the fix says where', () => {
  const a = gapAudit({ name: 'Jo Doe', register: 760, punches: 800, difference: -40, registerHours: 38, punchHours: 40,
    lines: [L('2026-11-24', 20), L('2026-11-25', 20)] }, P);
  assert.equal(a.cause, 'held');
  assert.match(a.steps[3].says[1], /^2 h on the time cards is not on the register/);
  assert.match(a.fix, /Find the 2 h in Fingercheck/);
});
check('audit: amounts typed in as Regular 1 with no hours are found, not read as a rate problem (Dec 7 2026)', () => {
  const a = gapAudit({ name: 'Jo Doe', register: 3600, punches: 800, difference: 2800, registerHours: 40, punchHours: 40,
    lines: [L('2026-11-24', 40)], byType: [{ name: 'Regular 1', register: 360000, punches: 80000, registerHours: 40, punchHours: 40 }] }, P);
  assert.equal(a.cause, 'typed_in');
  assert.match(a.steps[2].says.join(' '), /Regular 1: \$2,800\.00 more on the register with no more hours/);
  assert.match(a.fix, /\$2,800\.00 typed in at Payroll Entry/);
});
check('audit: pay typed in at Payroll Entry, and a gap that matches', () => {
  const t = gapAudit({ name: 'Jo Doe', register: 1100, punches: 800, difference: 300, registerHours: 40, punchHours: 40,
    lines: [L('2026-11-24', 40)], byType: [{ name: 'Regular 1', register: 80000, punches: 80000, registerHours: 40, punchHours: 40 },
      { name: 'Bonus', register: 30000, punches: 0, registerHours: 0, punchHours: 0 }] }, P);
  assert.equal(t.cause, 'typed_in');
  assert.match(t.fix, /\$300\.00 typed in at Payroll Entry/);
  assert.equal(gapAudit({ name: 'A', register: 800, punches: 800, difference: 0, registerHours: 40, punchHours: 40, lines: [L('2026-11-24', 40)] }, P).cause, 'none');
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
