/**
 * Google Workspace from the server: Gmail now (the leasing inbox), Calendar next (the leasing
 * calendar). Server only; never imported by a client component.
 *
 * The portal signs in as a service account with domain-wide delegation (set up once by a
 * Workspace admin, docs/leasing-plan.md › Setup), acting as one mailbox at a time and only with
 * the scopes the admin allowed. The key is the JSON file Google gives for the service account,
 * kept whole in GOOGLE_SERVICE_ACCOUNT_JSON on Vercel; it never reaches the browser and is never
 * logged. The mailbox it acts as is a setting (Leasing setup), never a literal here.
 *
 * Every answer is checked, and a refusal says what to fix in words, so a missing grant shows on
 * the page instead of looking like an empty inbox. Signing uses Node's own crypto: no library.
 */
import { createSign } from 'node:crypto';

export class GoogleError extends Error {
  /** 'setup' — not configured or not allowed (a person must fix it); 'other' — try again later. */
  kind: 'setup' | 'other';
  constructor(message: string, kind: 'setup' | 'other' = 'other') { super(message); this.name = 'GoogleError'; this.kind = kind; }
}

type Key = { client_email: string; private_key: string };
function serviceKey(): Key | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const k = JSON.parse(raw);
    if (!k.client_email || !k.private_key) return null;
    return { client_email: k.client_email, private_key: String(k.private_key).replace(/\\n/g, '\n') };
  } catch { return null; }
}
export const googleConfigured = () => serviceKey() !== null;

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
/** Read only, for bringing in the old inquiries sheet once (lib/leasing-sheet.ts). */
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const tokens = new Map<string, { token: string; until: number }>();

/** An access token acting as `mailbox` with `scope`, kept until a minute before it runs out. */
export async function accessToken(mailbox: string, scope: string): Promise<string> {
  const key = serviceKey();
  if (!key) throw new GoogleError('Google Workspace is not connected: GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel.', 'setup');
  const id = `${mailbox}|${scope}`;
  const hit = tokens.get(id);
  if (hit && hit.until > Date.now()) return hit.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: key.client_email, sub: mailbox, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = b64url(createSign('RSA-SHA256').update(`${head}.${claims}`).sign(key.private_key));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    // unauthorized_client: the admin has not allowed this scope for the service account.
    if (j.error === 'unauthorized_client' || j.error === 'access_denied') {
      throw new GoogleError(`Google refused: the service account may not act as ${mailbox} with ${scope.split('/').pop()}. A Workspace admin allows it under Security › API controls › Domain-wide delegation.`, 'setup');
    }
    if (j.error === 'invalid_grant') throw new GoogleError(`Google refused the sign-in for ${mailbox}: check the mailbox exists and the service account key is current.`, 'setup');
    throw new GoogleError(`Google sign-in failed (HTTP ${r.status}${j.error ? `, ${j.error}` : ''}).`);
  }
  tokens.set(id, { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 60) * 1000 });
  return j.access_token;
}

/** One Google API call as `mailbox`, retried on network trouble and 5xx, never on a refusal. */
export async function gapi<T = any>(mailbox: string, scope: string, url: string, init: { method?: string; body?: unknown } = {}, tries = 3): Promise<T> {
  let last: unknown = null;
  for (let i = 0; i < tries; i++) {
    try {
      const token = await accessToken(mailbox, scope);
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 30_000);
      const r = await fetch(url, {
        method: init.method ?? 'GET', signal: ctl.signal, cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      }).finally(() => clearTimeout(t));
      if (r.status === 401 || r.status === 403) {
        const j: any = await r.json().catch(() => ({}));
        throw new GoogleError(`Google refused (${r.status}): ${j?.error?.message ?? 'no access'}.`, 'setup');
      }
      if (r.status >= 500 || r.status === 429) throw new Error(`Google answered HTTP ${r.status}.`);
      if (!r.ok) {
        const j: any = await r.json().catch(() => ({}));
        throw new GoogleError(`Google: ${j?.error?.message ?? `HTTP ${r.status}`}`);
      }
      return (r.status === 204 ? null : await r.json()) as T;
    } catch (e) {
      if (e instanceof GoogleError) throw e;
      last = e;
      if (i < tries - 1) await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
    }
  }
  throw new GoogleError(`Google could not be reached: ${(last as any)?.message ?? last}`);
}

