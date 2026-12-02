/**
 * The time card the reviewer reads in the portal (lib/payroll-timecard), held to what Fingercheck's own
 * Time Card page shows for the same records. The figures below are the owner's screenshots of a real
 * card (Nov 2026), with the person and places made up.
 *
 * Run with: npm run test:timecard
 */
import assert from 'node:assert/strict';
import { buildTimeCard, pairDay, toPunch, daysBetween, earningName, punchesFromTimeCards } from '../lib/payroll-timecard.ts';
import { punchProblem, punchBody, changeSeen, inputFromPunch, logged, PUNCH_TYPES } from '../lib/payroll-punch.ts';
import { writePunch, fingercheckWritesEnabled } from '../lib/fingercheck-write.ts';

let failures = 0;
/* Checks run one after another; an async one is awaited before the next starts and before the count. */
let queue: Promise<void> = Promise.resolve();
const check = (name: string, fn: () => void | Promise<void>) => {
  queue = queue.then(async () => {
    try { await fn(); console.log('ok  ', name); }
    catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
  });
};

const EMP = { id: '1147001', number: '6796', name: 'Rowe, Jolene' };
const base = { EmployeeID: 1147001, EmployeeNumber: '6796', LastFirst: 'Rowe, Jolene', SSN: '123-45-6789' };
const p = (date: string, time: string, type: number, extra: any = {}) => ({ ...base, Date: `${date}T00:00:00`,
  ActualTime: `${date}T${time}:00`, RoundedTime: `${date}T${time}:00`, PunchType: type, JobPunch: 'SP27',
  JobDescriptionPunch: '166 Collins St Hartford, CT', CostCenter1PunchCode: 'SP M4', CostCenter2PunchCode: 'MAINT', ...extra });
const p_ = p;
const paid = (date: string, code: string, hours: number, extra: any = {}) => ({ ...base, DateWorked: `${date}T00:00:00`,
  EarningCode: code, Hours: hours, Rate: 25, Amount: hours * 25, cc1Code: 'SP M4', cc2Code: 'MAINT', JobPunch: 'SP27',
  ActualTimeIn: `${date}T08:00:00`, ActualTimeOut: `${date}T17:00:00`, ...extra });

const card = () => buildTimeCard({
  employee: EMP, start: '2026-11-08', end: '2026-11-21', source: 'live', readAt: '2026-11-20T22:00:00Z',
  raw: [
    // Thu Nov 12: 8:06 AM – 5:00 PM, 8.90 worked, 7.90 paid (a 1.00 automatic break).
    p('2026-11-12', '08:06', 0), p('2026-11-12', '17:00', 1),
    // Thu Nov 19: in at 10:05 AM, out at 5:25 PM on another job (IOJM), with 2.00 sick in the morning.
    p('2026-11-19', '10:05', 0), p('2026-11-19', '17:25', 1, { JobPunch: 'SP30', JobDescriptionPunch: '65 Sumner St' }),
    // Fri Nov 20: 8:08 AM in, 5:22 PM out as an Auto punch from the phone, with a note, edited.
    p('2026-11-20', '08:08', 0), p('2026-11-20', '17:22', 7, { Note: 'terminando de ayudarle a Enrique en 272',
      EntryDetails: 'MobilePunch 166 Collins St, Hartford, CT 06105, USA', IsPunchEdit: true,
      TimeClockHistoryGuid: '6f1c2c1e-1111-2222-3333-444455556666' }),
    // Someone else's punch is never on this card.
    { ...p('2026-11-12', '07:00', 0), EmployeeNumber: '9999', EmployeeID: 9 },
  ],
  paid: [
    paid('2026-11-12', 'RG1', 7.9),
    paid('2026-11-19', 'RG2', 6.33), paid('2026-11-19', 'SK', 2, { ActualTimeIn: null, ActualTimeOut: null, JobPunch: null }),
    paid('2026-11-20', 'RG2', 8.23),
    paid('2026-11-20', 'GAS', 0, { Amount: 40 }),
  ],
  absences: [{ ...base, Date: '2026-11-19T00:00:00', Code: 'SK', Description: 'Sick', Hours: 2, Minutes: 0, AbsenceRequestStatus: 'Approved' }],
  schedules: [{ EmployeeNumber: '6796', StartDate: '2026-11-12T00:00:00', StartTime: '8:00 AM', EndDate: '2026-11-12T00:00:00', EndTime: '5:00 PM' },
    { EmployeeNumber: '6796', StartDate: '2026-11-19T00:00:00', StartTime: '2026-11-19T08:00:00', EndDate: '2026-11-19T00:00:00', EndTime: '2026-11-19T17:00:00' }],
});
const day = (d: string) => card().days.find((x) => x.date === d)!;

