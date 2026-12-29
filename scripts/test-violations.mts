/**
 * Compliance › Violations and Section 8: the rules in lib/compliance-violations-core.ts. Addresses,
 * numbers and names are invented; the shapes are the letters' own (docs/violations-plan.md).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addDays, awDate, awUnitFor, baseDay, caseDue, centsOf, cleanDocument, digest, LETTER_SCHEMA, emailList, fineFrom, followUpOf, forTechnician, hapLost, isCopy, itemDue,
  contactOf, matchUnit, needsSetting, normRef, orderDue, orderNotes, ORDER_ITEMS_SCHEMA, tenantMatch, wordsFromOrder, orderState, orderText, parseComply, setAsideType, splitAddress, stageOf, timing,
  type Item, type OpenCase, type UnitRow,
  appealOf, callFor, lookupUrl, phoneDigits, letterFileProblem, movedLetters, theLetterItself, unitAgrees, unitFlag, unitsNamed, LETTER_MAX_BYTES, UNIT_SCHEMA,
} from '@/lib/compliance-violations-core';

let n = 0;
const t = (name: string, fn: () => void) => {
  try { fn(); n++; console.log(`ok   ${name}`); } catch (e) { console.log(`FAIL ${name}`); throw e; }
};
const item = (x: Partial<Item>): Item => ({ description: 'Repair', responsible: 'owner', due_on: null, state: 'open', ...x });
const TODAY = '2026-12-09';

/* ------------------------------------------------------------ dates */

t('the time to comply is read as the letters write it', () => {
  assert.deepEqual(parseComply('30 DAYS'), { days: 30, hours: null });
  assert.deepEqual(parseComply('1 DAYS'), { days: 1, hours: null });
  assert.deepEqual(parseComply('24 HRS'), { days: null, hours: 24 });
  assert.deepEqual(parseComply('(24Hr Violation)'), { days: null, hours: 24 });
  assert.deepEqual(parseComply('within 72 hours of receipt'), { days: null, hours: 72 });
  assert.deepEqual(parseComply('Immediately'), { days: null, hours: 24 });
  assert.deepEqual(parseComply('21 calendar days'), { days: 21, hours: null });
  assert.equal(parseComply('see attached'), null);
  assert.equal(parseComply(''), null);
});

t('an item’s own time beats the letter’s default; hours round up to days', () => {
  assert.equal(itemDue({ comply_days: 1 }, '2026-12-01', 21), '2026-12-02');
  assert.equal(itemDue({ comply_hours: 24 }, '2026-12-01', 21), '2026-12-02');
  assert.equal(itemDue({ comply_hours: 72 }, '2026-12-01', 21), '2026-12-04');
  assert.equal(itemDue({ comply_hours: 12 }, '2026-12-01', 21), '2026-12-02', 'less than a day is still the next day');
  assert.equal(itemDue({}, '2026-12-01', 21), '2026-12-22', 'no time on the item: the default for its kind');
  assert.equal(itemDue({ comply_days: 0 }, '2026-12-01', 21), '2026-12-01', 'zero is a value, not an absence');
  assert.equal(itemDue({ due_on: '2027-01-15', comply_days: 5 }, '2026-12-01', 21), '2027-01-15', 'a date on the letter wins');
  assert.equal(itemDue({ comply_days: 5 }, null, 21), null);
});

t('the clock starts where the letter says, falling back in order', () => {
  const c = { received_on: '2026-12-05', letter_date: '2026-12-01', inspection_date: '2026-11-28' };
  assert.equal(baseDay('receipt', c), '2026-12-05');
  assert.equal(baseDay('letter', c), '2026-12-01');
  assert.equal(baseDay('inspection', c), '2026-11-28');
  assert.equal(baseDay(null, c), '2026-12-01'); // unsaid: the letter's date (owner, Dec 14 2026)
  assert.equal(baseDay(null, { received_on: '2026-12-05', inspection_date: '2026-11-28' }), '2026-11-28');
  assert.equal(baseDay('letter', { received_on: '2026-12-05' }), '2026-12-05');
});

t('dates cross months and years; AppWork gets MM-DD-YYYY', () => {
  assert.equal(addDays('2026-12-25', 21), '2027-01-15');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(awDate('2027-01-05'), '01-05-2027');
});

/* ------------------------------------------------------------ due, stage, late */

t('Due By is the earliest open item of ours; tenant items and fixed ones don’t count', () => {
  const items = [
    item({ due_on: '2026-12-20' }),
    item({ due_on: '2026-12-10', responsible: 'tenant' }),
    item({ due_on: '2026-12-08', state: 'fixed' }),
    item({ due_on: '2026-12-15', responsible: 'both' }),
  ];
  assert.equal(caseDue(items), '2026-12-15');
  assert.equal(caseDue([item({ due_on: '2026-12-08', state: 'not_fixed' })]), '2026-12-08', 'not fixed on re-inspection is still open');
  assert.equal(caseDue([]), null);
});

t('a technician gets our open repairs, never paperwork or the tenant’s', () => {
  assert.equal(forTechnician(item({})), true);
  assert.equal(forTechnician(item({ paperwork: true })), false);
  assert.equal(forTechnician(item({ responsible: 'tenant' })), false);
  assert.equal(forTechnician(item({ state: 'accepted' })), false);
  assert.equal(forTechnician(item({ state: 'not_fixed' })), true);
});

