/**
 * Step 10's general ledger: Fingercheck's setup learned back from a ledger in Rent Manager,
 * the ledger rebuilt from the checks with it, and Rent Manager tied to the checks.
 *
 * The checks and journals are six of the 11/10/2026 payroll's, as imported into Nova South:
 * an office wage with 401(k) to the liability, Property Upkeep with 401(k) put back on
 * wages, child support Fingercheck pays in the ACH, a garnishment paid by its own check,
 * a paper check, and a contractor with no tax.
 *
 * Run with: npm run test:gl
 */
import assert from 'node:assert/strict';
import {
  learnGlMap, rebuildGl, tieGl, retirementOnWages, displayName, glCsv, parseGlFile, layoutOf, fileAgainstJournals,
  type GlCheck, type GlJournal,
} from '../lib/payroll-gl-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const P = { periodBegin: '2026-10-25', periodEnd: '2026-11-07' };
const C = (headerId: number, number: string, name: string, cc2: string, gross: number, net: number, dd: number,
  eeTax: number, erTax: number, deductions: Record<string, number> = {}): GlCheck =>
  ({ headerId, number, name, cc1: 'NM', cc2, ...P, gross, net, dd, eeTax, erTax, deductions });

const checks: GlCheck[] = [
  C(1, '22277', 'Vance, Lyle rex', 'Maintenance', 2293.17, 1567.96, 1567.96, 610.55, 171.16, { '401KRP': 114.66 }),
  C(2, '21044', 'Pike, Dahlia', 'Cleaning', 100, 84.85, 0, 10.15, 11.05, { '401KRP': 5 }),
  C(3, '22250', 'Marlow, Jaime corin', 'Property Upkeep', 1616.5, 1306.89, 1306.89, 228.78, 123.66, { '401KRP': 80.83 }),
  C(4, '22262', 'Pike, Jonas', 'Property Upkeep', 805.35, 425.07, 425.07, 66.01, 61.61, { '401KRP': 40.27, 'CT CS60': 274 }),
  C(5, '22274', 'Stanton, Nerys', 'PM', 2358.99, 1396.28, 1396.28, 497.28, 175.62, { 'GP_NS 2': 465.43 }),
  C(6, '22234', 'Avila, Joel paulo', 'Contractor', 1801.81, 1801.81, 1801.81, 0, 0),
];
const per = '10/25/2026 - 11/07/2026';
const J = (id: number, reference: string, lines: [number, number][], comment = per): GlJournal =>
  ({ id, reference, comment, date: '2026-11-10', createdAt: '2026-11-10T10:09:05', createdBy: 71,
    lines: lines.map(([account, amount]) => ({ account, amount, comment: '' })) });
const journals: GlJournal[] = [
  J(7587, 'ACH', [[692, -274], [482, 274], [692, -6498.01], [609, 6498.01], [692, -1955.87], [25, 1412.77], [295, 357.83], [483, 185.27]]),
  J(7588, '21046', [[692, -465.43], [53, 465.43]]),
  J(7637, '22277', [[53, 2293.17], [609, -1567.96], [711, -114.66], [25, -610.55]]),
  J(7618, '21044', [[692, -84.85], [53, 100], [711, -5], [25, -10.15]]),
  J(7598, '22250', [[482, 1616.5], [609, -1306.89], [482, -80.83], [25, -228.78]]),
  J(7615, '22262', [[482, 805.35], [609, -425.07], [482, -314.27], [25, -66.01]]),
  J(7603, '22274', [[53, 2358.99], [609, -1396.28], [53, -465.43], [25, -497.28]]),
  J(7626, '22234', [[689, 1801.81], [609, -1801.81]]),
  // Not payroll: a transfer the same day, and Carmen's late check for the period before.
  { id: 7700, reference: '', comment: 'Transfer to 2148', date: '2026-11-10', lines: [{ account: 634, amount: -850 }, { account: 68, amount: 850 }] },
  J(7590, '22241', [[53, 1800], [609, -1565.41], [25, -234.59]], '10/11/2026 - 10/24/2026'),
];

const { map, unexplained } = learnGlMap(checks, journals, '2026-11-10');

