import { NextResponse, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { awOrder } from '@/lib/appwork';
import { normalizeOrder } from '@/lib/compliance-core';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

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
  const { data: rows } = await db.from('compliance_vio_orders').select('case_id, order_id, state').in('order_id', ids);
  let changed = 0;
  for (const r of rows ?? []) {
    try {
      const o = normalizeOrder(await awOrder(Number(r.order_id)));
      await db.from('compliance_vio_orders').update({ status: o.status || null, state: o.state, assigned_to: o.assignedTo, assigned_at: o.assignedAt,
        completed_at: o.completedAt, seen_at: new Date().toISOString() }).eq('case_id', r.case_id).eq('order_id', r.order_id);
      if (o.state !== r.state) {
        changed++;
        await db.from('compliance_vio_events').insert({ case_id: r.case_id, kind: 'order',
          text: `Work order #${r.order_id} ${o.state === 'completed' ? 'completed' : o.state === 'cancelled' ? 'cancelled' : 'reopened'} in AppWork${o.assignedTo ? ` (${o.assignedTo})` : ''}` });
      }
    } catch { /* AppWork will post again on the next change; the morning read catches anything missed. */ }
  }
  return NextResponse.json({ ok: true, orders: (rows ?? []).length, changed });
}
