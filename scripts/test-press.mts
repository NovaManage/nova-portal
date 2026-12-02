/**
 * A press shows it worked until the server has answered (lib/press, components/ui/PressFeedback),
 * and a page that follows the server asks it gently (lib/usePoll nextWait).
 *
 * Owner, Nov 24 2026: some buttons took a few seconds to show they had been pressed. The tracker is
 * driven here by a fake clock: which requests belong to a press, when the mark comes off, and that it
 * always comes off.
 *
 * Run with: npm run test:press
 */
import assert from 'node:assert/strict';
import { ATTACH_MS, GRACE_MS, MAX_MS, NAV_IDLE_MS, createPressTracker } from '../lib/press.ts';
import { nextWait } from '../lib/usePoll.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/** A fake clock and an element that remembers its attributes. */
function world() {
  let now = 0;
  let timers: { at: number; fn: () => void }[] = [];
  const bar: boolean[] = [];
  const t = createPressTracker({ now: () => now, later: (fn, ms) => { timers.push({ at: now + ms, fn }); }, onBusy: (b) => bar.push(b) });
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((x) => x !== next);
      now = next.at;
      next.fn();
    }
    now = end;
  };
  const el = () => {
    const attrs = new Map<string, string>();
    return { setAttribute: (n: string, v: string) => { attrs.set(n, v); }, removeAttribute: (n: string) => { attrs.delete(n); },
      pending: () => attrs.has('data-pending'), busy: () => attrs.get('aria-busy') === 'true' };
  };
  return { t, advance, el, bar };
}

check('a save: marked when its request starts, cleared once it and the refresh after it have answered', () => {
  const { t, advance, el, bar } = world();
  const b = el();
  t.press(b);
  assert.equal(b.pending(), false, 'nothing yet: a press that needs no server shows itself');
  advance(20);
  const save = t.request();
  assert.equal(b.pending(), true);
  assert.equal(b.busy(), true);
  advance(1800);
  save();
  advance(100); // the page asks for its refresh just after
  const refresh = t.request();
  advance(GRACE_MS + 50);
  assert.equal(b.pending(), true, 'still waiting on the refresh');
  advance(900);
  refresh();
  advance(GRACE_MS + 1);
  assert.equal(b.pending(), false);
  assert.deepEqual(bar, [true, false]);
});

check('a press that needs no server is never marked', () => {
  const { t, advance, el } = world();
  const b = el();
  t.press(b);
  advance(ATTACH_MS + 10);
  const late = t.request(); // a page's own timer, long after the press
  assert.equal(b.pending(), false);
  late();
  advance(MAX_MS + 1);
  assert.equal(b.pending(), false);
});

check('a link: marked at once, cleared when its page has opened and answered', () => {
  const { t, advance, el } = world();
  const a = el();
  t.press(a, true);
  assert.equal(a.pending(), true, 'a link shows at once');
  const load = t.request();
  advance(600);
  t.navigated(); // the address changed while the page still streams in
  assert.equal(a.pending(), true);
  load();
  advance(GRACE_MS + 1);
  assert.equal(a.pending(), false);
});

check('a link to a page already fetched: cleared as the address changes', () => {
  const { t, advance, el } = world();
  const a = el();
  t.press(a, true);
  advance(30);
  t.navigated();
  advance(1);
  assert.equal(a.pending(), false);
});

check('a link that opened nothing (the same page) is cleared after a moment', () => {
  const { t, advance, el } = world();
  const a = el();
  t.press(a, true);
  advance(NAV_IDLE_MS + 1);
  assert.equal(a.pending(), false);
});

check('a request that never answers: the mark still comes off', () => {
  const { t, advance, el, bar } = world();
  const b = el();
  t.press(b);
  t.request(); // never called back
  advance(MAX_MS - 1);
  assert.equal(b.pending(), true);
  advance(2);
  assert.equal(b.pending(), false);
  assert.equal(bar.at(-1), false);
});

check('two presses: each keeps its own requests; the bar stays until both are done', () => {
  const { t, advance, el, bar } = world();
  const first = el(), second = el();
  t.press(first);
  const r1 = t.request();
  advance(300);
  t.press(second);
  const r2 = t.request();
  r1();
  advance(GRACE_MS + 1);
  assert.equal(first.pending(), false);
  assert.equal(second.pending(), true);
  assert.equal(bar.at(-1), true);
  r2();
  advance(GRACE_MS + 1);
  assert.equal(second.pending(), false);
  assert.deepEqual(bar, [true, false]);
});

check('an answer called back twice counts once', () => {
  const { t, advance, el } = world();
  const b = el();
  t.press(b);
  const one = t.request(), two = t.request();
  one(); one();
  advance(GRACE_MS + 1);
  assert.equal(b.pending(), true, 'the second request is still out');
  two();
  advance(GRACE_MS + 1);
  assert.equal(b.pending(), false);
});

check('polling: the usual wait when answers are quick', () => {
  assert.equal(nextWait(5000, 200, 0), 5000);
});
check('polling: a slow answer slows the asking (three times as long as it took)', () => {
  assert.equal(nextWait(5000, 30_000, 0), 90_000);
});
check('polling: failures wait longer each time, never more than five minutes', () => {
  assert.equal(nextWait(5000, 100, 1), 10_000);
  assert.equal(nextWait(5000, 100, 3), 40_000);
  assert.equal(nextWait(5000, 100, 20), 300_000);
  assert.equal(nextWait(5000, 400_000, 0), 300_000);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
