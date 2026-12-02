/**
 * Closing a run by itself once nothing is outstanding (owner, Nov 24 2026: "If nothing is outstanding
 * till step 13 Close the run, the run should close automatically and note the automatic close").
 *
 * Called by the payroll watcher with the service client, on the run's guide as it stands. It closes only
 * when every step from 1 to 12 is done or skipped — the bills paid included, though a person may close
 * before they are — and the close step's own gate passes: the checks processed, the MyCTSavings
 * contribution submitted, the export uploaded (or Step 4 passed), exactly what a person closing needs.
 * The run's history says it closed by itself, and the close step says so. Server only; not an action.
 */

import { logEvent } from '@/lib/payroll-notify';
import { changeGuideState } from '@/lib/payroll-guide-state';

/** Whether a run's steps leave nothing outstanding: pure, for the watcher and the tests. */
export function nothingOutstanding(steps: { key: string; status: string; gate?: { ok: boolean } }[]): boolean {
  const close = steps.find((s) => s.key === 'close');
  if (!close || close.status === 'done' || !close.gate?.ok) return false;
  return steps.every((s) => s.key === 'close' || s.status === 'done' || s.status === 'skipped');
}

export async function autoCloseIfDone(db: any, run: { id: string; status: string }, guide: any): Promise<string | null> {
  if (run.status === 'closed' || !guide || guide.closed || guide.demo) return null;
  if (!nothingOutstanding(guide.steps ?? [])) return null;
  /* The same MyCTSavings rule the Close button applies (lib/payroll-run-actions ctsavingsMissing). */
  const [{ data: up }, { data: g }] = await Promise.all([
    db.from('payroll_ctsavings_uploads').select('id').eq('run_id', run.id).limit(1),
    db.from('payroll_run_guide').select('state').eq('run_id', run.id).maybeSingle(),
  ]);
  if (!up?.length && !(g as any)?.state?.steps?.entry?.override) return null;

  const at = new Date().toISOString();
  /* Only an open run is closed: a person closing it at the same moment wins, and nothing is written twice. */
  const { data: took, error } = await db.from('payroll_runs').update({ status: 'closed', closed_at: at })
    .eq('id', run.id).neq('status', 'closed').select('id');
  if (error) return `Could not close: ${error.message}`;
  if (!took?.length) return null;
  await changeGuideState(db, run.id, (s) => { s.autoClosed = { at }; });
  await logEvent(db, run.id, null, 'close', 'auto_close', 'Closed automatically: every step was done and nothing was outstanding');
  const { openNextRun } = await import('@/lib/payroll-next-run');
  const next = await openNextRun(db, run.id, null, db).catch(() => '');
  return `closed${next ? `; ${next}` : ''}`;
}
