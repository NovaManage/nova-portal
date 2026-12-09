/**
 * The link the approver follows to look a payroll over and approve it.
 *
 * He has no account here, so the link carries its own secret and the page is
 * served by the service client to whoever holds it. Everything on that page is
 * read from the run as the portal already worked it out — the same figures that
 * went on the bills and the same ones Step 6 was confirmed on — so his copy can
 * never quietly disagree with ours.
 *
 * The run's fingerprint is kept with the link. If the figures move after it was
 * sent, the page says so and asks for a fresh one rather than taking an approval
 * of numbers nobody is looking at any more.
 */

import { changeGuideState } from '@/lib/payroll-guide-state';
import { randomBytes } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { packetSummary } from '@/lib/payroll-packet';
import { figuresConfirmedByApproval, runFingerprint } from '@/lib/payroll-guide';
import { stored } from '@/lib/payroll-cache';
import { periodLabel } from '@/lib/payroll';
import { approvalBreakdown, type Breakdown } from '@/lib/payroll-approval-breakdown';
import { approvalPayTypes, type PersonPayTypes, type PayTypeTotals } from '@/lib/payroll-approval-paytypes';
import { fromChecks } from '@/lib/fingercheck-classify';

export type Approval = {
  id: string; runId: string; token: string; forEmail: string; forName: string | null;
  fingerprint: string | null; sentAt: string; openedAt: string | null;
  answeredAt: string | null; answer: 'approved' | 'question' | null; note: string | null;
  revokedAt: string | null;
  /** Past its time rather than replaced: said as such on the page, not as "a newer link". */
  expired?: boolean;
};

/** What the approver is shown: the figures, what moved, and how the period was checked. */
export type ApprovalView = {
  period: string; periodStart: string; periodEnd: string; checkDate: string | null;
  /** 'register' before processing, 'checks' after: what the figures are read from. */
  source: 'estimate' | 'register' | 'checks';
  rows: { label: string; indent?: boolean; amount: number | null }[];
  properties: { property: string; what: string; amount: number }[];
  highlights: { text: string; why: string }[];
  register: { fileName: string | null; checks: number; gross: number; erTax: number; ties: boolean } | null;
  /** How the time cards were left: what is still open, and who is still unconfirmed. */
  review: { open: number; rowsLeft: number; status: string } | null;
  /** True when the run has moved since the link was sent. */
  stale: boolean;
  /** The run's own pages, for an approver who also has a portal login. */
  deeper: { label: string; blurb: string; href: string }[];
  /** Contracting line by line and regular payroll person by person, in cents, each held to the
      bottom line above (lib/payroll-approval-breakdown). Names, places, hours and money only:
      no ids, numbers, addresses or bank details reach the page. Empty on a dead link. */
  breakdown: Breakdown;
  /** Regular payroll person by person: hours and amount by pay type, and each time card day by day
      (lib/payroll-approval-paytypes). Null when the run has no Fingercheck read, or on a dead link. */
  payTypes: { people: PersonPayTypes[]; totals: PayTypeTotals; fromChecks: boolean; readAt: string | null;
    /** True when the register PDF's line items were loaded, so the pay types are the register's own. */
    registerLines: boolean } | null;
};

const token = () => randomBytes(24).toString('base64url');

/** How long a link shows anything. Past this it is as good as withdrawn. */
export const APPROVAL_LINK_DAYS = 14;
const expired = (sentAt: string) => Date.now() - Date.parse(sentAt) > APPROVAL_LINK_DAYS * 86_400_000;

/** Every column but the token: a signed-in session has no business reading the link's secret. */
const SAFE_COLUMNS = 'id, run_id, for_email, for_name, fingerprint, sent_by, sent_at, opened_at, answered_at, answer, note, notified_at, revoked_at';

const rowOf = (r: any): Approval => ({
  id: r.id, runId: r.run_id, token: r.token ?? '', forEmail: r.for_email, forName: r.for_name,
  fingerprint: r.fingerprint, sentAt: r.sent_at, openedAt: r.opened_at,
  answeredAt: r.answered_at, answer: r.answer, note: r.note, revokedAt: r.revoked_at,
});

