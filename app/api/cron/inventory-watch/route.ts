import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readPaid, readUnits } from '@/lib/inventory-watch';
import { dtf } from '@/lib/dates';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Inventory's watch, every two hours in the day (public.trigger_inventory_watch): the units from Rent Manager
 * at the first call of the morning, and every time which posted invoices and bills are paid. It only reads
 * Rent Manager. Same guard as the other jobs: CRON_SECRET. `?units=1` reads the units whatever the hour.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const hour = Number(dtf('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const out: Record<string, unknown> = {};
  try {
    if (hour < 8 || req.nextUrl.searchParams.get('units') === '1') out.units = await readUnits(db);
    out.paid = await readPaid(db);
    return NextResponse.json(out);
  } catch (e: any) {
    return NextResponse.json({ ...out, error: String(e?.message ?? e) }, { status: 500 });
  }
}
