/**
 * Leasing: the rules for a lead's emails, texts and voicemails, the agents' free showing times, and
 * what to do next on a lead (owner, Dec 7 2026). Pure functions, no I/O, so
 * scripts/test-leasing-contacts.mts checks each one.
 */
import { normEmail, normPhone, type Stage } from '@/lib/leasing-core';
import { nyToIso } from '@/lib/leasing-sync-core';

/* ------------------------------------------------------------------ emails */

/** Every address in a header ("A Renter <a@x.com>, b@y.com"), lower case. */
export function addressesIn(header: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const m of String(header ?? '').matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    const e = normEmail(m[0]);
    if (e) out.add(e);
  }
  return [...out];
}

/**
 * What the person wrote in an email, without the earlier messages it quotes: the text up to the first
 * "On <date>, <name> wrote:" line, a "-----Original Message-----" line, a "From:" block, or a run of
 * lines quoted with ">". Blank runs are squeezed. Never empty when the email has text.
 */
export function ownWords(text: string | null | undefined, max = 4000): string {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = lines[i + 1] ?? '';
    if (/^\s*On .+wrote:\s*$/.test(l) || (/^\s*On .+/.test(l) && /wrote:\s*$/.test(next))) break;
    if (/^\s*-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/i.test(l)) break;
    if (/^\s*From:\s.+/.test(l) && out.length && /^\s*(Sent|Date|To|Subject):/i.test(next)) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l.trimEnd());
  }
  const words = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return (words || String(text ?? '').trim()).slice(0, max);
}

export type EmailLead = { id: string; email: string | null; received_at: string };
/**
 * The lead an email is with: the other side's address (the sender of one that came in; a recipient of
 * one the team sent) is the lead's email. Among a person's leads, the latest that came in before the
 * email (a day's grace), else the earliest. Returns the direction too, or null for no lead's email.
 */
export function leadForEmail<L extends EmailLead>(leads: L[], mail: { from: string; to: string; at: string }, ownDomain: string): { lead: L; direction: 'in' | 'out' } | null {
  const from = addressesIn(mail.from)[0] ?? null;
  const own = (e: string) => !!ownDomain && e.endsWith(`@${ownDomain.toLowerCase()}`);
  const direction: 'in' | 'out' = from && own(from) ? 'out' : 'in';
  const others = direction === 'in' ? (from ? [from] : []) : addressesIn(mail.to).filter((e) => !own(e));
  const at = Date.parse(mail.at);
  for (const addr of others) {
    const mine = leads.filter((l) => normEmail(l.email) === addr).sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
    if (!mine.length) continue;
    const lead = mine.find((l) => Date.parse(l.received_at) <= at + 86_400_000) ?? mine[mine.length - 1];
    return { lead, direction };
  }
  return null;
}

/* ------------------------------------------------------------------ voicemail emails */

export type Voicemail = { phone: string; at: string | null; seconds: number | null; transcript: string | null; mailbox: string | null };

/**
 * Telebroad's voicemail email ("New voicemail from <name> 1NNNNNNNNNN in mailbox 102."), its table read
 * for when it was left (New York time), how long, and the transcript Telebroad made. Null if it isn't one.
 */
export function parseVoicemailEmail(m: { from: string; subject: string; text: string | null }): Voicemail | null {
  if (!/telebroad/i.test(m.from) || !/new voicemail from/i.test(m.subject)) return null;
  const subj = /new voicemail from\s+(.*?)\s*(?:in mailbox\s+(\w+))?\.?\s*$/i.exec(m.subject.replace(/\s+/g, ' ').trim());
  const text = String(m.text ?? '');
  const cell = (label: string) => {
    const r = new RegExp(`\\|\\s*${label}\\s*\\|\\s*([^|]*?)\\s*\\|`, 'i').exec(text);
    if (r) return r[1].trim();
    const plain = new RegExp(`^\\s*${label}\\s*:?\\s+(.+)$`, 'im').exec(text);
    return plain ? plain[1].trim() : null;
  };
  const digits = (cell('From') ?? '').match(/\+?1?\d{10}/)?.[0] ?? subj?.[1].match(/\+?1?\d{10}(?!.*\d{10})/)?.[0] ?? null;
  const phone = normPhone(digits);
  if (!phone) return null;
  let at: string | null = null;
  const when = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i.exec(cell('Date & Time') ?? cell('Date') ?? '');
  if (when) {
    let h = Number(when[4]) % 12;
    if (when[6]?.toUpperCase() === 'PM') h += 12;
    if (!when[6]) h = Number(when[4]);
    at = nyToIso(`${when[3]}-${when[1].padStart(2, '0')}-${when[2].padStart(2, '0')}`, `${String(h).padStart(2, '0')}:${when[5]}`);
  }
  const dur = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(cell('Duration') ?? '');
  const seconds = dur ? (dur[3] ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : Number(dur[1]) * 60 + Number(dur[2])) : null;
  const t = cell('Transcript');
  const transcript = t && !/^(n\/?a|none|-)?$/i.test(t) ? t.slice(0, 4000) : null;
  return { phone, at, seconds, transcript, mailbox: cell('Mailbox') ?? subj?.[2] ?? null };
}

