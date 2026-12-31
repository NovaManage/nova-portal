/**
 * AppWork's make-ready board, as the portal's own AppWork admin user ("Nova Portal") sees it.
 * Server only: the sign-in and its session never reach a browser.
 *
 * AppWork's public API (lib/appwork.ts) cannot add, schedule, complete or mark N/A an item on a
 * make-ready card, so the portal does what AppWork's own board page does, recorded from the board
 * on Nov 18 2026 (owner's approval; AppWork asked the same day for these calls in its public API —
 * when they come, this file is the one to replace):
 *
 *   sign in      GET /sessions (the form's token and a session cookie), POST /sessions with
 *                _csrf_token, create[email], create[password]; then GET / sets `admin_token`.
 *   the board    GET /api/cards?status=…&property_ids=…&page_number=…&page_size=30 (pages from 0)
 *   add an item  POST /api/card_items {card_item: {card_id, make_ready_category_id, name, scheduled, action: 'create'}}
 *   change one   PATCH /api/card_items/{id}?{action}=true with the item as the board read it, plus
 *                {make_ready_category_id, card_id, action} — change_item (its day), complete, mark_na,
 *                revert (undo either), comment (description), assign (one of tech_id, vendor_id,
 *                admin_id set and the other two null; all three null takes the assignee off).
 *   who to assign GET /api/techs?assign=true, /api/vendors, /api/admins?active=true
 *   Every write answers {} — the board is read again to see it.
 *
 * The session: AppWork re-signs `admin_token` on nearly every answer; each one is good for 24 hours
 * from when it was signed. The newest cookies are kept (encrypted) in appwork_board_session, so every
 * server instance shares one session, and the morning read keeps it alive. A lapsed session signs in
 * again once. AppWork's tokens stay out of every message.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { activePropertiesFrom, cookieHeader, csrfFrom, signedOut, takeCookies, type Jar } from '@/lib/appwork-board-core';

type Db = any;

export class BoardError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) { super(message); this.status = status; }
}

const ORIGIN = 'https://admin.appworkco.com';
const email = () => (process.env.APPWORK_ADMIN_EMAIL || process.env.APPWORK_ADMIN_USERNAME || '').trim();
const password = () => process.env.APPWORK_ADMIN_PASSWORD || '';
/** AppWork keeps each client in its own schema; Nova's is "nova" (the board's window.client_schema). */
const schema = () => (process.env.APPWORK_CLIENT_SCHEMA || 'nova').trim();

export const boardConfigured = () => Boolean(email() && password());
/** Writes to AppWork are off unless switched on, so a preview or a test deploy never changes the real board. */
export const boardWritesOn = () => process.env.APPWORK_ENABLE_WRITES === 'true';

/* ------------------------------------------------------------ the kept session, encrypted */

const key = () => createHash('sha256').update(`appwork-board:${password()}`).digest();
function seal(jar: Jar): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(jar), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}
function open(data: string): Jar | null {
  try {
    const [iv, tag, body] = data.split('.').map((s) => Buffer.from(s, 'base64'));
    const d = createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8'));
  } catch { return null; } // a new password, or nothing kept: sign in again
}

