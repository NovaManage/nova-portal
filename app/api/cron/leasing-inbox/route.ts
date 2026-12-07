import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readLeasingInbox } from '@/lib/leasing-inbox';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Leasing: the leasing inbox read every five minutes by pg_cron (public.trigger_leasing_inbox).
 * Guarded by CRON_SECRET. Until the inbox address is set in Leasing setup and the Google key is in
 * Vercel it answers at once and reads nothing, so the schedule is harmless before go-live.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await readLeasingInbox(db, { trigger: 'schedule' });
  // Not set up yet is not a failure of the job: it says so and waits.
  return NextResponse.json(out, { status: out.ok || ('setup' in out && out.setup) ? 200 : 500 });
}
