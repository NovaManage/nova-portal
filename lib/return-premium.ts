/**
 * How the return premium on a property taken off mid-term, or on a cancelled policy, comes back as
 * money (owner, Nov 26 2026). NCP-8000552-00 had four properties taken off in April; Nova kept paying
 * the finance company's installments in full to the end and a refund check came back. Three ways
 * this happens, each recorded as it really happened:
 *
 *   check     the installments run on unchanged and a check comes back. The schedule is what Nova
 *             pays, so it does not change (owner, Nov 26 2026: "the schedule is how much we will pay,
 *             the journals are how much we were supposed to pay"); only the journals are trued up.
 *   credited  the overpayment is taken off the next installments: each one from the given date is
 *             reduced, in order, until the credit is used up.
 *   reset     the installments are re-set correctly from a date: each one from then on is reduced to
 *             the new amount, and the reductions together are the return premium.
 *
 * A credit or a re-set changes what is paid, so each installment it lowers gets a refund row (kind
 * 'refund', negative) on its due date and the schedule shows the lower payment. And, as for a
 * cancellation, the money drives the write-off: the property's months written off when it came off
 * are trued up to the return premium, spread over the lines in proportion to what each wrote off,
 * to the penny. The difference is posted in the month the money came back (never before the month
 * the property came off), so a month already posted to Rent Manager is not restated.
 *
 * Money is whole cents here; nothing is typed but the check, the credit or the new installment.
 */

import { spreadCents } from '@/lib/renewal-package';

export type HowBack = 'check' | 'credited' | 'reset';

/** A line the return premium is for: a property taken off, with what was written off for it. */
export type ReturnLine = {
  allocationId: string; entityId: string | null; propertyId: string | null; policyTypeId: string | null;
  /** The month it came off (YYYY-MM-01): a true-up is never posted before it. */
  month: string;
  /** What was written off for it when it came off, in cents (positive). */
  writtenOffCents: number;
};

/** A scheduled payment still to come that a credit or a re-set can reduce. */
export type Installment = { id: string; dueDate: string; amountCents: number; financeTermsId: string | null };

export type ReturnPlan =
  | { ok: false; error: string }
  | {
      ok: true;
      returnedCents: number;
      /** Refund rows for the cash record: negative amounts. */
      cash: { dueDate: string; amountCents: number; financeTermsId: string | null; note: string }[];
      /** True-up accrual rows: negative is a further write-off, positive an expense kept. */
      accruals: { line: ReturnLine; month: string; amountCents: number }[];
    };

const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function planReturnPremium(input: {
  how: HowBack;
  lines: ReturnLine[];
  installments: Installment[];
  /** check: the check; credited: the credit. */
  amountCents?: number | null;
  /** check: the day it arrived; credited / reset: the first installment it applies to. */
  date: string | null;
  /** reset: the new installment. */
  newInstallmentCents?: number | null;
  /** Leave the write-off as it is (a cancelled policy's refund is trued up by recordRefund). */
  cashOnly?: boolean;
}): ReturnPlan {
  const { how, lines } = input;
  if (!input.date) return { ok: false, error: how === 'check' ? 'Give the day the check arrived.' : 'Give the first installment it applies to.' };
  if (!input.cashOnly && !lines.length) return { ok: false, error: 'Pick the properties this return premium is for.' };
  const due = [...input.installments].filter((i) => i.dueDate >= input.date! && i.amountCents > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));

  const cash: { dueDate: string; amountCents: number; financeTermsId: string | null; note: string }[] = [];
  let returned = 0;
  if (how === 'check') {
    const amt = input.amountCents ?? null;
    if (amt == null || amt < 0) return { ok: false, error: 'Enter the check’s amount (0 if nothing came back).' };
    returned = amt;
    // A check is money coming in, not a change to what Nova pays: the schedule stays as it is.
  } else if (how === 'credited') {
    const amt = input.amountCents ?? null;
    if (amt == null || amt <= 0) return { ok: false, error: 'Enter the credit taken off the installments.' };
    let left = amt;
    for (const i of due) {
      if (left <= 0) break;
      const take = Math.min(left, i.amountCents);
      cash.push({ dueDate: i.dueDate, amountCents: -take, financeTermsId: i.financeTermsId,
        note: `Return premium: ${usd(take)} credited against this installment` });
      left -= take;
    }
    if (left > 0) {
      return { ok: false, error: `The installments from that date add up to less than the credit: ${usd(left)} would be left over. `
        + 'Check the date, or record what is left as a refund check.' };
    }
    returned = amt;
  } else {
    const to = input.newInstallmentCents ?? null;
    if (to == null || to < 0) return { ok: false, error: 'Enter the new installment amount.' };
    if (!due.length) return { ok: false, error: 'No installments are scheduled from that date.' };
    for (const i of due) {
      const cut = i.amountCents - to;
      if (cut < 0) return { ok: false, error: `The new installment is more than the one due ${i.dueDate}. A re-set lowers them; record a premium increase as an endorsement.` };
      if (cut > 0) cash.push({ dueDate: i.dueDate, amountCents: -cut, financeTermsId: i.financeTermsId,
        note: `Return premium: installment re-set to ${usd(to)} (was ${usd(i.amountCents)})` });
      returned += cut;
    }
  }

  // The money drives the write-off: true it up to what came back.
  const accruals: { line: ReturnLine; month: string; amountCents: number }[] = [];
  const backMonth = `${input.date.slice(0, 7)}-01`;
  if (!input.cashOnly) {
    const written = lines.reduce((t, l) => t + l.writtenOffCents, 0);
    const diff = returned - written; // more back than written off: write off more
    if (diff !== 0) {
      const shares = spreadCents(Math.abs(diff), lines.map((l) => l.writtenOffCents));
      lines.forEach((l, k) => {
        if (shares[k]) accruals.push({ line: l, month: backMonth > l.month ? backMonth : l.month, amountCents: (diff > 0 ? -1 : 1) * shares[k] });
      });
    }
  }
  return { ok: true, returnedCents: returned, cash, accruals };
}
