/**
 * The MyCTSavings export: only the kept columns survive, nothing SSN-shaped
 * (or any other personal column) reaches what is stored, and matches are
 * proposed only when exactly one Fingercheck employee fits.
 */
import { toStored, proposeMatch, readExport } from '../lib/ctsavings-export.ts';
import { contributionRows, contributionSheet, splitLastFirst, CONTRIBUTION_HEADER } from '../lib/ctsavings-contributions.ts';
import { writeXlsx } from '../lib/xlsx-write.ts';

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) { failed++; if (extra !== undefined) console.log('     ', extra); }
};

const header = 'Participant ID,SSN/ITIN,First Name,Middle Name,Last Name,Eligibility Status,Entry Date,DOB,Physical Address 1,'
  + 'Physical Address 2,Physical City,Physical State,Physical Zip Code,YTD Employee Contribution,Savings Rate Election,Email,'
  + 'Primary Phone,Mailing Address 1,Mailing Address 2,Mailing City,Mailing State,Mailing Zip Code,External Payroll ID';
const csv = [header,
  '9000001,123-45-6789,Emilio Ferro,F,Torrisi,Active,09/03/2026,04/17/1981,12 Elm St,Apt 4,Hartford,CT,06106,0,5%,ed@example.com,860-555-0101,PO Box 9,,Hartford,CT,06106,',
  '9000002,987654321,Ernesto,,Faraday Benton,Opted Out,09/03/2026,02/02/1975,"44 Oak Ave, Unit 2",,New Britain,CT,06051,107.38,0%,en@example.com,(860) 555-0102,,,,,,',
  '9000003,555-12-3456,Bruno,,Lund Jr,Active,09/03/2026,07/07/1990,9 Pine Rd,,Bristol,CT,06010,161.15,5%,,8605550103,,,,,,',
  '9000004,111-22-3333,Javier,,Moran,Active,09/03/2026,01/01/1960,1 Main,,Hartford,CT,06103,88.76,5%,,,,,,,,',
  '9000005,222-33-4444,Nolan,,Galvan Tirado,Ineligible,,03/03/1999,2 Main,,Hartford,CT,06103,0,5%,,,,,,,,',
].join('\r\n');

const stored = toStored(csv);
const blob = JSON.stringify(stored.rows) + '\n' + stored.redacted_csv;

ok('five participants read', stored.row_count === 5, stored.row_count);
ok('nothing SSN-shaped is stored', !/\d{3}-?\d{2}-?\d{4}/.test(blob.replace(/\b9\d{6}\b/g, '')), blob.match(/\d{3}-?\d{2}-?\d{4}/));
ok('no 9-digit SSN without dashes either', !/987654321/.test(blob));
ok('no date of birth is stored', !/1981|1975|1990|1960|1999/.test(blob));
ok('no address, email or phone is stored', !/Elm|Oak|Pine|Main|example\.com|555-01|5550103|Hartford|06106/.test(blob));
ok('the redacted copy has only the kept columns',
  stored.redacted_csv.split('\r\n')[0] === 'Participant ID,First Name,Middle Name,Last Name,Eligibility Status,Entry Date,YTD Employee Contribution,Savings Rate Election,External Payroll ID',
  stored.redacted_csv.split('\r\n')[0]);
ok('status, rate, entry date and YTD kept', stored.rows[1].status === 'Opted Out' && stored.rows[1].ratePct === 0
  && stored.rows[0].entryDate === '2026-09-03' && stored.rows[1].ytd === 107.38 && stored.rows[4].entryDate === null);

let threw = '';
try { readExport('Name,SSN\nA,123-45-6789'); } catch (e: any) { threw = e.message; }
ok('a file that is not the export is refused without echoing a cell', /not the MyCTSavings participant export/.test(threw)
  && !/123-45-6789/.test(threw), threw);

