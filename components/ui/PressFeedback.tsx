'use client';

import { Suspense, useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { createPressTracker } from '@/lib/press';

/**
 * Every press shows it worked (owner, Nov 24 2026: "every click, no matter what it is").
 *
 * Mounted once, in the root layout. What can be pressed is watched from the document, so no page
 * has to remember to: a button, link, tab, menu item, switch or box. When the press needs the
 * server (a save, the refresh after it, a page to open), the pressed element itself is marked
 * `data-pending` at once and stays so until the last answer is back: a button shows its spinner,
 * anything else dims. A link is marked from the click until its page has opened. Which request
 * belongs to which press: lib/press. (A bar across the top of the window as well was tried and
 * taken out: with the pressed element already answering, it only distracted. Owner, Nov 24 2026.)
 *
 * `specimen` draws the pending states in place, for /design.
 */
export default function PressFeedback({ specimen }: { specimen?: boolean }) {
  if (specimen) {
    return (
      <div className="n-row">
        <button type="button" className="n-btn primary" data-pending="" aria-busy="true">Post to Rent Manager</button>
        <button type="button" className="n-btn" data-pending="" aria-busy="true">Pull again</button>
        <a href="#s-buttons" className="n-link" data-pending="" aria-busy="true">Open the case</a>
      </div>
    );
  }
  return (
    <Suspense fallback={null}>
      <Watcher />
    </Suspense>
  );
}

/** What counts as a press: the element marked is the one the person aimed at. */
const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], '
  + '[role="checkbox"], [role="radio"], summary, label, input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"]';

/* One tracker for the page, however often the component mounts (a second copy must not wrap
   fetch twice). */
let tracker: ReturnType<typeof createPressTracker> | null = null;

function install() {
  if (tracker || typeof window === 'undefined') return;
  const t = createPressTracker({
    now: () => performance.now(),
    later: (fn, ms) => { window.setTimeout(fn, ms); },
  });
  tracker = t;

  /* Every request the page makes to the server goes through fetch: server actions, page loads and
     refreshes. Wrapped once; the request itself is passed on untouched and the same promise returned. */
  const original = window.fetch;
  window.fetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
    const done = t.request();
    const answer = original.apply(this, args);
    answer.then(done, done);
    return answer;
  } as typeof fetch;

  const target = (e: Event) => (e.target as Element | null)?.closest?.(PRESSABLE) as HTMLElement | null;
  /** A link to another address in the portal, opened in this tab (not a new tab, a download or a #part). */
  const opensPage = (el: HTMLElement, e: MouseEvent | KeyboardEvent) => {
    if (!(el instanceof HTMLAnchorElement) || el.target && el.target !== '_self' || el.hasAttribute('download')) return false;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || ('button' in e && e.button !== 0)) return false;
    const to = new URL(el.href, location.href);
    return to.origin === location.origin && (to.pathname !== location.pathname || to.search !== location.search);
  };
  const onPress = (e: MouseEvent | KeyboardEvent) => {
    const el = target(e);
    if (!el || el.matches(':disabled, [aria-disabled="true"]')) return;
    t.press(el, opensPage(el, e));
  };
  // The press is noted on the click itself: a pointer that was pressed and dragged away did nothing.
  document.addEventListener('click', onPress, true);
  document.addEventListener('keydown', (e) => {
    // Enter on a link or button and Space on a button arrive as a click too; anything else is noted here.
    if ((e.key === 'Enter' || e.key === ' ') && !(e.target as Element | null)?.matches?.('a[href], button')) onPress(e);
  }, true);
  // Enter in a field sends its form with no click: the form's own button (or the form) shows it.
  document.addEventListener('submit', (e) => {
    const el = ((e as SubmitEvent).submitter ?? e.target) as HTMLElement | null;
    if (el) t.press(el);
  }, true);
  // A page opened from the browser's own Back and Forward: nothing of the last page is still pending.
  window.addEventListener('popstate', () => t.navigated());
}

function Watcher() {
  const path = usePathname();
  const search = useSearchParams();
  useEffect(() => { install(); }, []);
  // The page changed: links waiting for it have it.
  useEffect(() => { tracker?.navigated(); }, [path, search]);
  return null;
}
