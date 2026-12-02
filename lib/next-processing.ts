/**
 * Home's "Payroll · next processing" figure from the open runs' process dates (YYYY-MM-DD,
 * New York business days). The next date is the first still to come; a run already past its
 * date is late, not next, and is counted separately (the queue names it as late).
 */
export function nextProcessing(processDates: Array<string | null | undefined>, today: string) {
  const dates = processDates.filter((d): d is string => !!d).sort();
  return { next: dates.find((d) => d >= today) ?? null, past: dates.filter((d) => d < today).length };
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/**
 * How far a run is past its process date (New York business dates): above 0 it is late by that
 * many days, 0 is due today, below 0 is still to come; null when it has no date. The one rule for
 * "late" that Home, the module menu, the Payroll overview and the runs list all use, so a run past
 * its date never reads "on track" anywhere (SH-01, PAY-06).
 */
export function daysPast(processOn: string | null | undefined, today: string): number | null {
  return processOn ? dayDiff(processOn, today) : null;
}

/** The open runs past their process date, the longest late first, each with how many days. */
export function lateRuns<T extends { status?: string | null; payroll_periods?: { process_on?: string | null } | null }>(
  runs: T[], today: string): Array<T & { late: number }> {
  return runs
    .filter((r) => r.status !== 'closed')
    .map((r) => ({ ...r, late: daysPast(r.payroll_periods?.process_on, today) ?? 0 }))
    .filter((r) => r.late > 0)
    .sort((a, b) => b.late - a.late);
}
