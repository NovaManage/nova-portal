'use server';

/**
 * Renewal actions added with the owner's changes of Nov 25 2026: loss runs kept on the
 * policy, a quote's exclusions confirmed with the broker, the binder checked against the
 * chosen quote, renewing two policies as one package or a package as two, a rewrite that
 * enters its new policy, and a property moved from one policy to another.
 *
 * Each asks refusal() first, as every action does, so it says plainly why not before
 * anything is touched; the database's own rules still decide.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAll } from '@/lib/permissions/server';
import { planLines, checkParts, MAX_PARTS, MAX_COMBINE, type Line } from '@/lib/renewal-package';
import { moveNote } from '@/lib/policy-removed';
import type { BindItem } from '@/lib/renewal-bind-check';
import { fileBinders, recordAgreed } from '@/lib/renewal-carry';
import { savePlanFromForm, addPropertyMidTerm } from '@/lib/actions';
import { ontoPlan } from '@/lib/renewal-onto';
import { fmtMoney, fmtDate } from '@/components/ui/format';

import type { Result as Shared } from '@/lib/actions';
/** The shared Result; a saved row's id (or ids) rides along on success. */
type Result = Shared | ({ ok: true; message?: string } & { id?: string; ids?: string[] });
const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });

function num(v: FormDataEntryValue | null): number | null {
  if (v === null || v === '') return null;
  const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
  return Number.isNaN(n) ? null : n;
}
function str(v: FormDataEntryValue | null): string | null {
  const s = v === null ? '' : String(v).trim();
  return s === '' ? null : s;
}
const me = async (sb: any) => (await sb.auth.getUser()).data?.user?.id ?? null;

/* ------------------------------------------------------------- loss runs */

/**
 * Loss runs, filed on the policy as a document of their own kind, so the next renewal and
 * anyone looking back finds them on the policy and on every earlier term. Filing them ticks
 * "loss runs in hand" on the renewal.
 */
export async function recordLossRuns(policyId: string, cycleId: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.policies.documents', 'edit'], ['insurance.renewals.work', 'edit']]);
  if (refused) return { ok: false, error: refused };
  const path = str(fd.get('storage_path'));
  if (!path) return { ok: false, error: 'Choose the loss runs file.' };
  const who = await me(sb);
  const { error } = await sb.from('policy_documents').insert({
    policy_id: policyId, kind: 'loss_runs',
    file_name: str(fd.get('file_name')), storage_path: path,
    mime_type: str(fd.get('mime_type')), byte_size: num(fd.get('byte_size')),
    notes: str(fd.get('notes')), uploaded_by: who,
  });
  if (error) return fail(error);
  if (cycleId) {
    await sb.from('renewal_tasks').update({ done_at: new Date().toISOString(), note: 'Filed on the policy' })
      .eq('cycle_id', cycleId).eq('sort', 55).is('done_at', null);
    await sb.from('renewal_events').insert({ cycle_id: cycleId, kind: 'document',
      body: `Loss runs filed on the policy: ${str(fd.get('file_name')) ?? 'file'}`, created_by: who });
  }
  revalidatePath(`/policies/${policyId}`); revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Loss runs filed on the policy.' };
}

/* ------------------------------------------------------------ bind check */

/**
 * The binder, and then the issued policy, each compared with the chosen quote and kept on it apart
 * (bind_check, policy_check): checking the issued policy used to overwrite the binder's check (owner,
 * Dec 2 2026). A check with differences is accepted only with a reason; otherwise the broker is asked
 * to correct it, and the corrected document is checked again. A quote's answers from its review are
 * already on the quote, so it is checked against what the broker confirmed. (A quote's answers to its
 * review are lib/renewal-answers.ts; "Reviewed with the broker" became the answer to "are these all
 * the exclusions".)
 */
export async function saveBindCheck(quoteId: string, check: {
  source: 'claude' | 'manual'; file_name: string | null; items: BindItem[]; accepted: boolean; note: string;
}, which: 'binder' | 'policy' = 'binder'): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.renewals.quotes', 'edit');
  if (refused) return { ok: false, error: refused };
  const problems = check.items.filter((i) => i.status === 'differs' || i.status === 'missing');
  if (check.accepted && problems.length && !check.note.trim()) {
    return { ok: false, error: 'Say why the differences are acceptable, or ask the broker to correct them.' };
  }
  const who = await me(sb);
  const saved = { ...check, items: check.items.slice(0, 80) };
  const now = new Date().toISOString();
  const { data: q, error } = await sb.from('renewal_quotes').update(which === 'policy'
    ? { policy_check: saved, policy_checked_at: now, policy_checked_by: who }
    : { bind_check: saved, bind_checked_at: now, bind_checked_by: who })
    .eq('id', quoteId).select('cycle_id').single();
  if (error) return fail(error);
  const what = which === 'policy' ? 'Issued policy' : 'Binder';
  await sb.from('renewal_events').insert({ cycle_id: q.cycle_id, quote_id: quoteId, kind: 'note',
    body: check.accepted
      ? problems.length ? `${what} checked against the quote; ${problems.length} difference${problems.length === 1 ? '' : 's'} accepted: ${check.note.trim()}`
        : `${what} checked against the quote: everything as quoted`
      : `${what} checked against the quote: ${problems.length} to correct with the broker`,
    created_by: who });
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: check.accepted ? 'Check recorded.' : 'Recorded — ask the broker to correct it.' };
}

