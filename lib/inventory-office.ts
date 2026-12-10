'use server';

/**
 * Inventory: what the office changes (docs/inventory-plan.md 3.2, 3.4, 3.7, 4). Written with the person's own
 * session, so row level security decides; each action checks the person's permission first and answers in
 * words. Stock that moves between lots (a void, a count) goes through the database's functions, which lock
 * the lots while they are counted.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, refusalAny, type Need } from '@/lib/permissions/server';
import { todayNY } from '@/lib/dates';
import { toCents } from '@/lib/inventory-classify';
import { placeLeftOut } from '@/lib/inventory-scope';

type Ok<T = {}> = { ok: true; error?: undefined } & T;
type No = { ok: false; error: string };
type Result<T = {}> = Ok<T> | No;

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const touch = () => revalidatePath('/inventory', 'layout');
const text = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max);

async function who(checks: Array<[string, Need]>, any = false): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = any ? await refusalAny(sb, checks) : await refusalAll(sb, checks);
  return refused ? { error: refused } : { sb, id: me.id };
}

/* ------------------------------------------------------------ activity */

/** A take or bring-back entered by mistake, before it is billed: its stock goes back where it came from. */
export async function voidMove(id: string, reason: string): Promise<Result> {
  const me = await who([['inventory.activity.moves', 'edit'], ['inventory.stock.stock', 'edit']], true);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'That entry isn’t here.' };
  if (!text(reason)) return { ok: false, error: 'Say why it is voided.' };
  const { error } = await me.sb.rpc('inventory_void_move', { p_move: id, p_reason: text(reason) });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/* ------------------------------------------------------------ the monthly count */

