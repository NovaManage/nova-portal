'use server';

/**
 * Compliance › Make-ready board: what people change. The plan (crews, status, priority, notes) is
 * the portal's own and is written with the person's own session, so row level security and their
 * property limit apply. Items live in AppWork: adding one, its day, completing it, N/A and undo are
 * sent to AppWork's board as the portal's AppWork user (lib/appwork-board.ts), after the same checks,
 * then the card is read back so the portal shows what AppWork now holds. Every such change is logged
 * in compliance_mr_writes, whether it worked or not.
 */
import { revalidatePath } from 'next/cache';
import type { Result } from '@/lib/actions';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { signedIn } from '@/lib/compliance-data';
import { todayNY } from '@/lib/dates';
import { addItem, assignInspection, boardCard, boardInspection, boardSession, boardWritesOn, changeItem, BoardError, type Board, type ItemAction, type PersonKind } from '@/lib/appwork-board';
import { categoryOf, itemState, mondayOf, occupied, parseCard } from '@/lib/compliance-make-ready-core';
import { checkBoard, importSheet, readBoard } from '@/lib/compliance-make-ready-run';

/* The board has its own permission (owner, Nov 18 2026): View to see it, Edit to change the plan,
   crews and units set aside, and the action "Change tasks in AppWork" for anything written to AppWork. */