/* ------------------------------------------------- new policies, in drafts */

/** Drafts made by a step that then failed, taken away again so nothing half made is left. */
async function dropDrafts(sb: any, ids: string[]) {
  if (ids.length) await sb.from('policies').delete().in('id', ids).eq('is_draft', true);
}

type Draft = {
  policy_number: string; carrier_id: string | null; brokerage_id: string | null;
  broker_contact_id: string | null; policy_type_id: string; effective_date: string;
  expiration_date: string; total_premium: number | null; taxes_and_fees: number | null;
  pay_type: string | null; notes: string;
};

async function draftPolicy(sb: any, d: Draft, lines: Line[]): Promise<{ id: string } | { error: string }> {
  const { data: created, error } = await sb.from('policies').insert({
    ...d, is_draft: true, status: 'active',
  }).select('id').single();
  if (error) return { error: error.message };
  if (lines.length) {
    const { error: e2 } = await sb.from('policy_allocations').insert(lines.map((l) => ({ ...l, policy_id: created.id })));
    if (e2) {
      // Nothing half made: the draft goes again (it has posted nothing).
      await sb.from('policies').delete().eq('id', created.id).eq('is_draft', true);
      return { error: `The new policy could not be entered: ${e2.message}` };
    }
  }
  return { id: created.id };
}

async function oldPolicies(sb: any, ids: string[]) {
  const { data, error } = await sb.from('policies_seen')
    .select('*, policy_types(code, name), policy_allocations:policy_allocations_seen(entity_id, property_id, premium, ended_date, properties(name))')
    .in('id', ids);
  if (error) throw new Error(error.message);
  return (data ?? []) as any[];
}

const current = (p: any): Line[] => (p.policy_allocations ?? []).filter((a: any) => !a.ended_date)
  .map((a: any) => ({ entity_id: a.entity_id, property_id: a.property_id, premium: a.premium == null ? null : Number(a.premium) }));

/** The chosen quote's carrier and broker, when the new policy comes out of a renewal. */
async function chosenOf(sb: any, cycleId: string | null) {
  if (!cycleId) return null;
  const { data: c } = await sb.from('renewal_cycles_seen')
    .select('id, policy_id, stage, chosen_quote_id, renewal_quotes(*)').eq('id', cycleId).single();
  const q = ((c as any)?.renewal_quotes ?? []).find((x: any) => x.id === c?.chosen_quote_id) ?? null;
  return { cycle: c as any, quote: q };
}

async function markBound(sb: any, cycle: any) {
  if (cycle && !['bound', 'binder_received', 'policy_received'].includes(cycle.stage)) {
    await sb.from('renewal_cycles').update({ stage: 'bound' }).eq('id', cycle.id);
  }
}

/** Another policy's open renewal ends when its cover goes into the package. */
async function closeOtherRenewals(sb: any, policyIds: string[], into: string, who: string | null) {
  const { data: open } = await sb.from('renewal_cycles_seen').select('id, policy_id')
    .in('policy_id', policyIds).is('closed_at', null).neq('stage', 'abandoned');
  for (const c of open ?? []) {
    await sb.from('renewal_cycles').update({ stage: 'policy_received', closed_at: new Date().toISOString(),
      decision_note: `Renewed in ${into}` }).eq('id', c.id);
    await sb.from('renewal_events').insert({ cycle_id: c.id, kind: 'decision', body: `Renewed in ${into}`, created_by: who });
  }
}

const NEEDS: Array<[string, 'edit']> = [['insurance.policies.details', 'edit'], ['insurance.policies.money', 'edit']];

