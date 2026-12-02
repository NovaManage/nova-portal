'use server';

/**
 * Learning from the renewals (owner, Dec 2 2026), on Setup › What our renewals show.
 *
 * "Look again" reads every renewal and quote recorded in the portal, works out the facts and the changes
 * they plainly point to (lib/renewal-learning), and asks Claude to read the same facts with the reasons
 * people gave: how Nova chooses, what it accepts short of what it asks, what it keeps asking brokers, and
 * what in Our standards should change, be added or go. It is kept as one row (renewal_learnings), and each
 * suggestion waits for a person to apply it (which changes Our standards) or dismiss it. Nothing changes
 * by itself.
 *
 * No policy's premium in dollars goes to Claude, only percentages (AI prompts never carry a policy's own
 * premium). With the AI budget off or spent, the rules' suggestions are kept alone, and the page says so.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAll } from '@/lib/permissions/server';
import { ask, AiUnavailable } from '@/lib/ai';
import { bindProblems } from '@/lib/renewal-bind-check';
import { learnFacts, ruleSuggestions, mergeSuggestions, type LearnCycle, type Suggestion } from '@/lib/renewal-learning';
import { LEARNING_SYSTEM, LEARNING_SCHEMA, learningText, suggestionsFromRaw, type SuggestionRaw } from '@/lib/renewal-ai-prompts';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });

/** Every renewal with its quotes, in pages (a read stops at a thousand rows). */
async function readCycles(sb: any): Promise<LearnCycle[]> {
  const out: LearnCycle[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await sb.from('renewal_cycles_seen')
      .select(`id, closed_at, stage, chosen_quote_id, decision_note, incumbent_premium,
        policies:policies_seen!renewal_cycles_policy_id_fkey(carrier_id, policy_type_id, policy_types(name)),
        renewal_quotes(id, is_incumbent, status, premium, carrier_id, additional_insured, coverage, bind_check, policy_check,
          quote_standards(standard_id, status), quote_sublimits(sublimit_id, amount), quote_exclusions(exclusion_id),
          quote_review_answers(point_key, outcome, note))`)
      // A stable order to page by: the date alone is not unique, and a page could skip or repeat a renewal.
      .order('expiration_date').order('id').range(from, from + 499);
    if (error) throw error;
    for (const c of data ?? []) {
      const pol: any = (c as any).policies;
      out.push({
        id: c.id, policy_type: pol?.policy_types?.name ?? null, policy_type_id: pol?.policy_type_id ?? null,
        closed: !!c.closed_at, abandoned: c.stage === 'abandoned',
        expiring_premium: c.incumbent_premium == null ? null : Number(c.incumbent_premium),
        chosen_id: c.chosen_quote_id, decision_note: c.decision_note,
        quotes: ((c as any).renewal_quotes ?? []).map((q: any) => ({
          id: q.id, is_incumbent: q.is_incumbent, status: q.status,
          price: q.premium == null ? null : Number(q.premium),
          carrier_changed: !!q.carrier_id && !!pol?.carrier_id && q.carrier_id !== pol.carrier_id,
          standards: (q.quote_standards ?? []).map((x: any) => ({ id: x.standard_id, status: x.status })),
          sublimits: (q.quote_sublimits ?? []).map((x: any) => ({ id: x.sublimit_id, amount: x.amount == null ? null : Number(x.amount) })),
          exclusions: (q.quote_exclusions ?? []).map((x: any) => x.exclusion_id),
          additional_insured: q.additional_insured, coverage: q.coverage,
          answers: q.quote_review_answers ?? [],
          // Differences accepted on the binder or the issued policy, with the reason given.
          bind_problems: [q.bind_check, q.policy_check].filter((k: any) => k?.accepted)
            .flatMap((k: any) => bindProblems(k.items ?? []).map((i) => ({ item: i.item, note: k.note ?? null }))),
        })),
      });
    }
    if ((data ?? []).length < 500) break;
  }
  return out;
}


