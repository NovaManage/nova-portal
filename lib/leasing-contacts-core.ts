/**
 * Leasing: the rules for a lead's emails, texts and voicemails, the agents' free showing times, and
 * what to do next on a lead (owner, Dec 7 2026). Pure functions, no I/O, so
 * scripts/test-leasing-contacts.mts checks each one.
 */
import { fmtWait, minutesBetween, normEmail, normPhone, type Stage } from '@/lib/leasing-core';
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

/*
 * An email as the lead page shows it (owner, Dec 7 2026: "emails to be a summary only and the full email
 * only by clicking ... and even then don't show email signatures and other noise"): the writer's own
 * words (ownWords: no quoted replies), less the signature, the "Sent from my phone" line, legal notices,
 * links standing alone, image placeholders and tracking footers.
 */
const SIGN_OFF = /^\s*(thanks|thank you|thanks again|many thanks|thx|best|best regards|kind regards|warm regards|regards|sincerely|cheers|respectfully|all the best|take care|talk soon|warmly|have a (great|good|nice) (day|one|weekend))[\s,.!]*$/i;
const SENT_FROM = /^\s*(sent from my|sent from (yahoo|outlook|mail for)|get outlook for|sent via|sent with)\b/i;
const NOTICE = /^\s*(confidentiality notice|this (e-?mail|message|communication)( and any attachments)? (is|are|may|contains?)|disclaimer:|privileged and confidential|if you (have )?received this (e-?mail|message) in error|please consider the environment|to unsubscribe|unsubscribe|you are receiving this|you received this (email|message) because|view (this email )?in (your )?browser|manage (your )?(email )?preferences)/i;
const JUNK_LINE = /^\s*(\[(image|cid|logo)[^\]]*\]|<?https?:\/\/\S+>?|www\.\S+|\[https?:\/\/[^\]]*\])\s*$/i;

export function cleanEmail(text: string | null | undefined, max = 20000): string {
  const lines = ownWords(text, 60000).split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // A signature delimiter, a mobile footer or a legal notice: everything after is noise.
    if (/^\s*(--|__+|—)\s*$/.test(l) || SENT_FROM.test(l) || NOTICE.test(l)) break;
    // A sign-off near the end ("Thanks,", "Best regards") ends the email: what follows is the signature.
    if (SIGN_OFF.test(l) && lines.slice(i + 1).filter((x) => x.trim()).length <= 8) break;
    if (JUNK_LINE.test(l)) continue;
    out.push(l.replace(/<https?:\/\/[^>]+>/g, '').replace(/\[cid:[^\]]*\]/gi, '').trimEnd());
  }
  const t = out.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return (t || ownWords(text, max)).slice(0, max);
}

/**
 * A text as the lead's page shows it: without an email signature at its end ("--" and what follows), and
 * without runs of blank lines. A text the team sent from email, or pasted from one, came with the whole
 * signature (Dec 8 2026). `signed` says whether a signature was left out.
 */
export function textShown(text: string | null | undefined): { text: string; signed: boolean } {
  const t = String(text ?? '').replace(/\r/g, '');
  const cut = t.search(/\n[ \t]*--[ \t]*\n/);
  const body = (cut >= 0 ? t.slice(0, cut) : t).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return body ? { text: body, signed: cut >= 0 } : { text: t.trim(), signed: false };
}

/**
 * A one-line gist of an email when no AI summary is kept yet: its first sentences, after a greeting
 * ("Hi Sam,"), to about 160 characters.
 */
export function emailGist(text: string | null | undefined, max = 160): string {
  const t = cleanEmail(text).split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l, i) => !(i === 0 && /^(hi|hello|hey|dear|good (morning|afternoon|evening))\b[^.!?]{0,40}[,!:]?$/i.test(l)))
    .join(' ').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > max * 0.5 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
}

/** A block of an email as the lead page shows it: a paragraph, a heading, or a list of points. */
export type EmailBlock = { kind: 'p'; text: string } | { kind: 'h'; text: string } | { kind: 'list'; items: string[] };

