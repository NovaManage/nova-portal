/**
 * Leasing: reserving a unit in Rent Manager, and listing a unit for leasing and brokers (owner, Dec 29 2026).
 * lib/leasing-reserve-core.ts and lib/unit-listing.ts. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { moveInProblem, unitProblem, splitName, reserveRecord, moveInRecord, newProspect, mobileType, saved, releaseRecord, released, rentedElsewhereId,
  phoneTypesSeen, transferRecord, lostRecord, transferNote, rmProspectLink, ssnPairs } from '../lib/leasing-reserve-core.ts';
import { listingProblem, listingKey, specialsChoice, maySpecials } from '../lib/unit-listing.ts';
import { usPhone, goodEmail, checkBroker } from '../lib/leasing-brokers-core.ts';
import { fmtSsn, ssnMasked, unmaskedSsn, updateSsnPath } from '../lib/rm-ssn.ts';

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


/* -------------------------------------------- moving a prospect, and taking a reservation off (owner, Dec 30 2026) */

// An invented prospect as Rent Manager sends it, read with its phones' types and its fields.
const PROSPECT = {
  LocationID: 12, Location: 'Old Location', ProspectID: 501, ProspectDisplayID: 401, PropertyID: 18, FirstName: 'Pat', LastName: 'Sample', Name: 'Pat Sample',
  Comment: 'Prefers a ground floor.', ProspectStatus: 'Prospect', CurrentProspectStageID: 3, LeasingAgentID: 46, ExpectedLeaseTermID: 3,
  ExpectedLeaseStart: '2027-02-01T00:00:00', ReservedUnitID: 77, ReservedMoveIn: '2027-02-01T00:00:00', CreateDate: '2026-12-01T10:00:00',
  Contacts: [{ ContactID: 900, FirstName: 'Pat', LastName: 'Sample', IsPrimary: true, Email: 'pat@example.com', DateOfBirth: '1990-05-01T00:00:00',
    FederalTaxID: 'XXX-XX-0000', Employer: 'Example Co', ParentID: 501, ContactTypeID: -1,
    PhoneNumbers: [{ PhoneNumberID: 1, PhoneNumberTypeID: 3, PhoneNumber: '(555)201-0147', IsPrimary: true, PhoneNumberType: { PhoneNumberTypeID: 3, Name: 'Cell' } },
      { PhoneNumberID: 2, PhoneNumberTypeID: 9, PhoneNumber: '(555)201-0148', PhoneNumberType: { PhoneNumberTypeID: 9, Name: 'Pager' } }],
    Addresses: [{ AddressID: 5, AddressTypeID: 3, Street: '1 Example Way', City: 'Sampletown', State: 'CT', PostalCode: '06000' }] },
    { ContactID: 901, FirstName: 'Sam', LastName: 'Sample', IsPrimary: false, ApplicantType: 'Co-Applicant', Addresses: [{ Street: '', City: '' }] }],
  UserDefinedValues: [{ UserDefinedFieldID: 21, Name: 'score', Value: '720', FieldType: 'Text' }, { UserDefinedFieldID: 20, Name: 'report', FieldType: 'File' },
    { UserDefinedFieldID: 30, Name: 'Only here', Value: 'x', FieldType: 'Text' }],
};

