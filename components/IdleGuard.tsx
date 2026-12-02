'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { Button } from '@/components/ui';
import Icon from '@/components/ui/Icon';
import { IDLE_COOKIE, IDLE_COOKIE_MAX_AGE, IDLE_MINUTES, IDLE_MS, IDLE_WARN_MS } from '@/lib/idle';

/** Stamp now as the last activity, shared with every other tab and the server. */
export function stampActivity() {
  const secure = location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${IDLE_COOKIE}=${Date.now()}; path=/; max-age=${IDLE_COOKIE_MAX_AGE}; samesite=lax${secure}`;
}

export function clearActivity() {
  document.cookie = `${IDLE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

function lastActivity() {
  const m = document.cookie.match(new RegExp(`(?:^|; )${IDLE_COOKIE}=(\\d+)`));
  return m ? Number(m[1]) : 0;
}

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/**
 * Signs the portal out after IDLE_MINUTES without anyone touching it, with a
 * two-minute warning first so a person reading a long report is not thrown out
 * mid-thought. Mounted only while someone is signed in.
 */
export default function IdleGuard() {
  const path = usePathname();
  const [left, setLeft] = useState<number | null>(null);
  const warning = left !== null;
  const warningRef = useRef(false);
  const lastStamp = useRef(0);
  const leaving = useRef(false);

  const signOut = useCallback(async (timedOut = true) => {
    if (leaving.current) return;
    leaving.current = true;
    try { await supabaseBrowser().auth.signOut({ scope: 'local' }); } catch { /* leave regardless */ }
    clearActivity();
    const here = location.pathname + location.search;
    // A full load, not a router push, so nothing from the session stays in memory.
    location.replace(timedOut ? `/login?idle=1&next=${encodeURIComponent(here)}` : '/login');
  }, []);

  const stay = useCallback(() => {
    stampActivity();
    lastStamp.current = Date.now();
    warningRef.current = false;
    setLeft(null);
  }, []);

  // Activity stamps the cookie, at most every 15 seconds. Once the warning is up,
  // only the button counts — a mouse brushed in passing should not hide it.
  useEffect(() => {
    const onActivity = () => {
      if (warningRef.current) return;
      const now = Date.now();
      if (now - lastStamp.current < 15_000) return;
      lastStamp.current = now;
      stampActivity();
    };
    for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true });
    return () => { for (const e of EVENTS) window.removeEventListener(e, onActivity); };
  }, []);

  // Moving to another page is activity too.
  useEffect(() => { if (!warningRef.current) { stampActivity(); lastStamp.current = Date.now(); } }, [path]);

  // The clock. It works from timestamps, not from counting ticks, so a tab the
  // browser throttled or a laptop that slept still ends up at the right answer.
  useEffect(() => {
    const check = () => {
      const seen = lastActivity();
      if (!seen) { stampActivity(); return; }
      const remaining = seen + IDLE_MS - Date.now();
      if (remaining <= 0) { void signOut(); return; }
      if (remaining <= IDLE_WARN_MS) {
        warningRef.current = true;
        setLeft(Math.ceil(remaining / 1000));
      } else if (warningRef.current) {
        // Another tab was used — this one stands down too.
        warningRef.current = false;
        setLeft(null);
      }
    };
    check();
    const t = setInterval(check, 1000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('focus', check);
    };
  }, [signOut]);

  useEffect(() => {
    if (!warning) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === 'Escape') stay(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [warning, stay]);

  if (!warning) return null;
  const m = Math.floor((left ?? 0) / 60), s = (left ?? 0) % 60;

  // A centred alert on the system's dialog parts. It has no close button: the only answers are
  // to stay or to sign out, and Enter or Escape both mean "stay".
  return (
    <>
      <div className="n-scrim over" aria-hidden="true" />
      <div className="n-modal-wrap">
        <div className="n-modal center" role="alertdialog" aria-modal="true"
          aria-labelledby="idle-title" aria-describedby="idle-body">
          <div className="n-drawer-body">
            <span className="n-modal-icon" aria-hidden="true"><Icon name="lock" size={22} /></span>
            <h2 id="idle-title" className="n-h2">Still there?</h2>
            <p id="idle-body" className="n-m0">
              Nobody has used the portal for a while, so to keep it safe you will be signed out in
            </p>
            <div className="n-countdown" aria-live="polite">{m}:{String(s).padStart(2, '0')}</div>
            <p className="n-sub n-m0">
              Sessions close after {IDLE_MINUTES} minutes without activity. Anything already saved stays saved.
            </p>
          </div>
          <div className="n-drawer-foot">
            <div className="n-btn-group">
              <Button variant="ghost" onClick={() => void signOut(false)}>Sign out now</Button>
              <Button variant="primary" autoFocus onClick={stay}>Stay signed in</Button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