/**
 * An email, cleaned (cleanEmail) and laid out to read (owner, Dec 7 2026: "only shown a reformatted
 * version of the actual email ... without unnecessary stuff in it"). Mail sent as HTML arrives as text
 * with its bold kept as *stars*, each list point split from its "-" or "•", and lines broken at about 76
 * characters: here a line in stars alone is a heading, the points are gathered into a list, a paragraph's
 * broken lines are joined again, and short lines (an address, a price list) stay one to a line.
 */
export function formatEmail(text: string | null | undefined): EmailBlock[] {
  const lines = cleanEmail(text).split('\n').map((l) => l.trim());
  const stars = (t: string) => t.replace(/\*([^*\n]+)\*/g, '$1').replace(/\*{2,}/g, '').replace(/\s+/g, ' ').trim();
  const out: EmailBlock[] = [];
  let para: string[] = [];
  let list: string[] | null = null;
  let bullet = false;   // a "-" or "•" alone on its line: the next line is its point
  const endPara = () => {
    if (!para.length) return;
    // A line broken where the sender's mail wrapped it (long, not ending a sentence) runs on into the next.
    let t = '';
    para.forEach((l, i) => { t += i === 0 ? l : (para[i - 1].length >= 60 && !/[.!?:]$/.test(para[i - 1]) ? ' ' : '\n') + l; });
    out.push({ kind: 'p', text: t });
    para = [];
  };
  const endList = () => { if (list?.length) out.push({ kind: 'list', items: list }); list = null; };
  for (const raw of lines) {
    if (!raw) { if (!bullet) { endPara(); } continue; }
    if (/^[-•*–]$/.test(raw)) { endPara(); bullet = true; list ??= []; continue; }
    const point = raw.match(/^(?:[-•–]|\*(?!\S[^*]*\*$)|\d+[.)])\s+(.+)$/);
    if (bullet || point) { endPara(); (list ??= []).push(stars(point ? point[1] : raw)); bullet = false; continue; }
    endList();
    if (/^\*[^*]+\*$/.test(raw) || /^\*\*[^*]+\*\*$/.test(raw)) { endPara(); const h = stars(raw); if (h) out.push({ kind: 'h', text: h }); continue; }
    const t = stars(raw);
    if (t) para.push(t);
  }
  endPara(); endList();
  return out;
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
export function smsOf(x: any, ctx: { line?: string | null; other?: string | null } = {}): Sms | null {
  if (!x || typeof x !== 'object') return null;
  const pick = (...k: string[]) => k.map((n) => x[n]).find((v) => v !== undefined && v !== null && v !== '');
  const from = normPhone(pick('fromNumber', 'from', 'sender', 'from_number', 'src', 'source')),
    to = normPhone(pick('toNumber', 'to', 'receiver', 'to_number', 'dst', 'destination'));
  const d = String(pick('direction', 'dir', 'type', 'msgType') ?? '').toLowerCase();
  // The direction as Telebroad words it; failing that, which side the conversation's own line is on.
  let direction: Sms['direction'] | null = /^(received|in|incoming|inbound|i|mo)$/.test(d) ? 'incoming' : /^(sent|out|outgoing|outbound|o|mt)$/.test(d) ? 'outgoing' : null;
  if (!direction && ctx.line && (from === ctx.line || to === ctx.other)) direction = 'outgoing';
  else if (!direction && ctx.line && (to === ctx.line || from === ctx.other)) direction = 'incoming';
  if (!direction) return null;
  const outside = (direction === 'incoming' ? from : to) ?? ctx.other ?? null;
  if (!outside) return null;
  const raw = pick('startTime', 'time', 'date', 'timestamp', 'created', 'createdAt', 'created_at', 'sentAt', 'sent_at', 'dateTime', 'datetime', 'msgTime');
  const at = typeof raw === 'number' || /^\d{9,13}$/.test(String(raw ?? '')) ? new Date(Number(raw) * (Number(raw) < 1e12 ? 1000 : 1)) : new Date(String(raw ?? ''));
  if (Number.isNaN(+at)) return null;
  const text = String(pick('message', 'msgdata', 'text', 'body', 'msg', 'content', 'messageText', 'sms') ?? '').slice(0, 4000);
  const media = Array.isArray(x.media) ? x.media.length : x.media ? 1 : 0;
  // Telebroad's id for the text, else one made from what it is, so a text read twice is kept once.
  const own = pick('id', 'messageId', 'msgid', 'sms_id', 'message_id', 'msg_id', 'idx', 'uuid', 'sid');
  let id = own != null ? String(own) : null;
  if (!id) {
    let h = 0;
    for (const c of `${direction}|${outside}|${at.toISOString()}|${text}`) h = (Math.imul(31, h) + c.charCodeAt(0)) | 0;
    id = `h${(h >>> 0).toString(36)}${+at}`;
  }
  return { id, at: at.toISOString(), direction, outside, line: (direction === 'incoming' ? to : from) ?? ctx.line ?? null, text, media };
}

