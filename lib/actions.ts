'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { fmtMoney, fmtDate } from '@/components/ui/format';
// The portal's one money and date format (DESIGN.md): cents, brackets for a negative, "Nov 18, 2026".
const money = (n: number | string | null | undefined) => fmtMoney(n);
const shortDate = (iso: string | null) => fmtDate(iso);
import { refusal, refusalAll } from '@/lib/permissions/server';
import { readAll } from '@/lib/supabase/read-all';
import { tableReader } from '@/lib/permissions/pay-reader';
import { todayNY } from '@/lib/dates';
import { pastPolicyDatesProblem, pastLinkProblem } from '@/lib/past-policy';
import {
  generatePremiumAccrual, generateFinanceChargeAccrual, generateCashEvents,
  generateCancellation, planEnding, planRefundDifference, spreadFromMonth, allocationsTie, scheduleTies,
  noteShareOf, noteGap, noteSchedule, planFollowingPremium, relayPremium, soleLineToMove,
  type Policy, type Allocation, type FinanceTerms, type NoteMember, type NotePayment,
  type AccrualEntry, type PolicyRemovals,
} from '@/lib/accrual';
import { keepWritableColumns, sentIn } from '@/lib/permissions/column-writes';
import { fileBinders, recordAgreed } from '@/lib/renewal-carry';
import { checkParts, checkCombine, combineOf, MAX_PARTS, MAX_COMBINE, type StructurePart, type CombineWith } from '@/lib/renewal-package';

/** `field` names the form field an error is about, so the form shows it there (ADM-01), not in a toast. */
export type Result = { ok: true; message?: string } | { ok: false; error: string; field?: string };

const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });

/**
 * Deletes ledger rows by id and proves they went.
 *
 * Row level security refuses a delete without an error: the call "succeeds" and
 * removes nothing. Every caller here goes on to write replacement rows, so a
 * delete that did not happen left two schedules where there should be one. This
 * looks again afterwards and says so if anything is still there.
 */
async function removeRows(sb: any, table: 'accrual_entries' | 'cash_events', ids: string[]):
  Promise<string | null> {
  const CHUNK = 150;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const { error } = await sb.from(table).delete().in('id', part);
    if (error) return error.message;
    const { count, error: e2 } = await sb.from(table)
      .select('id', { count: 'exact', head: true }).in('id', part);
    if (e2) return e2.message;
    if (count) {
      return `${count} ${table === 'accrual_entries' ? 'accrual' : 'cash'} row${count === 1 ? '' : 's'} `
        + 'could not be removed (your role may not delete them). Nothing further was changed.';
    }
  }
  return null;
}

/*
 * Who may, checked here as well as by row level security. The database refuses a write
 * it should not take, but often without an error — the action then reports success over
 * nothing. Asking first (refusal / refusalAll, lib/permissions/server.ts) lets it say
 * plainly why not, before anything is touched. refusal() also refuses an inactive account.
 */

function num(v: FormDataEntryValue | null): number | null {
  if (v === null || v === '') return null;
  const n = parseFloat(String(v).replace(/[$,]/g, ''));
  return Number.isNaN(n) ? null : n;
}
function str(v: FormDataEntryValue | null): string | null {
  const s = v === null ? '' : String(v).trim();
  return s === '' ? null : s;
}

/* ------------------------------------------------------------------ policy */

export async function savePolicy(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };
  const patch: Record<string, any> = {
    policy_number: str(fd.get('policy_number')),
    carrier_id: str(fd.get('carrier_id')),
    brokerage_id: str(fd.get('brokerage_id')),
    broker_contact_id: str(fd.get('broker_contact_id')),
    policy_type_id: str(fd.get('policy_type_id')),
    effective_date: str(fd.get('effective_date')),
    expiration_date: str(fd.get('expiration_date')),
    total_premium: num(fd.get('total_premium')),
    taxes_and_fees: num(fd.get('taxes_and_fees')),
    pay_type: str(fd.get('pay_type')),
    notes: str(fd.get('notes')),
    updated_at: new Date().toISOString(),
  };
  // The premium and taxes are Money and accruals: left as they are without Edit on it (review H5).
  const moneyRefused = await keepWritableColumns(sb, 'policies', patch, sentIn(fd));
  if (moneyRefused) return { ok: false, error: moneyRefused };
  // Only when a premium is being saved: someone who can't read it gets no answer here,
  // and with no premium in the patch there is nothing for a plan to follow. Read through the twin
  // view: no session can read the premium from policies itself (security review H2), so read there
  // it came back empty and the plan never followed the premium.
  const { data: before } = 'total_premium' in patch
    ? await sb.from('policies_seen').select('total_premium, is_draft').eq('id', policyId).maybeSingle()
    : { data: null };
  // A past policy stays past, and never takes a pay type: it is never paid through the portal.
  const { data: kind } = await sb.from('policies_seen').select('record_only').eq('id', policyId).maybeSingle();
  if (kind?.record_only) {
    patch.pay_type = null;
    const why = pastPolicyDatesProblem(patch as any, todayNY());
    if (why) return { ok: false, error: why };
  }
  const { error } = await sb.from('policies').update(patch).eq('id', policyId);
  if (error) return fail(error);
  revalidatePath(`/policies/${policyId}`);

  // A plan written for this policy alone finances its premium. When a draft's
  // premium changes, that plan's figure moves with it: left behind, the schedule
  // kept being built from the old premium and the plan's premium could not be
  // edited (Nov 2026, WBP1000417: $9,077 to $9,771). Only a plan that still said
  // the old premium is moved; a note over several policies, one written for some
  // properties, or one a person set to another figure on purpose is left alone.
  const oldCents = before ? Math.round(Number(before.total_premium) * 100) : null;
  const newCents = patch.total_premium != null ? Math.round(patch.total_premium * 100) : null;
  let planNote = '';
  if (before?.is_draft && oldCents != null && newCents != null && oldCents !== newCents) {
    const moved = await followPremium(sb, policyId, oldCents, newCents);
    if ('error' in moved) return { ok: false, error: `Policy saved, but ${moved.error}` };
    if (moved.moved) {
      planNote = ` Its ${moved.label} now covers $${(newCents / 100).toFixed(2)}: rebuild the`
        + ' payment schedule from the terms on the Schedule tab.';
    }
  }

  // The only property carries the whole premium, so its share moves too, and a live policy's journals with
  // it. Left behind, the breakdown read as off, with no breakdown on the page to correct (owner, Dec 31 2026).
  let lineNote = '';
  if (before && patch.total_premium != null) {
    const { data: lines, error: eL } = await sb.from('policy_allocations_seen')
      .select('id, premium, ended_date').eq('policy_id', policyId);
    if (eL) return { ok: false, error: `Policy saved, but its property's share could not be read: ${eL.message}` };
    const move = soleLineToMove((lines ?? []).map((l: any) => ({
      id: l.id, premium: l.premium == null ? null : Number(l.premium), ended: Boolean(l.ended_date) })),
      before.total_premium == null ? null : Number(before.total_premium), patch.total_premium, before.is_draft);
    if (move) {
      const { error: eS } = await sb.rpc('save_allocation_premiums',
        { p_policy: policyId, p_lines: [{ id: move, premium: patch.total_premium }] });
      if (eS) return { ok: false, error: `Policy saved, but its property still carries the old premium: ${eS.message}` };
      if (!before.is_draft && !kind?.record_only) {
        const relaid = await relayPremiumJournals(sb, policyId);
        lineNote = relaid ? ` ${relaid}` : ' Its property’s share and premium journals follow the new premium.';
        revalidatePath('/insurance'); revalidatePath('/analytics');
      }
    }
  }
  return { ok: true, message: 'Policy saved.' + planNote + lineNote };
}

/**
 * Moves a one-policy plan's premium from the policy's old premium to its new one.
 * Returns whether one was moved; refuses nothing a person must decide.
 */
async function followPremium(sb: any, policyId: string, oldCents: number, newCents: number):
  Promise<{ moved: boolean; label?: string } | { error: string }> {
  const { data: shares, error } = await sb.from('finance_agreement_policies')
    .select('finance_terms_id, premium, policy_finance_terms!inner(id, active, allocation_id, agreement_number)')
    .eq('policy_id', policyId);
  if (error) return { error: `its plan could not be read: ${error.message}` };
  const active = (shares ?? []).filter((s: any) => s.policy_finance_terms?.active);
  const ids = active.map((s: any) => s.finance_terms_id);
  const { data: memberRows, error: em } = ids.length
    ? await sb.from('finance_agreement_policies').select('finance_terms_id').in('finance_terms_id', ids)
    : { data: [], error: null };
  if (em) return { error: `its plan could not be read: ${em.message}` };
  const pick = planFollowingPremium(active.map((s: any) => ({
    id: s.finance_terms_id,
    scoped: Boolean(s.policy_finance_terms.allocation_id),
    members: (memberRows ?? []).filter((m: any) => m.finance_terms_id === s.finance_terms_id).length,
    premiumCents: Math.round(Number(s.premium) * 100),
  })), oldCents, newCents);
  if (!pick) return { moved: false };
  const ft = active.find((s: any) => s.finance_terms_id === pick).policy_finance_terms;

  const premium = newCents / 100;
  const { error: e1 } = await sb.from('finance_agreement_policies').update({ premium })
    .eq('finance_terms_id', ft.id).eq('policy_id', policyId);
  if (e1) return { error: `its plan still covers the old premium: ${e1.message}` };
  const { error: e2 } = await sb.from('policy_finance_terms').update({ covers_premium: premium })
    .eq('id', ft.id);
  if (e2) {
    // Put the share back, so the plan's two figures never disagree.
    await sb.from('finance_agreement_policies').update({ premium: oldCents / 100 })
      .eq('finance_terms_id', ft.id).eq('policy_id', policyId);
    return { error: `its plan still covers the old premium: ${e2.message}` };
  }
  return { moved: true, label: ft.agreement_number ? `agreement ${ft.agreement_number}` : 'plan' };
}

/** The broker's per-property breakdown. Must tie to the premium before go-live. */
export async function saveAllocations(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };
  // Each property's share of the premium is Money and accruals (review H5).
  const shares = await keepWritableColumns(sb, 'policy_allocations', { premium: null }, () => true);
  if (shares) return { ok: false, error: shares };
  const rows: { id: string; premium: number | null }[] = [];
  for (const [k, v] of fd.entries()) {
    if (k.startsWith('alloc_')) rows.push({ id: k.slice(6), premium: num(v) });
  }
  /* Every line in one transaction (save_allocation_premiums), so the check that a live policy's lines
     add up to its premium runs once, on the breakdown as entered. Saved line by line it ran after the
     first, with the others on their old figures, and refused a breakdown that tied (BP10000417, Nov 30 2026). */
  const { error } = await sb.rpc('save_allocation_premiums', { p_policy: policyId, p_lines: rows });
  if (error) return fail(error);
  revalidatePath(`/policies/${policyId}`);

  /* A live policy's journals are laid out per property from its breakdown: a new breakdown re-lays them,
     or each property would go on being charged on the old split. */
  const { data: pol } = await sb.from('policies_seen').select('is_draft').eq('id', policyId).maybeSingle();
  if (pol && !pol.is_draft) {
    const relaid = await relayPremiumJournals(sb, policyId);
    return { ok: true, message: relaid ? `Breakdown saved. ${relaid}` : 'Breakdown saved, and each property’s journals re-laid on it.' };
  }
  return { ok: true, message: 'Breakdown saved.' };
}

/**
 * Each property's premium journals re-laid on a new breakdown (owner, Nov 30 2026): the same rows and
 * months it went live with, each property's new share in even twelfths (the last month takes the odd
 * cents), updated in place, so go-live's record of its rows still holds and Undo still works. Only the
 * premium rows: finance charges and fees stay as they are. A property added since has its own entries,
 * over the months it was added for, so it is re-laid the same way. A policy with any other later change
 * (a property taken off, an endorsement, a cancellation) is left for Rebuild the schedule, which says
 * what to do; the reason comes back. Returns null when done.
 */
async function relayPremiumJournals(sb: any, policyId: string): Promise<string | null> {
  const { data: later, error: eL } = await sb.from('policy_actions_seen').select('kind').eq('policy_id', policyId).is('undone_at', null)
    .in('kind', ['remove_property', 'endorse_premium', 'cancel', 'rewrite', 'return_premium']);
  if (eL) return `The journals still follow the old breakdown: ${eL.message}`;
  if (later?.length) return 'The journals still follow the old breakdown: this policy has later changes on record, so use Rebuild the schedule on its Journal tab.';
  const [{ data: rows, error }, { data: lines, error: eA }] = await Promise.all([
    readAll(() => sb.from('accrual_entries').select('id, allocation_id, period_month, amount')
      .eq('policy_id', policyId).eq('category', 'premium').eq('source', 'schedule').order('period_month').order('id')),
    sb.from('policy_allocations_seen').select('id, premium').eq('policy_id', policyId),
  ]);
  if (error || eA) return `The journals still follow the old breakdown: ${(error ?? eA).message}`;
  const { changes, missing } = relayPremium(
    (rows ?? []).map((r: any) => ({ id: r.id, allocationId: r.allocation_id, periodMonth: r.period_month, amount: Number(r.amount) })),
    (lines ?? []).map((l: any) => ({ id: l.id, premium: l.premium == null ? null : Number(l.premium) })));
  if (missing.length) {
    return 'The journals still follow the old breakdown: a property on it has no entries of its own to put its premium on. Nothing in the journals was changed.';
  }
  for (const c of changes) {
    const { data: took, error: e } = await sb.from('accrual_entries').update({ amount: c.amount }).eq('id', c.id).select('id');
    if (e || !took?.length) return `The journals were only partly re-laid (${e?.message ?? 'an entry could not be changed'}): use Rebuild the schedule on the Journal tab.`;
  }
  return null;
}

export async function saveFinanceTerms(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };
  const id = str(fd.get('id'));

  // The Schedule of Policies arrives with the terms, so the note and the policies
  // it covers are saved together. Saved separately, a failure in the second step
  // left an agreement no policy pointed at — invisible, and never removed.
  const cents = (v: FormDataEntryValue | null) =>
    Math.round((parseFloat(String(v ?? '').replace(/[$,\s]/g, '')) || 0) * 100);
  const lines = [...new Set(fd.getAll('covered_ids').map(String).filter(Boolean))]
    .map((pid) => ({ policyId: pid, cents: cents(fd.get(`covered_premium_${pid}`)) }));
  // The policy the agreement is recorded against is always on it.
  if (!lines.some((l) => l.policyId === policyId)) {
    return { ok: false, error: 'This policy has to be on its own agreement.' };
  }
  const zero = lines.find((l) => l.cents <= 0);
  if (zero) return { ok: false, error: 'Every policy on the note needs its premium.' };
  const totalCents = lines.reduce((t, l) => t + l.cents, 0);

  const row: Record<string, any> = {
    policy_id: policyId,
    finance_company_id: str(fd.get('finance_company_id')),
    down_payment: num(fd.get('down_payment')) ?? 0,
    installment_count: parseInt(String(fd.get('installment_count') || '0'), 10),
    first_installment_date: str(fd.get('first_installment_date')),
    down_payment_date: str(fd.get('down_payment_date')),
    finance_fee: num(fd.get('finance_fee')) ?? 0,
    // A carrier's own plan often adds a flat fee to every installment invoice.
    installment_fee: num(fd.get('installment_fee')) ?? 0,
    stated_installment: num(fd.get('stated_installment')),
    agreement_number: str(fd.get('agreement_number')),
    // What the note finances is the sum of what it lists, never typed separately.
    covers_premium: totalCents / 100,
    note: str(fd.get('note')),
  };
  if (!row.installment_count || !row.first_installment_date) {
    return { ok: false, error: 'Installment count and first installment date are required.' };
  }
  // Editing from another policy on the note leaves the agreement where it was
  // recorded; only a new one is recorded against the policy it was added from.
  const { policy_id: _owner, ...editable } = row;
  const { data: saved, error } = id
    ? await sb.from('policy_finance_terms').update(editable).eq('id', id).select('id').single()
    : await sb.from('policy_finance_terms').insert(row).select('id').single();
  if (error) return fail(error);

  const { data: before } = await sb.from('finance_agreement_policies')
    .select('policy_id').eq('finance_terms_id', saved.id);
  const { error: e1 } = await sb.from('finance_agreement_policies')
    .delete().eq('finance_terms_id', saved.id);
  const { error: e2 } = e1 ? { error: e1 } : await sb.from('finance_agreement_policies')
    .insert(lines.map((l) => ({
      finance_terms_id: saved.id, policy_id: l.policyId, premium: l.cents / 100,
    })));
  if (e2) {
    // Don't leave a new note behind with nothing on it.
    if (!id) await sb.from('policy_finance_terms').delete().eq('id', saved.id);
    return fail(e2);
  }

  // Every policy on the note — and any just taken off it — shows a different share now.
  const touched = new Set([policyId, ...lines.map((l) => l.policyId),
    ...(before ?? []).map((m: any) => m.policy_id)]);
  for (const pid of touched) revalidatePath(`/policies/${pid}`);
  return { ok: true, id: saved.id,
    message: (id ? 'Agreement updated' : 'Agreement added')
      + (lines.length > 1 ? ` — covers ${lines.length} policies.` : '.') } as Result;
}

/* --------------------------------------------------------- note schedules */

/**
 * Every active agreement a policy is on, with the policies each one covers and
 * this policy's share of its terms. Go-live, rebuild and the schedule builder all
 * read agreements through here, so none can take the whole note's charge where
 * only a share belongs.
 */
async function loadNotes(sb: any, policyId: string, allocationIdsIn?: string[]): Promise<
  { ok: true; notes: { row: any; members: NoteMember[]; terms: FinanceTerms }[] }
  | { ok: false; error: string }
> {
  const { data: shares, error } = await sb.from('finance_agreement_policies')
    .select('policy_finance_terms!inner(*)').eq('policy_id', policyId);
  if (error) return { ok: false, error: error.message };
  const rows = (shares ?? [])
    .map((r: any) => r.policy_finance_terms)
    .filter((t: any) => t.active)
    .sort((a: any, b: any) =>
      String(a.first_installment_date).localeCompare(String(b.first_installment_date)));

  const ids = rows.map((f: any) => f.id);
  const { data: memberRows } = ids.length
    ? await sb.from('finance_agreement_policies')
        .select('finance_terms_id, policy_id, premium').in('finance_terms_id', ids)
    : { data: [] as any[] };

  // What an unscoped agreement covers: every line except those another agreement
  // on this policy was written for.
  const scopedElsewhere = new Set(rows.map((f: any) => f.allocation_id).filter(Boolean));
  const allocationIds = allocationIdsIn?.filter((id) => !scopedElsewhere.has(id));

  return { ok: true, notes: rows.map((f: any) => {
    const members: NoteMember[] = (memberRows ?? [])
      .filter((m: any) => m.finance_terms_id === f.id)
      .map((m: any) => ({ policyId: m.policy_id, premium: Number(m.premium ?? 0) }));
    const shared = members.length > 1;
    const share = (v: number) => noteShareOf(v, members, policyId);
    const mine = members.find((m) => m.policyId === policyId);
    const terms: FinanceTerms = {
      // Lines another agreement was written for belong to that agreement alone.
      coversAllocationIds: f.allocation_id ? null : (allocationIds ?? null),
      downPayment: share(Number(f.down_payment)),
      installmentCount: f.installment_count,
      firstInstallmentDate: f.first_installment_date,
      financeFee: share(Number(f.finance_fee)),
      statedInstallment: f.stated_installment ? share(Number(f.stated_installment)) : null,
      coversPremium: shared && mine
        ? mine.premium
        : f.covers_premium != null ? Number(f.covers_premium) : null,
      allocationId: f.allocation_id ?? null,
      downPaymentDate: f.down_payment_date ?? null,
    };
    return { row: f, members, terms };
  }) };
}

/**
 * The charge accruals for a policy: each agreement's share of its finance charge,
 * charges entered on a plan with no agreement (6003), and flat billing fees (5010).
 */
async function chargeAccrualRows(
  sb: any, pol: any, policy: Policy, allocations: Allocation[], notes: { terms: FinanceTerms }[],
  /** Billing fees in payments about to be saved alongside these accruals. */
  pendingBillingCents = 0,
): Promise<AccrualEntry[]> {
  const policyId = pol.id;
  const agreements = notes.map((n) => n.terms);

  // Charges entered on a plan with no agreement behind it — a carrier plan billing
  // its own interest — accrue as finance charge, as they always have.
  if (!agreements.length) {
    const { data: looseFees } = await sb.from('cash_events')
      .select('amount').eq('policy_id', policyId).eq('kind', 'fee');
    const looseCents = (looseFees ?? [])
      .reduce((t: number, f: any) => t + Math.round(Number(f.amount) * 100), 0);
    if (looseCents > 0) {
      const { data: insts } = await sb.from('cash_events')
        .select('due_date').eq('policy_id', policyId)
        .in('kind', ['installment', 'down_payment']).order('due_date');
      agreements.push({
        downPayment: 0,
        installmentCount: Math.max(1, (insts ?? []).length),
        firstInstallmentDate: insts?.[0]?.due_date ?? pol.effective_date,
        financeFee: looseCents / 100,
      });
    }
  }

  // A flat per-invoice fee can sit on either kind of plan, and is a bank charge
  // rather than the cost of borrowing — it posts to 5010.
  let carrierFeeTerms: FinanceTerms | undefined;
  const { data: billingFees } = await sb.from('cash_events')
    .select('amount').eq('policy_id', policyId).eq('kind', 'billing_fee');
  const billingCents = (billingFees ?? [])
    .reduce((t: number, f: any) => t + Math.round(Number(f.amount) * 100), 0)
    + pendingBillingCents;
  if (billingCents > 0) {
    const { data: insts } = await sb.from('cash_events')
      .select('due_date').eq('policy_id', policyId)
      .in('kind', ['installment', 'down_payment']).order('due_date');
    const firstNote = notes[0]?.terms;
    carrierFeeTerms = {
      downPayment: 0,
      installmentCount: Math.max(1, (insts ?? []).length || firstNote?.installmentCount || 1),
      firstInstallmentDate: insts?.[0]?.due_date ?? firstNote?.firstInstallmentDate
        ?? pol.effective_date,
      financeFee: billingCents / 100,
    };
  }

  return [
    ...agreements.flatMap((a) => generateFinanceChargeAccrual(policy, allocations, a)),
    ...(carrierFeeTerms
      ? generateFinanceChargeAccrual(policy, allocations, carrierFeeTerms)
          .map((r: any) => ({ ...r, category: 'bank_charge' }))
      : []),
  ];
}

/**
 * A note's payments as cash_events rows: the premium portion, the charge beside
 * it, and — on a carrier's own plan — the flat fee each installment invoice adds.
 */
function noteCashRows(
  policyId: string, agreementId: string, pays: NotePayment[], computed: boolean,
  installmentFee = 0,
) {
  return pays.flatMap((p) => [
    { policy_id: policyId, due_date: p.dueDate, kind: p.kind, amount: p.premiumCents / 100,
      is_computed: computed, finance_terms_id: agreementId },
    ...(p.chargeCents
      ? [{ policy_id: policyId, due_date: p.dueDate, kind: 'fee', amount: p.chargeCents / 100,
           is_computed: computed, finance_terms_id: agreementId }]
      : []),
    ...(installmentFee > 0 && p.kind === 'installment'
      ? [{ policy_id: policyId, due_date: p.dueDate, kind: 'billing_fee', amount: installmentFee,
           is_computed: computed, finance_terms_id: agreementId }]
      : []),
  ]);
}

/**
 * The flat fee each installment invoice adds, as one policy carries it. A carrier's plan can cover
 * several policies (owner, Nov 26 2026): the one invoice's fee is then shared by premium, in whole
 * cents, so the policies' fees add up to the invoice's (noteShareOf, as the down payment is).
 */
const installmentFeeOf = (ft: any, members: NoteMember[], policyId: string) =>
  noteShareOf(Number(ft?.installment_fee ?? 0), members, policyId);

/**
 * Build the payment schedule from the terms for each chosen policy on a note.
 *
 * Replaces that policy's payments on this agreement — premium and finance charge —
 * and leaves any billing fees entered by hand where they are. A live policy is
 * refused: its payments are part of what went live, and are changed on its own
 * schedule, deliberately.
 */
