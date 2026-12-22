/**
 * The owner's payroll-day checks on the time-card review.
 *
 * Run with: npm run test:exceptions
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NOTICES } from '../lib/payroll-notify.ts';
import { RULES, runExceptions } from '../lib/payroll-exceptions.ts';
import { applyBillAs, inputsFromSnapshot } from '../lib/fingercheck-inputs.ts';
import { withDeptNames, teamLabel, noteExplains, firstName, personName } from '../lib/payroll-words.ts';
import { pickRecipient, approverRecipient, reviewerRecipient, payrollJobHolders } from '../lib/payroll-jobs.ts';
import { runStalls, APPROVAL_STALL_H } from '../lib/payroll-stalls.ts';
import { noticeRecipients } from '../lib/payroll-notify.ts';
import { reviewState } from '../lib/payroll-review-notices.ts';
import { buildReviewRows, seenOf, sameSeen } from '../lib/payroll-review-rows.ts';
import { englishOf, needsEnglish } from '../lib/payroll-note-english.ts';
import { hashOf, looksEnglish } from '../lib/translate.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const rule = (key: string) => RULES.find((r) => r.key === key)!;

const PELL = { EmployeeID: 1219909, EmployeeNumber: '0101', LastFirst: 'Pell, Rufus  ',
  CostCenter1: 'NM', CostCenter2: 'Contractor', PayType: 'Hourly' };
const GUARD = { EmployeeID: 2, EmployeeNumber: '0002', LastFirst: 'Guard, Sam', CostCenter1: 'SP',
  CostCenter2: 'Sec', PayType: 'Hourly' };
const CLEANER = { EmployeeID: 3, EmployeeNumber: '0003', LastFirst: 'Clean, Ana', CostCenter1: 'SP J5',
  CostCenter2: 'Cleaning', PayType: 'Hourly' };
const punch = (e: any, t: string, type: 0 | 1, job: string, cc2 = e.CostCenter2) =>
  ({ EmployeeID: e.EmployeeID, EmployeeNumber: e.EmployeeNumber, LastFirst: e.LastFirst,
    Date: `${t.slice(0, 10)}T00:00:00`, ActualTime: t, PunchType: type, JobPunch: job,
    CostCenter1: e.CostCenter1, CostCenter2: cc2 });

// Pell's week as Fingercheck has it: 10/13 in on 101-404, out on 212-A01.
const pell = [
  punch(PELL, '2026-10-12T08:17:00', 0, '100-315'), punch(PELL, '2026-10-12T18:59:00', 1, '100-315'),
  punch(PELL, '2026-10-13T08:58:00', 0, '101-404'), punch(PELL, '2026-10-13T19:22:00', 1, '212-A01'),
  punch(PELL, '2026-10-14T08:26:00', 0, '212-A01'), punch(PELL, '2026-10-14T19:49:00', 1, '212-A01'),
];

check('IOJM: Pell 10/13, in on 101-404 and out on 212-A01, is flagged — and only that day', () => {
  const flags = rule('iojm').run({ data: { raw_punches: pell, employees: [PELL] }, period_end: '2026-10-24' });
  assert.equal(flags.length, 1);
  assert.equal(flags[0].date, '2026-10-13');
  assert.match(flags[0].detail, /job 101-404, and out at 7:22 PM on job 212-A01/);
  assert.match(flags[0].who, /Pell/);
});
check('IOJM is for contractors only', () => {
  const p = [punch(CLEANER, '2026-10-13T08:00:00', 0, 'SP3'), punch(CLEANER, '2026-10-13T16:00:00', 1, 'SP12')];
  assert.equal(rule('iojm').run({ data: { raw_punches: p, employees: [CLEANER] }, period_end: '' }).length, 0);
});

check('over 5 hours of overtime is one flag per person; 5 or less is not flagged', () => {
  const ph = (e: any, code: string, h: number, d: string) => ({ TimeClockPaidHourID: Math.random(),
    EmployeeID: e.EmployeeID, LastFirst: e.LastFirst, EarningCode: code, Hours: h, DateWorked: d,
    cc1Code: e.CostCenter1, cc2Code: e.CostCenter2 });
  const paid = [ph(PELL, 'OT1', 3, '2026-10-13'), ph(PELL, 'OT2', 2.5, '2026-10-14'),
    ph(CLEANER, 'OT1', 5, '2026-10-13')];
  const flags = rule('overtime_over_5').run({ data: { paid_hours: paid, employees: [PELL, CLEANER] }, period_end: '2026-10-24' });
  assert.equal(flags.length, 1);
  assert.match(flags[0].detail, /5\.50 h/);
});

check('default department and position: either one off is flagged', () => {
  const ph = (id: number, cc1: string, cc2: string) => ({ TimeClockPaidHourID: id, EmployeeID: CLEANER.EmployeeID,
    LastFirst: CLEANER.LastFirst, EarningCode: 'RG1', Hours: 8, DateWorked: '2026-10-13', cc1Code: cc1, cc2Code: cc2 });
  const flags = rule('department_changed').run({ data: { employees: [CLEANER],
    cost_centers_1: [{ Code: 'SP J5', Description: 'Sonia Arden' }, { Code: 'NM', Description: 'NOVA MGMT' }],
    paid_hours: [ph(1, 'SP J5', 'Cleaning'), ph(2, 'SP J5', 'Maintenance'), ph(3, 'NM', 'Cleaning')] }, period_end: '' });
  assert.deepEqual(flags.map((f) => f.key), ['ph:2', 'ph:3']);
  assert.match(flags[0].plain ?? '', /^8 h of regular is booked as Maintenance instead of the usual Cleaning$/);
  // A department named after a person reads as a team, not a person, and says where to move it.
  assert.match(flags[1].plain ?? '', /is on Nova Mgmt instead of the usual SBM janitor \(Sonia Arden\)/);
  assert.match(flags[1].todo ?? '', /Move it to SBM janitor \(Sonia Arden\) in Fingercheck/);
});
check('names are shown in title case; LLC reads as a company', () => {
  const e = (id: number, lf: string) => ({ EmployeeID: id, LastFirst: lf });
  const p = [{ EmployeeID: 1, LastFirst: 'Galvan tirado, Nolan  ', PunchType: '0', ActualTime: '2026-10-26T17:01:00', Date: '2026-10-26' }];
  const f = rule('missing_punch').run({ data: { employees: [e(1, 'Galvan tirado, Nolan  ')], raw_punches: p }, period_end: '2026-11-07', today: '2026-10-27' });
  assert.equal(f[0].who, 'Galvan Tirado, Nolan');
  assert.equal(f[0].detail, 'Clocked in Mon, Oct 26 at 5:01 PM and never clocked out');
  assert.equal(f[0].todo, 'Add the clock-out in Fingercheck.');
});
check('departments are named as the portal names them, not as Fingercheck does (SP M5 is no longer Gordon Nevin)', () => {
  const data = { cost_centers_1: [{ Code: 'SP M5', Description: 'Gordon Nevin' }, { Code: 'NM', Description: 'NOVA MGMT' }] };
  const named = withDeptNames(data, [{ code: 'SP M5', description: 'Emilio Ferro Torrisi' }]);
  const desc = (c: string) => named.cost_centers_1.find((x: any) => x.Code === c)!.Description;
  assert.equal(teamLabel('SP M5', desc('SP M5')), 'SBM maintenance (Emilio Ferro Torrisi)');
  assert.equal(teamLabel('NM', desc('NM')), 'Nova Mgmt', 'a department the portal does not rename keeps Fingercheck’s');
  assert.equal(data.cost_centers_1[0].Description, 'Gordon Nevin', 'the pulled data itself is not changed');
});
check('terminated in Fingercheck but paid since: one exception for the owner, never the reviewer', () => {
  const emps = [{ EmployeeID: 1, LastFirst: 'Galvan tirado, Nolan', TerminationDate: '2025-12-01T00:00:00' },
    { EmployeeID: 2, LastFirst: 'Gone, Really', TerminationDate: '2026-09-01T00:00:00' }];
  const s: any = { data: { employees: emps, last_check_details: [{ EmployeeID: 1, CheckDate: '2026-10-27', RecordType: 'E', Amount: 100 }],
    check_details: [] }, period_end: '2026-11-07' };
  const r = runExceptions(s).find((x) => x.key === 'terminated_paid')!;
  assert.equal(r.reviewer, false);
  assert.deepEqual(r.flags.map((f) => f.detail),
    ['Fingercheck shows a termination date of Dec 1, 2025 and no rehire date, but they were paid on Oct 27, 2026.']);
});
check('rehired on the same record: the old termination date is history, not an exception', () => {
  const paid = (id: number) => ({ EmployeeID: id, CheckDate: '2026-10-27', RecordType: 'E', Amount: 100 });
  const s: any = { data: { employees: [
    // Nolan's own dates: terminated 12/01/2025, back on the same record 06/08/2026.
    { EmployeeID: 1, LastFirst: 'Galvan tirado, Nolan', TerminationDate: '2025-12-01T00:00:00', RehireDate: '2026-06-08T00:00:00' },
    // A rehire date from an earlier spell says nothing about the termination after it.
    { EmployeeID: 2, LastFirst: 'Back, Then', TerminationDate: '2026-09-01T00:00:00', RehireDate: '2024-02-01T00:00:00' },
  ], last_check_details: [paid(1), paid(2)], check_details: [] }, period_end: '2026-11-07' };
  const r = runExceptions(s).find((x) => x.key === 'terminated_paid')!;
  assert.deepEqual(r.flags.map((f) => f.who), ['Back, Then']);
});

check('a contractor on a job that is not a unit on the codes-and-units list is flagged', () => {
  const ph = (id: number, job: string) => ({ TimeClockPaidHourID: id, EmployeeID: PELL.EmployeeID,
    LastFirst: PELL.LastFirst, EarningCode: 'RG1', Hours: 8, DateWorked: '2026-10-13',
    cc1Code: 'NM', cc2Code: 'Contractor', JobPunch: job });
  const s = { data: { employees: [PELL], jobs: [{ Code: '101-404' }, { Code: 'SP12', Description: 'Vine Street' }, { Code: 'X1' }],
    paid_hours: [ph(1, '101-404'), ph(2, 'SP12'), ph(3, ''), ph(4, 'X1')] }, period_end: '',
    unitJobs: new Set(['101-404', 'y1']), aliases: new Map([['X1', 'Y1']]) };
  const flags = rule('no_job').run(s);
  assert.deepEqual(flags.map((f) => f.key), ['ph:2', 'ph:3']);   // X1 is read as unit Y1 by the run
  assert.match(flags[0].detail, /SP12 \(Vine Street\) is not a unit/);
});

check('only punches more than 20 minutes outside 8:00 AM–5:00 PM are flagged, in 12-hour time; Security is left out', () => {
  const p = [punch(CLEANER, '2026-10-13T07:30:00', 0, 'SP3'), punch(CLEANER, '2026-10-13T12:36:00', 1, 'SP3'),
    punch(CLEANER, '2026-10-13T13:36:00', 0, 'SP3'), punch(CLEANER, '2026-10-13T17:45:00', 1, 'SP3'),
    punch(CLEANER, '2026-10-14T07:40:00', 0, 'SP3'), punch(CLEANER, '2026-10-14T17:20:00', 1, 'SP3'),   // exactly on the grace: not listed
    punch(CLEANER, '2026-10-15T07:50:00', 0, 'SP3'), punch(CLEANER, '2026-10-15T17:10:00', 1, 'SP3'),   // within it: not listed
    punch(GUARD, '2026-10-13T22:00:00', 0, 'SP1'), punch(GUARD, '2026-10-14T06:00:00', 1, 'SP1')];
  const flags = rule('off_hours').run({ data: { raw_punches: p, employees: [CLEANER, GUARD] }, period_end: '' });
  assert.deepEqual(flags.map((f) => f.detail),
    ['Clocked in Tue, Oct 13 at 7:30 AM, 30 min before the 8:00 AM start', 'Clocked out Tue, Oct 13 at 5:45 PM, 45 min after the 5:00 PM end']);
  assert.ok(flags.every((f) => /correct it in Fingercheck/.test(f.todo ?? '')), 'each line says what to do');
});
check('contractors are included in the early/late check', () => {
  const p = [punch(PELL, '2026-10-13T08:58:00', 0, '101-404'), punch(PELL, '2026-10-13T19:22:00', 1, '212-A01')];
  const flags = rule('off_hours').run({ data: { raw_punches: p, employees: [PELL] }, period_end: '' });
  assert.deepEqual(flags.map((f) => f.detail), ['Clocked out Tue, Oct 13 at 7:22 PM, 142 min after the 5:00 PM end']);
});
check('the window and grace come from the run’s settings', () => {
  const p = [punch(CLEANER, '2026-10-13T07:30:00', 0, 'SP3')];
  const flags = rule('off_hours').run({ data: { raw_punches: p, employees: [CLEANER] }, period_end: '',
    punchWindow: { start: 7 * 60, end: 16 * 60, grace: 20 } });
  assert.equal(flags.length, 0);
});
check('schedules are pulled but no rule reads them', () => {
  const p = [punch(CLEANER, '2026-10-13T06:00:00', 0, 'SP3'), punch(CLEANER, '2026-10-13T15:00:00', 1, 'SP3')];
  const sched = [{ EmployeeNumber: CLEANER.EmployeeNumber, StartDate: '10/13/2026 6:00:00 AM',
    StartTime: '10/13/2026 6:00:00 AM', EndDate: '10/13/2026 3:00:00 PM', EndTime: '10/13/2026 3:00:00 PM' }];
  const flags = rule('off_hours').run({ data: { raw_punches: p, employees: [CLEANER], schedules: sched }, period_end: '' });
  assert.equal(flags.length, 1);   // 6:00 is early whatever the schedule says
});

check('an in and an out on one minute: what is flagged does not depend on the order Fingercheck sends', () => {
  // Damaris on 10/27: in and out at 9:02 from a double tap, then out at 5:02 PM. Which punch the
  // day leaves open used to depend on the order the two came back in; now it does not.
  const p = [punch(CLEANER, '2026-10-27T09:02:00', 0, 'SP3'), punch(CLEANER, '2026-10-27T09:02:00', 1, 'SP3'),
    punch(CLEANER, '2026-10-27T17:02:00', 1, 'SP3')];
  for (const order of [p, [p[1], p[0], p[2]]]) {
    const flags = rule('missing_punch').run({ data: { raw_punches: order, employees: [CLEANER] }, period_end: '',
      today: '2026-10-29', pulledDay: '2026-10-29' });
    assert.deepEqual(flags.map((f) => f.key), [`${CLEANER.EmployeeID}|2026-10-27T17:02:00`]);
  }
});

check('a period is not reviewed until it is over and a pull from after it is clean', () => {
  const run = (pullDay: string, states: string[], rows: any[] = []) => ({
    rules: [{ key: 'off_hours', flags: states.map((state, i) => ({ key: `k${i}`, state })) }],
    confirmRows: rows, period: { ends_on: '2026-11-07' }, pull: { day: pullDay },
  });
  // Mid-period, an empty list says only that today is clear.
  assert.equal(reviewState(run('2026-10-29', ['verified', 'not_error'])).pastPeriod, false);
  // The morning after the period ends, the same list means the review is done.
  const after = reviewState(run('2026-11-08', ['verified', 'not_error']));
  assert.equal(after.pastPeriod, true);
  assert.equal(after.hers + after.forAdmin + after.checking + after.rowsLeft, 0);
  // What is whose: hers to fix, his to accept, the portal's to check.
  const mid = reviewState(run('2026-11-08', ['open', 'not_error_pending', 'fixed'], [{ answer: null }, { answer: 'needs_change', name: 'Ana' }]));
  assert.deepEqual([mid.hers, mid.forAdmin, mid.checking, mid.rowsLeft, mid.needsChange.length], [1, 1, 1, 1, 1]);
});

check('a note has to be a reason: agreement is not one', () => {
  // Her own notes from this period, which say something:
  for (const good of ['Employee always starts early.', 'Hours are expected.', 'Was working in 170-2C',
    'He was with the department of health', 'Agreed with the owner for the winter']) {
    assert.equal(noteExplains(good), null, good);
  }
  for (const empty of ['', '  ', 'ok', 'Done', 'Accepted', 'approved', 'all good', 'fixed it', 'yes', 'approved by me', 'it is fine']) {
    assert.ok(noteExplains(empty), `“${empty}” should not pass`);
  }
});

check('one clock-out recorded twice is one punch: the day pairs, and the job on it is kept', () => {
  // Marcus's 10/28 card: a manual out-punch beside the one the phone sent, on the same minute.
  const p = [punch(CLEANER, '2026-10-13T07:00:00', 0, 'SP3'),
    { ...punch(CLEANER, '2026-10-13T17:36:00', 1, 'SP3'), EntryType: 'Mobile' },
    { ...punch(CLEANER, '2026-10-13T17:36:00', 1, ''), EntryType: 'Manual' }];
  const s = { data: { raw_punches: p, employees: [CLEANER] }, period_end: '', today: '2026-10-15', pulledDay: '2026-10-15' };
  assert.deepEqual(rule('missing_punch').run(s).map((f) => f.detail), [], 'in at 7:00, out at 5:36: nothing missing');
  const late = rule('off_hours').run(s);
  assert.deepEqual(late.map((f) => f.detail), [
    'Clocked in Tue, Oct 13 at 7:00 AM, 60 min before the 8:00 AM start',
    'Clocked out Tue, Oct 13 at 5:36 PM, 36 min after the 5:00 PM end']);
  assert.equal(late[1].job, 'SP3', 'the record with the job on it is the one kept');
});
check('a punch edited on the time card: the phone’s original beside it is not a missing clock-in', () => {
  // Marcus's 11/11: in 7:00 (added), out 5:02 (the edit), and the phone's 5:03 still in the raw data.
  // His time card pays 7:00 to 5:02, so nothing is missing — however often it is marked fixed.
  const p = [{ ...punch(CLEANER, '2026-11-11T07:00:00', 0, ''), EntryType: 'Manual' },
    { ...punch(CLEANER, '2026-11-11T17:02:00', 1, ''), EntryType: 'Manual' },
    { ...punch(CLEANER, '2026-11-11T17:03:00', 1, 'RC1'), EntryType: 'Mobile' }];
  const paid = [{ EmployeeID: CLEANER.EmployeeID, DateWorked: '2026-11-11T00:00:00', Hours: 9.53,
    ActualTimeIn: '2026-11-11T07:00:00', ActualTimeOut: '2026-11-11T17:02:00' }];
  const s = (paid_hours: any[]) => ({ data: { raw_punches: p, employees: [CLEANER], paid_hours }, period_end: '',
    today: '2026-11-17', pulledDay: '2026-11-17' });
  assert.deepEqual(rule('missing_punch').run(s(paid)).map((f) => f.detail), []);
  // Without the time card to go by, the stray punch is still flagged as before.
  assert.deepEqual(rule('missing_punch').run(s([])).map((f) => f.detail),
    ['Clocked out Wed, Nov 11 at 5:03 PM with no clock-in before it']);
});
check('a real missing punch is still flagged when the time card pays the punch next to it', () => {
  const card = (rows: [string, string][]) => rows.map(([i, o]) => ({ EmployeeID: CLEANER.EmployeeID,
    DateWorked: `${i.slice(0, 10)}T00:00:00`, ActualTimeIn: i, ActualTimeOut: o }));
  const run = (p: any[], paid: any[]) => rule('missing_punch').run({ data: { raw_punches: p,
    employees: [CLEANER], paid_hours: paid }, period_end: '', today: '2026-11-17', pulledDay: '2026-11-17' }).map((f) => f.detail);
  // In on Monday and never out; Tuesday's shift is on the card.
  assert.deepEqual(run([punch(CLEANER, '2026-11-09T07:00:00', 0, ''), punch(CLEANER, '2026-11-10T07:00:00', 0, ''),
    punch(CLEANER, '2026-11-10T17:00:00', 1, '')], card([['2026-11-10T07:00:00', '2026-11-10T17:00:00']])),
    ['Clocked in Mon, Nov 9 at 7:00 AM and never clocked out before the next clock-in']);
  // In at 7:00, in again at noon, out at 5: the morning has no clock-out, hours apart from the card's.
  assert.deepEqual(run([punch(CLEANER, '2026-11-10T07:00:00', 0, ''), punch(CLEANER, '2026-11-10T12:00:00', 0, ''),
    punch(CLEANER, '2026-11-10T17:00:00', 1, '')], card([['2026-11-10T12:00:00', '2026-11-10T17:00:00']])),
    ['Clocked in Tue, Nov 10 at 7:00 AM and never clocked out before the next clock-in']);
  // Two clock-outs a minute apart that the card does not settle either way: still one to look at.
  assert.equal(run([punch(CLEANER, '2026-11-10T07:00:00', 0, ''), punch(CLEANER, '2026-11-10T17:02:00', 1, ''),
    punch(CLEANER, '2026-11-10T17:03:00', 1, '')], []).length, 1);
});
check('a clock-in and a clock-out on one minute are both kept, and the detail says so', () => {
  const p = [punch(CLEANER, '2026-10-13T07:00:00', 0, 'SP3'), punch(CLEANER, '2026-10-13T07:00:00', 1, 'SP3'),
    punch(CLEANER, '2026-10-13T16:00:00', 1, 'SP3')];
  const out = runExceptions({ data: { raw_punches: p, employees: [CLEANER] }, period_end: '',
    today: '2026-10-15', pulledDay: '2026-10-15' }).find((x) => x.key === 'off_hours')!;
  assert.equal(out.flags.length, 1, 'one minute, one key, one item');
  assert.match(out.flags[0].detail, /7:00 AM, 60 min before the 8:00 AM start — there is also a clock-out on this minute/);
});

check('a mismatch billed as PM by the owner’s setting still shows, marked as such', () => {
  const PM = { EmployeeID: 9, EmployeeNumber: '0009', LastFirst: 'Bardo, Paloma', CostCenter1: 'NM', CostCenter2: 'PM' };
  const ph = { TimeClockPaidHourID: 7, EmployeeID: 9, LastFirst: PM.LastFirst, EarningCode: 'RG1', Hours: 4.18,
    DateWorked: '2026-10-12', cc1Code: 'NM', cc2Code: 'CT Office' };
  const flags = rule('department_changed').run({ data: { employees: [PM], paid_hours: [ph] }, period_end: '',
    billAs: new Map([['9', 'PM']]) });
  assert.equal(flags.length, 1);
  assert.match(flags[0].detail, /booked as CT Office instead of the usual PM .* — Billed as PM \(setting\)/);
  assert.ok(!/\[|NM|setting/.test(flags[0].plain ?? ''), 'what the reviewer reads has no codes or settings');
  assert.match(flags[0].todo ?? '', /Set the position to PM in Fingercheck/);
});

/* ------------------------------------------------------------------ gas */