/* ------------------------------------------------------------------ texts */

export type Sms = { id: string; at: string; direction: 'incoming' | 'outgoing'; outside: string; line: string | null; text: string; media: number };

/**
 * One text from Telebroad (the AccountSMS webhook, or a message read from a conversation), as the
 * portal keeps it, or null when it isn't one. Telebroad's names vary between its APIs, so each field is
 * looked for under the names it has used: direction received/sent/in/out, startTime/time/date.
 */
export function smsOf(x: any): Sms | null {
  if (!x || typeof x !== 'object') return null;
  const id = x.id ?? x.messageId ?? x.msgid ?? x.sms_id;
  const d = String(x.direction ?? x.dir ?? '').toLowerCase();
  const direction = /^(received|in|incoming|inbound)$/.test(d) ? 'incoming' : /^(sent|out|outgoing|outbound)$/.test(d) ? 'outgoing' : null;
  if (id === undefined || id === null || !direction) return null;
  const from = normPhone(x.fromNumber ?? x.from ?? x.sender), to = normPhone(x.toNumber ?? x.to ?? x.receiver);
  const outside = direction === 'incoming' ? from : to;
  if (!outside) return null;
  const raw = x.startTime ?? x.time ?? x.date ?? x.timestamp ?? x.created;
  const at = typeof raw === 'number' || /^\d{9,13}$/.test(String(raw ?? '')) ? new Date(Number(raw) * (Number(raw) < 1e12 ? 1000 : 1)) : new Date(String(raw ?? ''));
  if (Number.isNaN(+at)) return null;
  const media = Array.isArray(x.media) ? x.media.length : x.media ? 1 : 0;
  return { id: String(id), at: at.toISOString(), direction, outside, line: direction === 'incoming' ? to : from,
    text: String(x.message ?? x.msgdata ?? x.text ?? x.body ?? '').slice(0, 4000), media };
}

/* ------------------------------------------------------------------ working hours and free times */