check('wages land by department', () => {
  assert.deepEqual(map.wage, { Maintenance: 53, Cleaning: 53, 'Property Upkeep': 482, PM: 53, Contractor: 689 });
});
check('net pay: direct deposit to clearing, a paper check straight from the bank', () => {
  assert.equal(map.netDd, 609);
  assert.equal(map.netLive, 692);
  assert.equal(map.eeTax, 25);
  assert.equal(map.bank, 692);
});
check('401(k) to the liability for office wages, back on wages for Property Upkeep', () => {
  assert.equal(map.ded['401KRP|53'], 711);
  assert.equal(map.ded['401KRP|482'], 'wage');
  assert.equal(map.ded['401KRP'], undefined, 'departments disagree, so there is no one answer for a new one');
});
check('garnishments: one in the ACH, one by a check of its own', () => {
  assert.deepEqual(map.paidBy['CT CS60'], { by: 'ach' });
  assert.deepEqual(map.paidBy['GP_NS 2'], { by: 'check', credit: 692 });
});
check('employer tax by wage account', () => {
  assert.deepEqual(map.erTax, { 53: 295, 482: 483 });
});
check('nothing left unexplained', () => assert.deepEqual(unexplained, []));

check('Rent Manager ties to the checks', () => {
  const t = tieGl(checks, journals);
  assert.equal(t.imported, true);
  assert.equal(t.ok, true, JSON.stringify(t.checks.filter((c) => !c.ok)));
  assert.equal(t.ach.ok, true);
  assert.equal(t.importedBy, 71);
  assert.deepEqual(t.extra.map((x) => [x.reference, x.why]),
    [['21046', 'pays Nerys Stanton’s GP_NS 2 deduction'], ['22241', 'a check for 10/11/2026 - 10/24/2026, not one of this payroll’s']]);
});

check('a missing journal, a wrong net and a missing ACH are each said', () => {
  const broken = journals.filter((j) => j.reference !== '22250' && j.reference !== 'ACH')
    .map((j) => j.reference === '22277' ? { ...j, lines: j.lines.map((l) => l.account === 609 ? { ...l, amount: -1567.69 } : l) } : j);
  const t = tieGl(checks, broken);
  assert.equal(t.ok, false);
  assert.equal(t.checks.find((c) => c.number === '22250')?.why, 'not in Rent Manager');
  assert.equal(t.checks.find((c) => c.number === '22277')?.why, 'net 1567.96 is not on the journal');
  assert.equal(t.ach.why, 'no ACH journal');
});

check('not imported at all', () => {
  const t = tieGl(checks, journals.filter((j) => j.id === 7700));
  assert.equal(t.imported, false);
  assert.equal(t.ok, false);
});

check('imported twice is not tied', () => {
  const t = tieGl(checks, [...journals, { ...journals[2], id: 9999 }]);
  assert.equal(t.ok, false);
  assert.deepEqual(t.twice.map((x) => x.number), ['22277']);
});

check('the rebuild matches the import account by account', () => {
  const { journals: built, gaps } = rebuildGl(checks, map, '2026-11-10');
  assert.deepEqual(gaps, []);
  const t = tieGl(checks, journals, built);
  assert.deepEqual(t.accounts.filter((a) => Math.abs(a.diff) >= 0.01), []);
  for (const j of built) assert.ok(Math.abs(j.lines.reduce((s, l) => s + l.amount, 0)) < 0.005, `${j.reference} balances`);
  assert.equal(built.find((j) => j.reference === '22277')?.lines[0].comment, 'Chk#22277 Lyle Rex Vance');
});

check('a department the last ledger did not have is a gap, not a guess', () => {
  const rowan = C(7, '22300', 'Redd pike, Rowan', 'Tub', 600, 600, 600, 0, 0);
  const { journals: built, gaps } = rebuildGl([...checks, rowan], map, '2026-11-24');
  assert.ok(gaps.includes('Rowan Redd Pike: no wage account known for the Tub department'));
  assert.equal(built.find((j) => j.reference === '22300')?.lines[0].account, null);
});

check('a setup change since the last ledger shows as an account difference', () => {
  // The ledger before had a paper check's net on the clearing account, not the bank.
  const older = { ...map, netLive: 609 };
  const { journals: built } = rebuildGl(checks, older, '2026-11-10');
  const t = tieGl(checks, journals, built);
  const d = Object.fromEntries(t.accounts.filter((a) => Math.abs(a.diff) >= 0.01).map((a) => [a.account, a.diff]));
  assert.deepEqual(d, { 609: 84.85, 692: -84.85 });
});

check('401(k) put back on wages is found, by account', () => {
  assert.deepEqual(retirementOnWages(checks, map), [
    { account: 482, amount: 121.1, people: ['Jaime Corin Marlow 80.83', 'Jonas Pike 40.27'] }]);
});