/* ------------------------------------------------------------------ Gmail */

const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';

export type GmailMessage = {
  id: string; threadId: string; internalDate: string; labelIds?: string[];
  payload: { headers?: { name: string; value: string }[]; mimeType?: string; body?: { data?: string }; parts?: GmailMessage['payload'][] };
};

/** The ids of messages matching a Gmail search, newest first, up to `max`. */
export async function gmailSearch(mailbox: string, q: string, max = 200): Promise<string[]> {
  const ids: string[] = [];
  let page: string | undefined;
  do {
    const u = new URL(`${GM}/messages`);
    u.searchParams.set('q', q); u.searchParams.set('maxResults', String(Math.min(100, max - ids.length)));
    if (page) u.searchParams.set('pageToken', page);
    const j = await gapi<{ messages?: { id: string }[]; nextPageToken?: string }>(mailbox, GMAIL_SCOPE, u.toString());
    ids.push(...(j.messages ?? []).map((m) => m.id));
    page = j.nextPageToken;
  } while (page && ids.length < max);
  return ids;
}

/** One page of the threads matching a Gmail search (ids only), and the token for the next page. */
export async function gmailThreadPage(mailbox: string, q: string, pageToken?: string | null, max = 50): Promise<{ ids: string[]; next: string | null }> {
  const u = new URL(`${GM}/threads`);
  u.searchParams.set('q', q); u.searchParams.set('maxResults', String(Math.min(100, max)));
  if (pageToken) u.searchParams.set('pageToken', pageToken);
  const j = await gapi<{ threads?: { id: string }[]; nextPageToken?: string }>(mailbox, GMAIL_SCOPE, u.toString());
  return { ids: (j.threads ?? []).map((t) => t.id), next: j.nextPageToken ?? null };
}

/** A whole thread, every message in full. */
export const gmailThread = (mailbox: string, id: string) =>
  gapi<{ id: string; messages?: GmailMessage[] }>(mailbox, GMAIL_SCOPE, `${GM}/threads/${id}?format=full`);

export const gmailGet = (mailbox: string, id: string) => gapi<GmailMessage>(mailbox, GMAIL_SCOPE, `${GM}/messages/${id}?format=full`);

/** A label's id by name, made if it doesn't exist yet ("Portal/Imported"). */
export async function gmailLabel(mailbox: string, name: string): Promise<string> {
  const j = await gapi<{ labels?: { id: string; name: string }[] }>(mailbox, GMAIL_SCOPE, `${GM}/labels`);
  const hit = (j.labels ?? []).find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (hit) return hit.id;
  const made = await gapi<{ id: string }>(mailbox, GMAIL_SCOPE, `${GM}/labels`, {
    method: 'POST', body: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' },
  });
  return made.id;
}

/** Archive: take the message out of the inbox and put the label on it. Nothing is deleted. */
export async function gmailArchive(mailbox: string, id: string, labelId: string): Promise<void> {
  await gapi(mailbox, GMAIL_SCOPE, `${GM}/messages/${id}/modify`, { method: 'POST', body: { addLabelIds: [labelId], removeLabelIds: ['INBOX'] } });
}

const unb64 = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** A message's headers, HTML and plain text, read from its parts. */
export function gmailContent(m: GmailMessage): { from: string; to: string; subject: string; messageId: string | null; html: string | null; text: string | null; at: Date } {
  const h = (n: string) => m.payload.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? '';
  let html: string | null = null, text: string | null = null;
  const walk = (p: GmailMessage['payload']) => {
    if (p.mimeType === 'text/html' && p.body?.data && html == null) html = unb64(p.body.data);
    else if (p.mimeType === 'text/plain' && p.body?.data && text == null) text = unb64(p.body.data);
    for (const c of p.parts ?? []) walk(c);
  };
  walk(m.payload);
  return { from: h('from'), to: [h('to'), h('cc')].filter(Boolean).join(', '), subject: h('subject'), messageId: h('message-id') || null, html, text, at: new Date(Number(m.internalDate)) };
}
