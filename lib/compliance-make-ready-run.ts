/**
 * Read AppWork's make-ready board into the portal, and bring in the operations lead's sheet once. Run with the
 * service-role client, after the caller has checked the person (or by the morning schedule).
 *
 * The board is read whole or not at all: a page that fails stops the read, and the page goes on
 * showing the last good read, saying why. What people planned in the portal (crews, status, notes,
 * priority) is never touched by a read.
 */
import { awMakeReadies, awMakeReadiesChangedSince, awMakeReady, appworkConfigured } from '@/lib/appwork';
import { RM_BUSY, rmConfigured, withRm } from '@/lib/rm-client';
import { boardActiveProperties, boardCards, boardCategories, boardConfigured, boardPeople, boardSession, BoardError, type Board } from '@/lib/appwork-board';
import { todayNY } from '@/lib/dates';
import { addDays, boardShape, categoryOf, compareBoard, currentTurn, earlierTurn, fromPublicMakeReady, inspectedAs, makeReadyFor, moveOutsByUnit, MOVE_OUTS_FROM, isTurnable, matchCard, nyDay, occupied, parseCard, rmEmpty, rmOccupancy, unitKey, sheetPlan, sheetUnitsInRm, startsBoard, unitOf, type MrCard, type BoardCheck, type MrItem, type RmStatus, type SheetRow, type UnitMoveOut } from '@/lib/compliance-make-ready-core';
import { loadBoard } from '@/lib/compliance-make-ready-data';
import SHEET from '@/lib/data/vacants-sheet-2026-11-18.json' with { type: 'json' };
import { readAll } from '@/lib/supabase/read-all';
import type { Result } from '@/lib/actions';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf, type Foundation } from '@/lib/property-foundation';

type Db = any;

/** Archived cards are read only for units let in this many days: a unit let before its items were done stays flagged. */
const ARCHIVED_DAYS = 120;
/** Fewer active properties than this is taken as a page read wrong, and removes nothing (Nova had 41 on Nov 18 2026). */
const MIN_ACTIVE_PROPERTIES = 10;
/** Read again on opening the page when the last read is older than this. */
export const STALE_MINUTES = 5;

/** The Rent Manager property a portal property is tied to: its own tie, else the nearest one above it (a part takes its parent's). */
function rmTie(f: Foundation, pid: string | null): { loc: number; property: number; pid: string } | null {
  const n = nodeOf(f, pid);
  for (const id of [...(n?.path ?? [])].reverse()) {
    const x = nodeOf(f, id);
    if (x && x.locationId != null && x.rmPropertyId != null) return { loc: x.locationId, property: x.rmPropertyId, pid: x.id };
  }
  return null;
}

/* The board's live cards (every card not "off"): over a thousand once the board has run a while, so read whole. */
const liveCards = (db: Db, cols: string) => readAll<any>(() => db.from('compliance_mr_cards').select(cols).neq('board_status', 'off').order('card_id'));

const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** The shared answer (lib/actions.ts) with what the read counted. */
export type ReadResult = (Extract<Result, { ok: true }> & { cards: number; items: number; added: number }) | Extract<Result, { ok: false }>;

/**
 * The AppWork properties to ask the board for: those AppWork has active (owner, Nov 18 2026: units at
 * a property AppWork has made inactive are not Nova's to turn). The board page's own list says which.
 */
async function propertyIds(b: Board): Promise<number[]> {
  return boardActiveProperties(b);
}

