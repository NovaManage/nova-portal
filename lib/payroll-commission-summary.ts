/**
 * The commission run in one short summary, for the approver. There is nothing for him to approve on a
 * commission run (owner, Nov 2026); he is told what it came to, in the figures he reads on the
 * fortnightly approval: what the payroll cost, what goes back to owners by location, and what
 * is left to Nova — then the mix of leases, and who was paid what.
 *
 * Pure, in cents throughout, so every figure ties to the run (`npm run test:commission`).
 */

import type { CommissionChecks } from '@/lib/payroll-commission-fc';

export type SummaryRow = { label: string; indent?: boolean; cents: number | null };
/** One portfolio (a commission bill's location): what its owners were charged against what its agents were paid. */
export type PortfolioRow = { label: string; lines: number; paidCents: number; chargedCents: number; madeCents: number };
export type CommissionSummary = {
  rows: SummaryRow[];
  /* Like the contractors' breakdown (owner, Nov 2026): commission is meant to make Nova money, so
     each portfolio shows what it was charged, what its agents were paid, and what Nova made. */
  portfolios: PortfolioRow[];
  mix: { label: string; count: number; billedCents: number }[];
  agents: { name: string; cents: number }[];
  byCheck: { name: string; cents: number }[];
  notes: string[];
};

const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100);
const TYPE_ORDER = ['MI', 'T', 'R', 'INS'];

/** "Carriage Comission Bill" → "Carriage". */
export const portfolioName = (label: string) => label.replace(/\s+com+is+ion\s+bill$/i, '').trim() || label;

export function commissionSummary(p: {
  review: any[]; bills: any[]; groups: { key: string; label: string; location?: string }[];
  checks: CommissionChecks | null;
}): CommissionSummary {
  const billed = p.review.filter((r) => !r.noBill && r.typeCode !== 'INS' && (r.charge ?? 0) > 0);
  const filePaid = p.review.filter((r) => !r.noBill).reduce((t, r) => t + cents(r.paid), 0);
  const byCheckLines = p.review.filter((r) => r.noBill);

  /* What the payroll cost Nova: Fingercheck's gross and employer tax once it is processed,
     the file's paid total until then (said in a note). */
  const cost = p.checks ? p.checks.grossCents + p.checks.erTaxCents : filePaid;
  const charged = (p.bills ?? []).filter((b: any) => b.kind === 'H').reduce((t: number, b: any) => t + cents(b.amount), 0);
  const perBill = p.groups.map((g) => ({ label: g.label,
    cents: (p.bills ?? []).filter((b: any) => b.group === g.key && b.kind === 'H').reduce((t: number, b: any) => t + cents(b.amount), 0) }))
    .filter((x) => x.cents !== 0);
  const outside = byCheckLines.reduce((t, r) => t + cents(r.paid), 0);

  const paidAll = p.review.reduce((t, r) => t + cents(r.paid), 0);
  const erTax = p.checks ? p.checks.erTaxCents : 0;
  const made = charged - (cost + outside);
  const rows: SummaryRow[] = [
    { label: 'Charged to owners', cents: charged },
    ...perBill.map((x) => ({ label: portfolioName(x.label), indent: true, cents: x.cents })),
    { label: 'Paid to agents', cents: paidAll },
    ...(outside ? [{ label: 'of which by check from 1491, not on payroll', indent: true, cents: outside }] : []),
    ...(p.checks ? [{ label: 'Employer tax on the commission payroll', cents: erTax }] : []),
    { label: made >= 0 ? 'Nova made' : 'Nova lost', cents: Math.abs(made) },
  ];

  /* By portfolio: each bill's location, its lines, and what its agents were paid (employer tax is
     taken off once, in the total: it is not billed and not split by portfolio). */
  const portfolios: PortfolioRow[] = p.groups.map((g) => {
    const mine = p.review.filter((r) => (g.location ? r.location === g.location : false));
    const chargedCents = (p.bills ?? []).filter((b: any) => b.group === g.key && b.kind === 'H').reduce((t: number, b: any) => t + cents(b.amount), 0);
    const paidCents = mine.reduce((t, r) => t + cents(r.paid), 0);
    return { label: portfolioName(g.label), lines: mine.length, paidCents, chargedCents, madeCents: chargedCents - paidCents };
  }).filter((x) => x.lines || x.chargedCents);

  const label = (t: string, fallback: string) => ({ MI: 'Move-ins', T: 'Transfers', R: 'Renewals', INS: 'Inspections' } as any)[t] ?? fallback;
  const types = [...new Set(p.review.map((r) => r.typeCode))]
    .sort((a, b) => (TYPE_ORDER.indexOf(a) + 1 || 99) - (TYPE_ORDER.indexOf(b) + 1 || 99));
  const mix = types.map((t) => ({ label: label(t, p.review.find((r) => r.typeCode === t)?.type ?? t),
    count: p.review.filter((r) => r.typeCode === t).length,
    billedCents: billed.filter((r) => r.typeCode === t).reduce((s, r) => s + cents(r.charge), 0) }));

  /* Who was paid what: Fingercheck's checks once processed, else the file's lines, by person. */
  const agents = p.checks ? p.checks.people.map((x) => ({ name: x.name, cents: x.grossCents })) : (() => {
    const m = new Map<string, number>();
    for (const r of p.review.filter((x) => !x.noBill)) {
      for (const line of String(r.who ?? '').split('\n')) {
        const [name, , amount] = line.split(' - ');
        if (!name) continue;
        m.set(name.trim(), (m.get(name.trim()) ?? 0) + cents(String(amount ?? '').replace(/[$,]/g, '')));
      }
    }
    return [...m.entries()].map(([name, c]) => ({ name, cents: c })).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  })();
  const byCheck = byCheckLines.map((r) => ({ name: String(r.who ?? '').split(' - ')[0] || 'Paid by check', cents: cents(r.paid) }));

  const notes: string[] = [];
  if (!p.checks) notes.push('Fingercheck has not processed this payroll yet: the cost is the file’s paid total, before employer tax.');
  const zero = p.review.filter((r) => !r.noBill && r.typeCode !== 'INS' && r.charge === 0).length;
  if (zero) notes.push(`${zero} line${zero === 1 ? ' is' : 's are'} paid but not billed to the owner (already billed, or decided so on the run).`);
  const overridden = p.review.filter((r) => r.override).length;
  if (overridden) notes.push(`${overridden} line${overridden === 1 ? '' : 's'} went ahead past a Rent Manager flag, with the reason kept on the run.`);
  return { rows, portfolios, mix, agents, byCheck, notes };
}
