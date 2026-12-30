import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readPaid, readUnits } from '@/lib/inventory-watch';
import { advanceOrders } from '@/lib/inventory-rm';
import { RM_OUTAGE_WAITS } from '@/lib/rm-client';
import { dtf } from '@/lib/dates';
import { sweepFieldFiles } from '@/lib/inventory-files-sweep';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Inventory's watch, every two hours in the day (public.trigger_inventory_watch): the units from Rent Manager
 * at the first call of the morning, and every time which posted invoices and bills are paid, and each purchase
 * order not yet closed moved on (approved, received once its appliances are all scanned in, closed once billed;
 * lib/inventory-rm.ts advanceOrder, only with RM_ENABLE_POSTING). Same guard as the other jobs: CRON_SECRET. `?units=1` reads the units whatever the hour. The
 * morning call also removes field photos a month old that nothing names (lib/inventory-files-sweep.ts).
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const hour = Number(dtf('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const out: Record<string, unknown> = {};
  /* Rent Manager down for a minute or two, or its login held by another morning job, is waited out: until
     Dec 23 2026 either failed the whole watch. Stops before the server's own limit, login handed back. */
  const rm = { waitMs: 150_000, patient: true, outageWaits: RM_OUTAGE_WAITS, until: Date.now() + 280_000 };
  try {
    if (hour < 8 || req.nextUrl.searchParams.get('units') === '1') out.units = await readUnits(db, rm);
    // Its own try: a photo that can't be removed today is tried again tomorrow, and never stops the paid check.
    if (hour < 8) out.files = await sweepFieldFiles(db).catch((e: any) => ({ error: String(e?.message ?? e) }));
    out.paid = await readPaid(db, rm);
    // Its own try: an order Rent Manager refuses to move is said, and never stops the watch.
    out.orders = await advanceOrders(db, rm).catch((e: any) => ({ error: String(e?.message ?? e) }));
    return NextResponse.json(out);
  } catch (e: any) {
    // The scheduler keeps only the 500: the reason is said here, for the server's log.
    console.error('inventory-watch failed:', String(e?.message ?? e));
    return NextResponse.json({ ...out, error: String(e?.message ?? e) }, { status: 500 });
  }
}
