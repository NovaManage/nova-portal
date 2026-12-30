/**
 * Leasing: outcomes from Rent Manager and calls from Telebroad (lib/leasing-sync-core.ts), on
 * invented prospects, calls and leads. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { nyToIso, overlaps, advance, callOf, callTitle, leadForCall, matchProspects, outcomeOf, prospectOf, fillFromRm, PROSPECT_FIELDS, type Prospect,
  beforeTime, OUT_OF_RUN_TIME, OUTCOMES_LAST_START_MS, stepTimes, SYNC_LIMIT_MS, SYNC_PLAN, SYNC_STOP_MS, textsBackOff, type SyncStep } from '../lib/leasing-sync-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const STAGES = new Map([[1, 'Guest Card'], [2, 'Application Completed'], [3, 'Screening Completed'], [4, 'Lease Published'],
  [5, 'Lease Completed'], [6, 'Ready for Move In'], [7, 'Application Approved'], [8, 'Application Denied']]);

check('a prospect’s contacts give its emails and ten-digit phones; its stage is named from its own location', () => {
  const p = prospectOf({ ProspectID: 31, PropertyID: 18, CreateDate: '2026-11-04T09:34:21', ApplicationDate: '2026-11-03T00:00:00',
    ProspectStatus: 'Prospect', CurrentProspectStageID: 7,
    Contacts: [{ Email: ' Renter.One@Example.com ', PhoneNumbers: [{ PhoneNumber: ' (555)201-0147', StrippedPhoneNumber: '5552010147' }] },
      { Email: '', PhoneNumbers: [{ StrippedPhoneNumber: '15552010199' }] }] }, 12, STAGES);
  assert.deepEqual([p.emails, p.phones, p.stage, p.applied, p.created], [['renter.one@example.com'], ['5552010147', '5552010199'], 'Application Approved', '2026-11-03', '2026-11-04']);
});
check('no stage (-1) is no stage', () => {
  assert.equal(prospectOf({ ProspectID: 1, PropertyID: 1, CurrentProspectStageID: -1 }, 12, STAGES).stage, null);
});

check('a guest card that hasn’t applied is no outcome yet', () => {
  assert.deepEqual(outcomeOf({ stage: 'Guest Card', status: 'Prospect', applied: null }), { stage: null, denied: false });
});
check('an application date or a completed application or screening is Applied', () => {
  assert.equal(outcomeOf({ stage: null, status: 'Prospect', applied: '2026-11-10' }).stage, 'applied');
  assert.equal(outcomeOf({ stage: 'Application Completed', status: 'Prospect', applied: null }).stage, 'applied');
  assert.equal(outcomeOf({ stage: 'Screening Completed', status: 'Prospect', applied: null }).stage, 'applied');
});
check('approved, a lease published or completed, or ready to move in is Approved', () => {
  for (const s of ['Application Approved', 'Lease Published', 'Lease Completed', 'Ready for Move In']) assert.equal(outcomeOf({ stage: s, status: 'Prospect', applied: null }).stage, 'approved', s);
});
check('denied still applied, and says so', () => {
  assert.deepEqual(outcomeOf({ stage: 'Application Denied', status: 'Prospect', applied: '2026-11-10' }), { stage: 'applied', denied: true });
});
check('a Customer is a tenant now: Moved in', () => {
  assert.equal(outcomeOf({ stage: null, status: 'Customer', applied: null }).stage, 'moved');
});

check('a lead only moves forward', () => {
  assert.equal(advance('contacted', 'applied'), 'applied');
  assert.equal(advance('approved', 'applied'), null);
  assert.equal(advance('applied', 'applied'), null);
  assert.equal(advance('moved', 'approved'), null);
  assert.equal(advance('new', null), null);
});
check('a lead marked lost comes back when Rent Manager shows it applied', () => {
  assert.equal(advance('lost', 'applied'), 'applied');
});

const P = (o: Partial<Prospect>): Prospect => ({ location_id: 12, prospect_id: 1, property_id: 18, created: '2026-11-05', applied: null,
  stage: null, status: 'Prospect', emails: [], phones: [], ...o });
const L = (id: string, o: Partial<{ email: string | null; phone: string | null; received_at: string; location_id: number | null }> = {}) =>
  ({ id, email: null, phone: null, received_at: '2026-11-01T14:00:00Z', location_id: 12, ...o });

check('a lead is its prospect by email, else by phone', () => {
  const m = matchProspects([L('a', { email: 'a@example.com' }), L('b', { phone: '5552010147' })],
    [P({ prospect_id: 1, emails: ['a@example.com'] }), P({ prospect_id: 2, phones: ['5552010147'] })]);
  assert.deepEqual(m.map((x) => [x.lead_id, x.prospect.prospect_id, x.by]), [['a', 1, 'email'], ['b', 2, 'phone']]);
});
check('a renter who rents at another location is still the lead’s prospect (owner, Dec 8 2026)', () => {
  const m = matchProspects([L('a', { phone: '5552010147' })], [P({ location_id: 3, prospect_id: 9, phones: ['5552010147'] })]);
  assert.deepEqual(m.map((x) => [x.lead_id, x.prospect.location_id, x.prospect.prospect_id]), [['a', 3, 9]]);
});
check('a prospect at the lead’s own location comes before one at another', () => {
  const m = matchProspects([L('a', { phone: '5552010147' })],
    [P({ location_id: 3, prospect_id: 9, phones: ['5552010147'] }), P({ location_id: 12, prospect_id: 4, phones: ['5552010147'] })]);
  assert.deepEqual(m.map((x) => [x.prospect.location_id, x.prospect.prospect_id]), [[12, 4]]);
});
check('a lead the portal moved to another location keeps the new prospect, not the one left Lost (owner, Dec 30 2026)', () => {
  const people = [P({ location_id: 12, prospect_id: 4, emails: ['a@example.com'], status: 'Lost' }), P({ location_id: 3, prospect_id: 9, emails: ['a@example.com'], created: '2026-12-30' })];
  const m = matchProspects([L('a', { email: 'a@example.com' })], people, new Map([['a', '3:9']]));
  assert.deepEqual(m.map((x) => [x.prospect.location_id, x.prospect.prospect_id]), [[3, 9]]);
  // Without the pin the lead's own location wins, which is why the pin is kept.
  assert.deepEqual(matchProspects([L('a', { email: 'a@example.com' })], people).map((x) => x.prospect.prospect_id), [4]);
});
check('a prospect that moved in comes before one that only applied at the lead’s own location (owner, Dec 8 2026)', () => {
  const m = matchProspects([L('a', { phone: '5552010147' })],
    [P({ location_id: 3, prospect_id: 9, phones: ['5552010147'], status: 'Customer' }), P({ location_id: 12, prospect_id: 4, phones: ['5552010147'], status: 'Prospect' })]);
  assert.deepEqual(m.map((x) => [x.prospect.location_id, x.prospect.prospect_id]), [[3, 9]]);
});
check('the outcomes read asks Rent Manager for every field a prospect is read from (Dec 9 2026)', () => {
  const asked = new Set(PROSPECT_FIELDS.split(','));
  for (const f of ['ProspectID', 'PropertyID', 'ProspectStatus', 'CurrentProspectStageID', 'ApplicationDate', 'CreateDate', 'MoveInDate', 'Name', 'FirstName', 'LastName', 'Contacts'])
    assert.ok(asked.has(f), f);
});
check('a tenant’s name, email and move-in day come with the prospect', () => {
  const p = prospectOf({ ProspectID: 5, PropertyID: 18, Name: 'Ada Example', ProspectStatus: 'Customer', MoveInDate: '2026-09-11T00:00:00',
    Contacts: [{ Email: 'Ada@Example.com', PhoneNumbers: [{ StrippedPhoneNumber: '5552010147' }] }] }, 12, STAGES);
  assert.deepEqual([p.name, p.email, p.moved_on], ['Ada Example', 'ada@example.com', '2026-09-11']);
});
check('a lead with no property yet may match any location', () => {
  assert.equal(matchProspects([L('a', { email: 'a@example.com', location_id: null })], [P({ location_id: 3, emails: ['a@example.com'] })]).length, 1);
});
check('a prospect made more than 30 days before the lead is an earlier inquiry, not this one', () => {
  assert.equal(matchProspects([L('a', { email: 'a@example.com' })], [P({ created: '2026-09-15', emails: ['a@example.com'] })]).length, 0);
  assert.equal(matchProspects([L('a', { email: 'a@example.com' })], [P({ created: '2026-10-15', emails: ['a@example.com'] })]).length, 1);
});
check('one person, two leads: the prospect is the latest lead before it was made', () => {
  const m = matchProspects([L('old', { email: 'a@example.com', received_at: '2026-10-20T10:00:00Z' }), L('new', { email: 'a@example.com', received_at: '2026-11-02T10:00:00Z' })],
    [P({ created: '2026-11-05', emails: ['a@example.com'] })]);
  assert.deepEqual(m.map((x) => x.lead_id), ['new']);
});
check('email beats phone when two prospects could be the lead (a shared family phone)', () => {
  const m = matchProspects([L('a', { email: 'a@example.com', phone: '5552010147' })],
    [P({ prospect_id: 1, phones: ['5552010147'] }), P({ prospect_id: 2, emails: ['a@example.com'] })]);
  assert.deepEqual(m.map((x) => [x.prospect.prospect_id, x.by]), [[2, 'email']]);
});

check('an incoming call: the caller is the outside number, the dialled number is the line', () => {
  const c = callOf({ id: '1796.3', time: '2026-12-07T10:02:00-05:00', direction: 'incoming', from: '15552010147', to: '201', toName: 'Front desk',
    dialled: '15550100100', status: 'answered', talkSec: 184 })!;
  assert.deepEqual([c.outside_number, c.line, c.at, c.agent_name, c.talk_sec], ['5552010147', '5550100100', '2026-12-07T15:02:00.000Z', 'Front desk', 184]);
});
check('an outgoing call: the number called is the outside number', () => {
  assert.equal(callOf({ id: '1', time: '2026-12-07T10:02:00-05:00', direction: 'outgoing', from: '201', to: '5552010147', status: 'answered' })!.outside_number, '5552010147');
});
check('internal calls and short codes are not calls with renters', () => {
  assert.equal(callOf({ id: '1', time: '2026-12-07T10:02:00-05:00', direction: 'internal', from: '201', to: '202', status: 'answered' }), null);
  assert.equal(callOf({ id: '1', time: '2026-12-07T10:02:00-05:00', direction: 'incoming', from: '611', to: '201', status: 'answered' }), null);
});
check('the timeline says what happened on a call', () => {
  assert.equal(callTitle({ direction: 'incoming', status: 'answered', talk_sec: 184 }), 'Called in, 3 min');
  assert.equal(callTitle({ direction: 'incoming', status: 'missed', talk_sec: 0 }), 'Called; missed');
  assert.equal(callTitle({ direction: 'incoming', status: 'voicemail', talk_sec: 20 }), 'Called and left a voicemail');
  assert.equal(callTitle({ direction: 'outgoing', status: 'answered', talk_sec: 4 }), 'Called them; no answer');
});
check('a call goes to the open lead with that phone, else the latest within a year', () => {
  const leads = [{ id: 'old', phone: '5552010147', stage: 'lost' as const, received_at: '2026-06-01T10:00:00Z' },
    { id: 'open', phone: '5552010147', stage: 'contacted' as const, received_at: '2026-05-01T10:00:00Z' }];
  assert.equal(leadForCall(leads, { outside_number: '5552010147', at: '2026-12-01T10:00:00Z' })?.id, 'open');
  assert.equal(leadForCall([leads[0]], { outside_number: '5552010147', at: '2026-12-01T10:00:00Z' })?.id, 'old');
  assert.equal(leadForCall(leads, { outside_number: '5552010148', at: '2026-12-01T10:00:00Z' }), null);
  assert.equal(leadForCall([leads[0]], { outside_number: '5552010147', at: '2026-05-01T10:00:00Z' }), null);
});

check('a New York time is the right instant in winter and in summer', () => {
  assert.equal(nyToIso('2026-12-09', '14:30'), '2026-12-09T19:30:00.000Z');
  assert.equal(nyToIso('2026-07-09', '9:05'), '2026-07-09T13:05:00.000Z');
  assert.equal(nyToIso('2026-12-09', '25:00'), null);
  assert.equal(nyToIso('', '10:00'), null);
});
check('a showing that touches another only at its end does not clash; one inside it does', () => {
  const taken = [{ start: '2026-12-09T15:00:00Z', end: '2026-12-09T15:30:00Z' }];
  assert.equal(overlaps(taken, '2026-12-09T15:30:00Z', '2026-12-09T16:00:00Z').length, 0);
  assert.equal(overlaps(taken, '2026-12-09T15:15:00Z', '2026-12-09T15:45:00Z').length, 1);
});

/* The five-minute sync's time (Dec 7 2026: the texts read ran past Vercel's 280 s on every run for an hour,
   and none of those runs recorded that it stopped). */
