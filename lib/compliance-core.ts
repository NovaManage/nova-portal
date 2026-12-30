import { dtf } from '@/lib/dates';
import type { BoardCheck } from '@/lib/compliance-make-ready-core';
import { groupNamesOf, nodeOf, propertyForRm, type Foundation } from '@/lib/property-foundation';
/**
 * Compliance: every move-out held to its inspection, and every technician to his work orders.
 * Pure — no database, no Rent Manager, no AppWork — so the tests run it as is.
 *
 * Move-outs (the operations lead, 11/2026). Every tenant who moves out of Rent Manager needs a move-out
 * inspection in AppWork, assigned to a technician straight away: the deposit return depends
 * on it (are there charges to add?), and in Connecticut the deposit, or an itemised list of
 * what was kept, is due 21 days after the tenancy ends. The deadline is a setting.
 *
 * Eviction or not is the owner's rule from the PM contest (11/4/2026): only a tenant who moved out
 * BECAUSE of an eviction is one. An old case from an earlier episode does not make a later
 * move-out an eviction. A transfer to another Nova unit is not a move-out from Nova at all.
 *
 * Rent Manager keeps no reason for a move-out; the office writes it in history notes ("30 Day
 * Notice", "Move out", "NoticeOfTermination"). The reason is read from those words, shown with
 * the words it was read from, and a person can always set it.
 *
 * Technicians (the operations lead, 11/2026). Completed work orders per day, week and month; how long from
 * the order being opened to it being done, and from the technician starting to finishing. Ranked
 * the way the PM contest ranks: one rank per measure, ties share it, lowest sum wins.
 */

/* ================================================================ shared bits */

