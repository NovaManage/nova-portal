/**
 * Reads one person's time card for a run's pay period (lib/payroll-timecard builds it).
 *
 * Live from Fingercheck when the portal is connected to it: the person's punches, paid hours and
 * absence requests by Employee Number, and the period's schedule, all at once, each waiting at most
 * a few seconds (owner, Nov 2026: the card opens in about three). Whatever Fingercheck does not
 * answer in time comes from the run's latest pull instead, and the card says which. Without a
 * connection (the test project) the whole card is the latest pull's.
 *
 * Server only. Called after the caller's own gate (lib/payroll-timecard-actions); reads with the
 * client it is given (the service client), and returns hours only.
 */

import { fingercheckConfigured, fingercheckGet } from '@/lib/fingercheck';
import { buildTimeCard, punchesFromTimeCards, type TimeCard } from '@/lib/payroll-timecard';
import { personName } from '@/lib/payroll-words';
import { exactIlike } from '@/lib/like';

/** How long the card waits for each Fingercheck call before using the pull for that part. */
const LIVE_WAIT_MS = 6_000;

const names = (list: any[] | null | undefined) =>
  Object.fromEntries((list ?? []).map((c: any) => [String(c.Code ?? '').trim(), String(c.Description ?? '').trim()])
    .filter(([k, v]) => k && v));

/** Was this run sent to this reviewer's email for review? The reviewer's gate on everything about a run. */
export async function sentToReviewer(db: any, runId: string, email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const { data } = await db.from('payroll_exception_sends').select('id')
    .eq('run_id', runId).eq('is_test', false).ilike('to_email', exactIlike(email)).limit(1);
  return Boolean(data?.length);
}

/**
 * The run, its pay period and one person on it, as its latest pull knows them. Only someone on the run:
 * neither the card nor a punch change is ever a way to reach anyone else.
 */
