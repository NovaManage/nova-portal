/**
 * There is always a run open for the fortnight that has started, so the 7:00 AM pull has
 * somewhere to put the time cards, and a commission run for the month that has started.
 *
 * Two things open one. Closing a run opens the next, which is the tidy case. And the
 * calendar opens it anyway at the end of the day payroll is run — a run that is still
 * waiting on its general ledger or its MyCTSavings contribution must not hold up reading
 * tomorrow's time cards, which is exactly what used to happen.
 *
 * The closing run's bills and contractor hours are kept with it either way, for the next
 * run's "more than usual" checks.
 */

import { changeGuideState } from '@/lib/payroll-guide-state';
import { logEvent } from '@/lib/payroll-notify';
import { periodLabel } from '@/lib/payroll';

/** Today in New York, and the minutes past midnight there. */
function nowNY() {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date())) if (x.type !== 'literal') p[x.type] = x.value;
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * The end of the working day, in minutes past midnight in New York. Payroll is run on a
 * Monday; the next fortnight's run opens once that day is over, so the morning pull after
 * it has somewhere to put the new period's time cards.
 */
const END_OF_DAY = 20 * 60;

/**
 * Open the due run of every active run type: Contractors & payroll each fortnight, and
 * Commission each month. Commission used to open only when the month before it was closed,
 * so a month closed before that existed (Sep 2026) left no run open and nothing to open the
 * next one by hand: the owner could not run commissions at all. The calendar now catches
 * either up.
 */
export async function openDueRun(db: any): Promise<string> {
  try {
    const { data: types } = await db.from('payroll_run_types').select('key').eq('active', true).order('sort_order');
    const keys: string[] = (types ?? []).map((t: any) => t.key);
    const said: string[] = [];
    for (const k of keys.length ? keys : ['regular']) {
      const s = await openDueRunOf(db, k);
      if (s) said.push(s);
    }
    return said.join(' ');
  } catch (e: any) {
    return `The due run could not be opened: ${String(e?.message ?? e)}`;
  }
}

/**
 * Open a run for any period of this type that has begun, whether or not the one before it is
 * finished. A period has begun, for this purpose, once the previous period's payroll has
 * been run and that day is over.
 *
 * It looks at every period rather than only the latest, so a tick that never arrived is
 * caught up by the next one instead of leaving a period with nowhere to pull into.
 */
async function openDueRunOf(db: any, runType: string): Promise<string> {
  const what = runType === 'regular' ? 'fortnight' : 'month';
  const name = runType === 'regular' ? 'run' : `${runType} run`;
  try {
    const { day, minutes } = nowNY();
    const { data: periods } = await db.from('payroll_periods')
      .select('id, starts_on, ends_on, process_on, run_type')
      .eq('run_type', runType).order('starts_on');
    if (!periods?.length) return '';
    const { data: runs } = await db.from('payroll_runs').select('id, period_id, input_source')
      .eq('run_type', runType);
    const runOf = new Map<string, any>((runs ?? []).map((r: any) => [r.period_id, r]));

    for (let i = 1; i < periods.length; i++) {
      const p = periods[i], before = periods[i - 1];
      if (runOf.has(p.id)) continue;
      /* The run series carries on from where it actually is, and no further back. Seventeen
         periods from early 2026 never had a run; without this the chain would walk back to
         January and open one of them on every tick. A period is only opened when the one
         before it was really run. */
      const previous = runOf.get(before.id);
      if (!previous) continue;
      /* The day payroll was run for that previous period. Over means over: on the day
         itself it waits for the evening, so nobody is handed a new run mid-payroll. */
      const ran = before.process_on as string;
      if (!(ran < day || (ran === day && minutes >= END_OF_DAY))) continue;

      await keepFigures(db, previous.id).catch(() => null);
      // Time cards come from Fingercheck; commissions have always come from an uploaded file.
      const source = previous.input_source ?? (runType === 'regular' ? 'api' : 'upload');
      const { data: made, error } = await db.from('payroll_runs').insert({ run_type: runType, period_id: p.id,
        input_source: source, created_by: null }).select('id').single();
      if (error || !made) return `The ${name} for ${periodLabel(p)} could not be opened: ${error?.message ?? 'unknown'}.`;
      await logEvent(db, made.id, null, 'start', 'opened',
        `Opened by the calendar: payroll for ${periodLabel(before)} was run ${ran}, so this ${what}’s ${name} is open`);
      return `The ${name} for ${periodLabel(p)} is open.`;
    }

    /* The pay calendar has run out: the last period with a run has been processed and
       there is no period after it. Said rather than passed over, because the symptom
       otherwise is time cards quietly going nowhere. */
    const last = periods[periods.length - 1];
    if (runOf.has(last.id) && (last.process_on as string) < day) {
      return `The ${runType === 'regular' ? 'pay' : runType} calendar ends at ${periodLabel(last)}. Add the next periods under Setup → `
        + `Codes & units → Calendar, or no ${name} can be opened for the ${what} after it.`;
    }
    return '';
  } catch (e: any) {
    return `The due ${name} could not be opened: ${String(e?.message ?? e)}`;
  }
}

/** `readDb` reads the closed run's figures when the person's own session may not read its pay snapshots. */
export async function openNextRun(db: any, closedRunId: string, userId: string | null, readDb: any = db): Promise<string> {
  try {
    const { data: run } = await db.from('payroll_runs')
      .select('id, run_type, input_source, payroll_periods(starts_on, ends_on)').eq('id', closedRunId).maybeSingle();
    if (!run?.payroll_periods) return '';
    await keepFigures(db, closedRunId, readDb);
    const { data: period } = await db.from('payroll_periods').select('id, starts_on, ends_on')
      .eq('run_type', run.run_type).gt('starts_on', run.payroll_periods.ends_on)
      .order('starts_on').limit(1).maybeSingle();
    if (!period) return 'There is no next period set up to open a run for.';
    const { data: existing } = await db.from('payroll_runs').select('id').eq('run_type', run.run_type)
      .eq('period_id', period.id).maybeSingle();
    if (existing) return '';
    const { data: made, error } = await db.from('payroll_runs').insert({ run_type: run.run_type, period_id: period.id,
      input_source: run.input_source ?? 'api', created_by: null }).select('id').single();
    if (error || !made) return `The next run (${periodLabel(period)}) could not be opened: ${error?.message ?? 'unknown'}.`;
    await logEvent(db, made.id, userId, 'start', 'opened', `Opened when the ${periodLabel(run.payroll_periods)} run closed`);
    return `The run for ${periodLabel(period)} is open.`;
  } catch (e: any) {
    return `The next run could not be opened: ${String(e?.message ?? e)}`;
  }
}

/** Bills and contractor hours of a run, kept on its guide state. */
export async function keepFigures(db: any, runId: string, readDb: any = db) {
  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  // Only bills and hours are kept: nobody's pay goes on the state.
  const full = await computeRunFull(readDb, runId);
  if (!full) return;
  const hours: Record<string, number> = {};
  for (const l of full.result.lines ?? []) hours[l.employee] = Math.round(((hours[l.employee] ?? 0) + Number(l.effectiveHours ?? l.hours ?? 0)) * 100) / 100;
  const bills: Record<string, number> = {};
  for (const b of (full.result.bills ?? []).filter((x: any) => x.kind === 'H')) bills[b.group] = Number(b.amount);
  /* The guide's row holds typed notes, so it is readable (and an update of it takes) with one's own
     session only with every pay figure: written with the reader's client, which the caller checked. */
  await changeGuideState(readDb, runId, (state) => { state.figures = { bills, hours }; });
}
