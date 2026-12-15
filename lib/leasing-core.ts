/**
 * Leasing: the rules every Leasing page and the inbox reader share (owner, Dec 3–4 2026).
 * Pure functions only: no database, no clock but the one passed in, so the tests can pin them.
 *
 * A lead is one person asking about one listing. It moves New → Contacted → Showing booked →
 * Showed → Applied → Approved → Lease sent → Lease signed → Payments received → Moved in, or is Lost with a reason chosen from a list (never free
 * text, so the reasons can be counted). The leasing team asked (Dec 4 2026) to add a lead by hand
 * too: a call, a text, an email, a walk-in or another site, not only Zillow.
 */

export const STAGES = [
  { key: 'new', label: 'New', tone: 'info' },
  { key: 'contacted', label: 'Contacted', tone: 'teal' },
  { key: 'booked', label: 'Showing booked', tone: 'plum' },
  { key: 'showed', label: 'Showed', tone: 'rose' },
  { key: 'applied', label: 'Applied', tone: 'gold' },
  { key: 'approved', label: 'Approved', tone: 'gold' },
  // The three steps from approval to the keys (owner, Dec 8 2026), read from Rent Manager or proved by a file there.
  { key: 'lease_sent', label: 'Lease sent', tone: 'gold' },
  { key: 'lease_signed', label: 'Lease signed', tone: 'gold' },
  { key: 'paid', label: 'Payments received', tone: 'gold' },
  { key: 'moved', label: 'Moved in', tone: 'ok' },
  { key: 'lost', label: 'Lost', tone: 'neutral' },
] as const;
export type Stage = (typeof STAGES)[number]['key'];
export const STAGE_LABEL: Record<Stage, string> = Object.fromEntries(STAGES.map((s) => [s.key, s.label])) as any;
export const STAGE_TONE: Record<Stage, string> = Object.fromEntries(STAGES.map((s) => [s.key, s.tone])) as any;
export const isStage = (s: unknown): s is Stage => STAGES.some((x) => x.key === s);
/** Still being worked: not moved in and not lost. */
export const isOpen = (s: Stage) => s !== 'moved' && s !== 'lost';

/** Where a lead came from. Zillow's arrive by themselves; the rest are added by hand. */
export const SOURCES = [
  { key: 'zillow', label: 'Zillow' },
  { key: 'phone', label: 'Phone call' },
  { key: 'text', label: 'Text message' },
  { key: 'email', label: 'Email' },
  { key: 'walk_in', label: 'Walk-in' },
  { key: 'referral', label: 'Referral' },
  { key: 'other_site', label: 'Another listing site' },
  { key: 'other', label: 'Other' },
  // Read from a showing put on the leasing calendar by hand (lib/leasing-calendar-import.ts).
  { key: 'calendar', label: 'Leasing calendar' },
  // Written on Nova's website contact form, read from the leasing inbox (owner, Dec 10 2026).
  { key: 'website', label: 'Nova website' },
] as const;
export type Source = (typeof SOURCES)[number]['key'];
export const SOURCE_LABEL: Record<Source, string> = Object.fromEntries(SOURCES.map((s) => [s.key, s.label])) as any;
export const isSource = (s: unknown): s is Source => SOURCES.some((x) => x.key === s);
/** The sources a person may choose when adding a lead: Zillow's come from the inbox, the calendar's from it. */
export const MANUAL_SOURCES = SOURCES.filter((s) => s.key !== 'zillow' && s.key !== 'calendar');

/** A lead added by hand from a call or a walk-in was already spoken to: it starts as Contacted. */
export const SOURCE_IS_CONTACT: Partial<Record<Source, boolean>> = { phone: true, walk_in: true };

/** Reasons a lead is lost, until the team edits the list in Leasing setup. */
export const DEFAULT_LOST_REASONS = [
  'No answer after several tries',
  'Rented elsewhere',
  'Price too high',
  'Unit not suitable',
  'Not interested any more',
  'Doesn’t qualify',
  'Duplicate',
];

