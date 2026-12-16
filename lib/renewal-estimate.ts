/**
 * What a policy's renewal is expected to cost, and when that cash goes out (owner, Nov 27 2026).
 *
 *   The amount   last year's premium, moved by how premiums actually moved on the policies renewed
 *                in the last twelve months. The closest group with at least three renewals is used:
 *                the same kind of policy on properties of a similar size, else the same kind of
 *                policy, else every renewal. Within a group the change is premium-weighted: what the
 *                group pays now over what it paid before. Fewer than three anywhere: whatever there
 *                is; none at all: last year's premium as it was. Every estimate says which it used.
 *   The timing   the expiring policy's own terms, one term later. Paid in full: the whole estimate on
 *                the expiry date. Financed or carrier installments: the expiring schedule (down
 *                payment, installments, charges) moved on by the length of the term, each payment
 *                scaled by the estimate over last year's premium, tied to the penny. Escrow: nothing,
 *                the servicer pays. No schedule recorded: the whole estimate on the expiry date.
 *
 * Pure except readRenewalEstimates, which reads with the person's own session. Money in cents.
 */
import { apportionCents } from '@/lib/accrual';
import { readAll } from '@/lib/supabase/read-all';
import { fmtMoney } from '@/components/ui/format';

export type RenewedPair = { code: string | null; units: number | null; beforeCents: number; afterCents: number };
export type Expiring = {
  id: string; policy_number: string; code: string | null; type: string | null; carrier: string | null;
  pay_type: string | null; effective_date: string; expiration_date: string; premiumCents: number; units: number | null;
  cash: { due_date: string; kind: string; amountCents: number }[];
};
export type Basis = { label: string; n: number; beforeCents: number; afterCents: number; pct: number };
export type EstimatePayment = { due_date: string; period_month: string; kind: string; amountCents: number };
export type Estimate = { policy: Expiring; basis: Basis; estimateCents: number; payments: EstimatePayment[]; how: string };

/** Size bands, by units on the policy's properties. */
export function sizeBand(units: number | null): string {
  if (!units) return 'size not recorded';
  if (units < 20) return '1–19 units';
  if (units < 60) return '20–59 units';
  return '60 units or more';
}

const usd = (c: number) => fmtMoney(c / 100);
const pctText = (p: number) => `${p >= 0 ? '+' : '−'}${Math.abs(p * 100).toFixed(1)}%`;

function basisOf(label: string, pairs: RenewedPair[]): Basis {
  const beforeCents = pairs.reduce((t, p) => t + p.beforeCents, 0);
  const afterCents = pairs.reduce((t, p) => t + p.afterCents, 0);
  return { label, n: pairs.length, beforeCents, afterCents, pct: beforeCents > 0 ? afterCents / beforeCents - 1 : 0 };
}

/** The closest group of recent renewals with at least three in it, and its premium-weighted change. */
export function rateFor(p: { code: string | null; units: number | null }, pairs: RenewedPair[]): Basis {
  const usable = pairs.filter((x) => x.beforeCents > 0 && x.afterCents > 0);
  const kind = (p.code ?? '').toUpperCase();
  const sameKind = usable.filter((x) => (x.code ?? '').toUpperCase() === kind && kind);
  const band = sizeBand(p.units);
  const sameSize = sameKind.filter((x) => sizeBand(x.units) === band && p.units);
  if (sameSize.length >= 3) return basisOf(`${kind} renewals on properties of ${band}`, sameSize);
  if (sameKind.length >= 3) return basisOf(`${kind} renewals, every size`, sameKind);
  if (usable.length >= 1) return basisOf(usable.length >= 3 ? 'every renewal' : `every renewal (only ${usable.length} so far)`, usable);
  return { label: 'no renewals recorded in the last twelve months', n: 0, beforeCents: 0, afterCents: 0, pct: 0 };
}

const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)));
  return t.toISOString().slice(0, 10);
};
const monthsBetween = (a: string, b: string) => {
  const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number);
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1));
};

