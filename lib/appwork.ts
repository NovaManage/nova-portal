/**
 * AppWork, read from the server only: its two tokens never reach a browser.
 *
 * Every call carries both headers, and the tokens are bound to Nova's production
 * environment, so there is nothing else to choose. The order list needs a property, so a
 * pull walks every property. Its `total` is not to be believed — summed over the
 * properties it said 1,644 where 610 rows came back — so paging stops on a short page.
 */

import { appworkDown, isWebPage } from '@/lib/appwork-down';

export class AppworkError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) { super(message); this.status = status; }
}

export const appworkConfigured = () =>
  Boolean(process.env.APPWORK_API_TOKEN && process.env.APPWORK_CLIENT_TOKEN);

/* Every call sits at the root of the host. Only the origin of the setting is used, so a value
   copied with a path on it — the docs page, a trailing /api — still reaches the API; with one
   the first pull answered 404 for /properties. */
const base = () => {
  const v = (process.env.APPWORK_BASE_URL || '').trim();
  try { return new URL(v.includes('://') ? v : `https://${v}`).origin; } catch { return 'https://api.appworkco.com'; }
};

/* A token never holds a space. Copied off a screen that wraps it, it arrives with line breaks
   inside, which a header cannot carry at all; so every space and break is taken out, and quotes
   around it too. */
const tidy = (v: string | undefined) => String(v ?? '').replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');

/* An error from fetch can quote the header it choked on, token and all. Nothing it says is
   shown or kept until the tokens are cut out of it. */
const scrub = (msg: string) => {
  let out = msg;
  for (const raw of [process.env.APPWORK_API_TOKEN, process.env.APPWORK_CLIENT_TOKEN]) {
    for (const piece of String(raw ?? '').split(/\s+/).filter((x) => x.length >= 6)) out = out.split(piece).join('…');
  }
  return /header/i.test(out) ? 'a token could not be sent as a header; copy it again from AppWork, all on one line' : out;
};

/* The two tokens look alike and are easily pasted into each other's boxes. When the pair is
   refused it is tried once the other way round; if that is what works, it is used from then
   on and said, so the settings can be put right. */
let swapped = false;
export const tokensSwapped = () => swapped;
const tokens = () => {
  const api = tidy(process.env.APPWORK_API_TOKEN), client = tidy(process.env.APPWORK_CLIENT_TOKEN);
  return swapped ? { api: client, client: api } : { api, client };
};

/** The reason in a refusal: `{"error": "…"}` or `{"message": "…"}`, or the text itself if short. */
export const reasonIn = (body: string) => {
  if (isWebPage(body)) return '';
  let v: any = null;
  try { v = JSON.parse(body); } catch { /* not JSON */ }
  const r = typeof v === 'string' ? v : v?.error ?? v?.message ?? v?.errors?.[0]?.message ?? v?.errors?.[0] ?? null;
  const text = String(r ?? (v == null ? body : '')).replace(/\s+/g, ' ').trim();
  return text && text.length <= 200 ? scrub(text) : '';
};

/* AppWork limits how fast it is asked (Dec 22 2026: the morning read was refused with 429 after paging 14,000
   orders and reading 2,500 in full, eight at a time). When it says "too many", every request waits, not
   only the one refused: they share this pause, so the others stop asking too instead of each being refused. */
let pauseUntil = 0;
const pauseFor = (ms: number) => { pauseUntil = Math.max(pauseUntil, Date.now() + ms); };
const paused = async () => { for (let w = pauseUntil - Date.now(); w > 0; w = pauseUntil - Date.now()) await new Promise((r) => setTimeout(r, w)); };
/** How long to wait after the n-th "too many requests" in a row: as long as AppWork asks, else 2, 4, 8 … up to 30 seconds. */
export function slowDown(retryAfter: string | null, n: number): number {
  const after = Number(retryAfter);
  return Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : Math.min(2000 * 2 ** n, 30_000);
}
/** Eight waits in a row (about two and a half minutes at most) before a 429 counts as a refusal. */
export const SLOWED_MAX = 8;

