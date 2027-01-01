/**
 * What the receptionist may tell a caller about their own account (lib/phone-account-core, lib/phone-directory):
 * only on a number that is really on the line and on one tenant's account, and Section 8 money is never theirs.
 * Invented data.
 *
 * Run with: npm run test:phone-account
 */
import assert from 'node:assert/strict';
import { ASK_AGAIN, accountFor, answerFor, apartmentsFor, emailHint, historyFor, balanceWords, numberMissing, numberOnLine, spokenDay, tenDigits, textFor, type AccountData, type AccountRow } from '@/lib/phone-account-core';
import { accountHolder, accountRows, buildingIssues, joinHistory, paidHow, type LocationRead } from '@/lib/phone-directory';

import { factFits, leasingFactsOf, offeredRows } from '@/lib/phone-apartments';

let failures = 0;
const check = (name: string, fn: () => void) => { try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); } };
const NOW = new Date('2027-01-04T15:20:00Z');   // 10:20 AM in New York
const data = (o: Partial<AccountData> = {}): AccountData => ({ names: ['Sample', 'Other'], street: '12 Sample Street', unit: '4', manager: 'Sample Manager', has_email: true, balance: 130000, housing: 0, rent: 110000,
  lease_end: '2027-05-31', payments: [{ date: '2026-12-03', cents: 50000, how: 'CashPay' }], charges: [{ date: '2027-01-01', cents: 110000, what: 'Rent Charge' }], in_collections: false, repairs: [{ number: 7, what: 'Ceiling Leak', opened: '2027-01-02', status: 'Scheduled' }], ...o });
const row = (o: Partial<AccountRow> = {}): AccountRow => ({ location_id: 900, tenant_id: 1, phones: ['2025550123'], text_phones: ['2025550123'], data: data(), read_at: '2027-01-04T15:08:00Z', ...o });
const said = (r: AccountRow) => answerFor('2025550123', [r], NOW) as any;

