import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readLeasingUnits } from '@/lib/leasing-units';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Leasing: every property's units read from Rent Manager, every two hours in the office's day, by
 * pg_cron (public.trigger_leasing_units). Guarded by CRON_SECRET. Reads Rent Manager only.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await readLeasingUnits(db, { trigger: 'schedule' });
  return NextResponse.json(out, { status: out.ok || ('setup' in out && out.setup) ? 200 : 500 });
}
