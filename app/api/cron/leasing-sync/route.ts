import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { outcomesDue, readCalls, readOutcomes } from '@/lib/leasing-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 280;

/**
 * Leasing: every five minutes by pg_cron (public.trigger_leasing_sync), Telebroad's new calls; every two
 * hours in the office's day, Rent Manager's prospects (lib/leasing-sync.ts). Guarded by CRON_SECRET.
 * A service not connected yet answers 200 and says so, so the schedule is harmless before go-live.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const phone = await readCalls(db, { trigger: 'schedule' });
  const outcomes = (await outcomesDue(db)) ? await readOutcomes(db, { trigger: 'schedule' }) : null;
  const bad = (r: any) => r && r.ok === false && !r.setup;
  return NextResponse.json({ phone, outcomes }, { status: bad(phone) || bad(outcomes) ? 500 : 200 });
}
