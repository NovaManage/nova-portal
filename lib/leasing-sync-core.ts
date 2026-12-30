/**
 * Leasing: the rules for what Rent Manager and Telebroad say about a lead (owner, Dec 7 2026). Pure
 * functions, no I/O, so scripts/test-leasing-sync.mts checks each one.
 *
 * Outcomes: a lead who applied shows up in Rent Manager as a prospect at the property's location, with
 * the same email or phone. Its prospect stage (each location names its own: "Guest Card",
 * "Application Completed", "Lease Completed"...) and status say how far it got; a prospect who
 * became a tenant is a Customer. A lead only moves forward from it.
 *
 * Calls: Telebroad's account-wide call records, matched to leads by the outside number.
 */
import { normEmail, normPhone, STAGES, type Stage } from '@/lib/leasing-core';

/* ------------------------------------------------------------------ outcomes */

export type Prospect = {
  location_id: number; prospect_id: number; property_id: number; created: string | null; applied: string | null;
  stage: string | null; status: string | null; emails: string[]; phones: string[];
  /** The person's name and first email, to fill in what a lead is missing; the move-in day, once a tenant. */
  name?: string | null; email?: string | null; moved_on?: string | null;
};

const day = (v: any): string | null => {
  const d = typeof v === 'string' ? v.slice(0, 10) : null;
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > '1900-01-01' ? d : null;
};

/** A Rent Manager prospect, read with its contacts and their phones, with its stage named from its own location's list. */
/** What the outcomes read asks Rent Manager for: everything prospectOf reads (Dec 9 2026: the name and move-in
 * day were left out, so a moved-in lead never took the tenant's name and its move-in was dated the day it was read). */
export const PROSPECT_FIELDS = 'ProspectID,PropertyID,ProspectStatus,CurrentProspectStageID,ApplicationDate,CreateDate,MoveInDate,Name,FirstName,LastName,Contacts';

export function prospectOf(p: any, location_id: number, stageNames: Map<number, string>): Prospect {
  const contacts = Array.isArray(p?.Contacts) ? p.Contacts : [];
  const emails = new Set<string>(), phones = new Set<string>();
  for (const c of contacts) {
    const e = normEmail(c?.Email);
    if (e) emails.add(e);
    for (const n of Array.isArray(c?.PhoneNumbers) ? c.PhoneNumbers : []) {
      const ph = normPhone(n?.StrippedPhoneNumber ?? n?.PhoneNumber);
      if (ph) phones.add(ph);
    }
  }
  const sid = Number(p?.CurrentProspectStageID);
  return {
    location_id, prospect_id: Number(p.ProspectID), property_id: Number(p.PropertyID), created: day(p.CreateDate), applied: day(p.ApplicationDate),
    stage: sid > 0 ? stageNames.get(sid) ?? null : null, status: p?.ProspectStatus ? String(p.ProspectStatus) : null,
    emails: [...emails], phones: [...phones],
    name: String(p?.Name ?? [p?.FirstName, p?.LastName].filter(Boolean).join(' ')).trim() || null,
    email: [...emails][0] ?? null, moved_on: day(p?.MoveInDate),
  };
}

/**
 * How far a prospect got, as a lead stage, or null for a guest card that hasn't applied:
 *   - a Customer is a tenant now: moved in;
 *   - an approved application or a lease (published, completed, ready for move-in): approved;
 *   - an application date, or an application or screening completed, or denied: applied.
 * Stage names are matched by their words, because each location keeps its own list and IDs.
 */
export function outcomeOf(p: Pick<Prospect, 'stage' | 'status' | 'applied'>): { stage: Stage | null; denied: boolean } {
  const s = String(p.stage ?? '').toLowerCase();
  const denied = /denied|declined|rejected/.test(s);
  if (/^customer$/i.test(String(p.status ?? '').trim())) return { stage: 'moved', denied: false };
  if (!denied && /approved|lease|move.?in/.test(s)) return { stage: 'approved', denied };
  if (p.applied || /application|screening/.test(s) || denied) return { stage: 'applied', denied };
  return { stage: null, denied: false };
}