export const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** Lower case, accents off. */
export const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const d10 = (v: unknown): string | null => {
  const s = String(v ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith('0001') ? s : null;
};
export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
/** Whole days from a to b (b later is positive). */
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** A calendar day in New York from a UTC timestamp. */
export function nyDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return d10(iso);
  return dtf('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** A unit code for matching: case, spaces and a leading "unit"/"apt"/"#" do not count. */
export const unitKey = (s: unknown) => fold(clean(s)).replace(/^(unit|apt\.?|apartment|#)\s*/, '').replace(/[\s#]+/g, '');
/** A property name for matching: case, accents, punctuation and "apartments" do not count. */
export const propKey = (s: unknown) => fold(clean(s)).replace(/\b(apartments?|apts?|llc|the)\b/g, '').replace(/[^a-z0-9]+/g, '');

/* ================================================================= locations */

/** A Rent Manager location, as a move-out names it: its LocationID, as text (transfers compare it). */
export type LocKey = string;

/**
 * Where the move-out read looks, from Administration › Properties (owner, Dec 15 2026): no list kept in the
 * code. A location is read when it has a managed Rent Manager property (tied, not "No longer managed");
 * a move-out counts only at such a property, and not at one left out on Compliance setup (`leftOut`,
 * "location:PropertyID": the management company's own property is a managed one, so it is left out there,
 * as Collections does, until the shared exclusion model replaces both). Its portfolio is the portfolio
 * group its property is in. Rent Manager locations are separate databases: a property is found by its
 * location and PropertyID together, never across locations.
 */
export function moveOutPlaces(f: Foundation, leftOut: string[] = []): {
  locations: { id: number; name: string }[];
  property: (locationId: number, rmPropertyId: number) => { id: string; portfolio: string } | null;
} {
  const out = new Set(leftOut);
  const key = (loc: number, pid: number) => `${loc}:${pid}`;
  const managed = f.properties.filter((n) => !n.isPart && n.active && n.locationId != null && n.rmPropertyId != null
    && !out.has(key(n.locationId, n.rmPropertyId)));
  const locIds = new Set(managed.map((n) => n.locationId as number));
  return {
    locations: f.locations.filter((l) => locIds.has(l.id)).map((l) => ({ id: l.id, name: l.name })),
    property: (locationId, rmPropertyId) => {
      if (out.has(key(locationId, rmPropertyId))) return null;
      const n = nodeOf(f, propertyForRm(f, locationId, { rmPropertyId }));
      if (!n || !n.active || n.isPart) return null;
      return { id: n.id, portfolio: groupNamesOf(f, n.id).portfolios[0] ?? '' };
    },
  };
}

/* ================================================================== evictions */

export type Eviction = { id: number; start: string | null; close: string | null; closed: boolean; outcomeType: string | null; outcome: string | null };
export type EvictionCall = 'eviction' | 'during_case' | 'no';
export const EVICTION_LABEL: Record<EvictionCall, string> = {
  eviction: 'Eviction', during_case: 'Left during a case', no: 'No',
};

/**
 * Did this tenant move out because of an eviction?
 *  - closed "Evicted" within 60 days either side of the move-out: an eviction;
 *  - a case open at the move-out (or closed in the fortnight after it, which is the office
 *    closing it because the tenant went), started in the year before: they left because of
 *    it — "Left during a case", which the contest counts as an eviction and a person can
 *    look at, since the notes sometimes give another reason;
 *  - anything older, or closed well before with a not-evicted outcome: not an eviction.
 */
export function classifyEviction(moveOut: string, evs: Eviction[]): { call: EvictionCall; detail: string | null; caseId: number | null } {
  const near = evs.filter((e) => e.start && e.start <= addDays(moveOut, 14));
  const evicted = near.find((e) => e.closed && e.close && /^evicted$/i.test(e.outcomeType ?? '')
    && Math.abs(daysBetween(moveOut, e.close)) <= 60);
  if (evicted) return { call: 'eviction', caseId: evicted.id,
    detail: `Case started ${us(evicted.start!)}, closed ${us(evicted.close!)} as ${evicted.outcome ?? 'Evicted'}` };
  const during = near.filter((e) => daysBetween(e.start!, moveOut) <= 365
    && (!e.closed || !e.close || e.close >= addDays(moveOut, -7)))
    .sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''))[0];
  if (during) return { call: 'during_case', caseId: during.id,
    detail: during.closed && during.close
      ? `Case started ${us(during.start!)}, closed ${us(during.close)}${during.outcome ? ` (${during.outcome})` : ''} around the move-out`
      : `Case started ${us(during.start!)} was still open at the move-out` };
  return { call: 'no', caseId: null, detail: null };
}
const us = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(0, 4)}`;

/* ==================================================================== reasons */

export const REASONS = [
  'eviction', 'nonpayment', 'skipped', 'transfer', 'bought_home', 'relocating', 'family',
  'affordability', 'conditions', 'neighbors', 'lease_violation', 'subsidy', 'deceased', 'not_renewed', 'other', 'unknown',
] as const;
export type Reason = typeof REASONS[number];
export const REASON_LABEL: Record<Reason, string> = {
  eviction: 'Eviction', nonpayment: 'Owed rent (no eviction)', skipped: 'Skipped / abandoned', transfer: 'Transfer to another Nova unit',
  bought_home: 'Bought a home', relocating: 'Relocating (job / area)', family: 'Family or personal',
  affordability: 'Rent too high / cost', conditions: 'Unit or building conditions', neighbors: 'Neighbors / safety',
  lease_violation: 'Lease violation', subsidy: 'Subsidy / voucher change', deceased: 'Deceased', not_renewed: 'Gave notice, no reason given',
  other: 'Other', unknown: 'Not recorded',
};
/** Reasons that say something went wrong in leasing or management, rather than life happening. */
export const PROBLEM_REASONS: Reason[] = ['eviction', 'nonpayment', 'skipped', 'lease_violation', 'conditions', 'neighbors'];

/* Most specific first. Each is matched on folded text, whole words. */
const REASON_RULES: [Reason, RegExp][] = [
  ['deceased', /\b(deceased|passed away|died|death|fallecio)\b/],
  ['skipped', /\b(skip(ped)?|abandon(ed|ment)?|left (without|w\/o) (notice|telling)|no notice|vacated without|unreturnable|left keys|surrender(ed|ing)? (the )?(apartment|unit|keys?))\b/],
  ['transfer', /\b(transfer(ring|red)?( to| over)?|moving to (another|a different) (unit|apartment) (with|at) (us|nova))\b/],
  ['bought_home', /\b(bought|buying|purchas(ed|ing)) (a |their |my |our )?(own )?(home|house|condo)|\bclos(ed|ing) on (a |the |their |my |our )?(new )?(home|house)|\bhomeowner|\bmortgage/],
  ['subsidy', /\b(voucher|section 8|s8|housing authority|subsidy|rap certificate|portability|port(ing)? out)\b/],
  ['lease_violation', /\b(lease violation|violation of (the )?lease|non-?renewal for cause|breach)\b/],
  ['neighbors', /\b(neighbou?rs?|noise|unsafe|safety|shooting|crime|harass(ment|ed)?|threat(en(ed)?)?)\b/],
  ['conditions', /\b(mold|mice|roach(es)?|bed ?bugs?|pests?|leak(s|ing)?|repairs?|no heat|conditions?|maintenance (issues?|problems?)|infest(ed|ation))\b/],
  ['affordability', /\b(afford|too expensive|rent (increase|went up|is too high)|cheaper|lower rent|cost of living|financial(ly)?)\b/],
  ['relocating', /\b(relocat(e|ing|ion)|new job|job (offer|transfer)|moving (out of (state|town)|to (another )?(state|city|[a-z]+ (state|county)))|out of state|military|deploy(ed|ment))\b/],
  ['family', /\b(family|mother|father|parents?|daughter|son|kids?|children|married|marriage|divorce|separat(ed|ion)|moving in with|care ?taker|health|medical|nursing home|assisted living)\b/],
  ['nonpayment', /\b(arrears|owes|owed|non-?payment|ntq|notice to quit|behind (on|in) rent|past due)\b/],
  ['not_renewed', /\b(not (be )?renew(ing|al)?|won'?t (be )?renew(ing)?|no(t)? renewal|end of (the |our |my )?lease|lease (end|ended|expir)|30[- ]?day notice|notice (of intent )?to vacate|intent to vacate|vacating|moving out|will be (moving|leaving)|broke (the )?lease|break(ing)? (the )?lease)\b/],
];

export type Note = { date: string; category: string; text: string };

/**
 * The reason a tenant left, from the office's own notes, with the words it came from. An
 * eviction or a transfer is known from Rent Manager itself and outranks anything written.
 */
export function readReason(notes: Note[], ctx: { eviction: EvictionCall; transfer: boolean; balance?: number | null }): { reason: Reason; evidence: string | null } {
  if (ctx.eviction === 'eviction') return { reason: 'eviction', evidence: 'Eviction case in Rent Manager' };
  if (ctx.transfer) return { reason: 'transfer', evidence: 'New lease in another Nova unit right after' };
  const sorted = [...notes].filter((n) => clean(n.text) && !/\.(pdf|jpe?g|png|docx?)$/i.test(clean(n.text)))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const [reason, re] of REASON_RULES) {
    // The deposit letter is about the money, not why they left.
    const hit = sorted.find((n) => re.test(fold(n.text)) && !/^(unreturnable )?security deposit( return)? letter$/i.test(clean(n.text)));
    if (hit) {
      if (reason === 'skipped' && /unreturnable/i.test(hit.text) && sorted.length > 1) continue;
      return { reason, evidence: snippet(hit.text, re) };
    }
  }
  if (ctx.eviction === 'during_case') return { reason: 'eviction', evidence: 'Left while an eviction case was open' };
  return { reason: 'unknown', evidence: null };
}

/** The sentence a rule matched, trimmed to read on one line. */
function snippet(text: string, re: RegExp): string {
  const t = clean(text);
  const parts = t.split(/(?<=[.!?])\s+/);
  const hit = parts.find((p) => re.test(fold(p))) ?? t;
  return hit.length > 180 ? `${hit.slice(0, 177)}…` : hit;
}

/* ================================================================= tenancy */

export function tenancyMonths(moveIn: string | null, moveOut: string): number | null {
  if (!moveIn) return null;
  // Kept to two places, so a stay of 364 days is under twelve months wherever it is counted.
  return Math.max(0, Math.round((daysBetween(moveIn, moveOut) / 30.4375) * 100) / 100);
}
export const TENANCY_BUCKETS: { key: string; label: string; max: number }[] = [
  { key: 'lt6', label: 'Under 6 months', max: 6 },
  { key: '6to12', label: '6–12 months', max: 12 },
  { key: '1to2', label: '1–2 years', max: 24 },
  { key: '2to5', label: '2–5 years', max: 60 },
  { key: '5p', label: '5+ years', max: Infinity },
];
export const tenancyBucket = (m: number | null) => (m == null ? null : TENANCY_BUCKETS.find((b) => m < b.max)!.key);
/** "8 mo", "2 yr 3 mo". */
export function tenancyText(m: number | null): string {
  if (m == null) return '—';
  const whole = Math.round(m);
  if (whole < 12) return `${whole} mo`;
  const y = Math.floor(whole / 12), r = whole % 12;
  return r ? `${y} yr ${r} mo` : `${y} yr`;
}

/* ================================================================ transfers */

export type LeaseLite = { loc: LocKey; tenantId: number; unitId: number; moveIn: string | null; first: string; last: string };

/**
 * A transfer: the same tenant, or the same person in another location (first and last name
 * alike), with a new lease starting within a fortnight of the move-out, in a different unit.
 */
export function isTransfer(m: { loc: LocKey; tenantId: number; unitId: number; moveOut: string; first: string; last: string }, moveIns: LeaseLite[]): boolean {
  const name = (f: string, l: string) => `${fold(f).trim()}|${fold(l).trim()}`;
  const me = name(m.first, m.last);
  return moveIns.some((x) => x.moveIn && Math.abs(daysBetween(m.moveOut, x.moveIn)) <= 14
    && !(x.loc === m.loc && x.unitId === m.unitId)
    && ((x.loc === m.loc && x.tenantId === m.tenantId) || (me !== '|' && clean(m.last) !== '' && name(x.first, x.last) === me)));
}

/* ================================================================= AppWork */

export type OrderState = 'open' | 'completed' | 'cancelled';
export type WorkOrder = {
  /** A work order, or an AppWork inspection (its template as the category). Inspections are never ranked. */
  kind?: 'order' | 'inspection';
  orderId: number; propertyId: number | null; propertyName: string; unitId: number | null; unitNumber: string;
  category: string; subcategory: string; description: string; priority: string | null;
  status: string; state: OrderState;
  assignedTo: string | null; assignedToId: number | null; assignedToType: string | null;
  createdAt: string | null; assignedAt: string | null; startedAt: string | null; completedAt: string | null;
  /** Minutes from the technician first pressing start (after the last assignment) to done. */
  workMinutes: number | null; workFrom: 'timer' | 'started' | null;
  detail: boolean;
  /** The stretches the technician's timer ran on it, finished or not, as [start, minutes] (start in
      minutes since 1970; typed in by hand: [start, minutes, 1]). They are his hours on the days he worked it (timerSpans). */
  spans?: Span[] | null;
};

export const ts = (v: unknown): string | null => {
  const s = clean(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/* AppWork's status is what it says now; a date on the record can be left over from before. A
   reopened order keeps its old completed_at, and a cancelled inspection brought back keeps its old
   cancellation_date (Dec 2026: six move-out inspections completed in AppWork, and two open, were
   kept as cancelled, so their move-outs showed no inspection). A date decides only when the status
   is one we don't know. */
const OPEN_STATUS = /^(open|assigned|unassigned|in[ _-]?progress|started|scheduled|pending|new|on[ _-]?hold|paused|re-?opened)\b/;

export function orderState(status: unknown, completedAt: unknown): OrderState {
  const s = fold(status).trim();
  if (/cancel|withdr|void|delet|declin|reject|duplicate/.test(s)) return 'cancelled';
  if (/complet|done|closed|resolved|finish/.test(s)) return 'completed';
  if (OPEN_STATUS.test(s)) return 'open';
  return ts(completedAt) ? 'completed' : 'open';
}

/** An order from AppWork's list (and, once read in full, its events). */
export function normalizeOrder(o: any, detail?: any): WorkOrder {
  const full = { ...o, ...(detail ?? {}) };
  const events: any[] = Array.isArray(full.events) ? full.events : [];
  const assigned = events.filter((e) => fold(e?.event_name) === 'assigned');
  const lastAssigned = assigned.length ? assigned[assigned.length - 1] : null;
  const name = clean(full.assigned_to) || null;
  const t = timeOf(events, full);
  return {
    kind: 'order', orderId: Number(full.id), propertyId: full.property_id != null ? Number(full.property_id) : null,
    propertyName: clean(full.property_name), unitId: full.unit_id != null ? Number(full.unit_id) : null,
    unitNumber: clean(full.unit_number), category: clean(full.category), subcategory: clean(full.subcategory),
    description: clean(full.description).slice(0, 500), priority: clean(full.priority) || null,
    status: clean(full.status) || (ts(full.completed_at) ? 'completed' : ''),
    state: orderState(full.status, full.completed_at),
    assignedTo: name && !/^(unassigned|none|null)$/i.test(name) ? name : null,
    assignedToId: full.assigned_to_id != null && name ? Number(full.assigned_to_id) : null,
    assignedToType: clean(full.assigned_to_type) || null,
    createdAt: ts(full.created_at), assignedAt: ts(lastAssigned?.datetime) ?? (name ? ts(full.assigned_at) : null),
    startedAt: t.startedAt, completedAt: ts(full.completed_at),
    workMinutes: t.minutes, workFrom: t.from, detail: Boolean(detail),
  };
}

/* Duration fields AppWork might put on a timer, in the unit each one is in. */
const DURATIONS: [RegExp, number][] = [
  [/^(duration|time_spent|total_time|elapsed)_?(seconds|secs|s)$/, 1 / 60], [/^(seconds|secs)$/, 1 / 60],
  [/^(duration|time_spent|total_time|elapsed|minutes|mins|time)(_?(minutes|mins|m))?$/, 1],
  [/^(duration|time_spent|total_time|elapsed)?_?(hours|hrs|h)$/, 60],
];
const START_KEYS = ['start', 'start_time', 'started_at', 'start_at', 'started', 'from', 'begin', 'clock_in'];
const END_KEYS = ['end', 'end_time', 'ended_at', 'end_at', 'stopped_at', 'stop', 'to', 'finish', 'clock_out'];

/** Minutes in one timer object, from a duration field or a start and an end. */
export function timerMinutes(t: any): number | null {
  if (!t || typeof t !== 'object') return null;
  for (const [k, v] of Object.entries(t)) {
    const key = k.toLowerCase();
    if (typeof v === 'object') continue;
    for (const [re, per] of DURATIONS) {
      if (re.test(key)) {
        const n = typeof v === 'number' ? v : hms(String(v));
        if (n != null && Number.isFinite(n) && n > 0) return Math.round(n * per * 10) / 10;
      }
    }
  }
  const s = START_KEYS.map((k) => ts(t[k])).find(Boolean), e = END_KEYS.map((k) => ts(t[k])).find(Boolean);
  if (s && e && e > s) return Math.round((Date.parse(e) - Date.parse(s)) / 6000) / 10;
  for (const k of ['timer', 'time_entry', 'data', 'details', 'payload']) {
    const inner = timerMinutes(t[k]);
    if (inner != null) return inner;
  }
  return null;
}
/** "01:30:00" or "1:30" as minutes; a plain number as itself. */
function hms(s: string): number | null {
  if (/^\d+(\.\d+)?$/.test(s.trim())) return Number(s);
  const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(s.trim());
  if (!m) return null;
  return m[3] != null ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 60 : Number(m[1]) * 60 + Number(m[2]);
}

/**
 * When the technician started the job, and how long from then to done (the operations lead: "how long it took
 * the technician from starting the work till completion").
 *
 * AppWork's tech app records start_timer (with `from`) and stop_timer (`from` and `to`). What the
 * live data shows (11/2026) is that the timers do not measure the work: a tech taps start and stop
 * seconds apart, often at the very end, and each range comes out at a minute. So the time is not the
 * timers added up. It is from the first start after the job was last assigned to completion:
 *  1. the earliest start_timer (its `from`) after the last assignment;
 *  2. otherwise a "started" / "in progress" event;
 *  3. otherwise unknown, never guessed.
 */
export function timeOf(events: any[], order: any = {}): { startedAt: string | null; minutes: number | null; from: 'timer' | 'started' | null } {
  const done = ts(order.completed_at);
  const name = (e: any) => fold(e?.event_name).replace(/\s+/g, '_');
  const assigned = events.filter((e) => name(e) === 'assigned').map((e) => ts(e?.datetime)).filter(Boolean).sort().pop() ?? null;
  const after = (t: string | null) => !!t && (!assigned || t >= assigned) && (!done || t <= done);
  const starts = events.filter((e) => /timer|time_?entry|log_?time/.test(name(e)))
    .map((e) => START_KEYS.map((k) => ts(e?.[k] ?? e?.timer?.[k])).find(Boolean) ?? (/start/.test(name(e)) ? ts(e?.datetime) : null))
    .filter((t): t is string => after(t)).sort();
  const span = (s: string) => Math.round((Date.parse(done!) - Date.parse(s)) / 6000) / 10;
  if (starts.length && done) return { startedAt: starts[0], minutes: span(starts[0]), from: 'timer' };
  const st = events.find((e) => /^(started|start|in_?progress|work_?started|accepted|check_?in|on_?site)$/.test(name(e)) && after(ts(e?.datetime)));
  const s = ts(st?.datetime) ?? ts(order.started_at) ?? ts(order.start_date) ?? (after(ts(order.timer_started)) ? ts(order.timer_started) : null);
  if (s && done && done >= s) return { startedAt: s, minutes: span(s), from: 'started' };
  return { startedAt: s, minutes: null, from: null };
}

/**
 * The stretches a technician's timer ran on a job (owner, Dec 3 2026: hours worked are counted day by
 * day from when the timers ran, not job by job; technicians were held to account for days the portal
 * showed no hours, when they had worked all day on jobs they had not finished). From AppWork's events:
 *  - stop_timer carries the stretch itself (`from`, `to`);
 *  - a start_timer with no stop yet is still running, and counts up to `until` (when the job was
 *    completed, or the moment an open one was read); one left running past `JOB_HOURS_CAP` is left out
 *    where hours are added up;
 *  - add_timer is time typed in by hand: `to` is when it was typed and `from` is that much earlier, so it
 *    is not when the work was done (live, Nov 2026: typed at 10:38 AM for 10 hours, "from" 12:38 AM). It
 *    is kept as typed (the third value, 1) and counted on the day it was typed.
 * Only stretches from the last assignment on count: time on it before was someone else's. The same
 * stretch reported twice counts once. Each is [start in minutes since 1970, minutes] or, typed,
 * [start, minutes, 1]; a typed entry someone with Edit accepted as real time is [start, minutes, 2]
 * (compliance_accepted_time, marked by the feed and the period read, never by the morning read).
 */
export type Span = [number, number] | [number, number, 1] | [number, number, 2];
/** Typed in by hand, accepted or not. */
export const isTyped = (sp: Span) => sp.length === 3;
/** A typed entry over the cap, not counted until someone with Edit accepts it. */
export const typedOverCap = (sp: Span) => sp.length === 3 && sp[2] === 1 && sp[1] > JOB_HOURS_CAP * 60;
export function timerSpans(events: any[], until: string | null = null): Span[] {
  const name = (e: any) => fold(e?.event_name).replace(/\s+/g, '_');
  const assigned = events.filter((e) => name(e) === 'assigned').map((e) => ts(e?.datetime)).filter(Boolean).sort().pop() ?? null;
  const out = new Map<string, Span>();
  const put = (from: string | null, to: string | null, typed: boolean) => {
    if (!from || !to || to <= from) return;
    // A typed entry belongs to whoever typed it after the assignment; a timed stretch, to one that started after it.
    if (assigned && (typed ? to : from) < assigned) return;
    const s = Date.parse(from), m = Math.round((Date.parse(to) - s) / 6000) / 10;
    if (m <= 0) return;
    const key = `${typed ? 'add' : 'run'}:${typed ? to : from}`;
    const was = out.get(key)?.[1] ?? 0;
    out.set(key, typed ? [Math.floor(s / 60_000), Math.max(m, was), 1] : [Math.floor(s / 60_000), Math.max(m, was)]);
  };
  const ended = new Set<string>();
  for (const e of events) {
    const n = name(e);
    if (!/^(stop|add)_?timer$/.test(n)) continue;
    const from = ts(e?.from), to = ts(e?.to);
    if (from && n.startsWith('stop')) ended.add(from);
    put(from, to, n.startsWith('add'));
  }
  const now = ts(until);
  for (const e of events) {
    if (!/^start_?timer$/.test(name(e))) continue;
    const from = ts(e?.from) ?? ts(e?.datetime);
    if (from && !ended.has(from)) put(from, now, false);
  }
  return [...out.values()].sort((a, b) => a[0] - b[0]);
}

/** The first minute of the New York day after the one minute `min` is in (midnight is 4 or 5 AM UTC). */
function nextNyMidnight(min: number): number {
  const day = nyDay(new Date(min * 60_000).toISOString())!;
  const next = Date.parse(`${addDays(day, 1)}T00:00:00Z`) / 60_000;
  for (const h of [4, 5]) {
    const t = next + h * 60;
    if (nyDay(new Date(t * 60_000).toISOString()) === addDays(day, 1) && nyDay(new Date((t - 1) * 60_000).toISOString()) === day) return t;
  }
  return next + 5 * 60;
}

/**
 * A technician's hours day by day, from when his timers ran on any job, finished or not (owner, Dec 3
 * 2026). Stretches that overlap (two jobs timed at once) count once; a stretch that runs past midnight
 * counts on each day for its part; a stretch longer than `JOB_HOURS_CAP` was left running and is left
 * out, counted apart (`leftOut`). Time typed in by hand counts on the day it was typed, under the same cap,
 * unless someone with Edit accepted it as real time (owner, Dec 3 2026): then it counts in full.
 * Only the New York days of the period count.
 */
export function dayMinutes(spans: Span[], period: Period): { byDay: Record<string, number>; minutes: number; leftOut: number } {
  const cap = JOB_HOURS_CAP * 60;
  const byDay: Record<string, number> = {};
  const inPeriod = (d: string | null) => !!d && d >= period.from && d <= period.to;
  const add = (d: string, m: number) => { if (inPeriod(d)) byDay[d] = (byDay[d] ?? 0) + m; };
  const day = (min: number) => nyDay(new Date(min * 60_000).toISOString())!;
  let leftOut = 0;
  const runs: Array<[number, number]> = [];
  for (const sp of spans) {
    const [s, m] = sp;
    const typed = sp.length === 3, accepted = sp.length === 3 && sp[2] === 2;
    // Whether it touches the period at all: a stretch wholly outside it is neither counted nor left out here.
    const touches = typed ? inPeriod(day(s + m)) : inPeriod(day(s)) || inPeriod(day(s + m));
    if (!touches) continue;
    if (m > cap && !accepted) { leftOut++; continue; }
    if (typed) add(day(s + m), m); else runs.push([s, s + m]);
  }
  runs.sort((a, b) => a[0] - b[0]);
  let end = -Infinity;
  for (const [s0, e] of runs) {
    let s = Math.max(s0, end);
    end = Math.max(end, e);
    while (s < e) { const cut = Math.min(e, nextNyMidnight(s)); add(day(s), cut - s); s = cut; }
  }
  for (const d of Object.keys(byDay)) byDay[d] = Math.round(byDay[d] * 10) / 10;
  const minutes = Object.values(byDay).reduce((a, b) => a + b, 0);
  return { byDay, minutes: Math.round(minutes * 10) / 10, leftOut };
}

/* ============================================================ inspections */

/**
 * An AppWork inspection (GET /inspections), on the client's move-out template; which templates
 * those are is a setting.
 * What it found is on it too: its items and how many were "no action" (the rest are action items:
 * something to fix or charge for), the charges, whether it was approved, and who completed it.
 */
export type Insp = {
  id: number; templateId: number | null; template: string; propertyId: number | null; property: string;
  unitId: number | null; unit: string; tenant: string | null; status: string; state: OrderState;
  assignedTo: string | null; createdAt: string | null; completedAt: string | null; scheduledFor: string | null; dueDate: string | null;
  /** Items on the inspection, and how many of them were "no action" (AppWork's completed_items, as the owner read it on 140-304: 26 of 27). */
  items: number | null; noAction: number | null; costCents: number | null; hasCharges: boolean; approved: boolean; completedBy: string | null;
};

/* AppWork gives an inspection's dates as a bare day ("2026-11-11"); kept at noon UTC so the day reads
   the same in New York, never the evening before. */
const dayOrTs = (v: unknown): string | null => {
  const s = clean(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00.000Z`;
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?(Z)?$/.test(s)) return `${s.slice(0, 10)}T12:00:00.000Z`;
  return ts(s);
};

