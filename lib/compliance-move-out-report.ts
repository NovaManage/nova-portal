/**
 * The monthly move-out report (owner, Dec 23 2026): last month's move-outs, emailed on the 5th to whoever
 * holds the Move-out report job (Permissions › Jobs). Weekdays only: a 5th on a Saturday or Sunday goes the
 * Monday after. The 5th, because a month's last move-outs get their inspection made in the first days of the next.
 *
 * It says what Compliance › Move-out inspections says, from the same rows and rules (toMoveOuts): the property,
 * unit and type, how long the tenant stayed, whether it was an eviction, and the move-out inspection in AppWork
 * and who has it. No tenant names. While nobody holds the job nothing is read and nothing is sent.
 *
 * `moveOutReport` and the day rules are pure (npm run test:compliance); `sendMoveOutReport` is the scheduled
 * job's work, with the service-role client its caller has guarded.
 */
import { addDays, nyDay, samePlace, tenancyText } from '@/lib/compliance-core';
import { loadSettingsFor, readMoveOuts, toMoveOuts, type MoveOut } from '@/lib/compliance-data';
import { dayWords, todayNY } from '@/lib/dates';
import { recipients, sendOnce, type SendOnce } from '@/lib/notify/send';
import { readAll } from '@/lib/supabase/read-all';
import { tablePdf, type ExportTable } from '@/lib/table-export';
import { fmtDateTime, plural } from '@/components/ui/format';

export const MOVE_OUT_REPORT_JOB = 'move_out_report';

/* ================================================================== which month, which day */

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();   // 0 Sunday … 6 Saturday

