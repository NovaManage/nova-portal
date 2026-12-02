/**
 * MyCTSavings against Fingercheck: External Payroll ID matches exactly (zeros
 * kept), names only when it is blank, CT W2 required, and one line per
 * mismatch. Also: department properties for the confirmation rows.
 */
import { matchParticipants, crossCheck, crossCheckText, requirement } from '../lib/ctsavings-crosscheck.ts';
import { toStored } from '../lib/ctsavings-export.ts';
import { buildReviewRows } from '../lib/payroll-review-rows.ts';

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) { failed++; if (extra !== undefined) console.log('     ', JSON.stringify(extra)); }
};

const header = 'Participant ID,SSN/ITIN,First Name,Middle Name,Last Name,Eligibility Status,Entry Date,DOB,Physical Address 1,'
  + 'Physical Address 2,Physical City,Physical State,Physical Zip Code,YTD Employee Contribution,Savings Rate Election,Email,'
  + 'Primary Phone,Mailing Address 1,Mailing Address 2,Mailing City,Mailing State,Mailing Zip Code,External Payroll ID';
const csv = [header,
  '1,123-45-6789,Sandra,,Arden,Active,09/03/2026,04/17/1981,12 Elm St,,Hartford,CT,06106,70.96,5%,s@example.com,860-555-0101,,,,,,6802',
  '2,987-65-4321,Christian,,Bastida,Active,10/27/2026,02/02/1975,1 Oak,,Hartford,CT,06106,0,5%,,,,,,,,000078',
  '3,111-22-3333,Paulo Jaime,,Bertrand,Active,09/03/2026,01/01/1960,1 Main,,Hartford,CT,06103,0,5%,,,,,,,,',
  '4,222-33-4444,Yasmin,,Sterling,Terminated,,03/03/1999,2 Main,,Hartford,CT,06103,0,5%,,,,,,,,',
  '5,333-44-5555,Adam,,Ostrom,Active,09/03/2026,03/03/1990,3 Main,,Brooklyn,NY,11211,0,5%,,,,,,,,1013',
  '6,444-55-6666,Jose,,Moran,Terminated,09/03/2026,03/03/1990,3 Main,,Hartford,CT,06103,0,5%,,,,,,,,0042',
  '7,555-66-7777,Colby,,Crane,Active,09/03/2026,03/03/1990,3 Main,,Hartford,CT,06103,0,5%,,,,,,,,',
  '8,666-77-8888,Wrong,,Name,Active,09/03/2026,03/03/1990,3 Main,,Hartford,CT,06103,0,5%,,,,,,,,0099',
].join('\r\n');
const stored = toStored(csv);
const blob = JSON.stringify(stored.rows) + stored.redacted_csv;
ok('nothing SSN-shaped stored, External Payroll ID kept with its zeros',
  !/\d{3}-\d{2}-\d{4}/.test(blob) && stored.participants[1].externalId === '000078' && /,000078\r?\n?/.test(stored.redacted_csv + '\n'));

const E = (id: string, number: string, name: string, extra: any = {}) => ({ id, number, name, tax: 'W2', hireDate: '2025-01-01',
  terminationDate: null, position: 'Cleaning', ...extra });
const employees = [
  E('10', '6802', 'Arden, Sonia'), E('11', '000078', 'Bastida, Corbin', { hireDate: '2026-10-21' }),
  E('12', '0014', 'Pike, Jared'), E('13', '1013', 'Ostrom, Adam', { position: 'NY Office' }),
  E('14', '0042', 'Moran, Javier'), E('15', '0050', 'Crane, Colby'), E('16', '0099', 'Smith, John'),
  E('17', '0077', 'Gone, Jane', { terminationDate: '2026-10-20' }), E('18', '0088', 'Contract, Carl', { tax: 'NEC1099' }),
  E('19', '0066', 'Nocheck, Ned'),
];
// Arden: participant 1, Jane Gone: not a participant… make Jane a participant by name to test "terminated in FC".
const matches = matchParticipants(stored.participants, employees, new Map([['7', '15']]));
const m = (pid: string) => matches.find((x) => x.participant.id === pid)!;
ok('External Payroll ID matches exactly, zeros kept', m('1').employeeId === '10' && m('2').employeeId === '11' && m('2').how === 'payroll_id');
ok('blank ID with a confirmed name match counts', m('7').employeeId === '15' && m('7').how === 'confirmed');
ok('blank ID, nobody by that name: not matched, no proposal', m('3').employeeId === null && m('3').proposal === null);

const workState = new Map([['10', 'CT'], ['11', 'CT'], ['12', 'CT'], ['13', 'NY'], ['14', 'CT'], ['15', 'CT'], ['16', 'CT'], ['17', 'CT']]);
const lines = crossCheck({ matches, employees, workState, overrides: new Map(), paid: new Set(['14', '12']), newSince: '2026-10-25' });
const of = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => l.who);
ok('Add: an active CT W2 employee not in MyCTSavings (Jared Pike), and it blocks', of('add').includes('Pike, Jared')
  && lines.find((l) => l.who === 'Pike, Jared')!.blocks && /External Payroll ID 0014/.test(lines.find((l) => l.who === 'Pike, Jared')!.detail), lines);
ok('Mark as Terminated: in MyCTSavings, not an active Fingercheck employee (Bertrand, still Active)', of('terminate_absent').includes('Paulo Jaime Bertrand'));
ok('Terminated in MyCTSavings and not in Fingercheck: information only (Sterling)', of('not_in_fc').includes('Yasmin Sterling')
  && lines.find((l) => l.who === 'Yasmin Sterling')!.info);