async function get(path: string, query: Record<string, string | number> = {}, retried = false): Promise<any> {
  if (!appworkConfigured()) {
    throw new AppworkError('AppWork is not connected yet: its two tokens are not set on the server.');
  }
  const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
  const url = `${base()}${path}${qs ? `?${qs}` : ''}`;
  let last: unknown = null;
  /* A gateway hiccup is tried again twice; anything AppWork itself says no to is not. */
  let slowed = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await paused();
      const res = await fetch(url, {
        headers: { 'x-api-token': tokens().api, 'x-client-token': tokens().client, accept: 'application/json' },
        cache: 'no-store', signal: AbortSignal.timeout(25_000),
      });
      /* Too many requests: wait as long as AppWork asks (or a growing pause) and ask again; this
         does not use up an attempt, but SLOWED_MAX in a row is a refusal. Every other request waits as well. */
      if (res.status === 429 && slowed < SLOWED_MAX) {
        pauseFor(slowDown(res.headers.get('retry-after'), slowed));
        slowed++; attempt--; continue;
      }
      if (res.status >= 500) { last = new AppworkError(appworkDown(`it answered ${res.status}`), res.status); continue; }
      if (res.status === 401 || res.status === 403) {
        const refusal = await res.text().catch(() => '');
        // AppWork refuses a token with data. A bare web page is its servers turning everyone away: no token would help.
        if (isWebPage(refusal)) throw new AppworkError(appworkDown(`its servers answered ${res.status}`), res.status);
        if (!retried) {
          swapped = !swapped;
          try { return await get(path, query, true); } catch (e) { swapped = !swapped; if (!(e instanceof AppworkError && e.status === res.status)) throw e; }
        }
        /* AppWork's own words, as it said them for the tokens the way round they are set: they
           name what it could not accept — "User not found", "Invalid Token/Cipher" — which says
           more about which token is wrong than any guess here could. */
        const said = reasonIn(refusal);
        /* What was sent, without sending the tokens anywhere: the host, and each token's length
           once tidied, so a token cut short or the wrong host shows at a glance. */
        const t = tokens(), sent = `sent to ${new URL(base()).host}: API token ${t.api.length} characters, client token ${t.client.length}`;
        throw new AppworkError(`AppWork refused the tokens with ${said ? `“${said}”` : `no reason given (${res.status})`}, `
          + `either way round (${sent}). Copy APPWORK_API_TOKEN and APPWORK_CLIENT_TOKEN again from AppWork into Vercel, then redeploy.`, res.status);
      }
      if (!res.ok) throw new AppworkError(`AppWork answered ${res.status} for ${path} at ${base()}`, res.status);
      return await res.json();
    } catch (e) {
      if (e instanceof AppworkError && e.status !== null && e.status < 500) throw e;
      last = e;
    }
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
  }
  throw last instanceof AppworkError ? last
    : new AppworkError(appworkDown(scrub(String((last as any)?.message ?? last)).slice(0, 160)));
}

export type AwProperty = { id: number; name: string; code: string | null; time_zone: string | null };

export async function awProperties(): Promise<AwProperty[]> {
  const body = await get('/properties');
  const rows = Array.isArray(body) ? body : Array.isArray(body?.entries) ? body.entries : [];
  return rows.map((p: any) => ({ id: Number(p.id), name: String(p.name ?? ''), code: p.code ?? null,
    time_zone: p.time_zone ?? null }));
}

/** AppWork's dates are MM-DD-YYYY. */
const awDate = (iso: string) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;

const PAGE = 100;

/**
 * Every row of a paged list: pages from 0, as AppWork's lists are (its docs say so for every list
 * but /orders/, whose "page number" turned out the same). Until Dec 2026 the order lists began at
 * page 1, so each property's first 100 orders were never read: a property with fewer than 100 had
 * none in the portal at all. A short page is the end; rows are kept once by id, so a page asked
 * twice, or a list that shifts under the read, never counts a row twice.
 */
