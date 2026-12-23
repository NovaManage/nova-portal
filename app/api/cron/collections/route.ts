import { cronRefusal } from '@/lib/cron-auth';
import { portalUrl } from '@/lib/portal-url';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { runDaily } from '@/lib/collections-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The collections morning, run by pg_cron (public.trigger_collections_daily), three times a morning: each call
 * carries on where the last one stopped (lib/collections-morning), and one with nothing left does nothing.
 * Same guard as the other jobs: the caller presents CRON_SECRET. ?dry=1 works
 * out what would be sent and sends nothing.
 */
export async function GET(req: NextRequest) {
  const startedAt = Date.now();
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const url = new URL(req.url);
  // Links in the email go to the portal's own address, never the caller's (Dec 15 2026).
  const origin = portalUrl();
  const out = await runDaily(db, { origin, dryRun: url.searchParams.get('dry') === '1', startedAt });
  /* A step that failed makes the whole answer a failure. It used to be 200 whatever
     happened, so the scheduler's record read "healthy" over a morning that did not run. */
  const failed = Object.keys(out).filter((k) => k.endsWith('Error'));
  if (failed.length) console.error('collections morning failed:', failed.map((k) => `${k}: ${out[k]}`).join(' | '));
  return NextResponse.json(out, { status: failed.length ? 500 : 200 });
}
