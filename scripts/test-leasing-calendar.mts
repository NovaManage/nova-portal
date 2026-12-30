/**
 * Leasing: the showings typed on the leasing calendar by hand (lib/leasing-calendar-core.ts), on
 * invented renters, numbers and addresses. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { layDay } from '../components/ui/time-grid-lay.ts';
import { agentName, agentOf, agentShowingOf, blocksTime, CALENDAR_FLOOR, fromDescription, otherEventOf, parseShowingTitle, showingOf, unitFor } from '../lib/leasing-calendar-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

check('name, units and phone, the way the team writes them', () => {
  assert.deepEqual(parseShowingTitle('Pat Renter 166-304, 65-302 (555) 201-0147'), { name: 'Pat Renter', units: ['166-304', '65-302'], phone: '5552010147' });
  assert.deepEqual(parseShowingTitle('Lee 4-2n, 100-209 555-201-0148 '), { name: 'Lee', units: ['4-2N', '100-209'], phone: '5552010148' });
  assert.deepEqual(parseShowingTitle('Sam Q 17-b5 (555)-201-0149'), { name: 'Sam Q', units: ['17-B5'], phone: '5552010149' });
  assert.deepEqual(parseShowingTitle('Kim Renter 554-a2 Transfer 555-201-0150'), { name: 'Kim Renter', units: ['554-A2'], phone: '5552010150' });
  assert.deepEqual(parseShowingTitle('Dana 103-304 5552010151'), { name: 'Dana', units: ['103-304'], phone: '5552010151' });
});
check('a title with only a phone and units has no name; one with no phone still has its units', () => {
  assert.deepEqual(parseShowingTitle('(555) 201-0152 101-203, 59-202'), { name: null, units: ['101-203', '59-202'], phone: '5552010152' });
  assert.deepEqual(parseShowingTitle('Jo 101-203 '), { name: 'Jo', units: ['101-203'], phone: null });
});
check('a phone is never read as a unit, nor a unit’s last 1 as a country code', () => {
  assert.deepEqual(parseShowingTitle('Ash 7-211 (555)201-0154'), { name: 'Ash', units: ['7-211'], phone: '5552010154' });
  const t = parseShowingTitle('Ray 30-207 555-201-0153');
  assert.deepEqual(t.units, ['30-207']);
});
check('meetings and days off are not showings', () => {
  assert.deepEqual(parseShowingTitle('Morning meeting with the team'), { name: 'Morning meeting with the team', units: [], phone: null });
});

const CAL = 'leasing@nova.example.com';
const ev = (x: any) => ({ id: 'e1', summary: 'Pat Renter 166-304 (555) 201-0147', status: 'confirmed', eventType: 'default',
  start: { dateTime: '2026-12-09T12:00:00-05:00' }, end: { dateTime: '2026-12-09T12:30:00-05:00' },
  organizer: { email: CAL }, attendees: [{ email: CAL, responseStatus: 'accepted' }, { email: 'agent.one@nova.example.com' }], ...x });
check('a showing: made by the calendar, at a time, a unit or phone in the title', () => {
  const s = showingOf(ev({}), CAL);
  assert.deepEqual([s?.start, s?.end, s?.cancelled, s?.title.units], ['2026-12-09T17:00:00.000Z', '2026-12-09T17:30:00.000Z', false, ['166-304']]);
});
check('not a showing: repeating, all day, out of office, someone else’s, or no unit or phone', () => {
  assert.equal(showingOf(ev({ recurringEventId: 'r1' }), CAL), null);
  assert.equal(showingOf(ev({ start: { date: '2026-12-09' }, end: { date: '2026-12-10' } }), CAL), null);
  assert.equal(showingOf(ev({ eventType: 'outOfOffice' }), CAL), null);
  assert.equal(showingOf(ev({ organizer: { email: 'someone@nova.example.com' } }), CAL), null);
  assert.equal(showingOf(ev({ summary: 'Morning meeting' }), CAL), null);
  // Time blocked for other work is not a showing, so never a lead (owner, Dec 17 2026).
  for (const t of ['inspection 44-B4', 'Section 8 inspection 382-A1', '30-C9 Move in', '50-C8 move-in', '99-101 boiler', '183-C1 Walkthrough', '65-401 Court 80 Main st'])
    assert.equal(showingOf(ev({ summary: t }), CAL), null, t);
  assert.ok(showingOf(ev({ summary: '50-A5 Walk thru 555-201-0100' }), CAL), 'a walkthrough with a renter’s phone is a showing');
  assert.ok(showingOf(ev({ summary: '73-B06 Robin 555-201-0101 (WALK -IN)' }), CAL), 'a walk-in is a renter');
  assert.ok(blocksTime('Make ready 12-B4', null) && !blocksTime('Robin 7-T10', null));
});
check('a cancelled showing is read, to cancel it in the portal', () => {
  assert.equal(showingOf(ev({ status: 'cancelled' }), CAL)?.cancelled, true);
});
check('the agent is the one teammate invited; none when two or none are', () => {
  assert.deepEqual(agentOf(ev({}), CAL), { email: 'agent.one@nova.example.com', name: null });
  assert.equal(agentOf(ev({ attendees: [{ email: CAL }] }), CAL), null);
  assert.equal(agentOf(ev({ attendees: [{ email: 'a@nova.example.com' }, { email: 'b@nova.example.com' }] }), CAL), null);
  assert.equal(agentOf(ev({ attendees: [{ email: 'renter@example.com' }] }), CAL), null);
  assert.equal(agentName({ email: 'agent.one@nova.example.com', name: null }), 'Agent One');
  assert.equal(agentName({ email: 'x@nova.example.com', name: 'Agent Two' }), 'Agent Two');
});
check('a unit code that names two units: the lead’s property, else the one that can be offered, else none', () => {
  const units = [
    { id: 'u1', name: '99-304', property_id: 'p1', status: 'occupied' },
    { id: 'u2', name: '99-304', property_id: 'p2', status: 'vacant' },
    { id: 'u3', name: '17-B5', property_id: 'p3', status: 'occupied' },
  ];
  assert.equal(unitFor('17-b5', units, null)?.id, 'u3');
  assert.equal(unitFor('99-304', units, 'p1')?.id, 'u1');
  assert.equal(unitFor('99-304', units, null)?.id, 'u2');
  // Two open units with that code: a guess would book the wrong building.
  assert.equal(unitFor('99-304', [...units, { id: 'u4', name: '99-304', property_id: 'p4', status: 'vacant' }], null), null);
  assert.equal(unitFor('1-1', units, null), null);
});

const team = [
  { id: 'a1', name: 'Agent One', email: 'agent.one@nova.example.com' },
  { id: 'a2', name: 'Robin Two', email: 'robin.two@nova.example.com' },
];
check('the calendar’s other events: their agents by invite, else by first name; for everyone when neither', () => {
  const meet = otherEventOf(ev({ id: 'm1', summary: 'Weekly check-in', attendees: [{ email: CAL }, { email: 'agent.one@nova.example.com' }, { email: 'robin.two@nova.example.com', responseStatus: 'declined' }] }), CAL, team, new Set());
  assert.deepEqual([meet?.title, meet?.allDay, meet?.agentIds], ['Weekly check-in', false, ['a1']]);
  const off = otherEventOf(ev({ id: 'o1', summary: 'Robin off', attendees: [], start: { date: '2026-12-09' }, end: { date: '2026-12-10' } }), CAL, team, new Set());
  assert.deepEqual([off?.allDay, off?.agentIds, off?.start, off?.end], [true, ['a2'], '2026-12-09T05:00:00.000Z', '2026-12-10T05:00:00.000Z']);
  assert.deepEqual(otherEventOf(ev({ id: 'x', summary: 'Office closed', attendees: [] }), CAL, team, new Set())?.agentIds, []);
});
check('a day off is the agent its title names, whoever was invited; someone else’s blocks no one (Dec 8 2026)', () => {
  const all = [{ email: CAL }, { email: 'agent.one@nova.example.com' }, { email: 'robin.two@nova.example.com' }];
  const day = { start: { date: '2026-12-15' }, end: { date: '2026-12-22' }, transparency: 'transparent' };
  const other = otherEventOf(ev({ id: 'p1', summary: 'Casey Out of Office', attendees: all, ...day }), CAL, team, new Set());
  assert.deepEqual([other?.agentIds, other?.blocks], [[], false]);
  const rob = otherEventOf(ev({ id: 'p2', summary: 'Rob on Vacation', attendees: all, ...day }), CAL, team, new Set());
  assert.deepEqual([rob?.agentIds, rob?.blocks], [['a2'], true]);   // "Rob" is Robin's start, even shown as available
  const closed = otherEventOf(ev({ id: 'p3', summary: 'Office closed', attendees: [], ...day }), CAL, team, new Set());
  assert.deepEqual([closed?.agentIds, closed?.blocks], [[], true]);
  const fyi = otherEventOf(ev({ id: 'p4', summary: 'Rent reminders go out', attendees: [], transparency: 'transparent' }), CAL, team, new Set());
  assert.deepEqual([fyi?.agentIds, fyi?.blocks], [[], false]);
  const meet = otherEventOf(ev({ id: 'p5', summary: 'Weekly check-in', attendees: all }), CAL, team, new Set());
  assert.deepEqual([meet?.agentIds, meet?.blocks], [['a1', 'a2'], true]);
});
check('not shown again: a showing the portal holds, a cancelled event, a working-place marker', () => {
  assert.equal(otherEventOf(ev({}), CAL, team, new Set(['e1'])), null);
  assert.equal(otherEventOf(ev({ status: 'cancelled' }), CAL, team, new Set()), null);
  assert.equal(otherEventOf(ev({ eventType: 'workingLocation' }), CAL, team, new Set()), null);
});

/* Showings on the agents' own calendars (Dec 8 2026): booked by another teammate with the agent invited. */
const AG = 'agent.one@nova.example.com';
const aev = (x: any) => ev({ organizer: { email: 'office.two@nova.example.com' }, attendees: [{ email: 'office.two@nova.example.com' }, { email: AG }], ...x });
check('a title that starts with the unit has the name after it', () => {
  assert.deepEqual(parseShowingTitle('7-T10 Robin'), { name: 'Robin', units: ['7-T10'], phone: null });
});
check('the phone and name can be in the description', () => {
  assert.deepEqual(fromDescription('Renter:<br>Robin Example 555-201-0160<br>wants 2 bd'), { phone: '5552010160', name: 'Robin Example' });
  assert.deepEqual(fromDescription(null), { phone: null, name: null });
  const s = showingOf(ev({ summary: '166-304', description: 'Robin Example (555) 201-0161' }), CAL);
  assert.deepEqual([s?.title.phone, s?.title.name], ['5552010161', 'Robin Example']);
});
check('an agent’s calendar: a unit in the title, or a phone with a street or a known lead', () => {
  const none = new Set<string>();
  assert.deepEqual(agentShowingOf(aev({ summary: '7-T10 Robin', description: '' }), AG, CAL, none)?.title.units, ['7-T10']);
  assert.equal(agentShowingOf(aev({ summary: '7-T10 inspection', description: '' }), AG, CAL, none), null, 'blocked time on an agent’s calendar');
  const st = agentShowingOf(aev({ summary: 'Woodland street', description: 'Robin Example 555-201-0162' }), AG, CAL, none);
  assert.deepEqual([st?.title.phone, st?.title.name], ['5552010162', 'Robin Example']);
  assert.equal(agentShowingOf(aev({ summary: 'Pick up keys', description: 'Locksmith 555-201-0163' }), AG, CAL, none), null);
  assert.equal(agentShowingOf(aev({ summary: 'Robin', description: '555-201-0164' }), AG, CAL, new Set(['5552010164']))?.title.phone, '5552010164');
});
check('an agent’s calendar: never a meeting, a repeating event, the leasing calendar’s own, or an outsider’s', () => {
  const none = new Set<string>();
  assert.equal(agentShowingOf(aev({ summary: 'Conference call 555-201-0165 Main street' }), AG, CAL, none), null);
  assert.equal(agentShowingOf(aev({ summary: 'Zillow Calls', recurringEventId: 'r' }), AG, CAL, none), null);
  assert.equal(agentShowingOf(ev({}), AG, CAL, none), null);
  assert.equal(agentShowingOf(aev({ organizer: { email: 'someone@elsewhere.example.com' } }), AG, CAL, none), null);
  assert.equal(agentShowingOf(aev({ organizer: { email: AG }, summary: '166-304 Robin' }), AG, CAL, none)?.title.name, 'Robin');
});
check('nothing before November 2026 is brought in', () => {
  assert.equal(CALENDAR_FLOOR, '2026-11-01T04:00:00.000Z');
});

check('showings half an hour apart sit side by side, not on top of each other (owner, Dec 8 2026)', () => {
  // Three lines of words (name, time, place) need more than half an hour of the grid's height.
  const day = layDay([{ id: 'a', start: 600, end: 630, lines: 3.5 }, { id: 'b', start: 630, end: 660, lines: 3.5 }, { id: 'c', start: 720, end: 750, lines: 3.5 }]);
  const by = Object.fromEntries(day.map((e) => [e.id, e]));
  assert.notEqual(by.a.col, by.b.col);
  assert.equal(by.a.cols, 2); assert.equal(by.b.cols, 2);
  // An hour and a half later there is room again: alone, full width.
  assert.equal(by.c.cols, 1);
  // A block whose words fit its time still only takes its time.
  const two = layDay([{ id: 'x', start: 600, end: 690, lines: 3.5 }, { id: 'y', start: 690, end: 720, lines: 1 }]);
  assert.ok(two.every((e) => e.cols === 1));
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll leasing calendar checks passed.');
