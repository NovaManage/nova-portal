/**
 * Leasing: the summaries on a lead's timeline (owner, Dec 7 2026: "I want the phone calls to have the AI
 * summary plus the link. I want emails to be a summary only and the full email only by clicking").
 * Server only, with the service-role client: the cron route checks CRON_SECRET, "Read everything now" its
 * person's rights.
 *
 *  - A call read from Telebroad takes Telebroad's own AI summary of it (its transcript's `shortSummary`
 *    and key points; never the transcript's opening words, which were kept as one before Dec 7 2026). Telebroad makes one a few minutes to hours after the call, and only for calls it transcribes,
 *    so a call is asked again later (15 minutes, 1, 4, 12 and 24 hours after) before it is left without one.
 *  - An email kept on a lead (both ways) takes a one-sentence summary written by Claude through lib/ai.ts
 *    (the monthly cap and the ledger apply), from the email cleaned of its quoted replies and signature.
 *    Until it has one, the timeline shows the email's first sentences (emailGist).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ask, aiConfigured, aiSettings, AiUnavailable } from '@/lib/ai';
import { telebroadConfigured, transcriptOf, TelebroadError } from '@/lib/telebroad';
import { cleanEmail } from '@/lib/leasing-contacts-core';

/** How long after a call each look for its summary is, in minutes; after the last, it has none. */
const CALL_LOOKS = [15, 60, 240, 720, 1440];
const CALLS_PER_RUN = 60;
const EMAILS_PER_RUN = 60;
const EMAIL_BATCH = 12;

/** Telebroad's summaries of the calls on leads, for the calls that are due a look. */
export async function summarizeCalls(db: SupabaseClient, o: { now?: Date; until?: number } = {}): Promise<{ looked: number; found: number; error?: string }> {
  if (!telebroadConfigured()) return { looked: 0, found: 0 };
  const now = o.now ?? new Date();
  const { data } = await db.from('leasing_events').select('id, at, ext_id, detail').eq('kind', 'call').eq('source', 'telebroad')
    .is('detail->>tr_done', null).order('at', { ascending: false }).limit(400);
  let looked = 0, found = 0;
  for (const e of data ?? []) {
    if (looked >= CALLS_PER_RUN || (o.until && Date.now() > o.until)) break;
    const d = (e.detail ?? {}) as Record<string, any>;
    const id = typeof e.ext_id === 'string' && e.ext_id.startsWith('tb:') ? e.ext_id.slice(3) : null;
    const age = (+now - Date.parse(e.at)) / 60_000;
    // A call nobody spoke on has nothing to summarize.
    if (!id || (d.talk_sec != null && Number(d.talk_sec) <= 0 && d.status !== 'voicemail')) {
      await db.from('leasing_events').update({ detail: { ...d, tr_done: 'none' } }).eq('id', e.id);
      continue;
    }
    const tries = Number(d.tr_tries ?? 0);
    // Not yet due: look n is CALL_LOOKS[n] minutes after the call. A call read late (an earlier one) is looked at once, now.
    if (age < CALL_LOOKS[Math.min(tries, CALL_LOOKS.length - 1)]) continue;
    looked++;
    try {
      const t = await transcriptOf(id);
      if (t?.summary || t?.bullets?.length) {
        found++;
        await db.from('leasing_events').update({ detail: { ...d, tr_done: 'yes', summary: t.summary ? t.summary.slice(0, 1200) : undefined,
          bullets: (t.bullets ?? []).slice(0, 8).map((b) => String(b).slice(0, 300)), purpose: t.purpose ?? undefined, sentiment: t.sentiment ?? undefined } }).eq('id', e.id);
      } else {
        // Asked once for each look still to come, then left: most calls are never transcribed.
        const next = tries + 1;
        await db.from('leasing_events').update({ detail: { ...d, tr_tries: next, ...(next >= CALL_LOOKS.length || age > CALL_LOOKS[CALL_LOOKS.length - 1] ? { tr_done: 'none' } : {}) } }).eq('id', e.id);
      }
    } catch (err: any) {
      // A key that can't read transcripts stops the round and says so; nothing is marked.
      if (err instanceof TelebroadError && err.kind !== 'other') return { looked, found, error: err.message };
    }
  }
  return { looked, found };
}

/**
 * Telebroad's summaries of the calls to the leasing line from numbers that aren't leads, shown on Today so
 * the team knows what each caller wanted (owner, Dec 8 2026: "I need more information on each of these
 * calls the content of the call"). Kept on the call (`leasing_calls.transcript`); a lead made from it takes it.
 */