export function toInspection(i: any): Insp {
  const st = fold(i.status).trim();
  // The status first, as for an order (orderState): the dates only when AppWork's word is not one we know, the later one then.
  const done = dayOrTs(i.completion_date), off = dayOrTs(i.cancellation_date);
  const state: OrderState = /cancel|archiv|delet/.test(st) ? 'cancelled'
    : /complet|approved|done|finish/.test(st) ? 'completed'
    : OPEN_STATUS.test(st) ? 'open'
    : done && (!off || done >= off) ? 'completed' : off ? 'cancelled' : 'open';
  const who = clean(i.assigned_to) || null;
  const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    id: Number(i.id), templateId: n(i.template_id), template: clean(i.template ?? i.template_name), propertyId: n(i.property_id),
    property: clean(i.property ?? i.property_name), unitId: n(i.unit_id), unit: clean(i.unit), tenant: clean(i.tenant) || null,
    status: clean(i.status), state, assignedTo: who && !/^(unassigned|none|null)$/i.test(who) ? who : null,
    createdAt: dayOrTs(i.creation_date), completedAt: dayOrTs(i.completion_date), scheduledFor: clean(i.scheduled_for) || null,
    dueDate: clean(i.due_date) || null, items: n(i.num_items), noAction: n(i.completed_items), costCents: n(i.total_cost_in_cents),
    hasCharges: i.has_charges === true, approved: i.is_approved === true, completedBy: clean(i.completed_by) || null,
  };
}

