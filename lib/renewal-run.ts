import { supabaseAdmin } from '@/lib/supabase/admin';
import { OFFICE_MAILBOX } from '@/lib/broker-emails';
import { mailerConfigured, sendMail, emails } from '@/lib/mailer';
import { milestones, hurdlePct, hurdleBand, DEFAULTS, type Settings } from '@/lib/renewal';
import { recordAgreed } from '@/lib/renewal-carry';
import { fmtMoney } from '@/components/ui/format';

const fmt = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US',
    { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const money = (n: number) => fmtMoney(n);

// A scheduled run's report (what it looked at and sent), not a server action's answer: it stays its own shape.
export type RunResult = {
  ok: boolean;
  checked: number;
  due: { policy: string; kind: string; expiration: string }[];
  sent: number;
  skipped: string[];
  error?: string;
};

/**
 * How long a missed reminder is still worth sending.
 *
 * A reminder used to go out only if its milestone fell exactly on the day the
 * job ran, so a day the job did not run was a day lost for good — which is what
 * happened while nothing was triggering it at all. A milestone still unsent is
 * picked up on the next run within this window; older than that it is stale, and
 * the next milestone on the same policy will carry the news instead.
 */
const CATCH_UP_DAYS = 7;

const daysBetween = (fromIso: string, toIso: string) =>
  Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);

/**
 * Opens a policy's renewal, with its current broker on the board as the first quote, as opening it by hand
 * does (openRenewalCycle). Nothing when it is open already (one renewal per policy and expiry) or already
 * renewed. Returns whether it opened one.
 */
async function openRenewal(admin: any, p: any): Promise<boolean> {
  const { count: successors } = await admin.from('policy_links')
    .select('*', { count: 'exact', head: true }).eq('predecessor_id', p.id).neq('kind', 'property_move');
  if (successors) return false;
  const { data: had } = await admin.from('renewal_cycles').select('id')
    .eq('policy_id', p.id).eq('expiration_date', p.expiration_date).maybeSingle();
  if (had) return false;
  const { data: pol } = await admin.from('policies').select('total_premium, brokerage_id, broker_contact_id, carrier_id')
    .eq('id', p.id).single();
  const { data: cycle, error } = await admin.from('renewal_cycles').insert({
    policy_id: p.id, expiration_date: p.expiration_date,
    incumbent_premium: pol?.total_premium ?? null, stage: 'incumbent_shopping',
  }).select('id').maybeSingle();
  // Another run opened it at the same minute: the unique key kept it to one.
  if (error || !cycle) return false;
  if (pol?.brokerage_id) {
    await admin.from('renewal_quotes').insert({
      cycle_id: cycle.id, brokerage_id: pol.brokerage_id, broker_contact_id: pol.broker_contact_id,
      carrier_id: pol.carrier_id, is_incumbent: true, status: 'requested',
    });
  }
  return true;
}

/**
 * Finds the policies whose reminder is due and sends it.
 *
 * `dryRun` reports what would go out without sending, and `forcePolicyId` sends
 * one regardless of date — that is the test button. Every run is recorded, so a
 * run that sends nothing, or fails, says so on the Renewals page.
 */