/** Read the whole board and keep it. Units whose move-out inspection is done start on the portal's board. */
export async function readBoard(db: Db, b?: Board): Promise<ReadResult> {
  const now = new Date().toISOString();
  try {
    if (!boardConfigured()) throw new BoardError('The portal has no AppWork sign-in yet (APPWORK_ADMIN_EMAIL and APPWORK_ADMIN_PASSWORD in Vercel).');
    const board = b ?? await boardSession(db);
    const ids = await propertyIds(board);
    const today = todayNY();
    const raw: Array<[any, string]> = [];
    for (const status of ['vacant', 'notice']) for (const c of await boardCards(board, ids, status)) raw.push([c, status]);
    for (const c of await boardCards(board, ids, 'archived', { start_move_in_date: addDays(today, -ARCHIVED_DAYS) })) raw.push([c, 'archived']);

    const [categories, people] = await Promise.all([boardCategories(board, ids), boardPeople(board)]);
    const cards = new Map<number, MrCard>(), items: MrItem[] = [];
    for (const [c, status] of raw) {
      const p = parseCard(c, status);
      if (!Number.isFinite(p.card.card_id) || !Number.isFinite(p.card.aw_property_id)) continue;
      if (cards.has(p.card.card_id)) continue; // a card under two statuses mid-change: the first read stands
      cards.set(p.card.card_id, p.card);
      // The board's items carry their category's name, not its id.
      items.push(...p.items.map((i) => ({ ...i, category_id: categoryOf(i, categories) })));
    }
    const cardRows = [...cards.values()].map((c) => ({ ...c, seen_at: now }));
    for (const part of chunks(cardRows, 300)) {
      const { error } = await db.from('compliance_mr_cards').upsert(part, { onConflict: 'card_id' });
      if (error) throw new Error(`Keeping the cards: ${error.message}`);
    }
    for (const part of chunks(items.map((i) => ({ ...i, seen_at: now })), 300)) {
      const { error } = await db.from('compliance_mr_items').upsert(part, { onConflict: 'item_id' });
      if (error) throw new Error(`Keeping the items: ${error.message}`);
    }
    // Items no longer on a card that was read (withdrawn in AppWork) go; cards not read keep theirs.
    for (const part of chunks([...cards.keys()], 300)) {
      await db.from('compliance_mr_items').delete().in('card_id', part).lt('seen_at', now);
    }
    // A card the board no longer lists at all (let long ago, or removed) is marked so.
    await db.from('compliance_mr_cards').update({ board_status: 'off' }).lt('seen_at', now).neq('board_status', 'off');

    // A unit at a property AppWork no longer has active leaves the board (owner, Nov 18 2026). Its card
    // isn't read any more, so it is marked off the board above; the unit itself is removed here.
    // Only on a list that looks whole: a page that came back short must never take real units off.
    if (ids.length >= MIN_ACTIVE_PROPERTIES) {
      await db.from('compliance_make_readies').delete().not('aw_property_id', 'is', null).not('aw_property_id', 'in', `(${ids.join(',')})`);
    }
    // The portal's units whose card left the lists read above are read one by one (a failure never fails the read).
    await readOffListCards(db, new Set(cards.keys())).catch(() => {});
    // Each card's portal property, for the board's portfolio, property and group filters.
    await linkCardProperties(db).catch(() => {});
    // The unit types come from Rent Manager; a failure there never fails the board's read.
    await fillUnitTypes(db).catch(() => {});
    // Who is in each unit, from Rent Manager (owner, Dec 10 2026): it decides which units are vacant,
    // and brings on the vacant units AppWork's board has no card for. A failure keeps the last answer.
    let rmAdded = 0;
    if (ids.length >= MIN_ACTIVE_PROPERTIES) {
      rmAdded = await readRmOccupancy(db, ids).catch(async (e: any) => {
        await db.from('compliance_mr_state').update({ rm_error: String(e?.message ?? e).slice(0, 300) }).eq('id', true);
        return 0;
      });
    }
    const added = (await startUnits(db, [...cards.values()], today)) + rmAdded;
    // Sheet units with no card are tied to theirs once the location tells them apart.
    await linkSheetUnits(db).catch(() => {});
    // Whether each unit's inspection is done, as Move-outs has it.
    await tieInspections(db, today).catch((e: any) => console.error(`Make-ready: the units' inspections could not be kept: ${e?.message ?? e}`));
    // A vacant unit still with no card: AppWork can have its make-ready on none of the lists read above.
    await joinUnlistedCards(db, today).catch((e: any) => console.error(`Make-ready: the make-readies off the board's lists could not be read: ${e?.message ?? e}`));
    await db.from('compliance_mr_state').update({ read_at: now, read_ok: true, error: null, cards: cards.size, items: items.length,
      categories: categories.map((c) => ({ id: c.id, name: c.name })), people, checked_at: now,
      item_shape: boardShape(raw.map(([c]) => c)) }).eq('id', true);
    return { ok: true, cards: cards.size, items: items.length, added };
  } catch (e: any) {
    const error = e instanceof BoardError ? e.message : `The board could not be read: ${String(e?.message ?? e).slice(0, 300)}`;
    await db.from('compliance_mr_state').update({ read_at: now, read_ok: false, error }).eq('id', true);
    return { ok: false, error };
  }
}

/** Cards read one by one per board read, at most: the units on the portal whose card is off the lists read. */
const OFF_LIST_BATCH = 60;

/**
 * The units on the portal's board whose card the board read did not find under vacant, notice or
 * archived (AppWork moved it to another list, such as one marked ready): their tasks are read again
 * from AppWork's public API, by the card's id, so a task done in AppWork shows done here (owner, Nov 30
 * 2026: completed tasks were not showing). Only an answer for the same unit at the same property is
 * kept (fromPublicMakeReady). Tasks are updated and new ones added; none are removed, since the public
 * API is not the board's own read. Needs AppWork's public API tokens; without them nothing happens.
 */
export async function readOffListCards(db: Db, read: Set<number>): Promise<number> {
  if (!appworkConfigured()) return 0;
  const { data: plans } = await readAll<any>(() => db.from('compliance_make_readies').select('id, card_id').not('card_id', 'is', null).order('id'));
  const ids: number[] = [...new Set<number>((plans ?? []).map((p: any) => Number(p.card_id)).filter((x: number) => Number.isFinite(x) && x > 0 && !read.has(x)))];
  if (!ids.length) return 0;
  // The newest cards first: an older one is more likely a unit long since let.
  const { data: kept } = await db.from('compliance_mr_cards').select('card_id, aw_property_id, unit_number')
    .in('card_id', ids.sort((a, b) => b - a).slice(0, OFF_LIST_BATCH));
  const now = new Date().toISOString();
  let done = 0;
  for (const c of kept ?? []) {
    const p = fromPublicMakeReady(await awMakeReady(Number(c.card_id)), c);
    if (!p) continue;
    await db.from('compliance_mr_cards').update(p.card).eq('card_id', c.card_id);
    if (p.items.length) {
      const { error } = await db.from('compliance_mr_items').upsert(p.items.map((i) => ({ ...i, seen_at: now })), { onConflict: 'item_id' });
      if (error) continue;
    }
    done++;
  }
  return done;
}

/**
 * Each card's portal property: the one its AppWork property is tied to on Administration › Properties
 * (property_links, confirmed). The board's portfolio, property and group filters read it from the card,
 * since only the server may read the links. A card whose property is not tied has none.
 */
export async function linkCardProperties(db: Db): Promise<void> {
  const { data: links } = await db.from('property_links').select('ext_id, property_id').eq('system', 'appwork').eq('status', 'confirmed');
  const of = new Map<number, string>();
  for (const l of links ?? []) if (/^\d+$/.test(String(l.ext_id)) && l.property_id) of.set(Number(l.ext_id), l.property_id);
  for (const [aw, pid] of of) {
    await db.from('compliance_mr_cards').update({ property_id: pid }).eq('aw_property_id', aw).or(`property_id.is.null,property_id.neq.${pid}`);
  }
  // A card whose AppWork property is no longer tied loses its property; only with some links in hand, so a failed read never clears them all.
  if (of.size) await db.from('compliance_mr_cards').update({ property_id: null }).not('aw_property_id', 'in', `(${[...of.keys()].join(',')})`).not('property_id', 'is', null);
}

