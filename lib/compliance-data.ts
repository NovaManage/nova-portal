/**
 * What the Compliance pages show, read with the signed-in person's own client (row level
 * security applies).
 */
import { todayNY } from '@/lib/dates';
import { readAll } from '@/lib/supabase/read-all';
import { holds, isLimited, myPermissions } from '@/lib/permissions/server';
import { actionCounts, addDays, moveOutStatus, tenancyMonths, PROBLEM_REASONS, type MoveOutStatus, type Reason, type Feed, type OrderState, type Span, type WorkOrder } from '@/lib/compliance-core';
import { SETTINGS_DEFAULT, type ComplianceSettings } from '@/lib/compliance-run';

type Db = any;

export type LastRun = { as_of: string; status: string; trigger: string; started_at: string; finished_at: string | null; error: string | null; counts: any; issues: string[] | null };

/** An AppWork move-out inspection, as a move-out keeps it. */
export type InspLite = {
  id: number; template: string; status: string; state: OrderState; assigned_to: string | null;
  /** Items on it, and how many were "no action"; the rest are action items. */
  created_at: string | null; completed_at: string | null; items: number | null; no_action: number | null;
  cost_cents: number | null; has_charges: boolean; approved: boolean; completed_by: string | null;
};


export type MoveOut = {
  key: string; location_id: number; lease_id: number; loc: string; tenant_id: number; tenant: string;
  portfolio: string; property: string;
  /** Its portal property (filled from Rent Manager's PropertyID by the database), for the shared property filter. */
  property_id: string | null;
  unit: string | null; unit_type: string | null; manager: string | null;
  move_in: string | null; move_out: string; notice_date: string | null; months: number | null;
  eviction: 'eviction' | 'during_case' | 'no'; eviction_detail: string | null; transfer: boolean;
  reason: Reason; reason_auto: Reason; reason_evidence: string | null; reason_set: Reason | null; reason_note: string | null;
  set_at: string | null; notes: { date: string; category: string; text: string }[];
  inspection: InspLite | null; linked: boolean; unit_inspections: InspLite[];
  /** A new tenant moved into the unit on this day: the inspection question is past. */
  reoccupied_on: string | null;
  status: MoveOutStatus; problem: boolean;
  /** The unit's Rent Manager UnitID (in location_id), to list it for leasing (owner, Dec 29 2026). */
  rm_unit_id?: number | null;
};

export async function loadSettingsFor(db: Db): Promise<ComplianceSettings> {
  const { data } = await db.from('compliance_settings').select('*').eq('id', true).maybeSingle();
  return { ...SETTINGS_DEFAULT, ...(data ?? {}), since: String(data?.since ?? SETTINGS_DEFAULT.since).slice(0, 10),
    move_out_templates: (data?.move_out_templates ?? []).map(Number), aw_templates: Array.isArray(data?.aw_templates) ? data.aw_templates : [] };
}

