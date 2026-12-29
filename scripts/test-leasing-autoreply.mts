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
  alternatives, amountsIn, askedHowMany, budgetInWords, contactAsk, contactAskDue, isZillowRelay, zillowRelay, otherStreetInWords, placeInWords, townInWords, saysBooked, askedPlace, askedStatus, autoReplyDue, availableWords, bedroomsAsked, checkDraft, conversationOf, emailHtml, factAmounts, fairHousingFlags,
  forAPerson, knownFacts, lastInbound, listingAddress, listingRange, phoneDots, phoneWords, pickSlots, replyChannel, saysHowMany, signatureHtml, signatureText, signed, slotWords,
  textSignOff, TEXT_MAX, unitFact, type Place, type Unit,
} from '../lib/leasing-autoreply-core.ts';
import { leavesWaiting } from '../lib/leasing-contacts-core.ts';
import { mimeMessage } from '../lib/leasing-mail.ts';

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
check('a Zillow chat lead with no phone or email is asked for one, once, while new (owner, Dec 17 2026)', () => {
  const Z = { lead_key: `zrelay:${'a'.repeat(20)}`, phone: null, email: null, stage: 'new', received_at: '2026-12-10T14:50:00Z' };
  assert.deepEqual(contactAskDue(Z, false, NOW), { due: true });
  assert.equal(contactAskDue(Z, true, NOW).due, false, 'asked already');
  assert.equal(contactAskDue({ ...Z, phone: '8605550100' }, false, NOW).due, false, 'has a phone: call or text');
  assert.equal(contactAskDue({ ...Z, email: 'renter@example.com' }, false, NOW).due, false, 'has an email');
  assert.equal(contactAskDue({ ...Z, lead_key: 'email:renter@example.com|x' }, false, NOW).due, false, 'not a Zillow chat');
  assert.equal(contactAskDue({ ...Z, stage: 'lost' }, false, NOW).due, false);
  assert.equal(contactAskDue({ ...Z, received_at: '2026-12-08T14:50:00Z' }, false, NOW).due, false, 'over a day old');
});
check('the ask says kindly why, and asks for a phone to call or text or an email', () => {
  const m = contactAsk({ name: 'jordan rivera', listing_name: '12 Elm St #3' });
  assert.equal(m.subject, 'Re: 12 Elm St #3');
  assert.ok(m.body.startsWith('Hi Jordan,'));
  assert.match(m.body, /reliable way of keeping track of Zillow chats/);
  assert.match(m.body, /phone number we can call or text, or an email address/);
  assert.ok(contactAsk({ name: null, listing_name: null }).body.startsWith('Hi there,'));
  assert.equal(contactAsk({ name: null, listing_name: null }).subject, 'Re: your Zillow inquiry');
});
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
  U('C-1', 'pC', 2, 125000, { status: 'vacant' }),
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
  // A tenant's notice is not a vacancy (owner, Dec 29 2026): only vacant units are offered, so every alternative is available now.
  assert.equal(alts[2].available, 'available now');
  assert.ok(alts[1].miles !== null && alts[1].miles < 1);
});
/* ---- winning them over (owner, Dec 16 2026: "try to please and get the prospect to rent with us even if we do not meet
   their needs completely ... try to get out of the prospect what they are looking for and try to match their needs") */