/** A template is a move-out one by the setting's ids, or (until one is chosen) by its name. */
export const MOVE_OUT_WORDS = ['move out', 'move-out', 'moveout'];
export const isMoveOutTemplate = (t: { id: number | null; name: string }, chosen: number[]) =>
  chosen.length ? t.id != null && chosen.includes(t.id) : MOVE_OUT_WORDS.some((w) => fold(t.name).includes(w));

export type Place = { property: string; unit: string };

/** Is it at this Rent Manager unit? The unit code must match; the property must too, unless only one property has that unit. */
export function samePlace(o: { property: string; unit: string }, p: Place, unitOnlyOnce = false): boolean {
  if (!unitKey(o.unit) || unitKey(o.unit) !== unitKey(p.unit)) return false;
  const a = propKey(o.property), b = propKey(p.property);
  return unitOnlyOnce || a === b || (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a)));
}

/**
 * The move-out inspection for a move-out: a move-out inspection at the unit, created from the
 * notice (or 45 days before the move-out) until the unit's next turn — the one created nearest the
 * move-out. A cancelled one is never it.
 */
export function findInspection(m: { property: string; unit: string; moveOut: string; notice: string | null; until?: string | null }, insps: Insp[],
  unitOnlyOnce = false): Insp | null {
  const from = [m.notice ? addDays(m.notice, -3) : null, addDays(m.moveOut, -45)].filter(Boolean).sort()[0]!;
  /* Up to the unit's next turn (`until`: the day before the next tenant's move-out window or the
     day it was let again), else a year. A fixed 120 days missed inspections done late (11/2026:
     4-2N moved out Mar 4, inspected Oct 20; 73-C06 moved out Mar 5, inspected Jul 20). */
  const to = m.until ?? addDays(m.moveOut, 365);
  return insps
    .filter((i) => i.state !== 'cancelled' && samePlace(i, m, unitOnlyOnce))
    .filter((i) => { const d = nyDay(i.createdAt) ?? nyDay(i.completedAt); return !!d && d >= from && d <= to; })
    .sort((a, b) => Math.abs(daysBetween(m.moveOut, nyDay(a.createdAt)!)) - Math.abs(daysBetween(m.moveOut, nyDay(b.createdAt)!)))[0] ?? null;
}

