/**
 * lib/accrual.ts — Nova Realty insurance tracker
 *
 * MONEY-CRITICAL. Every figure the tracker reports comes out of this file.
 *
 * The rules it implements, all settled with the office:
 *
 *  1. Premium accrues in EVEN TWELFTHS from the effective month. Not calendar-
 *     prorated. A 12/16/2025 policy accrues Dec-2025 .. Nov-2026, and its
 *     renewal picks up at Dec-2026 with no gap.
 *  2. The FINANCE FEE accrues over the NOTE term (installment_count months from
 *     the first installment), not the policy term. Different denominator,
 *     different end date, separate GL account.
 *  3. Cash events exist only for NON-ESCROWED policies. Escrowed premium leaves
 *     through the servicer, not Nova's account.
 *  4. NOTHING IS EVER RESTATED. A cancellation does not recompute history; it
 *     emits negative offsetting entries against the months no longer covered.
 *  5. Rounding always ties. Cents left over by division land on the final
 *     period, so the schedule sums to the premium exactly.
 */

export type PayType = 'escrow' | 'financed' | 'carrier_installment' | 'paid_in_full';
import { fmtMoney as money } from '@/components/ui/format';
export type CancellationBasis = 'pro_rata' | 'short_rate' | 'flat';
export type AccrualCategory = 'premium' | 'finance_charge';
export type AccrualSource = 'schedule' | 'refund_writeoff' | 'cancellation_adjustment';

export interface Policy {
  id: string;
  policyNumber: string;
  policyTypeId: string;
  effectiveDate: string;   // ISO yyyy-mm-dd
  expirationDate: string;
  totalPremium: number;    // dollars
  payType: PayType;
}

export interface Allocation {
  id: string;
  policyId: string;
  entityId: string;
  propertyId: string | null;
  premium: number;         // the broker's breakdown for this property
}

export interface FinanceTerms {
  downPayment: number;
  installmentCount: number;
  firstInstallmentDate: string;
  financeFee: number;
  statedInstallment?: number | null;   // what the agreement says, for checking
  /** The premium this agreement financed. Null means the whole policy. */
  coversPremium?: number | null;
  /** Set when it financed one policy line, as with a mid-term addition. */
  allocationId?: string | null;
  /**
   * The lines this agreement's charge belongs to, when it is not scoped to one.
   * A note written before a property was added financed the premium as it stood;
   * the property added later is financed by its own note, if at all, so the
   * original charge must not follow it onto that line.
   */
  coversAllocationIds?: string[] | null;
  /** When the down payment is actually taken — usually at binding. */
  downPaymentDate?: string | null;
}

export interface AccrualEntry {
  policyId: string;
  allocationId: string;
  entityId: string;
  propertyId: string | null;
  policyTypeId: string;
  periodMonth: string;     // ISO first-of-month
  category: AccrualCategory;
  source: AccrualSource;
  amount: number;          // negative for refund_writeoff
  /** Journal entry memo. Populated on cancellation rows so a month that looks
   *  odd a year later explains itself without opening the policy. */
  memo?: string;
  refundEventId?: string;
}

export interface CashEvent {
  policyId: string;
  dueDate: string;
  kind: 'down_payment' | 'installment' | 'full_payment' | 'refund';
  amount: number;
  isComputed: boolean;
}

// ---------------------------------------------------------------------------
// Money and date helpers
// ---------------------------------------------------------------------------

/** Work in integer cents everywhere. Floats do not add up. */
const toCents = (dollars: number) => Math.round(dollars * 100);
const toDollars = (cents: number) => cents / 100;

/**
 * Split an amount into n parts that sum EXACTLY to the original.
 * Every part gets floor(total/n); the remainder cents go onto the LAST part.
 * Putting them last (rather than spreading them) keeps every month but one
 * identical, which is what someone eyeballing the schedule expects to see.
 */
function splitEvenly(totalCents: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(Math.abs(totalCents) / n);
  const sign = totalCents < 0 ? -1 : 1;
  const parts = Array(n).fill(base * sign);
  const used = base * n * sign;
  parts[n - 1] += totalCents - used;
  return parts;
}

// ---------------------------------------------------------------------------
// One note, several policies
// ---------------------------------------------------------------------------

/** A policy on a note's Schedule of Policies, with the premium the note lists. */
export interface NoteMember { policyId: string; premium: number }

