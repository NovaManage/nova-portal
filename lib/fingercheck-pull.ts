/**
 * Pulling one pay period from Fingercheck into a run.
 *
 * Every pull is a snapshot: the filtered responses, stored with the time they
 * were pulled and never overwritten. The run reads the latest one. An earlier
 * snapshot is kept because once the checks exist, the estimate it held is
 * what the actual figures are compared against.
 *
 * Reads only, through the GET-only client, and nothing personal survives the
 * client's filter — so nothing personal reaches a snapshot.
 */

import { fingercheckGet } from '@/lib/fingercheck';
import { classifyChecks, pullSummary } from '@/lib/fingercheck-classify';
import { logEvent } from '@/lib/payroll-notify';
import { carriedHours, carriedWindow, payWithField, payWithSays, type CarriedMeta } from '@/lib/fingercheck-carried';
import { withPaidEmployees } from '@/lib/fingercheck-inputs';

export type SnapshotData = Record<string, any[]>;

const iso = (s: string | null | undefined) => (s ? String(s).slice(0, 10) : null);
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** "12/21/2026" → "2026-12-21". */
const fromUsDate = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? '').trim());
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};

/**
 * This period's checks, and the date they carry.
 *
 * No single date is trusted: Fingercheck's upcoming list said 10/26 for a
 * payroll whose checks are dated 10/27. So the checks written in the ten days
 * after the period are fetched, and only those whose own PeriodBegin and
 * PeriodEnd are this period are kept; the check date is the one on them. The
 * upcoming list only says when they are expected, until they exist — and the
 * API returns checks only once a payroll is processed.
 */
async function checksFor(start: string, end: string, errors: string[]) {
  const up = await fingercheckGet('upcoming', 'v1/payroll/GetUpcomingPayrolls');
  let expected: string | null = null;
  if (up.status === 200 && Array.isArray(up.body)) {
    const hit = (up.body as any[]).find((p) => iso(p.StartDate) === start && iso(p.EndDate) === end);
    if (hit) expected = fromUsDate(hit.Code);
  } else errors.push(`upcoming: HTTP ${up.status ?? 'no response'}`);

  const from = addDays(end, 1), to = addDays(end, 10);
  const r = await fingercheckGet('checks', 'v1/Reports/GetAllPayrollChecksForDateRange', { startDate: from, endDate: to });
  let mine: any[] = [];
  if (r.status === 200 && Array.isArray(r.body)) {
    mine = (r.body as any[]).filter((c) => iso(c.PeriodBegin) === start && iso(c.PeriodEnd) === end);
  } else errors.push(`checks: HTTP ${r.status ?? 'no response'}`);
  const dates = [...new Set(mine.map((c) => iso(c.CheckDate)).filter(Boolean) as string[])].sort();
  return { checks: mine, dates, checkDate: dates[0] ?? null, expected, from, to,
    upcoming: (Array.isArray(up.body) ? up.body : []) as any[] };
}

/**
 * Everything one run needs, pulled and stored as a snapshot.
 *
 * `sb` is whichever client the caller has: a person's session for the button,
 * the service-role client for the morning job.
 */
