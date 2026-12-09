'use server';

/**
 * Sending the approver his link, and taking the answer he gives on it.
 *
 * Sending is an administrator's or editor's doing, like every other step. Answering is
 * not: whoever holds the link answers, with no account here, so that path runs on the
 * service client and takes nothing from the caller but the token, the answer and a note.
 */

import { changeGuideState } from '@/lib/payroll-guide-state';
import { dayWords } from '@/lib/dates';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { runFingerprint } from '@/lib/payroll-guide';
import { packetSummary } from '@/lib/payroll-packet';
import { createApproval, openApproval, recordApproval } from '@/lib/payroll-approval';
import { logEvent, portalUrl } from '@/lib/payroll-notify';
import { periodLabel } from '@/lib/payroll';

type Result = { ok: true; message?: string } | { ok: false; error: string };

const usDay = (d: string | null) => (d ? dayWords(d, { year: true }) : null) || null;

/**
 * Step 7: make the approver a link to this run and email it to him.
 *
 * It refuses rather than sends a packet of figures that are not exact yet, or one with
 * no address to send to — each refusal says which, because there is nothing to do with
 * a button that will not say why.
 */
export async function sendApproverLink(runId: string, to?: string | null): Promise<Result> {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return { ok: false, error: 'Sign in first.' };
  const refused = await refusalAll(sb, [['payroll.runs', 'edit'], ['payroll.send_for_approval', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { data: me } = await sb.from('profiles').select('full_name').eq('id', u.user.id).maybeSingle();
  const { data: run } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { ok: false, error: 'No such run.' };
  if (run.status === 'closed') return { ok: false, error: 'This run is closed.' };

  const { data: settings } = await sb.from('payroll_settings').select('key, value')
    .in('key', ['tovi_email', 'tovi_name']);
  const setting = (k: string) => (settings ?? []).find((x: any) => x.key === k)?.value ?? null;
  const email = (to?.trim() || setting('tovi_email') || '').trim();
  if (!email) {
    return { ok: false, error: 'There is no address to send to. Put the approver’s email in Payroll setup '
      + '(the approval address) and send it again.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: `“${email}” is not an email address.` };

  const full = await computeRunFull((await payReader(sb)).db, runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const mode = full.fc?.mode ?? 'estimate';
  if (mode !== 'actual' && mode !== 'preview') {
    return { ok: false, error: 'The figures are still an estimate. Load the Preview register at Step 5 first, '
      + 'so the approver approves the exact amounts.' };
  }

  const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
  if (!mailerConfigured) return { ok: false, error: 'This portal has no mail server configured, so it cannot send the link.' };

  const s = packetSummary(full as any);
  /* The links and the guide hold what people typed (the approver's question, notes), so they are readable
     with one's own session only with every pay figure: written for anyone else through the reader,
     after the checks above, and each write is checked to have taken. */
  const [links, guide] = await Promise.all([tableReader(sb, 'payroll_approvals'), tableReader(sb, 'payroll_run_guide')]);
  const link = await createApproval(links.db, runId, u.user.id,
    { email, name: setting('tovi_name') }, runFingerprint(full));
  if (!link) return { ok: false, error: 'The link could not be recorded, so nothing was sent.' };

  const { subject, html } = emails.payrollApproval({
    name: setting('tovi_name'),
    period: periodLabel(full.run.payroll_periods),
    url: `${portalUrl()}/approve/${link.token}`,
    runUrl: `${portalUrl()}/payroll/runs/${runId}?step=tovi`,
    checkDate: usDay(full.fc?.checkDate ?? null),
    source: mode === 'actual' ? 'checks' : full.fc?.previewSource === 'register' ? 'register' : 'estimate',
    rows: s.rows.map((r) => ({ label: r.label, indent: r.indent, amount: r.actual ?? r.estimate })),
  });
  try {
    await sendMail(email, subject, html);
  } catch (e: any) {
    const { data: off } = await links.db.from('payroll_approvals').update({ revoked_at: new Date().toISOString() })
      .eq('id', link.id).select('id');
    if (!off?.length) return { ok: false, error: `The email would not send (${e?.message ?? 'the mail server refused it'}), and the link could not be withdrawn. Send it again so a fresh link replaces it.` };
    return { ok: false, error: `The email would not send: ${e?.message ?? 'the mail server refused it'}. Nothing was sent.` };
  }

  /* The run records that it has gone, where it always did, so every step that waits on
     the approver reads it in one place. */
  const lost = await changeGuideState(guide.db, runId, (state) => {
    state.tovi = { sent_at: new Date().toISOString(), sent_by: u.user.id, fingerprint: runFingerprint(full),
      sent_to: email, by_link: true };
  });
  if (lost) return { ok: false, error: `Sent to ${email}, but the run could not record it (${lost}). Refresh the page; the link he got still works.` };
  await logEvent(sb, runId, u.user.id, 'tovi', 'tovi', `Sent the approver his approval link (${email})`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Sent to ${email}. The run waits for his answer.` };
}

/** The approval page's own button. Whoever holds the link may answer it once. */
export async function answerApproval(token: string, answer: 'approved' | 'question', note: string | null):
  Promise<Result> {
  // Capped where it is accepted, so the history quoting it is never cut off mid-note.
  if (typeof note === 'string' && note.trim().length > 1000) return { ok: false, error: 'That is too long: keep it under 1,000 characters.' };
  if (answer === 'question' && !note?.trim()) {
    return { ok: false, error: 'Say what the question is, so the office knows what to look at.' };
  }
  const opened = await openApproval(token);
  if (!opened) return { ok: false, error: 'This link is not one of ours.' };
  const done = await recordApproval(token, answer, note);
  if (!done.ok) return done;

  const admin = supabaseAdmin();
  const who = opened.approval.forName || opened.approval.forEmail;
  /* The office's email about the answer. It used to fail in silence and still tell him "the office has been
     told" (Dec 2026); now notified_at is set only when it went, and a failure is said on the run's Step 7. */
  let told = false;
  let why: string | null = null;
  try {
    const { data } = await admin!.from('payroll_settings').select('key, value').eq('key', 'notify_email').maybeSingle();
    const { recipientsOf } = await import('@/lib/payroll-notify');
    const to = recipientsOf(data?.value ?? null);
    const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
    if (!to.length) why = 'nobody is on the notice list (Payroll setup › People and emails)';
    else if (!mailerConfigured) why = 'the portal has no mail server set up';
    else {
      const { subject, html } = emails.payrollApprovalAnswered({ who, period: opened.view.period,
        approved: answer === 'approved', note: note?.trim() || null,
        url: `${portalUrl()}/payroll/runs/${done.runId}?step=tovi` });
      for (const addr of to) await sendMail(addr, subject, html);
      told = true;
      await admin!.from('payroll_approvals').update({ notified_at: new Date().toISOString() })
        .eq('id', opened.approval.id);
    }
  } catch (e: any) { why = why ?? `the email was refused: ${String(e?.message ?? e).slice(0, 200)}`; }
  /* the office can see it on the run; a failed notice never undoes the answer */
  if (!told && why) {
    const { jobOutcome } = await import('@/lib/payroll-notify');
    await jobOutcome(admin, done.runId, 'approval_notice', 'tovi', false,
      `The office was not emailed when the approver answered: ${why}. The answer is recorded on the run.`);
  }

  await logEvent(admin, done.runId, null, 'tovi', 'tovi',
    answer === 'approved' ? `${who} approved the payroll from his link${note?.trim() ? `: “${note.trim()}”` : ''}`
      : `${who} sent a question back from his link: “${note?.trim()}”`, { typed: [note?.trim()].filter(Boolean) });
  revalidatePath(`/payroll/runs/${done.runId}`);
  return { ok: true, message: answer === 'approved'
    ? `Approved — thank you. ${told ? 'The office has been told.' : 'It is recorded for the office.'}`
    : `Sent. ${told ? 'The office has your question' : 'Your question is recorded for the office'} and nothing is recorded as approved.` };
}