export async function readPages(fetchPage: (n: number) => Promise<any>, size = PAGE, max = 400): Promise<any[]> {
  const byId = new Map<string, any>();
  const loose: any[] = [];
  for (let n = 0; n < max; n++) {
    const body = await fetchPage(n);
    const rows: any[] = Array.isArray(body?.entries) ? body.entries : Array.isArray(body) ? body : [];
    for (const r of rows) { if (r?.id != null) byId.set(String(r.id), r); else loose.push(r); }
    if (rows.length < size) break;
  }
  return [...byId.values(), ...loose];
}

/**
 * Every completed order at one property between two dates. Not used by the reads: the tubs and
 * compliance read every order (awOrders) and pick the finished ones themselves. The status filter
 * was dropped in Nov 2026 because finished orders were missing at whole properties; that was the
 * page-1 start above (a filtered list under 100 rows is all on page 0), not the filter.
 */
export async function awCompletedOrders(propertyId: number, fromIso: string, toIso: string): Promise<any[]> {
  return readPages((n) => get('/orders/', { property_id: propertyId, page_number: n, page_size: PAGE,
    status: 'completed', from_date: awDate(fromIso), to_date: awDate(toIso) }), PAGE, 200);
}

/**
 * Every order at one property between two dates, whatever its status: compliance needs the
 * open ones as well as the finished. No status is sent, so AppWork's own default (all) applies.
 */
export async function awOrders(propertyId: number, fromIso: string, toIso: string): Promise<any[]> {
  return readPages((n) => get('/orders/', { property_id: propertyId, page_number: n, page_size: PAGE,
    from_date: awDate(fromIso), to_date: awDate(toIso) }));
}

/**
 * One property's orders with one status, between two dates: for the daily check against AppWork, a
 * second way of asking from the full list the read uses. Its `total` is not believed; rows are counted.
 */
export async function awOrdersWithStatus(propertyId: number, status: 'assigned' | 'unassigned' | 'completed' | 'cancelled',
  fromIso: string, toIso: string): Promise<any[]> {
  return readPages((n) => get('/orders/', { property_id: propertyId, page_number: n, page_size: PAGE,
    status, from_date: awDate(fromIso), to_date: awDate(toIso) }));
}

/** Inspection templates (the client's own: "Move Out", "Annual"…), each with its id and name. */
export async function awInspectionTemplates(): Promise<{ id: number; name: string; active: boolean }[]> {
  const body = await get('/inspection_templates');
  const rows = Array.isArray(body) ? body : Array.isArray(body?.entries) ? body.entries : [];
  return rows.map((t: any) => ({ id: Number(t.id), name: String(t.name ?? ''), active: t.active !== false }));
}

/*
 * Inspections. The docs require a status but do not list the values; the live API answered for
 * "completed" and "open" (11/12/2026) and matched nothing for anything else, without refusing it.
 * Without a date range it answered only recent ones, so a range is always sent. Each status is
 * asked on its own; what each held is reported.
 */
export const INSPECTION_STATUSES = ['open', 'completed', 'cancelled'];
export type InspectionProbe = { label: string; total: number | null; error?: string };

/**
 * Every inspection at these properties created in a date range, open and completed. The live API
 * (11/12/2026) answered nothing when given a template filter, and only recent ones without a date
 * range; so the range is always sent, no template filter, and the template is chosen afterwards.
 */
