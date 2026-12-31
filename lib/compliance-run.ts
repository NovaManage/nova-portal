/**
 * One run of Compliance: read the move-outs from Rent Manager and the work orders from AppWork,
 * match each move-out to its inspection, and keep both. The morning schedule (for yesterday)
 * and Refresh come through here.
 *
 * Rent Manager is read whole or not at all: a location that cannot be read stops the run, and
 * the page goes on showing the last good one, saying why. AppWork is read the same way. What a
 * person said on a move-out (reason, note, the inspection order) is never touched by a run.
 *
 * Each location is its own database: every ID, outcome and note category is looked up in the
 * location the move-out is in, by name, never carried across.
 */
import { withRm, type RmClient } from '@/lib/rm-client';
import { appworkConfigured, awChatter, awEventKind, awInspection, awInspections, awInspectionTemplates, awOrder, awOrders, awOrdersWithStatus, awProperties, completerOf, inBatches, orderEventsOf, AppworkError } from '@/lib/appwork';
import { todayNY } from '@/lib/dates';
import { checkBoardAgainstAppWork, tieInspections } from '@/lib/compliance-make-ready-run';
import { boardConfigured } from '@/lib/appwork-board';
import { readTechActivity } from '@/lib/compliance-tech-activity';
import { readAll, readAllByKey, retryTimeout } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import {
  addDays, classifyEviction, clean, compareWithAppWork, orderDifferences, ts, type CheckOrder, countStates, d10, findInspection, noCounts, nyDay, orderState, fold, isMoveOutTemplate, isTransfer, letAgainOn, occupantOf,
  moveOutPlaces, normalizeOrder, timeOf, timerSpans, readReason, samePlace, toInspection, unitKey,
  type AppworkCheck, type CheckLine, type Eviction, type Insp, type LeaseLite, type LocKey, type Note, type Occupant, type WorkOrder,
} from '@/lib/compliance-core';

type Db = any;

const STALE_MS = 6 * 60_000;
const KEEP_FAILED_DAYS = 14;
/** Every finished read is kept this long, with how long it took (owner, Dec 24 2026). Until then only a day's last one was. */
const KEEP_DONE_DAYS = 60;
/** What started a read: the 5:45 AM one, a daytime one, or a person pressing Refresh. */
type ReadTrigger = 'schedule' | 'daytime' | 'refresh';
/** How far back the daytime reads and Refresh list the work orders; an older open one is looked up by its id. */
const ORDER_DAYS = 400;
/** Where Nova's AppWork data starts (owner, Dec 22 2026). The 5:45 AM read lists back to here every day; see orderListFrom. */
export const AW_DATA_START = '2025-08-17';
/** Orders read in full per run (for their timers and status events); the rest next run. Five at a time and
    2,000 a run (Dec 22 2026: the morning read was refused with 429 reading 2,500 eight at a time), so a run stays
    inside its five minutes even when AppWork makes it wait; with the daytime reads the orders not read in full
    yet (about 8,700 on Dec 22 2026, newest first) are read in a day or two. */
const DETAIL_CAP = 2000;
/** Open orders assigned to a technician, read in full again on every run for their timers (the hours
    worked on jobs not finished yet); the oldest wait for the next run past this many. */
const OPEN_DETAIL_CAP = 600;
/** The move-outs re-read every day: all of them from the start date, so a unit let again is seen on every one; and the next two months. */
const MOVE_OUT_AHEAD = 60;
/** History note categories that carry why a tenant left, by name (their IDs differ by location). */
const NOTE_CATEGORIES = /^(30 ?day notice|move ?out|notice ?of ?termination|notice|notice to vacate)$/i;

export type ComplianceSettings = {
  /** The move-out inspection should be done within this many days of the move-out. */
  inspect_days: number;
  /** AppWork inspection templates that are move-out inspections; empty means "any named Move Out". */
  move_out_templates: number[];
  /** AppWork's templates as last read, for the picker on Setup. */
  aw_templates: { id: number; name: string; active: boolean }[];
  open_limit: number; stale_days: number; min_to_rank: number; exclude_techs: string[]; since: string;
  /** Rent Manager properties ("location:PropertyID") whose move-outs are not read: the management company's own, and the like. */
  excluded_properties: string[];
};
export const SETTINGS_DEFAULT: ComplianceSettings = {
  inspect_days: 3, move_out_templates: [], aw_templates: [], excluded_properties: [],
  open_limit: 10, stale_days: 7, min_to_rank: 3, exclude_techs: [], since: '2026-01-01',
};
export async function loadSettings(db: Db): Promise<ComplianceSettings> {
  const { data } = await db.from('compliance_settings').select('*').eq('id', true).maybeSingle();
  return { ...SETTINGS_DEFAULT, ...(data ?? {}), since: String(data?.since ?? SETTINGS_DEFAULT.since).slice(0, 10),
    move_out_templates: (data?.move_out_templates ?? []).map(Number), excluded_properties: (data?.excluded_properties ?? []).map(String), aw_templates: Array.isArray(data?.aw_templates) ? data.aw_templates : [] };
}

export type RunResult =
  | { ok: true; id: string; asOf: string; counts: Record<string, unknown>; problems: number }
  | { ok: false; error: string; skipped?: boolean };

/* ======================================================== Rent Manager */

type RawMoveOut = {
  loc: LocKey; locationId: number; leaseId: number; tenantId: number; unitId: number; propertyId: number;
  moveIn: string | null; moveOut: string; notice: string | null;
};
type LocRead = {
  key: LocKey; id: number; name: string;
  moveOuts: RawMoveOut[]; moveIns: LeaseLite[];
  props: Map<number, { name: string; manager: string }>;
  units: Map<number, { name: string; type: string; pm: string; occupant: Occupant | null }>;
  tenants: Map<number, { first: string; last: string; evictions: Eviction[] }>;
  notes: Map<number, Note[]>;
};

