/**
 * The MyCTSavings contribution upload (owner, Nov 24 2026): each person's retirement contribution on
 * this payroll's processed checks, in the file MyCTSavings takes at Contributions › Start Contribution.
 *
 * The file is MyCTSavings' own "DEFAULT TEMPLATE": one sheet of four columns, External Payroll ID
 * (the Fingercheck employee number, leading zeros kept as text), First Name, Last Name and Roth
 * Contribution, one row a person. The amount is what the checks deducted: every deduction line in the
 * plan's code added up per person (a check splits it over its jobs, and a line can be negative), so the
 * file is what was actually taken from pay, never typed and never a rate times a guess.
 *
 * Pure: the route reads the run and hands its lines here.
 */

import { isRetirementCode } from '@/lib/payroll-exceptions';

export type ContributionRow = { externalId: string; first: string; last: string; cents: number; employeeId: string };

export const CONTRIBUTION_SHEET = 'DEFAULT TEMPLATE';
export const CONTRIBUTION_HEADER = ['External Payroll ID', 'First Name', 'Last Name', 'Roth Contribution'] as const;

const clean = (s: unknown) => String(s ?? '').trim();

/** "Lund Jr, Bruno" → first "Bruno", last "Lund Jr". */
export function splitLastFirst(lastFirst: string): { first: string; last: string } {
  const [last, ...rest] = clean(lastFirst).split(',');
  const first = rest.join(',').replace(/\s+/g, ' ').trim();
  return first ? { first, last: clean(last).replace(/\s+/g, ' ') } : { first: '', last: clean(lastFirst) };
}

/**
 * Each person's contribution on these checks, in cents, with the name MyCTSavings knows them by when
 * the participant export has them (matched by External Payroll ID or a confirmed match), else
 * Fingercheck's. People with no contribution are left out.
 */
export function contributionRows(input: {
  checkDetails: any[];
  employees: any[];
  /** The configured plan code(s), as on Payroll setup. */
  code: string | null | undefined;
  /** MyCTSavings participants by Fingercheck employee id, from the latest export and its matches. */
  participants?: Map<string, { first: string; last: string; externalId: string | null }>;
}): ContributionRow[] {
  const employees = new Map<string, any>((input.employees ?? []).map((e: any) => [String(e.EmployeeID), e]));
  const cents = new Map<string, number>();
  for (const d of input.checkDetails ?? []) {
    if (d.RecordType !== 'D' || !isRetirementCode(clean(d.Code), input.code)) continue;
    const id = String(d.EmployeeID);
    cents.set(id, (cents.get(id) ?? 0) + Math.round(Number(d.Amount ?? 0) * 100));
  }
  const rows: ContributionRow[] = [];
  for (const [id, c] of cents) {
    if (c === 0) continue;
    const e = employees.get(id);
    const p = input.participants?.get(id);
    const fc = splitLastFirst(clean(e?.LastFirst));
    rows.push({ employeeId: id, cents: c,
      externalId: clean(p?.externalId) || clean(e?.EmployeeNumber),
      first: clean(p?.first) || fc.first, last: clean(p?.last) || fc.last });
  }
  // By first name, as MyCTSavings' own sample file lists them.
  return rows.sort((a, b) => a.first.localeCompare(b.first) || a.last.localeCompare(b.last));
}

/** The upload sheet: the header, then a row a person, the amount in dollars to the cent. */
export function contributionSheet(rows: ContributionRow[]) {
  return { name: CONTRIBUTION_SHEET, rows: [
    [...CONTRIBUTION_HEADER],
    ...rows.map((r) => [r.externalId, r.first, r.last, r.cents / 100]),
  ] };
}