check('a column for every day of the pay period', () => {
  assert.equal(daysBetween('2026-11-08', '2026-11-21').length, 14);
  assert.deepEqual(card().days.map((d) => d.date).slice(0, 2), ['2026-11-08', '2026-11-09']);
});

check('In and Out, work and total time, scheduled time and total hours, as Fingercheck shows them', () => {
  const d = day('2026-11-12');
  assert.equal(d.pairs.length, 1);
  assert.equal(d.pairs[0].in!.time.slice(11, 16), '08:06');
  assert.equal(d.pairs[0].out!.time.slice(11, 16), '17:00');
  assert.equal(d.work, 8.9);
  assert.equal(d.total, 8.9);
  assert.equal(d.scheduled, 9);
  assert.equal(d.totalHours, 7.9);
  assert.deepEqual(d.byEarning, { RG1: 7.9 });
});

check('the automatic break shows as a deduction: total time less the hours worked', () => {
  assert.equal(day('2026-11-12').deduction, 1);
  assert.equal(day('2026-11-19').deduction, 1);   // 7.33 worked, 6.33 paid as work, 2.00 sick apart
});

check('sick hours are an absence: in Total Hours, not in the department, position or job rows', () => {
  const d = day('2026-11-19');
  assert.equal(d.totalHours, 8.33);
  assert.deepEqual(d.byDepartment, { 'SP M4': 6.33 });
  assert.deepEqual(d.absences, [{ code: 'SK', name: 'Sick', hours: 2, status: 'Approved' }]);
  assert.equal(d.scheduled, 9);
});

check('an Auto punch is an out when clocked in; its note, source, edit and id come with it', () => {
  const out = day('2026-11-20').pairs[0].out!;
  assert.equal(out.type, 'Auto');
  assert.equal(out.note, 'terminando de ayudarle a Enrique en 272');
  assert.match(out.source!, /^MobilePunch 166 Collins/);
  assert.equal(out.edited, true);
  assert.equal(out.id, '6f1c2c1e-1111-2222-3333-444455556666');
  assert.deepEqual(day('2026-11-20').notes, ['terminando de ayudarle a Enrique en 272']);
});

check('hours only: no rate, amount or SSN anywhere on the card, and a money-only line is left out', () => {
  const j = JSON.stringify(card());
  assert.ok(!/Rate|Amount|SSN|123-45-6789|"40"|:40[,}]/.test(j), j.slice(0, 400));
  assert.ok(!day('2026-11-20').paid.some((l) => l.code === 'GAS'));
});

check('someone else’s punches are never on the card', () => {
  assert.ok(day('2026-11-12').pairs.every((x) => x.in?.time.slice(11, 16) !== '07:00'));
});

check('the period totals', () => {
  const t = card().totals;
  assert.equal(t.paid, 24.46);
  assert.equal(t.absence, 2);
  assert.equal(t.working, 22.46);
  assert.equal(t.scheduled, 18);
  assert.deepEqual(t.byEarning.map((e) => `${e.name} ${e.hours}`), ['Regular 1 7.9', 'Regular 2 14.56', 'Sick 2']);
});

check('pairs: a missing out, a transfer, a break and a meal', () => {
  const mk = (time: string, type: number) => toPunch(p('2026-11-16', time, type))!;
  // In with no out: one pair, out missing, no hours.
  let d = pairDay([mk('08:00', 0)]);
  assert.equal(d.pairs.length, 1); assert.equal(d.pairs[0].out, null); assert.equal(d.work, 0);
  // A transfer at noon splits the day into two pairs.
  d = pairDay([mk('08:00', 0), mk('12:00', 4), mk('16:00', 1)]);
  assert.deepEqual(d.pairs.map((x) => x.hours), [4, 4]);
  // A 30-minute break and a 30-minute meal.
  d = pairDay([mk('08:00', 0), mk('10:00', 2), mk('10:30', 3), mk('12:00', 5), mk('12:30', 6), mk('16:30', 1)]);
  assert.equal(d.brk, 0.5); assert.equal(d.meal, 0.5); assert.equal(d.work, 7.5);
  // An out with no in.
  d = pairDay([mk('17:00', 1)]);
  assert.equal(d.pairs[0].in, null);
});