/**
 * Every vacant unit on AppWork's board is on the portal's (owner, Dec 10 2026). Until then a unit
 * started only once its move-out inspection was done (Nov 18 2026), and only inspections from a week
 * before the board's first day; older vacancies came from the operations lead's sheet, and 15
 * inspected units and 20 waiting for an inspection never came on. A unit whose inspection isn't done
 * (or was the last turn's: `startsBoard`) comes on waiting for it, with no inspection day, and learns
 * the day once it is done. When the inspection was done is read from Compliance's own copy of
 * AppWork's inspections; one it does not hold counts from now.
 */
async function startUnits(db: Db, cards: MrCard[], today: string): Promise<number> {
  const moveOuts = await unitMoveOuts(db, today);
  const inspected = cards.filter((c) => c.inspection_id != null && /complete/i.test(c.inspection_status ?? ''));
  const { data: plans } = await readAll<any>(() => db.from('compliance_make_readies').select('id, card_id, inspection_done_at, rm_location_id, rm_unit_id').order('id'));
  const planOf = new Map<number, any>((plans ?? []).filter((p: any) => p.card_id != null).map((p: any) => [Number(p.card_id), p]));
  // A unit that came from Rent Manager before AppWork had a card for it: the card, once read, joins it.
  const rmPlan = new Map<string, any>((plans ?? []).filter((p: any) => p.card_id == null && p.rm_location_id != null).map((p: any) => [`${p.rm_location_id}:${p.rm_unit_id}`, p]));
  // Each card's unit in Rent Manager and who is in it, as the board's read kept them.
  const rmOf = new Map<number, { rm_location_id: number | null; rm_unit_id: number | null; rm_status: RmStatus | null }>();
  for (const part of chunks([...new Set([...cards.map((c) => c.card_id), ...planOf.keys()])], 300)) {
    const { data } = await db.from('compliance_mr_cards').select('card_id, rm_location_id, rm_unit_id, rm_status').in('card_id', part);
    for (const r of data ?? []) rmOf.set(Number(r.card_id), r);
  }
  const doneAt = new Map<number, string>();
  for (const part of chunks(inspected.map((c) => c.inspection_id!), 300)) {
    const { data } = await db.from('compliance_inspections').select('inspection_id, completed_at').in('inspection_id', part);
    for (const r of data ?? []) if (r.completed_at) doneAt.set(Number(r.inspection_id), r.completed_at);
  }
  const nowIso = new Date().toISOString();
  let added = 0;
  const isDone = new Set(inspected.map((c) => c.card_id));
  /* The units on the portal already. A card AppWork doesn't have vacant is brought on only for a unit that
     isn't: Rent Manager has a unit empty, not a turn, so the archived cards of its earlier turns came on
     beside the current one (owner, Dec 30 2026). The vacant cards go first, then the latest move-out. */
  const unitsOn = new Set<string>();
  for (const p of plans ?? []) {
    const rm = p.card_id != null ? rmOf.get(Number(p.card_id)) : p;
    if (rm?.rm_location_id != null && rm.rm_unit_id != null) unitsOn.add(`rm:${rm.rm_location_id}:${rm.rm_unit_id}`);
  }
  const inOrder = [...cards].sort((a, b) => Number(b.board_status === 'vacant') - Number(a.board_status === 'vacant')
    || String(b.move_out_date ?? '').localeCompare(String(a.move_out_date ?? '')) || b.card_id - a.card_id);
  for (const c of inOrder) {
    const at = isDone.has(c.card_id) ? doneAt.get(c.inspection_id!) ?? null : null;
    // This turn's move-out inspection is done (not the last turn's: startsBoard).
    const done = isDone.has(c.card_id) && startsBoard(nyDay(at) ?? today, c.move_out_date ?? null);
    const rm = rmOf.get(c.card_id);
    // What Move-outs has for the unit wins over the card's own inspection (tieInspections keeps it).
    const own = inspectedAs(moveOuts.get(`rm:${rm?.rm_location_id}:${rm?.rm_unit_id}`), c.move_out_date);
    let p = planOf.get(c.card_id);
    // Only a card for the vacancy itself joins it: an archived one is an earlier turn's, and so is its inspection.
    const fromRm = !p && c.board_status !== 'archived' && rm?.rm_location_id != null ? rmPlan.get(`${rm.rm_location_id}:${rm.rm_unit_id}`) : null;
    if (fromRm) {
      const { error } = await db.from('compliance_make_readies').update({ card_id: c.card_id, aw_property_id: c.aw_property_id }).eq('id', fromRm.id).is('card_id', null);
      if (!error) p = fromRm;
    }
    if (p) {
      // A unit waiting for its inspection, from the sheet, or added by hand, learns when it was done.
      if (!p.inspection_done_at && done && !own) await db.from('compliance_make_readies').update({ inspection_done_at: at ?? nowIso }).eq('id', p.id);
      continue;
    }
    if (occupied({ ...c, rm_status: rm?.rm_status ?? null })) continue; // lived in (Rent Manager says so, or AppWork before it has): nothing to turn
    const unit = unitOf({ ...c, rm_location_id: rm?.rm_location_id ?? null, rm_unit_id: rm?.rm_unit_id ?? null });
    if (c.board_status !== 'vacant' && unit && unitsOn.has(unit)) continue; // an earlier turn of a unit already on
    // Every vacant unit comes on (owner, Dec 10 2026); one whose inspection isn't done comes on waiting for it.
    const { error } = await db.from('compliance_make_readies').insert({
      card_id: c.card_id, aw_property_id: c.aw_property_id, unit_label: c.unit_number ?? `Card ${c.card_id}`,
      source: 'inspection', inspection_done_at: own ? own.at : done ? at ?? nowIso : null,
    });
    if (!error) { added++; if (unit) unitsOn.add(unit); }
  }
  return added;
}