/** The renewal's estimate and its payments, by the expiring policy's own terms. */
export function estimateRenewal(p: Expiring, pairs: RenewedPair[]): Estimate {
  const basis = rateFor(p, pairs);
  const estimateCents = Math.round(p.premiumCents * (1 + basis.pct));
  const term = monthsBetween(p.effective_date, p.expiration_date);
  const ratioText = basis.n
    ? `${basis.label}: ${basis.n} renewal${basis.n === 1 ? '' : 's'} went from ${usd(basis.beforeCents)} to ${usd(basis.afterCents)}, ${pctText(basis.pct)}`
    : 'no renewals recorded in the last twelve months, so last year\'s premium as it is';
  const amountText = `${usd(p.premiumCents)} × ${(1 + basis.pct).toFixed(3)} = ${usd(estimateCents)}`;

  if (p.pay_type === 'escrow') {
    return { policy: p, basis, estimateCents, payments: [], how: `${amountText} (${ratioText}). Escrowed: the servicer pays, so no cash from Nova.` };
  }
  const sched = p.cash.filter((c) => c.amountCents > 0);
  if (p.pay_type === 'paid_in_full' || !sched.length) {
    return { policy: p, basis, estimateCents,
      payments: [{ due_date: p.expiration_date, period_month: `${p.expiration_date.slice(0, 7)}-01`, kind: 'renewal premium', amountCents: estimateCents }],
      how: `${amountText} (${ratioText}). ${p.pay_type === 'paid_in_full' ? 'Paid in full' : 'No schedule recorded'}: due on ${p.expiration_date}.` };
  }
  // The expiring schedule one term later, each payment scaled by estimate ÷ last premium, tied to the penny.
  const scheduleCents = sched.reduce((t, c) => t + c.amountCents, 0);
  const targetCents = Math.round(scheduleCents * (p.premiumCents > 0 ? estimateCents / p.premiumCents : 1));
  const parts = apportionCents(targetCents, sched.map((c) => c.amountCents));
  const payments = sched.map((c, i) => {
    const due = addMonths(c.due_date, term);
    return { due_date: due, period_month: `${due.slice(0, 7)}-01`, kind: c.kind, amountCents: parts[i] };
  }).sort((a, b) => a.due_date.localeCompare(b.due_date));
  return { policy: p, basis, estimateCents, payments,
    how: `${amountText} (${ratioText}). ${p.pay_type === 'financed' ? 'Financed' : 'Carrier installments'}: this year's ${sched.length} payments `
      + `(${usd(scheduleCents)}, charges included), ${term} months later, each × ${(1 + basis.pct).toFixed(3)}, ${usd(targetCents)} in all.` };
}

/** The groups the estimates drew on, for the explanation on the page. */
export function bases(estimates: Estimate[]): Basis[] {
  const m = new Map<string, Basis>();
  for (const e of estimates) if (!m.has(e.basis.label)) m.set(e.basis.label, e.basis);
  return [...m.values()].sort((a, b) => b.n - a.n);
}

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);

/**
 * Every policy expiring in the window with no renewal recorded yet, its estimate and payments, with
 * the person's own session (row level security applies; premiums need Money and accruals).
 */