const ORDER = STAGES.map((s) => s.key).filter((k) => k !== 'lost') as Stage[];
/** The stage a lead moves to from an outcome: forward only; a lost lead comes back when Rent Manager shows it applied. */
export function advance(current: Stage, outcome: Stage | null): Stage | null {
  if (!outcome || current === outcome) return null;
  if (current === 'lost') return outcome;
  return ORDER.indexOf(outcome) > ORDER.indexOf(current) ? outcome : null;
}

export type MatchLead = { id: string; email: string | null; phone: string | null; received_at: string; location_id: number | null };
export type Match = { lead_id: string; prospect: Prospect; by: 'email' | 'phone' };

/** A prospect made more than this long before the lead came in is someone else's earlier inquiry. */
export const PROSPECT_BEFORE_LEAD_DAYS = 30;

/**
 * Which prospect each lead became. A prospect counts for a lead when:
 *   - it is at any location: a renter who asked about one building often rents in another, kept in another
 *     location (owner, Dec 8 2026: a lead for a building in one location moved in at Carriage, in another).
 *     A prospect that moved in comes first (owner, Dec 8 2026: two renters applied at the lead's own location
 *     and moved in at another, and stayed at Applied), then one at the lead's own location; IDs are never
 *     compared across locations, only the person's email and phone;
 *   - it shares the lead's email, or else its phone;
 *   - it was made no earlier than 30 days before the lead came in.
 * A person with two leads (two listings) is the prospect of the latest lead that came in before the
 * prospect was made; each prospect goes to one lead. Email beats phone (a shared family phone).
 * `pinned` holds the prospect the portal itself made or moved the lead to (`location:prospect`, owner Dec 30 2026):
 * such a lead matches that prospect only, so the one left behind as Lost in the old location never takes it back.
 */
