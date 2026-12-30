/**
 * Leasing: available units (lib/leasing-units-core.ts): a unit's status from Rent Manager, its asking
 * rent, and which part and building it belongs to. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { unitStatus, currentRentCents, placeUnit, normStreet, daysEmpty, unitRow, unitShape, isAvailable, readUnitType, parseTypeText, readUnitStatus, readTypeAlone, applyTypeChoice, typeLabel, applyReservations, reservationOf, reconcileReservations, type StatusType, type TypeChoice } from '../lib/leasing-units-core.ts';
import { glance, onGlance, sizeOf, type GlanceUnit } from '../lib/leasing-glance-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const TODAY = '2026-12-07';

check('nobody on a unit is vacant; Rent Manager sends an empty object for it', () => {
  assert.equal(unitStatus({}, TODAY).status, 'vacant');
  assert.equal(unitStatus(null, TODAY).status, 'vacant');
});
check('a prospect holding a unit is reserved, from the day they took it', () => {
  const s = unitStatus({ OccupancyType: 'CurrentProspectReservation', ProspectID: 7, StartDate: '2026-11-27T00:00:00' }, TODAY);
  assert.deepEqual([s.status, s.since], ['reserved', '2026-11-27']);
  // The prospect it is held for, so the units page can name them (owner, Dec 16 2026).
  assert.equal(s.prospect, 7);
  const row = unitRow({ UnitID: 5, PropertyID: 18, Name: '5', CurrentOccupancyStatus: { OccupancyType: 'CurrentProspectReservation', ProspectID: 7, StartDate: '2026-11-27T00:00:00' } }, 12, TODAY);
  assert.equal(row.rm_prospect_id, 7);
  assert.equal(unitRow({ UnitID: 6, PropertyID: 18, Name: '6', CurrentOccupancyStatus: {} }, 12, TODAY).rm_prospect_id, null);
});
check('a unit status (an office, a model, down) is off the market', () => {
  assert.equal(unitStatus({ OccupancyType: 'CurrentUnitStatus', UnitStatusID: 47, StartDate: '2022-07-21T00:00:00' }, TODAY).status, 'off');
});
check('a tenant who gave notice is still occupied: only a move-out frees a unit (owner, Dec 29 2026)', () => {
  assert.equal(unitStatus({ OccupancyType: 'CurrentOccupant', NoticeDate: '2026-11-11T00:00:00', ExpectedMoveOutDate: '2027-01-31T00:00:00' }, TODAY).status, 'occupied');
  assert.equal(unitStatus({ OccupancyType: 'CurrentOccupant', NoticeDate: '2026-10-01T00:00:00' }, TODAY).status, 'occupied');
  const row = unitRow({ UnitID: 7, PropertyID: 18, Name: '7', CurrentOccupancyStatus: { OccupancyType: 'CurrentOccupant', NoticeDate: '2026-11-11T00:00:00', ExpectedMoveOutDate: '2027-01-31T00:00:00' } }, 12, TODAY);
  assert.deepEqual([row.status, row.notice_date, row.move_out_date], ['occupied', null, null]);
});
check('only vacant units are offered', () => {
  assert.deepEqual((['vacant', 'notice', 'reserved', 'occupied', 'off'] as const).map(isAvailable), [true, false, false, false, false]);
});
check('a reservation lives on the prospect: a future one makes a vacant unit reserved; a past or lost one changes nothing (owner, Dec 29 2026)', () => {
  const rv = (x: any) => reservationOf({ ProspectID: 1, ReservedUnitID: 10, ReservedMoveIn: '2027-01-15T00:00:00', FirstName: 'Pat', LastName: 'Sample', ...x });
  assert.deepEqual(rv({}), { prospectId: 1, unitId: 10, moveIn: '2027-01-15', name: 'Pat Sample', lost: false });
  assert.equal(rv({ ReservedUnitID: -1 }), null);
  assert.equal(rv({ ReservedUnitID: 0 }), null);
  const row = (id: number, status: any, prospect: number | null = null, since: string | null = null) => ({ rm_unit_id: id, status, status_since: since, rm_prospect_id: prospect });
  const out = applyReservations([
    row(10, 'vacant'),                                 // reserved from Jan 15: Rent Manager shows nothing on it yet
    row(11, 'reserved', 2, '2026-12-01'),              // Rent Manager already shows it held: takes the prospect's move-in
    row(12, 'vacant'),                                 // an old reservation, its day past: an old note
    row(13, 'occupied'),                               // someone moved in; the prospect still names it
    row(14, 'vacant'),                                 // a lost prospect's future reservation
    row(15, 'vacant'),
  ], [rv({}), rv({ ProspectID: 2, ReservedUnitID: 11, ReservedMoveIn: '2026-12-03T00:00:00' }), rv({ ProspectID: 3, ReservedUnitID: 12, ReservedMoveIn: '2026-11-01T00:00:00' }),
    rv({ ProspectID: 4, ReservedUnitID: 13, ReservedMoveIn: '2027-03-01T00:00:00' }), rv({ ProspectID: 5, ReservedUnitID: 14, ProspectStatus: 'Lost' }),
    rv({ ProspectID: 6, ReservedUnitID: 15, ReservedMoveIn: '2027-02-01T00:00:00' }), rv({ ProspectID: 7, ReservedUnitID: 15, ReservedMoveIn: '2027-01-20T00:00:00' })].filter(Boolean) as any, TODAY);
  assert.deepEqual(out.map((r) => [r.rm_unit_id, r.status, r.rm_prospect_id, r.reserved_move_in]), [
    [10, 'reserved', 1, '2027-01-15'], [11, 'reserved', 2, '2026-12-03'], [12, 'vacant', null, null], [13, 'occupied', null, null],
    [14, 'vacant', null, null], [15, 'reserved', 7, '2027-01-20']]);
  assert.equal(out[0].reserved_name, 'Pat Sample');
});

check('a unit held past its move-in shows the prospect’s move-in, not the day Rent Manager first showed it (owner, Dec 30 2026)', () => {
  // A renter who was to move in weeks ago and still holds the unit: Rent Manager shows the unit reserved, the move-in is on the prospect.
  const [r] = applyReservations([{ rm_unit_id: 1338, status: 'reserved' as any, status_since: '2026-12-01', rm_prospect_id: 2863 }],
    [reservationOf({ ProspectID: 2863, ReservedUnitID: 1338, ReservedMoveIn: '2026-10-20T00:00:00', Name: 'Pat Sample' })!], TODAY);
  assert.equal(r.reserved_move_in, '2026-10-20');
});
check('between units reads, a reservation made, moved or taken off in Rent Manager reaches the portal (owner, Dec 30 2026)', () => {
  const rv = (pid: number, unit: number, moveIn: string, x: any = {}) => reservationOf({ ProspectID: pid, ReservedUnitID: unit, ReservedMoveIn: `${moveIn}T00:00:00`, Name: `Renter ${pid}`, ...x })!;
  const row = (id: string, unit: number, status: any, pid: number | null = null, moveIn: string | null = null) =>
    ({ id, rm_unit_id: unit, status, rm_prospect_id: pid, reserved_move_in: moveIn, held_for: pid ? `Renter ${pid}` : null });
  const out = reconcileReservations([
    row('a', 1, 'vacant'),                              // reserved in Rent Manager since the last read
    row('b', 2, 'reserved', 5, '2027-02-01'),           // its reservation was taken off in Rent Manager
    row('c', 3, 'reserved', 6, '2027-02-01'),           // its move-in moved
    row('d', 4, 'reserved', 7, '2027-02-01'),           // the prospect was marked lost
    row('e', 5, 'reserved', 8, '2026-11-01'),           // move-in past: the full read decides (Rent Manager shows it on the unit)
    row('f', 6, 'vacant'),                              // an old reservation, its day past: an old note
    row('g', 7, 'reserved', 9, '2027-03-01'),           // unchanged
  ], [rv(4, 1, '2027-01-20'), rv(6, 3, '2027-02-15'), rv(7, 4, '2027-02-01', { ProspectStatus: 'Lost' }), rv(10, 6, '2026-10-01'), rv(9, 7, '2027-03-01')], TODAY);
  assert.deepEqual(out.map((p) => [p.id, p.status, p.rm_prospect_id, p.reserved_move_in]), [
    ['a', 'reserved', 4, '2027-01-20'], ['b', 'vacant', null, null], ['c', 'reserved', 6, '2027-02-15'], ['d', 'vacant', null, null]]);
});
check('the asking rent is the one whose dates cover today, in cents', () => {
  const rents = [{ Amount: 1050, FromDate: null, ToDate: '2022-06-30T00:00:00' }, { Amount: 1095, FromDate: '2023-03-15T00:00:00', ToDate: '2026-08-31T00:00:00' },
    { Amount: 1187.5, FromDate: '2026-09-01T00:00:00', ToDate: null }];
  assert.equal(currentRentCents(rents, TODAY), 118750);
});
check('with no rent covering today, the latest one that started; none at all is null, not zero', () => {
  assert.equal(currentRentCents([{ Amount: 900, FromDate: '2025-01-01T00:00:00', ToDate: '2025-12-31T00:00:00' }], TODAY), 90000);
  assert.equal(currentRentCents([], TODAY), null);
  assert.equal(currentRentCents(undefined, TODAY), null);
});
check('a rent set to start later is not today’s rent', () => {
  assert.equal(currentRentCents([{ Amount: 1000, FromDate: '2026-01-01T00:00:00', ToDate: null }, { Amount: 1100, FromDate: '2027-01-01T00:00:00', ToDate: null }], TODAY), 100000);
});

check('days empty counts from the last move-out', () => {
  assert.equal(daysEmpty('2026-11-30', TODAY), 7);
  assert.equal(daysEmpty(null, TODAY), null);
});

// An invented property: Rent Manager property 18 at location 12, with two parts under a middle part.
const props = [
  { id: 'top', parent_property_id: null, rm_location_id: 12, rm_property_id: 18 },
  { id: 'mid', parent_property_id: 'top', rm_location_id: null, rm_property_id: null },
  { id: 'east', parent_property_id: 'mid', rm_location_id: null, rm_property_id: null },
  { id: 'west', parent_property_id: 'mid', rm_location_id: null, rm_property_id: null },
  { id: 'other', parent_property_id: null, rm_location_id: 3, rm_property_id: 18 },
];
const buildings = [
  { id: 'b14', property_id: 'east', name: '14 Orchard Street' },
  { id: 'b140', property_id: 'east', name: '140 Orchard Street' },
  { id: 'b7', property_id: 'west', name: '7 Linden Avenue' },
  { id: 'bA', property_id: 'west', name: 'Building A' },
  { id: 'bx', property_id: 'other', name: '7 Linden Avenue' },
];
const u = (name: string, street: string | null, location_id = 12) => ({ location_id, rm_property_id: 18, name, street });

check('a unit goes to the part whose building’s street begins its address', () => {
  assert.deepEqual(placeUnit(u('7-101', '7 Linden Avenue Unit 101'), props, buildings), { property_id: 'west', building_id: 'b7', how: 'address' });
});
check('the longest street wins: 140 is not 14', () => {
  assert.equal(placeUnit(u('140-2', '140 Orchard Street Unit 2'), props, buildings)?.building_id, 'b140');
  assert.equal(placeUnit(u('14-2', '14 Orchard Street Unit 2'), props, buildings)?.building_id, 'b14');
});
check('Street and St, Avenue and Ave, and case are the same street', () => {
  assert.equal(normStreet('7 LINDEN Ave., Unit 3'), '7 linden ave unit 3');
  assert.equal(placeUnit(u('7-3', '7 linden ave unit 3'), props, buildings)?.building_id, 'b7');
});
check('a typo in the address falls back to the one building whose number begins the unit name', () => {
  assert.deepEqual(placeUnit(u('140-6', '140 Orchrad Street Unit 6'), props, buildings), { property_id: 'east', building_id: 'b140', how: 'unit name' });
});
check('with no address match and no single building by number, the unit stays on the Rent Manager property', () => {
  assert.deepEqual(placeUnit(u('Office', ''), props, buildings), { property_id: 'top', building_id: null, how: 'property' });
});
check('locations are separate: the same street at another location is never used', () => {
  assert.equal(placeUnit(u('7-101', '7 Linden Avenue Unit 101', 3), props, buildings)?.property_id, 'other');
  assert.equal(placeUnit({ location_id: 12, rm_property_id: 99, name: '1', street: null }, props, buildings), null);
});
// Owner, Dec 16 2026: a unit sits in its building part (found by the part's street addresses), not in the
// part above it that the old building row names.
const parts: Record<string, string[]> = { 'east-140': ['140 orchard st'], 'west-7': ['7 linden ave'] };
const partFor = (top: string, st: string | null) => {
  if (top !== 'top') return null;
  const k = normStreet(st);
  const hit = Object.entries(parts).flatMap(([id, ss]) => ss.map((x) => ({ id, x }))).filter(({ x }) => k === x || k.startsWith(`${x} `))
    .sort((a, b) => b.x.length - a.x.length)[0];
  return hit?.id ?? top;
};
check('a unit goes to the building part its address is in, with the building it matched', () => {
  assert.deepEqual(placeUnit(u('7-101', '7 Linden Avenue Unit 101'), props, buildings, partFor), { property_id: 'west-7', building_id: 'b7', how: 'address' });
  assert.deepEqual(placeUnit(u('140-6', '140 Orchrad Street Unit 6'), props, buildings, partFor), { property_id: 'east-140', building_id: 'b140', how: 'unit name' },
    'a typo in the address finds the part by the building found by number');
  assert.deepEqual(placeUnit(u('14-2', '14 Orchard Street Unit 2'), props, buildings, partFor), { property_id: 'east', building_id: 'b14', how: 'address' },
    'a building with no part of its own stays where its row says');
  assert.deepEqual(placeUnit(u('Office', ''), props, buildings, partFor), { property_id: 'top', building_id: null, how: 'property' });
  assert.equal(placeUnit(u('7-101', '7 Linden Avenue Unit 101', 3), props, buildings, partFor)?.property_id, 'other', 'never another location');
});
check('a part with a street and no building row still takes its units', () => {
  const pf = (top: string, st: string | null) => { const k = normStreet(st); return top === 'top' && k.startsWith('9 elm st') ? 'elm-9' : top; };
  assert.deepEqual(placeUnit(u('9-1', '9 Elm Street Unit 1'), props, buildings, pf), { property_id: 'elm-9', building_id: null, how: 'address' });
});
check('a building named without a street (Building A) is never matched by address', () => {
  assert.equal(placeUnit(u('A1', 'Building A Unit 1'), props, buildings)?.building_id, null);
});

check('a Rent Manager unit becomes a row: dollars to cents, an empty status is vacant', () => {
  const row = unitRow({ UnitID: 1260, PropertyID: 18, Name: '36-3', Bedrooms: 1, Bathrooms: 1, SquareFootage: 775,
    PrimaryAddress: { Street: '36 Linden Avenue Unit 3' }, UnitType: { Name: '1/1', Comment: 'Heat and hot water included' },
    MarketRent: [{ Amount: 1250, FromDate: '2026-01-01T00:00:00', ToDate: null }], CurrentOccupancyStatus: {} }, 12, TODAY);
  assert.equal(row.rent_cents, 125000);
  assert.equal(row.status, 'vacant');
  assert.equal(row.unit_type_note, 'Heat and hot water included');
  assert.equal(row.street, '36 Linden Avenue Unit 3');
});
check('the unit’s shape reads plainly; a studio says so', () => {
  assert.equal(unitShape({ bedrooms: 2, bathrooms: 1.5, sqft: 1050 }), '2 bd\u00a0· 1.5 ba\u00a0· 1,050 sq ft');
  assert.equal(unitShape({ bedrooms: 0, bathrooms: 1, sqft: null }), 'Studio\u00a0· 1 ba');
});

/* ---- unit types: each location names them its own way (owner, Dec 7 2026) */
const T = (name: string | null, comment: string | null = null, beds: any = 0, baths: any = 0) => ({ name, comment, beds, baths });
const U = (beds: any = null, baths: any = null, name = '1') => ({ name, beds, baths });
const shape = (t: ReturnType<typeof readUnitType>) => [t.kind, t.bedrooms, t.bathrooms, t.den];

