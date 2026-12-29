/**
 * Inventory's page loaders (docs/inventory-plan.md). Read with the person's own session, so row level
 * security and their property limit decide what comes back: someone with only the field pages gets no
 * cost from any of these, because the tables that hold costs refuse them. Server only.
 */
import { todayNY } from '@/lib/dates';
import { weekOf } from '@/lib/inventory-money';
import { leftOut, loadExcluded } from '@/lib/inventory-scope';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export type Category = 'flooring' | 'door_locks' | 'smoke_detectors' | 'appliances';
export const CATEGORY_LABEL: Record<Category, string> = {
  flooring: 'Flooring', door_locks: 'Door locks', smoke_detectors: 'Smoke detectors', appliances: 'Appliances',
};

export type Item = {
  id: string; category: Category; tracked: boolean; name: string; name_es: string; unit_word: string;
  appliance_kind: string | null; size: string | null; rm_item_id: number | null; rm_item_name: string | null;
  price_rule: 'percent' | 'add' | 'flat' | 'none'; price_bp: number | null; price_cents: number | null;
  photo_required: boolean; reorder_point: number | null; active: boolean; sort: number;
};
export type Settings = { cap_cents: number; auto_post: boolean; stale_days: number; billing_location: number | null; updated_at: string };
export type Unit = { id: string; name: string; address: string | null; property_id: string; property: string | null; rm_location_id: number };
export type Move = {
  id: string; kind: string; item_id: string; piece_id: string | null; qty: number; unit_id: string | null; from_unit_id: string | null;
  property_id: string | null; reason: string | null; note: string | null; note_lang: string | null; photos: string[];
  by: string; at: string; day: string; run_id: string | null; voided_at: string | null; void_reason: string | null;
};
export type Piece = {
  id: string; item_id: string; purchase_line_id: string | null; serial: string | null; brand: string | null; model: string | null;
  color: string | null; status: 'ordered' | 'in_stock' | 'installed' | 'damaged' | 'returned';
  intended_unit_id: string | null; current_unit_id: string | null; received_at: string | null; installed_at: string | null; created_at: string;
};

const ITEM_COLS = 'id, category, tracked, name, name_es, unit_word, appliance_kind, size, rm_item_id, rm_item_name, price_rule, price_bp, price_cents, photo_required, reorder_point, active, sort';
const MOVE_COLS = 'id, kind, item_id, piece_id, qty, unit_id, from_unit_id, property_id, reason, note, note_lang, photos, by, at, day, run_id, voided_at, void_reason';
const PIECE_COLS = 'id, item_id, purchase_line_id, serial, brand, model, color, status, intended_unit_id, current_unit_id, received_at, installed_at, created_at';
const UNIT_COLS = 'id, name, address, property_id, rm_location_id, properties(name)';

const unitOf = (r: any): Unit => ({ id: r.id, name: r.name, address: r.address, property_id: r.property_id,
  property: r.properties?.name ?? null, rm_location_id: r.rm_location_id });

