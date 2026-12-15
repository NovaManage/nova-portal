import { supabaseAdmin } from '@/lib/supabase/admin';
import { OFFICE_MAILBOX } from '@/lib/broker-emails';
import { mailerConfigured, sendMail, emails } from '@/lib/mailer';
import {
  noticeUrgency, nudgeMark, markHeading, noticeDeadline, NOTICE_LABEL, type Urgency,
} from '@/lib/notices';

/**
 * The daily nudge about notices that have not been answered.
 *
 * Separate from the renewal reminders on purpose: those go out when a policy
 * reaches a milestone, which is most days nothing. A cancellation notice needs
 * telling about on its own ladder — 14, 7, 3, 2, 1 business days, the day
 * itself, and then every working day it is late — so it is its own message,
 * one a day at most, with everything pressing in it.
 *
 * Nothing is ever said twice: each rung is recorded against the notice, and a
 * run that repeats, or catches up after a day the job did not run, skips what
 * is already on the record.
 */

export type NudgeItem = {
  noticeId: string;
  policyId: string;
  policyNumber: string;
  policyType: string | null;
  kind: string;
  kindLabel: string;
  property: string | null;
  deadline: string | null;
  /** The deadline as worked to, pulled back off a weekend or holiday. */
  effective: string | null;
  businessDays: number | null;
  heading: string;
  summary: string | null;
  source: string | null;
  mark: string;
};

// A scheduled run's report (what it looked at and sent), not a server action's answer: it stays its own shape.
export type NudgeResult = {
  ok: boolean;
  /** Unresolved notices considered. */
  checked: number;
  /** Those on a rung today, already-sent ones excluded. */
  items: NudgeItem[];
  sent: number;
  skipped: string[];
  error?: string;
};

export async function runNoticeNudges(opts: {
  dryRun?: boolean; origin: string; source?: string;
} = { origin: '' }): Promise<NudgeResult> {
  const admin = supabaseAdmin();
  if (!admin) {
    return { ok: false, checked: 0, items: [], sent: 0, skipped: [],
             error: 'Service role key not configured.' };
  }

  const { data: cfg } = await admin.from('renewal_settings')
    .select('recipients, notice_nudges_active').single();
  const recipients: string[] = cfg?.recipients?.length
    ? cfg.recipients : [OFFICE_MAILBOX];

  if (cfg && cfg.notice_nudges_active === false) {
    return { ok: true, checked: 0, items: [], sent: 0,
             skipped: ['Notice nudges are switched off.'] };
  }

  const { data: notices, error } = await admin.from('policy_notices')
    .select(`id, policy_id, kind, deadline_date, extended_to, effective_date,
             summary, source,
             properties(name),
             policies:policies_seen(policy_number, policy_types(code),
               policy_allocations:policy_allocations_seen(properties(name)))`)
    .is('resolved_at', null);
  if (error) {
    return { ok: false, checked: 0, items: [], sent: 0, skipped: [], error: error.message };
  }

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  let items: NudgeItem[] = [];
  const skipped: string[] = [];

  for (const n of notices ?? []) {
    // An agreed extension is the date being worked to; the ladder follows it.
    const u: Urgency = noticeUrgency(noticeDeadline(n));
    const mark = nudgeMark(u, today);
    if (!mark) continue;                       // between rungs: say nothing today

    // Already said, on this rung. The unique key is the guard; this is the
    // cheaper check that also keeps the dry run honest.
    const { data: already } = await admin.from('notice_reminders_sent')
      .select('id').eq('notice_id', n.id).eq('mark', mark).maybeSingle();
    if (already) { skipped.push(`${(n as any).policies?.policy_number}: ${mark} already sent`); continue; }

    const pol = (n as any).policies;
    const property = (n as any).properties?.name
      ?? [...new Set(((pol?.policy_allocations ?? []) as any[])
            .map((a: any) => a.properties?.name).filter(Boolean))].join(', ')
      ?? null;

    items.push({
      noticeId: n.id,
      policyId: n.policy_id,
      policyNumber: pol?.policy_number ?? 'unknown policy',
      policyType: pol?.policy_types?.code ?? null,
      kind: n.kind,
      kindLabel: NOTICE_LABEL[n.kind] ?? n.kind,
      property: property || null,
      deadline: noticeDeadline(n),
      effective: u.effective,
      businessDays: u.days,
      heading: markHeading(u),
      summary: n.summary,
      source: n.source,
      mark,
    });
  }

  // Loudest first, so the email reads in the order the work has to be done.
  items.sort((a, b) => (a.businessDays ?? 9999) - (b.businessDays ?? 9999));

  if (!items.length || opts.dryRun) {
    return { ok: true, checked: (notices ?? []).length, items, sent: 0, skipped };
  }
  if (!mailerConfigured) {
    return { ok: true, checked: (notices ?? []).length, items, sent: 0,
             skipped: [...skipped, 'Email is not configured.'] };
  }

  /* Each rung is recorded first and that record is the claim: the unique key on
     (notice, rung) gives it to one run only. Two schedulers call this at the same
     minute, and recording after sending let both send. What this run could not
     claim, another run is already saying. */
  const { data: claimed, error: claimErr } = await admin.from('notice_reminders_sent')
    .upsert(items.map((i) => ({ notice_id: i.noticeId, mark: i.mark, sent_on: today, recipients })),
      { onConflict: 'notice_id,mark', ignoreDuplicates: true })
    .select('id, notice_id, mark');
  if (claimErr) {
    return { ok: false, checked: (notices ?? []).length, items, sent: 0, skipped,
             error: `Could not record the nudges, so none was sent: ${claimErr.message}` };
  }
  const mine = new Set((claimed ?? []).map((c: any) => `${c.notice_id}|${c.mark}`));
  const taken = items.filter((i) => !mine.has(`${i.noticeId}|${i.mark}`));
  for (const i of taken) skipped.push(`${i.policyNumber}: ${i.mark} already sent`);
  items = items.filter((i) => mine.has(`${i.noticeId}|${i.mark}`));
  if (!items.length) return { ok: true, checked: (notices ?? []).length, items, sent: 0, skipped };

  const { subject, html } = emails.noticeDigest({
    items, url: `${opts.origin}/`,
  });

  try {
    await sendMail(recipients.join(', '), subject, html, [], undefined, OFFICE_MAILBOX);
  } catch (e: any) {
    // Not sent after all: give the claims back, so the next run says it.
    if (claimed?.length) await admin.from('notice_reminders_sent').delete().in('id', claimed.map((c: any) => c.id));
    return { ok: false, checked: (notices ?? []).length, items, sent: 0,
             skipped, error: e.message };
  }

  return { ok: true, checked: (notices ?? []).length, items, sent: 1, skipped };
}