export async function lastRuns(db: Db): Promise<{ last: LastRun | null; good: LastRun | null }> {
  /* The runs themselves (their counts and issues cover every property and every area) are read
     with Compliance setup, and never by someone limited to certain properties. Everyone else with
     a Compliance area gets only when data was last read, for the freshness line: until Nov 2026
     someone with only Technicians was told nothing had ever been read. */
  const [limited, perms] = await Promise.all([isLimited(db), myPermissions(db)]);
  if (limited || !holds(perms, 'compliance.settings.reads', 'view')) {
    const { data } = await db.rpc('compliance_run_times');
    const as = (w: string) => {
      const r = (data ?? []).find((x: any) => x.which === w);
      return r ? ({ ...r, error: null, counts: {}, issues: [] } as any) : null;
    };
    return { last: as('last'), good: as('good') };
  }
  const cols = 'as_of, status, trigger, started_at, finished_at, error, counts, issues';
  const [{ data: last }, { data: good }] = await Promise.all([
    db.from('compliance_runs').select(cols).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('compliance_runs').select(cols).eq('status', 'done').order('finished_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  return { last: last ?? null, good: good ?? null };
}

const INSP_COLS = 'inspection_id, template, status, state, assigned_to, created_at_aw, completed_at, num_items, completed_items, total_cost_cents, has_charges, is_approved, completed_by';
export const inspLite = (r: any): InspLite => ({
  id: Number(r.inspection_id), template: r.template ?? '', status: r.status ?? '', state: r.state, assigned_to: r.assigned_to ?? null,
  created_at: r.created_at_aw ?? null, completed_at: r.completed_at ?? null, items: r.num_items ?? null, no_action: r.completed_items ?? null,
  cost_cents: r.total_cost_cents ?? null, has_charges: !!r.has_charges, approved: !!r.is_approved, completed_by: r.completed_by ?? null,
});

const MO_COLS = 'location_id, lease_id, loc, tenant_id, tenant, portfolio, property, property_id, unit, unit_type, manager, move_in, move_out, notice_date, '
  + 'eviction, eviction_detail, transfer, reason_auto, reason_evidence, notes, inspection, unit_inspections, reoccupied_on, reason_set, reason_note, inspection_id, set_at, rm_unit_id';

export type RawMoveOuts = { rows: any[]; insps: Map<number, InspLite> };

/** The move-outs as kept, and the inspections a person linked (read fresh). One read, no settings needed. */
export async function readMoveOuts(db: Db, opts: { since?: string } = {}): Promise<RawMoveOuts> {
  const { data: rows, error } = await readAll<any>(() => {
    let q = db.from('compliance_move_outs').select(MO_COLS).order('move_out', { ascending: false }).order('location_id').order('lease_id');
    if (opts.since) q = q.gte('move_out', opts.since);
    return q;
  });
  if (error) throw new Error(error.message);
  const linked = [...new Set(rows.map((r) => r.inspection_id).filter((x) => x != null))];
  const insps = new Map<number, InspLite>();
  if (linked.length) {
    const { data } = await db.from('compliance_inspections').select(INSP_COLS).in('inspection_id', linked);
    for (const r of data ?? []) insps.set(Number(r.inspection_id), inspLite(r));
  }
  return { rows, insps };
}

/** Each move-out with where its inspection stands today. Pure: the tests and the pages use the same. */
export function toMoveOuts(raw: RawMoveOuts, today: string, inspectDays: number): MoveOut[] {
  return raw.rows.map((r) => {
    const found: any = r.inspection_id != null ? (raw.insps.get(Number(r.inspection_id)) ?? null) : r.inspection ?? null;
    const insp: InspLite | null = found ? { ...found, no_action: found.no_action ?? found.items_done ?? null } : null;
    const status = moveOutStatus({ moveOut: r.move_out }, insp ? { state: insp.state, assignedTo: insp.assigned_to, createdAt: insp.created_at,
      completedAt: insp.completed_at } : null, today, inspectDays);
    const reason: Reason = r.reason_set ?? r.reason_auto;
    return {
      key: `${r.location_id}-${r.lease_id}`, location_id: r.location_id, lease_id: r.lease_id, loc: r.loc, tenant_id: r.tenant_id,
      tenant: r.tenant, portfolio: r.portfolio, property: r.property, property_id: r.property_id ?? null, unit: r.unit, unit_type: r.unit_type, manager: r.manager,
      move_in: r.move_in, move_out: r.move_out, notice_date: r.notice_date, months: tenancyMonths(r.move_in, r.move_out),
      eviction: r.eviction, eviction_detail: r.eviction_detail, transfer: r.transfer,
      reason, reason_auto: r.reason_auto, reason_evidence: r.reason_evidence, reason_set: r.reason_set, reason_note: r.reason_note,
      set_at: r.set_at, notes: (r.notes ?? []).slice(-5).map((n: any) => ({ ...n, text: String(n.text ?? '').slice(0, 400) })), inspection: insp, linked: r.inspection_id != null,
      unit_inspections: r.unit_inspections ?? [], reoccupied_on: r.reoccupied_on ?? null,
      status, problem: PROBLEM_REASONS.includes(reason), rm_unit_id: r.rm_unit_id ?? null,
    };
  });
}

/** Every move-out kept, with where its inspection stands today. */
export async function loadMoveOuts(db: Db, s: ComplianceSettings, opts: { since?: string } = {}): Promise<MoveOut[]> {
  return toMoveOuts(await readMoveOuts(db, opts), todayNY(), s.inspect_days);
}

/* ============================================================ technicians */

export type { Feed } from '@/lib/compliance-core';

export async function loadTechFeed(db: Db, sinceDay = addDays(todayNY(), -400)): Promise<Feed> {
  let { data, error } = await db.rpc('compliance_tech_feed_v4', { p_since: `${sinceDay}T00:00:00Z` });
  // Until scripts/sql/2026-12-22-compliance-open-job-hours.sql is applied: the feed without the timers.
  if (error?.code === 'PGRST202') ({ data, error } = await db.rpc('compliance_tech_feed_v3', { p_since: `${sinceDay}T00:00:00Z` }));
  if (error) throw new Error(error.message);
  return { n: data?.n ?? [], r: data?.r ?? [] };
}

/** When each technician, by name as their work carries it, last used the AppWork app; null is never, no entry is not known. */
export type LastInApp = { at: Record<string, string | null>; readAt: string | null };

export async function loadLastInApp(db: Db): Promise<LastInApp> {
  const { data, error } = await db.from('compliance_tech_activity').select('name, last_activity_at, seen_at').order('tech_id');
  if (error) console.error(`Technicians: the last activity could not be read: ${error.message}`);
  const at: Record<string, string | null> = {};
  // Two technicians AppWork has under one name are one row on the page: the later time is theirs.
  for (const r of data ?? []) if (!at[r.name] || (r.last_activity_at && r.last_activity_at > at[r.name]!)) at[r.name] = r.last_activity_at;
  return { at, readAt: (data ?? []).reduce((a: string | null, r: any) => (!a || r.seen_at > a ? r.seen_at : a), null) };
}

export { feedOrders } from '@/lib/compliance-core';

/** Who is signed in, checked locally against Supabase's published key: no round trip to Supabase on every page. */
export async function signedIn(db: Db): Promise<string | null> {
  const { data } = await db.auth.getClaims();
  return (data?.claims?.sub as string | undefined) ?? null;
}

/** A technician's job: a work order, or an inspection (AppWork counts both as his work). */
export type TechOrder = { kind: 'order' | 'inspection'; id: number; property: string; unit: string; category: string; description: string; status: string;
  created_at: string | null; completed_at: string | null; work_minutes: number | null;
  /** On a work order: the stretches its timers ran (Span in lib/compliance-core). */
  spans?: Span[] | null };

/**
 * The move-outs of the last 60 days and how many need action, by the one rule (lib/compliance-core
 * actionCounts): the module menu and Home read it here, the pages work it out from the same rows.
 * Read with the person's own client, so their property limit applies as on the pages.
 */
export async function complianceNeeds(db: Db) {
  const today = todayNY();
  const [settings, raw] = await Promise.all([loadSettingsFor(db), readMoveOuts(db, { since: addDays(today, -60) })]);
  const rows = toMoveOuts(raw, today, settings.inspect_days)
    .filter((m) => m.move_out <= today && !(m.reoccupied_on && m.reoccupied_on <= today));
  return { today, settings, rows, ...actionCounts(rows, today) };
}
