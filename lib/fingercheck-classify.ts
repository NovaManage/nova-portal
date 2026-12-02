import { dtf } from '@/lib/dates';
/**
 * Whether Fingercheck's checks for a period have been processed yet.
 *
 * On the Preview step — after Fingercheck has computed the checks, before
 * Process is clicked — the check endpoints may already return them. Those
 * are exact figures, and a back-bill built from them is exact too; but they
 * can still change, so a run built on them must not be closed or exported.
 *
 * The checks carry no processed flag of their own. Their detail lines carry
 * ProcessedDate: empty on a preview, a timestamp once processed. A check is
 * PROCESSED only when it has detail lines and every one of them is dated;
 * a check with no details, or with some lines dated and some not, is treated
 * as PREVIEW — the cautious reading, since PREVIEW can never close a run.
 *
 * Pure, so it can be tested with made-up rows.
 */

export type RunMode = 'estimate' | 'preview' | 'actual' | 'mixed';

export type Classification = {
  mode: RunMode;
  checksCount: number;
  detailsCount: number;
  previewRows: number;
  processedRows: number;
  previewChecks: number;
  processedChecks: number;
  /** True when the snapshot predates ProcessedDate being kept at all. */
  legacy: boolean;
};

const dated = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';

export function classifyChecks(data: Record<string, any[]>, storedMode?: string): Classification {
  const checks = data.checks ?? [];
  const details = data.check_details ?? [];
  const previewRows = details.filter((d) => !dated(d.ProcessedDate)).length;
  const processedRows = details.length - previewRows;
  const base = { checksCount: checks.length, detailsCount: details.length,
    previewRows, processedRows };

  if (checks.length === 0) {
    return { ...base, mode: 'estimate', previewChecks: 0, processedChecks: 0, legacy: false };
  }

  /* A snapshot pulled before ProcessedDate was kept has no such field on any
     line. It was stored as actual from checks that had already been paid —
     the only kind there was then — so its stored mode stands. */
  const legacy = details.length > 0 && details.every((d) => !('ProcessedDate' in d));
  if (legacy) {
    const mode = (storedMode === 'actual' ? 'actual' : 'preview') as RunMode;
    return { ...base, mode, legacy, previewChecks: mode === 'preview' ? checks.length : 0,
      processedChecks: mode === 'actual' ? checks.length : 0 };
  }

  const byCheck = new Map<string, { dated: number; undated: number }>();
  for (const d of details) {
    const k = String(d.CheckHeaderID);
    const cur = byCheck.get(k) ?? { dated: 0, undated: 0 };
    if (dated(d.ProcessedDate)) cur.dated += 1; else cur.undated += 1;
    byCheck.set(k, cur);
  }

  let previewChecks = 0;
  let processedChecks = 0;
  for (const c of checks) {
    const s = byCheck.get(String(c.CheckHeaderID));
    // No details, or some lines dated and some not: ambiguous, so preview.
    if (s && s.dated > 0 && s.undated === 0) processedChecks += 1;
    else previewChecks += 1;
  }

  const mode: RunMode = processedChecks === checks.length ? 'actual'
    : previewChecks === checks.length ? 'preview'
    : 'mixed';
  return { ...base, mode, previewChecks, processedChecks, legacy: false };
}

/** Exact figures, from checks, whether or not they have been processed. */
export const fromChecks = (mode: RunMode) => mode === 'actual' || mode === 'preview';

/**
 * Whether the run has checks of Fingercheck's own, read from the pull. Not from the run's mode: the
 * Preview register sets that to 'preview' with no checks at all, and a check held to "the checks" then
 * finds none (owner, Nov 24 2026: an on-call mark held to $0.00 the moment the register was loaded).
 */
export const hasChecks = (fc: { classification?: { mode: RunMode } | null; register?: { used?: boolean } | null } | null | undefined) =>
  Boolean(fc && !fc.register?.used && fromChecks(fc.classification?.mode ?? 'estimate'));

/**
 * Whether a run may be closed or its Rent Manager files produced. A run read
 * from files always may; a run on Fingercheck only once its checks are
 * processed — a preview can still change, and an estimate is an estimate.
 */
export function mayFinalise(run: { input_source?: string | null; run_type?: string | null },
  mode: RunMode | null | undefined): { ok: boolean; reason?: string } {
  const api = run.input_source === 'api' && run.run_type === 'regular';
  if (!api) return { ok: true };
  if (mode === 'actual') return { ok: true };
  return {
    ok: false,
    reason: mode === 'preview'
      ? 'These are preview figures: the payroll is not processed yet. Process it in '
        + 'Fingercheck, pull again, and the run can be closed and exported once it is ACTUAL.'
      : mode === 'mixed'
        ? 'Fingercheck returned some processed checks and some preview checks for this date. '
          + 'Nothing is summed until they agree — pull again once processing has finished.'
        : 'This run is an estimate. It can be closed and exported once the checks are processed '
          + 'and pulled.',
  };
}

export const MODE_LABEL: Record<RunMode, string> = {
  estimate: 'ESTIMATE',
  preview: 'PREVIEW',
  actual: 'ACTUAL',
  mixed: 'MIXED — BLOCKED',
};

/** The hour in New York at a moment, whatever the clocks are doing there. */
export const newYorkHour = (at: Date = new Date()) => Number(dtf('en-US',
  { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(at));

/** The first and last hour in New York at which the morning pull may run. */
export const MORNING_FROM = 7;
export const MORNING_TO = 11;

/**
 * Whether the morning pull may run now: a window, not one hour.
 *
 * It was 7:00 exactly, and the scheduler called once. A call that failed — a
 * refused token, a deploy, a slow Fingercheck — took the whole day's list with
 * it and nobody heard anything until someone asked. The scheduler now calls
 * every hour through the window, and the day's work is guarded once-a-day
 * further in, so a later call sends nothing an earlier one already sent.
 */
export const morningPull = (at: Date = new Date()) => {
  const hour = newYorkHour(at);
  return { hour, may: hour >= MORNING_FROM && hour <= MORNING_TO };
};

const md = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : '');

/**
 * One line saying what a pull found — shown on the run after every pull, so a
 * pull that found no checks says so rather than seeming to do nothing.
 */
export function pullSummary(log: { pulled_at: string; checks_count: number; check_date: string | null;
  check_date_source?: string | null; searched_from?: string | null; searched_to?: string | null }, period?: { starts_on: string; ends_on: string } | null) {
  const at = new Date(log.pulled_at).toLocaleTimeString('en-US',
    { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  const span = period ? ` for ${md(period.starts_on)}–${md(period.ends_on)}` : '';
  const searched = log.searched_from ? ` (looked ${md(log.searched_from)}–${md(log.searched_to)})` : '';
  if (!log.checks_count) {
    return `Pulled ${at}: 0 checks${span}${searched}`
      + `${log.check_date && log.check_date_source === 'upcoming' ? `; Fingercheck has it down to be processed ${md(log.check_date)}` : ''}. `
      + 'Fingercheck returns checks only after processing. Load the Preview register for exact figures.';
  }
  return `Pulled ${at}: ${log.checks_count} checks${span} dated ${md(log.check_date)}, read from the checks themselves.`;
}