export async function runPerson(db: any, runId: string, employeeId: string): Promise<
  { ok: true; status: string; start: string; end: string; snap: any; employee: { id: string; number: string; name: string } }
  | { ok: false; error: string }> {
  const [{ data: run }, { data: snap }] = await Promise.all([
    db.from('payroll_runs').select('id, status, payroll_periods(starts_on, ends_on)').eq('id', runId).maybeSingle(),
    db.from('payroll_fc_snapshots')
      .select('id, pulled_at, employees:data->employees, cc1:data->cost_centers_1, cc2:data->cost_centers_2, jobs:data->jobs')
      .eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!run) return { ok: false, error: 'That pay run was not found.' };
  const start: string | undefined = run.payroll_periods?.starts_on;
  const end: string | undefined = run.payroll_periods?.ends_on;
  if (!start || !end) return { ok: false, error: 'The run’s pay period could not be read.' };
  if (!snap) return { ok: false, error: 'Fingercheck has not been read for this run yet, so the portal does not know who is on it.' };
  const e = (snap.employees ?? []).find((x: any) => String(x.EmployeeID) === String(employeeId));
  if (!e) return { ok: false, error: 'That person is not on this run’s time cards.' };
  return { ok: true, status: String(run.status ?? ''), start, end, snap,
    employee: { id: String(e.EmployeeID), number: String(e.EmployeeNumber ?? '').trim(), name: personName(e.LastFirst) } };
}

/** Why a live read did not give a list, in plain words: what Fingercheck answered, never its data. */
export function liveWhy(r: { status: number | null; body: unknown }): string {
  const b: any = r.body;
  if (r.status == null) return `Fingercheck did not answer${b?.error ? ` (${String(b.error).slice(0, 160)})` : ''}`;
  if (r.status < 200 || r.status >= 300) return `Fingercheck answered ${r.status}${b?.error ? `: ${String(b.error).slice(0, 160)}` : ''}`;
  return `Fingercheck answered, but not with a list of punches${b?.shape ? ` (it sent: ${b.shape})` : ''}`;
}

/**
 * One person's punches for a range, read live from Fingercheck: its time-card rows (what its own Time Card
 * shows, hand-added punches included) and the raw clock data, at once, merged. The rows, or why there are none.
 */
export async function livePunches(employeeNumber: string, start: string, end: string, waitMs = LIVE_WAIT_MS): Promise<
  { rows: any[] | null; why: string | null }> {
  if (!fingercheckConfigured() || !employeeNumber) return { rows: null, why: 'The portal is not connected to Fingercheck here' };
  const q = { startDate: start, endDate: end, employeeNumber };
  const [cards, raw] = await Promise.all([
    fingercheckGet('tc_cards', 'v1/Reports/GetAllTimeCardsForDateRangeByEmployeeNumber', q, 'GET', waitMs),
    fingercheckGet('tc_raw', 'v1/Reports/GetAllTimeCardRawDataForDateRangeByEmployeeNumber', q, 'GET', waitMs),
  ]);
  const ok = (r: { status: number | null; body: unknown }) => Boolean(r.status && r.status >= 200 && r.status < 300 && Array.isArray(r.body));
  if (!ok(cards) && !ok(raw)) return { rows: null, why: liveWhy(cards) };
  /* The time card alone when Fingercheck sends it: the raw data keeps sending punches that were deleted or
     changed (owner, Nov 23 2026, seen before too), so mixing it in would bring them back. Raw only as a fallback. */
  if (ok(cards)) return { rows: punchesFromTimeCards(cards.body as any[]), why: null };
  return { rows: raw.body as any[], why: null };
}

export async function readTimeCard(db: any, runId: string, employeeId: string): Promise<
  { ok: true; card: TimeCard } | { ok: false; error: string }> {
  const rp = await runPerson(db, runId, employeeId);
  if (rp.ok === false) return { ok: false, error: rp.error };
  const { start, end, snap, employee } = rp;

  /* The latest pull's copy of one part, read only when it is needed. */
  const fromPull = async (part: 'raw_punches' | 'paid_hours' | 'absences' | 'schedules') => {
    const { data } = await db.from('payroll_fc_snapshots').select(`part:data->${part}`).eq('id', snap.id).maybeSingle();
    return ((data as any)?.part ?? []) as any[];
  };

  const gaps: string[] = [];
  const parts: Record<'raw' | 'paid' | 'absences' | 'schedules', any[]> = { raw: [], paid: [], absences: [], schedules: [] };
  let source: 'live' | 'pull' = 'pull';
  let readAt: string | null = snap.pulled_at ?? null;
  let liveProblem: string | null = null;

  if (fingercheckConfigured() && employee.number) {
    const one = { startDate: start, endDate: end, employeeNumber: employee.number };
    const calls = [
      ['paid', 'tc_paid', 'v1/Reports/GetAllPaidHoursForDateRangeByEmployeeNumber', one, 'paid_hours', 'paid hours'],
      ['absences', 'absences', 'v1/Reports/GetAllAbsenceRequestsForDateRangeByEmployeeNumber', one, 'absences', 'absences'],
      ['schedules', 'schedules', 'v1/Reports/GetSchedulesByDate', { startDate: start, endDate: end }, 'schedules', 'schedule'],
    ] as const;
    const [punches, results] = await Promise.all([
      livePunches(employee.number, start, end),
      Promise.all(calls.map(([, key, path, q]) => fingercheckGet(key, path, q as any, 'GET', LIVE_WAIT_MS))),
    ]);
    source = 'live';
    readAt = new Date().toISOString();
    if (punches.rows) parts.raw = punches.rows;
    else { gaps.push('punches'); liveProblem = punches.why; parts.raw = await fromPull('raw_punches'); }
    await Promise.all(calls.map(async ([slot, , , , pullPart, words], i) => {
      const r = results[i];
      if (r.status && r.status >= 200 && r.status < 300 && Array.isArray(r.body)) { parts[slot] = r.body as any[]; return; }
      gaps.push(words);
      parts[slot] = await fromPull(pullPart);
    }));
    // The punches are the card: if they did not come live, the card is the pull's, and says so.
    if (gaps.includes('punches')) { source = 'pull'; readAt = snap.pulled_at ?? null; }
  } else {
    [parts.raw, parts.paid, parts.absences, parts.schedules] = await Promise.all(
      (['raw_punches', 'paid_hours', 'absences', 'schedules'] as const).map(fromPull));
  }

  const card = buildTimeCard({
    employee, start, end, raw: parts.raw, paid: parts.paid, absences: parts.absences, schedules: parts.schedules,
    names: { departments: names(snap.cc1), positions: names(snap.cc2), jobs: names(snap.jobs) },
    source, readAt, gaps: source === 'live' ? gaps : [], liveProblem,
  });
  return { ok: true, card };
}