const W2A = { EmployeeID: 11, EmployeeNumber: '11', LastFirst: 'Able, A', EETaxType: 'W2' };
const W2B = { EmployeeID: 12, EmployeeNumber: '12', LastFirst: 'Baker, B', EETaxType: 'W2' };
const W2C = { EmployeeID: 13, EmployeeNumber: '13', LastFirst: 'Cole, C', EETaxType: 'W2' };
const W2D = { EmployeeID: 14, EmployeeNumber: '14', LastFirst: 'Dunn, D', EETaxType: 'W2' };
const C99 = { EmployeeID: 15, EmployeeNumber: '15', LastFirst: 'Eve, E', EETaxType: 'NEC1099' };
const gas = (e: any, d: string, amt: number) => ({ TimeClockPaidHourID: `${e.EmployeeID}${d}`, EmployeeID: e.EmployeeID,
  LastFirst: e.LastFirst, EarningCode: 'Gas', Hours: 0, Amount: amt, DateWorked: d });

check('gas: one row per person, flagged for 1099 and not eligible; not set is a setup item, never an exception', () => {
  const s = { data: { employees: [W2A, W2B, W2C, W2D, C99], paid_hours: [
      gas(W2A, '2026-10-12', 6), gas(W2A, '2026-10-13', 6),   // eligible: OK
      gas(W2B, '2026-10-12', 5),                              // not eligible
      gas(W2C, '2026-10-12', 5),                              // not set
      gas(C99, '2026-10-12', 4) ] },                          // 1099
    period_end: '2026-10-24',
    gasEligible: new Map([['11', 'yes'], ['12', 'no'], ['14', 'yes']]) };
  const t = rule('gas').table!(s);
  const res = Object.fromEntries(t.rows.map((r) => [r.cells[0], [r.result, r.flagged]]));
  assert.deepEqual(res['Able, A'], ['OK', false]);
  assert.match(String(res['Baker, B'][0]), /not eligible/); assert.equal(res['Baker, B'][1], true);
  assert.match(String(res['Cole, C'][0]), /not set/); assert.equal(res['Cole, C'][1], false);
  assert.match(String(res['Eve, E'][0]), /1099/); assert.equal(res['Eve, E'][1], true);
  assert.deepEqual(res['Dunn, D'], ['Eligible, no gas this period', false]);
  assert.equal(t.rows.find((r) => r.cells[0] === 'Able, A')!.cells[4], '2');
  assert.equal(rule('gas').run(s).length, 2);
});
/* Rufus Pell is paid gas and is on a 1099. It is agreed for him and for nobody else, so
   the mark has to be settable — and a 1099 without it is still flagged every run. */