check('beds/baths written with a slash: "2/1", "3/1.5", "1/1 CF"', () => {
  assert.deepEqual(shape(readUnitType(T('2/1'), U())), ['residential', 2, 1, false]);
  assert.deepEqual(shape(readUnitType(T('3/1.5'), U())), ['residential', 3, 1.5, false]);
  assert.deepEqual(shape(readUnitType(T('1/1 CF', 'Cold Flat'), U())), ['residential', 1, 1, false]);
});
check('"Bd" with "BR" means bedroom and bathroom; "BR" alone is the bedroom', () => {
  assert.deepEqual(parseTypeText('2Bd/1BR'), { beds: 2, baths: 1, studio: false, den: false });
  assert.deepEqual(parseTypeText('3bd/2br'), { beds: 3, baths: 2, studio: false, den: false });
  assert.deepEqual(parseTypeText('1br w den'), { beds: 1, baths: null, studio: false, den: true });
  assert.deepEqual(shape(readUnitType(T('2br w den', '2 bedroom 1 bathroom with den'), U())), ['residential', 2, 1, true]);
});
check('spelled out, with a half bath in words', () => {
  assert.deepEqual(parseTypeText('1Bed/ 1 bath'), { beds: 1, baths: 1, studio: false, den: false });
  assert.deepEqual(parseTypeText('3 Bedroom 1 and a half Bath'), { beds: 3, baths: 1.5, studio: false, den: false });
});
check('a type named only by a code keeps its size in the comment', () => {
  assert.deepEqual(shape(readUnitType(T('XQ07', '2Bd 1Br'), U())), ['residential', 2, 1, false]);
  assert.deepEqual(shape(readUnitType(T('XQ09', 'Studio'), U())), ['residential', 0, 1, false]);
});
check('the type name’s numbers beat a wrong field: a "1/1" type set to 2 beds is a 1 bedroom', () => {
  assert.deepEqual(shape(readUnitType(T('1/1', '1 Bedroom 1 Bath', 2, 1), U(2, 1))), ['residential', 1, 1, false]);
});
check('"Studio" next to "1Bed/1bath" is a 1 bedroom, not a studio with no bath', () => {
  assert.deepEqual(shape(readUnitType(T('1Bed/ 1 bath', 'Studio', 0, 0), U(0, 0))), ['residential', 1, 1, false]);
});
check('a type that says nothing ("Apartment", "TBD", a street) takes the unit’s own fields', () => {
  assert.deepEqual(shape(readUnitType(T('Apartment'), U(3, 1))), ['residential', 3, 1, false]);
  assert.deepEqual(shape(readUnitType(T('TBD'), U(2, 1))), ['residential', 2, 1, false]);
  assert.deepEqual(shape(readUnitType(T('12 Orchard'), U(1, 1))), ['residential', 1, 1, false]);
});
check('every apartment has a bathroom, a studio too', () => {
  assert.deepEqual(shape(readUnitType(T('Studio'), U(0, 0))), ['residential', 0, 1, false]);
  assert.deepEqual(shape(readUnitType(T('2Bd/BR'), U())), ['residential', 2, 1, false]);
  assert.deepEqual(shape(readUnitType(T('Apartment'), U(2, 0))), ['residential', 2, 1, false]);
});
check('0 beds and 0 baths with no word for it is a blank field, not a studio', () => {
  assert.deepEqual(shape(readUnitType(T('Apartment'), U(0, 0))), ['residential', null, 1, false]);
});
check('half a bedroom is a bedroom and a den', () => {
  assert.deepEqual(shape(readUnitType(T('1.5Bd/1BR'), U())), ['residential', 1, 1, true]);
});
check('stores, offices, garages and storage are not apartments: no bedrooms', () => {
  assert.equal(readUnitType(T('Store'), U()).kind, 'commercial');
  assert.equal(readUnitType(T('Commercial'), U()).kind, 'commercial');
  assert.equal(readUnitType(T('Office'), U()).kind, 'commercial');
  assert.equal(readUnitType(T('Garage'), U()).kind, 'parking');
  assert.equal(readUnitType(T('Apartment'), U(1, 1, 'OFCE')).kind, 'commercial');
  assert.deepEqual(shape(readUnitType(T('Store'), U(0, 1))), ['commercial', null, 1, false]);
  assert.deepEqual(shape(readUnitType(T('Store'), U(0, 0))), ['commercial', null, null, false]);
});
check('a comment that mentions a garage on a sized apartment is still an apartment', () => {
  assert.equal(readUnitType(T('2/1', '2 bed with a garage'), U()).kind, 'residential');
});
check('heat: included when the type says so, not in a cold flat, else unknown', () => {
  assert.equal(readUnitType(T('1/1', 'Heat and hot water included'), U()).heat, true);
  assert.equal(readUnitType(T('2/1 CF', 'Cold Flat'), U()).heat, false);
  assert.equal(readUnitType(T('2/1'), U()).heat, null);
});
check('the shape of a store says so, with no bedrooms', () => {
  assert.equal(unitShape({ kind: 'commercial', bedrooms: null, bathrooms: 1, sqft: 900 }), 'Store or office · 1 ba · 900 sq ft');
  assert.equal(unitShape({ bedrooms: 2, bathrooms: 1, sqft: null, den: true }), '2 bd + den · 1 ba');
});