const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function readLocation(rm: RmClient, loc: { key: LocKey; id: number; name: string }, from: string, to: string): Promise<LocRead> {
  const id = loc.id;
  const leases = await rm.getAll('Leases', id, { filters: `MoveOutDate,ge,${from};MoveOutDate,le,${to}`,
    fields: 'LeaseID,TenantID,UnitID,PropertyID,MoveInDate,MoveOutDate,NoticeDate' });
  const moveOuts: RawMoveOut[] = leases.filter((l: any) => d10(l.MoveOutDate)).map((l: any) => ({
    loc: loc.key, locationId: id, leaseId: Number(l.LeaseID), tenantId: Number(l.TenantID), unitId: Number(l.UnitID ?? -1),
    propertyId: Number(l.PropertyID), moveIn: d10(l.MoveInDate), moveOut: d10(l.MoveOutDate)!, notice: d10(l.NoticeDate),
  }));
  const ins = await rm.getAll('Leases', id, { filters: `MoveInDate,ge,${addDays(from, -15)};MoveInDate,le,${addDays(to, 15)}`,
    fields: 'LeaseID,TenantID,UnitID,MoveInDate' });

  const props = new Map<number, { name: string; manager: string }>();
  for (const p of await rm.getAll('Properties', id, { fields: 'PropertyID,Name,ManagerName' })) {
    props.set(Number(p.PropertyID), { name: clean(p.Name), manager: clean(p.ManagerName) });
  }
  const types = new Map<number, string>();
  for (const t of await rm.getAll('UnitTypes', id, { fields: 'UnitTypeID,Name' })) types.set(Number(t.UnitTypeID), clean(t.Name));
  const units = new Map<number, { name: string; type: string; pm: string; occupant: Occupant | null }>();
  for (const u of await rm.getAll('Units', id, { fields: 'UnitID,Name,UnitTypeID,UserDefinedValues,CurrentOccupancyStatus', embeds: 'UserDefinedValues,CurrentOccupancyStatus' })) {
    const v = ((u.UserDefinedValues ?? []) as any[]).find((x) => /^property\s*manager$/i.test(clean(x.Name)));
    const pm = clean(v?.Value);
    units.set(Number(u.UnitID), { name: clean(u.Name), type: types.get(Number(u.UnitTypeID)) ?? '', pm: /not a valid/i.test(pm) ? '' : pm, occupant: occupantOf(u.CurrentOccupancyStatus) });
  }
  const outcomes = new Map<number, { name: string; type: string }>();
  for (const o of await rm.getAll('EvictionOutcomes', id, { fields: 'EvictionOutcomeID,Name,Type' })) {
    outcomes.set(Number(o.EvictionOutcomeID), { name: clean(o.Name), type: clean(o.Type) });
  }
  const cats = new Map<number, string>();
  for (const c of await rm.getAll('HistoryCategories', id, { fields: 'HistoryCategoryID,Name' })) cats.set(Number(c.HistoryCategoryID), clean(c.Name));
  const noteCats = [...cats.entries()].filter(([, n]) => NOTE_CATEGORIES.test(n)).map(([k]) => k);

  // The people: those who moved out, and those who moved in (for transfers across locations).
  const ids = [...new Set([...moveOuts.map((m) => m.tenantId), ...ins.map((l: any) => Number(l.TenantID))])];
  const tenants = new Map<number, { first: string; last: string; evictions: Eviction[] }>();
  for (const part of chunks(ids, 150)) {
    const rows = await rm.getAll('Tenants', id, { filters: `TenantID,in,(${part.join(',')})`,
      fields: 'TenantID,FirstName,LastName,Evictions', embeds: 'Evictions' });
    for (const t of rows) {
      tenants.set(Number(t.TenantID), {
        first: clean(t.FirstName), last: clean(t.LastName),
        evictions: ((t.Evictions ?? []) as any[]).map((e) => {
          const o = outcomes.get(Number(e.EvictionOutcomeID));
          // An open case carries CloseDate 0001-01-01: only IsClosed says it is closed.
          return { id: Number(e.EvictionID), start: d10(e.StartDate), close: e.IsClosed ? d10(e.CloseDate) : null,
            closed: e.IsClosed === true, outcomeType: o?.type ?? null, outcome: o?.name ?? null };
        }),
      });
    }
  }
  const moveIns: LeaseLite[] = ins.map((l: any) => {
    const t = tenants.get(Number(l.TenantID));
    return { loc: loc.key, tenantId: Number(l.TenantID), unitId: Number(l.UnitID ?? -1), moveIn: d10(l.MoveInDate), first: t?.first ?? '', last: t?.last ?? '' };
  });

  const notes = new Map<number, Note[]>();
  const outIds = [...new Set(moveOuts.map((m) => m.tenantId))];
  if (noteCats.length) {
    for (const part of chunks(outIds, 120)) {
      const rows = await rm.getAll('HistoryNotes', id, {
        filters: `ParentID,in,(${part.join(',')});HistoryCategoryID,in,(${noteCats.join(',')})`,
        fields: 'HistoryNoteID,ParentID,ParentType,HistoryCategoryID,HistoryDate,Note' });
      for (const n of rows) {
        if (n.ParentType && !/tenant|customer/i.test(String(n.ParentType))) continue;
        const list = notes.get(Number(n.ParentID)) ?? [];
        list.push({ date: d10(n.HistoryDate) ?? '', category: cats.get(Number(n.HistoryCategoryID)) ?? '', text: String(n.Note ?? '').slice(0, 2000) });
        notes.set(Number(n.ParentID), list);
      }
    }
  }
  return { ...loc, moveOuts, moveIns, props, units, tenants, notes };
}

/* =============================================================== AppWork */

/**
 * AppWork's move-out inspections, on one of the client's move-out templates (Setup says which).
 * The make-ready board is not read: Nova doesn't use it (owner, 11/2026). Templates are kept for the Setup picker.
 */
