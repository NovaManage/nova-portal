/**
 * A past policy, for the record (owner, Dec 14 2026).
 *
 * A policy that ended before the portal tracked it, entered only so a claim made on it (a lawsuit can
 * come years after the term) has a term to sit on, and so it can be linked as the earlier term of a
 * policy the portal tracks. It is kept as a draft (policies.record_only, always is_draft) so nothing
 * that posts, schedules, renews or estimates ever counts it, and it can never go live.
 *
 * There is no portal start date: it can go back as far as needed. What it must do is end:
 *   - by today (it is past), and after it starts;
 *   - by the start of the earliest policy linked as coming after it (a term ends on the day the next
 *     one starts, so ending that day is fine);
 *   - and it never comes after a policy the portal tracks.
 * The database checks the link rules too (scripts/sql/2027-01-18-insurance-past-policy.sql); these
 * say it first, in the same words. Pure: the form, the actions and `npm run test:past-policy` use it.
 */

import { fmtDate } from '@/components/ui/format';

export type PastTerm = { policy_number?: string | null; effective_date: string; expiration_date: string };
export type LinkSide = PastTerm & { record_only?: boolean | null };

/** Why these dates can't make a past policy, or null. Dates are ISO days; today is New York's. */
export function pastPolicyDatesProblem(p: PastTerm, today: string): string | null {
  if (!p.effective_date || !p.expiration_date) return 'Both dates are needed.';
  if (p.expiration_date <= p.effective_date) return 'It has to end after it starts.';
  if (p.expiration_date > today) {
    return `A past policy has ended. This one runs to ${fmtDate(p.expiration_date)}: enter it as a policy to track instead.`;
  }
  return null;
}

/** Why `pred` can't be linked as coming before `succ`, or null. */
export function pastLinkProblem(pred: LinkSide, succ: LinkSide): string | null {
  if (succ.record_only && !pred.record_only) {
    return `${succ.policy_number ?? 'A past policy'} is a past policy, for the record: it can't come after ${pred.policy_number ?? 'a policy the portal tracks'}.`;
  }
  if (pred.record_only && pred.expiration_date > succ.effective_date) {
    return `${pred.policy_number ?? 'The past policy'} has to end by ${fmtDate(succ.effective_date)}, when ${succ.policy_number ?? 'the next policy'} starts. It ends ${fmtDate(pred.expiration_date)}.`;
  }
  return null;
}

/** The earliest start among the policies that came after a past policy: the last day it may end. */
export function latestEnd(successors: { effective_date: string }[]): string | null {
  const starts = successors.map((s) => s.effective_date).filter(Boolean).sort();
  return starts[0] ?? null;
}

/** A draft still to finish, as Home, the menu, the Overview and the Worklist count them: not a past policy. */
export const isOpenDraft = (p: { is_draft?: boolean | null; record_only?: boolean | null }) =>
  !!p.is_draft && !p.record_only;