export async function saveNoteSchedules(
  agreementId: string, policyIds: string[],
): Promise<Result> {
  const sb = await supabaseServer();
  if (!policyIds.length) return { ok: true, message: 'No schedules changed.' };

  const { data: ft, error } = await sb.from('policy_finance_terms')
    .select('*').eq('id', agreementId).single();
  if (error) return fail(error);
  const { data: memberRows } = await sb.from('finance_agreement_policies')
    .select('policy_id, premium, policies:policies_seen(policy_number, is_draft, total_premium)')
    .eq('finance_terms_id', agreementId);
  const members: NoteMember[] = (memberRows ?? [])
    .map((m: any) => ({ policyId: m.policy_id, premium: Number(m.premium ?? 0) }));

  const done: string[] = [];
  for (const pid of policyIds) {
    const m: any = (memberRows ?? []).find((r: any) => r.policy_id === pid);
    if (!m) return { ok: false, error: 'That policy is not on this agreement.' };
    const label = m.policies?.policy_number ?? 'a policy';
    if (m.policies && m.policies.is_draft === false) {
      return { ok: false, error: `${label} is live — change its schedule from its own page.` };
    }

    const pays = noteSchedule({
      downPayment: Number(ft.down_payment), installmentCount: ft.installment_count,
      firstInstallmentDate: ft.first_installment_date, downPaymentDate: ft.down_payment_date,
      financeFee: Number(ft.finance_fee),
      coversPremium: ft.covers_premium != null ? Number(ft.covers_premium) : null,
    }, members, pid, Number(m.policies?.total_premium ?? 0));

    // Payments entered before any agreement carried an id belong to this one when
    // it is the policy's only agreement — the panel shows them as its schedule, so
    // leaving them would put a second schedule beside the new one.
    const { data: others } = await sb.from('finance_agreement_policies')
      .select('finance_terms_id, policy_finance_terms!inner(active)')
      .eq('policy_id', pid).neq('finance_terms_id', agreementId);
    const onlyNote = !(others ?? []).some((o: any) => o.policy_finance_terms?.active);
    const fee = installmentFeeOf(ft, members, pid);
    // Billing fees the terms set are rebuilt with them; ones typed by hand stay.
    const scope = (q: any) => q.eq('policy_id', pid)
      .in('kind', ['down_payment', 'installment', 'full_payment', 'fee',
        ...(fee > 0 ? ['billing_fee'] : [])])
      .or(onlyNote
        ? `finance_terms_id.eq.${agreementId},finance_terms_id.is.null`
        : `finance_terms_id.eq.${agreementId}`);

    const { error: delErr } = await scope(sb.from('cash_events').delete());
    if (delErr) return fail(delErr);
    const { count: leftover } = await scope(sb.from('cash_events')
      .select('id', { count: 'exact', head: true }));
    if (leftover) {
      return { ok: false, error: `Could not clear the old schedule on ${label}. `
        + (done.length ? `Saved so far: ${done.join(', ')}.` : 'Nothing was saved.') };
    }
    const { error: insErr } = await sb.from('cash_events')
      .insert(noteCashRows(pid, agreementId, pays, false, fee));
    if (insErr) return fail(insErr);
    done.push(label);
    revalidatePath(`/policies/${pid}`);
  }
  revalidatePath('/insurance');
  return { ok: true, message: done.length === 1
    ? `Schedule saved on ${done[0]}.`
    : `Schedules saved on ${done.join(', ')}.` };
}

export async function removeFinanceAgreement(
  policyId: string, agreementId: string
): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('policy_finance_terms')
    .update({ active: false }).eq('id', agreementId);
  if (error) return fail(error);
  revalidatePath(`/policies/${policyId}`);
  return { ok: true, message: 'Agreement removed.' };
}

/* ----------------------------------------------------------------- go live */

/**
 * Generates the accrual schedule and the cash schedule, then flips the draft.
 * Everything is validated here AND by database triggers — the triggers are the
 * real guarantee, this just gives a readable error before we write anything.
 */
export async function goLive(policyId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.go_live', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };

  const { data: pol, error: e1 } = await sb.from('policies_seen')
    .select('*, policy_types(code)').eq('id', policyId).single();
  if (e1) return fail(e1);
  if (!pol.is_draft) return { ok: false, error: 'This policy is already live.' };
  if (pol.record_only) return { ok: false, error: 'A past policy is kept for the record only and never goes live.' };
  if (!pol.pay_type) return { ok: false, error: 'Set the pay type first.' };
  if (!pol.carrier_id) return { ok: false, error: 'Set the carrier first.' };

  const { data: allocs, error: e2 } = await sb.from('policy_allocations_seen')
    .select('*').eq('policy_id', policyId);
  if (e2) return fail(e2);
  if (!allocs?.length) return { ok: false, error: 'This policy has no properties on it.' };
  if (allocs.some((a) => a.premium === null)) {
    return { ok: false, error: 'Enter the broker breakdown for every property first.' };
  }

  const policy: Policy = {
    id: pol.id,
    policyNumber: pol.policy_number,
    policyTypeId: pol.policy_type_id,
    effectiveDate: pol.effective_date,
    expirationDate: pol.expiration_date,
    totalPremium: Number(pol.total_premium),
    payType: pol.pay_type,
  };
  const allocations: Allocation[] = allocs.map((a) => ({
    id: a.id, policyId: a.policy_id, entityId: a.entity_id,
    propertyId: a.property_id, premium: Number(a.premium),
  }));

  if (!allocationsTie(policy, allocations)) {
    const sum = allocations.reduce((s, a) => s + a.premium, 0);
    return { ok: false,
      error: `Breakdown totals $${sum.toFixed(2)} but the premium is $${policy.totalPremium.toFixed(2)}.` };
  }

  // A policy may carry several agreements — the original note plus one written
  // for a mid-term addition. Each accrues and pays on its own schedule, and on a
  // note covering several policies this policy carries only its share of it.
  let notes: { row: any; members: NoteMember[]; terms: FinanceTerms }[] = [];
  if (pol.pay_type === 'financed' || pol.pay_type === 'carrier_installment') {
    const loaded = await loadNotes(sb, policyId, allocations.map((a) => a.id));
    if ('error' in loaded) return { ok: false, error: loaded.error };
    notes = loaded.notes;
    if (!notes.length && pol.pay_type === 'financed') {
      return { ok: false, error: 'A financed policy needs at least one finance agreement.' };
    }
    for (const { row: f, members } of notes) {
      // Per-policy payments only add up to the note's when every dollar the note
      // covers is listed against some policy.
      const gap = noteGap(f.covers_premium != null ? Number(f.covers_premium) : null, members);
      if (gap !== 0) {
        return { ok: false,
          error: `The note covers $${Number(f.covers_premium).toFixed(2)} but its Schedule of `
            + `Policies lists ${fmtMoney(Number(f.covers_premium) - gap)}. Assign the `
            + `${fmtMoney(gap)} difference (usually taxes and fees) to a policy on the note `
            + 'before going live, or the payments will not tie to the note.' };
      }
    }
  }

  const premiumRows = generatePremiumAccrual(policy, allocations);
  if (!scheduleTies(policy, premiumRows)) {
    return { ok: false, error: 'The generated schedule does not tie to the premium.' };
  }
  /* Billing fees in a schedule built here are not saved yet, so the charge accrual
     is worked out once the payments are known. */
  let pendingBillingCents = 0;

  // Payments. A schedule already saved on an agreement is the record and is kept —
  // building another on top of it counted every payment twice. It has to tie to
  // this policy's share of the note; with none saved, one is built from the terms.
  const { data: existingCash } = await sb.from('cash_events')
    .select('finance_terms_id, kind, amount').eq('policy_id', policyId);
  const events: any[] = [];
  for (const n of notes) {
    const saved = (existingCash ?? []).filter((c: any) => c.finance_terms_id === n.row.id
      // With one agreement, payments carrying no id belong to it — as the panel shows them.
      || (notes.length === 1 && !c.finance_terms_id));
    const pays = noteSchedule({ ...n.terms, downPayment: Number(n.row.down_payment),
      financeFee: Number(n.row.finance_fee) }, n.members, policyId, policy.totalPremium);
    if (!saved.length) {
      const rows = noteCashRows(policyId, n.row.id, pays, true, installmentFeeOf(n.row, n.members, policyId));
      events.push(...rows);
      pendingBillingCents += rows.filter((r) => r.kind === 'billing_fee')
        .reduce((t, r) => t + Math.round(r.amount * 100), 0);
      continue;
    }
    const cents = (kinds: string[]) => saved.filter((c: any) => kinds.includes(c.kind))
      .reduce((t: number, c: any) => t + Math.round(Number(c.amount) * 100), 0);
    const wantPremium = pays.reduce((t, p) => t + p.premiumCents, 0);
    const wantCharge = pays.reduce((t, p) => t + p.chargeCents, 0);
    const havePremium = cents(['down_payment', 'installment', 'full_payment']);
    const haveCharge = cents(['fee']);
    if (havePremium !== wantPremium || haveCharge !== wantCharge) {
      const label = n.row.agreement_number || 'the finance agreement';
      return { ok: false, error: `The saved schedule on ${label} does not tie to this policy's `
        + `share — premium $${(havePremium / 100).toFixed(2)} against $${(wantPremium / 100).toFixed(2)}, `
        + `finance charge $${(haveCharge / 100).toFixed(2)} against $${(wantCharge / 100).toFixed(2)}. `
        + 'Rebuild it from the terms, or correct it, before going live.' };
    }
  }
  if (!notes.length && !(existingCash ?? []).some((c: any) => !c.finance_terms_id)) {
    events.push(...generateCashEvents(policy).events.map((c) => ({
      policy_id: c.policyId, due_date: c.dueDate, kind: c.kind,
      amount: c.amount, is_computed: c.isComputed, finance_terms_id: null,
    })));
  }
  const feeRows = await chargeAccrualRows(sb, pol, policy, allocations, notes,
    pendingBillingCents);

  const toRow = (e: any) => ({
    policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
    property_id: e.propertyId, policy_type_id: e.policyTypeId,
    period_month: e.periodMonth, category: e.category, source: e.source,
    amount: e.amount, memo: e.memo ?? null,
  });

  const prior = priorOf(pol);

  const { data: madeAccruals, error: e3 } = await sb.from('accrual_entries')
    .insert([...premiumRows, ...feeRows].map(toRow)).select('id');
  if (e3) return fail(e3);

  let madeCash: any[] = [];

  /** Nothing half-lived: undo the rows just written before reporting a failure. */
  const undo = async (e: any): Promise<Result> => {
    const ids = (madeAccruals ?? []).map((r: any) => r.id);
    const left = ids.length ? await removeRows(sb, 'accrual_entries', ids) : null;
    const cashIds = madeCash.map((r: any) => r.id);
    const leftCash = cashIds.length ? await removeRows(sb, 'cash_events', cashIds) : null;
    if (left || leftCash) {
      return { ok: false, error: `${e?.message ?? e} — and the entries just written could not be taken back: `
        + `${left ?? leftCash} Tell an admin before trying again.` };
    }
    return fail(e);
  };

  if (events.length) {
    const { data, error: e4 } = await sb.from('cash_events').insert(events).select('id');
    if (e4) return undo(e4);
    madeCash = data ?? [];
  }

  // The database checks readiness again here. Until now a refusal at this point
  // left the entries above behind, and every retry wrote another set of them.
  // Only a policy still in draft goes live: a second press, or a second tab, finds it gone
  // and takes its own entries back instead of leaving two schedules.
  const { data: flipped, error: e5 } = await sb.from('policies')
    .update({ is_draft: false, updated_at: new Date().toISOString() })
    .eq('id', policyId).eq('is_draft', true).select('id');
  if (e5) return undo(e5);
  if (!flipped?.length) return undo(new Error('This policy has already gone live. Nothing was added.'));

  await recordAction(sb, policyId, 'go_live',
    `Went live — ${(madeAccruals ?? []).length} accrual entries, ${madeCash.length} cash events`,
    { accrual_ids: (madeAccruals ?? []).map((r: any) => r.id),
      cash_ids: madeCash.map((r: any) => r.id) }, prior);

  revalidatePath('/insurance'); revalidatePath('/policies');
  revalidatePath(`/policies/${policyId}`);
  const n = premiumRows.length + feeRows.length;
  return { ok: true, message: `Live. ${n} accrual entries and ${events.length} cash events created.` };
}

/* ---------------------------------------------------------------- cancel */

type WriteOffPlan =
  | { ok: false; error: string }
  | { ok: true; pol: any; result: ReturnType<typeof generateCancellation>;
      date: string; basis: any; actual: number | null; credit: number };

/**
 * What the policy's removals did: the lines taken off mid-term, and the entries they posted (their write-offs
 * and the true-ups to the money that came back). None of it belongs to a cancellation of the policy.
 */
async function removalsOf(sb: any, policyId: string):
  Promise<{ ok: true; removals: PolicyRemovals } | { ok: false; error: string }> {
  const [lines, acts] = await Promise.all([
    sb.from('policy_allocations_seen').select('id, ended_date')
      .eq('policy_id', policyId).not('ended_date', 'is', null),
    sb.from('policy_actions_seen').select('accrual_ids')
      .eq('policy_id', policyId).in('kind', ['remove_property', 'return_premium']).is('undone_at', null),
  ]);
  const error = lines.error ?? acts.error;
  if (error) return { ok: false, error: error.message };
  return { ok: true, removals: {
    ended: new Map((lines.data ?? []).map((a: any) => [a.id, a.ended_date])),
    entryIds: new Set((acts.data ?? []).flatMap((a: any) => a.accrual_ids ?? [])),
  } };
}

/** The policy's premium entries, all of them, with what its removals did. */
async function premiumLedger(sb: any, policyId: string): Promise<
  { ok: true; entries: (AccrualEntry & { id: string })[]; removals: PolicyRemovals } | { ok: false; error: string }> {
  const [{ data: rows, error }, off] = await Promise.all([
    readAll(() => sb.from('accrual_entries').select('*')
      .eq('policy_id', policyId).eq('category', 'premium').order('period_month').order('id')),
    removalsOf(sb, policyId),
  ]);
  if (error) return { ok: false, error: error.message };
  if (off.ok === false) return off;
  return { ok: true, removals: off.removals, entries: rows.map((r: any) => ({
    id: r.id, policyId: r.policy_id, allocationId: r.allocation_id, entityId: r.entity_id,
    propertyId: r.property_id, policyTypeId: r.policy_type_id,
    periodMonth: r.period_month, category: r.category, source: r.source,
    amount: Number(r.amount),
  })) };
}

/**
 * Everything a cancellation decides, worked out without writing anything. The
 * cancellation itself and its preview both come through here, so what the review
 * step shows is exactly what will be posted.
 */
async function planCancellation(sb: any, policyId: string, fd: FormData): Promise<WriteOffPlan> {
  const { data: pol, error: e1 } = await sb.from('policies_seen').select('*').eq('id', policyId).single();
  if (e1) return fail(e1) as WriteOffPlan;
  if (pol.is_draft) return { ok: false, error: 'A draft has no schedule to write off.' };
  if (['cancelled', 'rewritten'].includes(pol.status)) return { ok: false, error: `Already ${pol.status}.` };

  const cancellationDate = str(fd.get('cancellation_date'));
  const basis = str(fd.get('cancellation_basis')) as any;
  const earned = num(fd.get('carrier_earned_premium'));
  const actual = num(fd.get('actual_refund_amount'));
  if (!cancellationDate || !basis) {
    return { ok: false, error: 'Cancellation date and basis are required.' };
  }
  if (basis === 'short_rate' && earned === null) {
    return { ok: false, error: 'Short rate needs the carrier’s earned premium.' };
  }
  // Checked before anything is written: an unknown basis used to be worked out as pro rata.
  if (!['pro_rata', 'short_rate', 'flat'].includes(basis)) {
    return { ok: false, error: 'The basis must be pro rata, short rate or flat.' };
  }
  if (cancellationDate < pol.effective_date || cancellationDate > pol.expiration_date) {
    return { ok: false, error: 'The cancellation date must fall inside the policy term.' };
  }

  const ledger = await premiumLedger(sb, policyId);
  if (ledger.ok === false) return ledger;

  const policy: Policy = {
    id: pol.id, policyNumber: pol.policy_number, policyTypeId: pol.policy_type_id,
    effectiveDate: pol.effective_date, expirationDate: pol.expiration_date,
    totalPremium: Number(pol.total_premium), payType: pol.pay_type,
  };

  // Surplus lines taxes and stamping fees are usually FULLY EARNED — the
  // carrier keeps them however early you cancel. So pro rata is computed on
  // premium net of them, then the write-off still runs on the booked total.
  // The expected refund is worked out net of them inside planEnding, so the
  // figure kept on the policy is the one the carrier should actually send.
  const taxes = pol.taxes_and_fees ? Number(pol.taxes_and_fees) : 0;

  let result;
  try {
    result = planEnding(policy, ledger.entries, ledger.removals, cancellationDate, basis, {
      carrierEarnedPremium: earned ?? undefined,
      actualRefund: actual ?? undefined,
      nonRefundable: taxes > 0 ? taxes : undefined,
    });
  } catch (e) { return fail(e) as WriteOffPlan; }


  return { ok: true, pol, result, date: cancellationDate, basis, actual, credit: 0 };
}

/** The same for a rewrite: the write-off equals whatever was credited, often nothing. */
async function planRewrite(sb: any, policyId: string, fd: FormData): Promise<WriteOffPlan> {
  const { data: pol, error } = await sb.from('policies_seen').select('*').eq('id', policyId).single();
  if (error) return fail(error) as WriteOffPlan;
  if (pol.is_draft) return { ok: false, error: 'A draft has no schedule to write off.' };
  if (['cancelled', 'rewritten'].includes(pol.status)) return { ok: false, error: `Already ${pol.status}.` };

  const endDate = str(fd.get('cancellation_date'));
  const credit = num(fd.get('credit_amount')) ?? 0;
  if (!endDate) return { ok: false, error: 'Give the date coverage moved to the new policy.' };
  // The day the policy started is inside its term: a policy can be rewritten the day it was bound.
  if (endDate < pol.effective_date || endDate > pol.expiration_date) {
    return { ok: false, error: 'The date coverage moved must fall inside the policy term.' };
  }
  if (credit < 0) return { ok: false, error: 'A credit cannot be negative.' };

  const ledger = await premiumLedger(sb, policyId);
  if (ledger.ok === false) return ledger;

  const policy: Policy = {
    id: pol.id, policyNumber: pol.policy_number, policyTypeId: pol.policy_type_id,
    effectiveDate: pol.effective_date, expirationDate: pol.expiration_date,
    totalPremium: Number(pol.total_premium), payType: pol.pay_type,
  };

  // The write-off equals whatever was credited (often nothing).
  let result;
  try {
    result = planEnding(policy, ledger.entries, ledger.removals, endDate, 'pro_rata',
      { actualRefund: credit });
  } catch (e) { return fail(e) as WriteOffPlan; }


  return { ok: true, pol, result, date: endDate, basis: 'rewritten', actual: credit, credit };
}

export type WriteOffPreview =
  | { ok: false; error: string }
  | { ok: true; months: { month: string; amount: number }[];
      writtenOff: number; expectedRefund: number; refundApplied: number;
      cancellationMonthAdjustment: number; entries: number };

/**
 * What a cancellation or rewrite would post, month by month, before anything is
 * written. Read only: nothing here touches the ledger.
 */
export async function previewWriteOff(
  policyId: string, fd: FormData, kind: 'cancel' | 'rewrite',
): Promise<WriteOffPreview> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.end_policy', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };
  const plan = kind === 'cancel'
    ? await planCancellation(sb, policyId, fd)
    : await planRewrite(sb, policyId, fd);
  if (plan.ok === false) return { ok: false, error: (plan as { error: string }).error };
  const byMonth = new Map<string, number>();
  for (const e of plan.result.writeOffs) {
    byMonth.set(e.periodMonth, Math.round(((byMonth.get(e.periodMonth) ?? 0) + Number(e.amount)) * 100) / 100);
  }
  return {
    ok: true,
    months: [...byMonth.entries()].sort().map(([month, amount]) => ({ month, amount })),
    writtenOff: plan.result.writtenOff,
    // A rewrite expects nothing but the credit typed (what it saves too), never what a cancellation would return.
    expectedRefund: kind === 'rewrite' ? plan.credit : plan.result.expectedRefund,
    refundApplied: plan.result.refundApplied,
    cancellationMonthAdjustment: plan.result.cancellationMonthAdjustment,
    entries: plan.result.writeOffs.length,
  };
}

/**
 * The refund drives the write-off. Closed months are never touched; the
 * cancellation month absorbs the remainder so the total ties to the money.
 */
export async function cancelPolicy(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.end_policy', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };

  const plan = await planCancellation(sb, policyId, fd);
  if (!plan.ok) return plan;
  const { pol, result } = plan;
  const cancellationDate = plan.date, basis = plan.basis, actual = plan.actual;

  const prior = priorOf(pol);

  const { data: made, error: e3 } = await sb.from('accrual_entries')
    .insert(result.writeOffs.map((e: any) => ({
      policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
      property_id: e.propertyId, policy_type_id: e.policyTypeId,
      period_month: e.periodMonth, category: e.category, source: e.source,
      amount: e.amount, memo: e.memo ?? null,
    }))).select('id');
  if (e3) return fail(e3);

  /* The policy is marked cancelled only if it is not already — a second press finds it
     done — and if that does not take, the write-offs just made are taken back, so a
     retry never writes a second set. The manifest is recorded once both have happened. */
  const madeIds = (made ?? []).map((r: any) => r.id);
  const { data: marked, error: e4 } = await sb.from('policies').update({
    status: 'cancelled',
    cancellation_date: cancellationDate,
    cancellation_basis: basis,
    expected_refund: result.expectedRefund,
    actual_refund_amount: actual,
    refund_received_date: str(fd.get('refund_received_date')),
    updated_at: new Date().toISOString(),
  }).eq('id', policyId).neq('status', 'cancelled').select('id');
  if (e4 || !marked?.length) {
    const left = madeIds.length ? await removeRows(sb, 'accrual_entries', madeIds) : null;
    return { ok: false, error: `${e4?.message ?? 'This policy is already cancelled.'} Nothing was changed.`
      + (left ? ` But the write-offs could not be taken back: ${left}` : '') };
  }

  await recordAction(sb, policyId, 'cancel',
    `Cancelled ${cancellationDate} (${basis.replace('_', ' ')})`,
    { accrual_ids: madeIds }, prior);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true,
    message: `Cancelled. $${result.writtenOff.toFixed(2)} written off; carrier should return $${result.expectedRefund.toFixed(2)}.` };
}

/**
 * The refund as it actually arrived.
 *
 * The refund drives the write-off, so when the carrier sends something other than
 * what was written off at cancellation, the difference is posted as one more entry
 * in the cancellation month — per property still covered, in proportion to premium — and never
 * by rewriting what is already there. The entries are kept on a manifest of their
 * own, so the record can be undone exactly.
 */
export async function recordRefund(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.end_policy', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };
  const amount = num(fd.get('actual_refund_amount'));
  const received = str(fd.get('refund_received_date'));
  if (amount === null) return { ok: false, error: 'Enter the refund amount — 0 if nothing is coming back.' };
  if (amount < 0) return { ok: false, error: 'A refund cannot be negative.' };

  const { data: pol, error: e0 } = await sb.from('policies_seen').select('*').eq('id', policyId).single();
  if (e0) return fail(e0);
  if (pol.status !== 'cancelled' && pol.status !== 'rewritten') {
    return { ok: false, error: 'A refund is recorded on a cancelled or rewritten policy.' };
  }

  // A property taken off mid-term wrote off its own months: that is not this refund, nor is any of it owed to it.
  const ledger = await premiumLedger(sb, policyId);
  if (ledger.ok === false) return ledger;
  const { appliedCents, diffCents, lines } = planRefundDifference(ledger.entries, ledger.removals, amount);

  let madeIds: string[] = [];
  if (diffCents !== 0) {
    if (!lines.length) {
      return { ok: false, error: 'This policy has no premium schedule to adjust. Nothing was changed.' };
    }
    const month = `${String(pol.cancellation_date).slice(0, 7)}-01`;
    const memo = `Refund received ${money(amount)}; ${money(appliedCents / 100)} was written off at cancellation. `
      + `Difference ${money(diffCents / 100)} posted to the cancellation month.`;
    const { data: made, error: e3 } = await sb.from('accrual_entries').insert(
      lines.filter((l) => l.shareCents !== 0).map(({ shareCents: share, row }) => ({
        policy_id: policyId, allocation_id: row.allocationId, entity_id: row.entityId,
        property_id: row.propertyId, policy_type_id: row.policyTypeId,
        period_month: month, category: 'premium',
        // More came back than was written off: a further write-off. Less: an expense kept.
        source: share > 0 ? 'refund_writeoff' : 'cancellation_adjustment',
        amount: -share / 100, memo,
      }))).select('id');
    if (e3) return fail(e3);
    madeIds = (made ?? []).map((r: any) => r.id);
  }

  await recordAction(sb, policyId, 'cancel',
    `Refund recorded: ${money(amount)}`
      + (diffCents !== 0 ? ` (write-off adjusted by ${money(diffCents / 100)})` : ''),
    { accrual_ids: madeIds },
    { actual_refund_amount: pol.actual_refund_amount ?? null, refund_received_date: pol.refund_received_date ?? null });

  const { error } = await sb.from('policies').update({
    actual_refund_amount: amount,
    refund_received_date: received,
    updated_at: new Date().toISOString(),
  }).eq('id', policyId);
  if (error) {
    const left = madeIds.length ? await removeRows(sb, 'accrual_entries', madeIds) : null;
    return { ok: false, error: `${error.message}${left ? ` — and the adjustment could not be taken back: ${left}` : ''}` };
  }
  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/analytics');
  return { ok: true,
    message: (amount === 0 ? 'Recorded — no refund due.' : 'Refund recorded.')
      + (diffCents !== 0 ? ` The write-off was adjusted by ${money(diffCents / 100)} in the cancellation month.` : '') };
}

/**
 * A policy rewritten mid-term with a different carrier. Coverage never lapsed,
 * so this is not a cancellation in the ordinary sense: the remaining months are
 * written off exactly as they would be, but nothing is expected back — either
 * the unearned premium was credited against the replacement, or there was
 * nothing unearned to return.
 */
