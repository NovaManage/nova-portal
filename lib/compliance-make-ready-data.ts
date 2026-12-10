/**
 * What the Make-ready board shows, read with the signed-in person's own client: row level security
 * and their property limit decide what they see.
 */
import {
  addDays, counts, expectedMoveIn, flagsFor, isGone, isReady, isSetAside, itemState, mondayOf, movedInDay, occupied, unitScope, weekUnits,
  type Flag, type ItemState, type MrCard, type MrItem, type Plan, type ScopeGroup, type ScopeProperty, type UnitCounts, type UnitScope, type WeekPick,
} from '@/lib/compliance-make-ready-core';

type Db = any;

export type Crew = { id: string; name: string; active: boolean; sort: number };
export type BoardItem = MrItem & { state: ItemState };
export type BoardUnit = {
  plan: Plan; card: MrCard | null; items: BoardItem[]; counts: UnitCounts; flags: Flag[]; ready: boolean;
  movedInOn: string | null; nextDay: string | null;
  /** The move-in AppWork expects for a unit still vacant (a date on its card is not a move-in until AppWork has it lived in). */
  expectedMoveIn: string | null;
  /** Being turned this week (owner, Dec 3 2026): picked for it, or carried over from last week not finished. */
  thisWeek: boolean;
  /** On this week because last week's work on it is not finished, not picked for it. */
  fromLastWeek: boolean;
  /** No longer needs turning: ready, lived in, or set aside. A week's unit that is finished is not carried on. */
  finished: boolean;
  /** The open items' names, and the done ones', for reading a unit at a glance in the list. */
  openNames: string[]; doneNames: string[];
  /** The unit type as Rent Manager has it (from Compliance's move-outs). */
  unitType: string | null;
  /** Lived in now and not one followed to the move-in (it came from the sheet or by hand): off the working list. */
  gone: boolean;
  /** Set aside for later: off the working list, the flags, Today and the week plan until its day. */
  setAside: boolean;
  /** Vacant and on the board, its move-out inspection not done yet (owner, Dec 10 2026: every vacant unit is on the board, those still waiting for their inspection marked so). */
  waitingInspection: boolean;
  /** Who has the unit's move-out inspection in AppWork, for a unit waiting for it: the last assign sent from the portal, else Compliance's copy of the inspection. */
  inspectionAssignee: string | null;
  /** Its portal property (a part as its parent) and the portfolios and groups that hold it, for the filters. */
  scope: UnitScope;
};
export type BoardWrite = { at: string; card_id: number | null; item_id: number | null; action: string; detail: any; ok: boolean; error: string | null };
export type BoardState = {
  read_at: string | null; read_ok: boolean | null; error: string | null; cards: number | null; items: number | null;
  categories: Array<{ id: number; name: string }>; sheet_imported_at: string | null; sheet_result: any;
  /** Who a task can be assigned to in AppWork. */
  people: Array<{ kind: 'tech' | 'vendor' | 'admin'; id: number; name: string; role: string | null }>;
};
export type Board = {
  units: BoardUnit[]; crews: Crew[]; state: BoardState; writes: BoardWrite[];
  /** Cards on AppWork's board not on the portal's, for adding one by hand. */
  others: Array<Pick<MrCard, 'card_id' | 'unit_number' | 'property_name' | 'move_out_date'>>;
  /** The weeks planned: which units were picked for which week (its Monday), and those taken off a week they were carried into. */
  picks: WeekPick[];
  /** This week's Monday, and whether anyone has planned it yet. */
  week: { monday: string; planned: boolean };
  /** The choices for the filters: only properties, portfolios and groups some unit on the board is in. */
  filters: { properties: Array<{ id: string; name: string }>; portfolios: Array<{ id: string; name: string }>; groups: Array<{ id: string; name: string }> };
};