/* ========================================================== move-out status */

export type InspectionState = 'none' | 'unassigned' | 'assigned' | 'done' | 'scheduled';
export const INSPECTION_LABEL: Record<InspectionState, string> = {
  none: 'No inspection', unassigned: 'Not assigned', assigned: 'Assigned, not done', done: 'Inspected', scheduled: 'Not moved out yet',
};
/** The chip tone for an inspection's state, the same on every page: missing is brick, unassigned amber,
    assigned but past the days allowed brick (it is late, whoever has it), assigned in time blue, done green. */
export function inspectionTone(s: Pick<MoveOutStatus, 'state' | 'overdue'>): 'stop' | 'warn' | 'info' | 'ok' | 'neutral' {
  if (s.state === 'done') return 'ok';
  if (s.state === 'scheduled') return 'neutral';
  if (s.state === 'none') return 'stop';
  if (s.state === 'unassigned') return 'warn';
  return s.overdue > 0 ? 'stop' : 'info';
}

/** Who Rent Manager has living in a unit now (its CurrentOccupancyStatus), and since when. */
export type Occupant = { tenantId: number; since: string };
export function occupantOf(occ: any): Occupant | null {
  if (occ?.OccupancyType !== 'CurrentOccupant' || !(Number(occ.TenantID) > 0) || !occ.StartDate) return null;
  return { tenantId: Number(occ.TenantID), since: String(occ.StartDate).slice(0, 10) };
}