/**
 * The run's latest link, whatever state it is in. Read with the client the caller was given by
 * lib/permissions/pay-reader (the table holds the approver's question, typed text, so it is readable with
 * one's own session only with every pay figure); the note is hidden on the way out (redactGuide).
 */
export async function latestApproval(sb: any, runId: string): Promise<Approval | null> {
  const { data } = await sb.from('payroll_approvals').select(SAFE_COLUMNS)
    .eq('run_id', runId).order('sent_at', { ascending: false }).limit(1).maybeSingle();
  return data ? rowOf(data) : null;
}

/**
 * A fresh link for this run, against the figures as they stand. Any earlier link is
 * withdrawn first: one live link at a time, so an approval can only ever be of the
 * numbers that were sent last.
 */
export async function createApproval(sb: any, runId: string, who: string | null,
  to: { email: string; name: string | null }, fingerprint: string): Promise<Approval | null> {
  /* `sb` is the reader's client (lib/permissions/pay-reader tableReader), after the caller's checks:
     an update the database refuses reports no error, so the old links are checked to be gone
     before a new one is made — two live links would let an approval stand on figures not sent last. */
  await sb.from('payroll_approvals').update({ revoked_at: new Date().toISOString() })
    .eq('run_id', runId).is('answered_at', null).is('revoked_at', null);
  const { count: live } = await sb.from('payroll_approvals').select('id', { count: 'exact', head: true })
    .eq('run_id', runId).is('answered_at', null).is('revoked_at', null);
  if (live) return null;
  /* Written with the service client, after the caller's role was checked: the token is
     not readable through a signed-in session, so the session cannot read it back either. */
  const admin = supabaseAdmin();
  if (!admin) return null;
  const { data } = await admin.from('payroll_approvals').insert({ run_id: runId, token: token(),
    for_email: to.email, for_name: to.name, fingerprint, sent_by: who }).select('*').maybeSingle();
  return data ? rowOf(data) : null;
}

/** Whether this server can open approval links at all (its service key is set): a missing key is the
    portal's fault, said as such on the page, not as a link that no longer works. */
export const approvalServerReady = () => Boolean(supabaseAdmin());

