/**
 * Rent Manager 12 Web API, for posting a payroll run.
 *
 * Adapted from NovaManage/rm-mcp-server (src/rentManager.js): the same
 * sign-in, the same one-session-moved-between-locations rule, the same
 * rate-limit pacing and the same reading of a closed period. What differs:
 *
 *  - It lives inside server actions, not an always-on server, yet it keeps
 *    ONE login: the token is stored (server-side only, in rm_session) and
 *    reused by every action, and a fresh sign-in happens only when Rent
 *    Manager has let that token expire. Rent Manager caps the sessions a user
 *    may hold; signing in per action used them all up.
 *  - Because the one session is moved between locations, an action holds it
 *    for its length (a lease, released at the end or after five minutes), so
 *    two actions can never move the same session under each other's feet.
 *  - A closed period is a hard stop. The MCP server can override a hard close
 *    with a one-time code; this client never sends IgnoreHardClose, and has
 *    no way to.
 *  - Writes are off unless RM_ENABLE_POSTING is "true", whatever the caller
 *    asks for.
 *
 * Every location is its own database. Nothing here carries an ID from one
 * location to another: every call names the location it is for.
 *
 * Server-only. The password is never logged or returned.
 */

export class RmError extends Error {
  status?: number;
  body?: unknown;
  closedPeriod?: boolean;
  /** Rent Manager's "the last management fee for this property was posted on …" warning. */
  managementFee?: boolean;
  constructor(message: string, opts: { status?: number; body?: unknown; closedPeriod?: boolean; managementFee?: boolean } = {}) {
    super(message);
    this.name = 'RmError';
    Object.assign(this, opts);
  }
}

/**
 * Rent Manager refuses to change a charge dated before the property's last management fee
 * ("Property X belongs to an ownership for Y. The last management fee posted for this property
 * was on 10/31/2026.", a ManagementFeeBackDateException) unless the user may override it. Changing
 * rent to U&O moves income from one income type to another and leaves the gross income the fee
 * was worked out on as it was, so collections overrides it (owner, Nov 2026).
 */
export const isManagementFeeWarning = (data: any) =>
  Boolean(data && typeof data === 'object' && data.Exception === 'ManagementFeeBackDateException');

/**
 * The `saveOptions` value Rent Manager takes to override that warning ("Management Fee Post Date
 * Warning"): `IgnoreManagementFeePostDates,true`, copied by the owner from the request Rent
 * Manager's own web app sends when Yes is clicked on the warning (found Nov 3 2026, posting the
 * Risk Protection charges). The name must be exact: Rent Manager refuses any other as unknown
 * ("The given key was not present in the dictionary"), as it did IgnoreManagementFeeBackDate and
 * every other name tried on Nov 24 2026. RM_MGMT_FEE_SAVE_OPTION can replace it if Rent Manager
 * renames it.
 */
export const MGMT_FEE_SAVE_OPTION = 'IgnoreManagementFeePostDates,true';
export const rmManagementFeeOverride = () => (process.env.RM_MGMT_FEE_SAVE_OPTION ?? '').trim() || MGMT_FEE_SAVE_OPTION;

export const rmConfigured = () =>
  Boolean(process.env.RM_BASE_URL && process.env.RM_USERNAME && process.env.RM_PASSWORD);

export const rmPostingEnabled = () => process.env.RM_ENABLE_POSTING === 'true';

/** "test" or "live", as the portal labels it — shown on every screen that posts. */
export const rmEnvironment = () => (process.env.RM_ENVIRONMENT ?? 'unlabelled').toLowerCase();

/** The only collections a payroll write may go to: new bills, new invoice charges. */
const WRITABLE = new Set(['Bills', 'Charges']);

/**
 * What collections may write, and nothing else: the eviction on a tenant, its
 * history notes, the NTQ fee and the U&O changes, the late-fee flag, and a
 * payment's allocation. Every route here was proven on the test tenant. Each one is pressed for by a person in the
 * portal; this list is the second lock behind RM_ENABLE_POSTING.
 */
