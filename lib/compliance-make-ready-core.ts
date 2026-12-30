import { dtf } from '@/lib/dates';
import { nodeOf, type Foundation } from '@/lib/property-foundation';
/**
 * Compliance › Make-ready board: the rules, pure (tests: npm run test:make-ready).
 *
 * How Nova turns a unit (owner, Nov 18 2026): Rent Manager marks the unit vacant and AppWork puts it
 * on its make-ready board by itself. Once the move-out inspection is done, Ivan (sometimes with
 * The operations lead) decides the work and enters it as items on the unit's card in AppWork, within 24 hours. The operations lead
 * and Ivan give each item to a crew and plan the crews' week; then they keep everyone on track.
 * The portal's board starts a unit when its move-out inspection is done; crews live in the portal only.
 */

export type ItemState = 'open' | 'done' | 'na';
export type Comment = { at: string | null; by: string | null; text: string };

export type MrCard = {
  card_id: number; aw_property_id: number; property_name: string | null; unit_id: number | null; unit_number: string | null;
  floor_plan: string | null; board_status: string | null; move_out_date: string | null; move_in_date: string | null;
  completed_on: string | null; reno_type: string | null; aw_note: string | null; inspection_id: number | null;
  inspection_status: string | null; inserted_at: string | null;
  /** AppWork's occupancy for the unit ("vacant", or occupied / on notice). */
  occupancy: string | null;
  /** The unit in Rent Manager (its location, UnitID, name) and its type there, once looked up. */
  rm_location_id?: number | null; rm_unit_id?: number | null; rm_unit_name?: string | null; rm_unit_type?: string | null;
  /** Who is in the unit, as Rent Manager has it (rmOccupancy), once the board's read has asked. */
  rm_status?: RmStatus | null;
  /** The portal property its AppWork property is tied to on Administration › Properties, once the read has copied it. */
  property_id?: string | null;
};
export type MrItem = {
  item_id: number; card_id: number; aw_property_id: number; category_id: number | null; name: string; status: string | null;
  scheduled: string | null; completed: string | null; created_at_aw: string | null; created_by: string | null; comments: Comment[];
  /** Who the task is assigned to in AppWork: a technician, a vendor or an office user, by name, kind and id. */
  assignee: string | null; assignee_kind: 'tech' | 'vendor' | 'admin' | null; assignee_id: number | null;
  /** The task's Cost and description as typed in AppWork: the unit paints are paid from them (lib/appwork-paint). */
  cost?: number | null; description?: string | null;
  /** The task's photos, by AppWork's id (never its address, which expires): shown on the unit paints like the tubs'. */
  photos?: MrPhoto[];
};
export type MrPhoto = { uuid: string; type: string; at: string | null; by: string | null };
export type PlanStatus = 'not_started' | 'in_process' | 'on_hold' | 'done';
export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  not_started: 'Not started', in_process: 'In process', on_hold: 'On hold', done: 'Done',
};
export const PLAN_STATUSES = Object.keys(PLAN_STATUS_LABEL) as PlanStatus[];

/** The day in New York of an AppWork date: a bare day stays as it is; a moment is read in New York. */
export function nyDay(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
  return dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));
}

/**
 * An item's state from AppWork: "N/A" is not needed; any other status ("Admin Completed") is done;
 * and with no status, a completed date is done too. A task finished outside the admin board (by a
 * technician) comes back from AppWork with its completed date and no status: on Nov 30 2026, 232 of
 * them showed as open in the portal while AppWork had them done (owner: "marked completed in AppWork
 * are not showing as completed"). Nothing yet is open.
 */
export function itemState(status: string | null | undefined, completed?: string | null): ItemState {
  const s = String(status ?? '').trim();
  if (!s) return completed && String(completed).trim() ? 'done' : 'open';
  return /^n\s*\/?\s*a$/i.test(s) ? 'na' : 'done';
}
/** The state of an item as kept: its status and its completed date. */
export const stateOf = (i: Pick<MrItem, 'status'> & { completed?: string | null }) => itemState(i.status, i.completed ?? null);

