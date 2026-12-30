'use server';

/**
 * Inventory: what people change from the field pages and the office lists (docs/inventory-plan.md 3.2,
 * 3.3, 3.7). Written with the person's own session, so row level security and their property limit
 * decide; each action checks the person's permission first and says what to fix in words. A take or a
 * bring-back goes through public.inventory_take, which locks the item's stock while it is costed oldest
 * first. Files go to the private inventory-files bucket through an upload the server signs after its own
 * check (the bucket has no policy for signed-in people).
 *
 * Nothing here writes to Rent Manager: purchases and the weekly run post through lib/inventory-rm.ts. Editing or
 * deleting a purchase only reads it, to look for a posting whose answer was lost.
 */
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { randomUUID } from 'node:crypto';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, refusalAny, myPermissions, holds, type Need } from '@/lib/permissions/server';
import { cleanSerial, foldSerial, matchLast, matchSerial } from '@/lib/inventory-serial';
import { isLang, isReason, looksSpanish, type Lang } from '@/lib/inventory-words';
import { loadSerials, searchUnits, type Unit } from '@/lib/inventory-data';
import { LEFT_OUT, placeLeftOut } from '@/lib/inventory-scope';
import { todayNY } from '@/lib/dates';
import { costDocument, type ExtraKind } from '@/lib/inventory-money';
import { plansBareAppliance } from '@/lib/inventory-run-core';
import { lineKey, vendorKey } from '@/lib/inventory-classify';
import { advanceAfterScan, postingReady, settleLostPostings, updatePosted } from '@/lib/inventory-rm';
import { withRm } from '@/lib/rm-client';
import type { Result as Done } from '@/lib/actions';

// The error fields are named on success too: with strict off, TypeScript can't narrow on `ok` alone.
// The shared answer (lib/actions.ts), with what each action hands back, and why a field entry was refused (`code`, `n`).
type Ok<T = {}> = Extract<Done, { ok: true }> & { error?: undefined; code?: undefined; n?: undefined } & T;
type No = Extract<Done, { ok: false }> & { code?: string; n?: number };
type Result<T = {}> = Ok<T> | No;

const FIELD: Array<[string, Need]> = [['inventory.field.entries', 'edit']];
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const touch = () => revalidatePath('/inventory', 'layout');
/*
 * An entry from the phone revalidates nothing. Every Inventory page is rendered fresh on each visit
 * (force-dynamic, nothing cached), so there is nothing to mark out of date, and in this Next any
 * revalidatePath in an action re-renders the page the person is on inside the action's answer, whatever
 * path it names: every Save, and each item's Next in a count, waited on a page the phone then leaves
 * anyway (owner, Dec 21 2026: "make everything work much faster").
 */
const BUCKET = 'inventory-files';

async function who(checks: Array<[string, Need]>, any = false): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = any ? await refusalAny(sb, checks) : await refusalAll(sb, checks);
  return refused ? { error: refused } : { sb, id: me.id };
}

/* ------------------------------------------------------------ language and files */