/**
 * Policies renew as one (owner, Nov 25 2026; any policies, any properties, since Dec 14 2026: Berkley's two
 * GL policies with nothing in common became one GL policy). This policy, every other policy taken in whole,
 * and the properties brought in from a policy taken in part, go on one new draft, its premium spread in the
 * old proportions. Each policy taken in whole links to it as a consolidation and its open renewal closes as
 * renewed in it; a policy that gives only some properties links as a property move and its renewal goes on
 * for the rest (its new policy is entered without them).
 *
 * The other policies come from the form (with_<i>_policy, with_<i>_props for some properties only), or, from
 * an older caller, as the rest of policyIds, taken whole.
 */
export async function renewAsPackage(cycleId: string | null, policyIds: string[], fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, cycleId ? [...NEEDS, ['insurance.renewals.work', 'edit']] : NEEDS);
  if (refused) return { ok: false, error: refused };
  const selfId = policyIds[0];
  const typed: { policy_id: string; property_ids: string[] | null }[] = fd.has('with_0_policy')
    ? Array.from({ length: MAX_COMBINE }, (_, i) => ({ policy_id: str(fd.get(`with_${i}_policy`)) ?? '',
      property_ids: fd.getAll(`with_${i}_props`).map(String).filter(Boolean) })).filter((e) => e.policy_id)
      .map((e) => ({ ...e, property_ids: e.property_ids.length ? e.property_ids : null }))
    : policyIds.slice(1).filter(Boolean).map((id) => ({ policy_id: id, property_ids: null }));
  const ids = [...new Set([selfId, ...typed.map((e) => e.policy_id)].filter(Boolean))];
  if (ids.length < 2) return { ok: false, error: 'Pick the other policy it renews together with.' };
  const typeId = str(fd.get('policy_type_id'));
  const eff = str(fd.get('effective_date')); const exp = str(fd.get('expiration_date'));
  const number = str(fd.get('policy_number'));
  if (!typeId || !eff || !exp || !number) return { ok: false, error: 'The new policy needs its kind, policy number and dates.' };

  let olds: any[];
  try { olds = await oldPolicies(sb, ids); } catch (e: any) { return fail(e); }
  if (olds.length !== ids.length) return { ok: false, error: 'One of the policies could not be read.' };
  const partOf = new Map(typed.filter((e) => e.property_ids).map((e) => [e.policy_id, e.property_ids!]));
  // A policy giving only some properties: each named one has to be on it, and naming them all takes it whole.
  for (const [pid, props] of [...partOf]) {
    const o = olds.find((x) => x.id === pid);
    const own = new Set(current(o).map((l) => l.property_id).filter(Boolean));
    if (props.some((x) => !own.has(x))) return { ok: false, error: `A property named is not on ${o.policy_number}.` };
    if (props.length >= own.size) partOf.delete(pid);
  }
  const whole = olds.filter((p) => !partOf.has(p.id));
  const partial = olds.filter((p) => partOf.has(p.id));
  const { count } = await sb.from('policy_links').select('id', { count: 'exact', head: true })
    .in('predecessor_id', whole.map((p) => p.id)).neq('kind', 'property_move');
  if (count) return { ok: false, error: 'One of these policies is already renewed — open its new policy instead.' };

  const ch = await chosenOf(sb, cycleId);
  const lead = olds.find((p) => p.id === (ch?.cycle?.policy_id ?? selfId)) ?? olds[0];
  const premium = num(fd.get('total_premium')) ?? (ch?.quote?.premium != null ? Number(ch.quote.premium) : null);
  const taken = (p: any) => (partOf.has(p.id) ? current(p).filter((l) => partOf.get(p.id)!.includes(l.property_id ?? '')) : current(p));
  const lines = planLines(olds.flatMap(taken), premium);
  const who = await me(sb);
  const nameOf = (p: any, id: string) => (p.policy_allocations ?? []).find((a: any) => a.property_id === id)?.properties?.name ?? 'a property';
  const movedWords = (p: any) => partOf.get(p.id)!.map((id) => nameOf(p, id)).join(', ');
  const made = await draftPolicy(sb, {
    policy_number: number,
    carrier_id: str(fd.get('carrier_id')) ?? ch?.quote?.carrier_id ?? lead.carrier_id,
    brokerage_id: ch?.quote?.brokerage_id ?? lead.brokerage_id,
    broker_contact_id: ch?.quote ? ch.quote.broker_contact_id : lead.broker_contact_id,
    policy_type_id: typeId, effective_date: eff, expiration_date: exp,
    total_premium: premium, taxes_and_fees: num(fd.get('taxes_and_fees')),
    pay_type: str(fd.get('pay_type')) ?? lead.pay_type,
    notes: `Renews ${whole.map((p) => `${p.policy_number} (${p.policy_types?.code ?? ''})`).join(' and ')} as one policy`
      + (partial.length ? `, with ${partial.map((p) => `${movedWords(p)} from ${p.policy_number}`).join(' and ')}.` : '.'),
  }, lines);
  if ('error' in made) return { ok: false, error: made.error };

  const { error: eLink } = await sb.from('policy_links').insert([
    ...whole.map((p) => ({
      predecessor_id: p.id, successor_id: made.id, kind: 'consolidation', effective_date: eff,
      note: `Renewed together as one policy with ${olds.filter((x) => x.id !== p.id).map((x) => x.policy_number).join(', ')}`,
      created_by: who,
    })),
    // Some properties only: a move, not a renewal, so that policy's own chain and renewal go on.
    ...partial.map((p) => ({
      predecessor_id: p.id, successor_id: made.id, kind: 'property_move', effective_date: eff,
      note: `${movedWords(p)} moved onto this policy, renewed together with ${lead.policy_number}`, created_by: who,
    })),
  ]);
  if (eLink) { await dropDrafts(sb, [made.id]); return fail(eLink); }
  await markBound(sb, ch?.cycle);
  // The binder and what was agreed go onto the new policy (owner, Dec 2 2026).
  const carried = ch?.cycle?.id ? [await fileBinders(sb, ch.cycle.id), await recordAgreed(sb, ch.cycle.id)].filter(Boolean).join(' ') : '';
  await closeOtherRenewals(sb, whole.filter((p) => p.id !== lead.id).map((p) => p.id), `${number}, together with ${lead.policy_number}`, who);
  /* A policy that gave some properties: its renewal is told, and its new policy is entered without them
     (the renewal page leaves them unticked). One still running past the new start still insures them:
     say so, since taking them off mid-term is money (a return premium) and is done on its own page. */
  const overlap: string[] = [];
  for (const p of partial) {
    const { data: open } = await sb.from('renewal_cycles_seen').select('id').eq('policy_id', p.id).is('closed_at', null).neq('stage', 'abandoned');
    for (const c of (open ?? []) as any[]) {
      await sb.from('renewal_events').insert({ cycle_id: c.id, kind: 'decision', created_by: who,
        body: `${movedWords(p)} renewed on ${number} from ${fmtDate(eff)}, together with ${lead.policy_number}; this renewal goes on for the other properties.` });
    }
    if (p.expiration_date > eff) overlap.push(`${p.policy_number} runs to ${fmtDate(p.expiration_date)}: take ${movedWords(p)} off it from ${fmtDate(eff)} on its page, so they are not insured twice.`);
  }

  // The same for one taken in whole before its own end, as a master policy does mid-term.
  for (const p of whole) {
    if (p.expiration_date > eff) overlap.push(`${p.policy_number} runs to ${fmtDate(p.expiration_date)}: cancel it from ${fmtDate(eff)} on its page, so nothing is insured twice.`);
  }

  for (const p of olds) revalidatePath(`/policies/${p.id}`);
  revalidatePath('/policies'); revalidatePath('/renewals', 'layout'); revalidatePath('/insurance');
  const planned = await savePlanFromForm(made.id, fd);
  return { ok: true, id: made.id, message: `${number} entered as a draft, linked to ${olds.length} policies.`
    + (planned ? ` But ${planned}` : ' Finish it on its own page.') + (carried ? ` ${carried}` : '')
    + (overlap.length ? ` ${overlap.join(' ')}` : '') };
}