/** Opens this month's count: the field's phones show "Count the warehouse" until it is closed. */
export async function openCount(): Promise<Result> {
  const me = await who([['inventory.stock.stock', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { data: open } = await me.sb.from('inventory_counts').select('id').eq('status', 'open').limit(1);
  if (open?.length) return { ok: false, error: 'A count is open already: close it first.' };
  const { error } = await me.sb.from('inventory_counts').insert({ month: `${todayNY().slice(0, 7)}-01` });
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? 'This month’s count was done already.' : error.message };
  touch();
  return { ok: true };
}

/** A difference's reason, needed before the count closes. */
export async function setCountReason(lineId: string, reason: string): Promise<Result> {
  const me = await who([['inventory.stock.stock', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(lineId)) return { ok: false, error: 'That line isn’t here.' };
  const { data, error } = await me.sb.from('inventory_count_lines').update({ reason: text(reason) || null }).eq('id', lineId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'The count is closed, or the line isn’t here.' };
  touch();
  return { ok: true };
}

/** Closes the count: each difference becomes a count entry (a gain a new lot, a loss oldest first). */
export async function closeCount(id: string): Promise<Result> {
  const me = await who([['inventory.stock.stock', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'That count isn’t here.' };
  const { error } = await me.sb.rpc('inventory_close_count', { p_count: id });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/* ------------------------------------------------------------ appliances */

/** Where an appliance is meant to go (optional; the charge follows where it's installed). */
export async function setIntendedUnit(pieceId: string, unitId: string | null): Promise<Result> {
  const me = await who([['inventory.appliances.appliances', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(pieceId) || (unitId !== null && !isId(unitId))) return { ok: false, error: 'Pick the unit again.' };
  if (unitId && await placeLeftOut(me.sb, { unitId })) return { ok: false, error: 'That unit is left out of Inventory (Setup › Places). Pick another.' };
  const { data, error } = await me.sb.from('inventory_pieces').update({ intended_unit_id: unitId }).eq('id', pieceId)
    .in('status', ['ordered', 'in_stock']).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It is installed already, or isn’t here.' };
  touch();
  return { ok: true };
}

/**
 * Damaged, or sent back to the vendor (office only, with a reason): its cost is Nova's and never billed.
 * Only one still in the warehouse (or still expected); an installed one is moved, not written off.
 */
export async function writeOffAppliance(pieceId: string, how: 'damaged' | 'returned', reason: string): Promise<Result> {
  const me = await who([['inventory.appliances.appliances', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(pieceId) || !['damaged', 'returned'].includes(how)) return { ok: false, error: 'Try again.' };
  if (!text(reason)) return { ok: false, error: 'Say what happened.' };
  const { error } = await me.sb.rpc('inventory_write_off', { p_piece: pieceId, p_how: how, p_reason: text(reason) });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/** Something the field flagged, dealt with: what was done, in a line. */
export async function resolveFlag(id: string, resolution: string): Promise<Result> {
  const me = await who([['inventory.appliances.appliances', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'That isn’t here.' };
  if (!text(resolution)) return { ok: false, error: 'Say what was done.' };
  const { data, error } = await me.sb.from('inventory_flags').update({ resolved_at: new Date().toISOString(), resolved_by: me.id,
    resolution: text(resolution) }).eq('id', id).is('resolved_at', null).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It was dealt with already.' };
  touch();
  return { ok: true };
}

/* ------------------------------------------------------------ setup */

export type ItemInput = {
  id: string | null; category: 'flooring' | 'door_locks' | 'smoke_detectors' | 'appliances'; name: string; name_es: string; unit_word: string;
  appliance_kind: string | null; size: string | null; rm_item_id: number | null; price_rule: 'percent' | 'add' | 'flat' | 'none';
  price: string; photo_required: boolean; reorder_point: number | null; active: boolean;
};

/** An item of the catalog and its price rule: percent (on cost), add (dollars on cost), flat (dollars), or at cost. */
export async function saveItem(x: ItemInput): Promise<Result<{ id: string }>> {
  const me = await who([['inventory.setup.catalog', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!text(x.name) || !text(x.name_es)) return { ok: false, error: 'Give its name in English and Spanish.' };
  const tracked = x.category === 'appliances';
  if (tracked && !(x.appliance_kind && x.size)) return { ok: false, error: 'An appliance needs its type and size.' };
  let price_bp: number | null = null;
  let price_cents: number | null = null;
  if (x.price_rule === 'percent') {
    const pct = Number(String(x.price).replace('%', ''));
    if (!Number.isFinite(pct) || pct < 0 || pct > 1000) return { ok: false, error: 'Type the percent, like 10.' };
    price_bp = Math.round(pct * 100);
  } else if (x.price_rule === 'add' || x.price_rule === 'flat') {
    price_cents = toCents(x.price);
    if (price_cents === null || price_cents < 0) return { ok: false, error: 'Type the dollars, like 45.00.' };
  }
  const row = {
    category: x.category, tracked, name: text(x.name, 80), name_es: text(x.name_es, 80), unit_word: x.unit_word === 'case' ? 'case' : 'piece',
    appliance_kind: tracked ? x.appliance_kind : null, size: tracked ? text(x.size, 12) : null,
    rm_item_id: Number.isInteger(x.rm_item_id) ? x.rm_item_id : null, price_rule: x.price_rule, price_bp, price_cents,
    photo_required: !!x.photo_required, reorder_point: Number.isInteger(x.reorder_point) && x.reorder_point! >= 0 ? x.reorder_point : null,
    active: !!x.active,
  };
  const q = isId(x.id) ? me.sb.from('inventory_items').update(row).eq('id', x.id) : me.sb.from('inventory_items').insert(row);
  const { data, error } = await q.select('id');
  if (error) return { ok: false, error: /kind_size/.test(error.message) ? 'There is an item of that type and size already.' : error.message };
  if (!data?.length) return { ok: false, error: 'It wasn’t saved.' };
  touch();
  return { ok: true, id: data[0].id };
}

/** The cap per check, posting by itself, when an appliance waits too long, and the billing location. */
export async function saveSettings(x: { cap: string; autoPost: boolean; staleDays: number; billingLocation: number | null }): Promise<Result> {
  const me = await who([['inventory.setup.general', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const cap = toCents(x.cap);
  if (cap === null || cap < 10000 || cap > 10000000) return { ok: false, error: 'The cap is between $100 and $100,000.' };
  if (!Number.isInteger(x.staleDays) || x.staleDays < 1 || x.staleDays > 120) return { ok: false, error: 'Days are between 1 and 120.' };
  const { error } = await me.sb.from('inventory_settings').upsert({ id: 1, cap_cents: cap, auto_post: !!x.autoPost, stale_days: x.staleDays,
    billing_location: Number.isInteger(x.billingLocation) ? x.billingLocation : null, updated_at: new Date().toISOString(), updated_by: me.id });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/**
 * A location's Rent Manager accounts, each read from that location (never carried from another): the
 * portfolio's customer account in the billing location, Nova's vendor there, the bank, the expense account
 * for each item type. Confirmed by a person before the first posting.
 */
export async function saveRmMap(x: { locationId: number; customerId: number | null; vendorId: number | null; bankId: number | null;
  gl: Record<string, number>; chargeTypes: Record<string, number>; confirm: boolean }): Promise<Result> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Number.isInteger(x.locationId)) return { ok: false, error: 'Pick the location.' };
  const ints = (o: Record<string, number>) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => Number.isInteger(v)));
  const n = (v: unknown) => (Number.isInteger(v) ? v : null);
  const { data, error } = await me.sb.from('inventory_rm_map').update({
    customer_id: n(x.customerId), vendor_id: n(x.vendorId), bank_id: n(x.bankId), gl: ints(x.gl), charge_types: ints(x.chargeTypes),
    confirmed_at: x.confirm ? new Date().toISOString() : null, confirmed_by: x.confirm ? me.id : null, updated_at: new Date().toISOString(),
  }).eq('location_id', x.locationId).select('location_id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That location isn’t set up yet: read Rent Manager first.' };
  touch();
  return { ok: true };
}

export type PlaceChange = { locationId?: number | null; propertyId?: string | null; unitId?: string | null; included: boolean };

/**
 * Puts places in Inventory or leaves them out (Setup › Places): a whole location, one property, or one unit.
 * Left out, a place isn't offered to the field and gets no new stock or appliance; its history stays.
 */
export async function savePlaces(changes: PlaceChange[]): Promise<Result<{ saved: number }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Array.isArray(changes) || !changes.length) return { ok: false, error: 'Nothing changed.' };
  if (changes.length > 2000) return { ok: false, error: 'Too many changes at once: save in parts.' };
  let saved = 0;
  for (const c of changes) {
    const r = await placeIncluded(me.sb, c);
    if (!r.ok) { touch(); return { ok: false, error: saved ? `${saved} saved, then: ${r.error}` : r.error }; }
    saved++;
  }
  touch();
  return { ok: true, saved };
}

async function placeIncluded(sb: any, x: PlaceChange): Promise<Result> {
  let row: { location_id: number | null; property_id: string | null; unit_id: string | null };
  if (Number.isInteger(x.locationId)) row = { location_id: x.locationId!, property_id: null, unit_id: null };
  else if (isId(x.unitId)) {
    // A unit row also names its property, so the property limit covers it.
    const { data: u } = await sb.from('inventory_units').select('id, property_id').eq('id', x.unitId).maybeSingle();
    if (!u) return { ok: false, error: 'That unit isn’t here.' };
    row = { location_id: null, property_id: u.property_id, unit_id: u.id };
  } else if (isId(x.propertyId)) row = { location_id: null, property_id: x.propertyId, unit_id: null };
  else return { ok: false, error: 'Pick the place.' };

  const match = (q: any) => (row.location_id != null ? q.eq('location_id', row.location_id)
    : row.unit_id ? q.eq('unit_id', row.unit_id) : q.eq('property_id', row.property_id).is('unit_id', null));
  if (x.included) {
    const { error } = await match(sb.from('inventory_excluded').delete());
    if (error) return { ok: false, error: error.message };
    // A delete refused by row level security says nothing: check it took.
    const { data: still } = await match(sb.from('inventory_excluded').select('id'));
    if (still?.length) return { ok: false, error: 'It wasn’t put back.' };
  } else {
    const { data: had } = await match(sb.from('inventory_excluded').select('id'));
    if (!had?.length) {
      const { data, error } = await sb.from('inventory_excluded').insert(row).select('id');
      if (error) return { ok: false, error: error.message };
      if (!data?.length) return { ok: false, error: 'It wasn’t saved.' };
    }
  }
  return { ok: true };
}

/** One property's units, for Setup › Places (units no longer in Rent Manager are left off). */
export async function propertyUnits(propertyId: string): Promise<Result<{ units: { id: string; name: string }[] }>> {
  const me = await who([['inventory.setup.rm', 'view']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(propertyId)) return { ok: false, error: 'Pick the property.' };
  const { data, error } = await me.sb.from('inventory_units').select('id, name').eq('property_id', propertyId).is('gone_at', null).limit(1000);
  if (error) return { ok: false, error: error.message };
  const units = (data ?? []) as { id: string; name: string }[];
  units.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return { ok: true, units };
}

/**
 * A property billed to another customer account than its location's (a portfolio inside a location). The
 * customer account is in the billing location. Clearing it puts the property back on its location's account.
 */
export async function saveCustomer(propertyId: string, customerId: number | null): Promise<Result> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(propertyId)) return { ok: false, error: 'Pick the property.' };
  if (customerId == null) {
    const { error } = await me.sb.from('inventory_rm_customers').delete().eq('property_id', propertyId);
    if (error) return { ok: false, error: error.message };
    // A delete refused by row level security says nothing: check it took.
    const { data: still } = await me.sb.from('inventory_rm_customers').select('property_id').eq('property_id', propertyId);
    if (still?.length) return { ok: false, error: 'It wasn’t cleared.' };
  } else {
    if (!Number.isInteger(customerId) || customerId <= 0) return { ok: false, error: 'Type the customer’s Rent Manager number.' };
    const { data, error } = await me.sb.from('inventory_rm_customers').upsert({ property_id: propertyId, customer_id: customerId, set_at: new Date().toISOString(), set_by: me.id })
      .select('property_id');
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: 'It wasn’t saved.' };
  }
  touch();
  return { ok: true };
}
