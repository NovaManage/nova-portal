/**
 * What the Compliance pages show, read with the signed-in person's own client (row level
 * security applies).
 */
import { todayNY } from '@/lib/dates';
import { holds, isLimited, myPermissions } from '@/lib/permissions/server';
import { actionCounts, addDays, moveOutStatus, tenancyMonths, PROBLEM_REASONS, type MoveOutStatus, type Reason, type OrderState, type WorkOrder } from '@/lib/compliance-core';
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
  portfolio: string; property: string; unit: string | null; unit_type: string | null; manager: string | null;
  move_in: string | null; move_out: string; notice_date: string | null; months: number | null;
  eviction: 'eviction' | 'during_case' | 'no'; eviction_detail: string | null; transfer: boolean;
  reason: Reason; reason_auto: Reason; reason_evidence: string | null; reason_set: Reason | null; reason_note: string | null;
  set_at: string | null; notes: { date: string; category: string; text: string }[];
  inspection: InspLite | null; linked: boolean; unit_inspections: InspLite[];
  /** A new tenant moved into the unit on this day: the inspection question is past. */
  reoccupied_on: string | null;
  status: MoveOutStatus; problem: boolean;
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

const MO_COLS = 'location_id, lease_id, loc, tenant_id, tenant, portfolio, property, unit, unit_type, manager, move_in, move_out, notice_date, '
  + 'eviction, eviction_detail, transfer, reason_auto, reason_evidence, notes, inspection, unit_inspections, reoccupied_on, reason_set, reason_note, inspection_id, set_at';

export type RawMoveOuts = { rows: any[]; insps: Map<number, InspLite> };

/** The move-outs as kept, and the inspections a person linked (read fresh). One read, no settings needed. */
export async function readMoveOuts(db: Db, opts: { since?: string } = {}): Promise<RawMoveOuts> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from('compliance_move_outs').select(MO_COLS).order('move_out', { ascending: false });
    if (opts.since) q = q.gte('move_out', opts.since);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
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
      tenant: r.tenant, portfolio: r.portfolio, property: r.property, unit: r.unit, unit_type: r.unit_type, manager: r.manager,
      move_in: r.move_in, move_out: r.move_out, notice_date: r.notice_date, months: tenancyMonths(r.move_in, r.move_out),
      eviction: r.eviction, eviction_detail: r.eviction_detail, transfer: r.transfer,
      reason, reason_auto: r.reason_auto, reason_evidence: r.reason_evidence, reason_set: r.reason_set, reason_note: r.reason_note,
      set_at: r.set_at, notes: (r.notes ?? []).slice(-5).map((n: any) => ({ ...n, text: String(n.text ?? '').slice(0, 400) })), inspection: insp, linked: r.inspection_id != null,
      unit_inspections: r.unit_inspections ?? [], reoccupied_on: r.reoccupied_on ?? null,
      status, problem: PROBLEM_REASONS.includes(reason),
    };
  });
}

/** Every move-out kept, with where its inspection stands today. */
export async function loadMoveOuts(db: Db, s: ComplianceSettings, opts: { since?: string } = {}): Promise<MoveOut[]> {
  return toMoveOuts(await readMoveOuts(db, opts), todayNY(), s.inspect_days);
}

/* ============================================================ technicians */

/**
 * The technicians' work in one compact read: completed work orders and inspections since a day, and those open now (as
 * the latest good read saw them). Each name once: rows are [name index, created, completed (minutes
 * since 1970), minutes start → done, open].
 */
export type Feed = { n: string[]; r: [number, number | null, number | null, number | null, boolean][] };

export async function loadTechFeed(db: Db, sinceDay = addDays(todayNY(), -400)): Promise<Feed> {
  const { data, error } = await db.rpc('compliance_tech_feed_v3', { p_since: `${sinceDay}T00:00:00Z` });
  if (error) throw new Error(error.message);
  return { n: data?.n ?? [], r: data?.r ?? [] };
}

/** The feed as orders the core can rank. */
export const feedOrders = (feed: Feed): WorkOrder[] => feed.r.map(([t, c, d, w, isOpen], k) => ({
  kind: 'order' as const, orderId: k, propertyId: null, propertyName: '', unitId: null, unitNumber: '', category: '', subcategory: '', description: '',
  priority: null, status: '', state: (isOpen ? 'open' : 'completed') as OrderState, assignedTo: feed.n[t] ?? null, assignedToId: null, assignedToType: 'tech',
  createdAt: c != null ? new Date(c * 60_000).toISOString() : null, assignedAt: null, startedAt: null,
  completedAt: d != null ? new Date(d * 60_000).toISOString() : null, workMinutes: w != null ? Number(w) : null, workFrom: null, detail: true,
}));

/** Who is signed in, checked locally against Supabase's published key: no round trip to Supabase on every page. */
export async function signedIn(db: Db): Promise<string | null> {
  const { data } = await db.auth.getClaims();
  return (data?.claims?.sub as string | undefined) ?? null;
}

/** A technician's job: a work order, or an inspection (AppWork counts both as his work). */
export type TechOrder = { kind: 'order' | 'inspection'; id: number; property: string; unit: string; category: string; description: string; status: string;
  created_at: string | null; completed_at: string | null; work_minutes: number | null };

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
