/**
 * Telebroad, read only: call records and, where Telebroad has made one, the
 * call's AI transcript summary.
 *
 * The portal calls Telebroad's own API (https://api.account.telebroad.com/mcp,
 * the same service behind Telebroad's connector) from the server, with the key
 * in TELEBROAD_API_KEY — created in the Telebroad Admin Center under
 * Integrations → API Keys, stored only in Vercel. It never reaches the browser
 * and is never logged.
 *
 * Every answer is checked: a refused key, a missing permission and a timeout
 * each say so in words, so a broken key shows up as a message on the page and
 * not as an empty list that looks like "no calls".
 */

const URL_ = 'https://api.account.telebroad.com/mcp';

import { flagOn, flagOffMessage } from '@/lib/env-flags';

export class TelebroadError extends Error {
  /** 'key' — refused or expired key; 'access' — the key lacks a permission; 'other'. */
  kind: 'key' | 'access' | 'other';
  constructor(message: string, kind: 'key' | 'access' | 'other' = 'other') { super(message); this.name = 'TelebroadError'; this.kind = kind; }
}

export const telebroadConfigured = () => Boolean(process.env.TELEBROAD_API_KEY);

let rpcId = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One Telebroad API call, retried on network trouble, never on a refusal. */
export async function tb<T = any>(tool: string, args: Record<string, unknown>, tries = 3): Promise<T> {
  const key = process.env.TELEBROAD_API_KEY;
  if (!key) throw new TelebroadError('Telebroad is not connected: TELEBROAD_API_KEY is not set in Vercel.', 'key');
  let last: unknown = null;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 60_000);
      const r = await fetch(URL_, {
        method: 'POST', signal: ctl.signal, cache: 'no-store',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: args } }),
      }).finally(() => clearTimeout(t));
      if (r.status === 401 || r.status === 403) {
        throw new TelebroadError('Telebroad refused the API key (expired or revoked). Create a new one in the Telebroad Admin Center → Integrations → API Keys and update TELEBROAD_API_KEY in Vercel.', 'key');
      }
      const text = await r.text();
      if (!r.ok) throw new Error(`Telebroad answered HTTP ${r.status}.`);
      let j: any;
      try { j = JSON.parse(text); } catch {
        const m = text.match(/^data: (.*)$/m);           // an event-stream answer carries one data line
        j = m ? JSON.parse(m[1]) : null;
      }
      if (!j) throw new Error('Telebroad sent an answer the portal could not read.');
      if (j.error) throw new TelebroadError(`Telebroad: ${j.error.message ?? JSON.stringify(j.error)}`);
      const res = j.result;
      if (res?.isError) {
        const msg = String(res.content?.[0]?.text ?? 'error');
        if (/403|forbidden|no access|don't have access/i.test(msg)) {
          throw new TelebroadError(/transcript/i.test(msg)
            ? 'The Telebroad API key cannot read transcripts. Give the key transcript access in the Telebroad Admin Center → Integrations → API Keys.'
            : 'The Telebroad API key is missing a permission for this.', 'access');
        }
        throw new TelebroadError(msg.split('\n').find((l) => /Info:|Message:/.test(l))?.replace(/^-+\s*/, '') ?? msg.slice(0, 200));
      }
      return (res?.structuredContent ?? JSON.parse(res?.content?.[0]?.text ?? 'null')) as T;
    } catch (e: any) {
      if (e instanceof TelebroadError) throw e;
      last = e;
      if (i < tries - 1) await sleep(1500 * (i + 1));
    }
  }
  throw new TelebroadError(`Telebroad could not be reached: ${(last as any)?.message ?? last}`);
}

export type TbCall = {
  id: string; time: string; direction: string; from: string; fromName?: string; to: string; toName?: string;
  dialled?: string; status: string; durationSec: number; talkSec: number; recorded?: boolean;
};

