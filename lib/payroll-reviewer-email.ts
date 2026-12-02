/** The reviewer's email for a run: her open items (no money) and the rows to confirm. */

import { actionable } from '@/lib/payroll-exceptions-load';
import { reviewCounts } from '@/lib/payroll-review-counts';
import { periodLabel } from '@/lib/payroll';
import { RULE_NAMES } from '@/lib/payroll-words';
import { isHiddenText, maskPay } from '@/lib/permissions/redact';

export async function reviewerEmail(x: any, url: string, test: boolean, to: string) {
  const { emails } = await import('@/lib/mailer');
  const groups = actionable(x.rules);
  /* reviewCounts' withReviewer: the same number Step 2 and the review page offer to send. */
  const count = reviewCounts(x.rules).withReviewer;
  const rowsToConfirm = x.confirmRows.filter((r: any) => !r.answer).length;
  const mail = emails.exceptionsReview({
    period: periodLabel(x.period), test, to, url,
    groups: groups.map((g: any) => ({ title: RULE_NAMES[g.key] ?? String(g.title).replace(/^\d+\.\s*/, ''), fix: g.fix,
      flags: g.flags.map((f: any) => ({ who: f.who, date: f.date, detail: f.plain ?? f.detail, still: f.state === 'still_present',
        /* Why the office reopened it (owner, Dec 1 2026): written to the reviewer, stored without amounts. */
        office: typeof f.officeNote === 'string' && f.officeNote.trim() && !isHiddenText(f.officeNote) ? maskPay(f.officeNote) : null })) })),
    rowsToConfirm,
  });
  return { ...mail, count, rowsToConfirm, items: groups.flatMap((g: any) => g.flags.map((f: any) => `${g.key}|${f.key}`)) };
}
