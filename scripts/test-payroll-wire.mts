/**
 * The wire to Fingercheck (Step 12), and the special payroll's checks kept off the regular run.
 *
 * Run with: npm run test:wire
 */
import assert from 'node:assert/strict';
import { nextBusinessDay, processedOn, reminderOnRun, wireDueOn, wireReminderDue, WIRE_STEP_FROM } from '../lib/payroll-wire.ts';
import { isFortnightCheck, regularLines, specialCheckIds } from '../lib/payroll-special-checks.ts';
import { GUIDE_STEPS } from '../lib/payroll-steps.ts';
import { REMINDER_STEPS, commissionStepFor, isReminderStep, reminderStepWords } from '../lib/payroll-reminder-steps.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
/* A New York wall-clock time, as the instant it is (November: UTC−5). */
const ny = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00-05:00`);

check('the wire is Step 12, the last before closing (owner, Nov 23 2026), and the run has thirteen steps', () => {
  const keys = GUIDE_STEPS.map((s) => s.key);
  assert.equal(keys.indexOf('wire'), keys.indexOf('close') - 1);
  assert.equal(GUIDE_STEPS.find((s) => s.key === 'wire')!.n, 12);
  assert.equal(GUIDE_STEPS.length, 13);
  GUIDE_STEPS.forEach((s, i) => assert.equal(s.n, i + 1, `${s.key} is numbered ${s.n}`));
});

check('the wire is due the business day after processing: Friday’s payroll is wired on Monday', () => {
  assert.equal(nextBusinessDay('2026-11-23'), '2026-11-24');   // Mon → Tue
  assert.equal(nextBusinessDay('2026-11-20'), '2026-11-23');   // Fri → Mon
  assert.equal(nextBusinessDay('2026-11-21'), '2026-11-23');   // Sat → Mon
  assert.equal(wireDueOn(null), null);
});

check('processed is the New York day "I’ve processed it" was pressed, else the day the checks were found', () => {
  // 11:30 PM in New York on the 23rd is the 24th in UTC: still the 23rd.
  assert.equal(processedOn({ processed: { at: '2026-11-24T04:30:00Z' } }, false), '2026-11-23');
  assert.equal(processedOn({ checksNotified: '2026-11-24T15:00:00Z' }, true), '2026-11-24');
  // The checks' notice alone counts only once the checks are actually in.
  assert.equal(processedOn({ checksNotified: '2026-11-24T15:00:00Z' }, false), null);
  assert.equal(processedOn({}, true), null);
});

check('no reminder before it is due, before 9:00 AM, or at the weekend', () => {
  const due = '2026-11-24';
  assert.equal(wireReminderDue(due, ny('2026-11-23', '15:00')), null);   // processing day
  assert.equal(wireReminderDue(due, ny('2026-11-24', '08:59')), null);
  assert.equal(wireReminderDue('2026-11-27', ny('2026-11-28', '10:00')), null);   // Saturday
  assert.equal(wireReminderDue(null, ny('2026-11-24', '10:00')), null);
});

check('a morning and an afternoon reminder each day, each with its own key so it is sent once', () => {
  const due = '2026-11-24';
  assert.deepEqual(wireReminderDue(due, ny('2026-11-24', '09:00')), { day: '2026-11-24', slot: 'am', event: 'wire:2026-11-24:am' });
  assert.equal(wireReminderDue(due, ny('2026-11-24', '13:59'))!.slot, 'am');
  assert.deepEqual(wireReminderDue(due, ny('2026-11-24', '14:00')), { day: '2026-11-24', slot: 'pm', event: 'wire:2026-11-24:pm' });
  // Every business day after, until it is ticked.
  assert.equal(wireReminderDue(due, ny('2026-11-25', '09:05'))!.event, 'wire:2026-11-25:am');
  assert.equal(wireReminderDue(due, ny('2026-11-30', '16:00'))!.event, 'wire:2026-11-30:pm');
});

check('a run processed before the step existed is never reminded', () => {
  assert.ok('2026-11-20' < WIRE_STEP_FROM);
  assert.ok(!('2026-11-24' < WIRE_STEP_FROM));
});

/* The headers as Fingercheck gave them on Nov 23 2026: the fortnight and the commission month. */
const headers = [
  { CheckHeaderID: 1, PeriodBegin: '2026-10-25T00:00:00', PeriodEnd: '2026-11-07T00:00:00', CheckDate: '2026-11-10T00:00:00' },
  { CheckHeaderID: 2, PeriodBegin: '2026-10-15T00:00:00', PeriodEnd: '2026-11-14T00:00:00', CheckDate: '2026-11-17T00:00:00' },
];

check('a fortnight’s check is the regular payroll; the commission month’s is a special one', () => {
  assert.equal(isFortnightCheck(headers[0]), true);
  assert.equal(isFortnightCheck(headers[1]), false);
  assert.deepEqual([...specialCheckIds(headers)], ['2']);
  // A header with no period is not called special on a guess.
  assert.equal(isFortnightCheck({}), true);
});

check('commission lines are taken off the last check; lines whose header is not to hand stay', () => {
  const lines = [
    { CheckHeaderID: 1, Code: '1099', Amount: 3230.77 },
    { CheckHeaderID: 2, Code: 'CO', Amount: 285 },
    { CheckHeaderID: 9, Code: 'RG1', Amount: 500 },
  ];
  assert.deepEqual(regularLines(lines, headers).map((l) => l.Code), ['1099', 'RG1']);
  assert.deepEqual(regularLines(lines, []).map((l) => l.Code), ['1099', 'CO', 'RG1']);
});

check('a reminder is on every run of its kind, or only on the runs chosen', () => {
  const regular = { run_type: 'regular', period_id: 'p1' }, commission = { run_type: 'commission', period_id: 'c1' };
  assert.equal(reminderOnRun({ run_type: 'regular' }, regular), true);
  assert.equal(reminderOnRun({ run_type: 'regular' }, commission), false);
  assert.equal(reminderOnRun({ run_type: 'both' }, commission), true);
  // Chosen runs: only those periods, whatever its kind says.
  assert.equal(reminderOnRun({ run_type: 'regular', period_ids: ['p1'] }, regular), true);
  assert.equal(reminderOnRun({ run_type: 'regular', period_ids: ['p2'] }, regular), false);
  assert.equal(reminderOnRun({ run_type: 'regular', period_ids: ['c1'] }, commission), true);
  // An empty choice is no choice: every run of its kind.
  assert.equal(reminderOnRun({ run_type: 'regular', period_ids: [] }, regular), true);
});

check('a reminder can be on any step of the run, and a commission run shows it on its own step or with the wire', () => {
  assert.deepEqual(REMINDER_STEPS.map((s) => s.key), GUIDE_STEPS.map((s) => s.key));
  assert.ok(isReminderStep('figures') && isReminderStep('close') && !isReminderStep('nowhere'));
  assert.equal(reminderStepWords('entry'), 'Payroll Entry in Fingercheck (Step 4)');
  assert.equal(commissionStepFor('post'), 'post');
  assert.equal(commissionStepFor('close'), 'close');
  // The commission run has no Payroll Entry, register or tubs: those show with its wire.
  for (const k of ['start', 'review', 'tubs', 'entry', 'register', 'figures']) assert.equal(commissionStepFor(k), 'wire', k);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
if (failures) process.exit(1);