const employees = [
  { id: '1', number: '0100', lastFirst: 'Torrisi, Emilio ferro F' },
  { id: '2', number: '0101', lastFirst: 'Faraday benton, Ernesto' },
  { id: '3', number: '0102', lastFirst: 'Lund, Bruno' },
  { id: '4', number: '0103', lastFirst: 'Moran, Javier' },
  { id: '5', number: '0104', lastFirst: 'Moran, Jaime' },
  { id: '6', number: '0105', lastFirst: 'Moran, Andres luis' },
];
const [q, f, l, m, g] = stored.participants;
ok('"Emilio Ferro F Torrisi" = "Torrisi, Emilio ferro F"', proposeMatch(q, employees)?.id === '1');
ok('two-word last names match, case-insensitively', proposeMatch(f, employees)?.id === '2');
ok('Jr is ignored', proposeMatch(l, employees)?.id === '3');
ok('Javier Moran is not guessed as another Moran', proposeMatch(m, employees)?.id === '4');
ok('no employee by that name: no proposal', proposeMatch(g, employees) === null);
ok('two that fit: no proposal', proposeMatch(m, [...employees, { id: '7', number: '0106', lastFirst: 'Moran, Javier M' }]) === null);

/* ------------------------------------------- the contribution upload (owner, Nov 24 2026) */
{
  const D = (id: number, code: string, amt: number, extra: any = {}) => ({ RecordType: 'D', EmployeeID: id, Code: code, Amount: amt, ...extra });
  const emps = [
    { EmployeeID: 1, EmployeeNumber: '0003', LastFirst: 'Dumont, Alvaro  ' },
    { EmployeeID: 2, EmployeeNumber: '6800', LastFirst: 'Moran, Andres Luis' },
    { EmployeeID: 3, EmployeeNumber: '0040', LastFirst: 'Lund Jr, Bruno' },
    { EmployeeID: 4, EmployeeNumber: '0099', LastFirst: 'Nope, Ned' },
  ];
  const details = [
    // The plan's code as the checks carry it since November (401KRP, a Roth), split over jobs with a negative line.
    D(1, '401KRP', 30.10), D(1, '401KRP', 20.00), D(1, '401KRP', -13.93),
    D(2, '401KP', 10),                      // the configured code
    D(3, '401KRP', 25.005),                 // to the cent
    D(4, 'CS_FS', 5.06),                    // child support: never a contribution
    { RecordType: 'E', EmployeeID: 4, Code: 'RG1', Amount: 500 },
    D(4, '401KRP', 5), D(4, '401KRP', -5),  // nets to nothing: left out
  ];
  const rows = contributionRows({ checkDetails: details, employees: emps, code: '401KP',
    participants: new Map([['2', { first: 'Angel L.', last: 'Moran', externalId: '6800' }]]) });
  ok('contributions: each person’s plan lines added up, in cents; other deductions and nets of zero left out',
    JSON.stringify(rows.map((r) => [r.externalId, r.cents])) === JSON.stringify([['0003', 3617], ['6800', 1000], ['0040', 2501]]), rows);
  ok('contributions: MyCTSavings’ own name where its export matched them, else Fingercheck’s, split at the comma',
    rows.find((r) => r.externalId === '6800')?.first === 'Angel L.' && rows.find((r) => r.externalId === '0003')?.first === 'Alvaro'
      && rows.find((r) => r.externalId === '0040')?.last === 'Lund Jr', rows);
  ok('contributions: "Lund Jr, Bruno" splits as first Bruno, last Lund Jr', JSON.stringify(splitLastFirst('Lund Jr, Bruno')) === JSON.stringify({ first: 'Bruno', last: 'Lund Jr' }));
  const sheet = contributionSheet(rows);
  ok('contributions: MyCTSavings’ template, sheet and header as its sample file has them',
    sheet.name === 'DEFAULT TEMPLATE' && JSON.stringify(sheet.rows[0]) === JSON.stringify([...CONTRIBUTION_HEADER])
      && JSON.stringify(sheet.rows[0]) === JSON.stringify(['External Payroll ID', 'First Name', 'Last Name', 'Roth Contribution']));
  ok('contributions: the amount in dollars to the cent, the ID as text with its zeros', sheet.rows[1][3] === 36.17 && sheet.rows[1][0] === '0003', sheet.rows);
  // The written file keeps "0003" as text (an inline string), not the number 3.
  const xml = new TextDecoder().decode(writeXlsx([sheet]));
  ok('contributions: the .xlsx writes the ID as text', /<t xml:space="preserve">0003<\/t>/.test(xml) || !xml.includes('<v>3</v>'));
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