check('a town they name is where the search starts; the nearest towns come next', () => {
  assert.equal(townInWords('Do you have anything in new britain for January?', places), 'New Britain');
  assert.equal(townInWords('Looking around Hartford or New Britain', places), null, 'two towns: no one place to start');
  assert.equal(townInWords('Anything in Springfield?', places), null);
  assert.equal(townInWords('East Hartford please', [...places, P('pE', '1 Example Way', 'East Hartford', 41.76, -72.64)]), 'East Hartford');
  const alts = alternatives({ asked: { unit: null, place: null, property_id: null, bedrooms: 2, city: 'New Britain' }, units, places, today: TODAY, max: 2 });
  assert.equal(alts[0].id, 'D-1');
  assert.equal(alts[0].where, 'same building');
  assert.equal(alts[1].where, 'another city');
});
check('the most they can pay: from their words; a unit over it is offered only when nothing is under it, and marked', () => {
  assert.equal(budgetInWords('My budget is $1,200 a month'), 120000);
  assert.equal(budgetInWords('looking for something under 1300'), 130000);
  assert.equal(budgetInWords('can do up to $1450'), 145000);
  assert.equal(budgetInWords('$1100 a month max'), 110000);
  assert.equal(budgetInWords('mi presupuesto es 1000'), 100000);
  assert.equal(budgetInWords('2 bedrooms, 1 bath'), null);
  assert.equal(budgetInWords('under 30 minutes from work'), null);
  // Within budget (and a little room): the ones that fit.
  const fit = alternatives({ asked: { unit: null, place: places[0], property_id: 'propA', bedrooms: 2, budget_cents: 120000 }, units, places, today: TODAY });
  assert.ok(fit.every((a) => (a.rent_cents ?? 0) <= 138000), JSON.stringify(fit.map((a) => a.rent_cents)));
  assert.ok(fit.some((a) => a.over_budget) && fit.some((a) => !a.over_budget));
  // Nothing near it: never nothing; the cheapest of their size, marked over their budget.
  const over = alternatives({ asked: { unit: null, place: places[0], property_id: 'propA', bedrooms: 2, budget_cents: 60000 }, units, places, today: TODAY });
  assert.ok(over.length > 0);
  assert.equal(over[0].id, 'D-1');
  assert.ok(over.every((a) => a.over_budget));
});
check('a street of theirs that isn’t ours is noticed, as they wrote it; ours and loose words are not', () => {
  assert.equal(otherStreetInWords('Do you have anything on Sumner Street?', places), 'Sumner Street');
  assert.equal(otherStreetInWords('anything near 40 Oak Hill Ave', places), '40 Oak Hill Ave');
  assert.equal(otherStreetInWords('Is 36 Example Street still open?', places), null);
  assert.equal(otherStreetInWords('close to the main road please', places), null);
  assert.equal(otherStreetInWords('two bedrooms please', places), null);
});
check('a move-in special goes with its unit, and the budget they named may be written back', () => {
  const f = unitFact(U('X-1', 'pA', 1, 110000, { special: 'Move in as early as December 28 with no prorated rent.' }), places[0], TODAY, 'nearby');
  assert.equal(f.special, 'Move in as early as December 28 with no prorated rent.');
  assert.ok(factAmounts([f], null, null, 120000).includes(120000));
});