/* ------------------------------------------------------------------ working hours and free times */

export const WEEKDAYS = [
  { key: 'mon', label: 'Monday' }, { key: 'tue', label: 'Tuesday' }, { key: 'wed', label: 'Wednesday' }, { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' }, { key: 'sat', label: 'Saturday' }, { key: 'sun', label: 'Sunday' },
] as const;
export type Weekday = (typeof WEEKDAYS)[number]['key'];
/** A time range on a day, "HH:MM" to "HH:MM", New York time. */
export type Range = [string, string];
/**
 * An agent's working hours: for each day they work, one or more ranges, in order and not overlapping
 * (owner, Dec 8 2026: "give the option to have a few time slots not only a single from and to time",
 * e.g. 10 to 12 and 2 to 5). Hours kept before then, one [from, to] a day, read as one range.
 */
export type Hours = Partial<Record<Weekday, Range[]>>;

/** The New York day an instant falls on, as YYYY-MM-DD. */
export const nyDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * An agent's hours as stored, kept only where each range is a real start before a real end. A day's
 * ranges come back in order; one that overlaps or touches the one before is joined to it.
 */
export function cleanHours(x: unknown): Hours {
  const out: Hours = {};
  if (!x || typeof x !== 'object') return out;
  const ok = (v: unknown): v is Range => Array.isArray(v) && v.length === 2 && HHMM.test(String(v[0])) && HHMM.test(String(v[1])) && mins(v[0]) < mins(v[1]);
  for (const { key } of WEEKDAYS) {
    const v = (x as any)[key];
    // The old shape, one ["10:00", "17:00"] a day, is one range.
    const list: Range[] = ok(v) ? [[v[0], v[1]]] : Array.isArray(v) ? v.filter(ok).map((r: Range) => [r[0], r[1]] as Range) : [];
    list.sort((a, b) => mins(a[0]) - mins(b[0]));
    const merged: Range[] = [];
    for (const r of list) {
      const last = merged[merged.length - 1];
      if (last && mins(r[0]) <= mins(last[1])) { if (mins(r[1]) > mins(last[1])) last[1] = r[1]; }
      else merged.push([r[0], r[1]]);
    }
    if (merged.length) out[key] = merged;
  }
  return out;
}

/** The weekday of a New York date ("2026-12-07" → mon). */
export function weekdayOf(day: string): Weekday {
  const i = new Date(`${day}T12:00:00Z`).getUTCDay();
  return (['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const)[i];
}

/** "10am to 5pm" from [["10:00", "17:00"]]; "10am to 12pm, 2pm to 5pm" for two ranges; "Off" for none. */
export function hoursLabel(h: Range[] | undefined): string {
  if (!h?.length) return 'Off';
  const t = (s: string) => { const H = Number(s.slice(0, 2)), M = s.slice(3); const h12 = H % 12 || 12; return `${h12}${M === '00' ? '' : `:${M}`}${H < 12 ? 'am' : 'pm'}`; };
  return h.map((r) => `${t(r[0])} to ${t(r[1])}`).join(', ');
}

/** "Mon to Fri 10am to 5pm; Sat 10am to 2pm" — days with the same hours together, runs of days as a range. */
export function hoursSummary(h: Hours): string {
  const parts: string[] = [];
  const keys = WEEKDAYS.map((d) => d.key);
  const short = (k: Weekday) => WEEKDAYS.find((d) => d.key === k)!.label.slice(0, 3);
  const seen = new Set<string>();
  const sig = (k: Weekday) => JSON.stringify(h[k] ?? null);
  for (const k of keys) {
    const v = h[k];
    if (!v?.length || seen.has(k)) continue;
    const same = keys.filter((x) => sig(x) === sig(k));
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
  // Cleaned here too, so hours stored in the old one-range shape still give times.
  const ranges = cleanHours(hours)[weekdayOf(day)];
  if (!ranges?.length) return [];
  const step = o.step ?? 30;
  const out: Slot[] = [];
  const busy = taken.map((t) => [Date.parse(t.start), Date.parse(t.end)] as const);
  // Each of the day's ranges on its own: a showing never runs over the gap between two (a lunch break).
  for (const h of ranges) {
    for (let m = mins(h[0]); m + o.minutes <= mins(h[1]); m += step) {
      const start = nyToIso(day, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)!;
      const s = Date.parse(start), e = s + o.minutes * 60_000;
      if (o.now && s < +o.now) continue;
      if (busy.some(([bs, be]) => bs < e && be > s)) continue;
      out.push({ start, end: new Date(e).toISOString() });
    }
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

/**
 * Whether a call or message from them leaves a lead waiting on us: only one newer than everything already on
 * the lead. The readers bring calls and texts in after the fact, and a missed call from before the team called
 * back, booked a showing or added the lead by hand is already answered (Dec 14 2026: a lead added by hand at
 * 3:38 PM showed "wrote again" for the 3:34 PM call that made it).
 */
export function leavesWaiting(lead: { last_activity_at: string; received_at?: string | null }, at: string): boolean {
  if (lead.received_at && Date.parse(at) < Date.parse(lead.received_at)) return false;
  return Date.parse(at) >= Date.parse(lead.last_activity_at);
}

/* ------------------------------------------------------------------ what's next on a lead */

export type NextKey = 'answer' | 'reply' | 'call_back' | 'book' | 'result' | 'apply' | 'wait_rm' | 'done' | 'lost' | 'lease' | 'sign' | 'pay';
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
  // Sent from the portal, a text or email is on the timeline by itself; a call comes in from Telebroad (Dec 8 2026).
  const how = [l.phone && 'call or text them', l.conversation_url && 'answer in Zillow'].filter(Boolean).join(', or ') || 'email them';
  if (l.stage === 'lost') return { key: 'lost', title: 'Lost', line: 'Nothing to do. If they come back, move the stage.' };
  if (l.stage === 'moved') return { key: 'done', title: 'Moved in', line: 'They became a tenant. Nothing more to do here.' };
  if (past) return { key: 'result', title: 'Did they come to the showing?', line: `It was ${nyDay(past.starts_at) === nyDay(now.toISOString()) ? 'today' : `on ${dayWords(nyDay(past.starts_at))}`}. Mark whether they came.` };
  if (l.stage === 'new') return { key: 'answer', title: 'Answer them', line: `They are waiting for a first answer: ${how}. It shows on the timeline by itself.` };
  if (l.waiting_since) return { key: 'reply', title: 'They are waiting on you', line: 'They wrote or called again. Answer them; an answer in Zillow, mark answered.' };
  if (l.stage === 'contacted') return { key: 'book', title: 'Book a showing', line: 'Pick an agent’s free time and a unit they can see.' };
  if (l.stage === 'booked') return booked.length
    ? { key: 'result', title: 'Showing booked', line: 'After it, mark whether they came.' }
    : { key: 'book', title: 'Book a showing', line: 'The stage says booked but no showing is on the calendar. Book one.' };
  if (l.stage === 'showed') return { key: 'apply', title: 'Get the application in', line: 'Send them the application. Rent Manager moves the lead to Applied when it comes in.' };
  // Approval to the keys (owner, Dec 8 2026): each step read from Rent Manager, or proved by a file there.
  if (l.stage === 'approved') return { key: 'lease', title: 'Send the lease', line: 'Send it for signing from Rent Manager: the portal sees it there. Sent another way, mark it sent.' };
  if (l.stage === 'lease_sent') return { key: 'sign', title: 'Get the lease signed', line: 'Signed in Rent Manager, the portal sees it. Signed on paper, put the signed lease in their Rent Manager history, then have the portal find it.' };
  if (l.stage === 'lease_signed') return { key: 'pay', title: 'Collect the deposit and first month', line: 'Paid in Rent Manager, the portal sees it. Paid by an agency, put its promise-to-pay letter in their Rent Manager history, then have the portal read it.' };
  if (l.stage === 'paid') return { key: 'wait_rm', title: 'Waiting for the move-in', line: 'Rent Manager moves the lead to Moved in when they become a tenant.' };
  return { key: 'wait_rm', title: 'Waiting on the application', line: 'Rent Manager moves the lead forward on its own when the application is approved.' };
}

/* ------------------------------------------------------------------ what's outstanding on each lead */

export type TodoKey = 'answer' | 'reply' | 'result' | 'book' | 'follow' | 'apply' | 'upcoming' | 'wait' ;
/** What is to be done on a lead, in a few words; `due` when it is outstanding now, `late` when it is overdue. */
export type Todo = { key: TodoKey; label: string; due: boolean; late: boolean };
/** The kinds of outstanding work, in the order Today lists them; each opens Leads filtered to it (?todo=). */
export const TODO_KINDS: { key: TodoKey; title: string; line: string }[] = [
  { key: 'answer', title: 'New leads to answer', line: 'Not contacted yet: call, text or answer in Zillow.' },
  { key: 'reply', title: 'Wrote or called again', line: 'A new message or a missed call on a lead being worked.' },
  { key: 'result', title: 'Showings gone past', line: 'Still marked booked: mark whether the renter came.' },
  { key: 'book', title: 'Showings to book', line: 'Marked as booked, but no showing is on the calendar.' },
  { key: 'follow', title: 'To follow up', line: 'Contacted, no showing booked, and quiet for a while.' },
  { key: 'apply', title: 'Came, no application yet', line: 'They saw the unit: send the application.' },
];

/**
 * What is outstanding on one lead (owner, Dec 7 2026: "The Leads page should show each lead if it is
 * outstanding to do something and tell user what needs to be done"; past showings "should be flagged on
 * the Leads page as overdue and on the Today page"). The first that applies:
 *   a booked showing gone past: mark whether they came (overdue);
 *   new: answer them (late past the answer target);
 *   wrote or called again: answer that;
 *   marked booked with no showing booked: book it;
 *   a showing still to come: nothing due, it says when;
 *   contacted and quiet for `followDays`: follow up (else: book a showing, not due yet);
 *   showed and quiet for `followDays`: get the application in (else: send it, not due yet);
 *   applied or approved: waiting on Rent Manager. Moved in and lost: null.
 */
export function leadTodo(l: { stage: Stage; received_at: string; waiting_since: string | null; last_activity_at: string },
  showings: { status: string; starts_at: string; ends_at?: string | null }[], now: Date, o: { targetMin: number; followDays: number }): Todo | null {
  if (l.stage === 'moved' || l.stage === 'lost') return null;
  const booked = showings.filter((s) => s.status === 'booked').sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const past = booked.filter((s) => Date.parse(s.ends_at ?? s.starts_at) <= +now);
  const next = booked.find((s) => Date.parse(s.ends_at ?? s.starts_at) > +now);
  const when = (iso: string) => `${dayWords(nyDay(iso))}, ${new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}`;
  const quiet = minutesBetween(l.last_activity_at, now) >= o.followDays * 1440;
  // A showing gone by and not marked counts only while the lead is still at it: once they came, applied or
  // beyond, the step is behind them (owner, Dec 8 2026: "If a prospect went past a stage ... the stage before,
  // in this case the showing, should stop showing as outstanding").
  const pastShowing = ['new', 'contacted', 'booked'].includes(l.stage);
  if (past.length && pastShowing) {
    const last = past[past.length - 1];
    return { key: 'result', label: `Did they come? Showing ${dayWords(nyDay(last.starts_at))}`, due: true, late: true };
  }
  if (l.stage === 'new') {
    const m = minutesBetween(l.received_at, now);
    return { key: 'answer', label: `Answer them\u00a0· waiting ${fmtWait(m)}`, due: true, late: m > o.targetMin };
  }
  if (l.waiting_since) {
    const m = minutesBetween(l.waiting_since, now);
    return { key: 'reply', label: `Answer their message\u00a0· waiting ${fmtWait(m)}`, due: true, late: m > o.targetMin };
  }
  if (next) return { key: 'upcoming', label: `Showing ${when(next.starts_at)}`, due: false, late: false };
  if (l.stage === 'booked') return { key: 'book', label: 'Book the showing\u00a0· none on the calendar', due: true, late: false };
  if (l.stage === 'contacted') return quiet
    ? { key: 'follow', label: `Follow up\u00a0· quiet ${fmtWait(minutesBetween(l.last_activity_at, now))}`, due: true, late: false }
    : { key: 'follow', label: 'Book a showing', due: false, late: false };
  if (l.stage === 'showed') return quiet
    ? { key: 'apply', label: `Get the application\u00a0· quiet ${fmtWait(minutesBetween(l.last_activity_at, now))}`, due: true, late: false }
    : { key: 'apply', label: 'Send the application', due: false, late: false };
  const WAIT: Partial<Record<Stage, string>> = { applied: 'Applied\u00a0· Rent Manager next', approved: 'Approved\u00a0· send the lease',
    lease_sent: 'Lease sent\u00a0· waiting for signing', lease_signed: 'Lease signed\u00a0· deposit and first month next', paid: 'Paid\u00a0· move-in next' };
  return { key: 'wait', label: WAIT[l.stage] ?? 'Waiting on Rent Manager', due: false, late: false };
}

/**
 * What is waiting on the team, counted by kind: the one count Leasing today, the Leads page's
 * To do filter, the Leasing menu's status and Home all use (sweep, Dec 15 2026: Home counted
 * leads at stage "new" plus every lead with a message waiting, so it could say more or fewer
 * than Today did). Only a to-do that is due counts; `late` is how many of those are late.
 */
export type TodoTally = { byKind: Map<TodoKey, { n: number; late: number }>; waiting: number; late: number };
export function tallyTodos(open: { id: string; stage: Stage; received_at: string; waiting_since: string | null; last_activity_at: string }[],
  showings: { lead_id: string; status: string; starts_at: string; ends_at?: string | null }[], now: Date,
  o: { targetMin: number; followDays: number }): TodoTally {
  const booked = new Map<string, typeof showings>();
  for (const s of showings) booked.set(s.lead_id, [...(booked.get(s.lead_id) ?? []), s]);
  const byKind = new Map<TodoKey, { n: number; late: number }>();
  let waiting = 0, late = 0;
  for (const l of open) {
    const t = leadTodo(l, booked.get(l.id) ?? [], now, o);
    if (!t?.due) continue;
    const c = byKind.get(t.key) ?? { n: 0, late: 0 };
    c.n++; waiting++;
    if (t.late) { c.late++; late++; }
    byKind.set(t.key, c);
  }
  return { byKind, waiting, late };
}

/** The lead's journey, for the steps shown on the lead page: each stage done, now, or to come. */
export const JOURNEY: { key: Stage; label: string }[] = [
  { key: 'new', label: 'Came in' }, { key: 'contacted', label: 'Answered' }, { key: 'booked', label: 'Showing booked' },
  { key: 'showed', label: 'Came to the showing' }, { key: 'applied', label: 'Applied' }, { key: 'approved', label: 'Approved' },
  { key: 'lease_sent', label: 'Lease sent' }, { key: 'lease_signed', label: 'Lease signed' }, { key: 'paid', label: 'Payments received' }, { key: 'moved', label: 'Moved in' },
];

/* ------------------------------------------------------------------ other inbox emails */

/**
 * An email in the leasing inbox that isn't from Zillow (owner, Dec 9 2026: "I think there was one lead that came
 * in on email but is not in the portal": the reader only ever read Zillow's). What the inbox reader does with it:
 *   - 'own': from Nova's own domain (a teammate, the portal itself): left alone;
 *   - 'lead': from a lead's address: the emails read puts it on that lead;
 *   - 'automated': a newsletter, notice or receipt (an unsubscribe header, bulk precedence, a no-reply or
 *     Telebroad sender): left alone;
 *   - 'review': anyone else, so possibly a renter writing in: listed on Leasing today for a person.
 */
export function inboxOther(m: { from: string; headers: Record<string, string> }, o: { ownDomain: string; leadEmails: Set<string> }):
  'own' | 'lead' | 'automated' | 'review' {
  const from = addressesIn(m.from)[0] ?? '';
  if (o.ownDomain && from.endsWith(`@${o.ownDomain.toLowerCase()}`)) return 'own';
  if (from && o.leadEmails.has(from)) return 'lead';
  const h = (n: string) => (m.headers[n] ?? '').toLowerCase();
  if (h('list-unsubscribe') || h('list-id') || /bulk|list|junk/.test(h('precedence')) || /auto-(generated|replied)/.test(h('auto-submitted'))
    || /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster)@/.test(from) || /telebroad/.test(from)) return 'automated';
  return 'review';
}

/*
 * Senders that are never renters (owner, Dec 10 2026: the inbox's other emails were mostly tenants, the outside
 * leasing agents, housing agencies and vendors). Leasing setup keeps a list of domains ("example.com") and
 * addresses; an email from one is never listed for a person. A domain covers its subdomains too.
 */

/** Mail services anyone can sign up to: a sender there is hidden by address, never by domain. */
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|rocketmail|aol|hotmail|outlook|live|msn|icloud|me|mac|comcast|att|sbcglobal|verizon|cox|charter|optonline|protonmail|proton|gmx|mail|zoho|yandex)\.[a-z.]+$/;

/** A list entry as kept: an address or a domain, lower case, without "@" in front of a domain. Null when it is neither. */
export function cleanSender(s: string | null | undefined): string | null {
  const t = String(s ?? '').trim().toLowerCase().replace(/^@/, '').replace(/^mailto:/, '');
  if (/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t)) return t;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t)) return t;
  return null;
}