export async function runRenewalReminders(opts: {
  dryRun?: boolean; forcePolicyId?: string; forceKind?: string; origin: string;
  source?: string;
} = { origin: '' }): Promise<RunResult> {
  const admin = supabaseAdmin();
  if (!admin) {
    return { ok: false, checked: 0, due: [], sent: 0, skipped: [],
             error: 'Service role key not configured.' };
  }

  /** What happened, kept where someone will see it. A test or a preview is not a run. */
  const record = async (r: RunResult) => {
    if (opts.dryRun || opts.forcePolicyId) return r;
    await admin.from('renewal_runs').insert({
      source: opts.source ?? 'cron', ok: r.ok, checked: r.checked,
      due: r.due.length, sent: r.sent, skipped: r.skipped, error: r.error ?? null,
    });
    return r;
  };

  const { data: cfg } = await admin.from('renewal_settings').select('*').single();
  const s: Settings = { ...DEFAULTS, ...(cfg ?? {}) };
  const recipients: string[] = cfg?.recipients?.length
    ? cfg.recipients : [OFFICE_MAILBOX];

  /* Every policy with an expiration ahead of us and no successor recorded —
     drafts included. A policy nobody finished still runs out on its own date,
     and the renewal reminder is the last chance to notice. What is missing from
     the record goes in the email, so the reminder is also the work list. */
  let q = admin.from('policies_seen')
    .select(`id, policy_number, effective_date, expiration_date, total_premium, status,
             is_draft,
             policy_types(code, name),
             carriers(name),
             brokerages(name),
             broker_contacts(name, email, phone),
             policy_allocations:policy_allocations_seen(entities(name), properties(name), ended_date)`)
    .not('status', 'in', '("cancelled","rewritten")');

  if (opts.forcePolicyId) q = q.eq('id', opts.forcePolicyId);

  const { data: policies, error } = await q;
  if (error) {
    return record({ ok: false, checked: 0, due: [], sent: 0, skipped: [], error: error.message });
  }

  /* What each unfinished policy is still missing, named in its own reminder. */
  const { data: incomplete } = await admin.from('v_import_completeness')
    .select('policy_id, missing').eq('is_draft', true);
  const missingFor = new Map<string, string[]>(
    (incomplete ?? []).map((r: any) => [r.policy_id, r.missing ?? []]));

  // The business day is New York's, whatever hour the job or a person runs this.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

  /* Each renewal opens on its start date whether or not its reminder goes out (owner, Dec 2 2026): it used
     to open only when the start email was sent, so with reminders off, email not set up or a failed send,
     nothing opened and nobody noticed. A test send opens nothing. */
  let opened = 0;
  if (!opts.forcePolicyId && !opts.dryRun) {
    for (const p of policies ?? []) {
      if (p.is_draft) continue;
      const late = daysBetween(milestones(p.expiration_date, s).start, today);
      // From the start date until it expires: a missed day is caught up, an expired policy is the Expired tab's.
      if (late < 0 || p.expiration_date < today) continue;
      if (await openRenewal(admin, p)) opened++;
    }
  }

  if (!cfg?.reminders_active && !opts.forcePolicyId) {
    return record({ ok: true, checked: (policies ?? []).length, due: [], sent: 0,
                    skipped: ['Reminders are switched off.', ...(opened ? [`${opened} renewal${opened === 1 ? '' : 's'} opened.`] : [])] });
  }
  const due: RunResult['due'] = [];
  const skipped: string[] = [];
  let sent = 0;

  for (const p of policies ?? []) {
    const m = milestones(p.expiration_date, s);
    const kinds: { kind: 'start' | 'incumbent_due' | 'others_due'; on: string }[] = [
      { kind: 'start',         on: m.start },
      { kind: 'incumbent_due', on: m.incumbentDue },
      { kind: 'others_due',    on: m.othersDue },
    ];

    for (const k of kinds) {
      // Due today, or still unsent from a day the job did not run.
      const late = daysBetween(k.on, today);
      const isDue = opts.forcePolicyId
        ? (opts.forceKind ?? 'start') === k.kind
        : late >= 0 && late <= CATCH_UP_DAYS;
      if (!isDue) continue;

      due.push({ policy: p.policy_number, kind: k.kind, expiration: p.expiration_date });

      // A successor already on file means the renewal is handled.
      const { count: successors } = await admin.from('policy_links')
        .select('*', { count: 'exact', head: true }).eq('predecessor_id', p.id)
        .neq('kind', 'property_move');   // a property moved off it is not a renewal
      if (successors && !opts.forcePolicyId) {
        skipped.push(`${p.policy_number}: already renewed`);
        continue;
      }

      if (!opts.forcePolicyId) {
        const { data: already } = await admin.from('renewal_reminders_sent')
          .select('id').eq('policy_id', p.id)
          .eq('expiration_date', p.expiration_date).eq('kind', k.kind).maybeSingle();
        if (already) { skipped.push(`${p.policy_number}: already sent`); continue; }
      }

      if (opts.dryRun) continue;
      if (!mailerConfigured) { skipped.push('Email is not configured.'); continue; }

      const premium = Number(p.total_premium);
      const daysOut = Math.round(
        (new Date(`${p.expiration_date}T00:00:00Z`).getTime() - Date.now()) / 86400000);

      const { subject, html } = emails.renewal({
        policyNumber: p.policy_number,
        policyType: (p as any).policy_types?.name ?? '',
        carrier: (p as any).carriers?.name ?? null,
        entity: (p as any).policy_allocations?.[0]?.entities?.name ?? null,
        // A property taken off during the term is not part of the renewal.
        properties: [...new Set(((p as any).policy_allocations ?? [])
          .filter((a: any) => !a.ended_date)
          .map((a: any) => a.properties?.name).filter(Boolean))] as string[],
        premium: money(premium),
        effective: fmt(p.effective_date),
        expiration: fmt(p.expiration_date),
        daysOut: Math.max(0, daysOut),
        brokerage: (p as any).brokerages?.name ?? null,
        contact: (p as any).broker_contacts?.name ?? null,
        contactEmail: (p as any).broker_contacts?.email ?? null,
        contactPhone: (p as any).broker_contacts?.phone ?? null,
        incumbentDue: fmt(m.incumbentDue),
        othersDue: fmt(m.othersDue),
        hurdle: `${hurdlePct(premium, s)}% (premium ${hurdleBand(premium, s)})`,
        url: `${opts.origin}/renewals`,
        kind: k.kind,
        draftMissing: p.is_draft ? (missingFor.get(p.id) ?? []) : null,
      });

      /* The record is written first and is the claim: its unique key lets one run have
         this reminder and no other. Two schedulers call this job at the same minute on
         purpose, and "look, send, then record" let both look before either recorded. */
      let claimId: string | null = null;
      if (!opts.forcePolicyId) {
        const { data: claim, error: claimErr } = await admin.from('renewal_reminders_sent').insert({
          policy_id: p.id, expiration_date: p.expiration_date,
          kind: k.kind, recipients,
        }).select('id').maybeSingle();
        if (claimErr) {
          skipped.push(claimErr.code === '23505' ? `${p.policy_number}: already sent`
            : `${p.policy_number}: could not record the reminder, so it was not sent (${claimErr.message})`);
          continue;
        }
        claimId = claim?.id ?? null;
      }

      try {
        try {
          await sendMail(recipients.join(', '), subject, html, [], undefined, OFFICE_MAILBOX);
        } catch (e) {
          // Not sent after all: give the claim back, so tomorrow's run tries again.
          if (claimId) await admin.from('renewal_reminders_sent').delete().eq('id', claimId);
          throw e;
        }
        sent++;
      } catch (e: any) {
        skipped.push(`${p.policy_number}: ${e.message}`);
      }
    }
  }

  return record({ ok: true, checked: (policies ?? []).length, due, sent,
    skipped: [...skipped, ...(opened ? [`${opened} renewal${opened === 1 ? '' : 's'} opened.`] : [])] });
}