check('a Zillow renter’s relay address is read from the lead key, and only Zillow’s relay domain counts', () => {
  const relay = zillowRelay('zrelay:3k9x2b7q5m1n8v4c6z0a');
  assert.equal(relay, ['3k9x2b7q5m1n8v4c6z0a', 'convo.zillow.com'].join('@')); // an invented relay, built so no address sits in the file
  assert.equal(zillowRelay('email:renter@example.com'), null);
  assert.equal(zillowRelay('zrelay:short'), null);
  assert.equal(zillowRelay(null), null);
  assert.ok(isZillowRelay(relay));
  assert.ok(!isZillowRelay('renter@example.com'));
  assert.ok(!isZillowRelay(['rentals', 'convo.zillow.com'].join('@')), 'Zillow’s shared sender is not a renter');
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
const AGENT = { name: 'Avery Example', title: 'Leasing Coordinator', phone_ext: '115' };
const FULL = { ...SIG, signature_company: 'Nova Realty Management LLC', signature_address: '10 Example Street Hartford CT 06100', signature_fax: '8605550199' };
check('the signature: sign-off, the agent’s name, title and company, the address, phone with extension and fax, email and website', () => {
  assert.equal(signatureText(SIG, 'Avery Example'), 'Best regards,\nAvery Example\nNova Realty Management\n860.555.0100\nleasing@example.com | example.com');
  assert.equal(signatureText(FULL, AGENT), 'Best regards,\nAvery Example\nLeasing Coordinator, Nova Realty Management LLC\n10 Example Street Hartford CT 06100\n'
    + '860.555.0100 #115 | Fax: 860.555.0199\nleasing@example.com | example.com');
  assert.equal(signatureText({ ...SIG, signature_phone: null, signature_website: null, signature_email: 'team@example.com' }, '  '),
    'Best regards,\nThe leasing team\nNova Realty Management\nteam@example.com');
});
check('the HTML signature is laid out like the team’s: name, title, a map link, the extension to dial, links, the logo inside the email', () => {
  const h = signatureHtml(FULL, AGENT, 'cid:leasingmark');
  assert.match(h, />Avery Example</);
  assert.match(h, />Leasing Coordinator, Nova Realty Management LLC</);
  assert.match(h, /href="https:\/\/maps\.google\.com\/\?q=10%20Example%20Street%20Hartford%20CT%2006100"/);
  assert.match(h, /href="tel:860\.555\.0100,115"[^>]*>860\.555\.0100 #115</);
  assert.match(h, /Fax: 860\.555\.0199/);
  assert.match(h, /href="mailto:leasing@example\.com"/);
  assert.match(h, /href="https:\/\/example\.com"/);
  assert.match(h, /src="cid:leasingmark"/);
  assert.doesNotMatch(signatureHtml(FULL, AGENT), /<img/, 'no logo when none is given');
  assert.doesNotMatch(signatureHtml(FULL, { name: '<b>x</b>' }), /<b>x/, 'what is typed is escaped');
});
check('the email as HTML: paragraphs, a list for "- " lines, then the signature', () => {
  const h = emailHtml('Hi Jordan,\n\nWe have:\n\n- 1 bed at 12 Sample Ave\n- Studio at 9 Model Pl\n\nTalk soon', FULL, AGENT);
  assert.match(h, /<p[^>]*>Hi Jordan,<\/p>/);
  assert.match(h, /<ul[^>]*><li>1 bed at 12 Sample Ave<\/li><li>Studio at 9 Model Pl<\/li><\/ul>/);
  assert.match(h, /Avery Example/);
});
check('a text ends with the first name and the company; phones as the team writes them', () => {
  assert.equal(textSignOff(AGENT, 'Nova Realty Management'), 'Avery, Nova Realty Management');
  assert.equal(textSignOff(null, 'Nova Realty Management'), 'Nova Realty Management');
  assert.equal(phoneDots('(860) 555-0100'), '860.555.0100');
  assert.equal(phoneDots(''), null);
});
check('an HTML email carries its text, its HTML and the logo inside it', () => {
  const raw = Buffer.from(mimeMessage({ from: 'leasing@example.com', to: 'renter@example.test', subject: 'Re: your inquiry', text: 'Hi', messageId: 'abc@example.com',
    html: '<p>Hi</p><img src="cid:leasingmark">', inline: [{ cid: 'leasingmark', type: 'image/png', base64: Buffer.from('png').toString('base64'), name: 'nova.png' }] }), 'base64url').toString('utf8');
  assert.match(raw, /Content-Type: multipart\/related; boundary="rel_/);
  assert.match(raw, /Content-Type: multipart\/alternative; boundary="alt_/);
  assert.match(raw, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(raw, /Content-Type: text\/html; charset=UTF-8/);
  assert.match(raw, /Content-ID: <leasingmark>/);
  const plain = Buffer.from(mimeMessage({ from: 'a@example.com', to: 'b@example.test', subject: 's', text: 'Hi', messageId: 'x@example.com' }), 'base64url').toString('utf8');
  assert.doesNotMatch(plain, /multipart/);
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

/* ------------------------------------------------------------------ Dec 14 2026: community listings, the conversation, texts */

const COMMUNITY = 'Zillow Rentals inquiry New contact Jordan Sample says: “Could you send me the application?” Your listing FOR RENT $995+ Studio to 2 bedrooms, 1 bathroom 36 Example St, Hartford, CT See all listing details';
check('a community listing (from a rent, a range of sizes) is told apart from one unit’s listing', () => {
  assert.deepEqual(listingRange(COMMUNITY), { community: true, rent_from_cents: 99500, beds_min: 0, beds_max: 2 });
  assert.deepEqual(listingRange('Your listing FOR RENT $1,250 2 bedrooms, 1 bathroom 2-8 Testing Street Apt 3B, New Britain, CT'),
    { community: false, rent_from_cents: 125000, beds_min: 2, beds_max: 2 });
  assert.equal(listingRange('no listing here'), null);
});
check('alternatives for a community: one line per size first, the cheapest of each, alike units counted on one line', () => {
  const many = [...units, U('A-4', 'pA', 1, 99500), U('A-5', 'pA', 1, 99500), U('B-0', 'pB', 0, 89500)];
  const range = listingRange(COMMUNITY);
  const alts = alternatives({ asked: { unit: null, place: null, property_id: null, bedrooms: null }, units: many, places, today: TODAY, max: 5, range });
  assert.deepEqual(alts.slice(0, 3).map((a) => a.bedrooms), [0, 1, 2]);
  const ones = alts.filter((a) => a.bedrooms === 1);
  assert.equal(ones.length, 1, 'three alike one-bedrooms at one address are one line');
  assert.equal(ones[0].count, 3);
  // A size they named wins over the listing's range.
  assert.ok(alternatives({ asked: { unit: null, place: null, property_id: null, bedrooms: 0 }, units: many, places, today: TODAY, range }).every((a) => a.bedrooms === 0));
});
check('a unit’s heat and parking travel with it', () => {
  const f = unitFact(U('H', 'pA', 1, 1, { heat_included: true, parking: 'parking included (Off-street lot)' }), places[0], TODAY, 'nearby');
  assert.equal(f.heat_included, true);
  assert.equal(f.parking, 'parking included (Off-street lot)');
});
check('the conversation: their inquiry, emails and texts each way, calls by what they were about; oldest first', () => {
  const said = conversationOf([
    { at: '2026-12-10T19:46:00Z', kind: 'email', body: 'The studio apartment.\n\nOn Thu someone wrote:\n> Which property?', detail: { direction: 'in' } },
    { at: '2026-12-10T19:08:00Z', kind: 'zillow', body: 'Could you send me the application?', detail: {} },
    { at: '2026-12-10T19:10:00Z', kind: 'email', body: 'Which property are you interested in?', detail: { direction: 'out' } },
    { at: '2026-12-10T19:50:00Z', kind: 'note', body: 'called twice', detail: {} },
    { at: '2026-12-10T20:00:00Z', kind: 'call', body: null, detail: { direction: 'incoming', title: 'Called; missed', bullets: ['Asked about a studio.'] } },
  ]);
  assert.deepEqual(said.map((x) => [x.who, x.how]), [['them', 'zillow'], ['us', 'email'], ['them', 'email'], ['them', 'call']]);
  assert.equal(said[2].words, 'The studio apartment.');
  assert.equal(lastInbound(said), 'call');
  assert.equal(bedroomsAsked(null, said.filter((x) => x.who === 'them').reverse().map((x) => x.words).join('\n')), 0);
});
check('they are answered the way they reached us: a text for a text or a call, else an email; whichever we have', () => {
  assert.equal(replyChannel({ source: 'zillow', email: 'a@example.test', phone: '8605550100' }, 'text'), 'text');
  assert.equal(replyChannel({ source: 'zillow', email: 'a@example.test', phone: '8605550100' }, 'zillow'), 'email');
  assert.equal(replyChannel({ source: 'text', email: null, phone: '8605550100' }, null), 'text');
  assert.equal(replyChannel({ source: 'phone', email: 'a@example.test', phone: null }, 'call'), 'email');
  assert.equal(replyChannel({ source: 'zillow', email: null, phone: null }, null), null);
  const due = autoReplyDue({ ...LEAD, email: null, phone: '8605550100' }, SETTINGS, NOW, false);
  assert.equal(due.due, true, 'a lead with only a phone is answered by text');
});
check('a text draft is held when it is too long, and needs no subject', () => {
  const f = { asked: { unit: null, status: 'unknown', street: null, city: null, bedrooms: null }, alternatives: [], slots: [], amounts: [] };
  assert.deepEqual(checkDraft({ subject: '', body: 'Hi Jordan, when can you come by?' }, f, 'text'), []);
  assert.ok(checkDraft({ subject: '', body: 'x'.repeat(TEXT_MAX + 1) }, f, 'text').some((x) => /longer/.test(x)));
  assert.ok(checkDraft({ subject: '', body: 'Hi' }, f, 'email').includes('The draft is empty.'));
});
check('only confirmed facts reach a reply; a fee in one may be written', () => {
  const k = knownFacts([
    { place_id: null, topic: 'application', answer: 'Apply at https://apply.example.test', status: 'confirmed' },
    { place_id: null, topic: 'application_fee', answer: 'The application fee is $50 per adult.', status: 'confirmed' },
    { place_id: 'pA', topic: 'heat', answer: 'Heat and hot water are included.', status: 'confirmed' },
    { place_id: 'pA', topic: 'parking', answer: 'Street parking only.', status: 'suggested' },
    { place_id: 'pB', topic: 'laundry', answer: 'Laundry in the basement.', status: 'dismissed' },
  ], [places[0], places[1]]);
  assert.deepEqual(k.every_building, { 'How to apply': 'Apply at https://apply.example.test', 'Application fee': 'The application fee is $50 per adult.' });
  assert.deepEqual(k.buildings, [{ street: '36 Example St', city: 'Hartford', facts: { Heat: 'Heat and hot water are included.' } }]);
  const amounts = factAmounts([], k, { rent_from_cents: 99500 });
  const f = { asked: { unit: null, status: 'unknown', street: null, city: null, bedrooms: null }, alternatives: [], slots: [], amounts };
  assert.deepEqual(checkDraft({ subject: 'Re: your inquiry', body: 'The fee is $50 per adult; rents from $995.' }, f), []);
  assert.ok(checkDraft({ subject: 'Re: your inquiry', body: 'The fee is $75.' }, f).some((x) => /\$75/.test(x)));
});
check('a call or message older than what is on the lead doesn’t leave it waiting (Dec 14 2026: "contacted again" with nothing new)', () => {
  const lead = { received_at: '2026-12-10T20:38:00Z', last_activity_at: '2026-12-10T20:39:19Z' };
  assert.equal(leavesWaiting(lead, '2026-12-10T20:34:09Z'), false, 'the call that made the lead, read in after it was added by hand');
  assert.equal(leavesWaiting(lead, '2026-12-10T20:39:00Z'), false, 'before the showing was booked');
  assert.equal(leavesWaiting(lead, '2026-12-11T09:00:00Z'), true, 'a new call the next morning');
  assert.equal(leavesWaiting({ last_activity_at: '2026-12-10T20:00:00+00:00' }, '2026-12-10T20:00:00Z'), true, 'the same moment, written two ways');
});

check('how many alike units: said only when the renter asked (owner, Dec 15 2026)', () => {
  assert.equal(askedHowMany(['Is the 1 bedroom still available?']), false);
  assert.equal(askedHowMany(['How many 2 bedrooms do you have?']), true);
  assert.equal(askedHowMany(['Do you have any other units like that?']), true);
  assert.equal(askedHowMany(['¿Cuántos apartamentos tienen disponibles?']), true);
  assert.equal(askedHowMany([null, 'I would like to see it Saturday']), false);
  const f = { asked: { unit: null, status: 'unknown', street: null, city: null, bedrooms: null }, alternatives: [], slots: [], amounts: [] };
  for (const said of ['We have 3 of them at 12 Sample Ave.', '1 bed, 1 bath at 12 Sample Ave, $1,150 (2 available)', 'There are only two left!',
    'We have several units like it.', 'We have 4 apartments of the same type.']) {
    assert.equal(saysHowMany(said), true, said);
    assert.ok(checkDraft({ subject: 'Re: your inquiry', body: said }, f, 'email').some((x) => /how many units/.test(x)), said);
    assert.equal(checkDraft({ subject: 'Re: your inquiry', body: said }, f, 'email', true).some((x) => /how many units/.test(x)), false, 'asked: allowed');
  }
  for (const fine of ['Here are a few other options nearby:', 'The 2 bedroom at 12 Sample Ave is available now for $1,250.', 'One of our agents will follow up.',
    'We have showings at 2 times this week.']) assert.equal(saysHowMany(fine), false, fine);
});

check('how many alike: the unit asked about is counted with those like it (Dec 16 2026: 4 said where there were 5)', () => {
  const alike = [1, 2, 3, 4, 5].map((n) => U(`V-${n}`, 'pA', 1, 99500));
  const alts = alternatives({ asked: { unit: alike[1], place: places[0], property_id: 'propA', bedrooms: 1 }, units: alike, places, today: '2026-12-16' });
  assert.equal(alts.length, 1);
  assert.equal(alts[0].count, 5);
  // Another size in the building isn't counted with it.
  const mixed = [...alike, U('V-2br', 'pA', 2, 99500)];
  assert.equal(alternatives({ asked: { unit: alike[0], place: places[0], property_id: 'propA', bedrooms: 1 }, units: mixed, places, today: '2026-12-16' })[0].count, 5);
});

check('a street named in their words finds the building (Dec 16 2026: "one bedrooms on Sumner Street")', () => {
  const ps = [P('s1', '65 Example Street', 'Hartford', null, null), P('s2', '71 Example Street', 'Hartford', null, null), P('o', '12 Sample Ave', 'Hartford', null, null)];
  const us = [U('a', 's1', 1, 110000), U('b', 's2', 1, 110000), U('c', 's2', 1, 110000), U('d', 'o', 1, 99500)];
  // The building on that street with the most open units, or the house number they gave.
  assert.equal(placeInWords('I saw you have one bedrooms on Example Street. What is the rent?', ps, us)?.id, 's2');
  assert.equal(placeInWords('Is 65 Example St still open?', ps, us)?.id, 's1');
  assert.equal(placeInWords('anything on sample avenue', ps, us)?.id, 'o');
  // Two different streets, or none of ours: no guess.
  assert.equal(placeInWords('Example Street or Sample Ave, either is fine', ps, us), null);
  assert.equal(placeInWords('Looking for a one bedroom in Hartford', ps, us), null);
  assert.equal(placeInWords(null, ps, us), null);
});

check('a draft may call a showing booked only when one is (Dec 16 2026: "confirmed" with nothing booked)', () => {
  for (const t of ['Thursday, December 17 at 4:30 PM is confirmed for your showing.', 'Your showing is booked for Friday at 4:00 PM.',
    'You’re all set for Thursday.', 'See you Thursday at 4:30!', 'Su cita queda confirmada para el jueves.', 'The showing has been scheduled.'])
    assert.equal(saysBooked(t), true, t);
  for (const t of ['Which of these times works for you?', 'The agent will confirm it shortly.', 'Once the time is confirmed, we will send the address.',
    'I can offer Thursday at 4:30 PM.', 'Heat is included.', 'The rent is set at $995.'])
    assert.equal(saysBooked(t), false, t);
  const f = { asked: { unit: null, status: 'unknown', street: null, city: null, bedrooms: null }, alternatives: [], slots: [], amounts: [] } as any;
  const d = { subject: 'Re: your apartment inquiry', body: 'Hi there,\n\nThursday at 4:30 PM is confirmed for your showing.' };
  assert.ok(checkDraft(d, f).some((x) => /none is booked/.test(x)));
  assert.ok(!checkDraft(d, { ...f, booked: [{ start: '2026-12-17T21:30:00Z', words: 'Thursday, December 17 at 4:30 PM' }] }).some((x) => /none is booked/.test(x)));
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll leasing auto-reply checks passed.');
