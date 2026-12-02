'use server';

/**
 * Recording how a return premium came back as money (owner, Nov 26 2026): a refund check, a credit
 * taken off the next installments, or the installments re-set. The rules are in lib/return-premium.ts.
 *
 * For properties taken off mid-term, the write-off is trued up to the money here. For a cancelled
 * policy the refund already drives the write-off (recordRefund), so this records the cash and hands
 * the amount to recordRefund. Either way it is one action on the policy's Activity, undone whole.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { recordRefund } from '@/lib/actions';
import { planReturnPremium, type HowBack, type ReturnLine, type Installment } from '@/lib/return-premium';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });
const cents = (v: unknown) => Math.round(Number(v) * 100);
const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function centsOf(v: FormDataEntryValue | null): number | null {
  if (v === null || String(v).trim() === '') return null;
  const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
  return Number.isNaN(n) ? null : Math.round(n * 100);
}

/** The properties taken off this policy whose return premium is still to record, with what each wrote off. */
async function openRemovals(sb: any, policyId: string) {
  const { data: acts, error } = await sb.from('policy_actions_seen')
    .select('id, kind, accrual_ids, prior').eq('policy_id', policyId).is('undone_at', null)
    .in('kind', ['remove_property', 'return_premium']);
  if (error) throw error;
  // Every removal still in place: one already decided can be decided again, which replaces the first.
  const removals = (acts ?? []).filter((a: any) => a.kind === 'remove_property' && a.prior?.ended_allocation_id);
  return removals.map((a: any) => ({ allocationId: a.prior.ended_allocation_id as string, accrualIds: (a.accrual_ids ?? []) as string[] }));
}