const COLLECTIONS_WRITABLE: { method: 'POST' | 'DELETE'; path: RegExp }[] = [
  { method: 'POST', path: /^Tenants$/ },
  { method: 'POST', path: /^Tenants\/\d+\/Evictions$/ },
  { method: 'POST', path: /^Tenants\/\d+\/HistoryNotes$/ },
  { method: 'POST', path: /^Charges$/ },
  { method: 'DELETE', path: /^Charges\/\d+$/ },
  { method: 'POST', path: /^RecurringCharges$/ },
  { method: 'POST', path: /^Payments$/ },
  { method: 'POST', path: /^Payments\/\d+\/Allocations$/ },
  // A file on a history note (the served NTQ), sent as a form upload.
  { method: 'POST', path: /^HistoryNotes\/\d+\/UploadAttachment$/ },
  // The whole SSN of each person on a moved prospect (owner, Dec 30 2026), read from the old location's unmasked route.
  { method: 'POST', path: /^Contacts\/\d+\/UpdateSSN$/ },
];

/**
 * What Inventory may write (docs/inventory-plan.md 3.5): a new purchase order and its bill for what Nova
 * bought, and each week a new invoice to a portfolio's customer account and a new bill in the property's own
 * location, and a new inventory item for an appliance size the catalog didn't have. Never a payment (ePay makes the
 * deposits), never an edit or a delete.
 */
const INVENTORY_WRITABLE: { method: 'POST' | 'DELETE'; path: RegExp }[] = [
  { method: 'POST', path: /^PurchaseOrders$/ },
  { method: 'POST', path: /^Bills$/ },
  { method: 'POST', path: /^Invoices$/ },
  // The vendor's document on its bill, and the week's statement on each location bill: Rent Manager's form
  // upload, the same route collections uses on a history note. Never on an invoice or anything else.
  { method: 'POST', path: /^Bills\/\d+\/UploadAttachment$/ },
  // A new appliance size added to the catalog from a purchase's review (owner, Dec 29 2026): its inventory
  // item in the billing location, set up like the catalog's other appliances there. Never an edit.
  { method: 'POST', path: /^InventoryItems$/ },
  // The vendor bill tied to its purchase order, as the office ties them in Rent Manager (owner, Dec 30 2026).
  // The only way: the bill's PurchaseOrderID and the order's BillID are read-only (docs/rent-manager-api.md).
  { method: 'POST', path: /^PurchaseOrders\/\d+\/LinkToBill$/ },
  // The order moved on as the office does it (owner, Dec 29 2026): approved when created, received when its
  // appliances are scanned in, closed once received and billed. Never reopened, unlinked or edited.
  { method: 'POST', path: /^PurchaseOrders\/\d+\/(Approve|Receive|Close)$/ },
  // A purchase edited after posting (owner, Dec 30 2026): the order's lines changed, added or deleted while
  // it is Pending or Approved; the bill itself is saved again through `Bills` above, while nothing is paid.
  { method: 'POST', path: /^PurchaseOrders\/\d+\/PurchaseOrderDetails$/ },
  { method: 'DELETE', path: /^PurchaseOrders\/\d+\/PurchaseOrderDetails$/ },
];

/**
 * What Leasing may write (owner, Dec 29 and 30 2026): a prospect, to reserve a unit for a lead (its ReservedUnitID and
 * ReservedMoveIn, Rent Manager's own reservation), change that move-in or take it off, making the prospect first when
 * the lead has none, or moving it to another location (a new prospect there with its history, the old one marked lost).
 * Never a tenant, a lease or a charge.
 */
