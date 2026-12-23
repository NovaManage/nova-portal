/** Shared shapes and formatting for the payroll module. */

import { todayNY } from '@/lib/dates';
import { fmtMoney } from '@/components/ui/format';

/**
 * How often the portal re-reads a run's posted bills from Rent Manager to see which are
 * paid. The watcher itself runs every two minutes — that cadence is for finding the
 * processed checks — and this is deliberately slower: it is one read per location per
 * run, against a rate limit of 500 an hour that the posting itself also draws on, and
 * nothing waits on the answer. Both the watcher and the step that says so read this, so
 * what the page promises cannot drift from what happens.
 */
export const PAYMENTS_EVERY_H = 1;

/**
 * A stored row correction, in either shape: the bare patch that older corrections
 * were saved as, or one that also says what the row read when it was made.
 */
export function readRowEdit(value: string): { set: Record<string, any>; was?: Record<string, any> } {
  const parsed = JSON.parse(value);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.set
    ? { set: parsed.set as Record<string, any>, was: parsed.was as Record<string, any> | undefined }
    : { set: parsed as Record<string, any> };
}

/** Whether a correction still corrects the row it was written against. */
export function editApplies(row: any, was?: Record<string, any>): boolean {
  if (!was) return true;   // written before corrections recorded what they replaced
  return Object.entries(was).every(([k, v]) =>
    String(row?.[k] ?? '') === String(v ?? ''));
}

/**
 * What identifies an imported row: everything it read, without where it sat in the file.
 * The row number is left out on purpose: the same row in a corrected file can move.
 */
export function rowIdentity(row: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row ?? {})) {
    if (k === 'sourceRow' || k === 'rowKey' || k.startsWith('__')) continue;
    out[k] = v ?? null;
  }
  return out;
}

/**
 * A row left out of the run. A file's rows are known by their place in it, so a row left out
 * used to be known only by its place: when the file was loaded again, whatever row now sat
 * there was left out instead (Nov 2026: a renewal vanished from a commission run that way).
 * A row left out now records what it read (`was`), and stays out only while the row in that
 * place still reads the same. One left out before this, saved as "yes", still applies, so a
 * closed run keeps its figures; a re-upload pins it to the row it was made against first.
 */
export function readRowDrop(value: string | null | undefined): { was?: Record<string, any> } | null {
  if (value == null || String(value).trim() === '') return null;
  try {
    const p = JSON.parse(String(value));
    if (p && typeof p === 'object' && !Array.isArray(p)) return { was: p.was ?? undefined };
  } catch { /* "yes": written before drops recorded the row */ }
  return {};
}

/** Whether a left-out row is still the row it was left out against. */
export function dropApplies(row: any, value: string | null | undefined): boolean {
  const d = readRowDrop(value);
  if (!d) return false;
  return editApplies(row, d.was);
}

/**
 * Before a file is replaced: every correction kept by a row's place that does not yet say what
 * the row read is given it, from the row that is about to go. After the new file is in, such a
 * correction applies only if the row in its place still reads the same — never to a stranger.
 * Returns the adjustments whose value changes (key unchanged).
 */
export function pinCorrections(
  adjustments: { kind: string; key: string; value: string | null }[], source: string, oldRows: any[],
): { kind: string; key: string; value: string }[] {
  const out: { kind: string; key: string; value: string }[] = [];
  for (const a of adjustments) {
    if (!a.value || (a.kind !== 'row_drop' && a.kind !== 'row_edit')) continue;
    const [src, idx] = String(a.key).split('|');
    if (src !== source) continue;
    // A row from Fingercheck carries its own id and follows itself; only places are pinned.
    if (oldRows.some((r) => r?.rowKey != null && String(r.rowKey) === idx)) continue;
    const old = oldRows[Number(idx)];
    if (!old) continue;
    if (a.kind === 'row_drop') {
      if (readRowDrop(a.value)?.was) continue;
      out.push({ kind: a.kind, key: a.key, value: JSON.stringify({ was: rowIdentity(old) }) });
    } else {
      let e: { set: Record<string, any>; was?: Record<string, any> };
      try { e = readRowEdit(a.value); } catch { continue; }
      if (e.was) continue;
      const was = Object.fromEntries(Object.keys(e.set).map((k) => [k, old[k] ?? null]));
      out.push({ kind: a.kind, key: a.key, value: JSON.stringify({ set: e.set, was }) });
    }
  }
  return out;
}

