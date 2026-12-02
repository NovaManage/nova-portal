'use server';

/**
 * The broker's answers to a quote's review, point by point (owner, Dec 2 2026: "When we have a quote
 * that we need to clarify some coverages and send the email there's no way for us to record the answers
 * and remove those flags").
 *
 * Each point of the review (lib/renewal-review.ts) is answered one of four ways:
 *   confirmed  the broker confirmed it is fine as it stands;
 *   corrected  the broker corrected the quote: the corrected fact is written to the quote itself
 *              (a sub-limit's amount, a standard met or not, Nova as additional insured, the cover, an
 *              exclusion added or taken off, the date it is good until), so the comparison, the price and
 *              the binder check all use the corrected quote;
 *   accepted   we accept it as it is, with the reason;
 *   open       asked and still not answered.
 * The answer is kept (quote_review_answers) with the point as it read, and goes into the renewal's
 * history. Answering whether the exclusions are the whole list also confirms the exclusions, as
 * "Reviewed with the broker" did.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAll } from '@/lib/permissions/server';
import { ask, AiUnavailable } from '@/lib/ai';
import { OUTCOME_WORDS, type ReviewOutcome } from '@/lib/renewal-review';
import { ANSWERS_SYSTEM, ANSWERS_SCHEMA, answersText, answersFromRaw, type AnswerRaw, type SuggestedAnswer } from '@/lib/renewal-ai-prompts';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });
const OUTCOMES: ReviewOutcome[] = ['confirmed', 'corrected', 'accepted', 'open'];

export type AnswerInput = {
  key: string; text: string; outcome: ReviewOutcome; note?: string | null; value?: any; emailId?: string | null;
};

/**
 * What a correction writes, worked out before anything is written (owner's reviewers, Dec 2 2026: a bad
 * value on the third of five answers left the first two half saved). Null when the correction changes
 * nothing on the quote (the broker confirms one of ours is not excluded after all); an error when it is
 * not a correction this point can take.
 */
type Write = { table: string; op: 'upsert' | 'update' | 'delete'; row?: any; match?: Record<string, string>; onConflict?: string };
function correctionWrite(quoteId: string, key: string, value: any): { write: Write | null } | { error: string } {
  const [kind, id, more] = key.split(':');
  if (kind === 'sub' && id) {
    const amount = value?.amount == null || value.amount === '' ? null : Number(String(value.amount).replace(/[$,\s]/g, ''));
    if (amount == null || Number.isNaN(amount) || amount < 0) return { error: 'Give the sub-limit the broker confirmed.' };
    return { write: { table: 'quote_sublimits', op: 'upsert', onConflict: 'quote_id,sublimit_id',
      row: { quote_id: quoteId, sublimit_id: id, amount: Math.round(amount * 100) / 100 } } };
  }
  if (kind === 'std' && id) {
    if (!['met', 'not_met'].includes(value?.status)) return { error: 'Say whether the quote meets the standard after all.' };
    return { write: { table: 'quote_standards', op: 'upsert', onConflict: 'quote_id,standard_id',
      row: { quote_id: quoteId, standard_id: id, status: value.status } } };
  }
  if (kind === 'ai') {
    if (typeof value?.value !== 'boolean') return { error: 'Say whether Nova is named as additional insured.' };
    return { write: { table: 'renewal_quotes', op: 'update', row: { additional_insured: value.value }, match: { id: quoteId } } };
  }
  if (kind === 'cover') {
    if (!['broader', 'equivalent', 'narrower'].includes(value?.coverage)) return { error: 'Say how the cover compares with today’s.' };
    return { write: { table: 'renewal_quotes', op: 'update', row: { coverage: value.coverage }, match: { id: quoteId } } };
  }
  if (kind === 'terms') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value?.validUntil ?? ''))) return { error: 'Give the date the quote is now good until.' };
    return { write: { table: 'renewal_quotes', op: 'update', row: { valid_until: value.validUntil }, match: { id: quoteId } } };
  }
  // One of ours the quote was silent on: on the quote if the broker says it is excluded; nothing to write if not.
  if (kind === 'excl' && id === 'silent' && more) {
    if (typeof value?.excluded !== 'boolean') return { error: 'Say whether the broker says it is excluded.' };
    return { write: value.excluded ? { table: 'quote_exclusions', op: 'upsert', onConflict: 'quote_id,exclusion_id',
      row: { quote_id: quoteId, exclusion_id: more } } : null };
  }
  // An exclusion the quote shows: corrected means the broker says it is not on it after all, so it comes off.
  if (kind === 'excl' && id && id !== 'list') {
    if (value?.excluded !== false) return { error: 'A correction here means the broker says it is not excluded after all. If they confirm it is, accept it with the reason or leave it open.' };
    return { write: { table: 'quote_exclusions', op: 'delete', match: { quote_id: quoteId, exclusion_id: id } } };
  }
  // Anything else (whether the exclusions are all, a comparison point) corrects nothing on the quote: the note says what.
  return { write: null };
}

