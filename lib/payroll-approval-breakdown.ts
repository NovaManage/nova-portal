/**
 * The approval page's breakdowns: contracting line by line, and regular payroll person by
 * person, each held to the bottom line already on the page.
 *
 * Pure (no database), so the test can feed it a worked run and check the sums. Every amount
 * here is integer cents: the breakdowns are summed in cents and compared, to the cent, with
 * the figures the bills were made from. Nothing here works out what anyone is billed or paid
 * afresh; it regroups the run's own lines and Fingercheck's own per-person figures.
 */

import { allocateCents } from '@/lib/payroll-engine';

/** The portfolio each Fingercheck department's cost lands in (the guide says it the same way). */
export const deptPortfolio = (code: string) => code === 'NS' ? 'Nova South' : code === 'CR' ? 'Carriage-Regency'
  : code.startsWith('SP') ? 'SBM' : code === 'NM' ? 'Nova (not billed)' : code;

const cents = (n: unknown) => { const v = Number(n); return Number.isFinite(v) ? Math.round(v * 100) : 0; };

/** One contractor line: where they worked, the hours, what Nova paid and what the owner is billed. */
export type ContractLine = {
  portfolio: string; property: string; unit: string; employee: string;
  /** Hours on the line after any split, to the hundredth. */
  hours: number;
  /** Cents. What Nova actually paid on the line: straight time, any overtime premium, and gas. */
  paid: number;
  /** Cents. What the owner is billed for the line; nothing when the line is stopped and not billed. */
  billed: number;
};

/** One person on regular payroll: the department their pay sits in and what they cost (gross plus employer tax). */
export type PayPerson = { portfolio: string; department: string; employee: string; role: string; cost: number };

/** A breakdown against the page's own figure: both in cents, and whether they agree to the cent. */
export type Tie = { breakdown: number; page: number; ok: boolean };

export type Breakdown = {
  contracting: ContractLine[];
  /** Regular payroll: everyone Fingercheck pays who is not a contractor on this run's lines. */
  payroll: PayPerson[];
  /** Cents: the contractors' own pay through Fingercheck, kept out of regular payroll as the branch did. */
  contractorsPayroll: number;
  /** Cents: Fingercheck rounds each department's total once, and each person's figures once, so the two
      can differ by a cent or so. Said on the page as its own line rather than hidden in a person's cost. */
  rounding: number;
  /** The contracting breakdown's Billed against the page's Contractor back-charge. */
  contractingTie: Tie | null;
  /** Regular payroll plus contractors' pay plus rounding against the page's Total payroll. Null when
      the run has no per-person figures (worked from files rather than from Fingercheck). */
  payrollTie: Tie | null;
};

/**
 * Regroups a worked run for the approval page.
 *
 * `contractorCharged` and `totalPayroll` are the bottom-line figures the page already shows
 * (dollars, as packetSummary gives them); each breakdown is checked against them.
 */
export function approvalBreakdown(input: {
  lines: any[]; people: any[]; departments: any[];
  locationLabel?: (key: string) => string | null | undefined;
  contractorCharged: number | null; totalPayroll: number | null;
}): Breakdown {
  const label = (key: string | null | undefined) => (key ? input.locationLabel?.(key) || key : 'Unassigned');

  /* Overtime is spread over a week's lines pro rata, so a line's pay is rarely whole cents. Rounded line by
     line the pennies drift (two cents on a 46-hour week); handed out by the engine's largest-remainder rule,
     the same one the bills use, the lines add up to the week's pay to the cent. */
  const paidCents = allocateCents((input.lines ?? []).map((l: any) =>
    Number(l.regularPay ?? 0) + Number(l.overtimePay ?? 0) + Number(l.gas ?? 0))).map((d) => Math.round(d * 100));
  const contracting: ContractLine[] = (input.lines ?? []).map((l: any, i: number) => {
    const hours = Number(l.effectiveHours ?? l.hours ?? 0);
    return {
      portfolio: l.novaCost ? 'Nova’s own cost' : label(l.location), property: l.novaCost ? 'Nova’s own cost' : l.shortName ?? 'Unassigned',
      unit: String(l.rmUnit ?? l.code ?? '—'), employee: String(l.employee ?? ''),
      hours: Math.round(hours * 100) / 100,
      /* What the engine priced as paid on the line: straight time, the overtime premium on weeks over
         forty, and gas. Hours x rate alone left the premium out and overstated Made (owner, Nov 2026). */
      paid: paidCents[i],
      /* A stopped line is on no bill (lib/payroll-engine contractorBills), so it bills nothing here either. */
      billed: l.problem ? 0 : cents(l.total),
    };
  });

  const contractors = new Set(contracting.map((l) => l.employee));
  const names = new Map<string, string>((input.departments ?? [])
    .map((d: any) => [String(d.code), String(d.description ?? d.code)]));
  const everyone = (input.people ?? []).map((p: any) => ({
    portfolio: deptPortfolio(String(p.department ?? '')),
    department: names.get(String(p.department)) ?? String(p.department ?? ''),
    employee: String(p.employee ?? ''), role: p.role || '—',
    cost: cents(p.gross) + cents(p.erTax),
  }));
  const payroll = everyone.filter((p) => !contractors.has(p.employee));
  const contractorsPayroll = everyone.filter((p) => contractors.has(p.employee)).reduce((t, p) => t + p.cost, 0);

  const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
  const billed = sum(contracting.map((l) => l.billed));
  const contractingTie = input.contractorCharged == null ? null
    : { breakdown: billed, page: cents(input.contractorCharged), ok: billed === cents(input.contractorCharged) };

  let rounding = 0;
  let payrollTie: Tie | null = null;
  if (everyone.length && input.totalPayroll != null) {
    const people = sum(everyone.map((p) => p.cost));
    const page = cents(input.totalPayroll);
    /* Fingercheck's department totals are rounded once per department, each person's figures once per
       person: at most a cent apart per person (gross and tax each). Anything wider is not rounding, and
       the page says the breakdown does not add up rather than call it rounding. */
    const room = everyone.length + (input.departments ?? []).length;
    rounding = Math.abs(page - people) <= room ? page - people : 0;
    const breakdown = sum(payroll.map((p) => p.cost)) + contractorsPayroll + rounding;
    payrollTie = { breakdown, page, ok: breakdown === page };
  }

  return { contracting, payroll, contractorsPayroll, rounding, contractingTie, payrollTie };
}
