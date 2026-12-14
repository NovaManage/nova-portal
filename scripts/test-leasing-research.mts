/**
 * Leasing: the reading of 24 months of the leasing inbox (lib/leasing-research-core.ts), on invented mail.
 * Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { countThread, gapWords, gatherKnowledge, keepFacts, monthQuery, monthsBack, namesIn, nextMonth, outOfHours, redact, sideOf, threadForModel, type Mail } from '../lib/leasing-research-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const OWN = 'nova.test';
// Zillow's own system address (a company, not a person), put together so it reads as what it is.
const ZILLOW = (box: string) => `${box}${'@'}convo.zillow.com`;
const M = (from: string, at: string, text: string, headers: Record<string, string> = {}): Mail => ({ from, to: 'x', at: new Date(at), text, headers });

check('24 months, oldest first, ending with this month; Gmail asked a month at a time', () => {
  const m = monthsBack('2026-12-10', 24);
  assert.equal(m.length, 24);
  assert.equal(m[0], '2025-01-01');
  assert.equal(m[23], '2026-12-01');
  assert.equal(nextMonth('2026-12-01'), '2027-01-01');
  assert.equal(monthQuery('2026-02-01'), 'after:2026/02/01 before:2026/03/01 -in:chats -in:spam -in:trash');
});
check('who wrote: the team, Zillow passing on a renter, automated mail, or someone outside', () => {
  assert.equal(sideOf(M('Avery <avery@nova.test>', '2026-01-01', ''), OWN), 'team');
  assert.equal(sideOf(M(`Zillow Rentals <${ZILLOW('rentals')}>`, '2026-01-01', ''), OWN), 'zillow');
  assert.equal(sideOf(M('no-reply@bank.test', '2026-01-01', ''), OWN), 'automated');
  assert.equal(sideOf(M('news@shop.test', '2026-01-01', '', { 'list-unsubscribe': '<x>' }), OWN), 'automated');
  assert.equal(sideOf(M('Jordan <jordan@mail.test>', '2026-01-01', ''), OWN), 'outside');
});
check('office hours are weekdays 9 to 5 in New York', () => {
  assert.equal(outOfHours(new Date('2026-12-09T15:00:00Z')), false); // Wed 10 AM
  assert.equal(outOfHours(new Date('2026-12-09T23:30:00Z')), true);  // Wed 6:30 PM
  assert.equal(outOfHours(new Date('2026-12-12T15:00:00Z')), true);  // Sat
});
check('a conversation counted: the first answer after the renter first wrote, and when it came in', () => {
  const c = countThread([
    M(`Zillow <${ZILLOW('x')}>`, '2026-12-09T23:30:00Z', 'Is it available?'),
    M('Avery <avery@nova.test>', '2026-12-10T14:42:00Z', 'Yes it is.'),
    M('Jordan <j@mail.test>', '2026-12-10T15:00:00Z', 'Great, Friday?'),
  ], OWN);
  assert.deepEqual(c, { messages: 3, inbound: 2, outbound: 1, first_in_at: '2026-12-09T23:30:00.000Z', first_reply_minutes: 912, after_hours: true, zillow: true, candidate: true });
  const unanswered = countThread([M('Jordan <j@mail.test>', '2026-12-10T15:00:00Z', 'Hello?')], OWN);
  assert.equal(unanswered.first_reply_minutes, null);
  const internal = countThread([M('a@nova.test', '2026-12-10T15:00:00Z', 'note'), M('no-reply@bank.test', '2026-12-10T16:00:00Z', 'statement')], OWN);
  assert.equal(internal.candidate, false);
});
check('names, emails, phones, links and addresses are taken out before Claude reads anything', () => {
  const names = namesIn(['"Jordan Sample" <jordan@mail.test>', 'Leasing Team <leasing@nova.test>']);
  assert.deepEqual(names.sort(), ['Jordan', 'Sample']);
  const t = redact('Hi Jordan, call me at (860) 555-0100 or jordan@mail.test. I saw 12 Example Street Apt 3 on www.example.com — $1,250 ok? Ref 12345678.', names);
  assert.equal(t, 'Hi [name], call me at [phone] or [email]. I saw [address] on [link] — $1,250 ok? Ref [number].');
});
check('the conversation Claude reads names sides, never people, with the time between messages', () => {
  const t = threadForModel([
    M('"Jordan Sample" <jordan@mail.test>', '2026-12-10T15:00:00Z', 'Hi, is the 2 bed open? Jordan'),
    M('Avery <avery@nova.test>', '2026-12-10T16:12:00Z', 'Hi Jordan, yes! Avery\n\nOn Wed, Jordan wrote:\n> Hi, is the 2 bed open?'),
  ], OWN);
  assert.match(t, /^RENTER \(office hours\): Hi, is the 2 bed open\? \[name\]/);
  assert.match(t, /TEAM \(\+1h 12m\): Hi \[name\], yes! \[name\]/);
  assert.doesNotMatch(t, /Jordan|Avery|mail\.example/);
  assert.equal(gapWords(3 * 86_400_000 + 2 * 3_600_000), '3d 2h');
});
check('only the schema’s fields are kept, redacted again and cut to length', () => {
  const f = keepFacts({ prospect: true, topics: ['price', 'nonsense'], paraphrase_team: 'Hi Jordan, call 860-555-0100 about 12 Example Street', extra: 'dropped',
    requirements: [{ kind: 'income', stated: 'income 3x the rent' }, { kind: 'weird', stated: 'x' }] }, ['Jordan']);
  assert.equal(f.prospect, true);
  assert.deepEqual(f.topics, ['price']);
  assert.equal(f.paraphrase_team, 'Hi [name], call about');
  assert.equal((f as any).extra, undefined);
  assert.deepEqual(f.requirements, [{ kind: 'income', stated: 'income 3x the rent' }, { kind: 'other', stated: 'x' }]);
});

/* ------------------------------------------------------------------ Dec 14 2026: what each building comes with */

