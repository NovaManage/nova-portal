/**
 * Payroll for someone limited to certain properties (owner, Nov 2026): the runs, and on each
 * run the bills and back-charges to their properties, read only. Server only.
 *
 * A run covers every property and person at once, and every payroll table is readable with
 * one's own session only by people with no limit. So for a limited person who may see Pay runs
 * the run is read with the service client after the area check here, worked out exactly as the
 * run's own page works it out, and only the bill lines at their properties (by Payroll short
 * name, as the database's payroll_ok matches) are handed on. Each bill's total is worked out
 * again from those lines (lib/permissions/scope-part partBills), so no figure covers a property
 * that isn't theirs. Pay, time cards, people, checks, the guide and the run's history are never
 * read for them. The time-card reviewer is not affected: she has no Pay runs at all.
 */
import { supabaseAdmin } from '@/lib/supabase/admin';
import { myScope, refusal } from '@/lib/permissions/server';
import { billLinesCents, fromCents, partBills, seesAll, type Scope } from '@/lib/permissions/scope-part';

export type RunLite = {
  id: string; run_type: string; status: string; input_source: string | null; period_id: string | null;
  payroll_periods: { starts_on: string; ends_on: string; process_on: string } | null;
};

/** Said above the runs for someone limited to certain properties. */
export const PART_LEDE = 'You are limited to certain properties: each run opens to the bills and back-charges to your properties.';

/** Only what lists a run: never its notes (typed text) or anything about pay. */
const RUN_COLS = 'id, run_type, status, input_source, period_id, created_at, payroll_periods(starts_on, ends_on, process_on)';

/** The runs (dates and state only), or null for someone with no limit (who reads the pages as before). */
export async function runsPart(sb: any): Promise<RunLite[] | null> {
  const scope = await myScope();
  if (seesAll(scope)) return null;
  if (await refusal(sb, 'payroll.runs', 'view', { part: true })) return [];
  const admin = supabaseAdmin();
  if (!admin) return [];
  const { data } = await admin.from('payroll_runs').select(RUN_COLS).order('created_at', { ascending: false }).limit(400);
  return ((data ?? []) as any[]).map((r) => ({ id: r.id, run_type: r.run_type, status: r.status, input_source: r.input_source ?? null,
    period_id: r.period_id ?? null, payroll_periods: r.payroll_periods ?? null }));
}

export type PartBillLine = { group: string; kind: 'H' | 'D'; shortName: string | null; unit: string | null; gl: string | null; amount: number; comment: string };
export type RunPart = {
  run: RunLite & { label: string };
  /** Each bill to their properties: a header (its total, theirs alone) and its lines. */
  bills: PartBillLine[];
  groups: { key: string; label: string; kind: string }[];
  /** Their bills added up, to the cent. */
  total: number;
  /** Worked out from the estimate: the actual figures aren't in yet. */
  estimate: boolean;
};

/**
 * One run's bills to their properties, `null` for someone with no limit, or 'none' when the
 * run can't be shown (not found, or they may not see Pay runs).
 */
export async function runPart(sb: any, runId: string, scope?: Scope): Promise<RunPart | null | 'none'> {
  const s = scope ?? await myScope();
  if (seesAll(s)) return null;
  if (await refusal(sb, 'payroll.runs', 'view', { part: true })) return 'none';
  const admin = supabaseAdmin();
  if (!admin) return 'none';
  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const whole: any = await computeRunFull(admin, runId);
  if (!whole) return 'none';
  const mine = partBills((whole.result?.bills ?? []) as any[], s);
  const used = new Set(mine.map((b) => b.group));
  const run = whole.run;
  return {
    run: { id: run.id, run_type: run.run_type, status: run.status, input_source: run.input_source ?? null, period_id: run.period_id ?? null,
      payroll_periods: run.payroll_periods ? { starts_on: run.payroll_periods.starts_on, ends_on: run.payroll_periods.ends_on,
        process_on: run.payroll_periods.process_on } : null,
      label: run.payroll_run_types?.label ?? (run.run_type === 'regular' ? 'Contractors & payroll' : 'Commission') },
    // Only the fields a bill line shows; nothing else the engine carries goes to the page.
    bills: mine.map((b) => ({ group: b.group, kind: b.kind, shortName: b.shortName ?? null, unit: b.unit ?? null, gl: b.gl ?? null,
      amount: b.amount, comment: b.kind === 'H' ? '' : String(b.comment ?? '') })),
    groups: ((whole.ref?.groups ?? []) as any[]).filter((g) => used.has(g.key)).map((g) => ({ key: g.key, label: g.label, kind: g.kind })),
    total: fromCents(billLinesCents(mine)),
    estimate: whole.fc?.mode === 'estimate',
  };
}