/** The link, the run behind it, and everything the page shows. Service client only. */
export async function openApproval(tok: string): Promise<{ approval: Approval; view: ApprovalView } | null> {
  const admin = supabaseAdmin();
  if (!admin || !tok) return null;
  const { data } = await admin.from('payroll_approvals').select('*').eq('token', tok).maybeSingle();
  if (!data) return null;
  const approval = rowOf(data);

  const full = await computeRunFull(admin, approval.runId);
  if (!full) return null;
  if (!approval.openedAt) {
    await admin.from('payroll_approvals').update({ opened_at: new Date().toISOString() }).eq('id', approval.id);
  }

  const s = packetSummary(full as any);
  const mode = full.fc?.mode ?? 'estimate';
  const reg = full.fc?.register ?? null;

  /* Step 6's own list of what is worth a second look, and the review's state: read from
     the stored run rather than worked out again, so his page says what ours does. */
  const g = await stored<any>('guide', approval.runId, 'admin');
  const step = (key: string) => (g?.value?.steps ?? []).find((x: any) => x.key === key);
  const figures = step('figures');
  const review = step('review');

  const properties = ((full.result?.bills ?? []) as any[])
    .filter((b: any) => b.kind === 'D' && b.shortName)
    .reduce((acc: ApprovalView['properties'], b: any) => {
      const hit = acc.find((x) => x.property === b.shortName && x.what === (b.comment || 'Labour'));
      if (hit) hit.amount = Math.round((hit.amount + Number(b.amount)) * 100) / 100;
      else acc.push({ property: b.shortName, what: b.comment || 'Labour', amount: Number(b.amount) });
      return acc;
    }, [])
    .sort((a, b) => a.property.localeCompare(b.property) || b.amount - a.amount);

  /* A link that was withdrawn, or is past its time, says so and shows no figures: a
     forwarded or forgotten email is not a standing window onto who was paid what. */
  const dead = Boolean(approval.revokedAt) || expired(approval.sentAt);
  if (dead && !approval.revokedAt) {
    approval.revokedAt = new Date(Date.parse(approval.sentAt) + APPROVAL_LINK_DAYS * 86_400_000).toISOString();
    approval.expired = true;
  }

  const rowAmt = (re: RegExp) => { const r = s.rows.find((x) => re.test(x.label)); return r ? (r.actual ?? r.estimate) : null; };
  const breakdown = approvalBreakdown(dead
    ? { lines: [], people: [], departments: [], contractorCharged: null, totalPayroll: null }
    : {
      lines: full.result?.lines ?? [], people: (full.fc as any)?.people ?? [], departments: full.bySource?.department ?? [],
      locationLabel: (key) => (full.ref.locations as any[]).find((l) => l.key === key)?.label,
      contractorCharged: rowAmt(/^Contractor back-charge$/i), totalPayroll: rowAmt(/^Total payroll/i),
    });

  /* The approver's review of the time cards (owner, Nov 24 2026): each person's pay by pay type and their
     punches, read from the run's latest Fingercheck read. Display only: nothing here feeds the
     figures, so the link's fingerprint is untouched. */
  let payTypes: ApprovalView['payTypes'] = null;
  if (!dead && full.fc?.snapshotId) {
    const { data: snap } = await admin.from('payroll_fc_snapshots').select('data').eq('id', full.fc.snapshotId).maybeSingle();
    const data = ((snap as any)?.data ?? null) as Record<string, any[]> | null;
    if (data) {
      /* The register sets fc.mode to preview without any checks: whether there are checks is the pull's own reading. */
      const checks = fromChecks(full.fc.classification?.mode ?? 'estimate');
      /* The register PDF's line items, when the office loaded them (lib/register-lines): the pay types
         exactly as Fingercheck will pay them, rather than read from the gap. */
      let registerLines: Map<string, any[]> | undefined;
      if (!checks && full.fc.register?.used) {
        const { data: reg } = await admin.from('payroll_run_inputs').select('rows')
          .eq('run_id', approval.runId).eq('source', 'preview_register').maybeSingle();
        const key = (v: unknown) => String(v ?? '').trim().replace(/^0+(?=\d)/, '');
        const withLines = (((reg as any)?.rows ?? []) as any[]).filter((r) => Array.isArray(r.lines) && r.lines.length);
        if (withLines.length) registerLines = new Map(withLines.map((r) => [key(r.number), r.lines]));
      }
      const built = approvalPayTypes({
        people: (full.fc.people ?? []) as any[], data,
        departments: new Map(((data.cost_centers_1 ?? []) as any[]).map((c) => [String(c.Code ?? '').trim(), String(c.Description ?? '').trim()])),
        leaveOut: new Set(breakdown.contracting.map((l) => l.employee)),
        fromChecks: checks, periodEnd: full.period.endsOn, registerLines,
      });
      payTypes = { ...built, fromChecks: checks, readAt: full.fc.pulledAt ?? null, registerLines: Boolean(registerLines) };
    }
  }

  return {
    approval,
    view: {
      period: periodLabel(full.run.payroll_periods),
      periodStart: full.period.startsOn, periodEnd: full.period.endsOn,
      checkDate: full.fc?.checkDate ?? null,
      source: mode === 'actual' ? 'checks' : full.fc?.previewSource === 'register' ? 'register' : 'estimate',
      rows: dead ? [] : s.rows.map((r) => ({ label: r.label, indent: r.indent, amount: r.actual ?? r.estimate })),
      properties: dead ? [] : properties,
      highlights: dead ? [] : (figures?.data?.highlights ?? []) as ApprovalView['highlights'],
      register: reg && !dead ? { fileName: reg.fileName, checks: reg.checks, gross: Number(reg.totals?.gross ?? 0),
        erTax: Number(reg.totals?.erTax ?? 0), ties: Boolean(reg.ties?.ok) } : null,
      review: review ? { open: Number(review.data?.counts?.open ?? 0), rowsLeft: Number(review.data?.rowsLeft ?? 0),
        status: String(review.statusText ?? '') } : null,
      stale: Boolean(approval.fingerprint && approval.fingerprint !== runFingerprint(full)),
      breakdown,
      payTypes,
      /* He has a viewer login of his own, so the run's own pages are open to him: the
         working behind every figure, the three sets of figures side by side, and what the
         runs add up to over time. They need that login; the page above needs nothing. */
      deeper: [
        { label: 'How every figure was worked out',
          blurb: 'Each rate, each contractor hour priced, the overtime week by week, and how department pay is spread over the properties.',
          href: `/payroll/runs/${approval.runId}?details=working&step=figures` },
        { label: 'Estimate, register and checks side by side',
          blurb: 'What the time cards suggested, what Fingercheck’s register says, and — once processed — what the checks came to.',
          href: `/payroll/runs/${approval.runId}/compare` },
        { label: 'Payroll insights across every run',
          blurb: 'What payroll costs against what is recovered from owners, where the labour goes, and which property and contractor it goes to.',
          href: '/payroll/insights' },
      ],
    },
  };
}

