/**
 * The run's history and the office's email notices.
 *
 * Every action, pull, upload, override and post is written to the run's
 * history with who and when. A few of them also go out by email — each kind can be
 * turned off on Payroll setup → Employees & notices.
 */

/** The portal's own address, for links in an email. */
export const portalUrl = () => process.env.PORTAL_URL
  ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'https://nova-realty-portal.vercel.app');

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
  try {
    const { data } = await db.from('payroll_settings').select('key, value').in('key', ['notify_email', key]);
    const get = (k: string) => (data ?? []).find((x: any) => x.key === k)?.value ?? null;
    const to = recipientsOf(get('notify_email'));
    if (!to.length || get(key) === 'off') return false;
    const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
    if (!mailerConfigured) return false;
    if (once) {
      const { supabaseAdmin } = await import('@/lib/supabase/admin');
      const admin = supabaseAdmin() ?? db;
      const { error } = await admin.from('payroll_notifications_sent')
        .insert({ run_id: once.runId, event_key: once.event, recipients: to.join(', ') });
      if (error) return false;            // already sent for this run (or not recordable): never twice
    }
    const { subject: s, html } = emails.notice(subject, text, `${portalUrl()}${path}`);
    for (const addr of to) await sendMail(addr, s, html);
    return true;
  } catch { return false; /* a notice that fails to send never stops the work */ }
}
