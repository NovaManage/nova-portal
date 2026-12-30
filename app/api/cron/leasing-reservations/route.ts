import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readReservations } from '@/lib/leasing-units';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Leasing: Rent Manager's reservations onto the portal's units every ten minutes in the office's day, by pg_cron
 * (public.trigger_leasing_reservations), so one made, moved or taken off in Rent Manager shows without waiting for the
 * two-hourly units read (owner, Dec 30 2026). Guarded by CRON_SECRET. Reads Rent Manager only.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await readReservations(db);
  return NextResponse.json(out, { status: out.ok ? 200 : 500 });
}