t('a case’s stage follows its dates, items and orders', () => {
  const c = { kind: 'city' as const, received_on: '2026-12-01' };
  const repair = [item({ due_on: '2026-12-20' })];
  assert.equal(stageOf(c, repair, [], TODAY), 'needs_order');
  assert.equal(stageOf(c, repair, [{ order_id: 1, state: 'cancelled' }], TODAY), 'needs_order', 'a cancelled order is no order');
  assert.equal(stageOf(c, repair, [{ order_id: 1, state: 'open' }], TODAY), 'work_ordered');
  assert.equal(stageOf(c, repair, [{ order_id: 1, state: 'completed' }], TODAY), 'work_done');
  assert.equal(stageOf(c, [item({ state: 'not_fixed' })], [{ order_id: 1, state: 'completed' }], TODAY), 'needs_order',
    'the inspector found it not fixed after the order was done: a new order');
  assert.equal(stageOf(c, [item({ paperwork: true })], [], TODAY), 'work_done', 'only paperwork: nothing for a technician');
  const done = [{ order_id: 1, state: 'completed' as const }];
  assert.equal(stageOf({ ...c, reinspect_requested_on: '2026-12-08' }, repair, done, TODAY), 'reinspect_requested');
  assert.equal(stageOf({ ...c, reinspect_on: '2026-12-09' }, repair, done, TODAY), 'reinspect_scheduled', 'today is not yet past');
  assert.equal(stageOf({ ...c, reinspect_on: '2026-12-08' }, repair, done, TODAY), 'result_due');
  assert.equal(stageOf({ ...c, kind: 'section8' as const, reinspect_on: '2026-12-20' }, repair, [], TODAY), 'needs_order',
    'a Section 8 letter names its re-inspection day, and its repairs still want a work order');
  assert.equal(stageOf({ ...c, reinspect_on: '2026-12-01' }, repair, [], TODAY), 'needs_order', 'no order at all comes before a passed day');
  assert.equal(stageOf({ ...c, reinspect_on: '2026-12-20' }, repair, [{ order_id: 1, state: 'open' }], TODAY), 'work_ordered',
    'with the technician until the re-inspection day passes');
  assert.equal(stageOf({ ...c, reinspect_on: '2026-12-01' }, repair, [{ order_id: 1, state: 'open' }], TODAY), 'result_due');
  assert.equal(stageOf({ ...c, closed_on: '2026-12-08', reinspect_on: '2026-12-08' }, repair, [], TODAY), 'closed');
});

t('late is an open item of ours past due, or a re-inspection with no result', () => {
  const c = { kind: 'city' as const, received_on: '2026-12-01' };
  const late = timing(c, [item({ due_on: '2026-12-02' }), item({ due_on: '2026-12-30' })], TODAY, 7);
  assert.equal(late.late, true); assert.equal(late.daysLate, 7); assert.equal(late.lateItems, 1); assert.equal(late.due, '2026-12-02');
  const tenant = timing(c, [item({ due_on: '2026-12-02', responsible: 'tenant' })], TODAY, 7);
  assert.equal(tenant.late, false, 'a tenant’s late item is tracked, not ours to be late on');
  const soon = timing(c, [item({ due_on: '2026-12-16' })], TODAY, 7);
  assert.equal(soon.late, false); assert.equal(soon.dueSoon, true);
  assert.equal(timing(c, [item({ due_on: '2026-12-17' })], TODAY, 7).dueSoon, false);
  assert.equal(timing(c, [item({ due_on: '2026-12-09' })], TODAY, 7).late, false, 'due today is not late');
  assert.equal(timing({ ...c, reinspect_on: '2026-12-01' }, [], TODAY, 7).late, true);
  assert.equal(timing({ ...c, reinspect_on: '2026-12-01' }, [], TODAY, 7).daysLate, 8, 'a result not recorded is late from the re-inspection day');
  assert.equal(timing({ ...c, closed_on: '2026-12-03' }, [item({ due_on: '2026-12-02' })], TODAY, 7).late, false);
});

/* ------------------------------------------------------------ money */

t('HAP lost: a whole month is the HAP exactly; part months by their days; integer cents', () => {
  assert.equal(hapLost(123456, '2026-11-01', '2026-12-01', TODAY), 123456, 'November in full');
  assert.equal(hapLost(90000, '2026-11-01', '2026-11-16', TODAY), 45000, '15 of 30 days');
  assert.equal(hapLost(100000, '2026-12-01', null, TODAY), Math.round(100000 * 9 / 31), 'still abated: through today');
  assert.equal(hapLost(100000, '2026-11-01', '2027-01-01', TODAY), 200000, 'two whole months');
  assert.equal(hapLost(100001, '2027-02-01', '2027-03-01', '2027-04-01'), 100001, 'February in full');
  assert.equal(hapLost(100000, '2026-12-10', null, TODAY), 0, 'not yet abated');
  assert.equal(hapLost(null, '2026-11-01', null, TODAY), 0);
  assert.equal(hapLost(100000, '2026-11-01', '2026-11-01', TODAY), 0, 'passed the day it started');
  assert.ok(Number.isInteger(hapLost(77777, '2026-10-07', '2026-12-03', TODAY)));
});

t('only a fine notice, lien or invoice assesses; a notice’s threat stays words', () => {
  assert.deepEqual(fineFrom('notice_of_violation', 750000, 'Up to $100 per day, $7,500 in all'),
    { assessed: false, cents: null, threat: 'Up to $100 per day, $7,500 in all' });
  assert.deepEqual(fineFrom('fine_notice', 140000, null), { assessed: true, cents: 140000, threat: null });
  assert.deepEqual(fineFrom('citation_invoice', 9900, ''), { assessed: true, cents: 9900, threat: null });
  assert.equal(fineFrom('fine_notice', 0, null).assessed, false);
  assert.equal(fineFrom('fine_notice', null, null).assessed, false);
});

t('dollars as written become cents', () => {
  assert.equal(centsOf('$1,400.00'), 140000);
  assert.equal(centsOf('99'), 9900);
  assert.equal(centsOf('25.5'), 2550);
  assert.equal(centsOf(7500), 750000);
  assert.equal(centsOf('a lot'), null);
  assert.equal(centsOf('1.234'), null);
});

/* ------------------------------------------------------------ the unit */