/** The person's language for the field pages, kept on them so it follows them to any phone. */
export async function setLanguage(lang: string): Promise<Result> {
  if (!isLang(lang)) return { ok: false, error: 'Choose English or Spanish.' };
  // Only the field pages are in two languages; the switch is theirs.
  const me = await who([['inventory.field', 'view']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { error } = await me.sb.rpc('set_my_language', { lang });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/**
 * A one-time upload into the private bucket, signed after the person's own check: a photo from the field,
 * or a vendor's document from Purchases. The path is the server's, never the browser's.
 */
export async function uploadTicket(kind: 'photo' | 'sticker' | 'document', fileName: string): Promise<Result<{ path: string; token: string }>> {
  const checks: Array<[string, Need]> = kind === 'document' ? [['inventory.purchases.purchases', 'edit']]
    : [['inventory.field.entries', 'edit'], ['inventory.appliances.appliances', 'edit'], ['inventory.stock.stock', 'edit']];
  const me = await who(checks, kind !== 'document');
  if ('error' in me) return { ok: false, error: me.error };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'File storage is not set up on the server.' };
  const ext = (String(fileName).toLowerCase().match(/\.(pdf|jpe?g|png|heic|webp)$/)?.[1] ?? 'jpg').replace('jpeg', 'jpg');
  const path = `${kind}s/${todayNY().slice(0, 7)}/${randomUUID()}.${ext}`;
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: `The upload couldn’t start: ${error?.message ?? 'no answer'}.` };
  return { ok: true, path, token: data.token };
}

/** A file's link for 5 minutes, for someone who may see the page it belongs to. */
export async function fileLink(path: string): Promise<Result<{ url: string }>> {
  if (typeof path !== 'string' || !/^(photos|stickers|documents|statements)\/[\w/-]+\.(pdf|jpg|png|heic|webp)$/.test(path)) {
    return { ok: false, error: 'That file isn’t one of Inventory’s.' };
  }
  const office: Array<[string, Need]> = [['inventory.activity.moves', 'view'], ['inventory.appliances.appliances', 'view'],
    ['inventory.purchases.purchases', 'view'], ['inventory.billing.runs', 'view'], ['inventory.today.queue', 'view']];
  const me = await who(path.startsWith('documents/') || path.startsWith('statements/') ? office.slice(2) : [...office, ['inventory.field.entries', 'view']], true);
  if ('error' in me) return { ok: false, error: me.error };
  const { data, error } = await supabaseAdmin()!.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data) return { ok: false, error: 'The file couldn’t be opened.' };
  return { ok: true, url: data.signedUrl };
}

/* ------------------------------------------------------------ units */

export async function findUnits(typed: string): Promise<Result<{ units: Unit[] }>> {
  const me = await who([['inventory.field.entries', 'view'], ['inventory.appliances.appliances', 'view'], ['inventory.activity.moves', 'view']], true);
  if ('error' in me) return { ok: false, error: me.error };
  return { ok: true, units: await searchUnits(me.sb, String(typed ?? '').slice(0, 40)) };
}

/* ------------------------------------------------------------ counted stock */

export type TakeInput = {
  clientId: string; kind: 'take' | 'return'; itemId: string; qty: number; unitId?: string | null; propertyId?: string | null;
  reason: string; note?: string | null; photos?: string[]; lang?: Lang;
};

/** A take or a bring-back for one unit (or a common area). Sent twice from a phone, it is kept once. */
export async function recordTake(x: TakeInput): Promise<Result<{ id: string }>> {
  const me = await who(FIELD);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(x.clientId) || !isId(x.itemId)) return { ok: false, error: 'Pick the item again.' };
  if (!Number.isInteger(x.qty) || x.qty <= 0 || x.qty > 10000) return { ok: false, error: 'The quantity must be a whole number above zero.' };
  if (!isId(x.unitId) && !isId(x.propertyId)) return { ok: false, error: 'Pick the unit.' };
  if (!isReason(x.reason)) return { ok: false, error: 'Pick why.' };
  const photos = (x.photos ?? []).filter((p) => typeof p === 'string' && /^photos\//.test(p)).slice(0, 4);
  // The item and whether the place is left out are read together: one wait, not two.
  const [{ data: item }, out] = await Promise.all([
    me.sb.from('inventory_items').select('photo_required, tracked').eq('id', x.itemId).maybeSingle(),
    // A place left out of Inventory (Setup › Places) gets nothing new; bringing back what was taken there still works.
    x.kind === 'take' ? placeLeftOut(me.sb, { unitId: isId(x.unitId) ? x.unitId : null, propertyId: isId(x.unitId) ? null : x.propertyId }) : false,
  ]);
  if (!item || item.tracked) return { ok: false, error: 'That item isn’t counted stock.' };
  if (x.kind === 'take' && item.photo_required && !photos.length) return { ok: false, error: 'A picture is needed for this one.', code: 'photo' };
  if (out) return { ok: false, error: LEFT_OUT[x.lang === 'es' ? 'es' : 'en'] };
  const note = x.note ? String(x.note).trim().slice(0, 1000) : null;
  const { data, error } = await me.sb.rpc('inventory_take', {
    p_client_id: x.clientId, p_item: x.itemId, p_qty: x.qty, p_unit: isId(x.unitId) ? x.unitId : null,
    p_property: isId(x.unitId) ? null : x.propertyId, p_reason: x.reason, p_note: note,
    p_note_lang: note ? (looksSpanish(note) ? 'es' : x.lang === 'es' ? 'es' : 'en') : null, p_photos: photos, p_kind: x.kind === 'return' ? 'return' : 'take',
  });
  if (error) {
    const n = Number(String(error.message).match(/(\d+)/)?.[1] ?? 0);
    if (error.hint === 'on_hand') return { ok: false, error: error.message, code: 'on_hand', n };
    if (error.hint === 'took') return { ok: false, error: error.message, code: 'took', n };
    return { ok: false, error: error.message };
  }
  return { ok: true, id: data as string };
}

