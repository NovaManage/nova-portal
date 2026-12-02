/**
 * The portal's one way of asking Claude something.
 *
 * Everything the model is used for goes through `ask`, which does three things
 * nothing else in the app does: it refuses to spend past a monthly cap, it
 * writes every call to a ledger whether the call worked or not, and it keeps
 * the model's answer inside a schema. The last of those matters most — an
 * insurance document has a dozen numbers on it, and a reader that returns
 * prose would just move the typing from the quote to the summary.
 *
 * The model is never asked to do arithmetic that the portal can do itself.
 * Premiums, apportionment, business days and hurdle percentages stay in code
 * where they can be tested; the model reads documents and compares wordings.
 *
 * Server-only. The key never reaches the browser.
 */

import Anthropic from '@anthropic-ai/sdk';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

/** Either client works: the session one for a person, the service-role one for
    the nightly job, which has no session to read settings or write a ledger with. */
export type Db = { from: (t: string) => any; auth?: any };

export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

/* ------------------------------------------------------------------ pricing */

/**
 * List prices per million tokens, rounded up rather than down.
 *
 * The ledger is an estimate, not the invoice: it exists so the cap can be
 * enforced and so a month's reading can be seen at a glance. Erring high means
 * the cap trips early, which is the safe direction for a budget.
 */
const PRICES: { match: RegExp; in: number; out: number }[] = [
  { match: /^claude-opus/,   in: 15, out: 75 },
  { match: /^claude-sonnet/, in: 3,  out: 15 },
  { match: /^claude-haiku/,  in: 1,  out: 5 },
];

const priceOf = (model: string) =>
  PRICES.find((p) => p.match.test(model)) ?? { in: 3, out: 15 };

/** Cache writes cost a quarter more than fresh input; reads a tenth as much. */
export function estimateCost(model: string, u: {
  input_tokens?: number; output_tokens?: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}) {
  const p = priceOf(model);
  const m = 1_000_000;
  return (
    ((u.input_tokens ?? 0) * p.in
      + (u.cache_creation_input_tokens ?? 0) * p.in * 1.25
      + (u.cache_read_input_tokens ?? 0) * p.in * 0.1
      + (u.output_tokens ?? 0) * p.out) / m
  );
}

/**
 * What a call is likely to cost before it is made: about 3.5 characters to a
 * token for text, and a generous 2,500 tokens a page for a PDF sent whole (its
 * pages are read as images as well as text). Output is reckoned at half the
 * ceiling, which is more than these readings usually write.
 */
export function estimateCallCost(model: string, system: string, content: Block[],
  maxTokens: number): number {
  let input = system.length / 3.5;
  for (const b of content) {
    if (b.type === 'text') input += b.text.length / 3.5;
    // A picture costs about its pixels / 750 tokens; the API scales it down to about 1,600 at most.
    else if (b.type === 'image') input += 1600;
    else input += Math.max(1, Math.round((b.source.data.length * 0.75) / 60_000)) * 2500;
  }
  return estimateCost(model, { input_tokens: Math.round(input),
    output_tokens: Math.round(maxTokens / 2) });
}

/* ----------------------------------------------------------------- settings */

export type AiSettings = {
  reading_active: boolean;
  monthly_cap_usd: number;
  model_read: string;
  model_light: string;
};

const FALLBACK: AiSettings = {
  reading_active: true, monthly_cap_usd: 25,
  model_read: 'claude-sonnet-5', model_light: 'claude-haiku-4-5',
};

export async function aiSettings(db?: Db): Promise<AiSettings> {
  const sb = db ?? await supabaseServer();
  const { data } = await sb.from('ai_settings')
    .select('reading_active, monthly_cap_usd, model_read, model_light').maybeSingle();
  if (!data) return FALLBACK;
  return {
    reading_active: data.reading_active ?? true,
    monthly_cap_usd: Number(data.monthly_cap_usd ?? 25),
    model_read: data.model_read || FALLBACK.model_read,
    model_light: data.model_light || FALLBACK.model_light,
  };
}

/** What has been spent since the first of the month, by the ledger's reckoning. */
export async function spentThisMonth(db?: Db): Promise<number> {
  const sb = db ?? await supabaseServer();
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);
  const { data } = await sb.from('ai_usage')
    .select('cost_usd').gte('at', since.toISOString());
  return (data ?? []).reduce((t, r: any) => t + Number(r.cost_usd ?? 0), 0);
}

export type Budget = {
  ok: boolean;
  spent: number;
  cap: number;
  /** Why not, in words meant for the person who hits it. */
  reason?: string;
};