export type RateKind = {
  key: string; label: string; blurb: string | null;
  unit: string; sort_order: number; active: boolean;
};

export type Rate = {
  id: string; kind_key: string; value: number;
  effective_from: string; note: string | null;
};

export type RunType = {
  key: string; label: string; blurb: string | null;
  cadence: 'biweekly' | 'monthly';
  period_anchor_end: string | null;
  month_start_day: number | null;
  process_lag_days: number;
  sort_order: number; active: boolean;
};

export type Period = {
  id: string; run_type: string;
  starts_on: string; ends_on: string; process_on: string;
  /** From payroll_period_notes, where the page reads it (the calendar); hidden for anyone without all pay. */
  note?: string | null;
};

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday',
  'Thursday', 'Friday', 'Saturday'];

export const UNITS: Record<string, { label: string; hint: string }> = {
  percent:        { label: 'Percentage',      hint: 'Entered as a percentage — 9 means 9%.' },
  money_per_hour: { label: 'Dollars per hour', hint: 'A flat amount for every hour worked.' },
  money_per_unit: { label: 'Dollars per unit', hint: 'A flat amount for every unit at a property.' },
  multiplier:     { label: 'Multiplier',      hint: '1.5 means time and a half.' },
  hours:          { label: 'Hours',           hint: 'A number of hours.' },
  weekday:        { label: 'Day of the week', hint: '0 is Sunday.' },
  clock:          { label: 'Time of day',     hint: 'A time such as 8:00 AM or 5:20 PM.' },
  minutes:        { label: 'Minutes',         hint: 'A number of minutes.' },
};