/**
 * What "never list this sender" adds for an email: its domain, or its address on a free mail service. A person
 * who wrote through the website form is one person, never their whole domain (owner, Dec 10 2026).
 */
export function senderKey(from: string | null | undefined, opts: { person?: boolean } = {}): string | null {
  const a = addressesIn(from)[0];
  if (!a) return null;
  const domain = a.split('@')[1];
  return opts.person || FREE_MAIL.test(domain) ? a : domain;
}

/** Whether an inbox email is a message from the website's contact form ("New message from <name>"). */
export function isWebsiteForm(subject: string | null | undefined): boolean {
  return /^\s*new message from\s+\S/i.test(String(subject ?? ''));
}

/** Rental sites that write to the leasing inbox, by the domain they write from. */
const SITES: [RegExp, string][] = [
  [/(^|\.)(zillow|zillowrentals|zillowgroup)\.com$/, 'Zillow'], [/(^|\.)hotpads\.com$/, 'HotPads'], [/(^|\.)trulia\.com$/, 'Trulia'],
  [/(^|\.)apartments\.com$/, 'Apartments.com'], [/(^|\.)(rent|rentpath)\.com$/, 'Rent.com'], [/(^|\.)realtor\.com$/, 'Realtor.com'],
  [/(^|\.)craigslist\.org$/, 'Craigslist'], [/(^|\.)(facebook|facebookmail)\.com$/, 'Facebook'], [/(^|\.)zumper\.com$/, 'Zumper'],
  [/(^|\.)affordablehousing\.com$/, 'AffordableHousing.com'], [/(^|\.)gosection8\.com$/, 'GoSection8'], [/(^|\.)padmapper\.com$/, 'PadMapper'],
];

