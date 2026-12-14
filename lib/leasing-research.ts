/**
 * Leasing: the reading of 24 months of the leasing inbox (owner, Dec 10 2026: "Use the portal job to read the
 * leasing inbox"). Server only; runs with the service-role client: `researchStep` from the five-minute inbox read
 * (/api/cron/leasing-inbox, CRON_SECRET), start and stop from lib/leasing-research-actions.ts after the person's
 * permission is checked.
 *
 * Gmail is only read (users.threads.list and threads.get, the inbox reader's service account); nothing is
 * labelled, archived or sent. A month at a time, oldest first, a page of threads at a time, so a reading that
 * runs out of time carries on where it stopped. Each conversation is counted in code; the ones where a renter
 * wrote are read by Claude (`ask`, purpose `leasing_research`, the light model, five to a call), redacted first,
 * and only categories, invented paraphrases and the facts the team stated about buildings are kept
 * (lib/leasing-research-core.ts). Last, those facts are put together, building by building, into suggestions a
 * person confirms on Units (leasing_knowledge). It stops by itself after RESEARCH_BUDGET_USD of Claude.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { ask, aiSettings, AiUnavailable } from '@/lib/ai';
import { gmailContent, gmailThread, gmailThreadPage, googleConfigured } from '@/lib/google-workspace';
import { todayNY } from '@/lib/dates';
import {
  countThread, gatherKnowledge, keepFacts, KNOWLEDGE_SCHEMA, KNOWLEDGE_SYSTEM, monthQuery, monthsBack, namesIn, nextMonth, RESEARCH_BUDGET_USD, RESEARCH_SCHEMA,
  RESEARCH_SYSTEM, threadForModel, type Gathered, type Mail,
} from '@/lib/leasing-research-core';
import { topicLabel } from '@/lib/leasing-autoreply-core';

type Run = { id: string; mailbox: string; from_month: string; to_month: string; started_at: string;
  cursor: { month?: string; page?: string | null; phase?: 'mail' | 'knowledge'; k?: number }; counts: Record<string, number> };

const hash = (mailbox: string, threadId: string) => createHash('sha256').update(`${mailbox.toLowerCase()}:${threadId}`).digest('hex');

/** A new reading of the last 24 months of `mailbox`. Refused while one is running. */
export async function startResearch(db: SupabaseClient, mailbox: string, by: string | null, now = new Date()) {
  const months = monthsBack(todayNY(now), 24);
  const { data, error } = await db.from('leasing_research_runs').insert({
    mailbox, from_month: months[0], to_month: months[months.length - 1], cursor: { month: months[0], page: null }, status: 'running',
    counts: { months: 0, threads: 0, prospects: 0, read: 0 }, started_by: by,
  }).select('id').single();
  if (error) return { ok: false as const, error: /leasing_research_runs_one/.test(error.message) ? 'A reading is already running.' : error.message };
  return { ok: true as const, id: data.id as string };
}