export const WEEKDAYS = [
  { key: 'mon', label: 'Monday' }, { key: 'tue', label: 'Tuesday' }, { key: 'wed', label: 'Wednesday' }, { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' }, { key: 'sat', label: 'Saturday' }, { key: 'sun', label: 'Sunday' },
] as const;
export type Weekday = (typeof WEEKDAYS)[number]['key'];
export type Hours = Partial<Record<Weekday, [string, string]>>;

/** The New York day an instant falls on, as YYYY-MM-DD. */
export const nyDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** An agent's hours as stored, kept only where each day is a real start before a real end. */
export function cleanHours(x: unknown): Hours {
  const out: Hours = {};
  if (!x || typeof x !== 'object') return out;
  for (const { key } of WEEKDAYS) {
    const v = (x as any)[key];
    if (Array.isArray(v) && v.length === 2 && HHMM.test(v[0]) && HHMM.test(v[1]) && mins(v[0]) < mins(v[1])) out[key] = [v[0], v[1]];
  }
  return out;
}

/** The weekday of a New York date ("2026-12-07" → mon). */
export function weekdayOf(day: string): Weekday {
  const i = new Date(`${day}T12:00:00Z`).getUTCDay();
  return (['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const)[i];
}

/** "10am to 5pm" from ["10:00", "17:00"]. */
export function hoursLabel(h: [string, string] | undefined): string {
  if (!h) return 'Off';
  const t = (s: string) => { const H = Number(s.slice(0, 2)), M = s.slice(3); const h12 = H % 12 || 12; return `${h12}${M === '00' ? '' : `:${M}`}${H < 12 ? 'am' : 'pm'}`; };
  return `${t(h[0])} to ${t(h[1])}`;
}

/** "Mon to Fri 10am to 5pm; Sat 10am to 2pm" — days with the same hours together, runs of days as a range. */
export function hoursSummary(h: Hours): string {
  const parts: string[] = [];
  const keys = WEEKDAYS.map((d) => d.key);
  const short = (k: Weekday) => WEEKDAYS.find((d) => d.key === k)!.label.slice(0, 3);
  const seen = new Set<string>();
  for (const k of keys) {
    const v = h[k];
    if (!v || seen.has(k)) continue;
    const same = keys.filter((x) => h[x]?.[0] === v[0] && h[x]?.[1] === v[1]);
    same.forEach((x) => seen.add(x));
    // Consecutive days as a range ("Mon to Fri"), the rest one by one.
    const runs: Weekday[][] = [];
    for (const x of same) {
      const last = runs[runs.length - 1];
      if (last && keys.indexOf(x) === keys.indexOf(last[last.length - 1]) + 1) last.push(x); else runs.push([x]);
    }
    const days = runs.map((r) => (r.length > 2 ? `${short(r[0])} to ${short(r[r.length - 1])}` : r.map(short).join(', '))).join(', ');
    parts.push(`${days} ${hoursLabel(v)}`);
  }
  return parts.join('; ') || 'No hours set';
}

export type Slot = { start: string; end: string };
/**
 * An agent's free showing times on a day: their hours that day, in steps of `step` minutes, each long
 * enough for a showing, that don't run into a time they are taken (their showings, busy blocks), and,
 * today, that haven't started yet. None on a day off.
 */
export function freeSlots(hours: Hours, day: string, taken: Slot[], o: { minutes: number; step?: number; now?: Date }): Slot[] {
  const h = hours[weekdayOf(day)];
  if (!h) return [];
  const step = o.step ?? 30;
  const out: Slot[] = [];
  const busy = taken.map((t) => [Date.parse(t.start), Date.parse(t.end)] as const);
  for (let m = mins(h[0]); m + o.minutes <= mins(h[1]); m += step) {
    const start = nyToIso(day, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)!;
    const s = Date.parse(start), e = s + o.minutes * 60_000;
    if (o.now && s < +o.now) continue;
    if (busy.some(([bs, be]) => bs < e && be > s)) continue;
    out.push({ start, end: new Date(e).toISOString() });
  }
  return out;
}

/** Free times run together into ranges: 10:00, 10:30 and 11:00 (30 minutes each) are 10:00 to 11:30. */
export function freeRanges(slots: Slot[]): Slot[] {
  const out: Slot[] = [];
  for (const s of [...slots].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const last = out[out.length - 1];
    if (last && Date.parse(s.start) <= Date.parse(last.end)) { if (Date.parse(s.end) > Date.parse(last.end)) last.end = s.end; }
    else out.push({ ...s });
  }
  return out;
}

/* ------------------------------------------------------------------ what's next on a lead */

export type NextKey = 'answer' | 'reply' | 'call_back' | 'book' | 'result' | 'apply' | 'wait_rm' | 'done' | 'lost';
export type NextStep = { key: NextKey; title: string; line: string };

/**
 * The one thing to do next on a lead, from its stage and what is on it (owner, Dec 7 2026: "the lead page
 * details will take the user through the process of what is next"):
 *   new: answer them; wrote again or called and missed: answer that;
 *   contacted: book a showing; booked: the showing, then whether they came;
 *   showed: send the application (Rent Manager says when they applied);
 *   applied and approved: waiting on Rent Manager; moved in and lost: nothing.
 */
export function nextStep(l: { stage: Stage; waiting_since: string | null; phone: string | null; conversation_url: string | null },
  showings: { status: string; starts_at: string }[], now: Date): NextStep {
  const booked = showings.filter((s) => s.status === 'booked').sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const past = booked.find((s) => Date.parse(s.starts_at) <= +now);
  const how = [l.phone && 'call or text', l.conversation_url && 'answer in Zillow'].filter(Boolean).join(', or ') || 'email';
  if (l.stage === 'lost') return { key: 'lost', title: 'Lost', line: 'Nothing to do. If they come back, move the stage.' };
  if (l.stage === 'moved') return { key: 'done', title: 'Moved in', line: 'They became a tenant. Nothing more to do here.' };
  if (past) return { key: 'result', title: 'Did they come to the showing?', line: `It was ${nyDay(past.starts_at) === nyDay(now.toISOString()) ? 'today' : `on ${dayWords(nyDay(past.starts_at))}`}. Mark whether they came.` };
  if (l.stage === 'new') return { key: 'answer', title: 'Answer them', line: `They are waiting for a first answer: ${how}, then log it.` };
  if (l.waiting_since) return { key: 'reply', title: 'They are waiting on you', line: 'They wrote or called again. Answer, then mark it answered.' };
  if (l.stage === 'contacted') return { key: 'book', title: 'Book a showing', line: 'Pick an agent’s free time and a unit they can see.' };
  if (l.stage === 'booked') return booked.length
    ? { key: 'result', title: 'Showing booked', line: 'After it, mark whether they came.' }
    : { key: 'book', title: 'Book a showing', line: 'The stage says booked but no showing is on the calendar. Book one.' };
  if (l.stage === 'showed') return { key: 'apply', title: 'Get the application in', line: 'Send them the application. Rent Manager moves the lead to Applied when it comes in.' };
  return { key: 'wait_rm', title: l.stage === 'applied' ? 'Waiting on the application' : 'Waiting for the move-in',
    line: 'Rent Manager moves the lead forward on its own: approved, then moved in.' };
}

/** The lead's journey, for the steps shown on the lead page: each stage done, now, or to come. */
export const JOURNEY: { key: Stage; label: string }[] = [
  { key: 'new', label: 'Came in' }, { key: 'contacted', label: 'Answered' }, { key: 'booked', label: 'Showing booked' },
  { key: 'showed', label: 'Came to the showing' }, { key: 'applied', label: 'Applied' }, { key: 'approved', label: 'Approved' }, { key: 'moved', label: 'Moved in' },
];