/**
 * Where an inbox email that didn't become a lead came from, said plainly for its badge (owner, Dec 10 2026: not
 * "Not from Zillow"): the website form, a rental site by name, a Zillow email the reader couldn't read, or an email.
 */
export function whereFrom(row: { reason: string; subject?: string | null; from_addr?: string | null }): string {
  if (isWebsiteForm(row.subject)) return 'Website form';
  const domain = addressesIn(row.from_addr)[0]?.split('@')[1] ?? '';
  const site = SITES.find(([re]) => re.test(domain))?.[1];
  if (row.reason === 'unreadable') return `${site ?? 'Zillow'}, not read`;
  return site ? `${site} email` : 'Email';
}

/** Whether an address is on the list: the address itself, its domain, or a domain it is under. */
export function senderIgnored(address: string | null | undefined, list: string[]): boolean {
  const a = String(address ?? '').trim().toLowerCase();
  if (!a.includes('@')) return false;
  const domain = a.split('@')[1];
  return list.some((x) => {
    const k = String(x).trim().toLowerCase();
    return k === a || (!k.includes('@') && (domain === k || domain.endsWith(`.${k}`)));
  });
}

/*
 * A message from the contact form on Nova's website (owner, Dec 10 2026: renters write there too). The website
 * emails it to the leasing inbox with the subject "New message from <name>" and the message ending
 * "-<name> ( <email> )". Null when the email isn't one.
 */