/**
 * Split whole cents by weight so the parts sum EXACTLY to the total.
 * Largest remainder: everyone gets the floor of their share, then the cents left
 * over go to the largest fractions, earliest first on a tie. Unlike putting the
 * remainder on the last line, no single part drifts by more than a cent.
 */
export function apportionCents(totalCents: number, weights: number[]): number[] {
  const base = weights.reduce((s, w) => s + w, 0);
  if (!weights.length) return [];
  if (base <= 0) return splitEvenly(totalCents, weights.length);
  const sign = totalCents < 0 ? -1 : 1;
  const abs = Math.abs(totalCents);
  const parts = weights.map((w) => Math.floor((abs * w) / base));
  const rem = weights.map((w) => (abs * w) % base);
  let left = abs - parts.reduce((s, v) => s + v, 0);
  const order = rem.map((r, i) => i).sort((a, b) => rem[b] - rem[a] || a - b);
  for (const i of order) { if (left <= 0) break; parts[i] += 1; left -= 1; }
  return parts.map((p) => p * sign);
}

/**
 * This policy's share of one figure on a note — the charge, the down payment.
 *
 * Every policy on the note goes live separately, so the split must come out the
 * same whichever policy asks: members are ordered by id before apportioning, and
 * the shares of all members add back to the note's figure to the penny.
 * A note covering one policy returns the figure untouched.
 */
export function noteShareOf(amount: number, members: NoteMember[], policyId: string): number {
  if (members.length <= 1) return amount;
  const sorted = [...members].sort((a, b) => a.policyId.localeCompare(b.policyId));
  const idx = sorted.findIndex((m) => m.policyId === policyId);
  if (idx < 0) return 0;
  const parts = apportionCents(toCents(amount), sorted.map((m) => toCents(m.premium)));
  return toDollars(parts[idx]);
}

/** One payment on a note's schedule, as this policy carries it. Whole cents. */
export interface NotePayment {
  dueDate: string;
  kind: 'down_payment' | 'installment';
  premiumCents: number;
  chargeCents: number;
}

/**
 * The payments one policy makes on a note: its share of the down payment, then
 * its share of each installment, split into premium and finance charge. The down
 * payment carries no charge because nothing is borrowed on it.
 *
 * The note's own installments come first — the balance and the charge spread
 * evenly, leftover cents on the last, which is what the lender drafts. Each one is
 * then shared across the policies by what they still owe, and the last takes up
 * the cents, so every month adds up to the lender's figure across the note AND
 * every policy adds up to its share of it.
 *
 * This is the schedule the portal builds when terms are saved and the one go-live
 * builds when none was entered, so the two can never disagree.
 */
export function noteSchedule(
  terms: {
    downPayment: number; installmentCount: number; firstInstallmentDate: string;
    downPaymentDate?: string | null; financeFee: number; coversPremium?: number | null;
  },
  members: NoteMember[],
  policyId: string,
  fallbackPremium: number,
): NotePayment[] {
  const count = Math.max(1, Math.floor(terms.installmentCount || 0));
  const shared = members.length > 1;
  const covered = shared
    ? members.find((m) => m.policyId === policyId)?.premium ?? 0
    : members[0]?.premium ?? terms.coversPremium ?? fallbackPremium;
  const downCents = toCents(noteShareOf(terms.downPayment, members, policyId));
  const chargeCents = toCents(noteShareOf(terms.financeFee, members, policyId));

  let premiumParts = splitEvenly(toCents(covered) - downCents, count);
  let chargeParts = splitEvenly(chargeCents, count);
  if (shared) {
    const sorted = [...members].sort((a, b) => a.policyId.localeCompare(b.policyId));
    const idx = sorted.findIndex((m) => m.policyId === policyId);
    if (idx < 0) return [];
    const owed = sorted.map((m) => toCents(m.premium)
      - toCents(noteShareOf(terms.downPayment, members, m.policyId)));
    const charged = sorted.map((m) => toCents(noteShareOf(terms.financeFee, members, m.policyId)));
    const noteTotal = (v: number[]) => v.reduce((t, x) => t + x, 0);
    premiumParts = shareInstallments(
      splitEvenly(noteTotal(owed), count), owed)[idx];
    chargeParts = shareInstallments(
      splitEvenly(noteTotal(charged), count), charged)[idx];
  }

  const out: NotePayment[] = [];
  if (downCents > 0) {
    out.push({ dueDate: terms.downPaymentDate ?? terms.firstInstallmentDate,
      kind: 'down_payment', premiumCents: downCents, chargeCents: 0 });
  }
  for (let i = 0; i < count; i++) {
    out.push({ dueDate: sameDayMonthsOn(terms.firstInstallmentDate, i),
      kind: 'installment', premiumCents: premiumParts[i], chargeCents: chargeParts[i] });
  }
  return out;
}

