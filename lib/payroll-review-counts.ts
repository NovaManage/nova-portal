/**
 * How many time-card exceptions a run has, counted one way for every page, email and notice.
 *
 * The same run once said 70 on the overview, 81 on the review page, 92 in Step 2's gate and 67 in
 * the reviewer's email (visual sweep, Nov 2026): each place kept its own list of states and its own
 * idea of which rules count. They all count here now, and each number on a page says which one it is.
 *
 * What is counted:
 *  · Time-card rules only. MyCTSavings deductions (the cts_* rules) are worked at Payroll Entry
 *    (Step 4), which lists them; they are not part of the time-card review.
 *  · Only what the rules flag. People excluded from the early/late check are never flagged by it;
 *    days of the period not over at the pull wait for a later pull; someone still on the clock is
 *    information, not an exception. None of those is in any count.
 *
 * The figures:
 *  · withReviewer  open, sent or still present after a fix, on a rule the reviewer sees: exactly
 *                  what her email and her page list.
 *  · forOffice     the same states on a rule only the office sees (a stale rate, someone paid after
 *                  termination, the register split): the office fixes these itself.
 *  · toAccept      "not an error" answers waiting for the office to accept or reopen.
 *  · open          withReviewer + forOffice + toAccept: a person still has to act. The figure a page
 *                  calls "open".
 *  · checking      marked fixed, waiting for the next pull to confirm: the portal's work, no person's.
 *  · notDone       open + checking: what still stands between the run and a finished review.
 *  · done          verified fixed, accepted as not an error, or OK reviewed.
 *  · total         every flag: notDone + done.
 *
 * Pure: the pages, the cron and the tests all use it.
 */

/** Still with the reviewer: what goes to her. */
export const NEEDS_ACTION = new Set<string>(['open', 'sent', 'still_present']);
/** Not done yet, for the run: hers, the office's, and anything waiting for the portal's check. */
export const NOT_DONE = new Set<string>(['open', 'sent', 'still_present', 'fixed', 'not_error_pending']);
/** Finished, one way or another. */
export const DONE = new Set<string>(['verified', 'not_error', 'ok']);

/** MyCTSavings rules belong to Payroll Entry (Step 4), not the time-card review. */
export const isTimeCardRule = (r: { key: unknown }) => !String(r.key).startsWith('cts');
export const timeCardRules = <T extends { key: unknown }>(rules: T[]) => rules.filter(isTimeCardRule);

/** A rule the reviewer is sent (the office-only rules say `reviewer: false`). */
const forReviewer = (r: any) => r.reviewer !== false;

export type ReviewCounts = {
  withReviewer: number; forOffice: number; toAccept: number; open: number;
  checking: number; notDone: number; done: number; total: number;
};

export function reviewCounts(rules: any[]): ReviewCounts {
  const c: ReviewCounts = { withReviewer: 0, forOffice: 0, toAccept: 0, open: 0, checking: 0, notDone: 0, done: 0, total: 0 };
  for (const r of timeCardRules(rules ?? [])) {
    for (const f of r.flags ?? []) {
      c.total++;
      if (NEEDS_ACTION.has(f.state)) { if (forReviewer(r)) c.withReviewer++; else c.forOffice++; }
      else if (f.state === 'not_error_pending') c.toAccept++;
      else if (f.state === 'fixed') c.checking++;
      else if (DONE.has(f.state)) c.done++;
    }
  }
  c.open = c.withReviewer + c.forOffice + c.toAccept;
  c.notDone = c.open + c.checking;
  return c;
}

/** "81 open: 67 with the reviewer, 11 “not an error” to accept, 3 for the office" — the parts only when there are any. */
export function openLine(c: ReviewCounts) {
  const parts = [c.withReviewer ? `${c.withReviewer} with the reviewer` : '',
    c.toAccept ? `${c.toAccept} “not an error” to accept` : '',
    c.forOffice ? `${c.forOffice} for the office` : ''].filter(Boolean);
  return `${c.open} open${parts.length ? `: ${parts.join(', ')}` : ''}`;
}
