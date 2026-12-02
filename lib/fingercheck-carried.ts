/**
 * Punches from an earlier period that this run pays (owner, Nov 2026).
 *
 * An adjustment to a past pay period is made in Fingercheck on the punch, with "Pay with payroll"
 * pointing at a later payroll. The punch keeps the day it was worked, so a pull of this period's
 * dates never sees it; Fingercheck pays it on this run's checks all the same, and it has to be
 * billed with this run.
 *
 * So the pull also reads the three months before the period, and keeps the hours this run pays:
 *
 *  - by "Pay with payroll" when Fingercheck sends that field (any field named like it is kept by the
 *    intake filter, lib/fingercheck-filter PAY_WITH): a value naming this payroll — its id, its code,
 *    or a date in this period or its check window — brings the hour in. A plain yes brings it in only
 *    if no earlier check paid it.
 *  - failing that field, by the three-month check: a worked hour from an earlier period that no check
 *    in those three months paid. It is said on the run which of the two was used.
 *
 * Pure: the pull hands it what it read.
 */

import { PAY_WITH } from '@/lib/fingercheck-filter';

const clean = (s: unknown) => String(s ?? '').trim();
const day = (s: unknown) => (s ? String(s).slice(0, 10) : '');
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** How far back the pull looks: three months. */
export const CARRIED_DAYS = 91;
export const carriedWindow = (periodStart: string) =>
  ({ from: addDays(periodStart, -CARRIED_DAYS), to: addDays(periodStart, -1) });

const WORKED = new Set(['RG1', 'RG2', 'OT1', 'OT2']);

export type CarriedMeta = {
  /** pay_with_payroll: by the field; unpaid: the three-month check; failed: the earlier read failed. */
  basis: 'pay_with_payroll' | 'unpaid' | 'failed';
  /** The field's name as Fingercheck sent it, when it did. */
  field: string | null;
  from: string; to: string;
  error?: string;
};

/** The first field named like "Pay with payroll" on any of the rows. */
export function payWithField(...lists: any[][]): string | null {
  for (const rows of lists) for (const r of rows ?? []) {
    for (const k of Object.keys(r ?? {})) if (PAY_WITH.test(k)) return k;
  }
  return null;
}

/** "12/21/2026", "2026-12-21T00:00:00" → "2026-12-21". */
function isoOf(s: string): string | null {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (us) return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return iso ? iso[1] : null;
}

const isYes = (v: unknown) => v === true || /^(true|yes|y|1)$/i.test(clean(v));
const isNo = (v: unknown) => v == null || v === false || /^(|false|no|n|0|null)$/i.test(clean(v));

/**
 * What a "Pay with payroll" value says about this run: 'this' (it names this payroll), 'yes' (only that
 * it is paid later, not which), or 'other' (another payroll, or nothing).
 */
export function payWithSays(v: unknown, target: { start: string; end: string;
  upcoming?: { ID?: unknown; Code?: unknown } | null }): 'this' | 'yes' | 'other' {
  if (isNo(v)) return 'other';
  if (isYes(v)) return 'yes';
  const s = clean(v);
  const up = target.upcoming;
  if (up && ((up.ID != null && s === clean(up.ID)) || (up.Code != null && s === clean(up.Code)))) return 'this';
  const d = isoOf(s);
  // The period itself, or the ten days after it the pull looks for its checks in.
  if (d && d >= target.start && d <= addDays(target.end, 10)) return 'this';
  return 'other';
}

/** The earlier hours no check paid: matched to check lines on employee, day, code and job, one for one. */
function unpaid(hours: any[], lines: any[]) {
  const paid = new Map<string, number>();
  const k = (id: unknown, d: unknown, code: unknown, job: unknown) => `${id}|${day(d)}|${clean(code)}|${clean(job)}`;
  for (const l of lines ?? []) {
    if (l.RecordType && l.RecordType !== 'E') continue;
    const key = k(l.EmployeeID, l.ChargeDate, l.Code, l.JobCode);
    paid.set(key, (paid.get(key) ?? 0) + 1);
  }
  return (r: any) => {
    const key = k(r.EmployeeID, r.DateWorked, r.EarningCode, r.JobPunch);
    const n = paid.get(key) ?? 0;
    if (n > 0) { paid.set(key, n - 1); return false; }
    return true;
  };
}

/**
 * The earlier hours this run pays.
 *
 * `cards` are the earlier time cards, read for the field when the hours themselves do not carry it.
 * `lines` are the earlier checks' lines; needed for the three-month check and for a plain yes, and
 * `null` when they were not read (nothing is then brought in on either).
 */
export function carriedHours(input: {
  hours: any[]; cards?: any[]; lines: any[] | null;
  period: { start: string; end: string };
  upcoming?: { ID?: unknown; Code?: unknown } | null;
}): { rows: any[]; meta: CarriedMeta } {
  const { from, to } = carriedWindow(input.period.start);
  const earlier = (input.hours ?? []).filter((r) => day(r.DateWorked) && day(r.DateWorked) < input.period.start
    && Number(r.Hours ?? 0) !== 0);
  const field = payWithField(input.hours ?? [], input.cards ?? []);

  if (field) {
    // A card says it for the day's hours at that job when the hour itself does not.
    const onCard = new Map<string, unknown>();
    for (const c of input.cards ?? []) {
      if (isNo(c[field])) continue;
      onCard.set(`${c.EmployeeID}|${day(c.DateWorked)}|${clean(c.JobPunch)}`, c[field]);
      onCard.set(`${c.EmployeeID}|${day(c.DateWorked)}|*`, c[field]);
    }
    const notPaid = input.lines ? unpaid(earlier, input.lines) : null;
    const rows = earlier.filter((r) => {
      const v = !isNo(r[field]) ? r[field]
        : onCard.get(`${r.EmployeeID}|${day(r.DateWorked)}|${clean(r.JobPunch)}`)
          ?? onCard.get(`${r.EmployeeID}|${day(r.DateWorked)}|*`);
      const says = payWithSays(v, { ...input.period, upcoming: input.upcoming });
      if (says === 'this') return true;
      if (says === 'yes') return notPaid ? notPaid(r) : false;
      return false;
    });
    return { rows: rows.map((r) => ({ ...r, carried: 'pay_with_payroll' })), meta: { basis: 'pay_with_payroll', field, from, to } };
  }

  if (!input.lines) return { rows: [], meta: { basis: 'failed', field: null, from, to,
    error: 'The earlier checks could not be read, so no earlier hours were brought in.' } };
  /* Worked hours only: gas and other money can sit under a check's own date rather than the day,
     so an "unpaid" one there is not a sign of an adjustment — it would be billed twice. */
  const notPaid = unpaid(earlier, input.lines);
  const rows = earlier.filter((r) => WORKED.has(clean(r.EarningCode)) && notPaid(r));
  return { rows: rows.map((r) => ({ ...r, carried: 'unpaid' })), meta: { basis: 'unpaid', field: null, from, to } };
}