/** What can happen on a lead's timeline. */
export const EVENT_KINDS = [
  { key: 'zillow', label: 'Zillow inquiry' },
  { key: 'zillow_reply', label: 'Zillow message' },
  { key: 'call', label: 'Call' },
  { key: 'text', label: 'Text' },
  { key: 'email', label: 'Email' },
  { key: 'visit', label: 'Visit to the office' },
  { key: 'note', label: 'Note' },
  { key: 'stage', label: 'Stage changed' },
  { key: 'assigned', label: 'Agent changed' },
  { key: 'answered', label: 'Answered in Zillow' },
  { key: 'showing', label: 'Showing' },
  { key: 'rm', label: 'Rent Manager' },
  { key: 'autoreply', label: 'Automatic reply' },
] as const;
export type EventKind = (typeof EVENT_KINDS)[number]['key'];
/** The kinds a person logs by hand from a lead's page; each but a note counts as contact. */
export const LOGGABLE: EventKind[] = ['call', 'text', 'email', 'visit', 'note'];
/** What a person writes on the timeline by hand: calls, texts and emails come in by themselves (owner, Dec 8 2026). */
export const NOTED: EventKind[] = ['visit', 'note'];
export const CONTACT_KINDS: EventKind[] = ['call', 'text', 'email', 'visit', 'answered'];
export const EVENT_LABEL: Record<EventKind, string> = Object.fromEntries(EVENT_KINDS.map((s) => [s.key, s.label])) as any;

/* ------------------------------------------------------------------ people's details */