export async function readRenewalEstimates(sb: any, months: string[], today: string): Promise<Estimate[]> {
  const last = months[months.length - 1];
  const [y, m] = last.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const yearAgo = addMonths(today, -12);

  // Read whole: one read stops at 1,000 rows whatever .limit asks, and a policy past it got no estimate.
  const [{ data: pols }, { data: links }] = await Promise.all([
    readAll(() => sb.from('policies_seen').select('id, policy_number, pay_type, status, is_draft, effective_date, expiration_date, total_premium, policy_types(code, name), carriers(name)')
      .eq('is_draft', false).not('status', 'in', '(cancelled,rewritten)').order('id')),
    readAll(() => sb.from('policy_links').select('predecessor_id, successor_id, kind').neq('kind', 'property_move')
      .order('predecessor_id').order('successor_id')),
  ]);
  const all = (pols ?? []) as any[];
  const byId = new Map(all.map((p) => [p.id, p]));
  const renewed = new Set(((links ?? []) as any[]).map((l) => l.predecessor_id));
  const expiring = all.filter((p) => p.pay_type && p.expiration_date >= months[0] && p.expiration_date < end && !renewed.has(p.id));

  // Units on each policy: its properties' unit counts (properties still on it).
  const ids = [...new Set([...expiring.map((p) => p.id), ...((links ?? []) as any[]).map((l) => l.predecessor_id)])];
  const units = new Map<string, number>();
  const cash = new Map<string, Expiring['cash']>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const [{ data: al }, { data: ce }] = await Promise.all([
      sb.from('policy_allocations_seen').select('policy_id, ended_date, properties(unit_count)').in('policy_id', chunk),
      sb.from('cash_events').select('policy_id, due_date, kind, amount').in('policy_id', chunk.filter((id) => expiring.some((p) => p.id === id))),
    ]);
    for (const a of (al ?? []) as any[]) if (!a.ended_date && a.properties?.unit_count) units.set(a.policy_id, (units.get(a.policy_id) ?? 0) + Number(a.properties.unit_count));
    for (const c of (ce ?? []) as any[]) {
      const list = cash.get(c.policy_id) ?? [];
      list.push({ due_date: c.due_date, kind: c.kind, amountCents: cents(c.amount) });
      cash.set(c.policy_id, list);
    }
  }

  // The renewals of the last twelve months: last term's premium against the new one.
  const pairs: RenewedPair[] = ((links ?? []) as any[]).filter((l) => l.kind === 'renewal').flatMap((l) => {
    const a = byId.get(l.predecessor_id), b = byId.get(l.successor_id);
    if (!a || !b || b.effective_date < yearAgo || b.effective_date > today) return [];
    if (a.total_premium == null || b.total_premium == null) return [];
    return [{ code: a.policy_types?.code ?? null, units: units.get(a.id) ?? null, beforeCents: cents(a.total_premium), afterCents: cents(b.total_premium) }];
  });

  return expiring.filter((p) => p.total_premium != null).map((p) => estimateRenewal({
    id: p.id, policy_number: p.policy_number, code: p.policy_types?.code ?? null, type: p.policy_types?.name ?? null,
    carrier: p.carriers?.name ?? null, pay_type: p.pay_type, effective_date: p.effective_date, expiration_date: p.expiration_date,
    premiumCents: cents(p.total_premium), units: units.get(p.id) ?? null, cash: cash.get(p.id) ?? [],
  }, pairs));
}

/** The estimates as cash rows for the twelve months: one per payment falling in them. */
export function estimateRows(estimates: Estimate[], months: string[]) {
  const inWindow = new Set(months);
  return estimates.flatMap((e) => e.payments.filter((x) => inWindow.has(x.period_month)).map((x) => ({
    period_month: x.period_month, source: 'renewal', policy_id: e.policy.id, policy_number: e.policy.policy_number,
    policy_type: e.policy.code, carrier: e.policy.carrier, due_date: x.due_date, kind: `renewal ${x.kind.replace(/_/g, ' ')}`,
    amount: x.amountCents / 100, how: e.how,
  })));
}

/**
 * The renewals' estimated journal lines (owner, Nov 27 2026: "the accruals should follow the estimation
 * and flag the estimated numbers"): each estimate spread as the journals spread a premium, eleven even
 * months from the renewal's first month and the last taking the odd cents, and each month shared over
 * the properties still on the policy by their premium (equally when the breakdown isn't entered).
 */
export function estimateAccrualRows(estimates: Estimate[], months: string[],
  linesOf: Map<string, { property: string | null; parent: string | null; entity: string | null; premiumCents: number | null; ended_date: string | null; property_id?: string | null }[]>) {
  const inWindow = new Set(months);
  const out: { period_month: string; policy_id: string; entity: string | null; property: string | null; rollup_property: string | null;
    policy_type: string | null; amount: number; estimated: true; property_id: string | null }[] = [];
  for (const e of estimates) {
    const total = e.estimateCents;
    if (!total) continue;
    const base = Math.trunc(total / 12);
    const start = `${e.policy.expiration_date.slice(0, 7)}-01`;
    const lines = (linesOf.get(e.policy.id) ?? []).filter((l) => !l.ended_date);
    const use = lines.length ? lines : [{ property: null, parent: null, entity: null, premiumCents: null, ended_date: null, property_id: null }];
    const equal = use.some((l) => l.premiumCents == null) || use.every((l) => !l.premiumCents);
    for (let i = 0; i < 12; i++) {
      const month = `${addMonths(start, i).slice(0, 7)}-01`;
      if (!inWindow.has(month)) continue;
      const cents = i === 11 ? total - base * 11 : base;
      const parts = apportionCents(cents, use.map((l) => (equal ? 1 : l.premiumCents ?? 0)));
      use.forEach((l, k) => {
        if (parts[k]) out.push({ period_month: month, policy_id: e.policy.id, entity: l.entity, property: l.property,
          rollup_property: l.parent ?? l.property, policy_type: e.policy.code, amount: parts[k] / 100, estimated: true,
          property_id: l.property_id ?? null });
      });
    }
  }
  return out;
}