export async function rewritePolicy(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.end_policy', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };

  const plan = await planRewrite(sb, policyId, fd);
  if (!plan.ok) return plan;
  const { pol, result } = plan;
  const endDate = plan.date, credit = plan.credit;
  const replacedBy = str(fd.get('replaced_by_id'));

  const prior = priorOf(pol);

  const { data: made, error: e3 } = await sb.from('accrual_entries').insert(
    result.writeOffs.map((e: any) => ({
      policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
      property_id: e.propertyId, policy_type_id: e.policyTypeId,
      period_month: e.periodMonth, category: e.category, source: e.source,
      amount: e.amount,
      memo: `Rewritten ${endDate} with a new carrier; coverage continuous. `
          + (credit ? `Credit applied: $${credit.toFixed(2)}.` : 'No return premium.'),
    }))).select('id');   // the ids are the manifest: without them an undo removed nothing
  if (e3) return fail(e3);

  /* As a cancellation: marked only if it is not already ended, the write-offs taken back when that does
     not take, and the manifest recorded once both have happened. Recorded first, each refused try left
     its write-offs and an action behind, and the journals drifted (Dec 29 2026). */
  const madeIds = (made ?? []).map((r: any) => r.id);
  const { data: marked, error: e4 } = await sb.from('policies').update({
    status: 'rewritten',
    cancellation_date: endDate,
    cancellation_basis: 'rewritten',
    expected_refund: credit,
    actual_refund_amount: credit,
    refund_received_date: endDate,
    updated_at: new Date().toISOString(),
  }).eq('id', policyId).not('status', 'in', '(cancelled,rewritten)').select('id');
  if (e4 || !marked?.length) {
    const left = madeIds.length ? await removeRows(sb, 'accrual_entries', madeIds) : null;
    return { ok: false, error: `${e4?.message ?? 'This policy has already ended.'} Nothing was changed.`
      + (left ? ` But the write-offs could not be taken back: ${left}` : '') };
  }
  await recordAction(sb, policyId, 'rewrite',
    `Rewritten ${endDate} with a new carrier`, { accrual_ids: madeIds }, prior);

  /* The replacement is recorded as a link, not a column — a rewrite can also be a consolidation of
     several policies into one. The two may be linked already, by a property that moved: the rewrite
     says more, so it takes that link's place, keeping its note so an undo can put it back. */
  let unlinked = '';
  if (replacedBy) {
    const { error: eLink } = await sb.from('policy_links').upsert({
      predecessor_id: policyId, successor_id: replacedBy,
      kind: 'rewrite', effective_date: endDate,
    }, { onConflict: 'predecessor_id,successor_id' });
    if (eLink) unlinked = ` But it was not linked to the new policy: ${eLink.message}`;
    revalidatePath(`/policies/${replacedBy}`);
  }

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true,
    message: (credit
      ? `Rewritten. $${credit.toFixed(2)} credited and written off.`
      : 'Rewritten. Remaining months written off, no refund expected.') + unlinked };
}

/* ------------------------------------------------- reference list management */

const REF_TABLES = {
  carriers: ['name'],
  brokerages: ['name'],
  broker_contacts: ['brokerage_id', 'name', 'email', 'phone', 'extension'],
  policy_types: ['code', 'name', 'category', 'gl_account_premium', 'gl_account_finance',
                 'gl_account_billing_fee'],
  gl_accounts: ['number', 'name', 'parent', 'postable'],
  finance_companies: ['name'],
  entities: ['name'],
} as const;

export type RefTable = keyof typeof REF_TABLES;

/** Add or rename a reference record. Nothing is ever deleted — see setRefActive. */
export async function saveRef(table: RefTable, id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  if (!Object.hasOwn(REF_TABLES, table)) return { ok: false, error: 'Not a list.' };
  const cols = REF_TABLES[table];
  const row: Record<string, any> = {};
  for (const c of cols) row[c] = str(fd.get(c));
  if (!row[cols[0]]) return { ok: false, error: 'Give it a name first.' };

  const { error } = id
    ? await sb.from(table).update(row).eq('id', id)
    : await sb.from(table).insert(row);
  if (error) return fail(error);
  revalidatePath('/manage');
  return { ok: true, message: id ? 'Updated.' : 'Added.' };
}

/**
 * Hide or restore a reference record. Deleting is not offered on purpose:
 * policies point at these rows, and the change log has to stay readable.
 */
export async function setRefActive(table: RefTable, id: string, active: boolean): Promise<Result> {
  // The type is gone at run time: the name arrives from the browser and is checked here.
  if (!Object.hasOwn(REF_TABLES, table)) return { ok: false, error: 'Not a list.' };
  const sb = await supabaseServer();
  const { error } = await sb.from(table).update({ active }).eq('id', id);
  if (error) return fail(error);
  revalidatePath('/manage');
  return { ok: true, message: active ? 'Restored.' : 'Hidden from pickers.' };
}

/* ------------------------------------------------------ installment schedule */

/**
 * Replaces the whole cash schedule for a policy. Used for carrier installments,
 * where the carrier's amounts are irregular and come off the invoice, and to
 * correct a financed schedule when the finance company restates it.
 */
export async function saveInstallmentPlan(
  policyId: string, fd: FormData, agreementId?: string | null,
): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };

  const rows: { due_date: string; amount: number; kind: string }[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith('due_')) continue;
    const i = k.slice(4);
    const amount = num(fd.get(`amt_${i}`));
    const due = str(v as any);
    if (!due) continue;
    // A row can carry a charge with no premium beside it (a charge whose date has
    // no payment): the charge is kept, and no empty payment is made up for it.
    if (amount !== null) {
      rows.push({ due_date: due, amount, kind: str(fd.get(`kind_${i}`)) ?? 'installment' });
    }
    const fee = num(fd.get(`fee_${i}`));
    if (fee) rows.push({ due_date: due, amount: fee, kind: 'fee' });
    const billing = num(fd.get(`billing_${i}`));
    if (billing) rows.push({ due_date: due, amount: billing, kind: 'billing_fee' });
  }
  if (!rows.length) return { ok: false, error: 'Nothing to save — generate the schedule first.' };

  // Replace the schedule wholesale. Verify the delete actually removed rows —
  // a policy that blocks deletes returns success with zero rows affected, which
  // would silently duplicate the schedule on every save.
  // Replace only the payments belonging to this agreement, so a second note is
  // left alone.
  // With the policy's only agreement, payments that carry no id are shown as its
  // schedule, so they are replaced with it — left behind, every payment doubled.
  let onlyAgreement = false;
  if (agreementId) {
    const { data: others } = await sb.from('finance_agreement_policies')
      .select('finance_terms_id, policy_finance_terms!inner(active)')
      .eq('policy_id', policyId).neq('finance_terms_id', agreementId);
    onlyAgreement = !(others ?? []).some((o: any) => o.policy_finance_terms?.active);
  }
  const scope = (q: any) => agreementId
    ? onlyAgreement
      ? q.or(`finance_terms_id.eq.${agreementId},finance_terms_id.is.null`)
      : q.eq('finance_terms_id', agreementId)
    : q.is('finance_terms_id', null);

  const { error: delErr } = await scope(
    sb.from('cash_events').delete().eq('policy_id', policyId));
  if (delErr) return fail(delErr);

  const { count: leftover } = await scope(sb.from('cash_events')
    .select('id', { count: 'exact', head: true }).eq('policy_id', policyId));
  if (leftover && leftover > 0) {
    return { ok: false,
      error: `Could not clear the old schedule (${leftover} rows remain). Nothing was saved.` };
  }

  const { error } = await sb.from('cash_events').insert(rows.map((r) => ({
    policy_id: policyId, due_date: r.due_date, kind: r.kind,
    amount: r.amount, is_computed: false,
    finance_terms_id: agreementId ?? null,
  })));
  if (error) return fail(error);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  // Whole cents, and each charge called by its name: this said "billing fees" for
  // the finance charge and counted fee rows as payments.
  const centsOf = (kinds: string[]) => rows.filter((r) => kinds.includes(r.kind))
    .reduce((t, r) => t + Math.round(r.amount * 100), 0);
  const money = (c: number) => fmtMoney(c / 100);
  const payments = rows.filter((r) => r.kind !== 'fee' && r.kind !== 'billing_fee').length;
  const charge = centsOf(['fee']);
  const billing = centsOf(['billing_fee']);
  const total = rows.reduce((t, r) => t + Math.round(r.amount * 100), 0);
  const parts = [charge ? `${money(charge)} finance charge` : '',
    billing ? `${money(billing)} billing fees` : ''].filter(Boolean);
  return { ok: true,
    message: `${payments} payments saved, ${money(total)} in all`
      + (parts.length ? ` (includes ${parts.join(' and ')}).` : '.') };
}

/* ----------------------------------------------------------------- documents */

export async function recordDocument(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('policy_documents').insert({
    policy_id: policyId,
    kind: str(fd.get('kind')) ?? 'policy',
    file_name: str(fd.get('file_name')),
    storage_path: str(fd.get('storage_path')),
    mime_type: str(fd.get('mime_type')),
    byte_size: num(fd.get('byte_size')),
    notes: str(fd.get('notes')),
  });
  if (error) return fail(error);
  revalidatePath(`/policies/${policyId}`);
  return { ok: true, message: 'Document attached.' };
}

/** Supersede rather than delete, so the audit trail stays honest. */
export async function supersedeDocument(policyId: string, docId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('policy_documents').update({ active: false }).eq('id', docId);
  if (error) return fail(error);
  revalidatePath(`/policies/${policyId}`);
  return { ok: true, message: 'Document removed from the policy.' };
}

/**
 * Every table that records a file in the policy-documents bucket. A link is signed only for a path one of
 * them holds in a row the person may see (security fix, Dec 15 2026): it once signed any path, so someone
 * with Renewals or Recommendations › Letters could open every claim's files, past the claim's redaction.
 * The bucket's own read policy is split by folder too (scripts/sql/2027-01-26-insurance-claim-files-storage.sql).
 */
const DOCUMENT_TABLES = ['policy_documents', 'claim_documents', 'recommendation_documents', 'quote_documents', 'document_readings'] as const;