const num = (v: any) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (v: any) => (v == null ? null : String(v).trim() || null);
/** A task's Cost as AppWork gives it, a number or money as text ("$1,100"); anything else is none. */
export function costOf(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : /^\d+(\.\d{1,2})?$/.test(String(v).replace(/[$,\s]/g, '')) ? Number(String(v).replace(/[$,\s]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/**
 * A task's Cost, whatever AppWork calls it. Its field name could not be checked when the unit paints
 * were built (no AppWork sign-in then), and AppWork sends an inspection's cost in cents
 * (total_cost_in_cents), so: a dollar field by its usual names, else a field in cents (any name
 * ending _cents, divided by 100), else any other field whose name says cost.
 */
export function costFromTask(it: any): number | null {
  if (!it || typeof it !== 'object') return null;
  for (const k of ['cost', 'total_cost', 'cost_amount', 'amount', 'price']) { const c = costOf(it[k]); if (c != null) return c; }
  const keys = Object.keys(it);
  for (const k of keys.filter((x) => /cents$/i.test(x) && /cost|amount|price/i.test(x))) {
    const n = num(it[k]);
    if (n != null && n > 0) return Math.round(n) / 100;
  }
  for (const k of keys.filter((x) => /cost/i.test(x) && !/cents$/i.test(x))) { const c = costOf(it[k]); if (c != null) return c; }
  return null;
}
/* Where AppWork may keep a file: on an event (as a work order's events do) or on the task itself. */
const FILE_KEYS = ['attachments', 'files', 'photos', 'images', 'pictures'];
const filesOf = (x: any): any[] => FILE_KEYS.flatMap((k) => (Array.isArray(x?.[k]) ? x[k] : []));
/**
 * A task's photos and files, by AppWork's id: those on its events (a comment with a picture, the
 * completion) and any on the task itself. The address AppWork gives is presigned and expires, so it
 * is never kept: the portal asks AppWork for a fresh one when the photo is opened.
 */
export function photosOfTask(it: any): MrPhoto[] {
  const out = new Map<string, MrPhoto>();
  const add = (a: any, at: unknown, by: unknown) => {
    const uuid = text(a?.uuid ?? a?.id ?? a?.file_uuid);
    if (!uuid || out.has(uuid)) return;
    out.set(uuid, { uuid, type: text(a?.content_type ?? a?.type ?? a?.mime_type) ?? '', at: text(at), by: text(by) });
  };
  for (const e of Array.isArray(it?.events) ? it.events : []) for (const a of filesOf(e)) add(a, e?.datetime, e?.created_by);
  for (const a of filesOf(it)) add(a, a?.inserted_at ?? a?.created_at ?? null, null);
  return [...out.values()].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
}
/** A fresh address for one of a task's photos, from the task as AppWork gives it now (the board or its public API). */
export function photoAddressIn(it: any, uuid: string): { url: string; type: string } | null {
  const all = [...(Array.isArray(it?.events) ? it.events.flatMap(filesOf) : []), ...filesOf(it)];
  const a = all.find((x) => String(x?.uuid ?? x?.id ?? x?.file_uuid) === uuid);
  const url = text(a?.url ?? a?.file_url ?? a?.download_url ?? a?.presigned_url);
  return a && url ? { url, type: text(a?.content_type ?? a?.type ?? a?.mime_type) ?? '' } : null;
}
/**
 * The names of the fields AppWork sends for a card's tasks, their events and files (names only,
 * never a value), kept with each read: AppWork documents none of the board's fields, and this is
 * how the portal can tell what a task's Cost and photos are called.
 */
export function boardShape(raws: any[]): { task: string[]; event: string[]; file: string[]; eventNames: string[] } {
  const task = new Set<string>(), event = new Set<string>(), file = new Set<string>(), names = new Set<string>();
  for (const c of raws) for (const it of Array.isArray(c?.items) ? c.items : []) {
    for (const k of Object.keys(it ?? {})) task.add(k);
    for (const a of filesOf(it)) for (const k of Object.keys(a ?? {})) file.add(k);
    for (const e of Array.isArray(it?.events) ? it.events : []) {
      for (const k of Object.keys(e ?? {})) event.add(k);
      if (e?.event_name) names.add(String(e.event_name));
      for (const a of filesOf(e)) for (const k of Object.keys(a ?? {})) file.add(k);
    }
  }
  const sort = (x: Set<string>) => [...x].sort();
  return { task: sort(task), event: sort(event), file: sort(file), eventNames: sort(names) };
}

/** A task's description, whatever AppWork calls it. */
export const descriptionOf = (it: any): string | null => (it ? text(it.description ?? it.notes ?? it.note ?? it.details) : null);

/**
 * One card as AppWork's board gives it (GET /api/cards), split into the card and its items.
 * The card's columns (card_data) are told apart by what they hold: the move-out inspection has an
 * inspection id, the Renovation Type column holds tags, the Notes column holds text.
 */
export function parseCard(raw: any, boardStatus: string): { card: MrCard; items: MrItem[] } {
  const cardId = Number(raw.id), propertyId = Number(raw.property?.id);
  let reno: string | null = null, note: string | null = null, inspId: number | null = null, inspStatus: string | null = null;
  for (const d of Array.isArray(raw.card_data) ? raw.card_data : []) {
    if (d?.inspection_id != null) { inspId = num(d.inspection_id); inspStatus = text(d.inspection_status); }
    else if (Array.isArray(d?.tags) && d.tags.length) reno = d.tags.map((t: any) => String(t.name ?? '')).filter(Boolean).join(', ') || null;
    else if (typeof d?.data === 'string' && d.data !== 'tags') note = text(d.data);
  }
  const card: MrCard = {
    card_id: cardId, aw_property_id: propertyId, property_name: text(raw.property?.name), unit_id: num(raw.unit?.id),
    unit_number: text(raw.unit?.number), floor_plan: text(raw.unit?.floor_plan), board_status: boardStatus,
    move_out_date: nyDay(raw.move_out_date), move_in_date: nyDay(raw.move_in_date), completed_on: nyDay(raw.completed_on),
    reno_type: reno, aw_note: note, inspection_id: inspId, inspection_status: inspStatus, inserted_at: text(raw.inserted_at),
    occupancy: text(raw.unit?.occupancy_status),
  };
  const items: MrItem[] = (Array.isArray(raw.items) ? raw.items : []).map((it: any) => {
    const events: any[] = Array.isArray(it.events) ? it.events : [];
    const created = events.find((e) => e?.event_name === 'created');
    return {
      item_id: Number(it.id), card_id: cardId, aw_property_id: propertyId, category_id: num(it.make_ready_category_id ?? it.category_id),
      name: String(it.name ?? '').trim() || 'Item', status: text(it.status), scheduled: nyDay(it.scheduled), completed: nyDay(it.completed),
      created_at_aw: text(created?.datetime), created_by: text(created?.created_by),
      assignee: text(it.tech) ?? text(it.vendor) ?? text(it.admin),
      ...assigneeOf(it),
      /* The Cost and description the painters type (owner, Dec 8 2026: unit paints are paid from
         them, lib/appwork-paint). Read under the names AppWork's board has used for them; a field
         the board does not send stays empty, and the paint step says there is no Cost. */
      cost: costFromTask(it), description: descriptionOf(it), photos: photosOfTask(it),
      comments: events.filter((e) => e?.event_name === 'comment' && text(e.description))
        .map((e) => ({ at: text(e.datetime), by: text(e.created_by), text: String(e.description).trim() })),
    };
  });
  return { card, items };
}

/**
 * A card the portal's board follows that has left the lists the board read covers (vacant, notice,
 * archived), read again from AppWork's public API (GET /make_readies/{id}): on Nov 30 2026, 14 units
 * on the portal had such a card, and their tasks had stopped changing in the portal while they changed
 * in AppWork. The answer is taken only when it is the same unit at the same property; otherwise it is
 * set aside (null), so a wrong card never writes over a unit. Comments and who added a task are the
 * board's alone, so they are left as last read.
 */
export function fromPublicMakeReady(raw: any, card: Pick<MrCard, 'card_id' | 'aw_property_id' | 'unit_number'>): {
  card: Pick<MrCard, 'completed_on' | 'move_in_date' | 'move_out_date'>;
  items: Array<Omit<MrItem, 'comments' | 'created_at_aw' | 'created_by'>>;
} | null {
  if (!raw || Number(raw.id) !== Number(card.card_id)) return null;
  if (Number(raw.property?.id) !== Number(card.aw_property_id)) return null;
  if (!card.unit_number || unitKey(raw.unit?.number) !== unitKey(card.unit_number)) return null;
  const kinds = ['tech', 'vendor', 'admin'];
  const items = (Array.isArray(raw.tasks) ? raw.tasks : []).filter((t: any) => num(t?.id) != null).map((t: any) => {
    const kind = kinds.includes(t.assignee?.type) ? t.assignee.type as MrItem['assignee_kind'] : null;
    return {
      item_id: Number(t.id), card_id: Number(card.card_id), aw_property_id: Number(card.aw_property_id),
      category_id: num(t.category?.id), name: text(t.category?.name) ?? 'Item', status: text(t.status),
      scheduled: nyDay(t.scheduled_date), completed: nyDay(t.completed_date),
      assignee: kind ? text(t.assignee?.name) : null, assignee_kind: kind, assignee_id: kind ? num(t.assignee?.id) : null,
      /* Only when the public API sends them: an upsert of none would wipe what the board read. */
      ...(costFromTask(t) != null ? { cost: costFromTask(t) } : {}),
      ...(descriptionOf(t) ? { description: descriptionOf(t) } : {}),
      ...(photosOfTask(t).length ? { photos: photosOfTask(t) } : {}),
    };
  });
  return {
    card: { completed_on: raw.status === 'completed' ? nyDay(raw.completed_on) ?? nyDay(raw.updated_at) : nyDay(raw.completed_on),
      move_in_date: nyDay(raw.move_in_date), move_out_date: nyDay(raw.move_out_date) },
    items,
  };
}

/** Who has a task by kind and id: the board sets exactly one of tech_id, vendor_id and admin_id. */
function assigneeOf(it: any): { assignee_kind: MrItem['assignee_kind']; assignee_id: number | null } {
  if (num(it.tech_id) != null) return { assignee_kind: 'tech', assignee_id: num(it.tech_id) };
  if (num(it.vendor_id) != null) return { assignee_kind: 'vendor', assignee_id: num(it.vendor_id) };
  if (num(it.admin_id) != null) return { assignee_kind: 'admin', assignee_id: num(it.admin_id) };
  return { assignee_kind: null, assignee_id: null };
}

/**
 * Who is in a unit, as Rent Manager has it (owner, Dec 10 2026: Rent Manager says which units are
 * vacant, not AppWork, whose board kept units that are lived in):
 *   - vacant: nobody in it, or a unit status Rent Manager counts as vacant (Make Ready, a turn);
 *   - reserved: held for an applicant who hasn't moved in, so still empty and still to turn;
 *   - occupied: a tenant lives there, on notice or not;
 *   - off: a unit status Rent Manager doesn't count as vacant (an office, a model, down).
 * `occ` is the unit's CurrentOccupancyStatus, `statuses` its UnitStatuses, `vacantTypes` the unit
 * status types its own location marks IsVacant (their IDs mean nothing in another location).
 */
export type RmStatus = 'vacant' | 'reserved' | 'occupied' | 'off';
export function rmOccupancy(occ: any, statuses: any[] | null | undefined, vacantTypes: Set<number>): RmStatus {
  const type = occ && typeof occ === 'object' ? String(occ.OccupancyType ?? '') : '';
  if (!type) return 'vacant';
  if (type === 'CurrentProspectReservation') return 'reserved';
  if (type === 'CurrentUnitStatus') {
    const own = (Array.isArray(statuses) ? statuses : []).find((s) => Number(s?.UnitStatusID) === Number(occ.UnitStatusID));
    return own && vacantTypes.has(Number(own.UnitStatusTypeID)) ? 'vacant' : 'off';
  }
  return 'occupied';
}
/** Empty in Rent Manager, so a unit to turn. */
export const rmEmpty = (s: RmStatus | null | undefined) => s === 'vacant' || s === 'reserved';

/**
 * Whether a Rent Manager unit is a unit to turn, a home or a store (owner, Dec 30 2026: stores stay on the
 * board), not an office, a garage, a laundry or a storage room,
 * from the words in its type's name and its own name.
 */
export function isTurnable(typeName: string | null | undefined, unitName: string | null | undefined): boolean {
  const not = /\b(office|offices|laundry|garages?|parking|carport|storage|locker|boiler)\b/i;
  return !not.test(String(typeName ?? '')) && !not.test(String(unitName ?? ''));
}

/**
 * Whether a unit is lived in, so not one to turn. Rent Manager decides once the board's read has asked
 * it (owner, Dec 10 2026): occupied or off is lived in, vacant or held for an applicant is not, whatever
 * AppWork's board says. Before that, AppWork's board: on notice or archived (let), or not vacant. An
 * occupied unit never enters the board (owner, Nov 18 2026).
 */
export function occupied(card: Pick<MrCard, 'board_status' | 'occupancy'> & { rm_status?: RmStatus | null } | null): boolean {
  if (!card) return false;
  if (card.rm_status) return !rmEmpty(card.rm_status);
  if (card.board_status === 'notice' || card.board_status === 'archived') return true;
  return !!card.occupancy && !/^vacant/i.test(card.occupancy);
}

/** Priority, chosen from a short list (owner, Nov 18 2026); the sheet's 1 to 4 read the same. */
export const PRIORITIES: Array<{ value: number; label: string }> = [
  { value: 1, label: 'Urgent' }, { value: 2, label: 'High' }, { value: 3, label: 'Normal' }, { value: 4, label: 'Low' },
];
export const priorityLabel = (n: number | null | undefined) => PRIORITIES.find((p) => p.value === n)?.label ?? (n != null ? `Priority ${n}` : null);

/** The category an item's name stands for, when the board did not say (its items carry the category's name). */
export function categoryOf(item: Pick<MrItem, 'category_id' | 'name'>, categories: Array<{ id: number; name: string }>): number | null {
  if (item.category_id != null) return item.category_id;
  const c = categories.find((k) => k.name.trim().toLowerCase() === item.name.trim().toLowerCase());
  return c ? c.id : null;
}

/* ================================================================ the board */

export type Plan = {
  id: number; card_id: number | null; aw_property_id: number | null; unit_label: string; loc: string | null; bedrooms: number | null;
  leased: boolean; priority: number | null; plan_status: PlanStatus; crew_id: string | null; note: string | null;
  source: 'inspection' | 'sheet' | 'added' | 'rent_manager'; inspection_done_at: string | null; added_at: string;
  /** A unit that came from Rent Manager with no card on AppWork's board: its unit there (location and UnitID), its portal property, and who is in it. */
  rm_location_id?: number | null; rm_unit_id?: number | null; property_id?: string | null; rm_status?: RmStatus | null;
  /** Set aside for later (owner, Nov 18 2026): when, until when (none: until brought back), why. */
  set_aside_at?: string | null; set_aside_until?: string | null; set_aside_note?: string | null;
};

/**
 * Whether a unit is set aside today: too much work to start now, done later when there is less work
 * (owner, Nov 18 2026). It comes back by itself on the day chosen; with no day, when someone brings it back.
 */
export function isSetAside(p: Pick<Plan, 'set_aside_at' | 'set_aside_until'>, today: string): boolean {
  return !!p.set_aside_at && (!p.set_aside_until || p.set_aside_until > today);
}

/**
 * Whether a unit no longer belongs on the working list: it came from the sheet or by hand (not from a
 * move-out, so not followed to the move-in), and AppWork has it lived in now (on notice, let, or a
 * move-in passed). A unit from the sheet that AppWork's board has no card for stays: nothing says it
 * is lived in (owner, Nov 18 2026: bring in every unit on the sheet).
 */
export function isGone(u: { fromMoveOut: boolean; /** Open items on its card, and whether it is ready: a unit let again with no work left open is not followed. */ openItems?: number; ready?: boolean; card: Pick<MrCard, 'board_status' | 'occupancy'> & { rm_status?: RmStatus | null } | null; movedInOn: string | null;
  /** Rent Manager's word on a unit with no card (one that came from Rent Manager). */
  rmStatus?: RmStatus | null }, today: string): boolean {
  // Rent Manager has someone living there and no move-in followed the move-out: the unit was never
  // emptied (AppWork's board kept it vacant by mistake), so there is nothing to turn (owner, Dec 10 2026).
  const rm = u.card?.rm_status ?? u.rmStatus ?? null;
  if (rm && !rmEmpty(rm) && !u.movedInOn) return true;
  // Let again, and no work was ever open on it: nothing to turn and nothing to finish (owner, Dec 30 2026:
  // such units were counted as vacant). One with items still open stays, as Moved in, not finished.
  if (rm && !rmEmpty(rm) && u.movedInOn && u.movedInOn <= today && u.openItems === 0 && !u.ready) return true;
  if (!u.card && u.rmStatus) return false;
  return !u.fromMoveOut && !!u.card && (occupied(u.card) || (!!u.movedInOn && u.movedInOn <= today));
}

/**
 * Whether someone lives in the unit today, so it is not counted as vacant: Rent Manager's word once it
 * has been asked, else a move-in that has passed or AppWork's board.
 */
export function livedIn(u: { card: Pick<MrCard, 'board_status' | 'occupancy'> & { rm_status?: RmStatus | null } | null; rmStatus?: RmStatus | null; movedInOn: string | null }, today: string): boolean {
  const rm = u.card?.rm_status ?? u.rmStatus ?? null;
  if (rm) return !rmEmpty(rm);
  return (!!u.movedInOn && u.movedInOn <= today) || occupied(u.card);
}

/**
 * Whether a unit that came from the operations lead's sheet is left off the board, every list of it: Rent
 * Manager is the truth, not AppWork or the sheet (owner, Dec 30 2026). Once Rent Manager has been read, one
 * it has no such unit for, or has someone living in, goes; its row is kept, so it is back if the unit
 * empties. Before the first read nothing is known, so nothing goes.
 */
export function sheetOut(u: { source: Plan['source']; card: Pick<MrCard, 'rm_status'> | null; rmUnitId: number | null; rmStatus: RmStatus | null }, rmRead: boolean): boolean {
  if (u.source !== 'sheet' || !rmRead) return false;
  if (!u.card && u.rmUnitId == null) return true;
  const rm = u.card?.rm_status ?? u.rmStatus;
  return !!rm && !rmEmpty(rm);
}

/** One of the portal's rows for a unit: its card's list on AppWork's board (none: no card), and that turn's move-out. */
export type Turn = { id: number; cardId: number | null; boardStatus: string | null; moveOut: string | null };

/**
 * The turn a unit is in now, when the portal holds several rows for it. AppWork makes a new card each time
 * a unit empties and archives the last one, and Rent Manager knows only that the unit is empty, so an
 * archived card from an earlier turn read as vacant too: on Dec 30 2026 about 60 units were listed twice
 * and the page counted over 200 vacant (owner). The card AppWork has vacant is the current turn; else the
 * latest move-out; but an archived card (let, so that turn is over) gives way to a row with no card, which
 * is there because Rent Manager has the unit empty now.
 */
export function currentTurn<T extends Turn>(rows: T[]): T {
  const late = (xs: T[]) => [...xs].sort((a, b) => String(b.moveOut ?? '').localeCompare(String(a.moveOut ?? '')) || Number(b.cardId ?? 0) - Number(a.cardId ?? 0) || b.id - a.id)[0];
  const vacant = rows.filter((r) => r.cardId != null && r.boardStatus === 'vacant');
  if (vacant.length) return late(vacant);
  const carded = rows.filter((r) => r.cardId != null), bare = rows.filter((r) => r.cardId == null);
  const last = carded.length ? late(carded) : null;
  return last && (last.boardStatus !== 'archived' || !bare.length) ? last : late(bare);
}

/** The unit a row or card is for: Rent Manager's (location and UnitID), else AppWork's own unit (never its number: two units at a property can share one); none when neither is known. */
export function unitOf(card: Pick<MrCard, 'unit_id' | 'rm_location_id' | 'rm_unit_id'> | null, plan?: Pick<Plan, 'rm_location_id' | 'rm_unit_id'> | null): string | null {
  for (const x of [card, plan]) if (x?.rm_location_id != null && x.rm_unit_id != null) return `rm:${x.rm_location_id}:${x.rm_unit_id}`;
  return card?.unit_id != null ? `aw:${card.unit_id}` : null;
}

/**
 * The Rent Manager unit of each sheet unit that has no card, so Rent Manager says whether it is vacant
 * like any other. By name, among the units read in the locations its tab covers, and only when exactly
 * one has the name; a tab with a location that wasn't read waits for the next read.
 */
export function sheetUnitsInRm<U extends { loc: number; name: string }>(plans: Array<{ id: number; label: string; tab: string | null }>, tabLocs: Map<string, Set<number>>, units: U[], read: Set<number>): Map<number, U> {
  const byName = new Map<string, U[]>();
  for (const u of units) byName.set(unitKey(u.name), [...(byName.get(unitKey(u.name)) ?? []), u]);
  const out = new Map<number, U>();
  for (const p of plans) {
    const locs = p.tab ? tabLocs.get(p.tab) : null;
    if (!locs?.size || [...locs].some((l) => !read.has(l))) continue;
    const hits = (byName.get(unitKey(p.label)) ?? []).filter((u) => locs.has(u.loc));
    if (hits.length === 1) out.set(p.id, hits[0]);
  }
  return out;
}

export type FlagKey = 'moved_in' | 'no_items' | 'late' | 'no_crew' | 'not_scheduled';
export type Flag = { key: FlagKey; tone: 'stop' | 'warn'; label: string; line: string };
export const FLAG_LABEL: Record<FlagKey, string> = {
  moved_in: 'Moved in, not finished', no_items: 'No items after 24 hours', late: 'Behind schedule',
  no_crew: 'No crew for the unit', not_scheduled: 'Items with no day',
};

export type UnitCounts = { total: number; open: number; done: number; na: number };
export function counts(items: Array<Pick<MrItem, 'status'> & { completed?: string | null }>): UnitCounts {
  const c = { total: items.length, open: 0, done: 0, na: 0 };
  for (const i of items) c[stateOf(i)]++;
  return c;
}

const DAY_MS = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** The hours the items have to be on the card after the inspection is done (owner, Nov 18 2026). */
export const ITEMS_WITHIN_HOURS = 24;

/**
 * What is wrong with a unit on the board now, most serious first.
 *  - Moved in, not finished: a unit that came from the move-outs (its inspection) has a new tenant in
 *    (Rent Manager's move-in, or AppWork's), and items are still open.
 *  - No items after 24 hours: the inspection was done more than 24 hours ago and the card has no items
 *    (items marked N/A don't count: nothing is planned).
 *  - Behind schedule: an open item whose day has passed.
 *  - No crew for the unit: work is open and no crew has the turnover (a crew takes a whole unit,
 *    never a single task; owner, Nov 18 2026). Items with no day: open items not planned yet.
 */
export function flagsFor(u: {
  onBoard: boolean; items: Array<Pick<MrItem, 'item_id' | 'status' | 'scheduled'> & { completed?: string | null }>; crew: string | null;
  inspectionDoneAt: string | null; movedInOn: string | null;
  /** Only units that came from the move-outs (their inspection) are followed to the move-in (owner, Nov 18 2026). */
  fromMoveOut: boolean;
}, today: string, nowMs: number): Flag[] {
  const out: Flag[] = [];
  const open = u.items.filter((i) => stateOf(i) === 'open');
  if (u.fromMoveOut && u.movedInOn && u.movedInOn <= today && open.length) {
    const ago = daysBetween(u.movedInOn, today);
    out.push({ key: 'moved_in', tone: 'stop', label: FLAG_LABEL.moved_in,
      line: `Moved in ${dayWords(u.movedInOn)}${ago > 0 ? ` (${pl(ago, 'day')} ago)` : ' (today)'} with ${pl(open.length, 'item')} still open.` });
  }
  const active = u.items.filter((i) => stateOf(i) !== 'na');
  const doneAt = u.inspectionDoneAt ? Date.parse(u.inspectionDoneAt) : NaN;
  if (u.onBoard && !active.length && Number.isFinite(doneAt) && nowMs - doneAt > ITEMS_WITHIN_HOURS * 3_600_000) {
    const h = Math.floor((nowMs - doneAt) / 3_600_000);
    out.push({ key: 'no_items', tone: 'stop', label: FLAG_LABEL.no_items,
      line: `The inspection was done ${h < 48 ? pl(h, 'hour') : pl(Math.floor(h / 24), 'day')} ago and the card in AppWork has no items yet.` });
  }
  const late = open.filter((i) => i.scheduled && i.scheduled < today);
  if (late.length) {
    const oldest = late.map((i) => i.scheduled!).sort()[0];
    out.push({ key: 'late', tone: 'stop', label: FLAG_LABEL.late,
      line: `${pl(late.length, 'item')} past ${late.length === 1 ? 'its' : 'their'} day, the oldest due ${dayWords(oldest)}.` });
  }
  if (open.length && !u.crew) out.push({ key: 'no_crew', tone: 'warn', label: FLAG_LABEL.no_crew, line: `${pl(open.length, 'open item')} and no crew has the unit yet.` });
  const noDay = open.filter((i) => !i.scheduled);
  if (noDay.length) out.push({ key: 'not_scheduled', tone: 'warn', label: FLAG_LABEL.not_scheduled, line: `${pl(noDay.length, 'open item')} with no day planned.` });
  return out;
}

/**
 * Whether a unit is ready: AppWork's board marked it ready, or every item is done or N/A (at least one
 * done). Nothing on the card is not ready: the work has not been decided yet.
 */
export function isReady(card: Pick<MrCard, 'completed_on'> | null, items: Array<Pick<MrItem, 'status'> & { completed?: string | null }>): boolean {
  if (card?.completed_on) return true;
  const c = counts(items);
  return c.total > 0 && c.open === 0 && c.done > 0;
}

/** The unit's status in one word, for the list: Ready, or the plan's status. */
export function statusWord(ready: boolean, plan: Pick<Plan, 'plan_status'>): string {
  return ready ? 'Ready' : PLAN_STATUS_LABEL[plan.plan_status];
}

/**
 * Whether a vacant unit's inspection starts it on the board by itself: once it is done, however long
 * ago (owner, Dec 10 2026: four 69 Gillett units on AppWork's board were not on the portal's, since
 * only inspections from a week before the board's first day started a unit and they were not on the
 * Vacants sheet). An inspection done more than a month before the move-out was the last turn's,
 * not this one's: the unit waits for its move-out inspection.
 */
export const startsBoard = (doneOn: string | null, moveOut: string | null) => !!doneOn && (!moveOut || doneOn >= addDays(moveOut, -30));

/* ================================================ the move-out inspection, as Move-outs has it */

/** The first move-out day Compliance reads (the default of its settings' `since`): an older vacancy has no move-out record to wait for. */
export const MOVE_OUTS_FROM = '2026-01-01';

/** A unit's latest move-out, with the inspection Move-outs matched to it (none: not made in AppWork yet). */
export type UnitMoveOut = { moveOut: string; inspectionId: number | null; state: string | null; doneAt: string | null };

/** Each empty unit's latest move-out up to today, by its unit in Rent Manager (`unitOf`). A unit let again since has none. */
export function moveOutsByUnit(rows: Array<{ location_id: any; rm_unit_id: any; move_out: any; reoccupied_on?: any; inspection?: any }>, today: string): Map<string, UnitMoveOut> {
  const last = new Map<string, { row: any; day: string }>();
  for (const r of rows) {
    const day = String(r.move_out ?? '').slice(0, 10);
    if (!day || day > today || r.location_id == null || r.rm_unit_id == null) continue;
    const k = `rm:${r.location_id}:${r.rm_unit_id}`;
    if (!last.has(k) || last.get(k)!.day < day) last.set(k, { row: r, day });
  }
  const out = new Map<string, UnitMoveOut>();
  for (const [k, { row, day }] of last) {
    if (row.reoccupied_on) continue;
    const i = row.inspection ?? null;
    out.set(k, { moveOut: day, inspectionId: num(i?.id), state: text(i?.state), doneAt: i?.state === 'completed' ? text(i?.completed_at) : null });
  }
  return out;
}

/**
 * When the unit's move-out inspection was done, as Move-outs has it (`at` none: not done), or null when
 * Move-outs doesn't say. The card on AppWork's board often has no inspection on it, a cancelled one or
 * another one, and a unit may have no card: on Dec 30 2026 the board had 24 units waiting where
 * Move-outs had five (owner). A card with a later move-out is a turn Compliance hasn't read yet.
 */
export function inspectedAs(m: UnitMoveOut | null | undefined, cardMoveOut: string | null | undefined): { at: string | null } | null {
  if (!m || (cardMoveOut && cardMoveOut > addDays(m.moveOut, 30))) return null;
  return { at: m.state === 'completed' ? m.doneAt : null };
}

/**
 * Whether a card is an earlier turn's: AppWork no longer has it vacant and the unit emptied again well
 * after it. Its tasks are the last vacancy's, so the unit is shown without them until AppWork makes its
 * new card (owner, Dec 30 2026: two units showed the last turn's tasks as this one's).
 */
export const earlierTurn = (card: Pick<MrCard, 'board_status' | 'move_out_date'>, m: UnitMoveOut | null | undefined) =>
  !!m && card.board_status !== 'vacant' && !!card.move_out_date && card.move_out_date < addDays(m.moveOut, -30);

/** Whether a unit waits for its move-out inspection: from a move-out, empty, not inspected, and emptied since the portal reads move-outs. */
export const waitsForInspection = (u: { fromMoveOut: boolean; inspectionDoneAt: string | null; livedIn: boolean; cardMoveOut: string | null }) =>
  u.fromMoveOut && !u.inspectionDoneAt && !u.livedIn && !(u.cardMoveOut && u.cardMoveOut < MOVE_OUTS_FROM);

/* ================================================ the board against AppWork, unit by unit */

export type BoardDifference = { unit: string; property: string; what: string };
/** What the check of the board found: the units compared, those that differ, and those AppWork has no make-ready for. */
export type BoardCheck = { at: string; units: number; tasks: number; differences: BoardDifference[]; noCard: string[]; error?: string };
export type CheckUnit = {
  unit: string; property: string; awPropertyId: number | null; moveOut: string | null;
  card: Pick<MrCard, 'card_id' | 'completed_on' | 'move_out_date'> | null;
  items: Array<Pick<MrItem, 'item_id' | 'status' | 'completed' | 'scheduled'>>;
};

/**
 * AppWork's make-ready for the vacancy a unit is in, from its public list, or null: open or marked ready,
 * for the unit at its property, the latest move-out first. One with a move-out over 30 days before the
 * unit's is an earlier turn's. With no move-out day on it, or none known for the unit, only an open one
 * is taken: one marked ready could be any turn's.
 */
export function makeReadyFor(u: { awPropertyId: number | null; unit: string; moveOut: string | null }, raws: any[]): any | null {
  if (u.awPropertyId == null) return null;
  return raws.filter((r) => (r.status === 'open' || r.status === 'completed') && Number(r.property?.id) === Number(u.awPropertyId) && unitKey(String(r.unit?.number ?? '')) === unitKey(u.unit))
    .filter((r) => { const out = nyDay(r.move_out_date); return out && u.moveOut ? out >= addDays(u.moveOut, -30) : r.status === 'open'; })
    .sort((a, b) => String(b.move_out_date ?? '').localeCompare(String(a.move_out_date ?? '')) || Number(b.id) - Number(a.id))[0] ?? null;
}

/**
 * Every unit the Make-ready page shows against AppWork's public list of make-readies (a different way in
 * than the board the page is read from; owner, Dec 30 2026: check that all units agree): the right card,
 * its move-out, whether it is marked ready, and each task's state and day. `raws` is AppWork's whole list.
 * A make-ready AppWork changed since the board was read is not a difference: the next read has it.
 */
export function compareBoard(units: CheckUnit[], raws: any[], readAt: string, at: string): BoardCheck {
  const byId = new Map<number, any>(raws.map((r) => [Number(r.id), r]));
  const since = Date.parse(readAt) - 60_000;
  const moved = (r: any) => Date.parse(String(r?.updated_at ?? '')) >= since;
  const pl2 = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const out: BoardCheck = { at, units: units.length, tasks: 0, differences: [], noCard: [] };
  for (const u of units) {
    const say = (what: string) => out.differences.push({ unit: u.unit, property: u.property, what });
    // The make-ready AppWork has open for the unit, the latest move-out first.
    const now = makeReadyFor(u, raws);
    if (!u.card) {
      if (!now) out.noCard.push(u.unit);
      else if (!moved(now)) say(`AppWork has a make-ready for it (${pl2((now.tasks ?? []).length, 'task')}) and the portal shows none`);
      continue;
    }
    const a = byId.get(Number(u.card.card_id));
    if (!a) { say('AppWork no longer has the make-ready the portal shows'); continue; }
    if (moved(a)) continue;
    if (now && Number(now.id) !== Number(a.id) && a.status !== 'open' && a.status !== 'completed') {
      if (!moved(now)) say('AppWork has a newer make-ready than the one the portal shows');
      continue;
    }
    const words: string[] = [];
    const readyThere = a.status === 'completed' || !!a.completed_on, readyHere = !!u.card.completed_on;
    if (readyThere !== readyHere) words.push(readyThere ? 'AppWork has it marked ready and the portal does not' : 'the portal has it marked ready and AppWork does not');
    if (nyDay(a.move_out_date) !== (u.card.move_out_date ?? null)) words.push(`the move-out is ${nyDay(a.move_out_date) ?? 'not set'} in AppWork and ${u.card.move_out_date ?? 'not set'} in the portal`);
    const there = new Map<number, any>((Array.isArray(a.tasks) ? a.tasks : []).map((x: any) => [Number(x.id), x]));
    const here = new Map(u.items.map((i) => [Number(i.item_id), i]));
    out.tasks += there.size;
    const missing = [...there.keys()].filter((id) => !here.has(id)).length, extra = [...here.keys()].filter((id) => !there.has(id)).length;
    let states = 0, days = 0;
    for (const [id, x] of there) {
      const i = here.get(id);
      if (!i) continue;
      if (itemState(x.status, x.completed_date) !== stateOf(i)) states++;
      else if (nyDay(x.scheduled_date) !== (i.scheduled ?? null)) days++;
    }
    if (missing) words.push(`${pl2(missing, 'task')} in AppWork not in the portal`);
    if (extra) words.push(`${pl2(extra, 'task')} in the portal not in AppWork`);
    if (states) words.push(`${pl2(states, 'task')} with another status`);
    if (days) words.push(`${pl2(days, 'task')} on another day`);
    if (words.length) say(words.join('; '));
  }
  out.noCard.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return out;
}

/* ================================================================ the week */

/** The Monday of the week a day falls in. */
export function mondayOf(day: string): string {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday
  return addDays(day, dow === 0 ? -6 : 1 - dow);
}
/** The working days of a week, Monday to Saturday (crews work Saturdays). */
export const weekDays = (monday: string) => Array.from({ length: 6 }, (_, k) => addDays(monday, k));

/** A unit picked for a week (its Monday), or, with left_off, one taken off a week it was carried into. */
export type WeekPick = { week_of: string; make_ready_id: number; left_off?: boolean };

/**
 * The units being turned in a week (owner, Dec 3 2026: plan the week, and the board opens on that
 * week's units only). They are the units picked for that week and, carried over, every unit of the week
 * before that is not finished yet ("the uncompleted units from last week should be included in this
 * week's plan"), however far back it was picked, unless someone took it off this week (left_off): then
 * it is off this week and does not carry on to the next. Worked out when the board is read, never saved.
 * `finished` says whether a unit no longer needs turning (ready, lived in, or set aside): one finished
 * stays on the week it was finished in, and is not carried on.
 * `carried` are the week's units that come from the week before, not picked for it; `planned` says
 * whether anyone has planned the week at all.
 */
export function weekUnits(picks: WeekPick[], monday: string, finished: (id: number) => boolean): { ids: Set<number>; carried: Set<number>; planned: boolean } {
  const weeks = [...new Set(picks.map((p) => p.week_of))].sort();
  let w = weeks.length && weeks[0] < monday ? weeks[0] : monday;
  let prev = new Set<number>();
  for (;;) {
    const rows = picks.filter((p) => p.week_of === w);
    const picked = new Set(rows.filter((p) => !p.left_off).map((p) => Number(p.make_ready_id)));
    const off = new Set(rows.filter((p) => p.left_off).map((p) => Number(p.make_ready_id)));
    const carried = new Set([...prev].filter((id) => !finished(id) && !picked.has(id) && !off.has(id)));
    const ids = new Set([...picked, ...carried]);
    if (w >= monday) return { ids, carried, planned: rows.length > 0 };
    prev = ids;
    w = addDays(w, 7);
  }
}

/**
 * The day a new tenant moved in, ending the turn: Rent Manager's (a new tenant in the unit after the
 * move-out), else AppWork's move-in date, but only once AppWork has the unit as lived in. A vacant
 * card's move-in date is the one AppWork expects (a lease signed, or one that fell through), not a
 * move-in: on Dec 3 2026, 13 units still vacant in AppWork and Rent Manager had a move-in date on their
 * card, 44-B4's six weeks past, and were taken off the working list as lived in (owner: "44-B4 has a
 * completed inspection but is not on the Make Ready page").
 */
export function movedInDay(rmMoveIn: string | null | undefined, card: Pick<MrCard, 'board_status' | 'occupancy' | 'move_in_date'> | null): string | null {
  if (rmMoveIn) return rmMoveIn;
  return card && occupied(card) ? card.move_in_date ?? null : null;
}

/** The move-in AppWork expects for a unit still vacant (its card's date), for the record; none once it is lived in. */
export function expectedMoveIn(card: Pick<MrCard, 'board_status' | 'occupancy' | 'move_in_date'> | null): string | null {
  return card && !occupied(card) ? card.move_in_date ?? null : null;
}

/* ================================================================ units and the sheet */

/** A unit number to match by: capitals, no spaces, no leading zeros in a run of digits ("73-C06" and "73-c6" match). */
export function unitKey(s: string | null | undefined): string {
  return String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/(^|[^0-9])0+(?=\d)/g, '$1');
}

/** The board's card for a unit, matched by unit number only when exactly one card has it; otherwise none. */
export function matchCard<C extends Pick<MrCard, 'unit_number'>>(label: string, cards: C[]): C | null {
  const k = unitKey(label);
  if (!k) return null;
  const hits = cards.filter((c) => unitKey(c.unit_number) === k);
  return hits.length === 1 ? hits[0] : null;
}

export type SheetRow = { tab: string; leased: string; address: string; size: number | null; status: string; items: string; crew: string };
export type SheetPlan = {
  unit_label: string; loc: string; bedrooms: number | null; leased: boolean; priority: number | null; plan_status: PlanStatus;
  crew: string | null; note: string | null;
};

/** The sheet's crew names as the portal keeps them. */
const CREW_NAMES: Array<[RegExp, string]> = [[/^gil\b/i, 'Gil'], [/^leo\b/i, 'Leo'], [/^jace\b/i, 'Jace'], [/^cobi/i, 'Cobi/JP'], [/^jory\b/i, 'Jory']];

/**
 * One row of the operations lead's Vacants sheet (Nov 18 2026), as the board keeps it. The sheet was typed freely,
 * so only plain words are read: "X" under Leased is leased and a number there is the order to do it
 * in; Done, In process and Assigned are the plan's status; a crew's name is the crew; "On hold" holds
 * it. Everything else written (the scope, "Full Turn", "Gil on contract") is kept word for word in the note.
 */
export function sheetPlan(r: SheetRow): SheetPlan | null {
  const unit = r.address.trim();
  if (!unit || !/\d/.test(unit)) return null;
  const leasedCell = r.leased.trim();
  const leased = /^x$/i.test(leasedCell);
  const priority = /^\d+(\.0+)?$/.test(leasedCell) && Number(leasedCell) >= 1 ? Math.round(Number(leasedCell)) : null;
  const status = r.status.trim(), crewCell = r.crew.trim();
  let plan: PlanStatus = 'not_started';
  if (/^done$/i.test(status)) plan = 'done';
  else if (/^(in process|assigned)$/i.test(status)) plan = 'in_process';
  if (/^on hold$/i.test(crewCell)) plan = 'on_hold';
  const crew = CREW_NAMES.find(([re]) => re.test(crewCell))?.[1] ?? null;
  const notes: string[] = [];
  if (status && !/^(done|in process|assigned)$/i.test(status)) notes.push(status);
  if (r.items.trim()) notes.push(r.items.trim());
  if (crewCell && (!crew || crewCell.toLowerCase() !== crew.toLowerCase()) && !/^on hold$/i.test(crewCell)) notes.push(crewCell);
  const note = notes.length ? `From the operations lead's sheet: ${notes.join('; ')}`.slice(0, 1000) : null;
  return { unit_label: unit, loc: r.tab, bedrooms: r.size == null || !Number.isFinite(r.size) ? null : Math.round(r.size), leased, priority,
    plan_status: plan, crew, note };
}

/* ================================================================ portfolio, property and group */

export type UnitScope = { propertyId: string | null; propertyName: string | null; groupIds: string[] };

/**
 * Where a unit sits for the board's filters (owner, Nov 30 2026): its property is the Rent Manager
 * property (a part counts as its parent on this board), and it is in every group, a portfolio or any
 * other kind, that holds the property or anything above it, from the one property foundation
 * (lib/property-foundation.ts; every level since Dec 15 2026, one before). A card with no tied
 * property is in none, and shows only when no filter is picked.
 */
export function unitScope(propertyId: string | null | undefined, f: Foundation): UnitScope {
  const n = nodeOf(f, propertyId);
  if (!n) return { propertyId: null, propertyName: null, groupIds: [] };
  return { propertyId: n.topId, propertyName: n.topName, groupIds: n.groupIds };
}