async function readMoveOutSide(db: Db, propIds: number[], settings: ComplianceSettings, today: string, issues: string[])
  : Promise<{ inspections: Insp[]; from: string; to: string; counts: Record<string, number> }> {
  const templates = await awInspectionTemplates();
  await db.from('compliance_settings').update({ aw_templates: templates }).eq('id', true);
  const chosen = templates.filter((t) => isMoveOutTemplate(t, settings.move_out_templates));
  if (!chosen.length) {
    issues.push(`No move-out inspection template chosen and none named “Move Out”; choose one on Setup. AppWork’s templates: ${templates.map((t) => t.name).join(', ') || 'none'}.`);
  }
  const from = addDays(settings.since, -60), to = addDays(today, 1);
  const got = await awInspections(propIds, from, to);
  // The move-out template is chosen here, by the setting's ids or (none ticked) by its name.
  const all = got.rows.map(toInspection);
  /* A template ticked on Setup stands for its name: AppWork keeps several templates called "Move Out"
     (232, 133, 167, 101, 67 on 11/12/2026), older or for some properties, and all are move-outs. */
  const names = new Set(chosen.map((t) => fold(t.name).trim()));
  const inspections = all.filter((i) => names.has(fold(i.template).trim()) || isMoveOutTemplate({ id: i.templateId, name: i.template }, settings.move_out_templates));
  const keepRows = got.rows.filter((r: any) => inspections.some((i) => i.id === Number(r.id)));
  const seen = new Date().toISOString();
  const rows = keepRows.map((i: any) => {
    const n = toInspection(i);
    return { inspection_id: n.id, template_id: n.templateId, template: n.template, property_id: n.propertyId, property_name: n.property,
      unit_id: n.unitId, unit_number: n.unit, tenant: n.tenant, status: n.status, state: n.state, assigned_to: n.assignedTo,
      tech_id: i.tech_id ?? null, created_at_aw: n.createdAt, completed_at: n.completedAt, due_date: n.dueDate, scheduled_for: n.scheduledFor,
      num_items: n.items, completed_items: n.noAction, total_cost_cents: n.costCents, has_charges: n.hasCharges, is_approved: n.approved,
      completed_by: n.completedBy, seen_at: seen };
  });
  for (const part of chunks(rows, 500)) {
    const { error } = await db.from('compliance_inspections').upsert(part, { onConflict: 'inspection_id' });
    if (error) throw new Error(`AppWork inspections could not be kept: ${error.message}`);
  }
  /* Every inspection, any template, is a technician's work: AppWork counts one completed as a
     completed task (owner, Nov 2026). The Technicians page keeps who and when only, no tenant. */
  const techRows = got.rows.map((r: any) => {
    const n = toInspection(r);
    return { inspection_id: n.id, template: n.template, property_id: n.propertyId, property_name: n.property, unit_number: n.unit,
      status: n.status, state: n.state, assigned_to: n.assignedTo, tech_id: r.tech_id ?? null,
      created_at_aw: n.createdAt, completed_at: n.completedAt, seen_at: seen };
  }).filter((r: any) => r.assigned_to);
  /* AppWork's screens show some inspections completed a day earlier than the day the portal kept
     (11/2026: 47566 and 47569 completed 11/09, kept as 11/10). The read notes the API's own words for the
     latest few, so the next read shows whether the date comes with a time or a zone. */
  const latest = [...got.rows].filter((r: any) => r?.completion_date).sort((a: any, b: any) => String(b.completion_date).localeCompare(String(a.completion_date))).slice(0, 5);
  if (latest.length) issues.push(`Inspection dates as AppWork sends them: ${latest.map((r: any) => `${r.id} created ${JSON.stringify(r.creation_date)} completed ${JSON.stringify(r.completion_date)}`).join('; ')}.`);
  for (const part of chunks(techRows, 500)) {
    const { error } = await db.from('compliance_tech_inspections').upsert(part, { onConflict: 'inspection_id' });
    if (error) throw new Error(`AppWork inspections could not be kept for the technicians: ${error.message}`);
  }
  await settleInspections(db, new Set(got.rows.map((r: any) => Number(r.id))), seen, issues);
  const tpl: Record<string, number> = {};
  for (const i of all) tpl[i.template || '(none)'] = (tpl[i.template || '(none)'] ?? 0) + 1;
  issues.push(`Inspections: ${all.length} found, ${inspections.length} on the move-out template. AppWork: ${got.probes.map((p) => p.label).join(', ')}. `
    + `Templates found: ${Object.entries(tpl).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`);

  return { inspections, from, to, counts: { aw_inspections: inspections.length } };
}

/** Open rows AppWork no longer lists, looked up one by one per run at most; the rest wait for the next run. */
const SETTLE_CAP = 400;

/**
 * Each open row AppWork's list no longer returns, asked for by its id (at most SETTLE_CAP a run):
 * what AppWork has now, the ones it no longer has (404), and how many could not be asked.
 */
export async function lookUpStale(ids: number[], lookup: (id: number) => Promise<any>, cap = SETTLE_CAP)
  : Promise<{ found: Map<number, any>; gone: number[]; failed: number; left: number }> {
  const found = new Map<number, any>();
  const gone: number[] = [];
  let failed = 0;
  await inBatches(ids.slice(0, cap), 6, async (id) => {
    try { const d = await lookup(id); if (d && typeof d === 'object') found.set(id, d); else failed++; }
    catch (e) { if (e instanceof AppworkError && e.status === 404) gone.push(id); else failed++; }
  });
  return { found, gone, failed, left: Math.max(0, ids.length - cap) };
}

/**
 * Inspections kept open that this read did not return. The read asks only for open and completed
 * ones, so a cancelled inspection simply stops coming back, and until Dec 2026 it stayed open here
 * for good (416 such rows). Each is asked for by its id and kept as AppWork has it now; one AppWork
 * no longer has at all is kept as cancelled. Called only after a complete read: a failed one throws
 * before this. Until then the pages count no open row the last good read did not see (seen_at).
 */
async function settleInspections(db: Db, returned: Set<number>, seen: string, issues: string[]): Promise<void> {
  const open = new Map<number, any>();
  for (const table of ['compliance_inspections', 'compliance_tech_inspections']) {
    const { data, error } = await readAll<any>(() => db.from(table).select('inspection_id, completed_at, seen_at').eq('state', 'open').order('inspection_id'));
    if (error) throw new Error(`Open inspections could not be read: ${error.message}`);
    for (const r of data) if (!returned.has(Number(r.inspection_id))) {
      const had = open.get(Number(r.inspection_id));
      open.set(Number(r.inspection_id), had && String(had.seen_at ?? '') < String(r.seen_at ?? '') ? had : r);
    }
  }
  // The longest unseen first, so a backlog past the cap moves on each run instead of asking the same ones.
  const ids = [...open.keys()].sort((a, b) => String(open.get(a)?.seen_at ?? '').localeCompare(String(open.get(b)?.seen_at ?? '')) || a - b);
  const look = await lookUpStale(ids, awInspection);
  let failed = look.failed, settled = 0;
  const patches: [number, Record<string, unknown>][] = [
    ...[...look.found].map(([id, d]): [number, Record<string, unknown>] => {
      const n = toInspection({ ...d, id });
      return [id, { status: n.status || 'unknown', state: n.state, completed_at: n.completedAt ?? open.get(id)?.completed_at ?? null, seen_at: seen }];
    }),
    ...look.gone.map((id): [number, Record<string, unknown>] => [id, { status: 'not in AppWork', state: 'cancelled', seen_at: seen }]),
  ];
  for (const [id, patch] of patches) {
    let ok = true;
    for (const table of ['compliance_inspections', 'compliance_tech_inspections']) {
      const { error } = await db.from(table).update(patch).eq('inspection_id', id);
      if (error) ok = false;
    }
    if (ok) settled++; else failed++;
  }
  if (ids.length) issues.push(`Inspections kept open that AppWork no longer lists: ${ids.length}; ${settled} looked up and kept as AppWork has them now`
    + `${failed ? `, ${failed} could not be looked up` : ''}${look.left ? `, ${look.left} left for the next run` : ''}.`);
}

/** What a run needs of every kept order. Not its events (timing_raw, about 47 MB of text for 18,000 orders):
    those are read by loadKeptEvents, for the few orders that need them. */
const KEPT_COLUMNS = 'order_id, detail, assigned_at, started_at, work_minutes, work_from, work_spans, state, status, seen_at, property_id, created_at_aw, completed_at, completed_by, completed_by_id, completed_by_type';

/**
 * Every order kept, read whole. Until Dec 2026 this was one plain select, which stops at 1,000 rows
 * (of 12,000): every other order looked never read, and the run wrote detail false and no timers over
 * what an earlier run had saved, so most technicians' hours by day were lost. A read that fails stops
 * the run rather than carry on with part of the table. By key and without the events since Dec 23 2026,
 * when a daytime read ran out of time here (owner).
 */