export async function signedDocumentUrl(path: string): Promise<string | null> {
  if (!path || typeof path !== 'string') return null;
  const sb = await supabaseServer();
  // Read with the person's own session, so row level security decides which rows they may see.
  const seen = await Promise.all(DOCUMENT_TABLES.map((t) =>
    sb.from(t).select('storage_path').eq('storage_path', path).limit(1)));
  if (!seen.some((r: any) => (r.data ?? []).length > 0)) return null;
  const { data } = await sb.storage.from('policy-documents').createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

/* ------------------------------------------------------------- new policies */

/**
 * Creates a draft. Everything else is filled in on the policy page.
 *
 * With record_only it is a past policy, for the record (lib/past-policy): ended before the portal
 * tracked it, kept so a claim on it has a term to sit on. It stays a draft for good and never goes live.
 */
export async function createPolicy(fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const past = fd.get('record_only') === '1';

  const row = {
    policy_number: str(fd.get('policy_number')),
    carrier_id: str(fd.get('carrier_id')),
    brokerage_id: str(fd.get('brokerage_id')),
    broker_contact_id: str(fd.get('broker_contact_id')),
    policy_type_id: str(fd.get('policy_type_id')),
    effective_date: str(fd.get('effective_date')),
    expiration_date: str(fd.get('expiration_date')),
    total_premium: num(fd.get('total_premium')) ?? 0,
    taxes_and_fees: num(fd.get('taxes_and_fees')),
    // A past policy is never paid through the portal, so it has no pay type.
    pay_type: past ? null : str(fd.get('pay_type')),
    is_draft: true,
    record_only: past,
    status: past ? 'expired' : 'active',
    notes: str(fd.get('notes')),
  };
  if (!row.policy_number || !row.policy_type_id || !row.effective_date || !row.expiration_date) {
    return { ok: false, error: 'Policy number, type and both dates are required.' };
  }
  if (past) {
    const why = pastPolicyDatesProblem(row as any, todayNY());
    if (why) return { ok: false, error: why };
  }
  // Without Edit on Money and accruals the premium and taxes are left for someone who has it (review H5).
  const moneyRefused = await keepWritableColumns(sb, 'policies', row, sentIn(fd));
  if (moneyRefused) return { ok: false, error: moneyRefused };
  // A policy always has a premium: none entered yet is $0.00 until someone with Money and accruals sets it.
  if (!('total_premium' in row)) (row as any).total_premium = 0;

  const { data: created, error } = await sb.from('policies').insert(row).select('id').single();
  if (error) return fail(error);

  // Properties come across as ids on the form; one allocation line each.
  const props = fd.getAll('property_ids').map(String).filter(Boolean);
  if (props.length) {
    // The property's own record (its owning entity), not the property list: the foundation carries no owner.
    const { data: propRows } = await sb.from('properties')
      .select('id, entity_id').in('id', props);
    const lines = (propRows ?? []).map((p) => ({
      policy_id: created.id,
      entity_id: p.entity_id,
      property_id: p.id,
      // A single property ties automatically; several await the broker split.
      premium: props.length === 1 ? (row as any).total_premium ?? null : null,
    }));
    const { error: e2 } = await sb.from('policy_allocations').insert(lines);
    if (e2) return fail(e2);
  }

  revalidatePath('/policies'); revalidatePath('/insurance'); revalidatePath('/claims');
  if (past) return { ok: true, message: `Past policy recorded. ${props.length} propert${props.length === 1 ? 'y' : 'ies'} attached.`,
    id: created.id } as any;
  return { ok: true, message: `Draft created. ${props.length} propert${props.length === 1 ? 'y' : 'ies'} attached.`,
    id: created.id } as any;
}

/**
 * Renews a policy: a new draft carrying the same carrier, broker, type and
 * properties, dated forward a year, pointing back at the policy it replaces.
 * The old record is left exactly as it is.
 */
export async function renewPolicy(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();

  const { data: prior, error } = await sb.from('policies_seen')
    .select('*, policy_allocations:policy_allocations_seen(id, entity_id, property_id, premium, ended_date)')
    .eq('id', policyId).single();
  if (error) return fail(error);
  // Properties left off at renewal (sold, or moving to another policy; owner Nov 26 2026) don't come across.
  const dropped = new Set(fd.getAll('drop_key').map(String));
  prior.policy_allocations = (prior.policy_allocations ?? []).filter((a: any) => !dropped.has(a.id));
  if (!prior.policy_allocations.some((a: any) => !a.ended_date)) {
    return { ok: false, error: 'Keep at least one property on the new policy.' };
  }

  const eff = str(fd.get('effective_date')) ?? prior.expiration_date;
  const exp = str(fd.get('expiration_date'));
  if (!exp) return { ok: false, error: 'Give the new policy an expiration date.' };

  // A renewal carries the premium and each property's share forward: Money and accruals (review H5).
  const moneyRefused = await refusal(sb, 'insurance.policies.money', 'edit');
  if (moneyRefused) return { ok: false, error: moneyRefused };
  const premium = num(fd.get('total_premium')) ?? Number(prior.total_premium);
  const carryBreakdown = fd.get('carry_breakdown') === 'on';
  // Shares are of what the remaining properties carried, not of a total that
  // still includes one taken off mid-term.
  const remaining = (prior.policy_allocations ?? []).filter((a: any) => !a.ended_date);
  const priorTotal = remaining.every((a: any) => a.premium != null) && remaining.length
    ? remaining.reduce((t: number, a: any) => t + Number(a.premium), 0)
    : Number(prior.total_premium);

  const { data: created, error: e1 } = await sb.from('policies').insert({
    policy_number: str(fd.get('policy_number')) ?? prior.policy_number,
    carrier_id: str(fd.get('carrier_id')) ?? prior.carrier_id,
    // A renewal placed through another broker carries that broker.
    brokerage_id: str(fd.get('brokerage_id')) ?? prior.brokerage_id,
    broker_contact_id: fd.has('brokerage_id')
      ? str(fd.get('broker_contact_id')) : prior.broker_contact_id,
    policy_type_id: prior.policy_type_id,
    effective_date: eff,
    expiration_date: exp,
    total_premium: premium,
    taxes_and_fees: num(fd.get('taxes_and_fees')),
    pay_type: str(fd.get('pay_type')) ?? prior.pay_type,
    is_draft: true,
    status: 'active',
    notes: `Renewal of ${prior.policy_number} (${prior.effective_date} – ${prior.expiration_date}).`,
  }).select('id').single();
  if (e1) return fail(e1);

  const { error: eLink } = await sb.from('policy_links').insert({
    predecessor_id: prior.id, successor_id: created.id,
    kind: 'renewal', effective_date: eff,
  });
  if (eLink) return fail(eLink);

  // A property taken off mid-term does not come back on the renewal.
  const lines = (prior.policy_allocations ?? []).filter((a: any) => !a.ended_date).map((a: any) => ({
    policy_id: created.id,
    entity_id: a.entity_id,
    property_id: a.property_id,
    // Carrying the split forward scales last year's shares to the new premium.
    // It is a starting point, not the broker's number — the banner says so.
    premium: carryBreakdown && a.premium != null && priorTotal > 0
      ? Math.round((Number(a.premium) / priorTotal) * premium * 100) / 100
      : null,
  }));
  if (lines.length) {
    // Rounding can leave a cent; put it on the last line so the total ties.
    if (carryBreakdown) {
      const sum = lines.reduce((s: number, l: any) => s + (l.premium ?? 0), 0);
      const drift = Math.round((premium - sum) * 100) / 100;
      if (drift !== 0 && lines[lines.length - 1].premium != null) {
        lines[lines.length - 1].premium =
          Math.round((lines[lines.length - 1].premium + drift) * 100) / 100;
      }
    }
    const { error: e2 } = await sb.from('policy_allocations').insert(lines);
    if (e2) return fail(e2);
  }

  revalidatePath('/policies'); revalidatePath('/insurance'); revalidatePath(`/policies/${policyId}`);
  return { ok: true, message: 'Renewal drafted. The previous policy is untouched.',
    id: created.id } as any;
}

/* ------------------------------------------------------------------ delete */

/**
 * Removes a policy and everything hanging off it.
 *
 * Deleting is its own permission (Delete a policy), draft or live, because a live
 * policy has accrual entries behind it. The change_log trigger writes a full row
 * snapshot of every deleted row first, so the audit trail outlives the record.
 */
export async function deletePolicy(policyId: string, confirmText: string): Promise<Result> {
  const sb = await supabaseServer();

  const { data: pol, error } = await sb.from('policies_seen')
    .select('id, policy_number, is_draft').eq('id', policyId).single();
  if (error) return fail(error);

  if (confirmText.trim() !== pol.policy_number) {
    return { ok: false, error: 'Type the policy number exactly to confirm.' };
  }

  /* Who may, settled before anything is touched. The children used to be deleted
     first, so someone the database refused lost the payment schedule and the
     agreement and was then told it was refused. */
  // Its documents go with it, and removing a document is a step of its own.
  const refused = await refusalAll(sb, [['insurance.policies', 'edit'],
    ['insurance.delete_policy', 'allow'], ['insurance.delete_document', 'allow']]);
  if (refused) return { ok: false, error: `${refused} Nothing was changed.` };

  /* An agreement shared with other policies is theirs too. */
  const { data: notes } = await sb.from('policy_finance_terms').select('id').eq('policy_id', policyId);
  const noteIds = (notes ?? []).map((n: any) => n.id);
  if (noteIds.length) {
    const { data: shared, error: eS } = await sb.from('finance_agreement_policies')
      .select('finance_terms_id').in('finance_terms_id', noteIds).neq('policy_id', policyId);
    if (eS) return fail(eS);
    if (shared?.length) {
      return { ok: false, error: 'A finance agreement recorded on this policy also covers other policies. '
        + 'Take those policies off the agreement first. Nothing was changed.' };
    }
  }

  // Children first — foreign keys point at the policy.
  for (const table of ['accrual_entries', 'cash_events', 'policy_documents',
                       'policy_finance_terms', 'policy_allocations'] as const) {
    const { error: e } = await sb.from(table).delete().eq('policy_id', policyId);
    if (e) return fail(e);
  }

  // Succession links pointing at this policy would dangle; remove them.
  await sb.from('policy_links').delete().eq('predecessor_id', policyId);
  await sb.from('policy_links').delete().eq('successor_id', policyId);

  const { error: e2 } = await sb.from('policies').delete().eq('id', policyId);
  if (e2) return fail(e2);

  const { count } = await sb.from('policies_seen')
    .select('id', { count: 'exact', head: true }).eq('id', policyId);
  if (count && count > 0) {
    return { ok: false, error: 'Delete was refused. Nothing was removed from the policy itself.' };
  }

  revalidatePath('/policies'); revalidatePath('/insurance');
  return { ok: true, message: `${pol.policy_number} deleted. The change log kept a copy.` };
}

/* -------------------------------------------------------------- properties */

/*
 * Rent Manager is the source of every property (scripts/sql/2026-11-18-rm-property-source.sql):
 * a property comes from Rent Manager and keeps its name; what is added here is a part under
 * one (a condo section, a building). The database refuses anything else; this says why first.
 */
export async function saveProperty(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const row: Record<string, any> = {
    name: str(fd.get('name')),
    entity_id: str(fd.get('entity_id')),
    unit_count: num(fd.get('unit_count')),
    parent_property_id: str(fd.get('parent_property_id')),
  };
  if (!row.name) return { ok: false, error: 'A property needs a name.' };
  if (!id && !row.parent_property_id) {
    return { ok: false, error: 'Properties come from Rent Manager. Add the property there (it appears here the next morning), or pick the property this is part of.' };
  }
  if (id) {
    // The property editor reads the record it is about to change (its Rent Manager tie), not the property list.
    const { data: was } = await sb.from('properties').select('rm_property_id, parent_property_id').eq('id', id).maybeSingle();
    // A Rent Manager property keeps Rent Manager's name and stays a property, not a part.
    if (was?.rm_property_id != null) { delete row.name; delete row.parent_property_id; }
    else if (was?.parent_property_id && !row.parent_property_id) {
      return { ok: false, error: 'A part must stay under a property.' };
    }
  }

  const { error } = id
    ? await sb.from('properties').update(row).eq('id', id)
    : await sb.from('properties').insert(row);
  if (error) return fail(error);
  revalidatePath('/manage');
  return { ok: true, message: id ? 'Property updated.' : 'Property added.' };
}

export async function setPropertyActive(id: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('properties').update({ active }).eq('id', id);
  if (error) return fail(error);
  revalidatePath('/manage');
  return { ok: true, message: active ? 'Property restored.' : 'Property hidden.' };
}

/* --------------------------------------------------------------- succession */

/** Records that one or more policies were replaced by another. */
export async function linkPolicies(
  predecessorIds: string[], successorId: string, kind: string, note?: string
): Promise<Result> {
  const sb = await supabaseServer();
  if (!predecessorIds.length || !successorId) {
    return { ok: false, error: 'Pick at least one policy on each side.' };
  }
  // A past policy has to end by the next one's start (lib/past-policy; the database checks it too).
  const { data: sides } = await sb.from('policies_seen')
    .select('id, policy_number, effective_date, expiration_date, record_only')
    .in('id', [...predecessorIds, successorId]);
  const byId = new Map((sides ?? []).map((p: any) => [p.id, p]));
  const succ = byId.get(successorId);
  for (const id of predecessorIds) {
    const why = succ && byId.get(id) ? pastLinkProblem(byId.get(id), succ) : null;
    if (why) return { ok: false, error: why };
  }
  const { error } = await sb.from('policy_links').upsert(
    predecessorIds.map((p) => ({
      predecessor_id: p, successor_id: successorId, kind, note: note ?? null,
    })), { onConflict: 'predecessor_id,successor_id' });
  if (error) return fail(error);
  revalidatePath(`/policies/${successorId}`);
  for (const id of predecessorIds) revalidatePath(`/policies/${id}`);
  return { ok: true, message: `Linked ${predecessorIds.length} policy record(s).` };
}

export async function unlinkPolicies(predecessorId: string, successorId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('policy_links').delete()
    .eq('predecessor_id', predecessorId).eq('successor_id', successorId);
  if (error) return fail(error);
  revalidatePath(`/policies/${successorId}`); revalidatePath(`/policies/${predecessorId}`);
  return { ok: true, message: 'Link removed.' };
}

/* -------------------------------------------------------------- endorsements */

/**
 * Adds a property to a live policy part-way through its term.
 *
 * Coverage genuinely starts on the endorsement date, so the additional premium
 * accrues over the months from that date to expiration — not over twelve. The
 * policy total is increased by the same amount, and nothing already posted is
 * touched.
 */
export async function addPropertyMidTerm(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };

  const propertyId = str(fd.get('property_id'));
  const from = str(fd.get('effective_date'));
  const premium = num(fd.get('premium'));
  if (!propertyId || !from || premium === null) {
    return { ok: false, error: 'Property, date and additional premium are all required.' };
  }
  // Checked before anything is written: it used to be refused after the property was already on.
  if (str(fd.get('finance_choice')) === 'new') {
    const count = parseInt(String(fd.get('fin_installment_count') ?? '0'), 10);
    if (!(count > 0) || !str(fd.get('fin_first_installment_date'))) {
      return { ok: false, error: 'A new agreement needs its installment count and first due date.' };
    }
  }

  const { data: pol, error } = await sb.from('policies_seen')
    .select('*, policy_types(id)').eq('id', policyId).single();
  if (error) return fail(error);
  if (pol.is_draft) {
    return { ok: false, error: 'This policy is still a draft — just add the property to the breakdown.' };
  }
  if (from < pol.effective_date || from > pol.expiration_date) {
    return { ok: false, error: 'The endorsement date must fall inside the policy term.' };
  }

  // The property's own record (its owning entity), not the property list: the foundation carries no owner.
  const { data: prop } = await sb.from('properties')
    .select('id, entity_id').eq('id', propertyId).single();
  if (!prop?.entity_id) {
    return { ok: false, error: 'That property has no owning entity yet — set one on Insurance › Setup.' };
  }

  // The premium goes up first. The breakdown has to tie to it at every commit —
  // the database checks that as a deferred constraint — so adding the property
  // line before raising the premium is refused as an allocation mismatch.
  const raised = Number(pol.total_premium) + premium;
  const { error: e0 } = await sb.from('policies')
    .update({ total_premium: raised, updated_at: new Date().toISOString() })
    .eq('id', policyId);
  if (e0) return fail(e0);

  /** Put the premium back if the line it was raised for cannot be written. */
  const undoRaise = async (e: any): Promise<Result> => {
    await sb.from('policies').update({ total_premium: Number(pol.total_premium) })
      .eq('id', policyId);
    return fail(e);
  };

  const { data: alloc, error: e1 } = await sb.from('policy_allocations').insert({
    policy_id: policyId, entity_id: prop.entity_id, property_id: propertyId,
    premium, effective_date: from,
  }).select('id').single();
  if (e1) return undoRaise(e1);

  // Accrue from the endorsement month through the expiration month.
  const startMonth = `${from.slice(0, 7)}-01`;
  const endMonth = `${pol.expiration_date.slice(0, 7)}-01`;
  const months: string[] = [];
  let cur = startMonth;
  while (cur < endMonth && months.length < 24) {
    months.push(cur);
    const [y, m] = cur.split('-').map(Number);
    cur = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`;
  }
  if (!months.length) months.push(startMonth);

  const cents = Math.round(premium * 100);
  const per = Math.floor(cents / months.length);
  const rows = months.map((month, i) => ({
    policy_id: policyId,
    allocation_id: alloc.id,
    entity_id: prop.entity_id,
    property_id: propertyId,
    policy_type_id: pol.policy_type_id,
    period_month: month,
    category: 'premium',
    source: 'schedule',
    amount: (i === months.length - 1 ? cents - per * (months.length - 1) : per) / 100,
    memo: `Added to the policy ${from} by endorsement; premium spread over `
        + `${months.length} remaining month${months.length === 1 ? '' : 's'}.`,
  }));

  const prior = priorOf(pol);

  const { data: made, error: e2 } = await sb.from('accrual_entries').insert(rows).select('id');
  if (e2) {
    await sb.from('policy_allocations').delete().eq('id', alloc.id);
    return undoRaise(e2);
  }

  // AFCO writes a second note for the additional premium and leaves the first
  // running, so a new agreement is recorded against this line rather than the
  // existing one being rewritten.
  let financeIds: string[] = [];
  let cashIds: string[] = [];
  if (str(fd.get('finance_choice')) === 'new') {
    const count = parseInt(String(fd.get('fin_installment_count') ?? '0'), 10);
    const first = str(fd.get('fin_first_installment_date'));
    if (!count || !first) {
      return { ok: false,
        error: 'A new agreement needs its installment count and first due date.' };
    }
    const down = num(fd.get('fin_down_payment')) ?? 0;
    const fee = num(fd.get('fin_finance_fee')) ?? 0;

    const { data: agreement, error: eA } = await sb.from('policy_finance_terms').insert({
      policy_id: policyId,
      finance_company_id: str(fd.get('fin_company_id')),
      down_payment: down,
      installment_count: count,
      first_installment_date: first,
      finance_fee: fee,
      stated_installment: num(fd.get('fin_stated_installment')),
      agreement_number: str(fd.get('fin_agreement_number')),
      covers_premium: premium,
      allocation_id: alloc.id,
      note: `Written for the ${prop.id ? '' : ''}property added ${from}.`,
    }).select('id').single();
    if (eA) return fail(eA);
    financeIds = [agreement.id];

    // Its own one-policy Schedule of Policies. Every reader — the panel, go-live,
    // rebuild — finds agreements through this table, so without the row the second
    // note would exist and be seen by nothing.
    const { error: eM } = await sb.from('finance_agreement_policies')
      .insert({ finance_terms_id: agreement.id, policy_id: policyId, premium });
    if (eM) {
      await sb.from('policy_finance_terms').delete().eq('id', agreement.id);
      return fail(eM);
    }

    // Its own charge, over its own term, against the property it paid for.
    const scopePolicy: Policy = {
      id: pol.id, policyNumber: pol.policy_number, policyTypeId: pol.policy_type_id,
      effectiveDate: pol.effective_date, expirationDate: pol.expiration_date,
      totalPremium: premium, payType: 'financed',
    };
    const scopeAlloc: Allocation[] = [{
      id: alloc.id, policyId, entityId: prop.entity_id, propertyId, premium,
    }];
    const agreementTerms = {
      downPayment: down, installmentCount: count, firstInstallmentDate: first,
      financeFee: fee, coversPremium: premium, allocationId: alloc.id,
    };
    const feeRows = generateFinanceChargeAccrual(scopePolicy, scopeAlloc, agreementTerms);
    if (feeRows.length) {
      const { data: madeFee, error: eF } = await sb.from('accrual_entries').insert(
        feeRows.map((e: any) => ({
          policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
          property_id: e.propertyId, policy_type_id: e.policyTypeId,
          period_month: e.periodMonth, category: e.category, source: e.source,
          amount: e.amount,
          memo: `Finance charge on the agreement written for the property added ${from}.`,
        }))).select('id');
      if (eF) return fail(eF);
      (made ?? []).push(...(madeFee ?? []));
    }

    // The same builder the rest of the portal uses: the premium portion and the
    // charge beside it, both carrying the agreement they belong to, so the panel
    // reads them as its schedule rather than as payments nothing owns.
    const pays = noteSchedule({
      downPayment: down, installmentCount: count, firstInstallmentDate: first,
      downPaymentDate: str(fd.get('fin_down_payment_date')) ?? from,
      financeFee: fee, coversPremium: premium,
    }, [{ policyId, premium }], policyId, premium);
    const { data: madeCash, error: eC } = await sb.from('cash_events')
      .insert(noteCashRows(policyId, agreement.id, pays, true)).select('id');
    if (eC) return fail(eC);
    cashIds = (madeCash ?? []).map((r: any) => r.id);
  }

  await recordAction(sb, policyId, 'add_property',
    `Property added ${from} for ${money(premium)}`
      + (financeIds.length ? ', financed separately' : ''),
    { accrual_ids: (made ?? []).map((r: any) => r.id),
      allocation_ids: [alloc.id], cash_ids: cashIds }, prior);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  // Revising the existing note is the lender's doing, not the portal's: say what
  // is still outstanding rather than leaving the schedule quietly short.
  const revised = str(fd.get('finance_choice')) === 'existing'
    ? ' Open Terms and enter the restated figures — this policy\'s premium on the '
      + 'note, the down payment, the charge — then save the schedule it offers.'
    : '';
  return { ok: true,
    message: `Added. ${money(premium)} spread over ${months.length} month(s).${revised}` };
}

/**
 * Takes a property off a live policy part-way through its term. The months from
 * the removal date forward are written off; everything already earned stays.
 */
export async function removePropertyMidTerm(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };

  const allocationId = str(fd.get('allocation_id'));
  const until = str(fd.get('ended_date'));
  const returned = num(fd.get('return_premium'));
  if (!allocationId || !until) {
    return { ok: false, error: 'Pick the property and the date it came off.' };
  }

  const { data: alloc } = await sb.from('policy_allocations_seen')
    .select('ended_date, policy_id').eq('id', allocationId).maybeSingle();
  if (!alloc || alloc.policy_id !== policyId) {
    return { ok: false, error: 'That property is not on this policy.' };
  }
  if (alloc.ended_date) return { ok: false, error: `It already came off on ${alloc.ended_date}.` };
  const { count: stillOn } = await sb.from('policy_allocations_seen')
    .select('id', { count: 'exact', head: true })
    .eq('policy_id', policyId).is('ended_date', null);
  if ((stillOn ?? 0) <= 1) {
    return { ok: false, error: 'It is the only property left on the policy — cancel the '
      + 'policy instead.' };
  }

  if (returned !== null && returned < 0) return { ok: false, error: 'A return premium cannot be negative.' };

  const { data: pol, error: eP } = await sb.from('policies_seen').select('*').eq('id', policyId).single();
  if (eP) return fail(eP);
  if (until < pol.effective_date || until > pol.expiration_date) {
    return { ok: false, error: 'The date it came off must fall inside the policy term.' };
  }

  /* Premium only. The line's finance charge and billing fee belong to the note, which
     runs on; writing them off as a premium refund put part of the return premium on
     the finance account. */
  const { data: rows, error } = await sb.from('accrual_entries')
    .select('*').eq('allocation_id', allocationId).eq('source', 'schedule').eq('category', 'premium')
    .order('period_month');
  if (error) return fail(error);
  if (!rows?.length) return { ok: false, error: 'Nothing has been accrued for that property.' };

  const cutMonth = `${until.slice(0, 7)}-01`;
  const scheduledOff = rows.filter((r) => r.period_month > cutMonth)
    .reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0) / 100;
  // With no return premium given, exactly what has not been earned comes off.
  const writeOff = returned ?? scheduledOff;

  /* The same rule as a cancellation, for this one line: the months wholly after it came
     off are written off at their scheduled amounts, and the month it came off absorbs
     the rest of the return premium — so the total written off is the money returned. */
  let result;
  try {
    result = generateCancellation(
      { id: pol.id, policyNumber: pol.policy_number, policyTypeId: pol.policy_type_id,
        effectiveDate: pol.effective_date, expirationDate: pol.expiration_date,
        totalPremium: rows.reduce((s, r) => s + Number(r.amount), 0), payType: pol.pay_type },
      rows.map((r) => ({
        policyId: r.policy_id, allocationId: r.allocation_id, entityId: r.entity_id,
        propertyId: r.property_id, policyTypeId: r.policy_type_id,
        periodMonth: r.period_month, category: r.category, source: r.source, amount: Number(r.amount),
      })) as any,
      until, 'pro_rata', { actualRefund: writeOff });
  } catch (e) { return fail(e); }

  const memo = `Removed from the policy ${until} by endorsement; `
    + `${returned !== null ? `return premium ${money(writeOff)}` : 'unearned premium'} written off.`;
  const offsets = result.writeOffs.map((e: any) => ({
    policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
    property_id: e.propertyId, policy_type_id: e.policyTypeId,
    period_month: e.periodMonth, category: e.category, source: e.source, amount: e.amount, memo,
  })).filter((o: any) => o.amount !== 0);

  let madeIds: string[] = [];
  if (offsets.length) {
    const { data: made, error: e1 } = await sb.from('accrual_entries')
      .insert(offsets).select('id');
    if (e1) return fail(e1);
    madeIds = (made ?? []).map((r: any) => r.id);
  }

  const reason = str(fd.get('reason'));
  const { error: e2 } = await sb.from('policy_allocations')
    .update({ ended_date: until, ...(reason ? { endorsement_note: reason } : {}) })
    .eq('id', allocationId).is('ended_date', null);
  if (e2) {
    // Nothing half-done: the entries just written go back before the failure is reported.
    const left = madeIds.length ? await removeRows(sb, 'accrual_entries', madeIds) : null;
    return { ok: false, error: `${e2.message}${left ? ` — and the write-off could not be taken back: ${left}` : ''}` };
  }

  // The line it ended goes in the manifest, so an undo puts the property back on.
  await recordAction(sb, policyId, 'remove_property',
    `Property removed ${until}, ${money(writeOff)} written off`,
    { accrual_ids: madeIds }, { ended_allocation_id: allocationId });

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true,
    message: offsets.length
      ? `Removed. ${money(writeOff)} written off across ${new Set(offsets.map((o: any) => o.period_month)).size} month(s).`
      : 'Removed. Nothing was left to write off.' };
}

/* ----------------------------------------------------------- property groups */

export async function saveGroup(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const row = {
    name: str(fd.get('name')),
    kind: str(fd.get('kind')) ?? 'portfolio',
    note: str(fd.get('note')),
  };
  if (!row.name) return { ok: false, error: 'A group needs a name.' };

  const { data, error } = id
    ? await sb.from('property_groups').update(row).eq('id', id).select('id').single()
    : await sb.from('property_groups').insert(row).select('id').single();
  if (error) return fail(error);
  revalidatePath('/manage'); revalidatePath('/analytics'); revalidatePath('/policies');
  return { ok: true, message: 'Group saved.', id: data.id } as any;
}

/** Membership is replaced wholesale — simpler to reason about than a diff. */
export async function setGroupMembers(groupId: string, propertyIds: string[]): Promise<Result> {
  const sb = await supabaseServer();
  const { error: e1 } = await sb.from('property_group_members').delete().eq('group_id', groupId);
  if (e1) return fail(e1);
  if (propertyIds.length) {
    const { error: e2 } = await sb.from('property_group_members')
      .insert(propertyIds.map((p) => ({ group_id: groupId, property_id: p })));
    if (e2) return fail(e2);
  }
  revalidatePath('/manage'); revalidatePath('/analytics'); revalidatePath('/policies');
  return { ok: true, message: `${propertyIds.length} propert${propertyIds.length === 1 ? 'y' : 'ies'} in the group.` };
}

/**
 * Regenerates the accrual schedule a policy went live with.
 *
 * Correcting a premium changes what the policy costs, but the months already
 * posted were worked out from the old figure. Rather than guessing which rows
 * to touch, this rebuilds exactly what go-live created — the manifest says
 * which rows those were — and leaves endorsements, write-offs and every other
 * later correction alone. Once a property has been added, the entries stay and
 * only their amounts follow the breakdown (relayPremiumJournals).
 */
export async function rebuildSchedule(policyId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.go_live', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };

  const { data: pol, error } = await sb.from('policies_seen')
    .select('*, policy_allocations:policy_allocations_seen(id, entity_id, property_id, premium, ended_date)')
    .eq('id', policyId).single();
  if (error) return fail(error);
  if (pol.is_draft) return { ok: false, error: 'A draft has no schedule to rebuild.' };

  const { data: goLiveAction } = await sb.from('policy_actions_seen')
    .select('id, accrual_ids').eq('policy_id', policyId).eq('kind', 'go_live')
    .is('undone_at', null).order('performed_at', { ascending: false }).limit(1).maybeSingle();

  /* Without the manifest there is no knowing which rows go-live made, and the
     new schedule would simply be added to the old one. */
  if (!goLiveAction?.accrual_ids?.length) {
    return { ok: false, error: 'This policy has no record of the entries it went live with, so its '
      + 'schedule cannot be rebuilt safely. Nothing was changed.' };
  }

  /* Anything done since go-live wrote its own entries from the figures of the day, and the premium on
     the policy now includes them, so rebuilding from it would count them twice. An endorsement, a
     property taken off or a cancellation is undone first, newest first, and done again after. A property
     added since is not: its entries are its own, so each property is re-laid on its share as it stands. */
  const { data: later, error: eL } = await sb.from('policy_actions_seen')
    .select('kind, summary').eq('policy_id', policyId).is('undone_at', null)
    .in('kind', ['add_property', 'remove_property', 'endorse_premium', 'cancel', 'rewrite', 'return_premium']);
  if (eL) return fail(eL);
  const blocking = (later ?? []).filter((a: any) => a.kind !== 'add_property');
  if (blocking.length) {
    return { ok: false, error: `This policy has ${blocking.length} later change${blocking.length === 1 ? '' : 's'} `
      + `on record (${blocking.slice(0, 3).map((a: any) => a.summary).join('; ')}${blocking.length > 3 ? '; …' : ''}). `
      + 'Rebuilding now would count them twice. Undo them from the history, rebuild, then enter them again. '
      + 'Nothing was changed.' };
  }

  const allocations: Allocation[] = (pol.policy_allocations ?? [])
    .filter((a: any) => !a.ended_date)
    .map((a: any) => ({
      id: a.id, policyId, entityId: a.entity_id, propertyId: a.property_id,
      premium: Number(a.premium ?? 0),
    }));

  const policy: Policy = {
    id: pol.id, policyNumber: pol.policy_number, policyTypeId: pol.policy_type_id,
    effectiveDate: pol.effective_date, expirationDate: pol.expiration_date,
    totalPremium: Number(pol.total_premium), payType: pol.pay_type,
  };

  if (!allocationsTie(policy, allocations)) {
    return { ok: false,
      error: 'The property breakdown does not add up to the premium — fix that first.' };
  }

  if (later?.length) {
    const problem = await relayPremiumJournals(sb, policyId);
    if (problem) return { ok: false, error: problem };
    revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/analytics');
    return { ok: true, message: `Schedule rebuilt: each property’s entries now follow its share of ${money(pol.total_premium)}. `
      + 'Finance charges and fees were left as they are.' };
  }

  // Through the same loader go-live uses: a note shared with other policies
  // charges this one its share, not the whole note — and billing fees are rebuilt
  // along with the finance charge, since go-live made both.
  const loaded = await loadNotes(sb, policyId, allocations.map((a) => a.id));
  if ('error' in loaded) return { ok: false, error: loaded.error };

  const premiumRows = generatePremiumAccrual(policy, allocations);
  if (!scheduleTies(policy, premiumRows)) {
    return { ok: false, error: 'The regenerated schedule does not tie to the premium.' };
  }
  const feeRows = await chargeAccrualRows(sb, pol, policy, allocations, loaded.notes);

  // Out with exactly what go-live made, in with the same thing recalculated.
  const left = await removeRows(sb, 'accrual_entries', goLiveAction.accrual_ids);
  if (left) return { ok: false, error: left };

  const { data: made, error: e2 } = await sb.from('accrual_entries').insert(
    [...premiumRows, ...feeRows].map((e: any) => ({
      policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
      property_id: e.propertyId, policy_type_id: e.policyTypeId,
      period_month: e.periodMonth, category: e.category, source: e.source,
      amount: e.amount,
    }))).select('id');
  if (e2) return fail(e2);

  const { error: eM } = await sb.from('policy_actions')
    .update({ accrual_ids: (made ?? []).map((r: any) => r.id) })
    .eq('id', goLiveAction.id);
  if (eM) {
    return { ok: false, error: `The schedule was rebuilt, but the record of which entries it made could not `
      + `be saved (${eM.message}). Do not rebuild again; tell an admin.` };
  }

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/analytics');
  return { ok: true,
    message: `Schedule rebuilt — ${(made ?? []).length} entries at the current premium. `
      + 'Endorsements and write-offs were left as they are.' };
}

/* ------------------------------------------------------------------- undo */

const PRIOR_FIELDS = [
  'status', 'is_draft', 'total_premium', 'cancellation_date', 'cancellation_basis',
  'expected_refund', 'actual_refund_amount', 'refund_received_date',
] as const;

/** Snapshot of the fields an action is about to change. */
function priorOf(pol: any) {
  const out: Record<string, any> = {};
  for (const f of PRIOR_FIELDS) out[f] = pol[f] ?? null;
  return out;
}

/** Writes the manifest that makes an action reversible. */
async function recordAction(
  sb: any, policyId: string, kind: string, summary: string,
  made: { accrual_ids?: string[]; cash_ids?: string[]; allocation_ids?: string[] },
  prior: Record<string, any> | null,
) {
  await sb.from('policy_actions').insert({
    policy_id: policyId, kind, summary, prior,
    accrual_ids: made.accrual_ids ?? [],
    cash_ids: made.cash_ids ?? [],
    allocation_ids: made.allocation_ids ?? [],
  });
}

/**
 * A rewrite taken back: the policy no longer continues as the one it was rewritten to. Only the links a
 * rewrite made (they carry its day; one a person linked by hand does not). One that stood in for a property
 * move goes back to being that.
 */
async function unlinkRewrite(sb: any, policyId: string): Promise<string | null> {
  const made = () => sb.from('policy_links').select('successor_id, note')
    .eq('predecessor_id', policyId).eq('kind', 'rewrite').not('effective_date', 'is', null);
  const { data: links, error } = await made();
  if (error) return error.message;
  for (const l of (links ?? []) as any[]) {
    const q = String(l.note ?? '').endsWith(' moved onto this policy')
      ? sb.from('policy_links').update({ kind: 'property_move' }) : sb.from('policy_links').delete();
    const { error: e } = await q.eq('predecessor_id', policyId).eq('successor_id', l.successor_id);
    if (e) return e.message;
    revalidatePath(`/policies/${l.successor_id}`);
  }
  // A change refused by row level security returns no error: look again.
  const { data: still } = await made();
  return still?.length ? 'The link to the policy it was rewritten to could not be taken off.' : null;
}

/**
 * Reverses one recorded action: deletes exactly the rows it created and puts
 * back exactly the fields it changed. Anything done afterwards stays.
 */
export async function undoAction(actionId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.undo', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };

  const { data: act, error } = await sb.from('policy_actions_seen')
    .select('*').eq('id', actionId).single();
  if (error) return fail(error);
  if (act.undone_at) return { ok: false, error: 'That action has already been undone.' };
  /* Undoing one that changed money (a premium, accruals, payments) puts money back, which needs
     Money and accruals: without it the action's figures aren't even visible (security review H2). */
  if (act.kind === 'endorse_premium' || act.accrual_ids?.length || act.cash_ids?.length) {
    const money = await refusal(sb, 'insurance.policies.money', 'edit');
    if (money) return { ok: false, error: money };
  }

  /* Newest first. An action puts back the policy as it stood before it, so undoing
     an older one over a newer one would wipe out what the newer one set — a
     cancellation's status, say — while leaving the newer one's entries in place. */
  const { data: newer, error: eN } = await sb.from('policy_actions_seen').select('summary')
    .eq('policy_id', act.policy_id).is('undone_at', null).gt('performed_at', act.performed_at)
    .in('kind', ['add_property', 'remove_property', 'endorse_premium', 'cancel', 'rewrite', 'return_premium'])
    .order('performed_at', { ascending: false }).limit(1);
  if (eN) return fail(eN);
  if (newer?.length) {
    return { ok: false, error: `Undo the later change first: “${newer[0].summary}”. Nothing was changed.` };
  }

  if (act.accrual_ids?.length) {
    const left = await removeRows(sb, 'accrual_entries', act.accrual_ids);
    if (left) return { ok: false, error: left };
  }
  if (act.cash_ids?.length) {
    const left = await removeRows(sb, 'cash_events', act.cash_ids);
    if (left) return { ok: false, error: left };
  }
  if (act.allocation_ids?.length) {
    const { error: e } = await sb.from('policy_allocations').delete().in('id', act.allocation_ids);
    if (e) return fail(e);
  }
  if (act.prior?.ended_allocation_id) {
    // A property taken off mid-term: back on the policy, as it was.
    const { error: e } = await sb.from('policy_allocations')
      .update({ ended_date: null }).eq('id', act.prior.ended_allocation_id);
    if (e) return fail(e);
  } else if (act.prior && act.kind !== 'return_premium') {
    // (A return premium's prior names the properties it settled, not fields of the policy.)
    const { error: e } = await sb.from('policies')
      .update({ ...act.prior, updated_at: new Date().toISOString() }).eq('id', act.policy_id);
    if (e) return fail(e);
  }

  if (act.kind === 'rewrite') {
    const left = await unlinkRewrite(sb, act.policy_id);
    if (left) return { ok: false, error: left };
  }

  const { error: e2 } = await sb.from('policy_actions')
    .update({ undone_at: new Date().toISOString() }).eq('id', actionId);
  if (e2) return fail(e2);

  revalidatePath(`/policies/${act.policy_id}`); revalidatePath('/insurance'); revalidatePath('/analytics');
  return { ok: true, message: `Undone: ${act.summary}` };
}

/**
 * Reopens a cancelled policy even when no manifest exists — the case for
 * anything cancelled before actions were recorded. Removes every write-off and
 * cancellation adjustment on the policy and clears the cancellation fields.
 */
export async function reopenPolicy(policyId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.undo', 'allow']]);
  if (refusedRole) return { ok: false, error: refusedRole };

  const { data: pol, error } = await sb.from('policies_seen')
    .select('*').eq('id', policyId).single();
  if (error) return fail(error);
  if (pol.status !== 'cancelled' && pol.status !== 'rewritten') {
    return { ok: false, error: 'That policy is neither cancelled nor rewritten.' };
  }

  const { data: all, error: e1 } = await sb.from('accrual_entries')
    .select('id, amount').eq('policy_id', policyId)
    .in('source', ['refund_writeoff', 'cancellation_adjustment']);
  if (e1) return fail(e1);

  /* A property taken off mid-term wrote off its own months, trued up to what came back,
     and that still stands when the cancellation is taken back: its entries are left alone. */
  const off = await removalsOf(sb, policyId);
  if (off.ok === false) return off;
  const offsets = (all ?? []).filter((o: any) => !off.removals.entryIds.has(o.id));

  if (offsets.length) {
    const left = await removeRows(sb, 'accrual_entries', offsets.map((o: any) => o.id));
    if (left) return { ok: false, error: left };
  }

  // Today in New York, not on the server's clock: after 7 PM the two differ.
  const stillRunning = pol.expiration_date >= todayNY();
  const { error: e2 } = await sb.from('policies').update({
    status: stillRunning ? 'active' : 'expired',
    cancellation_date: null,
    cancellation_basis: null,
    expected_refund: null,
    actual_refund_amount: null,
    refund_received_date: null,
    updated_at: new Date().toISOString(),
  }).eq('id', policyId);
  if (e2) return fail(e2);

  if (pol.status === 'rewritten') {
    const left = await unlinkRewrite(sb, policyId);
    if (left) return { ok: false, error: left };
  }

  await sb.from('policy_actions')
    .update({ undone_at: new Date().toISOString() })
    .eq('policy_id', policyId).in('kind', ['cancel', 'rewrite']).is('undone_at', null);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/analytics');
  return { ok: true,
    message: `Reopened. ${offsets?.length ?? 0} write-off entr${offsets?.length === 1 ? 'y' : 'ies'} removed.` };
}

/* ------------------------------------------------------- reassign a property */

/**
 * Corrects which property (and therefore which entity) an allocation sits on.
 *
 * This is not an endorsement — coverage did not change, the record was simply
 * pointed at the wrong property. So the accrual entries move with it rather
 * than being written off and re-created: the money always belonged to the new
 * property, and the journal should say so for every month already posted.
 */
export async function reassignAllocation(
  policyId: string, allocationId: string, propertyId: string
): Promise<Result> {
  const sb = await supabaseServer();

  // The property's own record (its owning entity), not the property list: the foundation carries no owner.
  const { data: prop, error } = await sb.from('properties')
    .select('id, name, entity_id').eq('id', propertyId).single();
  if (error) return fail(error);
  if (!prop.entity_id) {
    return { ok: false, error: `${prop.name} has no owning entity yet — set one on Insurance › Setup first.` };
  }

  const { data: before } = await sb.from('policy_allocations_seen')
    .select('property_id, properties(name)').eq('id', allocationId).single();

  const { error: e1 } = await sb.from('policy_allocations')
    .update({ property_id: propertyId, entity_id: prop.entity_id })
    .eq('id', allocationId);
  if (e1) return fail(e1);

  // Move the posted accruals too, so history reads correctly for both
  // properties rather than leaving the old one carrying expense it never had.
  const { error: e2 } = await sb.from('accrual_entries')
    .update({ property_id: propertyId, entity_id: prop.entity_id })
    .eq('allocation_id', allocationId);
  if (e2) return fail(e2);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/analytics'); revalidatePath('/insurance');
  return { ok: true,
    message: `Moved from ${(before as any)?.properties?.name ?? 'unassigned'} to ${prop.name}.` };
}

/* -------------------------------------------------------------------- users */

/*
 * What a person can see and do is set on People & permissions (lib/permission-actions.ts).
 * The old role and module switch are kept on the profile for reference only and grant
 * nothing, so there is no longer an action here to change them.
 */

export async function setUserActive(userId: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['admin.people', 'edit'], ['admin.deactivate', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { data: me } = await sb.auth.getUser();
  if (me?.user?.id === userId) {
    return { ok: false, error: 'You cannot deactivate your own account.' };
  }
  const { error } = await sb.from('profiles').update({ active }).eq('id', userId);
  if (error) return fail(error);
  revalidatePath('/users');
  return { ok: true,
    message: active ? 'Access restored.' : 'Access removed — they can no longer sign in.' };
}

export async function renameUser(userId: string, fullName: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'admin.people', 'edit');
  if (refused) return { ok: false, error: refused };
  if (!fullName.trim()) return { ok: false, error: 'A name is required.' };
  const { error } = await sb.from('profiles').update({ full_name: fullName.trim() })
    .eq('id', userId);
  if (error) return fail(error);
  revalidatePath('/users');
  return { ok: true, message: 'Name updated.' };
}

/* ------------------------------------------------------------------ invites */

/** The portal's own address, for any link that goes out in an email. Never taken from the caller. */
async function portalOrigin() {
  const { portalUrl } = await import('@/lib/payroll-notify');
  return portalUrl();
}

function inviteToken() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Issues an invitation. Nothing is emailed from here — the admin copies the
 * link and sends it however they normally would, which avoids depending on a
 * mail service and means the link never sits in an inbox we do not control.
 */
/** Writing invitations: the database asks Edit on People › Invitations as well as Invite people. */
const INVITE_WRITE: Array<[string, 'view' | 'edit' | 'allow']> = [['admin.people.invitations', 'edit'], ['admin.invite', 'allow']];

export async function inviteUser(fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  /* Writing an invitation needs Edit on People › Invitations as well as Invite people: the database's
     own rule (security review C1). Asked here so the person is told, instead of a write that does nothing. */
  const refused = await refusalAll(sb, INVITE_WRITE);
  if (refused) return { ok: false, error: refused };
  const email = str(fd.get('email'))?.toLowerCase();
  const fullName = str(fd.get('full_name'));
  if (!email) return { ok: false, field: 'email', error: 'Enter their email address.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, field: 'email', error: 'That doesn’t look like an email address. Check it and try again.' };

  const { data: existing } = await sb.from('profiles')
    .select('id, full_name').ilike('email', email).maybeSingle();
  if (existing) {
    return { ok: false, field: 'email', error: `${existing.full_name} already has an account with that email. Change their access on Permissions instead.` };
  }

  /* Replace any earlier open invitation to the same address. An update the database refuses (row level
     security, or the guards on a planned invitation) changes nothing and says nothing, so count what was
     withdrawn against what was open, and stop rather than leave the earlier link working
     (security review N1, Nov 2026). The address is matched exactly: % and _ are not wildcards. */
  const { exactIlike } = await import('@/lib/like');
  const { data: earlier } = await sb.from('signup_invites').select('id')
    .ilike('email', exactIlike(email)).is('claimed_at', null).is('revoked_at', null);
  if (earlier?.length) {
    const { data: withdrawn, error: wErr } = await sb.from('signup_invites')
      .update({ revoked_at: new Date().toISOString() })
      .in('id', earlier.map((r: any) => r.id)).is('revoked_at', null).select('id');
    if (wErr) return fail(wErr);
    if ((withdrawn?.length ?? 0) < earlier.length) {
      return { ok: false, field: 'email', error: `An earlier invitation to ${email} is still open, and it could not be withdrawn. Withdraw it on People first, or ask someone who manages permissions.` };
    }
  }

  const { data: me } = await sb.auth.getUser();
  const token = inviteToken();

  /* Their access, planned now and applied when they accept (ADM-10, owner Nov 2026): a role, their
     own page and part settings, a property limit and the time-card reviewer switch, as Permissions
     saves them. Only someone who manages permissions can plan it (the database refuses anyone else
     too). Without a plan the person arrives with no access, until someone sets it on Permissions:
     the old role and module ticks decide nothing any more. */
  const rawAccess = str(fd.get('access'));
  let plan: { perm_template: string; perm_changes: Record<string, string>; perm_scope: any[]; time_card_reviewer: boolean; modules: string[] } | null = null;
  if (rawAccess) {
    let a: any;
    try { a = JSON.parse(rawAccess); } catch { return { ok: false, error: 'Their access was not understood. Reload and try again.' }; }
    const { data: manages } = await sb.rpc('can_manage_permissions');
    if (!manages) return { ok: false, error: 'Only someone who manages permissions can set what they will have. Invite them, and ask someone who does to set it.' };
    const { draftProblem, modulesFor } = await import('@/lib/permissions/draft-check');
    const problem = await draftProblem(sb, String(a?.template ?? ''), a?.changes ?? {}, a?.scope ?? []);
    if (problem) return { ok: false, field: 'access', error: problem };
    const reviewer = a?.reviewer === true;
    plan = { perm_template: String(a.template), perm_changes: a.changes ?? {}, perm_scope: a.scope ?? [],
      time_card_reviewer: reviewer, modules: await modulesFor(sb, String(a.template), a.changes ?? {}, reviewer) };
  }

  const { data: created, error } = await sb.from('signup_invites').insert({
    email, token, full_name: fullName,
    note: str(fd.get('note')),
    ...(plan ?? { modules: [] }),
    invited_by: me?.user?.id ?? null,
  }).select('id').single();
  if (error) return fail(error);

  revalidatePath('/users');
  return { ok: true, message: `Invitation created for ${email}.`,
    token, id: created.id } as any;
}

export async function revokeInvite(inviteId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, INVITE_WRITE);
  if (refused) return { ok: false, error: refused };
  /* A withdrawal the database refuses returns no error: check the row changed before saying the link
     is dead. Until then the link still gives what the invitation planned (security review N1). */
  const { data: took, error } = await sb.from('signup_invites')
    .update({ revoked_at: new Date().toISOString() }).eq('id', inviteId).is('revoked_at', null).select('id');
  if (error) return fail(error);
  if (!took?.length) {
    const { data: inv, error: readErr } = await sb.from('signup_invites').select('email, claimed_at, revoked_at').eq('id', inviteId).maybeSingle();
    revalidatePath('/users');
    if (readErr) return fail(readErr);
    if (!inv) return { ok: false, error: 'That invitation is gone. Refresh the page.' };
    if (inv.revoked_at) return { ok: true, message: `The invitation to ${inv.email} was already withdrawn; its link doesn't work.` };
    if (inv.claimed_at) return { ok: false, error: `${inv.email} has already joined, so there is no invitation to withdraw. Change their access on Permissions, or switch them off on People.` };
    return { ok: false, error: `The invitation to ${inv.email} was not withdrawn, so its link still works. Ask someone who manages permissions to withdraw it.` };
  }
  revalidatePath('/users');
  return { ok: true, message: 'Invitation withdrawn — that link no longer works.' };
}