check('a number written as a word: "1Bed/a Bath" is a 1 bedroom, never a studio', () => {
  assert.deepEqual(shape(readUnitType(T('1Bed/a Bath'), U())), ['residential', 1, 1, false]);
  assert.deepEqual(parseTypeText('2 Bed / One Bath'), { beds: 2, baths: 1, studio: false, den: false });
  assert.deepEqual(parseTypeText('Two Bedrooms Two Baths'), { beds: 2, baths: 2, studio: false, den: false });
});

/* ---- every unit type Rent Manager has today (Dec 7 2026), by name and note only: what each one reads as */
check('every Rent Manager type today reads as its portal type', () => {
  const L = (t: ReturnType<typeof readTypeAlone>) => typeLabel({ ...t });
  const cases: [string, string, number, number, string][] = [
    ['2/1', '2 Bedrooms 1 Bathroom', 2, 1, '2 bd · 1 ba'], ['3/1.5', '3 Bedrooms 1 and a half Bath', 3, 1.5, '3 bd · 1.5 ba'],
    ['0/1', 'Studio', 0, 1, 'Studio · 1 ba'], ['1/1', '1 Bedroom 1 Bath', 1, 1, '1 bd · 1 ba'], ['Store', 'Store', 0, 0, 'Store or office'],
    ['4/2', '4 Bedroom 2 Bath', 4, 2, '4 bd · 2 ba'], ['1/1 CF', '1 Bedroom 1 Bathroom Cold Flat', 1, 1, '1 bd · 1 ba'],
    ['5/2', '5 Bedroom 2 Bath', 5, 2, '5 bd · 2 ba'], ['Apartment', '', 0, 0, 'Each unit’s own size'],
    ['3/1.5', '3 Bedrooms 1.5 Bathrooms Heat and hot water includ', 3, 1.5, '3 bd · 1.5 ba'],
    ['1/1', '1 Bedroom 1 Bath', 2, 1, '1 bd · 1 ba'],   // the type's fields say 2 beds; its name says 1
    ['2/1.5', '2 Bedroom 1.5 Bathroom', 2, 1.5, '2 bd · 1.5 ba'], ['3/2', '3 Bedroom 2 Bathroom', 3, 2, '3 bd · 2 ba'],
    ['Office', 'Office', 0, 0, 'Store or office'], ['TBD', 'To be Decided', 0, 0, 'Each unit’s own size'],
    ['12 Orchard', 'All 1B 1B except for one 2B 1B', 0, 0, 'Each unit’s own size'],
    ['4/1', '4 Bedrooms 1 Bathroom', 4, 1, '4 bd · 1 ba'], ['2/1', '', 0, 0, '2 bd · 1 ba'], ['0/1', '', 0, 0, 'Studio · 1 ba'],
    ['Studio', 'Studio', 0, 0, 'Studio · 1 ba'], ['2Bd/1BR', '2Bd/1BR', 2, 1, '2 bd · 1 ba'], ['3Bd/1BR', '3 Bedroom / 1 Bathroom', 3, 1, '3 bd · 1 ba'],
    ['1Bed/ 1 bath', '1Bed/ 1 bath', 1, 1, '1 bd · 1 ba'], ['2Bd/BR', '2Bd/BR', 0, 0, '2 bd · 1 ba'], ['4Bd/1BR', '4Bd/1BR', 0, 0, '4 bd · 1 ba'],
    ['4Bd/2BR', '4Bd/2BR', 0, 0, '4 bd · 2 ba'], ['2Bd/2BR', '2Bd/2BR', 2, 2, '2 bd · 2 ba'], ['Commercial', 'Commercial', 0, 0, 'Store or office'],
    ['Garage', 'Garage', 0, 0, 'Garage or parking'], ['1.5Bd/1BR', '', 0, 0, '1 bd + den · 1 ba'], ['3bd/2br', '', 0, 0, '3 bd · 2 ba'],
    ['1br w den', '1 bedroom 1 bathroom with den', 1, 1, '1 bd + den · 1 ba'], ['2br w den', '2 bedroom 1 bathroom with den', 2, 1, '2 bd + den · 1 ba'],
    ['XQ01', '2Bd 1Br', 2, 1, '2 bd · 1 ba'], ['XQ02', '1bd W den', 1, 1, '1 bd + den · 1 ba'], ['XQ03', '1Bd 1br', 1, 1, '1 bd · 1 ba'],
    ['XQ14', '2Bd w den', 2, 1, '2 bd + den · 1 ba'], ['XQ15', 'Studio', 0, 1, 'Studio · 1 ba'],
  ];
  for (const [name, comment, beds, baths, want] of cases) {
    assert.equal(L(readTypeAlone({ name, comment, beds, baths })).replace(/\u00a0/g, ' '), want, `${name} / ${comment}`);
  }
});

