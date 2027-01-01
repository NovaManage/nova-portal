/**
 * What the receptionist may tell a caller about their own account (lib/phone-account-core, lib/phone-directory):
 * only on a number that is really on the line and on one tenant's account, and Section 8 money is never theirs.
 * Invented data.
 *
 * Run with: npm run test:phone-account
 */
import assert from 'node:assert/strict';
import { ASK_AGAIN, accountFor, answerFor, emailHint, historyFor, balanceWords, numberMissing, numberOnLine, spokenDay, tenDigits, textFor, type AccountData, type AccountRow } from '@/lib/phone-account-core';
import { accountHolder, accountRows, paidRef, buildingIssues, joinHistory, paidHow, type LocationRead } from '@/lib/phone-directory';

import { apartmentsFor, apartmentsToSend, placesSaid, streetName } from '@/lib/phone-apartments-core';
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
  assert.equal(ask('').months.length, 1); assert.equal(ask('').months[0].payments.length, 2, 'every line comes with every month');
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
check('apartments to rent: by building and size, with how many, never a unit', () => {
  const facts = [{ place_id: 'p1', topic: 'heat', answer: 'Heat is included.' }, { place_id: null, topic: 'application', answer: 'Apply at https://apply.example.com/abc, online.' }, { place_id: null, topic: 'application_fee', answer: 'The fee is $50.' }];
  const u = (street: string, bedrooms: number | null, rent: number | null, city = 'Sampletown', place_id = 'p1') => ({ street, bedrooms, rent_cents: rent, city, place_id });
  const list = offeredRows([u('12 Sample Street Apt 4', 1, 119500), u('12 Sample Street Apt 9', 1, 129500), u('20 Other Street', 2, 140000, 'Elsewhere', 'p2'), u('12 Sample Street Apt 5', null, 1), u('12 Sample Street Apt 6', 1, null)], facts);
  assert.equal(list.length, 2); assert.deepEqual([list[0].street, list[0].rent_from, list[0].rent_to, list[0].facts], ['12 Sample Street', 119500, 129500, ['Heat is included.']]);
  const f = leasingFactsOf(facts); assert.equal(f.apply_url, 'https://apply.example.com/abc');
  const one = apartmentsFor({ bedrooms: 'one bedroom' }, list, f) as any; assert.deepEqual(one.everything_open, ['2 one-bedrooms at 12 Sample Street, Sampletown: $1,195 to $1,295 a month. Heat is included.']); assert.ok(!/Apt|unit number/.test(JSON.stringify(one)));
  assert.match((apartmentsFor({ bedrooms: '2', max_rent: '$1,000' }, list, f) as any).how_many, /None at or under \$1,000/); assert.equal((apartmentsFor({ bedrooms: 3 }, list, f) as any).found, false);
  assert.equal((apartmentsFor({ town: 'in Elsewhere, please' }, list, f) as any).everything_open.length, 1);
  assert.match(textFor('apply', { applyUrl: f.apply_url, applyFee: f.fee })!, /https:\/\/apply\.example\.com\/abc The fee is \$50\./); assert.equal(textFor('apply', {}), null);
});
check('apartments are found the way people ask (owner\'s call, Jan 1 2027: Wethersfield and Alden were said to have nothing)', () => {
  const at = (street: string, city: string, lat: number, lng: number, group: string) => ({ street, city, lat, lng, group });
  const places = [at('7 Alden Street', 'Hartford', 41.7518, -72.6743, 'South Group'), at('46 Dean Street', 'Hartford', 41.7508, -72.6767, 'South Group'), at('103 Wyllys Street', 'Hartford', 41.7569, -72.672, 'South Group'), at('217 Wethersfield Ave', 'Hartford', 41.7498, -72.6739, 'South Group'),
    at('554 Silas Deane Hwy', 'Wethersfield', 41.7103, -72.6628, 'South Group'), at('101 Vine Street', 'Hartford', 41.7826, -72.6883, 'Other Group'), at('9 Vine Street', 'New Britain', 41.6653, -72.7932, 'Other Group'), at('100 Benton Street', 'Hartford', 41.747, -72.6785, 'Other Group'),
    at('866-872 Park Avenue', 'Bridgeport', 41.1734, -73.1974, 'Other Group'), at('426 West Main Street', 'New Britain', 41.6651, -72.796, 'South Group'), at('2445 Main Street', 'Bridgeport', 41.1961, -73.2, 'Other Group'), at('9 Fales Street', 'Hartford', 41.7651, -72.7074, 'Other Group')];
  const unit = (i: number, bedrooms: number, rent_cents: number, more: object = {}) => ({ ...places[i], bedrooms, rent_cents, place_id: `p${i}`, ...more });
  const list = offeredRows([unit(0, 2, 135000), unit(2, 0, 99500), unit(2, 0, 99500), unit(3, 2, 120000), unit(4, 1, 139500), unit(6, 1, 110000), unit(7, 1, 99500, { heat: true, sqft: 611 }), unit(8, 1, 135000), unit(11, 1, 100000)],
    [{ place_id: 'p3', topic: 'heat', answer: 'Cold flat' }, { place_id: 'p3', topic: 'parking', answer: 'Parking is available.' }, { place_id: 'p11', topic: 'heat', answer: 'Heat is included in the rent.' }, { place_id: 'p11', topic: 'hot_water', answer: 'Hot water is included in the rent.' }]);
  const facts = { ...leasingFactsOf([]), places }, find = (q: object) => apartmentsFor(q, list, facts) as any;
  const send = apartmentsToSend({ near: 'Wethersfield Avenue' }, list, facts); assert.match(send[0], /217 Wethersfield Avenue/, 'what they named comes first'); assert.ok(send.length <= 6 && !send.some((l) => /^No/.test(l)));
  assert.deepEqual(apartmentsToSend({ bedrooms: '4' }, list, facts), []);
  const sms = textFor('apartments', { homes: send.slice(0, 2), applyUrl: 'https://apply.example.com/abc' })!; assert.match(sms, /open apartments\n1\. .*\n2\. .*\nApply: https:/); assert.equal(textFor('apartments', { homes: [] }), null);
  assert.match(find({ near: 'Wethersfield Avenue' }).on_what_they_named['Wethersfield Avenue'][0], /two-bedroom at 217 Wethersfield Avenue, Hartford: \$1,200 a month\. Heat and hot water are not included\. Parking is available\./);
  assert.match(find({ near: 'Alden Street', bedrooms: 'one' }).on_what_they_named['Alden Street'][0], /^No one-bedroom there right now, but there is: two-bedroom at 7 Alden/);
  const w = find({ near: 'the area of Willis Street in Hartford' }); assert.match(w.on_what_they_named['Wyllys Street'][0], /^2 studios at 103 Wyllys/); assert.match(w.closest_to_there[0], /Alden Street.*about half a mile away/);
  assert.match(find({ near: 'Sayless Street' }).on_what_they_named['Fales Street'][0], /Heat and hot water are included\.$/);
  assert.match(find({ near: 'South Group' }).how_many, /^5 open apartments in South Group, in 4 buildings/); assert.equal(find({ near: 'South Group' }).everything_open.length, 4);
  // One town in a list of streets hides none of the others.
  const many = find({ near: 'alden, dean, wethersfield, willis, silas dean highway, west main street in new britain' }).on_what_they_named;
  assert.deepEqual(Object.entries(many).filter(([, v]: any) => !/^Nothing/.test(v[0])).map(([k]) => k).sort(), ['Alden Street', 'Silas Deane Highway', 'Wethersfield Avenue', 'Wyllys Street']);
  assert.match(find({ near: 'Vine Street in New Britain' }).on_what_they_named['Vine Street'].join(), /New Britain/); assert.equal(find({ near: 'Vine Street in New Britain' }).on_what_they_named['Vine Street'].length, 1);
  assert.match(find({ town: 'Wethersfield' }).how_many, /^1 open apartment in Wethersfield, in 1 building, at \$1,395 a month/); assert.equal(find({ near: 'Bushnell Park' }).on_what_they_named, undefined);
  assert.match(find({ bedrooms: '1', max_rent: '$1,000' }).how_many, /2 at or under \$1,000\./); assert.match(find({ near: 'the moon' }).place_not_known, /what it’s close to/);
  assert.equal(find({ bedrooms: 'four' }).found, false); assert.ok(find({ bedrooms: 'four' }).everything_open.length > 0, 'the other sizes are there to offer');
  assert.ok(!/undefined|NaN/.test(JSON.stringify(find({ near: 'Hartford Hospital', max_rent: 1200 })))); assert.equal(streetName('858-860 & 866-872 Park Avenue'), 'park'); assert.deepEqual(placesSaid('West Main Street', places).streets, ['west main']);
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
check('everything about their own account: numbers on payments, lease terms, deposit, credits, finished repairs', () => {
  assert.deepEqual([['EMO - 22-149630809', ''], ['ECK - 495106', ''], ['ECK - ', ''], ['Web Pay VISA', 'Paid By: Sample Person (s@example.com). Auth # - 8570100113001177'], ['EMO', 'call the manager']].map(([r, c]) => paidRef(r, c)),
    ['money order number 22-149630809', 'check or money order number 495106', undefined, 'confirmation number 8570100113001177', undefined]);
  const t = tenant({ RentDueDay: 1, SecurityDepositSummaries: [{ ChargeTypeID: 4, Amount: 1100 }], RecurringCharges: [{ ChargeTypeID: 2, Amount: 300, FromDate: '2026-01-01' }, { ChargeTypeID: 71, Amount: 900 }],
    Leases: [{ UnitID: 6, PropertyID: 3, MoveInDate: '2021-02-15T00:00:00', MoveOutDate: '2026-07-31T00:00:00', StartDate: '2023-06-01', EndDate: '2026-07-31', LeaseRenewals: [{ StartDate: '2023-06-01T00:00:00', EndDate: '2024-11-30T00:00:00', CreateDate: '2023' }, { StartDate: '2024-12-01T00:00:00', EndDate: '2025-05-31T00:00:00', CreateDate: '2024-06' }, { StartDate: '2024-12-01T00:00:00', EndDate: '2026-07-31T00:00:00', CreateDate: '2024-12' }] },
      { UnitID: 7, PropertyID: 3, MoveInDate: '2026-08-01T00:00:00', MoveOutDate: null, StartDate: '2026-08-01', EndDate: '2027-07-31T00:00:00', LeaseRenewals: [{ StartDate: '2026-08-01T00:00:00', EndDate: '2027-07-31T00:00:00', CreateDate: '2026' }] }] });
  const types = new Map([[2, { name: 'RC', words: 'Rent Charge' }], [4, { name: 'DP', words: 'Security Deposits' }], [10, { name: 'LC', words: 'Late Charge' }], [59, { name: 'SCR', words: 'Subsidy Credit' }], [71, { name: 'SEC8', words: 'Section 8 Rent Charge' }]]);
  const [r] = accountRows(900, read({ tenants: [t], types, credits: [{ AccountID: 1, ChargeTypeID: 10, Amount: 50, TransactionDate: '2026-12-12', Comment: 'not for the phone' }, { AccountID: 1, ChargeTypeID: 59, Amount: 80, TransactionDate: '2026-12-12' }],
    payments: [{ PaymentID: 11, AccountID: 1, Amount: 300, TransactionDate: '2026-12-05', Reference: 'EMO - 22-149630809', Comment: 'staff note' }] }), () => ({ ...home(), done: [{ number: 9, what: 'Clogged Drain', opened: '2026-12-20', done: '2026-12-22' }] }), new Set(), NOW);
  assert.deepEqual(r.data.terms!.map((x) => x.from), ['2026-08-01', '2024-12-01', '2023-06-01']); assert.equal(r.data.terms![1].to, '2026-07-31', 'the later entry of a term counts');
  assert.deepEqual([r.data.moved_in, r.data.with_nova_since, r.data.monthly, r.data.deposits], ['2026-08-01', '2021-02-15', [{ what: 'Rent Charge', cents: 30000 }], [{ what: 'Security deposit', cents: 110000 }]]);
  const a = answerFor('2025550123', [{ ...r, read_at: '2027-01-04T15:08:00Z' }], NOW) as any;
  assert.match(a.lease_started, /August 1, 2026/); assert.match(a.lease_terms, /^3 terms on file, so renewed 2 times that we can see: .*Earlier ones may not be on file\.$/); assert.match(a.moved_in, /^With Nova since February 15, 2021\. .*The lease for this apartment began August 1, 2026\. .*both dates together/);
  assert.match(a.deposit_held, /\$1,100\.00/); assert.match(a.last_payments[0], /money order number 22-149630809/); assert.match(a.finished_repairs[0], /Clogged Drain, work order 9, .*December 22, 2026/);
  const h = historyFor('2025550123', [r], '2026-12', NOW) as any; assert.deepEqual(h.credits, ['Credit for Late Charge, $50.00, December 12, 2026']); assert.match(h.payments[0], /money order number/);
  assert.ok(!/staff note|not for the phone|Subsidy/.test(JSON.stringify([a, h, r.data])), 'staff notes and program money stay out');
  const c = answerFor('2025550123', [{ ...r, read_at: '2027-01-04T15:08:00Z', data: { ...r.data, in_collections: true } }], NOW) as any; assert.ok(!c.deposit_held && !c.last_payments && !c.charged_every_month);
});
check('whose phone counts, and how a payment came', () => {
  assert.equal(accountHolder({ IsPrimary: false, ApplicantType: 'CoApplicant' }), true); for (const t of ['Occupant', 'Guarantor', 'Partner', 'NotSet']) assert.equal(accountHolder({ IsPrimary: false, ApplicantType: t }), false);
  assert.deepEqual(['CashPay Payment', 'Web Pay VISA', 'Auto Pay CHK', 'EMO - 19-1', 'FLEX', 'ECK - 5'].map(paidHow), ['CashPay', 'by card', 'by bank account', 'money order', 'Flex', '']);
});

check('the newest payments never stop in the middle of a day (test call, Jan 1 2027: one of two money orders was told as if it were all)', () => {
  const pay = (PaymentID: number, Amount: number, TransactionDate: string) => ({ PaymentID, AccountID: 1, Amount, TransactionDate, Reference: 'EMO - 22-1000' + PaymentID });
  const [r] = accountRows(900, read({ payments: [pay(1, 1000, '2026-12-07'), pay(2, 320, '2026-12-07'), pay(3, 1000, '2026-11-09'), pay(4, 320, '2026-11-09'), pay(5, 50, '2026-11-08')] }), home, new Set(), NOW);
  assert.deepEqual(r.data.payments.map((p) => [p.date, p.cents]), [['2026-12-07', 100000], ['2026-12-07', 32000], ['2026-11-09', 100000], ['2026-11-09', 32000]]);
});
check('what is charged every month has Risk Protection, which Rent Manager adds outside the recurring charges', () => {
  const types = new Map([[2, { name: 'RC', words: 'Rent Charge' }], [5, { name: 'RP', words: 'Risk Protection' }], [10, { name: 'LC', words: 'Late Charge' }]]);
  const on = (ChargeTypeID: number, Amount: number, ...days: string[]) => days.map((TransactionDate, i) => ({ ChargeID: ChargeTypeID * 100 + i, AccountID: 1, ChargeTypeID, Amount, AmountAllocated: Amount, TransactionDate }));
  const monthly = (charges: any[], now = NOW, recurring: any[] = [{ ChargeTypeID: 2, Amount: 300 }]) => accountRows(900, read({ types, charges, tenants: [tenant({ RecurringCharges: recurring })] }), home, new Set(), now, { readDays: 396 })[0].data.monthly;
  const rent = { what: 'Rent Charge', cents: 30000 }, risk = { what: 'Risk Protection', cents: 2000 };
  assert.deepEqual(monthly(on(5, 20, '2026-11-02', '2026-12-02', '2027-01-02')), [rent, risk]);
  assert.deepEqual(monthly(on(5, 20, '2026-11-02', '2026-12-02'), new Date('2027-01-01T15:20:00Z')), [rent, risk], 'the 1st, before this month’s is posted');
  assert.deepEqual(monthly(on(5, 20, '2026-10-02', '2026-11-02')), [rent], 'it stopped');
  assert.deepEqual(monthly(on(5, 20, '2027-01-02')), [rent], 'once is not every month');
  assert.deepEqual(monthly(on(10, 50, '2026-11-11', '2026-12-11')), [rent], 'a late charge never is');
  assert.deepEqual(monthly(on(5, 20, '2026-12-02', '2027-01-02'), NOW, [{ ChargeTypeID: 2, Amount: 300 }, { ChargeTypeID: 5, Amount: 20 }]), [rent, risk], 'said once');
});
check('a name that does not fit is not told so', () => { assert.match(said(row()).first_ask, /not even that the name doesn’t match/); });
check('a street is called what most of its buildings are, not by one typing slip', () => {
  const at = (street: string) => ({ street, city: 'Hartford', lat: 41.7569, lng: -72.672, group: null }), facts = { ...leasingFactsOf([]), places: [at('103 Wyllys Ave'), at('97 Wyllys Street'), at('103 Wyllys Street')] };
  assert.deepEqual(Object.keys((apartmentsFor({ near: 'Willis Street' }, [], facts) as any).on_what_they_named), ['Wyllys Street']);
});

check('an empty number is asked again, never taken as a caller we do not know', () => {
  for (const x of ['', ' ', null, undefined, 'caller', '555']) assert.equal(numberMissing(x), true, String(x));
  for (const x of ['none', 'Anonymous', 'withheld', '(860) 555-0142', '18605550142']) assert.equal(numberMissing(x), false, x);
  assert.match(ASK_AGAIN, /still holds/); assert.match(String(answerFor('', []).tell), /earlier answer on this same call/);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