const P = 'prop-park', Q = 'prop-elm';
const UNITS: UnitRow[] = [
  { rm_location_id: 900, rm_unit_id: 1, property_id: P, name: '100-1A', street: '100 Park Avenue Unit 1A' },
  { rm_location_id: 900, rm_unit_id: 2, property_id: P, name: '100-1B', street: '100 Park Avenue Unit 1B' },
  { rm_location_id: 900, rm_unit_id: 3, property_id: P, name: '100-2', street: '100 Park Avenue Unit 2' },
  { rm_location_id: 900, rm_unit_id: 4, property_id: P, name: '1000-1', street: '1000 Park Avenue Unit 1' },
  { rm_location_id: 900, rm_unit_id: 5, property_id: Q, name: '12 Elm', street: '12 Elm Street' },
  { rm_location_id: 900, rm_unit_id: 6, property_id: Q, name: '41-1', street: '41 West Elm Street Unit 1' },
  { rm_location_id: 900, rm_unit_id: 7, property_id: Q, name: '41-2', street: '41 West Elm Street Unit 2' },
  { rm_location_id: 900, rm_unit_id: 8, property_id: Q, name: '43-1', street: '43 West Elm Street Unit 1' },
];

t('a letter’s address is split into street and unit, the town left off', () => {
  assert.deepEqual(splitAddress('100 PARK AVE, #1A'), { street: '100 park ave', unit: '1a', numbers: ['100 park ave'] });
  assert.equal(splitAddress('RE: 100 Park Avenue Apt 1A, Hartford, CT 06106').unit, '1a');
  assert.equal(splitAddress('100 Park Ave, Hartford, CT 06106').unit, null);
  assert.equal(splitAddress('100 PARK AVE 2ND FL').unit, '2nd');
  assert.equal(splitAddress('100 Park Ave', '1B').unit, '1b');
  assert.deepEqual(splitAddress('41-43 W Elm St').numbers, ['41 w elm st', '43 w elm st']);
});

t('the unit is found on its street and number; 100 never takes 1000’s units', () => {
  const a = matchUnit('100 PARK AVE, #1A', null, UNITS);
  assert.equal(a.how, 'unit'); assert.equal(a.unit?.rm_unit_id, 1);
  assert.equal(matchUnit('100 Park Avenue Unit 2', null, UNITS).unit?.rm_unit_id, 3);
  assert.equal(matchUnit('1000 Park Ave', '1', UNITS).unit?.rm_unit_id, 4);
  assert.equal(matchUnit('41 W. Elm St., Apt. 2', null, UNITS).unit?.rm_unit_id, 7, 'West and W., Street and St.');
  assert.equal(matchUnit('12 Elm St', null, UNITS).unit?.rm_unit_id, 5, 'a house: its one unit');
});

t('a whole-building letter finds the building and its property, and picks no unit', () => {
  const b = matchUnit('100 Park Ave, Hartford, CT', null, UNITS);
  assert.equal(b.how, 'building'); assert.equal(b.unit, null); assert.equal(b.property_id, P); assert.equal(b.candidates.length, 3);
  const r = matchUnit('41-43 West Elm Street', null, UNITS);
  assert.equal(r.how, 'building'); assert.equal(r.candidates.length, 3); assert.equal(r.property_id, Q);
});

t('a unit that isn’t there offers the building; an unknown street finds nothing', () => {
  const x = matchUnit('100 Park Ave #9Z', null, UNITS);
  assert.equal(x.how, 'building'); assert.equal(x.unit, null); assert.equal(x.candidates.length, 3);
  assert.equal(matchUnit('5 Nowhere Rd', null, UNITS).how, 'none');
  assert.equal(matchUnit('', null, UNITS).how, 'none');
  assert.equal(matchUnit('100 PARK AVE 1ST FL', null, UNITS).how, 'building', '1st floor fits 1A and 1B: none chosen');
});

/* ------------------------------------------------------------ follow-ups */

const base: Omit<OpenCase, 'id'> = { kind: 'city', issuer_id: 'hfd', ref_no: null, rm_unit_id: 1, rm_location_id: 900, property_id: P,
  address: '100 Park Ave', inspection_date: null, tenant_name: null, closed_on: null, received_on: '2026-11-01' };

t('the case number decides a follow-up, whatever else differs', () => {
  const cases: OpenCase[] = [
    { ...base, id: 'a', ref_no: 'HCE-UC-2026-000101' },
    { ...base, id: 'b', ref_no: 'HCE-NUC-2026-000102' },
  ];
  assert.equal(followUpOf({ kind: 'city', ref_no: 'hce uc 2026 000101' }, cases).match?.id, 'a');
  assert.equal(followUpOf({ kind: 'city', ref_no: 'HCE-NUC-2026-000102', rm_unit_id: 99 }, cases).match?.id, 'b');
  assert.equal(followUpOf({ kind: 'city', ref_no: 'HCE-UC-2026-000999' }, cases).match, null);
  assert.equal(followUpOf({ kind: 'city', ref_no: null, rm_unit_id: 1, rm_location_id: 900 }, cases).match, null,
    'a city letter with no number is never guessed onto a case');
  assert.equal(normRef(' ab-12/3c4 '), 'AB123C4');
});

t('a housing authority’s letter goes with its open case on the unit, by the inspection it answers', () => {
  const s8 = { ...base, kind: 'section8' as const, issuer_id: 'ha1' };
  const cases: OpenCase[] = [
    { ...s8, id: 'x', inspection_date: '2026-10-01' },
    { ...s8, id: 'y', inspection_date: '2026-11-15' },
    { ...s8, id: 'z', rm_unit_id: 2, inspection_date: '2026-11-15' },
    { ...s8, id: 'closed', rm_unit_id: 3, closed_on: '2026-11-30' },
  ];
  const r = { kind: 'section8' as const, issuer_id: 'ha1', rm_unit_id: 1, rm_location_id: 900 };
  assert.equal(followUpOf(r, cases).match, null, 'two open cases on the unit: none chosen');
  assert.equal(followUpOf(r, cases).offer.length, 2);
  assert.equal(followUpOf({ ...r, original_inspection_date: '2026-11-15' }, cases).match?.id, 'y');
  assert.equal(followUpOf({ ...r, rm_unit_id: 2 }, cases).match?.id, 'z');
  assert.equal(followUpOf({ ...r, rm_unit_id: 3 }, cases).match, null, 'a closed case takes no new letter');
  assert.equal(followUpOf({ ...r, rm_unit_id: 2, rm_location_id: 901 }, cases).match, null, 'another location is another database');
  assert.equal(followUpOf({ ...r, rm_unit_id: 2, issuer_id: 'ha2' }, cases).match, null, 'another authority');
});

