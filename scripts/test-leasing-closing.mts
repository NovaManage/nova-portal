/**
 * Leasing: approval to the keys (lib/leasing-closing-core.ts), on invented packets, charges and letters.
 * Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { chargeOf, closingStage, leaseFromPackets, letterVerdict, noProrationTerms, offerFor, offersOn, offerWords, specialsOf, whereWords, withCovers, packetOf, paymentsFrom, recentFile, type FileReading } from '../lib/leasing-closing-core.ts';
import { buildFoundation } from '../lib/property-foundation.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const pk = (x: any) => packetOf({ SignableDocumentPacketID: 1, AccountID: 7, Name: 'Prospect Lease - Signable', Status: 'Published', CreateDate: '2026-12-01T10:00:00', ...x });
check('a lease sent for signing is sent; completed is signed', () => {
  assert.deepEqual(leaseFromPackets([pk({})]), { sent_at: '2026-12-01T10:00:00', signed_at: null, packet_id: 1 });
  assert.deepEqual(leaseFromPackets([pk({ Status: 'Completed', CompletedDate: '2026-12-02T09:00:00' })]).signed_at, '2026-12-02T09:00:00');
});
check('a renewal, a draft or a cancelled packet is no lease sent', () => {
  assert.equal(leaseFromPackets([pk({ Name: 'Lease Renewal - Signable' })]).sent_at, null);
  assert.equal(leaseFromPackets([pk({ Status: 'Draft' })]).sent_at, null);
  assert.equal(leaseFromPackets([pk({ Status: 'Cancelled' })]).sent_at, null);
  assert.equal(leaseFromPackets([pk({ Name: 'Pet Addendum' })]).sent_at, null);
});

const ch = (type: string, amount: number, allocated: number, date = '2026-12-01', id = 1) =>
  chargeOf({ ChargeID: id, ChargeTypeName: type, Amount: amount, AmountAllocated: allocated, TransactionDate: `${date}T00:00:00` });
check('deposit and first month paid, by their charge types’ words, in cents', () => {
  const p = paymentsFrom([ch('DP - Security Deposits', 1195, 1195), ch('RC - Rent Charge', 1195, 1195, '2026-12-01', 2), ch('RC - Rent Charge', 1195, 0, '2027-01-01', 3)], null);
  assert.deepEqual([p.deposit_cents, p.rent_cents, p.rent_expected_cents, p.deposit_ok, p.rent_ok], [119500, 119500, 119500, true, true]);
});
check('a part paid is not paid; nothing charged is not paid', () => {
  assert.equal(paymentsFrom([ch('Security Deposit', 1000, 999.99), ch('Rent', 900, 900)], null).deposit_ok, false);
  const none = paymentsFrom([], null);
  assert.deepEqual([none.deposit_ok, none.rent_ok], [false, false]);
  assert.equal(paymentsFrom([ch('Security Deposit', 1000, 1000), ch('Late Fee Rent', 50, 50)], null).rent_ok, false);
});
check('with the $99 first month on, $99 paid on the first rent is enough; the deposit is still whole', () => {
  const p = paymentsFrom([ch('Security Deposit', 1200, 1200), ch('Rent Charge', 1200, 99)], 9900);
  assert.deepEqual([p.rent_expected_cents, p.rent_ok, p.deposit_ok], [9900, true, true]);
  assert.equal(paymentsFrom([ch('Security Deposit', 1200, 600), ch('Rent Charge', 1200, 99)], 9900).deposit_ok, false);
  assert.equal(paymentsFrom([ch('Security Deposit', 1200, 1200), ch('Rent Charge', 1200, 98.99)], 9900).rent_ok, false);
});

const paid = paymentsFrom([ch('Security Deposit', 1000, 1000), ch('Rent', 900, 900)], null);
const unpaid = paymentsFrom([ch('Security Deposit', 1000, 0), ch('Rent', 900, 0)], null);
check('each step needs the one before: sent, signed, then paid', () => {
  assert.equal(closingStage('approved', { sent_at: 'x', signed_at: null }, null), 'lease_sent');
  assert.equal(closingStage('approved', { sent_at: 'x', signed_at: 'y' }, paid), 'paid');
  assert.equal(closingStage('approved', { sent_at: 'x', signed_at: null }, paid), 'lease_sent');
  assert.equal(closingStage('lease_signed', { sent_at: null, signed_at: null }, paid), 'paid');
  assert.equal(closingStage('lease_signed', { sent_at: null, signed_at: null }, unpaid), null);
  assert.equal(closingStage('applied', { sent_at: 'x', signed_at: 'y' }, paid), null);
  assert.equal(closingStage('paid', { sent_at: 'x', signed_at: 'y' }, paid), null);
});

check('only a file from the last 60 days counts', () => {
  assert.equal(recentFile('2026-11-01', '2026-12-08'), true);
  assert.equal(recentFile('2026-10-01', '2026-12-08'), false);
});

const letter = (x: Partial<FileReading>): FileReading => ({ kind: 'agency_letter', signed: false, agency: 'The Housing Fund', covers_deposit: true,
  deposit_cents: 100000, covers_rent: true, rent_cents: 90000, summary: '', ...x });
check('a letter for the deposit and the rent settles both', () => {
  assert.deepEqual(letterVerdict(letter({}), unpaid), { ok: true, line: 'The Housing Fund’s letter covers the deposit and the first month’s rent.' });
});
check('a letter for the deposit only needs the rent paid in Rent Manager', () => {
  assert.equal(letterVerdict(letter({ covers_rent: false, rent_cents: null }), unpaid).ok, false);
  assert.match(letterVerdict(letter({ covers_rent: false, rent_cents: null }), unpaid).line, /deposit only\. Collect the first month’s rent \(\$900\.00\)/);
  const rentPaid = paymentsFrom([ch('Security Deposit', 1000, 0), ch('Rent', 900, 900)], null);
  assert.equal(letterVerdict(letter({ covers_rent: false, rent_cents: null }), rentPaid).ok, true);
});
check('a letter for less than the deposit, or no letter, settles nothing', () => {
  assert.match(letterVerdict(letter({ deposit_cents: 50000 }), unpaid).line, /covers \$500\.00 of the \$1,000\.00 deposit/);
  assert.equal(letterVerdict(letter({ covers_deposit: false }), unpaid).ok, false);
  assert.equal(letterVerdict(letter({ kind: 'lease' }), unpaid).ok, false);
});

const offers = [
  { id: 'a', property_id: 'p1', unit_id: null, first_month_cents: 9900, starts_on: null, ends_on: '2027-01-31' },
  { id: 'b', property_id: 'p1', unit_id: 'u2', first_month_cents: 4900, starts_on: '2026-12-01', ends_on: '2026-12-31' },
];
check('a unit’s own offer first, else its property’s, through its end date', () => {
  assert.equal(offerFor(offers, { id: 'u1', property_id: 'p1' }, '2027-01-31')?.id, 'a');
  assert.equal(offerFor(offers, { id: 'u2', property_id: 'p1' }, '2026-12-15')?.id, 'b');
  assert.equal(offerFor(offers, { id: 'u2', property_id: 'p1' }, '2027-01-05')?.id, 'a');
  assert.equal(offerFor(offers, { id: 'u1', property_id: 'p1' }, '2027-02-01'), null);
  assert.equal(offerFor(offers, { id: 'u9', property_id: 'p9' }, '2026-12-15'), null);
  // An offer on a property is on its buildings: a unit filed under building b1 of p1 gets it, and so does a lead whose unit is there.
  const prop = (id: string, parent: string | null) => ({ id, name: id, parent_property_id: parent, rm_location_id: parent ? null : 900, rm_property_id: parent ? null : 1, active: true });
  const covered = withCovers(offers, buildFoundation([prop('p1', null), prop('b1', 'p1'), prop('f1', 'b1')], [], []));
  assert.equal(offerFor(covered, { id: 'u7', property_id: 'b1' }, '2027-01-05')?.id, 'a');
  assert.equal(offerFor(covered, { id: 'u7', property_id: 'f1' }, '2027-01-05')?.id, 'a');
  assert.equal(offerFor(covered, { id: null, property_id: [null, 'b1'] }, '2027-01-05')?.id, 'a');
  // An offer on one building isn't on the property's other buildings.
  const one = withCovers([{ ...offers[0], id: 'z', property_id: 'b1' }], buildFoundation([prop('p1', null), prop('b1', 'p1'), prop('b2', 'p1')], [], []));
  assert.equal(offerFor(one, { id: null, property_id: 'b2' }, '2027-01-05'), null);
  assert.equal(offerWords(offers[0], () => 'Jan 31'), 'First month $99 until Jan 31');
});
check('no prorated rent is its own kind: never the first month the payments step expects (Dec 16 2026)', () => {
  const all = [...offers, { id: 'n', property_id: 'p1', unit_id: null, kind: 'no_proration' as const, first_month_cents: null, move_in_from: '2026-12-28',
    starts_on: null, ends_on: '2026-12-31' }];
  // The money: the first-month offer only, as before.
  assert.equal(offerFor(all, { id: 'u1', property_id: 'p1' }, '2026-12-20')?.id, 'a');
  assert.equal(offerFor(all, { id: 'u1', property_id: 'p1' }, '2026-12-20', 'no_proration')?.id, 'n');
  assert.deepEqual(offersOn(all, { id: 'u2', property_id: 'p1' }, '2026-12-20').map((o) => o.id), ['b', 'n']);
  assert.deepEqual(offersOn(all, { id: 'u1', property_id: 'p1' }, '2027-01-02').map((o) => o.id), ['a'], 'December only');
  const day = (d: string) => ({ '2026-12-28': 'December 28', '2026-12-31': 'December 31' } as any)[d];
  assert.equal(offerWords(all[2], day), 'No prorated rent moving in from December 28, until December 31');
  const t = noProrationTerms(all[2], day);
  assert.match(t, /as early as December 28/);
  assert.match(t, /rest of December/);
  assert.match(t, /security deposit is paid in full together with January’s rent/);
  assert.match(t, /ready to move in/);
});

check('a special is one line with every property and unit it is on (owner, Dec 16 2026)', () => {
  const row = (id: string, special_id: string, property_id: string, property_name: string, unit_name: string | null, ends_on = '2026-12-31') =>
    ({ id, special_id, property_id, property_name, unit_id: unit_name ? `u-${unit_name}` : null, unit_name, kind: 'no_proration' as const,
      first_month_cents: null, move_in_from: '2026-12-28', starts_on: null, ends_on });
  const sp = specialsOf([row('1', 'A', 'p2', 'Sample Court', null), row('2', 'A', 'p1', 'Example Gardens', '2B'), row('3', 'A', 'p1', 'Example Gardens', '10A'),
    row('4', 'B', 'p3', 'Demo Towers', null, '2026-12-20')]);
  assert.deepEqual(sp.map((s) => [s.id, s.rows.length]), [['B', 1], ['A', 3]]);
  assert.deepEqual(sp[1].properties.map((p) => [p.name, p.units]), [['Example Gardens', ['2B', '10A']], ['Sample Court', []]]);
  assert.equal(whereWords(sp[1]), 'units 2B, 10A at Example Gardens; Sample Court');
  assert.equal(whereWords(sp[1], 1), 'units 2B, 10A at Example Gardens; and 1 more');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll leasing closing checks passed.');