export async function keptOrders(db: Db, pauseMs?: number): Promise<Map<number, any>> {
  const { data, error } = await readAllByKey<any>((after, limit) => {
    const q = db.from('compliance_work_orders').select(KEPT_COLUMNS);
    return (after == null ? q : q.gt('order_id', after)).order('order_id').limit(limit);
  }, (r) => Number(r.order_id), { pauseMs });
  if (error) throw new Error(`The kept AppWork orders could not be read: ${error.message}`);
  return new Map<number, any>(data.map((r: any) => [Number(r.order_id), r]));
}

/**
 * The version of the rules the hours and the time to done are worked out by (timeOf, timerSpans,
 * timingEvents, completerOf). RAISE IT when any of them changes: the next run then reads every order's
 * events and works them all out again. Otherwise the saved numbers stand, being the same rules on the same events.
 */
export const TIMING_RULES = 1;

/** Whether a kept order not read in full this time needs its events: the rules changed, it is open (a running
    timer counts up to when it was last seen), or its state or completion moved since its numbers were saved. */
export function needsKeptEvents(n: { state: string; completedAt: string | null }, k: { state?: string; completed_at?: string | null }, rulesChanged: boolean): boolean {
  const at = (v: string | null | undefined) => (v ? Date.parse(v) : null);
  return rulesChanged || n.state === 'open' || k.state !== n.state || at(k.completed_at) !== at(n.completedAt);
}

/** Puts the kept events on these orders. One that can't be read stops the run, as keptOrders does. */
export async function loadKeptEvents(db: Db, kept: Map<number, any>, ids: number[], pauseMs?: number): Promise<void> {
  for (const part of chunks(ids, 200)) {
    const { data, error } = await retryTimeout<any>(() => db.from('compliance_work_orders').select('order_id, timing_raw').in('order_id', part), pauseMs);
    if (error) throw new Error(`The kept AppWork orders' events could not be read: ${error.message}`);
    for (const r of data ?? []) { const k = kept.get(Number(r.order_id)); if (k) k.timing_raw = r.timing_raw; }
  }
}

/**
 * The daily check against AppWork (owner, Dec 21 2026): for every property, its orders counted by status
 * from AppWork's lists asked one status at a time (a second way of asking from the full list the read
 * uses), against the orders the portal keeps from this read; and its move-out inspections, open and
 * completed, against the portal's from the same days. Never stops the run: a check that cannot run says so.
 */
/**
 * Whether a kept inspection is one AppWork's list gives for these days: AppWork's start and end dates take in an
 * inspection created in them or completed in them (Dec 22 2026: four completed in early November 2025, created in
 * late October, were in AppWork's list and not in the portal's count, though the portal kept all four).
 */
export function inInspectionWindow(r: { created_at_aw?: string | null; completed_at?: string | null }, from: string, to: string): boolean {
  const within = (v: string | null | undefined) => { const d = v ? nyDay(v) : null; return !!d && d >= from && d <= to; };
  return within(r.created_at_aw) || within(r.completed_at);
}

/**
 * Whether something happened to an order in AppWork since a moment: it was opened, done, or given any status.
 * The read takes minutes and the check asks AppWork again after it, so an order opened or completed in between
 * differs without anything being wrong (Dec 22 2026: two such were emailed as differences). A minute is
 * allowed for the two clocks. An edit doesn't count: it says nothing about the status.
 */
export function orderMovedSince(order: any, sinceIso: string): boolean {
  const since = Date.parse(sinceIso) - 60_000;
  const times = [order?.created_at, order?.completed_at, order?.cancelled_at,
    ...(Array.isArray(order?.events) ? order.events : []).filter((e: any) => !['status', null].includes(awEventKind(String(e?.event_name ?? '')))).map((e: any) => e?.datetime)];
  return times.some((t) => { const v = ts(t); return v != null && Date.parse(v) >= since; });
}

/** Orders that differ, looked up one by one at most: more than this is real drift, not a few that just moved. */
const DIFFERENCES_LOOKED_UP = 40;

export async function checkAgainstAppWork(db: Db, props: { id: number; name: string }[], orderFrom: string, today: string,
  orderIds: Set<number>, moveOut: Insp[], inspFrom: string, inspTo: string, readSince: string): Promise<AppworkCheck> {
  const at = new Date().toISOString();
  try {
    const statuses = ['assigned', 'unassigned', 'completed', 'cancelled'] as const;
    // By order, not only counted: one that moves between two of the lists while they are asked is counted once.
    const aw = new Map<number, CheckOrder>();
    await inBatches(props, 4, async (p) => {
      for (const st of statuses) {
        const rows = await awOrdersWithStatus(p.id, st, orderFrom, today);
        for (const o of rows) aw.set(Number(o.id), { propertyId: p.id, state: orderState(st, null) });
      }
    });
    const { data: kept, error } = await readAll<any>(() => db.from('compliance_work_orders').select('order_id, property_id, state').order('order_id'));
    if (error) throw new Error(error.message);
    const mine = new Map<number, CheckOrder>();
    for (const r of kept) {
      if (!orderIds.has(Number(r.order_id)) || r.property_id == null) continue;
      mine.set(Number(r.order_id), { propertyId: Number(r.property_id), state: r.state });
    }
    /* An order opened, done or cancelled in AppWork since the read began is not a difference: the next read
       has it. Each one that differs is asked for by its id; past the cap, or if it can't be read, it stands. */
    await inBatches(orderDifferences(aw, mine).slice(0, DIFFERENCES_LOOKED_UP), 4, async (id) => {
      const o = await awOrder(id).catch(() => null);
      if (!o || !orderMovedSince(o, readSince)) return;
      const now = aw.get(id);
      if (now) mine.set(id, now); else mine.delete(id);
    });
    const countOf = (m: Map<number, CheckOrder>, pid: number) => countStates([...m.values()].filter((o) => o.propertyId === pid).map((o) => o.state));
    const { data: insp, error: e2 } = await readAll<any>(() => db.from('compliance_inspections').select('inspection_id, property_id, state, created_at_aw, completed_at').order('inspection_id'));
    if (e2) throw new Error(e2.message);
    // AppWork's inspection list is asked for open and completed only, so those two are what is compared.
    const openDone = (c: ReturnType<typeof noCounts>) => ({ ...c, cancelled: 0 });
    const lines: CheckLine[] = [];
    for (const p of props) {
      lines.push({ propertyId: p.id, property: p.name, kind: 'orders', appwork: countOf(aw, p.id), portal: countOf(mine, p.id) });
      const a = openDone(countStates(moveOut.filter((i) => i.propertyId === p.id).map((i) => i.state)));
      const k = openDone(countStates(insp.filter((r: any) => Number(r.property_id) === p.id && r.state !== 'cancelled')
        .filter((r: any) => inInspectionWindow(r, inspFrom, inspTo)).map((r: any) => r.state)));
      if (a.open + a.completed + k.open + k.completed) lines.push({ propertyId: p.id, property: p.name, kind: 'move-out inspections', appwork: a, portal: k });
    }
    const r = compareWithAppWork(lines, at);
    // "No orders at all" is for a property with none kept either: a daytime read's 400 days can miss a small one's old orders.
    const has = new Set(kept.map((k: any) => Number(k.property_id)));
    return { ...r, noOrders: r.noOrders.filter((p) => !has.has(p.propertyId)) };
  } catch (e: any) {
    return { at, properties: props.length, mismatches: [], noOrders: [], error: String(e?.message ?? e) };
  }
}