export function matchProspects(leads: MatchLead[], prospects: Prospect[], pinned: Map<string, string> = new Map()): Match[] {
  const byEmail = new Map<string, Prospect[]>(), byPhone = new Map<string, Prospect[]>();
  for (const p of prospects) {
    for (const e of p.emails) byEmail.set(e, [...(byEmail.get(e) ?? []), p]);
    for (const ph of p.phones) byPhone.set(ph, [...(byPhone.get(ph) ?? []), p]);
  }
  const key = (p: Prospect) => `${p.location_id}:${p.prospect_id}`;
  const fits = (l: MatchLead, p: Prospect) => !p.created || p.created >= addDays(l.received_at.slice(0, 10), -PROSPECT_BEFORE_LEAD_DAYS);
  const elsewhere = (l: MatchLead, p: Prospect) => (l.location_id !== null && l.location_id !== p.location_id ? 1 : 0);
  // Every pairing, then each prospect to its best lead and each lead to its best prospect.
  const pairs: { l: MatchLead; p: Prospect; by: 'email' | 'phone' }[] = [];
  for (const l of leads) {
    const seen = new Set<string>();
    for (const [list, by] of [[l.email ? byEmail.get(l.email) ?? [] : [], 'email'], [l.phone ? byPhone.get(l.phone) ?? [] : [], 'phone']] as const) {
      for (const p of list) {
        const pin = pinned.get(l.id);
        if (pin ? pin !== key(p) : !fits(l, p)) continue;
        if (!seen.has(key(p))) { seen.add(key(p)); pairs.push({ l, p, by }); }
      }
    }
  }
  const score = (x: (typeof pairs)[number]) => {
    const made = x.p.created ?? '9999-12-31';
    const before = x.l.received_at.slice(0, 10) <= made;     // the lead came first: the usual order
    return [x.by === 'email' ? 0 : 1, x.p.status === 'Customer' ? 0 : 1, elsewhere(x.l, x.p), before ? 0 : 1, before ? -Date.parse(x.l.received_at) : Date.parse(x.l.received_at)];
  };
  const cmp = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  pairs.sort((a, b) => cmp(score(a), score(b)));
  const leadTaken = new Set<string>(), prospectTaken = new Set<string>();
  const out: Match[] = [];
  for (const x of pairs) {
    if (leadTaken.has(x.l.id) || prospectTaken.has(key(x.p))) continue;
    leadTaken.add(x.l.id); prospectTaken.add(key(x.p));
    out.push({ lead_id: x.l.id, prospect: x.p, by: x.by });
  }
  return out;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/* ------------------------------------------------------------------ calls */

export type TbCallRow = { id: string; time: string; direction: string; from: string; fromName?: string; to: string; toName?: string;
  dialled?: string; status: string; talkSec?: number; durationSec?: number };
export type Call = { tb_call_id: string; at: string; direction: 'incoming' | 'outgoing'; outside_number: string; line: string | null;
  status: string; talk_sec: number; agent_name: string | null };

/**
 * A Telebroad call as the portal keeps it, or null when it isn't a call with someone outside (an
 * internal call, or a number that isn't ten digits). Incoming: the caller is `from`, the account's
 * number is `dialled`. Outgoing: the number called is `to` (or `dialled`), the extension is `from`.
 */
export function callOf(c: TbCallRow): Call | null {
  const dir = c.direction === 'incoming' || c.direction === 'outgoing' ? c.direction : null;
  if (!dir || !c.id || !c.time) return null;
  const outside = dir === 'incoming' ? normPhone(c.from) : normPhone(c.to) ?? normPhone(c.dialled);
  if (!outside) return null;
  const at = new Date(c.time);
  if (Number.isNaN(+at)) return null;
  const status = String(c.status ?? '').toLowerCase() || 'answered';
  return {
    tb_call_id: String(c.id), at: at.toISOString(), direction: dir, outside_number: outside,
    line: dir === 'incoming' ? normPhone(c.dialled) ?? normPhone(c.to) : null,
    status, talk_sec: Math.max(0, Math.round(Number(c.talkSec ?? 0)) || 0),
    agent_name: (dir === 'incoming' ? c.toName : c.fromName)?.trim() || null,
  };
}

/** A call that was a conversation: answered and talked in (an outgoing call to voicemail has some talk too). */
export const spoke = (c: Pick<Call, 'status' | 'talk_sec'>) => c.status === 'answered' && c.talk_sec >= 10;

/** "Incoming call, 3 min" / "Missed call" / "Outgoing call, no answer", for the timeline. */
export function callTitle(c: Pick<Call, 'direction' | 'status' | 'talk_sec'>): string {
  if (c.direction === 'incoming') {
    if (c.status === 'voicemail') return 'Called and left a voicemail';
    if (!spoke(c)) return 'Called; missed';
    return `Called in${talk(c.talk_sec)}`;
  }
  return spoke(c) ? `Called them${talk(c.talk_sec)}` : 'Called them; no answer';
}
const talk = (s: number) => (s >= 60 ? `, ${Math.round(s / 60)} min` : `, ${s} sec`);

export type PhoneLead = { id: string; phone: string | null; stage: Stage; received_at: string };
/**
 * The lead a call is about: among the leads with that phone, an open one (latest first), else the
 * latest lead within a year; a call before a lead came in belongs to it only from a day before.
 */
export function leadForCall<L extends PhoneLead>(leads: L[], c: Pick<Call, 'outside_number' | 'at'>): L | null {
  const mine = leads.filter((l) => l.phone === c.outside_number && Date.parse(l.received_at) <= Date.parse(c.at) + 86_400_000
    && Date.parse(c.at) - Date.parse(l.received_at) < 365 * 86_400_000)
    .sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
  return mine.find((l) => l.stage !== 'moved' && l.stage !== 'lost') ?? mine[0] ?? null;
}

/* ------------------------------------------------------------------ showings */

const NY_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** A New York wall-clock date and time ("2026-12-09", "14:30") as an instant, summer time or not. Null if not a real time. */
export function nyToIso(date: string, time: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? ''), tm = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
  if (!dm || !tm) return null;
  const [y, m, d, h, mi] = [Number(dm[1]), Number(dm[2]), Number(dm[3]), Number(tm[1]), Number(tm[2])];
  if (h > 23 || mi > 59) return null;
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want + 5 * 3_600_000;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(NY_PARTS.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    const seen = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    if (seen === want) break;
    t += want - seen;
  }
  return new Date(t).toISOString();
}

/** The times that overlap [start, end): a showing never runs into another of the agent's, or into a busy block. */
export function overlaps<T extends { start: string; end: string }>(list: T[], start: string, end: string): T[] {
  const s = Date.parse(start), e = Date.parse(end);
  return list.filter((x) => Date.parse(x.start) < e && Date.parse(x.end) > s);
}

/* ------------------------------------------------------------------ the five-minute run's time */