/* ------------------------------------------------------------ appliances */

export type StickerMatch = {
  kind: 'found' | 'choose' | 'none';
  pieces: { id: string; item_id: string; serial: string | null; brand: string | null; model: string | null; status: string;
    intended_unit: string | null; current_unit: string | null }[];
  expected: { item_id: string; n: number }[];   // appliances still expected, by type and size, for a new box
};

/** Find an appliance from what its sticker says (or the last characters typed). */
export async function findAppliance(read: { serial?: string | null; last?: string | null }): Promise<Result<StickerMatch>> {
  const me = await who([['inventory.field.entries', 'view'], ['inventory.appliances.appliances', 'view']], true);
  if ('error' in me) return { ok: false, error: me.error };
  const known = await loadSerials(me.sb);
  let ids: string[] = [];
  let kind: StickerMatch['kind'] = 'none';
  if (read.last) {
    ids = matchLast(read.last, known);
    kind = ids.length === 1 ? 'found' : ids.length ? 'choose' : 'none';
  } else if (read.serial) {
    const m = matchSerial(read.serial, known);
    if (m.kind === 'exact' || m.kind === 'near') { ids = [m.id]; kind = 'found'; }
    else if (m.kind === 'choose') { ids = m.ids; kind = 'choose'; }
  }
  const pieces = ids.length ? (await me.sb.from('inventory_pieces')
    .select('id, item_id, serial, brand, model, status, intended:inventory_units!inventory_pieces_intended_unit_id_fkey(name), current:inventory_units!inventory_pieces_current_unit_id_fkey(name)')
    .in('id', ids.slice(0, 8))).data ?? [] : [];
  const { data: open } = await me.sb.from('inventory_pieces').select('item_id').eq('status', 'ordered').is('serial', null);
  const counts = new Map<string, number>();
  for (const r of open ?? []) counts.set(r.item_id, (counts.get(r.item_id) ?? 0) + 1);
  return {
    ok: true, kind,
    pieces: pieces.map((p: any) => ({ id: p.id, item_id: p.item_id, serial: p.serial, brand: p.brand, model: p.model, status: p.status,
      intended_unit: p.intended?.name ?? null, current_unit: p.current?.name ?? null })),
    expected: [...counts].map(([item_id, n]) => ({ item_id, n })),
  };
}