/** One board conversation: the cookies in hand and where they are kept. Build with `boardSession(db)`. */
export type Board = {
  call: (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => Promise<any>;
  /** One of the admin site's own pages, as text (what its page script is given). */
  page: (path: string) => Promise<string>;
};

export async function boardSession(db: Db): Promise<Board> {
  if (!boardConfigured()) throw new BoardError('The portal has no AppWork sign-in yet: set APPWORK_ADMIN_EMAIL and APPWORK_ADMIN_PASSWORD in Vercel.');
  const { data } = await db.from('appwork_board_session').select('data').eq('id', true).maybeSingle();
  let jar: Jar = (data?.data && open(data.data)) || {};
  let dirty = false;
  const live = randomUUID();

  const keep = async () => {
    if (!dirty) return;
    dirty = false;
    await db.from('appwork_board_session').upsert({ id: true, data: seal(jar), updated_at: new Date().toISOString() });
  };
  const take = (res: Response) => {
    const set = typeof (res.headers as any).getSetCookie === 'function' ? (res.headers as any).getSetCookie() as string[] : [];
    if (set.length) { jar = takeCookies(jar, set); dirty = true; }
  };

  async function signIn() {
    jar = {};
    const form = await fetch(`${ORIGIN}/sessions`, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(25_000) });
    take(form);
    const token = csrfFrom(await form.text());
    if (!token) throw new BoardError('AppWork’s sign-in page has changed: the portal could not find its form. The board can’t be read or changed until the portal is updated.');
    const res = await fetch(`${ORIGIN}/sessions`, {
      method: 'POST', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(25_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader(jar), origin: ORIGIN, referer: `${ORIGIN}/sessions` },
      body: new URLSearchParams({ _csrf_token: token, 'create[email]': email(), 'create[password]': password() }).toString(),
    });
    take(res);
    // Signed in, AppWork sends the browser on to its home page, which issues admin_token.
    const loc = res.headers.get('location') ?? '';
    if (res.status < 300 || res.status >= 400 || /sessions|login/i.test(loc)) {
      throw new BoardError('AppWork refused the portal’s sign-in. Check APPWORK_ADMIN_EMAIL and APPWORK_ADMIN_PASSWORD in Vercel (the Nova Portal user in AppWork).', res.status);
    }
    const home = await fetch(`${ORIGIN}/`, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(25_000), headers: { cookie: cookieHeader(jar) } });
    take(home);
    if (!jar.admin_token) throw new BoardError('AppWork accepted the sign-in but gave no session. The board can’t be read or changed until the portal is updated.');
    await keep();
  }

  async function once(method: string, path: string, body: unknown) {
    return fetch(`${ORIGIN}${path}`, {
      method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(30_000),
      headers: {
        accept: 'application/json, text/plain, */*', ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        cookie: cookieHeader(jar), origin: ORIGIN, referer: `${ORIGIN}/make_ready`,
        'x-client-schema': schema(), 'x-time-zone': 'America/New_York', 'x-live-data-session': live,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async function call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<any> {
    if (!jar.admin_token) await signIn();
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response;
      try { res = await once(method, path, body); } catch (e: any) {
        // A write is never sent twice blind: it may have reached AppWork.
        if (method !== 'GET' || attempt === 2) throw new BoardError(`AppWork did not answer (${String(e?.message ?? e).slice(0, 120)}).`);
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      take(res);
      if (signedOut(res.status, res.headers.get('location'), res.headers.get('content-type'))) {
        if (attempt > 0) throw new BoardError('AppWork keeps refusing the portal’s session after signing in again.', res.status);
        await signIn();
        continue;
      }
      if (res.status === 429 || (res.status >= 500 && method === 'GET')) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
      const raw = await res.text();
      await keep();
      if (!res.ok) {
        let said = '';
        try { const j = JSON.parse(raw); said = String(j?.error ?? j?.message ?? j?.errors?.[0] ?? '').slice(0, 200); } catch { /* not JSON */ }
        throw new BoardError(`AppWork answered ${res.status}${said ? `: “${said}”` : ''}.`, res.status);
      }
      try { return raw ? JSON.parse(raw) : null; } catch { throw new BoardError('AppWork answered with something other than data.', res.status); }
    }
    throw new BoardError('AppWork is busy; try again in a minute.');
  }

  async function page(path: string): Promise<string> {
    if (!jar.admin_token) await signIn();
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${ORIGIN}${path}`, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(30_000),
        headers: { cookie: cookieHeader(jar), accept: 'text/html' } });
      take(res);
      // A page is HTML by nature, so only a refusal or a trip to the sign-in page means the session lapsed.
      if (signedOut(res.status, res.headers.get('location'), null)) { if (attempt) break; await signIn(); continue; }
      if (!res.ok) throw new BoardError(`AppWork answered ${res.status} for its board page.`, res.status);
      const text = await res.text();
      await keep();
      return text;
    }
    throw new BoardError('AppWork keeps refusing the portal’s session after signing in again.');
  }

  return { call, page };
}

/* ------------------------------------------------------------ the board */

const PAGE = 30;

/**
 * Every card the board lists under a status (notice, vacant or archived), page by page from 0 to a
 * short page. Archived cards are asked for only from a move-in date on (there are hundreds).
 */
export async function boardCards(b: Board, propertyIds: number[], status: string, extra: Record<string, string> = {}): Promise<any[]> {
  const out: any[] = [];
  for (let page = 0; page < 200; page++) {
    const q = new URLSearchParams({
      status, search: '', property_ids: propertyIds.join(','), start_move_out_date: '', start_move_in_date: '', end_move_out_date: '',
      end_move_in_date: '', tag_ids: '', floor_plan_ids: '', no_tags: '', page_number: String(page), page_size: String(PAGE),
      order_by: '', order_direction: '', ...extra,
    });
    const rows = await b.call('GET', `/api/cards?${q}`);
    if (!Array.isArray(rows)) throw new BoardError('AppWork’s board answered in a shape the portal doesn’t know.');
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** One card, found by its unit number at its property, under any status. */
export async function boardCard(b: Board, propertyId: number, unitNumber: string, cardId: number): Promise<any | null> {
  for (const status of ['vacant', 'notice', 'archived']) {
    const rows = await boardCards(b, [propertyId], status, { search: unitNumber });
    const hit = rows.find((c) => Number(c.id) === cardId);
    if (hit) return hit;
  }
  return null;
}

/**
 * The properties AppWork has active: the board page's own list (window.properties, each with
 * `active`). AppWork's public API lists every property, those no longer managed included (Hartford
 * Towers, Oakville Towers, Tov Towers, 296 Hudson on Nov 18 2026), and gives no active flag.
 */
export async function boardActiveProperties(b: Board): Promise<number[]> {
  const ids = activePropertiesFrom(await b.page('/make_ready'));
  if (!ids) throw new BoardError('AppWork’s board page has changed: the portal could not read its list of properties.');
  if (!ids.length) throw new BoardError('AppWork’s board page lists no active property.');
  return ids;
}

/** The kinds of item a card holds (Trash Out, Paint, Clean…): AppWork's task categories only. */
export async function boardCategories(b: Board, propertyIds: number[]): Promise<Array<{ id: number; name: string; index: number }>> {
  const rows = await b.call('GET', `/api/make_ready_categories?property_ids=${propertyIds.join(',')}`);
  return (Array.isArray(rows) ? rows : [])
    .filter((c: any) => c?.type === 'task' && c?.active !== false && !c?.deleted_at)
    .map((c: any) => ({ id: Number(c.id), name: String(c.name ?? '').trim(), index: Number(c.index ?? 0) }))
    .sort((a, c) => a.index - c.index);
}

export type ItemAction = 'change_item' | 'complete' | 'mark_na' | 'revert' | 'comment' | 'assign';
export type PersonKind = 'tech' | 'vendor' | 'admin';
export type Person = { kind: PersonKind; id: number; name: string; role: string | null };

/**
 * Who a task can be assigned to, as the board's own assign list offers: technicians and contractors,
 * vendors, and office users (AppWork's own system and support accounts left out). Names and ids
 * only: their emails and phone numbers are not kept.
 */
export async function boardPeople(b: Board): Promise<Person[]> {
  const [techs, vendors, admins] = await Promise.all([
    b.call('GET', '/api/techs?assign=true'), b.call('GET', '/api/vendors'), b.call('GET', '/api/admins?active=true'),
  ]);
  const list = (x: any) => (Array.isArray(x) ? x : []);
  const out: Person[] = [
    ...list(techs).filter((t: any) => t?.id != null && t?.name).map((t: any) => ({ kind: 'tech' as const, id: Number(t.id), name: String(t.name).trim(), role: t.type ? String(t.type) : 'Technician' })),
    ...list(vendors).filter((v: any) => v?.id != null && v?.name && v.active !== false).map((v: any) => ({ kind: 'vendor' as const, id: Number(v.id), name: String(v.name).trim(), role: 'Vendor' })),
    ...list(admins).filter((a: any) => a?.id != null && a?.name && a.active !== false && a.admin_type !== 'system' && !/^appwork\b/i.test(String(a.name)))
      .map((a: any) => ({ kind: 'admin' as const, id: Number(a.id), name: String(a.name).trim(), role: 'Office' })),
  ];
  return out.sort((x, y) => x.name.localeCompare(y.name));
}

/**
 * TEMPORARY (owner, Dec 31 2026: show when each technician last used the AppWork app). AppWork's admin site
 * shows it but its public API does not describe it, so this writes to the server log which fields AppWork's
 * answers about a technician have: their names, and the newest date in those that look like a last use. No
 * technician's name, email, phone or id is written. Taken out once the field is known.
 */
export async function logTechFields(b: Board): Promise<void> {
  const say = (what: string, v: unknown) => console.log(`tech-fields ${what}: ${JSON.stringify(v).slice(0, 3500)}`);
  const looks = /log|seen|activ|sign|session|device|version|online|last|_at$/i;
  const shape = (rows: any[]) => {
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))];
    const dates = Object.fromEntries(keys.filter((k) => looks.test(k)).map((k) => {
      const vals = rows.map((r) => r?.[k]).filter((v) => v != null);
      const days = vals.filter((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)).sort();
      return [k, { filled: vals.length, type: typeof vals[0], newest: days.at(-1) ?? null, oldest: days[0] ?? null }];
    }));
    return { rows: rows.length, keys, dates };
  };
  let id: number | null = null;
  for (const path of ['/api/techs', '/api/techs?assign=true', '/api/techs?active=true']) {
    try {
      const v = await b.call('GET', path);
      const rows = Array.isArray(v) ? v : Array.isArray(v?.entries) ? v.entries : [];
      id ??= rows.find((r: any) => r?.active !== false && r?.id != null)?.id ?? null;
      say(path, shape(rows));
    } catch (e: any) { say(path, `failed ${e?.status ?? ''}`); }
  }
  if (id != null) for (const [label, path] of [['one', `/api/techs/${id}`], ['detailed', `/api/techs/${id}?detailed_info=true`], ['detailed_info', `/api/techs/${id}/detailed_info`]]) {
    try { say(label, shape([await b.call('GET', path)])); } catch (e: any) { say(label, `failed ${e?.status ?? ''}`); }
  }
  // The admin site's own scripts (public files) say how its technician page reads it.
  for (const path of ['/techs', '/make_ready']) {
    try { say(`scripts ${path}`, [...(await b.page(path)).matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1])); } catch (e: any) { say(`scripts ${path}`, `failed ${e?.status ?? ''}`); }
  }
}

/** Add an item to a card. AppWork answers {}; the card is read again to find it. */
export async function addItem(b: Board, x: { cardId: number; categoryId: number; name: string; scheduled: string | null }) {
  await b.call('POST', '/api/card_items', { card_item: {
    card_id: x.cardId, scheduled: x.scheduled, vendor_id: null, tech_id: null, make_ready_category_id: x.categoryId, name: x.name, action: 'create',
  } });
}

/** Change one item, sending it back as the board read it with the change on top, as the board's own page does. */
export async function changeItem(b: Board, item: any, x: { cardId: number; categoryId: number | null; action: ItemAction; scheduled?: string | null; comment?: string;
  to?: { kind: PersonKind; id: number } | null }) {
  const body: any = { ...item, card_id: x.cardId, action: x.action };
  if (x.categoryId != null) body.make_ready_category_id = x.categoryId;
  if (x.action === 'change_item') body.scheduled = x.scheduled ?? null;
  if (x.action === 'comment') { body.description = x.comment ?? ''; body.attachment_uuids = []; }
  if (x.action === 'assign') {
    body.tech_id = x.to?.kind === 'tech' ? x.to.id : null;
    body.vendor_id = x.to?.kind === 'vendor' ? x.to.id : null;
    body.admin_id = x.to?.kind === 'admin' ? x.to.id : null;
    // The board sends the names it shows beside the ids; a stale name is left off rather than sent with a new id.
    body.tech = null; body.vendor = null; body.admin = null;
  }
  await b.call('PATCH', `/api/card_items/${Number(item.id)}?${x.action}=true`, { card_item: body });
}

/* ------------------------------------------------------------ inspections */

/** One inspection as AppWork's admin site holds it: its unit, where it stands, and who has it. */
export type BoardInspection = { id: number; propertyId: number | null; unit: string | null; status: string | null;
  tech: { id: number; name: string } | null; admin: { id: number; name: string } | null };

const someone = (x: any) => (x && x.id != null ? { id: Number(x.id), name: String(x.name ?? '').trim() } : null);

export async function boardInspection(b: Board, id: number): Promise<BoardInspection | null> {
  const r = await b.call('GET', `/api/inspections/${Number(id)}`);
  if (!r || r.id == null) return null;
  return { id: Number(r.id), propertyId: r.property_id != null ? Number(r.property_id) : null, unit: r.unit != null ? String(r.unit) : null,
    status: r.status != null ? String(r.status) : null, tech: someone(r.tech), admin: someone(r.admin) };
}

/**
 * Assign an inspection, as the inspection's own page in AppWork does (recorded Dec 10 2026: PATCH
 * /api/inspections/{id} with {"inspection":{"admin_id":…}}, answered {}). An office user goes in
 * admin_id; a technician in tech_id, the inspection's other assignee. AppWork answers {} either way, so
 * the caller reads it back (boardInspection) to see it took.
 */
export async function assignInspection(b: Board, id: number, to: { kind: 'tech' | 'admin'; id: number }) {
  await b.call('PATCH', `/api/inspections/${Number(id)}`, { inspection: to.kind === 'admin' ? { admin_id: Number(to.id) } : { tech_id: Number(to.id) } });
}