/**
 * A package renews as separate policies: a property and a liability policy as a rule, each with its
 * own carrier (owner, Dec 10 2026), and a third or fourth kind when the offer has one. Each new draft
 * carries the package's properties, with its own premium spread in the package's proportions, and
 * links back to the package as a split. Any policy can also be divided by its properties (owner, Dec 14
 * 2026: kept apart so a loss at one location is not charged to the others): each new policy, of the
 * same kind or not, carries the properties ticked for it, and two of one kind never share one.
 */
export async function renewAsSeparate(cycleId: string | null, policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, cycleId ? [...NEEDS, ['insurance.renewals.work', 'edit']] : NEEDS);
  if (refused) return { ok: false, error: refused };
  const eff = str(fd.get('effective_date')); const exp = str(fd.get('expiration_date'));
  if (!eff || !exp) return { ok: false, error: 'Give the new policies their dates.' };

  let old: any;
  try { [old] = await oldPolicies(sb, [policyId]); } catch (e: any) { return fail(e); }
  if (!old) return { ok: false, error: 'The policy could not be read.' };
  const { count } = await sb.from('policy_links').select('id', { count: 'exact', head: true })
    .eq('predecessor_id', policyId).neq('kind', 'property_move');
  if (count) return { ok: false, error: 'This policy is already renewed — open its new policy instead.' };

  const n = Math.min(Math.max(Number(fd.get('part_count')) || 2, 2), MAX_PARTS);
  // Divided by its properties (owner, Dec 14 2026), each new policy carries the ones ticked for it.
  const byProperty = fd.get('parts_by_property') === '1';
  const parts = Array.from({ length: n }, (_, i) => ({
    typeId: str(fd.get(`p${i}_policy_type_id`)), number: str(fd.get(`p${i}_policy_number`)),
    carrier: str(fd.get(`p${i}_carrier_id`)), premium: num(fd.get(`p${i}_total_premium`)),
    props: byProperty ? fd.getAll(`p${i}_props`).map(String).filter(Boolean) : null,
  }));
  if (parts.some((p) => !p.typeId || !p.number)) return { ok: false, error: 'Each new policy needs its kind and policy number.' };
  // Two of one kind must not carry the same property, and every property goes on one of them.
  const own = [...new Set(current(old).map((l) => l.property_id).filter(Boolean))] as string[];
  const checked = checkParts(parts.map((p) => ({ type_code: p.typeId, premium: p.premium ?? 0, property_ids: p.props })),
    own.length ? own : undefined);
  if ('error' in checked) return { ok: false, error: checked.error };
  const carries = (i: number) => checked.parts[i].property_ids;

  const ch = await chosenOf(sb, cycleId);
  const who = await me(sb);
  const ids: string[] = [];
  for (const [i, p] of parts.entries()) {
    const mine = carries(i);
    const made = await draftPolicy(sb, {
      policy_number: p.number!, carrier_id: p.carrier ?? ch?.quote?.carrier_id ?? old.carrier_id,
      brokerage_id: ch?.quote?.brokerage_id ?? old.brokerage_id,
      broker_contact_id: ch?.quote ? ch.quote.broker_contact_id : old.broker_contact_id,
      policy_type_id: p.typeId!, effective_date: eff, expiration_date: exp,
      total_premium: p.premium, taxes_and_fees: null, pay_type: str(fd.get('pay_type')) ?? old.pay_type,
      notes: `Renewing ${old.policy_number} as separate policies${byProperty ? ', divided by property' : ''}.`,
    }, planLines(current(old).filter((l) => !mine || mine.includes(l.property_id ?? '')), p.premium));
    if ('error' in made) { await dropDrafts(sb, ids); return { ok: false, error: made.error }; }
    ids.push(made.id);
  }
  const { error: eLink } = await sb.from('policy_links').insert(ids.map((id, i) => ({
    predecessor_id: policyId, successor_id: id, kind: 'split', effective_date: eff,
    note: `Renewed as separate policies${byProperty ? ' divided by property' : ''}: ${parts.map((p) => p.number).join(' and ')}`, created_by: who,
  })));
  if (eLink) { await dropDrafts(sb, ids); return fail(eLink); }
  await markBound(sb, ch?.cycle);
  const carried = ch?.cycle?.id ? [await fileBinders(sb, ch.cycle.id), await recordAgreed(sb, ch.cycle.id)].filter(Boolean).join(' ') : '';

  revalidatePath(`/policies/${policyId}`); revalidatePath('/policies'); revalidatePath('/renewals', 'layout'); revalidatePath('/insurance');
  return { ok: true, ids, id: ids[0], message: `Entered as ${parts.length === 2 ? 'two' : parts.length} drafts, ${parts.map((p) => p.number).join(' and ')}, each linked to ${old.policy_number}.`
    + (carried ? ` ${carried}` : '') };
}

