/**
 * Leasing: the shared rules (lib/leasing-core.ts): adding a lead by hand, spotting a duplicate,
 * the Today queue and the first-contact stamp. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import {
  checkNewLead, inboxAlertDue, likelySame, queue, median, fmtWait, stampFirstContact, normPhone, fmtPhone, cleanName, isStage, MANUAL_SOURCES,
} from '../lib/leasing-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const NOW = new Date('2026-12-04T15:00:00Z');

check('a walk-in with a name and a phone is a lead; the phone is kept as ten digits', () => {
  const r = checkNewLead({ name: '  Alma   Reyes ', phone: '(555) 201-0147', source: 'walk_in' }, NOW);
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.lead.name, 'Alma Reyes'); assert.equal(r.lead.phone, '5552010147'); assert.equal(r.lead.received_at, NOW.toISOString()); }
});
check('a lead needs some way to know who it is', () => {
  const r = checkNewLead({ source: 'phone' }, NOW);
  assert.deepEqual(r, { ok: false, error: 'Give at least a name, a phone number or an email.' });
});
check('a phone with too few digits or a bad email is refused, in words', () => {
  assert.equal((checkNewLead({ phone: '201-0147', source: 'phone' }, NOW) as any).error, 'The phone number needs ten digits.');
  assert.equal((checkNewLead({ email: 'alma@', source: 'email' }, NOW) as any).error, 'That email address doesn’t look right.');
});
check('Zillow is not a source a person picks: those come from the inbox', () => {
  assert.equal(checkNewLead({ name: 'Dana Marsh', source: 'zillow' }, NOW).ok, false);
  assert.ok(!MANUAL_SOURCES.some((s) => s.key === 'zillow'));
});
check('a lead can be dated earlier (the walk-in this morning), not later', () => {
  const r = checkNewLead({ name: 'Dana Marsh', source: 'walk_in', received_at: '2026-12-04T13:30:00Z' }, NOW);
  assert.ok(r.ok && r.lead.received_at === '2026-12-04T13:30:00.000Z');
  assert.equal(checkNewLead({ name: 'Dana Marsh', source: 'walk_in', received_at: '2026-12-05T13:30:00Z' }, NOW).ok, false);
});
check('the same phone or email for the same property is flagged as likely the same person', () => {
  const leads = [
    { id: 'a', phone: '5552010147', email: null, property_id: 'p1', stage: 'contacted' as const },
    { id: 'b', phone: null, email: 'iris@example.com', property_id: 'p2', stage: 'new' as const },
    { id: 'c', phone: '5550000000', email: null, property_id: 'p1', stage: 'lost' as const },
  ];
  assert.equal(likelySame(leads, { phone: '5552010147', email: null, property_id: 'p1' })?.id, 'a');
  assert.equal(likelySame(leads, { phone: '5552010147', email: null, property_id: 'p2' }), null, 'another property is another lead');
  assert.equal(likelySame(leads, { phone: null, email: 'iris@example.com', property_id: 'p2' })?.id, 'b');
  assert.equal(likelySame(leads, { phone: '5550000000', email: null, property_id: 'p1' }), null, 'a lost lead is not in the way');
  assert.equal(likelySame(leads, { phone: '5552010147', email: null, property_id: null })?.id, 'a', 'no property chosen: their open lead anywhere');
  assert.equal(likelySame([{ ...leads[0], property_id: null }], { phone: '5552010147', email: null, property_id: 'p2' })?.id, 'a', 'their open lead has no property yet');
});
check('Today: new oldest first and late past the target; replies waiting; follow-ups gone quiet', () => {
  const L = (id: string, stage: any, received: string, last: string, waiting: string | null = null) =>
    ({ id, stage, received_at: received, first_contact_at: null, last_activity_at: last, waiting_since: waiting });
  const q = queue([
    L('n1', 'new', '2026-12-04T14:45:00Z', '2026-12-04T14:45:00Z'),
    L('n2', 'new', '2026-12-04T12:00:00Z', '2026-12-04T12:00:00Z'),
    L('w1', 'contacted', '2026-12-01T12:00:00Z', '2026-12-04T14:00:00Z', '2026-12-04T14:00:00Z'),
    L('f1', 'contacted', '2026-11-28T12:00:00Z', '2026-12-01T12:00:00Z'),
    L('f2', 'contacted', '2026-12-03T12:00:00Z', '2026-12-03T20:00:00Z'),
    L('x', 'lost', '2026-11-28T12:00:00Z', '2026-11-29T12:00:00Z', '2026-11-29T12:00:00Z'),
  ], NOW, { targetMin: 60, followDays: 2 });
  assert.deepEqual(q.fresh.map((x) => [x.lead.id, x.minutes, x.late]), [['n2', 180, true], ['n1', 15, false]]);
  assert.deepEqual(q.waiting.map((x) => x.id), ['w1']);
  assert.deepEqual(q.follow.map((x) => x.id), ['f1']);
});
check('first contact is stamped once, when a lead leaves New (not when it is lost unanswered)', () => {
  assert.equal(stampFirstContact({ stage: 'new', first_contact_at: null }, 'contacted', 'T1'), 'T1');
  assert.equal(stampFirstContact({ stage: 'contacted', first_contact_at: 'T1' }, 'booked', 'T2'), 'T1');
  assert.equal(stampFirstContact({ stage: 'new', first_contact_at: null }, 'lost', 'T1'), null);
});
check('helpers: median, waits, phones, names, stages', () => {
  assert.equal(median([]), null); assert.equal(median([5, 1, 3]), 3); assert.equal(median([1, 2, 3, 10]), 3);
  assert.equal(fmtWait(14), '14 min'); assert.equal(fmtWait(190), '3 h 10 min'); assert.equal(fmtWait(120), '2 h'); assert.equal(fmtWait(2880), '2 days');
  assert.equal(normPhone('+1 555 201 0147'), '5552010147'); assert.equal(fmtPhone('5552010147'), '(555) 201-0147');
  assert.equal(cleanName('N/A'), null); assert.ok(isStage('booked')); assert.ok(!isStage('nope'));
});


check('a failed scheduled inbox read emails the Overseer once a day; a busy or not-set-up read never does (owner, Dec 15 2026)', () => {
  const failed = { ok: false };
  assert.equal(inboxAlertDue(failed, null, '2027-01-05'), true, 'the first failure');
  assert.equal(inboxAlertDue(failed, '2027-01-04', '2027-01-05'), true, 'a new day');
  assert.equal(inboxAlertDue(failed, '2027-01-05', '2027-01-05'), false, 'already told today');
  assert.equal(inboxAlertDue({ ok: false, busy: true }, null, '2027-01-05'), false, 'another run was reading');
  assert.equal(inboxAlertDue({ ok: false, setup: true }, null, '2027-01-05'), false, 'not set up yet');
  assert.equal(inboxAlertDue({ ok: true }, null, '2027-01-05'), false, 'it worked');
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