/**
 * An open invitation, with its join link's token, for someone who may hand the link out.
 *
 * The token alone creates the account, and the account gets what the invitation gives. So it
 * is never sent with the People list, and the signed-in session can't read it (the database
 * refuses the column). An invitation with planned access is handed out only by someone who
 * manages permissions, or by the person who planned it (security review C3, Nov 2026).
 */
async function inviteToHandOut(sb: any, inviteId: string) {
  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const admin = supabaseAdmin();
  if (!admin) return 'Account setup is not configured. Ask an administrator.';
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return 'Not signed in.';
  /* Two columns point at profiles (invited_by, and access_set_by since Nov 24), so the inviter's name
     names its link: an embed of profiles without it is ambiguous, the read fails, and every open invitation was
     reported as "gone" when someone tried to email or copy its link (Reid, Nov 25 2026). A failed read
     says so; only a read that worked and found nothing means the invitation is gone. */
  const { data: inv, error } = await admin.from('signup_invites')
    .select('id, email, token, full_name, invited_by, modules, access_set_by, claimed_at, revoked_at, expires_at, inviter:profiles!signup_invites_invited_by_fkey(full_name)')
    .eq('id', inviteId).maybeSingle();
  if (error) return `The invitation could not be read (${error.message}). Nothing was sent; try again, and tell an administrator if it keeps happening.`;
  if (!inv) return 'That invitation is gone. Refresh the page.';
  if (inv.claimed_at) return `${inv.email} has already joined.`;
  if (inv.revoked_at || new Date(inv.expires_at) < new Date()) return 'That invitation no longer works. Invite them again.';
  // Without a plan an invitation gives no access at all (pages and parts, owner Nov 2026).
  const givesMore = Boolean(inv.access_set_by);
  if (givesMore) {
    const { data: manages } = await sb.rpc('can_manage_permissions');
    const theirs = (inv.access_set_by ?? inv.invited_by) === user.id;
    if (!manages && !theirs) {
      return 'This invitation gives more than read-only access, so only someone who manages permissions, or whoever set it up, can hand out its link.';
    }
  }
  return inv as any;
}

/** The join link of one open invitation, asked for when it is wanted (see inviteToHandOut). */
export async function inviteLink(inviteId: string): Promise<Result & { url?: string }> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['admin.people', 'view'], ['admin.invite', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const inv = await inviteToHandOut(sb, inviteId);
  if (typeof inv === 'string') return { ok: false, error: inv };
  return { ok: true, url: `${await portalOrigin()}/join/${inv.token}` };
}

/* --------------------------------------------------------------- our email */

/**
 * Emails an invitation from Nova's own address.
 *
 * The link is the same one the dialog shows — this just saves the copy-and-paste
 * step. Supabase is not involved in the delivery at all.
 */
export async function emailInvite(inviteId: string, origin: string): Promise<Result> {
  const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
  if (!mailerConfigured) {
    return { ok: false,
      error: 'Email is not set up yet. Copy the link and send it yourself for now.' };
  }

  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['admin.people', 'view'], ['admin.invite', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const inv = await inviteToHandOut(sb, inviteId);
  if (typeof inv === 'string') return { ok: false, error: inv };

  // The link's host is the portal's own, never the caller's: see portalUrl().
  const url = `${await portalOrigin()}/join/${inv.token}`;
  // Someone let into payroll only (a time-card reviewer, or a payroll-only account) hears about payroll.
  const mods: string[] = Array.isArray((inv as any).modules) ? (inv as any).modules : [];
  const payrollOnly = mods.length > 0 && mods.every((m) => m === 'payroll');
  const { subject, html } = emails.invite(
    inv.full_name, url, (inv as any).inviter?.full_name ?? null, payrollOnly);

  try {
    await sendMail(inv.email, subject, html);
  } catch (e: any) {
    return { ok: false, error: `Could not send: ${e.message}` };
  }
  return { ok: true, message: `Invitation emailed to ${inv.email}.` };
}

/**
 * Sends a password reset from Nova's own address.
 *
 * Supabase generates the recovery link but does not deliver it, so this works
 * for any address rather than only Supabase organisation members, and is not
 * subject to their hourly cap.
 *
 * The reply is deliberately the same whether or not the account exists — no
 * confirming who has one to whoever is asking.
 */
export async function emailPasswordReset(email: string, origin: string): Promise<Result> {
  const generic = { ok: true as const,
    message: 'If that address has an account, a reset link is on its way.' };

  const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const admin = supabaseAdmin();

  if (!mailerConfigured || !admin) {
    return { ok: false, error: 'Email is not configured. Ask an administrator.' };
  }

  /* The host in the emailed link is the portal's own. It used to be whatever the
     caller sent, which let anyone have Nova's mailbox send a real reset email
     pointing at their own site. */
  origin = await portalOrigin();
  email = String(email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return generic;

  // ilike reads % and _ as wildcards; an address is matched as written.
  const exact = email.replace(/[\\%_]/g, '\\$&');
  const { data: profile } = await admin.from('profiles')
    .select('full_name, active').ilike('email', exact).maybeSingle();
  if (!profile || !profile.active) return generic;

  // Three links in a quarter of an hour is plenty; more is someone filling an inbox.
  // (A link lasts an hour, so one made in the last 15 minutes still has over 45 to run.)
  const { count: recent } = await admin.from('password_reset_links')
    .select('token', { count: 'exact', head: true }).ilike('email', exact)
    .gt('expires_at', new Date(Date.now() + 45 * 60_000).toISOString());
  if ((recent ?? 0) >= 3) return generic;

  const { data, error } = await admin.auth.admin.generateLink({
    type: 'recovery',
    email,
    options: { redirectTo: `${origin}/auth/complete?next=/reset` },
  });
  if (error || !data?.properties?.action_link) return generic;

  // Park the real link behind a token on our own domain. Anything that merely
  // fetches the emailed URL — a scanner, a preview generator — lands on a page
  // with a button and consumes nothing.
  const token = inviteToken();
  const { error: storeErr } = await admin.from('password_reset_links').insert({
    token, email, action_link: data.properties.action_link,
  });
  if (storeErr) return generic;

  const { subject, html } = emails.reset(profile.full_name, `${origin}/reset/${token}`);
  try {
    await sendMail(email, subject, html);
  } catch {
    return generic;
  }
  return generic;
}

/** Whether email can be sent yet — the UI offers different things either way. */
export async function emailStatus(): Promise<{ smtp: boolean; admin: boolean }> {
  const { mailerConfigured } = await import('@/lib/mailer');
  const { adminConfigured } = await import('@/lib/supabase/admin');
  return { smtp: mailerConfigured, admin: adminConfigured() };
}

/**
 * Creates an invited person's account server-side.
 *
 * The browser signUp call asked Supabase to send a confirmation email — an
 * unbranded message verifying an address we already vouched for when the
 * invitation was issued to it. Creating the user with the service role and
 * email_confirm set means no confirmation is ever sent, and there is no PKCE
 * flow to go wrong.
 *
 * The invitation is still enforced: the database trigger on auth.users refuses
 * any address without an open invite, whoever creates it.
 */
export async function createInvitedUser(
  token: string, password: string, fullName: string
): Promise<Result> {
  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const admin = supabaseAdmin();
  if (!admin) {
    return { ok: false, error: 'Account setup is not configured. Ask an administrator.' };
  }

  const { data: inv } = await admin.from('signup_invites')
    .select('email, claimed_at, revoked_at, expires_at')
    .eq('token', token).maybeSingle();

  if (!inv || inv.claimed_at || inv.revoked_at || new Date(inv.expires_at) < new Date()) {
    return { ok: false, error: 'This invitation is no longer valid. Ask for a new link.' };
  }

  const { error } = await admin.auth.admin.createUser({
    email: inv.email,
    password,
    email_confirm: true,          // the invitation already proved the address
    user_metadata: { full_name: fullName },
  });
  if (error) return fail(error);

  return { ok: true, message: 'Account created.' };
}

/* ----------------------------------------------------------- your own account */

export async function updateOwnName(fullName: string): Promise<Result> {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, error: 'Not signed in.' };
  if (!fullName.trim()) return { ok: false, error: 'A name is required.' };

  const { error } = await sb.from('profiles')
    .update({ full_name: fullName.trim() }).eq('id', user.id);
  if (error) return fail(error);
  revalidatePath('/account');
  return { ok: true, message: 'Name updated.' };
}

/**
 * Changes your own password.
 *
 * The current password is verified here by signing in with it on a throwaway
 * client — which both proves it and means the change does not depend on
 * Supabase's reauthentication nonce flow. The update itself goes through the
 * admin client, so the "require current password" and "recently signed in"
 * settings cannot leave someone unable to change their own password.
 */
export async function changeOwnPassword(
  currentPassword: string, newPassword: string
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user?.email) return { ok: false, error: 'Not signed in.' };
  if (newPassword.length < 8) return { ok: false, field: 'new', error: 'Use at least 8 characters.' };
  if (currentPassword === newPassword) {
    return { ok: false, field: 'new', error: 'That is the password you already have. Choose a different one.' };
  }

  const { createClient } = await import('@supabase/supabase-js');
  const check = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  const { error: wrong } = await check.auth.signInWithPassword({
    email: user.email, password: currentPassword,
  });
  if (wrong) return { ok: false, field: 'current', error: 'That is not your current password. Check it and try again.' };

  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'Password changes are not configured.' };

  const { error } = await admin.auth.admin.updateUserById(user.id, { password: newPassword });
  if (error) return fail(error);
  return { ok: true, message: 'Password changed.' };
}

/* ------------------------------------------------- properties on a draft */

/**
 * Adds a property to a draft. No accruals exist yet, so this is just another
 * line on the breakdown — not the mid-term endorsement, which spreads an
 * additional premium over the remaining months.
 */
export async function addPropertyToDraft(
  policyId: string, propertyId: string
): Promise<Result> {
  const sb = await supabaseServer();

  const { data: pol, error } = await sb.from('policies_seen')
    .select('id, is_draft').eq('id', policyId).single();
  if (error) return fail(error);
  if (!pol.is_draft) {
    return { ok: false, error: 'This policy is live — use “Add a property mid-term”.' };
  }

  // The property's own record (its owning entity), not the property list: the foundation carries no owner.
  const { data: prop } = await sb.from('properties')
    .select('id, name, entity_id').eq('id', propertyId).single();
  if (!prop?.entity_id) {
    return { ok: false, error: 'That property has no owning entity yet — set one on Insurance › Setup.' };
  }

  const { error: e1 } = await sb.from('policy_allocations').insert({
    policy_id: policyId, entity_id: prop.entity_id, property_id: propertyId, premium: null,
  });
  if (e1) return fail(e1);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/policies');
  return { ok: true, message: `${prop.name} added. Enter its share of the premium.` };
}

/** Removes a property line from a draft. */
export async function removePropertyFromDraft(
  policyId: string, allocationId: string
): Promise<Result> {
  const sb = await supabaseServer();

  const { data: pol, error } = await sb.from('policies_seen')
    .select('id, is_draft').eq('id', policyId).single();
  if (error) return fail(error);
  if (!pol.is_draft) {
    return { ok: false, error: 'This policy is live — use “Remove a property mid-term”.' };
  }

  const { count } = await sb.from('policy_allocations_seen')
    .select('id', { count: 'exact', head: true }).eq('policy_id', policyId);
  if ((count ?? 0) <= 1) {
    return { ok: false, error: 'A policy needs at least one property.' };
  }

  const { error: e1 } = await sb.from('policy_allocations').delete().eq('id', allocationId);
  if (e1) return fail(e1);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/policies');
  return { ok: true, message: 'Property removed from the policy.' };
}

/* ------------------------------------------------------ deleting list rows */

/**
 * What would break if this row went. Deleting is offered only when the answer
 * is nothing — a carrier still named on a 2024 policy has to stay, or the
 * history stops making sense.
 */
const REF_CHECKS: Record<string, { table: string; column: string; label: string }[]> = {
  carriers: [{ table: 'policies', column: 'carrier_id', label: 'policy' }],
  brokerages: [
    { table: 'policies', column: 'brokerage_id', label: 'policy' },
    { table: 'broker_contacts', column: 'brokerage_id', label: 'contact' },
  ],
  broker_contacts: [{ table: 'policies', column: 'broker_contact_id', label: 'policy' }],
  policy_types: [{ table: 'policies', column: 'policy_type_id', label: 'policy' }],
  finance_companies: [
    { table: 'policy_finance_terms', column: 'finance_company_id', label: 'finance term' },
  ],
  entities: [
    { table: 'properties', column: 'entity_id', label: 'property' },
    { table: 'policy_allocations', column: 'entity_id', label: 'policy line' },
  ],
  properties: [
    { table: 'policy_allocations', column: 'property_id', label: 'policy line' },
    { table: 'accrual_entries', column: 'property_id', label: 'accrual entry' },
    { table: 'buildings', column: 'property_id', label: 'building' },
    { table: 'properties', column: 'parent_property_id', label: 'property rolling up to it' },
  ],
  gl_accounts: [],
  property_groups: [],
};

export async function deleteRef(table: string, id: string): Promise<Result> {
  const sb = await supabaseServer();
  const checks = REF_CHECKS[table];
  if (!checks) return { ok: false, error: 'That list does not support deleting.' };

  const blocking: string[] = [];
  for (const c of checks) {
    const { count } = await sb.from(c.table)
      .select('*', { count: 'exact', head: true }).eq(c.column, id);
    if (count) blocking.push(`${count} ${c.label}${count === 1 ? '' : 's'}`);
  }
  if (blocking.length) {
    return { ok: false,
      error: `Still in use by ${blocking.join(' and ')}. Hide it instead — that removes it `
           + 'from the pickers while leaving the records that use it intact.' };
  }

  if (table === 'property_groups') {
    await sb.from('property_group_members').delete().eq('group_id', id);
  }

  const { error } = await sb.from(table).delete().eq('id', id);
  if (error) return fail(error);

  revalidatePath('/manage'); revalidatePath('/analytics'); revalidatePath('/policies');
  return { ok: true, message: 'Deleted.' };
}

/* --------------------------------------------------------------- renewals */

