/**
 * Leasing: where buildings are (lib/leasing-places-core.ts) and the automatic reply's rules
 * (lib/leasing-autoreply-core.ts), on invented streets, units and renters.
 * Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import {
  buildingStreet, censusUrl, locateDue, mapLink, milesBetween, oneLine, placeKey, propertyAddress, readCensus, readLatLng, zip5,
} from '../lib/leasing-places-core.ts';
import {
  alternatives, amountsIn, askedPlace, askedStatus, autoReplyDue, availableWords, bedroomsAsked, checkDraft, factAmounts, fairHousingFlags, forAPerson,
  listingAddress, phoneWords, pickSlots, signatureText, signed, slotWords, unitFact, type Place, type Unit,
} from '../lib/leasing-autoreply-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* ------------------------------------------------------------------ places */

check('a unit’s street without its apartment is its building', () => {
  assert.equal(buildingStreet('15 Example Street Unit 1 EL'), '15 Example Street');
  assert.equal(buildingStreet('22 Sample Ave, Apt. 3B'), '22 Sample Ave');
  assert.equal(buildingStreet('7 Testing Rd #4'), '7 Testing Rd');
  assert.equal(buildingStreet('7 Testing Rd # 4B'), '7 Testing Rd');
  assert.equal(buildingStreet('9 Model Pl 3rd Floor'), '9 Model Pl');
  assert.equal(buildingStreet('9 Model Pl Fl 2'), '9 Model Pl');
  assert.equal(buildingStreet('9 Model Pl Basement'), '9 Model Pl');
  assert.equal(buildingStreet('100 Placeholder Blvd Suite 12'), '100 Placeholder Blvd');
  assert.equal(buildingStreet('2-8 Example Street'), '2-8 Example Street');
  assert.equal(buildingStreet('  '), null);
  assert.equal(buildingStreet(null), null);
});
check('one place per address in a location: Street and St are the same, the location is not', () => {
  assert.equal(placeKey(17, '15 Example Street', 'Hartford', '06106-1234'), placeKey(17, '15 example st.', 'HARTFORD', '06106'));
  assert.notEqual(placeKey(17, '15 Example St', 'Hartford', '06106'), placeKey(3, '15 Example St', 'Hartford', '06106'));
  assert.notEqual(placeKey(17, '15 Example St', 'Hartford', '06106'), placeKey(17, '15 Example St', 'Springfield', '01103'));
  assert.equal(zip5('06106-1234'), '06106');
  assert.equal(zip5(''), null);
});
check('a property’s address is its own primary address, never the billing (office) one', () => {
  const list = [
    { Street: '1 Office Plaza, Suite 1', City: 'Elsewhere', State: 'NY', PostalCode: '10001', IsPrimary: false, IsBilling: true },
    { Street: '15 Example Street', City: 'Hartford', State: 'CT', PostalCode: '06106', IsPrimary: true, IsBilling: false },
  ];
  assert.deepEqual(propertyAddress(list), { street: '15 Example Street', city: 'Hartford', state: 'CT', zip: '06106' });
  assert.equal(propertyAddress([list[0]]), null);
  assert.equal(propertyAddress([]), null);
  assert.equal(oneLine({ street: '15 Example Street', city: 'Hartford', state: 'CT', zip: '06106-1' }), '15 Example Street, Hartford, CT 06106');
});
check('the geocoder is asked for the address only, and its answer is read x = longitude, y = latitude', () => {
  const u = new URL(censusUrl('15 Example Street, Hartford, CT 06106'));
  assert.equal(u.host, 'geocoding.geo.census.gov');
  assert.equal(u.searchParams.get('address'), '15 Example Street, Hartford, CT 06106');
  assert.deepEqual(readCensus({ result: { addressMatches: [{ matchedAddress: '15 EXAMPLE ST, HARTFORD, CT, 06106', coordinates: { x: -72.6851234, y: 41.7637111 } }] } }),
    { lat: 41.763711, lng: -72.685123, matched: '15 EXAMPLE ST, HARTFORD, CT, 06106' });
  assert.equal(readCensus({ result: { addressMatches: [] } }), null);
  assert.equal(readCensus(null), null);
});
check('a place is located at most three times, and never once placed by hand', () => {
  assert.equal(locateDue({ lat: null, located_by: null, locate_tries: 0 }), true);
  assert.equal(locateDue({ lat: null, located_by: 'census', locate_tries: 3 }), false);
  assert.equal(locateDue({ lat: null, located_by: 'person', locate_tries: 0 }), false);
  assert.equal(locateDue({ lat: 41.7, located_by: 'census', locate_tries: 1 }), false);
});
check('a position typed by hand, and distances', () => {
  assert.deepEqual(readLatLng('41.7637, -72.6851'), { lat: 41.7637, lng: -72.6851 });
  assert.deepEqual(readLatLng('41.7637 -72.6851'), { lat: 41.7637, lng: -72.6851 });
  assert.equal(readLatLng('north of the park'), null);
  assert.equal(readLatLng('95, 10'), null);
  // About 69 miles a degree of latitude.
  assert.ok(Math.abs(milesBetween({ lat: 41, lng: -72 }, { lat: 42, lng: -72 }) - 69.1) < 0.2);
  assert.equal(milesBetween({ lat: 41, lng: -72 }, { lat: 41, lng: -72 }), 0);
  assert.match(mapLink({ lat: 41.5, lng: -72.5, street: 'x', city: null, state: null, zip: null }), /query=41\.5%2C-72\.5$/);
});