/** Every call to or from a number since a date, in New York time. Pages through all of them. */
export async function callsForNumber(number: string, start: string, end?: string): Promise<TbCall[]> {
  const out: TbCall[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const r = await tb<any>('query_calls', { start, ...(end ? { end } : {}), filters: { search: number },
      limit: 100, offset, timeZone: 'America/New_York', sort: 'time', sortDirection: 'asc' });
    const rows = (r?.calls ?? []) as TbCall[];
    out.push(...rows);
    if (rows.length < 100 || out.length >= Number(r?.total ?? 0)) break;
  }
  return out;
}

export type TbTranscript = { summary: string | null; bullets: string[]; purpose: string | null; sentiment: string | null;
  scores: Record<string, number>; actionRequired: boolean | null; text?: string | null };

const PUBLIC = 'https://api.account.telebroad.com/api/public/v1';

/** One read from Telebroad's public REST API (the address API keys work on). */
async function rest(path: string, needs = 'recordings:read'): Promise<any> {
  const key = process.env.TELEBROAD_API_KEY;
  if (!key) throw new TelebroadError('Telebroad is not connected: TELEBROAD_API_KEY is not set in Vercel.', 'key');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 60_000);
  const r = await fetch(`${PUBLIC}${path}`, { signal: ctl.signal, cache: 'no-store',
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } }).finally(() => clearTimeout(t));
  if (r.status === 401) throw new TelebroadError('Telebroad refused the API key (expired or revoked).', 'key');
  if (r.status === 403) throw new TelebroadError(`The Telebroad API key was refused for ${path.split('?')[0]} (it needs the ${needs} permission).`, 'access');
  if (r.status === 404) return null;
  if (!r.ok) throw new TelebroadError(`Telebroad answered HTTP ${r.status}.`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

const list = (x: any): any[] => Array.isArray(x) ? x : Array.isArray(x?.data) ? x.data : Array.isArray(x?.transcripts) ? x.transcripts
  : Array.isArray(x?.items) ? x.items : Array.isArray(x?.results) ? x.results : x && typeof x === 'object' ? [x] : [];

/**
 * Telebroad's transcript of one call, or null when it has none. An empty list
 * is normal — most calls are not transcribed — and is not a permission problem.
 * A transferred call has one transcript per recorded leg: they are read together.
 */
export async function transcriptOf(id: string): Promise<TbTranscript | null> {
  const legs = list(await rest(`/calls/${encodeURIComponent(id)}/transcripts`)).filter(Boolean);
  if (!legs.length) return null;
  const val = (o: any, ...k: string[]) => k.map((x) => o?.[x] ?? o?.ai?.[x] ?? o?.analysis?.[x] ?? o?.insights?.[x]).find((v) => v != null && v !== '');
  const text = (o: any) => {
    const t = val(o, 'text', 'transcript', 'fullText');
    if (typeof t === 'string') return t;
    const segs = val(o, 'segments', 'chunks', 'utterances');
    return Array.isArray(segs) ? segs.map((g: any) => `${g.speaker ?? g.channel ?? ''}: ${g.text ?? ''}`.trim()).join('\n') : '';
  };
  // Telebroad's own AI summary is `shortSummary` (Dec 7 2026); the others are kept for older answers.
  const summaries = legs.map((l) => val(l, 'shortSummary', 'summary', 'aiSummary')).filter((v) => typeof v === 'string') as string[];
  const bullets = legs.flatMap((l) => (val(l, 'bulletPoints', 'bullets', 'keyPoints') ?? []) as string[]);
  const first = (k: string[]) => legs.map((l) => val(l, ...k)).find((v) => v != null) ?? null;
  const scores: Record<string, number> = {};
  for (const k of ['customerSatisfaction', 'agentPerformance', 'score']) { const v = first([k]); if (typeof v === 'number') scores[k] = v; }
  const full = legs.map(text).filter(Boolean).join('\n\n');
  // Only Telebroad's own summary is a summary: the opening of a transcript read as one (Dec 7 2026), so none stands in.
  const summary = summaries.length ? summaries.join(' ') : null;
  if (!summary && !bullets.length && !full) return null;
  return { summary, bullets, purpose: first(['purpose', 'callPurpose']), sentiment: first(['sentiment', 'callSentiment']),
    scores, actionRequired: first(['actionRequired']), text: full ? full.slice(0, 20000) : null };
}

/*
 * Texts, read from the public REST API with the same key (scope messages:read): the account's SMS
 * conversations, and the messages of one (line, outside number). Telebroad's answer shapes are read
 * loosely, the way transcriptOf reads them, and each message is checked by smsOf (leasing-contacts-core).
 */
export async function smsConversations(): Promise<any[]> {
  const out: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const rows = list(await rest(`/sms/conversations?page=${page}&limit=100`, 'messages:read')).filter(Boolean);
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}
export async function smsConversation(line: string, number: string): Promise<any[]> {
  const r = await rest(`/sms/conversations/${encodeURIComponent(line)}/${encodeURIComponent(number)}?limit=200`, 'messages:read');
  const inner = r && !Array.isArray(r) && typeof r === 'object' ? (r.data && !Array.isArray(r.data) && typeof r.data === 'object' ? r.data : r) : r;
  const rows = Array.isArray(inner?.messages) ? inner.messages : Array.isArray(inner?.sms) ? inner.sms : Array.isArray(inner?.conversation) ? inner.conversation : list(r);
  const out = rows.filter(Boolean);
  // The answer's own field names, for Setup when its messages aren't understood (lib/leasing-contacts.ts).
  (out as any).keys = r && typeof r === 'object' && !Array.isArray(r) ? Object.keys(r).slice(0, 20) : Array.isArray(r) ? ['(a list)'] : [String(r)];
  return out;
}

/**
 * Sends one text from one of our Telebroad lines (owner, Dec 8 2026: "Text them ... should text the lead
 * through Telebroad"). POST /sms/messages with one recipient, so it is a private SMS and not a group
 * thread; it needs the API key's sms:send permission, and Telebroad charges for it. Returns Telebroad's
 * id for the message, the same id the text reader keeps (`tbsms:<id>`), so the text is on the timeline once.
 */
export async function sendSms(from: string, to: string, message: string): Promise<{ id: string | null; status: string | null }> {
  // The owner's switch (lib/env-flags.ts): on unless TELEBROAD_ENABLE_SMS is "false".
  if (!flagOn('TELEBROAD_ENABLE_SMS')) throw new TelebroadError(flagOffMessage('TELEBROAD_ENABLE_SMS'), 'access');
  const key = process.env.TELEBROAD_API_KEY;
  if (!key) throw new TelebroadError('Telebroad is not connected: TELEBROAD_API_KEY is not set in Vercel.', 'key');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30_000);
  // Never retried: a second try after a timeout could send the text twice.
  const r = await fetch(`${PUBLIC}/sms/messages`, {
    method: 'POST', signal: ctl.signal, cache: 'no-store',
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], message }),
  }).finally(() => clearTimeout(t));
  const text = await r.text();
  let j: any = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = null; }
  const why = String(j?.message ?? j?.error?.message ?? j?.error ?? j?.detail ?? '').slice(0, 200);
  if (r.status === 401) throw new TelebroadError('Telebroad refused the API key (expired or revoked).', 'key');
  if (r.status === 403) throw new TelebroadError(`Telebroad won’t send texts with this API key: it needs the sms:send permission (Telebroad Admin Center › Integrations › API Keys)${why ? `. Telebroad said: ${why}` : ''}.`, 'access');
  if (!r.ok) throw new TelebroadError(`Telebroad didn’t send the text (HTTP ${r.status}${why ? `: ${why}` : ''}).`);
  const d = j?.data && !Array.isArray(j.data) ? j.data : j;
  const m = Array.isArray(d?.messages) ? d.messages[0] : null;
  if (!m) throw new TelebroadError(`Telebroad sent nothing: the number was skipped${why ? ` (${why})` : ''}.`);
  return { id: m.id != null ? String(m.id) : null, status: m.status != null ? String(m.status) : null };
}