ok('Rehired? Terminated in MyCTSavings but active and paid (Moran)', of('reactivate').includes('Moran, Javier'));
ok('NY employee in MyCTSavings: information, the owner decides (Ostrom)', of('ny').includes('Ostrom, Adam'));
ok('Same External Payroll ID, different names: information', of('id_name').includes('Smith, John'));
ok('1099s are never required', !lines.some((l) => l.who === 'Contract, Carl'));
ok('work state unknown: asked, never guessed, and not blocking', of('unknown_state').includes('Nocheck, Ned')
  && !lines.find((l) => l.who === 'Nocheck, Ned')!.blocks);
ok('only Add lines block', lines.filter((l) => l.blocks).every((l) => l.kind === 'add'));
{
  // A blank-ID participant proposed by name as an employee: "Confirm", never also "Add".
  const unconfirmed = matchParticipants(stored.participants, employees, new Map());
  const l2 = crossCheck({ matches: unconfirmed, employees, workState, overrides: new Map(), paid: new Set(), newSince: '2026-10-25' });
  ok('a pending name match is a Confirm line, not an Add', l2.some((l) => l.kind === 'confirm' && l.who === 'Colby Crane')
    && !l2.some((l) => l.kind === 'add' && l.who === 'Crane, Colby'), l2.filter((l) => /Crane/.test(l.who)));
}
ok('The owner’s override beats the work state', requirement(employees[3], 'NY', 'required').required === true
  && requirement(employees[0], 'CT', 'not_required').required === false);
ok('the email list names each person and the action', /Pike, Jared — Add to MyCTSavings/.test(crossCheckText(lines)));

{
  // Old Fingercheck termination dates on people still working: no MyCTSavings change for any of the four.
  const four = [
    E('31', '0004', 'Galvan Tirado, Nolan', { terminationDate: '2025-12-01', lastActivity: '2026-10-27' }),
    E('32', '0013', 'Navas, Javier Abril', { terminationDate: '2025-12-02', lastActivity: '2026-10-27' }),
    E('33', '0039', 'Torrisi, Emilio Ferro F', { terminationDate: '2025-11-30', lastActivity: '2026-10-27' }),
    E('34', '0037', 'Zamora Leon, Emilio Junior', { terminationDate: '2025-11-30', lastActivity: '2026-10-27' }),
    E('35', '0099', 'Really, Gone', { terminationDate: '2026-10-01', lastActivity: '2026-09-30' }),
  ];
  const P = (id: string, first: string, last: string, status: string, ext: string) =>
    ({ id, first, middle: '', last, status, entryDate: null, ytd: null, ratePct: 5, externalId: ext });
  const ps = [P('41', 'Nolan', 'Galvan Tirado', 'Ineligible', '0004'), P('42', 'Jose Abril', 'Navas', 'Active', '0013'),
    P('43', 'Emilio Ferro', 'Torrisi', 'Active', '0039'), P('44', 'Emilio Junior', 'Zamora Leon', 'Ineligible', '0037'),
    P('45', 'Gone', 'Really', 'Active', '0099')];
  const ws = new Map(four.map((e) => [e.id, 'CT']));
  const l3 = crossCheck({ matches: matchParticipants(ps as any, four, new Map()), employees: four, workState: ws,
    overrides: new Map(), paid: new Set(['31', '32', '33', '34']), newSince: '2026-10-25' });
  ok('a termination date with pay after it suggests no MyCTSavings change (the four)',
    !l3.some((l) => l.kind === 'terminate' && ['31', '32', '33', '34'].some((id) => l.key.endsWith(id))), l3);
  ok('a real termination still says Mark as Terminated', l3.some((l) => l.kind === 'terminate' && l.who === 'Really, Gone'));
  const pending = crossCheck({ matches: matchParticipants([P('46', 'Christian', 'Bastida', 'Pending', '000078')] as any,
    [E('11', '000078', 'Bastida, Corbin')], new Map()), employees: [E('11', '000078', 'Bastida, Corbin')],
    workState: new Map([['11', 'CT']]), overrides: new Map(), paid: new Set(['11']), newSince: '2026-10-25' });
  ok('Pending is in MyCTSavings: nothing to add, nothing to re-activate', pending.length === 0, pending);
}

/* Department properties on the confirmation rows. */
const rows = buildReviewRows({
  employees: [{ EmployeeID: 1, EmployeeNumber: '6802', LastFirst: 'Arden, Sonia', CostCenter1: 'SP J5', CostCenter2: 'Cleaning', EETaxType: 'W2' }],
  cost_centers_1: [{ Code: 'SP J5', Description: 'Sonia Arden' }],
  paid_hours: [{ EmployeeID: 1, EarningCode: 'RG1', Hours: 8, cc1Code: 'SP J5', cc2Code: 'Cleaning', JobPunch: 'Z1' },
    { EmployeeID: 1, EarningCode: 'RG1', Hours: 2, cc1Code: 'SP J5', cc2Code: 'Cleaning', JobPunch: 'H1' }],
}, { unitProperty: new Map([['z1', '425Zion'], ['h1', 'Hillside']]), sbm: new Set(['425Zion', 'Hillside', '9Vine']),
  deptProperties: new Map([['SP J5', ['9Vine', '425Zion']]]) });
ok('the department’s properties are listed, the team in words (no codes for the reviewer)',
  rows[0].deptProperties[0].dept === 'SBM janitor (Sonia Arden)' && rows[0].deptProperties[0].properties.join(',') === '425Zion,9Vine', rows[0].deptProperties);
ok('a property worked outside the department is marked', rows[0].properties.find((p) => p.name === 'Hillside')?.outside === true
  && !rows[0].properties.find((p) => p.name === '425Zion')?.outside);

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