t('a file uploaded again is its copy', () => {
  const seen = [{ id: 'd1', sha256: 'aa' }, { id: 'd2', sha256: 'bb' }];
  assert.equal(isCopy('bb', seen), 'd2');
  assert.equal(isCopy('bb', seen, 'd2'), null, 'not its own copy');
  assert.equal(isCopy('cc', seen), null);
  assert.equal(isCopy(null, seen), null);
});

t('a rental license and a stray letter are set aside, not made into a case', () => {
  assert.equal(setAsideType('rental_license'), true);
  assert.equal(setAsideType('not_a_case'), true);
  assert.equal(setAsideType('notice_of_violation'), false);
});

/* ------------------------------------------------------------ the work order */

t('the work order lists our repairs, then the tenant’s items to check, never paperwork', () => {
  const items = [
    item({ description: 'Smoke detector missing', location: 'Bedroom 2', due_on: '2026-12-10' }),
    item({ description: 'Clean the stove', responsible: 'tenant', due_on: '2026-12-31' }),
    item({ description: 'Send the boiler certificate', paperwork: true }),
    item({ description: 'Broken window', action: 'Replace pane', due_on: '2026-12-31' }),
    item({ description: 'Already done', state: 'fixed' }),
  ];
  const text = orderText({ kind: 'city', category: 'housing', ref_no: 'HCE-UC-2026-000101', issuer: 'Sample City' }, items);
  assert.match(text, /^CITY VIOLATION – Housing code – Sample City – case HCE-UC-2026-000101/);
  assert.match(text, /Due by 2026-12-10\./);
  assert.match(text, /1\. \[Bedroom 2\] Smoke detector missing \(due 2026-12-10\)/);
  assert.match(text, /2\. Broken window – Replace pane/);
  assert.match(text, /TENANT’S ITEMS[^\n]*\n1\. Clean the stove/);
  assert.doesNotMatch(text, /boiler certificate/);
  assert.doesNotMatch(text, /Already done/);
  assert.equal(orderDue(items), '2026-12-10');
  const s8 = orderText({ kind: 'section8', category: 'annual', issuer: 'Sample Housing Authority' }, [item({ description: 'Outlet cover' })]);
  assert.match(s8, /^SECTION 8 FAILED INSPECTION – Sample Housing Authority/);
});

t('a long case is cut so a phone can show it, pointing to the letter', () => {
  const many = Array.from({ length: 80 }, (_, i) => item({ description: `Deficiency number ${i + 1} with a long description of what to do` }));
  const text = orderText({ kind: 'city', category: 'housing' }, many);
  assert.ok(text.length <= 3800);
  assert.match(text, /more items on the letter attached/);
});

t('AppWork’s status words are read as a state', () => {
  assert.equal(orderState('Completed'), 'completed');
  assert.equal(orderState('closed'), 'completed');
  assert.equal(orderState('Cancelled'), 'cancelled');
  assert.equal(orderState('In Progress'), 'open');
  assert.equal(orderState(null), 'open');
});


/* ------------------------------------------------------------ a letter as read */

t('a reading is cleaned: bad dates dropped, a notice’s fine is a threat, hours stay hours', () => {
  const d = cleanDocument({ pages: '1-2', doc_type: 'notice_of_violation', kind: 'city', category: 'housing', letter_date: '2026-12-01',
    inspection_date: '12/01/2026', fine_amount: 7500, fine_threat: 'Up to $100 per day', ref_no: ' HCE-UC-2026-000101 ',
    items: [
      { description: 'Smoke detector missing', comply_text: '24 HRS', comply_days: 1, responsible: 'owner', paperwork: false },
      { description: 'Clean the stove', comply_text: '30 DAYS', responsible: 'tenant' },
      { description: '   ' },
      { description: 'Broken window', responsible: 'landlord', due_on: '2026-13-01' },
    ], unsure: ['the unit number', 7, null] });
  assert.equal(d.inspection_date, null, 'not a YYYY-MM-DD day');
  assert.equal(d.fine_cents, null); assert.equal(d.fine_threat, 'Up to $100 per day');
  assert.equal(d.ref_no, 'HCE-UC-2026-000101');
  assert.equal(d.items.length, 3, 'an item with no words is dropped');
  assert.deepEqual([d.items[0].comply_hours, d.items[0].comply_days], [24, null], 'hours beat a day count');
  assert.equal(d.items[1].comply_days, 30); assert.equal(d.items[1].responsible, 'tenant');
  assert.equal(d.items[2].responsible, 'owner', 'an unknown answer is the owner’s'); assert.equal(d.items[2].due_on, null);
  assert.deepEqual(d.unsure, ['the unit number']);
});

t('a fine notice’s amount is money; a Section 8 letter never carries a fine; unknown types are set aside', () => {
  assert.equal(cleanDocument({ doc_type: 'fine_notice', kind: 'city', fine_amount: 1400 }).fine_cents, 140000);
  const s8 = cleanDocument({ doc_type: 's8_fail', fine_amount: 50, abated_from: '2027-01-01', category: 'weird' });
  assert.equal(s8.kind, 'section8', 'the kind follows the type when missing');
  assert.equal(s8.fine_cents, null); assert.equal(s8.abated_from, '2027-01-01'); assert.equal(s8.category, 'annual');
  assert.equal(cleanDocument({ doc_type: 'fine_notice', kind: 'city', abated_from: '2027-01-01' }).abated_from, null);
  const x = cleanDocument({ doc_type: 'summons' });
  assert.equal(x.doc_type, 'not_a_case'); assert.equal(x.kind, null);
});

/* ------------------------------------------------------------ the morning email */