check('the team’s choice for a type wins, and "each unit’s own" uses the unit’s fields', () => {
  const t = readUnitType(T('0/1', 'Studio'), U(1, 1));
  const c = (x: Partial<TypeChoice>): TypeChoice => ({ kind: 'residential', bedrooms: 1, bathrooms: 1, den: false, unitsOwn: false, ...x });
  assert.deepEqual(shape(applyTypeChoice(t, c({}), U(1, 1))), ['residential', 1, 1, false]);
  assert.deepEqual(shape(applyTypeChoice(t, c({ unitsOwn: true }), U(2, 1))), ['residential', 2, 1, false]);
  assert.deepEqual(shape(applyTypeChoice(t, c({ kind: 'storage', bathrooms: null }), U(1, 1))), ['storage', null, null, false]);
  assert.deepEqual(shape(applyTypeChoice(t, null, U(1, 1))), ['residential', 0, 1, false]);
  const r = unitRow({ UnitID: 1, PropertyID: 18, Name: '1', UnitType: { UnitTypeID: 9, Name: '0/1', Comment: 'Studio' }, Bedrooms: 1, Bathrooms: 1 }, 12, TODAY,
    new Map(), new Map([[9, c({ bedrooms: 2, den: true })]]));
  assert.deepEqual([r.rm_unit_type_id, r.bedrooms, r.den], [9, 2, true]);
});

