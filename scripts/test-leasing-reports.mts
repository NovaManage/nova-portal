/**
 * Leasing reports (lib/leasing-reports-core.ts): how far each lead got, the breakdowns, and the
 * insights, on invented leads. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { breakdown, insights, monthOf, reached, summarize, type RLead } from '../lib/leasing-reports-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const L = (id: string, o: Partial<RLead> = {}): RLead => ({ id, source: 'zillow', property_id: 'p1', property_name: 'Elm Court', agent_id: null, agent_name: null,
  stage: 'new', lost_reason: null, received_at: '2026-11-10T14:00:00Z', first_contact_at: null, ...o });
const NOW = new Date('2026-12-07T17:00:00Z');

check('a lead reaches its stage now; a lost one the furthest its timeline or showings took it', () => {
  const far = reached([L('a', { stage: 'applied' }), L('b', { stage: 'lost', lost_reason: 'Price too high' }), L('c', { stage: 'lost', lost_reason: 'x' })],
    [{ lead_id: 'b', to: 'booked' }, { lead_id: 'b', to: 'lost' }], [{ lead_id: 'c', status: 'showed', starts_at: '2026-11-12T15:00:00Z', agent_id: null }]);
  assert.deepEqual([far.get('a'), far.get('b'), far.get('c')], ['applied', 'booked', 'showed']);
});
check('a first answer is at least Contacted, whatever the stage says', () => {
  assert.equal(reached([L('a', { stage: 'lost', lost_reason: 'x', first_contact_at: '2026-11-10T14:20:00Z' })], [], []).get('a'), 'contacted');
});
check('a line counts leads, answer times and how far they got', () => {
  const leads = [L('a', { first_contact_at: '2026-11-10T14:20:00Z', stage: 'moved' }), L('b', { first_contact_at: '2026-11-10T16:00:00Z', stage: 'showed' }),
    L('c', { stage: 'lost', lost_reason: 'x' })];
  const r = summarize('all', 'All', leads, reached(leads, [], []), 60);
  assert.deepEqual([r.leads, r.answered, r.medianAnswerMin, r.inTarget, r.showed, r.applied, r.moved, r.lost], [3, 2, 70, 1, 2, 1, 1, 1]);
});
check('a breakdown groups and puts the biggest first', () => {
  const leads = [L('a', { source: 'phone' }), L('b'), L('c')];
  assert.deepEqual(breakdown(leads, reached(leads, [], []), 60, (l) => [l.source, l.source]).map((r) => [r.key, r.leads]), [['zillow', 2], ['phone', 1]]);
});
check('months are New York months: 1 AM UTC on Dec 1 is still November', () => {
  assert.equal(monthOf('2026-12-01T01:00:00Z'), '2026-11');
});

const many = (n: number, f: (i: number) => Partial<RLead>) => Array.from({ length: n }, (_, i) => L(`${f.name}${Math.random()}`, f(i)));
check('a fast answer that goes with more showings is said, with the numbers', () => {
  const fast = many(20, (i) => ({ first_contact_at: '2026-11-10T14:10:00Z', stage: i < 10 ? 'showed' : 'contacted' }));
  const slow = many(20, (i) => ({ first_contact_at: '2026-11-10T18:00:00Z', stage: i < 4 ? 'showed' : 'contacted' }));
  const leads = [...fast, ...slow];
  const got = insights({ leads, far: reached(leads, [], []), targetMin: 60, showings: [], calls: [], units: [], now: NOW });
  assert.equal(got[0].title, 'Answering within the target goes with 30 points more showings');
  assert.match(got[0].line, /50% of the 20 leads/);
});
check('groups too small to compare say nothing; with nothing to say, it says so', () => {
  const leads = many(5, () => ({ first_contact_at: '2026-11-10T14:10:00Z' }));
  const got = insights({ leads, far: reached(leads, [], []), targetMin: 60, showings: [], calls: [], units: [], now: NOW });
  assert.deepEqual(got.map((x) => x.title), ['Nothing stands out yet']);
});
check('a property with units to offer and few leads is named', () => {
  const units = [1, 2, 3].map(() => ({ property_id: 'p2', property_name: 'Birch Row', available: true, offered: true }));
  const got = insights({ leads: [L('a', { property_id: 'p2', received_at: '2026-12-01T14:00:00Z' })], far: new Map(), targetMin: 60, showings: [], calls: [], units, now: NOW });
  assert.equal(got[0].title, 'Birch Row: 3 units to offer, 1 lead in 30 days');
});
check('the leading lost reason, no-shows and unanswered leasing-line calls are each said', () => {
  const leads = many(20, (i) => ({ stage: 'lost', lost_reason: i < 12 ? 'Price too high' : 'Rented elsewhere', first_contact_at: '2026-11-10T14:10:00Z' }));
  const showings = Array.from({ length: 10 }, (_, i) => ({ lead_id: 'x', status: (i < 3 ? 'no_show' : 'showed') as any, starts_at: '2026-11-12T15:00:00Z', agent_id: null }));
  const calls = Array.from({ length: 12 }, (_, i) => ({ at: '2026-11-12T15:00:00Z', direction: 'incoming' as const, status: i < 4 ? 'missed' : 'answered', talk_sec: 60, leasing_queue: true, lead_id: null }));
  const titles = insights({ leads, far: reached(leads, [], []), targetMin: 60, showings, calls, units: [], now: NOW }).map((x) => x.title);
  assert.ok(titles.includes('“Price too high” is why 60% of lost leads were lost'), titles.join(' | '));
  assert.ok(titles.includes('30% of showings were no-shows'));
  assert.ok(titles.includes('33% of calls to the leasing line weren’t answered'));
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