export async function pullFingercheckForRun(sb: any, runId: string, opts: {
  trigger: 'button' | 'cron'; userId?: string | null;
}) {
  const { data: run, error } = await sb.from('payroll_runs')
    .select('id, run_type, status, payroll_periods(starts_on, ends_on)')
    .eq('id', runId).maybeSingle();
  if (error || !run) return { ok: false as const, error: error?.message ?? 'No such run.' };
  if (run.run_type !== 'regular') {
    return { ok: false as const, error: 'Only contractors & payroll runs pull from Fingercheck.' };
  }

  /* The period is readable with one's own session only with all pay: a caller without it passes
     the reader's client. Missing, it is said rather than read as a crash. */
  if (!run.payroll_periods) return { ok: false as const, error: 'The run’s pay period could not be read.' };
  const start: string = run.payroll_periods.starts_on;
  const end: string = run.payroll_periods.ends_on;
  const errors: string[] = [];
  const data: SnapshotData = {};
  const counts: Record<string, number> = {};

  const found = await checksFor(start, end, errors);
  data.upcoming = found.upcoming ?? [];
  const checkDate = found.checkDate;

  const range = { startDate: start, endDate: end };
  const calls: [string, string, Record<string, string>?][] = [
    ['paid_hours', 'v1/Reports/GetAllPaidHoursForDateRange', range],
    ['rates', 'v1/Reports/GetEmployeeActiveRates', range],
    ['rates_by_start', 'v1/Reports/GetEmployeeRatesByStartDate', { startDate: start }],
    ['employees', 'v1/Employees/GetAllActiveEmployees'],
    ['raw_punches', 'v1/Reports/GetAllTimeCardRawDataForDateRange', range],
    ['absences', 'v1/Reports/GetAbsenceRequestsByDate', range],
    ['schedules', 'v1/Reports/GetSchedulesByDate', range],
    ['jobs', 'v1/Sync/GetJobList'],
    ['cost_centers_1', 'v1/Sync/GetCostCenterList', { level: '1' }],
    ['cost_centers_2', 'v1/Sync/GetCostCenterList', { level: '2' }],
  ];
  /* The checks before this one: an estimate's employer tax is each person's
     ratio on their last processed check, and a salaried person with no rate
     on file is estimated at what that check paid them. */
  const before = checkDate ?? addDays(end, 1);
  calls.push(['prior_checks', 'v1/Reports/GetAllPayrollChecksForDateRange',
    { startDate: addDays(before, -45), endDate: addDays(before, -1) }]);

  for (const [key, path, query] of calls) {
    // prior_* read through the same keep-lists as their present-day namesakes.
    const filterKey = key.replace(/^prior_/, '');
    const r = await fingercheckGet(filterKey, path, query ?? {});
    if (r.status !== 200 || !Array.isArray(r.body)) {
      errors.push(`${key}: HTTP ${r.status ?? 'no response'}`);
      data[key] = [];
    } else data[key] = r.body as any[];
    counts[key] = data[key].length;
  }

  /* This period's checks, as found above, and their lines — only the lines of
     those checks, not of anything else dated the same day. */
  data.checks = found.checks;
  counts.checks = found.checks.length;
  if (found.dates.length) {
    const ids = new Set(found.checks.map((c: any) => String(c.CheckHeaderID)));
    const lines: any[] = [];
    for (const d of found.dates) {
      const r = await fingercheckGet('check_details', 'v1/Reports/GetAllPayrollCheckDetailsForDateRange',
        { startDate: d, endDate: d });
      if (r.status !== 200 || !Array.isArray(r.body)) errors.push(`check_details: HTTP ${r.status ?? 'no response'}`);
      else lines.push(...(r.body as any[]).filter((x) => ids.has(String(x.CheckHeaderID))));
    }
    data.check_details = lines;
    counts.check_details = lines.length;
  }

  /* The last processed check before this one — its earnings and deductions
     only. Before a payroll is processed it is the early warning for a
     retirement deduction that should, or should not, be there. */
  const lastDate = (data.prior_checks ?? []).map((c: any) => String(c.CheckDate ?? '').slice(0, 10))
    .filter(Boolean).sort().pop();
  if (lastDate) {
    const r = await fingercheckGet('check_details', 'v1/Reports/GetAllPayrollCheckDetailsForDateRange',
      { startDate: lastDate, endDate: lastDate });
    if (r.status !== 200 || !Array.isArray(r.body)) {
      errors.push(`last_check_details: HTTP ${r.status ?? 'no response'}`);
      data.last_check_details = [];
    } else {
      data.last_check_details = (r.body as any[]).filter((d) => d.RecordType === 'D' || d.RecordType === 'E');
    }
    counts.last_check_details = data.last_check_details.length;
  }

  /* Earlier punches this run pays: adjustments to a past period marked "Pay with payroll" for it
     (lib/fingercheck-carried). Only what this run pays is kept, not the three months read. A
     failure here is said on the run and holds nothing: the period's own figures still stand. */
  {
    const w = carriedWindow(start);
    const hit = (found.upcoming ?? []).find((p: any) => iso(p.StartDate) === start && iso(p.EndDate) === end) ?? null;
    const [h, c] = [
      await fingercheckGet('paid_hours', 'v1/Reports/GetAllPaidHoursForDateRange', { startDate: w.from, endDate: w.to }),
      await fingercheckGet('time_cards', 'v1/Reports/GetAllTimeCardsForDateRange', { startDate: w.from, endDate: w.to }),
    ];
    let meta: CarriedMeta;
    let rows: any[] = [];
    if (h.status !== 200 || !Array.isArray(h.body)) {
      errors.push(`earlier paid_hours: HTTP ${h.status ?? 'no response'}`);
      meta = { basis: 'failed', field: null, ...w, error: 'The earlier hours could not be read, so none were brought in.' };
    } else {
      const hours = h.body as any[];
      const cards = c.status === 200 && Array.isArray(c.body) ? c.body as any[] : [];
      const field = payWithField(hours, cards);
      /* The earlier checks' lines: for the three-month check, and for a "Pay with payroll" that says
         only yes. Every check written from the window's first day to this period's end. */
      /* Read whenever any earlier hour is to come in, so one an earlier check already paid stays out. */
      const needLines = !field || [...hours, ...cards].some((r) => payWithSays(r[field], { start, end, upcoming: hit }) !== 'other');
      let lines: any[] | null = null;
      if (needLines) {
        const cr = await fingercheckGet('checks', 'v1/Reports/GetAllPayrollChecksForDateRange', { startDate: w.from, endDate: end });
        if (cr.status === 200 && Array.isArray(cr.body)) {
          const ids = new Set((cr.body as any[]).map((x) => String(x.CheckHeaderID)));
          const dates = [...new Set((cr.body as any[]).map((x) => iso(x.CheckDate)).filter(Boolean) as string[])].sort();
          lines = [];
          for (const d of dates) {
            const r = await fingercheckGet('check_details', 'v1/Reports/GetAllPayrollCheckDetailsForDateRange', { startDate: d, endDate: d });
            if (r.status !== 200 || !Array.isArray(r.body)) { errors.push(`earlier check_details ${d}: HTTP ${r.status ?? 'no response'}`); lines = null; break; }
            lines.push(...(r.body as any[]).filter((x) => x.RecordType === 'E' && ids.has(String(x.CheckHeaderID))));
          }
        } else errors.push(`earlier checks: HTTP ${cr.status ?? 'no response'}`);
      }
      ({ rows, meta } = carriedHours({ hours, cards, lines, period: { start, end }, upcoming: hit }));
    }
    data.carried_hours = rows;
    data.carried_meta = [meta];
    counts.carried_hours = rows.length;
  }

  /* A pull missing what the run is worked out from is not a pull. Stored, it became the
     run's latest truth: the figures fell to nothing, an empty time-card list read as
     every fix having taken, and processed checks that failed to load turned an ACTUAL
     run back into an estimate. So it is logged and refused, and the last good pull stands. */
  /* Someone inactive in Fingercheck but paid this period is still one of the run's people. */
  {
    const before = (data.employees ?? []).length;
    data.employees = withPaidEmployees(data).employees ?? [];
    counts.employees_from_hours = data.employees.length - before;
  }

  const REQUIRED = ['paid_hours', 'raw_punches', 'employees', 'rates', 'checks', 'check_details'];
  const missing = errors.filter((e) => REQUIRED.includes(e.split(':')[0]));
  if (missing.length) {
    await sb.from('payroll_fc_pull_log').insert({
      run_id: runId, snapshot_id: null, trigger: opts.trigger, check_date: checkDate ?? found.expected,
      mode: null, check_date_source: checkDate ? 'checks' : found.expected ? 'upcoming' : null,
      searched_from: found.from, searched_to: found.to, errors,
    });
    await logEvent(sb, runId, opts.userId ?? null, 'start', 'pull',
      `Pull from Fingercheck not kept: ${missing.join('; ')}. The last good pull still stands.`, { errors: errors.length });
    return { ok: false as const, error: `Fingercheck did not answer in full (${missing.join('; ')}). `
      + 'Nothing was replaced: the run still stands on the last good pull. Try again in a few minutes.' };
  }

  /* No checks: an estimate. Checks whose lines are all processed: actual.
     Checks Fingercheck has computed but not processed: preview — exact, but
     not final. A blend of the two is stored as such and never summed. */
  const cls = classifyChecks(data);
  const mode = cls.mode;

  const { data: row, error: insErr } = await sb.from('payroll_fc_snapshots').insert({
    run_id: runId, trigger: opts.trigger, pulled_by: opts.userId ?? null,
    period_start: start, period_end: end, check_date: checkDate ?? found.expected,
    mode, counts, errors, data,
  }).select('id, pulled_at').maybeSingle();
  if (insErr) return { ok: false as const, error: insErr.message };

  /* The pull log: what the API returned, kept apart from the snapshot. Its
     first use is to see what Fingercheck hands back on the Preview step. */
  await sb.from('payroll_fc_pull_log').insert({
    run_id: runId, snapshot_id: row?.id ?? null, trigger: opts.trigger,
    check_date: checkDate ?? found.expected, mode,
    check_date_source: checkDate ? 'checks' : found.expected ? 'upcoming' : null,
    searched_from: found.from, searched_to: found.to,
    checks_count: cls.checksCount, details_count: cls.detailsCount,
    preview_rows: cls.previewRows, processed_rows: cls.processedRows, errors,
  });

  /* Each employee's work state, from the SUI line on their latest check (weekly over six months). */
  try {
    const { supabaseAdmin } = await import('@/lib/supabase/admin');
    const { refreshWorkStates } = await import('@/lib/work-state');
    await refreshWorkStates(supabaseAdmin() ?? sb, data.check_details ?? null);
  } catch { /* the work states wait for the next pull */ }

  await logEvent(sb, runId, opts.userId ?? null, 'start', 'pull', pullSummary({
    pulled_at: row?.pulled_at ?? new Date().toISOString(), checks_count: cls.checksCount,
    check_date: checkDate ?? found.expected, check_date_source: checkDate ? 'checks' : found.expected ? 'upcoming' : null,
    searched_from: found.from, searched_to: found.to }, { starts_on: start, ends_on: end })
    + (opts.trigger === 'cron' ? ' (morning pull)' : ''), { mode, errors: errors.length });

  return { ok: true as const, id: row?.id as string, pulledAt: row?.pulled_at as string,
    mode, checkDate, expectedDate: found.expected, searched: { from: found.from, to: found.to },
    counts, errors, classification: cls };
}