check('time off paid with no request is still an absence on the card', () => {
  const c = buildTimeCard({ employee: EMP, start: '2026-11-16', end: '2026-11-16', source: 'pull', readAt: null, raw: [], absences: [], schedules: [],
    paid: [paid('2026-11-16', 'PTO', 8, { ActualTimeIn: null, ActualTimeOut: null })] });
  assert.deepEqual(c.days[0].absences, [{ code: 'PTO', name: 'Paid time off', hours: 8, status: null }]);
  assert.equal(c.totals.absence, 8);
});

check('earning codes in Fingercheck’s words', () => {
  assert.equal(earningName('RG1'), 'Regular 1');
  assert.equal(earningName('rg2'), 'Regular 2');
  assert.equal(earningName('SK'), 'Sick');
});

check('the stored pull (no rounding, note or id on its punches) still makes a card', () => {
  const c = buildTimeCard({ employee: EMP, start: '2026-11-12', end: '2026-11-12', source: 'pull', readAt: null,
    raw: [{ EmployeeID: 1147001, EmployeeNumber: '6796', Date: '2026-11-12T00:00:00', ActualTime: '2026-11-12T08:00:00', PunchType: 0, CostCenter1: 'SP M4', EntryType: 'Mobile' },
      { EmployeeID: 1147001, EmployeeNumber: '6796', Date: '2026-11-12T00:00:00', ActualTime: '2026-11-12T16:30:00', PunchType: 1 }],
    paid: [], absences: [], schedules: [] });
  const pr = c.days[0].pairs[0];
  assert.equal(pr.hours, 8.5);
  assert.equal(pr.in!.id, null);
  assert.equal(pr.in!.source, 'Mobile');
  assert.equal(pr.in!.department, 'SP M4');
});

check('a punch added by hand is read from the time-card rows, with its id (the raw data keeps deleted punches, so it is only a fallback)', () => {
  const rows = [{ EmployeeID: 1, EmployeeNumber: '3734', DateWorked: '2026-11-14T00:00:00', TimeIn: '2026-11-14T07:00:00', ActualTimeIn: '2026-11-14T07:00:00',
    InPunchID: 'g-in', InPunhType: 'In', TimeOut: '2026-11-14T14:00:00', ActualTimeOut: '2026-11-14T14:00:00', OutPunchID: 'g-out', OutPunhType: 'Out',
    InNote: 'added in the portal', IsInPunchEdit: 1, cc1Code: 'SP M4', HistoryJobIn: 'SP27' },
    // A paid-hours line on the card has no punches.
    { EmployeeID: 1, EmployeeNumber: '3734', DateWorked: '2026-11-14T00:00:00', RecordType: 'PaidHour', Hours: 2, EarningCode: 'SK' }];
  const fromCards = punchesFromTimeCards(rows);
  assert.equal(fromCards.length, 2);
  const ps = fromCards.map(toPunch);
  assert.deepEqual(ps.map((x) => [x!.type, x!.time.slice(11, 16), x!.id]), [['In', '07:00', 'g-in'], ['Out', '14:00', 'g-out']]);
  assert.equal(ps[0]!.note, 'added in the portal'); assert.equal(ps[0]!.edited, true); assert.equal(ps[0]!.job, 'SP27');
  assert.ok(changeSeen('add', ps.filter(Boolean) as any, { date: '2026-11-14', time: '14:00', type: 'Out' }, null));
  assert.equal(punchesFromTimeCards([{ ...rows[0], OutPunhType: 'Auto' }])[1].PunchType, 7);
});

/* ------------------------------------------------------------- changing punches */
const PERIOD = { start: '2026-12-06', end: '2026-12-19' };
const good = { date: '2026-12-07', time: '08:05', type: 'In', department: 'SP M4', position: 'MAINT', job: 'SP27', task: '', note: 'Forgot to punch in' };

