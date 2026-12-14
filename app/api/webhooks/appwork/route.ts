import { NextResponse, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { awOrder } from '@/lib/appwork';
import { applyOrder, ORDER_ROW } from '@/lib/compliance-violations-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * AppWork's order webhook (Compliance › Violations and Section 8): AppWork posts here when a work order
 * changes, so a case shows its technician and "done" within minutes. Connected from Compliance › Setup.
 *
 * AppWork signs nothing, so the address is the secret: it carries ?key=<APPWORK_WEBHOOK_SECRET>, set in
 * Vercel. A wrong or missing key is refused. What the post says is not believed: only the order's number
 * is taken from it, and only for an order already on a case; the order itself is then read from AppWork.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.APPWORK_WEBHOOK_SECRET ?? '';
  const given = req.nextUrl.searchParams.get('key') ?? req.headers.get('x-webhook-key') ?? '';
  const ok = secret.length >= 24 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Not JSON' }, { status: 400 }); }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });

  const events: any[] = Array.isArray(body) ? body : [body];
  const ids = [...new Set(events.slice(0, 20).map((e) => Number(e?.order_id ?? e?.order?.id ?? e?.data?.order_id ?? e?.data?.id ?? e?.id))
    .filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return NextResponse.json({ ok: true, orders: 0 });
  const { data: rows } = await db.from('compliance_vio_orders').select(ORDER_ROW).in('order_id', ids);
  let changed = 0;
  for (const r of rows ?? []) {
    try {
      if (await applyOrder(db, r, await awOrder(Number(r.order_id)))) changed++;
    } catch { /* AppWork will post again on the next change; the morning read catches anything missed. */ }
  }
  return NextResponse.json({ ok: true, orders: (rows ?? []).length, changed });
}
