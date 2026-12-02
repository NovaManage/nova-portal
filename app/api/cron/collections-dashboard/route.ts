import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { runDashboardMorning } from '@/lib/collections-dashboard-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The Collections Dashboard, worked out each morning for yesterday by pg_cron
 * (public.trigger_collections_dashboard). Called twice; the second call finds
 * the day done and does nothing. Same guard as the other jobs: CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await runDashboardMorning(db);
  return NextResponse.json(out, { status: out.ok || ('skipped' in out && out.skipped) ? 200 : 500 });
}
