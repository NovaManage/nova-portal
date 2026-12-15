/**
 * The one check every scheduled job makes before it does anything: the caller holds the scheduler's
 * secret (CRON_SECRET, sent as `Authorization: Bearer …` by Vercel and by the database's pg_cron).
 * Each of the 16 job routes wrote it out by hand until Dec 15 2026; it is compared here in constant
 * time, so how long a refusal takes says nothing about how much of a guess was right.
 */
import { timingSafeEqual } from 'node:crypto';

/** True when the request carries the scheduler's secret. No secret set means nobody is let in. */
export function cronAllowed(authorization: string | null | undefined, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  const got = Buffer.from(String(authorization ?? ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The refusal to return, or null when the scheduler may go on. */
export function cronRefusal(req: Request): Response | null {
  return cronAllowed(req.headers.get('authorization')) ? null
    : Response.json({ error: 'Unauthorised' }, { status: 401 });
}