type Sticker = { serial?: string | null; brand?: string | null; model?: string | null; photo?: string | null };
const stickerPhoto = (p: unknown) => (typeof p === 'string' && /^(stickers|photos)\//.test(p) ? p : null);

/**
 * A box arrived: the appliance the document listed by serial, or the oldest one still expected of the type
 * and size the receiver picked, gets the sticker's serial and is in stock. A box nothing expected is flagged.
 */
export async function receiveAppliance(x: Sticker & { clientId: string; pieceId?: string | null; itemId?: string | null }): Promise<Result<{ id: string | null; flagged?: boolean }>> {
  const me = await who(FIELD);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(x.clientId)) return { ok: false, error: 'Try again.' };
  const serial = cleanSerial(x.serial) || null;
  let pieceId = isId(x.pieceId) ? x.pieceId : null;
  if (!pieceId && isId(x.itemId)) {
    const { data } = await me.sb.from('inventory_pieces').select('id').eq('item_id', x.itemId).eq('status', 'ordered').is('serial', null)
      .order('created_at').limit(1);
    pieceId = data?.[0]?.id ?? null;
  }
  if (!pieceId) {
    const { error } = await me.sb.from('inventory_flags').insert({ kind: 'unexpected_box', serial, brand: x.brand ?? null, model: x.model ?? null, photo: stickerPhoto(x.photo) });
    if (error) return { ok: false, error: error.message };
    return { ok: true, id: null, flagged: true };
  }
  const { data: piece } = await me.sb.from('inventory_pieces').select('id, item_id, status, serial').eq('id', pieceId).maybeSingle();
  if (!piece) return { ok: false, error: 'That appliance isn’t in the portal.' };
  if (piece.status !== 'ordered') return { ok: true, id: piece.id };   // already received: nothing to do twice
  const { data: took, error: e1 } = await me.sb.from('inventory_pieces').update({
    status: 'in_stock', received_at: new Date().toISOString(), serial: piece.serial ?? serial, serial_folded: foldSerial(piece.serial ?? serial) || null,
    brand: x.brand ? String(x.brand).slice(0, 60) : undefined, model: x.model ? String(x.model).slice(0, 60) : undefined,
  }).eq('id', piece.id).eq('status', 'ordered').select('id');
  if (e1) return { ok: false, error: /duplicate|unique/i.test(e1.message) ? 'Another appliance already has this serial. Ask the office.' : e1.message };
  // Someone else received it a moment ago (or the update was refused): either way it isn't this receipt's.
  if (!took?.length) return { ok: true, id: piece.id };
  // Both writes run on the server one after the other, so the phone's signal can't drop between them; a
  // failure here is still said, never passed over. (Only the receiver's own movements are visible to them,
  // so "is there a receipt already" can't be asked here: someone else's would look missing.)
  const { error: e2 } = await me.sb.from('inventory_moves').insert({ client_id: x.clientId, kind: 'receive', item_id: piece.item_id, piece_id: piece.id, qty: 1,
    photos: stickerPhoto(x.photo) ? [stickerPhoto(x.photo)] : [] });
  if (e2 && !/duplicate|unique/i.test(e2.message)) return { ok: false, error: `It was marked in stock, but its record wasn’t kept: ${e2.message}. Tell the office.` };
  scannedIn(piece.id);
  return { ok: true, id: piece.id };
}

/**
 * An appliance has arrived: its purchase order in Rent Manager takes the count after the answer has gone back
 * to the phone (scan by scan, owner Dec 30 2026), so a slow Rent Manager never holds up a scan. A miss is
 * caught by the watch every two hours.
 */
function scannedIn(pieceId: string) {
  const db = supabaseAdmin();
  if (!db || postingReady()) return;
  after(() => advanceAfterScan(db, pieceId).catch(() => null));
}