/** The events the hours worked and the time to done are worked out from: the ones kept on an order
    before Dec 22 2026, when every status event began to be kept. The rest don't change those numbers. */
export const timingEvents = (events: any[]) => events.filter((e: any) => /timer|time|start|progress|assign|complet/i.test(String(e?.event_name ?? '')));

/**
 * How far back a read lists the work orders. The 5:45 AM read always lists back to where AppWork's data
 * starts, so an old closed order reopened in AppWork is seen; the daytime reads and Refresh list the last
 * 400 days (owner, Dec 24 2026).
 */
export const orderListFrom = (today: string, trigger: ReadTrigger): string => (trigger === 'schedule' ? AW_DATA_START : addDays(today, -ORDER_DAYS));

/**
 * A closed order (completed or cancelled) is read in full once, for its events; again when it closed
 * another way or its completion moved (owner, Dec 22 2026: one reopened and completed again between two
 * reads kept its first events). Kept completion times are compared as times, not as text.
 */
export function wantsFullRead(n: { state: string; completedAt: string | null }, k: { detail?: boolean; state?: string; completed_at?: string | null } | undefined): boolean {
  if (n.state !== 'completed' && n.state !== 'cancelled') return false;
  if (!k?.detail) return true;
  if (k.state !== n.state) return true;
  const a = k.completed_at ? Date.parse(k.completed_at) : null, b = n.completedAt ? Date.parse(n.completedAt) : null;
  return a !== b;
}

/**
 * One order's row to keep, and its history: as AppWork has it now (`n`, with `d` when it was read in full
 * this time), and what was saved before (`k`) for everything not read this time. `k.timing_raw` is there
 * only when loadKeptEvents read it. The row carries timing_raw only when AppWork gave the events this time:
 * left out, the saved events stay as they are (see saveOrders).
 */
export function orderToKeep(n: WorkOrder, d: any, k: any, seen: string): { row: any; history: any[] } {
  const keptEvents: any[] | null = !d && Array.isArray(k?.timing_raw) ? k.timing_raw : null;
  if (!d && k?.detail) {
    n.detail = true;
    n.assignedAt = n.assignedAt ?? k.assigned_at;
    // Worked out again from the kept events when they were read; else as saved, by the same rules from the same events.
    const t = keptEvents ? timeOf(timingEvents(keptEvents), { completed_at: n.completedAt }) : null;
    n.startedAt = t ? t.startedAt ?? n.startedAt ?? k.started_at : k.started_at ?? n.startedAt;
    n.workMinutes = t ? t.minutes : (k.work_minutes != null ? Number(k.work_minutes) : null); n.workFrom = t ? t.from : k.work_from;
  }
  /* Every status event is kept (owner, Dec 22 2026: who it was assigned to, taken back from, completed by,
     cancelled, reopened), not only the timers: notes, pictures and files are left out. */
  const read: any[] | null = d && Array.isArray(d.events) ? d.events
    .filter((e: any) => !awChatter(e?.event_name))
    .map((e: any) => { const { attachments, ...rest } = e ?? {}; return rest; }) : null;
  const timing = read ?? keptEvents;
  // An open order read for its timers is not "read in full": that is kept for its read once it is closed.
  if (n.state === 'open') n.detail = false;
  else if (d && (n.state === 'completed' || n.state === 'cancelled')) n.detail = true;
  /* Its timers' stretches, finished or not: hours worked are counted day by day from them (owner, Dec 3
     2026). A timer never stopped runs to completion on a finished job, and to the moment it was read on an open one. */
  const spans = (n.state === 'open' || n.state === 'completed') && timing
    ? timerSpans(timingEvents(timing), n.state === 'completed' ? n.completedAt : d ? seen : (k?.seen_at ?? seen)) : null;
  n.spans = spans ?? (n.state === 'cancelled' ? null : k?.work_spans ?? null);
  /* Who completed it, and each status event in its own table (compliance_order_assignments), as AppWork has
     them, for an order read in full this time; the ones kept before were brought over by the migration.
     Kept for the record only: no count or ranking reads who completed it (owner, Dec 22 2026). */
  const doneBy = n.state !== 'completed' ? null : timing ? completerOf(timing)
    : k?.completed_by ? { name: k.completed_by, id: k.completed_by_id ?? null, type: k.completed_by_type ?? null } : null;
  const history = !read ? [] : orderEventsOf(read).map((a) => ({ event_id: a.eventId, order_id: n.orderId, event: a.event, kind: a.kind,
    tech_id: a.techId, tech_name: a.techName, at: a.at, by_name: a.byName, by_type: a.byType }));
  const row = {
    order_id: n.orderId, property_id: n.propertyId, property_name: n.propertyName, unit_id: n.unitId, unit_number: n.unitNumber,
    category: n.category, subcategory: n.subcategory, description: n.description, priority: n.priority, status: n.status, state: n.state,
    assigned_to: n.assignedTo, assigned_to_id: n.assignedToId, assigned_to_type: n.assignedToType,
    created_at_aw: n.createdAt, assigned_at: n.assignedAt, started_at: n.startedAt, completed_at: n.completedAt,
    work_minutes: n.workMinutes ?? (k?.work_minutes ?? null), work_from: n.workFrom ?? (k?.work_from ?? null), detail: n.detail,
    // Nothing saved is written over with nothing: with no events read this time, the kept stretches stay.
    work_spans: spans ?? (k?.work_spans ?? null), seen_at: seen,
    completed_by: doneBy?.name ?? null, completed_by_id: doneBy?.id ?? null, completed_by_type: doneBy?.type ?? null,
    ...(read ? { timing_raw: read } : {}),
  };
  return { row, history };
}

/**
 * Keeps the orders. Rows with events and rows without are never saved in one request: a bulk save names every
 * column any of its rows has, and a row without that column gets null, which would wipe its saved events.
 */
export async function saveOrders(db: Db, rows: any[]): Promise<void> {
  for (const group of [rows.filter((r) => 'timing_raw' in r), rows.filter((r) => !('timing_raw' in r))]) {
    for (const part of chunks(group, 500)) {
      const { error } = await db.from('compliance_work_orders').upsert(part, { onConflict: 'order_id' });
      if (error) throw new Error(`AppWork orders could not be kept: ${error.message}`);
    }
  }
}

/**
 * Every AppWork work order since orderListFrom: the technicians' work. An older one a daytime read does not
 * list is not written at all, so it stays as saved; one still open is looked up by its id. Listing fewer
 * never closes an order, changes it or drops it (owner, Dec 24 2026).
 */
