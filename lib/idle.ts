/**
 * Signing out a session nobody is using.
 *
 * A Supabase session refreshes itself for as long as the browser keeps the
 * cookie, so a laptop left open in the office, or a shared computer someone
 * forgot to sign out of, stayed inside payroll and collections indefinitely.
 *
 * One cookie holds the time of the last real activity. Every open tab writes
 * it when someone moves, types or taps, and reads it to decide when to warn
 * and when to sign out, so working in one tab keeps the others alive. The
 * middleware reads the same cookie on every request, which covers the case
 * the browser cannot: a tab closed on Friday and reopened on Monday is signed
 * out before a single page renders.
 *
 * The cookie is not secret and not httpOnly, because the browser has to write
 * it. That is fine: it can only shorten a session, and a person who edits it
 * to stay signed in is the person who is signed in.
 */

export const IDLE_COOKIE = 'nova_active';

const fromEnv = Number(process.env.NEXT_PUBLIC_IDLE_MINUTES);
/** Minutes without activity before the portal signs someone out. */
export const IDLE_MINUTES = Number.isFinite(fromEnv) && fromEnv >= 2 ? fromEnv : 30;
export const IDLE_MS = IDLE_MINUTES * 60_000;

/** How long before sign-out the warning appears. */
export const IDLE_WARN_MS = 2 * 60_000;

/** The cookie outlives the session check by a wide margin so a stale one is still read. */
export const IDLE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

/** Where to land after a sign-in, only ever a path on this site. */
export function safeNext(next: string | null | undefined) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next.startsWith('/login')) return '/';
  return next;
}