/**
 * Whether the key may send texts, asked without sending one (owner, Dec 8 2026: "Check if the API works now
 * for sms"): a send with no one to send to. Telebroad checks the key's permission first, so a key without
 * sms:send is refused (403) and one with it is told there is no one to send to (or sends nothing). Nobody
 * is ever texted by this. `allowed` is null when the answer says neither.
 */
export async function smsSendCheck(from: string): Promise<{ allowed: boolean | null; status: number; said: string }> {
  const key = process.env.TELEBROAD_API_KEY;
  if (!key) return { allowed: false, status: 0, said: 'TELEBROAD_API_KEY is not set' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20_000);
  try {
    const r = await fetch(`${PUBLIC}/sms/messages`, {
      method: 'POST', signal: ctl.signal, cache: 'no-store',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [], message: '' }),
    });
    const text = await r.text();
    let j: any = null;
    try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    const said = String(j?.message ?? j?.error?.message ?? j?.error ?? j?.detail ?? text ?? '').slice(0, 200);
    const allowed = r.status === 401 || r.status === 403 ? false : r.status === 400 || r.status === 422 || r.ok ? true : null;
    return { allowed, status: r.status, said };
  } finally { clearTimeout(t); }
}

/** The numbers we can text from (GET /sms/lines), digits as Telebroad wants them in `from`. */
export async function smsLines(): Promise<{ number: string; name: string }[]> {
  const rows = list(await rest('/sms/lines', 'sms:read')).filter(Boolean);
  return rows.map((x: any) => ({ number: String(x.number ?? '').replace(/\D/g, ''), name: String(x.name ?? '') })).filter((x) => x.number);
}

