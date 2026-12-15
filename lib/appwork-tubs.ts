/**
 * Rowan's tubs for a run: pulled from AppWork, laid out a unit to a card, decided by a
 * person, and handed to the run's bills as the office's own tub bills always were.
 *
 * What the office did by hand, and what this does instead, is the same thing:
 *  - Rowan is paid the rate for each job (the operations lead, January 2026), typed in at Payroll Entry;
 *  - each unit is billed at the back-billing rate (the operations lead, October 2026) on a bill from Nova
 *    Realty Management to 6052 Bathroom Expenses (UT) in the unit's location;
 *  - and a "TUBS" charge in Nova South, "Bathtub Refinishings <unit>", to that location's
 *    account. Those charges are also how a second tub in the same unit within a year is
 *    found: every one Nova has billed is there, with the unit in the comment.
 *
 * An order is decided once and kept: included in a run, left out of one (it comes back
 * next run), or paid outside the portal (it never comes back). Included in a run that has
 * been processed means paid, and it shows as paid everywhere after.
 */

import { awProperties, awOrders, awOrder, inBatches, appworkConfigured, AppworkError, tokensSwapped } from '@/lib/appwork';
import {
  slimOrder, mergeOrder, withAcceptances, type Acceptance, isTechs, finishedSince, sameUnitFlag, parseOrder, photosOf, priceOf, tilesOf, flagsOf, nyDay, nyWhen, ownNotes, aiNotes, isAi, fold,
  unitKey, commentNamesUnit, SCOPE_LABEL, tubComment, mrTubOrder, isTubCategory, isMakeReadyJob, type TubOrder, type Scope, type TubRates, type Photo, type Flag, type Parsed,
} from '@/lib/appwork-tubs-core';
import { readAll } from '@/lib/supabase/read-all';
import { cachedTranslations, translateAll, translateConfigured, type Translation } from '@/lib/translate';
import { periodLabel } from '@/lib/payroll';
import { paintSettings } from '@/lib/appwork-paint';
import { isPaintOrder, orderCost } from '@/lib/appwork-paint-core';
import { fmtMoney } from '@/components/ui/format';

const SETTING_TECH = 'appwork_tub_tech';
const SETTING_SINCE = 'appwork_tub_since';
const SETTING_PULL = 'appwork_tub_pull';
const SETTING_HISTORY = 'appwork_tub_history';

/** How far before the earliest day wanted the list is asked for. AppWork does not say which
    date its from/to filter on; if it is the day the order was opened, an order opened weeks
    before it was finished would otherwise be missed. */
const LIST_MARGIN_DAYS = 120;
/** At least as far back as the compliance read lists (lib/compliance-run.ts, 400 days). */
const LIST_WINDOW_DAYS = 400;

export type Tech = { name: string; id: number | null; fcNumber: string | null };

const readJson = (v: unknown) => { try { return JSON.parse(String(v ?? '')); } catch { return null; } };
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
const todayNY = () => nyDay(new Date().toISOString());
const money = (n: number) => fmtMoney(n);

export async function tubSettings(db: any) {
  const { data } = await db.from('payroll_settings').select('key, value')
    .in('key', [SETTING_TECH, SETTING_SINCE, SETTING_PULL, SETTING_HISTORY]);
  const get = (k: string) => (data ?? []).find((r: any) => r.key === k)?.value ?? null;
  const t = readJson(get(SETTING_TECH)) ?? {};
  const tech: Tech = { name: String(t.name ?? 'Rowan Redd Pike'), id: t.id != null ? Number(t.id) : null,
    fcNumber: t.fcNumber != null ? String(t.fcNumber) : null };
  return {
    tech, since: String(get(SETTING_SINCE) ?? '2026-09-01').slice(0, 10),
    lastPull: readJson(get(SETTING_PULL)) as null | { ok?: boolean; at: string; by: string | null; orders: number; scanned: number;
      properties: number; error: string | null; translated: number },
    history: (readJson(get(SETTING_HISTORY))?.charges ?? []) as { date: string; amount: number; comment: string }[],
  };
}

