/**
 * The run's history and the office's email notices.
 *
 * Every action, pull, upload, override and post is written to the run's
 * history with who and when. A few of them also go out by email — each kind can be
 * turned off on Payroll setup → Employees & notices.
 */

// The portal's address is shared by every module (lib/portal-url.ts); kept here for Payroll's own imports.
import { portalUrl } from '@/lib/portal-url';
import { payrollJobHolders } from '@/lib/payroll-jobs';
export { portalUrl };

export async function logEvent(db: any, runId: string, userId: string | null, step: string | null,
  kind: string, text: string, data?: unknown) {
  try {
    await db.from('payroll_run_events').insert({ run_id: runId, user_id: userId, step, kind,
      text: String(text).slice(0, 2000), data: data ?? null });
  } catch { /* the history never stops the work */ }
}

export const NOTICES = [
  { key: 'notify_pull_exceptions', label: 'The morning pull found time-card exceptions' },
  { key: 'notify_for_me', label: 'The reviewer has left something for you: an item to accept or reopen, or a row they say needs a change (once a day)' },
  { key: 'notify_reviewer_all_marked', label: 'The period is reviewed: every day marked and every employee row answered, once the period is over' },
  { key: 'notify_step_done', label: 'A guided step is done (who, when, the next step and who it waits on)' },
  { key: 'notify_checks_tied', label: 'The checks arrived and the run tied (or did not)' },
  { key: 'notify_wire', label: 'The wire to Fingercheck is not ticked as sent: each business morning and afternoon from the day after processing' },
  { key: 'notify_posting', label: 'Posting to Rent Manager finished or stopped' },
  { key: 'notify_ctsavings_upload', label: 'A MyCTSavings export was uploaded: what to change in MyCTSavings, one list' },
  { key: 'notify_run_complete', label: 'The run is complete: every step done, bills paid, with the final figures' },
  { key: 'notify_step_stalled', label: 'A step has waited past its due time (prep, the approval, processing, the wire), once each; the Overseer is copied' },
] as const;

/** The notice list: one address per line or comma. */
export const recipientsOf = (v: string | null | undefined) =>
  String(v ?? '').split(/[\s,;]+/).map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

/**
 * Email the notice list, if this kind of notice is on. With a run and an
 * event, it is sent once for that run, ever: the second attempt finds it
 * recorded and stops. Never throws.
 */
export async function notify(db: any, key: string, subject: string, text: string, path: string,
  once?: { runId: string; event: string }) {
  return (await notifyWhy(db, key, subject, text, path, once)).sent;
}

/**
 * Everyone a notice goes to, each address once: the notice list and the Run preparer job's holder (unless this
 * kind is off), and anyone copied. The preparer works the run, so they are told what happens on it whoever
 * holds the job (owner, Dec 16 2026); before, only the addresses typed on Payroll setup were.
 */
export function noticeRecipients(list: string | null | undefined, off: boolean, cc: string[] = [],
  preparer: string | null = null): string[] {
  const seen = new Set<string>();
  return [...(off ? [] : [...recipientsOf(list), ...recipientsOf(preparer)]), ...recipientsOf(cc.join(','))]
    .filter((a) => !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase()));
}

/** The notice list's own addresses with the Run preparer's: who a run notice goes to. Never throws. */
export async function noticeList(db: any): Promise<string[]> {
  try {
    const [{ data }, holders] = await Promise.all([
      db.from('payroll_settings').select('value').eq('key', 'notify_email').maybeSingle(),
      payrollJobHolders(db)]);
    return noticeRecipients((data as any)?.value ?? null, false, [], holders.get('run_preparer')?.email ?? null);
  } catch {
    return [];
  }
}

/**
 * notify, saying why a notice did not go: `why` is null when it went, was sent already for this run and
 * event, or this kind of notice is turned off (nothing failed); otherwise the reason in plain words.
 * The "sent once" record is taken back when the email fails, so the next try sends it (Dec 2026: it was
 * kept before sending, so one failed send left the notice marked sent and it never went).
 */
export async function notifyWhy(db: any, key: string, subject: string, text: string, path: string,
  once?: { runId: string; event: string }, cc: string[] = []): Promise<{ sent: boolean; why: string | null }> {
  let claimed: { admin: any } | null = null;
  try {
    const [{ data }, holders] = await Promise.all([
      db.from('payroll_settings').select('key, value').in('key', ['notify_email', key]),
      payrollJobHolders(db)]);
    const get = (k: string) => (data ?? []).find((x: any) => x.key === k)?.value ?? null;
    /* `cc` (the Overseer on a stall) is told even when the office has turned this kind of notice off:
       the job's promise is theirs, not the notice list's. */
    if (get(key) === 'off' && !cc.length) return { sent: false, why: null };
    const to = noticeRecipients(get('notify_email'), get(key) === 'off', cc, holders.get('run_preparer')?.email ?? null);
    if (!to.length) return { sent: false, why: 'Nobody is on the notice list and nobody holds the Run preparer job (Payroll setup › People and emails).' };
    const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
    if (!mailerConfigured) return { sent: false, why: 'The portal has no mail server set up, so no email can go.' };
    if (once) {
      const { supabaseAdmin } = await import('@/lib/supabase/admin');
      const admin = supabaseAdmin() ?? db;
      const { error } = await admin.from('payroll_notifications_sent')
        .insert({ run_id: once.runId, event_key: once.event, recipients: to.join(', ') });
      if (error) return { sent: false, why: null }; // already sent for this run (or not recordable): never twice
      claimed = { admin };
    }
    const { subject: s, html } = emails.notice(subject, text, `${portalUrl()}${path}`);
    for (const addr of to) await sendMail(addr, s, html);
    return { sent: true, why: null };
  } catch (e: any) {
    /* A notice that fails to send never stops the work, but it is not counted as sent either. */
    if (claimed && once) {
      try { await claimed.admin.from('payroll_notifications_sent').delete().eq('run_id', once.runId).eq('event_key', once.event); } catch { /* best effort */ }
    }
    return { sent: false, why: `The email would not send: ${String(e?.message ?? e).slice(0, 200)}` };
  }
}

/**
 * What the portal does on its own for a run (the watcher's reads and emails), recorded on the run when it
 * fails and when it comes right again, so the page that shows the run can say it until it is resolved
 * (lib/payroll-guide reads the latest outcome of each job; owner, Dec 8 2026: background failures are never
 * silent). A failure already said with the same words in the last six hours is not said again, so a job the
 * watcher tries every two minutes does not fill the history; a success is said only after a failure.
 */
export async function jobOutcome(db: any, runId: string, job: string, step: string | null, ok: boolean, text: string) {
  try {
    const { data: last } = await db.from('payroll_run_events').select('kind, text, at').eq('run_id', runId)
      .eq('data->>job', job).order('at', { ascending: false }).limit(1).maybeSingle();
    if (ok) {
      if (last?.kind === 'job_failed') await logEvent(db, runId, null, step, 'job_ok', text, { job, ok: true });
      return;
    }
    if (last?.kind === 'job_failed' && last.text === text && Date.now() - Date.parse(last.at) < 6 * 3600 * 1000) return;
    await logEvent(db, runId, null, step, 'job_failed', text, { job, ok: false });
  } catch { /* the record never stops the work */ }
}