export async function budget(db?: Db): Promise<Budget> {
  const s = await aiSettings(db);
  if (!aiConfigured()) {
    return { ok: false, spent: 0, cap: s.monthly_cap_usd,
      reason: 'No Claude API key is configured on the server.' };
  }
  if (!s.reading_active) {
    return { ok: false, spent: 0, cap: s.monthly_cap_usd,
      reason: 'Document reading is switched off in the renewal settings.' };
  }
  const spent = await spentThisMonth(db);
  if (spent >= s.monthly_cap_usd) {
    return { ok: false, spent, cap: s.monthly_cap_usd,
      reason: `This month's reading has reached its $${s.monthly_cap_usd.toFixed(0)} cap `
        + `($${spent.toFixed(2)} spent). Raise the cap in the renewal settings to carry on.` };
  }
  return { ok: true, spent, cap: s.monthly_cap_usd };
}

/* --------------------------------------------------------------------- call */

export class AiUnavailable extends Error {}

type Block =
  | { type: 'text'; text: string }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } }
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'; data: string } };

export type AskResult<T> = {
  data: T;
  model: string;
  cost: number;
  tokens: { in: number; out: number; cacheRead: number; cacheWrite: number };
};

/**
 * One call, one schema, one ledger row.
 *
 * `purpose` is what shows up in the ledger — 'quote_read', 'quote_compare',
 * 'renewal_email' — so a month's bill can be read as a list of jobs rather
 * than a number. `ref` ties the row back to whatever it was about.
 */
export async function ask<T>(opts: {
  purpose: string;
  system: string;
  content: Block[];
  schema: Record<string, unknown>;
  model?: string;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
  ref?: { table: string; id: string | null };
  /** The nightly job passes its own client, having no session of its own. */
  db?: Db;
}): Promise<AskResult<T>> {
  const sb: any = opts.db ?? await supabaseServer();
  const budgetLeft = await budget(sb);
  if (!budgetLeft.ok) throw new AiUnavailable(budgetLeft.reason ?? 'Reading is unavailable.');

  const settings = await aiSettings(sb);
  const model = opts.model ?? settings.model_read;

  /* Not only "is there money left" but "is there enough for this one": a long
     policy read near the end of the month could otherwise take it past the cap. */
  const estimate = estimateCallCost(model, opts.system, opts.content, opts.maxTokens ?? 4096);
  if (budgetLeft.spent + estimate > budgetLeft.cap) {
    throw new AiUnavailable(`This would cost about $${estimate.toFixed(2)}, and only `
      + `$${Math.max(0, budgetLeft.cap - budgetLeft.spent).toFixed(2)} of this month's `
      + `$${budgetLeft.cap.toFixed(0)} is left. Raise the cap in the renewal settings to carry on.`);
  }
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });

  const me = sb.auth ? (await sb.auth.getUser()).data : null;
  /* Logged by the server, as the person who asked: no signed-in session writes the ledger, so nobody
     can spend or refill the month's budget for someone else (security review L2, Nov 2026). */
  const ledger = supabaseAdmin() ?? sb;
  const log = async (row: Record<string, unknown>) => {
    await ledger.from('ai_usage').insert({
      purpose: opts.purpose, model,
      ref_table: opts.ref?.table ?? null, ref_id: opts.ref?.id ?? null,
      created_by: me?.user?.id ?? null, ...row,
    });
  };

  try {
    const res = await client.messages.create({
      model,
      max_tokens: opts.maxTokens ?? 4096,
      system: [{
        type: 'text', text: opts.system,
        // The instructions are the same every time; only the document changes.
        cache_control: { type: 'ephemeral' },
      }],
      messages: [{ role: 'user', content: opts.content as any }],
      output_config: {
        effort: opts.effort ?? 'medium',
        format: { type: 'json_schema', schema: opts.schema },
      },
    });

    const u: any = res.usage ?? {};
    const cost = estimateCost(model, u);
    await log({
      input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0,
      cache_read_tokens: u.cache_read_input_tokens ?? 0,
      cache_write_tokens: u.cache_creation_input_tokens ?? 0,
      cost_usd: Number(cost.toFixed(4)), ok: true,
    });

    /* An answer stopped at its length limit is cut-off JSON; say so rather than blame its shape,
       so the caller (and the person) knows the document was too long for one reading. */
    if ((res as any).stop_reason === 'max_tokens') {
      throw new Error('The answer was cut off at its length limit before it was complete.');
    }

    const text = (res.content ?? [])
      .filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    let data: T;
    try {
      data = JSON.parse(text) as T;
    } catch {
      throw new Error('The model did not answer in the shape that was asked for.');
    }

    return {
      data, model, cost,
      tokens: {
        in: u.input_tokens ?? 0, out: u.output_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
      },
    };
  } catch (e: any) {
    // A failed call is still a call: it is logged so a run of errors is visible.
    await log({ ok: false, error: String(e?.message ?? e).slice(0, 500) });
    throw e;
  }
}

/** The same hash the readings table is keyed on, so a file is read once. */
export async function sha256(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', buf as any);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0')).join('');
}