check('the team’s words keep the building’s street (not its unit) and its links; a renter’s keep neither', () => {
  const t = threadForModel([
    M('"Jordan Sample" <jordan@mail.test>', '2026-12-10T15:00:00Z', 'I live at 4 Home Street Apt 2, is heat included? See www.mine.test'),
    M('Avery <avery@nova.test>', '2026-12-10T16:00:00Z', 'Hi Jordan, at 12 Example Street Apt 3 heat is included. Apply at https://apply.example.test/nova'),
  ], OWN);
  assert.match(t, /RENTER[^\n]*\[address\][^\n]*\[link\]/);
  assert.match(t, /TEAM[^\n]*at 12 Example Street heat is included\. Apply at https:\/\/apply\.example\.test\/nova/);
  assert.doesNotMatch(t, /Apt 3|Home Street/);
});
check('what the team said about buildings is kept: known topics only, no phone, email or name; a link stays', () => {
  const f: any = keepFacts({ prospect: true,
    buildings: [{ street: '12 Example Street #3', city: 'Hartford', facts: [{ topic: 'heat', said: 'Heat included, ask Jordan at 860-555-0100' }, { topic: 'income', said: '3x rent' }] },
      { street: 'the big building', city: 'Hartford', facts: [{ topic: 'parking', said: 'Lot' }] }],
    general: [{ topic: 'application', said: 'Apply online at https://apply.example.test' }, { topic: 'pets', said: 'no' }] }, ['Jordan']);
  assert.deepEqual(f.buildings, [{ street: '12 Example Street', city: 'Hartford', facts: [{ topic: 'heat', said: 'Heat included, ask at' }] }]);
  assert.deepEqual(f.general, [{ topic: 'application', said: 'Apply online at https://apply.example.test' }]);
  const tenant: any = keepFacts({ prospect: false, general: [{ topic: 'other', said: 'Rent is due by the 10th' }],
    buildings: [{ street: '12 Example St', city: 'Hartford', facts: [{ topic: 'heat', said: 'Heat is out' }] }] });
  assert.deepEqual([tenant.buildings, tenant.general], [[], []], 'what a tenant was told is not kept');
});
check('statements gathered by building and topic, matched by street in the same city, newest first', () => {
  const places = [{ id: 'p1', property_id: 'prop1', street: '12 Example St', city: 'Hartford' }, { id: 'p2', property_id: 'prop2', street: '12 Example St', city: 'New Britain' }];
  const g = gatherKnowledge([
    { month: '2025-03-01', facts: { prospect: true, buildings: [{ street: '12 Example Street', city: 'Hartford', facts: [{ topic: 'heat', said: 'Tenant pays heat' }] }], general: [] } },
    { month: '2026-10-01', facts: { prospect: true, buildings: [{ street: '12 example st', city: 'hartford', facts: [{ topic: 'heat', said: 'Heat included' }] }],
      general: [{ topic: 'application_fee', said: '$50 per adult' }] } },
    { month: '2026-11-01', facts: { prospect: true, buildings: [{ street: '99 Nowhere Rd', city: 'Hartford', facts: [{ topic: 'heat', said: 'x' }] }] } },
    // A tenant's conversation: what they were told is about living there, never kept for renters.
    { month: '2026-11-01', facts: { prospect: false, buildings: [{ street: '12 Example St', city: 'Hartford', facts: [{ topic: 'heat', said: 'Heat is out, a fix is coming' }] }],
      general: [{ topic: 'other', said: 'Rent is due by the 10th' }] } },
  ], places) as any[];
  assert.equal(g.length, 2);
  const heat = g.find((x) => x.topic === 'heat');
  assert.equal(heat.place_id, 'p1', 'never the same street in another city');
  assert.equal(heat.property_id, 'prop1');
  assert.deepEqual(heat.said.map((x: any) => x.said), ['Heat included', 'Tenant pays heat']);
  assert.equal(heat.count, 2);
  assert.equal(g.find((x) => x.topic === 'application_fee').place_id, null);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll leasing inbox reading checks passed.');