check('names as the ledger writes them', () => {
  assert.equal(displayName('Vance, Lyle rex'), 'Lyle Rex Vance');
  assert.equal(displayName('Zamora leon, Emilio junior'), 'Emilio Junior Zamora Leon');
});

/* Fingercheck's own RM2 file, as its 11/10/2026 one begins and ends. */
const FC_FILE = [
  '"GL Acct Number","Property Name","Prop Short Name","Unit Name","Date","Debit Amount","Credit Amount","Reference","Journal Memo","Detail Memo",,,,,',
  '"Nova Realty Payroll NECB 2135","Nova Management LLC","Nova",,"11/10/2026",,"274.00","ACH","10/25/2026 - 11/07/2026",,,,,,',
  '"5903","Nova Realty Management LLC","Nova",,"11/10/2026","274.00",,"ACH",,,,,,,',
  '"Nova Realty Payroll NECB 2135","Nova Management LLC","Nova",,"11/10/2026",,"465.43","21046","10/25/2026 - 11/07/2026","Chk#21046",,,,,',
  '"5051","Nova Realty Management LLC","Nova",,"11/10/2026","465.43",,"21046",,"Chk#21046",,,,,',
  ',,,,,,,,,,,,,,',
  '"5051","Nova Realty Management LLC","Nova",,"11/10/2026","2,293.17",,"22277","10/25/2026 - 11/07/2026","Chk#22277 Lyle Rex Vance",,,,,',
  '"1011","Nova Realty Management LLC","Nova",,"11/10/2026",,"1,567.96","22277","10/25/2026 - 11/07/2026","Chk#22277 Lyle Rex Vance",,,,,',
  '"2098","Nova Realty Management LLC","Nova",,"11/10/2026",,"114.66","22277","10/25/2026 - 11/07/2026","Chk#22277 Lyle Rex Vance",,,,,',
  '"2099","Nova Realty Management LLC","Nova",,"11/10/2026",,"610.55","22277","10/25/2026 - 11/07/2026","Chk#22277 Lyle Rex Vance",,,,,',
  '"Nova Realty Payroll NECB 2135","Nova Management LLC","Nova",,"11/10/2026",,"72,289.22","ACH","Direct Deposit",,,,,,',
  '"1011","Nova Realty Management LLC","Nova",,"11/10/2026","72,289.22",,"ACH","Direct Deposit",,,,,,',
  '',
].join('\r\n');
const ACCTS = new Map<number, { number: string; name: string }>([
  [692, { number: '1047', name: 'Nova Realty Payroll NECB 2135' }], [609, { number: '1011', name: 'Payroll Direct Deposit' }],
  [53, { number: '5051', name: 'Wages Salary' }], [482, { number: '5903', name: 'Wages (Landscaping & Snow Plowing)' }],
  [711, { number: '2098', name: '401K Liability' }], [25, { number: '2099', name: 'Other Liabilities' }],
  [295, { number: '5052', name: 'Payroll Tax' }], [483, { number: '5904', name: 'Payroll Tax (Landscaping & Snow Plowing)' }],
  [689, { number: '5961', name: 'Contractor Wages' }],
]);
const resolve = (label: string) => {
  for (const [id, a] of ACCTS) if (a.number === label || a.name.toLowerCase() === label.toLowerCase()) return id;
  return null;
};

check('Fingercheck’s file is read: amounts with commas, the bank by its name, blank rows skipped', () => {
  const rows = parseGlFile(FC_FILE);
  assert.equal(rows.length, 10);
  assert.deepEqual(rows[4], { account: '5051', property: 'Nova Realty Management LLC', short: 'Nova', unit: '', date: '2026-11-10',
    amount: 2293.17, reference: '22277', memo: '10/25/2026 - 11/07/2026', detail: 'Chk#22277 Lyle Rex Vance' });
  assert.equal(rows[9].amount, 72289.22);
  assert.deepEqual(layoutOf(rows), { bankLabel: 'Nova Realty Payroll NECB 2135', bankProperty: 'Nova Management LLC',
    property: 'Nova Realty Management LLC', short: 'Nova' });
});