check('gas on a 1099 is flagged unless it is agreed for that person by name', () => {
  const data = { employees: [C99], paid_hours: [gas(C99, '2026-10-12', 4)] };
  const flagsWith = (gasEligible: Map<string, string>) => rule('gas').run({ data, period_end: '', gasEligible });

  // Nothing set, or set to No: a 1099 with gas is an exception, as it always was.
  assert.match(flagsWith(new Map())[0].detail, /1099/);
  assert.match(flagsWith(new Map([['15', 'no']]))[0].detail, /not eligible/);
  // Agreed for them: no exception, and the row says why it is allowed.
  assert.equal(flagsWith(new Map([['15', 'yes']])).length, 0);
  const row = rule('gas').table!({ data, period_end: '', gasEligible: new Map([['15', 'yes']]) } as any)
    .rows.find((r: any) => r.cells[1] === '1099')!;
  assert.equal(row.flagged, false);
  assert.match(row.result, /agreed for them by name/);
});

/* The reviewer is asked about gas on a 1099 the same way, and not about the one it is
   agreed for: her row would otherwise come back "needs change" every fortnight. */
check('the reviewer is not asked about gas on the 1099 it is agreed for', () => {
  const build = (gasAgreed?: Set<string>) => buildReviewRows({
    employees: [{ EmployeeID: 54, EmployeeNumber: '0054', LastFirst: 'Pell, Rufus',
      CostCenter1: 'NM', CostCenter2: 'Contractor', EETaxType: 'NEC1099' }],
    cost_centers_2: [{ Code: 'Contractor', Description: 'CONTRACTOR' }],
    paid_hours: [
      { EmployeeID: 54, EarningCode: 'RG1', Hours: 8, cc1Code: 'NM', cc2Code: 'Contractor', JobPunch: 'SP19' },
      { EmployeeID: 54, EarningCode: 'Gas', Hours: 8, Amount: 6, cc1Code: 'NM', cc2Code: 'Contractor' },
    ],
  }, { unitProperty: new Map([['sp19', '15-17Everg']]), sbm: new Set(['15-17Everg']), gasAgreed })[0];
  assert.deepEqual(build().differs.filter((d) => /gas/i.test(d)), ['gas for a 1099 employee']);
  assert.deepEqual(build(new Set(['54'])).differs.filter((d) => /gas/i.test(d)), []);
  // Either way she is told he is on a 1099: that is a label, not a question.
  assert.equal(build(new Set(['54'])).gas, '1099');
});