/** Writes it, and checks it took: a write refused by row level security returns no error. */
async function applyWrite(sb: any, w: Write): Promise<string | null> {
  let q = w.op === 'upsert' ? sb.from(w.table).upsert(w.row, { onConflict: w.onConflict })
    : w.op === 'update' ? sb.from(w.table).update(w.row) : sb.from(w.table).delete();
  for (const [k, v] of Object.entries(w.match ?? {})) q = q.eq(k, v);
  const { data, error } = await q.select();
  if (error) return error.message;
  // A delete of a row already gone is fine; an update or upsert that touched nothing was refused.
  if (w.op !== 'delete' && !data?.length) return 'The quote could not be changed: ask someone who may edit quotes.';
  return null;
}

/** Records the broker's answers to one or more points of a quote's review. */
export async function answerReviewPoints(quoteId: string, answers: AnswerInput[]): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.renewals.quotes', 'edit');
  if (refused) return { ok: false, error: refused };
  if (!answers.length) return { ok: false, error: 'Nothing to record.' };
  for (const a of answers) {
    if (!OUTCOMES.includes(a.outcome)) return { ok: false, error: 'Say how the broker answered.' };
    // A reason is what makes "we accept it" an answer and not a shrug; a correction says what changed.
    if (a.outcome === 'accepted' && !a.note?.trim()) return { ok: false, error: `Say why it is accepted: ${a.text}` };
  }
  // Every correction checked before anything is written, so a bad one leaves nothing half saved.
  const writes: (Write | null)[] = [];
  for (const a of answers) {
    if (a.outcome !== 'corrected') { writes.push(null); continue; }
    const w = correctionWrite(quoteId, a.key, a.value);
    if ('error' in w) return { ok: false, error: `${a.text}: ${w.error}` };
    writes.push(w.write);
  }
  const { data: q, error: eQ } = await sb.from('renewal_quotes').select('id, cycle_id, brokerages(name)').eq('id', quoteId).single();
  if (eQ) return fail(eQ);
  const who = (await sb.auth.getUser()).data?.user?.id ?? null;

  for (const [i, a] of answers.entries()) {
    const w = writes[i];
    if (w) {
      const why = await applyWrite(sb, w);
      if (why) return { ok: false, error: i ? `${i} answer${i === 1 ? '' : 's'} recorded; then ${a.text}: ${why}` : why };
    }
    const { error } = await sb.from('quote_review_answers').upsert({
      quote_id: quoteId, point_key: a.key, point_text: a.text, outcome: a.outcome,
      value: a.outcome === 'corrected' ? a.value ?? null : null, note: a.note?.trim() || null,
      email_id: a.emailId ?? null, answered_at: new Date().toISOString(), answered_by: who,
    }, { onConflict: 'quote_id,point_key' });
    if (error) return fail(error);
    // Whether the exclusions shown are the whole list: the quote's own confirmation, as before.
    if (a.key === 'excl:list' && a.outcome !== 'open') {
      const why = await applyWrite(sb, { table: 'renewal_quotes', op: 'update', match: { id: quoteId },
        row: { exclusions_confirmed_at: new Date().toISOString(), exclusions_confirmed_by: who, exclusions_note: a.note?.trim() || OUTCOME_WORDS[a.outcome] } });
      if (why) return { ok: false, error: why };
    }
  }

  const broker = (q as any).brokerages?.name ?? 'the broker';
  const { error: eEv } = await sb.from('renewal_events').insert({ cycle_id: q.cycle_id, quote_id: quoteId, kind: 'note', created_by: who,
    body: `${broker}’s answers recorded: ` + answers.map((a) => `“${a.text}”: ${OUTCOME_WORDS[a.outcome].toLowerCase()}`
      + (a.note?.trim() ? ` (${a.note.trim()})` : '')).join('; ') });
  revalidatePath('/renewals', 'layout');
  const n = answers.filter((a) => a.outcome !== 'open').length;
  // The history line belongs to Renewal work: without Edit on it the answers are still kept, and it says so.
  const tail = eEv ? ' They are kept on the quote; the renewal’s history line could not be written.' : '';
  return { ok: true, message: (n ? `${n} answer${n === 1 ? '' : 's'} recorded.` : 'Kept as still open.') + tail };
}