/* ---- unit statuses: being made ready is vacant; the rest are off the market, with the reason */
const TYPES = new Map<number, StatusType>([
  [2, { id: 2, name: 'Make Ready', description: 'Make Ready', isVacant: true }],
  [3, { id: 3, name: 'Down', description: 'Down', isVacant: false }],
  [7, { id: 7, name: 'Unrentable', description: 'Unrentable/Undeveloped', isVacant: false }],
]);
const OCC = (id: number) => ({ OccupancyType: 'CurrentUnitStatus', UnitStatusID: id, StartDate: '2026-11-01T00:00:00' });
check('a unit status Rent Manager marks vacant (Make Ready) is a vacant unit being made ready', () => {
  const r = unitRow({ UnitID: 1, PropertyID: 18, Name: '1', CurrentOccupancyStatus: OCC(40), UnitStatuses: [{ UnitStatusID: 40, UnitStatusTypeID: 2, ToDate: '2026-12-15T00:00:00' }] }, 12, TODAY, TYPES);
  assert.deepEqual([r.status, r.rm_status, r.rm_status_until], ['vacant', 'Make Ready', '2026-12-15']);
});
check('any other unit status is off the market, with its reason and the office’s comment', () => {
  const r = unitRow({ UnitID: 1, PropertyID: 18, Name: '1', CurrentOccupancyStatus: OCC(41), UnitStatuses: [{ UnitStatusID: 41, UnitStatusTypeID: 7, Comment: 'Building sold' }] }, 12, TODAY, TYPES);
  assert.deepEqual([r.status, r.rm_status, r.rm_status_note], ['off', 'Unrentable/Undeveloped', 'Building sold']);
});
check('a status type the location doesn’t list leaves it off the market with no reason', () => {
  assert.deepEqual(readUnitStatus(OCC(9), [{ UnitStatusID: 9, UnitStatusTypeID: 99 }], TYPES), { ready: false, reason: null, note: null, until: null });
  assert.equal(readUnitStatus({ OccupancyType: 'CurrentOccupant' }, [], TYPES), null);
});