const ORDER: SyncStep[] = ['phone', 'email', 'calendar', 'texts', 'outcomes', 'english'];
check('every step of the sync has a time to stop, in the order they run, and the run answers inside Vercel’s limit', () => {
  assert.deepEqual(Object.keys(SYNC_PLAN).sort(), [...ORDER].sort());
  let last = 0;
  for (const s of ORDER) {
    const p = SYNC_PLAN[s];
    assert.ok(p.soft <= p.hard, `${s}: its slow part stops before the run stops waiting for it`);
    assert.ok(p.hard > last, `${s}: after the step before it`);
    assert.ok(p.hard <= SYNC_STOP_MS, `${s}: inside the run's stop`);
    last = p.hard;
  }
  // Time left after the stop to write down a stopped read and answer.
  assert.ok(SYNC_LIMIT_MS - SYNC_STOP_MS >= 15_000);
  const t = stepTimes(1_000_000, 'texts');
  assert.deepEqual(t, { until: 1_000_000 + SYNC_PLAN.texts.soft, hard: 1_000_000 + SYNC_PLAN.texts.hard });
});
check('Rent Manager’s login is handed back before the run stops waiting for outcomes, and outcomes start with time to read', () => {
  assert.ok(SYNC_PLAN.outcomes.soft < SYNC_PLAN.outcomes.hard);
  assert.ok(SYNC_PLAN.outcomes.soft - OUTCOMES_LAST_START_MS >= 30_000);
});
check('a texts read stopped for time doesn’t wait an hour; a refused one does', () => {
  assert.equal(textsBackOff({ status: 'failed', error: OUT_OF_RUN_TIME }), false);
  assert.equal(textsBackOff({ status: 'failed', error: 'The Telebroad API key was refused for /sms/conversations (it needs the messages:read permission).' }), true);
  assert.equal(textsBackOff({ status: 'done', error: null }), false);
  assert.equal(textsBackOff(null), false);
});

