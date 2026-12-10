import { NextResponse } from 'next/server';
import { heicToJpeg } from '@/lib/heic';
import { supabaseServer } from '@/lib/supabase/server';
import { tableReader } from '@/lib/permissions/pay-reader';
import { awOrder, AppworkError } from '@/lib/appwork';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * One AppWork photo, through the portal.
 *
 * AppWork's photo addresses are presigned and expire, so none is ever kept: the order is
 * read again for a fresh one and the image is passed through. The browser never sees an
 * AppWork address or token, and a photo opened next week still loads.
 *
 * A card can show sixteen photos at once, so an order's fresh addresses are held for a few
 * minutes rather than reading the order sixteen times.
 */
const fresh = new Map<number, { at: number; urls: Map<string, { url: string; type: string }> }>();
const HOLD_MS = 4 * 60 * 1000;

async function addressOf(orderId: number, uuid: string, retry = false) {
  const held = fresh.get(orderId);
  if (held && !retry && Date.now() - held.at < HOLD_MS && held.urls.has(uuid)) return held.urls.get(uuid)!;
  const o = await awOrder(orderId);
  const urls = new Map<string, { url: string; type: string }>();
  for (const e of Array.isArray(o?.events) ? o.events : []) {
    for (const a of Array.isArray(e?.attachments) ? e.attachments : []) {
      if (a?.uuid && a?.url) urls.set(String(a.uuid), { url: String(a.url), type: String(a.content_type ?? '') });
    }
  }
  fresh.set(orderId, { at: Date.now(), urls });
  if (fresh.size > 200) fresh.delete(fresh.keys().next().value!);
  return urls.get(uuid) ?? null;
}

export async function GET(req: Request, { params }: { params: Promise<{ orderId: string; uuid: string }> }) {
  const { orderId: idText, uuid } = await params;
  const orderId = Number(idText);
  if (!Number.isInteger(orderId) || !/^[\w-]{6,80}$/.test(uuid)) return new NextResponse('Not found', { status: 404 });

  /* Only an order the portal has kept: someone who may not see the Tubs step gets nothing, and no
     other AppWork order can be fetched through here. The orders hold his typed notes, so they are
     readable with one's own session only with every pay figure; for anyone else who may see Tubs
     the order is read for them (only its photos' ids are used, nothing of it is sent). */
  const sb = await supabaseServer();
  const reader = await tableReader(sb, 'appwork_tub_orders');
  if (reader.refused) return new NextResponse('Not found', { status: 404 });
  const { data: kept } = await reader.db.from('appwork_tub_orders').select('order_id, events').eq('order_id', orderId).maybeSingle();
  const known = (kept?.events ?? []).some((e: any) => (e.attachments ?? []).some((a: any) => a.uuid === uuid));
  if (!kept || !known) return new NextResponse('Not found', { status: 404 });

  try {
    for (const retry of [false, true]) {
      const hit = await addressOf(orderId, uuid, retry);
      if (!hit) return new NextResponse('This photo is no longer on the AppWork order.', { status: 404 });
      const res = await fetch(hit.url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      // A held address that has just expired: read the order once more and try again.
      if ((res.status === 403 || res.status === 400) && !retry) continue;
      if (!res.ok || !res.body) return new NextResponse(`AppWork's storage answered ${res.status}.`, { status: 502 });
      const download = new URL(req.url).searchParams.get('download') === '1';
      const type = res.headers.get('content-type') || hit.type || 'application/octet-stream';
      /* An iPhone's HEIC shows only in Safari: shown as JPEG instead (lib/heic). A download keeps the original. */
      if (!download) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        const jpeg = await heicToJpeg(type, bytes).catch(() => null);
        return new NextResponse(jpeg ?? bytes, { headers: {
          'content-type': jpeg ? 'image/jpeg' : type,
          'cache-control': 'private, max-age=3600',
        } });
      }
      return new NextResponse(res.body, { headers: {
        'content-type': type,
        'cache-control': 'private, max-age=3600',
        ...(download ? { 'content-disposition': `attachment; filename="appwork-${orderId}-${uuid.slice(0, 8)}"` } : {}),
      } });
    }
    return new NextResponse('The photo could not be read.', { status: 502 });
  } catch (e: any) {
    const msg = e instanceof AppworkError ? e.message : `AppWork did not answer: ${String(e?.message ?? e)}`;
    return new NextResponse(msg, { status: 502 });
  }
}