/* ------------------------------------------------------------ MyCTSavings */

const entry = (id: number, status: any, effective: string, pct: number | null = null) =>
  ({ employee_id: String(id), status, contribution_pct: pct, flat_amount: null, effective_date: effective, entered_at: effective });
const line = (e: any, rt: string, code: string, ct: string, amt: number, checkDate: string) =>
  ({ EmployeeID: e.EmployeeID, LastFirst: e.LastFirst, RecordType: rt, Code: code, CodeType: ct, Amount: amt, CheckDate: checkDate });

check('MyCTSavings before processing: the last check is the early warning', () => {
  const last = [
    line(W2A, 'E', 'RG1', 'GROSS', 1000, '2026-10-14'), line(W2A, 'D', '401KP', 'K1', 30, '2026-10-14'),   // opted out 10/20
    line(W2B, 'E', 'RG1', 'GROSS', 800, '2026-10-14'),                                                      // enrolled, none
    line(W2C, 'E', 'RG1', 'GROSS', 500, '2026-10-14'), line(W2C, 'E', 'Gas', 'EXEMPT', 50, '2026-10-14'),
    line(W2C, 'D', '401KP', 'K1', 20, '2026-10-14'),                                                        // 3% of 500 = 15
  ];
  const s = { data: { employees: [W2A, W2B, W2C], last_check_details: last }, period_end: '2026-10-24',
    checkDate: '2026-10-28', ctsavings: { code: '401KP', roster: [
      entry(11, 'enrolled', '2026-01-01', 3), entry(11, 'opted_out', '2026-10-20'),
      entry(12, 'enrolled', '2026-09-01', 3), entry(13, 'enrolled', '2026-09-01', 3)] } };
  const out = rule('cts_opted_out').run(s);
  assert.equal(out.length, 1);
  assert.match(out[0].detail, /Was deducted 401KP \$30\.00 on the last check \(10\/14\); Opted Out in MyCTSavings, so remove it/);
  assert.match(rule('cts_not_deducted').run(s)[0].detail, /Active in MyCTSavings at 3%; no 401KP on the last check/);
  const wrong = rule('cts_wrong_amount').run(s);
  assert.equal(wrong.length, 1);
  assert.match(wrong[0].detail, /3% of \$550\.00 is \$16\.50/);   // the full gross: gas is in it
});
check('MyCTSavings rate is checked against the full gross, gas included (Arden 10/27: $70.74 is 5% of $1,414.86)', () => {
  const ARDEN = { EmployeeID: 21, EmployeeNumber: '6802', LastFirst: 'Arden, Sonia', EETaxType: 'W2' };
  const last = [line(ARDEN, 'E', 'RG1', 'GROSS', 1360.83, '2026-10-27'), line(ARDEN, 'E', 'Gas', 'EXEMPT', 54.04, '2026-10-27'),
    line(ARDEN, 'D', '401KP', 'K1', 70.74, '2026-10-27')];
  const headers = [{ EmployeeID: 21, CheckDate: '2026-10-27', GrossAmount: 1414.86 }];
  const ctsExport = { uploaded: true, participants: [{ id: 'P', name: 'Sonia Arden', status: 'Active', ratePct: 5, employeeId: '21' }] };
  const s = { data: { employees: [ARDEN], last_check_details: last, prior_checks: headers }, period_end: '2026-11-07', ctsExport };
  assert.equal(rule('cts_wrong_amount').run(s).length, 0);
  // Pending is checked like Active for the rate, but "no 401KP" waits until they are Active.
  const pend = { uploaded: true, participants: [{ id: 'P', name: 'Sonia Arden', status: 'Pending', ratePct: 5, employeeId: '21' }] };
  const noDed = { data: { employees: [ARDEN], last_check_details: last.slice(0, 2) }, period_end: '2026-11-07', ctsExport: pend };
  assert.equal(rule('cts_not_deducted').run(noDed).length, 0);
});
check('MyCTSavings at Preview or Actual reads this payroll’s own checks', () => {
  const own = [line(W2A, 'E', 'RG1', 'GROSS', 1000, '2026-10-28'), line(W2A, 'D', '401KP', 'K1', 30, '2026-10-28')];
  const s = { data: { employees: [W2A], check_details: own, last_check_details: [] }, period_end: '2026-10-24',
    checkDate: '2026-10-28', ctsavings: { code: '401KP', roster: [entry(11, 'opted_out', '2026-10-20')] } };
  assert.match(rule('cts_opted_out').run(s)[0].detail, /401KP \$30\.00 on this check; Opted Out in MyCTSavings/);
});
check('MyCTSavings from the run’s export: matched participants only; the register can only show who had nothing deducted', () => {
  const ctsExport = { uploaded: true, participants: [
    { id: 'P1', name: 'A', status: 'Opted Out', ratePct: 0, employeeId: '11' },
    { id: 'P2', name: 'B', status: 'Active', ratePct: 5, employeeId: '12' },
    { id: 'P3', name: 'C', status: 'Terminated', ratePct: 5, employeeId: '13' },
    { id: 'P4', name: 'Nobody, Matched', status: 'Active', ratePct: 5, employeeId: null }] };
  const emp = (e: any, n: string) => ({ ...e, EmployeeNumber: n });
  const employees = [emp(W2A, '0011'), emp(W2B, '0012'), emp(W2C, '0013'), { EmployeeID: 14, EmployeeNumber: '0014', LastFirst: 'New, Hire', EETaxType: 'W2' }];
  const register = [{ number: '0011', name: 'A', gross: 1000, erTax: 70, deductions: -42.5 },
    { number: '0012', name: 'B', gross: 800, erTax: 60, deductions: 0 },
    { number: '0013', name: 'C', gross: 500, erTax: 40, deductions: 25 }];
  const paidHours = [{ EmployeeID: 14, Hours: 8, EarningCode: 'RG1' }, { EmployeeID: 11, Hours: 8, EarningCode: 'RG1' }];
  const out = runExceptions({ data: { employees, paid_hours: paidHours, last_check_details: [] }, period_end: '2026-11-07',
    register, ctsExport, ctsavings: { code: '401KP', roster: [] } });
  const by = (k: string) => out.find((x) => x.key === k)!;
  /* C's $25 on the register is a deductions total of every kind together — Nerys Stanton's was a
     tax garnishment — so it is no evidence of a contribution and nobody is flagged for it. The
     same total going negative is a reimbursement as readily as a refund. */
  assert.equal(by('cts_opted_out').flags.length, 0);
  assert.equal(by('cts_refunds').quiet.length, 0);
  assert.match(by('cts_opted_out').note!, /one deductions total of every kind together/);
  // Nothing at all deducted does prove there was no contribution: B is Active and was not deducted.
  assert.deepEqual(by('cts_not_deducted').flags.map((f) => f.emp), ['12']);
  // Who is missing from MyCTSavings, or not in Fingercheck, is the cross-check's (scripts/test-ctsavings.mts).
  assert.ok(!out.some((r) => r.key === 'cts_not_enrolled' || r.key === 'cts_unmatched'));
  assert.ok(out.filter((r) => r.key.startsWith('cts')).every((r) => r.reviewer === false), 'MyCTSavings is the owner’s alone');
});
check('missing punch: a shift that started today is still on the clock, not an exception', () => {
  const punches = [
    { EmployeeID: 11, LastFirst: 'Stone, Al', PunchType: '0', ActualTime: '2026-10-26T08:00:00', Date: '2026-10-26' },
    { EmployeeID: 12, LastFirst: 'Reed, Bo', PunchType: '0', ActualTime: '2026-10-27T08:00:00', Date: '2026-10-27' }];
  const r = runExceptions({ data: { employees: [W2A, W2B], raw_punches: punches }, period_end: '2026-11-07', today: '2026-10-27' })
    .find((x) => x.key === 'missing_punch')!;
  assert.deepEqual(r.flags.map((f) => f.detail), ['Clocked in Mon, Oct 26 at 8:00 AM and never clocked out']);
  assert.deepEqual(r.quiet.map((f) => f.detail), ['In at 8:00 AM, still on the clock']);
});
check('missing punch is judged at the pull: old data waits for the next pull, it is not an exception', () => {
  // Pulled Tue, Oct 27 at 4:31 PM, looked at on Wed, Oct 28: Tuesday's open clock-ins were still going at the pull.
  const punches = [
    { EmployeeID: 11, LastFirst: 'Stone, Al', PunchType: '0', ActualTime: '2026-10-26T08:00:00', Date: '2026-10-26' },
    { EmployeeID: 12, LastFirst: 'Reed, Bo', PunchType: '0', ActualTime: '2026-10-27T08:00:00', Date: '2026-10-27' }];
  const r = runExceptions({ data: { employees: [W2A, W2B], raw_punches: punches }, period_end: '2026-11-07',
    today: '2026-10-28', pulledDay: '2026-10-27' }).find((x) => x.key === 'missing_punch')!;
  assert.deepEqual(r.flags.map((f) => f.emp), ['11'], 'Monday was over at the pull');
  assert.deepEqual(r.quiet.map((f) => f.detail), ['In Tue, Oct 27 at 8:00 AM; waiting for the next pull']);
  // The next morning's pull still has no clock-out for Tuesday: now it counts.
  const next = runExceptions({ data: { employees: [W2B], raw_punches: [punches[1]] }, period_end: '2026-11-07',
    today: '2026-10-28', pulledDay: '2026-10-28' }).find((x) => x.key === 'missing_punch')!;
  assert.equal(next.flags.length, 1);
  assert.equal(next.quiet.length, 0);
});
check('excluded from the early/late check: never flagged by it, every other rule still applies', () => {
  const punches = [
    { EmployeeID: 11, LastFirst: 'Stone, Al', PunchType: '0', ActualTime: '2026-10-26T06:00:00', Date: '2026-10-26' }];
  const s = { data: { employees: [W2A], raw_punches: punches }, period_end: '2026-10-24', offHoursExcluded: new Set(['11']) };
  const out = runExceptions(s);
  assert.equal(out.find((x) => x.key === 'off_hours')!.flags.length, 0);
  assert.equal(out.find((x) => x.key === 'missing_punch')!.flags.length, 1);
});
check('what the reviewer gets says no money', () => {
  const s: any = { data: { employees: [W2A], paid_hours: [{ EmployeeID: 11, LastFirst: 'Stone, Al', EarningCode: 'Gas', Hours: 8, Amount: 6, DateWorked: '2026-10-20' }] },
    period_end: '2026-10-24' };
  const out = runExceptions(s).filter((r) => r.reviewer);
  const said = out.flatMap((r) => r.flags.map((f) => f.plain ?? f.detail));
  assert.ok(said.length > 0);
  assert.ok(said.every((t) => !/\$/.test(t)), said.join(' | '));
});
check('an opt-out dated after the check date does not count yet', () => {
  const last = [line(W2A, 'E', 'RG1', 'GROSS', 1000, '2026-10-14'), line(W2A, 'D', '401KP', 'K1', 30, '2026-10-14')];
  const s = { data: { employees: [W2A], last_check_details: last }, period_end: '2026-10-24', checkDate: '2026-10-28',
    ctsavings: { code: '401KP', roster: [entry(11, 'enrolled', '2026-01-01', 3), entry(11, 'opted_out', '2026-11-01')] } };
  assert.equal(rule('cts_opted_out').run(s).length, 0);
});
check('with no roster, the MyCTSavings checks say so and flag nothing', () => {
  const out = runExceptions({ data: { employees: [W2A] }, period_end: '', ctsavings: { code: '401KP', roster: [] } });
  const r = out.find((x) => x.key === 'cts_opted_out')!;
  assert.equal(r.flags.length, 0);
  assert.match(r.note!, /No MyCTSavings export for this run yet/);
});