export type TbVoicemail = { mailbox: string; name: string; callerName: string; callerNumber: string; at: Date; transcript: string };
/** The latest voicemails of one mailbox, newest first (GET /voicemails, scope voicemails:read). Reading never marks one as heard. */
export async function voicemails(mailbox: string): Promise<TbVoicemail[]> {
  const r = await rest(`/voicemails?mailbox=${encodeURIComponent(mailbox)}&limit=100`, 'voicemails:read');
  const rows = r?.data?.voicemails ?? r?.voicemails ?? r?.data;
  if (!Array.isArray(rows)) throw new TelebroadError('Telebroad sent its voicemails in a shape the portal could not read.');
  return rows.map((v: any) => ({ mailbox: String(v.mailbox ?? ''), name: String(v.name ?? ''), callerName: String(v.callerName ?? ''), callerNumber: String(v.callerNumber ?? ''),
    at: new Date(typeof v.createdAt === 'number' ? v.createdAt * (v.createdAt < 1e11 ? 1000 : 1) : v.createdAt), transcript: String(v.transcription ?? '').trim() }))
    .filter((v: TbVoicemail) => v.name && !Number.isNaN(v.at.getTime()));
}
/** One voicemail's recording (WAV), or null when it is gone. */
export async function voicemailAudio(mailbox: string, name: string): Promise<Uint8Array | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 60_000);
  try {
    const r = await fetch(`${PUBLIC}/voicemails/${encodeURIComponent(mailbox)}/${encodeURIComponent(name)}/audio`, { signal: ctl.signal, cache: 'no-store',
      headers: { Authorization: `Bearer ${process.env.TELEBROAD_API_KEY}` } });
    if (r.status === 404) return null;
    if (!r.ok) throw new TelebroadError(`Telebroad answered HTTP ${r.status} for a voicemail's recording.`);
    return new Uint8Array(await r.arrayBuffer());
  } finally { clearTimeout(t); }
}