/**
 * Record the answer against the link and mirror it onto the run, so every step that
 * waits on the approver reads it where it has always read it. Answering twice is refused: the
 * first answer is the one that was given.
 */
export async function recordApproval(tok: string, answer: 'approved' | 'question', note: string | null):
  Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal cannot reach its database just now.' };
  const { data } = await admin.from('payroll_approvals').select('*').eq('token', tok).maybeSingle();
  if (!data) return { ok: false, error: 'This link is not one of ours.' };
  const a = rowOf(data);
  if (a.answeredAt) return { ok: false, error: `This was already answered on ${new Date(a.answeredAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}.` };
  if (a.revokedAt) return { ok: false, error: 'The figures changed after this link was sent, so a newer one has replaced it.' };
  if (expired(a.sentAt)) return { ok: false, error: `This link is more than ${APPROVAL_LINK_DAYS} days old. Ask the office for a fresh one.` };

  const full = await computeRunFull(admin, a.runId);
  if (!full) return { ok: false, error: 'That payroll is no longer here.' };
  const fp = runFingerprint(full);
  if (a.fingerprint && a.fingerprint !== fp) {
    return { ok: false, error: 'The figures have changed since this was sent. The office will send a fresh link.' };
  }

  const at = new Date().toISOString();
  // Only a link still unanswered and not withdrawn takes an answer: two presses record one.
  const { data: took, error } = await admin.from('payroll_approvals')
    .update({ answered_at: at, answer, note: note?.trim() || null }).eq('id', a.id)
    .is('answered_at', null).is('revoked_at', null).select('id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'This was already answered, or a newer link has replaced it.' };

  if (answer === 'approved') {
    let figuresMarked = false;
    const lost = await changeGuideState(admin, a.runId, (state) => {
      state.tovi = { ...(state.tovi ?? {}), approved_at: at, approved_by: null, approved_label: 'from his link',
        note: note?.trim() || null, fingerprint: fp,
        // The total payroll as he saw it: the fingerprint keeps each bill, not this (Step 8 compares both).
        figures: { total: packetSummary(full as any).main.total } };
      figuresMarked = figuresConfirmedByApproval(state, fp, at, null);
    });
    if (!lost && figuresMarked) {
      const { logEvent } = await import('@/lib/payroll-notify');
      await logEvent(admin, a.runId, null, 'figures', 'confirm', 'Confirmed the back-charges: the approver approved these figures');
    }
    // His answer is on the link either way; this says the run itself did not take it.
    if (lost) return { ok: false, error: `Your approval was recorded, but the run could not be updated (${lost}). Please let the office know.` };
  }
  return { ok: true, runId: a.runId };
}