/**
 * Takes an answer back. A correction written to the quote stays as it is (the quote shows what the broker
 * said); only the record of the answer goes, so the point is to check again.
 */
export async function undoReviewAnswer(quoteId: string, key: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.renewals.quotes', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: gone, error } = await sb.from('quote_review_answers').delete().eq('quote_id', quoteId).eq('point_key', key).select('id');
  if (error) return fail(error);
  // A delete refused by row level security says nothing: check it took.
  if (!gone?.length) return { ok: false, error: 'The answer could not be taken back.' };
  if (key === 'excl:list') {
    const why = await applyWrite(sb, { table: 'renewal_quotes', op: 'update', match: { id: quoteId },
      row: { exclusions_confirmed_at: null, exclusions_confirmed_by: null, exclusions_note: null } });
    if (why) return { ok: false, error: `The answer was taken back, but the exclusions still read as confirmed: ${why}` };
  }
  revalidatePath('/renewals', 'layout');
  return { ok: true, message: 'Answer taken back; the point is to check again.' };
}

export type { SuggestedAnswer } from '@/lib/renewal-ai-prompts';

/**
 * Claude reads the broker's reply and suggests an answer to each point it speaks to, for a person to
 * confirm. Nothing is recorded until they do. Points the reply does not speak to are left out. The words
 * and the shape are lib/renewal-ai-prompts.ts.
 */
export async function suggestReviewAnswers(quoteId: string, reply: string, points: { key: string; text: string }[])
  : Promise<{ ok: true; answers: SuggestedAnswer[] } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.renewals.quotes', 'edit'], ['insurance.renewals_ai', 'allow']]);
  if (refused) return { ok: false, error: refused };
  if (!reply.trim()) return { ok: false, error: 'Paste the broker’s reply first.' };
  if (!points.length) return { ok: false, error: 'There is nothing on this quote to answer.' };
  try {
    const res = await ask<{ answers: AnswerRaw[] }>({
      purpose: 'review_answers', ref: { table: 'renewal_quotes', id: quoteId }, maxTokens: 2000, effort: 'low',
      system: ANSWERS_SYSTEM, content: [{ type: 'text', text: answersText(points, reply) }], schema: ANSWERS_SCHEMA,
    });
    return { ok: true, answers: answersFromRaw(res.data.answers ?? [], points) };
  } catch (e: any) {
    if (e instanceof AiUnavailable) return { ok: false, error: `Claude could not read it: ${e.message}` };
    return { ok: false, error: e?.message ?? String(e) };
  }
}
