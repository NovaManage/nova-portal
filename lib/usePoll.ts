'use client';

import { useEffect, useRef } from 'react';

/**
 * Ask the server something again and again while a page is open, without ever piling up.
 *
 * Every page that follows the database on a timer goes through this, so the rules are in one place:
 *  - one question at a time: the next waits for the last answer (a fixed timer used to send a new
 *    one every few seconds whether or not the last had come back);
 *  - nothing while the tab is hidden; asked again soon after it is shown;
 *  - a slow answer slows the asking: the wait is at least three times as long as the last answer
 *    took, so a busy server is given room instead of more work (Nov 24 2026: one tab asking every
 *    5 seconds of a server taking 30 helped slow every page of the portal);
 *  - a failed question waits longer each time, up to five minutes, and the next success resets it.
 *
 * `ask` returns false to stop asking (the thing followed is finished). Pure timing rules are in
 * `nextWait`, for the tests.
 */
export function usePoll(ask: () => Promise<boolean | void>, everyMs: number, enabled = true, deps: unknown[] = []) {
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let lastMs = 0;
    let busy = false;
    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = alive ? setTimeout(tick, ms) : null;
    };
    const tick = async () => {
      timer = null;
      if (!alive || busy) return;
      if (document.hidden) return; // picked up again when the tab is shown (below)
      busy = true;
      const t = performance.now();
      let go = true;
      try {
        go = (await askRef.current()) !== false;
        failures = 0;
      } catch {
        failures++;
      } finally {
        busy = false;
        lastMs = performance.now() - t;
      }
      if (alive && go) schedule(nextWait(everyMs, lastMs, failures));
    };
    const onShow = () => { if (!document.hidden && !timer && !busy) schedule(500); };
    document.addEventListener('visibilitychange', onShow);
    schedule(everyMs);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [enabled, everyMs, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** How long to wait before asking again: the usual wait, longer after a slow answer or failures. */
export function nextWait(everyMs: number, lastAnswerMs: number, failures: number): number {
  const slow = Math.max(everyMs, lastAnswerMs * 3);
  const backoff = failures ? Math.min(5 * 60_000, everyMs * 2 ** failures) : 0;
  return Math.min(5 * 60_000, Math.max(slow, backoff));
}