/** Minutes after midnight, as a 12-hour clock reads it: 480 → "8:00 AM". */
export function clock12(mins: number): string {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** How a stored rate reads on screen. */
export function showRate(value: number | string | null | undefined, unit: string): string {
  if (value === null || value === undefined) return '—';
  const v = typeof value === 'string' ? parseFloat(value) : value;
  if (Number.isNaN(v)) return '—';
  switch (unit) {
    case 'percent':
      return `${(v * 100).toLocaleString('en-US', { maximumFractionDigits: 4 })}%`;
    case 'money_per_hour':
      return `${fmtMoney(v)} / hr`;
    case 'money_per_unit':
      return `${fmtMoney(v)} / unit`;
    case 'multiplier':
      return `×${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    case 'hours':
      return `${v.toLocaleString('en-US', { maximumFractionDigits: 2 })} h`;
    case 'weekday':
      return WEEKDAYS[Math.round(v)] ?? String(v);
    case 'clock':
      return clock12(v);
    case 'minutes':
      return `${v.toLocaleString('en-US', { maximumFractionDigits: 0 })} min`;
    default:
      return String(v);
  }
}

/** What goes in the input box when editing an existing value. */
export function rateToInput(value: number | string, unit: string): string {
  const v = typeof value === 'string' ? parseFloat(value) : value;
  if (Number.isNaN(v)) return '';
  if (unit === 'clock') return clock12(v);
  return unit === 'percent' ? String(+(v * 100).toFixed(6)) : String(v);
}

/** And back again on the way in. A percentage is typed as 9, stored as 0.09. */
export function inputToRate(raw: string, unit: string): number | null {
  if (unit === 'clock') {
    const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(String(raw));
    if (!m) return null;
    let h = Number(m[1]); const min = Number(m[2] ?? 0); const ap = (m[3] ?? '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return h > 23 || min > 59 ? null : h * 60 + min;
  }
  const n = parseFloat(String(raw).replace(/[%$,\s]/g, ''));
  if (Number.isNaN(n)) return null;
  return unit === 'percent' ? n / 100 : n;
}

/** Sep 12, 2026 — from a bare date, without the timezone shifting it a day. */
export const day = (iso: string | null) => iso
  ? new Date(iso + 'T00:00:00').toLocaleDateString('en-US',
      { month: 'short', day: 'numeric', year: 'numeric' })
  : '—';

/** Sep 12 — the year dropped, for a range that stays inside one. */
export const dayShort = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function periodLabel(p: { starts_on: string; ends_on: string }): string {
  const sameYear = p.starts_on.slice(0, 4) === p.ends_on.slice(0, 4);
  return `${sameYear ? dayShort(p.starts_on) : day(p.starts_on)} – ${day(p.ends_on)}`;
}

export const daysIn = (p: { starts_on: string; ends_on: string }) =>
  Math.round(
    (new Date(p.ends_on + 'T00:00:00').getTime()
     - new Date(p.starts_on + 'T00:00:00').getTime()) / 86400000) + 1;

/**
 * Today as New York's business day. It read the server's own clock until Dec 15 2026, so after 7 or 8
 * in the evening the payroll page judged periods and late runs against tomorrow (the server runs on UTC).
 */
export const todayISO = () => todayNY();

/**
 * The kinds of bill line the calculation posts, and what each one is.
 *
 * The account number itself is a setting, not written here — this only names
 * the roles, so a chart of accounts change is a number to edit rather than a
 * change to the calculation.
 */
export const GL_ROLES: { role: string; label: string; what: string }[] = [
  { role: 'contractor_unit', label: 'Contractor work in a unit',
    what: 'A contractor bill line posted against a Rent Manager unit.' },
  { role: 'contractor_no_unit', label: 'Contractor work with no unit',
    what: 'A contractor bill line for work on the property itself — general maintenance, a '
        + 'common area — where the code carries no unit.' },
  { role: 'payroll_wages', label: 'Payroll wages',
    what: 'Department gross, property manager wage and head maintenance.' },
  { role: 'payroll_taxes', label: 'Payroll taxes',
    what: 'The employer tax on those wages.' },
  { role: 'workers_comp', label: 'Workers compensation',
    what: 'Comp on payroll and on security.' },
  { role: 'security_wages', label: 'Security wages',
    what: 'The security department’s own cost, which posts apart from other wages.' },
  { role: 'commission', label: 'Commission',
    what: 'Every line on a commission bill.' },
];

/**
 * The run in four phases.
 *
 * Thirteen steps read as thirteen things to get through. They are really four stretches of work with
 * different people in them — get the data straight, agree the figures, have them approved
 * and processed, put them in the books — and naming those is most of what makes the run
 * legible. The steps inside each are unchanged; only one is ever on screen.
 */
export const PHASES: { key: string; title: string; blurb: string; steps: string[] }[] = [
  { key: 'prepare', title: 'Prepare', steps: ['start', 'review', 'tubs', 'entry'],
    blurb: 'Get the time cards right and tell Fingercheck what to pay, before it prices anything.' },
  { key: 'check', title: 'Check the figures', steps: ['register', 'figures'],
    blurb: 'Take Fingercheck’s exact figures and satisfy yourself about what each owner is billed.' },
  { key: 'approve', title: 'Approve & process', steps: ['tovi', 'process'],
    blurb: 'The approver approves the back-charges, then Fingercheck runs the payroll for real.' },
  { key: 'book', title: 'Book it', steps: ['post', 'gl', 'pay', 'wire', 'close'],
    blurb: 'Put the bills and the general ledger into Rent Manager, pay the bills, send the wire to Fingercheck, and close the fortnight.' },
];

export const phaseOf = (stepKey: string) =>
  PHASES.find((p) => p.steps.includes(stepKey))?.key ?? PHASES[0].key;

/** A phase stands where its steps leave it: the worst thing still outstanding in it. */
export function phaseStatus(steps: { key: string; status: string }[], inPhase: string[]): string {
  const mine = steps.filter((s) => inPhase.includes(s.key));
  if (!mine.length) return 'not_started';
  if (mine.every((s) => s.status === 'done' || s.status === 'skipped')) return 'done';
  for (const want of ['needs_you', 'working', 'waiting']) {
    if (mine.some((s) => s.status === want)) return want;
  }
  return 'not_started';
}

/** What a kind of invoice is called on its download button and its file. */
const INVOICE_NAMES: Record<string, string> = {
  contractor: 'Contractors Invoices', payroll: 'Payroll Invoices', tubs: 'Tub Invoices', paint: 'Unit Paint Invoices', commission: 'Commission Invoices',
};
export const invoiceFileName = (kind: string) => INVOICE_NAMES[kind] ?? 'Invoices';