/* ------------------------------------------------------------------ who is answered */

const SETTINGS = { autoreply_draft: true, autoreply_send: false, autoreply_since: '2026-12-10T12:00:00Z', autoreply_sources: ['zillow', 'website', 'email'] };
const NOW = new Date('2026-12-10T15:00:00Z');
const LEAD = { source: 'zillow', stage: 'new', email: 'renter@example.com', received_at: '2026-12-10T14:55:00Z', first_contact_at: null };
check('a new, unanswered Zillow, website or email lead with an email is due a draft', () => {
  assert.deepEqual(autoReplyDue(LEAD, SETTINGS, NOW, false), { due: true });
  assert.deepEqual(autoReplyDue({ ...LEAD, source: 'website' }, SETTINGS, NOW, false), { due: true });
});
check('off, already drafted, answered, no email, another source, before the switch or over a day old: no draft', () => {
  assert.equal(autoReplyDue(LEAD, { ...SETTINGS, autoreply_draft: false }, NOW, false).due, false);
  assert.equal(autoReplyDue(LEAD, SETTINGS, NOW, true).due, false);
  assert.equal(autoReplyDue({ ...LEAD, stage: 'contacted' }, SETTINGS, NOW, false).due, false);
  assert.equal(autoReplyDue({ ...LEAD, first_contact_at: '2026-12-10T14:58:00Z' }, SETTINGS, NOW, false).due, false);
  assert.equal(autoReplyDue({ ...LEAD, email: null }, SETTINGS, NOW, false).due, false);
  assert.equal(autoReplyDue({ ...LEAD, source: 'calendar' }, SETTINGS, NOW, false).due, false);
  assert.equal(autoReplyDue({ ...LEAD, received_at: '2026-12-10T11:00:00Z' }, SETTINGS, NOW, false).due, false);
  assert.equal(autoReplyDue({ ...LEAD, received_at: '2026-12-08T14:00:00Z' }, { ...SETTINGS, autoreply_since: null }, NOW, false).due, false);
  const r = autoReplyDue(LEAD, SETTINGS, NOW, true);
  assert.ok(r.due === false && /already/.test(r.why));
});

/* ------------------------------------------------------------------ what they asked */

