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
import { applianceNames, toCents } from '@/lib/inventory-classify';
import { loadExcluded, placeLeftOut } from '@/lib/inventory-scope';
import { cleanSerial, foldSerial } from '@/lib/inventory-serial';
import { rmConfigured, rmPostingEnabled, withRm } from '@/lib/rm-client';
import { CATEGORIES, accountLabel, changedSince, findPlan, itemChoices, labelsFor, notInLocation, stillNeeds, type Account, type Choice, type Choices,
  type Found, type Plan, type RmSetup } from '@/lib/inventory-rm-setup';
import type { Result as Done } from '@/lib/actions';

// The shared answer (lib/actions.ts), with what each action hands back.
type Ok<T = {}> = Extract<Done, { ok: true }> & { error?: undefined } & T;
type No = Extract<Done, { ok: false }>;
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
 * Bills an appliance to its planned unit now, before it is installed or its serial is in (owner, Dec 23 2026:
 * the Inventory lead back-bills the owner). Only for someone given "Bill an appliance to its planned unit".
 * The next weekly run bills it; installed later in that unit nothing more is billed, installed elsewhere or
 * written off the owner is refunded (lib/inventory-run-core.ts). The database refuses everyone else.
 */
export async function billPlannedUnit(pieceId: string): Promise<Result> {
  const me = await who([['inventory.appliances.appliances', 'edit'], ['inventory.bill_planned', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(pieceId)) return { ok: false, error: 'That appliance isn’t here.' };
  const { data: piece } = await me.sb.from('inventory_pieces').select('intended_unit_id').eq('id', pieceId).maybeSingle();
  if (!piece) return { ok: false, error: 'That appliance isn’t here.' };
  if (!piece.intended_unit_id) return { ok: false, error: 'Set its planned unit first.' };
  if (await placeLeftOut(me.sb, { unitId: piece.intended_unit_id })) return { ok: false, error: 'That unit is left out of Inventory (Setup › Places). Pick another.' };
  const { error } = await me.sb.rpc('inventory_bill_planned', { p_piece: pieceId });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/** An early bill taken back before a weekly run billed it (a mistake): the appliance is waiting again. */
export async function takeBackEarlyBill(moveId: string, reason: string): Promise<Result> {
  const me = await who([['inventory.appliances.appliances', 'edit'], ['inventory.bill_planned', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(moveId)) return { ok: false, error: 'That isn’t here.' };
  if (!text(reason)) return { ok: false, error: 'Say why.' };
  const { error } = await me.sb.rpc('inventory_void_move', { p_move: moveId, p_reason: text(reason) });
  if (error) return { ok: false, error: error.message };
  touch();
  return { ok: true };
}

/**
 * An appliance's serial number typed in from its sticker, when the phone couldn't read it. Only one with no
 * serial yet: a serial read is never changed here. Without "Bill an appliance to its planned unit", nothing
 * else can be done with an appliance that has arrived until its serial is in (owner, Dec 23 2026).
 */
export async function setSerial(pieceId: string, serial: string): Promise<Result> {
  const me = await who([['inventory.appliances.appliances', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(pieceId)) return { ok: false, error: 'That appliance isn’t here.' };
  const clean = cleanSerial(serial);
  if (clean.length < 4) return { ok: false, error: 'Type the whole serial number from the sticker.' };
  const { data, error } = await me.sb.from('inventory_pieces').update({ serial: clean, serial_folded: foldSerial(clean) })
    .eq('id', pieceId).is('serial', null).select('id');
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? 'Another appliance already has this serial number.' : error.message };
  if (!data?.length) return { ok: false, error: 'It has a serial number already, or isn’t here.' };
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
  /* The Rent Manager item is picked from the billing location's own inventory items, never typed (owner,
     Dec 21 2026): the number is checked there and its name kept next to it. Rent Manager locations are
     separate databases, so it is only ever looked up in the billing location. */
  const rmItem = Number.isInteger(x.rm_item_id) && x.rm_item_id! > 0 ? x.rm_item_id! : null;
  let rmName: { rm_item_name: string | null } | {} = { rm_item_name: null };
  if (rmItem != null) {
    const billing = await billingLocation(me.sb);
    if (billing == null) return { ok: false, error: 'Pick the billing location first: the Rent Manager items are in it.' };
    if (rmConfigured()) {
      try {
        const found = await rmItemIn(billing, rmItem);
        if (!found) return { ok: false, error: 'That Rent Manager item isn’t in the billing location, or isn’t active there. Pick it again.' };
        rmName = { rm_item_name: found };
      } catch (e: any) {
        return { ok: false, error: `Rent Manager couldn’t be read, so the item wasn’t saved: ${String(e?.message ?? e)}` };
      }
    } else rmName = {}; // the test project: no Rent Manager to read, so the name kept so far stays
  }
  const row = {
    ...rmName,
    category: x.category, tracked, name: text(x.name, 80), name_es: text(x.name_es, 80), unit_word: x.unit_word === 'case' ? 'case' : 'piece',
    appliance_kind: tracked ? x.appliance_kind : null, size: tracked ? text(x.size, 12) : null,
    rm_item_id: rmItem, price_rule: x.price_rule, price_bp, price_cents,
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

/**
 * A new appliance size, added from a purchase's review when the document has one the catalog doesn't (owner,
 * Dec 29 2026: "create one from the portal if it doesn't exist"). Its inventory item is made in the billing
 * location first, set up like the catalog's other appliances of that type there (charge type, expense account,
 * markup), or adopted if one of that name is there already; then the catalog item, priced like them.
 */
export async function addApplianceItem(x: { kind: string; size: string }): Promise<Result<{ id: string; name: string; message: string }>> {
  const me = await who([['inventory.setup.catalog', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const names = applianceNames(x?.kind, x?.size);
  if (!names) return { ok: false, error: x?.kind === 'fridge' ? 'Type the fridge’s size in cubic feet, like 8.6.' : 'Type the range’s width in inches, like 24.' };
  const size = String(x.size).trim();
  const { data: all } = await me.sb.from('inventory_items').select('id, name, appliance_kind, size, rm_item_id, price_rule, price_bp, price_cents, photo_required, sort')
    .eq('category', 'appliances');
  const had = (all ?? []).find((i: any) => i.appliance_kind === x.kind && i.size === size);
  if (had) return { ok: true, id: had.id, name: had.name, message: `${had.name} is in the catalog already.` };
  // Set up like its own type if the catalog has one, else like any appliance.
  const like = (all ?? []).filter((i: any) => i.rm_item_id != null).sort((a: any, b: any) => Number(b.appliance_kind === x.kind) - Number(a.appliance_kind === x.kind))[0]
    ?? (all ?? [])[0] ?? null;

  let rm: { rm_item_id: number; rm_item_name: string } | null = null;
  let note = '';
  if (rmConfigured()) {
    if (!rmPostingEnabled()) return { ok: false, error: 'Writing to Rent Manager is switched off (RM_ENABLE_POSTING), so the item wasn’t added.' };
    const billing = await billingLocation(me.sb);
    if (billing == null) return { ok: false, error: 'Pick the billing location first: the Rent Manager items are in it.' };
    if (!like?.rm_item_id) return { ok: false, error: 'Link one appliance in the catalog to its Rent Manager item first: a new one is set up like it.' };
    try {
      rm = await withRm(async (c) => {
        const same = await c.getAll('InventoryItems', billing, { fields: 'InventoryItemID,Name,IsActive', filters: `Name,eq,${names.rmName.replace(/[,;]/g, ' ')}` });
        const found = same.find((r: any) => String(r.Name).trim() === names.rmName && r.IsActive !== false);
        if (found) return { rm_item_id: Number(found.InventoryItemID), rm_item_name: names.rmName };
        const tmpl = (await c.request('GET', `InventoryItems/${like.rm_item_id}`, { locationId: billing })).data;
        const t = Array.isArray(tmpl) ? tmpl[0] : tmpl;
        if (!t?.InventoryItemID) throw new Error(`Rent Manager item ${like.rm_item_id} isn’t in the billing location.`);
        const made = (await c.request('POST', 'InventoryItems', { locationId: billing, scope: 'inventory', body: [{
          Name: names.rmName, Description: names.rmDescription, IsInventory: true, IsActive: true,
          ...(t.IncomeChargeTypeID != null ? { IncomeChargeTypeID: t.IncomeChargeTypeID } : {}),
          ...(t.ExpenseGLAccountID != null ? { ExpenseGLAccountID: t.ExpenseGLAccountID } : {}),
          ...(t.Markup != null ? { Markup: t.Markup } : {}),
        }] })).data;
        const id = Number((Array.isArray(made) ? made[0] : made)?.InventoryItemID);
        if (!Number.isInteger(id) || id <= 0) throw new Error('Rent Manager answered without the new item’s number.');
        return { rm_item_id: id, rm_item_name: names.rmName };
      });
    } catch (e: any) {
      return { ok: false, error: `Rent Manager didn’t take the new item, so nothing was added: ${String(e?.message ?? e)}` };
    }
  } else note = ' Rent Manager can’t be reached from here: link its Rent Manager item in Setup › Catalog.';

  const sort = Math.max(0, ...(all ?? []).filter((i: any) => i.appliance_kind === x.kind).map((i: any) => i.sort ?? 0)) + 1;
  const { data, error } = await me.sb.from('inventory_items').insert({
    category: 'appliances', tracked: true, name: names.name, name_es: names.nameEs, unit_word: 'piece', appliance_kind: x.kind, size,
    rm_item_id: rm?.rm_item_id ?? null, rm_item_name: rm?.rm_item_name ?? null,
    price_rule: like?.price_rule ?? 'none', price_bp: like?.price_rule === 'percent' ? like.price_bp : null,
    price_cents: like && ['add', 'flat'].includes(like.price_rule) ? like.price_cents : null,
    photo_required: like?.photo_required ?? true, active: true, sort,
  }).select('id');
  if (error) return { ok: false, error: /kind_size/.test(error.message) ? 'There is an item of that type and size already.' : error.message };
  touch();
  return { ok: true, id: data[0].id, name: names.name,
    message: `${names.name} added to the catalog${rm ? ` and to Rent Manager as “${rm.rm_item_name}”` : ''}, priced like the other appliances.${note}` };
}

/** The cap per check, posting by itself, when an appliance waits too long, and the billing location. */
export async function saveSettings(x: { cap: string; autoPost: boolean; staleDays: number; billingLocation: number | null }): Promise<Result> {
  const me = await who([['inventory.setup.general', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const cap = toCents(x.cap);
  if (cap === null || cap < 10000 || cap > 10000000) return { ok: false, error: 'The cap is between $100 and $100,000.' };
  if (!Number.isInteger(x.staleDays) || x.staleDays < 1 || x.staleDays > 120) return { ok: false, error: 'Days are between 1 and 120.' };
  const next = Number.isInteger(x.billingLocation) ? x.billingLocation : null;
  /* The customer accounts and charge types are in the billing location, so moving it means each location's
     must be picked again: the ones confirmed so far stop being confirmed, and nothing posts until they are. */
  if (next !== await billingLocation(me.sb)) {
    const { data: ready } = await me.sb.from('inventory_rm_map').select('location_id').not('confirmed_at', 'is', null);
    if (ready?.length) {
      const { data: undone, error } = await me.sb.from('inventory_rm_map').update({ confirmed_at: null, confirmed_by: null })
        .not('confirmed_at', 'is', null).select('location_id');
      if (error) return { ok: false, error: error.message };
      if ((undone?.length ?? 0) < ready.length) return { ok: false, error: 'Moving the billing location means every location’s customer account is picked again, which needs Edit on the Rent Manager setup for every location. The billing location wasn’t changed.' };
    }
  }
  /* The catalog's Rent Manager items are the billing location's too, and a number means nothing in another
     location (each is its own database), so moving it unlinks them: each is picked again from the new one. */
  if (next !== await billingLocation(me.sb)) {
    const { data: linked } = await me.sb.from('inventory_items').select('id').not('rm_item_id', 'is', null);
    if (linked?.length) {
      const { data: undone, error } = await me.sb.from('inventory_items').update({ rm_item_id: null, rm_item_name: null })
        .not('rm_item_id', 'is', null).select('id');
      if (error) return { ok: false, error: error.message };
      if ((undone?.length ?? 0) < linked.length) return { ok: false, error: 'Moving the billing location unlinks every catalog item’s Rent Manager item, which needs Edit on the catalog. The billing location wasn’t changed.' };
    }
  }
  /* An update of the one settings row, never an upsert: an upsert is an insert first, and the settings may
     only be changed, not added, so row level security refused it ("new row violates row-level security
     policy", owner, Dec 2026, on changing the billing location). */
  const { data, error } = await me.sb.from('inventory_settings').update({ cap_cents: cap, auto_post: !!x.autoPost, stale_days: x.staleDays,
    billing_location: next, updated_at: new Date().toISOString(), updated_by: me.id })
    .eq('id', 1).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It wasn’t saved: the settings row is missing. Ask an admin.' };
  touch();
  return { ok: true };
}

/** The billing location, as saved: the customer accounts and charge types are in it. */
async function billingLocation(sb: any): Promise<number | null> {
  const { data } = await sb.from('inventory_settings').select('billing_location').eq('id', 1).maybeSingle();
  return Number.isInteger(data?.billing_location) ? data.billing_location : null;
}

/** Reads a location's lists from that location in Rent Manager. Null when Rent Manager isn't set up here. */
async function readChoices(locationId: number, isBilling: boolean): Promise<Choices | null> {
  if (!rmConfigured()) return null;
  const pick = (rows: any[], id: string, name: (r: any) => string) => rows
    .map((r) => ({ id: Number(r[id]), name: name(r).trim() })).filter((c) => Number.isInteger(c.id) && c.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return withRm(async (rm) => {
    const [vendors, banks, accounts, chargeTypes, properties, users] = [
      await rm.getAll('Vendors', locationId, { fields: 'VendorID,Name' }),
      await rm.getAll('Banks', locationId, { fields: 'BankID,Name' }),
      await rm.getAll('GLAccounts', locationId, { fields: 'GLAccountID,Reference,Name' }),
      isBilling ? await rm.getAll('ChargeTypes', locationId, { fields: 'ChargeTypeID,Name,Description' }) : [],
      isBilling ? await rm.getAll('Properties', locationId, { fields: 'PropertyID,Name' }) : [],
      isBilling ? await rm.getAll('Users', locationId, { fields: 'UserID,Name,IsActive', filters: 'IsActive,eq,true' }) : [],
    ];
    return {
      vendors: pick(vendors, 'VendorID', (r) => String(r.Name ?? '')),
      banks: pick(banks, 'BankID', (r) => String(r.Name ?? '')),
      accounts: pick(accounts, 'GLAccountID', (r) => [r.Reference, r.Name].filter(Boolean).join(' · ')),
      chargeTypes: pick(chargeTypes, 'ChargeTypeID', (r) => [r.Name, r.Description && r.Description !== r.Name ? r.Description : null].filter(Boolean).join(' · ')),
      properties: pick(properties, 'PropertyID', (r) => String(r.Name ?? '')),
      ...(isBilling ? { users: pick(users, 'UserID', (r) => String(r.Name ?? '')) } : {}),
    };
  });
}

/**
 * A location's Rent Manager lists for Setup to pick from, read from that location itself (so a number from
 * another location can't be picked). Null lists when Rent Manager isn't set up on this server (the test
 * project): the page then asks for the numbers.
 */
export async function rmChoices(locationId: number): Promise<Result<{ choices: Choices | null; billing: boolean }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Number.isInteger(locationId)) return { ok: false, error: 'Pick the location.' };
  const { data: row } = await me.sb.from('inventory_rm_map').select('location_id').eq('location_id', locationId).maybeSingle();
  if (!row) return { ok: false, error: 'That location isn’t set up yet: read Rent Manager first.' };
  const billing = (await billingLocation(me.sb)) === locationId;
  try {
    return { ok: true, choices: await readChoices(locationId, billing), billing };
  } catch (e: any) {
    return { ok: false, error: `Rent Manager couldn’t be read: ${String(e?.message ?? e)}` };
  }
}

/**
 * The billing location's active Rent Manager inventory items, for the catalog's Rent Manager item pick.
 * Null when Rent Manager isn't set up on this server (the test project): the page then asks for the number.
 */
export async function rmItems(): Promise<Result<{ items: Choice[] | null }>> {
  const me = await who([['inventory.setup.catalog', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const billing = await billingLocation(me.sb);
  if (billing == null) return { ok: false, error: 'Pick the billing location first: the Rent Manager items are in it.' };
  if (!rmConfigured()) return { ok: true, items: null };
  try {
    const rows = await withRm((rm) => rm.getAll('InventoryItems', billing, { fields: 'InventoryItemID,Name,IsActive' }));
    return { ok: true, items: itemChoices(rows) };
  } catch (e: any) {
    return { ok: false, error: `Rent Manager couldn’t be read: ${String(e?.message ?? e)}` };
  }
}

/** An active inventory item's name in the billing location; null when it isn't there or isn't active. */
async function rmItemIn(billing: number, id: number): Promise<string | null> {
  const r = await withRm((rm) => rm.request('GET', `InventoryItems/${id}`, { locationId: billing, query: { fields: 'InventoryItemID,Name,IsActive' } }));
  const row = Array.isArray(r.data) ? r.data[0] : r.data;
  return itemChoices(row ? [row] : []).find((c) => c.id === id)?.name ?? null;
}

/** Customer accounts in the billing location whose name has these words, for the customer picker. */
export async function findCustomers(words: string): Promise<Result<{ customers: Choice[] | null }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const w = text(words, 60).replace(/[,;]/g, ' ').trim();
  if (w.length < 2) return { ok: false, error: 'Type at least two letters of the name.' };
  const billing = await billingLocation(me.sb);
  if (billing == null) return { ok: false, error: 'Pick the billing location first: the customer accounts are in it.' };
  if (!rmConfigured()) return { ok: true, customers: null };
  try {
    const r = await withRm((rm) => rm.request('GET', 'Tenants', { locationId: billing,
      query: { filters: `Name,ct,${w}`, fields: 'TenantID,Name,Status', pagesize: 25, pagenumber: 1 } }));
    const rows = Array.isArray(r.data) ? r.data : [];
    return { ok: true, customers: rows.map((t: any) => ({ id: Number(t.TenantID), name: `${String(t.Name ?? '').trim()}${t.Status && t.Status !== 'Current' ? ` (${t.Status})` : ''}` }))
      .filter((c: Choice) => Number.isInteger(c.id)) };
  } catch (e: any) {
    return { ok: false, error: `Rent Manager couldn’t be read: ${String(e?.message ?? e)}` };
  }
}

/** A customer account's name, read from the billing location; null when it isn't there. */
async function customerIn(billing: number, id: number): Promise<string | null> {
  const r = await withRm((rm) => rm.request('GET', `Tenants/${id}`, { locationId: billing, query: { fields: 'TenantID,Name' } }));
  const t = Array.isArray(r.data) ? r.data[0] : r.data;
  return t && Number(t.TenantID) === id ? String(t.Name ?? '').trim() || `Customer ${id}` : null;
}

/**
 * A location's Rent Manager accounts, each checked against that location's own lists before it is kept
 * (never carried from another): the customer account in the billing location, Nova's vendor there, the
 * bank, the expense account for each item type, and in the billing location its stock accounts, Nova's
 * property and the charge types. Saving a location with everything it needs is the person's confirmation
 * (plan 3.5): picked by name from that location, by someone with Edit on it. One still missing something
 * is kept, unconfirmed, and nothing posts for it.
 */
export async function saveRmMap(x: RmSetup & { locationId: number }): Promise<Result<{ message: string }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Number.isInteger(x.locationId)) return { ok: false, error: 'Pick the location.' };
  const ints = (o: Record<string, number>) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => Number.isInteger(v) && v > 0));
  const n = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
  const billing = await billingLocation(me.sb);
  const isBilling = billing === x.locationId;
  const setup: RmSetup = { customerId: n(x.customerId), vendorId: n(x.vendorId), bankId: n(x.bankId), gl: ints(x.gl),
    chargeTypes: isBilling ? ints(x.chargeTypes) : {},
    // Only the billing card sends it; any other save leaves it as it was.
    ...(isBilling && 'poUserId' in x ? { poUserId: n(x.poUserId) } : {}) };
  if (!isBilling) for (const k of Object.keys(setup.gl)) if (k.startsWith('stock_') || k === 'nova_property') delete setup.gl[k];

  let labels: Record<string, string> = {};
  if (rmConfigured()) {
    let choices: Choices | null;
    let customerName: string | null = null;
    try {
      choices = await readChoices(x.locationId, isBilling);
      if (setup.customerId != null) {
        if (billing == null) return { ok: false, error: 'Pick the billing location first: the customer accounts are in it.' };
        customerName = await customerIn(billing, setup.customerId);
        if (!customerName) return { ok: false, error: 'That customer account isn’t in the billing location. Pick it again.' };
      }
    } catch (e: any) {
      return { ok: false, error: `Rent Manager couldn’t be read, so nothing was saved: ${String(e?.message ?? e)}` };
    }
    const bad = notInLocation(setup, choices!);
    if (bad.length) return { ok: false, error: `Not in this location’s Rent Manager: ${bad.join(', ')}. Pick ${bad.length === 1 ? 'it' : 'them'} again.` };
    labels = labelsFor(setup, choices!, customerName);
  }
  const needs = stillNeeds(setup, isBilling);
  const done = needs.length === 0;
  const { data, error } = await me.sb.from('inventory_rm_map').update({
    customer_id: setup.customerId, vendor_id: setup.vendorId, bank_id: setup.bankId, gl: setup.gl, charge_types: setup.chargeTypes,
    ...('poUserId' in setup ? { po_user_id: setup.poUserId } : {}), labels,
    confirmed_at: done ? new Date().toISOString() : null, confirmed_by: done ? me.id : null, updated_at: new Date().toISOString(),
  }).eq('location_id', x.locationId).select('location_id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That location isn’t set up yet: read Rent Manager first.' };
  touch();
  return { ok: true, message: done ? 'Saved. It is ready to post.' : `Saved. Nothing posts for it until it has ${needs.join(', ')}.` };
}

/* ------------------------------------------------------------ set once, found in each location */

/** The plan as saved: Nova's vendor by name and each type's expense account by its number. */
async function planOf(sb: any): Promise<Plan> {
  const { data } = await sb.from('inventory_rm_plan').select('vendor_name, expense').eq('id', 1).maybeSingle();
  return { vendorName: data?.vendor_name ?? null, expense: data?.expense ?? {} };
}

/** One location's vendors and accounts, read from that location itself. */
async function locationLists(rm: any, locationId: number, vendorName: string | null): Promise<{ vendors: Choice[]; accounts: Account[] }> {
  // Only the vendors with Nova's name (a location can have thousands); every account (a few hundred).
  const vendors = vendorName?.trim()
    ? await rm.getAll('Vendors', locationId, { fields: 'VendorID,Name', filters: `Name,eq,${vendorName.trim().replace(/[,;]/g, ' ')}` }) : [];
  const accounts = await rm.getAll('GLAccounts', locationId, { fields: 'GLAccountID,Reference,Name' });
  return {
    vendors: vendors.map((v: any) => ({ id: Number(v.VendorID), name: String(v.Name ?? '').trim() })).filter((v: Choice) => Number.isInteger(v.id)),
    accounts: accounts.map((a: any) => ({ id: Number(a.GLAccountID), ref: String(a.Reference ?? '').trim(), name: String(a.Name ?? '').trim() }))
      .filter((a: Account) => Number.isInteger(a.id) && a.ref),
  };
}

/** The locations Inventory serves (every one Setup lists), with what each has saved. */
async function servedLocations(sb: any): Promise<any[]> {
  const [{ data: map }, out] = await Promise.all([
    sb.from('inventory_rm_map').select('location_id, location_name, customer_id, vendor_id, bank_id, gl, charge_types, labels, confirmed_at').order('location_id'),
    loadExcluded(sb),
  ]);
  return (map ?? []).filter((m: any) => !out.locations.has(m.location_id));
}

/**
 * The billing location's vendors and accounts to pick the plan from (so it is picked, never typed): the
 * numbers are Nova's chart of accounts, the same in every location. Null when Rent Manager can't be read here.
 */
export async function planChoices(): Promise<Result<{ vendors: Choice[] | null; accounts: Account[] | null }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const billing = await billingLocation(me.sb);
  if (billing == null) return { ok: false, error: 'Pick the billing location first: the accounts are picked from it.' };
  if (!rmConfigured()) return { ok: true, vendors: null, accounts: null };
  try {
    return await withRm(async (rm) => {
      const [vendors, accounts] = [await rm.getAll('Vendors', billing, { fields: 'VendorID,Name' }), await rm.getAll('GLAccounts', billing, { fields: 'GLAccountID,Reference,Name' })];
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { numeric: true });
      return { ok: true as const,
        vendors: vendors.map((v: any) => ({ id: Number(v.VendorID), name: String(v.Name ?? '').trim() })).filter((v: Choice) => v.name).sort(byName),
        accounts: accounts.map((a: any) => ({ id: Number(a.GLAccountID), ref: String(a.Reference ?? '').trim(), name: String(a.Name ?? '').trim() }))
          .filter((a: Account) => a.ref).sort((a: Account, b: Account) => a.ref.localeCompare(b.ref, 'en', { numeric: true })) };
    });
  } catch (e: any) {
    return { ok: false, error: `Rent Manager couldn’t be read: ${String(e?.message ?? e)}` };
  }
}

/** Saves the plan: Nova's vendor's name and each type's expense account number. */
export async function savePlan(x: Plan): Promise<Result> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const vendorName = text(x.vendorName, 120) || null;
  const expense: Record<string, string> = {};
  for (const c of CATEGORIES) {
    const ref = text(x.expense?.[c], 20);
    if (ref && !/^[\w.\-]+$/.test(ref)) return { ok: false, error: 'Pick each account from the list.' };
    if (ref) expense[c] = ref;
  }
  const { data, error } = await me.sb.from('inventory_rm_plan').upsert({ id: 1, vendor_name: vendorName, expense, updated_at: new Date().toISOString(), updated_by: me.id })
    .select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It wasn’t saved.' };
  touch();
  return { ok: true };
}

export type LocationCheck = { locationId: number; found: Found; changes: string[] };

/**
 * Each location's Rent Manager read now, the plan looked up in it: what it found, what it lacks, and what
 * differs from what is saved. Reads only; null when Rent Manager can't be read here (the test project).
 */
export async function checkLocations(): Promise<Result<{ checks: LocationCheck[] | null }>> {
  const me = await who([['inventory.setup.rm', 'view']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!rmConfigured()) return { ok: true, checks: null };
  const [plan, locations] = await Promise.all([planOf(me.sb), servedLocations(me.sb)]);
  try {
    const checks = await withRm(async (rm) => {
      const out: LocationCheck[] = [];
      for (const l of locations) {
        const found = findPlan(plan, await locationLists(rm, l.location_id, plan.vendorName));
        out.push({ locationId: l.location_id, found, changes: changedSince({ vendorId: l.vendor_id, gl: l.gl ?? {}, labels: l.labels ?? {} }, found) });
      }
      return out;
    });
    return { ok: true, checks };
  } catch (e: any) {
    return { ok: false, error: `Rent Manager couldn’t be read: ${String(e?.message ?? e)}` };
  }
}

/**
 * Keeps what each location's Rent Manager holds for the plan: its own vendor and expense accounts, read
 * again here (never taken from the page). Pressing Save is the person's confirmation (plan 3.5): a location
 * with its customer account and nothing missing is ready; one lacking something stops being ready, so
 * nothing posts to an account Rent Manager no longer has.
 */
export async function saveFound(): Promise<Result<{ message: string }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager can’t be read from here.' };
  const [plan, locations, billing] = await Promise.all([planOf(me.sb), servedLocations(me.sb), billingLocation(me.sb)]);
  if (!plan.vendorName) return { ok: false, error: 'Set Nova’s vendor and the accounts first.' };
  let ready = 0;
  const notReady: string[] = [];
  try {
    await withRm(async (rm) => {
      for (const l of locations) {
        const found = findPlan(plan, await locationLists(rm, l.location_id, plan.vendorName));
        const gl = { ...(l.gl ?? {}) };
        const labels = { ...(l.labels ?? {}) };
        for (const c of CATEGORIES) { delete gl[c]; delete labels[`gl:${c}`]; }
        Object.assign(gl, found.gl);
        Object.assign(labels, found.labels);
        if (found.vendorId == null) delete labels.vendor;
        const setup: RmSetup = { customerId: l.customer_id, vendorId: found.vendorId, bankId: l.bank_id, gl, chargeTypes: l.charge_types ?? {} };
        const needs = stillNeeds(setup, l.location_id === billing);
        const done = needs.length === 0 && found.missing.length === 0;
        const { data, error } = await me.sb.from('inventory_rm_map').update({ vendor_id: found.vendorId, gl, labels,
          confirmed_at: done ? new Date().toISOString() : null, confirmed_by: done ? me.id : null, updated_at: new Date().toISOString() })
          .eq('location_id', l.location_id).select('location_id');
        if (error) throw new Error(error.message);
        if (!data?.length) throw new Error(`${l.location_name} wasn’t saved: it needs Edit on that location.`);
        if (done) ready++; else notReady.push(l.location_name);
      }
    });
  } catch (e: any) {
    return { ok: false, error: `Not everything was saved: ${String(e?.message ?? e)}` };
  }
  touch();
  return { ok: true, message: notReady.length ? `Saved. Ready: ${ready}. Not ready yet: ${notReady.join(', ')}.` : 'Saved. Every location is ready to post.' };
}

/** A location's banks, read from that location, for its optional bank. */
export async function locationBanks(locationId: number): Promise<Result<{ banks: Choice[] | null }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Number.isInteger(locationId)) return { ok: false, error: 'Pick the location.' };
  if (!rmConfigured()) return { ok: true, banks: null };
  try {
    const rows = await withRm((rm) => rm.getAll('Banks', locationId, { fields: 'BankID,Name' }));
    return { ok: true, banks: rows.map((b: any) => ({ id: Number(b.BankID), name: String(b.Name ?? '').trim() })).filter((b: Choice) => Number.isInteger(b.id) && b.name)
      .sort((a: Choice, b: Choice) => a.name.localeCompare(b.name)) };
  } catch (e: any) {
    return { ok: false, error: `Rent Manager couldn’t be read: ${String(e?.message ?? e)}` };
  }
}

/**
 * A location's own two choices: the customer account it is invoiced to (in the billing location) and,
 * optionally, the bank its checks come from (in that location). Each is checked where it lives.
 */
export async function saveLocationAccounts(x: { locationId: number; customerId: number | null; bankId: number | null }): Promise<Result<{ message: string }>> {
  const me = await who([['inventory.setup.rm', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Number.isInteger(x.locationId)) return { ok: false, error: 'Pick the location.' };
  const n = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
  const customerId = n(x.customerId);
  const bankId = n(x.bankId);
  const [{ data: l }, billing] = await Promise.all([
    me.sb.from('inventory_rm_map').select('location_id, vendor_id, gl, charge_types, labels').eq('location_id', x.locationId).maybeSingle(), billingLocation(me.sb)]);
  if (!l) return { ok: false, error: 'That location isn’t set up yet: read Rent Manager first.' };
  if (customerId != null && billing == null) return { ok: false, error: 'Pick the billing location first: the customer accounts are in it.' };
  const labels = { ...(l.labels ?? {}) };
  if (rmConfigured()) {
    try {
      if (customerId != null) {
        const name = await customerIn(billing!, customerId);
        if (!name) return { ok: false, error: 'That customer account isn’t in the billing location. Pick it again.' };
        labels.customer = name;
      }
      if (bankId != null) {
        const banks = await withRm((rm) => rm.getAll('Banks', x.locationId, { fields: 'BankID,Name' }));
        const bank = banks.find((b: any) => Number(b.BankID) === bankId);
        if (!bank) return { ok: false, error: 'That bank isn’t in this location. Pick it again.' };
        labels.bank = String(bank.Name ?? '').trim();
      }
    } catch (e: any) {
      return { ok: false, error: `Rent Manager couldn’t be read, so nothing was saved: ${String(e?.message ?? e)}` };
    }
  }
  if (customerId == null) delete labels.customer;
  if (bankId == null) delete labels.bank;
  const setup: RmSetup = { customerId, vendorId: l.vendor_id, bankId, gl: l.gl ?? {}, chargeTypes: l.charge_types ?? {} };
  const needs = stillNeeds(setup, x.locationId === billing);
  const done = needs.length === 0;
  const { data, error } = await me.sb.from('inventory_rm_map').update({ customer_id: customerId, bank_id: bankId, labels,
    confirmed_at: done ? new Date().toISOString() : null, confirmed_by: done ? me.id : null, updated_at: new Date().toISOString() })
    .eq('location_id', x.locationId).select('location_id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It wasn’t saved: it needs Edit on that location.' };
  touch();
  return { ok: true, message: done ? 'Saved. It is ready to post.' : `Saved. Nothing posts for it until it has ${needs.join(', ')}.` };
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
    if (!Number.isInteger(customerId) || customerId <= 0) return { ok: false, error: 'Pick the customer account.' };
    // The customer account is in the billing location: checked there, and its name kept to show.
    let customerName: string | null = null;
    if (rmConfigured()) {
      const billing = await billingLocation(me.sb);
      if (billing == null) return { ok: false, error: 'Pick the billing location first: the customer accounts are in it.' };
      try { customerName = await customerIn(billing, customerId); }
      catch (e: any) { return { ok: false, error: `Rent Manager couldn’t be read, so nothing was saved: ${String(e?.message ?? e)}` }; }
      if (!customerName) return { ok: false, error: 'That customer account isn’t in the billing location. Pick it again.' };
    }
    const { data, error } = await me.sb.from('inventory_rm_customers').upsert({ property_id: propertyId, customer_id: customerId, customer_name: customerName,
      set_at: new Date().toISOString(), set_by: me.id })
      .select('property_id');
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: 'It wasn’t saved.' };
  }
  touch();
  return { ok: true };
}