check('a number opens an account only when it is on exactly one', () => {
  assert.equal(accountFor('1 (202) 555-0123', [row()]).known, true);
  assert.deepEqual(accountFor('2025550199', [row()]), { known: false, why: 'not-on-file' });
  assert.deepEqual(accountFor('2025550123', [row(), row({ tenant_id: 2 })]), { known: false, why: 'more-than-one' });
  assert.deepEqual(accountFor('anonymous', [row()]), { known: false, why: 'no-number' });
  const no = answerFor('2025550199', [row()], NOW) as any;
  assert.equal(no.known, false); assert.ok(!/Sample|\$/.test(JSON.stringify(no)));
  assert.equal(tenDigits('+1 (202) 555-0123'), '2025550123'); assert.equal(tenDigits('911'), '');
});
check('what the AI passes on is believed only for a number on an open call', () => {
  const live = [{ number: '12025550123', started_at: '2027-01-04T15:18:00Z' }];
  assert.equal(numberOnLine('202-555-0123', live, [], NOW), '2025550123');
  assert.equal(numberOnLine('2025550199', live, [], NOW), '', 'a number the caller said');
  assert.equal(numberOnLine('', live, [], NOW), '', 'never guessed from the only call open');
  assert.equal(numberOnLine('2025550123', live, [{ number: '2025550123', ended_at: '2027-01-04T15:19:00Z' }], NOW), '', 'that call is over');
  assert.equal(numberOnLine('2025550123', live, [{ number: '2025550123', ended_at: '2027-01-04T15:10:00Z' }], NOW), '2025550123', 'an earlier call ended, this one is open');
  assert.equal(numberOnLine('2025550123', [{ number: '2025550123', started_at: '2027-01-04T14:50:00Z' }], [], NOW), '', 'too long ago');
});
check('the answer is ready to say, and asks who it is first', () => {
  const a = said(row());
  assert.match(a.first_ask, /Who am I speaking with\?.*Sample or Other.*Never say the name/); assert.equal(a.name, undefined);
  assert.equal(a.balance, 'They owe $1,300.00. As of 10:08 AM today. A payment made since then may not show yet.');
  assert.deepEqual(a.last_payments, ['$500.00 on December 3, 2026, CashPay']); assert.deepEqual(a.recent_charges, ['Rent Charge, $1,100.00, January 1']);
  assert.match(a.lease, /runs to May 31, 2027\./, 'always with its year'); assert.deepEqual(a.open_repairs, ['Ceiling Leak, opened January 2, work order 7: Scheduled']);
  assert.equal(a.can_text, true); assert.match(said(row({ data: data({ lease_end: '2026-10-31' }) })).lease, /ended October 31, 2026/);
  assert.equal(said(row({ text_phones: [] })).can_text, false);
});
check('Section 8 money is never called the tenant’s', () => {
  assert.match(balanceWords({ balance: 1387500, housing: 1365000 }), /^They owe \$225\.00\. That is their own part\. Another \$13,650\.00 is what the housing program/);
  assert.match(balanceWords({ balance: 95600, housing: 103800 }), /credit of \$82\.00/);
  assert.match(balanceWords({ balance: 110000, housing: 110000 }), /owe nothing/);
  assert.match(textFor('statement', { account: data({ balance: 1387500, housing: 1365000 }), code: 'sample', readAt: '2027-01-04T15:08:00Z' })!, /you owe \$225\.00 as of 10:08 AM \(your own part\)/);
});
check('collections and an old copy say no money', () => {
  const c = said(row({ data: data({ in_collections: true }) })); assert.ok(!/\$\d/.test(c.balance + (c.last_payments ?? ''))); assert.match(c.balance, /property manager/);
  const old = said(row({ read_at: '2027-01-04T11:00:00Z' })); assert.match(old.balance, /can’t be seen/); assert.equal(old.last_payments, undefined); assert.ok(Array.isArray(old.open_repairs));
  assert.match(said(row({ read_at: '2027-01-02T11:00:00Z' })).open_repairs, /Can’t be seen/); assert.match(said(row({ data: data({ repairs: null }) })).open_repairs, /Can’t be seen/);
  assert.equal(said(row({ data: data({ repairs: [] }) })).open_repairs, 'None open.');
  assert.equal(textFor('statement', { account: data({ in_collections: true }) }), null);
});
check('a text fits, and the ones for anybody say nothing about an account', () => {
  for (const k of ['payment_options', 'cashpay', 'office'] as const) { const t = textFor(k, { code: 'sample' })!; assert.ok(t.length <= 330, `${k} is ${t.length}`); assert.match(t, /^Nova Management/); assert.equal(t, textFor(k, { code: 'sample', account: data() })); }
  assert.match(textFor('payment_options', { code: 'sample' })!, /3\.09%, debit \$7\.12.*\$4\.00/);
  assert.equal(textFor('app_setup', { code: 'sample', app: null }), null);
  assert.match(textFor('app_setup', { code: 'sample', app: { community: 'Sample South', account: '40', twaId: 'Sample Portal' } })!, /account 40, TWA ID Sample Portal/);
  assert.match(textFor('repairs', { account: data() })!, /#7 Ceiling Leak \(Scheduled\)/);
});
check('a month of the account is all of it, with its sums', () => {
  const h = [{ date: '2026-11-02', cents: 2000, what: 'Risk Protection', kind: 'charge' as const }, { date: '2026-11-01', cents: 130000, what: 'Rent Charge', kind: 'charge' as const },
    { date: '2026-11-09', cents: 100000, what: 'Payment by money order', kind: 'payment' as const }, { date: '2026-11-09', cents: 32000, what: 'Payment by money order', kind: 'payment' as const }, { date: '2026-11-05', cents: 5000, what: 'Payment', kind: 'returned' as const }];
  const r = row({ data: data({ history: h, history_from: '2025-12-04' }) }), ask = (m: unknown, x = r) => historyFor('2025550123', [x], m, NOW) as any;
  const n = ask('2026-11'); assert.equal(n.charged, '$1,320.00'); assert.equal(n.paid, '$1,320.00'); assert.equal(n.payments.length, 2); assert.equal(n.charges.length, 2); assert.equal(n.complete, true); assert.equal(n.came_back_unpaid.length, 1);
  assert.deepEqual(ask('').months, ['November 2026: charged $1,320.00, paid $1,320.00']);
  assert.match(ask('2025-01').tell, /isn’t covered.*December 4, 2025/); assert.match(ask('2027-02').tell, /isn’t covered/);
  assert.equal(historyFor('2025550199', [r], '2026-11', NOW).known, false);
  assert.ok(!/\$/.test(JSON.stringify(ask('2026-11', row({ data: data({ in_collections: true, history: h, history_from: '2025-12-04' }) })))));
  assert.match(ask('2026-11', row()).tell, /can’t be seen/);
});
check('older lines are kept between the nightly reads, and never doubled', () => {
  const l = (date: string) => ({ date, cents: 1, what: 'x', kind: 'charge' as const });
  assert.deepEqual(joinHistory([l('2026-12-01')], '2026-11-05', { history: [l('2026-12-01'), l('2026-11-05'), l('2026-10-01')], history_from: '2025-12-01' }), { history: [l('2026-12-01'), l('2026-10-01')], history_from: '2025-12-01' });
  assert.equal(joinHistory([], '2026-11-05', null).history_from, '2026-11-05');
});
check('a problem is the building’s only when others reported it', () => {
  const o = (what: string, opened: string) => ({ number: 1, what, opened, status: 'Received' }), h = (key: string, street: string, ...r: any[]) => ({ key, street, repairs: r });
  const homes = [h('a', 's1'), h('b', 's1', o('No Heat', '2027-01-02'), o('No Heat', '2027-01-03')), h('c', 's1', o('No Heat', '2027-01-01'), o('Mice', '2027-01-01')), h('d', 's2', o('No Heat', '2027-01-02')), h('e', 's1', o('No Heat', '2026-12-01'))];
  assert.deepEqual(buildingIssues(homes, 'a', '2027-01-04'), [{ what: 'No Heat', units: 2, since: '2027-01-01' }]);
  assert.deepEqual(buildingIssues(homes, 'b', '2027-01-04'), [], 'one other apartment is not the building'); assert.deepEqual(buildingIssues(homes, 'd', '2027-01-04'), []);
  assert.match(said(row({ data: data({ building: [{ what: 'No Heat', units: 2, since: '2027-01-01' }] }) })).building[0], /No Heat: 2 other apartments.*since January 1/);
});
check('what is on file is only hinted at', () => {
  assert.equal(emailHint('sample@example.com'), 'starts with s, at example.com'); assert.equal(emailHint('none'), null);
  const a = said(row({ data: data({ reach: { phones: ['0123'], email: 'starts with s, at example.com' } }) })); assert.match(a.contact_on_file, /ending 0123; email starts with s/); assert.ok(!/2025550123|sample@/.test(JSON.stringify(a)));
});
check('apartments to rent: by building and size, never a unit or how many', () => {
  const facts = [{ place_id: 'p1', topic: 'heat', answer: 'Heat is included.' }, { place_id: null, topic: 'application', answer: 'Apply at https://apply.example.com/abc, online.' }, { place_id: null, topic: 'application_fee', answer: 'The fee is $50.' }];
  const u = (street: string, bedrooms: number | null, rent: number | null, city = 'Sampletown', place_id = 'p1') => ({ street, bedrooms, rent_cents: rent, city, place_id });
  const list = offeredRows([u('12 Sample Street Apt 4', 1, 119500), u('12 Sample Street Apt 9', 1, 129500), u('20 Other Street', 2, 140000, 'Elsewhere', 'p2'), u('12 Sample Street Apt 5', null, 1), u('12 Sample Street Apt 6', 1, null)], facts);
  assert.equal(list.length, 2); assert.deepEqual([list[0].street, list[0].rent_from, list[0].rent_to, list[0].facts], ['12 Sample Street', 119500, 129500, ['Heat is included.']]);
  const f = leasingFactsOf(facts); assert.equal(f.apply_url, 'https://apply.example.com/abc');
  const one = apartmentsFor({ bedrooms: 'one bedroom' }, list, f) as any; assert.deepEqual(one.apartments, ['one-bedroom at 12 Sample Street, Sampletown, from $1,195.00 a month. Heat is included.']); assert.ok(!/Apt|unit number/.test(JSON.stringify(one.apartments)));
  assert.match((apartmentsFor({ bedrooms: '2', max_rent: '$1,000' }, list, f) as any).over_budget, /closest/); assert.equal((apartmentsFor({ bedrooms: 3 }, list, f) as any).found, false);
  assert.equal((apartmentsFor({ town: 'in Elsewhere, please' }, list, f) as any).apartments.length, 1);
  assert.match(textFor('apply', { applyUrl: f.apply_url, applyFee: f.fee })!, /https:\/\/apply\.example\.com\/abc The fee is \$50\./); assert.equal(textFor('apply', {}), null);
});
check('a fact about one size is never said of another', () => {
  for (const [f, n, ok] of [['Heat is included in the studio rent.', 1, false], ['Heat is included in the studio rent.', 0, true], ['Garage parking is included with two-bedroom apartments.', 1, false],
    ['Garage parking is included with two-bedroom apartments.', 2, true], ['Heat is included.', 3, true], ['Included for 1 bedrooms and 2 bedrooms.', 2, true]] as const) assert.equal(factFits(f, n), ok, `${f} ${n}`);
});
check('days are said as a person says them', () => { assert.equal(spokenDay('2027-01-01', '2027-01-04'), 'January 1'); assert.equal(spokenDay('2026-12-31', '2027-01-04'), 'December 31, 2026'); });

const phone = (n: string, o: any = {}) => ({ StrippedPhoneNumber: n, IsOptOut: false, ...o });
const tenant = (o: any = {}) => ({ TenantID: 1, Status: 'Current', Balance: 1487.5, Leases: [{ UnitID: 7, PropertyID: 3, MoveInDate: '2020-01-01T00:00:00', MoveOutDate: null, EndDate: '2027-05-31T00:00:00' }],
  Contacts: [{ IsPrimary: true, IsActive: true, ApplicantType: 'Applicant', FirstName: 'Sample', Email: 'sample@example.com', PhoneNumbers: [phone('12025550123'), phone('2025550124', { IsOptOut: true })] },
    { IsPrimary: false, IsActive: true, ApplicantType: 'Guarantor', PhoneNumbers: [phone('2025550125')] }, { IsPrimary: false, IsActive: false, ApplicantType: 'Applicant', PhoneNumbers: [phone('2025550126')] }],
  RecurringCharges: [{ ChargeTypeID: 2, Amount: 300, FromDate: '2026-01-01' }, { ChargeTypeID: 2, Amount: 250, FromDate: '2025-01-01', ToDate: '2025-12-31' }], PaymentReversals: [{ PaymentID: 12 }], ...o });
const read = (o: Partial<LocationRead> = {}): LocationRead => ({ tenants: [tenant()], manager: () => 'Sample Manager', types: new Map([[2, { name: 'RC', words: 'Rent Charge' }], [71, { name: 'SEC8', words: 'Section 8 Rent Charge' }]]),
  payments: [{ PaymentID: 11, AccountID: 1, Amount: 300, TransactionDate: '2026-12-05', Reference: 'Web Pay VISA' }, { PaymentID: 12, AccountID: 1, Amount: 300, TransactionDate: '2026-12-09', Reference: 'Web Pay CHK' }, { PaymentID: 13, AccountID: 1, Amount: 900, TransactionDate: '2026-12-10', Reference: 'DD 1' }],
  charges: [{ ChargeID: 1, AccountID: 1, ChargeTypeID: 71, Amount: 1200, AmountAllocated: 12.5, TransactionDate: '2026-02-01' }, { ChargeID: 2, AccountID: 1, ChargeTypeID: 2, Amount: 300, AmountAllocated: 0, TransactionDate: '2027-01-01' }], ...o });
const home = () => ({ street: '12 Sample Street', unit: '4', repairs: [] });
check('a tenant’s row: their own numbers, the part that is theirs, and no payment that came back', () => {
  const [r] = accountRows(900, read(), home, new Set(), NOW);
  assert.deepEqual(r.phones, ['2025550123', '2025550124']); assert.deepEqual(r.text_phones, ['2025550123']);
  assert.equal(r.data.balance, 148750); assert.equal(r.data.housing, 118750); assert.equal(r.data.rent, 30000); assert.equal(r.data.lease_end, '2027-05-31');
  assert.deepEqual(r.data.payments, [{ date: '2026-12-05', cents: 30000, how: 'by card' }]); assert.deepEqual(r.data.charges.map((c) => c.what), ['Rent Charge']);
  assert.equal(accountRows(900, read(), home, new Set(['900:1']), NOW)[0].data.in_collections, true); assert.equal(accountRows(900, read(), home, new Set(['901:1']), NOW)[0].data.in_collections, false);
});
check('nobody without one home today, a number and a balance', () => {
  const none = (o: any) => assert.equal(accountRows(900, read({ tenants: [tenant(o)] }), home, new Set(), NOW).length, 0);
  none({ Status: 'Past' }); none({ Balance: undefined }); none({ Contacts: [] }); none({ Leases: [{ UnitID: 7, MoveInDate: '2020-01-01', MoveOutDate: '2026-12-31' }] }); none({ Leases: [{ UnitID: 7, MoveInDate: '2020-01-01' }, { UnitID: 8, MoveInDate: '2021-01-01' }] });
  assert.equal(accountRows(900, read(), () => null, new Set(), NOW).length, 0);
  assert.equal(accountRows(900, read({ tenants: [tenant({ RecurringCharges: [{ ChargeTypeID: 2, Amount: 1 }, { ChargeTypeID: 2, Amount: 2 }] })] }), home, new Set(), NOW)[0].data.rent, null, 'two rents are not added up');
});
check('whose phone counts, and how a payment came', () => {
  assert.equal(accountHolder({ IsPrimary: false, ApplicantType: 'CoApplicant' }), true); for (const t of ['Occupant', 'Guarantor', 'Partner', 'NotSet']) assert.equal(accountHolder({ IsPrimary: false, ApplicantType: t }), false);
  assert.deepEqual(['CashPay Payment', 'Web Pay VISA', 'Auto Pay CHK', 'EMO - 19-1', 'FLEX', 'ECK - 5'].map(paidHow), ['CashPay', 'by card', 'by bank account', 'money order', 'Flex', '']);
});

check('an empty number is asked again, never taken as a caller we do not know', () => {
  for (const x of ['', ' ', null, undefined, 'caller', '555']) assert.equal(numberMissing(x), true, String(x));
  for (const x of ['none', 'Anonymous', 'withheld', '(860) 555-0142', '18605550142']) assert.equal(numberMissing(x), false, x);
  assert.match(ASK_AGAIN, /still holds/); assert.match(String(answerFor('', []).tell), /earlier answer on this same call/);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