/** Each empty unit's latest move-out with its inspection, from Compliance's move-outs. */
async function unitMoveOuts(db: Db, today: string): Promise<Map<string, UnitMoveOut>> {
  const { data, error } = await readAll<any>(() => db.from('compliance_move_outs').select('location_id, lease_id, rm_unit_id, move_out, reoccupied_on, inspection')
    .gte('move_out', MOVE_OUTS_FROM).order('location_id').order('lease_id'));
  if (error) throw new Error(`The move-outs could not be read: ${error.message}`);
  return moveOutsByUnit(data ?? [], today);
}

/**
 * Whether each empty unit's move-out inspection is done, and when, taken from Compliance's move-outs, so
 * this page and Move-outs always say the same (owner, Dec 30 2026: 24 units waiting here, five there).
 * A unit Move-outs has no move-out for keeps what its card said. A unit whose card is an earlier turn's
 * lets go of it (`earlierTurn`) and is known by its unit in Rent Manager until AppWork makes the new one.
 * Runs at the end of each board read and of each Compliance read.
 */
export async function tieInspections(db: Db, today: string): Promise<void> {
  const [moveOuts, { data: plans, error }] = await Promise.all([unitMoveOuts(db, today),
    readAll<any>(() => db.from('compliance_make_readies').select('id, card_id, inspection_done_at, rm_location_id, rm_unit_id').order('id'))]);
  if (error) throw new Error(`The units could not be read: ${error.message}`);
  const cards = new Map<number, any>();
  for (const part of chunks((plans ?? []).filter((p: any) => p.card_id != null).map((p: any) => Number(p.card_id)), 300)) {
    const { data, error: e } = await db.from('compliance_mr_cards').select('card_id, unit_id, board_status, move_out_date, rm_location_id, rm_unit_id, rm_status, property_id').in('card_id', part);
    if (e) throw new Error(`The cards could not be read: ${e.message}`);
    for (const c of data ?? []) cards.set(Number(c.card_id), c);
  }
  const byUnit = new Map<string, any[]>();
  for (const p of plans ?? []) {
    const k = unitOf(p.card_id != null ? cards.get(Number(p.card_id)) ?? null : null, p);
    if (k && moveOuts.has(k)) byUnit.set(k, [...(byUnit.get(k) ?? []), p]);
  }
  for (const [k, rows] of byUnit) {
    const m = moveOuts.get(k)!;
    const turn = currentTurn(rows.map((p) => { const c = cards.get(Number(p.card_id)); return { id: p.id, cardId: p.card_id ?? null, boardStatus: c?.board_status ?? null, moveOut: c?.move_out_date ?? null }; }));
    const p = rows.find((x) => x.id === turn.id)!;
    const c = p.card_id != null ? cards.get(Number(p.card_id)) ?? null : null;
    const old = !!c && earlierTurn(c, m) && rmEmpty(c.rm_status);
    const done = inspectedAs(m, old ? null : c?.move_out_date);
    if (!done) continue;
    const patch: Record<string, unknown> = {};
    if (old) Object.assign(patch, { card_id: null, rm_location_id: c.rm_location_id, rm_unit_id: c.rm_unit_id, property_id: c.property_id, rm_status: c.rm_status });
    if ((done.at ? Date.parse(done.at) : null) !== (p.inspection_done_at ? Date.parse(p.inspection_done_at) : null)) patch.inspection_done_at = done.at;
    if (Object.keys(patch).length) {
      const { error: e } = await db.from('compliance_make_readies').update(patch).eq('id', p.id);
      if (e) console.error(`Make-ready: unit ${p.id}'s inspection could not be kept: ${e.message}`);
    }
  }
}

/**
 * The make-readies AppWork has on none of its board's lists (vacant, on notice, archived), for the vacant
 * units the portal has no card for: read from the public API and joined to the unit, with their tasks.
 * On Dec 30 2026 the first unit-by-unit check found 16 such units, five of them with tasks. From then on
 * their tasks are read with the others off the lists (`readOffListCards`). Returns the units joined.
 */
export async function joinUnlistedCards(db: Db, today: string): Promise<number> {
  if (!appworkConfigured()) return 0;
  const { data: plans, error } = await readAll<any>(() => db.from('compliance_make_readies')
    .select('id, card_id, unit_label, aw_property_id, rm_location_id, rm_unit_id, rm_status, property_id').order('id'));
  if (error) throw new Error(error.message);
  const bare = (plans ?? []).filter((p: any) => p.card_id == null && p.aw_property_id != null && p.rm_unit_id != null && rmEmpty(p.rm_status));
  if (!bare.length) return 0;
  const [raws, moveOuts] = await Promise.all([awMakeReadies([...new Set<number>(bare.map((p: any) => Number(p.aw_property_id)))]), unitMoveOuts(db, today)]);
  const taken = new Set((plans ?? []).filter((p: any) => p.card_id != null).map((p: any) => Number(p.card_id)));
  const now = new Date().toISOString();
  let joined = 0;
  for (const p of bare) {
    const raw = makeReadyFor({ awPropertyId: Number(p.aw_property_id), unit: p.unit_label, moveOut: moveOuts.get(unitOf(null, p) ?? '')?.moveOut ?? null }, raws);
    if (!raw || taken.has(Number(raw.id))) continue;
    const card = { card_id: Number(raw.id), aw_property_id: Number(p.aw_property_id), unit_number: String(raw.unit?.number ?? '').trim() };
    const read = fromPublicMakeReady(raw, card);
    if (!read) continue;
    // Off the lists, as it is; the unit in Rent Manager and who is in it are the portal's own.
    const { error: e1 } = await db.from('compliance_mr_cards').upsert({ ...card, ...read.card, property_name: raw.property?.name ?? null, unit_id: raw.unit?.id ?? null,
      board_status: 'off', rm_location_id: p.rm_location_id, rm_unit_id: p.rm_unit_id, rm_status: p.rm_status, property_id: p.property_id, seen_at: now }, { onConflict: 'card_id' });
    if (e1) throw new Error(`Keeping a card: ${e1.message}`);
    if (read.items.length) {
      const { error: e2 } = await db.from('compliance_mr_items').upsert(read.items.map((i) => ({ ...i, seen_at: now })), { onConflict: 'item_id' });
      if (e2) throw new Error(`Keeping a card's tasks: ${e2.message}`);
    }
    const { error: e3 } = await db.from('compliance_make_readies').update({ card_id: card.card_id }).eq('id', p.id).is('card_id', null);
    if (!e3) { joined++; taken.add(card.card_id); }
  }
  return joined;
}