export async function awInspections(propertyIds: number[], fromIso: string, toIso: string)
  : Promise<{ rows: any[]; probes: InspectionProbe[] }> {
  const seen = new Map<number, any>();
  const probes: InspectionProbe[] = [];
  for (const status of ['open', 'completed']) {
    let total: number | null = null;
    for (let n = 0; n < 300; n++) {
      const body = await get('/inspections', { property_ids: propertyIds.join(','), status, time_zone: 'America/New_York',
        page_number: n, page_size: PAGE, start_date: fromIso, end_date: toIso });
      const rows: any[] = Array.isArray(body?.entries) ? body.entries : [];
      if (total == null) total = Number.isFinite(Number(body?.total)) ? Number(body.total) : rows.length;
      for (const r of rows) seen.set(Number(r.id), r);
      if (rows.length < PAGE) break;
    }
    probes.push({ label: `${status} ${total ?? 0}`, total });
  }
  return { rows: [...seen.values()], probes };
}

/** One inspection in full (its status now, whatever the list says); a 404 is an inspection AppWork no longer has. */
export async function awInspection(id: number): Promise<any> {
  return get(`/inspections/${id}`);
}

/** One order with its events, and each event's attachments with a fresh address. */
export async function awOrder(id: number): Promise<any> {
  return get(`/orders/${id}`);
}

/** Run `fn` over `xs`, `n` at a time: forty-five properties one by one is a minute of waiting. */
export async function inBatches<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]); }
  }));
  return out;
}

/**
 * Whether anything on the make-ready board changed at or after a moment: AppWork's change feed
 * (GET /make_readies?updated_since=…). The feed holds back the last few seconds and stamps a change
 * when its write starts, so the caller asks from a minute before its last read. Removing a task is
 * not reported; the board is read whole now and then for that.
 */
export async function awMakeReadiesChangedSince(iso: string): Promise<boolean> {
  const body = await get('/make_readies', { updated_since: iso, page_size: 1, page_number: 0 });
  const rows: any[] = Array.isArray(body?.entries) ? body.entries : [];
  return rows.length > 0 || Number(body?.total ?? 0) > 0;
}

/** Every make ready AppWork has (at some properties, or all), whatever its status, each with its tasks (GET /make_readies). */
export async function awMakeReadies(propertyIds?: number[]): Promise<any[]> {
  return readPages((n) => get('/make_readies', { ...(propertyIds ? { property_ids: propertyIds.join(',') } : {}), page_number: n, page_size: PAGE }));
}

/** One make ready with its tasks (GET /make_readies/{id}), whichever list it is in on the board; null when AppWork has none by that id. */
export async function awMakeReady(id: number): Promise<any | null> {
  try { return await get(`/make_readies/${Number(id)}`); } catch (e: any) {
    if (e instanceof AppworkError && e.status === 404) return null;
    throw e;
  }
}

/* ------------------------------------------------------------------ writes */

/**
 * The portal writes to AppWork only for Compliance › Violations and Section 8: a work order for a case,
 * a note on it with the letter, and the hook that tells the portal when an order changes (owner, Dec 9
 * 2026). Nothing is written unless APPWORK_ENABLE_ORDERS=true on the server, and the caller logs every
 * write (compliance_vio_writes).
 */
export const appworkWritesOn = () => appworkConfigured() && process.env.APPWORK_ENABLE_ORDERS === 'true';

/**
 * One write. Unlike a read it is never sent twice on a timeout or a 5xx: AppWork may have made the order
 * before it failed to answer, and a second try would make a second order. The caller reads back instead.
 * A 429 is answered before anything is done, so it is waited out and sent again; so is a refusal of the
 * tokens, tried once the other way round as for a read.
 */