check('taking a reservation off sends the prospect whole with no unit, and only the unit it holds', () => {
  const r = releaseRecord(PROSPECT, { unitId: 77 });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.record.ReservedUnitID, null);
    assert.equal(r.record.ReservedMoveIn, null);
    assert.equal(r.record.LastName, 'Sample', 'the rest of the prospect goes back as it was');
    assert.equal(r.record.CreateDate, undefined, 'Rent Manager’s own fields are not sent');
  }
  assert.equal(releaseRecord(PROSPECT, { unitId: 78 }).ok, false, 'a prospect holding another unit is not touched');
  assert.equal(released({ ReservedUnitID: null }), true);
  assert.equal(released({ ReservedUnitID: -1 }), true);
  assert.equal(released({ ReservedUnitID: 77 }), false);
});
check('the old location’s own “Rented Elsewhere” is the lost reason, found by name', () => {
  assert.equal(rentedElsewhereId([{ ProspectLostReasonID: 1, Name: 'Price', ProspectStatus: 'Lost' }, { ProspectLostReasonID: 3, Name: 'Rented Elsewhere', ProspectStatus: 'Lost', IsActive: true }]), 3);
  assert.equal(rentedElsewhereId([{ ProspectLostReasonID: 8, Name: 'rented  elsewhere' }]), 8);
  assert.equal(rentedElsewhereId([{ ProspectLostReasonID: 3, Name: 'Rented Elsewhere', IsActive: false }]), null, 'an inactive reason is not used');
  assert.equal(rentedElsewhereId([{ ProspectLostReasonID: 1, Name: 'Price' }]), null);
});
check('a location’s phone types are the ones its prospects’ phones carry', () => {
  assert.deepEqual(phoneTypesSeen([PROSPECT, { Contacts: [{ PhoneNumbers: [{ PhoneNumberType: { PhoneNumberTypeID: 3, Name: 'Cell' } }] }] }]),
    [{ PhoneNumberTypeID: 3, Name: 'Cell' }, { PhoneNumberTypeID: 9, Name: 'Pager' }]);
});
check('moving: everything on the prospect goes to the new location, with no ID of the old one (owner, Dec 30 2026)', () => {
  const r = transferRecord(PROSPECT, { propertyId: 4, unitId: 300, moveIn: '2027-02-15', fromLocation: 'Old Location' },
    { toPhoneTypes: [{ PhoneNumberTypeID: 11, Name: 'cell' }], toFields: [{ UserDefinedFieldID: 61, Name: 'Score', FieldType: 'Text' }] });
  assert.ok(r.ok);
  if (!r.ok) return;
  const rec = r.record;
  assert.equal(rec.PropertyID, 4);
  assert.equal(rec.ReservedUnitID, 300);
  assert.equal(rec.ReservedMoveIn, '2027-02-15T00:00:00');
  for (const k of ['ProspectID', 'ProspectDisplayID', 'LocationID', 'LeasingAgentID', 'CurrentProspectStageID', 'ExpectedLeaseTermID', 'ProspectStatus', 'CreateDate']) {
    assert.equal(rec[k], undefined, `${k} is the old location’s`);
  }
  assert.equal(rec.Contacts.length, 2, 'every person on the prospect');
  const [pat, sam] = rec.Contacts;
  assert.equal(pat.ContactID, undefined);
  assert.equal(pat.Email, 'pat@example.com');
  assert.equal(pat.DateOfBirth, '1990-05-01T00:00:00');
  assert.equal(pat.FederalTaxID, undefined, 'the masked SSN is never sent');
  assert.deepEqual(pat.PhoneNumbers, [{ PhoneNumber: '(555)201-0147', Extension: '', PhoneNumberTypeID: 11, IsPrimary: true }], 'a phone type is matched by name');
  assert.equal(sam.ApplicantType, 'Co-Applicant');
  assert.deepEqual(rec.UserDefinedValues, [{ UserDefinedFieldID: 61, Value: '720' }], 'a field is matched by name and kind; a file is not copied');
  assert.match(rec.Comment, /^Prefers a ground floor\.\nMoved from Old Location \(prospect 401\)/);
  assert.match(rec.Comment, /Phone of Pat Sample \(Pager\): \(555\)201-0148/, 'a phone with no matching type is kept in the comment');
  assert.match(rec.Comment, /Address of Pat Sample: 1 Example Way, Sampletown, CT 06000/);
  assert.match(rec.Comment, /Only here: x/, 'a field the new location lacks is kept in the comment');
  assert.ok(!r.left.some((x) => /SSN/.test(x)), 'the SSN is not left to add by hand: it is copied whole after (owner, Dec 30 2026)');
});
check('moving: a prospect with no last name is refused before anything is written', () => {
  const r = transferRecord({ ...PROSPECT, LastName: '', Contacts: [] }, { propertyId: 4, unitId: 300, moveIn: '2027-02-15', fromLocation: 'Old' }, { toPhoneTypes: [], toFields: [] });
  assert.equal(r.ok, false);
});
check('moving: the old prospect is lost, Rented Elsewhere, says where they went, and frees its unit', () => {
  const r = lostRecord(PROSPECT, { reasonId: 3, note: transferNote('New Location', 812, '2026-12-30') });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.record.ProspectStatus, 'Lost');
  assert.equal(r.record.ProspectLostReasonID, 3);
  assert.equal(r.record.Comment, 'Prefers a ground floor.\nRented elsewhere: moved to New Location (prospect 812) from the Nova portal on 2026-12-30.');
  assert.equal(r.record.ReservedUnitID, null);
  assert.equal(r.record.ProspectID, 501, 'the same prospect, sent back whole');
});
check('the prospect’s link in Rent Manager is built like Collections’ tenant link, with its location', () => {
  assert.equal(rmProspectLink('https://rm.example.com/#/prospects/{prospectId}/details', 12, 2863), 'https://rm.example.com/#/prospects/2863/details?novaLoc=12');
  assert.equal(rmProspectLink('https://rm.example.com/p?id={displayId}&loc={locationId}', 3, 5, 9), 'https://rm.example.com/p?id=9&loc=3&novaLoc=3');
  assert.equal(rmProspectLink(null, 12, 2863), null);
  assert.equal(rmProspectLink('http://insecure.example.com/{prospectId}', 12, 2863), null);
});