/**
 * Every unit the page shows, checked against AppWork's own list of make-readies (`compareBoard`; owner,
 * Dec 30 2026). When something differs the board is read again first, so only what a fresh read doesn't
 * settle is told. GET only.
 */
export async function checkBoardAgainstAppWork(db: Db): Promise<BoardCheck> {
  const at = new Date().toISOString();
  try {
    const once = async () => {
      const today = todayNY();
      const [raws, board, moveOuts] = await Promise.all([awMakeReadies(), loadBoard(db, today, Date.now()), unitMoveOuts(db, today)]);
      if (!raws.length) throw new Error('AppWork gave no make-readies.');
      if (!board.state.read_at) throw new Error('The board has not been read yet.');
      return compareBoard(board.units.filter((u) => !u.gone).map((u) => ({
        unit: u.card?.unit_number ?? u.plan.unit_label, property: u.scope.propertyName ?? u.card?.property_name ?? '', awPropertyId: u.card?.aw_property_id ?? u.plan.aw_property_id,
        moveOut: moveOuts.get(unitOf(u.card, u.plan) ?? '')?.moveOut ?? null, card: u.card, items: u.items,
      })), raws, board.state.read_at, at);
    };
    const first = await once();
    if (!first.differences.length) return first;
    const again = await readBoard(db);
    if (again.ok === false) throw new Error(again.error);
    return await once();
  } catch (e: any) {
    return { at, units: 0, tasks: 0, differences: [], noCard: [], error: String(e?.message ?? e).slice(0, 300) };
  }
}

/** Rent Manager is asked who is in the units at most this often (the board is read every few minutes while open). */
const RM_EVERY_MINUTES = 15;

/**
 * Who is in each unit, read from Rent Manager (owner, Dec 10 2026: "Do not rely on AppWork to decide
 * which units are vacant"). GET only. The properties asked about are the portal's properties tied to an
 * AppWork property the board reads (property_links, confirmed); each location is its own database, so a
 * unit is its location and UnitID together and a unit status type is looked up in its own location.
 *
 * Keeps the answer on each card whose unit was read (rm_status) and on each unit that came from Rent
 * Manager, and brings on the board every home or store Rent Manager has empty (vacant, or held for an applicant)
 * that has no card on AppWork's board and isn't on the portal's board yet: it waits for its move-out
 * inspection, and its card joins it once AppWork has one (startUnits). A location that can't be read is
 * left as it was. Returns the units brought on.
 */
