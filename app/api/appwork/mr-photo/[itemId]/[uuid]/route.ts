import { NextResponse } from 'next/server';
import { heicToJpeg } from '@/lib/heic';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusalAll } from '@/lib/permissions/server';
import { boardCard, boardSession, BoardError } from '@/lib/appwork-board';
import { awMakeReady, AppworkError } from '@/lib/appwork';
import { photoAddressIn } from '@/lib/compliance-make-ready-core';
import { paintSettings } from '@/lib/appwork-paint';
import { tubSettings } from '@/lib/appwork-tubs';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * One photo on a unit paint task (a make-ready board task), through the portal, as the tubs' photos
 * are (app/api/appwork/photo): AppWork's addresses are presigned and expire, so none is kept; the
 * task's card is read again for a fresh one and the image is passed through. The browser never sees
 * an AppWork address or token.
 *
 * Only for someone who may see the Tubs and unit paints step, and only a photo the portal kept on a
 * task of one of the chosen painters: no other AppWork file can be fetched through here.
 */
const fresh = new Map<number, { at: number; urls: Map<string, { url: string; type: string }> }>();
const HOLD_MS = 4 * 60 * 1000;

async function addressOf(db: any, item: any, uuid: string, retry: boolean) {
  const held = fresh.get(item.item_id);
  if (held && !retry && Date.now() - held.at < HOLD_MS && held.urls.has(uuid)) return held.urls.get(uuid)!;
  const urls = new Map<string, { url: string; type: string }>();
  const take = (task: any) => {
    for (const p of Array.isArray(item.photos) ? item.photos : []) {
      const hit = photoAddressIn(task, String(p.uuid));
      if (hit) urls.set(String(p.uuid), hit);
    }
  };
  // The board's own read first (it is where the photo was seen), then AppWork's public API.
  const { data: card } = await db.from('compliance_mr_cards').select('card_id, aw_property_id, unit_number').eq('card_id', item.card_id).maybeSingle();
  if (card?.unit_number) {
    try {
      const raw = await boardCard(await boardSession(db), Number(card.aw_property_id), String(card.unit_number), Number(card.card_id));
      const task = (Array.isArray(raw?.items) ? raw.items : []).find((t: any) => Number(t?.id) === Number(item.item_id));
      if (task) take(task);
    } catch (e) { if (!(e instanceof BoardError)) throw e; }
  }
  if (!urls.has(uuid)) {
    try {
      const mr = await awMakeReady(Number(item.card_id));
      const task = (Array.isArray(mr?.tasks) ? mr.tasks : []).find((t: any) => Number(t?.id) === Number(item.item_id));
      if (task) take(task);
    } catch (e) { if (!(e instanceof AppworkError)) throw e; }
  }
  fresh.set(item.item_id, { at: Date.now(), urls });
  if (fresh.size > 200) fresh.delete(fresh.keys().next().value!);
  return urls.get(uuid) ?? null;
}

export async function GET(req: Request, { params }: { params: Promise<{ itemId: string; uuid: string }> }) {
  const { itemId: idText, uuid } = await params;
  const itemId = Number(idText);
  if (!Number.isInteger(itemId) || !/^[\w-]{1,80}$/.test(uuid)) return new NextResponse('Not found', { status: 404 });

  const sb = await supabaseServer();
  if (await refusalAll(sb, [['payroll.runs', 'view'], ['payroll.runs.tubs', 'view']])) return new NextResponse('Not found', { status: 404 });
  // The board's tables are Compliance's: read with the server's client, now that the step's permission is checked.
  const db = supabaseAdmin();
  if (!db) return new NextResponse('The portal cannot read the board here.', { status: 503 });
  const { data: item } = await db.from('compliance_mr_items').select('item_id, card_id, assignee_kind, assignee_id, photos').eq('item_id', itemId).maybeSingle();
  const [{ painters }, { tech }] = await Promise.all([paintSettings(db), tubSettings(db)]);
  /* A chosen painter's task (unit paints), or the tub tech's (tubs from the make-ready board, owner, Dec 9 2026). */
  const mine = item && (painters.some((p) => p.id === Number(item.assignee_id) && p.kind === item.assignee_kind)
    || (tech.id != null && item.assignee_kind === 'tech' && Number(item.assignee_id) === tech.id));
  const known = mine && (Array.isArray(item.photos) ? item.photos : []).some((p: any) => String(p?.uuid) === uuid);
  if (!known) return new NextResponse('Not found', { status: 404 });

  try {
    for (const retry of [false, true]) {
      const hit = await addressOf(db, item, uuid, retry);
      if (!hit) return new NextResponse('This photo is no longer on the AppWork task.', { status: 404 });
      const res = await fetch(hit.url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      // A held address that has just expired: read the task once more and try again.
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
        ...(download ? { 'content-disposition': `attachment; filename="appwork-task-${itemId}-${uuid.slice(0, 8)}"` } : {}),
      } });
    }
    return new NextResponse('The photo could not be read.', { status: 502 });
  } catch (e: any) {
    return new NextResponse(`AppWork did not answer: ${String(e?.message ?? e).slice(0, 200)}`, { status: 502 });
  }
}