/** Every row of a query, a thousand at a time (the database's limit per request). */
async function all(make: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

const inChunks = async (ids: number[], make: (part: number[], from: number, to: number) => any) => {
  const out: any[] = [];
  for (let k = 0; k < ids.length; k += 300) {
    const part = ids.slice(k, k + 300);
    out.push(...await all((f, t) => make(part, f, t)));
  }
  return out;
};

export async function loadBoard(sb: Db, today: string, nowMs: number): Promise<Board> {
  const [plans, crews, stRow, boardCards, propRows, groupRows, pickRows] = await Promise.all([
    all((f, t) => sb.from('compliance_make_readies').select('*').order('id').range(f, t)),
    all((f, t) => sb.from('compliance_mr_crews').select('id, name, active, sort').order('sort').order('name').range(f, t)),
    sb.from('compliance_mr_state').select('read_at, read_ok, error, cards, items, categories, sheet_imported_at, sheet_result, people').eq('id', true).maybeSingle(),
    all((f, t) => sb.from('compliance_mr_cards').select('*').in('board_status', ['vacant', 'notice', 'archived']).order('card_id').range(f, t)),
    // The portal's own property list and its groups (portfolios and the rest), for the filters.
    all((f, t) => sb.from('properties').select('id, name, parent_property_id').order('id').range(f, t)),
    all((f, t) => sb.from('property_groups').select('id, name, kind, active, property_group_members(property_id)').order('id').range(f, t)),
    // The weeks planned, from four weeks back (the board's week plan pages back and forward a week at a time).
    // A unit carried from week to week stays on until finished, so the weeks are read from eight weeks back.
    all((f, t) => sb.from('compliance_mr_week_units').select('week_of, make_ready_id, left_off').gte('week_of', mondayOf(addDays(today, -56)))
      .order('week_of').order('make_ready_id').range(f, t))
      // Before scripts/sql/2026-12-23-…-week-carry.sql is in place: the weeks without anything taken off.
      .catch(() => all((f, t) => sb.from('compliance_mr_week_units').select('week_of, make_ready_id').gte('week_of', mondayOf(addDays(today, -56)))
        .order('week_of').order('make_ready_id').range(f, t)))
      // A board read before the weeks' table is in place (scripts/sql/2026-12-22-…-week-units.sql) shows no week planned.
      .catch(() => [] as any[]),
  ]);
  const props = new Map<string, ScopeProperty>(propRows.map((p: any) => [p.id, { id: p.id, name: p.name, parent_property_id: p.parent_property_id ?? null }]));
  const groups: ScopeGroup[] = groupRows.filter((g: any) => g.active !== false).map((g: any) => ({ id: g.id, name: g.name, kind: g.kind ?? null,
    members: (g.property_group_members ?? []).map((m: any) => m.property_id).filter(Boolean) }));
  const cardById = new Map<number, MrCard>(boardCards.map((c: any) => [Number(c.card_id), c]));
  const cardIds = plans.map((p: any) => Number(p.card_id)).filter((x: number) => Number.isFinite(x) && x > 0);
  // A unit whose card has left the board (let long ago) still shows the card as last read.
  const missing = cardIds.filter((id: number) => !cardById.has(id));
  if (missing.length) for (const c of await inChunks(missing, (p, f, t) => sb.from('compliance_mr_cards').select('*').in('card_id', p).range(f, t))) cardById.set(Number(c.card_id), c);

  const [items, writes] = await Promise.all([
    inChunks(cardIds, (p, f, t) => sb.from('compliance_mr_items').select('*').in('card_id', p).order('item_id').range(f, t)),
    sb.from('compliance_mr_writes').select('at, card_id, item_id, action, detail, ok, error').order('at', { ascending: false }).limit(300),
  ]);

  // The move-in that ends a turn: Rent Manager's (a new tenant in the unit after the move-out, from
  // Compliance's move-outs, by the move-out inspection), else AppWork's own move-in date on the card.
  // The move-in that ends a turn: Rent Manager's (a new tenant after the move-out, from Compliance's
  // move-outs, by the move-out inspection), else AppWork's own move-in date on the card. The move-outs are
  // read with the person's own session: someone with the board but not Move-out inspections gets AppWork's.
  const letOn = new Map<number, string>();
  const inspIds = new Set(plans.map((p: any) => cardById.get(Number(p.card_id))?.inspection_id).filter((x: any) => x != null));
  if (inspIds.size) {
    const rows = await all((f, t) => sb.from('compliance_move_outs').select('inspection, inspection_id, reoccupied_on').not('reoccupied_on', 'is', null)
      .gte('move_out', new Date(nowMs - 400 * 86_400_000).toISOString().slice(0, 10)).range(f, t));
    for (const r of rows) {
      const id = Number(r.inspection_id ?? r.inspection?.id);
      if (inspIds.has(id) && r.reoccupied_on) letOn.set(id, String(r.reoccupied_on).slice(0, 10));
    }
  }

  // Who has each open move-out inspection: Compliance's copy of AppWork's inspections, read with the person's own session.
  const inspWho = new Map<number, string>();
  const openInsp = [...inspIds].map(Number).filter((id) => Number.isFinite(id));
  if (openInsp.length) {
    try {
      for (const r of await inChunks(openInsp, (p, f, t) => sb.from('compliance_inspections').select('inspection_id, assigned_to').in('inspection_id', p).range(f, t))) {
        if (r.assigned_to) inspWho.set(Number(r.inspection_id), String(r.assigned_to));
      }
    } catch { /* someone with the board but not the move-outs sees no assignee */ }
  }
  const byCard = new Map<number, MrItem[]>();
  for (const i of items) { const l = byCard.get(Number(i.card_id)) ?? []; l.push({ ...i, comments: Array.isArray(i.comments) ? i.comments : [] }); byCard.set(Number(i.card_id), l); }

  const units: BoardUnit[] = plans.map((p: Plan) => {
    const card = p.card_id ? cardById.get(Number(p.card_id)) ?? null : null;
    const its: BoardItem[] = (p.card_id ? byCard.get(Number(p.card_id)) ?? [] : []).map((i) => ({ ...i, state: itemState(i.status, i.completed) }));
    const movedInOn = movedInDay(card?.inspection_id != null ? letOn.get(card.inspection_id) : null, card);
    const open = its.filter((i) => i.state === 'open');
    // From a move-out: AppWork's board had the unit vacant, or Rent Manager did with no card on that board yet.
    const fromMoveOut = p.source === 'inspection' || p.source === 'rent_manager';
    return {
      plan: p, card, items: its, counts: counts(its), ready: isReady(card, its), movedInOn, expectedMoveIn: movedInOn ? null : expectedMoveIn(card), thisWeek: false, fromLastWeek: false, finished: false,
      // A unit set aside raises nothing until it comes back.
      flags: isSetAside(p, today) ? [] : flagsFor({ onBoard: !!card, items: its, crew: p.crew_id, inspectionDoneAt: p.inspection_done_at, movedInOn, fromMoveOut }, today, nowMs),
      setAside: isSetAside(p, today),
      waitingInspection: fromMoveOut && !p.inspection_done_at,
      inspectionAssignee: card?.inspection_id != null ? inspWho.get(Number(card.inspection_id)) ?? null : null,
      unitType: card?.rm_unit_type ?? null,
      gone: isGone({ fromMoveOut, card, movedInOn, rmStatus: p.rm_status ?? null }, today),
      nextDay: open.map((i) => i.scheduled).filter(Boolean).sort()[0] ?? null,
      openNames: open.map((i) => i.name), doneNames: its.filter((i) => i.state === 'done').map((i) => i.name),
      scope: unitScope(card?.property_id ?? p.property_id ?? null, props, groups),
    };
  });
  // An assign sent from the portal since shows at once (the writes are newest first).
  const sent = new Map<number, string>();
  for (const w of (writes?.data ?? []) as any[]) if (w.ok && w.action === 'assign_inspection' && w.card_id != null && !sent.has(Number(w.card_id)) && w.detail?.to) sent.set(Number(w.card_id), String(w.detail.to));
  for (const u of units) if (u.card && sent.has(u.card.card_id)) u.inspectionAssignee = sent.get(u.card.card_id)!;
  // This week's units: those picked for it, and last week's not finished yet (carried over).
  const picks: WeekPick[] = pickRows.map((r: any) => ({ week_of: String(r.week_of).slice(0, 10), make_ready_id: Number(r.make_ready_id), left_off: r.left_off === true }));
  // Finished: ready in AppWork (and nobody moved in on open work), marked Done on its plan, lived in, or set aside.
  for (const u of units) u.finished = u.gone || u.setAside || u.plan.plan_status === 'done' || (u.ready && !u.flags.some((f) => f.key === 'moved_in'));
  const byId = new Map(units.map((u) => [u.plan.id, u]));
  const finished = (id: number) => byId.get(id)?.finished ?? true;
  const monday = mondayOf(today);
  const week = weekUnits(picks, monday, finished);
  for (const u of units) { u.thisWeek = week.ids.has(u.plan.id); u.fromLastWeek = week.carried.has(u.plan.id); }
  // Only what some unit is in, by name: a choice that would show nothing is left off.
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const usedProps = new Map<string, string>(), usedGroups = new Set<string>();
  for (const u of units) { if (u.scope.propertyId) usedProps.set(u.scope.propertyId, u.scope.propertyName ?? ''); for (const g of u.scope.groupIds) usedGroups.add(g); }
  const pick = (portfolio: boolean) => groups.filter((g) => usedGroups.has(g.id) && (g.kind === 'portfolio') === portfolio).map((g) => ({ id: g.id, name: g.name })).sort(byName);
  const onPortal = new Set(cardIds);
  const st = stRow?.data ?? null;
  return {
    units, crews, picks, week: { monday, planned: week.planned },
    state: { read_at: st?.read_at ?? null, read_ok: st?.read_ok ?? null, error: st?.error ?? null, cards: st?.cards ?? null, items: st?.items ?? null,
      categories: Array.isArray(st?.categories) ? st.categories : [], people: Array.isArray(st?.people) ? st.people : [], sheet_imported_at: st?.sheet_imported_at ?? null, sheet_result: st?.sheet_result ?? null },
    writes: (writes?.data ?? []) as BoardWrite[],
    others: boardCards.filter((c: any) => !occupied(c) && !onPortal.has(Number(c.card_id)))
      .map((c: any) => ({ card_id: Number(c.card_id), unit_number: c.unit_number, property_name: c.property_name, move_out_date: c.move_out_date }))
      .sort((a: any, b: any) => String(a.unit_number).localeCompare(String(b.unit_number), undefined, { numeric: true })),
    filters: { properties: [...usedProps].map(([id, name]) => ({ id, name })).sort(byName), portfolios: pick(true), groups: pick(false) },
  };
}

/** What needs someone on the board, for Compliance today: the units with a serious flag (moved in not finished, no items after 24 hours, behind). */
export function boardNeeds(units: BoardUnit[]) {
  const pick = (k: Flag['key']) => units.filter((u) => !u.gone && !u.setAside && u.flags.some((f) => f.key === k));
  return { movedIn: pick('moved_in'), noItems: pick('no_items'), late: pick('late') };
}