check('moving: each person’s SSN goes to the same person on the new prospect, by name (owner, Dec 30 2026)', () => {
  const old = [{ ContactID: 10, FirstName: 'Pat', LastName: 'Sample', FederalTaxID: 'XXX-XX-1234' },
    { ContactID: 11, FirstName: 'Sam', LastName: 'Sample', FederalTaxID: '' },
    { ContactID: 12, FirstName: 'Lee', LastName: 'Example', FederalTaxID: 'XXX-XX-9876' }];
  const made = [{ ContactID: 90, FirstName: 'sam', LastName: 'sample' }, { ContactID: 91, FirstName: 'Pat', LastName: 'Sample ' }];
  const r = ssnPairs(old, made);
  assert.deepEqual(r.pairs, [{ from: 10, to: 91, who: 'Pat Sample', last4: '1234' }], 'paired by name, whatever the order; no SSN, no pair');
  assert.deepEqual(r.unmatched, ['Lee Example'], 'a person with an SSN and no match is named');
  assert.equal(updateSsnPath(91), 'Contacts/91/UpdateSSN');
  assert.equal(unmaskedSsn('123456789'), '123-45-6789');
  assert.equal(unmaskedSsn('XXX-XX-6789'), null, 'a masked number is never written as the whole one');
  assert.equal(unmaskedSsn(''), null);
  assert.equal(ssnMasked(fmtSsn('***-**-1234')), true);
});
check('specials per broker: every broker who sees it is saved as all; a broker who doesn’t see it is dropped (owner, Dec 30 2026)', () => {
  assert.deepEqual(specialsChoice('some', ['a', 'b'], ['a', 'b']), { all: true, ids: [] });
  assert.deepEqual(specialsChoice('some', ['a', 'b'], ['b', 'c']), { all: false, ids: ['b'] });
  assert.deepEqual(specialsChoice('all', ['a', 'b', 'c'], ['a']), { all: false, ids: ['a'] });
  assert.deepEqual(specialsChoice('none', ['a'], ['a']), { all: false, ids: [] });
  assert.deepEqual(specialsChoice('some', ['a'], []), { all: false, ids: [] });
  assert.equal(maySpecials({ specials: true, specialsIds: [] }, 'x'), true);
  assert.equal(maySpecials({ specials: false, specialsIds: ['x'] }, 'x'), true);
  assert.equal(maySpecials({ specials: false, specialsIds: ['x'] }, 'y'), false);
  assert.equal(maySpecials({ specials: false, specialsIds: ['x'] }, null), false);
});
check('a broker’s phone and email are checked, and the phone formatted (owner, Dec 30 2026)', () => {
  assert.equal(usPhone('2035550147'), '(203) 555-0147');
  assert.equal(usPhone('+1 (203) 555-0147'), '(203) 555-0147');
  assert.equal(usPhone('203.555.0147'), '(203) 555-0147');
  assert.equal(usPhone('555-0147'), null, 'no area code');
  assert.equal(usPhone('1035550147'), null, 'an area code can’t start with 1');
  assert.equal(usPhone('2030550147'), null, 'an exchange can’t start with 0');
  assert.equal(usPhone('4115550147'), null, 'an N11 code is not an area code');
  assert.equal(usPhone('20355501471'), null, 'eleven digits not starting with 1');
  assert.equal(goodEmail(' Avery@Example.com '), 'avery@example.com');
  for (const bad of ['avery@example', 'avery example@x.com', 'avery@@x.com', 'avery@x..com', 'avery@x.c', '@x.com']) assert.equal(goodEmail(bad), null, bad);
  const ok = checkBroker({ name: '  Avery   Example ', phone: '203 555 0147', email: '' });
  assert.ok(ok.ok && ok.name === 'Avery Example' && ok.phone === '(203) 555-0147' && ok.email === null);
  const badPhone = checkBroker({ name: 'Avery', phone: '12345' });
  assert.ok(!badPhone.ok && badPhone.field === 'phone');
  const badMail = checkBroker({ name: 'Avery', phone: '2035550147', email: 'avery@' });
  assert.ok(!badMail.ok && badMail.field === 'email');
  const noName = checkBroker({ name: ' ', phone: '2035550147' });
  assert.ok(!noName.ok && noName.field === 'name');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll reservation and listing checks passed.');