/**
 * The day another tenant's stay in the unit began, when the unit is not empty after a move-out: the
 * first new tenant to move in on or after it, by today; else whoever Rent Manager has living there now,
 * even if they moved in before it. An old tenant's lease is sometimes closed long after they left (12/2026:
 * one was given the day it was closed as its move-out, eight months after the next tenant moved in),
 * and the unit asked for a move-out inspection while lived in. Null: nobody else is in it.
 */
export function letAgainOn(m: { unitId: number; tenantId: number; moveOut: string }, moveIns: Array<{ unitId: number; tenantId: number; moveIn: string | null }>,
  now: Occupant | null, today: string): string | null {
  if (!(m.unitId > 0)) return null;
  const next = moveIns.filter((x) => x.unitId === m.unitId && x.tenantId !== m.tenantId && x.moveIn && x.moveIn >= m.moveOut && x.moveIn <= today)
    .map((x) => x.moveIn!).sort()[0];
  if (next) return next;
  return now && m.moveOut <= today && now.tenantId !== m.tenantId && now.since <= today ? now.since : null;
}

/**
 * Was the process followed? The operations lead (11/2026): every move-out gets its inspection in AppWork,
 * assigned to a technician at once, and done within `inspectDays` of the move-out.
 */
export type MoveOutStatus = {
  state: InspectionState;
  /** The day it should be inspected by, and how many days past it (negative: days left). */
  dueBy: string; overdue: number;
  urgency: 'late' | 'act' | 'watch' | 'ok';
  /** Inspected by the day it was due. Null until it is done. */
  onTime: boolean | null;
  /** Days from the move-out to the inspection being created and done. */
  toCreate: number | null; toDone: number | null;
};

export function moveOutStatus(m: { moveOut: string }, insp: Pick<Insp, 'state' | 'assignedTo' | 'createdAt' | 'completedAt'> | null,
  today: string, inspectDays = 3): MoveOutStatus {
  const dueBy = addDays(m.moveOut, inspectDays);
  const overdue = daysBetween(dueBy, today);
  const future = m.moveOut > today;
  const state: InspectionState = insp?.state === 'completed' ? 'done'
    : insp ? (insp.assignedTo ? 'assigned' : 'unassigned') : future ? 'scheduled' : 'none';
  const lag = (iso: string | null | undefined) => { const d = nyDay(iso ?? null); return d ? Math.max(0, daysBetween(m.moveOut, d)) : null; };
  const doneDay = insp?.state === 'completed' ? nyDay(insp.completedAt) : null;
  let urgency: MoveOutStatus['urgency'] = 'ok';
  if (state === 'done') urgency = 'ok';
  else if (future) urgency = 'watch';
  else if (overdue > 0) urgency = 'late';
  else if (state === 'none' || state === 'unassigned') urgency = 'act';
  else urgency = 'watch';
  return { state, dueBy, overdue, urgency, onTime: doneDay ? doneDay <= dueBy : null,
    toCreate: insp ? lag(insp.createdAt) : null, toDone: doneDay ? Math.max(0, daysBetween(m.moveOut, doneDay)) : null };
}

/* ============================================================ technicians */

export type Period = { from: string; to: string };
export type TechRow = {
  name: string; id: number | null;
  completed: number;
  /** Median hours from the order being opened to it being done. */
  leadHours: number | null; leadAvg: number | null;
  /** Median minutes from the technician's first start to done, and how many orders that is known for. */
  workMinutes: number | null; workAvg: number | null; workKnown: number;
  /** Hours worked: the time his timers ran in the period, day by day, on any job (dayMinutes); `openHours`
      is the part on jobs not completed yet, `byDay` the minutes on each New York day, `hoursLeftOut` the
      stretches left running past `JOB_HOURS_CAP`, not counted. */
  hours: number | null; hoursLeftOut: number; openHours: number; byDay: Record<string, number>;
  open: number; openOver: number; oldestOpenDays: number | null;
  /** Completed per day across the period, for a sparkline. */
  perDay: number[];
  ranks: { completed: number | null; lead: number | null; work: number | null };
  score: number | null; rank: number | null;
  flags: string[];
};

export type TechSettings = { openLimit: number; staleDays: number; minToRank: number; exclude: string[] };
export const DEFAULT_TECH_SETTINGS: TechSettings = { openLimit: 10, staleDays: 7, minToRank: 3, exclude: [] };

/**
 * The technicians' work in one compact read: completed work orders and inspections since a day, and those open now (as
 * the latest good read saw them). Each name once: rows are [name index, created, completed (minutes
 * since 1970), minutes start → done, open, and on a work order the stretches its timers ran
 * (Span: the hours, day by day)].
 */
export type Feed = { n: string[]; r: [number, number | null, number | null, number | null, boolean, Span[]?][] };

/** The feed as orders the core can rank. */
export const feedOrders = (feed: Feed): WorkOrder[] => feed.r.map(([t, c, d, w, isOpen, spans], k) => ({
  kind: 'order' as const, orderId: k, propertyId: null, propertyName: '', unitId: null, unitNumber: '', category: '', subcategory: '', description: '',
  priority: null, status: '', state: (isOpen ? 'open' : 'completed') as OrderState, assignedTo: feed.n[t] ?? null, assignedToId: null, assignedToType: 'tech',
  createdAt: c != null ? new Date(c * 60_000).toISOString() : null, assignedAt: null, startedAt: null,
  completedAt: d != null ? new Date(d * 60_000).toISOString() : null, workMinutes: w != null ? Number(w) : null, workFrom: null, detail: true,
  spans: Array.isArray(spans) ? spans : null,
}));

/** A job "started" and finished more than this many hours apart was left running, not worked straight through. */
export const JOB_HOURS_CAP = 8;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