export type WebsiteMessage = { name: string | null; email: string; message: string };
export function parseWebsiteMessage(m: { subject: string; text: string }): WebsiteMessage | null {
  const subj = /^\s*new message from\s+(.+?)\s*$/i.exec(m.subject ?? '');
  if (!subj) return null;
  const text = String(m.text ?? '').replace(/\r/g, '').trim();
  const tails = [...text.matchAll(/-\s*([^()\n-][^()\n]*?)?\s*\(\s*([A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\s*\)/g)];
  const tail = tails[tails.length - 1];
  if (!tail) return null;
  const email = addressesIn(tail[2])[0];
  if (!email) return null;
  const message = text.slice(0, tail.index).replace(/\s+/g, ' ').trim();
  const name = (tail[1] ?? '').replace(/\s+/g, ' ').trim() || subj[1].trim() || null;
  return { name, email, message };
}

/*
 * Whether a website message reads like someone looking for a home: it asks about an apartment, a bedroom, a
 * studio, rent or a viewing (in English or Spanish), and isn't a business pitch (a partner, a line of credit, a
 * listing in a catalogue). Only such a message becomes a lead by itself; any other is listed for a person.
 */
const RENTER_WORDS = /\b(apartments?|apts?|bedrooms?|\d\s*-?\s*(br|bd|bed)s?|studios?|rent(al|ing)?|available|availability|vacan(t|cy|cies)|view(ing)?|showing|tour|move(-|\s)?in|lease|section 8|voucher|apartamentos?|disponibles?|estudio|cuartos?|habitaci[oó]n(es)?|alquiler|rentar)\b/i;
const PITCH_WORDS = /\b(partner(ship|s)?|invest(or|ors|ment|ing)?|line of credit|working capital|funding|capital|financ(e|ing)|catalogu?e|seo|marketing|software|platform|business|backing|tenant placement|our services|vendor|contractor|quote)\b/i;
// A tenant writing about the home they have (a repair, moving out) uses the same words, so these rule it out too.
const TENANT_WORDS = /\b(repairs?|fix|broken|not working|leak(s|ing)?|no heat|heat is|maintenance|move(d)? out|moving out|vacate|notice to vacate|my (apartment|apt|unit|lease)|me retiro|entrega)\b/i;
export function looksLikeRenter(message: string | null | undefined): boolean {
  const t = String(message ?? '');
  return RENTER_WORDS.test(t) && !PITCH_WORDS.test(t) && !TENANT_WORDS.test(t);
}

/** One message of a lead's Zillow conversation, as the chat on the lead page shows it. */
export type ChatMessage = { id: string; at: string; mine: boolean; text: string; by: string | null };

/**
 * A Zillow lead's conversation, oldest first (owner, Dec 16 2026: "a way to have Zillow chats in the portal, messages we
 * send or sent and messages we receive"). Everything on it went through Zillow: their messages reach the leasing inbox
 * from their relay address at convo.zillow.com (`zillow`, then `zillow_reply` for each one after), and ours went to that
 * address (from the portal, an automatic reply, or an agent's own Gmail, all read as `email`), which Zillow posts into
 * the chat. Only for a lead keyed by its relay, where every email on the lead is the conversation. Spanish reads in
 * English; an email shows what was written, without the quoted earlier messages or the signature.
 */
export function zillowChat(events: Array<{ id: string; at: string; kind: string; body: string | null; english?: string | null; detail?: any; by_name?: string | null }>): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const e of events) {
    const words = e.english ?? e.body;
    if (!words?.trim()) continue;
    if (e.kind === 'zillow' || e.kind === 'zillow_reply') out.push({ id: e.id, at: e.at, mine: false, text: words.trim(), by: null });
    else if (e.kind === 'email') {
      const mine = e.detail?.direction === 'out';
      out.push({ id: e.id, at: e.at, mine, text: cleanEmail(words).trim() || words.trim(), by: mine ? e.by_name ?? e.detail?.mailbox ?? null : null });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