// The board is the page's one part (pages and parts, Nov 2026): it owns the board's tables.
const VIEW: Array<[string, Need]> = [['compliance.make_ready.board', 'view']];
const EDIT: Array<[string, Need]> = [['compliance.make_ready.board', 'edit']];
const TASKS: Array<[string, Need]> = [['compliance.make_ready.board', 'edit'], ['compliance.change_tasks', 'allow']];
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T12:00:00Z`));
const touch = () => revalidatePath('/compliance', 'layout');

async function who(checks: Array<[string, Need]>): Promise<{ ok: true; sb: any; id: string } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const id = await signedIn(sb);
  if (!id) return { ok: false, error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  return refused ? { ok: false, error: refused } : { ok: true, sb, id };
}

/* ------------------------------------------------------------ reading */

/** Read AppWork's board again now. A read only, so seeing the board is enough (the page asks every 20 seconds anyway). */
export async function refreshBoard(): Promise<Result> {
  const me = await who(VIEW);
  if ('error' in me) return { ok: false, error: me.error };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const r = await readBoard(db);
  touch();
  if (r.ok === false) return { ok: false, error: r.error };
  return { ok: true, message: `Read AppWork’s board again${r.added ? ` · ${r.added} unit${r.added === 1 ? '' : 's'} inspected and added` : ''}` };
}

/**
 * An open board page asks every 20 seconds whether AppWork's board changed (and on opening). Anyone who
 * can see the board may cause it: it only reads, and AppWork is asked at most every 15 seconds
 * however many pages are open. `changed` tells the page to show the new read.
 */
export async function boardPulse(): Promise<{ ok: true; changed: boolean } | { ok: false; error: string }> {
  const me = await who(VIEW);
  if ('error' in me) return { ok: false, error: me.error };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const r = await checkBoard(db);
  if (r.result && r.result.ok === false) return { ok: false, error: r.result.error };
  return { ok: true, changed: r.read };
}

/* ------------------------------------------------------------ the plan (portal only) */

export async function savePlan(input: { id: number; bedrooms: number | null; leased: boolean; priority: number | null;
  plan_status: string; crew_id: string | null; note: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!['not_started', 'in_process', 'on_hold', 'done'].includes(input.plan_status)) return { ok: false, error: 'That status is not one the board knows.' };
  const note = (input.note ?? '').trim();
  if (note.length > 1000) return { ok: false, error: 'The note is longer than 1,000 characters.' };
  const n = (v: number | null, lo: number, hi: number) => (v == null || !Number.isFinite(v) ? null : Math.min(hi, Math.max(lo, Math.round(v))));
  const { data, error } = await me.sb.from('compliance_make_readies').update({
    bedrooms: n(input.bedrooms, 0, 9), leased: !!input.leased, priority: n(input.priority, 1, 999), plan_status: input.plan_status,
    crew_id: input.crew_id || null, note: note || null, updated_at: new Date().toISOString(), updated_by: me.id,
  }).eq('id', input.id).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That unit is not on the board, or not one of your properties.' };
  touch();
  return { ok: true, message: 'Saved' };
}

/** Put a unit from AppWork's board on the portal's board by hand (before its inspection is done, or one the sheet missed). */
export async function addUnit(input: { card_id: number }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const { data: card } = await me.sb.from('compliance_mr_cards').select('card_id, aw_property_id, unit_number, board_status, occupancy').eq('card_id', input.card_id).maybeSingle();
  if (!card) return { ok: false, error: 'That unit is not on AppWork’s board, or not one of your properties.' };
  if (occupied(card)) return { ok: false, error: `${card.unit_number} is lived in (on notice or let), so it isn’t one to turn.` };
  const { error } = await me.sb.from('compliance_make_readies').insert({
    card_id: card.card_id, aw_property_id: card.aw_property_id, unit_label: card.unit_number ?? `Card ${card.card_id}`, source: 'added', added_by: me.id,
  });
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? 'That unit is already on the board.' : error.message };
  touch();
  return { ok: true, message: `${card.unit_number} added to the board` };
}

/**
 * Set a unit aside: too much work to start now, done later when there is less work (owner, Nov 18
 * 2026). It leaves the working list, the flags, Today and the week plan until the day given, or until
 * someone brings it back. Nothing is sent to AppWork.
 */
export async function setUnitAside(input: { id: number; until: string | null; note: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const today = todayNY();
  if (input.until != null && (!isDay(input.until) || input.until <= today)) return { ok: false, error: 'Pick a day after today, or leave it empty to keep it aside until someone brings it back.' };
  const note = (input.note ?? '').trim();
  if (note.length > 500) return { ok: false, error: 'The reason is longer than 500 characters.' };
  const { data, error } = await me.sb.from('compliance_make_readies').update({
    set_aside_at: new Date().toISOString(), set_aside_until: input.until, set_aside_note: note || null,
  }).eq('id', input.id).select('unit_label');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That unit is not on the board, or not one of your properties.' };
  touch();
  return { ok: true, message: `${data[0].unit_label} set aside${input.until ? ` until ${input.until}` : ''}` };
}

/** Bring a unit set aside back onto the working list now. */
export async function bringUnitBack(input: { id: number }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const { data, error } = await me.sb.from('compliance_make_readies').update({ set_aside_at: null, set_aside_until: null, set_aside_note: null })
    .eq('id', input.id).select('unit_label');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That unit is not on the board, or not one of your properties.' };
  touch();
  return { ok: true, message: `${data[0].unit_label} is back on the list` };
}

/**
 * Save a week's plan (owner, Dec 3 2026): the units picked for it (`ids`), and the units carried into it
 * from last week that were taken off it (`off`: kept with left_off, so they stay off that week and are
 * not carried on). A week is named by its Monday; this week or a later one. Rows are written with the
 * person's own session (their property limit applies); a delete row level security refuses returns no
 * error, so what is left is checked.
 */
export async function saveWeek(input: { week_of: string; ids: number[]; off?: number[] }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isDay(input.week_of) || new Date(`${input.week_of}T12:00:00Z`).getUTCDay() !== 1) return { ok: false, error: 'A week is planned from its Monday.' };
  if (input.week_of < mondayOf(todayNY())) return { ok: false, error: 'A week that is over can’t be planned again.' };
  const clean = (xs: number[] | undefined) => [...new Set((xs ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  const ids = clean(input.ids);
  const off = clean(input.off).filter((x) => !ids.includes(x));
  if (ids.length + off.length > 1000) return { ok: false, error: 'That is more units than the board holds.' };
  const want = [...ids.map((x) => ({ week_of: input.week_of, make_ready_id: x, left_off: false })),
    ...off.map((x) => ({ week_of: input.week_of, make_ready_id: x, left_off: true }))];
  const { data: had, error: e1 } = await me.sb.from('compliance_mr_week_units').select('make_ready_id, left_off').eq('week_of', input.week_of);
  if (e1) return { ok: false, error: e1.message };
  const before = new Map<number, boolean>((had ?? []).map((r: any) => [Number(r.make_ready_id), r.left_off === true]));
  // Only rows that change, so the change log says what was changed.
  const put = want.filter((r) => before.get(r.make_ready_id) !== r.left_off);
  const keep = new Set(want.map((r) => r.make_ready_id));
  const drop = [...before.keys()].filter((x) => !keep.has(x));
  if (put.length) {
    // Only units on the board this person can see.
    const pick = put.map((r) => r.make_ready_id);
    const { data: seen, error: e2 } = await me.sb.from('compliance_make_readies').select('id').in('id', pick);
    if (e2) return { ok: false, error: e2.message };
    if ((seen ?? []).length !== pick.length) return { ok: false, error: 'A unit picked is no longer on the board, or not one of your properties. Nothing was changed.' };
    const { error } = await me.sb.from('compliance_mr_week_units').upsert(put, { onConflict: 'week_of,make_ready_id' });
    if (error) return { ok: false, error: error.message };
  }
  if (drop.length) {
    const { error } = await me.sb.from('compliance_mr_week_units').delete().eq('week_of', input.week_of).in('make_ready_id', drop);
    if (error) return { ok: false, error: error.message };
    const { count } = await me.sb.from('compliance_mr_week_units').select('make_ready_id', { count: 'exact', head: true })
      .eq('week_of', input.week_of).in('make_ready_id', drop);
    if (count) return { ok: false, error: `${count} unit${count === 1 ? '' : 's'} could not be taken off the week (you may not change the plan).` };
  }
  touch();
  const n = ids.length;
  return { ok: true, message: `The week of ${input.week_of} is planned: ${n} unit${n === 1 ? '' : 's'} picked${off.length ? `, ${off.length} from last week left off` : ''}` };
}

/**
 * Put one unit on a week's plan, or take it off, from the unit itself. Taking it off is kept as a row
 * with left_off rather than deleted, so a unit carried over from last week comes off too.
 */
export async function setUnitWeek(input: { id: number; week_of: string; on: boolean }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isDay(input.week_of) || new Date(`${input.week_of}T12:00:00Z`).getUTCDay() !== 1 || input.week_of < mondayOf(todayNY())) return { ok: false, error: 'Pick this week or a later one.' };
  const { data: u } = await me.sb.from('compliance_make_readies').select('id, unit_label').eq('id', input.id).maybeSingle();
  if (!u) return { ok: false, error: 'That unit is not on the board, or not one of your properties.' };
  const { error } = await me.sb.from('compliance_mr_week_units')
    .upsert({ week_of: input.week_of, make_ready_id: input.id, left_off: !input.on }, { onConflict: 'week_of,make_ready_id' });
  if (error) return { ok: false, error: error.message };
  const { data: now } = await me.sb.from('compliance_mr_week_units').select('left_off').eq('week_of', input.week_of).eq('make_ready_id', input.id).maybeSingle();
  if (!now || now.left_off === input.on) return { ok: false, error: 'The week’s plan could not be changed (you may not change the plan).' };
  touch();
  return { ok: true, message: input.on ? `${u.unit_label} is on the week’s plan` : `${u.unit_label} taken off the week’s plan` };
}

/** Bring the operations lead's sheet onto the board, once. */
export async function importVacantsSheet(): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const { data: st } = await db.from('compliance_mr_state').select('sheet_imported_at, read_ok').eq('id', true).maybeSingle();
  if (st?.sheet_imported_at) return { ok: false, error: 'The sheet was already brought in.' };
  if (!st?.read_ok) return { ok: false, error: 'Read AppWork’s board first, so the sheet’s units can be matched to their cards.' };
  const r = await importSheet(db, me.id);
  touch();
  return { ok: true, message: `${r.added} units brought in from the sheet; ${r.notOnBoard.length} left out because AppWork’s board has no vacant card for them` };
}

export async function addCrew(input: { name: string }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const name = input.name.trim();
  if (!name || name.length > 60) return { ok: false, error: 'Give the crew a name of up to 60 characters.' };
  const { error } = await me.sb.from('compliance_mr_crews').insert({ name, sort: 100 });
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? 'There is already a crew by that name.' : error.message };
  touch();
  return { ok: true, message: `${name} added` };
}

export async function setCrewActive(input: { id: string; active: boolean }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const { data, error } = await me.sb.from('compliance_mr_crews').update({ active: input.active }).eq('id', input.id).select('name');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That crew was not found.' };
  touch();
  return { ok: true, message: input.active ? `${data[0].name} is back on the list` : `${data[0].name} taken off the list` };
}

/* ------------------------------------------------------------ items (sent to AppWork) */

type Ctx = { me: { sb: any; id: string }; db: any; card: any; board: Board; categories: Array<{ id: number; name: string }> };

/** The checks every AppWork change makes: Edit on the board and Change tasks in AppWork, writes switched on, and the unit is one this person can see. */
async function forCard(cardId: number): Promise<(Ctx & { ok: true }) | { ok: false; error: string }> {
  const me = await who(TASKS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!boardWritesOn()) return { ok: false, error: 'Changes to AppWork are switched off on this deploy (APPWORK_ENABLE_WRITES).' };
  const { data: card } = await me.sb.from('compliance_mr_cards').select('card_id, aw_property_id, unit_number').eq('card_id', cardId).maybeSingle();
  if (!card) return { ok: false, error: 'That unit is not on AppWork’s board, or not one of your properties.' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  try {
    const board = await boardSession(db);
    const { data: st } = await db.from('compliance_mr_state').select('categories').eq('id', true).maybeSingle();
    return { ok: true, me, db, card, board, categories: Array.isArray(st?.categories) ? st.categories : [] };
  } catch (e: any) { return { ok: false, error: e instanceof BoardError ? e.message : String(e?.message ?? e) }; }
}

/** Read one card back from AppWork and keep it, so the page shows what AppWork now holds. */
async function readCardBack(c: Ctx): Promise<any | null> {
  const raw = await boardCard(c.board, Number(c.card.aw_property_id), String(c.card.unit_number ?? ''), Number(c.card.card_id));
  if (!raw) return null;
  const now = new Date().toISOString();
  // Which list the card is under (vacant, notice, archived) is the full read's to say; one card read back keeps it.
  const { data: kept } = await c.db.from('compliance_mr_cards').select('board_status').eq('card_id', Number(raw.id)).maybeSingle();
  const p = parseCard(raw, kept?.board_status ?? 'vacant');
  await c.db.from('compliance_mr_cards').upsert({ ...p.card, seen_at: now }, { onConflict: 'card_id' });
  if (p.items.length) {
    await c.db.from('compliance_mr_items').upsert(p.items.map((i) => ({ ...i, category_id: categoryOf(i, c.categories), seen_at: now })), { onConflict: 'item_id' });
  }
  await c.db.from('compliance_mr_items').delete().eq('card_id', p.card.card_id).lt('seen_at', now);
  return raw;
}

async function log(c: Ctx, x: { item_id?: number | null; action: string; detail: any; ok: boolean; error?: string | null }) {
  await c.db.from('compliance_mr_writes').insert({ by: c.me.id, card_id: c.card.card_id, aw_property_id: c.card.aw_property_id,
    item_id: x.item_id ?? null, action: x.action, detail: x.detail, ok: x.ok, error: x.error ?? null });
}

const failed = (e: any) => (e instanceof BoardError ? e.message : `AppWork did not take it: ${String(e?.message ?? e).slice(0, 200)}`);

/** Whoever a task goes to must be on AppWork's own assign list, as last read; their name, or why not. */
async function assignee(c: Ctx, to: { kind: PersonKind; id: number }): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const { data: st } = await c.db.from('compliance_mr_state').select('people').eq('id', true).maybeSingle();
  const hit = (Array.isArray(st?.people) ? st.people : []).find((x: any) => x.kind === to.kind && Number(x.id) === Number(to.id));
  return hit ? { ok: true, name: hit.name } : { ok: false, error: 'That person is not on AppWork’s list to assign to. Read the board again and pick from the list.' };
}

/**
 * Add an item to the unit's card in AppWork, with its day, its first comment and who has it if given
 * (owner, Nov 30 2026: assign it while adding it). AppWork's add takes no assignee the board has been
 * seen to send, so the new item is assigned straight after, by the same call as "Assign to someone else".
 */
export async function addItemToAppWork(input: { card_id: number; category_id: number; day: string | null; comment: string | null;
  to?: { kind: PersonKind; id: number } | null }): Promise<Result> {
  const c = await forCard(input.card_id);
  if ('error' in c) return { ok: false, error: c.error };
  const cat = c.categories.find((k) => k.id === Number(input.category_id));
  if (!cat) return { ok: false, error: 'Pick what kind of work it is.' };
  if (input.day != null && !isDay(input.day)) return { ok: false, error: 'That day is not a date.' };
  const comment = (input.comment ?? '').trim();
  if (comment.length > 1000) return { ok: false, error: 'The comment is longer than 1,000 characters.' };
  let toName: string | null = null;
  if (input.to) {
    if (!['tech', 'vendor', 'admin'].includes(input.to.kind) || !Number.isFinite(Number(input.to.id))) return { ok: false, error: 'Pick who has it from the list.' };
    const a = await assignee(c, input.to);
    if ('error' in a) return { ok: false, error: a.error };
    toName = a.name;
  }
  const detail = { category: cat.name, day: input.day, comment: comment || null, to: toName ?? undefined };
  try {
    const before = await boardCard(c.board, Number(c.card.aw_property_id), String(c.card.unit_number ?? ''), Number(c.card.card_id));
    const had = new Set<number>((before?.items ?? []).map((i: any) => Number(i.id)));
    await addItem(c.board, { cardId: Number(c.card.card_id), categoryId: cat.id, name: cat.name, scheduled: input.day });
    const after = await readCardBack(c);
    const made = (after?.items ?? []).filter((i: any) => !had.has(Number(i.id)) && String(i.name).trim() === cat.name);
    const item = made.length === 1 ? made[0] : null;
    await log(c, { item_id: item ? Number(item.id) : null, action: 'create', detail, ok: true });
    if (!item) {
      touch();
      return { ok: true, message: `${cat.name} added in AppWork; read the board again to see it${toName ? `, then assign it to ${toName}` : ''}` };
    }
    let fresh = item;
    if (comment) {
      await changeItem(c.board, fresh, { cardId: Number(c.card.card_id), categoryId: cat.id, action: 'comment', comment });
      await log(c, { item_id: Number(item.id), action: 'comment', detail: { comment }, ok: true });
      const back = await readCardBack(c);
      fresh = (back?.items ?? []).find((i: any) => Number(i.id) === Number(item.id)) ?? fresh;
    }
    if (input.to && toName) {
      // The task is in AppWork by now: if the assign fails, say so plainly and leave the task as it is.
      try {
        await changeItem(c.board, fresh, { cardId: Number(c.card.card_id), categoryId: cat.id, action: 'assign', to: input.to });
        await log(c, { item_id: Number(item.id), action: 'assign', detail: { item: cat.name, to: toName }, ok: true });
        await readCardBack(c);
      } catch (e: any) {
        await log(c, { item_id: Number(item.id), action: 'assign', detail: { item: cat.name, to: toName }, ok: false, error: failed(e) });
        touch();
        return { ok: false, error: `${cat.name} was added to ${c.card.unit_number} in AppWork, but not assigned to ${toName}: ${failed(e)} Assign it from its ⋯ menu.` };
      }
    }
    touch();
    return { ok: true, message: `${cat.name} added to ${c.card.unit_number} in AppWork${toName ? `, assigned to ${toName}` : ''}` };
  } catch (e: any) {
    await log(c, { action: 'create', detail, ok: false, error: failed(e) });
    return { ok: false, error: failed(e) };
  }
}

const DONE_WORDS: Record<string, string> = { complete: 'marked complete', mark_na: 'marked N/A', revert: 'opened again', change_item: 'moved', comment: 'commented on', assign: 'assigned' };

/**
 * Change one item in AppWork: its day (`change_item`), complete, N/A, undo either (`revert`), or a
 * comment. The item is read fresh from AppWork first and sent back with the change, as the board does,
 * so nothing someone changed in AppWork a moment ago is overwritten with an old copy.
 */
export async function changeItemInAppWork(input: { item_id: number; action: ItemAction; day?: string | null; comment?: string | null;
  to?: { kind: PersonKind; id: number } | null }): Promise<Result> {
  if (!['change_item', 'complete', 'mark_na', 'revert', 'comment', 'assign'].includes(input.action)) return { ok: false, error: 'Not a change the board knows.' };
  const sb = await supabaseServer();
  const { data: mine } = await sb.from('compliance_mr_items').select('item_id, card_id, name, category_id').eq('item_id', input.item_id).maybeSingle();
  if (!mine) return { ok: false, error: 'That item is not on the board, or not at one of your properties.' };
  const c = await forCard(Number(mine.card_id));
  if ('error' in c) return { ok: false, error: c.error };
  if (input.action === 'change_item' && input.day != null && !isDay(input.day)) return { ok: false, error: 'That day is not a date.' };
  const comment = (input.comment ?? '').trim();
  if (input.action === 'comment' && (!comment || comment.length > 1000)) return { ok: false, error: 'Write a comment of up to 1,000 characters.' };
  // Whoever it is assigned to must be on AppWork's own assign list, as last read.
  let toName: string | null = null;
  if (input.action === 'assign' && input.to) {
    const a = await assignee(c, input.to);
    if ('error' in a) return { ok: false, error: a.error };
    toName = a.name;
  }
  const detail = { item: mine.name, day: input.day ?? null, comment: comment || null, to: input.action === 'assign' ? toName ?? 'nobody' : undefined };
  try {
    const raw = await boardCard(c.board, Number(c.card.aw_property_id), String(c.card.unit_number ?? ''), Number(c.card.card_id));
    const item = (raw?.items ?? []).find((i: any) => Number(i.id) === Number(mine.item_id));
    if (!item) { await readCardBack(c); touch(); return { ok: false, error: `${mine.name} is no longer on the card in AppWork.` }; }
    const state = itemState(item.status, item.completed);
    if (input.action === 'complete' && state === 'done') { await readCardBack(c); touch(); return { ok: true, message: `${mine.name} was already complete in AppWork` }; }
    if (input.action === 'mark_na' && state === 'na') { await readCardBack(c); touch(); return { ok: true, message: `${mine.name} was already N/A in AppWork` }; }
    if (input.action === 'revert' && state === 'open') { await readCardBack(c); touch(); return { ok: true, message: `${mine.name} is already open in AppWork` }; }
    await changeItem(c.board, item, { cardId: Number(c.card.card_id), categoryId: mine.category_id ?? categoryOf({ category_id: null, name: mine.name }, c.categories),
      action: input.action, scheduled: input.day ?? null, comment, to: input.to ?? null });
    await log(c, { item_id: Number(mine.item_id), action: input.action, detail, ok: true });
    await readCardBack(c);
    touch();
    const how = input.action === 'change_item' ? (input.day ? ' to the new day' : ': no day') : input.action === 'assign' ? (toName ? ` to ${toName}` : ': nobody has it now') : '';
    return { ok: true, message: `${mine.name} ${DONE_WORDS[input.action]}${how} in AppWork` };
  } catch (e: any) {
    await log(c, { item_id: Number(mine.item_id), action: input.action, detail, ok: false, error: failed(e) });
    return { ok: false, error: failed(e) };
  }
}

/**
 * Assign a unit's move-out inspection in AppWork (owner, Dec 10 2026: "I shouldn't have to go to
 * AppWork to assign them"), to a technician or an office user on AppWork's own assign list. Only the
 * inspection on the unit's card, only while it is open, and only for that same unit at that same
 * property as AppWork has it now. AppWork answers {} to an assign, so the inspection is read back and
 * the change counts only if AppWork now has that person on it. Logged in compliance_mr_writes.
 */
export async function assignInspectionInAppWork(input: { card_id: number; to: { kind: 'tech' | 'admin'; id: number } }): Promise<Result> {
  if (!input?.to || !['tech', 'admin'].includes(input.to.kind) || !Number.isFinite(Number(input.to.id))) return { ok: false, error: 'Pick who does the inspection from the list.' };
  const c = await forCard(Number(input.card_id));
  if ('error' in c) return { ok: false, error: c.error };
  const { data: card } = await c.me.sb.from('compliance_mr_cards').select('inspection_id, unit_number, aw_property_id').eq('card_id', c.card.card_id).maybeSingle();
  const inspectionId = card?.inspection_id != null ? Number(card.inspection_id) : null;
  if (!inspectionId) return { ok: false, error: `AppWork has no move-out inspection on ${c.card.unit_number}’s card yet. It is made in AppWork; once the board reads it, it can be assigned here.` };
  const a = await assignee(c, input.to);
  if ('error' in a) return { ok: false, error: a.error };
  const detail = { inspection: inspectionId, to: a.name, as: input.to.kind === 'admin' ? 'office' : 'technician' };
  try {
    const before = await boardInspection(c.board, inspectionId);
    if (!before) return { ok: false, error: 'AppWork no longer has that inspection. Read the board again.' };
    // The same unit at the same property, as AppWork has it now: never another unit's inspection.
    if (before.propertyId !== Number(card.aw_property_id) || String(before.unit ?? '').trim().toUpperCase() !== String(card.unit_number ?? '').trim().toUpperCase()) {
      return { ok: false, error: 'The inspection on this card is for another unit in AppWork now. Read the board again.' };
    }
    if (!/open|progress|sched|pending/i.test(before.status ?? '')) return { ok: false, error: `That inspection is ${before.status ?? 'closed'} in AppWork, so it can’t be assigned.` };
    await assignInspection(c.board, inspectionId, input.to);
    const after = await boardInspection(c.board, inspectionId);
    const has = input.to.kind === 'admin' ? after?.admin : after?.tech;
    if (!has || has.id !== Number(input.to.id)) {
      const error = 'AppWork answered but does not show the inspection assigned. Check it in AppWork.';
      await log(c, { action: 'assign_inspection', detail, ok: false, error });
      return { ok: false, error };
    }
    await log(c, { action: 'assign_inspection', detail, ok: true });
    touch();
    return { ok: true, message: `${c.card.unit_number}’s move-out inspection assigned to ${a.name} in AppWork` };
  } catch (e: any) {
    await log(c, { action: 'assign_inspection', detail, ok: false, error: failed(e) });
    return { ok: false, error: failed(e) };
  }
}