const putSetting = (db: any, key: string, value: unknown) =>
  db.from('payroll_settings').upsert({ key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
    { onConflict: 'key' });

/* ------------------------------------------------------------------ the pull */

/**
 * Read his completed orders from AppWork, from the setting's start date to today, and keep
 * them. Every property is listed, because AppWork lists orders a property at a time; his
 * are kept by who they were assigned to. Each one is then read in full for its notes and
 * photos. Also reads Nova South's tub charges for the one-year check.
 */
export async function pullTubs(db: any, opts: { by: string | null; rm?: any } = { by: null }) {
  const s = await tubSettings(db);
  const started = new Date().toISOString();
  if (!appworkConfigured()) {
    const error = 'AppWork is not connected yet: APPWORK_API_TOKEN and APPWORK_CLIENT_TOKEN are not set on the server.';
    await putSetting(db, SETTING_PULL, { at: started, by: opts.by, orders: 0, scanned: 0, properties: 0, error, translated: 0 });
    return { ok: false as const, error };
  }
  try {
    const props = await awProperties();
    /* The same window the compliance read asks for (400 days), or wider: that read lists every
       one of his September orders, and AppWork does not say which date its window is on. */
    const to = todayNY();
    const from = [addDays(s.since, -LIST_MARGIN_DAYS), addDays(to, -LIST_WINDOW_DAYS)].sort()[0];
    /* Every order, whatever its status, and his finished ones picked out here. Asked for only
       its "completed" orders, AppWork left out every one of his at four properties (11/2026:
       8-3S at Lisbon Street, 15V-402 at Vine Street, 212-C01 and 212-C06 at Laurel Street,
       87-A3 and 87-B3 at Evergreen Avenue, all finished in September and October), while the
       same list without the status filter — the one the compliance read uses — had them all. */
    const lists = await inBatches(props, 6, (p) => awOrders(p.id, from, to));
    const all = lists.flat();
    let tech = s.tech;
    const his = all.filter((o) => isTechs(o, tech));
    const mine = his.filter((o) => finishedSince(o, s.since));
    /* His orders left out, each with why, so a job that does not come in is said, never silently
       missing: open and earlier ones are not counted, anything else is named after the read. */
    const skipped: { id: number; unit: string; why: string }[] = [];
    /* The id is learned from the first order that names him, then used from there on: two
       people can share a name, an id cannot. */
    if (tech.id == null && mine.length) {
      const ids = [...new Set(mine.map((o) => o.assigned_to_id).filter((x: any) => x != null).map(Number))];
      if (ids.length === 1) {
        tech = { ...tech, id: ids[0] };
        await putSetting(db, SETTING_TECH, tech);
      }
    }
    const details = await inBatches(mine, 4, (o) => awOrder(Number(o.id)));
    /* Kept only once the full order says it was finished on or after the start date: an order
       the list called completed without a date is read in full to find it. */
    const createdOf = new Map<number, string | null>(mine.map((o, i) => [Number(o.id), details[i]?.created_at ?? o.created_at ?? null]));
    const orders = details.map((d, i) => slimOrder(mergeOrder(mine[i], d))).filter((o, i) => {
      if (o.completedAt && nyDay(o.completedAt) >= s.since) return true;
      skipped.push({ id: o.orderId, unit: o.unitNumber, why: o.completedAt
        ? `finished ${nyDay(o.completedAt)}, before ${s.since}` : `AppWork gives no completion date (status “${String(mine[i]?.status ?? '')}”)` });
      return false;
    });
    for (const o of orders) {
      const { error } = await db.from('appwork_tub_orders').upsert({
        order_id: o.orderId, property_id: o.propertyId, property_name: o.propertyName, unit_id: o.unitId,
        unit_number: o.unitNumber, category: o.category, subcategory: o.subcategory, description: o.description,
        assigned_to: o.assignedTo, assigned_to_id: o.assignedToId,
        created_at_aw: createdOf.get(o.orderId) ?? null,
        completed_at: o.completedAt, events: o.events, pulled_at: started, kind: 'tub',
      }, { onConflict: 'order_id' });
      if (error) throw new Error(`Could not keep order ${o.orderId}: ${error.message}`);
    }

    /* His finished Tub Reglazing tasks on the make-ready board are tub jobs too (owner, Dec 9 2026),
       kept beside his orders under minus the task's id. The board's own read keeps them
       (compliance_mr_items); they are copied from there, never read from AppWork again here. */
    let boardNote: string | null = null;
    let fromBoard: TubOrder[] = [];
    try { fromBoard = await keepBoardTubs(db, tech, s.since, started); }
    catch (e: any) { boardNote = `The make-ready board's tub tasks could not be read: ${String(e?.message ?? e)}`; }

    /* The painters' finished paint work orders, for the unit paints (owner, Dec 9 2026): read with
       his, from the same list, and kept the same way (kind 'paint'). */
    let paintNote: string | null = null;
    let paints = 0;
    try { paints = await keepPaintOrders(db, all, started); }
    catch (e: any) { paintNote = `The painters' work orders could not be kept: ${String(e?.message ?? e)}`; }

    await suggestUnits(db, [...orders, ...fromBoard]);

    // Translate the notes now, so opening the step later sends nothing.
    const texts = [...orders, ...fromBoard].flatMap((o) => [o.description, ...o.events.filter((e) => e.text && !isAi(e)).map((e) => e.text)]);
    const tr = await translateAll(db, texts);

    let historyError: string | null = null;
    try { await keepTubHistory(db, opts.rm); } catch (e: any) { historyError = `The one-year check could not read Rent Manager: ${String(e?.message ?? e)}`; }

    const swappedNote = tokensSwapped()
      ? 'The two AppWork tokens are in each other’s boxes in Vercel. It works this way round; swap them back when convenient.' : null;
    const skippedNote = skipped.length
      ? `${skipped.length} of his order${skipped.length === 1 ? ' was' : 's were'} left out: ${skipped.map((x) => `${x.id} (${x.unit}): ${x.why}`).join('; ')}.` : null;
    const error = [tr.error, historyError, boardNote, paintNote, swappedNote, skippedNote].filter(Boolean).join(' ') || null;
    /* What AppWork listed of his, by status, so a read that misses a job shows where it went. */
    const statuses: Record<string, number> = {};
    for (const o of his) { const k = String(o.status ?? '(none)'); statuses[k] = (statuses[k] ?? 0) + 1; }
    await putSetting(db, SETTING_PULL, { ok: true, at: started, by: opts.by, orders: orders.length + fromBoard.length, scanned: all.length,
      properties: props.length, error, translated: tr.sent, from, his: his.length, statuses, skipped,
      workOrders: orders.length, makeReady: fromBoard.length, paintOrders: paints });
    return { ok: true as const, orders: orders.length + fromBoard.length, scanned: all.length, properties: props.length, warning: error };
  } catch (e: any) {
    const error = e instanceof AppworkError ? e.message : `The AppWork pull stopped: ${String(e?.message ?? e)}`;
    await putSetting(db, SETTING_PULL, { at: started, by: opts.by, orders: 0, scanned: 0, properties: 0, error, translated: 0 });
    return { ok: false as const, error };
  }
}

/**
 * His finished Tub Reglazing tasks on the make-ready board, from `since` on, kept as tub orders
 * (order_id = minus the task's id; lib/appwork-tubs-core mrTubOrder). A kept task the board no
 * longer has finished by him, and nobody decided, is taken away again, so a task reopened or
 * handed to someone else does not stay a job. `db` must read the board (the server's client).
 */
async function keepBoardTubs(db: any, tech: Tech, since: string, started: string): Promise<TubOrder[]> {
  if (tech.id == null) return [];
  const { data: st } = await db.from('compliance_mr_state').select('categories').eq('id', true).maybeSingle();
  const tubIds = new Set<number>((Array.isArray(st?.categories) ? st.categories : [])
    .filter((c: any) => isTubCategory(c?.name)).map((c: any) => Number(c.id)));
  const { data: rows, error } = await db.from('compliance_mr_items')
    .select('item_id, card_id, aw_property_id, category_id, name, status, completed, comments, assignee, assignee_kind, assignee_id, cost, description, photos')
    .eq('assignee_kind', 'tech').eq('assignee_id', tech.id).gte('completed', since);
  if (error) throw new Error(error.message);
  /* A tub task, finished (any status but N/A: N/A is not done and not paid). */
  const items = (rows ?? []).filter((i: any) => (tubIds.has(Number(i.category_id)) || isTubCategory(i.name))
    && !/^n\s*\/?\s*a$/i.test(String(i.status ?? '').trim()) && i.completed);
  const cardIds = [...new Set(items.map((i: any) => Number(i.card_id)))];
  const { data: cards } = cardIds.length
    ? await db.from('compliance_mr_cards').select('card_id, aw_property_id, property_name, unit_id, unit_number').in('card_id', cardIds)
    : { data: [] };
  const cardOf = new Map<number, any>((cards ?? []).map((c: any) => [Number(c.card_id), c]));
  const out = items.map((i: any) => mrTubOrder(i, cardOf.get(Number(i.card_id)) ?? null));
  for (const o of out) {
    const { error: e } = await db.from('appwork_tub_orders').upsert({
      order_id: o.orderId, property_id: o.propertyId, property_name: o.propertyName, unit_id: o.unitId,
      unit_number: o.unitNumber, category: o.category, subcategory: o.subcategory, description: o.description,
      assigned_to: o.assignedTo, assigned_to_id: o.assignedToId, created_at_aw: null,
      completed_at: o.completedAt, events: o.events, pulled_at: started, kind: 'tub',
    }, { onConflict: 'order_id' });
    if (e) throw new Error(`Could not keep make-ready task ${-o.orderId}: ${e.message}`);
  }
  const keep = new Set(out.map((o) => o.orderId));
  const [{ data: kept }, { data: decided }] = await Promise.all([
    db.from('appwork_tub_orders').select('order_id').lt('order_id', 0),
    db.from('appwork_tub_jobs').select('order_id').lt('order_id', 0),
  ]);
  const has = new Set((decided ?? []).map((j: any) => Number(j.order_id)));
  const gone = (kept ?? []).map((r: any) => Number(r.order_id)).filter((id: number) => !keep.has(id) && !has.has(id));
  if (gone.length) await db.from('appwork_tub_orders').delete().in('order_id', gone);
  return out;
}

/**
 * The chosen painters' finished paint work orders (lib/appwork-paint-core isPaintOrder), read in
 * full for their notes, photos and Cost and kept as kind 'paint'. Only painters chosen as AppWork
 * techs: a work order is assigned to a tech. Returns how many were kept.
 */
async function keepPaintOrders(db: any, all: any[], started: string): Promise<number> {
  const ps = await paintSettings(db);
  const techs = new Set(ps.painters.filter((p) => p.kind === 'tech').map((p) => p.id));
  if (!techs.size) return 0;
  const listed = all.filter((o) => o.assigned_to_id != null && techs.has(Number(o.assigned_to_id))
    && finishedSince(o, ps.since) && isPaintOrder(o));
  const details = await inBatches(listed, 4, (o) => awOrder(Number(o.id)));
  let n = 0;
  for (let i = 0; i < listed.length; i++) {
    const full = mergeOrder(listed[i], details[i]);
    const o = slimOrder(full);
    /* Kept once the full order still says paint and finished since the start date. */
    if (!o.completedAt || nyDay(o.completedAt) < ps.since || !isPaintOrder(full)) continue;
    const { error } = await db.from('appwork_tub_orders').upsert({
      order_id: o.orderId, property_id: o.propertyId, property_name: o.propertyName, unit_id: o.unitId,
      unit_number: o.unitNumber, category: o.category, subcategory: o.subcategory, description: o.description,
      assigned_to: o.assignedTo, assigned_to_id: o.assignedToId, created_at_aw: details[i]?.created_at ?? listed[i]?.created_at ?? null,
      completed_at: o.completedAt, events: o.events, pulled_at: started, kind: 'paint', cost: orderCost(full),
    }, { onConflict: 'order_id' });
    if (error) throw new Error(`Could not keep order ${o.orderId}: ${error.message}`);
    n++;
  }
  return n;
}

/**
 * Nova South's "TUBS" charges for the last fifteen months: every tub Nova has billed an
 * owner for, with the unit in the comment. Kept whole (a few hundred rows), so the one-year
 * check is a lookup and opening the step never waits on Rent Manager.
 */
async function keepTubHistory(db: any, rmGiven?: any) {
  const { data: loc } = await db.from('payroll_rm_mappings').select('location_id')
    .eq('kind', 'location').eq('portal_key', 'Nova').not('confirmed_at', 'is', null).maybeSingle();
  if (!loc?.location_id) throw new Error('Nova South’s Rent Manager location is not confirmed.');
  const locationId = Number(loc.location_id);
  const run = async (rm: any) => {
    const types = await rm.getAll('ChargeTypes', locationId, { fields: 'ChargeTypeID,Name' });
    const tubs = types.filter((t: any) => fold(t.Name).trim() === 'tubs');
    if (tubs.length !== 1) throw new Error('Nova South has no single “TUBS” charge type.');
    const since = addDays(todayNY(), -460);
    const rows = await rm.getAll('Charges', locationId, { fields: 'ID,Amount,TransactionDate,Comment',
      filters: `ChargeTypeID,eq,${tubs[0].ChargeTypeID};TransactionDate,ge,${since}` });
    return rows.map((r: any) => ({ date: String(r.TransactionDate ?? '').slice(0, 10), amount: Number(r.Amount ?? 0),
      comment: String(r.Comment ?? '') }));
  };
  const { withRm } = await import('@/lib/rm-client');
  const charges = rmGiven ? await run(rmGiven) : await withRm(run);
  await putSetting(db, SETTING_HISTORY, { at: new Date().toISOString(), charges });
}

/**
 * Match each AppWork unit to the portal's list. AppWork names the property and the unit as
 * Rent Manager does, so the same unit number on the property Rent Manager calls by the same
 * name — and only one such unit — is that unit, and is taken as matched without asking
 * (confirmed_by stays empty: the portal matched it, not a person). Anything less certain —
 * the same number on a property named differently, or no unit at all — is only proposed, and
 * a person says which unit it is. A match already made is never touched.
 */
async function suggestUnits(db: any, orders: TubOrder[]) {
  const seen = new Map<string, TubOrder>();
  for (const o of orders) if (o.unitId != null) seen.set(`${o.propertyId}|${o.unitId}`, o);
  if (!seen.size) return;
  const { data: have } = await readAll<any>(() => db.from('appwork_rm_units').select('aw_property_id, aw_unit_id, confirmed_at').order('aw_property_id').order('aw_unit_id'));
  const known = new Set((have ?? []).filter((r: any) => r.confirmed_at).map((r: any) => `${r.aw_property_id}|${r.aw_unit_id}`));
  const fresh = [...seen.entries()].filter(([k]) => !known.has(k)).map(([, o]) => o);
  if (!fresh.length) return;
  const codes = [...new Set(fresh.map((o) => unitKey(o.unitNumber)).filter(Boolean))];
  const { data: units } = await db.from('payroll_units').select('code, code_norm, rm_property, short_name')
    .in('code_norm', codes).eq('active', true);
  for (const o of fresh) {
    const same = (units ?? []).filter((u: any) => unitKey(u.code_norm) === unitKey(o.unitNumber));
    const byName = same.filter((u: any) => fold(u.rm_property).trim() === fold(o.propertyName).trim());
    const pick = byName.length === 1 ? byName[0] : same.length === 1 ? same[0] : null;
    await db.from('appwork_rm_units').upsert({ aw_property_id: o.propertyId, aw_unit_id: o.unitId,
      aw_property_name: o.propertyName, aw_unit_number: o.unitNumber, unit_code: pick?.code ?? null,
      confirmed_by: null, confirmed_at: byName.length === 1 ? new Date().toISOString() : null },
    { onConflict: 'aw_property_id,aw_unit_id' });
  }
}

/* ------------------------------------------------------------------ rates */

export function tubRatesFrom(rates: any[]): TubRates {
  // `rates` is newest first and already cut at the run's date, as loadReference reads them.
  const of = (k: string) => { const r = rates.find((x: any) => x.kind_key === k); return r ? Number(r.value) : null; };
  return {
    pay: { tub: of('tub_pay_tub'), surround: of('tub_pay_surround'), full: of('tub_pay_full'), tile: of('tub_pay_tile') },
    bill: { tub: of('tub_bill_tub'), surround: of('tub_bill_surround'), full: of('tub_bill_full'), tile: of('tub_bill_tile') },
  };
}

async function ratesOn(db: any, day: string) {
  const { data } = await db.from('payroll_rates').select('kind_key, value, effective_from')
    .like('kind_key', 'tub_%').lte('effective_from', day).order('effective_from', { ascending: false });
  return tubRatesFrom(data ?? []);
}

/* ------------------------------------------------------------------ the view */

export type TubNote = { at: string; when: string; by: string; event: string; text: string;
  english: string | null; lang: string | null };
export type TubStatus = 'open' | 'included' | 'excluded' | 'paid' | 'elsewhere' | 'elsewhere_run' | 'declined';
export type TubJob = {
  orderId: number; propertyName: string; unitNumber: string; awPropertyId: number; awUnitId: number | null;
  /** A make-ready task's card on AppWork's board (its unit's make-ready list); null for a work order. */
  mrCardId: number | null;
  completedAt: string; completedDay: string; completedWhen: string;
  category: string; description: string; descriptionEnglish: string | null;
  notes: TubNote[]; ai: TubNote[]; photos: Photo[]; files: Photo[];
  parsed: Parsed; scope: Scope | null; tile: boolean; scopeChosen: boolean;
  /** Tubs in this one order: two bathrooms in a unit is one job at the rate twice. */
  count: number; countChosen: boolean;
  /** In how many bathrooms the tile was: null where two tubs had tile and nobody has said. */
  tiles: number | null;
  /** For all of them: the rate times the count. */
  price: { pay: number | null; bill: number | null };
  /** `byPortal`: matched by the portal on AppWork's own property and unit, not by a person. */
  unit: { code: string | null; confirmed: boolean; byPortal: boolean; shortName: string | null; location: string | null;
    rmUnit: string | null };
  flags: Flag[]; beforePeriod: boolean;
  status: TubStatus; statusText: string;
  decision: { decision: string | null; note: string | null; photosOk: boolean | null; by: string | null; at: string | null } | null;
  /** Whether this run bills the owner for it. False when the office already billed the unit by
      hand: he is paid, and no bill line or TUBS charge goes to Rent Manager. True until decided. */
  billOwner: boolean;
  /** What the run bills the owner: the bill price, or nothing for a job billed by hand already. */
  billNow: number | null;
  /** Concerns not accepted yet: while above nought the job cannot be paid. */
  toAccept: number;
};
export type TubCard = { key: string; propertyName: string; unitNumber: string; jobs: TubJob[] };

/**
 * `ratesDb` reads the tub rates (payroll_rates): someone without setup rate values reads none
 * with their own session, so a page or action passes the client lib/permissions/pay-reader
 * gives it — the rates price the bills, and the pay is stripped before it reaches them.
 */
export async function loadTubs(db: any, runId: string, opts: { translate?: boolean; ratesDb?: any } = {}) {
  const { data: run } = await db.from('payroll_runs').select('id, status, payroll_periods(starts_on, ends_on, process_on)')
    .eq('id', runId).maybeSingle();
  const per = (run as any)?.payroll_periods;
  // Without its period there are no dates to find the jobs by; the page says so.
  if (!run || !per) return null;
  const s = await tubSettings(db);
  const until = per.ends_on as string;

  const startUtc = `${addDays(s.since, -1)}T00:00:00Z`;
  const endUtc = `${addDays(until, 2)}T00:00:00Z`;
  const [{ data: orderRows }, { data: jobRows }, { data: mapRows }] = await Promise.all([
    db.from('appwork_tub_orders').select('*').eq('kind', 'tub').gte('completed_at', startUtc).lt('completed_at', endUtc)
      .order('completed_at'),
    readAll<any>(() => db.from('appwork_tub_jobs').select('*').order('order_id')),
    readAll<any>(() => db.from('appwork_rm_units').select('*').order('aw_property_id').order('aw_unit_id')),
  ]);
  const orders: (TubOrder & { aw: any })[] = (orderRows ?? []).map((r: any) => ({
    orderId: r.order_id, propertyId: r.property_id, propertyName: r.property_name ?? '', unitId: r.unit_id,
    unitNumber: r.unit_number ?? '', category: r.category ?? '', subcategory: r.subcategory ?? '',
    description: r.description ?? '', assignedTo: r.assigned_to ?? '', assignedToId: r.assigned_to_id,
    completedAt: r.completed_at, events: r.events ?? [], aw: r,
  })).filter((o: TubOrder) => { const d = nyDay(o.completedAt); return d >= s.since && d <= until; });

  /* The card each make-ready task is on, so its link opens that unit's make-ready list. */
  const mrItemIds = orders.filter((o) => isMakeReadyJob(o.orderId)).map((o) => -o.orderId);
  const { data: mrRows } = mrItemIds.length
    ? await db.from('compliance_mr_items').select('item_id, card_id').in('item_id', mrItemIds)
    : { data: [] };
  const cardOfItem = new Map<number, number>((mrRows ?? []).map((r: any) => [Number(r.item_id), Number(r.card_id)]));

  const jobs = new Map<number, any>((jobRows ?? []).map((j: any) => [Number(j.order_id), j]));
  const maps = new Map<string, any>((mapRows ?? []).map((m: any) => [`${m.aw_property_id}|${m.aw_unit_id}`, m]));
  const codes = [...new Set([...maps.values()].map((m) => m.unit_code).filter(Boolean))];
  const { data: unitRows } = codes.length
    ? await db.from('payroll_units').select('code, rm_unit, short_name, is_property').in('code', codes)
    : { data: [] };
  const units = new Map<string, any>((unitRows ?? []).map((u: any) => [u.code, u]));
  const shorts = [...new Set((unitRows ?? []).map((u: any) => u.short_name).filter(Boolean))];
  const { data: propRows } = shorts.length
    ? await db.from('v_payroll_properties').select('short_name, payroll_location').in('short_name', shorts)
    : { data: [] };
  const locOf = new Map<string, string>((propRows ?? []).map((p: any) => [p.short_name, p.payroll_location]));

  /* Runs other jobs were decided in, and whether those have been paid. */
  const otherRuns = [...new Set([...jobs.values()].map((j) => j.run_id).filter((x) => x && x !== runId))];
  const runInfo = new Map<string, { label: string; paid: boolean; paidOn: string | null }>();
  if (otherRuns.length) {
    const [{ data: rs }, { data: gs }] = await Promise.all([
      db.from('payroll_runs').select('id, status, payroll_periods(starts_on, ends_on, process_on)').in('id', otherRuns),
      db.from('payroll_run_guide').select('run_id, processed:state->processed').in('run_id', otherRuns),
    ]);
    for (const r of rs ?? []) {
      const g = (gs ?? []).find((x: any) => x.run_id === r.id);
      const paid = r.status === 'closed' || Boolean(g?.processed);
      runInfo.set(r.id, { label: periodLabel(r.payroll_periods), paid,
        paidOn: (g?.processed?.at ?? r.payroll_periods?.process_on ?? null) });
    }
  }

  const texts = orders.flatMap((o) => [o.description, ...o.events.filter((e) => e.text).map((e) => e.text)]);
  const tr = opts.translate
    ? await translateAll(db, texts)
    : { map: await cachedTranslations(db, texts), sent: 0, error: null as string | null };
  const en = (t: string): Translation | null => tr.map.get(t.trim()) ?? null;
  const rates = await ratesOn(opts.ratesDb ?? db, until);

  /* Who decided, by name. */
  const acceptedOf = (j: any): Acceptance[] => (Array.isArray(j?.accepted_flags) ? j.accepted_flags : []);
  const deciders = [...new Set([...jobs.values()].flatMap((j) => [j.decided_by, ...acceptedOf(j).map((a) => a.by)]).filter(Boolean))];
  const { data: profs } = deciders.length
    ? await db.from('profiles').select('id, full_name').in('id', deciders) : { data: [] };
  const nameOf = (id: string | null) => {
    const p = (profs ?? []).find((x: any) => x.id === id);
    return p ? p.full_name ?? null : null;
  };

  const note = (e: TubOrder['events'][number]): TubNote => {
    const t = en(e.text);
    return { at: e.at, when: nyWhen(e.at), by: e.by, event: e.name, text: e.text,
      english: t && t.translated.trim() !== e.text.trim() ? t.translated : null, lang: t?.lang ?? e.language ?? null };
  };

  const out: TubJob[] = orders.map((o) => {
    const parsed = parseOrder(o, (t) => en(t)?.translated ?? null);
    const j = jobs.get(o.orderId) ?? null;
    const scope: Scope | null = (j?.scope as Scope) ?? parsed.scope;
    const tile = j?.tile ?? parsed.tile;
    const count: number = j?.tub_count ?? parsed.count ?? 1;
    const tiles = tilesOf(tile, count, j?.tile_count);
    const price = priceOf(scope, tile, rates, count, j?.tile_count);
    const m = maps.get(`${o.propertyId}|${o.unitId}`);
    const completedDay = nyDay(o.completedAt);
    const u = m?.unit_code ? units.get(m.unit_code) : null;
    const unit = { code: m?.unit_code ?? null, confirmed: Boolean(m?.confirmed_at && m?.unit_code),
      byPortal: Boolean(m?.confirmed_at && !m?.confirmed_by),
      shortName: u?.short_name ?? null, location: u?.short_name ? locOf.get(u.short_name) ?? null : null,
      rmUnit: u ? (u.is_property ? null : (u.rm_unit || u.code)) : null };
    const beforePeriod = completedDay < per.starts_on;
    const photos = photosOf(o);
    /* Every tub billed in this unit in the year before the job, other than this job's own. */
    const yearAgo = addDays(completedDay, -365);
    const priorTubs = s.history.filter((c) => c.date >= yearAgo && !new RegExp(`\\b${isMakeReadyJob(o.orderId) ? `MR ${-o.orderId}` : `WO ${o.orderId}`}\\b`).test(c.comment)
      && commentNamesUnit(c.comment, o.unitNumber));
    const flags = flagsOf({ parsed, price, images: photos.filter((p) => p.image).length, beforePeriod, priorTubs,
      unitMatched: unit.confirmed, unitText: `${o.unitNumber} at ${o.propertyName}`, completedDay,
      count, countChosen: j?.tub_count != null, tile, tiles: j?.tile_count });

    let status: TubStatus = 'open';
    let statusText = '';
    if (j?.decision === 'paid_elsewhere') { status = 'elsewhere'; statusText = 'Paid outside the portal'; }
    /* Declined: not a tub job to pay (or a second order for the same work). Like paid outside the
       portal it is decided once and never comes back on a run, whichever run it was declined in. */
    else if (j?.decision === 'decline') { status = 'declined'; statusText = 'Declined'; }
    else if (j?.decision === 'include' && j.run_id === runId) { status = 'included'; statusText = 'In this run'; }
    else if (j?.decision === 'exclude' && j.run_id === runId) { status = 'excluded'; statusText = 'Left out of this run'; }
    else if (j?.decision === 'include' && j.run_id) {
      const r = runInfo.get(j.run_id);
      if (r?.paid) { status = 'paid'; statusText = `Paid with the ${r.label} run${r.paidOn ? ` (${usd(r.paidOn)})` : ''}`; }
      else { status = 'elsewhere_run'; statusText = `In the ${r?.label ?? 'other'} run, not processed yet`; }
    }
    if (status === 'open' && j?.decision === 'exclude' && j.run_id && j.run_id !== runId) {
      statusText = `Left out of the ${runInfo.get(j.run_id)?.label ?? 'earlier'} run${j.note ? `: ${j.note}` : ''}`;
    }

    return {
      orderId: o.orderId, propertyName: o.propertyName, unitNumber: o.unitNumber, awPropertyId: o.propertyId,
      awUnitId: o.unitId, mrCardId: isMakeReadyJob(o.orderId) ? cardOfItem.get(-o.orderId) ?? null : null, completedAt: o.completedAt, completedDay, completedWhen: nyWhen(o.completedAt),
      category: [o.category, o.subcategory].filter(Boolean).join(' · '), description: o.description,
      descriptionEnglish: (() => { const t = en(o.description); return t && t.translated.trim() !== o.description.trim() ? t.translated : null; })(),
      /* AppWork writes "Assigned to …" under his name when an order is handed to him: not a note of his. */
      notes: ownNotes(o).filter((e) => !/^\s*(assigned to|asignad[oa] a)\b/i.test(e.text)).map(note), ai: aiNotes(o).map(note),
      photos: photos.filter((p) => p.image), files: photos.filter((p) => !p.image),
      parsed, scope, tile, scopeChosen: Boolean(j?.scope), count, countChosen: j?.tub_count != null, tiles, price, unit, flags, beforePeriod, status, statusText,
      decision: j ? { decision: j.decision, note: j.note, photosOk: j.photos_ok, by: nameOf(j.decided_by), at: j.decided_at } : null,
      billOwner: j?.decision === 'include' ? j.bill_owner !== false : true,
      billNow: j?.decision === 'include' && j.bill_owner === false ? 0 : price.bill,
      toAccept: 0,
    };
  });

  /* Two work orders in one unit are almost always one tub job written up twice (or a second
     order for something else he did there): one is paid and the other declined. Each open one
     says so, naming the other, so neither is included in the "ready" batch without a look.
     Declined orders no longer count, so declining one clears the flag on the other. */
  const unitOf = (j: TubJob) => `${j.awPropertyId}|${j.awUnitId ?? unitKey(j.unitNumber)}`;
  for (const j of out) {
    if (j.status !== 'open') continue;
    const others = out.filter((x) => x.orderId !== j.orderId && x.status !== 'declined' && unitOf(x) === unitOf(j));
    if (!others.length) continue;
    j.flags.push(sameUnitFlag(others));
  }
  /* Each concern is marked, with who accepted it and when, once every flag is known. */
  for (const j of out) {
    const a = withAcceptances(j.flags, acceptedOf(jobs.get(j.orderId)), nameOf);
    j.flags = a.flags;
    j.toAccept = a.toAccept;
  }

  const cards = new Map<string, TubCard>();
  for (const j of out) {
    if (j.status === 'paid' || j.status === 'elsewhere' || j.status === 'declined') continue;
    const key = `${j.awPropertyId}|${j.awUnitId ?? j.unitNumber}`;
    const c = cards.get(key) ?? { key, propertyName: j.propertyName, unitNumber: j.unitNumber, jobs: [] };
    c.jobs.push(j);
    cards.set(key, c);
  }
  const included = out.filter((j) => j.status === 'included');
  const waiting = out.filter((j) => j.status === 'open');
  return {
    runId, closed: run.status === 'closed', period: { startsOn: per.starts_on, endsOn: per.ends_on, label: periodLabel(per) },
    since: s.since, tech: s.tech, lastPull: s.lastPull,
    configured: { appwork: appworkConfigured(), translate: translateConfigured() },
    translateError: tr.error, rates,
    cards: [...cards.values()].sort((a, b) => (a.jobs[0].completedAt).localeCompare(b.jobs[0].completedAt)),
    done: out.filter((j) => j.status === 'paid' || j.status === 'elsewhere' || j.status === 'declined'),
    totals: {
      included: included.length,
      pay: round2(included.reduce((t, j) => t + (j.price.pay ?? 0), 0)),
      // A job paid only (billed by hand already) bills nothing: it adds to his pay, not to the bills.
      bill: round2(included.reduce((t, j) => t + (j.billNow ?? 0), 0)),
      payOnly: included.filter((j) => !j.billOwner).length,
      waiting: waiting.length,
      flagged: waiting.filter((j) => j.flags.length).length,
      ready: waiting.filter((j) => !j.flags.length).length,
      billedByHand: waiting.filter((j) => j.flags.some((f) => f.key.startsWith('billed:'))).length,
    },
  };
}
export type TubsView = NonNullable<Awaited<ReturnType<typeof loadTubs>>>;

/**
 * Where the tubs step stands: one answer, for the run's guide and the tubs page alike.
 *
 * Done means every job he finished up to the last day of the period is decided, and AppWork
 * has been read after that day — before it, a job finished on the last Friday cannot be in
 * the list yet, just as a time card cannot. Every job included must be billable too: its
 * unit matched and a rate for what was done.
 */
export function tubStep(view: TubsView) {
  const t = view.totals;
  const pull = view.lastPull;
  const read = pull && (pull.ok ?? pull.scanned > 0) ? pull : null;
  const readAfter = Boolean(read && nyDay(read.at) > view.period.endsOn);
  const unbillable = view.cards.flatMap((c) => c.jobs).filter((j) => j.status === 'included'
    && (!j.unit.confirmed || j.price.pay == null || (j.billOwner && j.price.bill == null)));
  const end = usd(view.period.endsOn);
  const reasons: string[] = [];
  if (!view.configured.appwork) reasons.push('AppWork is not connected');
  else if (!read) reasons.push(pull?.error ? `The last read of AppWork failed: ${pull.error}` : 'AppWork has not been read for this run');
  if (t.waiting) reasons.push(`${t.waiting} job${t.waiting === 1 ? '' : 's'} not decided`);
  if (unbillable.length) reasons.push(`${unbillable.length} included job${unbillable.length === 1 ? ' has' : 's have'} no matched unit or no rate`);
  if (read && !readAfter) reasons.push(`jobs he finishes up to ${end} come in on the morning reads, so the first read after ${end} settles it`);
  const done = reasons.length === 0;
  const needs = !view.configured.appwork || !read || t.waiting > 0 || unbillable.length > 0;
  const status: 'needs_you' | 'working' | 'done' = done ? 'done' : needs ? 'needs_you' : 'working';
  const text = done
    ? (t.included ? `Done: ${t.included} job${t.included === 1 ? '' : 's'} included, ${money(t.pay)} to pay and ${money(t.bill)} to bill`
      : 'Done: no tubs to pay this run')
    : !view.configured.appwork ? 'Needs you: AppWork is not connected'
    : !read ? 'Needs you: read AppWork'
    : t.waiting ? `Needs you: ${t.waiting} job${t.waiting === 1 ? '' : 's'} to decide`
    : unbillable.length ? `Needs you: ${unbillable.length} included job${unbillable.length === 1 ? '' : 's'} cannot be billed yet`
    : `Up to date: nothing to decide. Jobs finished up to ${end} come in on the morning reads`;
  return { status, text, done, reasons, readAt: read?.at ?? null, readAfter, unbillable: unbillable.length };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const usd = (iso: string) => `${String(iso).slice(5, 7)}/${String(iso).slice(8, 10)}/${String(iso).slice(0, 4)}`;

/* ------------------------------------------------------------------ into the run */

export type TubLine = {
  orderId: number; unitCode: string; rmUnit: string | null; shortName: string | null; location: string | null;
  scope: Scope; tile: boolean; count: number; pay: number | null; bill: number | null; comment: string; problem: string | null;
  /** False: paid only, the owner billed by hand already; `bill` is 0. */
  billOwner?: boolean;
};

/**
 * The jobs included in this run, as the bills read them. Only what a person decided: the
 * scope and tile stored when the job was included, the unit confirmed, and the rates of the
 * run's own date — never a note re-read, so a late translation cannot move a bill.
 */
export async function tubLinesForRun(db: any, runId: string, rates: any[]): Promise<TubLine[]> {
  const { data: jobs } = await db.from('appwork_tub_jobs').select('order_id, scope, tile, tub_count, tile_count, bill_owner')
    .eq('run_id', runId).eq('decision', 'include');
  if (!jobs?.length) return [];
  const ids = jobs.map((j: any) => j.order_id);
  const { data: orders } = await db.from('appwork_tub_orders').select('order_id, property_id, unit_id, unit_number')
    .in('order_id', ids);
  const { data: maps } = await readAll<any>(() => db.from('appwork_rm_units').select('*').order('aw_property_id').order('aw_unit_id'));
  const codes = [...new Set((maps ?? []).map((m: any) => m.unit_code).filter(Boolean))];
  const { data: units } = codes.length
    ? await db.from('payroll_units').select('code, rm_unit, short_name, is_property').in('code', codes) : { data: [] };
  const tr = tubRatesFrom(rates);
  return jobs.map((j: any) => {
    const o = (orders ?? []).find((x: any) => x.order_id === j.order_id);
    const m = (maps ?? []).find((x: any) => o && x.aw_property_id === o.property_id && x.aw_unit_id === o.unit_id);
    const u = m?.unit_code ? (units ?? []).find((x: any) => x.code === m.unit_code) : null;
    const scope = j.scope as Scope;
    const count = Number(j.tub_count ?? 1);
    const tiles = tilesOf(Boolean(j.tile), count, j.tile_count);
    const price = priceOf(scope ?? null, Boolean(j.tile), tr, count, j.tile_count);
    /* Billed by hand already: he is paid, the owner is not billed again. A bill of nothing makes no
       bill line and no TUBS charge (tubBills keeps only amounts above zero). */
    const billOwner = j.bill_owner !== false;
    let problem: string | null = null;
    if (!scope) problem = `Tub order ${j.order_id} was included without a scope`;
    else if (!m?.confirmed_at || !u) problem = `Tub order ${j.order_id}: its unit (${o?.unit_number ?? '?'}) is not matched to the portal’s list`;
    else if (tiles == null) problem = `Tub order ${j.order_id}: ${count} tubs and tile, and nobody has said in how many bathrooms the tile was`;
    else if (price.pay == null || (billOwner && price.bill == null)) problem = `Tub order ${j.order_id}: no ${price.pay != null ? 'billing' : 'pay'} rate for ${SCOPE_LABEL[scope].toLowerCase()} on this run’s date`;
    const unitCode = u?.code ?? o?.unit_number ?? '';
    return { orderId: j.order_id, unitCode, rmUnit: u ? (u.is_property ? null : (u.rm_unit || u.code)) : null,
      shortName: u?.short_name ?? null, location: null, scope, tile: Boolean(j.tile), count, pay: price.pay, bill: billOwner ? price.bill : 0, billOwner,
      comment: tubComment({ unitCode, scope, tile: Boolean(j.tile), count, tiles, orderId: j.order_id }), problem };
  });
}


export { money as tubMoney, tubComment };
