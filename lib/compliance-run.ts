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
import { appworkConfigured, awInspections, awInspectionTemplates, awOrder, awOrders, awProperties, inBatches, AppworkError } from '@/lib/appwork';
import { todayNY } from '@/lib/dates';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import {
  addDays, classifyEviction, clean, d10, findInspection, fold, isMoveOutTemplate, isTransfer,
  moveOutPlaces, normalizeOrder, timeOf, timerSpans, readReason, samePlace, toInspection, unitKey,
  type Eviction, type Insp, type LeaseLite, type LocKey, type Note, type WorkOrder,
} from '@/lib/compliance-core';

type Db = any;

const STALE_MS = 6 * 60_000;
const KEEP_FAILED_DAYS = 14;
/** How far back the work orders are listed. An order open longer than this is not seen. */
const ORDER_DAYS = 400;
/** Orders read in full per run (for their timers and assignment times); the rest next run. */
const DETAIL_CAP = 600;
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
  | { ok: true; id: string; asOf: string; counts: Record<string, number>; problems: number }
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
  units: Map<number, { name: string; type: string; pm: string }>;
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
  const units = new Map<number, { name: string; type: string; pm: string }>();
  for (const u of await rm.getAll('Units', id, { fields: 'UnitID,Name,UnitTypeID,UserDefinedValues', embeds: 'UserDefinedValues' })) {
    const v = ((u.UserDefinedValues ?? []) as any[]).find((x) => /^property\s*manager$/i.test(clean(x.Name)));
    const pm = clean(v?.Value);
    units.set(Number(u.UnitID), { name: clean(u.Name), type: types.get(Number(u.UnitTypeID)) ?? '', pm: /not a valid/i.test(pm) ? '' : pm });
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
  : Promise<{ inspections: Insp[]; counts: Record<string, number> }> {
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
  const tpl: Record<string, number> = {};
  for (const i of all) tpl[i.template || '(none)'] = (tpl[i.template || '(none)'] ?? 0) + 1;
  issues.push(`Inspections: ${all.length} found, ${inspections.length} on the move-out template. AppWork: ${got.probes.map((p) => p.label).join(', ')}. `
    + `Templates found: ${Object.entries(tpl).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`);

  return { inspections, counts: { aw_inspections: inspections.length } };
}

/** Every AppWork work order of the last 400 days: the technicians' work. */
async function readOrders(db: Db, props: { id: number }[], today: string, issues: string[]): Promise<{ orders: WorkOrder[]; counts: Record<string, number> }> {
  const from = addDays(today, -ORDER_DAYS);
  const lists = await inBatches(props, 6, (p) => awOrders(p.id, from, today));
  const listed = new Map<number, any>();
  for (const rows of lists) for (const o of rows) if (o?.id != null) listed.set(Number(o.id), o);

  // What was read in full before is kept: a completed order does not change.
  const { data: have } = await db.from('compliance_work_orders')
    .select('order_id, detail, assigned_at, started_at, work_minutes, work_from, timing_raw, state, seen_at');
  const kept = new Map<number, any>((have ?? []).map((r: any) => [Number(r.order_id), r]));

  // Read in full once it is completed (for when the tech started it); a completed order does not change.
  const wants = [...listed.values()].filter((o) => {
    const k = kept.get(Number(o.id));
    const n = normalizeOrder(o);
    return n.state === 'completed' && !k?.detail;
  });
  // Newest first, so a backlog fills in from today backwards.
  wants.sort((a, b) => String(b.completed_at ?? b.created_at ?? '').localeCompare(String(a.completed_at ?? a.created_at ?? '')));
  /* An open order assigned to a technician is read in full on every run, for its timers: the hours he
     worked on a job he has not finished count on the days he worked it (owner, Dec 3 2026). It changes
     until it is done, so it is never marked read in full; once completed it is read once more as above. */
  const openWants = [...listed.values()].filter((o) => { const n = normalizeOrder(o); return n.state === 'open' && !!n.assignedTo; })
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  if (openWants.length > OPEN_DETAIL_CAP) issues.push(`${openWants.length - OPEN_DETAIL_CAP} open AppWork orders were not read for their timers this time.`);
  const batch = [...wants.slice(0, DETAIL_CAP), ...openWants.slice(0, OPEN_DETAIL_CAP)];
  const details = new Map<number, any>();
  await inBatches(batch, 8, async (o) => {
    try { details.set(Number(o.id), await awOrder(Number(o.id))); } catch { /* read next run */ }
  });
  if (wants.length > batch.length) issues.push(`${wants.length - batch.length} AppWork orders still to be read in full; the next runs read them.`);

  const orders: WorkOrder[] = [];
  const rows: any[] = [];
  const seen = new Date().toISOString();
  for (const o of listed.values()) {
    const d = details.get(Number(o.id));
    const n = normalizeOrder(o, d);
    const k = kept.get(n.orderId);
    if (!d && k?.detail) {
      n.detail = true;
      n.assignedAt = n.assignedAt ?? k.assigned_at; n.startedAt = n.startedAt ?? k.started_at;
      // Worked out again from the events kept, so a change in how the time is read reaches every order.
      const t = Array.isArray(k.timing_raw) ? timeOf(k.timing_raw, { completed_at: n.completedAt }) : null;
      n.startedAt = t?.startedAt ?? n.startedAt;
      n.workMinutes = t ? t.minutes : (k.work_minutes != null ? Number(k.work_minutes) : null); n.workFrom = t ? t.from : k.work_from;
    }
    orders.push(n);
    const timing = d ? (Array.isArray(d.events) ? d.events : [])
      .filter((e: any) => /timer|time|start|progress|assign|complet/i.test(String(e?.event_name ?? '')))
      .map((e: any) => { const { attachments, ...rest } = e ?? {}; return rest; }) : k?.timing_raw ?? null;
    // An open order read for its timers is not "read in full": that is kept for its read once completed.
    if (n.state !== 'completed') n.detail = false;
    /* Its timers' stretches, finished or not: hours worked are counted day by day from them (owner, Dec 3
       2026). Worked out again from the events kept on every run, as the time to done is. A timer never
       stopped runs to completion on a finished job, and to the moment it was read on an open one. */
    const spans = (n.state === 'open' || n.state === 'completed') && Array.isArray(timing)
      ? timerSpans(timing, n.state === 'completed' ? n.completedAt : d ? seen : (k?.seen_at ?? seen)) : null;
    n.spans = spans;
    rows.push({
      order_id: n.orderId, property_id: n.propertyId, property_name: n.propertyName, unit_id: n.unitId, unit_number: n.unitNumber,
      category: n.category, subcategory: n.subcategory, description: n.description, priority: n.priority, status: n.status, state: n.state,
      assigned_to: n.assignedTo, assigned_to_id: n.assignedToId, assigned_to_type: n.assignedToType,
      created_at_aw: n.createdAt, assigned_at: n.assignedAt, started_at: n.startedAt, completed_at: n.completedAt,
      work_minutes: n.workMinutes, work_from: n.workFrom, detail: n.detail, timing_raw: timing, work_spans: spans, seen_at: seen,
    });
  }
  for (const part of chunks(rows, 500)) {
    const { error } = await db.from('compliance_work_orders').upsert(part, { onConflict: 'order_id' });
    if (error) throw new Error(`AppWork orders could not be kept: ${error.message}`);
  }
  const statuses: Record<string, number> = {};
  for (const o of orders) statuses[o.status || '(none)'] = (statuses[o.status || '(none)'] ?? 0) + 1;
  const counts = {
    aw_properties: props.length, aw_orders: orders.length, aw_open: orders.filter((o) => o.state === 'open').length,
    aw_read_in_full: details.size, aw_timed: orders.filter((o) => o.workMinutes != null).length,
  };
  issues.push(`AppWork statuses seen: ${Object.entries(statuses).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  return { orders, counts };
}

/* ================================================================= a run */

export async function runCompliance(db: Db, opts: { asOf?: string; trigger: 'schedule' | 'refresh'; by?: string | null }): Promise<RunResult> {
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
      const ord = await readOrders(db, props, today, issues);
      return { ...side, orders: ord.orders, counts: { ...side.counts, ...ord.counts } };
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
    }, { patient: opts.trigger === 'schedule' });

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
        /* Let again: a new tenant moved into the unit on or after this move-out, by today. The
           inspection question is past then; the move-out still counts for why tenants leave. */
        const reoccupied = m.unitId > 0 ? L.moveIns.filter((x) => x.unitId === m.unitId && x.tenantId !== m.tenantId && x.moveIn
          && x.moveIn >= m.moveOut && x.moveIn <= today).map((x) => x.moveIn!).sort()[0] ?? null : null;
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
    const { data: inWindow } = await db.from('compliance_move_outs').select('location_id, lease_id').gte('move_out', from).lte('move_out', to);
    for (const r of inWindow ?? []) {
      if (!keys.has(`${r.location_id}|${r.lease_id}`)) {
        await db.from('compliance_move_outs').delete().eq('location_id', r.location_id).eq('lease_id', r.lease_id);
      }
    }

    // Said, never dropped silently: move-outs at a Rent Manager property that isn't a managed one on Administration › Properties.
    if (notManaged) issues.push(`${notManaged} move-out${notManaged === 1 ? ' was' : 's were'} at Rent Manager properties not managed on Administration › Properties (left out on Setup, no longer managed, or not tied yet) and were left out.`);
    const counts = { ...aw.counts, move_outs: rows.length, skipped, not_managed: notManaged, from_day: Number(from.replaceAll('-', '')),
      with_inspection: rows.filter((r) => r.inspection).length };
    await db.from('compliance_runs').update({ status: 'done', finished_at: new Date().toISOString(), counts, issues }).eq('id', run.id);
    await db.from('compliance_runs').delete().eq('status', 'done').eq('as_of', asOf).neq('id', run.id);
    await db.from('compliance_runs').delete().eq('status', 'failed')
      .lt('started_at', new Date(Date.now() - KEEP_FAILED_DAYS * 86_400_000).toISOString());
    return { ok: true, id: run.id, asOf, counts, problems: issues.length };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    await db.from('compliance_runs').update({ status: 'failed', finished_at: new Date().toISOString(), error: msg, issues }).eq('id', run.id);
    return { ok: false, error: msg };
  }
}

/** What a move-out keeps of an inspection. */
export const slimInsp = (i: Insp) => ({
  id: i.id, template: i.template, status: i.status, state: i.state, assigned_to: i.assignedTo, created_at: i.createdAt, completed_at: i.completedAt,
  items: i.items, no_action: i.noAction, cost_cents: i.costCents, has_charges: i.hasCharges, approved: i.approved, completed_by: i.completedBy,
});

/** The morning: once a day, for yesterday, unless that day is already done. */
export async function runComplianceMorning(db: Db): Promise<RunResult> {
  const asOf = addDays(todayNY(), -1);
  const { data: have } = await db.from('compliance_runs').select('id')
    .eq('as_of', asOf).eq('status', 'done').eq('trigger', 'schedule').limit(1).maybeSingle();
  if (have) return { ok: false, skipped: true, error: `Already read for ${asOf}.` };
  return runCompliance(db, { asOf, trigger: 'schedule' });
}