export async function stopResearch(db: SupabaseClient, why = 'Stopped by a person.') {
  await db.from('leasing_research_runs').update({ status: 'stopped', error: why, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('status', 'running');
}

/** What this reading has spent on Claude: every call for it since it started. */
async function spent(db: SupabaseClient, since: string): Promise<number> {
  const { data } = await db.from('ai_usage').select('cost_usd').eq('purpose', 'leasing_research').gte('at', since);
  return (data ?? []).reduce((t: number, r: any) => t + Number(r.cost_usd ?? 0), 0);
}

/**
 * Carries the running reading on until `until` (a clock time in ms). Does nothing when none is running.
 */
export async function researchStep(db: SupabaseClient, o: { until: number }) {
  const { data: run } = await db.from('leasing_research_runs').select('id, mailbox, from_month, to_month, started_at, cursor, counts').eq('status', 'running').maybeSingle() as { data: Run | null };
  if (!run) return { ok: true, running: false };
  if (!googleConfigured()) return { ok: false, error: 'The Google key isn’t set, so the inbox can’t be read.' };
  const ownDomain = (run.mailbox.split('@')[1] ?? '').toLowerCase();
  const counts = { months: 0, threads: 0, prospects: 0, read: 0, unreadable: 0, ...(run.counts ?? {}) };
  let month = run.cursor?.month ?? run.from_month;
  let page = run.cursor?.page ?? null;
  const save = (patch: Record<string, unknown> = {}) => db.from('leasing_research_runs')
    .update({ cursor: { month, page }, counts, updated_at: new Date().toISOString(), ...patch }).eq('id', run.id);
  const ai = await aiSettings(db as any);
  if (run.cursor?.phase === 'knowledge') return knowledgeStep(db, run, counts, o.until, ai.model_light);

  try {
    while (Date.now() < o.until) {
      if (month > run.to_month) {
        // Every month read: what the team said about each building is put together next, then the reading is done.
        await db.from('leasing_research_runs').update({ cursor: { phase: 'knowledge', k: 0 }, counts, updated_at: new Date().toISOString() }).eq('id', run.id);
        return knowledgeStep(db, { ...run, cursor: { phase: 'knowledge', k: 0 } }, counts, o.until, ai.model_light);
      }
      if (await spent(db, run.started_at) >= RESEARCH_BUDGET_USD) {
        await save({ status: 'stopped', error: `It stopped at its $${RESEARCH_BUDGET_USD} limit for Claude.`, finished_at: new Date().toISOString() });
        return { ok: true, running: false, counts };
      }
      const { ids, next } = await gmailThreadPage(run.mailbox, monthQuery(month), page, 25);
      const hashes = ids.map((id) => hash(run.mailbox, id));
      const { data: seen } = hashes.length
        ? await db.from('leasing_research_threads').select('thread_hash').eq('reading_id', run.id).in('thread_hash', hashes) : { data: [] };
      const done = new Set((seen ?? []).map((r: any) => r.thread_hash));
      const toRead: { h: string; mails: Mail[]; count: ReturnType<typeof countThread> }[] = [];
      const plain: Record<string, unknown>[] = [];
      let whole = true;
      for (let i = 0; i < ids.length; i++) {
        if (done.has(hashes[i])) continue;
        if (Date.now() > o.until) { whole = false; break; }
        const t = await gmailThread(run.mailbox, ids[i]);
        const mails: Mail[] = (t.messages ?? []).map((m) => {
          const c = gmailContent(m);
          const headers = Object.fromEntries((m.payload.headers ?? []).map((h) => [h.name.toLowerCase(), h.value]));
          return { from: c.from, to: c.to, at: c.at, text: c.text ?? (c.html ? c.html.replace(/<[^>]+>/g, ' ') : null), headers };
        });
        const count = countThread(mails, ownDomain);
        counts.threads++;
        // Read only where a renter wrote and the team answered: what the team said is what is learned. The rest is counted.
        if (count.candidate && count.outbound > 0) toRead.push({ h: hashes[i], mails, count });
        else plain.push(row(run.id, hashes[i], month, count, false, null));
      }
      if (plain.length) await db.from('leasing_research_threads').upsert(plain, { onConflict: 'reading_id,thread_hash', ignoreDuplicates: true });
      // Five conversations to a call: each numbered, each redacted. An answer cut off at its length (Dec 11 2026:
      // four batches of long conversations ran past 3,000 tokens, and the page was read again each run) is asked
      // again one conversation at a time; one that still can't be read is kept counted but unread, so the page moves on.
      const readBatch = async (batch: typeof toRead) => {
        const text = batch.map((b, k) => `CONVERSATION ${k + 1}\n${threadForModel(b.mails, ownDomain)}`).join('\n\n=====\n\n');
        const r = await ask<{ threads: any[] }>({ purpose: 'leasing_research', system: RESEARCH_SYSTEM, schema: RESEARCH_SCHEMA as any, model: ai.model_light,
          maxTokens: 8000, effort: 'low', content: [{ type: 'text', text }], db: db as any });
        return r.data.threads ?? [];
      };
      const cutOff = (e: any) => !(e instanceof AiUnavailable) && /cut off|length limit|shape that was asked/i.test(String(e?.message ?? e));
      for (let i = 0; i < toRead.length; i += 5) {
        const batch = toRead.slice(i, i + 5);
        let answers: { b: (typeof toRead)[number]; f: any }[];
        try {
          const got = await readBatch(batch);
          answers = batch.map((b, k) => ({ b, f: got.find((x: any) => Number(x?.n) === k + 1) }));
        } catch (e: any) {
          if (!cutOff(e)) throw e;
          answers = [];
          for (const b of batch) {
            try { answers.push({ b, f: (await readBatch([b])).find((x: any) => Number(x?.n) === 1) }); }
            catch (e2: any) { if (!cutOff(e2)) throw e2; answers.push({ b, f: null }); counts.unreadable++; }
          }
        }
        const rows = answers.map(({ b, f }) => {
          const names = namesIn(b.mails.flatMap((m) => [m.from, m.to]));
          const facts = f ? keepFacts(f, names) : null;
          if (facts?.prospect) counts.prospects++;
          counts.read++;
          return row(run.id, b.h, month, b.count, Boolean(facts?.prospect), facts);
        });
        await db.from('leasing_research_threads').upsert(rows, { onConflict: 'reading_id,thread_hash', ignoreDuplicates: true });
      }
      // Only a page read whole moves the cursor on; one cut short is read again (what is kept is skipped).
      if (whole) {
        if (next) page = next;
        else { month = nextMonth(month); page = null; counts.months++; }
      }
      await save();
    }
    return { ok: true, running: true, counts };
  } catch (e: any) {
    const why = e instanceof AiUnavailable ? e.message : String(e?.message ?? e).slice(0, 400);
    // Claude unavailable (the cap) stops the reading; anything else is tried again on the next run.
    if (e instanceof AiUnavailable) await save({ status: 'stopped', error: why, finished_at: new Date().toISOString() });
    else await save({ error: why });
    return { ok: false, error: why };
  }
}

function row(readingId: string, h: string, month: string, c: ReturnType<typeof countThread>, prospect: boolean, facts: Record<string, unknown> | null) {
  return { reading_id: readingId, thread_hash: h, month, prospect, zillow: c.zillow, messages: c.messages, inbound: c.inbound, outbound: c.outbound,
    first_in_at: c.first_in_at, first_reply_minutes: c.first_reply_minutes, after_hours: c.after_hours, facts };
}

/* ------------------------------------------------------------------ what each building comes with */

/** How many building-and-topic groups go to Claude in one call. */
const KNOWLEDGE_PER_ASK = 20;

/**
 * The reading's last part (owner, Dec 14 2026: "learn more about the properties and what is included"): what the
 * team said about each building and about renting in general, put together topic by topic into one sentence a
 * person can confirm on Units (leasing_knowledge, status 'suggested'). A fact a person already confirmed or set
 * aside keeps their word; only its suggestion and how often it was said are brought up to date.
 */
async function knowledgeStep(db: SupabaseClient, run: Run, counts: Record<string, number>, until: number, model: string) {
  const threads: { month: string; facts: any }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('leasing_research_threads').select('month, facts').eq('reading_id', run.id).not('facts', 'is', null).range(from, from + 999);
    if (error) return { ok: false, error: error.message };
    threads.push(...((data ?? []) as any[]).filter((t) => t.facts?.buildings?.length || t.facts?.general?.length));
    if (!data || data.length < 1000) break;
  }
  const { data: places } = await db.from('leasing_places').select('id, property_id, street, city');
  const groups = gatherKnowledge(threads, (places ?? []) as any[]) as (Gathered & { count: number })[];
  let k = run.cursor?.k ?? 0;
  const save = (patch: Record<string, unknown> = {}) => db.from('leasing_research_runs')
    .update({ cursor: { phase: 'knowledge', k }, counts: { ...counts, facts: groups.length }, updated_at: new Date().toISOString(), ...patch }).eq('id', run.id);
  try {
    while (k < groups.length && Date.now() < until) {
      if (await spent(db, run.started_at) >= RESEARCH_BUDGET_USD + 2) break;   // the summing up may finish a little past the reading's limit
      const batch = groups.slice(k, k + KNOWLEDGE_PER_ASK);
      const text = batch.map((g, i) => `${i + 1}. ${g.street ?? 'Every building'}: ${topicLabel(g.topic)}\n${g.said.map((x) => `  ${x.month.slice(0, 7)}: ${x.said}`).join('\n')}`).join('\n\n');
      const r = await ask<{ facts: { n: number; value: string; conflict: string }[] }>({ purpose: 'leasing_research', system: KNOWLEDGE_SYSTEM, schema: KNOWLEDGE_SCHEMA as any,
        model, maxTokens: 4000, effort: 'low', content: [{ type: 'text', text }], db: db as any });
      for (let i = 0; i < batch.length; i++) {
        const g = batch[i];
        const a = (r.data.facts ?? []).find((x) => Number(x.n) === i + 1);
        const value = String(a?.value ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
        if (!value) continue;
        const months = g.said.map((x) => x.month).sort();
        const row = { suggested: value, conflict: String(a?.conflict ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null, said_count: g.count,
          said_first: months[0] ?? null, said_last: months[months.length - 1] ?? null, evidence: g.said.slice(0, 10), updated_at: new Date().toISOString() };
        const q = db.from('leasing_knowledge').select('id').eq('topic', g.topic);
        const { data: had } = await (g.place_id ? q.eq('place_id', g.place_id) : q.is('place_id', null)).maybeSingle();
        if (had) await db.from('leasing_knowledge').update(row).eq('id', had.id);
        else await db.from('leasing_knowledge').insert({ ...row, place_id: g.place_id, property_id: g.property_id, topic: g.topic, status: 'suggested' });
      }
      k += batch.length;
      await save();
    }
    if (k >= groups.length) { await save({ status: 'done', finished_at: new Date().toISOString(), error: null }); return { ok: true, running: false, counts }; }
    return { ok: true, running: true, counts };
  } catch (e: any) {
    const why = e instanceof AiUnavailable ? e.message : String(e?.message ?? e).slice(0, 400);
    if (e instanceof AiUnavailable) await save({ status: 'stopped', error: why, finished_at: new Date().toISOString() });
    else await save({ error: why });
    return { ok: false, error: why };
  }
}