check('always bill as PM: CT Office hours and pay count as PM in the PM total; contractor lines are left alone', () => {
  const PMP = { EmployeeID: 9, EmployeeNumber: '0009', LastFirst: 'Bardo, Paloma', CostCenter1: 'NM', CostCenter2: 'PM',
    PayType: 'Hourly', EETaxType: 'W2' };
  const d = (code: string, cc2: string, amt: number) => ({ CheckHeaderID: 1, SourceRecordID: Math.random(), EmployeeID: 9,
    LastFirst: PMP.LastFirst, CheckDate: '2026-10-28', RecordType: 'E', Code: code, CodeType: 'GROSS', Amount: amt,
    CC1Code: 'NM', CC2Code: cc2, ChargeDate: '2026-10-12' });
  const data = { employees: [PMP], checks: [{ CheckHeaderID: 1, EmployeeID: 9, CheckDate: '2026-10-28',
      GrossAmount: 1000, TotalEmployerTaxes: 0 }],
    paid_hours: [{ EmployeeID: 9, LastFirst: PMP.LastFirst, EarningCode: 'RG1', Hours: 6, cc2Code: 'CT Office' },
      { EmployeeID: 9, LastFirst: PMP.LastFirst, EarningCode: 'RG1', Hours: 2, cc2Code: 'PM' },
      { EmployeeID: 9, LastFirst: PMP.LastFirst, EarningCode: 'RG1', Hours: 1, cc2Code: 'Contractor' }],
    check_details: [d('RG1', 'CT Office', 750), d('RG1', 'PM', 250)] };
  const { data: moved, remap } = applyBillAs(data, new Map([['9', 'PM']]));
  assert.equal(remap!.employees, 1);
  assert.equal(remap!.hours, 6);
  assert.equal(remap!.amount, 750);
  assert.deepEqual(remap!.moves.map((m) => `${m.from}→${m.to}`), ['CT Office→PM']);
  assert.equal(moved.paid_hours[2].cc2Code, 'Contractor');
  assert.equal(data.paid_hours[0].cc2Code, 'CT Office');           // the snapshot itself is untouched
  const opts = { otMultiplier: 1.5, managerNames: ['Paloma Bardo'] };
  const before = inputsFromSnapshot({ mode: 'actual', data, period_end: '2026-10-24' }, opts);
  const after = inputsFromSnapshot({ mode: 'actual', data: moved, period_end: '2026-10-24' }, opts);
  assert.equal(after.controls.property_manager!.gross, 1000);
  assert.ok((before.controls.property_manager?.gross ?? 0) < 1000);
  // Nothing billed changes in total: the money moves from the department lines to the PM, not in or out.
  assert.equal(after.controls.department!.gross, before.controls.department!.gross);
});

