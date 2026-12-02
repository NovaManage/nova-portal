/**
 * Which press is still waiting on the server, for components/ui/PressFeedback.
 *
 * A click that only changes the page in the browser (a dialog opening, a tab switching) shows
 * itself at once. One that needs the server (a save, a page to open, the refresh after a save)
 * used to show nothing until the answer came back, sometimes for seconds: the button looked
 * as if it had not been pressed (owner, Nov 24 2026). So every press is noted, and every request
 * to the server that starts because of it is tied to it. The pressed element is marked
 * `data-pending` (and aria-busy) from the moment the first of them starts until the last has
 * answered, and a link from the click until its page is open. The element itself answers the
 * press; nothing else on the page moves.
 *
 * Tied to a press: a request that starts within a second of it, or while one of its own is still
 * out, or just after (a save and then the page's refresh are one wait for the person). The clock
 * and the timers are handed in, so the rules can be tested without a browser
 * (scripts/test-press.mts).
 */

export type PressTarget = { setAttribute(name: string, value: string): void; removeAttribute(name: string): void };

type Press = {
  el: PressTarget;
  at: number;
  /** Requests of its own still out. */
  open: number;
  /** When the last of them answered (0: none yet). */
  lastEnd: number;
  /** A link: the address it opens, until the page has changed to it. */
  nav: boolean;
  navigated: boolean;
  marked: boolean;
  done: boolean;
};

/** A request may start this long after the press and still be the press's. */
export const ATTACH_MS = 1000;
/** After the last answer, how long a follow-on request (the refresh after a save) may take to start. */
export const GRACE_MS = 250;
/** A link that started no request and changed no page is done after this. */
export const NAV_IDLE_MS = 1500;
/** Nothing stays marked longer than this, whatever happens. */
export const MAX_MS = 30_000;

export function createPressTracker(io: {
  now: () => number;
  later: (fn: () => void, ms: number) => void;
  /** Whether anything at all is waiting (for the tests, and anything that wants to know). */
  onBusy?: (busy: boolean) => void;
}) {
  const live = new Set<Press>();
  let current: Press | null = null;

  const mark = (p: Press) => {
    if (p.done || p.marked) return;
    p.marked = true;
    p.el.setAttribute('data-pending', '');
    p.el.setAttribute('aria-busy', 'true');
    live.add(p);
    if (live.size === 1) io.onBusy?.(true);
  };
  const clear = (p: Press) => {
    if (p.done) return;
    p.done = true;
    if (current === p) current = null;
    if (!p.marked) return;
    p.el.removeAttribute('data-pending');
    p.el.removeAttribute('aria-busy');
    live.delete(p);
    if (live.size === 0) io.onBusy?.(false);
  };
  const check = (p: Press) => {
    if (p.done || p.open > 0) return;
    const t = io.now();
    if (p.lastEnd && t - p.lastEnd < GRACE_MS) { io.later(() => check(p), GRACE_MS - (t - p.lastEnd)); return; }
    // A link waits for its page, unless it started nothing and nothing changed (the same page).
    if (p.nav && !p.navigated) {
      const idleSince = p.lastEnd || p.at;
      if (t - idleSince < NAV_IDLE_MS) { io.later(() => check(p), NAV_IDLE_MS - (t - idleSince)); return; }
    }
    clear(p);
  };

  return {
    /** Something was pressed. `nav`: an in-portal link to another address, marked at once. */
    press(el: PressTarget, nav = false) {
      const p: Press = { el, at: io.now(), open: 0, lastEnd: 0, nav, navigated: false, marked: false, done: false };
      current = p;
      if (nav) { mark(p); io.later(() => check(p), NAV_IDLE_MS); }
      io.later(() => clear(p), MAX_MS);
    },
    /** A request to the server is starting. Returns what to call when it has answered. */
    request(): () => void {
      const p = current;
      const t = io.now();
      if (!p || p.done || !(t - p.at < ATTACH_MS || p.open > 0 || (p.lastEnd && t - p.lastEnd < GRACE_MS))) return () => {};
      p.open++;
      mark(p);
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        p.open--;
        p.lastEnd = io.now();
        io.later(() => check(p), GRACE_MS);
      };
    },
    /** The address changed: every link waiting for its page has it. */
    navigated() {
      for (const p of [...live]) if (p.nav) { p.navigated = true; check(p); }
    },
    /** For the tests. */
    pending: () => live.size,
  };
}