async function write(method: 'POST' | 'PUT', path: string, body: unknown, retried = false): Promise<{ status: number; body: any }> {
  if (!appworkWritesOn()) throw new AppworkError('Writing to AppWork is switched off (APPWORK_ENABLE_ORDERS is not true on the server).');
  for (let slowed = 0; ; slowed++) {
    let res: Response;
    try {
      await paused();
      res = await fetch(`${base()}${path}`, {
        method, body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(30_000),
        headers: { 'x-api-token': tokens().api, 'x-client-token': tokens().client, accept: 'application/json', 'content-type': 'application/json' },
      });
    } catch (e: any) {
      throw new AppworkError(`AppWork did not answer, so it is not known whether it took this: ${scrub(String(e?.message ?? e))}`);
    }
    if (res.status === 429 && slowed < SLOWED_MAX) {
      pauseFor(slowDown(res.headers.get('retry-after'), slowed));
      continue;
    }
    if ((res.status === 401 || res.status === 403) && !retried) {
      swapped = !swapped;
      try { return await write(method, path, body, true); } catch (e) { swapped = !swapped; throw e; }
    }
    const text = await res.text().catch(() => '');
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const said = reasonIn(text);
      throw new AppworkError(`AppWork answered ${res.status}${said ? `: “${said}”` : ''}`, res.status);
    }
    return { status: res.status, body: json };
  }
}

export type AwUnit = { id: number; number: string; street: string | null; external_id: string | null };

/** The units of one AppWork property: a unit's number is Rent Manager's unit name. */
export async function awUnits(propertyId: number): Promise<AwUnit[]> {
  const body = await get('/units', { property_id: propertyId });
  const rows: any[] = Array.isArray(body) ? body : Array.isArray(body?.entries) ? body.entries : Array.isArray(body?.units) ? body.units : [];
  return rows.map((u) => ({ id: Number(u.id), number: String(u.number ?? ''), street: u.address?.street ?? null, external_id: u.external_id ?? null }));
}

/** Make a work order; AppWork answers with its id. Assigning the technician is done in AppWork. */
export async function awCreateOrder(order: { property_id: number; unit_id: number; description: string; due_date?: string | null;
  priority_id?: number | null; created_by: string; entry_allowed?: boolean }): Promise<{ id: number; sent: any; answer: any; status: number }> {
  const sent = { order: { created_by: order.created_by, description: order.description, property_id: order.property_id, unit_id: order.unit_id,
    entry_allowed: order.entry_allowed ?? true, allow_sms: false,
    ...(order.due_date ? { due_date: awDate(order.due_date) } : {}), ...(order.priority_id ? { priority_id: order.priority_id } : {}) } };
  const r = await write('POST', '/orders', sent);
  const id = Number(r.body?.id ?? r.body?.order?.id);
  if (!Number.isFinite(id) || id <= 0) throw new AppworkError('AppWork took the order but did not say its number; look for it in AppWork before trying again.', r.status);
  return { id, sent, answer: r.body, status: r.status };
}

/** A file for a note: AppWork gives a place to put it, the bytes go there, and its id goes on the note. */
export async function awUpload(fileName: string, mime: string, bytes: Uint8Array): Promise<string> {
  const r = await write('POST', '/uploads', { upload: { filename: fileName, type: mime, pieces: 0 } });
  const url = r.body?.url, uuid = r.body?.uuid;
  if (!url || !uuid) throw new AppworkError('AppWork gave no place to upload the letter.');
  const put = await fetch(url, { method: 'PUT', body: bytes as any, headers: { 'content-type': mime }, signal: AbortSignal.timeout(60_000) });
  if (!put.ok) throw new AppworkError(`The letter did not upload to AppWork (${put.status}).`, put.status);
  return String(uuid);
}

/** A note on an order, with files already uploaded. */
export async function awAddNote(orderId: number, comment: string, attachments: string[] = []): Promise<{ id: number | null; status: number }> {
  const r = await write('POST', `/orders/${Number(orderId)}/notes`, { note: { comment, attachments } });
  return { id: Number(r.body?.id) || null, status: r.status };
}