/** Every row of a read, a page at a time (the API returns at most 1,000 rows a read). */
async function all<T>(q: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function loadItems(sb: any, opts: { all?: boolean } = {}): Promise<Item[]> {
  let q = sb.from('inventory_items').select(ITEM_COLS).order('sort');
  if (!opts.all) q = q.eq('active', true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as Item[];
}

export async function loadSettings(sb: any): Promise<Settings> {
  const { data } = await sb.from('inventory_settings').select('cap_cents, auto_post, stale_days, billing_location, updated_at').eq('id', 1).maybeSingle();
  return (data ?? { cap_cents: 500000, auto_post: false, stale_days: 14, billing_location: null, updated_at: new Date().toISOString() }) as Settings;
}

/** On hand per item, from the lots (office only: the view carries value). */
export async function loadOnHand(sb: any): Promise<Map<string, { on_hand: number; value_cents: number; last_received: string | null }>> {
  const { data } = await sb.from('inventory_on_hand').select('item_id, on_hand, value_cents, last_received');
  return new Map((data ?? []).map((r: any) => [r.item_id, { on_hand: r.on_hand, value_cents: Number(r.value_cents), last_received: r.last_received }]));
}

/* ------------------------------------------------------------ units */

/** A unit as people name it: its property, then the unit ("103" alone is in many properties). */
export const unitLabel = (u: Unit | undefined | null) => (u ? (u.property ? `${u.property}\u00a0· ${u.name}` : u.name) : '');

export async function loadUnitsById(sb: any, ids: string[]): Promise<Map<string, Unit>> {
  const want = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, Unit>();
  for (let i = 0; i < want.length; i += 200) {
    const { data } = await sb.from('inventory_units').select(UNIT_COLS).in('id', want.slice(i, i + 200));
    for (const r of data ?? []) out.set(r.id, unitOf(r));
  }
  return out;
}

/**
 * Units by the shorthand people already use ("73-C06", "217 B10") or by street: every word typed must
 * appear in the unit's name, address or property, in any order. At most 20, closest first.
 */
export async function searchUnits(sb: any, typed: string): Promise<Unit[]> {
  const words = typed.toLowerCase().replace(/[^a-z0-9#\s-]/g, ' ').split(/[\s-]+/).filter(Boolean).slice(0, 4);
  if (!words.length) return [];
  let q = sb.from('inventory_units').select(UNIT_COLS).is('gone_at', null).limit(120);
  for (const w of words) q = q.or(`name.ilike.%${w}%,address.ilike.%${w}%`);
  const [{ data }, x] = await Promise.all([q, loadExcluded(sb)]);
  const flat = (u: Unit) => u.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = words.join('');
  // Places left out of Inventory (Setup › Places) are never offered.
  return ((data ?? []).map(unitOf) as Unit[])
    .filter((u) => !leftOut(x, { unitId: u.id, propertyId: u.property_id, locationId: u.rm_location_id }))
    .sort((a, b) => Number(!flat(a).startsWith(want)) - Number(!flat(b).startsWith(want)) || a.name.localeCompare(b.name, 'en', { numeric: true }))
    .slice(0, 20);
}

/** The units this person used lately, newest first (the field's "Units you used lately"). */
export async function recentUnits(sb: any, me: string, n = 6): Promise<Unit[]> {
  const { data } = await sb.from('inventory_moves').select('unit_id, at').eq('by', me).not('unit_id', 'is', null)
    .order('at', { ascending: false }).limit(60);
  const ids: string[] = [...new Set<string>((data ?? []).map((r: any) => r.unit_id as string))].slice(0, n);
  const [units, x] = await Promise.all([loadUnitsById(sb, ids), loadExcluded(sb)]);
  return ids.map((id) => units.get(id))
    .filter((u) => u && !leftOut(x, { unitId: u.id, propertyId: u.property_id, locationId: u.rm_location_id })) as Unit[];
}

export type PropertyRow = { id: string; name: string; rm_location_id: number };
/**
 * Properties for a common area (no unit): those the person's units list covers. With `open`, only the ones
 * in Inventory (the field's picker); without, all of them (history filters and Setup).
 */
export async function loadProperties(sb: any, opts: { open?: boolean } = {}): Promise<PropertyRow[]> {
  // The Rent Manager properties, from the one property foundation.
  const rows: PropertyRow[] = (await loadPropertyFoundation(sb)).properties.filter((n) => n.active && n.rmPropertyId != null)
    .map((n) => ({ id: n.id, name: n.name, rm_location_id: n.locationId! })).sort((a, b) => a.name.localeCompare(b.name));
  if (!opts.open) return rows;
  const x = await loadExcluded(sb);
  return rows.filter((p) => !leftOut(x, { propertyId: p.id, locationId: p.rm_location_id }));
}

/* ------------------------------------------------------------ movements */

export async function loadMyMoves(sb: any, me: string, since: string): Promise<Move[]> {
  const { data, error } = await sb.from('inventory_moves').select(MOVE_COLS).eq('by', me).gte('day', since)
    .order('at', { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Move[];
}

export type MoveFilter = { from?: string; to?: string; item?: string; unit?: string; property?: string; person?: string; kind?: string };
export async function loadMoves(sb: any, f: MoveFilter = {}): Promise<Move[]> {
  return all<Move>(() => {
    let q = sb.from('inventory_moves').select(MOVE_COLS).order('at', { ascending: false }).order('id');
    if (f.from) q = q.gte('day', f.from);
    if (f.to) q = q.lte('day', f.to);
    if (f.item) q = q.eq('item_id', f.item);
    if (f.unit) q = q.eq('unit_id', f.unit);
    if (f.property) q = q.eq('property_id', f.property);
    if (f.person) q = q.eq('by', f.person);
    if (f.kind) q = q.eq('kind', f.kind);
    return q;
  });
}

/** Names of the people behind entries (a person reads names through the shared profiles list). */
export async function loadPeople(sb: any, ids: string[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length) return new Map();
  const { data } = await sb.from('profiles').select('id, full_name, email').in('id', want);
  return new Map((data ?? []).map((p: any) => [p.id, p.full_name || p.email || 'Someone']));
}

/* ------------------------------------------------------------ appliances */

export async function loadPieces(sb: any, opts: { status?: string } = {}): Promise<Piece[]> {
  return all<Piece>(() => {
    let q = sb.from('inventory_pieces').select(PIECE_COLS).order('created_at', { ascending: false }).order('id');
    if (opts.status) q = q.eq('status', opts.status);
    return q;
  });
}

export async function loadPiece(sb: any, id: string): Promise<Piece | null> {
  const { data } = await sb.from('inventory_pieces').select(PIECE_COLS).eq('id', id).maybeSingle();
  return (data ?? null) as Piece | null;
}

/** Serials known to the portal, for finding an appliance by a photo of its sticker. */
export async function loadSerials(sb: any): Promise<{ id: string; serial: string }[]> {
  const rows = await all<{ id: string; serial: string | null }>(() => sb.from('inventory_pieces').select('id, serial').not('serial', 'is', null).order('id'));
  return rows.filter((r) => r.serial) as { id: string; serial: string }[];
}

/* ------------------------------------------------------------ counts */

export const monthStart = (day = todayNY()) => `${day.slice(0, 7)}-01`;

export async function loadOpenCount(sb: any): Promise<{ id: string; month: string } | null> {
  const { data } = await sb.from('inventory_counts').select('id, month').eq('status', 'open').order('month', { ascending: false }).limit(1);
  return (data?.[0] ?? null) as { id: string; month: string } | null;
}

export async function loadCountLines(sb: any, countId: string) {
  const { data } = await sb.from('inventory_count_lines').select('id, item_id, piece_id, counted, expected, reason, by, at').eq('count_id', countId);
  return (data ?? []) as { id: string; item_id: string; piece_id: string | null; counted: number | null; expected: number | null; reason: string | null; by: string; at: string }[];
}

/* ------------------------------------------------------------ purchases */

export type Purchase = {
  id: string; document_id: string | null; vendor_name: string; rm_vendor_id: number | null; doc_kind: string; doc_number: string | null;
  doc_date: string; total_cents: number; extras: { kind: string; cents: number }[]; pay_bank_id: number | null; status: string; created_at: string;
};
export type PurchaseLine = {
  id: string; purchase_id: string; sort: number; description: string; model: string | null; sku: string | null; item_id: string | null;
  stock: boolean; qty: number; cents: number; share_cents: number; total_cents: number; hi_qty: number; hi_cents: number | null;
  lo_qty: number; lo_cents: number | null;
};
const PURCHASE_COLS = 'id, document_id, vendor_name, rm_vendor_id, doc_kind, doc_number, doc_date, total_cents, extras, pay_bank_id, status, created_at';

export async function loadPurchases(sb: any): Promise<Purchase[]> {
  return all<Purchase>(() => sb.from('inventory_purchases').select(PURCHASE_COLS).order('doc_date', { ascending: false }).order('id'));
}
export async function loadPurchase(sb: any, id: string): Promise<{ purchase: Purchase; lines: PurchaseLine[] } | null> {
  // Both at once: the lines are found by the same id, so there is no need to wait for the purchase first.
  const [{ data: purchase }, { data: lines }] = await Promise.all([
    sb.from('inventory_purchases').select(PURCHASE_COLS).eq('id', id).maybeSingle(),
    sb.from('inventory_purchase_lines').select('*').eq('purchase_id', id).order('sort'),
  ]);
  if (!purchase) return null;
  return { purchase, lines: (lines ?? []) as PurchaseLine[] };
}

export type Doc = { id: string; file_name: string; mime: string; status: string; reading: any; problem: string | null; uploaded_at: string; uploaded_by: string | null };
export async function loadDocuments(sb: any, statuses = ['reading', 'read', 'failed']): Promise<Doc[]> {
  const { data } = await sb.from('inventory_documents').select('id, file_name, mime, status, reading, problem, uploaded_at, uploaded_by')
    .in('status', statuses).order('uploaded_at', { ascending: false }).limit(200);
  return (data ?? []) as Doc[];
}
export async function loadDocument(sb: any, id: string): Promise<(Doc & { file_path: string; sha256: string }) | null> {
  const { data } = await sb.from('inventory_documents').select('*').eq('id', id).maybeSingle();
  return data ?? null;
}

/* ------------------------------------------------------------ billing */

export type Run = { id: string; kind: 'weekly' | 'now'; week_start: string; week_end: string; status: string; prepared_at: string; posted_at: string | null; posted_by: string | null; summary: any };
export type RunBill = { id: string; run_id: string; kind: string; location_id: number; customer_id: number | null; category: Category; part: number; parts: number; total_cents: number; done_ref: string | null; done_at: string | null };
export type RunLine = { id: string; bill_id: string; location_id: number; property_id: string | null; unit_id: string | null; unit_label: string; item_id: string; rm_item_id: number | null; qty: number; unit_cents: number; markup_cents: number; move_ids: string[]; sort: number };

export async function loadRuns(sb: any): Promise<Run[]> {
  const { data } = await sb.from('inventory_runs').select('*').order('week_start', { ascending: false }).limit(104);
  return (data ?? []) as Run[];
}
export async function loadRun(sb: any, id: string) {
  const { data: run } = await sb.from('inventory_runs').select('*').eq('id', id).maybeSingle();
  if (!run) return null;
  const [{ data: bills }, { data: lines }, { data: posts }] = await Promise.all([
    sb.from('inventory_run_bills').select('*').eq('run_id', id).order('location_id').order('category').order('part'),
    sb.from('inventory_run_lines').select('*').eq('run_id', id).order('sort'),
    sb.from('inventory_rm_postings').select('id, doc_key, kind, bill_id, location_id, state, rm_id, rm_ref, amount_cents, error, posted_at, paid_at, paid_ref').eq('run_id', id),
  ]);
  return { run: run as Run, bills: (bills ?? []) as RunBill[], lines: (lines ?? []) as RunLine[], posts: (posts ?? []) as any[] };
}

export async function loadRmMap(sb: any) {
  const { data } = await sb.from('inventory_rm_map').select('*').order('location_id');
  return (data ?? []) as {
    location_id: number; location_name: string; customer_id: number | null; vendor_id: number | null; bank_id: number | null;
    gl: Record<string, number>; charge_types: Record<string, number>; pay_banks: { id: number; name: string }[]; po_user_id?: number | null;
    labels?: Record<string, string>; confirmed_at: string | null; confirmed_by: string | null;
  }[];
}

/* ------------------------------------------------------------ flags */

export type Flag = { id: string; kind: string; piece_id: string | null; unit_id: string | null; serial: string | null; brand: string | null;
  model: string | null; reason: string | null; photo: string | null; by: string; at: string; resolved_at: string | null; resolution: string | null };
export async function loadOpenFlags(sb: any): Promise<Flag[]> {
  const { data } = await sb.from('inventory_flags').select('*').is('resolved_at', null).order('at', { ascending: false }).limit(200);
  return (data ?? []) as Flag[];
}

/** This week and last, for headings. */
export const thisWeek = () => weekOf(todayNY());

/* ------------------------------------------------------------ what needs someone */

export type InventoryNeeds = {
  docs: Doc[]; flags: Flag[]; items: Item[]; low: Item[]; stale: any[]; waiting: any[]; posts: any[]; toPost: Run[]; runs: Run[];
  onHand: Awaited<ReturnType<typeof loadOnHand>>; settings: Settings; count: Awaited<ReturnType<typeof loadOpenCount>>;
  /** How many things need someone, of the kinds this person can see. */
  total: number;
};
/**
 * What needs someone in Inventory, by the one rule: what Inventory today lists, and what the Inventory
 * menu and Home count (sweep, Dec 15 2026: before, only Today counted it, and its total counted kinds the
 * person could not open). `sees` says which parts the person can view; a kind they can't see counts nothing.
 */
export async function inventoryNeeds(sb: any, sees: (part: string) => boolean): Promise<InventoryNeeds> {
  const { readAll } = await import('@/lib/supabase/read-all');
  const [docs, flags, items, onHand, settings, runs, count, { data: posts }, { data: waiting }] = await Promise.all([
    loadDocuments(sb, ['read', 'failed']), loadOpenFlags(sb), loadItems(sb), loadOnHand(sb), loadSettings(sb), loadRuns(sb), loadOpenCount(sb),
    sb.from('inventory_rm_postings').select('id, kind, state, run_id, purchase_id, error').neq('state', 'posted').neq('state', 'posting').limit(100),
    // Every appliance ordered or in the warehouse: more than a thousand would stop short without paging.
    readAll(() => sb.from('inventory_pieces').select('id, item_id, status, serial, created_at, received_at').in('status', ['ordered', 'in_stock']).order('id')),
  ]);
  const low = items.filter((i) => !i.tracked && i.reorder_point != null && (onHand.get(i.id)?.on_hand ?? 0) <= i.reorder_point);
  const stale = (waiting ?? []).filter((x: any) => Date.parse(x.received_at ?? x.created_at) < Date.now() - settings.stale_days * 86_400_000);
  const toPost = runs.filter((r) => ['prepared', 'stopped'].includes(r.status));
  const billing = sees('inventory.billing.runs'), appl = sees('inventory.appliances.appliances');
  const total = (sees('inventory.purchases.purchases') ? docs.length : 0) + (appl ? flags.length + stale.length : 0)
    + (sees('inventory.stock.stock') ? low.length : 0) + (billing ? (posts?.length ?? 0) + toPost.length : 0);
  return { docs, flags, items, low, stale, waiting: waiting ?? [], posts: posts ?? [], toPost, runs, onHand, settings, count, total };
}