t('the email lists late first (most late on top), then due soon; nothing to say is no email', () => {
  const c = (id: string, x: Partial<Parameters<typeof digest>[0][number]>) => ({ id, kind: 'city' as const, label: id, address: '', due: null,
    late: false, dueSoon: false, daysLate: 0, stage: 'work_ordered' as const, follow: null, abated: false, ...x });
  const d = digest([c('a', { late: true, daysLate: 2 }), c('b', { late: true, daysLate: 9 }), c('c', { dueSoon: true, due: '2026-12-12' }),
    c('d', { dueSoon: true, due: '2026-12-10' }), c('e', {})])!;
  assert.deepEqual(d.late.map((x) => x.id), ['b', 'a']);
  assert.deepEqual(d.soon.map((x) => x.id), ['d', 'c']);
  assert.equal(digest([c('e', {})]), null);
});

t('the letter reader\'s answer shape has no "text or nothing" fields: the AI service refuses too many', () => {
  // 31 fields typed ['string', 'null'] or anyOf [..., null] stopped every letter on live (Dec 10 2026):
  // "Schemas contains too many parameters with union types". Walk every node and count them.
  const unions: string[] = [];
  const walk = (node: any, path: string) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.type) || Array.isArray(node.anyOf) || Array.isArray(node.oneOf)) unions.push(path);
    for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`);
  };
  walk(LETTER_SCHEMA, '$');
  assert.deepEqual(unions, []);
  // Every field the reader must give is listed, so it never leaves one out.
  const doc: any = (LETTER_SCHEMA.properties.documents as any).items;
  assert.deepEqual([...doc.required].sort(), Object.keys(doc.properties).sort());
  const item: any = doc.properties.items.items;
  assert.deepEqual([...item.required].sort(), Object.keys(item.properties).sort());
});

t('an empty answer is nothing, and counts and amounts given as text are read', () => {
  const d = cleanDocument({ pages: '1', doc_type: 'fine_notice', kind: 'city', category: '', issuer_name: '', unit: '', letter_date: '',
    due_from: '', fine_amount: '$1,400.00', fine_threat: '', abated_from: '',
    items: [{ code: '', description: 'Smoke detector', action: '', location: '', responsible: 'owner', paperwork: false,
      comply_text: '', comply_days: '21', comply_hours: '', due_on: '' },
      { description: 'No heat', comply_text: '', comply_days: '', comply_hours: '24' },
      { description: 'Odd count', comply_days: '2.5', comply_hours: 'soon' }] });
  assert.equal(d.issuer_name, null); assert.equal(d.unit, null); assert.equal(d.letter_date, null); assert.equal(d.due_from, null);
  assert.equal(d.fine_cents, 140000); assert.equal(d.fine_threat, null);
  assert.deepEqual([d.items[0].code, d.items[0].action, d.items[0].comply_days, d.items[0].comply_hours, d.items[0].due_on], [null, null, 21, null, null]);
  assert.deepEqual([d.items[1].comply_days, d.items[1].comply_hours], [null, 24]);
  assert.deepEqual([d.items[2].comply_days, d.items[2].comply_hours], [null, null], 'not a whole count');
  assert.equal(cleanDocument({ doc_type: 's8_fail', kind: '' }).kind, 'section8', 'an empty kind follows the type');
});

t('email lists from Setup are checked, lower-cased and kept once', () => {
  assert.deepEqual(emailList('Office@Example.com; second@example.com,\nOFFICE@example.com'),
    { ok: ['office@example.com', 'second@example.com'], bad: [] });
  assert.deepEqual(emailList('not-an-email, someone@example.com').bad, ['not-an-email']);
  assert.deepEqual(emailList(''), { ok: [], bad: [] });
});

t('the tenant on the letter is matched to Rent Manager’s by words, not their order', () => {
  assert.equal(tenantMatch('Dana Q. Example', 'Example, Dana'), 'same');
  assert.equal(tenantMatch('DANA EXAMPLE', 'Dana Example-Sample'), 'same', 'case and a double surname');
  assert.equal(tenantMatch('José Ejemplo', 'Jose Ejemplo'), 'same', 'accents');
  assert.equal(tenantMatch('Robin Example', 'Example, Casey'), 'partly', 'a shared surname is for a person to judge');
  assert.equal(tenantMatch('Robin Sample', 'Casey Example'), 'differs');
  assert.equal(tenantMatch('', 'Casey Example'), 'no_name');
  assert.equal(tenantMatch('Example', 'Casey Example'), 'same', 'a one-word name on the letter');
});

t('a tenant’s phone and email come from the primary contact first', () => {
  const c = contactOf([
    { IsPrimary: false, Email: 'other@example.com', PhoneNumbers: [{ StrippedPhoneNumber: '8605550199' }] },
    { IsPrimary: true, Email: ' Tenant@Example.com ', PhoneNumbers: [{ PhoneNumber: '1 (860) 555-0101', StrippedPhoneNumber: '18605550101' }] },
  ]);
  assert.deepEqual(c, { phone: '(860) 555-0101', email: 'tenant@example.com' });
  assert.deepEqual(contactOf([{ Email: 'not an email', PhoneNumbers: [{ PhoneNumber: 'ext 12' }] }]), { phone: 'ext 12', email: null });
  assert.deepEqual(contactOf(null), { phone: null, email: null });
});

t('a finished order’s notes are what people wrote, never AppWork’s AI or blank events', () => {
  const notes = orderNotes([
    { event_name: 'created', description: 'Fix the smoke detector', datetime: '2026-12-01' },
    { event_name: 'comment', description: '  Replaced detector in bedroom 2  ', created_by: 'A Technician', datetime: '2026-12-02' },
    { event_name: 'comment', description: 'Summary of the job', created_by: 'AppWork AI' },
    { event_name: 'completed', description: '' },
    { event_name: 'Completed', description: 'Could not get into the basement' },
  ]);
  assert.deepEqual(notes.map((x) => x.text), ['Replaced detector in bedroom 2', 'Could not get into the basement']);
  assert.equal(orderNotes(null as any).length, 0);
});

t('a finished order sets each repair: no note means done, an item the notes skip is asked about', () => {
  const ids = ['a', 'b', 'c'];
  const none = wordsFromOrder(ids, [], null);
  assert.deepEqual([...none.values()].map((x) => x.word), ['fixed', 'fixed', 'fixed']);
  const notes = [{ at: null, by: null, text: 'Fixed the outlet. No access to the basement.' }];
  const read = wordsFromOrder(ids, notes, [{ n: '1', word: 'fixed', note: 'Fixed the outlet' }, { n: '2', word: 'not_done', note: 'No access' },
    { n: '9', word: 'fixed', note: 'no such item' }, { n: '3', word: 'maybe', note: '' }]);
  assert.equal(read.get('a')!.word, 'fixed');
  assert.equal(read.get('b')!.word, 'not_done'); assert.equal(read.get('b')!.note, 'No access');
  assert.equal(read.get('c')!.word, 'unclear', 'a word the reader made up is unclear');
  assert.equal(wordsFromOrder(ids, notes, null).get('a')!.word, 'unclear', 'no reading: ask');
  assert.equal(needsSetting({ state: 'open', order_word: 'not_done' }), true);
  assert.equal(needsSetting({ state: 'open', order_word: 'unclear', order_checked_at: '2026-12-10T10:00:00Z' }), false, 'a person settled it');
  assert.equal(needsSetting({ state: 'fixed', order_word: 'unclear' }), false);
  assert.equal(needsSetting({ state: 'open', order_word: 'fixed' }), false);
  const shape = JSON.stringify(ORDER_ITEMS_SCHEMA);
  assert.equal(/"type":\[/.test(shape) || /anyOf|oneOf/.test(shape), false, 'no union types in the answer shape');
});

t('a case asks for a call to re-inspect once the work is done, when the day passed, and again after a quiet week', () => {
  const c = { kind: 'city' as const, received_on: '2026-11-01' };
  assert.deepEqual(callFor('work_done', c, '2026-12-14', 7), { why: 'done', since: null });
  assert.deepEqual(callFor('result_due', { ...c, reinspect_on: '2026-12-10' }, '2026-12-14', 7), { why: 'missed', since: '2026-12-10' });
  assert.equal(callFor('reinspect_requested', { ...c, reinspect_requested_on: '2026-12-10' }, '2026-12-14', 7), null, 'called four days ago: wait');
  assert.deepEqual(callFor('reinspect_requested', { ...c, reinspect_requested_on: '2026-12-07' }, '2026-12-14', 7), { why: 'again', since: '2026-12-07' });
  assert.equal(callFor('work_ordered', c, '2026-12-14', 7), null);
  assert.equal(callFor('work_done', c, '2026-12-14', 7, true), null, 'an item of ours still open (paperwork): not complete, no call yet');
  assert.equal(callFor('reinspect_scheduled', { ...c, reinspect_on: '2026-12-20' }, '2026-12-14', 7), null);
});

t('an appeal is asked for while the work is not complete, counted from the citation, and tracked once filed', () => {
  const open = [{ state: 'open', responsible: 'owner', due_on: '2026-12-01' }] as any;
  const done = [{ state: 'fixed', responsible: 'owner', due_on: '2026-12-01' }] as any;
  const c = { kind: 'city' as const, received_on: '2026-11-01', cited_on: '2026-12-08' };
  assert.deepEqual(appealOf(c, open, 10, '2026-12-14'), { state: 'to_file', due: '2026-12-18', late: false });
  assert.deepEqual(appealOf(c, open, 10, '2026-12-19'), { state: 'to_file', due: '2026-12-18', late: true });
  assert.equal(appealOf(c, done, 10, '2026-12-14'), null, 'work complete: nothing to appeal');
  assert.equal(appealOf({ ...c, cited_on: null }, open, 10, '2026-12-14'), null, 'no citation');
  assert.equal(appealOf({ ...c, kind: 'section8' }, open, 10, '2026-12-14'), null, 'Section 8 has no citations');
  assert.equal(appealOf({ ...c, appeal_filed_on: '2026-12-10' }, done, 10, '2026-12-14')?.state, 'filed', 'a filed appeal is tracked even once the work is done');
  assert.equal(appealOf({ ...c, appeal_filed_on: '2026-12-10', appeal_hearing_on: '2027-01-05' }, open, 10, '2026-12-14')?.state, 'hearing');
  assert.equal(appealOf({ ...c, appeal_filed_on: '2026-12-10', appeal_result: 'reduced' }, open, 10, '2026-12-14')?.state, 'decided');
  assert.equal(appealOf({ ...c, closed_on: '2026-12-12' }, open, 10, '2026-12-14'), null);
});

t('a sender’s records link takes the street alone, and a phone its ten digits', () => {
  const tpl = 'https://example.invalid/search?q={address}';
  assert.equal(lookupUrl(tpl, { address: '100 Park Avenue Unit 4A, Hartford' }), 'https://example.invalid/search?q=100%20Park%20Avenue');
  assert.equal(lookupUrl(tpl, { address: '36 Forest St #2' }), 'https://example.invalid/search?q=36%20Forest%20St');
  assert.equal(lookupUrl(tpl, { address: null }), null);
  assert.equal(lookupUrl('https://example.invalid/r/{ref}', { ref_no: 'HCE 26/1' }), 'https://example.invalid/r/HCE%2026%2F1');
  assert.equal(lookupUrl('http://example.invalid/{address}', { address: '1 Main St' }), null, 'https only');
  assert.equal(phoneDigits('(860) 555-0101'), '8605550101');
  assert.equal(phoneDigits('1-860-555-0101 ext. 204'), '8605550101');
  assert.equal(phoneDigits('555-0101'), null);
});

t('a case’s notes are its history’s notes: the notes field is no longer written, and what it held moved into note events', () => {
  const src = readFileSync('lib/compliance-violations-actions.ts', 'utf8');
  const fields = src.slice(src.indexOf('const TEXT_FIELDS'), src.indexOf('function caseFields'));
  assert.ok(!/\['notes', /.test(fields), 'notes is not a field a person sets');
  assert.ok(/kind: 'note', text: t/.test(src), 'Add a note writes a note event');
  const sql = readFileSync('scripts/sql/2027-01-27-compliance-violation-notes.sql', 'utf8');
  assert.ok(/insert into public\.compliance_vio_events \(case_id, at, by, kind, text\)\s+select c\.id, c\.created_at, c\.created_by, 'note'/.test(sql));
  assert.ok(/update public\.compliance_vio_cases set notes = null where notes is not null;/.test(sql));
});

t('a work order goes on the unit as Rent Manager and AppWork name it, never a guess from the letter\'s short name', () => {
  // One Rent Manager property with several buildings: AppWork has each unit by Rent Manager's name.
  const units = [{ id: 1, number: '10-B6' }, { id: 2, number: '12-B6' }, { id: 3, number: '14-B6' }, { id: 4, number: '12-A1', external_id: '901' }, { id: 5, number: 'Common' }];
  // The letter said "B6" at 12 Sample Street; the case's Rent Manager unit is 12-B6.
  assert.equal(awUnitFor(units, { unit_name: 'B6', rm_unit_id: 900, rm_unit_name: '12-B6' })?.id, 2);
  assert.equal(awUnitFor(units, { unit_name: 'B6', rm_unit_id: 900, rm_unit_name: '12-b06' })?.id, 2);
  // "B6" alone is three units: none is picked.
  assert.equal(awUnitFor(units, { unit_name: 'B6', rm_unit_id: null, rm_unit_name: null }), null);
  // The unit typed on the case wins when AppWork has it (the building's common unit, say).
  assert.equal(awUnitFor(units, { unit_name: 'common', rm_unit_id: 900, rm_unit_name: '12-B6' })?.id, 5);
  // A full name typed with other spacing or zeros still finds its one unit.
  assert.equal(awUnitFor(units, { unit_name: '14 - B06', rm_unit_id: null, rm_unit_name: null })?.id, 3);
  // AppWork's external_id, where it holds Rent Manager's UnitID.
  assert.equal(awUnitFor(units, { unit_name: 'A1', rm_unit_id: 901, rm_unit_name: null })?.id, 4);
  assert.equal(awUnitFor(units, { unit_name: 'Z9', rm_unit_id: 999, rm_unit_name: '99-Z9' }), null);
});

t('each file chosen is judged on its own: one too big or of the wrong kind does not stop the others', () => {
  const pdf = (size: number) => ({ name: 'scan.pdf', size, type: 'application/pdf' });
  assert.equal(letterFileProblem(pdf(320_000)), null);
  assert.equal(letterFileProblem(pdf(LETTER_MAX_BYTES)), null, 'exactly the limit is fine');
  assert.match(letterFileProblem(pdf(21_542_254))!, /20\.6 MB, over the 20 MB limit/);
  assert.match(letterFileProblem(pdf(LETTER_MAX_BYTES + 1))!, /20\.1 MB/, 'never "20.0 MB, over the 20 MB limit"');
  assert.match(letterFileProblem({ name: 'a.heic', size: 10, type: 'image/heic' })!, /Only PDFs/);
  const src = readFileSync('lib/compliance-violations-actions.ts', 'utf8');
  const start = src.slice(src.indexOf('export async function startLetters'), src.indexOf('export async function readLetter'));
  assert.ok(/if \(refused\) \{ docs\.push\(\{ refused \}\); continue; \}/.test(start), 'a refused file is answered in its place and the loop goes on');
});

t('the same file twice: the letter is the one on a case, not an earlier copy; moving it moves only that case’s letters', () => {
  const d = (id: string, status: string, case_id: string | null, created_at: string) => ({ id, status, case_id, created_at, file_name: 'x.pdf' });
  assert.equal(theLetterItself([d('copy', 'set_aside', 'c1', '2026-12-01'), d('real', 'filed', 'c1', '2026-12-02')])?.id, 'real');
  assert.equal(theLetterItself([d('copy', 'set_aside', null, '2026-12-01'), d('waiting', 'read', null, '2026-12-02')])?.id, 'waiting');
  assert.equal(theLetterItself([]), null);
  const docs = [{ filed_case_id: 'a' }, { filed_case_id: 'b' }, { set_aside: 'a license' }] as any;
  assert.deepEqual(movedLetters(docs, 'a', 'c'), [{ filed_case_id: 'c' }, { filed_case_id: 'b' }, { set_aside: 'a license' }]);
});

t('a unit given with its word ("Unit 13", "Apt. 1A", "#2", "1st floor") finds the same Rent Manager unit as without it', () => {
  const units: UnitRow[] = [{ rm_location_id: 1, rm_unit_id: 1, property_id: 'p', name: '12-13', street: '12 Sample Street Unit 13' },
    { rm_location_id: 1, rm_unit_id: 2, property_id: 'p', name: '12-1A', street: '12 Sample Street Unit 1A' }, { rm_location_id: 1, rm_unit_id: 3, property_id: 'p', name: '12-2', street: '12 Sample Street Unit 2' }];
  for (const [hint, id] of [['13', 1], ['Unit 13', 1], ['Apt. 1A', 2], ['#2', 3], ['unit #2', 3]] as const) assert.equal(matchUnit('12 Sample Street', hint, units).unit?.rm_unit_id, id, hint);
  assert.equal(splitAddress('12 Sample Street', '1st floor').unit, '1st');
  assert.equal(splitAddress('12 Sample Street', 'Unit').unit, null, 'the word alone is no unit');
});

t('a unit written the letter’s way finds the one Rent Manager unit it means; AI’s pick counts only when the letter agrees', () => {
  let id = 1;
  const at = (loc: number, street: string, names: string[]): UnitRow[] => names.map((n) => ({ rm_location_id: loc, rm_unit_id: id++, property_id: street, name: `${/^\d+/.exec(street)![0]}-${n}`, street: `${street} Unit ${n}` }));
  const units = [...at(1, '12 Sample Street', ['A01', 'A02', 'B01', 'C02']), ...at(1, '100 Example Avenue', ['201', '206', 'A8', 'A9', 'B3', 'B10', 'C3']), ...at(2, '9 Hawthorne Street', ['4', '5', '1A', 'A1', '2B', 'B2'])];
  const by = (address: string, unit: string | null) => matchUnit(address, unit, units).unit?.name ?? null;
  assert.equal(by('12 Sample St. C-2, Hartford, CT 06106', 'C-2'), '12-C02', 'a dash and no leading zero, run on after the street');
  assert.equal(by('100 Example Avenue 201, Hartford, CT 06106', '201'), '100-201');
  assert.equal(by('100 EXAMPLE AV', '#APT 206'), '100-206', 'two unit words, and Av');
  assert.equal(by('100 Example Ave', 'Unit 3-B'), '100-B3', 'number before letter');
  assert.equal(by('100 Example Ave', 'B10 & Common Areas'), '100-B10');
  assert.equal(by('100 Example Ave', 'A8 and A9'), null, 'two units are no single unit');
  assert.equal(by('100 Example Ave', '#ENTIRE BLD'), null);
  assert.equal(by('100 Example Ave', 'Apt 411'), null, 'never the nearest one');
  assert.equal(by('9 Hawthorne St', 'B-02'), null, 'both 2B and B2 are there: a person says which');
  assert.equal(by('9 Hawthorne St', '1-A'), '9-1A', 'written exactly, it is that one');
  assert.equal(by('9 HAWTHORN', 'Apartment 5'), null, 'a street spelled another way is AI’s to find');
  const u = (name: string) => units.find((x) => x.name === name)!;
  const says = { address: '9 HAWTHORN', unit: 'Apartment 5' };
  assert.equal(unitAgrees(says, u('9-5'), units), true);
  assert.equal(unitAgrees(says, u('9-4'), units), false, 'another unit');
  assert.equal(unitAgrees({ address: '11 HAWTHORN', unit: '5' }, u('9-5'), units), false, 'another house number');
  assert.equal(unitAgrees({ address: '100 Example Ave', unit: '100-B3' }, u('100-A8'), units), false, 'a saved unit that is not the one named');
  assert.equal(unitsNamed('100-B3', units.filter((x) => x.name.startsWith('100-'))).length, 1, 'Rent Manager’s own name');
  assert.ok(!JSON.stringify(UNIT_SCHEMA).includes('anyOf') && !/"type":\[/.test(JSON.stringify(UNIT_SCHEMA)), 'no union types');
});

t('units are settled on filing and every morning, and never over a person’s choice', () => {
  const src = readFileSync('lib/compliance-violations-unit.ts', 'utf8');
  assert.ok(/\.update\(patch\)\.eq\('id', c\.id\)\.is\('rm_unit_id', null\)/.test(src), 'only a case that still has none');
  assert.ok(/sure: a\.sure && unitAgrees\(/.test(src), 'AI being sure is not enough');
  const run = readFileSync('lib/compliance-violations-run.ts', 'utf8');
  assert.ok(run.indexOf('settleUnits(db, null') > 0 && run.indexOf('settleUnits(db, null') < run.indexOf('out.hap = await'), 'before the payments, read by unit');
});

t('a case is flagged for a missing or wrong unit until it is fixed or accepted', () => {
  let id = 1;
  const at = (street: string, names: string[]) => names.map((n) => ({ rm_location_id: 1, rm_unit_id: id++, property_id: street, name: `${/^\d+/.exec(street)![0]}-${n}`, street: `${street} Unit ${n}` }));
  const units = [...at('48 Example Street', ['A11', 'B4']), ...at('46 Oak Street', ['101']), ...at('9 Hawthorne Street', ['5']), ...at('554 Upper Sample Hwy', ['B2'])];
  const flag = (address: string | null, unit_name: string | null, on: string | null, more = {}) => {
    const u = units.find((x) => x.name === on);
    return unitFlag({ closed_on: null, address, unit_name, rm_location_id: u?.rm_location_id ?? null, rm_unit_id: u?.rm_unit_id ?? null, unit_ok_at: null, ...more }, units)?.kind ?? null;
  };
  assert.equal(flag('48 Example St', '#ENTIRE BLD', null), 'none');
  assert.equal(flag('48 Example Street B4', '48-b4', '48-A11'), 'unit', 'the case names another unit');
  assert.equal(flag('48 Example Street B4', '48-B4', '48-B4'), null);
  assert.equal(flag('46 Elder Street Unit 101, Hartford, CT 06106', '46-101', '46-101'), 'street', 'another street with the same number');
  assert.equal(flag('48 Oak St', '46-101', '46-101'), 'street', 'another house number');
  assert.equal(flag('9 HAWTHORN', '9-5', '9-5'), null, 'a street misspelled by a letter is the same street');
  assert.equal(flag('554 Uper Sample Highway Apt B-2, Hartford, CT 06109', '554-B2', '554-B2'), null);
  assert.equal(flag(null, '9-5', '9-5'), null, 'no address, nothing to compare');
  assert.equal(flag('48 Example St', '#ENTIRE BLD', null, { unit_ok_at: '2026-12-29T00:00:00Z' }), null, 'accepted');
  assert.equal(flag('48 Example St', null, null, { closed_on: '2026-12-29' }), null, 'closed');
  const act = readFileSync('lib/compliance-violations-actions.ts', 'utf8');
  assert.ok(/if \(!reason\) return \{ ok: false, error: 'Say why the unit is right\.' \}/.test(act), 'a reason is required on the server');
  assert.ok(/unit_ok_why: null, unit_ok_at: null, unit_ok_by: null/.test(act), 'a changed unit or address is looked at again');
});

t('a work order waits for the Rent Manager unit, on the page and on the server', () => {
  const src = readFileSync('lib/compliance-violations-actions.ts', 'utf8');
  const make = src.slice(src.indexOf('export async function createWorkOrder'), src.indexOf('async function attachLetters'));
  assert.ok(/if \(c\.rm_unit_id == null \|\| c\.rm_location_id == null\) return \{ ok: false/.test(make));
  assert.ok(make.indexOf('c.rm_unit_id == null') < make.indexOf('awCreateOrder('), 'before anything is sent');
  assert.ok(/disabled=\{!ordersOn \|\| !r\.rm_unit_id\}/.test(readFileSync('app/compliance/violations/[id]/CaseView.tsx', 'utf8')));
});

console.log(`\nall passed (${n})`);