export async function readOrders(db: Db, props: { id: number }[], today: string, issues: string[], trigger: ReadTrigger): Promise<{ orders: WorkOrder[]; from: string; inList: Set<number>; counts: Record<string, number> }> {
  // What was read in full before is kept: a closed order does not change (unless it is reopened; see wantsFullRead).
  const kept = await keptOrders(db);
  const from = orderListFrom(today, trigger);
  const lists = await inBatches(props, 6, (p) => awOrders(p.id, from, today));
  const listed = new Map<number, any>();
  for (const rows of lists) for (const o of rows) if (o?.id != null) listed.set(Number(o.id), o);
  /* What AppWork's list gave, before the orders looked up below join it: the daily check asks for the same days,
     so it compares these only. On Dec 24 2026, the first read back on 400 days, 40 open orders older than that
     were counted here and not in AppWork's list, and were emailed as differences at 8 properties. */
  const inList = new Set(listed.keys());

  /* An order kept open that the list no longer returns (opened more than 400 days ago, or at a property
     no longer listed) stayed open here for good until Dec 2026 (33 such). Each is asked for by its id and
     goes through as if listed, as AppWork has it now; one AppWork no longer has is kept as cancelled. */
  const stale = [...kept.values()].filter((k) => k.state === 'open' && !listed.has(Number(k.order_id)))
    .sort((a, b) => String(a.seen_at ?? '').localeCompare(String(b.seen_at ?? '')) || Number(a.order_id) - Number(b.order_id)).map((k) => Number(k.order_id));
  const look = await lookUpStale(stale, awOrder);
  const settledFull = new Map<number, any>([...look.found].filter(([, d]) => d?.id != null));
  for (const [id, d] of settledFull) listed.set(id, d);
  const gone = look.gone;
  const staleFailed = look.failed + (look.found.size - settledFull.size);
  /* An open one from before the list starts that could not be looked up this time (AppWork did not answer) is
     still open as far as anyone knows: it counts as seen, or the pages would drop it until the next read. */
  const answered = new Set([...settledFull.keys(), ...gone]);
  const stillOpen = stale.filter((id) => !answered.has(id) && (d10(kept.get(id)?.created_at_aw) ?? from) <= from);
  if (stale.length) issues.push(`Open orders not in AppWork's list from ${from}: ${stale.length}; ${settledFull.size + gone.length} looked up and kept as AppWork has them now`
    + `${staleFailed ? `, ${staleFailed} could not be looked up` : ''}${look.left ? `, ${look.left} left for the next run` : ''}.`);

  // Read in full once it is completed or cancelled (for its timers and who held it); again if it changed (wantsFullRead).
  const wants = [...listed.values()].filter((o) => wantsFullRead(normalizeOrder(o), kept.get(Number(o.id))));
  // Newest first, so a backlog fills in from today backwards (owner, Dec 22 2026: June 1 onwards first).
  const when = (o: any) => String(o.completed_at ?? o.cancelled_at ?? o.updated_at ?? o.created_at ?? '');
  wants.sort((a, b) => when(b).localeCompare(when(a)));
  /* An open order assigned to a technician is read in full on every run, for its timers: the hours he
     worked on a job he has not finished count on the days he worked it (owner, Dec 3 2026). It changes
     until it is done, so it is never marked read in full; once completed it is read once more as above. */
  const openWants = [...listed.values()].filter((o) => { const n = normalizeOrder(o); return n.state === 'open' && !!n.assignedTo; })
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  if (openWants.length > OPEN_DETAIL_CAP) issues.push(`${openWants.length - OPEN_DETAIL_CAP} open AppWork orders were not read for their timers this time.`);
  const batch = [...wants.slice(0, DETAIL_CAP), ...openWants.slice(0, OPEN_DETAIL_CAP)];
  const details = new Map<number, any>(settledFull);
  await inBatches(batch.filter((o) => !details.has(Number(o.id))), 5, async (o) => {
    try { details.set(Number(o.id), await awOrder(Number(o.id))); } catch { /* read next run */ }
  });
  if (wants.length > batch.length) issues.push(`${wants.length - batch.length} AppWork orders still to be read in full; the next runs read them.`);

  // Every order as AppWork has it now, then the kept events of those that need them (needsKeptEvents).
  const now = [...listed.values()].map((o) => { const d = details.get(Number(o.id)); return { d, n: normalizeOrder(o, d) }; });
  /* The 5:45 AM read compares with the last 5:45 AM one: a daytime read under new timing rules works out only
     the orders it lists, and must not make the older ones look done. */
  const doneRuns = db.from('compliance_runs').select('counts').eq('status', 'done');
  const { data: last, error: lastError } = await (trigger === 'schedule' ? doneRuns.eq('trigger', 'schedule') : doneRuns).order('finished_at', { ascending: false }).limit(1).maybeSingle();
  if (lastError) throw new Error(`The last read could not be looked up: ${lastError.message}`);
  const rulesChanged = Number(last?.counts?.timing_rules ?? 1) !== TIMING_RULES;
  await loadKeptEvents(db, kept, now.filter(({ d, n }) => !d && kept.has(n.orderId) && needsKeptEvents(n, kept.get(n.orderId), rulesChanged)).map(({ n }) => n.orderId));

  const orders: WorkOrder[] = [];
  const rows: any[] = [];
  const history: any[] = [];
  const seen = new Date().toISOString();
  for (const { d, n } of now) {
    const r = orderToKeep(n, d, kept.get(n.orderId), seen);
    orders.push(n); rows.push(r.row); history.push(...r.history);
  }
  await saveOrders(db, rows);
  for (const part of chunks(history, 500)) {
    const { error } = await db.from('compliance_order_assignments').upsert(part, { onConflict: 'event_id' });
    if (error) throw new Error(`AppWork orders' assignments could not be kept: ${error.message}`);
  }
  for (const part of chunks(gone, 200)) {
    const { error } = await db.from('compliance_work_orders').update({ status: 'not in AppWork', state: 'cancelled', seen_at: seen }).in('order_id', part);
    if (error) throw new Error(`AppWork orders could not be kept: ${error.message}`);
  }
  for (const part of chunks(stillOpen, 200)) {
    const { error } = await db.from('compliance_work_orders').update({ seen_at: seen }).in('order_id', part);
    if (error) throw new Error(`AppWork orders could not be kept: ${error.message}`);
  }
  const statuses: Record<string, number> = {};
  for (const o of orders) statuses[o.status || '(none)'] = (statuses[o.status || '(none)'] ?? 0) + 1;
  const counts = {
    aw_properties: props.length, aw_orders: orders.length, aw_open: orders.filter((o) => o.state === 'open').length,
    aw_read_in_full: details.size, aw_timed: orders.filter((o) => o.workMinutes != null).length, timing_rules: TIMING_RULES,
  };
  issues.push(`AppWork statuses seen: ${Object.entries(statuses).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  return { orders, from, inList, counts };
}

/* ================================================================= a run */

export async function runCompliance(db: Db, opts: { asOf?: string; trigger: ReadTrigger; by?: string | null }): Promise<RunResult> {
  const began = Date.now();
  const today = todayNY();
  const asOf = opts.asOf ?? addDays(today, -1);
  // A run still "running" after STALE_MS died without finishing (the function timed out): close it, so it
  // doesn't hold the door shut.
  await db.from('compliance_runs').update({ status: 'failed', finished_at: new Date().toISOString(), error: 'It stopped before it finished.' })
    .eq('status', 'running').lt('started_at', new Date(Date.now() - STALE_MS).toISOString());
  // One run at a time: the database holds at most one running row (compliance_runs_one_running), so two
  // calls at once can't both start. Checking first and then inserting let both through.
  const { data: run, error: insErr } = await db.from('compliance_runs')
    .insert({ as_of: asOf, trigger: opts.trigger, started_by: opts.by ?? null, status: 'running' }).select('id').single();
  if (insErr?.code === '23505') return { ok: false, skipped: true, error: 'Compliance is already being read; it will show here in a minute or two.' };
  if (insErr || !run) return { ok: false, error: `Could not start the run: ${insErr?.message ?? 'no row'}` };

  const issues: string[] = [];
  try {
    const settings = await loadSettings(db);
    const from = settings.since;
    const to = addDays(today, MOVE_OUT_AHEAD);

    if (!appworkConfigured()) throw new Error('AppWork is not connected: APPWORK_API_TOKEN and APPWORK_CLIENT_TOKEN are not set on the server.');
    const aw = await (async () => {
      const props = await awProperties();
      const side = await readMoveOutSide(db, props.map((p) => p.id), settings, today, issues);
      const readSince = new Date().toISOString();
      const ord = await readOrders(db, props, today, issues, opts.trigger);
      const check = await checkAgainstAppWork(db, props, ord.from, today, ord.inList, side.inspections, side.from, side.to, readSince);
      if (check.error) issues.push(`The check against AppWork could not run: ${check.error}`);
      /* A property with no orders in AppWork either is not a difference: a new property of one unit can have
         none (owner, Dec 22 2026). It is listed on Setup as a note, not as something wrong. */
      else if (check.mismatches.length) issues.push(`The portal does not match AppWork at ${check.mismatches.length} propert${check.mismatches.length === 1 ? 'y' : 'ies'}; see Compliance setup.`);
      return { ...side, orders: ord.orders, counts: { ...side.counts, ...ord.counts, aw_check: check } };
    })().catch((e) => {
      throw new Error(e instanceof AppworkError ? e.message : `AppWork could not be read: ${String(e?.message ?? e)}`);
    });

    // Which locations and properties count come from Administration › Properties, not a list here.
    const places = moveOutPlaces(await loadPropertyFoundation(db), settings.excluded_properties);
    if (!places.locations.length) throw new Error('No managed Rent Manager property is tied on Administration › Properties, so there is nowhere to read move-outs from.');
    const locs: LocRead[] = await withRm(async (rm) => {
      const out: LocRead[] = [];
      for (const l of places.locations) out.push(await readLocation(rm, { key: String(l.id), id: l.id, name: l.name }, from, to));
      return out;
    // Waits out Rent Manager's busy moments on a scheduled read; a person pressing Refresh is told at once.
    }, { patient: opts.trigger !== 'refresh' });

    const allIns = locs.flatMap((l) => l.moveIns);
    const live = aw.inspections.filter((i) => i.state !== 'cancelled');
    // A unit code found at only one AppWork property matches whatever RM calls that property.
    const unitProps = new Map<string, Set<string>>();
    for (const o of live) { const k = unitKey(o.unit); if (k) (unitProps.get(k) ?? unitProps.set(k, new Set()).get(k)!).add(fold(o.property)); }

    const rows: any[] = [];
    let skipped = 0, notManaged = 0;
    for (const L of locs) {
      for (const m of L.moveOuts) {
        const p = L.props.get(m.propertyId);
        const t = L.tenants.get(m.tenantId);
        if (!p || !t) { skipped++; continue; }
        // Only at a property Nova manages (Administration › Properties) that Setup doesn't leave out (the office's own).
        const at = places.property(L.id, m.propertyId);
        if (!at) { notManaged++; continue; }
        // Not a tenant: the office's own accounts ("Nova Office").
        if (/\b(nova office|office|model unit|vacant)\b/.test(fold(`${t.first} ${t.last}`)) && !/\s/.test(t.last)) { skipped++; continue; }
        // A lease with no unit in Rent Manager (UnitID -1: a property-level account) has no unit to
        // turn or inspect (11/2026: a Lisbon Street row showed with no unit).
        if (!(m.unitId > 0)) { skipped++; continue; }
        const u = L.units.get(m.unitId);
        const ev = classifyEviction(m.moveOut, t.evictions);
        const transfer = isTransfer({ loc: L.key, tenantId: m.tenantId, unitId: m.unitId, moveOut: m.moveOut, first: t.first, last: t.last }, allIns);
        const notes = (L.notes.get(m.tenantId) ?? []).filter((n) => !n.date || n.date >= addDays(m.moveOut, -150))
          .sort((a, b) => a.date.localeCompare(b.date));
        const rs = readReason(notes, { eviction: ev.call, transfer });
        const unitName = u?.name ?? '';
        const place = { property: p.name, unit: unitName };
        const once = (unitProps.get(unitKey(unitName))?.size ?? 0) === 1;
        /* Let again: another tenant moved into the unit after this move-out, or lives there now. The
           inspection question is past then; the move-out still counts for why tenants leave. */
        const reoccupied = letAgainOn(m, L.moveIns, u?.occupant ?? null, today);
        // The unit's next turn bounds which inspection can be this one's: the next move-out at the unit
        // (less the 45 days its own inspection may come early), or the day the unit was let again.
        const nextOut = L.moveOuts.filter((x) => x.unitId === m.unitId && x.moveOut > m.moveOut).map((x) => x.moveOut).sort()[0] ?? null;
        const bound = [nextOut ? addDays(nextOut, -46) : null, reoccupied, addDays(m.moveOut, 365)].filter(Boolean).sort()[0] as string;
        // Never shorter than the 120 days it always looked (an inspection soon after the unit is let again still counts).
        const until = [bound, addDays(m.moveOut, 120)].sort()[1];
        const insp = unitName ? findInspection({ ...place, moveOut: m.moveOut, notice: m.notice, until }, live, once) : null;
        // Every move-out inspection at the unit around the move-out, for linking one by hand.
        const unitInsps = unitName ? live.filter((i) => samePlace(i, place, once) && (i.createdAt ?? '') >= addDays(m.moveOut, -60)
          && (i.createdAt ?? '') <= addDays(m.moveOut, 150)).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '')).slice(0, 8) : [];
        rows.push({
          location_id: L.id, lease_id: m.leaseId, loc: L.name, tenant_id: m.tenantId,
          tenant: t.first ? `${t.last}, ${t.first}` : t.last, portfolio: at.portfolio, property: p.name,
          // Rent Manager's own ids, so the portal property is found by id (the database fills property_id
          // from them, 2027-01-23-property-foundation.sql); the name alone broke when Rent Manager renamed it.
          rm_property_id: Number.isFinite(m.propertyId) && m.propertyId > 0 ? m.propertyId : null,
          rm_unit_id: m.unitId > 0 ? m.unitId : null,
          unit: unitName || null, unit_type: u?.type || null, manager: u?.pm || p.manager || null,
          move_in: m.moveIn, move_out: m.moveOut, notice_date: m.notice,
          eviction: ev.call, eviction_detail: ev.detail, transfer,
          reason_auto: rs.reason, reason_evidence: rs.evidence,
          notes: notes.map((n) => ({ date: n.date, category: n.category, text: clean(n.text).slice(0, 600) })),
          inspection: insp ? slimInsp(insp) : null, unit_inspections: unitInsps.map(slimInsp), reoccupied_on: reoccupied,
          pulled_at: new Date().toISOString(),
        });
      }
    }
    for (const part of chunks(rows, 300)) {
      const { error } = await db.from('compliance_move_outs').upsert(part, { onConflict: 'location_id,lease_id' });
      if (error) throw new Error(`Move-outs could not be kept: ${error.message}`);
    }
    /* A lease whose move-out was taken back in Rent Manager (a scheduled one cancelled) is gone
       from the window it was read in; it goes from here too. */
    const keys = new Set(rows.map((r) => `${r.location_id}|${r.lease_id}`));
    const { data: inWindow } = await readAll<any>(() => db.from('compliance_move_outs').select('location_id, lease_id').gte('move_out', from).lte('move_out', to).order('location_id').order('lease_id'));
    for (const r of inWindow ?? []) {
      if (!keys.has(`${r.location_id}|${r.lease_id}`)) {
        await db.from('compliance_move_outs').delete().eq('location_id', r.location_id).eq('lease_id', r.lease_id);
      }
    }

    // When each technician last used the AppWork app; the make-ready board's read, every half hour, does it too.
    const activityTrouble = await readTechActivity(db);
    if (activityTrouble) issues.push(activityTrouble);

    // The make-ready board takes each unit's inspection from these move-outs; its own next read does it too.
    await tieInspections(db, today).catch((e: any) => console.error(`Compliance: the make-ready units' inspections could not be kept: ${e?.message ?? e}`));

    // Said, never dropped silently: move-outs at a Rent Manager property that isn't a managed one on Administration › Properties.
    if (notManaged) issues.push(`${notManaged} move-out${notManaged === 1 ? ' was' : 's were'} at Rent Manager properties not managed on Administration › Properties (left out on Setup, no longer managed, or not tied yet) and were left out.`);
    const counts = { ...aw.counts, move_outs: rows.length, skipped, not_managed: notManaged, from_day: Number(from.replaceAll('-', '')),
      with_inspection: rows.filter((r) => r.inspection).length, seconds: secondsSince(began) };
    await db.from('compliance_runs').update({ status: 'done', finished_at: new Date().toISOString(), counts, issues }).eq('id', run.id);
    await db.from('compliance_runs').delete().eq('status', 'done')
      .lt('started_at', new Date(Date.now() - KEEP_DONE_DAYS * 86_400_000).toISOString());
    await db.from('compliance_runs').delete().eq('status', 'failed')
      .lt('started_at', new Date(Date.now() - KEEP_FAILED_DAYS * 86_400_000).toISOString());
    return { ok: true, id: run.id, asOf, counts, problems: issues.length };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    await db.from('compliance_runs').update({ status: 'failed', finished_at: new Date().toISOString(), error: msg, issues }).eq('id', run.id);
    return { ok: false, error: msg };
  }
}