check('the listing’s address is read from Zillow’s inquiry and from a listing name', () => {
  const email = 'Zillow Rentals inquiry New contact Jordan Sample says: “Is it available?” Your listing FOR RENT $995+ Studio to 2 bedrooms, 1 bathroom 36 Example St, Hartford, CT See all listing details';
  assert.deepEqual(listingAddress(email), { street: '36 Example St', unit: null, city: 'Hartford', state: 'CT' });
  assert.deepEqual(listingAddress('101 Sample St #5, Hartford, CT, 06112'), { street: '101 Sample St', unit: '5', city: 'Hartford', state: 'CT' });
  assert.deepEqual(listingAddress('Your listing FOR RENT $1,250 2 bedrooms, 1 bathroom 2-8 Testing Street Apt 3B, New Britain, CT'),
    { street: '2-8 Testing Street', unit: '3B', city: 'New Britain', state: 'CT' });
  assert.equal(listingAddress('Example Place Apartments'), null);
  assert.equal(listingAddress(null), null);
});
check('bedrooms asked for: Zillow’s details first, then their words', () => {
  assert.equal(bedroomsAsked({ Bedrooms: '2' }, 'a studio please'), 2);
  assert.equal(bedroomsAsked(null, 'Looking for a 3 bedroom'), 3);
  assert.equal(bedroomsAsked(null, 'two-bedroom apartment?'), 2);
  assert.equal(bedroomsAsked(null, 'do you have a 1br'), 1);
  assert.equal(bedroomsAsked(null, 'any studio available'), 0);
  assert.equal(bedroomsAsked(null, 'Is this available?'), null);
});

/* ------------------------------------------------------------------ units and alternatives */

const P = (id: string, street: string, city: string, lat: number | null, lng: number | null): Place =>
  ({ id, street, city, state: 'CT', zip: '06100', lat, lng, neighbourhood: null });
const places: Place[] = [
  P('pA', '36 Example St', 'Hartford', 41.7700, -72.6800),
  P('pB', '12 Sample Ave', 'Hartford', 41.7750, -72.6850),   // about a third of a mile from A
  P('pC', '9 Model Pl', 'Hartford', 41.7300, -72.7300),      // about 3.8 miles from A
  P('pD', '5 Testing Rd', 'New Britain', 41.6600, -72.7800), // another city
];
const U = (id: string, place: string, beds: number, rent: number | null, x: Partial<Unit> = {}): Unit => ({
  id, name: id, property_id: place === 'pD' ? 'propD' : 'propA', place_id: place, kind: 'residential', bedrooms: beds, bathrooms: 1, den: false,
  rent_cents: rent, status: 'vacant', move_out_date: null, offer: true, first_month_cents: null, ...x });
const units: Unit[] = [
  U('A-1', 'pA', 2, 125000, { status: 'occupied' }),
  U('A-2', 'pA', 2, 130000),
  U('A-3', 'pA', 1, 99500),
  U('B-1', 'pB', 2, 120000),
  U('B-2', 'pB', 2, 200000),                       // too dear
  U('C-1', 'pC', 2, 125000, { status: 'notice', move_out_date: '2026-12-31' }),
  U('D-1', 'pD', 2, 110000),
  U('A-9', 'pA', 2, 125000, { offer: false }),     // the team doesn't offer it
  U('S-1', 'pB', 0, 90000, { kind: 'commercial' }),
];
const TODAY = '2026-12-10';