export async function summarizeLineCalls(db: SupabaseClient, o: { now?: Date; until?: number } = {}): Promise<{ looked: number; found: number; error?: string }> {
  if (!telebroadConfigured()) return { looked: 0, found: 0 };
  const now = o.now ?? new Date();
  const { data } = await db.from('leasing_calls').select('id, at, tb_call_id, status, talk_sec, transcript').is('lead_id', null).is('dismissed_at', null)
    .eq('leasing_queue', true).is('transcript->>done', null).order('at', { ascending: false }).limit(200);
  let looked = 0, found = 0;
  for (const c of data ?? []) {
    if (looked >= CALLS_PER_RUN || (o.until && Date.now() > o.until)) break;
    const t0 = (c.transcript ?? {}) as Record<string, any>;
    const age = (+now - Date.parse(c.at)) / 60_000;
    if (!c.tb_call_id || (Number(c.talk_sec ?? 0) <= 0 && c.status !== 'voicemail')) {
      await db.from('leasing_calls').update({ transcript: { done: 'none' } }).eq('id', c.id);
      continue;
    }
    const tries = Number(t0.tries ?? 0);
    if (age < CALL_LOOKS[Math.min(tries, CALL_LOOKS.length - 1)]) continue;
    looked++;
    try {
      const t = await transcriptOf(c.tb_call_id);
      if (t?.summary || t?.bullets?.length) {
        found++;
        await db.from('leasing_calls').update({ transcript: { done: 'yes', summary: t.summary ? t.summary.slice(0, 1200) : null,
          bullets: (t.bullets ?? []).slice(0, 8).map((b) => String(b).slice(0, 300)) } }).eq('id', c.id);
      } else {
        const next = tries + 1;
        await db.from('leasing_calls').update({ transcript: { tries: next, ...(next >= CALL_LOOKS.length || age > CALL_LOOKS[CALL_LOOKS.length - 1] ? { done: 'none' } : {}) } }).eq('id', c.id);
      }
    } catch (err: any) {
      if (err instanceof TelebroadError && err.kind !== 'other') return { looked, found, error: err.message };
    }
  }
  return { looked, found };
}

const EMAIL_SYSTEM = `You summarize emails between a property management company's leasing team and people renting or asking about apartments.
For each email, write one plain sentence of at most 25 words saying what it is about: what the renter asked, offered or sent, or what the team said, offered or asked for.
Keep specifics that matter for leasing: the unit or address, dates and times, prices, documents, the next step. No greetings, no names of the team, no opinions.
Always write in English, whatever language the email is in (many renters write in Spanish).
If an email says nothing (an empty reply, only a signature), say "No message in it."`;
const EMAIL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['emails'],
  properties: { emails: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'summary'],
    properties: { id: { type: 'string' }, summary: { type: 'string' } } } } },
};

/** Claude's one-sentence summaries of the emails on leads that have none yet, newest first. */
export async function summarizeEmails(db: SupabaseClient, o: { until?: number } = {}): Promise<{ done: number; error?: string }> {
  if (!aiConfigured()) return { done: 0 };
  const { data } = await db.from('leasing_events').select('id, detail, email').eq('kind', 'email').not('email', 'is', null)
    .is('detail->>summary', null).order('at', { ascending: false }).limit(EMAILS_PER_RUN);
  const todo = (data ?? []).filter((e: any) => e.email && typeof e.email === 'object');
  if (!todo.length) return { done: 0 };
  const model = (await aiSettings(db as any)).model_light;
  let done = 0;
  const read = async (batch: any[]) => {
    const text = batch.map((e) => {
      const d = e.detail ?? {};
      return `### ${e.id}\n${d.direction === 'out' ? 'From the leasing team to the renter' : 'From the renter to the leasing team'}\nSubject: ${e.email.subject ?? ''}\n\n${cleanEmail(e.email.text ?? '', 2500)}`;
    }).join('\n\n');
    const r = await ask<{ emails: { id: string; summary: string }[] }>({
      purpose: 'leasing_email_summary', system: EMAIL_SYSTEM, schema: EMAIL_SCHEMA, model,
      content: [{ type: 'text', text }], maxTokens: 120 * batch.length + 200, effort: 'low', db: db as any,
    });
    for (const s of r.data.emails ?? []) {
      const e = batch.find((b) => b.id === s.id);
      const summary = String(s.summary ?? '').trim().slice(0, 400);
      if (!e || !summary) continue;
      await db.from('leasing_events').update({ detail: { ...(e.detail ?? {}), summary } }).eq('id', e.id);
      done++;
    }
  };
  for (let i = 0; i < todo.length; i += EMAIL_BATCH) {
    if (o.until && Date.now() > o.until) break;
    const batch = todo.slice(i, i + EMAIL_BATCH);
    try { await read(batch); }
    catch (e: any) {
      // Out of budget or switched off: stop, and say so on Setup. Anything else: the next run tries again.
      if (e instanceof AiUnavailable) return { done, error: e.message };
      return { done, error: `Email summaries stopped: ${String(e?.message ?? e).slice(0, 160)}` };
    }
  }
  return { done };
}
