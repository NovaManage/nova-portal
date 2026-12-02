/**
 * The final figures, portfolio by portfolio, against what the approver approved (owner, Nov 24 2026: "once
 * payroll is processed ... I want to see the final numbers per portfolio, because the numbers are not
 * 100% accurate until payroll is processed; if there's a difference ... send him an email with what
 * changed and why").
 *
 * What he approved is read back from the fingerprint kept with his approval (lib/payroll-guide: each
 * bill's total, in cents, as he saw it), so nothing is re-worked to guess what he saw. The final figures
 * are the run's bills worked out from the processed checks. A portfolio is the location a bill belongs
 * to (Nova South, Carriage-Regency, SBM…), its payroll and contractor bills together. Pure.
 */

export type BillChange = { group: string; label: string; approved: number; final: number; diff: number };
export type PortfolioChange = { portfolio: string; approved: number; final: number; diff: number; bills: BillChange[] };

/** "preview-register|nova_c:123456,ns_p:98765" → each bill group's total in cents. */
export function approvedCents(fingerprint: string | null | undefined): Map<string, number> | null {
  if (!fingerprint || !fingerprint.includes('|')) return null;
  const body = fingerprint.slice(fingerprint.indexOf('|') + 1);
  const out = new Map<string, number>();
  for (const part of body.split(',').filter(Boolean)) {
    const at = part.lastIndexOf(':');
    const cents = Number(part.slice(at + 1));
    if (at > 0 && Number.isInteger(cents)) out.set(part.slice(0, at), cents);
  }
  return out;
}

/**
 * Each portfolio's approved and final totals, and each bill within it, in dollars to the cent. Bills only
 * on one side (a bill that appeared or went) count as zero on the other. Portfolios in the order of the
 * groups given.
 */
export function finalAgainstApproved(input: {
  approvedFingerprint: string | null | undefined;
  /** The run's bill headers as worked out now (result.bills with kind 'H'). */
  bills: { group: string; kind: string; amount: number }[];
  /** The run's bill groups: key, label and the location they belong to. */
  groups: { key: string; label: string; location_key?: string | null; location?: string | null }[];
  /** A location key → the portfolio's name. */
  portfolioOf: (locationKey: string | null) => string;
}): { portfolios: PortfolioChange[]; changed: boolean } | null {
  const approved = approvedCents(input.approvedFingerprint);
  if (!approved) return null;
  const finalCents = new Map<string, number>();
  for (const b of input.bills) if (b.kind === 'H') finalCents.set(b.group, (finalCents.get(b.group) ?? 0) + Math.round(b.amount * 100));
  const byPortfolio = new Map<string, BillChange[]>();
  const keys = [...new Set([...input.groups.map((g) => g.key), ...approved.keys(), ...finalCents.keys()])];
  for (const key of keys) {
    const a = approved.get(key) ?? 0, f = finalCents.get(key) ?? 0;
    if (!a && !f) continue;
    const g = input.groups.find((x) => x.key === key);
    const portfolio = input.portfolioOf(g?.location_key ?? g?.location ?? null);
    byPortfolio.set(portfolio, [...(byPortfolio.get(portfolio) ?? []),
      { group: key, label: g?.label ?? key, approved: a / 100, final: f / 100, diff: (f - a) / 100 }]);
  }
  const portfolios = [...byPortfolio.entries()].map(([portfolio, bills]) => {
    const a = bills.reduce((t, b) => t + Math.round(b.approved * 100), 0);
    const f = bills.reduce((t, b) => t + Math.round(b.final * 100), 0);
    return { portfolio, approved: a / 100, final: f / 100, diff: (f - a) / 100, bills };
  });
  return { portfolios, changed: portfolios.some((p) => p.bills.some((b) => Math.round(b.diff * 100) !== 0)) };
}

export type BreakdownRow = { label: string; indent?: boolean; strong?: boolean;
  approved: number | null; final: number; diff: number | null };

/**
 * The final figures laid out as the approver's approval email lays them out (owner, Nov 24 2026: "show the
 * breakdown the same as on the email sent to the approver for approval"): total payroll, the contractor
 * back-charge and each contractor bill, the payroll back-charge and each payroll bill, the total
 * back-charged and Nova's remainder — each against what he approved, in cents.
 *
 * Each bill as he approved it comes from his approval's fingerprint. The total payroll as he saw it is
 * kept with approvals from Nov 24 2026 on (state.tovi.figures.total); before that it was not kept, so
 * total payroll and the remainder have no approved figure (null) on those runs and the page says why.
 */
export function finalBreakdown(input: {
  approvedFingerprint: string | null | undefined;
  approvedTotal: number | null | undefined;
  /** The run's figures now (lib/payroll-packet figures), each bill with its group key. */
  final: { total: number; contractor: { key: string; label: string; amount: number }[];
    payroll: { key: string; label: string; amount: number }[] };
}): BreakdownRow[] | null {
  const approved = approvedCents(input.approvedFingerprint);
  if (!approved) return null;
  const c = (n: number) => Math.round(n * 100);
  const row = (label: string, a: number | null, f: number, extra: Partial<BreakdownRow> = {}): BreakdownRow =>
    ({ label, approved: a == null ? null : a / 100, final: f / 100, diff: a == null ? null : (f - a) / 100, ...extra });
  const bills = (xs: { key: string; label: string; amount: number }[]) =>
    xs.map((x) => row(x.label, approved.get(x.key) ?? 0, c(x.amount), { indent: true }));
  const sum = (xs: { key: string; amount: number }[], side: 'a' | 'f') =>
    xs.reduce((t, x) => t + (side === 'a' ? approved.get(x.key) ?? 0 : c(x.amount)), 0);
  const { contractor, payroll } = input.final;
  const aCharged = sum(contractor, 'a') + sum(payroll, 'a');
  const fCharged = sum(contractor, 'f') + sum(payroll, 'f');
  const aTotal = input.approvedTotal == null ? null : c(input.approvedTotal);
  const fTotal = c(input.final.total);
  return [
    row('Total payroll (gross and employer tax)', aTotal, fTotal, { strong: true }),
    row('Contractor back-charge', sum(contractor, 'a'), sum(contractor, 'f'), { strong: true }),
    ...bills(contractor),
    row('Payroll back-charge', sum(payroll, 'a'), sum(payroll, 'f'), { strong: true }),
    ...bills(payroll),
    row('Total back-charged', aCharged, fCharged, { strong: true }),
    row('Nova’s remainder', aTotal == null ? null : aTotal - aCharged, fTotal - fCharged, { strong: true }),
  ];
}
