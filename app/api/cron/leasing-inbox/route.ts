import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readLeasingInbox } from '@/lib/leasing-inbox';
import { draftAutoReplies } from '@/lib/leasing-autoreply';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Leasing: the leasing inbox read every five minutes by pg_cron (public.trigger_leasing_inbox).
 * Guarded by CRON_SECRET. Until the inbox address is set in Leasing setup and the Google key is in
 * Vercel it answers at once and reads nothing, so the schedule is harmless before go-live.
 * Then the automatic replies (lib/leasing-autoreply.ts) to the leads that just came in, while Leasing setup
 * has them on (off by default), within the route's time.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const t0 = Date.now();
  const out = await readLeasingInbox(db, { trigger: 'schedule' });
  // A reply that can't be drafted waits for the next run; it never fails the inbox read.
  const replies = await draftAutoReplies(db, { until: t0 + 95_000 }).catch((e) => ({ ok: false, error: String(e?.message ?? e).slice(0, 300) }));
  // Not set up yet is not a failure of the job: it says so and waits.
  return NextResponse.json({ ...out, replies }, { status: out.ok || ('setup' in out && out.setup) ? 200 : 500 });
}