check('holiday hours need no request and are not flagged; PTO without one still is (Dec 7 2026)', () => {
  const ph = (code: string) => ({ TimeClockPaidHourID: Math.random(), EmployeeID: GUARD.EmployeeID, LastFirst: GUARD.LastFirst,
    EarningCode: code, Hours: 8, DateWorked: '2026-11-26T00:00:00', cc1Code: 'SP', cc2Code: 'Sec' });
  const flags = rule('time_off_request').run({ data: { paid_hours: [ph('HO'), ph('PTO')], absences: [], employees: [GUARD] }, period_end: '2026-12-05' });
  assert.equal(flags.length, 1);
  assert.match(flags[0].detail, /Paid time off/);
});

check('the rule set: schedule rule gone, fixed-hours rule in; every rule says what to fix', () => {
  const keys = RULES.map((r) => r.key);
  assert.ok(!keys.includes('off_schedule'));
  for (const k of ['iojm', 'missing_punch', 'off_hours', 'department_changed', 'overtime_over_5', 'no_job',
    'stale_rate', 'time_off_request', 'gas', 'not_to_payroll', 'dead_property',
    'cts_opted_out', 'cts_not_deducted', 'cts_wrong_amount']) assert.ok(keys.includes(k), k);
  assert.ok(RULES.every((r) => r.fix && r.fix.length > 10));
});

/* Sofia answered 42 rows Correct and the page went on saying none were answered: the
   copy kept with her answer comes back out of a jsonb column with its keys shortest first,
   so comparing the text never matched and every row read as changed since. */
check('an answer still stands after the stored copy comes back with its keys reordered', () => {
  const row = buildReviewRows({
    employees: [{ EmployeeID: 7, EmployeeNumber: '0007', LastFirst: 'Arden, Sonia',
      CostCenter1: 'SP J5', CostCenter2: 'Cleaning', EETaxType: 'W2' }],
    cost_centers_1: [{ Code: 'SP J5', Description: 'SBM JANITOR' }],
    cost_centers_2: [{ Code: 'Cleaning', Description: 'CLEANING' }],
    paid_hours: [{ EmployeeID: 7, EarningCode: 'RG1', Hours: 8, cc1Code: 'SP J5', cc2Code: 'Cleaning', JobPunch: '15-B10' }],
  }, { unitProperty: new Map([['15-b10', 'Sumner 73']]), sbm: new Set(['Sumner 73']) })[0];
  const seen = seenOf(row);
  // As Postgres gives it back: keys by length, shortest first.
  const fromJsonb = { gas: seen.gas, positions: seen.positions, properties: seen.properties, departments: seen.departments };
  assert.notEqual(JSON.stringify(fromJsonb), JSON.stringify(seen));   // the text differs
  assert.ok(sameSeen(fromJsonb, seen));                                // the answer stands
  // A real change still asks again: an hour moved to another property.
  const moved = { ...seen, properties: ['Sumner 73:7'] };
  assert.ok(!sameSeen(fromJsonb, moved));
});

/* Nerys Stanton was flagged as deducted for MyCTSavings on a tax garnishment, because the
   Preview register gives one deductions total of every kind together. Only the retirement
   code counts — and it is a Roth 401(k) in Fingercheck now, under a code nobody has told
   the portal about. */
check('MyCTSavings: a garnishment is not a contribution, and a Roth code is', () => {
  const cd = (code: string, type: string, amt: number) =>
    line(W2A, 'D', code, type, amt, '2026-11-13');
  const gross = line(W2A, 'E', 'RG1', 'GROSS', 1000, '2026-11-13');
  const roster = [entry(11, 'opted_out', '2026-10-20')];
  const run = (details: any[]) => rule('cts_opted_out').run({
    data: { employees: [W2A], check_details: details, last_check_details: [] },
    period_end: '2026-11-07', checkDate: '2026-11-13', ctsavings: { code: '401KP', roster } });

  // A garnishment, child support and a reimbursement: none of them is the plan.
  assert.equal(run([gross, cd('CT CS60', 'G1', 137), cd('CS_FS', 'G1', 2), cd('RE18', 'R1', -53.5)]).length, 0);
  // The Roth code Fingercheck now uses is read as the plan without anyone configuring it.
  const roth = run([gross, cd('ROTH401', 'K1', 30)]);
  assert.equal(roth.length, 1);
  assert.match(roth[0].detail, /ROTH401 \$30\.00 on this check; Opted Out in MyCTSavings/);
  // And the code it ran under before still is, so an older payroll reads back the same.
  assert.match(run([gross, cd('401KP', 'K1', 30)])[0].detail, /401KP \$30\.00/);
  // A refund now comes off the retirement code, not off the register's mixed total.
  const refund = rule('cts_refunds').run({
    data: { employees: [W2A], check_details: [gross, cd('ROTH401', 'K1', -42.5)], last_check_details: [] },
    period_end: '2026-11-07', checkDate: '2026-11-13', ctsavings: { code: '401KP', roster } });
  assert.match(refund[0].detail, /Refund of \$42\.50 \(ROTH401\) on this check; Opted Out/);
});

/* Javier Moran worked 11/6 on SP19 — Fingercheck's general job for 15-17 Evergreen, the whole
   building. It was on the codes-and-units list with the code repeated as the Rent Manager
   unit, so nothing flagged it and the hours would have gone out as unit turn. */
check('a contractor on a general property job is flagged although the code is on the list', () => {
  const CON = { EmployeeID: 21, EmployeeNumber: '0021', LastFirst: 'Moran, Javier',
    CostCenter1: 'NM', CostCenter2: 'Contractor', EETaxType: 'NEC', PayType: 'Hourly' };
  const punch = (job: string, code = 'RG2', hours = 6.8333) => ({ EmployeeID: 21, LastFirst: CON.LastFirst,
    EarningCode: code, Hours: hours, cc1Code: 'NM', cc2Code: 'Contractor', JobPunch: job,
    DateWorked: '2026-11-06T00:00:00', TimeClockPaidHourID: `${job}-${code}` });
  const s = {
    data: { employees: [CON], paid_hours: [punch('SP19'), punch('SP19', 'OT2', 1.6334), punch('30-C5')],
      jobs: [{ Code: 'SP19', Description: '15-17 Evergreen Avenue, Hartford CT' },
        { Code: '30-C5', Description: '30 Forest Street Unit C5' }] },
    period_end: '2026-11-07',
    unitJobs: new Set(['sp19', '30-c5']), propertyJobs: new Set(['sp19']),
  };
  const flags = rule('no_job').run(s as any);
  // Both SP19 lines, and not the apartment.
  assert.deepEqual(flags.map((f) => f.job), ['SP19', 'SP19']);
  assert.match(flags[0].detail, /is the whole property, not a unit/);
  assert.match(flags[0].detail, /say what was done there/);
  assert.match(flags[0].detail, /bills to the property, not unit turn/);
  // The reviewer is asked what was done and nothing about where it is billed.
  assert.match(flags[0].plain!, /say what was done there, or move the hours to the unit/);
  assert.ok(!/unit turn/.test(flags[0].plain!));
  // Nova's own office is flagged too, and the reviewer is not told about billing (owner, Dec 22 2026).
  const office = rule('no_job').run({ ...s, unitJobs: new Set(['ofc']), officeJobs: new Set(['ofc']),
    data: { ...s.data, paid_hours: [punch('OFC')] } } as any);
  assert.match(office[0].detail, /Nova’s own office/);
  assert.ok(!/bill/.test(office[0].plain!));
  // A code nobody knows at all still reads differently: it is not billable anywhere yet.
  const unknown = rule('no_job').run({ ...s,
    data: { ...s.data, paid_hours: [punch('ZZ9')] } } as any);
  assert.match(unknown[0].detail, /not on Fingercheck’s job list/);
});

