/**
 * The commission payroll in Fingercheck: a special payroll whose period is the commission
 * dates, processed the day before its check date. Fingercheck is read only (never written):
 * the portal finds that payroll's checks the way it finds the fortnightly run's — the checks
 * dated just after the period whose own period is the commission dates — and holds their
 * gross against the file. The run's bills wait for them: an owner is billed only for what
 * Fingercheck actually paid.
 */

import { fingercheckGet } from '@/lib/fingercheck';

export type CommissionChecks = {
  checkDate: string | null;
  runNumbers: number[];
  count: number;
  /** In cents, summed check by check: what was paid, and what it cost Nova with employer tax. */
  grossCents: number; erTaxCents: number; netCents: number;
  people: { name: string; grossCents: number }[];
};

const iso = (v: unknown) => String(v ?? '').slice(0, 10);
const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** "Varga, Ivan" → "Ivan Varga". */
const firstLast = (s: string) => (s.includes(',') ? s.split(',').map((x) => x.trim()).reverse().join(' ') : s).trim();

/** The commission payroll's checks among Fingercheck's, or null when there are none yet. Pure. */
export function commissionChecks(rows: any[], period: { startsOn: string; endsOn: string }): CommissionChecks | null {
  const mine = rows.filter((c) => iso(c.PeriodBegin) === period.startsOn && iso(c.PeriodEnd) === period.endsOn
    && !c.VoidCheckNumber);
  if (!mine.length) return null;
  const dates = [...new Set(mine.map((c) => iso(c.CheckDate)).filter(Boolean))].sort();
  const byPerson = new Map<string, number>();
  for (const c of mine) {
    const n = firstLast(String(c.LastFirst ?? c.FirstLast ?? '').trim());
    byPerson.set(n, (byPerson.get(n) ?? 0) + cents(c.GrossAmount));
  }
  return {
    checkDate: dates[0] ?? null,
    runNumbers: [...new Set(mine.map((c) => c.RunNumber).filter((x) => x != null).map(Number))].sort((a, b) => a - b),
    count: mine.length,
    grossCents: mine.reduce((t, c) => t + cents(c.GrossAmount), 0),
    erTaxCents: mine.reduce((t, c) => t + cents(c.TotalEmployerTaxes), 0),
    netCents: mine.reduce((t, c) => t + cents(c.NetPay), 0),
    people: [...byPerson.entries()].map(([name, grossCents]) => ({ name, grossCents }))
      .sort((a, b) => b.grossCents - a.grossCents || a.name.localeCompare(b.name)),
  };
}

/**
 * Whether Fingercheck paid what the file says: its gross to the cent against the file's
 * paid total (less anyone paid outside Fingercheck, by check from 1491).
 */
export function checksTie(checks: CommissionChecks | null, filePaidCents: number) {
  if (!checks) return null;
  const difference = checks.grossCents - filePaidCents;
  return { ok: difference === 0, fingercheckCents: checks.grossCents, fileCents: filePaidCents, difference };
}

/** Read Fingercheck's checks dated in the three weeks after the period. GET only. */
export async function readCommissionChecks(period: { startsOn: string; endsOn: string }):
  Promise<{ ok: true; found: CommissionChecks | null } | { ok: false; error: string }> {
  const r = await fingercheckGet('checks', 'v1/Reports/GetAllPayrollChecksForDateRange',
    { startDate: addDays(period.endsOn, 1), endDate: addDays(period.endsOn, 21) });
  if (r.status !== 200 || !Array.isArray(r.body)) {
    const why = (r.body as any)?.error ?? `HTTP ${r.status ?? 'no response'}`;
    return { ok: false, error: `Fingercheck’s checks could not be read (${why}).` };
  }
  return { ok: true, found: commissionChecks(r.body as any[], period) };
}