export async function readRmOccupancy(db: Db, awIds: number[], o: { force?: boolean } = {}): Promise<number> {
  if (!rmConfigured()) return 0;
  const { data: st } = await db.from('compliance_mr_state').select('rm_read_at').eq('id', true).maybeSingle();
  if (!o.force && st?.rm_read_at && Date.now() - Date.parse(st.rm_read_at) < RM_EVERY_MINUTES * 60_000) return 0;

  const [{ data: links }, f, { data: cardRows }, { data: planRows }] = await Promise.all([
    db.from('property_links').select('ext_id, property_id').eq('system', 'appwork').eq('status', 'confirmed'),
    loadPropertyFoundation(db),
    liveCards(db, 'card_id, aw_property_id, unit_number, board_status, rm_location_id, rm_unit_id'),
    readAll<any>(() => db.from('compliance_make_readies').select('id, card_id, unit_label, loc, source, rm_location_id, rm_unit_id').order('id')),
  ]);
  // The Rent Manager property a portal property is (a part takes its parent's), and the portal property that holds it.
  const rmOf = (pid: string | null) => rmTie(f, pid);
  const active = new Set(awIds);
  // Rent Manager property (location:PropertyID) -> its AppWork property and portal property.
  const target = new Map<string, { loc: number; property: number; aw: number; pid: string }>();
  const awRm = new Map<number, string>();
  for (const l of links ?? []) {
    const aw = Number(l.ext_id);
    const r = /^\d+$/.test(String(l.ext_id)) ? rmOf(l.property_id) : null;
    if (!r) continue;
    const key = `${r.loc}:${r.property}`;
    awRm.set(aw, key);
    if (active.has(aw) && !target.has(key) && nodeOf(f, r.pid)?.active !== false) target.set(key, { ...r, aw });
  }
  if (!target.size) return 0;

  // What is already on a board: each card's unit (by UnitID once looked up, else by its name at its
  // property), and the portal's units from Rent Manager or with a card.
  const carded = new Set<string>(), cardedByName = new Set<string>();
  for (const c of cardRows ?? []) {
    if (c.rm_location_id != null && c.rm_unit_id != null) carded.add(`${c.rm_location_id}:${c.rm_unit_id}`);
    const at = awRm.get(Number(c.aw_property_id));
    if (at && c.unit_number) cardedByName.add(`${at}:${unitKey(c.unit_number)}`);
  }
  const planned = new Set<string>((planRows ?? []).filter((p: any) => p.rm_location_id != null).map((p: any) => `${p.rm_location_id}:${p.rm_unit_id}`));
  // A unit from the sheet with no card is known only by its name: one with the same name is not brought on twice.
  const sheetNames = new Set<string>((planRows ?? []).filter((p: any) => p.card_id == null && p.rm_location_id == null).map((p: any) => unitKey(p.unit_label)));

  const byLoc = new Map<number, number[]>();
  for (const t of target.values()) byLoc.set(t.loc, [...(byLoc.get(t.loc) ?? []), t.property]);
  const now = new Date().toISOString();
  const problems: string[] = [];
  const everyUnit: Array<{ loc: number; name: string; id: number; pid: string; aw: number; status: RmStatus }> = [];
  const readLocs = new Set<number>();
  let added = 0;
  await withRm(async (rm) => {
    for (const [loc, pids] of byLoc) {
      let units: any[] = [];
      const vacantTypes = new Set<number>();
      try {
        for (const t of await rm.getAll('UnitStatusTypes', loc, {})) if (t.IsVacant === true) vacantTypes.add(Number(t.UnitStatusTypeID));
        for (const part of chunks(pids, 50)) {
          units.push(...await rm.getAll('Units', loc, { filters: `PropertyID,in,(${part.join(',')})`,
            fields: 'UnitID,PropertyID,Name,UnitType,CurrentOccupancyStatus,UnitStatuses', embeds: 'UnitType,CurrentOccupancyStatus,UnitStatuses' }));
        }
      } catch (e: any) {
        // Another job has the login: it would be waited for again at every location. Left for the next look.
        if (e?.message === RM_BUSY) throw e;
        problems.push(`Location ${loc} could not be read (${String(e?.message ?? e).slice(0, 120)}); its units were left as they were.`);
        continue;
      }
      readLocs.add(loc);
      const byStatus = new Map<RmStatus, number[]>();
      const fresh: any[] = [];
      for (const u of units) {
        const id = Number(u.UnitID);
        if (!Number.isFinite(id)) continue;
        const status = rmOccupancy(u.CurrentOccupancyStatus, u.UnitStatuses, vacantTypes);
        byStatus.set(status, [...(byStatus.get(status) ?? []), id]);
        const key = `${loc}:${id}`;
        const t = target.get(`${loc}:${Number(u.PropertyID)}`);
        const name = String(u.Name ?? '').trim();
        if (t && name) everyUnit.push({ loc, name, id, pid: t.pid, aw: t.aw, status });
        if (!t || !name || !rmEmpty(status) || !isTurnable(u.UnitType?.Name, name)) continue;
        if (carded.has(key) || planned.has(key) || cardedByName.has(`${loc}:${t.property}:${unitKey(name)}`) || sheetNames.has(unitKey(name))) continue;
        fresh.push({ card_id: null, aw_property_id: t.aw, unit_label: name, source: 'rent_manager', inspection_done_at: null,
          rm_location_id: loc, rm_unit_id: id, property_id: t.pid, rm_status: status, rm_status_at: now });
      }
      for (const [status, ids] of byStatus) {
        for (const part of chunks(ids, 300)) {
          await db.from('compliance_mr_cards').update({ rm_status: status, rm_status_at: now }).eq('rm_location_id', loc).in('rm_unit_id', part);
          await db.from('compliance_make_readies').update({ rm_status: status, rm_status_at: now }).eq('rm_location_id', loc).in('rm_unit_id', part);
        }
      }
      for (const row of fresh) {
        const { error } = await db.from('compliance_make_readies').insert(row);
        if (!error) added++;
      }
    }
  }, { waitMs: RM_WAIT_MS });
  /* The sheet's units with no card are tied to theirs in Rent Manager, which then says whether they are
     vacant: they had stayed on as vacant since Nov 18, whoever had moved in (owner, Dec 30 2026). */
  const tabs = tabLocations(planRows ?? [], cardRows ?? []);
  const loose = (planRows ?? []).filter((p: any) => p.source === 'sheet' && p.card_id == null && p.rm_location_id == null)
    .map((p: any) => ({ id: Number(p.id), label: String(p.unit_label), tab: p.loc ?? null }));
  for (const [id, u] of sheetUnitsInRm(loose, tabs, everyUnit, readLocs)) {
    await db.from('compliance_make_readies').update({ rm_location_id: u.loc, rm_unit_id: u.id, property_id: u.pid, aw_property_id: u.aw,
      rm_status: u.status, rm_status_at: now }).eq('id', id).is('card_id', null);
  }
  await db.from('compliance_mr_state').update({ rm_read_at: now, rm_error: problems.length ? problems.join(' ') : null }).eq('id', true);
  return added;
}

/** Cards looked up in Rent Manager per read, at most; and how soon one not found is tried again. */
const TYPE_BATCH = 400;
const TYPE_RETRY_HOURS = 24;
/* Lookups made before this moment used AppWork's external_id, which AppWork doesn't fill for Nova's
   units, so every one missed; they count as never made and are looked up again by name. */
const TYPE_BY_NAME_FROM = '2026-11-18T22:00:00Z';

/* The board is looked at every five minutes, so it doesn't queue for the portal's one Rent Manager login while
   another job has it: it takes Rent Manager's part at the next look. It waited 45 seconds a location, and ran
   out of its two minutes, each time the Collections morning was long (Dec 13, 14, 21 and 23 2026). */
const RM_WAIT_MS = 10_000;

/**
 * The unit type from the unit in Rent Manager (owner, Nov 18 2026), for cards not looked up yet.
 * The card's AppWork property is tied to a portal property on Administration › Properties
 * (property_links, confirmed), which names the Rent Manager location and property (a part takes its
 * parent's). AppWork's unit numbers are Rent Manager's unit names (45-3C is 45-3C in both, checked
 * across every location on Nov 18 2026), so the unit is found by its name among that property's own
 * units, and its UnitTypeID read in that location's own unit types: nothing is carried from one
 * location to another. A card that can't be matched is tried again a day later.
 */