/** Competition ranking: ties share a rank, the next rank skips (1, 2, 2, 4). */
export function rankBy<T>(rows: T[], value: (r: T) => number | null, better: 'high' | 'low'): Map<T, number> {
  const known = rows.filter((r) => value(r) != null);
  const sorted = [...known].sort((a, b) => (better === 'high' ? value(b)! - value(a)! : value(a)! - value(b)!));
  const out = new Map<T, number>();
  sorted.forEach((r, i) => {
    const prev = sorted[i - 1];
    out.set(r, prev && value(prev) === value(r) ? out.get(prev)! : i + 1);
  });
  return out;
}

/**
 * Every technician over a period: what they finished in it and how fast, what is open on them
 * now, ranked. Three measures, as the PM contest: most completed, shortest median time from
 * open to done, shortest median from started to done; a rank for each, ties share it, the lowest sum
 * is first. Someone with fewer than `minToRank` completed is listed, not ranked: two quick jobs
 * would otherwise top the table. A measure nobody has (no timers at all) is left out of the sum
 * for everyone; a technician missing one that others have is ranked last on it.
 */
export function techTable(orders: WorkOrder[], period: Period, today: string, s: TechSettings = DEFAULT_TECH_SETTINGS): TechRow[] {
  const excluded = new Set(s.exclude.map((x) => fold(x).trim()));
  const key = (o: WorkOrder) => (o.assignedToId != null ? `id:${o.assignedToId}` : `n:${fold(o.assignedTo)}`);
  const by = new Map<string, { name: string; id: number | null; done: WorkOrder[]; open: WorkOrder[]; spans: Span[]; openSpans: Span[] }>();
  for (const o of orders) {
    if (!o.assignedTo || excluded.has(fold(o.assignedTo).trim())) continue;
    // Technicians only: an order assigned to a vendor or an admin is not a technician's. An inspection
    // is his work as much as a work order: AppWork counts it among his completed tasks (owner, Nov 2026).
    if (o.assignedToType && !/tech/i.test(o.assignedToType)) continue;
    const k = key(o);
    const g = by.get(k) ?? { name: o.assignedTo, id: o.assignedToId, done: [], open: [], spans: [], openSpans: [] };
    if (o.state === 'completed') {
      const d = nyDay(o.completedAt);
      if (d && d >= period.from && d <= period.to) g.done.push(o);
    } else if (o.state === 'open') g.open.push(o);
    // His hours are when his timers ran, whatever became of the job: one finished after the period counts on the days he worked it.
    if (o.state === 'completed' || o.state === 'open') g.spans.push(...(o.spans ?? []));
    if (o.state === 'open') g.openSpans.push(...(o.spans ?? []));
    if (g.done.length || g.open.length || g.spans.length) by.set(k, g);
  }
  const days = Math.max(1, daysBetween(period.from, period.to) + 1);
  const rows: TechRow[] = [...by.values()].map((g) => {
    const leads = g.done.map((o) => (o.createdAt && o.completedAt ? (Date.parse(o.completedAt) - Date.parse(o.createdAt)) / 3_600_000 : null))
      .filter((x): x is number => x != null && x >= 0);
    const works = g.done.map((o) => o.workMinutes).filter((x): x is number => x != null && x >= 0);
    // Hours day by day from when the timers ran, on finished jobs and not (owner, Dec 3 2026).
    const worked = dayMinutes(g.spans, period);
    const onOpen = dayMinutes(g.openSpans, period);
    const ages = g.open.map((o) => (nyDay(o.createdAt) ? daysBetween(nyDay(o.createdAt)!, today) : null)).filter((x): x is number => x != null);
    const perDay = Array.from({ length: Math.min(days, 92) }, () => 0);
    const start = days > 92 ? addDays(period.to, -91) : period.from;
    for (const o of g.done) { const i = daysBetween(start, nyDay(o.completedAt)!); if (i >= 0 && i < perDay.length) perDay[i]++; }
    const openOver = ages.filter((a) => a > s.staleDays).length;
    const flags: string[] = [];
    if (g.open.length > s.openLimit) flags.push(`${g.open.length} open work orders (over ${s.openLimit})`);
    if (openOver) flags.push(`${openOver} open longer than ${s.staleDays} days`);
    return {
      name: g.name, id: g.id, completed: g.done.length,
      leadHours: r1(median(leads)), leadAvg: r1(mean(leads)),
      workMinutes: r1(median(works)), workAvg: r1(mean(works)), workKnown: works.length,
      hours: worked.minutes ? r1(worked.minutes / 60) : null,
      hoursLeftOut: worked.leftOut, openHours: r1(onOpen.minutes / 60) ?? 0, byDay: worked.byDay,
      open: g.open.length, openOver, oldestOpenDays: ages.length ? Math.max(...ages) : null, perDay,
      ranks: { completed: null, lead: null, work: null }, score: null, rank: null, flags,
    };
  })
    // Someone whose only timed work fell outside the period has nothing to show for it.
    .filter((r) => r.completed || r.open || r.hours);

  const ranked = rows.filter((r) => r.completed >= s.minToRank);
  const useWork = ranked.some((r) => r.workMinutes != null);
  const rc = rankBy(ranked, (r) => r.completed, 'high');
  const rl = rankBy(ranked, (r) => r.leadHours, 'low');
  const rw = rankBy(ranked, (r) => r.workMinutes, 'low');
  const lastPlace = ranked.length;
  for (const r of ranked) {
    r.ranks = { completed: rc.get(r) ?? lastPlace, lead: rl.get(r) ?? lastPlace, work: useWork ? (rw.get(r) ?? lastPlace) : null };
    r.score = r.ranks.completed! + r.ranks.lead! + (r.ranks.work ?? 0);
  }
  const rs = rankBy(ranked, (r) => r.score, 'low');
  // A tied score keeps its shared rank; the list puts the one with more completed first.
  for (const r of ranked) r.rank = rs.get(r) ?? null;
  return rows.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.completed - a.completed
    || (a.leadHours ?? 1e9) - (b.leadHours ?? 1e9) || b.open - a.open || a.name.localeCompare(b.name));
}

/** The last day before the period on which a technician completed a job, and how many were completed that day:
    where a quiet period (a weekend, a holiday) points to. Counts the same jobs as techTable. */
export function lastWorkedDay(orders: WorkOrder[], before: string, s: TechSettings = DEFAULT_TECH_SETTINGS): { day: string; done: number } | null {
  const excluded = new Set(s.exclude.map((x) => fold(x).trim()));
  let day: string | null = null, done = 0;
  for (const o of orders) {
    if (o.state !== 'completed' || !o.assignedTo || excluded.has(fold(o.assignedTo).trim())) continue;
    if (o.assignedToType && !/tech/i.test(o.assignedToType)) continue;
    const d = nyDay(o.completedAt);
    if (!d || d >= before || (day && d < day)) continue;
    if (d === day) done++; else { day = d; done = 1; }
  }
  return day ? { day, done } : null;
}