/** The hooks AppWork calls, and a new one for orders. */
export async function awWebhooks(): Promise<{ id: number; type: string; url: string }[]> {
  const body = await get('/webhooks');
  const rows: any[] = Array.isArray(body) ? body : Array.isArray(body?.entries) ? body.entries : Array.isArray(body?.webhooks) ? body.webhooks : [];
  return rows.map((w) => ({ id: Number(w.id), type: String(w.type ?? ''), url: String(w.url ?? '') }));
}
export async function awAddWebhook(url: string): Promise<number | null> {
  const r = await write('POST', '/webhooks', { webhook: { type: 'order', url } });
  return Number(r.body?.id) || null;
}

/* ============================================================ an order's history (owner, Dec 22 2026) */

/** Who completed an order: AppWork's last "completed" event, as it names the person (a tech or an admin). */
export type AwCompleter = { name: string; id: number | null; type: string | null };
/** One status event of an order, as AppWork kept it: created, assigned to someone, taken back from them,
    completed, cancelled, reopened, or another change of status (kind "status", its own name in event). */
export type AwOrderEvent = { eventId: number; event: string;
  kind: 'created' | 'assigned' | 'revoked' | 'completed' | 'cancelled' | 'reopened' | 'status';
  techId: number | null; techName: string | null; at: string; byName: string | null; byType: string | null };

const awText = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const awNum = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const awWhen = (v: unknown) => { const t = Date.parse(String(v ?? '')); return Number.isNaN(t) ? null : new Date(t).toISOString(); };

/** An event that is not a change of status: notes, pictures and files (bulky, and nothing is counted from
    them). Everything else is kept on the order, so a status AppWork names in a way not seen yet is kept too. */
export const awChatter = (name: unknown) => /comment|photo|image|picture|attach|file|note|message|signature/i.test(String(name ?? ''));
/** Timers: kept on the order for the hours worked, but not part of its history of who held it. */
const awTimer = (name: string) => /timer|time_entry|time entry/i.test(name);

export function awEventKind(name: string): AwOrderEvent['kind'] | null {
  const n = name.toLowerCase();
  if (!n || awChatter(n) || awTimer(n)) return null;
  if (n === 'assigned') return 'assigned';
  if (n === 'assignment_revoked' || /unassign|revok/.test(n)) return 'revoked';
  if (n === 'completed') return 'completed';
  if (n === 'created') return 'created';
  if (/cancel|withdr/.test(n)) return 'cancelled';
  if (/reopen|re_open/.test(n)) return 'reopened';
  return 'status';
}

/**
 * An order's status events, oldest first (same minute: in AppWork's own order of ids). An assignment
 * names who it went to (tech_id, assignee_name), a taking back whom it was taken from; a completion
 * names whoever completed it (the event's author). AppWork shows a reopened order as a new "assigned"
 * after its "completed", so a reopened order has more than one completion, and each is kept.
 */
export function orderEventsOf(events: unknown): AwOrderEvent[] {
  const out: AwOrderEvent[] = [];
  for (const e of Array.isArray(events) ? events : []) {
    const name = awText((e as any)?.event_name);
    const kind = awEventKind(name);
    const id = awNum((e as any)?.id), at = awWhen((e as any)?.datetime ?? (e as any)?.inserted_at);
    if (!kind || id == null || !at) continue;
    const by = awText((e as any)?.created_by) || null, byType = awText((e as any)?.created_by_type) || null;
    const toTech = kind === 'assigned' || kind === 'revoked';
    out.push({ eventId: id, event: name.toLowerCase(), kind, at, byName: by, byType,
      techId: toTech ? awNum((e as any)?.tech_id) : kind === 'completed' ? awNum((e as any)?.created_by_id) : null,
      techName: toTech ? awText((e as any)?.assignee_name) || null : kind === 'completed' ? by : null });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.eventId - b.eventId);
}

/** Who completed it last (a reopened order: whoever completed it in the end), or null when no event says. */
export function completerOf(events: unknown): AwCompleter | null {
  const done = orderEventsOf(events).filter((a) => a.kind === 'completed' && a.byName);
  const last = done[done.length - 1];
  return last ? { name: last.byName!, id: last.techId, type: last.byType } : null;
}