check('at a glance: offered apartments open or held, by city and property, a column per size (owner, Dec 15 and 16 2026)', () => {
  const u = (x: Partial<GlanceUnit> & { id: string }): GlanceUnit => ({ name: x.id, property_id: 'p1', property_name: 'Sample Court', city: 'Hartford',
    kind: 'residential', bedrooms: 1, rent_cents: 115000, status: 'vacant', move_out_date: null, offer: true, ...x });
  const units = [
    u({ id: '101', rent_cents: 120000 }), u({ id: '102', rent_cents: 110000 }), u({ id: '103', status: 'reserved', rent_cents: 99000 }),
    u({ id: '104', status: 'vacant', bedrooms: 2, rent_cents: 135000 }),
    u({ id: '105', status: 'occupied' }), u({ id: '106', offer: false }), u({ id: '107', kind: 'commercial' }),
    u({ id: 'A1', property_id: 'p2', property_name: 'Example Gardens', city: 'New Britain', bedrooms: 0, rent_cents: 99500 }),
    u({ id: 'B1', property_id: 'p3', property_name: 'Demo Towers', city: null, bedrooms: 5, rent_cents: 175000 }),
    u({ id: 'C1', property_id: 'p4', property_name: 'Loose Lot', bedrooms: null, rent_cents: null }),
  ];
  assert.deepEqual(units.filter(onGlance).map((x) => x.id), ['101', '102', '103', '104', 'A1', 'B1', 'C1']);
  assert.equal(sizeOf(5), '4+');
  const g = glance(units);
  // Sizes: count every unit shown, rents from the open ones only (a held unit is not on offer).
  const one = g.sizes.find((s) => s.key === '1')!;
  assert.deepEqual([one.count, one.ready, one.min, one.max], [3, 2, 110000, 120000]);
  assert.deepEqual(g.sizes.map((s) => s.key), ['0', '1', '2', '4+', '?']);
  // Rows: each town (no town last) with its summary, then its location, then its properties by name, each with its
  // summary and units (owner, Dec 16 2026: "the town to be the main kind of header, and the properties to be listed
  // under it with their units").
  assert.deepEqual(g.rows.map((r) => `${r.level}:${r.property_name ?? (r.level === 'location' ? r.location : r.city)}`),
    ['town:Hartford', 'location:Location not known', 'property:Loose Lot', 'property:Sample Court', 'town:New Britain', 'location:Location not known',
      'property:Example Gardens', 'town:Town not known', 'location:Location not known', 'property:Demo Towers']);
  const hartford = g.rows[0];
  assert.equal(hartford.count, 5);
  assert.equal(hartford.open, 4);
  assert.deepEqual(hartford.sums['1'], { open: 2, held: 1, min: 110000, max: 120000 });
  assert.deepEqual(hartford.cells, {}, 'a town row shows its summary only');
  // A property's units: available first, cheapest first, the held one last; its own summary.
  const court = g.rows[3];
  assert.deepEqual(court.cells['1']!.map((x) => x.id), ['102', '101', '103']);
  assert.deepEqual(court.cells['2']!.map((x) => x.id), ['104']);
  assert.deepEqual(court.sums['2'], { open: 1, held: 0, min: 135000, max: 135000 });
  assert.equal(court.sums['0'], undefined, 'no studio there: the page says None available');
});
check('at a glance: a town once, its Rent Manager locations under it, each with its own properties (owner, Dec 16 2026)', () => {
  const u = (x: Partial<GlanceUnit> & { id: string }): GlanceUnit => ({ name: x.id, property_id: 'p1', property_name: 'Sample Court', city: 'Hartford',
    kind: 'residential', bedrooms: 1, rent_cents: 115000, status: 'vacant', move_out_date: null, offer: true, location: 'North Example', ...x });
  const g = glance([u({ id: '1' }), u({ id: '2', property_id: 'p2', location: 'Alpha Sample' }), u({ id: '3', city: 'Bristol' }), u({ id: '4', location: null })]);
  assert.deepEqual(g.rows.map((r) => `${r.level}:${r.level === 'town' ? r.city : r.level === 'location' ? r.location : r.property_name}`),
    ['town:Bristol', 'location:North Example', 'property:Sample Court', 'town:Hartford', 'location:Alpha Sample', 'property:Sample Court',
      'location:North Example', 'property:Sample Court', 'location:Location not known', 'property:Sample Court']);
  assert.equal(g.rows[3].count, 3, 'the town counts every location in it');
  assert.deepEqual(g.rows[4].sums, {}, 'a location line is a heading, the summaries are on the town and the properties');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