export async function learnFromRenewals(): Promise<Result> {
  const sb = await supabaseServer();
  // It changes nothing but its own record, yet it reads every renewal's quotes: those must be theirs to see.
  const refused = await refusalAll(sb, [['insurance.renewals.standards', 'edit'], ['insurance.renewals.quotes', 'view'],
    ['insurance.renewals.work', 'view']]);
  if (refused) return { ok: false, error: refused };

  let cycles: LearnCycle[];
  try { cycles = await readCycles(sb); } catch (e) { return fail(e); }
  const [{ data: stds }, { data: subs }, { data: excl }] = await Promise.all([
    sb.from('coverage_standards').select('id, name, severity, requirement, policy_type_ids').eq('active', true),
    sb.from('sublimits').select('id, name, minimum_amount, policy_type_ids').eq('active', true),
    sb.from('exclusions').select('id, name, stance, policy_type_ids').eq('active', true),
  ]);
  const ours = {
    standards: (stds ?? []) as any[],
    sublimits: (subs ?? []).map((s: any) => ({ ...s, minimum_amount: s.minimum_amount == null ? null : Number(s.minimum_amount) })),
    exclusions: (excl ?? []) as any[],
  };
  const facts = learnFacts(cycles, ours);
  const rules = ruleSuggestions(facts);
  /* What was dismissed before, with the reason, is not suggested again: the next look carries the decision
     (a dismissed change comes back only if someone looks again after taking the dismissal away). */
  const { data: last } = await sb.from('renewal_learnings').select('suggestions').order('made_at', { ascending: false }).limit(1).maybeSingle();
  const dismissed = ((last?.suggestions ?? []) as any[]).filter((x) => x.status === 'dismissed');
  const sameAs = (a: any, b: any) => a.kind === b.kind && (a.target_id ?? a.name.toLowerCase()) === (b.target_id ?? b.name.toLowerCase());

  let summary: string | null = null;
  let claude: Suggestion[] = [];
  let model: string | null = null;
  let cost: number | null = null;
  let aiNote: string | null = null;
  // Claude is asked only with Edit on reading quotes with AI, as every other read of renewals is.
  const noAi = await refusalAll(sb, [['insurance.renewals_ai', 'allow']]);
  if (noAi) aiNote = noAi;
  else if (facts.quotes === 0) aiNote = 'No quotes are recorded yet, so there is nothing for Claude to read.';
  else {
    try {
      const res = await ask<{ summary: string; suggestions: SuggestionRaw[] }>({
        purpose: 'renewal_learning', ref: { table: 'renewal_learnings', id: null }, maxTokens: 4000, effort: 'medium',
        system: LEARNING_SYSTEM, content: [{ type: 'text', text: learningText(ours, facts, dismissed) }], schema: LEARNING_SCHEMA,
      });
      summary = res.data.summary;
      model = res.model; cost = res.cost;
      // An id Claude made up, or a value that isn't one of ours, is not acted on (lib/renewal-ai-prompts).
      claude = suggestionsFromRaw(res.data.suggestions ?? [], ours);
    } catch (e: any) {
      aiNote = e instanceof AiUnavailable ? `Claude was not asked: ${e.message}` : `Claude could not read them: ${e?.message ?? e}`;
    }
  }

  const who = (await sb.auth.getUser()).data?.user?.id ?? null;
  const { error } = await sb.from('renewal_learnings').insert({
    made_by: who, renewals: facts.renewals, quotes: facts.quotes, facts,
    summary: summary ?? aiNote, model, cost,
    suggestions: mergeSuggestions(rules, claude).map((x) => {
      const was = dismissed.find((d) => sameAs(d, x));
      return was ? { ...x, status: 'dismissed', note: was.note, decided_at: was.decided_at, decided_by: was.decided_by } : x;
    }),
  });
  if (error) return fail(error);
  revalidatePath('/manage');
  const n = rules.length + claude.length;
  return { ok: true, message: `Read ${facts.renewals} renewal${facts.renewals === 1 ? '' : 's'}: ${n ? `${n} suggestion${n === 1 ? '' : 's'}` : 'nothing to change'}.` };
}

/**
 * Applies a suggestion to Our standards, or dismisses it with the reason. Applying changes only what the
 * suggestion names (a standard's must/want, an exclusion's stance, a sub-limit's minimum, or adds one);
 * a process note is marked done and changes nothing.
 */