/**
 * The five-minute sync (app/api/cron/leasing-sync) has 280 seconds before Vercel stops it, and a run
 * stopped there records nothing: its reads stay "running" and the response never comes. Each step has a
 * time to stop its slow part (`soft`, which it is given as `until`) and a time the run stops waiting for
 * it (`hard`), in milliseconds from the run's start. The run answers by `STOP`, which leaves time to write
 * down any step that was still going and to send the answer (Dec 7 2026: the texts read ran past 280 s on
 * every run for an hour, and none of those runs said so).
 */
export const SYNC_LIMIT_MS = 280_000;
export const SYNC_STOP_MS = 262_000;
export type SyncStep = 'phone' | 'email' | 'calendar' | 'texts' | 'outcomes' | 'english';
export const SYNC_PLAN: Record<SyncStep, { soft: number; hard: number }> = {
  phone: { soft: 60_000, hard: 75_000 },
  email: { soft: 120_000, hard: 135_000 },
  // The calendar read has no slow part to cut short (a stopped read must not count as done: the next one
  // reads from the last finished read), so it is only waited for.
  calendar: { soft: 150_000, hard: 150_000 },
  texts: { soft: 190_000, hard: 205_000 },
  // Rent Manager's one login is held only inside `soft`: the client stops there and hands it back, so a
  // run that ends never leaves payroll's posting waiting for the login's five-minute lease.
  outcomes: { soft: 235_000, hard: 250_000 },
  english: { soft: 245_000, hard: 258_000 },
};
/** What a read stopped for time says, wherever it was stopped: the run's own stop, or the next read finding it left "running". */
export const OUT_OF_RUN_TIME = 'It ran out of time and stopped; the next read carries on.';

/**
 * Whether the texts read waits an hour after its last read: only after a refusal (a key without
 * messages:read), so a refused key isn't asked every five minutes. A read stopped for time is no refusal:
 * the next run carries on five minutes later.
 */
export function textsBackOff(last: { status: string; error?: string | null } | null | undefined): boolean {
  return last?.status === 'failed' && last.error !== OUT_OF_RUN_TIME;
}

/** Outcomes start only this long before their own stop, so a read of every location has time to finish. */
export const OUTCOMES_LAST_START_MS = 205_000;

/** A step's own times for a run that started at t0: when to stop its slow part, and when the run stops waiting. */
export function stepTimes(t0: number, step: SyncStep): { until: number; hard: number } {
  const p = SYNC_PLAN[step];
  return { until: t0 + p.soft, hard: t0 + Math.min(p.hard, SYNC_STOP_MS) };
}

/**
 * Waits for `work` until `at` (a clock time in ms), and no longer: `{ done: false }` when it is still going
 * then. The work itself goes on unwatched; a step that can leave something held (Rent Manager's login) must
 * stop by its own `until`, which is always before `at`. A failure of the work is passed on.
 */
export async function beforeTime<T>(work: Promise<T>, at: number): Promise<{ done: true; value: T } | { done: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ done: false }>((res) => { timer = setTimeout(() => res({ done: false }), Math.max(0, at - Date.now())); });
  try {
    return await Promise.race([work.then((value) => ({ done: true as const, value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What a lead that moved in takes from its Rent Manager prospect (owner, Dec 8 2026: "If a lead moves in the portal
 * should fill in the missing info from RM"; a calendar lead had only a misspelt first name, no email and no property).
 * The tenant's name in Rent Manager replaces one that is missing or shorter (a first name only); the email and phone
 * fill only when missing; the property is the one moved into, when the lead has none or moves in now.
 */
export function fillFromRm(
  lead: { name: string | null; email: string | null; phone: string | null; property_id: string | null },
  p: Pick<Prospect, 'name' | 'email' | 'phones'>, into: string | null, movingNow: boolean,
): Record<string, string> {
  const fill: Record<string, string> = {};
  const words = (s: string | null) => (s ?? '').trim().split(/\s+/).filter(Boolean).length;
  if (p.name && p.name !== lead.name && words(lead.name) < words(p.name)) fill.name = p.name;
  if (!lead.email && p.email) fill.email = p.email;
  if (!lead.phone && p.phones[0]) fill.phone = p.phones[0];
  if (into && into !== lead.property_id && (movingNow || !lead.property_id)) fill.property_id = into;
  return fill;
}