const secondsSince = (began: number) => Math.round((Date.now() - began) / 1000);

/**
 * The make-ready units checked one by one against AppWork, kept with the read's own check
 * (counts.aw_check.board): shown on Compliance setup, and each difference emailed to the Overseer
 * (owner, Dec 30 2026). Its own trouble is kept, never thrown.
 */
export async function recordBoardCheck(db: Db, run: RunResult): Promise<RunResult> {
  const check = run.ok ? run.counts?.aw_check as AppworkCheck | undefined : undefined;
  if (!run.ok || !boardConfigured() || !check) return run;
  const counts = { ...run.counts, aw_check: { ...check, board: await checkBoardAgainstAppWork(db) } };
  const { error } = await db.from('compliance_runs').update({ counts }).eq('id', run.id);
  if (error) console.error(`Compliance: the make-ready check could not be kept: ${error.message}`);
  return { ...run, counts };
}

/**
 * How long the whole scheduled job took, kept on its read (counts.job_seconds): the server's five-minute limit
 * is on the job, and the morning's goes on to the make-ready board and Violations after the read (counts.seconds).
 * The Overseer is warned past four minutes (lib/notify/overseer-watch.ts; owner, Dec 24 2026).
 */
export async function recordJobTime(db: Db, run: RunResult, began: number): Promise<void> {
  if (!run.ok) return;
  const { error } = await db.from('compliance_runs').update({ counts: { ...run.counts, job_seconds: secondsSince(began) } }).eq('id', run.id);
  if (error) console.error(`Compliance: how long the read took could not be kept: ${error.message}`);
}

