import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { boardConfigured } from '@/lib/appwork-board';
import { checkBoard } from '@/lib/compliance-make-ready-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Every five minutes (pg_cron, public.trigger_make_ready): has AppWork's make-ready board changed?
 * Asks AppWork's change feed and reads the board again only when it has, or every half hour.
 * Guarded by CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  if (!boardConfigured()) return NextResponse.json({ skipped: 'AppWork sign-in not set' });
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await checkBoard(db);
  return NextResponse.json(out, { status: out.result && out.result.ok === false ? 500 : 200 });
}