/** The day a month's report goes: the 5th of the next month, or the Monday after when that is a weekend. */
export function sendDay(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const fifth = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-05`;
  return addDays(fifth, weekday(fifth) === 6 ? 2 : weekday(fifth) === 0 ? 1 : 0);
}

/** The month before a day's: "2026-12" on Jan 5, 2027. */
export const monthBefore = (day: string) => addDays(`${day.slice(0, 7)}-01`, -1).slice(0, 7);

/** How many days after its day a report that could not go is still tried, weekdays only. */
export const RETRY_DAYS = 4;

/** The month whose report is due on this New York day, or null: never a weekend, never before its day. */
export function monthDue(today: string): string | null {
  if (weekday(today) === 0 || weekday(today) === 6) return null;
  const month = monthBefore(today), day = sendDay(month);
  return today >= day && today <= addDays(day, RETRY_DAYS) ? month : null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthWords = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/* ================================================================== what it says */

/** The Compliance reads behind it must be this fresh: the morning read runs every day. */
export const FRESH_HOURS = 30;

type Kind = 'evicted' | 'open_case' | 'no' | 'transfer';
/**
 * How a move-out counts here. A case closed as paid in full before the tenant left was over and the debt with
 * it, so it is not "left with a case open"; every other case closed around the move-out still is.
 */
export function leftHow(m: Pick<MoveOut, 'eviction' | 'eviction_detail' | 'transfer' | 'move_out'>): { kind: Kind; words: string } {
  if (m.eviction === 'eviction') return { kind: 'evicted', words: 'Yes, evicted' };
  if (m.eviction === 'during_case') {
    const c = /closed (\d+)\/(\d+)\/(\d{4}) \(([^)]*)\)/.exec(m.eviction_detail ?? '');
    const on = c && `${c[3]}-${c[1].padStart(2, '0')}-${c[2].padStart(2, '0')}`;
    if (on && on <= m.move_out && /paid in full/i.test(c![4])) return { kind: 'no', words: `No, case paid in full ${dayWords(on, { year: false })}` };
    return { kind: 'open_case', words: 'Left with a case open' };
  }
  return m.transfer ? { kind: 'transfer', words: 'No, moved to another unit' } : { kind: 'no', words: 'No' };
}

/** An AppWork time as its New York day. Not for a plain date (a move-out), which it would read as the evening before. */
const short = (iso: string | null | undefined) => dayWords(nyDay(iso ?? null), { year: false });

function inspectionWords(m: MoveOut, cancelledOn: string | null): string {
  const i = m.inspection;
  if (!i) return cancelledOn ? `None (one made ${short(cancelledOn)} was cancelled)` : 'None';
  return i.state === 'completed' ? `Made ${short(i.created_at)}, done ${short(i.completed_at)}` : `Made ${short(i.created_at)}, still open`;
}
function assignedWords(m: MoveOut): string {
  if (m.inspection?.assigned_to) return m.inspection.assigned_to;
  return m.inspection?.state === 'completed' && m.inspection.completed_by ? `No one (done by ${m.inspection.completed_by})` : 'No one';
}

export type MoveOutReport = {
  month: string; title: string; subject: string;
  /** Label and what it says: the email's table and the lines at the top of the PDF. */
  summary: { label: string; text: string }[];
  /** The move-outs whose inspection isn't done. */
  needs: { place: string; text: string }[];
  counts: { total: number; evicted: number; openCase: number; no: number; transfer: number; done: number; open: number; unassigned: number; missing: number };
  asOf: string;
  table: ExportTable;
};

/** The report for one month, from the rows the Move-out inspections page shows. Pure. */
export function moveOutReport(month: string, all: MoveOut[], opts: { asOf: string; cancelled?: Map<string, string> }): MoveOutReport {
  const rows = all.filter((m) => m.move_out.slice(0, 7) === month);
  const by = new Map<string, MoveOut[]>();
  for (const m of rows) by.set(m.portfolio || 'No portfolio', [...(by.get(m.portfolio || 'No portfolio') ?? []), m]);
  const groups = [...by].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
  const compare = (a: MoveOut, b: MoveOut) => a.property.localeCompare(b.property, undefined, { numeric: true })
    || a.move_out.localeCompare(b.move_out) || (a.unit ?? '').localeCompare(b.unit ?? '', undefined, { numeric: true });
  const sorted = groups.map(([name, ms]) => [name, [...ms].sort(compare)] as const);

  const how = rows.map((m) => leftHow(m).kind);
  const n = (k: Kind) => how.filter((x) => x === k).length;
  const st = (...s: MoveOut['status']['state'][]) => rows.filter((m) => s.includes(m.status.state)).length;
  const counts = { total: rows.length, evicted: n('evicted'), openCase: n('open_case'), no: n('no'), transfer: n('transfer'),
    done: st('done'), open: st('assigned'), unassigned: st('unassigned'), missing: st('none', 'scheduled') };

  const title = `Move-out report, ${monthWords(month)}`;
  const asOf = fmtDateTime(opts.asOf);
  const cancelled = (m: MoveOut) => opts.cancelled?.get(m.key) ?? null;
  const summary = [
    { label: 'Move-outs', text: rows.length ? `${rows.length} (${groups.map(([name, ms]) => `${ms.length} ${name}`).join(', ')})` : '0' },
    { label: 'Evictions', text: `${counts.evicted} evicted, ${counts.openCase} left with a case open, ${counts.no} with no eviction, ${counts.transfer} moved to another unit` },
    { label: 'Inspections', text: `${counts.done} done, ${counts.open} still open, ${counts.unassigned} not assigned, ${counts.missing} missing` },
  ];
  const place = (m: MoveOut) => `${m.unit ?? 'No unit'}, ${m.property}`;
  const needs = sorted.flatMap(([, ms]) => ms).filter((m) => m.status.state !== 'done').map((m) => ({
    place: place(m),
    text: `Moved out ${dayWords(m.move_out, { year: false })}. ${m.inspection
      ? `Inspection made ${short(m.inspection.created_at)}, still open, ${m.inspection.assigned_to ? `assigned to ${m.inspection.assigned_to}` : 'assigned to no one'}.`
      : cancelled(m) ? `The inspection made ${short(cancelled(m))} was cancelled, and there is no other.` : 'No inspection was made.'}`,
  }));

  const bands: NonNullable<ExportTable['bands']> = [];
  const lines: ExportTable['rows'] = [];
  for (const [name, ms] of sorted) {
    bands.push({ at: lines.length, label: `${name}: ${ms.length}` });
    for (const m of ms) {
      lines.push([m.property, m.unit ?? 'No unit', m.unit_type ?? 'Not set', dayWords(m.move_out, { year: false }),
        m.months == null ? 'No move-in date' : tenancyText(m.months), leftHow(m).words, inspectionWords(m, cancelled(m)), assignedWords(m)]);
    }
  }
  return {
    month, title, subject: `${title}: ${plural(rows.length, 'move-out')}`, summary, needs, counts, asOf,
    table: {
      title, about: summary.map((s) => `${s.label}: ${s.text}.`), rows: lines, bands,
      columns: [{ label: 'Property', width: 24 }, { label: 'Unit', width: 8 }, { label: 'Unit type', width: 11 }, { label: 'Moved out', width: 9 },
        { label: 'Length of stay', width: 11 }, { label: 'Eviction', width: 17 }, { label: 'Inspection in AppWork', width: 21 }, { label: 'Assigned to', width: 17 }],
      footnote: `As of ${asOf}. Move-outs, units and dates are Rent Manager’s, and evictions are read from its eviction cases; inspections are AppWork’s. `
        + 'Length of stay is from move-in to move-out, to the nearest month.',
    },
  };
}

/* ================================================================== the scheduled job */

export type ReportOutcome = { month?: string; skipped?: string; error?: string; subject?: string; counts?: MoveOutReport['counts']; to?: string[] } & Partial<SendOnce>;
export type ReportMail = (to: string, report: MoveOutReport, pdf: Uint8Array) => Promise<void>;

/**
 * Works out the month's report and, with `send`, emails it once. `month` is the month to report on; the
 * caller has decided it is due. An `error` or a `failed` address is a run that failed, tried again by the next call.
 */
export async function sendMoveOutReport(db: any, opts: { month: string; send: boolean; mail: ReportMail; now?: Date }): Promise<ReportOutcome> {
  const { month } = opts, now = opts.now ?? new Date();
  const { to, error: noJob } = await recipients(db, MOVE_OUT_REPORT_JOB);
  if (noJob) return { month, error: noJob };
  if (!to.length) return { month, skipped: 'Nobody holds the Move-out report job.' };

  const { data: good, error: noRun } = await db.from('compliance_runs').select('finished_at').eq('status', 'done')
    .order('finished_at', { ascending: false }).limit(1).maybeSingle();
  if (noRun) return { month, error: `When Compliance was last read could not be checked: ${noRun.message}` };
  if (!good?.finished_at || now.getTime() - new Date(good.finished_at).getTime() > FRESH_HOURS * 3_600_000) {
    return { month, error: `Held: Compliance was last read ${good?.finished_at ? fmtDateTime(good.finished_at) : 'never'}, so the report would be out of date.` };
  }
  const [settings, raw] = await Promise.all([loadSettingsFor(db), readMoveOuts(db, { since: `${month}-01` })]);
  const rows = toMoveOuts(raw, todayNY(now), settings.inspect_days).filter((m) => m.move_out.slice(0, 7) === month);
  const report = moveOutReport(month, rows, { asOf: good.finished_at, cancelled: await cancelledFor(db, rows) });
  const said = { month, subject: report.subject, counts: report.counts, to };
  if (!opts.send) return said;
  const pdf = await tablePdf(report.table);
  return { ...said, ...(await sendOnce(db, `move-out-report:${month}`, to, (a) => opts.mail(a, report, pdf))) };
}

/** For each move-out with no inspection: when one was made for it and then cancelled, if one was. */
async function cancelledFor(db: any, rows: MoveOut[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const missing = rows.filter((m) => !m.inspection && m.unit);
  if (!missing.length) return out;
  const first = missing.map((m) => m.move_out).sort()[0];
  const { data, error } = await readAll<any>(() => db.from('compliance_inspections').select('inspection_id, property_name, unit_number, created_at_aw')
    .eq('state', 'cancelled').gte('created_at_aw', `${addDays(first, -45)}T00:00:00Z`).order('created_at_aw', { ascending: false }).order('inspection_id'));
  if (error) throw new Error(`The cancelled inspections could not be read: ${error.message}`);
  for (const m of missing) {
    const c = data.find((i) => String(i.created_at_aw) >= addDays(m.move_out, -45)
      && samePlace({ property: i.property_name ?? '', unit: i.unit_number ?? '' }, { property: m.property, unit: m.unit! }));
    if (c) out.set(m.key, c.created_at_aw);
  }
  return out;
}