/**
 * The plan whose premium follows a draft policy's premium when that changes, or
 * null. Only a plan written for this policy alone, for all of it, and still at
 * the old premium follows: a note over several policies, one written for some
 * properties, a second agreement on the policy, or a figure a person set apart
 * from the premium is theirs to change (WBP1000417, Nov 2026).
 */
export function planFollowingPremium(
  plans: { id: string; scoped: boolean; members: number; premiumCents: number }[],
  oldCents: number, newCents: number,
): string | null {
  if (oldCents === newCents || plans.length !== 1) return null;
  const [p] = plans;
  return !p.scoped && p.members === 1 && p.premiumCents === oldCents ? p.id : null;
}

/**
 * Which payment each stored charge belongs to, for showing a schedule.
 *
 * Charges are stored as their own rows, matched to a payment by due date. The
 * down payment and the first installment are often due the same day, and matching
 * by date alone put that installment's finance charge beside the down payment as
 * well: the charge showed twice, the total read high, and saving the schedule
 * wrote it twice (Nov 2026, NCP-8000417-00). Each charge now goes to exactly one
 * payment on its date: an installment (or any payment but a down payment) first,
 * since nothing is borrowed on a down payment, and the down payment only when it
 * is the only payment that day. A charge with no payment on its date is returned
 * in `unmatched`, so it is never dropped silently.
 */
export function pairCharges<P extends { due_date: string; kind: string },
  C extends { due_date: string; amount: number | string }>(
  payments: P[], charges: C[],
): { byPayment: (C | null)[]; unmatched: C[] } {
  const byPayment: (C | null)[] = payments.map(() => null);
  const unmatched: C[] = [];
  for (const ch of charges) {
    const free = payments.map((p, i) => i)
      .filter((i) => payments[i].due_date === ch.due_date && !byPayment[i]);
    const i = free.find((j) => payments[j].kind !== 'down_payment') ?? free[0];
    if (i === undefined) unmatched.push(ch); else byPayment[i] = ch;
  }
  return { byPayment, unmatched };
}

/**
 * Split a figure across property lines the way the finance charge accrues: each
 * line takes its proportion of the premium, and the cents left over land on the
 * last line, so the parts add back to the figure exactly.
 */
export function splitByWeight(totalCents: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const base = weights.reduce((s, w) => s + w, 0);
  const parts = weights.map((w) => base > 0
    ? Math.floor((totalCents * w) / base)
    : Math.floor(totalCents / weights.length));
  parts[parts.length - 1] += totalCents - parts.reduce((s, v) => s + v, 0);
  return parts;
}

/**
 * Share each installment across the policies so the columns tie as well as the
 * rows: every installment but the last is apportioned by what each policy owes,
 * and the last gives each policy whatever brings it to its total. Because both the
 * installments and the totals add up to the same note, the last installment still
 * adds up to the lender's figure. Returns [policy][installment], in cents.
 */
function shareInstallments(installments: number[], totals: number[]): number[][] {
  const out = totals.map(() => Array(installments.length).fill(0) as number[]);
  const paid = totals.map(() => 0);
  installments.forEach((amount, i) => {
    const last = i === installments.length - 1;
    const parts = last
      ? totals.map((t, p) => t - paid[p])
      : apportionCents(amount, totals);
    parts.forEach((c, p) => { out[p][i] = c; paid[p] += c; });
  });
  return out;
}

/** The same day of the month, n months on — the 31st lands on the last day of a short month. */
export function sameDayMonthsOn(iso: string, n: number): string {
  const month = addMonths(`${iso.slice(0, 7)}-01`, n);
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = Math.min(Number(iso.slice(8, 10)), last);
  return `${month.slice(0, 8)}${String(day).padStart(2, '0')}`;
}

