/**
 * What the portal says about the time-card review, and when.
 *
 * The review runs for a fortnight, a day at a time: the reviewer works through
 * yesterday's punches each morning, so her list is empty most afternoons and
 * full again the next day. Three things follow from that, and they are the
 * rules here:
 *
 *  · The reviewer hears every weekday morning that has anything for her,
 *    without anyone sending it: a run opens on its own when the last one
 *    closes, the morning pull fills it, and the same list an admin's own
 *    Send would show goes out. Never twice in a day — a send by hand this
 *    morning is the day's email.
 *  · An admin hears when something is theirs — an item left as it is, to
 *    accept or reopen — and not otherwise, at most once a day.
 *  · "The review is done" is said once, and only once the period is over and
 *    a pull from after it still shows nothing open. An empty list on the 29th
 *    of a period that runs to the 7th says nothing about the days to come.
 */

import { reviewCounts } from '@/lib/payroll-review-counts';
import { logEvent, notify, portalUrl } from '@/lib/payroll-notify';
import { periodLabel } from '@/lib/payroll';
import { dtf } from '@/lib/dates';

const dayNY = () => dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date());

/** What a loaded run says about who it is waiting on: the counts are reviewCounts', named for the notices. */
export function reviewState(x: any) {
  const c = reviewCounts(x.rules ?? []);
  const rows = (x.confirmRows ?? []) as any[];
  const periodEnd = x.period?.ends_on ?? null;
  const pulledDay = x.pull?.day ?? null;
  return {
    counts: c,
    hers: c.withReviewer,
    forAdmin: c.toAccept,
    forOffice: c.forOffice,
    checking: c.checking,
    rowsLeft: rows.filter((r: any) => !r.answer).length,
    // A change the office has marked done is not waiting on anyone.
    needsChange: rows.filter((r: any) => r.answer === 'needs_change' && !r.fixedAt),
    /* The period is over and the pull is from a day after it: every day of it has been seen. */
    pastPeriod: Boolean(periodEnd && pulledDay && pulledDay > periodEnd),
    periodEnd,
  };
}

/**
 * The office's two notices: something is waiting, and — once the period is
 * over — that the whole review is done. Safe to call as often as you like.
 */
export async function reviewNotices(db: any, runId: string, x: any) {
  const s = reviewState(x);
  const link = `/payroll/runs/${runId}/exceptions`;
  const period = periodLabel(x.period);

  if (s.forAdmin || s.needsChange.length) {
    const parts = [
      s.forAdmin ? `${s.forAdmin} item${s.forAdmin === 1 ? '' : 's'} she is leaving as ${s.forAdmin === 1 ? 'it is' : 'they are'}, for you to accept or reopen`
        : '',
      s.needsChange.length ? `${s.needsChange.length} employee row${s.needsChange.length === 1 ? '' : 's'} she says need a change`
        + ` (${s.needsChange.slice(0, 4).map((r: any) => r.name).join('; ')}${s.needsChange.length > 4 ? '…' : ''})` : '',
      /* The office's own rules (never sent to the reviewer) were once counted as hers; they are the office's. */
      s.forOffice ? `${s.forOffice} on the office's own checks (never sent to the reviewer)` : '',
    ].filter(Boolean);
    await notify(db, 'notify_for_me', `Payroll ${period}: ${s.forAdmin + s.forOffice + s.needsChange.length} waiting for you`,
      `${parts.join(' · ')}. Nothing else needs you: ${s.hers} still with the reviewer`
        + `${s.checking ? `, ${s.checking} fix${s.checking === 1 ? '' : 'es'} being checked` : ''}.`,
      link, { runId, event: `for_me:${dayNY()}` });
  }

  /* Said once a run, and never while days of the period are still to come. */
  if (s.pastPeriod && !s.counts.notDone && !s.rowsLeft) {
    const flags = (x.rules ?? []).flatMap((r: any) => r.flags);
    const fixed = flags.filter((f: any) => f.state === 'fixed' || f.state === 'verified').length;
    const notErr = flags.filter((f: any) => f.state === 'not_error').length;
    await notify(db, 'notify_reviewer_all_marked', `Payroll ${period}: the time-card review is done`,
      `Every day of the period is marked and every employee row answered — ${fixed} fixed in Fingercheck, `
        + `${notErr} left as they are. Nothing is waiting on you or on the reviewer: Step 2 is done.`,
      link, { runId, event: 'reviewer_all_marked' });
  }
}

/**
 * The reviewer's morning email, while a run has anything for her. Nobody
 * presses anything: the run opens itself, the pull fills it, this sends it.
 * Never twice in a day — a send by hand this morning is the day's email.
 */
export async function dailyReviewerEmail(db: any, runId: string, x: any): Promise<{ sent: boolean; why: string }> {
  if (x.run?.status === 'closed') return { sent: false, why: 'run closed' };
  const to = x.reviewEmail;
  if (!to) return { sent: false, why: 'no reviewer address' };
  const sends = (x.sends ?? []) as any[];
  const today = dayNY();
  const sentToday = sends.some((s) => !s.is_test
    && dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date(s.sent_at)) === today);
  if (sentToday) return { sent: false, why: 'already sent today' };

  const count = reviewCounts(x.rules ?? []).withReviewer;
  const rowsToConfirm = (x.confirmRows ?? []).filter((r: any) => !r.answer).length;
  if (!count && !rowsToConfirm) return { sent: false, why: 'nothing for her' };

  const { mailerConfigured, sendMail } = await import('@/lib/mailer');
  if (!mailerConfigured) return { sent: false, why: 'no mailer' };
  const { reviewerEmail } = await import('@/lib/payroll-reviewer-email');
  const mail = await reviewerEmail(x, `${portalUrl()}/review/${runId}`, false, to);
  try { await sendMail(to, mail.subject, mail.html); }
  catch (e: any) { return { sent: false, why: `send failed: ${e?.message ?? e}` }; }

  const { error: kept } = await db.from('payroll_exception_sends').insert({ run_id: runId, sent_by: null, to_email: to,
    is_test: false, item_count: mail.count, items: mail.items });
  // Sent but not recorded: said, so the morning's run does not send it again unnoticed (the pull route records it on the run).
  if (kept) return { sent: false, why: `send failed: the email went but could not be recorded (${kept.message})` };
  await logEvent(db, runId, null, 'review', 'send',
    `This morning's list to ${to}: ${mail.count} item${mail.count === 1 ? '' : 's'}`
    + `${rowsToConfirm ? ` and ${rowsToConfirm} employee${rowsToConfirm === 1 ? '' : 's'} to confirm` : ''}`);
  return { sent: true, why: `${mail.count} items` };
}