export async function saveRenewalSettings(fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // Asked first: the database refuses this update without an error, which used to
  // come back here as "saved" when nothing had changed.
  const refused = await refusalAll(sb, [['insurance.lists', 'view'], ['insurance.renewal_settings', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const recipients = String(fd.get('recipients') ?? '')
    .split(/[,\n;]/).map((s) => s.trim()).filter((s) => s.includes('@'));
  if (!recipients.length) return { ok: false, error: 'At least one recipient is needed.' };

  // Bands come back as parallel arrays; the last one is open-ended.
  const uppers = fd.getAll('band_upto').map((v) => String(v).trim());
  const pcts = fd.getAll('band_pct').map((v) => String(v).trim());
  const bands = uppers.map((u, i) => ({
    upTo: u === '' ? null : Number(u.replace(/[$,\s]/g, '')),
    pct: Number(pcts[i] ?? 0),
  })).filter((b) => !Number.isNaN(b.pct) && b.pct > 0
    && (b.upTo === null || !Number.isNaN(b.upTo)));

  if (!bands.length) return { ok: false, error: 'At least one hurdle band is needed.' };
  if (!bands.some((b) => b.upTo === null)) {
    return { ok: false,
      error: 'The last band must be open-ended — leave its upper bound blank.' };
  }

  const { data: saved, error } = await sb.from('renewal_settings').update({
    recipients,
    days_before_start:  Number(fd.get('days_before_start')) || 40,
    days_incumbent_due: Number(fd.get('days_incumbent_due')) || 21,
    days_others_due:    Number(fd.get('days_others_due')) || 7,
    business_days_only: fd.get('business_days_only') === 'on',
    reminders_active:   fd.get('reminders_active') === 'on',
    notice_nudges_active: fd.get('notice_nudges_active') === 'on',
    hurdle_bands:       bands,
    updated_at:         new Date().toISOString(),
  }).eq('id', true).select('id');
  if (error) return fail(error);
  if (!saved?.length) return { ok: false, error: 'The settings were not saved. Nothing was changed.' };
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Renewal settings saved.' };
}

/** Sends one reminder now, regardless of date, so the wiring can be checked. */
export async function testRenewalReminder(
  policyId: string, kind: string, origin: string
): Promise<Result> {
  /* These run with the service-role client (the scheduled job's own path), which
     bypasses the database rules, so the check has to be made here. A test sends a
     real email. */
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.renewals', 'view'], ['insurance.send_test_reminder', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { runRenewalReminders } = await import('@/lib/renewal-run');
  const r = await runRenewalReminders({ forcePolicyId: policyId, forceKind: kind, origin: await portalOrigin() });
  if (!r.ok) return { ok: false, error: r.error ?? 'Could not send.' };
  if (!r.sent) {
    return { ok: false,
      error: r.skipped[0] ?? 'Nothing was sent — check that email is configured.' };
  }
  return { ok: true, message: 'Test reminder sent.' };
}

/** What today's scheduled run would do, without sending anything. */
export async function previewRenewalRun(origin: string): Promise<Result> {
  /* These run with the service-role client (the scheduled job's own path), which
     bypasses the database rules, so the check has to be made here. A test sends a
     real email. */
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.renewals', 'view'], ['insurance.send_test_reminder', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { runRenewalReminders } = await import('@/lib/renewal-run');
  const r = await runRenewalReminders({ dryRun: true, origin: await portalOrigin() });
  if (!r.ok) return { ok: false, error: r.error ?? 'Could not run.' };
  return { ok: true,
    message: r.due.length
      ? `${r.due.length} reminder(s) due today: ${r.due.map((d) => d.policy).join(', ')}`
      : `Nothing due today. ${r.checked} live policies checked.` };
}

/**
 * What the notice digest would say today, without sending it.
 *
 * The same code path as the scheduled run, so the preview cannot flatter the
 * job: rungs already sent are excluded here exactly as they are there.
 */
export async function previewNoticeNudges(origin: string): Promise<Result> {
  /* These run with the service-role client (the scheduled job's own path), which
     bypasses the database rules, so the check has to be made here. A test sends a
     real email. */
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.notices', 'view'], ['insurance.send_test_reminder', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { runNoticeNudges } = await import('@/lib/notice-run');
  const r = await runNoticeNudges({ dryRun: true, origin: await portalOrigin() });
  if (!r.ok) return { ok: false, error: r.error ?? 'Could not run.' };
  if (!r.items.length) {
    return { ok: true,
      message: `Nothing to nudge today. ${r.checked} unresolved notice${r.checked === 1 ? '' : 's'} checked.` };
  }
  return { ok: true,
    message: `${r.items.length} in today's digest: `
      + r.items.map((i) => `${i.policyNumber} (${i.heading.toLowerCase()})`).join(', ') };
}

export async function openRenewalCycle(policyId: string): Promise<Result> {
  const sb = await supabaseServer();
  // Opening a renewal writes Renewals' own records (it was refused silently by the database for Policies-only people).
  { const no = await refusal(sb, 'insurance.renewals.work', 'edit'); if (no) return { ok: false, error: no }; }
  const { data: pol, error } = await sb.from('policies_seen')
    .select('id, expiration_date, total_premium, brokerage_id, broker_contact_id, carrier_id')
    .eq('id', policyId).single();
  if (error) return fail(error);

  const { data: me } = await sb.auth.getUser();
  /* The renewal keeps the premium it started from, copied by the portal, not typed: read whole by the
     server for this policy (the person's own session showed it to them above), whether or not they
     may see it. It shows only to people with Money and accruals (security review H2). */
  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const { data: whole } = await (supabaseAdmin() ?? sb).from('policies').select('total_premium').eq('id', policyId).single();
  const { data: cycle, error: e1 } = await sb.from('renewal_cycles').insert({
    policy_id: policyId,
    expiration_date: pol.expiration_date,
    incumbent_premium: whole?.total_premium ?? pol.total_premium,
    stage: 'incumbent_shopping',
    created_by: me?.user?.id ?? null,
  }).select('id').single();
  if (e1) return fail(e1);

  // The incumbent is on the board from the start; that is who we are comparing to.
  if (pol.brokerage_id) {
    await sb.from('renewal_quotes').insert({
      cycle_id: cycle.id, brokerage_id: pol.brokerage_id,
      broker_contact_id: pol.broker_contact_id, carrier_id: pol.carrier_id,
      is_incumbent: true, status: 'requested',
    });
  }
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Renewal opened.', id: cycle.id } as any;
}

/** Why a renewal can't be closed as received yet: no new policy linked to the one it renews. */
async function noNewPolicy(sb: any, cycleId: string): Promise<string | null> {
  const { data: c } = await sb.from('renewal_cycles_seen').select('policy_id').eq('id', cycleId).maybeSingle();
  if (!c) return 'The renewal could not be read.';
  const { data: links } = await sb.from('policy_links')
    .select('successor_id, policies:policies_seen!policy_links_successor_id_fkey(policy_number, is_draft)')
    .eq('predecessor_id', c.policy_id).neq('kind', 'property_move');
  if (!links?.length) return 'Enter the new policy first (Enter it, on the last step), then close the renewal. '
    + 'If the cover went onto another policy, use Actions › Not renewing: another policy carries this cover.';
  /* A draft has no payments on the schedule, so a renewal closed on one left its payments out of the cash
     reports with nothing saying so (owner, Dec 2 2026): finished means the new policy is live. */
  const drafts = links.filter((l: any) => l.policies?.is_draft).map((l: any) => l.policies?.policy_number ?? 'the new policy');
  return drafts.length ? `Finish ${drafts.join(' and ')} and make ${drafts.length === 1 ? 'it' : 'them'} live first: `
    + 'until then its payments are not on the schedule.' : null;
}

export async function setRenewalStage(cycleId: string, stage: string): Promise<Result> {
  const sb = await supabaseServer();
  if (stage === 'policy_received') {
    const missing = await noNewPolicy(sb, cycleId);
    if (missing) return { ok: false, error: missing };
  }
  const { error } = await sb.from('renewal_cycles')
    .update({ stage, closed_at: ['policy_received', 'abandoned'].includes(stage)
      ? new Date().toISOString() : null }).eq('id', cycleId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Stage updated.' };
}

export async function saveQuote(cycleId: string, id: string | null, fd: FormData):
  Promise<Result & { id?: string }> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  /* How the quote is offered (owner, Nov 25 2026; every shape offered so far since Dec 14 2026): as today,
     combined with other policies into one (whole, or some of their properties), divided into separate
     policies (by kind, or by property), or added to a policy already in force. */
  const structure = ['package', 'separate', 'onto'].includes(String(fd.get('structure') ?? '')) ? String(fd.get('structure')) : 'same';
  /* The policy's own properties and, for a combined offer, the other policies' properties: what the
     offer is checked against. Read through the twin views, as the page reads them. */
  const linesOf = async (ids: string[]) => {
    if (!ids.length) return new Map<string, string[]>();
    const { data } = await sb.from('policy_allocations_seen').select('policy_id, property_id, ended_date').in('policy_id', ids);
    const m = new Map<string, string[]>();
    for (const a of (data ?? []) as any[]) {
      if (a.ended_date || !a.property_id) continue;
      m.set(a.policy_id, [...new Set([...(m.get(a.policy_id) ?? []), a.property_id])]);
    }
    return m;
  };
  const { data: cyc } = await sb.from('renewal_cycles_seen').select('policy_id').eq('id', cycleId).maybeSingle();
  const selfId: string | null = (cyc as any)?.policy_id ?? null;
  /* A separate offer's parts each have their own kind, premium and carrier (owner, Dec 10 2026: the
     property can be with one carrier and the liability with another, through the same broker), and,
     when the policy is divided by its properties, their own properties (owner, Dec 14 2026). */
  let parts: StructurePart[] | null = null;
  if (structure === 'separate') {
    const byProperty = fd.get('parts_by_property') === '1';
    const typed = Array.from({ length: MAX_PARTS }, (_, i) => ({
      type_code: str(fd.get(`part_${i}_type`)), premium: num(fd.get(`part_${i}_premium`)),
      carrier_id: str(fd.get(`part_${i}_carrier`)),
      property_ids: byProperty ? fd.getAll(`part_${i}_props`).map(String).filter(Boolean) : null,
    }));
    const own = selfId ? (await linesOf([selfId])).get(selfId) ?? [] : [];
    const checked = checkParts(typed, own.length ? own : undefined);
    if ('error' in checked) return { ok: false, error: checked.error } as any;
    const ids = [...new Set(checked.parts.map((x) => x.carrier_id).filter(Boolean))] as string[];
    const { data: named } = ids.length ? await sb.from('carriers').select('id, name').in('id', ids) : { data: [] as any[] };
    const nameOf = new Map((named ?? []).map((c: any) => [c.id, c.name]));
    parts = checked.parts.map((x) => ({ ...x, carrier_name: x.carrier_id ? nameOf.get(x.carrier_id) ?? null : null }));
  }
  /* A combined offer: each other policy it takes in, whole or only some of its properties (Berkley's two GL
     policies as one, owner Dec 14 2026), and the kind of the one policy. */
  let combine: CombineWith[] | null = null;
  if (structure === 'package') {
    const typed: CombineWith[] = Array.from({ length: MAX_COMBINE }, (_, i) => ({
      policy_id: str(fd.get(`combine_${i}_policy`)) ?? '',
      property_ids: fd.get(`combine_${i}_scope`) === 'some' ? fd.getAll(`combine_${i}_props`).map(String).filter(Boolean) : null,
    }));
    const props = await linesOf(typed.map((e) => e.policy_id).filter(Boolean));
    const checked = checkCombine(typed, selfId ?? '', (id) => props.get(id) ?? null);
    if ('error' in checked) return { ok: false, error: checked.error, field: 'combine_0_policy' } as any;
    combine = checked.entries;
  }
  if (structure === 'onto' && !str(fd.get('onto_policy_id'))) {
    return { ok: false, error: 'Say which policy in force it is added to.', field: 'onto_policy_id' } as any;
  }
  const partsSum = parts && parts.every((x) => x.premium != null)
    ? parts.reduce((c, x) => c + Math.round(Number(x.premium) * 100), 0) / 100 : null;
  // A split's premium is its parts added up; with a part still unpriced it has none yet.
  const premium = structure === 'separate' ? partsSum : num(fd.get('premium'));
  const row: Record<string, any> = {
    structure,
    // The first policy taken in, for what still reads the single partner of an older package quote.
    package_with_policy_id: combine?.[0]?.policy_id ?? null,
    combine_with: combine,
    combined_type_code: structure === 'package' ? str(fd.get('combined_type')) : null,
    onto_policy_id: structure === 'onto' ? str(fd.get('onto_policy_id')) : null,
    structure_parts: parts,
    cycle_id: cycleId,
    brokerage_id: str(fd.get('brokerage_id')),
    broker_contact_id: str(fd.get('broker_contact_id')),
    // A split quote's carrier is its first part's (the property, as a rule); each part keeps its own.
    carrier_id: parts ? parts.find((x) => x.carrier_id)?.carrier_id ?? null : str(fd.get('carrier_id')),
    is_incumbent: fd.get('is_incumbent') === 'on',
    status: str(fd.get('status')) ?? 'requested',
    premium,
    taxes_and_fees: num(fd.get('taxes_and_fees')),
    coverage: str(fd.get('coverage')) ?? 'unknown',
    additional_insured: fd.get('additional_insured') === 'on' ? true
      : fd.get('additional_insured') === 'no' ? false : null,
    quoted_at: str(fd.get('quoted_at')),
    valid_until: str(fd.get('valid_until')),
    notes: str(fd.get('notes')),
  };

  let quoteId = id;
  if (id) {
    // A price that moved is history worth keeping — brokers sharpen as it runs.
    const { data: before } = await sb.from('renewal_quotes')
      .select('premium').eq('id', id).single();
    const { error } = await sb.from('renewal_quotes').update(row).eq('id', id);
    if (error) return fail(error);
    if (premium != null && before && Number(before.premium) !== premium) {
      await sb.from('quote_revisions').insert({
        quote_id: id, premium, note: str(fd.get('revision_note')),
        noted_by: me?.user?.id ?? null,
      });
    }
  } else {
    row.created_by = me?.user?.id ?? null;
    const { data, error } = await sb.from('renewal_quotes').insert(row).select('id').single();
    if (error) return fail(error);
    quoteId = data.id;
    if (premium != null) {
      await sb.from('quote_revisions').insert({
        quote_id: data.id, premium, note: 'First quote', noted_by: me?.user?.id ?? null,
      });
    }
  }

  // Exclusions and sub-limits are replaced wholesale — simpler than diffing.
  if (quoteId) {
    await sb.from('quote_exclusions').delete().eq('quote_id', quoteId);
    const exIds = fd.getAll('exclusion_ids').map(String).filter(Boolean);
    if (exIds.length) {
      await sb.from('quote_exclusions')
        .insert(exIds.map((e) => ({ quote_id: quoteId, exclusion_id: e })));
    }
    await sb.from('quote_sublimits').delete().eq('quote_id', quoteId);
    const subs: any[] = [];
    for (const [k, v] of fd.entries()) {
      if (k.startsWith('sublimit_') && String(v).trim()) {
        subs.push({ quote_id: quoteId, sublimit_id: k.slice(9), amount: num(v) });
      }
    }
    if (subs.length) await sb.from('quote_sublimits').insert(subs);

    // Each standard answered on the form; one left blank is not recorded.
    const stds: any[] = [];
    for (const [k, v] of fd.entries()) {
      if (k.startsWith('standard_') && ['met', 'not_met', 'not_stated'].includes(String(v))) {
        stds.push({ quote_id: quoteId, standard_id: k.slice(9), status: String(v),
          note: str(fd.get(`standard_note_${k.slice(9)}`)) });
      }
    }
    if (fd.has('standards_on_form')) {
      await sb.from('quote_standards').delete().eq('quote_id', quoteId);
      if (stds.length) await sb.from('quote_standards').insert(stds);
    }
  }

  revalidatePath('/renewals', 'layout');
  // The id goes back so the document that was just read can be attached to it.
  return { ok: true, message: id ? 'Quote updated.' : 'Quote added.',
    id: quoteId ?? undefined };
}

export async function deleteQuote(quoteId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_quotes').delete().eq('id', quoteId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Quote removed.' };
}

export async function chooseQuote(cycleId: string, quoteId: string, note: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_cycles')
    .update({ chosen_quote_id: quoteId, decision_note: note, stage: 'decided' })
    .eq('id', cycleId);
  if (error) return fail(error);
  // The decision goes on the history too, where next year's renewal will look for it.
  const { data: me } = await sb.auth.getUser();
  const { data: q } = await sb.from('renewal_quotes')
    .select('premium, brokerages(name), carriers(name)').eq('id', quoteId).maybeSingle();
  await sb.from('renewal_events').insert({
    cycle_id: cycleId, quote_id: quoteId, kind: 'decision',
    body: `Chose ${(q as any)?.brokerages?.name ?? 'a quote'}`
      + `${(q as any)?.carriers?.name ? ` (${(q as any).carriers.name})` : ''}`
      + `${q?.premium != null ? ` at ${money(Number(q.premium))}` : ''}`
      + `${note?.trim() ? ` — ${note.trim()}` : ''}`,
    created_by: me?.user?.id ?? null,
  });
  /* A quote that combines other policies into one touches their renewals too (owner, Dec 14 2026): each one
     open is told on its history, and its page shows the offer, so nobody renews it on its own meanwhile. */
  const told = await tellCombined(sb, cycleId, quoteId, me?.user?.id ?? null);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: `Decision recorded.${told ? ` ${told}` : ''}` };
}

/** Each other policy's open renewal is told that a chosen quote takes it in. Returns what to say, or ''. */
async function tellCombined(sb: any, cycleId: string, quoteId: string, who: string | null): Promise<string> {
  const { data: q } = await sb.from('renewal_quotes').select('structure, combine_with, package_with_policy_id').eq('id', quoteId).maybeSingle();
  const with_ = combineOf((q ?? {}) as any);
  if (!with_.length) return '';
  const { data: c } = await sb.from('renewal_cycles_seen').select('policies:policies_seen(policy_number)').eq('id', cycleId).maybeSingle();
  const mine = (c as any)?.policies?.policy_number ?? 'another policy';
  const { data: open } = await sb.from('renewal_cycles_seen').select('id, policy_id')
    .in('policy_id', with_.map((e) => e.policy_id)).is('closed_at', null).neq('stage', 'abandoned');
  const propIds = with_.flatMap((e) => e.property_ids ?? []);
  // A few names for one message, by id (a server action with no foundation loaded).
  const { data: names } = propIds.length ? await sb.from('properties').select('id, name').in('id', propIds) : { data: [] as any[] };
  const nameOf = new Map((names ?? []).map((n: any) => [n.id, n.name]));
  for (const o of (open ?? []) as any[]) {
    const e = with_.find((x) => x.policy_id === o.policy_id)!;
    const what = e.property_ids == null ? 'this policy'
      : `${e.property_ids.map((id) => nameOf.get(id) ?? 'a property').join(', ')} from this policy`;
    await sb.from('renewal_events').insert({ cycle_id: o.id, kind: 'decision', created_by: who,
      body: `Chosen on ${mine}’s renewal: a quote that takes ${what} into one policy with ${mine}. When that policy is entered, `
        + (e.property_ids == null ? 'this renewal closes as renewed in it.' : 'this renewal goes on for the other properties only.') });
  }
  return open?.length ? `The other policy’s renewal${open.length === 1 ? ' is' : 's are'} told too.` : '';
}

export async function recordQuoteDocument(
  quoteId: string, fileName: string, storagePath: string, kind: string,
  readingId?: string | null,
): Promise<Result> {
  const sb = await supabaseServer();
  { const no = await refusal(sb, 'insurance.renewals.quotes', 'edit'); if (no) return { ok: false, error: no }; }
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('quote_documents').insert({
    quote_id: quoteId, file_name: fileName, storage_path: storagePath,
    kind, uploaded_by: me?.user?.id ?? null, reading_id: readingId ?? null,
  });
  if (error) return fail(error);
  // A binder, or a corrected one, arriving after the new policy was entered is filed on it too (owner, Dec 2 2026).
  if (kind === 'binder') {
    const { data: q } = await sb.from('renewal_quotes').select('cycle_id').eq('id', quoteId).maybeSingle();
    const note = q?.cycle_id ? await fileBinders(sb, q.cycle_id) : null;
    if (note) { revalidatePath('/renewals', 'layout'); return { ok: true, message: `Document attached. ${note}` }; }
  }

  /* A reading is stored against the file's hash before anyone knows which
     quote it belongs to. The document above now points at it; the reading is
     only marked as this quote's when it belongs to no other — the same proposal
     attached to a second quote used to take the reading away from the first. */
  if (readingId) {
    await sb.from('document_readings')
      .update({ source_table: 'renewal_quotes', source_id: quoteId,
                storage_path: storagePath })
      .eq('id', readingId).is('source_id', null);
  }

  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Document attached.' };
}

/** The policy types a standard, exclusion or sub-limit is ticked for. */
const typeIds = (fd: FormData) =>
  [...new Set(fd.getAll('policy_type_ids').map(String).filter(Boolean))];

/** What Nova requires on a kind of policy — ordinance or law, replacement cost. */
export async function saveStandard(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // Renewals › Our standards (owner, Nov 2026), not Lists.
  { const no = await refusal(sb, 'insurance.renewals.standards', 'edit'); if (no) return { ok: false, error: no }; }
  const row = {
    name: str(fd.get('name')), requirement: str(fd.get('requirement')),
    minimum_amount: num(fd.get('minimum_amount')),
    severity: str(fd.get('severity')) === 'want' ? 'want' : 'must',
    note: str(fd.get('note')), policy_type_ids: typeIds(fd),
  };
  if (!row.name) return { ok: false, error: 'A name is required.' };
  if (!row.policy_type_ids.length) {
    return { ok: false, error: 'Tick the kinds of policy it applies to.' };
  }
  const { error } = id
    ? await sb.from('coverage_standards').update(row).eq('id', id)
    : await sb.from('coverage_standards').insert(row);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Saved.' };
}

/** Takes a standard, exclusion or sub-limit off the list. Quotes keep what they recorded. */
export async function retireStandard(
  table: 'coverage_standards' | 'exclusions' | 'sublimits', id: string,
): Promise<Result> {
  const sb = await supabaseServer();
  // Renewals › Our standards (owner, Nov 2026), not Lists.
  { const no = await refusal(sb, 'insurance.renewals.standards', 'edit'); if (no) return { ok: false, error: no }; }
  const { error } = await sb.from(table).update({ active: false }).eq('id', id);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Removed from the list.' };
}

export async function saveExclusion(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // Renewals › Our standards (owner, Nov 2026), not Lists.
  { const no = await refusal(sb, 'insurance.renewals.standards', 'edit'); if (no) return { ok: false, error: no }; }
  const row = { name: str(fd.get('name')), stance: str(fd.get('stance')) ?? 'prefer_not',
                note: str(fd.get('note')), policy_type_ids: typeIds(fd) };
  if (!row.name) return { ok: false, error: 'A name is required.' };
  const { error } = id
    ? await sb.from('exclusions').update(row).eq('id', id)
    : await sb.from('exclusions').insert(row);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Saved.' };
}

export async function saveSublimit(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // Renewals › Our standards (owner, Nov 2026), not Lists.
  { const no = await refusal(sb, 'insurance.renewals.standards', 'edit'); if (no) return { ok: false, error: no }; }
  const row = { name: str(fd.get('name')), minimum_amount: num(fd.get('minimum_amount')),
                note: str(fd.get('note')), policy_type_ids: typeIds(fd) };
  if (!row.name) return { ok: false, error: 'A name is required.' };
  const { error } = id
    ? await sb.from('sublimits').update(row).eq('id', id)
    : await sb.from('sublimits').insert(row);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Saved.' };
}

/* ------------------------------------------------- renewal timeline events */

export async function addRenewalEvent(cycleId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const body = str(fd.get('body'));
  const kind = str(fd.get('kind')) ?? 'note';
  const indicated = num(fd.get('indicated_premium'));
  if (!body && indicated == null) {
    return { ok: false, error: 'Write something, or record an indicated premium.' };
  }

  const { error } = await sb.from('renewal_events').insert({
    cycle_id: cycleId,
    quote_id: str(fd.get('quote_id')),
    kind,
    occurred_at: str(fd.get('occurred_at'))
      ? new Date(String(fd.get('occurred_at'))).toISOString()
      : new Date().toISOString(),
    body,
    indicated_premium: indicated,
    created_by: me?.user?.id ?? null,
  });
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Recorded.' };
}

/** Corrects an entry on a renewal's history: what it was, when, which broker, what was said. */
export async function updateRenewalEvent(id: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const body = str(fd.get('body'));
  const indicated = num(fd.get('indicated_premium'));
  if (!body && indicated == null) {
    return { ok: false, error: 'Write something, or record an indicated premium.' };
  }
  const { error } = await sb.from('renewal_events').update({
    quote_id: str(fd.get('quote_id')),
    kind: str(fd.get('kind')) ?? 'note',
    ...(str(fd.get('occurred_at'))
      ? { occurred_at: new Date(String(fd.get('occurred_at'))).toISOString() } : {}),
    body,
    indicated_premium: indicated,
  }).eq('id', id);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Updated.' };
}

export async function deleteRenewalEvent(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_events').delete().eq('id', id);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Removed.' };
}

/** Stops a renewal that was opened by mistake or is no longer being shopped. */
export async function cancelRenewalCycle(cycleId: string, reason: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_cycles').update({
    stage: 'abandoned', cancelled_reason: reason, closed_at: new Date().toISOString(),
  }).eq('id', cycleId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Renewal cancelled. The record and its notes stay.' };
}

export async function reopenRenewalCycle(cycleId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_cycles').update({
    stage: 'incumbent_shopping', cancelled_reason: null, closed_at: null,
  }).eq('id', cycleId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Renewal reopened.' };
}

/**
 * Removes a renewal and everything recorded under it.
 *
 * Cancelling keeps the history, which is right for a renewal that genuinely
 * happened. This is for one opened by mistake — a test — where keeping it is
 * just clutter. Quotes, revisions, documents and timeline all go with it.
 */
export async function deleteRenewalCycle(cycleId: string): Promise<Result> {
  const sb = await supabaseServer();
  // Settled before the quotes and events go, so a refusal can't leave half a renewal.
  const refused = await refusalAll(sb, [['insurance.renewals', 'edit'], ['insurance.delete_renewal', 'allow']]);
  if (refused) return { ok: false, error: refused };

  const { data: cycle, error } = await sb.from('renewal_cycles_seen')
    .select('id, policy_id, policies:policies_seen(policy_number)').eq('id', cycleId).single();
  if (error) return fail(error);

  // Clear the reference before deleting the quotes it points at.
  await sb.from('renewal_cycles').update({ chosen_quote_id: null }).eq('id', cycleId);

  const { data: quotes } = await sb.from('renewal_quotes')
    .select('id').eq('cycle_id', cycleId);
  const quoteIds = (quotes ?? []).map((q: any) => q.id);
  if (quoteIds.length) {
    await sb.from('quote_revisions').delete().in('quote_id', quoteIds);
    await sb.from('quote_documents').delete().in('quote_id', quoteIds);
    await sb.from('quote_exclusions').delete().in('quote_id', quoteIds);
    await sb.from('quote_sublimits').delete().in('quote_id', quoteIds);
  }
  await sb.from('renewal_events').delete().eq('cycle_id', cycleId);
  await sb.from('renewal_quotes').delete().eq('cycle_id', cycleId);

  const { error: e1 } = await sb.from('renewal_cycles').delete().eq('id', cycleId);
  if (e1) return fail(e1);

  const { count } = await sb.from('renewal_cycles_seen')
    .select('id', { count: 'exact', head: true }).eq('id', cycleId);
  if (count) return { ok: false, error: 'The renewal could not be removed.' };

  revalidatePath('/renewals', 'layout');
  return { ok: true,
    message: `Renewal on ${(cycle as any).policies?.policy_number} deleted.` };
}

/** Clears every renewal ever recorded against one policy. */
export async function deleteAllRenewalsForPolicy(policyId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.renewals', 'edit'], ['insurance.delete_renewal', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { data: cycles } = await sb.from('renewal_cycles_seen')
    .select('id').eq('policy_id', policyId);
  for (const c of cycles ?? []) {
    const r = await deleteRenewalCycle(c.id);
    if (!r.ok) return r;
  }
  // Reminder history too, so the process can be tested from the start again.
  await sb.from('renewal_reminders_sent').delete().eq('policy_id', policyId);
  revalidatePath('/renewals', 'layout');
  return { ok: true,
    message: `${(cycles ?? []).length} renewal record(s) removed for that policy.` };
}

/**
 * Enters the policy the renewal produced, from the quote that was chosen.
 *
 * The new policy is a draft: its number, its dates and its premium come from
 * the form (filled from the chosen quote), the broker and carrier from the quote
 * itself, and the properties from the expiring policy — less any taken off
 * during the term. It is linked as the renewal, so the old policy shows it in
 * its history and the renewal moves to bound.
 */