/** A US phone as ten digits, or null: what's kept, so a call from Telebroad can find its lead. */
export function normPhone(s: string | null | undefined): string | null {
  const d = String(s ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 ? ten : null;
}
/** 5552010147 → (555) 201-0147. Anything else as given. */
export function fmtPhone(s: string | null | undefined): string {
  const t = normPhone(s);
  return t ? `(${t.slice(0, 3)}) ${t.slice(3, 6)}-${t.slice(6)}` : String(s ?? '');
}
export function normEmail(s: string | null | undefined): string | null {
  const e = String(s ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}
/** A name as people type it, tidied: spaces squeezed; "N/A" and blanks are no name. */
export function cleanName(s: string | null | undefined): string | null {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t && !/^n\/?a$/i.test(t) ? t.slice(0, 120) : null;
}

export type NewLeadInput = {
  name?: string | null; phone?: string | null; email?: string | null; source?: string; source_detail?: string | null;
  property_id?: string | null; message?: string | null; agent_id?: string | null; received_at?: string | null;
};
/**
 * A lead added by hand, checked: a way to reach the person (phone or email) or at least a name,
 * a source from the list, and a time that is not in the future. Returns the clean row or the
 * first thing to fix, in words.
 */
export function checkNewLead(x: NewLeadInput, now: Date): { ok: true; lead: {
  name: string | null; phone: string | null; email: string | null; source: Source; source_detail: string | null;
  property_id: string | null; message: string | null; agent_id: string | null; received_at: string;
} } | { ok: false; error: string } {
  const name = cleanName(x.name);
  const phoneTyped = String(x.phone ?? '').trim();
  const phone = normPhone(phoneTyped);
  if (phoneTyped && !phone) return { ok: false, error: 'The phone number needs ten digits.' };
  const emailTyped = String(x.email ?? '').trim();
  const email = normEmail(emailTyped);
  if (emailTyped && !email) return { ok: false, error: 'That email address doesn’t look right.' };
  if (!name && !phone && !email) return { ok: false, error: 'Give at least a name, a phone number or an email.' };
  if (!isSource(x.source) || x.source === 'zillow' || x.source === 'calendar') return { ok: false, error: 'Choose where the lead came from.' };
  let at = now;
  if (x.received_at) {
    const t = new Date(x.received_at);
    if (Number.isNaN(+t)) return { ok: false, error: 'The time it came in isn’t a date.' };
    if (+t > +now + 5 * 60_000) return { ok: false, error: 'The time it came in is in the future.' };
    at = t;
  }
  const detail = String(x.source_detail ?? '').trim().slice(0, 200) || null;
  const message = String(x.message ?? '').trim().slice(0, 4000) || null;
  return { ok: true, lead: {
    name, phone, email, source: x.source, source_detail: detail, property_id: x.property_id || null,
    message, agent_id: x.agent_id || null, received_at: at.toISOString(),
  } };
}

/**
 * Another lead that is probably the same person for the same property: same phone or same email
 * (an empty property matches only an empty property). Used to warn before adding a duplicate,
 * never to merge on its own.
 */
export function likelySame<L extends { id: string; phone: string | null; email: string | null; property_id: string | null; stage: Stage }>(
  leads: L[], x: { phone: string | null; email: string | null; property_id: string | null },
): L | null {
  // A lead with no property yet is the same renter as their open lead anywhere: a walk-in asking in
  // general is usually the Zillow renter already being worked. Another property is another lead.
  const sameProperty = (l: L) => !l.property_id || !x.property_id || l.property_id === x.property_id;
  return leads.find((l) => isOpen(l.stage) && sameProperty(l)
    && ((x.phone && l.phone === x.phone) || (x.email && l.email === x.email))) ?? null;
}

/* ------------------------------------------------------------------ the queue */

export type QueueLead = {
  id: string; stage: Stage; received_at: string; first_contact_at: string | null; last_activity_at: string;
  waiting_since: string | null;
};
/** Minutes between two times, never negative. */
export const minutesBetween = (a: string | Date, b: string | Date) => Math.max(0, Math.round((+new Date(b) - +new Date(a)) / 60_000));

/**
 * What needs someone, in the order Today shows it:
 *  - new: not contacted yet, oldest first (late past the target);
 *  - waiting: the renter wrote again in Zillow and no one has answered;
 *  - follow: contacted, no showing yet, nothing done for `followDays` days.
 */
export function queue<L extends QueueLead>(leads: L[], now: Date, o: { targetMin: number; followDays: number }) {
  const byOld = (a: L, b: L) => +new Date(a.received_at) - +new Date(b.received_at);
  const fresh = leads.filter((l) => l.stage === 'new').sort(byOld)
    .map((l) => ({ lead: l, minutes: minutesBetween(l.received_at, now), late: minutesBetween(l.received_at, now) > o.targetMin }));
  const waiting = leads.filter((l) => l.waiting_since && isOpen(l.stage))
    .sort((a, b) => +new Date(a.waiting_since!) - +new Date(b.waiting_since!));
  const cut = +now - o.followDays * 86_400_000;
  const follow = leads.filter((l) => l.stage === 'contacted' && !l.waiting_since && +new Date(l.last_activity_at) <= cut)
    .sort((a, b) => +new Date(a.last_activity_at) - +new Date(b.last_activity_at));
  return { fresh, waiting, follow };
}

/** The median of a list of minutes, or null for none. */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** "14 min", "3 h 10 min", "2 days": how long ago, for a queue. */
export function fmtWait(min: number): string {
  if (min < 60) return `${min} min`;
  if (min < 1440) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h} h ${m} min` : `${h} h`; }
  const d = Math.floor(min / 1440);
  return d === 1 ? '1 day' : `${d} days`;
}

/**
 * What a stage change does to the lead's times: the first contact is stamped the first time the
 * lead leaves New (by hand or by a logged contact), and never moved after.
 */
export function stampFirstContact(prev: { stage: Stage; first_contact_at: string | null }, next: Stage, at: string): string | null {
  if (prev.first_contact_at) return prev.first_contact_at;
  return prev.stage === 'new' && next !== 'new' && next !== 'lost' ? at : null;
}

/**
 * Whether a scheduled inbox read's answer should email the Overseer (owner, Dec 15 2026): only a read that
 * failed, never one that found another run going (`busy`) or the inbox not set up yet (`setup`), and only
 * once a New York day: `lastDay` is the day the last alert went.
 */
export function inboxAlertDue(r: { ok: boolean; busy?: boolean; setup?: boolean }, lastDay: string | null, today: string): boolean {
  return !r.ok && !r.busy && !r.setup && lastDay !== today;
}