const waits: Promise<void>[] = [];
const later = (name: string, fn: () => Promise<void>) => waits.push(fn().then(() => console.log('ok  ', name), (e: any) => { failures++; console.log('FAIL', name, '—', e.message); }));
later('a step still going at its time is no longer waited for', async () => {
  const t = Date.now();
  const r = await beforeTime(new Promise(() => {}), t + 50);
  assert.deepEqual(r, { done: false });
  assert.ok(Date.now() - t < 1000);
});
later('a step that finishes in time gives its answer; one that fails passes its failure on', async () => {
  assert.deepEqual(await beforeTime(Promise.resolve({ ok: true }), Date.now() + 1000), { done: true, value: { ok: true } });
  await assert.rejects(beforeTime(Promise.reject(new Error('Telebroad could not be reached')), Date.now() + 1000), /Telebroad/);
});
later('a step whose time has already gone is not waited for at all', async () => {
  assert.deepEqual(await beforeTime(new Promise(() => {}), Date.now() - 5), { done: false });
});

check('a lead that moved in takes the tenant\'s name, email and property from Rent Manager (owner, Dec 8 2026)', () => {
  const p = { name: 'Lemon Tester', email: 'lemon@example.com', phones: ['5550100'] };
  // A calendar lead with a misspelt first name only, no email and no property.
  assert.deepEqual(fillFromRm({ name: 'Wemon', email: null, phone: '5550100', property_id: null }, p, 'prop-a', false),
    { name: 'Lemon Tester', email: 'lemon@example.com', property_id: 'prop-a' });
  // A full name and an email already there stay; the property changes only when it moves in now.
  assert.deepEqual(fillFromRm({ name: 'Lemon Q Tester', email: 'other@example.com', phone: '5550100', property_id: 'prop-b' }, p, 'prop-a', false), {});
  assert.deepEqual(fillFromRm({ name: 'Lemon Q Tester', email: 'other@example.com', phone: '5550100', property_id: 'prop-b' }, p, 'prop-a', true), { property_id: 'prop-a' });
  assert.deepEqual(fillFromRm({ name: null, email: null, phone: null, property_id: null }, { name: null, email: null, phones: [] }, null, true), {});
});

await Promise.all(waits);

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
