/**
 * Earlier punches paid with this run: "Pay with payroll", and the three-month check behind it.
 *
 * Run with: npm run test:fingercheck
 */
import assert from 'node:assert/strict';
import { carriedHours, carriedWindow, payWithSays } from '../lib/fingercheck-carried.ts';
import { filterRecord } from '../lib/fingercheck-filter.ts';
import { withPaidEmployees } from '../lib/fingercheck-inputs.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const period = { start: '2026-11-08', end: '2026-11-21' };
const upcoming = { ID: 4417, Code: '11/24/2026' };
const hour = (id: number, d: string, extra: any = {}) => ({ TimeClockPaidHourID: Math.random(), EmployeeID: id,
  DateWorked: `${d}T00:00:00`, EarningCode: 'RG1', Hours: 4, JobPunch: 'A1', cc2Code: 'Contractor', ...extra });
const line = (id: number, d: string, extra: any = {}) => ({ RecordType: 'E', EmployeeID: id, ChargeDate: `${d}T00:00:00`,
  Code: 'RG1', JobCode: 'A1', Hours: 4, ...extra });

check('three months back, to the day before the period', () => {
  assert.deepEqual(carriedWindow('2026-11-08'), { from: '2026-08-09', to: '2026-11-07' });
});

check('the intake keeps a field named like "Pay with payroll", and nothing else new', () => {
  const out = filterRecord('paid_hours', { TimeClockPaidHourID: 1, EmployeeID: 2, PayWithPayroll: '11/24/2026',
    PayWithPayrollID: 4417, SSN: '123-45-6789', Address1: '1 Main St' });
  assert.equal(out.PayWithPayroll, '11/24/2026');
  assert.equal(out.PayWithPayrollID, 4417);
  assert.ok(!('SSN' in out) && !('Address1' in out));
  // A nested object under the name is not kept: it could hold anything.
  assert.ok(!('PayWithPayrollInfo' in filterRecord('paid_hours', { PayWithPayrollInfo: { SSN: '1' } })));
});

check('what a value says: this payroll by id, code or a date in its window; a plain yes; another payroll', () => {
  const t = { ...period, upcoming };
  assert.equal(payWithSays(4417, t), 'this');
  assert.equal(payWithSays('11/24/2026', t), 'this');
  assert.equal(payWithSays('2026-11-24T00:00:00', t), 'this');
  assert.equal(payWithSays(true, t), 'yes');
  // A date in the period is the previous payroll's check (Dec 7 2026): not this one.
  assert.equal(payWithSays('11/10/2026', t), 'other');
  assert.equal(payWithSays('2026-11-21T00:00:00', t), 'other');
  assert.equal(payWithSays('2026-11-22T00:00:00', t), 'this');   // the day after the period
  assert.equal(payWithSays('11/10/2026'.replace('11/10', '10/27'), t), 'other');   // the payroll before
  assert.equal(payWithSays('12/08/2026', t), 'other');     // a later one
  assert.equal(payWithSays(null, t), 'other');
  assert.equal(payWithSays('', t), 'other');
  assert.equal(payWithSays(false, t), 'other');
});

check('by "Pay with payroll": only the punches it sends to this payroll come in', () => {
  const hours = [
    hour(1, '2026-10-30', { PayWithPayroll: '11/24/2026' }),
    hour(2, '2026-10-30', { PayWithPayroll: '12/08/2026' }),
    hour(3, '2026-10-30', { PayWithPayroll: null }),
    hour(4, '2026-11-09', { PayWithPayroll: '11/24/2026' }),   // this period's own: not "earlier"
  ];
  const r = carriedHours({ hours, lines: null, period, upcoming });
  assert.equal(r.meta.basis, 'pay_with_payroll');
  assert.equal(r.meta.field, 'PayWithPayroll');
  assert.deepEqual(r.rows.map((x) => x.EmployeeID), [1]);
  assert.equal(r.rows[0].carried, 'pay_with_payroll');
});

check('the field on the time card, not the hour: the card for the day and job says it', () => {
  const hours = [hour(1, '2026-10-30'), hour(1, '2026-10-31')];
  const cards = [{ EmployeeID: 1, DateWorked: '2026-10-30T00:00:00', JobPunch: 'A1', PayWithPayroll: 4417 },
    { EmployeeID: 1, DateWorked: '2026-10-31T00:00:00', JobPunch: 'A1', PayWithPayroll: null }];
  const r = carriedHours({ hours, cards, lines: null, period, upcoming });
  assert.deepEqual(r.rows.map((x) => x.DateWorked.slice(0, 10)), ['2026-10-30']);
});

check('a plain yes comes in only if no earlier check paid it', () => {
  const hours = [hour(1, '2026-10-30', { PayWithPayroll: true }), hour(2, '2026-10-30', { PayWithPayroll: true })];
  const r = carriedHours({ hours, lines: [line(2, '2026-10-30')], period, upcoming });
  assert.deepEqual(r.rows.map((x) => x.EmployeeID), [1]);
  // Without the earlier checks a yes says too little: nothing comes in.
  assert.equal(carriedHours({ hours, lines: null, period, upcoming }).rows.length, 0);
});

check('no such field from Fingercheck: worked hours no check in three months paid come in', () => {
  const hours = [
    hour(1, '2026-10-30'),                                    // paid on the 11/10 check
    hour(1, '2026-10-30'),                                    // a second punch the same day and job: not paid
    hour(2, '2026-10-01', { EarningCode: 'OT1' }),            // not paid
    hour(3, '2026-10-01', { EarningCode: 'Gas', Hours: 1 }),  // money, never brought in this way
    hour(4, '2026-10-01', { Hours: 0 }),                      // nothing to pay
  ];
  const r = carriedHours({ hours, lines: [line(1, '2026-10-30'), { ...line(9, '2026-10-30'), RecordType: 'D' }], period, upcoming });
  assert.equal(r.meta.basis, 'unpaid');
  // In the order worked.
  assert.deepEqual(r.rows.map((x) => [x.EmployeeID, x.EarningCode]), [[2, 'OT1'], [1, 'RG1']]);
  assert.ok(r.rows.every((x) => x.carried === 'unpaid'));
});