check('Fingercheck’s file against Rent Manager, account by account', () => {
  const rm = [J(1, 'ACH', [[692, -274], [482, 274], [692, -72289.22], [609, 72289.22]]), J(2, '21046', [[692, -465.43], [53, 465.43]]),
    J(3, '22277', [[53, 2293.17], [609, -1567.96], [711, -114.66], [25, -610.55]])];
  assert.equal(fileAgainstJournals(parseGlFile(FC_FILE), rm, resolve).ok, true);
  const short = fileAgainstJournals(parseGlFile(FC_FILE), rm.slice(0, 2), resolve);
  assert.equal(short.ok, false);
  assert.deepEqual(short.diffs.find((d) => d.account === 53), { account: 53, file: 2758.6, rm: 465.43, diff: -2293.17 });
});

check('the rebuilt file is in Fingercheck’s layout, and reads back to what was rebuilt', () => {
  const { journals: built } = rebuildGl(checks, map, '2026-11-10');
  const layout = layoutOf(parseGlFile(FC_FILE))!;
  const csv = glCsv(built, ACCTS, layout, map.bank);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], FC_FILE.split('\r\n')[0]);
  assert.equal(lines[1], '"Nova Realty Payroll NECB 2135","Nova Management LLC","Nova",,"11/10/2026",,"274.00","ACH","10/25/2026 - 11/07/2026",,,,,,');
  assert.equal(lines[2], '"5903","Nova Realty Management LLC","Nova",,"11/10/2026","274.00",,"ACH",,,,,,,');
  assert.ok(lines.includes('"5051","Nova Realty Management LLC","Nova",,"11/10/2026","2,293.17",,"22277","10/25/2026 - 11/07/2026","Chk#22277 Lyle Rex Vance",,,,,'));
  assert.ok(lines.includes('"Nova Realty Payroll NECB 2135","Nova Management LLC","Nova",,"11/10/2026",,"6,498.01","ACH","Direct Deposit",,,,,,'));
  assert.ok(lines.includes(',,,,,,,,,,,,,,'), 'a blank row between checks');
  // Carmen's late check is in Rent Manager but not among these six checks.
  assert.equal(fileAgainstJournals(parseGlFile(csv), journals.filter((j) => j.id !== 7590), resolve).ok, true);
});

check('withholding the tax service does not pay is learned by its codes, and kept off the ACH', () => {
  // Hindy's NY disability and paid family leave stay on 2099: the ACH's 2099 line is $1.98 short.
  const ny = checks.map((c) => c.headerId === 1 ? { ...c, taxCodes: { FWT: 300, NYSDI: 1.2, NYPFL: 0.78, SSEC: 142.18 } } : c);
  const short = journals.map((j) => j.reference === 'ACH'
    ? { ...j, lines: j.lines.map((l) => l.account === 25 ? { ...l, amount: 1410.79 } : l.amount === -1955.87 ? { ...l, amount: -1953.89 } : l) } : j);
  const l = learnGlMap(ny, short, '2026-11-10');
  assert.deepEqual(l.map.notInService, ['NYPFL', 'NYSDI']);
  assert.deepEqual(l.unexplained, []);
  const { journals: built } = rebuildGl(ny, l.map, '2026-11-10');
  const ach = built.find((j) => j.reference === 'ACH')!;
  assert.equal(ach.lines.find((x) => x.role === 'tax' && x.account === 25)?.amount, 1410.79);
  assert.equal(ach.lines.find((x) => x.role === 'tax-bank')?.amount, -1953.89);
});

check('NY SDI and PFL on a liability of their own: learned from the journal, rebuilt the same way', () => {
  // Vance's check with $1.98 of NY SDI/PFL booked to 2097 (id 900) instead of 2099.
  const ny = checks.map((c) => c.headerId === 1 ? { ...c, taxCodes: { FWT: 300, NYSDI: 1.2, NYPFL: 0.78, SSEC: 142.18 } } : c);
  const split = journals.map((j) => j.reference === '22277'
    ? { ...j, lines: [...j.lines.filter((l) => l.account !== 25), { account: 25, amount: -608.57 }, { account: 900, amount: -1.98 }] } : j);
  const l = learnGlMap(ny, split, '2026-11-24');
  assert.deepEqual(l.map.taxAcct, { NYSDI: 900, NYPFL: 900 });
  assert.equal(l.map.eeTax, 25);
  assert.deepEqual(l.unexplained, []);
  const { journals: built } = rebuildGl(ny, l.map, '2026-11-24');
  const v = built.find((j) => j.reference === '22277')!;
  assert.deepEqual(v.lines.filter((x) => x.account === 25 || x.account === 900).map((x) => [x.account, x.amount]), [[25, -608.57], [900, -1.98]]);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