export async function bindRenewal(cycleId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // It writes the renewal and enters the new policy (owner's reviewers, Dec 2 2026: it asked nothing first).
  { const no = await refusalAll(sb, [['insurance.renewals.work', 'edit'], ['insurance.policies.details', 'edit']]); if (no) return { ok: false, error: no }; }
  const { data: c, error } = await sb.from('renewal_cycles_seen')
    .select('id, policy_id, stage, chosen_quote_id, renewal_quotes(*)')
    .eq('id', cycleId).single();
  if (error) return fail(error);
  const chosen = ((c as any).renewal_quotes ?? []).find((q: any) => q.id === c.chosen_quote_id);
  if (!chosen) return { ok: false, error: 'Choose the quote first.' };

  const { count } = await sb.from('policy_links')
    .select('id', { count: 'exact', head: true }).eq('predecessor_id', c.policy_id)
    .neq('kind', 'property_move');
  if (count) return { ok: false, error: 'The new policy is already entered — open it from the policy.' };

  const form = new FormData();
  for (const k of ['policy_number', 'effective_date', 'expiration_date', 'total_premium',
                   'taxes_and_fees', 'pay_type']) {
    const v = fd.get(k);
    if (v != null && String(v) !== '') form.set(k, String(v));
  }
  if (chosen.carrier_id) form.set('carrier_id', chosen.carrier_id);
  if (chosen.brokerage_id) {
    form.set('brokerage_id', chosen.brokerage_id);
    form.set('broker_contact_id', chosen.broker_contact_id ?? '');
  }
  form.set('carry_breakdown', 'on');
  for (const k of fd.getAll('drop_key')) form.append('drop_key', String(k));

  const r: any = await renewPolicy(c.policy_id, form);
  if (!r.ok) return r;

  // The binder and what was agreed go onto the new policy with it (owner, Dec 2 2026).
  const carried = [await fileBinders(sb, cycleId), await recordAgreed(sb, cycleId)].filter(Boolean).join(' ');

  // The payment plan given with it, saved as the new policy's agreement (owner, Nov 26 2026).
  const planned = await savePlanFromForm(r.id, fd);
  if (planned) return { ok: true, id: r.id, message: `New policy entered as a draft, but ${planned}${carried ? ` ${carried}` : ''}` } as any;

  if (!['bound', 'binder_received', 'policy_received'].includes(c.stage)) {
    await sb.from('renewal_cycles').update({ stage: 'bound' }).eq('id', cycleId);
  }
  revalidatePath('/renewals', 'layout'); revalidatePath(`/policies/${c.policy_id}`);
  return { ok: true, id: r.id,
    message: `New policy entered as a draft — finish it on its own page.${carried ? ` ${carried}` : ''}` } as any;
}

/**
 * The payment plan given while entering a new policy from a renewal (owner, Nov 26 2026): saved as the
 * policy's own agreement, so its schedule, and what goes out each month, are known before it goes
 * live. Returns why it wasn't saved, or null.
 */
export async function savePlanFromForm(policyId: string, fd: FormData): Promise<string | null> {
  const refused = await refusal(await supabaseServer(), 'insurance.policies', 'edit');
  if (refused) return refused;
  const plan = str(fd.get('pay_type'));
  if (!(plan === 'financed' || plan === 'carrier_installment') || !str(fd.get('first_installment_date'))) return null;
  const t = new FormData();
  for (const k of ['down_payment', 'installment_count', 'first_installment_date', 'down_payment_date', 'finance_fee', 'installment_fee']) {
    const v = fd.get(k); if (v != null && String(v) !== '') t.set(k, String(v));
  }
  t.append('covered_ids', policyId);
  t.set(`covered_premium_${policyId}`, String(fd.get('total_premium') ?? ''));
  const saved: any = await saveFinanceTerms(policyId, t);
  return saved.ok ? null : `its payment plan was not saved: ${saved.error} Enter it on the new policy.`;
}

/** The renewal is finished: it leaves the list and stays in the policy's history. */
export async function closeRenewal(cycleId: string): Promise<Result> {
  const sb = await supabaseServer();
  { const no = await refusal(sb, 'insurance.renewals.work', 'edit'); if (no) return { ok: false, error: no }; }
  /* Closed as received only once the new policy is entered (owner, Nov 30 2026): XL 1000417B's renewal
     was closed with no new policy, so the old one read as expired with no renewal, and still to shop. */
  const missing = await noNewPolicy(sb, cycleId);
  if (missing) return { ok: false, error: missing };
  // What was agreed, with every answer recorded since the new policy was entered, kept on it.
  const carried = await recordAgreed(sb, cycleId);
  const { data: c, error } = await sb.from('renewal_cycles')
    .update({ stage: 'policy_received', closed_at: new Date().toISOString() })
    .eq('id', cycleId).select('policy_id').single();
  if (error) return fail(error);
  await sb.from('renewal_tasks').update({ done_at: new Date().toISOString() })
    .eq('cycle_id', cycleId).is('done_at', null)
    .in('auto_key', ['bound', 'binder_received', 'policy_received']);
  revalidatePath('/renewals', 'layout'); revalidatePath(`/policies/${c.policy_id}`);
  return { ok: true, message: `Renewal closed. It has left the renewals list.${carried ? ` ${carried}` : ''}` };
}

/* ---------------------------------------------------------- renewal tasks */

export async function toggleRenewalTask(
  taskId: string, done: boolean, note?: string | null,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('renewal_tasks').update({
    done_at: done ? new Date().toISOString() : null,
    done_by: done ? me?.user?.id ?? null : null,
    // A note on a tick means it was skipped, and says why.
    note: done ? (note?.trim() || null) : null,
  }).eq('id', taskId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: done ? 'Ticked off.' : 'Reopened.' };
}

export async function addRenewalTask(cycleId: string, label: string): Promise<Result> {
  const sb = await supabaseServer();
  if (!label.trim()) return { ok: false, error: 'Give the task a name.' };
  const { data: last } = await sb.from('renewal_tasks')
    .select('sort').eq('cycle_id', cycleId).order('sort', { ascending: false }).limit(1);
  const { error } = await sb.from('renewal_tasks').insert({
    cycle_id: cycleId, label: label.trim(), sort: ((last?.[0]?.sort ?? 0) + 10),
  });
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Added to the roadmap.' };
}

export async function deleteRenewalTask(taskId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_tasks').delete().eq('id', taskId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Removed.' };
}

/* ---------------------------------------------------- mid-term endorsement */

/**
 * A premium change on properties already covered.
 *
 * The usual case is a carrier inspecting and finding more units than we
 * declared, so the premium goes up part-way through the term. The additional
 * premium belongs to the months that remain, not to the whole year — nothing
 * already posted is touched, and the policy total moves by the same amount.
 *
 * A negative figure works too: a return premium for a correction in our favour.
 */
export async function endorsePremium(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refusedRole = await refusal(sb, 'insurance.policies', 'edit');
  if (refusedRole) return { ok: false, error: refusedRole };

  const from = str(fd.get('effective_date'));
  const reason = str(fd.get('reason'));
  const split = str(fd.get('split')) ?? 'pro_rata';
  if (!from) return { ok: false, error: 'Give the date the endorsement takes effect.' };

  const { data: pol, error } = await sb.from('policies_seen')
    .select('*, policy_allocations:policy_allocations_seen(id, entity_id, property_id, premium, ended_date)')
    .eq('id', policyId).single();
  if (error) return fail(error);
  if (pol.is_draft) {
    return { ok: false, error: 'This policy is still a draft — change the premium directly.' };
  }
  if (from < pol.effective_date || from > pol.expiration_date) {
    return { ok: false, error: 'The endorsement date must fall inside the policy term.' };
  }

  // Which lines the endorsement touches.
  const picked = fd.getAll('allocation_ids').map(String).filter(Boolean);
  const live = (pol.policy_allocations ?? []).filter((a: any) => !a.ended_date);
  const targets = picked.length ? live.filter((a: any) => picked.includes(a.id)) : live;
  if (!targets.length) return { ok: false, error: 'Pick at least one property.' };

  // Either one figure spread across them, or a figure typed per line.
  const perLine = new Map<string, number>();
  if (split === 'each') {
    for (const a of targets) {
      const v = num(fd.get(`amount_${a.id}`));
      if (v) perLine.set(a.id, v);
    }
    if (!perLine.size) return { ok: false, error: 'Enter an amount against at least one property.' };
  } else {
    const total = num(fd.get('amount'));
    if (!total) return { ok: false, error: 'Enter the additional premium.' };
    const base = targets.reduce((s: number, a: any) => s + Number(a.premium ?? 0), 0);
    const cents = Math.round(total * 100);
    let used = 0;
    targets.forEach((a: any, i: number) => {
      // Proportional to what each property already carries; last takes the rest.
      const share = i === targets.length - 1
        ? cents - used
        : base > 0
          ? Math.floor((cents * Number(a.premium ?? 0)) / base)
          : Math.floor(cents / targets.length);
      used += share;
      perLine.set(a.id, share / 100);
    });
  }

  const prior = priorOf(pol);
  const made: string[] = [];

  // As with a property added mid-term: the premium moves first, because the
  // breakdown has to tie to it at every commit, and the lines are what change
  // it. Changing a line first is refused as an allocation mismatch.
  const moved = [...perLine.values()].reduce((s, v) => s + v, 0);
  const { error: e0 } = await sb.from('policies').update({
    total_premium: Number(pol.total_premium) + moved,
    updated_at: new Date().toISOString(),
  }).eq('id', policyId);
  if (e0) return fail(e0);

  /** Undo everything this endorsement wrote, premium included. */
  const undoEndorsement = async (e: any, done: any[]): Promise<Result> => {
    if (made.length) await sb.from('accrual_entries').delete().in('id', made);
    for (const a of done) {
      await sb.from('policy_allocations')
        .update({ premium: Number(a.premium ?? 0) }).eq('id', a.id);
    }
    await sb.from('policies').update({ total_premium: Number(pol.total_premium) })
      .eq('id', policyId);
    return fail(e);
  };
  const changed: any[] = [];

  for (const a of targets) {
    const amount = perLine.get(a.id);
    if (!amount) continue;

    const rows = spreadFromMonth(amount, from, pol.expiration_date).map((r) => ({
      policy_id: policyId,
      allocation_id: a.id,
      entity_id: a.entity_id,
      property_id: a.property_id,
      policy_type_id: pol.policy_type_id,
      period_month: r.periodMonth,
      category: 'premium',
      source: 'schedule',
      amount: r.amount,
      memo: `Endorsement effective ${from}${reason ? `: ${reason}` : ''}. `
          + `${amount < 0 ? 'Return premium' : 'Additional premium'} of `
          + `${money(Math.abs(amount))} spread over the remaining term.`,
    }));

    const { data: ins, error: e1 } = await sb.from('accrual_entries')
      .insert(rows).select('id');
    if (e1) return undoEndorsement(e1, changed);
    made.push(...(ins ?? []).map((r: any) => r.id));

    const { error: e2 } = await sb.from('policy_allocations').update({
      premium: Number(a.premium ?? 0) + amount,
      endorsement_note: reason ?? null,
    }).eq('id', a.id);
    if (e2) return undoEndorsement(e2, changed);
    changed.push(a);
  }

  await recordAction(sb, policyId, 'endorse_premium',
    `Endorsed ${from}: ${moved < 0 ? '−' : '+'}${money(Math.abs(moved))}`
      + (reason ? ` — ${reason}` : ''),
    { accrual_ids: made }, prior);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/analytics');
  return { ok: true,
    message: `${moved < 0 ? 'Return' : 'Additional'} premium of ${money(Math.abs(moved))} `
      + `spread over the remaining months.` };
}

/* ------------------------------------------------------------ broker email */

/**
 * Sends the opening request to a broker, or records a follow-up that was sent
 * by hand.
 *
 * Only the first message goes out from here. Everything after it has to be a
 * reply inside the same thread — in the office mailbox, where the broker's
 * answers land — or the broker loses the history. The portal keeps a copy
 * either way, so a year later the exchange is on the record.
 */
/**
 * Asks new brokers for a quote in one go: each is added to the renewal and sent
 * the request. A broker with no email address on file is added and left for the
 * office to write to, and the answer says so.
 */
export async function askBrokers(cycleId: string, picks: {
  brokerageId: string; contactId: string | null; to: string; subject: string; body: string;
}[],
  /** Sent from the person's own mailbox: the brokers are added and the emails recorded, nothing sent. */
  outside = false): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  if (!picks.length) return { ok: false, error: 'Pick at least one broker.' };
  // Asked before any quote is added: emailing brokers is a permission of its own.
  const refused = await refusalAll(sb, !outside && picks.some((p) => p.to.includes('@'))
    ? [['insurance.renewals', 'edit'], ['insurance.email_brokers', 'allow']]
    : [['insurance.renewals', 'edit']]);
  if (refused) return { ok: false, error: refused };

  const sent: string[] = [];
  const unsent: string[] = [];
  for (const p of picks) {
    const { data: b } = await sb.from('brokerages').select('name').eq('id', p.brokerageId).maybeSingle();
    const name = b?.name ?? 'a broker';
    const { data: q, error } = await sb.from('renewal_quotes').insert({
      cycle_id: cycleId, brokerage_id: p.brokerageId, broker_contact_id: p.contactId,
      is_incumbent: false, status: 'requested', created_by: me?.user?.id ?? null,
    }).select('id').single();
    if (error) return fail(error);

    const fd = new FormData();
    fd.set('kind', 'new_broker_request');
    fd.set('send', !outside && p.to.includes('@') ? 'yes' : 'no');
    fd.set('to', p.to); fd.set('subject', p.subject); fd.set('body', p.body);
    const r = outside || p.to.includes('@') ? await sendBrokerEmail(cycleId, q.id, fd) : null;
    if (r?.ok) sent.push(name); else unsent.push(name);
  }
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: [
    sent.length ? (outside ? `Recorded as sent to ${sent.join(', ')} outside the portal.`
      : `Request sent to ${sent.join(', ')}.`) : '',
    unsent.length ? `Added ${unsent.join(', ')} — no email went out, write to them yourself.` : '',
  ].filter(Boolean).join(' ') };
}

/** A broker's answer that is not a quote: declined, no market, withdrawn. */
export async function setQuoteStatus(quoteId: string, status: string): Promise<Result> {
  if (!['requested', 'declined', 'no_market', 'withdrawn'].includes(status)) {
    return { ok: false, error: 'Not a status that can be set here.' };
  }
  const sb = await supabaseServer();
  const { error } = await sb.from('renewal_quotes').update({ status }).eq('id', quoteId);
  if (error) return fail(error);
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: status === 'requested' ? 'Back to waiting.' : 'Recorded.' };
}

export async function sendBrokerEmail(
  cycleId: string, quoteId: string | null, fd: FormData
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const subject = str(fd.get('subject'));
  const body = str(fd.get('body'));
  // The email kinds the table knows; anything written for an occasion (questions, exclusions) is "other".
  const KINDS = ['shop_request', 'market_list_request', 'reminder', 'match_invitation', 'decline_notice',
    'bind_instruction', 'other', 'new_broker_request', 'quote_questions', 'bind_correction'];
  const kindAsked = str(fd.get('kind')) ?? 'other';
  const kind = KINDS.includes(kindAsked) ? kindAsked : 'other';
  const to = String(fd.get('to') ?? '')
    .split(/[,;\s]+/).map((x) => x.trim()).filter((x) => x.includes('@'));
  const actuallySend = fd.get('send') === 'yes';

  if (!subject || !body) return { ok: false, error: 'Subject and message are both needed.' };
  if (actuallySend && !to.length) return { ok: false, error: 'No valid recipient.' };

  /* Checked before anything goes out. The email used to be sent first and only the
     record of it refused, so anyone signed in could have Nova's mailbox write to a broker. */
  const refused = await refusalAll(sb, actuallySend
    ? [['insurance.renewals', 'edit'], ['insurance.email_brokers', 'allow']]
    : [['insurance.renewals', 'edit']]);
  if (refused) return { ok: false, error: refused };

  // Replies always go to the office mailbox (lib/broker-emails OFFICE_MAILBOX), never a setting.
  const { OFFICE_MAILBOX } = await import('@/lib/broker-emails');
  const replyTo = OFFICE_MAILBOX;

  /* The signature is whoever pressed send — the broker should know who wrote
     to them, even though the answer is steered back to the office mailbox. */
  const { data: sender } = await sb.from('profiles')
    .select('full_name, email').eq('id', me?.user?.id ?? '').maybeSingle();
  const signer = {
    name: sender?.full_name ?? null,
    email: sender?.email ?? me?.user?.email ?? null,
  };

  /* Every email the portal sends is copied blind to the office mailbox, so the office sees
     what went out, when and to whom, as if it had sent it itself (owner, Nov 25 2026). Not
     when the office is already a recipient. */
  const lower = to.map((x) => x.toLowerCase());
  const copiedTo = actuallySend && replyTo.includes('@') && !lower.includes(replyTo.toLowerCase())
    ? [replyTo] : [];

  let delivered = false;
  if (actuallySend) {
    const { mailerConfigured, sendBrokerMail } = await import('@/lib/mailer');
    if (!mailerConfigured) {
      return { ok: false, error: 'Email is not configured — copy the text and send it yourself.' };
    }
    try {
      await sendBrokerMail(to.join(', '), subject, body, replyTo, signer, copiedTo);
      delivered = true;
    } catch (e: any) {
      return { ok: false, error: `Could not send: ${e.message}` };
    }
  }

  // Sent outside the portal on another day: the person says when, so the follow-up counts from it.
  const outsideOn = !actuallySend ? str(fd.get('sent_on')) : null;
  const sentAt = outsideOn && /^\d{4}-\d{2}-\d{2}$/.test(outsideOn)
    ? new Date(`${outsideOn}T12:00:00-05:00`).toISOString() : new Date().toISOString();
  const { error } = await sb.from('broker_emails').insert({
    cycle_id: cycleId, quote_id: quoteId, kind,
    to_addresses: to, reply_to: replyTo, subject, body,
    sent_at: sentAt, sent_by: me?.user?.id ?? null,
    delivered, copied_to: delivered ? copiedTo : [],
  });
  if (error) return fail(error);

  // It belongs on the timeline too — that is where the renewal is read back.
  await sb.from('renewal_events').insert({
    cycle_id: cycleId, quote_id: quoteId,
    kind: 'email_out', occurred_at: sentAt,
    body: `${subject}${delivered ? '' : ' (sent outside the portal)'}`,
    created_by: me?.user?.id ?? null,
  });

  revalidatePath('/renewals', 'layout');
  return { ok: true,
    message: delivered
      ? `Sent to ${to.join(', ')}. Replies go to ${replyTo}${copiedTo.length ? ', and a copy is in that mailbox' : ''}.`
      : 'Recorded as sent outside the portal.' };
}

/* ------------------------------------------------------------------ notices */

/**
 * A letter about a policy that has to be answered by a date.
 *
 * Cancellations, non-renewals, lender letters, audits, reservations of rights.
 * They are kept apart from documents because what matters is not the file but
 * the clock: unresolved past its deadline is the loudest thing on the Overview.
 */
export async function saveNotice(
  policyId: string, noticeId: string | null, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const row: Record<string, any> = {
    policy_id: policyId,
    property_id: str(fd.get('property_id')),
    kind: str(fd.get('kind')) ?? 'cancellation',
    received_date: str(fd.get('received_date')),
    effective_date: str(fd.get('effective_date')),
    deadline_date: str(fd.get('deadline_date')),
    source: str(fd.get('source')),
    reference: str(fd.get('reference')),
    summary: str(fd.get('summary')),
    document_id: str(fd.get('document_id')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  };
  if (!row.received_date) return { ok: false, error: 'The date it arrived is needed.' };

  const { error } = noticeId
    ? await sb.from('policy_notices').update(row).eq('id', noticeId)
    : await sb.from('policy_notices')
        .insert({ ...row, created_by: me?.user?.id ?? null });
  if (error) return fail(error);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true, message: noticeId ? 'Notice updated.' : 'Notice recorded.' };
}

/** Dealt with. What was done is the point — an empty note helps nobody later. */
export async function resolveNotice(
  policyId: string, noticeId: string, resolution: string,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const note = resolution.trim();
  if (!note) return { ok: false, error: 'Say what was done about it.' };

  const { error } = await sb.from('policy_notices').update({
    resolved_at: new Date().toISOString(),
    resolved_by: me?.user?.id ?? null,
    resolution: note,
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', noticeId);
  if (error) return fail(error);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true, message: 'Notice closed.' };
}

/**
 * The carrier restored cover.
 *
 * A reinstatement usually ends the matter, so it offers to close the notice
 * with itself as the resolution — but a policy reinstated with conditions
 * attached is still live, and stays open.
 */
export async function recordNoticeReinstatement(
  policyId: string, noticeId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const on = str(fd.get('reinstated_at')) ?? todayNY();
  const note = str(fd.get('reinstatement_note'));
  const close = fd.get('close_notice') === 'on' || fd.get('close_notice') === 'true';

  const patch: Record<string, any> = {
    reinstated_at: on,
    reinstatement_note: note,
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  };
  if (close) {
    patch.resolved_at = new Date().toISOString();
    patch.resolved_by = me?.user?.id ?? null;
    patch.resolution = note ?? `Reinstated ${on}.`;
  }

  const { error } = await sb.from('policy_notices').update(patch).eq('id', noticeId);
  if (error) return fail(error);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true,
    message: close ? 'Reinstatement recorded and the notice closed.'
                   : 'Reinstatement recorded. The notice stays open.' };
}

/**
 * More time, sometimes on condition that named work is done.
 *
 * From here the extended date is the one everything counts down to — the
 * policy panel, the Overview band and the daily digest — because it is the
 * date being worked to. The original stays on the record.
 */