export async function recordReturnPremium(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.policies.money', 'edit']]);
  if (refused) return { ok: false, error: refused };

  const how = String(fd.get('how') ?? '') as HowBack;
  if (!['check', 'credited', 'reset'].includes(how)) return { ok: false, error: 'Say how the return premium came back.' };
  const date = String(fd.get('date') ?? '') || null;

  const { data: pol, error: eP } = await sb.from('policies_seen').select('id, policy_number, status, is_draft').eq('id', policyId).single();
  if (eP) return fail(eP);
  if (pol.is_draft) return { ok: false, error: 'A draft has no payments to adjust.' };
  const ended = ['cancelled', 'rewritten'].includes(pol.status);

  // The lines it is for: the properties picked, each with what was written off when it came off.
  let lines: ReturnLine[] = [];
  let forIds: string[] = [];
  if (!ended) {
    let open: { allocationId: string; accrualIds: string[] }[];
    try { open = await openRemovals(sb, policyId); } catch (e) { return fail(e); }
    const picked = fd.getAll('allocation_id').map(String);
    const chosen = open.filter((o) => picked.includes(o.allocationId));
    if (!chosen.length) return { ok: false, error: 'Tick the properties this return premium is for.' };
    forIds = chosen.map((c) => c.allocationId);
    const { data: allocs, error: eA } = await sb.from('policy_allocations_seen')
      .select('id, entity_id, property_id, ended_date').in('id', forIds);
    if (eA) return fail(eA);
    const ids = chosen.flatMap((c) => c.accrualIds);
    const { data: offs, error: eO } = ids.length
      ? await sb.from('accrual_entries').select('allocation_id, policy_type_id, amount, category').in('id', ids)
      : { data: [] as any[], error: null };
    if (eO) return fail(eO);
    lines = (allocs ?? []).map((a: any) => {
      const mine = (offs ?? []).filter((o: any) => o.allocation_id === a.id && o.category === 'premium');
      return {
        allocationId: a.id, entityId: a.entity_id, propertyId: a.property_id,
        policyTypeId: mine[0]?.policy_type_id ?? null,
        month: `${String(a.ended_date).slice(0, 7)}-01`,
        writtenOffCents: -mine.reduce((t: number, o: any) => t + cents(o.amount), 0),
      };
    });
    if (lines.some((l) => !l.policyTypeId)) {
      const { data: p2 } = await sb.from('policies_seen').select('policy_type_id').eq('id', policyId).single();
      lines = lines.map((l) => ({ ...l, policyTypeId: l.policyTypeId ?? p2?.policy_type_id ?? null }));
    }
  }

  const { data: inst, error: eI } = await sb.from('cash_events').select('id, due_date, amount, finance_terms_id, kind')
    .eq('policy_id', policyId).in('kind', ['installment', 'full_payment']);
  if (eI) return fail(eI);
  const installments: Installment[] = (inst ?? []).map((r: any) => ({
    id: r.id, dueDate: r.due_date, amountCents: cents(r.amount), financeTermsId: r.finance_terms_id ?? null }));

  if (ended) forIds = ['cancel'];
  /* Decided again (the invoice or the check arrived, or the first guess was wrong): the earlier record for
     the same properties goes, its rows with it, and this one takes its place (owner, Nov 26 2026). */
  const { data: earlier, error: eE } = await sb.from('policy_actions_seen').select('id, accrual_ids, cash_ids, prior')
    .eq('policy_id', policyId).eq('kind', 'return_premium').is('undone_at', null);
  if (eE) return fail(eE);
  const replaced = (earlier ?? []).filter((a: any) => (a.prior?.return_for ?? []).some((x: string) => forIds.includes(x)));
  // Rows the earlier record made are not counted again in what this one starts from.
  const replacedAcc = new Set(replaced.flatMap((a: any) => a.accrual_ids ?? []));
  const replacedCash = new Set(replaced.flatMap((a: any) => a.cash_ids ?? []));

  // Not typed: what was written off (a removal) or what the carrier should return (a cancellation), as expected.
  let amount = centsOf(fd.get('amount'));
  if (amount == null && (how === 'check' || how === 'credited')) {
    if (ended) {
      const { data: p3 } = await sb.from('policies_seen').select('expected_refund').eq('id', policyId).single();
      amount = p3?.expected_refund != null ? cents(p3.expected_refund) : null;
    } else amount = lines.reduce((t, l) => t + l.writtenOffCents, 0);
  }
  const plan = planReturnPremium({ how, lines, installments: installments.filter((i) => !replacedCash.has(i.id)), date,
    cashOnly: ended, amountCents: amount, newInstallmentCents: centsOf(fd.get('new_installment')) });
  if (plan.ok === false) return { ok: false, error: plan.error };
  void replacedAcc;
  for (const a of replaced) {
    if (a.accrual_ids?.length) { const { error } = await sb.from('accrual_entries').delete().in('id', a.accrual_ids); if (error) return fail(error); }
    if (a.cash_ids?.length) { const { error } = await sb.from('cash_events').delete().in('id', a.cash_ids); if (error) return fail(error); }
    await sb.from('policy_actions').update({ undone_at: new Date().toISOString() }).eq('id', a.id);
  }

  const who = (await sb.auth.getUser()).data?.user?.id ?? null;
  const madeCash: string[] = [];
  if (plan.cash.length) {
    const { data, error } = await sb.from('cash_events').insert(plan.cash.map((c) => ({
      policy_id: policyId, due_date: c.dueDate, kind: 'refund', amount: c.amountCents / 100,
      // A check is typed from the check; a credit or re-set is worked out from the installments.
      is_computed: how !== 'check', notes: c.note, finance_terms_id: c.financeTermsId, created_by: who,
    }))).select('id');
    if (error) return fail(error);
    madeCash.push(...(data ?? []).map((r: any) => r.id));
  }
  const madeAcc: string[] = [];
  if (plan.accruals.length) {
    const memo = `Return premium ${usd(plan.returnedCents)} (${how === 'check' ? 'refund check' : how === 'credited'
      ? 'credited against installments' : 'installments re-set'}); the write-off is trued up to it.`;
    const { data, error } = await sb.from('accrual_entries').insert(plan.accruals.map((a) => ({
      policy_id: policyId, allocation_id: a.line.allocationId, entity_id: a.line.entityId, property_id: a.line.propertyId,
      policy_type_id: a.line.policyTypeId, period_month: a.month, category: 'premium',
      // More came back than was written off: a further write-off. Less: an expense kept.
      source: a.amountCents < 0 ? 'refund_writeoff' : 'cancellation_adjustment', amount: a.amountCents / 100, memo,
    }))).select('id');
    if (error) {
      if (madeCash.length) await sb.from('cash_events').delete().in('id', madeCash);
      return fail(error);
    }
    madeAcc.push(...(data ?? []).map((r: any) => r.id));
  }

  const word = how === 'check' ? 'refund check' : how === 'credited' ? 'credit against installments' : 'installments re-set';
  await sb.from('policy_actions').insert({
    policy_id: policyId, kind: 'return_premium', summary: `Return premium ${usd(plan.returnedCents)}: ${word}`,
    accrual_ids: madeAcc, cash_ids: madeCash, allocation_ids: [],
    // Which properties it settles, so each is recorded once (undo frees them again).
    prior: { return_for: forIds },
  });

  // A cancelled policy whose refund has arrived: the refund drives its write-off, as it always has. A
  // decision made at cancellation, before any money moved, records the payments only.
  if (ended && fd.get('received') === '1') {
    const f = new FormData();
    f.set('actual_refund_amount', String(plan.returnedCents / 100));
    f.set('refund_received_date', date ?? '');
    const r = await recordRefund(policyId, f);
    if (r.ok === false) return { ok: false, error: `The payments were recorded, but the refund could not be: ${r.error}` };
  }

  revalidatePath(`/policies/${policyId}`); revalidatePath('/insurance'); revalidatePath('/analytics');
  return { ok: true, message: `Return premium of ${usd(plan.returnedCents)} recorded`
    + (plan.cash.length ? ` in ${plan.cash.length} payment${plan.cash.length === 1 ? '' : 's'}` : '')
    + (plan.accruals.length ? '; the write-off is trued up to it.' : '.') };
}