/**
 * Closes the renewals that are finished but were never closed by hand: the new policy is entered,
 * linked as the renewal, live (not a draft), its issued policy is on file, and that issued policy has
 * been checked against the chosen quote and accepted (owner, Dec 2 2026: it used to close the moment the
 * document was attached, unchecked, and on a draft whose payments were not yet on the schedule). A
 * finished renewal left open hides the ones that are not, so the daily run tidies them away. Each stays
 * in its policy's history, with what was agreed kept on the new policy.
 */
export async function closeFinishedRenewals(): Promise<{ closed: string[]; waiting: string[] }> {
  const admin = supabaseAdmin();
  if (!admin) return { closed: [], waiting: [] };
  const { data: open } = await admin.from('renewal_cycles_seen')
    .select('id, policy_id, chosen_quote_id, policies:policies_seen(policy_number)')
    .is('closed_at', null).neq('stage', 'abandoned');
  const closed: string[] = [];
  const waiting: string[] = [];
  for (const c of open ?? []) {
    const { data: links } = await admin.from('policy_links')
      .select('successor_id, policies:policies_seen!policy_links_successor_id_fkey(is_draft)')
      .eq('predecessor_id', c.policy_id).neq('kind', 'property_move');
    const successors = (links ?? []).map((l: any) => l.successor_id);
    if (!successors.length) continue;
    if ((links ?? []).some((l: any) => l.policies?.is_draft)) continue;
    const { data: docs } = await admin.from('policy_documents')
      .select('policy_id')
      .in('policy_id', successors).eq('active', true)
      // Closed only by the issued policy itself: a binder alone leaves the renewal open (owner, Nov 26 2026).
      .eq('kind', 'policy');
    // Every new policy's own issued policy: a package split in two is not done on one of them.
    const filed = new Set((docs ?? []).map((d: any) => d.policy_id));
    if (!successors.every((id: string) => filed.has(id))) continue;
    const name = (c as any).policies?.policy_number ?? c.id;
    // Renewed through the steps: the issued policy is checked against the quote chosen before it closes.
    if (c.chosen_quote_id) {
      const { data: q } = await admin.from('renewal_quotes').select('policy_check').eq('id', c.chosen_quote_id).maybeSingle();
      if (!(q as any)?.policy_check?.accepted) { waiting.push(name); continue; }
    }
    await recordAgreed(admin, c.id);
    await admin.from('renewal_cycles').update({
      stage: 'policy_received', closed_at: new Date().toISOString(),
    }).eq('id', c.id);
    closed.push(name);
  }
  return { closed, waiting };
}
