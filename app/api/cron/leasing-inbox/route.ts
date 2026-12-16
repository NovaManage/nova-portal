import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { alertInboxFailure, readLeasingInbox } from '@/lib/leasing-inbox';
import { draftAutoReplies } from '@/lib/leasing-autoreply';
import { researchStep } from '@/lib/leasing-research';

export const dynamic = 'force-dynamic';
// 300 since the inbox reading (lib/leasing-research.ts) uses what the inbox read and the replies leave, to 230 s.
export const maxDuration = 300;

/**
 * Leasing: the leasing inbox read every five minutes by pg_cron (public.trigger_leasing_inbox).
 * Guarded by CRON_SECRET. Until the inbox address is set in Leasing setup and the Google key is in
 * Vercel it answers at once and reads nothing, so the schedule is harmless before go-live.
 * Then the automatic replies (lib/leasing-autoreply.ts) to the leads that just came in, while Leasing setup
 * has them on (off by default), within the route's time; and, while one is running, the reading of 24 months of
 * the inbox started on Leasing setup (lib/leasing-research.ts). One run at a time; a failed read emails whoever
 * holds the Overseer job, once a day (lib/leasing-inbox.ts alertInboxFailure).
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const t0 = Date.now();
  /* The automatic replies to the leads that just came in, then the 24-month reading while one is running, each in
     the time left; inside the inbox run, so one run at a time does all three (lib/leasing-inbox.ts). A reply that
     can't be drafted waits for the next run; it never fails the inbox read. */
  const out = await readLeasingInbox(db, { trigger: 'schedule', after: async () => ({
    replies: await draftAutoReplies(db, { until: t0 + 95_000 }).catch((e) => ({ ok: false, error: String(e?.message ?? e).slice(0, 300) })),
    research: await researchStep(db, { until: t0 + 230_000 }).catch((e) => ({ ok: false, error: String(e?.message ?? e).slice(0, 300) })),
  }) });
  // Another run still going: this one stops quietly and the next five-minute run carries on.
  if (!out.ok && 'busy' in out && out.busy) return NextResponse.json({ ok: true, skipped: 'A run is already reading the inbox.' });
  // Not set up yet is not a failure of the job: it says so and waits. A failure emails the Overseer, once a day.
  if (!out.ok) return NextResponse.json({ ...out, alert: await alertInboxFailure(db, out) }, { status: 'setup' in out && out.setup ? 200 : 500 });
  return NextResponse.json({ ...out, ...out.after });
}
