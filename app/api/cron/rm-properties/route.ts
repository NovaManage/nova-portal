import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { syncRmProperties } from '@/lib/rm-properties';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Rent Manager's properties, read every morning by pg_cron (public.trigger_rm_properties), so a
 * property added or renamed in Rent Manager reaches the portal by itself. Reads only. Guarded
 * by CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await syncRmProperties(db, { patient: true });
  return NextResponse.json(out, { status: out.ok === true ? 200 : 500 });
}