check('the email notices name people by their job, never by a gendered pronoun (PAY-03)', () => {
  for (const n of NOTICES) assert.ok(!/\b(she|her|hers|he|him|his)\b/i.test(n.label), n.label);
  assert.match(NOTICES.find((n) => n.key === 'notify_for_me')!.label, /a row they say needs a change/);
});

/* The same run said 70, 81, 92 and 67 on different pages (visual sweep, Nov 2026): the Overview and
   Step 2 counted the office-only rules as the reviewer's, the review page added the answers to accept,
   the step's gate added the fixes being checked, and the email left the office-only rules out. Every
   page now counts through reviewCounts (lib/payroll-review-counts), and each number says which it is. */
{
  const { actionable } = await import('../lib/payroll-exceptions-load.ts');
  const counts = await import('../lib/payroll-review-counts.ts').catch(() => null);
  const fl = (states: string[]) => states.map((state, i) => ({ key: `k${i}`, state }));
  const x = {
    rules: [
      { key: 'off_hours', reviewer: true, flags: fl(['open', 'sent', 'still_present', 'fixed', 'not_error_pending', 'verified', 'not_error', 'ok']) },
      { key: 'missing_punch', reviewer: true, flags: fl(['open', 'open']) },
      // The office's own rule: never sent to the reviewer.
      { key: 'stale_rate', reviewer: false, flags: fl(['open', 'fixed']) },
      // MyCTSavings belongs to Payroll Entry (Step 4), not the time-card review.
      { key: 'cts_not_deducted', reviewer: false, flags: fl(['open', 'open', 'open']) },
    ],
    confirmRows: [], period: { ends_on: '2026-11-07' }, pull: { day: '2026-11-01' },
  };
  check('one count of time-card exceptions: what is with the reviewer, the office\'s, to accept, being checked', () => {
    assert.ok(counts, 'lib/payroll-review-counts.ts is the one place exceptions are counted');
    const c = counts!.reviewCounts(x.rules);
    assert.deepEqual({ withReviewer: c.withReviewer, forOffice: c.forOffice, toAccept: c.toAccept, open: c.open,
      checking: c.checking, notDone: c.notDone, done: c.done, total: c.total },
    { withReviewer: 5, forOffice: 1, toAccept: 1, open: 7, checking: 2, notDone: 9, done: 3, total: 12 });
    // MyCTSavings is not a time-card exception anywhere.
    assert.equal(counts!.timeCardRules(x.rules).some((r: any) => r.key.startsWith('cts')), false);
    // What goes to the reviewer is exactly what the email lists.
    assert.equal(c.withReviewer, actionable(x.rules).reduce((t: number, g: any) => t + g.flags.length, 0));
    // The notices say the same: hers is what is with her, not the office's own rule.
    const s = reviewState(x);
    assert.deepEqual([s.hers, s.forAdmin, s.checking], [c.withReviewer, c.toAccept, c.checking]);
    assert.equal(s.forOffice, c.forOffice);
    assert.match(counts!.openLine(c), /^7 open: 5 with the reviewer, 1 “not an error” to accept, 1 for the office$/);
  });
  check('every page that shows an exception count reads it from reviewCounts', () => {
    const src = (f: string) => readFileSync(f, 'utf8');
    for (const f of ['lib/payroll-guide.ts', 'lib/payroll-review-notices.ts', 'components/payroll/ExceptionsBoard.tsx',
      'app/payroll/runs/[id]/exceptions/ExceptionsView.tsx', 'app/api/cron/fingercheck-pull/route.ts', 'lib/payroll-reviewer-email.ts']) {
      assert.match(src(f), /payroll-review-counts/, `${f} counts through lib/payroll-review-counts`);
      // No page keeps a list of states of its own.
      assert.ok(!/\['open', 'sent', 'still_present'/.test(src(f)), `${f} lists the open states itself`);
    }
    assert.match(src('app/payroll/page.tsx'), /openLine\(/, 'the overview says which number it shows');
    assert.match(src('app/payroll/runs/[id]/RunGuide.tsx'), /d\.counts\.withReviewer/, 'Send names what is emailed');
  });
}

/* A note in Spanish reads in English on the office's board (lib/payroll-note-english), the original beneath. */
check('a Spanish note is sent to the translator once; an English one never', () => {
  const es = 'Me quedé arreglando la cerradura del apartamento 4B porque el inquilino se mudaba hoy';
  const es2 = 'me mandaron a montar una ventana nueva, por eso ponche tarde';
  const en = 'Stayed late to finish the boiler at the office building';
  assert.ok(!looksEnglish(es) && !looksEnglish(es2), 'the techs’ Spanish is recognized');
  assert.ok(looksEnglish(en), 'plain English is left alone');
  // The painters' short notes on the make-ready board (Dec 10 2026).
  for (const t of ['En proceso', 'En proceso 2 cuartos', 'Pintado, 2 manos', 'Falta el techo']) assert.ok(!looksEnglish(t), `"${t}" is Spanish`);
  for (const t of ['In progress', '2 bedroom, 2 coats', 'Done']) assert.ok(looksEnglish(t), `"${t}" is English`);
  assert.equal(needsEnglish(es, null), true);
  assert.equal(needsEnglish(en, null), false);
  assert.equal(needsEnglish(null, null), false);
  // Kept once for this note: not sent again, and shown.
  const kept = { of: hashOf(es), text: 'I stayed fixing the lock of apartment 4B because the tenant was moving today', lang: 'es' };
  assert.equal(needsEnglish(es, kept), false);
  assert.equal(englishOf(es, kept), kept.text);
});

check('English kept for an earlier wording of the note is not shown for the new one', () => {
  const was = 'Me quedé arreglando la puerta';
  const now = 'Me quedé arreglando la puerta y la ventana';
  const kept = { of: hashOf(was), text: 'I stayed fixing the door', lang: 'es' };
  assert.equal(englishOf(now, kept), null, 'a changed note shows as written');
  assert.equal(needsEnglish(now, kept), true, 'and is translated again');
  // A translator that hands the same words back adds nothing to show.
  assert.equal(englishOf(was, { of: hashOf(was), text: was, lang: 'es' }), null);
});

check('only someone shown the notes as written gets their English, and only an editor sends any', () => {
  const panels = readFileSync('app/payroll/runs/[id]/panels.tsx', 'utf8');
  assert.match(panels, /seesAllPay\(reader\.perms\)\)\s*\n?\s*x\.noteTrouble = await addNoteEnglish\(sb, id, x, holds\(reader\.perms, 'payroll\.runs\.hours', 'edit'\)\)/);
  // The reviewer's page is handed reviewerView() only, which names its fields: no English there.
  assert.ok(!/noteEnglish/.test(readFileSync('lib/payroll-exceptions-load.ts', 'utf8')));
});

check('firstName: "Last, First" gives the first name, not the last (consistency plan B2)', () => {
  assert.equal(firstName('Pell, Rufus'), 'Rufus');
  assert.equal(firstName('Rufus Pell'), 'Rufus');
  assert.equal(firstName('  pell ,  rufus  james '), 'Rufus');
  assert.equal(firstName('Rufus'), 'Rufus');
  assert.equal(firstName(''), 'someone');
  assert.equal(firstName(null), 'someone');
  assert.equal(firstName(null, 'the office'), 'the office');
  // The one helper: no screen keeps its own comma-splitting copy.
  for (const f of ['components/payroll/ExceptionsBoard.tsx', 'components/payroll/ConfirmRows.tsx']) {
    assert.ok(!/const firstName\s*=/.test(readFileSync(f, 'utf8')), f);
  }
  assert.equal(personName('pell, rufus'), 'Pell, Rufus');
});

check('Payroll emails the job holder on Permissions › Jobs; the old setting only while nobody holds it', () => {
  assert.deepEqual(pickRecipient({ email: 'job@example.invalid', name: 'Job Holder' }, 'old@example.invalid', 'Old'),
    { email: 'job@example.invalid', name: 'Job Holder', from: 'job' });
  assert.deepEqual(pickRecipient(null, ' old@example.invalid ', 'Old'), { email: 'old@example.invalid', name: 'Old', from: 'setting' });
  assert.deepEqual(pickRecipient({ email: '  ', name: 'x' }, 'old@example.invalid'), { email: 'old@example.invalid', name: null, from: 'setting' });
  assert.deepEqual(pickRecipient(undefined, null), { email: null, name: null, from: 'none' });
  // Every place that sent to review_email or tovi_email now asks lib/payroll-jobs.ts.
  for (const f of ['lib/payroll-exceptions-load.ts', 'lib/payroll-setup-checks.ts', 'lib/payroll-guide.ts',
    'lib/payroll-final-changes-send.ts', 'lib/payroll-commission-actions.ts', 'lib/payroll-approval-actions.ts']) {
    const src = readFileSync(f, 'utf8');
    assert.ok(!/'(review_email|tovi_email)'/.test(src), `${f} still reads the old setting itself`);
    assert.match(src, /(reviewer|approver)Recipient/, f);
  }
});

/* A fake database for the job readers: the rpc's rows, and payroll_settings rows. */
const fakeDb = (holders: any[], settings: Record<string, string> = {}, rpcError = false) => ({
  rpc: async (name: string) => (name === 'payroll_job_holders'
    ? (rpcError ? { data: null, error: { message: 'no such function' } } : { data: holders, error: null }) : { data: null, error: { message: name } }),
  from: (_t: string) => ({ select: () => ({ in: async (_c: string, keys: string[]) =>
    ({ data: keys.filter((k) => k in settings).map((k) => ({ key: k, value: settings[k] })), error: null }) }) }),
});

await (async () => {
  const name = 'One person may hold several jobs: the Approver job is read as the approver, the old setting set aside';
  try {
    const same = { email: 'office@example.invalid', name: 'Office' };
    const db = fakeDb([{ job_key: 'run_preparer', ...same }, { job_key: 'approver', ...same },
      { job_key: 'exception_reviewer', email: 'reviewer@example.invalid', name: 'Reviewer' }],
      { tovi_email: 'old@example.invalid', tovi_name: 'Old', review_email: 'old-review@example.invalid' });
    assert.deepEqual(await approverRecipient(db), { email: 'office@example.invalid', name: 'Office', from: 'job' });
    assert.deepEqual(await reviewerRecipient(db), { email: 'reviewer@example.invalid', name: 'Reviewer', from: 'job' });
    const all = await payrollJobHolders(db);
    assert.equal(all.get('run_preparer')?.email, all.get('approver')?.email);
    // Nobody holds it, or the function is not there yet (before the live migration): the old setting answers.
    assert.deepEqual(await approverRecipient(fakeDb([], { tovi_email: 'old@example.invalid', tovi_name: 'Old' })),
      { email: 'old@example.invalid', name: 'Old', from: 'setting' });
    assert.deepEqual(await approverRecipient(fakeDb([], { tovi_email: 'old@example.invalid' }, true)),
      { email: 'old@example.invalid', name: null, from: 'setting' });
    console.log('ok  ', name);
  } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
})();

check('A stalled step: prep, the approval, processing and the wire, each once (Overseer copied, plan B6/owner Dec 15 2026)', () => {
  const steps = (over: Record<string, any> = {}) => [
    { key: 'start', n: 1, title: 'Start the run', status: 'done' },
    { key: 'review', n: 2, title: 'Review time cards', status: 'needs_you' },
    { key: 'tovi', n: 7, title: 'Approval', status: 'waiting', data: {} },
    { key: 'process', n: 8, title: 'Process', status: 'not_started' },
    { key: 'wire', n: 12, title: 'Wire', status: 'not_started', data: {} },
  ].map((s) => ({ ...s, ...(over[s.key] ?? {}) }));
  const phases = [{ key: 'prepare', steps: ['start', 'review'] }];
  const period = { ends_on: '2026-11-21', process_on: '2026-11-23' };
  const now = new Date('2026-11-20T15:00:00Z');
  // Before any due time: nothing.
  assert.deepEqual(runStalls({ steps: steps(), phases }, { status: 'open' }, period, '2026-11-20', now), []);
  // Prep is due by the Friday (the period's last day less one); the next day it is a stall, once.
  const sat = runStalls({ steps: steps(), phases }, { status: 'open' }, period, '2026-11-21', now);
  assert.deepEqual(sat.map((s) => s.event), ['stall:prep']);
  assert.match(sat[0].text, /Step 2, Review time cards/);
  // The approval: waiting past the threshold, unanswered and not stale; a fresh link is a new stall.
  const sentAt = new Date(now.getTime() - (APPROVAL_STALL_H * 3600_000 + 60_000)).toISOString();
  const withLink = (link: any) => runStalls({ steps: steps({ review: { status: 'done' }, tovi: { data: { link } } }), phases },
    { status: 'open' }, period, '2026-11-20', now).map((s) => s.event);
  assert.deepEqual(withLink({ sentAt }), [`stall:approval:${sentAt}`]);
  assert.deepEqual(withLink({ sentAt: now.toISOString() }), []);
  assert.deepEqual(withLink({ sentAt, answeredAt: now.toISOString() }), []);
  assert.deepEqual(withLink({ sentAt, stale: true }), []);
  // Processing: past its process date and not processed; done, it is not.
  const done = { review: { status: 'done' }, tovi: { status: 'done' } };
  assert.deepEqual(runStalls({ steps: steps(done), phases }, { status: 'open' }, period, '2026-11-24', now).map((s) => s.event), ['stall:process']);
  assert.deepEqual(runStalls({ steps: steps({ ...done, process: { status: 'done' } }), phases }, { status: 'open' }, period, '2026-11-24', now), []);
  // The wire: late and not ticked; off (Fingercheck drafts it) is never a stall.
  const wire = (data: any) => runStalls({ steps: steps({ ...done, process: { status: 'done' }, wire: { data } }), phases },
    { status: 'open' }, period, '2026-11-26', now).map((s) => s.event);
  assert.deepEqual(wire({ late: true, dueOn: '2026-11-24' }), ['stall:wire']);
  assert.deepEqual(wire({ late: true, off: true }), []);
  // A closed run has no stalls.
  assert.deepEqual(runStalls({ steps: steps(), phases }, { status: 'closed' }, period, '2026-12-30', now), []);
  // The Overseer is copied; an address on the list too goes once; turned off, only the Overseer.
  assert.deepEqual(noticeRecipients('a@example.invalid, Over@example.invalid', false, ['over@example.invalid']), ['a@example.invalid', 'Over@example.invalid']);
  assert.deepEqual(noticeRecipients('a@example.invalid', true, ['over@example.invalid']), ['over@example.invalid']);
  // The Run preparer job's holder gets every run notice with the list (owner, Dec 16 2026): once if already on
  // it, alone when the list is empty, and not when that kind of notice is turned off.
  assert.deepEqual(noticeRecipients('a@example.invalid', false, [], 'prep@example.invalid'), ['a@example.invalid', 'prep@example.invalid']);
  assert.deepEqual(noticeRecipients('Prep@example.invalid', false, [], 'prep@example.invalid'), ['Prep@example.invalid']);
  assert.deepEqual(noticeRecipients('', false, [], 'prep@example.invalid'), ['prep@example.invalid']);
  assert.deepEqual(noticeRecipients('a@example.invalid', true, ['over@example.invalid'], 'prep@example.invalid'), ['over@example.invalid']);
  assert.deepEqual(noticeRecipients('a@example.invalid', false, [], null), ['a@example.invalid']);
  // Every run notice and the approver's answer go through the job: notifyWhy and the answer read the holder.
  const notifySrc = readFileSync('lib/payroll-notify.ts', 'utf8');
  assert.match(notifySrc, /holders\.get\('run_preparer'\)/);
  assert.match(readFileSync('lib/payroll-approval-actions.ts', 'utf8'), /noticeList\(/);
  // The watcher sends each stall once (its event is the "sent once" key) and copies the Overseer job's holder.
  const watch = readFileSync('app/api/cron/payroll-watch/route.ts', 'utf8');
  assert.match(watch, /runStalls\(/);
  assert.match(watch, /get\('overseer'\)/);
  assert.match(watch, /event: s\.event/);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