export async function fillUnitTypes(db: Db): Promise<number> {
  if (!rmConfigured()) return 0;
  // Tried again a day after a miss; and every lookup made before the lookup by name, at once.
  const cutoff = Date.now() - TYPE_RETRY_HOURS * 3_600_000 > Date.parse(TYPE_BY_NAME_FROM) ? new Date(Date.now() - TYPE_RETRY_HOURS * 3_600_000).toISOString() : TYPE_BY_NAME_FROM;
  const { data: todo } = await db.from('compliance_mr_cards').select('card_id, aw_property_id, unit_number')
    .neq('board_status', 'off').is('rm_unit_type', null).or(`rm_checked_at.is.null,rm_checked_at.lt.${cutoff}`).limit(TYPE_BATCH);
  if (!todo?.length) return 0;

  // AppWork property -> the Rent Manager location and property, through the confirmed links on the property list.
  const [{ data: links }, f] = await Promise.all([
    db.from('property_links').select('ext_id, property_id').eq('system', 'appwork').eq('status', 'confirmed'),
    loadPropertyFoundation(db),
  ]);
  const rmOf = (pid: string | null) => rmTie(f, pid);
  const awRm = new Map<number, { loc: number; property: number }>();
  for (const l of links ?? []) { const r = rmOf(l.property_id); if (r && /^\d+$/.test(String(l.ext_id))) awRm.set(Number(l.ext_id), r); }

  const byLoc = new Map<number, Array<{ card: any; property: number }>>();
  const now = new Date().toISOString();
  const missed: number[] = [];
  for (const c of todo) {
    const r = awRm.get(Number(c.aw_property_id));
    if (!r || !c.unit_number) { missed.push(Number(c.card_id)); continue; }
    const l = byLoc.get(r.loc) ?? []; l.push({ card: c, property: r.property }); byLoc.set(r.loc, l);
  }
  let found = 0;
  if (byLoc.size) {
    await withRm(async (rm) => {
      for (const [loc, list] of byLoc) {
        const types = new Map<number, string>();
        for (const t of await rm.getAll('UnitTypes', loc, { fields: 'UnitTypeID,Name' })) types.set(Number(t.UnitTypeID), String(t.Name ?? '').trim());
        // The units of the properties concerned, in this location only.
        const units: any[] = [];
        const pids = [...new Set(list.map((x) => x.property))];
        for (let k = 0; k < pids.length; k += 50) {
          units.push(...await rm.getAll('Units', loc, { filters: `PropertyID,in,(${pids.slice(k, k + 50).join(',')})`, fields: 'UnitID,Name,UnitTypeID,PropertyID' }));
        }
        for (const { card, property } of list) {
          const mine = units.filter((u) => Number(u.PropertyID) === property);
          const name = String(card.unit_number).trim();
          // The same name exactly; else the same once spaces, case and leading zeros are set aside, when only one unit has it.
          let u = mine.find((x) => String(x.Name ?? '').trim() === name);
          if (!u) { const k = mine.filter((x) => unitKey(x.Name) === unitKey(name)); if (k.length === 1) u = k[0]; }
          const type = u ? types.get(Number(u.UnitTypeID)) || null : null;
          if (!u) { missed.push(Number(card.card_id)); continue; }
          await db.from('compliance_mr_cards').update({ rm_location_id: loc, rm_unit_id: Number(u.UnitID), rm_unit_name: String(u.Name ?? '').trim() || null,
            rm_unit_type: type, rm_checked_at: now }).eq('card_id', card.card_id);
          if (type) found++;
        }
      }
    }, { waitMs: RM_WAIT_MS });
  }
  for (let k = 0; k < missed.length; k += 300) {
    await db.from('compliance_mr_cards').update({ rm_checked_at: now }).in('card_id', missed.slice(k, k + 300)).is('rm_unit_type', null);
  }
  return found;
}

/** The Rent Manager locations each sheet tab covers: those its tied units' cards are in. */
function tabLocations(plans: any[], cards: any[]): Map<string, Set<number>> {
  const cardById = new Map<number, any>(cards.map((c: any) => [Number(c.card_id), c]));
  const tabLocs = new Map<string, Set<number>>();
  for (const p of plans) {
    const c = p.card_id ? cardById.get(Number(p.card_id)) : null;
    if (p.source !== 'sheet' || !p.loc || c?.rm_location_id == null) continue;
    const set = tabLocs.get(p.loc) ?? new Set<number>(); set.add(Number(c.rm_location_id)); tabLocs.set(p.loc, set);
  }
  return tabLocs;
}

/**
 * Tie the sheet's units that have no card to their card on AppWork's board. A unit number can be on
 * two cards in two locations (101-203 is at Wethersfield Apartments in Nova South and at 101 Benton
 * Street in SBM), so a number alone can't say which. A sheet tab covers one or a few Rent Manager
 * locations (SBM's units are in two); which ones is learned from the tab's units already tied to a card
 * (the locations their cards' units are in), never written in here. A unit is tied only when exactly
 * one vacant card, not already on the board, has its number in its tab's locations.
 */
export async function linkSheetUnits(db: Db): Promise<number> {
  const [{ data: plans }, { data: cards }] = await Promise.all([
    readAll<any>(() => db.from('compliance_make_readies').select('id, card_id, unit_label, loc, source').order('id')),
    liveCards(db, 'card_id, aw_property_id, unit_number, board_status, occupancy, rm_location_id'),
  ]);
  const taken = new Set((plans ?? []).map((p: any) => Number(p.card_id)).filter((x: number) => Number.isFinite(x) && x > 0));
  const tabLocs = tabLocations(plans ?? [], cards ?? []);
  let tied = 0;
  for (const p of plans ?? []) {
    if (p.card_id || p.source !== 'sheet' || !p.loc) continue;
    const locs = tabLocs.get(p.loc);
    if (!locs?.size) continue;
    const hits = (cards ?? []).filter((c: any) => !occupied(c) && !taken.has(Number(c.card_id))
      && unitKey(c.unit_number) === unitKey(p.unit_label) && locs.has(Number(c.rm_location_id)));
    if (hits.length !== 1) continue;
    const c = hits[0];
    const { error } = await db.from('compliance_make_readies').update({ card_id: Number(c.card_id), aw_property_id: Number(c.aw_property_id), unit_label: c.unit_number })
      .eq('id', p.id).is('card_id', null);
    if (!error) { tied++; taken.add(Number(c.card_id)); }
  }
  return tied;
}

