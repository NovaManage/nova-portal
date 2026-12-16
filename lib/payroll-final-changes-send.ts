/**
 * Emailing the approver the processed payroll's changes from what he approved (lib/payroll-final-changes):
 * once for a set of final figures, from the payroll watcher, to the address on Payroll setup. The
 * reasons are the run's own (Step 8's explanation of each difference between the register and the
 * checks). Recorded on the run (state.toviChanges) and in its history. Server only; not an action.
 */

import { changeGuideState } from '@/lib/payroll-guide-state';
import { logEvent, portalUrl } from '@/lib/payroll-notify';
import { approverRecipient } from '@/lib/payroll-jobs';

const usDate = (iso: string | null | undefined) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null
    : d.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
};

export async function emailApproverChanges(db: any, runId: string, guide: any): Promise<string | null> {
  const step = (guide?.steps ?? []).find((s: any) => s.key === 'process');
  const d = step?.data;
  if (!d?.finalVsApproved?.changed || d.toviChanges || !d.fingerprint) return null;
  const [approver, { data: g }] = await Promise.all([
    approverRecipient(db), // the Approver job, else the old setting
    db.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle(),
  ]);
  const to = approver.email ?? '';
  const state = (g as any)?.state ?? {};
  if (state.toviChanges?.fingerprint === d.fingerprint) return null;
  if (!to) return 'nobody holds the Approver job';
  const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
  if (!mailerConfigured) return 'no mail server';
  const { subject, html } = emails.payrollFinalChanges({
    name: approver.name, period: String(guide.header?.period ?? ''), checkDate: null,
    approvedOn: usDate(state.tovi?.approved_at),
    rows: (d.finalRows ?? []) as any[], reasons: (d.tieOut?.explain ?? []) as string[],
    url: `${portalUrl()}/payroll/runs/${runId}?step=process`,
  });
  await sendMail(to, subject, html);
  const at = new Date().toISOString();
  await changeGuideState(db, runId, (s) => { s.toviChanges = { fingerprint: d.fingerprint, at, to }; });
  const moved = d.finalVsApproved.portfolios.filter((p: any) => Math.round(p.diff * 100) !== 0).map((p: any) => p.portfolio);
  await logEvent(db, runId, null, 'process', 'tovi_changes',
    `Emailed the approver (${to}) the final figures: they differ from what he approved in ${moved.join(', ') || 'the bills within a portfolio'}`);
  return `emailed ${to}`;
}