/** An appliance not in the portal at all: the office is told, with the sticker's picture. */
export async function flagUnknownAppliance(x: Sticker): Promise<Result> {
  const me = await who(FIELD);
  if ('error' in me) return { ok: false, error: me.error };
  const { error } = await me.sb.from('inventory_flags').insert({ kind: 'unknown_appliance', serial: cleanSerial(x.serial) || null,
    brand: x.brand ?? null, model: x.model ?? null, photo: stickerPhoto(x.photo) });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Installed (or moved) into a unit. The charge always follows where it was installed (plan 3.2): a unit
 * other than the one it was set aside for asks why, and the office is told on Today.
 */
export async function placeAppliance(x: { clientId: string; pieceId: string; unitId: string; how: 'install' | 'move';
  reason?: string | null; oldOut?: boolean | null; photo?: string | null }): Promise<Result> {
  const me = await who(FIELD);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(x.clientId) || !isId(x.pieceId) || !isId(x.unitId)) return { ok: false, error: 'Pick the unit again.' };
  const [{ data: piece }, { data: unit }, out, { data: dup }] = await Promise.all([
    me.sb.from('inventory_pieces').select('id, item_id, status, intended_unit_id, current_unit_id').eq('id', x.pieceId).maybeSingle(),
    me.sb.from('inventory_units').select('id, property_id').eq('id', x.unitId).maybeSingle(),
    placeLeftOut(me.sb, { unitId: x.unitId }),
    me.sb.from('inventory_moves').select('id, kind, reason, photos').eq('client_id', x.clientId).maybeSingle(),
  ]);
  if (!piece) return { ok: false, error: 'That appliance isn’t in the portal.' };
  // Sent twice from a retry: the movement is kept once, and whatever didn't finish the first time is finished now.
  if (dup) return settlePlace(me.sb, piece, x.unitId, dup.kind === 'move', dup.reason ?? null, dup.photos?.[0] ?? null);
  if (!unit) return { ok: false, error: 'Pick the unit again.' };
  if (out) return { ok: false, error: LEFT_OUT.en };
  const moving = x.how === 'move' || piece.status === 'installed';
  if (!moving && !['in_stock', 'ordered'].includes(piece.status)) return { ok: false, error: 'This appliance is marked damaged or returned. Ask the office.' };
  if (moving && piece.current_unit_id === x.unitId) return { ok: false, error: 'It is already in that unit.' };
  const elsewhere = !moving && piece.intended_unit_id && piece.intended_unit_id !== x.unitId;
  if ((moving || elsewhere) && !isReason(x.reason)) return { ok: false, error: 'Pick why.', code: 'reason' };
  const photo = typeof x.photo === 'string' && /^photos\//.test(x.photo) ? [x.photo] : [];
  const { error } = await me.sb.from('inventory_moves').insert({
    client_id: x.clientId, kind: moving ? 'move' : 'install', item_id: piece.item_id, piece_id: piece.id, qty: moving ? 0 : -1,
    unit_id: x.unitId, from_unit_id: moving ? piece.current_unit_id : null, property_id: unit.property_id,
    reason: isReason(x.reason) ? x.reason : null, note: x.oldOut ? 'An old one was taken out.' : x.oldOut === false ? 'No old one taken out.' : null,
    photos: photo,
  });
  if (error) return { ok: false, error: error.message };
  return settlePlace(me.sb, piece, x.unitId, moving, x.reason ?? null, photo[0] ?? null);
}

/**
 * Once an install or move is kept, the appliance's place and the office's note are written together, and
 * both are checked: a retry of the same entry (same client_id) comes back here to finish what didn't.
 */
async function settlePlace(sb: any, piece: { id: string; status: string; intended_unit_id: string | null; current_unit_id: string | null },
  unitId: string, moving: boolean, reason: string | null, photo: string | null): Promise<Result> {
  const now = new Date().toISOString();
  const notify = moving || (!!piece.intended_unit_id && piece.intended_unit_id !== unitId);
  const placed = piece.status === 'installed' && piece.current_unit_id === unitId;
  const [upd, flag] = await Promise.all([
    placed ? null : sb.from('inventory_pieces').update({ status: 'installed', current_unit_id: unitId, installed_at: moving ? undefined : now,
      received_at: piece.status === 'ordered' ? now : undefined }).eq('id', piece.id).select('id'),
    notify ? sb.from('inventory_flags').select('id').eq('piece_id', piece.id).eq('kind', 'other_unit').eq('unit_id', unitId).is('resolved_at', null).limit(1) : null,
  ]);
  if (upd && (upd.error || !upd.data?.length)) return { ok: false, error: upd.error?.message ?? 'It wasn’t saved. Try again.' };
  if (piece.status === 'ordered') scannedIn(piece.id);   // installed straight from the order: it has arrived too
  if (notify && !flag?.data?.length) {
    const { error } = await sb.from('inventory_flags').insert({ kind: 'other_unit', piece_id: piece.id, unit_id: unitId, reason, photo });
    if (error) return { ok: false, error: error.message };
  }
  return { ok: true };
}

