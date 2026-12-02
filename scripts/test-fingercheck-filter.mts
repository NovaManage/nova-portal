/**
 * The Fingercheck intake filter must not let personal data through.
 *
 * Run with: npm run test:fingercheck
 *
 * Every record below is shaped like what Fingercheck actually returns, with
 * an SSN in the places it really appears — the employee object, a flat row,
 * a wrapped row — and once more hidden in free text, where only the sweep
 * can catch it.
 */
import assert from 'node:assert/strict';
import { filterRecord, filterResponse, KEEP } from '../lib/fingercheck-filter.ts';

const SSN = /\d{3}-\d{2}-\d{4}/;
const PERSONAL = ['SSN', 'DOB', 'Address1', 'Address2', 'City', 'State', 'ZipCode', 'Email',
  'PersonalEmail', 'Phone', 'MobilePhone', 'Gender', 'EthnicCode', 'PayMethod',
  'DirectDepositAmount', 'Employee'];

const person = {
  EmployeeID: 101, EmployeeNumber: '0042', LastFirst: 'Doe, Jane',
  SSN: '123-45-6789', DOB: '1980-01-01', Address1: '1 Main St', City: 'Monsey', State: 'NY',
  ZipCode: '10952', Email: 'jane@example.com', Phone: '845-555-0100', Gender: 'F',
  EthnicCode: 'X', PayMethod: 'DirectDeposit',
};

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const noPersonal = (out: unknown) => {
  const text = JSON.stringify(out);
  assert.ok(!SSN.test(text), `an SSN survived: ${text}`);
  for (const k of PERSONAL) {
    assert.ok(!text.includes(`"${k}"`), `field ${k} survived: ${text}`);
  }
};

check('employees: the record keeps only its listed fields', () => {
  const out = filterRecord('employees', { ...person, CostCenter1: 'CR', PayType: 'H' });
  noPersonal(out);
  assert.equal(out.CostCenter1, 'CR');
  assert.equal(out.EmployeeNumber, '0042');
});

check('paid hours: a flat row loses the SSN and the date of birth', () => {
  const out = filterRecord('paid_hours', { ...person, TimeClockPaidHourID: 9, Hours: 8,
    EarningCode: 'RG1', Rate: 25, cc1Code: 'NS', cc2Code: 'Contractor' });
  noPersonal(out);
  assert.equal(out.TimeClockPaidHourID, 9);
  assert.equal(out.Hours, 8);
});

check('checks: the wrapped Employee is cut to three identifiers', () => {
  const out = filterRecord('checks', { Employee: person,
    PayrollCheck: { CheckHeaderID: 5, EmployeeID: 101, GrossAmount: 1000,
      DirectDepositAmount: 900, TotalEmployerTaxes: 76.5 } });
  noPersonal(out);
  assert.deepEqual(Object.keys(out).sort(),
    ['CheckHeaderID', 'EmployeeID', 'EmployeeNumber', 'GrossAmount', 'LastFirst',
     'TotalEmployerTaxes'].sort());
});

check('check details and absences: same treatment', () => {
  noPersonal(filterRecord('check_details', { Employee: person,
    PayrollCheckDetail: { CheckHeaderID: 5, SourceRecordID: 7, Amount: 200, RecordType: 'E' } }));
  noPersonal(filterRecord('absences', { Employee: person,
    AbsenceRequest: { EmployeeID: 101, Date: '2026-10-01', Hours: 8, Reason: 'doctor' } }));
});

check('an SSN written into a free-text note is redacted', () => {
  const out = filterRecord('paid_hours', { TimeClockPaidHourID: 1,
    Notes: 'per 123-45-6789 call HR' });
  noPersonal(out);
  assert.match(String(out.Notes), /\[redacted\]/);
});

check('an endpoint nobody listed keeps nothing at all', () => {
  assert.deepEqual(filterRecord('something_new', person), {});
});

check('a whole response, and an error body, are filtered too', () => {
  noPersonal(filterResponse('raw_punches', [person, person]));
  noPersonal(filterResponse('employees', { Message: 'bad request for 123-45-6789' }));
});

check('the time card read live keeps the punch and its note, and no pay figure', () => {
  const raw = filterRecord('tc_raw', { ...person, Date: '2026-11-20T00:00:00', ActualTime: '2026-11-20T17:22:00',
    RoundedTime: '2026-11-20T17:22:00', PunchType: 7, Note: 'helping in 272', TimeClockHistoryGuid: 'g-1', IsPunchEdit: true });
  noPersonal(raw);
  assert.equal(raw.Note, 'helping in 272');
  assert.equal(raw.TimeClockHistoryGuid, 'g-1');
  const paid = filterRecord('tc_paid', { ...person, DateWorked: '2026-11-20', Hours: 8, EarningCode: 'RG1', Rate: 25, Amount: 200 });
  noPersonal(paid);
  assert.ok(!('Rate' in paid) && !('Amount' in paid));
  assert.equal(paid.Hours, 8);
});

check('a list wrapped in an object is read as the list; anything else keeps only its field names', () => {
  const out: any = filterResponse('tc_raw', { Data: [{ ...person, Date: '2026-11-14T00:00:00', ActualTime: '2026-11-14T07:00:00', PunchType: 0 }] });
  assert.ok(Array.isArray(out)); assert.equal(out.length, 1); noPersonal(out);
  assert.deepEqual(filterResponse('tc_raw', { Total: 3, Status: 'ok' }), { shape: 'Total, Status' });
});

check('every endpoint list is free of personal fields', () => {
  for (const [key, spec] of Object.entries(KEEP)) {
    for (const k of PERSONAL) assert.ok(!spec.fields.includes(k), `${key} lists ${k}`);
  }
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exitCode = failures ? 1 : 0;
