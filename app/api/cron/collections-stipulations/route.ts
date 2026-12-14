import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { postMissingStipulations } from '@/lib/collections-stip-rm';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Every open stipulation not yet in the tenant's history in Rent Manager, posted now (owner, Dec 14 2026:
 * the catch-up for those saved before posting existed). The morning run does the same each day; this is
 * the same step on its own, called through public.cron_call. The caller presents CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await postMissingStipulations(db);
  return NextResponse.json(out, { status: out.failed.length ? 500 : 200 });
}