check('a punch is on a day of the pay period, at a real time, of a real type, with a note of at most 1,000 characters', () => {
  assert.equal(punchProblem(good, PERIOD), null);
  assert.match(punchProblem({ ...good, date: '2026-12-20' }, PERIOD)!, /day of this pay period/);
  assert.match(punchProblem({ ...good, date: '2026-12-05' }, PERIOD)!, /day of this pay period/);
  assert.match(punchProblem({ ...good, date: '' }, PERIOD)!, /Choose the day/);
  assert.match(punchProblem({ ...good, time: '24:00' }, PERIOD)!, /punch time/);
  assert.match(punchProblem({ ...good, time: '8.05' }, PERIOD)!, /punch time/);
  assert.match(punchProblem({ ...good, type: 'Lunch' }, PERIOD)!, /punch type/);
  assert.match(punchProblem({ ...good, note: 'x'.repeat(1001) }, PERIOD)!, /too long/);
  assert.equal(punchProblem({ ...good, time: '7:05' }, PERIOD), null);
  assert.deepEqual(PUNCH_TYPES, ['In', 'Out', 'Start break', 'End break', 'Transfer', 'Start meal', 'End meal', 'Auto']);
});

check('what Fingercheck is sent: its Clock Punch object, its punch type number, the local time, and the id only for an existing punch', () => {
  assert.deepEqual(punchBody('6796', { ...good, time: '7:05' }), { EmployeeNumber: '6796', PunchType: 0, TimePunch: '2026-12-07T07:05:00',
    CostCenter1: 'SP M4', CostCenter2: 'MAINT', Job: 'SP27', Task: null, Note: 'Forgot to punch in' });
  const out = punchBody('6796', { ...good, type: 'Out', time: '17:22' }, 'g-1');
  assert.equal(out.PunchType, 1); assert.equal(out.PunchID, 'g-1'); assert.equal(out.TimePunch, '2026-12-07T17:22:00');
  assert.equal(punchBody('6796', { ...good, type: 'Auto' }).PunchType, 7);
  assert.ok(!('PunchID' in punchBody('6796', good, null)));
});

check('an existing punch fills the form, and the log keeps it by name', () => {
  const p = toPunch(p_('2026-12-07', '08:05', 0, { Note: 'late bus', TimeClockHistoryGuid: 'g-9' }))!;
  assert.deepEqual(inputFromPunch(p), { date: '2026-12-07', time: '08:05', type: 'In', department: 'SP M4', position: 'MAINT', job: 'SP27', task: null, note: 'late bus' });
  assert.deepEqual(logged({ ...good, task: '  ' }), { ...good, task: null });
  assert.equal(logged(null), null);
});

check('after a change the card is read again: the change is seen, or it is not', () => {
  const card = [toPunch(p_('2026-12-07', '08:05', 0, { TimeClockHistoryGuid: 'g-1' }))!, toPunch(p_('2026-12-07', '17:00', 1, { TimeClockHistoryGuid: 'g-2' }))!];
  assert.equal(changeSeen('add', card, good, null), true);
  assert.equal(changeSeen('add', card, { ...good, time: '08:10' }, null), false);
  assert.equal(changeSeen('edit', card, { ...good, type: 'Out', time: '17:00' }, 'g-2'), true);
  assert.equal(changeSeen('edit', card, { ...good, job: 'SP30' }, 'g-1'), false);
  assert.equal(changeSeen('delete', card, null, 'g-3'), true);
  assert.equal(changeSeen('delete', card, null, 'g-1'), false);
});

check('Fingercheck is never written to unless FINGERCHECK_ENABLE_WRITES is "true"', async () => {
  const was = process.env.FINGERCHECK_ENABLE_WRITES;
  delete process.env.FINGERCHECK_ENABLE_WRITES;
  assert.equal(fingercheckWritesEnabled(), false);
  const r = await writePunch('add', punchBody('6796', good));
  assert.equal(r.ok, false); assert.match(r.text, /switched off/);
  process.env.FINGERCHECK_ENABLE_WRITES = 'yes';
  assert.equal(fingercheckWritesEnabled(), false);
  process.env.FINGERCHECK_ENABLE_WRITES = ' True ';
  assert.equal(fingercheckWritesEnabled(), true);
  if (was === undefined) delete process.env.FINGERCHECK_ENABLE_WRITES; else process.env.FINGERCHECK_ENABLE_WRITES = was;
});

check('the write client knows three calls and nothing else; the read client still refuses anything but GET', async () => {
  const src = (await import('node:fs')).readFileSync('lib/fingercheck-write.ts', 'utf8');
  const paths = [...src.matchAll(/path: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(paths, ['v1/Punch/AddPunch', 'v1/Punch/EditPunch', 'v1/Punch/DeletePunch']);
  const { fingercheckGet } = await import('../lib/fingercheck.ts');
  await assert.rejects(() => fingercheckGet('tc_raw', 'v1/Punch/EditPunch', {}, 'POST'), /Only GET/);
});

await queue;
if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