check('the unit they asked about is found by street, city and unit; never in another city', () => {
  const a = askedPlace({ street: '36 Example Street', unit: '1', city: 'Hartford', state: 'CT' }, places, [...units, U('pA-1x', 'pA', 2, 1, { name: '36-1' })], null);
  assert.equal(a.place?.id, 'pA');
  assert.equal(a.unit?.id, 'A-1');
  const b = askedPlace({ street: '36 Example St', unit: null, city: 'Springfield', state: 'MA' }, places, units, 'propX');
  assert.equal(b.place, null);
  assert.equal(b.property_id, 'propX');
  const c = askedPlace({ street: '36 Example St', unit: '1', city: 'Hartford', state: 'CT' }, places, [U('u', 'pA', 2, 1, { name: '36-1' })], null);
  assert.equal(c.unit?.id, 'u', 'a unit named "36-1" is unit 1 of the building');
});
check('"#5" is the unit Rent Manager names "5", "101-5" or "101-05"', () => {
  const addr = { street: '36 Example St', unit: '5', city: 'Hartford', state: 'CT' };
  for (const name of ['5', '36-5', '36-05', '05']) {
    assert.equal(askedPlace(addr, places, [U('u5', 'pA', 1, 1, { name }), U('u15', 'pA', 1, 1, { name: '36-15' })], null).unit?.id, 'u5', name);
  }
  assert.equal(askedPlace({ ...addr, unit: '15' }, places, [U('u5', 'pA', 1, 1, { name: '36-05' }), U('u15', 'pA', 1, 1, { name: '36-15' })], null).unit?.id, 'u15');
  assert.equal(askedPlace({ ...addr, unit: '7' }, places, [U('u5', 'pA', 1, 1, { name: '36-05' })], null).unit, null);
});
check('the asked unit is available, available from a day, or not available (never why)', () => {
  assert.equal(askedStatus(units[1], TODAY), 'available now');
  assert.equal(askedStatus(units[0], TODAY), 'not available');
  assert.equal(askedStatus(units[7], TODAY), 'not available');
  assert.equal(askedStatus(null, TODAY), 'unknown');
  assert.equal(availableWords({ status: 'notice', move_out_date: '2026-12-31' }, TODAY), 'available from January 1');
  assert.equal(availableWords({ status: 'notice', move_out_date: '2026-12-01' }, TODAY), 'available now');
});
check('alternatives: same bedrooms, offered and open, not much dearer, the same building first, then nearby, then the city', () => {
  const asked = { unit: units[0], place: places[0], property_id: 'propA', bedrooms: null };
  const alts = alternatives({ asked, units, places, today: TODAY });
  assert.deepEqual(alts.map((a) => a.id), ['A-2', 'B-1', 'C-1']);
  assert.deepEqual(alts.map((a) => a.where), ['same building', 'nearby', 'same city']);
  assert.ok(!alts.some((a) => a.id === 'A-9' || a.id === 'B-2' || a.id === 'A-3' || a.id === 'S-1'));
  assert.equal(alts[2].available, 'available from January 1');
  assert.ok(alts[1].miles !== null && alts[1].miles < 1);
});
check('another city only when the city has too few', () => {
  const asked = { unit: units[0], place: places[0], property_id: 'propA', bedrooms: null };
  const alts = alternatives({ asked, units, places, today: TODAY, max: 4 });
  assert.equal(alts[3].id, 'D-1');
  assert.equal(alts[3].where, 'another city');
  assert.equal(alternatives({ asked, units, places, today: TODAY, max: 3 }).some((a) => a.where === 'another city'), false);
});
check('no unit of their size: one bedroom more or fewer; nothing asked: anything open', () => {
  const asked = { unit: null, place: places[0], property_id: 'propA', bedrooms: 3 };
  assert.deepEqual(alternatives({ asked, units, places, today: TODAY }).map((a) => a.bedrooms), [2, 2, 2]);
  const one = alternatives({ asked: { unit: null, place: places[0], property_id: 'propA', bedrooms: 1 }, units, places, today: TODAY });
  assert.deepEqual(one.map((a) => a.id), ['A-3']);
  assert.equal(alternatives({ asked: { unit: null, place: null, property_id: null, bedrooms: null }, units, places, today: TODAY, max: 10 }).length, 6, 'no asked rent, so no price cap');
});
check('a building not located yet still offers its own units and its city', () => {
  const unplaced = places.map((p) => ({ ...p, lat: null, lng: null }));
  const alts = alternatives({ asked: { unit: units[0], place: unplaced[0], property_id: 'propA', bedrooms: null }, units, places: unplaced, today: TODAY });
  assert.deepEqual(alts.map((a) => a.where), ['same building', 'same city', 'same city']);
});