/** The chip tone for a technician's open count, the same on every page: over the open limit is brick
    (that is the flag), any order open past the stale days is amber, otherwise quiet. */
export function openTone(r: Pick<TechRow, 'open' | 'openOver'>, openLimit: number): 'stop' | 'warn' | 'neutral' {
  return r.open > openLimit ? 'stop' : r.openOver ? 'warn' : 'neutral';
}

/** Days a work order has waited: calendar days in New York from its creation to today, as the "oldest open" figure counts them. */
export function waitingDays(createdAt: string | null | undefined, today: string): number | null {
  const d = nyDay(createdAt);
  return d ? daysBetween(d, today) : null;
}

/** Hours as "3.5 h", or days past two days ("4.2 d"). */
export function hoursText(h: number | null): string {
  if (h == null) return '—';
  if (h < 48) return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
  return `${(h / 24).toFixed(1)} d`;
}
export function minutesText(m: number | null): string {
  if (m == null) return '—';
  if (m < 90) return `${Math.round(m)} min`;
  return `${(m / 60).toFixed(1)} h`;
}

/* ================================================================== periods */

export type Grain = 'day' | 'week' | 'month';
/** The period a grain means, ending on `day`: the day itself, its Monday-to-Sunday week, its month. */
export function periodFor(grain: Grain, day: string): Period {
  if (grain === 'day') return { from: day, to: day };
  if (grain === 'month') {
    const last = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return { from: `${day.slice(0, 7)}-01`, to: last };
  }
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday 0
  const from = addDays(day, -dow);
  return { from, to: addDays(from, 6) };
}
export function shiftPeriod(grain: Grain, p: Period, n: number): Period {
  if (grain === 'day') return periodFor('day', addDays(p.from, n));
  if (grain === 'week') return periodFor('week', addDays(p.from, 7 * n));
  const d = new Date(`${p.from}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n);
  return periodFor('month', d.toISOString().slice(0, 10));
}

/**
 * "Needs action", the one rule for it (CMP-02): a move-out that has happened, whose unit isn't let
 * again, with no inspection, nobody on it, or past the days allowed and not done. Move-outs, Today,
 * the module menu and Home all count with this, an inspection linked by hand included (it is judged
 * by its own state, like any other), so the figures agree wherever they are shown.
 */
export function needsAction(m: { move_out: string; reoccupied_on?: string | null; status: Pick<MoveOutStatus, 'state' | 'urgency'> },
  today: string): boolean {
  if (m.move_out > today || (m.reoccupied_on && m.reoccupied_on <= today)) return false;
  return actionDue(m.status);
}

/** The inspection's part of the rule, for a list that has already left out what isn't due yet or is let again. */
export const actionDue = (s: Pick<MoveOutStatus, 'state' | 'urgency'>) =>
  s.state !== 'scheduled' && (s.urgency === 'late' || s.urgency === 'act');

/** How many need action, and why: no inspection, not assigned, or overdue (the rest). */
export function actionCounts(rows: Array<Parameters<typeof needsAction>[0]>, today: string) {
  const act = rows.filter((m) => needsAction(m, today));
  const none = act.filter((m) => m.status.state === 'none').length;
  const unassigned = act.filter((m) => m.status.state === 'unassigned').length;
  return { act: act.length, none, unassigned, overdue: act.length - none - unassigned };
}

/* ============================================== the daily check against AppWork */

export type StateCounts = { open: number; completed: number; cancelled: number };
export type CheckKind = 'orders' | 'move-out inspections';
export type CheckLine = { propertyId: number; property: string; kind: CheckKind; appwork: StateCounts; portal: StateCounts };
/** What the check found: where the portal's counts differ from AppWork's, and properties with no orders at all. */
export type AppworkCheck = { at: string; properties: number; mismatches: CheckLine[]; noOrders: { propertyId: number; property: string }[]; error?: string;
  /** The make-ready units, one by one (lib/compliance-make-ready-core.ts `compareBoard`). */
  board?: BoardCheck };

export const noCounts = (): StateCounts => ({ open: 0, completed: 0, cancelled: 0 });
export const countStates = (states: OrderState[]): StateCounts => {
  const c = noCounts();
  for (const s of states) c[s]++;
  return c;
};

/**
 * Each property's counts by status, AppWork's against the portal's (owner, Dec 21 2026: the portal had
 * drifted from AppWork for weeks unseen: no orders at small properties, inspections kept cancelled or
 * open wrongly). Any difference is a problem to show, not a note. A property with no orders in AppWork
 * or the portal is listed apart, as a note: a new property of one unit can have none (owner, Dec 22 2026). Counts only: AppWork's own totals were not to be believed.
 */
export function compareWithAppWork(lines: CheckLine[], at: string): AppworkCheck {
  const same = (a: StateCounts, b: StateCounts) => a.open === b.open && a.completed === b.completed && a.cancelled === b.cancelled;
  const props = new Set(lines.map((l) => l.propertyId));
  return {
    at, properties: props.size,
    mismatches: lines.filter((l) => !same(l.appwork, l.portal)).sort((a, b) => a.property.localeCompare(b.property) || a.kind.localeCompare(b.kind)),
    noOrders: lines.filter((l) => l.kind === 'orders' && l.appwork.open + l.appwork.completed + l.appwork.cancelled === 0
      && l.portal.open + l.portal.completed + l.portal.cancelled === 0)
      .map((l) => ({ propertyId: l.propertyId, property: l.property })).sort((a, b) => a.property.localeCompare(b.property)),
  };
}

/** An order as the check compares it: whose it is and its state. */
export type CheckOrder = { propertyId: number; state: OrderState };

/** The orders AppWork and the portal hold differently: on one side only, or another state or property. */
export function orderDifferences(appwork: Map<number, CheckOrder>, portal: Map<number, CheckOrder>): number[] {
  return [...new Set([...appwork.keys(), ...portal.keys()])].filter((id) => {
    const a = appwork.get(id), p = portal.get(id);
    return !a || !p || a.state !== p.state || a.propertyId !== p.propertyId;
  }).sort((a, b) => a - b);
}

/** One line of a difference, in words: "AppWork 58 completed, the portal 0". */
export function checkText(l: CheckLine): string {
  const parts = (['open', 'completed', 'cancelled'] as const).filter((k) => l.appwork[k] !== l.portal[k])
    .map((k) => `${k}: AppWork ${l.appwork[k]}, the portal ${l.portal[k]}`);
  return parts.join('; ');
}
