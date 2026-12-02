/**
 * Which of Fingercheck's checks belong to the fortnightly payroll, and which to a special one.
 *
 * Fingercheck's "last check" for each person is simply the newest check they had, whatever
 * payroll it came from. When the commission Special Payroll is processed between two regular
 * runs, that newest check is the commission check, so the next regular run carried its
 * commission lines forward as pay to type in again and warned that the commission check had no
 * 401(k) deduction (owner, Nov 2026: "Do not show commission changes reminders on regular payroll").
 *
 * A check's header says the period it paid. The fortnightly payroll's period is always 14 days;
 * the commission payroll's is the commission month (the 15th to the 14th), and any other special
 * payroll is its own dates. So a check whose period is not 14 days is not the regular payroll's.
 * A line whose header is not to hand is kept: nothing is dropped on a guess.
 */

const day = (v: unknown) => String(v ?? '').slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Whether a check header's period is a fortnight (begin to end inclusive is 14 days). Pure. */
export function isFortnightCheck(header: { PeriodBegin?: unknown; PeriodEnd?: unknown }): boolean {
  const b = day(header.PeriodBegin), e = day(header.PeriodEnd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return true;
  return daysBetween(b, e) === 13;
}

/** The CheckHeaderIDs of special (non-fortnight) payroll checks among Fingercheck's check headers. Pure. */
export function specialCheckIds(headers: any[] | null | undefined): Set<string> {
  return new Set((headers ?? []).filter((h) => h?.CheckHeaderID != null && !isFortnightCheck(h))
    .map((h) => String(h.CheckHeaderID)));
}

/** Check lines with any line from a special payroll's check taken out. Pure. */
export function regularLines<T extends { CheckHeaderID?: unknown }>(lines: T[] | null | undefined, headers: any[] | null | undefined): T[] {
  const special = specialCheckIds(headers);
  if (!special.size) return [...(lines ?? [])];
  return (lines ?? []).filter((d) => !special.has(String(d.CheckHeaderID)));
}