/* ------------------------------------------------------------------ showing times */

check('three times on different days from the agent’s hours, none too soon, none over a busy time', () => {
  // Thursday Dec 10 2026, 10:00 New York.
  const now = new Date('2026-12-10T15:00:00Z');
  const hours = { mon: [['09:30', '16:30']], tue: [['09:30', '16:30']], wed: [['09:30', '16:30']], thu: [['09:30', '12:00']], fri: [['09:30', '16:30']] } as any;
  const busy = [{ start: '2026-12-11T14:30:00Z', end: '2026-12-11T16:00:00Z' }]; // Fri 9:30-11:00 NY
  const s = pickSlots(hours, busy, { now, minutes: 30 });
  assert.equal(s.length, 3);
  // Today 12:00 closes before now + 2 h: first is Friday at 11:00 (after the busy morning), then Monday late, then Tuesday early.
  assert.equal(slotWords(s[0]), 'Friday, December 11 at 11:00 AM');
  assert.equal(slotWords(s[1]), 'Monday, December 14 at 4:00 PM');
  assert.equal(slotWords(s[2]), 'Tuesday, December 15 at 9:30 AM');
  assert.deepEqual(pickSlots(null, [], { now, minutes: 30 }), []);
  assert.deepEqual(pickSlots({}, [], { now, minutes: 30 }), []);
});

/* ------------------------------------------------------------------ the checks before sending */

check('Fair Housing: wording about protected groups, vouchers and neighbourhoods is held for a person', () => {
  const bad = [
    'This unit is perfect for a young professional.', 'Sorry, no kids allowed.', 'Adults only building.', 'We do not accept Section 8.',
    'Vouchers are not accepted here.', 'It is a safe neighborhood with good schools.', 'Close to the church.', 'English speaking tenants only.',
    'No pets.', 'Great for a married couple.', 'Not wheelchair friendly.',
  ];
  for (const t of bad) assert.ok(fairHousingFlags(t).length > 0, t);
  const good = [
    'The 2-bedroom on Example St is available now for $1,250 a month.', 'We work with housing programs; the agent will go over the details.',
    'The agent will confirm the pet policy for the unit; assistance animals are not pets.', 'No pets, but assistance animals are always welcome.',
    'Would Friday at 11:00 AM work for a showing?',
  ];
  for (const t of good) assert.deepEqual(fairHousingFlags(t), [], t);
});
check('every dollar amount must be a rent or offer in the facts', () => {
  assert.deepEqual(amountsIn('Rent is $1,250 a month and the first month is $99.00, fee $50'), [125000, 9900, 5000]);
  const facts = { asked: { unit: null, status: 'unknown', street: null, city: null, bedrooms: null }, alternatives: [], slots: [], amounts: [125000, 9900] };
  assert.deepEqual(checkDraft({ subject: 'Re: your inquiry', body: 'It is $1,250 and the first month is $99.' }, facts), []);
  const flags = checkDraft({ subject: 'Re: your inquiry', body: 'It is $1,250 and the application fee is $50.' }, facts);
  assert.equal(flags.length, 1);
  assert.match(flags[0], /\$50/);
});
check('an empty draft, a place-holder left in, or a Fair Housing slip is held', () => {
  const facts = { asked: { unit: null, status: 'unknown', street: null, city: null, bedrooms: null }, alternatives: [], slots: [], amounts: [] };
  assert.ok(checkDraft({ subject: '', body: '' }, facts).length);
  assert.ok(checkDraft({ subject: 'Re: hi', body: 'Hi {first_name}, thanks' }, facts).some((f) => /place-holder/.test(f)));
  assert.ok(checkDraft({ subject: 'Re: hi', body: 'Perfect for a family.' }, facts).length);
});
check('the amounts the facts allow are the units’ rents and first-month offers', () => {
  const f = unitFact(U('x', 'pA', 2, 125000, { first_month_cents: 9900 }), places[0], TODAY, 'nearby', 0.34);
  assert.deepEqual(factAmounts([f, null]).sort((a, b) => a - b), [9900, 125000]);
  assert.equal(f.miles, 0.3);
  assert.equal(f.street, '36 Example St');
});