/* ------------------------------------------------------------ the monthly count */

export async function saveCount(x: { countId: string; itemId: string; counted?: number | null; pieceId?: string | null }): Promise<Result> {
  const me = await who(FIELD);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(x.countId) || !isId(x.itemId)) return { ok: false, error: 'Try again.' };
  const shelf = !isId(x.pieceId);
  const [{ data: count }, wasQ] = await Promise.all([
    me.sb.from('inventory_counts').select('status').eq('id', x.countId).maybeSingle(),
    shelf ? me.sb.from('inventory_count_lines').select('id').eq('count_id', x.countId).eq('item_id', x.itemId).is('piece_id', null).maybeSingle() : null,
  ]);
  if (count?.status !== 'open') return { ok: false, error: 'There is no count open now.' };
  if (isId(x.pieceId)) {
    // Seen twice on the shelf is seen once (the unique index refuses the second).
    const { error } = await me.sb.from('inventory_count_lines').insert({ count_id: x.countId, item_id: x.itemId, piece_id: x.pieceId, counted: 1 });
    if (error && !/duplicate|unique/i.test(error.message)) return { ok: false, error: error.message };
  } else {
    if (!Number.isInteger(x.counted) || (x.counted as number) < 0) return { ok: false, error: 'Type how many, as a whole number.' };
    const was = wasQ?.data;
    const { error } = was
      ? await me.sb.from('inventory_count_lines').update({ counted: x.counted, by: me.id, at: new Date().toISOString() }).eq('id', was.id)
      : await me.sb.from('inventory_count_lines').insert({ count_id: x.countId, item_id: x.itemId, counted: x.counted });
    if (error) return { ok: false, error: error.message };
  }
  return { ok: true };
}

/* ------------------------------------------------------------ purchases */

export type PurchaseInput = {
  documentId: string | null; vendor: string; docKind: string; docNumber: string | null; docDate: string;
  totalCents: number; payBankId: number | null; rmVendorId: number | null;
  /** Editing a saved purchase: this replaces it, in one transaction (owner, Dec 29 2026). */
  replaceId?: string | null;
  extras: { kind: ExtraKind; label: string; cents: number }[];
  lines: { description: string; model: string | null; sku: string | null; qty: number; cents: number; itemId: string | null;
    stock: boolean; serials: string[]; brand: string | null;
    /** Each appliance's planned unit, in order (owner, Dec 23 2026: five fridges, five units). */
    intendedUnitIds: (string | null)[] }[];
};
const KINDS = ['sales_order', 'bill', 'invoice', 'receipt', 'estimate'];
const EXTRA_KINDS: ExtraKind[] = ['tax', 'shipping', 'delivery', 'fee', 'discount', 'other'];
const isInt = (n: unknown) => Number.isInteger(n);

/**
 * Save a reviewed document (plan 3.1, step 5). The costs are worked out here with costDocument, the same rule
 * the tests hold, and the database ties them again line by line; then everything is written in one
 * transaction by public.inventory_save_purchase, which also remembers how each line was matched.
 */