export async function decideSuggestion(learningId: string, suggestionId: string, apply: boolean, note: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.renewals.standards', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: l, error } = await sb.from('renewal_learnings').select('suggestions').eq('id', learningId).single();
  if (error) return fail(error);
  const list: Suggestion[] = (l.suggestions ?? []) as Suggestion[];
  const s = list.find((x) => x.id === suggestionId);
  if (!s) return { ok: false, error: 'That suggestion is no longer there.' };
  if (s.status && s.status !== 'open') return { ok: false, error: 'It has been decided already.' };
  if (!apply && !note.trim()) return { ok: false, error: 'Say why it is dismissed, so the next look knows.' };

  /* Claimed first, in one statement that holds only while the suggestion is still open, so two people deciding
     it at once cannot both apply it (owner's reviewers, Dec 2 2026); taken back if the change then fails. */
  const who = (await sb.auth.getUser()).data?.user?.id ?? null;
  const status = apply ? 'applied' : 'dismissed';
  const { data: claimed, error: eC } = await sb.rpc('decide_learning_suggestion', { p_learning: learningId, p_suggestion: suggestionId,
    p_from: 'open', p_patch: { status, decided_at: new Date().toISOString(), decided_by: who, note: note.trim() || null } });
  if (eC) return fail(eC);
  if (!claimed) return { ok: false, error: 'Someone has just decided it.' };
  const undo = async (why: string): Promise<Result> => {
    await sb.rpc('decide_learning_suggestion', { p_learning: learningId, p_suggestion: suggestionId,
      p_from: status, p_patch: { status: 'open', decided_at: null, decided_by: null, note: null } });
    return { ok: false, error: why };
  };

  if (apply) {
    const p = s.proposed ?? {};
    const table = s.kind === 'standard' ? 'coverage_standards' : s.kind === 'sublimit' ? 'sublimits' : s.kind === 'exclusion' ? 'exclusions' : null;
    if (table && s.action === 'change' && s.target_id) {
      const patch = s.kind === 'standard' ? { ...(p.severity ? { severity: p.severity } : {}), ...(p.requirement ? { requirement: p.requirement } : {}) }
        : s.kind === 'exclusion' ? (p.stance ? { stance: p.stance } : {})
        : (p.minimum_amount != null ? { minimum_amount: p.minimum_amount } : {});
      if (!Object.keys(patch).length) return undo('It does not say what to change; dismiss it or change it on Our standards by hand.');
      const { data: done, error: e2 } = await sb.from(table).update(patch).eq('id', s.target_id).select('id');
      if (e2) return undo(e2.message);
      if (!done?.length) return undo('It could not be changed.');
    } else if (table && s.action === 'add') {
      // Not added twice: one of the same name already on the list is used as it is.
      const { data: same } = await sb.from(table).select('id').ilike('name', s.name.trim()).eq('active', true).limit(1);
      if (!same?.length) {
        const row: Record<string, any> = s.kind === 'standard' ? { name: s.name, requirement: p.requirement ?? null, severity: p.severity === 'must' ? 'must' : 'want', active: true }
          : s.kind === 'exclusion' ? { name: s.name, stance: p.stance ?? 'prefer_not', active: true }
          : { name: s.name, minimum_amount: p.minimum_amount ?? null, active: true };
        const { error: e3 } = await sb.from(table).insert(row);
        if (e3) return undo(e3.message);
      }
    } else if (table && s.action === 'remove' && s.target_id) {
      // Taken off the list, not deleted: quotes that recorded it keep it.
      const { data: done, error: e4 } = await sb.from(table).update({ active: false }).eq('id', s.target_id).select('id');
      if (e4) return undo(e4.message);
      if (!done?.length) return undo('It could not be taken off.');
    }
  }
  revalidatePath('/manage'); revalidatePath('/renewals', 'layout');
  return { ok: true, message: apply ? (s.kind === 'process' ? 'Marked as done.' : 'Applied to Our standards.') : 'Dismissed.' };
}