/* ------------------------------------------------------------------ what only a person answers */

check('someone who asks for a person gets a person: the draft is held', () => {
  for (const t of ['Can I speak to someone please?', 'I want to talk to a real person', 'Please call me at your earliest', 'Could someone call me back?',
    'Give me a call tomorrow', 'Am I talking to a bot? I want a live person', 'Quiero hablar con alguien', 'Llámeme por favor', 'Can I talk with an agent']) {
    assert.ok(forAPerson(t).some((f) => /asked for a person/.test(f)), t);
  }
});
check('vouchers, income, credit and background checks go to a person (owner, Dec 10 2026)', () => {
  assert.ok(forAPerson('Do you accept Section 8?').some((f) => /voucher/.test(f)));
  assert.ok(forAPerson('I have a RAP voucher for a 2 bedroom').some((f) => /voucher/.test(f)));
  assert.ok(forAPerson('My case worker will pay the deposit').some((f) => /voucher/.test(f)));
  assert.ok(forAPerson('How much income do I need?').some((f) => /income/.test(f)));
  assert.ok(forAPerson('My credit is not great, can I have a co-signer?').some((f) => /income/.test(f)));
  assert.ok(forAPerson('I had an eviction 3 years ago').some((f) => /background/.test(f)));
  assert.ok(forAPerson('¿Aceptan sección 8?').some((f) => /voucher/.test(f)));
});
check('a plain question about a unit stays with the automatic reply', () => {
  for (const t of ['Is this still available?', 'I would like to schedule a tour this week', 'Is heat included?', 'Do you have a 2 bedroom?', null, '']) {
    assert.deepEqual(forAPerson(t), [], String(t));
  }
});
check('no pets, said with assistance animals welcome, is not held; without them it is', () => {
  assert.deepEqual(fairHousingFlags('No pets are allowed, but assistance animals (service and support animals) are not pets and are welcome.'), []);
  assert.ok(fairHousingFlags('Sorry, no pets.').length);
});

/* ------------------------------------------------------------------ the signature */

const SIG = { signature_closing: 'Best regards,', signature_company: 'Nova Realty Management', signature_phone: '(860) 555-0100',
  signature_website: 'example.com', signature_email: null, mailbox: 'leasing@example.com' };
check('the signature: sign-off, the agent’s name, the company, phone and website, the leasing email', () => {
  assert.equal(signatureText(SIG, 'Avery Example'), 'Best regards,\nAvery Example\nNova Realty Management\n(860) 555-0100 | example.com\nleasing@example.com');
  assert.equal(signatureText({ ...SIG, signature_phone: null, signature_website: null, signature_email: 'team@example.com' }, '  '),
    'Best regards,\nThe leasing team\nNova Realty Management\nteam@example.com');
});
check('an email is signed once', () => {
  const sig = signatureText(SIG, 'Avery Example');
  const once = signed('Hi there,\n\nIt is available.\n\n', sig);
  assert.equal(once, `Hi there,\n\nIt is available.\n\n${sig}`);
  assert.equal(signed(once, sig), once);
});
check('phones are written as people write them', () => {
  assert.equal(phoneWords('8605550100'), '(860) 555-0100');
  assert.equal(phoneWords('+1 860.555.0100'), '(860) 555-0100');
  assert.equal(phoneWords(''), null);
  assert.equal(phoneWords('ext 12'), 'ext 12');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll leasing auto-reply checks passed.');