export async function savePurchase(x: PurchaseInput): Promise<Result<{ id: string }>> {
  const me = await who([['inventory.purchases.purchases', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!x || !String(x.vendor ?? '').trim()) return { ok: false, error: 'Fill in the vendor.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.docDate))) return { ok: false, error: 'Fill in the document’s date.' };
  if (!KINDS.includes(x.docKind)) return { ok: false, error: 'Pick what kind of document it is.' };
  if (!isInt(x.totalCents)) return { ok: false, error: 'Fill in the document’s total.' };
  if (!Array.isArray(x.lines) || !x.lines.length) return { ok: false, error: 'The purchase has no lines.' };
  if (!Array.isArray(x.extras) || x.extras.some((e) => !EXTRA_KINDS.includes(e.kind) || !isInt(e.cents))) return { ok: false, error: 'An extra has no amount.' };
  for (const [i, l] of x.lines.entries()) {
    if (!isInt(l.qty) || l.qty <= 0) return { ok: false, error: `Line ${i + 1}: the quantity must be a whole number above zero.` };
    if (!isInt(l.cents)) return { ok: false, error: `Line ${i + 1}: fill in its amount.` };
    if (l.stock && !isId(l.itemId)) return { ok: false, error: `Line ${i + 1}: pick the item, or mark it “not inventory”.` };
    if (!Array.isArray(l.intendedUnitIds ?? []) || (l.intendedUnitIds ?? []).length > l.qty) return { ok: false, error: `Line ${i + 1}: pick the units again.` };
    if ((l.intendedUnitIds ?? []).some((u) => u !== null && !isId(u))) return { ok: false, error: `Line ${i + 1}: pick the unit again.` };
  }
  // An appliance with no serial gets a planned unit only from someone given the early-bill action (owner,
  // Dec 23 2026: everyone else enters the serial first). The first serials typed go on a line's first pieces.
  const mayPlanBare = holds(await myPermissions(), 'inventory.bill_planned', 'allow');
  for (const [i, l] of x.lines.entries()) {
    const typed = (l.serials ?? []).map(cleanSerial).filter(Boolean).length;
    if (!mayPlanBare && plansBareAppliance(typed, l.intendedUnitIds ?? [])) {
      return { ok: false, error: `Line ${i + 1}: an appliance gets its planned unit once its serial number is in.` };
    }
    for (const u of new Set((l.intendedUnitIds ?? []).filter(Boolean) as string[])) {
      if (await placeLeftOut(me.sb, { unitId: u })) {
        return { ok: false, error: `Line ${i + 1}: that unit is left out of Inventory (Setup › Places). Pick another, or leave it empty.` };
      }
    }
  }
  const costed = costDocument({
    lines: x.lines.map((l, i) => ({ key: String(i), qty: l.qty, cents: l.cents, stock: l.stock })),
    extras: x.extras.map((e) => ({ kind: e.kind, cents: e.cents })), totalCents: x.totalCents,
  });
  if (!costed.ok) return { ok: false, error: costed.problem };
  const byKey = new Map(costed.lines.map((c) => [c.key, c]));
  const vk = vendorKey(x.vendor);

  const lines = x.lines.map((l, i) => {
    const c = byKey.get(String(i));
    const [hi, lo] = c ? (c.pieces.length === 2 ? c.pieces : [null, c.pieces[0]]) : [null, null];
    return {
      sort: i + 1, description: String(l.description ?? '').slice(0, 300) || `Line ${i + 1}`,
      model: l.model ? String(l.model).slice(0, 60) : null, sku: l.sku ? String(l.sku).slice(0, 60) : null,
      item_id: l.stock ? l.itemId : null, stock: l.stock, qty: l.qty, cents: l.cents,
      share_cents: c?.shareCents ?? 0, total_cents: c?.totalCents ?? 0,
      hi_qty: hi?.qty ?? 0, hi_cents: hi?.cents ?? null, lo_qty: lo?.qty ?? 0, lo_cents: lo?.cents ?? null,
      serials: (l.serials ?? []).map(cleanSerial).filter(Boolean),
      brand: l.brand ? String(l.brand).slice(0, 60) : null, intended_unit_ids: (l.intendedUnitIds ?? []).map((u) => u || null),
    };
  });
  for (const l of lines) {
    if (l.serials.length > l.qty) return { ok: false, error: `“${l.description}” has more serial numbers than appliances.` };
  }
  // An edit: a posting of it whose answer was lost is looked for first; the database refuses the rest.
  const replaceId = isId(x.replaceId) ? x.replaceId : null;
  if (replaceId) {
    const why = await lostPostings(replaceId);
    if (why) return { ok: false, error: why };
  }
  const learn = x.lines.map((l) => ({ vendor_key: vk, line_key: lineKey(l), item_id: l.stock ? l.itemId : null, not_stock: !l.stock }))
    .filter((l) => l.line_key !== 'text:');

  const { data, error } = await me.sb.rpc('inventory_save_purchase', { p: {
    document_id: isId(x.documentId) ? x.documentId : null, vendor_name: String(x.vendor).trim().slice(0, 120),
    rm_vendor_id: isInt(x.rmVendorId) ? x.rmVendorId : null, doc_kind: x.docKind,
    doc_number: x.docNumber ? String(x.docNumber).trim().slice(0, 60) : null, doc_date: x.docDate, total_cents: x.totalCents,
    extras: x.extras.map((e) => ({ kind: e.kind, label: String(e.label ?? '').slice(0, 80), cents: e.cents })),
    pay_bank_id: isInt(x.payBankId) ? x.payBankId : null, lines, learn, ...(replaceId ? { replace_id: replaceId } : {}),
  } });
  if (error) return { ok: false, error: error.message };
  // An edit of a purchase already in Rent Manager goes there now, when the person may post to it; otherwise
  // (or when Rent Manager refuses) the purchase page says it is waiting, and its Update button sends it.
  if (replaceId && isId(data)) await carryEdit(data as string);
  touch();
  return { ok: true, id: data as string };
}

/** Sends an edit to Rent Manager (lib/inventory-rm.ts updatePosted); what it couldn't do stays on the postings. */
async function carryEdit(purchaseId: string) {
  const db = supabaseAdmin();
  if (!db || postingReady() || !holds(await myPermissions(), 'inventory.post_rm', 'allow')) return;
  const { data } = await db.from('inventory_rm_postings').select('id').eq('purchase_id', purchaseId).not('needs_update_at', 'is', null).limit(1);
  if (!data?.length) return;
  await withRm((rm) => updatePosted(db, rm, purchaseId), { patient: true }).catch(() => null);
}

/** Looks in Rent Manager for the purchase's postings whose answer was lost; why it can't change, or null. */
async function lostPostings(purchaseId: string): Promise<string | null> {
  const db = supabaseAdmin();
  if (!db) return 'The server isn’t set up to check Rent Manager.';
  try { return await settleLostPostings(db, purchaseId); } catch (e: any) { return `Rent Manager couldn’t be checked: ${String(e?.message ?? e)}`; }
}

/**
 * Deletes a purchase with everything it made (owner, Dec 29 2026), while nothing from it has gone anywhere:
 * none of it is in Rent Manager, no appliance from it received, placed or billed, none of its stock used (the
 * database decides, in public.inventory_delete_purchase). Its document goes too, file and all, so the same file
 * can be uploaded again.
 */
export async function deletePurchase(id: string): Promise<Result> {
  const me = await who([['inventory.purchases.purchases', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'That purchase isn’t here.' };
  const why = await lostPostings(id);
  if (why) return { ok: false, error: why };
  const { data: docId, error } = await me.sb.rpc('inventory_delete_purchase', { pid: id });
  if (error) return { ok: false, error: error.message };
  if (isId(docId)) {
    const db = supabaseAdmin();
    const { data: doc } = db ? await db.from('inventory_documents').select('file_path').eq('id', docId).maybeSingle() : { data: null };
    if (db && doc) {
      const { error: e1 } = await db.storage.from(BUCKET).remove([doc.file_path]);
      const { error: e2 } = await db.from('inventory_documents').delete().eq('id', docId);
      if (e1 || e2) { touch(); return { ok: false, error: `The purchase was deleted, but its document wasn’t: ${(e1 ?? e2)!.message}` }; }
    }
  }
  touch();
  return { ok: true };
}

/** A document that isn't a purchase (a quote, a duplicate): set aside, kept for the record. */
export async function discardDocument(id: string): Promise<Result> {
  const me = await who([['inventory.purchases.purchases', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'That document isn’t here.' };
  const { data, error } = await me.sb.from('inventory_documents').update({ status: 'discarded' }).eq('id', id).neq('status', 'saved').select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It was saved already, or it isn’t here.' };
  touch();
  return { ok: true };
}