/** What a move-out keeps of an inspection. */
export const slimInsp = (i: Insp) => ({
  id: i.id, template: i.template, status: i.status, state: i.state, assigned_to: i.assignedTo, created_at: i.createdAt, completed_at: i.completedAt,
  items: i.items, no_action: i.noAction, cost_cents: i.costCents, has_charges: i.hasCharges, approved: i.approved, completed_by: i.completedBy,
});

/**
 * The daytime read (owner, Dec 22 2026: AppWork fresher than once a morning): the same read as Refresh,
 * for today, every three hours in the working day (pg_cron, public.trigger_compliance_daytime). It reads
 * the orders not read in full yet, newest first, so the backlog after a change empties within a day or two.
 * The morning read for yesterday is untouched: it looks only for its own ('schedule') run.
 */
export async function runComplianceDaytime(db: Db): Promise<RunResult> {
  return runCompliance(db, { asOf: todayNY(), trigger: 'daytime' });
}

/** The morning: once a day, for yesterday, unless that day is already done. */
export async function runComplianceMorning(db: Db): Promise<RunResult> {
  const asOf = addDays(todayNY(), -1);
  const { data: have } = await db.from('compliance_runs').select('id')
    .eq('as_of', asOf).eq('status', 'done').eq('trigger', 'schedule').limit(1).maybeSingle();
  if (have) return { ok: false, skipped: true, error: `Already read for ${asOf}.` };
  return runCompliance(db, { asOf, trigger: 'schedule' });
}