/**
 * The new policy a rewrite moves to, entered as a draft with the new carrier and linked to the old
 * one as its rewrite, so each leads to the other. Called once the rewrite itself is recorded.
 */
export async function draftRewrite(policyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [...NEEDS, ['insurance.end_policy', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const carrier = str(fd.get('new_carrier_id'));
  const number = str(fd.get('new_policy_number'));
  const eff = str(fd.get('cancellation_date'));
  if (!carrier || !number || !eff) return { ok: false, error: 'The new policy needs its carrier, number and start date.' };
  let old: any;
  try { [old] = await oldPolicies(sb, [policyId]); } catch (e: any) { return fail(e); }
  if (!old) return { ok: false, error: 'The policy could not be read.' };
  if (carrier === old.carrier_id) return { ok: false, error: 'A rewrite moves to a different carrier — this is the carrier it has now.' };
  const premium = num(fd.get('new_total_premium'));
  const exp = str(fd.get('new_expiration_date')) ?? (() => {
    const d = new Date(`${eff}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10);
  })();
  const made = await draftPolicy(sb, {
    policy_number: number, carrier_id: carrier,
    brokerage_id: str(fd.get('new_brokerage_id')) ?? old.brokerage_id,
    broker_contact_id: fd.has('new_brokerage_id') ? null : old.broker_contact_id,
    policy_type_id: old.policy_type_id, effective_date: eff, expiration_date: exp,
    total_premium: premium, taxes_and_fees: null, pay_type: old.pay_type,
    notes: `Rewrite of ${old.policy_number} with a new carrier from ${eff}.`,
  }, planLines(current(old), premium));
  if ('error' in made) return { ok: false, error: made.error };
  const { error: eLink } = await sb.from('policy_links').insert({
    predecessor_id: policyId, successor_id: made.id, kind: 'rewrite', effective_date: eff,
    note: `Rewritten with a new carrier from ${eff}`, created_by: await me(sb),
  });
  if (eLink) { await dropDrafts(sb, [made.id]); return fail(eLink); }
  revalidatePath('/policies'); revalidatePath(`/policies/${policyId}`);
  return { ok: true, id: made.id, message: `New policy ${number} drafted with the new carrier, linked to ${old.policy_number}.` };
}

/**
 * A property moved from one policy onto another mid-term: the two are linked, so each leads to
 * the other, and both histories show it. Not a renewal (v_policy_chain leaves it out).
 *
 * Two policies have one link. When one already renews, rewrites or replaces the other, that link
 * stays: a property added to a renewal from the policy it renews used to turn "renewed as" into
 * "a property moved", so the renewal read as having no new policy and could not close (Dec 29 2026).
 */
export async function linkPropertyMove(fromPolicyId: string, toPolicyId: string, propertyName: string,
  on: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.policies.details', 'edit');
  if (refused) return { ok: false, error: refused };
  if (!fromPolicyId || fromPolicyId === toPolicyId) return { ok: true };
  const { data: made, error } = await sb.from('policy_links').upsert({
    predecessor_id: fromPolicyId, successor_id: toPolicyId, kind: 'property_move', effective_date: on,
    note: moveNote(null, propertyName), created_by: await me(sb),
  }, { onConflict: 'predecessor_id,successor_id', ignoreDuplicates: true }).select('kind');
  if (error) return fail(error);
  if (!made?.length) {
    const { data: was, error: e2 } = await sb.from('policy_links').select('kind, note')
      .eq('predecessor_id', fromPolicyId).eq('successor_id', toPolicyId).maybeSingle();
    if (e2) return fail(e2);
    // A second property moved between the same two: named on the same link, beside the first.
    const note = was?.kind === 'property_move' ? moveNote(was.note, propertyName) : null;
    if (note) {
      const { error: e3 } = await sb.from('policy_links').update({ note })
        .eq('predecessor_id', fromPolicyId).eq('successor_id', toPolicyId).eq('kind', 'property_move');
      if (e3) return fail(e3);
    }
  }
  revalidatePath(`/policies/${fromPolicyId}`); revalidatePath(`/policies/${toPolicyId}`);
  return { ok: true, message: 'The two policies are linked.' };
}

/* -------------------------------------------- not renewed: another policy covers it */

/**
 * The renewal ends because another policy already carries this one's cover (owner, Nov 26 2026):
 * Willard's umbrella was not renewed, its cover went onto the excess policy. This policy links to
 * that one as combined into it, so each history leads to the other, and the renewal closes saying
 * why. Nothing about money changes: this policy ends at its expiry as any policy does, and the other
 * keeps its own premium (record an endorsement there if the carrier charged for the added cover).
 */
export async function renewalCoveredBy(cycleId: string, otherPolicyId: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.renewals.work', 'edit'], ['insurance.policies.details', 'edit']]);
  if (refused) return { ok: false, error: refused };
  if (!otherPolicyId) return { ok: false, error: 'Pick the policy that now carries this cover.' };
  const { data: cycle, error: e1 } = await sb.from('renewal_cycles_seen')
    .select('id, policy_id, expiration_date, closed_at, policies:policies_seen(policy_number)').eq('id', cycleId).maybeSingle();
  if (e1) return fail(e1);
  if (!cycle) return { ok: false, error: 'The renewal could not be read.' };
  if ((cycle as any).closed_at) return { ok: false, error: 'This renewal is already closed. Reopen it first.' };
  if ((cycle as any).policy_id === otherPolicyId) return { ok: false, error: 'Pick another policy, not this one.' };
  const { data: other, error: e2 } = await sb.from('policies_seen').select('id, policy_number, expiration_date').eq('id', otherPolicyId).maybeSingle();
  if (e2) return fail(e2);
  if (!other) return { ok: false, error: 'That policy could not be read.' };
  // The cover has to carry on somewhere: a policy that ends by the time this one does carries nothing on
  // (XS20000552 was pointed at XL 1000417B, which had expired too; Nov 30 2026).
  if (other.expiration_date <= (cycle as any).expiration_date) {
    return { ok: false, error: `${other.policy_number} ends by the time this policy does, so it can't carry the cover on. `
      + 'If both are being replaced by one new policy, use Renew together with another policy, as one.' };
  }
  const who = await me(sb);
  const mine = (cycle as any).policies?.policy_number ?? 'This policy';

  const { error: eLink } = await sb.from('policy_links').upsert({
    predecessor_id: (cycle as any).policy_id, successor_id: other.id, kind: 'consolidation',
    effective_date: (cycle as any).expiration_date,
    note: `Not renewed: ${mine}'s cover continues on ${other.policy_number}`, created_by: who,
  }, { onConflict: 'predecessor_id,successor_id' });
  if (eLink) return fail(eLink);
  const { error: eCycle } = await sb.from('renewal_cycles').update({
    stage: 'abandoned', cancelled_reason: `Not renewed: covered by ${other.policy_number}`, closed_at: new Date().toISOString(),
  }).eq('id', cycleId);
  if (eCycle) return fail(eCycle);
  await sb.from('renewal_events').insert({ cycle_id: cycleId, kind: 'decision',
    body: `Not renewed: its cover continues on ${other.policy_number}`, created_by: who });

  revalidatePath(`/policies/${(cycle as any).policy_id}`); revalidatePath(`/policies/${other.id}`);
  revalidatePath('/renewals', 'layout'); revalidatePath('/insurance');
  return { ok: true, message: `Renewal closed. ${mine} and ${other.policy_number} are linked, so each history leads to the other.` };
}

/* -------------------------------------------- the chance to beat: their answer */

/**
 * The current broker's answer that they can't beat a cheaper quote (owner, Dec 2 2026): the chance-to-beat
 * line is ticked with their words, and the answer is kept as their reply on their quote, so the email asking
 * them is no longer due a follow-up. Beating it is recorded by updating their quote, as before.
 */
export async function matchAnswered(cycleId: string, quoteId: string, note: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.renewals.work', 'edit');
  if (refused) return { ok: false, error: refused };
  const words = note.trim() || 'They can’t beat it';
  // The quote is this open renewal's current broker's (owner's reviewers, Dec 2 2026: any quote id was taken).
  const { data: q } = await sb.from('renewal_quotes').select('id, cycle_id, is_incumbent, brokerage_id').eq('id', quoteId).maybeSingle();
  const { data: c } = await sb.from('renewal_cycles_seen').select('id, closed_at').eq('id', cycleId).maybeSingle();
  if (!q || !c || q.cycle_id !== cycleId) return { ok: false, error: 'That quote is not on this renewal.' };
  if (c.closed_at) return { ok: false, error: 'This renewal is closed.' };
  const who = await me(sb);
  const { data: t, error } = await sb.from('renewal_tasks').update({ done_at: new Date().toISOString(), done_by: who, note: words })
    .eq('cycle_id', cycleId).eq('sort', 100).select('id');
  if (error) return fail(error);
  if (!t?.length) return { ok: false, error: 'The renewal’s checklist has no chance-to-beat line to tick.' };
  await sb.from('renewal_events').insert({ cycle_id: cycleId, quote_id: quoteId, kind: 'email_in', body: `Can’t beat it: ${words}`,
    created_by: who });
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Recorded: they can’t beat it.' };
}

/* -------------------------- renewed by adding it to a policy already in force */

/**
 * The expiring policy was not renewed: the carrier added its properties to a policy already in force
 * (owner, Dec 2 2026: 2-8 Baldwin's Ace policy onto Lexington 019000417-01). One step, from the renewal
 * or from the policy taking it on: each property goes on that policy from the day the old one ended,
 * at the endorsement's premium (Add a property mid-term, so the money is handled exactly as it is there),
 * then the old policy's renewal closes as covered by it and the two are linked (renewalCoveredBy).
 *
 * Everything is checked before anything is written (lib/renewal-onto). The properties go on first:
 * that is the money, and it undoes itself if it fails. If closing the renewal then fails, the
 * properties stay on and the message says what is left to do, rather than taking the money back out.
 */
export async function continueOnPolicy(oldPolicyId: string, targetPolicyId: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.policies', 'edit'], ['insurance.policies.details', 'edit'],
    ['insurance.renewals.work', 'edit']]);
  if (refused) return { ok: false, error: refused };
  if (!oldPolicyId || !targetPolicyId) return { ok: false, error: 'Pick the policy that took the property on.' };

  const cols = 'id, policy_number, effective_date, expiration_date, is_draft, status, pay_type, policy_types(code), '
    + 'policy_allocations:policy_allocations_seen(property_id, ended_date, properties(name))';
  const [{ data: oldRow, error: e1 }, { data: targetRow, error: e2 }, { data: cycles, error: e3 }] = await Promise.all([
    sb.from('policies_seen').select(cols).eq('id', oldPolicyId).maybeSingle(),
    sb.from('policies_seen').select(cols).eq('id', targetPolicyId).maybeSingle(),
    sb.from('renewal_cycles_seen').select('id').eq('policy_id', oldPolicyId).is('closed_at', null),
  ]);
  if (e1 || e2 || e3) return fail(e1 ?? e2 ?? e3);
  const old = oldRow as any, target = targetRow as any;
  if (!old || !target) return { ok: false, error: 'One of the policies could not be read.' };

  const live = (p: any) => (p.policy_allocations ?? []).filter((a: any) => !a.ended_date && a.property_id);
  const properties = [...new Map(live(old).map((a: any) =>
    [a.property_id, { propertyId: a.property_id, name: a.properties?.name ?? 'A property' }])).values()] as
    { propertyId: string; name: string }[];
  const from = typeof fd.get('effective_date') === 'string' ? String(fd.get('effective_date')) || null : null;
  const plan = ontoPlan({
    old: { ...old, code: old.policy_types?.code ?? null },
    target: { ...target, code: target.policy_types?.code ?? null, propertyIds: live(target).map((a: any) => a.property_id) },
    from, properties,
    premiums: Object.fromEntries(properties.map((p) => [p.propertyId, fd.get(`premium_${p.propertyId}`) as string | null])),
    financeChoice: (fd.get('finance_choice') as string | null) ?? null,
  });
  if ('error' in plan) return { ok: false, error: plan.error };

  // 1. Each property onto the other policy, through the one path that adds a property mid-term.
  const added: string[] = [];
  for (const line of plan.lines) {
    const one = new FormData();
    one.set('property_id', line.propertyId);
    one.set('effective_date', from!);
    one.set('premium', String(line.premium));
    for (const [k, v] of fd.entries()) if (k === 'finance_choice' || k.startsWith('fin_')) one.set(k, v);
    const r = await addPropertyMidTerm(targetPolicyId, one);
    if (!r.ok) {
      return { ok: false, error: (added.length ? `${added.join(', ')} went on ${target.policy_number}, but ` : '')
        + `${line.name} could not be added: ${(r as any).error}` + (added.length ? ' The renewal is still open.' : '') };
    }
    added.push(line.name);
  }

  // 2. The renewal closes as not renewed, its cover on the other policy; or, with none open, just the link.
  const who = await me(sb);
  const what = `${added.join(', ')} added to ${target.policy_number} from ${fmtDate(from)} by endorsement`;
  const open = (cycles ?? [])[0] as any;
  if (open) {
    const r = await renewalCoveredBy(open.id, targetPolicyId);
    if (!r.ok) {
      return { ok: false, error: `${what}, but the renewal could not be closed: ${(r as any).error} `
        + 'Close it from the renewal with “Not renewing: another policy carries this cover”.' };
    }
    await sb.from('renewal_events').insert({ cycle_id: open.id, kind: 'decision', body: `${what}.`, created_by: who });
  } else {
    const { error: eLink } = await sb.from('policy_links').upsert({
      predecessor_id: oldPolicyId, successor_id: targetPolicyId, kind: 'consolidation', effective_date: old.expiration_date,
      note: `Not renewed: ${old.policy_number}'s cover continues on ${target.policy_number}`, created_by: who,
    }, { onConflict: 'predecessor_id,successor_id' });
    if (eLink) return { ok: false, error: `${what}, but the two policies could not be linked: ${eLink.message}` };
  }

  revalidatePath(`/policies/${oldPolicyId}`); revalidatePath(`/policies/${targetPolicyId}`);
  revalidatePath('/renewals', 'layout'); revalidatePath('/insurance');
  const total = plan.lines.reduce((a, l) => a + Math.round(l.premium * 100), 0) / 100;
  const restated = fd.get('finance_choice') === 'existing'
    ? ` Then open ${target.policy_number}’s Terms and enter the lender’s restated figures.` : '';
  return { ok: true, message: `${what} for ${fmtMoney(total)}. `
    + (open ? `${old.policy_number}’s renewal is closed as not renewed; ` : '')
    + `the two policies are linked.${restated}` };
}