export async function recordNoticeExtension(
  policyId: string, noticeId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const to = str(fd.get('extended_to'));
  if (!to) return { ok: false, error: 'An extension needs the new date.' };

  const { error } = await sb.from('policy_notices').update({
    extended_to: to,
    extension_note: str(fd.get('extension_note')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', noticeId);
  if (error) return fail(error);

  // What the extension hangs on, if anything.
  const recIds = fd.getAll('condition_ids').map((v) => String(v)).filter(Boolean);
  await sb.from('notice_conditions').delete().eq('notice_id', noticeId);
  if (recIds.length) {
    const { error: e2 } = await sb.from('notice_conditions')
      .insert(recIds.map((id) => ({
        notice_id: noticeId, recommendation_id: id, created_by: me?.user?.id ?? null,
      })));
    if (e2) return fail(e2);
  }

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/recs');
  return { ok: true,
    message: recIds.length
      ? `Extended to ${to}, conditional on ${recIds.length} item${recIds.length === 1 ? '' : 's'}.`
      : `Extended to ${to}.` };
}

/** Closed too early, or reopened by the carrier. */
export async function reopenNotice(policyId: string, noticeId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('policy_notices').update({
    resolved_at: null, resolved_by: null,
    updated_at: new Date().toISOString(), updated_by: me?.user?.id ?? null,
  }).eq('id', noticeId);
  if (error) return fail(error);
  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true, message: 'Notice reopened.' };
}

/** Recorded in error. Only an admin, and the change log keeps the body. */
export async function deleteNotice(policyId: string, noticeId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.notices', 'view'], ['insurance.delete_notice', 'allow']]);
  if (refused) return { ok: false, error: refused };
  // A delete the database refuses returns no error, so look at what came back.
  const { data: gone, error } = await sb.from('policy_notices').delete().eq('id', noticeId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The notice was not deleted. Nothing was changed.' };
  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true, message: 'Notice deleted.' };
}

/* ------------------------------------------------------------------- claims */

/**
 * One loss, and everything said about it since.
 *
 * Reserve and paid are what the carrier says today — they move, and the point
 * of keeping them here is to see them move. The ledger is not touched by any
 * of this: a claim is not an accrual.
 */
export async function saveClaim(
  policyId: string, claimId: string | null, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const status = str(fd.get('status')) ?? 'open';
  const row: Record<string, any> = {
    policy_id: policyId,
    property_id: str(fd.get('property_id')),
    carrier_id: str(fd.get('carrier_id')),
    claim_number: str(fd.get('claim_number')),
    date_of_loss: str(fd.get('date_of_loss')),
    reported_date: str(fd.get('reported_date')),
    status,
    cause: str(fd.get('cause')),
    description: str(fd.get('description')),
    reserve_amount: num(fd.get('reserve_amount')),
    paid_amount: num(fd.get('paid_amount')),
    deductible: num(fd.get('deductible')),
    adjuster_name: str(fd.get('adjuster_name')),
    adjuster_email: str(fd.get('adjuster_email')),
    adjuster_phone: str(fd.get('adjuster_phone')),
    outcome: str(fd.get('outcome')),
    // Closing without a date leaves the register unable to say when it ended.
    closed_date: status === 'closed'
      ? (str(fd.get('closed_date')) ?? todayNY())
      : str(fd.get('closed_date')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  };
  if (!row.date_of_loss) return { ok: false, error: 'The date of loss is needed.' };
  // Reserve, paid and deductible are Claims › Amounts: left as they are without Edit on it (review H5).
  const amountsRefused = await keepWritableColumns(sb, 'claims', row, (c) => fd.has(c) && !['adjuster_email', 'adjuster_phone'].includes(c));
  if (amountsRefused) return { ok: false, error: amountsRefused };

  /* The adjuster's email and phone are fields of their own. The form leaves out what this
     person may not change, and what it leaves out is left as it is — never blanked. One sent
     by someone who may not change it is refused. */
  for (const [col, key] of [['adjuster_email', 'insurance.claims.claims.adjuster_email'],
    ['adjuster_phone', 'insurance.claims.claims.adjuster_phone']] as const) {
    if (!fd.has(col)) { delete row[col]; continue; }
    const r = await refusal(sb, key, 'edit');
    if (r) return { ok: false, error: r };
  }

  /* A claim is readable with one's own session only with the adjuster's email and phone, and
     the write reads its row back. Edit on Claims is checked here (and on each adjuster field
     the form sends, above); for someone without those fields the server makes the write. */
  const may = await refusal(sb, 'insurance.claims', 'edit');
  if (may) return { ok: false, error: may };
  const writer = (await tableReader(sb, 'claims')).db;
  const { data, error } = claimId
    ? await writer.from('claims').update(row).eq('id', claimId).select('id').maybeSingle()
    : await writer.from('claims').insert({ ...row, created_by: me?.user?.id ?? null })
        .select('id').maybeSingle();
  if (error) return fail(error);

  revalidatePath(`/policies/${policyId}`); revalidatePath('/claims');
  if (data?.id) revalidatePath(`/claims/${data.id}`);
  return { ok: true, message: claimId ? 'Claim saved.' : 'Claim recorded.' };
}

/** Recorded in error. Admin only, and it takes the log and the files with it. */
export async function deleteClaim(claimId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.claims', 'view'], ['insurance.delete_claim', 'allow']]);
  if (refused) return { ok: false, error: refused };
  /* A delete the database refuses returns no error, so look at what came back. The claim is
     readable with one's own session only with the adjuster's fields: after the checks above,
     the server deletes it for someone without them. */
  const writer = (await tableReader(sb, 'claims')).db;
  const { data: gone, error } = await writer.from('claims').delete().eq('id', claimId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The claim was not deleted. Nothing was changed.' };
  revalidatePath('/claims'); revalidatePath('/insurance');
  return { ok: true, message: 'Claim deleted.' };
}

/** A call, an email, a letter. Dated, attributed, and kept. */
export async function saveClaimComm(
  claimId: string, commId: string | null, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const summary = str(fd.get('summary'));
  if (!summary) return { ok: false, error: 'Say what was said.' };

  const row: Record<string, any> = {
    claim_id: claimId,
    occurred_on: str(fd.get('occurred_on')) ?? todayNY(),
    party: str(fd.get('party')) ?? 'carrier',
    who: str(fd.get('who')),
    channel: str(fd.get('channel')),
    summary,
  };
  const { error } = commId
    ? await sb.from('claim_communications').update(row).eq('id', commId)
    : await sb.from('claim_communications')
        .insert({ ...row, created_by: me?.user?.id ?? null });
  if (error) return fail(error);

  revalidatePath(`/claims/${claimId}`);
  return { ok: true, message: 'Added to the claim log.' };
}

export async function deleteClaimComm(claimId: string, commId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.claims', 'view'], ['insurance.delete_claim', 'allow']]);
  if (refused) return { ok: false, error: refused };
  // A delete the database refuses returns no error, so look at what came back.
  const { data: gone, error } = await sb.from('claim_communications').delete().eq('id', commId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The entry was not removed. Nothing was changed.' };
  revalidatePath(`/claims/${claimId}`);
  return { ok: true, message: 'Entry removed.' };
}

/** Files live in the same bucket as policy documents, under claims/. */
export async function recordClaimDocument(claimId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('claim_documents').insert({
    claim_id: claimId,
    communication_id: str(fd.get('communication_id')),
    kind: str(fd.get('kind')) ?? 'other',
    file_name: str(fd.get('file_name')),
    storage_path: str(fd.get('storage_path')),
    mime_type: str(fd.get('mime_type')),
    byte_size: num(fd.get('byte_size')),
    uploaded_by: me?.user?.id ?? null,
  });
  if (error) return fail(error);
  revalidatePath(`/claims/${claimId}`);
  return { ok: true, message: 'Document attached.' };
}

export async function removeClaimDocument(claimId: string, docId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('claim_documents')
    .update({ active: false }).eq('id', docId);
  if (error) return fail(error);
  revalidatePath(`/claims/${claimId}`);
  return { ok: true, message: 'Document removed from the claim.' };
}

/* --------------------------------------------------- carrier recommendations */

/**
 * The repairs a carrier's inspection asks for.
 *
 * Operations, not finance: this is the list someone works through with a
 * camera. It lives on its own page, per property, and the only things it
 * shares with the money side are the inspection letter — a policy document —
 * and a notice raised when a recommendation turns into a threat to cancel.
 */
export async function saveRec(recId: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const text = str(fd.get('rec_text'));
  const propertyId = str(fd.get('property_id'));
  if (!propertyId) return { ok: false, error: 'Which property is it on?' };
  if (!text) return { ok: false, error: 'The recommendation itself is needed.' };

  const status = str(fd.get('status')) ?? 'not_started';
  const today = todayNY();
  const photosSent = fd.get('photos_sent') === 'on' || fd.get('photos_sent') === 'true';
  const dueDate = str(fd.get('due_date'));
  const estimated = fd.get('due_date_estimated') === 'on'
    || fd.get('due_date_estimated') === 'true';

  /* What the item looked like before, so a moved date can be recognised as the
     extension it is, and the photographs can be dated when they go. */
  const { data: before } = recId
    ? await sb.from('recommendations')
        .select('due_date, original_due_date, photos_sent, photos_sent_on')
        .eq('id', recId).maybeSingle()
    : { data: null };

  const row: Record<string, any> = {
    property_id: propertyId,
    policy_id: str(fd.get('policy_id')),
    letter_id: str(fd.get('letter_id')),
    carrier_id: str(fd.get('carrier_id')),
    source_document_id: str(fd.get('source_document_id')),
    received_date: str(fd.get('received_date')),
    rec_number: num(fd.get('rec_number')),
    rec_text: text,
    due_date: dueDate,
    due_date_estimated: dueDate ? estimated : false,
    status,
    assigned_to: str(fd.get('assigned_to')),
    photos_sent: photosSent,
    carrier_approved: fd.get('carrier_approved') === 'on'
      || fd.get('carrier_approved') === 'true',
    notes: str(fd.get('notes')),
    completed_at: status === 'completed'
      ? (str(fd.get('completed_at')) ?? today) : null,
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  };

  /* A due date that moves on an item that had one is an extension: the date
     first given is kept, because "when was this originally wanted" is the
     question asked when a carrier loses patience. */
  /* An item that has a date keeps one. "Until the weather permits" is not
     something anybody can follow up on; the office picks the date it expects
     and marks it an estimate, so the item comes back up when it arrives. */
  if (before?.due_date && !dueDate) {
    return { ok: false,
      error: 'An extension needs a date. Pick the date you expect and tick '
        + '"estimated" if the carrier did not give one.' };
  }

  const extendedFrom = str(fd.get('extended_from'));
  /* An extension is the date moving. The date first given is kept, or the item
     ends up looking as though it was always due when it is now due. */
  const extended = Boolean(before?.due_date) && before!.due_date !== dueDate;
  if (extended) {
    row.original_due_date = before!.original_due_date ?? before!.due_date;
    row.extension_granted_by = str(fd.get('extension_granted_by'));
    row.extension_note = str(fd.get('extension_note'));
  } else if (extendedFrom) {
    row.original_due_date = extendedFrom;
  }

  // The wait on the carrier is aged from the day the photographs went.
  if (photosSent && !before?.photos_sent) row.photos_sent_on = today;
  if (!photosSent) row.photos_sent_on = null;

  /* A new item with nobody named goes to whoever the office has set as the
     default. Only on creation, and only when the field was left empty — an
     item deliberately unassigned later stays that way. */
  if (!recId && !row.assigned_to) {
    const { data: cfg } = await sb.from('rec_settings')
      .select('default_assignee').maybeSingle();
    if (cfg?.default_assignee) row.assigned_to = cfg.default_assignee;
  }

  const { error } = recId
    ? await sb.from('recommendations').update(row).eq('id', recId)
    : await sb.from('recommendations')
        .insert({ ...row, created_by: me?.user?.id ?? null });
  if (error) return fail(error);

  /* The extension goes on the history as well as the item: six months later
     the question is who agreed to it, not what the date says now. */
  if (extended && recId) {
    const granted = str(fd.get('extension_granted_by'));
    const why = str(fd.get('extension_note'));
    await sb.from('rec_events').insert({
      recommendation_id: recId,
      letter_id: str(fd.get('letter_id')),
      occurred_on: today,
      kind: 'extension_granted',
      with_whom: granted,
      summary: `Extended from ${shortDate(before!.due_date)} to ${shortDate(dueDate!)}`
        + (estimated ? ' (estimated).' : '.')
        + (granted ? ` Granted by ${granted}.` : '')
        + (why ? ` ${why}` : ''),
      created_by: me?.user?.id ?? null,
    });
  }

  revalidatePath('/recs');
  return { ok: true,
    message: extended
      ? `Extended to ${shortDate(dueDate!)}${estimated ? ' (estimated)' : ''}. `
        + 'The original date is kept.'
      : recId ? 'Recommendation saved.' : 'Recommendation added.' };
}

/**
 * The three things that change while the work is being done.
 *
 * Status, photographs sent, carrier signed it off — each is one click on the
 * list rather than opening a form, because they are ticked in batches while
 * someone reads back from a phone.
 */
export async function updateRec(
  recId: string, patch: { status?: string; photos_sent?: boolean; carrier_approved?: boolean },
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const today = todayNY();
  const row: Record<string, any> = {
    ...patch,
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  };
  if (patch.status) {
    row.completed_at = patch.status === 'completed' ? today : null;
  }
  // Ticked on the list, dated here, so "waiting on the carrier" has an age.
  if (patch.photos_sent === true) row.photos_sent_on = today;
  if (patch.photos_sent === false) row.photos_sent_on = null;
  const { error } = await sb.from('recommendations').update(row).eq('id', recId);
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: 'Updated.' };
}

/** Who new items go to unless somebody picks someone else. */
export async function saveRecSettings(fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // Recommendations › Settings (owner, Nov 2026).
  { const no = await refusal(sb, 'insurance.recommendations.settings', 'edit'); if (no) return { ok: false, error: no }; }
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('rec_settings').update({
    default_assignee: str(fd.get('default_assignee')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', true);
  if (error) return fail(error);
  revalidatePath('/recs');
  const who = str(fd.get('default_assignee'));
  return { ok: true,
    message: who ? `New recommendations will go to ${who}.`
                 : 'New recommendations will not be assigned to anyone.' };
}

export async function deleteRec(recId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.recommendations', 'view'], ['insurance.delete_recommendation', 'allow']]);
  if (refused) return { ok: false, error: refused };
  // A delete the database refuses returns no error, so look at what came back.
  const { data: gone, error } = await sb.from('recommendations').delete().eq('id', recId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The recommendation was not removed. Nothing was changed.' };
  revalidatePath('/recs');
  return { ok: true, message: 'Recommendation removed.' };
}

export async function recordRecDocument(recId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('recommendation_documents').insert({
    recommendation_id: recId,
    kind: str(fd.get('kind')) ?? 'photo',
    file_name: str(fd.get('file_name')),
    storage_path: str(fd.get('storage_path')),
    mime_type: str(fd.get('mime_type')),
    byte_size: num(fd.get('byte_size')),
    uploaded_by: me?.user?.id ?? null,
  });
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: 'Attached.' };
}

export async function removeRecDocument(docId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('recommendation_documents')
    .update({ active: false }).eq('id', docId);
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: 'Removed.' };
}

/**
 * A recommendation that has become a threat to the policy.
 *
 * This is the one place the two sides meet: the work stays on the recs page,
 * but a carrier saying "fix it or we cancel" is a letter with a date on it,
 * and those belong to whoever answers carriers. It raises the notice against
 * the policy and links the two, rather than moving the recommendation.
 */
export async function raiseNoticeFromRec(
  recId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const policyId = str(fd.get('policy_id'));
  if (!policyId) return { ok: false, error: 'Which policy is being threatened?' };

  const { data: rec } = await sb.from('recommendations')
    .select('id, rec_number, rec_text, property_id, carrier_id')
    .eq('id', recId).maybeSingle();

  const { error } = await sb.from('policy_notices').insert({
    policy_id: policyId,
    property_id: rec?.property_id ?? null,
    recommendation_id: recId,
    kind: str(fd.get('kind')) ?? 'cancellation',
    received_date: str(fd.get('received_date'))
      ?? todayNY(),
    effective_date: str(fd.get('effective_date')),
    deadline_date: str(fd.get('deadline_date')),
    source: str(fd.get('source')) ?? 'carrier',
    summary: str(fd.get('summary'))
      ?? `Recommendation ${rec?.rec_number ?? ''} outstanding: ${rec?.rec_text ?? ''}`,
    created_by: me?.user?.id ?? null,
    updated_by: me?.user?.id ?? null,
  });
  if (error) return fail(error);

  revalidatePath('/recs'); revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance');
  return { ok: true,
    message: 'Notice raised on the policy. It now shows on the Overview until it is answered.' };
}

/* ------------------------------------------------------ recommendation letters */

/**
 * The letter the items arrived in.
 *
 * Kept as its own record because one letter covers several addresses, is
 * chased as a whole, and is signed off as a whole — months after the last
 * photograph went in.
 */
export async function saveRecLetter(
  letterId: string | null, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const received = str(fd.get('received_date'));
  if (!received) return { ok: false, error: 'When did the letter arrive?' };

  const row: Record<string, any> = {
    brokerage_id: str(fd.get('brokerage_id')),
    broker_contact_id: str(fd.get('broker_contact_id')),
    carrier_id: str(fd.get('carrier_id')),
    policy_id: str(fd.get('policy_id')),
    received_date: received,
    due_date: str(fd.get('due_date')),
    asap: fd.get('asap') === 'on' || fd.get('asap') === 'true',
    reference: str(fd.get('reference')),
    document_id: str(fd.get('document_id')),
    threatens_cancellation: fd.get('threatens_cancellation') === 'on'
      || fd.get('threatens_cancellation') === 'true',
    threat_note: str(fd.get('threat_note')),
    blocks_renewal: fd.get('blocks_renewal') === 'on'
      || fd.get('blocks_renewal') === 'true',
    blocks_renewal_note: str(fd.get('blocks_renewal_note')),
    reinspection_offered_on: str(fd.get('reinspection_offered_on')),
    reinspection_book_by: str(fd.get('reinspection_book_by')),
    reinspection_on: str(fd.get('reinspection_on')),
    reinspection_note: str(fd.get('reinspection_note')),
    signature_required: fd.get('signature_required') === 'on'
      || fd.get('signature_required') === 'true',
    signature_due_by: str(fd.get('signature_due_by')),
    signed_returned_on: str(fd.get('signed_returned_on')),
    signed_document_id: str(fd.get('signed_document_id')),
    notes: str(fd.get('notes')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  };

  /* A renewal being held up has to point at a policy, or there is nothing to
     warn the finance side about. The items' own policy will do. */
  if (row.blocks_renewal && !row.policy_id && letterId) {
    const { data: fromItems } = await sb.from('recommendations')
      .select('policy_id').eq('letter_id', letterId)
      .not('policy_id', 'is', null).limit(1).maybeSingle();
    row.policy_id = fromItems?.policy_id ?? null;
  }
  if (row.blocks_renewal && !row.policy_id) {
    return { ok: false,
      error: 'Say which policy the carrier is refusing to quote — otherwise the '
        + 'renewal side has nothing to go on.' };
  }

  const { data, error } = letterId
    ? await sb.from('rec_letters').update(row).eq('id', letterId).select('id').maybeSingle()
    : await sb.from('rec_letters').insert({ ...row, created_by: me?.user?.id ?? null })
        .select('id').maybeSingle();
  if (error) return fail(error);

  revalidatePath('/recs');
  return { ok: true, id: data?.id,
    message: letterId ? 'Letter saved.' : 'Letter recorded.' } as Result & { id?: string };
}

/**
 * The carrier says the letter is satisfied.
 *
 * It arrives for the letter, not item by item, so it ticks the items too —
 * but only the ones that were actually done, and the dialog lists them before
 * anything is written.
 */
export async function signOffRecLetter(
  letterId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const on = str(fd.get('signed_off_at')) ?? todayNY();

  const { error } = await sb.from('rec_letters').update({
    carrier_signed_off_at: on,
    signed_off_note: str(fd.get('signed_off_note')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', letterId);
  if (error) return fail(error);

  /* When the carrier closes the letter it has closed the work with it, so the
     items can be finished in one go — offered, listed by name, never assumed. */
  let ticked = 0;
  if (fd.get('approve_items') === 'on' || fd.get('approve_items') === 'true') {
    const { data: items } = await sb.from('recommendations')
      .select('id').eq('letter_id', letterId).is('resolution_kind', null);
    const ids = (items ?? []).map((r: any) => r.id);
    if (ids.length) {
      const { error: e2 } = await sb.from('recommendations')
        .update({ status: 'completed',
                  completed_at: on,
                  resolution_kind: 'work_done',
                  resolution_note: str(fd.get('signed_off_note'))
                    ?? 'Carrier signed the letter off.',
                  resolved_on: on,
                  carrier_approved: true,
                  updated_at: new Date().toISOString(),
                  updated_by: me?.user?.id ?? null })
        .in('id', ids);
      if (e2) return fail(e2);
      ticked = ids.length;

      await sb.from('rec_events').insert(ids.map((id) => ({
        recommendation_id: id,
        letter_id: letterId,
        occurred_on: on,
        kind: 'carrier_signed_off',
        summary: str(fd.get('signed_off_note'))
          ?? 'Carrier signed the letter off; item closed with it.',
        created_by: me?.user?.id ?? null,
      })));
    }
  }

  revalidatePath('/recs');
  return { ok: true,
    message: ticked
      ? `Letter signed off. ${ticked} item${ticked === 1 ? '' : 's'} marked complete and approved.`
      : 'Letter signed off.' };
}

/**
 * The carrier has released the renewal.
 *
 * Never automatic: finishing the work is not the same as the carrier agreeing
 * to quote, and the gap between the two is exactly where a renewal is lost.
 */
export async function releaseRenewalBlock(
  letterId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('rec_letters').update({
    renewal_released_at: str(fd.get('renewal_released_at'))
      ?? todayNY(),
    renewal_released_note: str(fd.get('renewal_released_note')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', letterId);
  if (error) return fail(error);

  revalidatePath('/recs'); revalidatePath('/insurance'); revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Recorded. The renewal is no longer flagged as held up.' };
}

/**
 * The reinspection has been booked.
 *
 * What was being chased was getting it into the diary; once it is there the
 * chasing stops and the appointment is simply a date.
 */
export async function bookReinspection(
  letterId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const on = str(fd.get('reinspection_on'));
  if (!on) return { ok: false, error: 'When is the reinspection?' };

  const { error } = await sb.from('rec_letters').update({
    reinspection_on: on,
    reinspection_note: str(fd.get('reinspection_note')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', letterId);
  if (error) return fail(error);

  await sb.from('rec_events').insert({
    letter_id: letterId,
    occurred_on: todayNY(),
    kind: 'reinspection_booked',
    with_whom: str(fd.get('with_whom')),
    summary: `Reinspection booked for ${on}.`
      + (str(fd.get('reinspection_note')) ? ` ${str(fd.get('reinspection_note'))}` : ''),
    created_by: me?.user?.id ?? null,
  });

  revalidatePath('/recs');
  return { ok: true, message: `Reinspection booked for ${on}.` };
}

/** The signed letter came back. */
export async function recordSignedLetter(
  letterId: string, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const on = str(fd.get('signed_returned_on'))
    ?? todayNY();

  const { error } = await sb.from('rec_letters').update({
    signed_returned_on: on,
    signed_document_id: str(fd.get('signed_document_id')),
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', letterId);
  if (error) return fail(error);

  await sb.from('rec_events').insert({
    letter_id: letterId,
    occurred_on: on,
    kind: 'signature_returned',
    summary: 'Signed letter returned to the broker.',
    created_by: me?.user?.id ?? null,
  });

  revalidatePath('/recs');
  return { ok: true, message: 'Signed letter recorded.' };
}

export async function deleteRecLetter(letterId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.recommendations', 'view'], ['insurance.delete_recommendation', 'allow']]);
  if (refused) return { ok: false, error: refused };
  // A delete the database refuses returns no error, so look at what came back.
  const { data: gone, error } = await sb.from('rec_letters').delete().eq('id', letterId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The letter was not removed. Nothing was changed.' };
  revalidatePath('/recs');
  return { ok: true, message: 'Letter removed. Its items are still on the register.' };
}

/* ---------------------------------------------------- working through them */

/**
 * How an item ended.
 *
 * "Transferred" and "void" close it without claiming any work was done — the
 * property left Nova, or the letter was never ours — so they drop out of every
 * count while staying in the history with the reason attached.
 */
export async function resolveRec(recId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const kind = str(fd.get('resolution_kind'));
  const note = str(fd.get('resolution_note'));
  if (!kind) return { ok: false, error: 'How did it end?' };
  if (!note) return { ok: false, error: 'Say what happened — an empty reason helps nobody.' };

  const today = todayNY();
  const worked = ['work_done', 'explained', 'not_applicable'].includes(kind);

  const { error } = await sb.from('recommendations').update({
    resolution_kind: kind,
    resolution_note: note,
    resolved_on: str(fd.get('resolved_on')) ?? today,
    // Only the answered ones read as completed; a transfer is not a completion.
    status: worked ? 'completed' : undefined,
    completed_at: worked ? today : null,
    updated_at: new Date().toISOString(),
    updated_by: me?.user?.id ?? null,
  }).eq('id', recId);
  if (error) return fail(error);

  revalidatePath('/recs');
  return { ok: true, message: 'Closed out.' };
}

/** Put it back in play — the carrier came back, or it was closed too early. */
export async function reopenRec(recId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('recommendations').update({
    resolution_kind: null, resolution_note: null, resolved_on: null,
    status: 'in_progress', completed_at: null,
    updated_at: new Date().toISOString(), updated_by: me?.user?.id ?? null,
  }).eq('id', recId);
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: 'Reopened.' };
}

/** Who is doing it. Free text: the maintenance leads are not portal users. */
export async function assignRec(recId: string, assignee: string): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('recommendations').update({
    assigned_to: assignee.trim() || null,
    updated_at: new Date().toISOString(), updated_by: me?.user?.id ?? null,
  }).eq('id', recId);
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: assignee.trim() ? `Assigned to ${assignee.trim()}.` : 'Unassigned.' };
}

/** One click after the phone call, so the chase itself is on the record. */
export async function chaseRec(recId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();
  const { error } = await sb.from('recommendations').update({
    last_chased_on: todayNY(),
    updated_at: new Date().toISOString(), updated_by: me?.user?.id ?? null,
  }).eq('id', recId);
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: 'Chase recorded.' };
}

/* -------------------------------------------------- the history behind an item */

/**
 * Something that happened about an item, or about its letter.
 *
 * The broker's fourth reminder on the same letter is an event, not a fourth
 * recommendation. A carrier question is an event that also puts the item back
 * in play — the dialog offers that rather than doing it silently.
 */
export async function saveRecEvent(
  target: { recId?: string | null; letterId?: string | null }, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const summary = str(fd.get('summary'));
  if (!summary) return { ok: false, error: 'Say what happened.' };
  if (!target.recId && !target.letterId) {
    return { ok: false, error: 'Nothing to attach it to.' };
  }

  const kind = str(fd.get('kind')) ?? 'note';
  const { error } = await sb.from('rec_events').insert({
    recommendation_id: target.recId ?? null,
    letter_id: target.letterId ?? null,
    occurred_on: str(fd.get('occurred_on')) ?? todayNY(),
    kind,
    with_whom: str(fd.get('with_whom')),
    channel: str(fd.get('channel')),
    summary,
    created_by: me?.user?.id ?? null,
  });
  if (error) return fail(error);

  /* A carrier question leaves the item waiting on us, not on the contractor.
     Asked for, not assumed: the dialog carries the checkbox. */
  if (target.recId && kind === 'info_requested'
      && (fd.get('set_status') === 'on' || fd.get('set_status') === 'true')) {
    await sb.from('recommendations').update({
      status: 'info_requested', completed_at: null,
      updated_at: new Date().toISOString(), updated_by: me?.user?.id ?? null,
    }).eq('id', target.recId);
  }

  revalidatePath('/recs');
  return { ok: true, message: 'Added to the history.' };
}

export async function deleteRecEvent(eventId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.recommendations', 'view'], ['insurance.delete_recommendation', 'allow']]);
  if (refused) return { ok: false, error: refused };
  // A delete the database refuses returns no error, so look at what came back.
  const { data: gone, error } = await sb.from('rec_events').delete().eq('id', eventId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The entry was not removed. Nothing was changed.' };
  revalidatePath('/recs');
  return { ok: true, message: 'Entry removed.' };
}

/**
 * A send of evidence to the broker: the batch, and the items it covered.
 *
 * Marks those items as photographs-sent and dates them, so the wait on the
 * carrier is aged from the day it actually went.
 */
export async function saveRecSubmission(fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const { data: me } = await sb.auth.getUser();

  const recIds = fd.getAll('rec_ids').map((v) => String(v)).filter(Boolean);
  if (!recIds.length) return { ok: false, error: 'Which items did it cover?' };

  const sentOn = str(fd.get('sent_on')) ?? todayNY();
  const { data: sub, error } = await sb.from('rec_submissions').insert({
    letter_id: str(fd.get('letter_id')),
    sent_on: sentOn,
    sent_to: str(fd.get('sent_to')),
    channel: str(fd.get('channel')),
    note: str(fd.get('note')),
    created_by: me?.user?.id ?? null,
  }).select('id').maybeSingle();
  if (error) return fail(error);

  const { error: e2 } = await sb.from('rec_submission_items')
    .insert(recIds.map((id) => ({ submission_id: sub!.id, recommendation_id: id })));
  if (e2) return fail(e2);

  // The send is the evidence going in, so the items say so and are dated by it.
  const { error: e3 } = await sb.from('recommendations').update({
    photos_sent: true, photos_sent_on: sentOn,
    updated_at: new Date().toISOString(), updated_by: me?.user?.id ?? null,
  }).in('id', recIds);
  if (e3) return fail(e3);

  await sb.from('rec_events').insert(recIds.map((id) => ({
    recommendation_id: id,
    letter_id: str(fd.get('letter_id')),
    occurred_on: sentOn,
    kind: 'photos_sent',
    with_whom: str(fd.get('sent_to')),
    channel: str(fd.get('channel')),
    summary: str(fd.get('note'))
      ?? `Evidence sent covering ${recIds.length} item${recIds.length === 1 ? '' : 's'}.`,
    submission_id: sub!.id,
    created_by: me?.user?.id ?? null,
  })));

  revalidatePath('/recs');
  return { ok: true,
    message: `Recorded. ${recIds.length} item${recIds.length === 1 ? '' : 's'} marked as sent.` };
}

/** A file that went in a particular send. */
export async function attachRecDocumentToSubmission(
  docId: string, submissionId: string | null,
): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.from('recommendation_documents')
    .update({ submission_id: submissionId }).eq('id', docId);
  if (error) return fail(error);
  revalidatePath('/recs');
  return { ok: true, message: 'Filed against the send.' };
}