export type SheetResult = { added: number; onBoard: number; notOnBoard: string[]; skipped: number };

/** Read the whole board this often even when AppWork's change feed says nothing changed: removals aren't in the feed. */
const FULL_EVERY_MINUTES = 30;
/** Ask AppWork's change feed at most this often, however many pages are open (owner, Nov 30 2026: as close to live as can be; was 45). */
const CHECK_EVERY_SECONDS = 15;

/**
 * Has AppWork's board changed since the portal last read it? AppWork sends no notice for the
 * make-ready board (its webhooks cover work orders only), so its change feed is asked: from a minute
 * before the last read (a change is stamped when its write starts), and the board is read again
 * when it answers with anything. Every half hour it is read regardless. Called every five minutes
 * by the schedule and every 20 seconds by an open board page; asked at most every 15 seconds.
 */
export async function checkBoard(db: Db): Promise<{ read: boolean; result?: ReadResult }> {
  const { data: st } = await db.from('compliance_mr_state').select('read_at, read_ok, checked_at').eq('id', true).maybeSingle();
  const now = Date.now();
  if (st?.checked_at && now - Date.parse(st.checked_at) < CHECK_EVERY_SECONDS * 1000) return { read: false };
  const last = st?.read_at && st?.read_ok ? Date.parse(st.read_at) : NaN;
  let changed = !Number.isFinite(last) || now - last > FULL_EVERY_MINUTES * 60_000;
  if (!changed) {
    await db.from('compliance_mr_state').update({ checked_at: new Date(now).toISOString() }).eq('id', true);
    try {
      changed = appworkConfigured() ? await awMakeReadiesChangedSince(new Date(last - 60_000).toISOString()) : now - last > 5 * 60_000;
    } catch {
      changed = now - last > 5 * 60_000; // the feed did not answer: fall back to a read every five minutes
    }
  }
  if (!changed) return { read: false };
  return { read: true, result: await readBoard(db) };
}

/**
 * Bring the operations lead's Vacants sheet (Nov 18 2026: Nova South, Carriage and SBM) onto the board, once. Each
 * unit is matched to its AppWork card by unit number (only when exactly one card has it); a unit no
 * card has is kept as "not on AppWork's board". A unit already on the portal's board is left as it is.
 */
export async function importSheet(db: Db, by: string): Promise<SheetResult> {
  const [{ data: cards }, { data: plans }, { data: crews }] = await Promise.all([
    liveCards(db, 'card_id, aw_property_id, unit_number, board_status, occupancy'),
    readAll<any>(() => db.from('compliance_make_readies').select('id, card_id, unit_label, loc').order('id')),
    db.from('compliance_mr_crews').select('id, name'),
  ]);
  // Only vacant units come on: a unit on notice, let, or that AppWork says is occupied is left off (owner, Nov 18 2026).
  const live = (cards ?? []).filter((c: any) => !occupied(c));
  const haveCard = new Set((plans ?? []).map((p: any) => Number(p.card_id)).filter((x: number) => Number.isFinite(x) && x > 0));
  /* A unit is known by its name and the sheet's tab (its location): 101-203 is on both Nova South's tab
     and SBM's, two units in two Rent Manager locations. One already on the board from an inspection or
     by hand (no tab) counts for its name in any tab. */
  const keyOf = (label: string, loc: string | null) => `${label.toUpperCase()}|${loc ?? ''}`;
  const haveLabel = new Set((plans ?? []).map((p: any) => keyOf(String(p.unit_label), p.loc ?? null)));
  const has = (label: string, loc: string) => haveLabel.has(keyOf(label, loc)) || haveLabel.has(keyOf(label, null));
  const crewId = new Map<string, string>((crews ?? []).map((c: any) => [String(c.name).toLowerCase(), c.id]));
  const out: SheetResult = { added: 0, onBoard: 0, notOnBoard: [], skipped: 0 };
  for (const row of SHEET as SheetRow[]) {
    const p = sheetPlan(row);
    if (!p) continue;
    const card = matchCard(p.unit_label, live) as any;
    if ((card && haveCard.has(Number(card.card_id))) || has(p.unit_label, p.loc)) { out.skipped++; continue; }
    // A unit with no vacant card on AppWork's board comes in all the same (owner, Nov 18 2026), noted as not on it.
    const { error } = await db.from('compliance_make_readies').insert({
      card_id: card ? Number(card.card_id) : null, aw_property_id: card ? Number(card.aw_property_id) : null,
      unit_label: card?.unit_number ?? p.unit_label, loc: p.loc, bedrooms: p.bedrooms, leased: p.leased, priority: p.priority,
      plan_status: p.plan_status, crew_id: p.crew ? crewId.get(p.crew.toLowerCase()) ?? null : null, note: p.note,
      source: 'sheet', added_by: by,
    });
    if (error) { out.skipped++; continue; }
    out.added++;
    if (card) { out.onBoard++; haveCard.add(Number(card.card_id)); } else out.notOnBoard.push(`${p.unit_label} (${p.loc})`);
    haveLabel.add(keyOf(p.unit_label, p.loc));
  }
  await db.from('compliance_mr_state').update({ sheet_imported_at: new Date().toISOString(), sheet_result: out }).eq('id', true);
  return out;
}