check('the earlier checks unread: nothing comes in, and it is said', () => {
  const r = carriedHours({ hours: [hour(1, '2026-10-30')], lines: null, period, upcoming });
  assert.equal(r.meta.basis, 'failed');
  assert.equal(r.rows.length, 0);
  assert.match(r.meta.error!, /could not be read/);
});

/* Dec 7 2026: punches the earlier checks had paid came back into the next run, so a contractor read as
   paid less than they punched and the owner would have been billed twice. */
check('a day paid on one check line for two punches at the job: nothing comes back', () => {
  const hours = [hour(1, '2026-10-30', { ActualTimeIn: '2026-10-30T08:00:00' }), hour(1, '2026-10-30', { ActualTimeIn: '2026-10-30T13:00:00' })];
  const r = carriedHours({ hours, lines: [line(1, '2026-10-30', { Hours: 8 })], period, upcoming });
  assert.equal(r.rows.length, 0);
});

check('a punch whose job was changed after the check, or paid as overtime: nothing comes back', () => {
  const hours = [hour(1, '2026-10-30', { JobPunch: 'B7' }), hour(2, '2026-10-31')];
  const r = carriedHours({ hours, lines: [line(1, '2026-10-30'), line(2, '2026-10-31', { Code: 'OT1' })], period, upcoming });
  assert.equal(r.rows.length, 0);
});

check('more punched than paid that day: only the hours beyond the check come in', () => {
  const hours = [hour(1, '2026-10-30', { Hours: 6, ActualTimeIn: '2026-10-30T07:00:00' }), hour(1, '2026-10-30', { Hours: 4, ActualTimeIn: '2026-10-30T14:00:00' })];
  const r = carriedHours({ hours, lines: [line(1, '2026-10-30', { Hours: 8 })], period, upcoming });
  assert.deepEqual(r.rows.map((x) => [x.Hours, x.HoursPunched]), [[2, 4]]);
});

check('an hour Fingercheck is told not to send to payroll never comes in', () => {
  const hours = [hour(1, '2026-10-30', { DoNotTransferHoursToPayroll: true }), hour(2, '2026-10-30', { DoNotTransferHoursToPayroll: true, PayWithPayroll: '11/24/2026' })];
  assert.equal(carriedHours({ hours: [hours[0]], lines: [], period, upcoming }).rows.length, 0);
  assert.equal(carriedHours({ hours: [hours[1]], lines: [], period, upcoming }).rows.length, 0);
});

check('a check\'s rounding of a hundredth is paid, not left over', () => {
  const r = carriedHours({ hours: [hour(1, '2026-10-30', { Hours: 4.005 })], lines: [line(1, '2026-10-30', { Hours: 4 })], period, upcoming });
  assert.equal(r.rows.length, 0);
});

/* Dec 7 2026, as live had it: the period Nov 22 – Dec 5, punches of 10/31 – 11/07 with "Pay with payroll check date"
   11/25/2026 — the previous payroll's checks, which had paid them. */
check('a "Pay with payroll" date that is the previous payroll\'s check brings nothing back', () => {
  const p2 = { start: '2026-11-22', end: '2026-12-05' };
  const hours = [hour(1, '2026-10-31', { Hours: 10, PayWithPayrollCheckDate: '2026-11-25T00:00:00' }),
    hour(1, '2026-11-07', { Hours: 10, EarningCode: 'RG2', PayWithPayrollCheckDate: '2026-11-25T00:00:00' })];
  const r = carriedHours({ hours, lines: [line(1, '2026-10-31', { Hours: 10 }), line(1, '2026-11-07', { Code: 'RG2', Hours: 10 })], period: p2, upcoming: null });
  assert.equal(r.meta.field, 'PayWithPayrollCheckDate');
  assert.equal(r.rows.length, 0);
});
check('naming this payroll, but already paid on an earlier check: it stays out', () => {
  const hours = [hour(1, '2026-10-30', { PayWithPayroll: '11/24/2026' }), hour(2, '2026-10-30', { PayWithPayroll: '11/24/2026' })];
  const r = carriedHours({ hours, lines: [line(1, '2026-10-30')], period, upcoming });
  assert.deepEqual(r.rows.map((x) => x.EmployeeID), [2]);
});

check('someone inactive in Fingercheck but paid this period is added to the employees from their hours (Dec 7 2026)', () => {
  const data: any = { employees: [{ EmployeeID: 1, EmployeeNumber: '0001', LastFirst: 'Active, Ann' }],
    paid_hours: [hour(1, '2026-11-24'), { ...hour(2, '2026-11-24'), EmployeeNumber: '3729', LastFirst: 'Gone, Gil', cc1Code: 'NM',
      PayType: 'Hourly', EETaxType: 'W2' }, hour(2, '2026-11-25')] };
  const out = withPaidEmployees(data);
  assert.equal(out.employees.length, 2);
  assert.deepEqual([out.employees[1].EmployeeNumber, out.employees[1].CostCenter1, out.employees[1].fromHours], ['3729', 'NM', true]);
  assert.equal(withPaidEmployees({ employees: data.employees, paid_hours: [hour(1, '2026-11-24')] }).employees.length, 1);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
