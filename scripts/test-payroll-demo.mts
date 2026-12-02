/**
 * The test run's state is the real one's shape, or it is nothing.
 *
 * The sandbox works by handing the guide its own state instead of the run's, so every
 * field the reducer writes has to be the field `loadGuide` reads. A typo here would not
 * throw — the step would simply never move, which is the worst way for this to fail.
 *
 * Run with: npm run test:demo
 */
import assert from 'node:assert/strict';
import { applyDemoAct, DEMO_SAYS, type DemoAct } from '../lib/payroll-demo.ts';
import { PHASES } from '../lib/payroll.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const FP = 'preview-register|contractor_ns:100';
const go = (acts: DemoAct[], from: any = {}) =>
  acts.reduce((s, a) => applyDemoAct(s, a, FP, 'Avery Ostrom'), from);

check('every phase names real steps, and every step belongs to exactly one phase', () => {
  const all = PHASES.flatMap((p) => p.steps);
  assert.equal(new Set(all).size, all.length, 'a step is in two phases');
  assert.deepEqual(all, ['start', 'review', 'tubs', 'entry', 'register', 'figures', 'tovi', 'process', 'post', 'gl', 'pay', 'wire', 'close']);
  assert.equal(PHASES.length, 4);
  for (const p of PHASES) assert.ok(p.blurb.length > 20, `${p.key} needs a blurb`);
});

check('a tick is written where the guide reads its checklist, and untick removes it', () => {
  const on = go([{ kind: 'tick', key: 'weekly_time_card', on: true, note: null }]);
  assert.equal(on.checklist.weekly_time_card.done, true);
  assert.equal(on.checklist.weekly_time_card.by, 'Avery Ostrom');
  // A skip carries its reason, as the real one does.
  const skipped = go([{ kind: 'tick', key: 'cts_submit', on: true, note: ' not this run ' }]);
  assert.equal(skipped.checklist.cts_submit.note, 'not this run');
  const off = go([{ kind: 'tick', key: 'weekly_time_card', on: false }], on);
  assert.equal(off.checklist.weekly_time_card, undefined);
});

check('confirming the figures is stamped with the run’s fingerprint, so it can go stale', () => {
  const s = go([{ kind: 'figures' }]);
  assert.equal(s.steps.figures.fingerprint, FP);
  assert.equal(s.steps.figures.done_by, 'Avery Ostrom');
  assert.ok(Date.parse(s.steps.figures.done_at) > 0);
});

check('The approver’s link, then his approval, land on the one place the steps read', () => {
  const sent = go([{ kind: 'tovi_link' }]);
  assert.equal(sent.tovi.by_link, true);
  assert.ok(sent.tovi.sent_at);
  assert.equal(sent.tovi.approved_at, undefined);          // waiting, not approved
  const ok = go([{ kind: 'tovi_approved', note: 'fine' }], sent);
  assert.equal(ok.tovi.note, 'fine');
  assert.equal(ok.tovi.fingerprint, FP);
  assert.ok(ok.tovi.sent_at, 'approving must not lose that it was sent');
});

check('processed and the tie-out acknowledgement use the fields Step 7 reads', () => {
  const s = go([{ kind: 'processed' }, { kind: 'ack_diffs' }]);
  assert.ok(s.processed.at);
  assert.equal(s.processed.by, 'Avery Ostrom');
  assert.equal(s.tieAck.fingerprint, FP);
});

check('a bill marked paid reads as paid to Step 9, and unticking clears it', () => {
  const paid = go([{ kind: 'bill_paid', id: '19632', paid: true, note: null }]);
  assert.equal(paid.payments['19632'].paid, true);
  assert.ok(paid.payments['19632'].manual, 'a hand-marked bill must say so');
  assert.ok(paid.paymentsCheckedAt);
  const back = go([{ kind: 'bill_paid', id: '19632', paid: false }], paid);
  assert.equal(back.payments['19632'].paid, false);
  assert.equal(back.payments['19632'].manual, null);
});

check('an override is stamped and can be taken off again', () => {
  const on = go([{ kind: 'override', step: 'figures', reason: 'checked by hand' }]);
  assert.equal(on.steps.figures.override.reason, 'checked by hand');
  assert.equal(on.steps.figures.override.fingerprint, FP);
  const off = go([{ kind: 'clear_override', step: 'figures' }], on);
  assert.equal(off.steps.figures.override, undefined);
});

check('nothing the reducer writes reaches outside the sandbox’s own shape', () => {
  const s = go([{ kind: 'pull' }, { kind: 'send_review' }, { kind: 'upload_cts' },
    { kind: 'upload_register' }, { kind: 'post_all' }, { kind: 'close' }]);
  // The pretended reads are kept under their own names, never mistaken for the real ones.
  for (const k of ['demoPulledAt', 'demoSentReviewAt', 'demoCtsAt', 'demoRegisterAt', 'demoPostedAt', 'demoClosedAt']) {
    assert.ok(s[k], `${k} not recorded`);
  }
  assert.equal(s.closed_at, undefined, 'a test run must not write the run’s own closing');
});

check('the state handed in is never mutated: a sandbox act returns a new state', () => {
  const before = { checklist: { a: { done: true } } };
  const frozen = JSON.stringify(before);
  go([{ kind: 'tick', key: 'b', on: true }], before);
  assert.equal(JSON.stringify(before), frozen);
});

check('every act has something to say in the test run’s history', () => {
  const kinds: DemoAct['kind'][] = ['tick', 'pull', 'send_review', 'upload_cts', 'upload_register', 'figures',
    'tovi_link', 'tovi_sent', 'tovi_approved', 'processed', 'ack_diffs', 'post_all', 'bill_paid', 'close',
    'override', 'clear_override'];
  for (const k of kinds) assert.ok(DEMO_SAYS[k] && DEMO_SAYS[k].length > 4, k);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