/**
 * The gap between what a shared note says it covers and the premiums listed per
 * policy — typically taxes and fees the note carries on its own line. Until that
 * is assigned to a policy, the per-policy payments cannot add up to the note's.
 */
export function noteGap(coversPremium: number | null, members: NoteMember[]): number {
  if (members.length <= 1 || coversPremium == null) return 0;
  const listed = members.reduce((s, m) => s + toCents(m.premium), 0);
  return toDollars(toCents(coversPremium) - listed);
}

const fmtMoney = (d: number) => money(Math.abs(d));

/** First of the month containing `iso`, as yyyy-mm-01. */
function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

/** Add n months to a yyyy-mm-01 string. */
function addMonths(monthIso: string, n: number): string {
  const y = Number(monthIso.slice(0, 4));
  const m = Number(monthIso.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12 + 1;
  return `${yy}-${String(mm).padStart(2, '0')}-01`;
}

/** Inclusive day count between two ISO dates. */
function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

// ---------------------------------------------------------------------------
// 1. Premium accrual — even twelfths from the effective month
// ---------------------------------------------------------------------------

export const ACCRUAL_MONTHS = 12;

/**
 * One entry per allocation line per month. Each line's own premium is split
 * into twelfths, so the property-level figures tie to the broker's breakdown
 * rather than to a share of a rounded total.
 */
export function generatePremiumAccrual(
  policy: Policy,
  allocations: Allocation[],
): AccrualEntry[] {
  const startMonth = monthStart(policy.effectiveDate);
  const entries: AccrualEntry[] = [];

  for (const alloc of allocations) {
    const parts = splitEvenly(toCents(alloc.premium), ACCRUAL_MONTHS);
    parts.forEach((cents, i) => {
      entries.push({
        policyId: policy.id,
        allocationId: alloc.id,
        entityId: alloc.entityId,
        propertyId: alloc.propertyId,
        policyTypeId: policy.policyTypeId,
        periodMonth: addMonths(startMonth, i),
        category: 'premium',
        source: 'schedule',
        amount: toDollars(cents),
      });
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// 2. Finance charge accrual — over the NOTE term, not the policy term
// ---------------------------------------------------------------------------

/**
 * The fee is allocated across properties on the same proportional basis as the
 * premium (a line carrying 40% of the premium carries 40% of the fee), then
 * split into installment_count months from the first installment.
 *
 * A 12-month policy financed over 9 installments accrues premium for 12 months
 * and finance charge for 9. Months 10-12 carry premium only. Treating the fee
 * as another twelfth would be wrong in both directions and would not show up in
 * any annual total.
 */
export function generateFinanceChargeAccrual(
  policy: Policy,
  allocations: Allocation[],
  terms: FinanceTerms,
): AccrualEntry[] {
  const charged = policy.payType === 'financed' || policy.payType === 'carrier_installment';
  if (!charged || terms.financeFee <= 0) return [];

  // A second agreement written for a mid-term addition financed one line only.
  // Its charge belongs to that property, not spread across the whole policy —
  // and the note that came before it never financed that property at all.
  const scoped = terms.allocationId
    ? allocations.filter(a => a.id === terms.allocationId)
    : terms.coversAllocationIds
      ? allocations.filter(a => terms.coversAllocationIds!.includes(a.id))
      : allocations;
  if (!scoped.length) return [];

  const totalPremiumCents = scoped.reduce((s, a) => s + toCents(a.premium), 0)
    || toCents(policy.totalPremium);
  const feeCents = toCents(terms.financeFee);
  const startMonth = monthStart(terms.firstInstallmentDate);
  const entries: AccrualEntry[] = [];

  // Proportional split of the fee across allocation lines, remainder to the last
  // line so the fee ties to the penny.
  const shares = scoped.map(a =>
    Math.floor((feeCents * toCents(a.premium)) / totalPremiumCents),
  );
  const shortfall = feeCents - shares.reduce((s, v) => s + v, 0);
  if (shares.length) shares[shares.length - 1] += shortfall;

  scoped.forEach((alloc, idx) => {
    const parts = splitEvenly(shares[idx], terms.installmentCount);
    parts.forEach((cents, i) => {
      if (cents === 0) return;
      entries.push({
        policyId: policy.id,
        allocationId: alloc.id,
        entityId: alloc.entityId,
        propertyId: alloc.propertyId,
        policyTypeId: policy.policyTypeId,
        periodMonth: addMonths(startMonth, i),
        category: 'finance_charge',
        source: 'schedule',
        amount: toDollars(cents),
      });
    });
  });
  return entries;
}

// ---------------------------------------------------------------------------
// 3. Cash events — non-escrowed only
// ---------------------------------------------------------------------------

export interface InstallmentCheck {
  computedInstallment: number;
  statedInstallment: number | null;
  matches: boolean | null;   // null when the agreement figure was not entered
}

export function generateCashEvents(
  policy: Policy,
  terms?: FinanceTerms,
): { events: CashEvent[]; check: InstallmentCheck | null } {
  if (policy.payType === 'escrow') return { events: [], check: null };

  if (policy.payType === 'paid_in_full') {
    return {
      events: [{
        policyId: policy.id,
        dueDate: policy.effectiveDate,
        kind: 'full_payment',
        amount: policy.totalPremium,
        isComputed: true,
      }],
      check: null,
    };
  }

  if (policy.payType === 'carrier_installment') {
    // Carrier bills on its own schedule with its own fees. Entered from the
    // invoice, never computed — guessing here would silently corrupt the
    // month-ahead forecast.
    return { events: [], check: null };
  }

  // Financed.
  if (!terms) throw new Error('Financed policy requires finance terms');

  const covered = terms.coversPremium ?? policy.totalPremium;
  const financedCents =
    toCents(covered) - toCents(terms.downPayment) + toCents(terms.financeFee);
  const parts = splitEvenly(financedCents, terms.installmentCount);

  const events: CashEvent[] = [{
    policyId: policy.id,
    dueDate: terms.downPaymentDate
      ?? (terms.firstInstallmentDate < policy.effectiveDate
        ? terms.firstInstallmentDate : policy.effectiveDate),
    kind: 'down_payment',
    amount: terms.downPayment,
    isComputed: true,
  }];

  const firstMonth = monthStart(terms.firstInstallmentDate);
  const dayOfMonth = terms.firstInstallmentDate.slice(8, 10);
  parts.forEach((cents, i) => {
    events.push({
      policyId: policy.id,
      dueDate: `${addMonths(firstMonth, i).slice(0, 8)}${dayOfMonth}`,
      kind: 'installment',
      amount: toDollars(cents),
      isComputed: true,
    });
  });

  // Every installment but the last is the regular figure; compare that one to
  // the agreement. A mismatch is a transcription error, caught at entry.
  const computed = toDollars(parts[0]);
  const stated = terms.statedInstallment ?? null;
  return {
    events,
    check: {
      computedInstallment: computed,
      statedInstallment: stated,
      matches: stated === null ? null : Math.abs(stated - computed) < 0.01,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Cancellation — write off forward, never restate
// ---------------------------------------------------------------------------

export interface CancellationResult {
  /** Offsetting entries. Sum equals the refund exactly, by construction. */
  writeOffs: AccrualEntry[];
  /** Total written off. Always equals `refundApplied`. */
  writtenOff: number;
  /** The refund the write-off was driven by (actual if known, else expected). */
  refundApplied: number;
  /** What the carrier should return on a true daily basis — the amount to verify. */
  expectedRefund: number;
  /** actual minus expected. Non-zero means query the carrier. */
  refundVariance: number | null;
  /**
   * What landed in the cancellation month after the wholly-future months were
   * written off at their scheduled amounts.
   *
   * Negative is normal — it is the unearned part of the cancellation month plus
   * the half-month offset between calendar-aligned accrual and a mid-month
   * policy term. POSITIVE means the refund was smaller than the remaining
   * schedule, i.e. a short-rate penalty, and that penalty is correctly booked
   * as an expense in the month the policy was cancelled.
   */
  cancellationMonthAdjustment: number;
}

/**
 * THE REFUND DRIVES THE WRITE-OFF. Not the other way round.
 *
 * Months wholly after the cancellation are written off at their scheduled
 * amount — coverage plainly ended. The cancellation month then absorbs whatever
 * is left of the refund, so the total written off ties to the money exactly.
 *
 * That absorption is doing real work. A policy running the 16th to the 16th
 * accrues on calendar months from the 1st, so the schedule sits about half a
 * month ahead of actual coverage. Writing off only the remaining schedule would
 * leave that half month permanently over-accrued — roughly $2,900 on a $70k
 * policy. Driving from the refund puts it where it belongs.
 *
 * Closed months are never touched. That is the no-restate rule.
 */
export function generateCancellation(
  policy: Policy,
  scheduled: AccrualEntry[],
  cancellationDate: string,
  basis: CancellationBasis,
  opts?: {
    carrierEarnedPremium?: number; actualRefund?: number;
    /** Surplus lines taxes and stamping fees: fully earned, so outside what a pro rata
        or flat cancellation returns. The schedule still carries them; the expected
        refund does not. */
    nonRefundable?: number;
  },
): CancellationResult {
  const cancelMonth = monthStart(cancellationDate);
  const premiumRows = scheduled.filter(
    e => e.category === 'premium' && e.source === 'schedule',
  );

  // What the carrier should return.
  let expectedCents: number;
  if (basis === 'short_rate') {
    if (opts?.carrierEarnedPremium === undefined) {
      throw new Error('Short-rate cancellation requires the carrier earned premium');
    }
    expectedCents = toCents(policy.totalPremium) - toCents(opts.carrierEarnedPremium);
  } else {
    // What can come back at all: the premium less what the carrier keeps whatever happens.
    const refundableCents = toCents(policy.totalPremium) - toCents(opts?.nonRefundable ?? 0);
    if (basis === 'flat') {
      expectedCents = refundableCents;
    } else {
      const termDays = daysBetween(policy.effectiveDate, policy.expirationDate);
      const unusedDays = daysBetween(cancellationDate, policy.expirationDate);
      expectedCents = Math.round((refundableCents * unusedDays) / termDays);
    }
  }

  const actualCents = opts?.actualRefund !== undefined ? toCents(opts.actualRefund) : null;
  const refundCents = actualCents ?? expectedCents;

  // Split the refund across allocation lines in proportion to their premium.
  const allocIds = [...new Set(premiumRows.map(r => r.allocationId))];
  const allocPremium = new Map<string, number>();
  for (const r of premiumRows) {
    allocPremium.set(r.allocationId, (allocPremium.get(r.allocationId) ?? 0) + toCents(r.amount));
  }
  const totalCents = [...allocPremium.values()].reduce((s, v) => s + v, 0);
  const shares = allocIds.map(id =>
    Math.floor((refundCents * (allocPremium.get(id) ?? 0)) / totalCents),
  );
  if (shares.length) shares[shares.length - 1] += refundCents - shares.reduce((s, v) => s + v, 0);

  const basisLabel =
    basis === 'pro_rata' ? 'pro rata' : basis === 'short_rate' ? 'short rate' : 'flat';
  const baseMemo =
    `Cancellation of policy ${policy.policyNumber} ` +
    `(eff ${policy.effectiveDate}), cancelled ${cancellationDate}, ` +
    `${basisLabel}; refund ${fmtMoney(toDollars(refundCents))}` +
    (actualCents !== null && actualCents !== expectedCents
      ? ` (expected ${fmtMoney(toDollars(expectedCents))})`
      : '');

  const writeOffs: AccrualEntry[] = [];
  let writtenOffCents = 0;
  let cancelMonthCents = 0;

  allocIds.forEach((allocId, idx) => {
    const rows = premiumRows.filter(r => r.allocationId === allocId);
    const share = shares[idx];

    // Flat cancellation reverses everything from the effective month.
    const futureRows = basis === 'flat'
      ? rows
      : rows.filter(r => r.periodMonth > cancelMonth);

    let placedCents = 0;
    for (const row of futureRows) {
      const cents = toCents(row.amount);
      placedCents += cents;
      writtenOffCents += cents;
      writeOffs.push({
        ...row,
        source: 'refund_writeoff',
        amount: toDollars(-cents),
        memo: baseMemo,
      });
    }

    /* The cancellation month takes the remainder — positive or negative. On a flat
       cancellation too: every month comes off, and whatever the carrier did not
       return (taxes it keeps, or a refund short of the premium) stays as an expense
       in the month of cancellation. The refund drives the write-off on every basis. */
    const remainder = share - placedCents;
    if (remainder !== 0) {
      const template = rows.find(r => r.periodMonth === cancelMonth) ?? rows[rows.length - 1];
      cancelMonthCents += remainder;
      writtenOffCents += remainder;
      writeOffs.push({
        ...template,
        periodMonth: cancelMonth,
        source: remainder >= 0 ? 'refund_writeoff' : 'cancellation_adjustment',
        amount: toDollars(-remainder),
        memo: remainder < 0
          ? `${baseMemo}. Short-rate penalty retained by carrier: ` +
            `${fmtMoney(toDollars(-remainder))}`
          : `${baseMemo}. Cancellation month adjustment`,
      });
    }
  });

  return {
    writeOffs,
    writtenOff: toDollars(writtenOffCents),
    refundApplied: toDollars(refundCents),
    expectedRefund: toDollars(expectedCents),
    refundVariance: actualCents === null ? null : toDollars(actualCents - expectedCents),
    cancellationMonthAdjustment: toDollars(-cancelMonthCents),
  };
}

/** What has already come off a policy part-way through its term. */
export interface PolicyRemovals {
  /** Each line taken off mid-term, with the day it came off. */
  ended: Map<string, string>;
  /** The entries those removals posted: their write-offs, and the true-ups to the money that came back. */
  entryIds: Set<string>;
}

type LedgerEntry = AccrualEntry & { id: string };

/**
 * A cancellation or rewrite of the policy as it stands: a property taken off earlier is left out (owner,
 * Dec 29 2026). Its removal already wrote off its later months, and what it earned up to that day stays,
 * whatever the basis, flat included. Its schedule rows are still in the ledger (nothing is restated), so
 * counting them again wrote those months off twice and gave the property a share of the refund.
 *
 * The expected refund is on what is still covered:
 *  - pro rata and flat: the covered lines' premium, less their share of the taxes the carrier keeps;
 *  - short rate: the carrier's earned premium is for the whole policy, the removed property's part included,
 *    so it comes off the premium less what the removals already returned.
 */
export function planEnding(
  policy: Policy, entries: LedgerEntry[], removals: PolicyRemovals,
  endDate: string, basis: CancellationBasis,
  opts?: { carrierEarnedPremium?: number; actualRefund?: number; nonRefundable?: number },
): CancellationResult {
  /* Ended before a removal already on record: the property was still covered that day, so its removal wrote
     off too little. The removal has to go first; flat goes back to inception, where the day decides nothing. */
  const later = [...removals.ended.values()].filter((d) => d > endDate).sort()[0];
  if (basis !== 'flat' && later) {
    throw new Error(`A property came off this policy on ${later}, after ${endDate}. `
      + 'Undo that removal from the history first, then enter this again. Nothing was changed.');
  }

  const premium = entries.filter((e) => e.category === 'premium');
  const schedule = premium.filter((e) => e.source === 'schedule');
  const totalCents = toCents(policy.totalPremium);
  const goneCents = schedule.filter((e) => removals.ended.has(e.allocationId))
    .reduce((t, e) => t + toCents(e.amount), 0);
  const coveredCents = totalCents - goneCents;
  const returnedCents = -premium.filter((e) => removals.entryIds.has(e.id))
    .reduce((t, e) => t + toCents(e.amount), 0);

  const keptCents = toCents(opts?.nonRefundable ?? 0);
  return generateCancellation(
    { ...policy, totalPremium: toDollars(basis === 'short_rate' ? totalCents - returnedCents : coveredCents) },
    schedule.filter((e) => !removals.ended.has(e.allocationId)),
    endDate, basis,
    { ...opts, nonRefundable: totalCents ? toDollars(Math.round((keptCents * coveredCents) / totalCents)) : 0 },
  );
}

/**
 * The refund that arrived against what the cancellation wrote off: the difference, split over the lines still
 * covered by their premium, to the penny. Removals are left out of both sides. A cancellation from before
 * Dec 29 2026 may have written off a removed line too; that counts as written off, so the policy still ties.
 */
export function planRefundDifference<E extends LedgerEntry>(
  entries: E[], removals: PolicyRemovals, refund: number,
): { appliedCents: number; diffCents: number; lines: { row: E; shareCents: number }[] } {
  const premium = entries.filter((e) => e.category === 'premium');
  const appliedCents = -premium.filter((e) => e.source !== 'schedule' && !removals.entryIds.has(e.id))
    .reduce((t, e) => t + toCents(e.amount), 0);
  const diffCents = toCents(refund) - appliedCents;

  const byAlloc = new Map<string, { row: E; cents: number }>();
  for (const e of premium) {
    if (e.source !== 'schedule' || removals.ended.has(e.allocationId)) continue;
    const cur = byAlloc.get(e.allocationId) ?? { row: e, cents: 0 };
    cur.cents += toCents(e.amount);
    byAlloc.set(e.allocationId, cur);
  }
  const lines = [...byAlloc.values()];
  const total = lines.reduce((t, l) => t + l.cents, 0);
  if (!lines.length || total <= 0) return { appliedCents, diffCents, lines: [] };
  const shares = lines.map((l) => Math.trunc((diffCents * l.cents) / total));
  shares[shares.length - 1] += diffCents - shares.reduce((t, v) => t + v, 0);
  return { appliedCents, diffCents, lines: lines.map((l, i) => ({ row: l.row, shareCents: shares[i] })) };
}

// ---------------------------------------------------------------------------
// 5. Validation
// ---------------------------------------------------------------------------

/** Allocations must tie to the policy premium. Enforced in the DB too. */
export function allocationsTie(policy: Policy, allocations: Allocation[]): boolean {
  const sum = allocations.reduce((s, a) => s + toCents(a.premium), 0);
  return sum === toCents(policy.totalPremium);
}

/** A generated schedule must sum to the premium, to the penny. */
export function scheduleTies(policy: Policy, entries: AccrualEntry[]): boolean {
  const sum = entries
    .filter(e => e.category === 'premium' && e.source === 'schedule')
    .reduce((s, e) => s + toCents(e.amount), 0);
  return sum === toCents(policy.totalPremium);
}

/**
 * Spreads an amount over the months from a date to the policy's expiration.
 *
 * Used by mid-term endorsements: a carrier finds more units in month seven and
 * charges for them, so the additional premium belongs to the five months that
 * remain, not to the twelve that were originally scheduled. Works in cents and
 * puts the remainder on the last month, like everything else here.
 */
export function spreadFromMonth(
  amount: number,
  fromDate: string,
  expirationDate: string,
): { periodMonth: string; amount: number }[] {
  const start = monthStart(fromDate);
  const end = monthStart(expirationDate);

  const months: string[] = [];
  let cur = start;
  while (cur < end && months.length < 36) {
    months.push(cur);
    cur = addMonths(cur, 1);
  }
  if (!months.length) months.push(start);

  const parts = splitEvenly(toCents(amount), months.length);
  return months.map((periodMonth, i) => ({ periodMonth, amount: parts[i] / 100 }));
}

/**
 * Each property's premium entries re-laid on its share of the premium as it stands now: the same
 * entries and months, evenly, the last one taking the odd cents. A property added mid-term keeps
 * the months it was added for. Gives only the entries whose amount changes, and the properties
 * that carry premium with no entry to put it on.
 */
export function relayPremium(
  rows: { id: string; allocationId: string; periodMonth: string; amount: number }[],
  lines: { id: string; premium: number | null }[],
): { changes: { id: string; amount: number }[]; missing: string[] } {
  const changes: { id: string; amount: number }[] = [];
  const missing: string[] = [];
  for (const line of lines) {
    if (line.premium === null) continue;
    const mine = rows.filter((r) => r.allocationId === line.id)
      .sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));
    if (!mine.length) {
      if (toCents(line.premium) !== 0) missing.push(line.id);
      continue;
    }
    splitEvenly(toCents(line.premium), mine.length).forEach((cents, i) => {
      if (toCents(mine[i].amount) !== cents) changes.push({ id: mine[i].id, amount: toDollars(cents) });
    });
  }
  return { changes, missing };
}

/**
 * A policy with one property has no split to enter: that property carries the whole premium. Gives the
 * line to move to a premium just saved, or null when there is nothing to move (several properties, one
 * taken off, or a share that already matches). On a draft, a share a person set to something else on
 * purpose, with more properties still to add, is left alone.
 */
export function soleLineToMove(
  lines: { id: string; premium: number | null; ended: boolean }[],
  oldPremium: number | null, newPremium: number, isDraft: boolean,
): string | null {
  if (lines.length !== 1 || lines[0].ended) return null;
  const at = lines[0].premium === null ? null : toCents(lines[0].premium);
  if (at === toCents(newPremium)) return null;
  if (isDraft && at !== null && (oldPremium === null || at !== toCents(oldPremium))) return null;
  return lines[0].id;
}