const LEASING_WRITABLE: { method: 'POST'; path: RegExp }[] = [
  { method: 'POST', path: /^Prospects$/ },
  // Moving a prospect to another location (owner, Dec 30 2026): the old prospect's history copied to the new one, a
  // note each, and each of its files attached to a note (the form upload collections uses).
  { method: 'POST', path: /^Prospects\/\d+\/HistoryNotes$/ },
  { method: 'POST', path: /^HistoryNotes\/\d+\/UploadAttachment$/ },
  // The whole SSN of each person on a moved prospect (owner, Dec 30 2026), read from the old location's unmasked route.
  { method: 'POST', path: /^Contacts\/\d+\/UpdateSSN$/ },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const parse = (t: string) => { try { return JSON.parse(t); } catch { return t; } };

/** How long one action may hold the login, and how long another waits for it. */
const LEASE_SECONDS = 300;
const WAIT_MS = 45_000;
/** After "most sessions": wait this long, try once more, and again — then stop. */
const SESSION_BACKOFF_MS = [30_000, 60_000, 120_000];

/**
 * For a scheduled read (`outageWaits`): the waits it may spend in all while Rent Manager is down (502, 503,
 * 504, or no answer). On Dec 23 2026 Rent Manager was down for about two minutes at 5:15 AM and two morning
 * jobs gave up after 17 seconds. About two and a half minutes, shared by every read the action makes.
 */
export const RM_OUTAGE_WAITS = [5_000, 10_000, 20_000, 30_000, 30_000, 30_000, 30_000];

/** Said when an action given a time to stop (`until`) reaches it: its login is handed back as it ends. */
export const OUT_OF_TIME = 'Rent Manager was not finished in the time this read had; the login was handed back and the next read carries on.';

/** Said when another action held the login for as long as this one waits. */
export const RM_BUSY = 'Rent Manager is busy with another action in the portal. Try again in a minute.';

export const NO_FREE_SESSION = 'Rent Manager has no free session for this user right now; try again in a few '
  + 'minutes. Nothing was half-posted: a post picks up from where it stopped.';

/**
 * Where the portal keeps its one login. In production a single database row
 * the service client alone can read (rm_session); in a test, memory.
 */
export type RmStore = {
  /** Takes the login for one action, if nobody else holds it: its token and location, or null. */
  take(holder: string, seconds: number): Promise<{ token: string | null; location_id: number | null } | null>;
  save(holder: string, patch: Record<string, unknown>): Promise<void>;
};

let storeForTests: RmStore | null = null;
/** Tests only: keep the login in memory instead of the database. */
export function setRmStoreForTests(s: RmStore | null) { storeForTests = s; }

async function databaseStore(): Promise<RmStore> {
  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const db = supabaseAdmin();
  if (!db) throw new RmError('The portal cannot keep its Rent Manager login (no service key is set).');
  return {
    async take(holder, seconds) {
      const { data, error } = await db.rpc('rm_session_take', { p_holder: holder, p_seconds: seconds });
      if (error) throw new RmError(`The portal could not take its Rent Manager login: ${error.message}`);
      return (Array.isArray(data) ? data[0] : data) ?? null;
    },
    async save(holder, patch) {
      // A save that failed is said, not swallowed: the stored location decides where the next write goes.
      const { error } = await db.from('rm_session').update(patch).eq('id', true).eq('holder', holder);
      if (error) throw new RmError(`The portal could not keep its Rent Manager login up to date: ${error.message}`);
    },
  };
}

export type RmOpts = {
  waitMs?: number; patient?: boolean; backoffMs?: number[]; until?: number;
  /** How a scheduled read waits while Rent Manager is down (RM_OUTAGE_WAITS); a page never does. */
  outageWaits?: number[];
};

export class RmClient {
  private base: string;
  private token: string | null = null;
  private location: number | null = null;
  private remaining: number | null = null;
  private resetAt: number | null = null;
  private holder = crypto.randomUUID();
  private held = false;
  private store: RmStore | null = null;
  private signingIn: Promise<void> | null = null;

  /** How long to wait for the login when another action holds it. */
  private waitMs: number;
  /** A background job may wait out "most sessions"; a page does not. */
  private patient: boolean;
  private backoffMs: number[];
  /**
   * When this action must be done (a clock time in ms), or null for no limit. Every wait and every call
   * is cut to it, so a job that a server stops at its own time limit (the leasing sync, 280 s) hands the
   * login back first instead of leaving it held for the lease's five minutes.
   */
  private until: number | null;
  /** Aborts every request still going at `until`, its answer's body too, so nothing hangs past it. */
  private stop = new AbortController();
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  /** The waits left to ride out Rent Manager being down; empty for everything but a scheduled read. */
  private outageWaits: number[];

  constructor(opts: RmOpts = {}) {
    this.outageWaits = [...(opts.outageWaits ?? [])];
    this.until = opts.until ?? null;
    if (this.until != null) this.stopTimer = setTimeout(() => this.stop.abort(), Math.max(0, this.until - Date.now()));
    this.waitMs = opts.waitMs ?? WAIT_MS;
    this.patient = opts.patient ?? false;
    this.backoffMs = opts.backoffMs ?? SESSION_BACKOFF_MS;
    if (!rmConfigured()) {
      throw new RmError('RM_BASE_URL, RM_USERNAME and RM_PASSWORD must be set in Vercel.');
    }
    this.base = process.env.RM_BASE_URL!.replace(/\/+$/, '');
  }

  /** Takes the portal's one login for this action, waiting while another action has it. */
  private async open() {
    if (this.held) return;
    this.store = storeForTests ?? await databaseStore();
    const until = Math.min(Date.now() + this.waitMs, this.until ?? Infinity);
    for (;;) {
      const row = await this.store.take(this.holder, LEASE_SECONDS);
      if (row) {
        this.held = true;
        this.token = row.token ?? null;
        this.location = row.location_id ?? null;
        return;
      }
      if (Date.now() > until) {
        if (this.until != null && Date.now() > this.until) throw new RmError(OUT_OF_TIME);
        throw new RmError(RM_BUSY);
      }
      await sleep(Math.min(1500, this.waitMs));
    }
  }

  private async save(patch: Record<string, unknown>) {
    if (!this.held || !this.store) return;
    await this.store.save(this.holder, patch);
  }

  /** Hands the login back, keeping its token and location for the next action. */
  async close() {
    if (this.stopTimer) { clearTimeout(this.stopTimer); this.stopTimer = null; }
    if (!this.held) return;
    await this.save({ location_id: this.location, last_used_at: new Date().toISOString(),
      holder: null, lease_until: null });
    this.held = false;
  }

  /** A pause that would run past `until` is not taken: the action stops there instead. */
  private async nap(ms: number) {
    if (this.until != null && Date.now() + ms > this.until) throw new RmError(OUT_OF_TIME);
    await sleep(ms);
  }

  private async fetch(url: string, init: RequestInit, timeoutMs = 60_000) {
    if (this.until != null) {
      const left = this.until - Date.now();
      if (left <= 0) throw new RmError(OUT_OF_TIME);
      timeoutMs = Math.min(timeoutMs, left);
    }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const signal = this.until != null ? AbortSignal.any([ctl.signal, this.stop.signal]) : ctl.signal;
    try { return await fetch(url, { ...init, signal, cache: 'no-store' }); }
    catch (e: any) {
      if (this.stop.signal.aborted) throw new RmError(OUT_OF_TIME);
      throw new RmError(e?.name === 'AbortError'
        ? `Rent Manager did not answer within ${timeoutMs / 1000}s.`
        : `Could not reach Rent Manager: ${e?.message ?? e}`);
    } finally { clearTimeout(t); }
  }

  /**
   * A call that changes nothing (a read, or moving the session to a location), asked again while Rent Manager
   * is down and there are waits left. Never used for a write: one with no answer may have been saved.
   */
  private async rideOut(send: () => Promise<Response>): Promise<Response> {
    for (;;) {
      let res: Response | null = null; let err: unknown = null;
      try { res = await send(); } catch (e) { if (!rmTransient(e)) throw e; err = e; }
      if (res && !rmTransient({ status: res.status })) return res;
      const ms = this.outageWaits.shift();
      if (ms == null) { if (res) return res; throw err; }
      await res?.text().catch(() => {});
      await this.nap(ms);
    }
  }

  /**
   * A fresh sign-in — only when there is no stored token or Rent Manager has
   * rejected it, and only ever one at a time for this action (the lease keeps
   * other actions out). "Most sessions" is not retried in a loop: a background
   * job waits 30 s, 60 s, then 120 s, trying once after each; a page does not
   * wait. Either way the answer is then a plain message.
   */
  private signIn(): Promise<void> {
    if (!this.signingIn) this.signingIn = this.doSignIn().finally(() => { this.signingIn = null; });
    return this.signingIn;
  }

  private async doSignIn() {
    const waits = this.patient ? [0, ...this.backoffMs] : [0];
    let text = '';
    let res: Response | null = null;
    for (const wait of waits) {
      if (wait) {
        if (this.until != null && Date.now() + wait > this.until) break;   // no time to wait it out
        await sleep(wait);
      }
      res = await this.fetch(`${this.base}/Authentication/AuthorizeUser`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ Username: process.env.RM_USERNAME, Password: process.env.RM_PASSWORD }),
      });
      text = await res.text();
      if (res.ok) break;
      const p: any = parse(text);
      // Never echo the request: it holds the password.
      if (!/maximum number of times/i.test(String(p?.DeveloperMessage ?? ''))) {
        throw new RmError(`Rent Manager sign-in failed (HTTP ${res.status}). Check RM_USERNAME and RM_PASSWORD.`,
          { status: res.status });
      }
    }
    if (!res?.ok) throw new RmError(NO_FREE_SESSION, { status: res?.status });
    const p: any = parse(text);
    this.token = typeof p === 'string' ? p.trim() : p?.Token ?? String(text).replace(/^"|"$/g, '').trim();
    if (!this.token) throw new RmError('Rent Manager sign-in returned no token.');
    this.location = null;
    // Kept for every later action: this is the one session the portal holds.
    const now = new Date().toISOString();
    await this.save({ token: this.token, location_id: null, signed_in_at: now, last_used_at: now });
  }

  private headers(extra: Record<string, string> = {}) {
    return { Accept: 'application/json', 'X-RM12Api-ApiToken': this.token!, ...extra };
  }

  /** Moves the session to a location. Every call that touches data names one. */
  private async useLocation(locationId: number) {
    if (this.location === locationId) return;
    /* The stored location is what lets the next action skip this call. So it is cleared
       before Rent Manager is asked to move, and written again only once it has: if this
       dies in between, the next action finds no location on record and switches for
       itself, instead of trusting one Rent Manager has already left — and posting one
       location's IDs into another. */
    this.location = null;
    await this.save({ location_id: null });
    const url = `${this.base}/Authentication/ChangeLocation?locationID=${locationId}`;
    const move = () => this.rideOut(() => this.fetch(url, { method: 'POST', headers: this.headers() }));
    let res = await move();
    if (res.status === 401) { await this.signIn(); res = await move(); }
    if (!res.ok) {
      throw new RmError(`Rent Manager could not switch to location ${locationId} (HTTP ${res.status}).`,
        { status: res.status, body: parse(await res.text()) });
    }
    this.location = locationId;
    await this.save({ location_id: locationId });
  }

  /** Waits rather than spending the company's last few requests in a window. */
  private async pace() {
    if (this.remaining !== null && this.remaining <= 25 && this.resetAt) {
      const ms = Math.min(this.resetAt * 1000 - Date.now() + 500, 70_000);
      if (ms > 0) await this.nap(ms);
      this.remaining = null;
    }
  }

  private noteRate(h: Headers) {
    const rem = h.get('x-ratelimit-remaining') ?? h.get('x-rateremaining');
    const reset = h.get('x-ratelimit-reset') ?? h.get('x-ratetimeleft');
    if (rem !== null) this.remaining = Number(rem);
    if (reset !== null) this.resetAt = Number(reset);
  }

  async request(method: 'GET' | 'POST' | 'DELETE', path: string, opts: {
    /** Required for anything about data; only the list of locations may omit it. */
    locationId?: number; query?: Record<string, string | number>; body?: unknown;
    /** A file upload (multipart). Used instead of body. */
    form?: FormData;
    /** Collections writes are checked against their own, separate list. */
    scope?: 'payroll' | 'collections' | 'inventory' | 'leasing';
    /**
     * Rent Manager's own override of a warning it raises on a save (its `saveOptions`). Only
     * the management-fee back-date override is ever sent, and only by collections; a closed
     * period is never overridden here.
     */
    saveOptions?: string;
  }): Promise<{ status: number; data: any; total: number | null }> {
    if (method !== 'GET' && !rmPostingEnabled()) {
      throw new RmError('Posting to Rent Manager is switched off (RM_ENABLE_POSTING is not "true").');
    }
    const clean = String(path).replace(/^\/+/, '');
    if (!clean || clean.includes('://') || clean.split('/').includes('..')) {
      throw new RmError(`Invalid Rent Manager path: ${path}`);
    }
    const url = new URL(`${this.base}/${clean}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, String(v));
    if (opts.saveOptions) {
      if (method === 'GET' || opts.scope !== 'collections' || /hardclose/i.test(opts.saveOptions)
        || !/^[A-Za-z]+(,(true|false))?$/.test(opts.saveOptions)) {
        throw new RmError('That Rent Manager override is not one the portal sends.');
      }
    }
    // Sent as Rent Manager's own web app sends it (the comma unencoded): ?saveOptions=Name,true
    const target = opts.saveOptions ? `${url.toString()}${url.search ? '&' : '?'}saveOptions=${opts.saveOptions}` : url.toString();

    if (method !== 'GET' && opts.locationId == null) {
      throw new RmError('A write must name the location it is for.');
    }
    // The portal creates bills and invoice charges, nothing else: no checks, no
    // payments, and never an edit to a record that is already there.
    if (method !== 'GET') {
      const ok = opts.scope === 'collections'
        ? COLLECTIONS_WRITABLE.some((w) => w.method === method && w.path.test(clean))
        : opts.scope === 'inventory'
          ? INVENTORY_WRITABLE.some((w) => w.method === method && w.path.test(clean))
          : opts.scope === 'leasing'
            ? LEASING_WRITABLE.some((w) => w.method === method && w.path.test(clean))
            : method === 'POST' && WRITABLE.has(clean);
      if (!ok) throw new RmError(`The portal does not ${method === 'DELETE' ? 'delete' : 'write'} ${clean} in Rent Manager.`);
    }
    await this.open();
    if (!this.token) await this.signIn();
    if (opts.locationId != null) await this.useLocation(opts.locationId);
    await this.pace();

    const once = () => this.fetch(target, {
      method,
      // A form sets its own multipart boundary header.
      headers: this.headers(opts.form ? {} : opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
    const send = method === 'GET' ? () => this.rideOut(once) : once;
    let res = await send();
    if (res.status === 401) {
      await this.signIn();
      if (opts.locationId != null) await this.useLocation(opts.locationId);
      res = await send();
    }
    for (let i = 0; res.status === 429 && i < 2; i++) {
      this.noteRate(res.headers);
      await res.text().catch(() => {});
      await this.nap(Math.min(Number(res.headers.get('retry-after') ?? 60), 70) * 1000);
      res = await send();
    }
    this.noteRate(res.headers);
    const text = await res.text().catch((e) => { throw this.stop.signal.aborted ? new RmError(OUT_OF_TIME) : e; });
    const data = text ? parse(text) : null;

    if (!res.ok) {
      // Rent Manager reports a closed period as HTTP 500 carrying a HardCloseException.
      if (data && typeof data === 'object' && (data as any).Exception === 'HardCloseException') {
        throw new RmError(`The accounting period is closed in location ${opts.locationId}: `
          + `${(data as any).UserMessage ?? 'hard close date has passed'}. Nothing was posted.`,
          { status: 423, body: data, closedPeriod: true });
      }
      // Rent Manager's own words, when it gives them, say more than the status code.
      const said = data && typeof data === 'object' ? String((data as any).DeveloperMessage ?? (data as any).UserMessage ?? '').trim() : '';
      throw new RmError(`Rent Manager returned HTTP ${res.status} for ${method} ${clean}${said && said !== 'Unspecified Error' ? `: ${said}` : '.'}`,
        { status: res.status, body: data, managementFee: isManagementFeeWarning(data) });
    }
    const total = Number(res.headers.get('x-total-results') ?? res.headers.get('x-totalresults'));
    return { status: res.status, data, total: Number.isFinite(total) ? total : null };
  }

  /** Every page of a resource in one location. */
  async getAll(path: string, locationId: number, query: Record<string, string | number> = {}) {
    const out: any[] = [];
    let total: number | null = null;
    for (let page = 1; page < 200; page++) {
      const r = await this.request('GET', path, { locationId,
        query: { ...query, pagesize: 1000, pagenumber: page } });
      const rows = Array.isArray(r.data) ? r.data : [];
      out.push(...rows);
      if (r.total !== null) total = r.total;
      /* Rent Manager says how many there are. Where it does, that — not a short page — is
         what ends the reading: a server that hands back fewer than were asked for per page
         would otherwise look finished after the first. */
      if (!rows.length) break;
      if (total !== null ? out.length >= total : rows.length < 1000) break;
    }
    if (total !== null && out.length < total) {
      throw new RmError(`Rent Manager says ${path} has ${total} records but only ${out.length} could be read. `
        + 'Nothing was worked out from a partial list; try again.');
    }
    return out;
  }
}

/**
 * One action's use of Rent Manager: the portal's login is taken for it and
 * handed back however it ends, so the next action finds it free.
 */
export async function withRm<T>(fn: (rm: RmClient) => Promise<T>,
  opts: RmOpts = {}): Promise<T> {
  const rm = new RmClient(opts);
  try { return await fn(rm); }
  finally { await rm.close().catch(() => {}); }
}

/* ---------------------------------------------------------------- reading every record, safely */
/*
 * The general reader, moved here from the Collections Dashboard (lib/collections-dashboard.ts
 * getWithRetry / keyed; portal consistency sweep B6, Dec 15 2026) so every module pages and retries
 * Rent Manager the same way. The dashboard still has its own copy until Collections moves over
 * (docs/portal-consistency-plan.md, B6 follow-ups). Each call names its own location: nothing read
 * from one location is used for another.
 */

/** Waits before trying a read again after a gateway error or no answer (Rent Manager's 502s pass in seconds). */
export const RM_RETRY_MS = [2_000, 5_000, 10_000];
const RM_PAGE = 1000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A gateway error (502/503/504) or no answer: worth one more try. A 4xx or a closed period is not. */
export const rmTransient = (e: any) => [502, 503, 504].includes(Number(e?.status))
  || (!e?.status && /did not answer|could not reach/i.test(String(e?.message ?? '')));

/** One read from Rent Manager, tried again on a gateway error or no answer. */
export async function rmGetWithRetry(rm: Pick<RmClient, 'request'>, path: string, locationId: number,
  query: Record<string, string | number>, waits: number[] = RM_RETRY_MS) {
  for (let i = 0; ; i++) {
    try { return await rm.request('GET', path, { locationId, query }); }
    catch (e) {
      if (i >= waits.length || !rmTransient(e)) throw e;
      await wait(waits[i]);
    }
  }
}

/**
 * Every record of a resource in one location, the way the Rent Manager connector reads it:
 *
 *  1. A thousand at a time by ID (ID greater than the last one read), sorted with `orderby`: page
 *     numbers over a list being written to can skip or repeat records. Every page is checked to really
 *     be in ascending ID order (Rent Manager does not always honour the sort: Charges with their
 *     allocations, for one), since paging by ID on an unsorted answer skips records.
 *  2. If it is not sorted, or Rent Manager refuses the sort (HTTP 400), the whole read starts again by
 *     page number, with repeats dropped by ID.
 *
 * Either way the count read must equal Rent Manager's own total, or it throws rather than give a
 * number short. Each page is retried on a gateway error (`rmGetWithRetry`).
 */
export async function rmReadAllById(rm: Pick<RmClient, 'request'>, path: string, locationId: number, idField: string,
  query: Record<string, string> = {}, waits: number[] = RM_RETRY_MS): Promise<any[]> {
  const fields = query.fields && !query.fields.split(',').includes(idField) ? `${idField},${query.fields}` : query.fields;
  const base = { ...query, ...(fields ? { fields } : {}) };
  const id = (x: any) => Number(x?.[idField]);
  const check = (n: number, total: number | null, how: string) => {
    if (total != null && n !== total) throw new RmError(`${path} in location ${locationId}: read ${n} of ${total} records (${how}); nothing was saved`);
  };

  // 1. By ID, sorted by ID.
  try {
    const rows: any[] = []; let last: number | null = null; let total: number | null = null;
    for (let i = 0; i < 500; i++) {
      const filters = [query.filters, last !== null ? `${idField},gt,${last}` : null].filter(Boolean).join(';');
      const r = await rmGetWithRetry(rm, path, locationId,
        { ...base, ...(filters ? { filters } : {}), orderby: idField, pagesize: RM_PAGE, pagenumber: 1 }, waits);
      const got: any[] = Array.isArray(r.data) ? r.data : [];
      if (i === 0) total = r.total;
      if (got.length && !Number.isFinite(id(got[0]))) throw new Error('unsorted');
      for (let k = 1; k < got.length; k++) if (!(id(got[k]) > id(got[k - 1]))) throw new Error('unsorted');
      if (last !== null && got.length && !(id(got[0]) > last)) throw new Error('unsorted');
      rows.push(...got);
      if (got.length < RM_PAGE) break;
      last = id(got[got.length - 1]);
    }
    check(rows.length, total, `by ${idField}`);
    return rows;
  } catch (e: any) {
    if (!(e?.message === 'unsorted' || e?.status === 400)) throw e;
  }

  // 2. By page number, repeats dropped.
  const out = new Map<number, any>(); let total: number | null = null;
  for (let page = 1; page < 500; page++) {
    const r = await rmGetWithRetry(rm, path, locationId, { ...base, pagesize: RM_PAGE, pagenumber: page }, waits);
    const got: any[] = Array.isArray(r.data) ? r.data : [];
    total = r.total ?? total;
    for (const x of got) out.set(id(x), x);
    if (got.length < RM_PAGE || (total != null && page * RM_PAGE >= total)) break;
  }
  check(out.size, total, 'by page number');
  return [...out.values()];
}
