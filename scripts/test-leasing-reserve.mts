/**
 * Leasing: reserving a unit in Rent Manager, and listing a unit for leasing and brokers (owner, Dec 29 2026).
 * lib/leasing-reserve-core.ts and lib/unit-listing.ts. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { moveInProblem, unitProblem, splitName, reserveRecord, moveInRecord, newProspect, mobileType, saved } from '../lib/leasing-reserve-core.ts';
import { listingProblem, listingKey } from '../lib/unit-listing.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const TODAY = '2026-12-29';

check('a move-in date is a real day, no more than a month back or two years ahead (a typo never reaches Rent Manager)', () => {
  assert.equal(moveInProblem('2027-01-15', TODAY), null);
  assert.equal(moveInProblem('2026-12-10', TODAY), null);
  assert.match(moveInProblem('', TODAY)!, /Give the move-in/);
  assert.match(moveInProblem('2027-02-30', TODAY)!, /Give the move-in/);
  assert.match(moveInProblem('2026-10-01', TODAY)!, /month ago/);
  assert.match(moveInProblem('2062-01-15', TODAY)!, /two years/);
});
check('only a vacant unit can be reserved', () => {
  assert.equal(unitProblem({ status: 'vacant' }), null);
  assert.match(unitProblem({ status: 'reserved' })!, /already reserved/);
  assert.match(unitProblem({ status: 'occupied' })!, /lives/);
  assert.match(unitProblem({ status: 'notice' })!, /lives/);
  assert.match(unitProblem({ status: 'off' })!, /off the market/);
  assert.match(unitProblem({ status: 'vacant', gone_at: '2026-12-01' })!, /isn’t in Rent Manager/);
  assert.match(unitProblem(null)!, /isn’t in Rent Manager/);
});
check('a name splits as Rent Manager keeps it: the first word, then the rest as the last name', () => {
  assert.deepEqual(splitName('Pat Q. Sample'), { first: 'Pat', last: 'Q. Sample' });
  assert.deepEqual(splitName('  Sample  '), { first: '', last: 'Sample' });
  assert.deepEqual(splitName(null), { first: '', last: '' });
});
check('the prospect is sent back whole with the reservation; what Rent Manager fills itself is left out', () => {
  const read = { ProspectID: 41, FirstName: 'Pat', LastName: 'Sample', PropertyID: 3, ReservedUnitID: -1, MoveInDate: '0001-01-01T00:00:00',
    ProspectStatus: 'Active', LocationID: 12, CreateDate: '2026-12-01T10:00:00', UpdateUserID: 7, Contacts: [{ ContactID: 9 }] };
  const r = reserveRecord(read, { unitId: 55, propertyId: 18, moveIn: '2027-01-15' });
  assert.equal(r.ok, true);
  const rec = (r as any).record;
  assert.equal(rec.ReservedUnitID, 55);
  assert.equal(rec.ReservedMoveIn, '2027-01-15T00:00:00');
  assert.equal(rec.PropertyID, 18, 'the prospect moves to the unit’s property');
  assert.equal(rec.MoveInDate, '2027-01-15T00:00:00', 'an empty desired move-in takes the reservation’s');
  assert.deepEqual(rec.Contacts, [{ ContactID: 9 }]);
  for (const k of ['LocationID', 'CreateDate', 'UpdateUserID']) assert.ok(!(k in rec), `${k} is left out`);
  // Their own desired move-in stays when they have one.
  assert.equal((reserveRecord({ ...read, MoveInDate: '2027-02-01T00:00:00' }, { unitId: 55, propertyId: 18, moveIn: '2027-01-15' }) as any).record.MoveInDate, '2027-02-01T00:00:00');
});
check('a prospect already holding another unit is refused, not moved; a lost one’s old hold doesn’t count', () => {
  const r = reserveRecord({ ProspectID: 41, ReservedUnitID: 77, ProspectStatus: 'Active' }, { unitId: 55, propertyId: 18, moveIn: '2027-01-15' });
  assert.equal(r.ok, false);
  assert.equal(reserveRecord({ ProspectID: 41, ReservedUnitID: 77, ProspectStatus: 'Lost' }, { unitId: 55, propertyId: 18, moveIn: '2027-01-15' }).ok, true);
  assert.equal(reserveRecord({ ProspectID: 41, ReservedUnitID: 55 }, { unitId: 55, propertyId: 18, moveIn: '2027-01-15' }).ok, true);
  assert.equal(reserveRecord({}, { unitId: 55, propertyId: 18, moveIn: '2027-01-15' }).ok, false);
});
check('changing the move-in: only on the prospect still holding the unit; its own date follows when it was the same', () => {
  const read = { ProspectID: 41, ReservedUnitID: 55, ReservedMoveIn: '2027-01-15T00:00:00', MoveInDate: '2027-01-15T00:00:00', UpdateDate: 'x' };
  const r = moveInRecord(read, { unitId: 55, moveIn: '2027-01-20' }) as any;
  assert.equal(r.ok, true);
  assert.equal(r.record.ReservedMoveIn, '2027-01-20T00:00:00');
  assert.equal(r.record.MoveInDate, '2027-01-20T00:00:00');
  assert.ok(!('UpdateDate' in r.record));
  assert.equal((moveInRecord({ ...read, MoveInDate: '2027-03-01T00:00:00' }, { unitId: 55, moveIn: '2027-01-20' }) as any).record.MoveInDate, '2027-03-01T00:00:00');
  assert.equal(moveInRecord({ ...read, ReservedUnitID: 60 }, { unitId: 55, moveIn: '2027-01-20' }).ok, false);
});
check('a new prospect: the name, the unit’s property, the reservation, and the lead’s email and mobile in the location’s own type', () => {
  const p = newProspect({ first: 'Pat', last: 'Sample', propertyId: 18, unitId: 55, moveIn: '2027-01-15', email: 'pat@example.com', phone: '+1 (860) 555-0142', phoneTypeId: 4 });
  assert.deepEqual(p, { FirstName: 'Pat', LastName: 'Sample', PropertyID: 18, ReservedUnitID: 55, ReservedMoveIn: '2027-01-15T00:00:00', MoveInDate: '2027-01-15T00:00:00',
    Contacts: [{ FirstName: 'Pat', LastName: 'Sample', IsPrimary: true, Email: 'pat@example.com', PhoneNumbers: [{ PhoneNumber: '(860)555-0142', PhoneNumberTypeID: 4, IsPrimary: true }] }] });
  // No mobile type in the location: no phone rather than a type from another location.
  assert.equal(newProspect({ first: 'Pat', last: 'Sample', propertyId: 18, unitId: 55, moveIn: '2027-01-15', phone: '8605550142', phoneTypeId: null }).Contacts[0].PhoneNumbers, undefined);
  assert.equal(mobileType([{ PhoneNumberTypeID: 1, Name: 'Home' }, { PhoneNumberTypeID: 3, Name: 'Cell Phone' }]), 3);
  assert.equal(mobileType([{ PhoneNumberTypeID: 1, Name: 'Home' }]), null);
});
check('Rent Manager holds it only when the prospect read back has the unit and the day', () => {
  assert.equal(saved({ ReservedUnitID: 55, ReservedMoveIn: '2027-01-15T00:00:00' }, { unitId: 55, moveIn: '2027-01-15' }), true);
  assert.equal(saved({ ReservedUnitID: 55, ReservedMoveIn: '2027-01-16T00:00:00' }, { unitId: 55, moveIn: '2027-01-15' }), false);
  assert.equal(saved(null, { unitId: 55, moveIn: '2027-01-15' }), false);
});
check('listing for brokers: none, every one, or chosen brokers, and at least one when chosen', () => {
  assert.equal(listingProblem({ share: 'none', brokerIds: [] }), null);
  assert.equal(listingProblem({ share: 'all', brokerIds: [] }), null);
  assert.match(listingProblem({ share: 'some', brokerIds: [] })!, /at least one/);
  assert.equal(listingProblem({ share: 'some', brokerIds: ['b1'] }), null);
  assert.match(listingProblem({ share: 'everyone', brokerIds: [] })!, /Choose which/);
  assert.equal(listingKey(12, 55), '12:55');
  assert.equal(listingKey(null, 55), '', 'a unit not matched to Rent Manager has no listing');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll reservation and listing checks passed.');
