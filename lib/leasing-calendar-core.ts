/**
 * Leasing: reading the showings the team put on the leasing Google Calendar by hand (owner, Dec 7 2026:
 * "bring them in to the portal ... only the ones that are relevant to the leasing portal"). Pure, tested
 * in scripts/test-leasing-calendar.mts.
 *
 * A showing on the calendar is an event the leasing mailbox made, at a time (not all day), not a
 * repeating meeting, with one agent invited, and a title the team writes as the renter's name, the
 * units (Rent Manager's unit names: "166-304", "4-2N", "17-B5") and the renter's phone, in any order:
 * "Pat Doe 166-304, 65-302 (555) 201-0147". An event with neither a unit nor a phone (a morning
 * meeting, someone's day off) is not a showing and is left alone.
 */

export type CalendarEvent = {
  id: string; summary?: string | null; status?: string | null; eventType?: string | null; recurringEventId?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null; end?: { dateTime?: string | null; date?: string | null } | null;
  organizer?: { email?: string | null } | null; creator?: { email?: string | null } | null;
  attendees?: { email?: string | null; displayName?: string | null; resource?: boolean | null; responseStatus?: string | null }[] | null;
  created?: string | null; description?: string | null;
  /** When the event last changed in Google. */
  updated?: string | null;
  /** 'transparent' when the event is marked "Show as available" in Google. */
  transparency?: string | null;
};

export type ShowingTitle = { name: string | null; units: string[]; phone: string | null };

// Not preceded by a digit or a dash, so the 1 ending a unit ("7-211 (555)...") is never taken for a country code.
const PHONE = /(?<![\d-])(?:\+?1[\s.-]*)?\(?\b(\d{3})\)?[\s.-]*(\d{3})[\s.-]*(\d{4})\b/;
/** A Rent Manager unit name: the building's number, a dash, and the unit ("304", "2N", "B5", "A2"). */
const UNIT = /\b(\d{1,5}[A-Za-z]?)-([A-Za-z]?\d{1,4}[A-Za-z]?|[A-Za-z]\d?|\d[A-Za-z]{1,2})\b/g;

/** The renter's name, the units and the phone in a showing's title. */
export function parseShowingTitle(title: string | null | undefined): ShowingTitle {
  let t = String(title ?? '').replace(/\s+/g, ' ').trim();
  const p = t.match(PHONE);
  const phone = p ? `${p[1]}${p[2]}${p[3]}` : null;
  if (p) t = t.replace(p[0], ' ');
  const units: string[] = [];
  for (const m of t.matchAll(UNIT)) {
    const u = `${m[1]}-${m[2]}`.toUpperCase();
    if (!units.includes(u)) units.push(u);
  }
  // The name is the words before the first unit or phone, without words that only describe the showing.
  const firstUnit = t.search(UNIT);
  const head = (firstUnit >= 0 ? t.slice(0, firstUnit) : t)
    .replace(/\b(transfer|showing|tour|apt|apartment|unit|bedroom|bed|br)\b/gi, ' ')
    .replace(/[^A-Za-z'’ .-]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[-.]+|[-.,]+$/g, '').trim();
  // A title that starts with the unit has the name after it ("7-T10 Pat", Dec 8 2026).
  const tail = firstUnit >= 0 && !(head && /[A-Za-z]{2}/.test(head))
    ? t.slice(firstUnit).replace(UNIT, ' ').replace(/\b(transfer|showing|tour|apt|apartment|unit|bedroom|bed|br)\b/gi, ' ')
      .replace(/[^A-Za-z'’ .-]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[-.,]+|[-.,]+$/g, '').trim()
    : '';
  const name = head && /[A-Za-z]{2}/.test(head) ? head : tail && /[A-Za-z]{2}/.test(tail) ? tail : null;
  return { name, units, phone };
}

/** The agent on a showing: the one person invited besides the calendar itself, on the team's domain. */
export function agentOf(ev: CalendarEvent, calendar: string): { email: string; name: string | null } | null {
  const domain = calendar.split('@')[1]?.toLowerCase();
  const people = (ev.attendees ?? []).filter((a) => a.email && !a.resource && a.email.toLowerCase() !== calendar.toLowerCase()
    && a.email.toLowerCase().endsWith(`@${domain}`));
  if (people.length !== 1) return null;
  return { email: people[0].email!.toLowerCase(), name: people[0].displayName?.trim() || null };
}

/** A name for an agent first met on the calendar: their name in Google, else their address's first part. */
export function agentName(a: { email: string; name: string | null }): string {
  if (a.name) return a.name;
  const local = a.email.split('@')[0].replace(/[._-]+/g, ' ').trim();
  return local.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Whether an event is a showing the portal should hold: made by the leasing calendar, at a time, not a
 * repeating meeting or an out-of-office, and with a unit or a phone in its title. Cancelled events are
 * read too (`cancelled`), so a showing taken off the calendar is cancelled in the portal.
 */
export function showingOf(ev: CalendarEvent, calendar: string): { title: ShowingTitle; start: string; end: string; cancelled: boolean } | null {
  if (ev.recurringEventId) return null;
  if (ev.eventType && ev.eventType.toLowerCase() !== 'default') return null;
  const owner = (ev.organizer?.email ?? ev.creator?.email ?? '').toLowerCase();
  if (owner && owner !== calendar.toLowerCase()) return null;
  const start = ev.start?.dateTime, end = ev.end?.dateTime;
  if (!start || !end) return null;
  const title = parseShowingTitle(ev.summary);
  // The phone (and the name, when the title has none) may be in the description (Dec 8 2026).
  withDescription(title, ev.description);
  if (!title.units.length && !title.phone) return null;
  if (blocksTime(ev.summary, title.phone)) return null;
  const s = new Date(start), e = new Date(end);
  if (Number.isNaN(+s) || Number.isNaN(+e) || +e <= +s) return null;
  return { title, start: s.toISOString(), end: e.toISOString(), cancelled: ev.status === 'cancelled' };
}

/*
 * Time an agent blocks for other work, not a showing (owner, Dec 17 2026: "The agents sometimes add other events not
 * showings on the calendar to block time for other things like inspections, I don't want those to become leads"): an
 * inspection, a move-in, maintenance, cleaning... at a unit. Never a showing, so never a lead; the calendar page shows
 * it as the agent's busy time (otherEventOf). A walkthrough or a court date is one too unless it names a renter's
 * phone ("50-A5 Walk thru 860-555-0100" is a renter seeing the unit; "183-C1 Walkthrough" is the unit's walkthrough).
 */
const BLOCK_TIME = /\b(inspections?|inspect(ed|ing)?|move[ -]?ins?|move[ -]?outs?|maintenance|repairs?|boiler|exterminat\w*|pest control|clean(ing|ers?)?|turnovers?|make[ -]?ready|lockouts?|apprais(al|er)|contractors?|plumb(er|ing)|electrician|painting|painters?)\b/i;
const BLOCK_WITHOUT_PHONE = /\b(walk[ -]?through|walk[ -]?thru|walkthrough|court)\b/i;
export function blocksTime(summary: string | null | undefined, phone: string | null): boolean {
  const t = String(summary ?? '');
  return BLOCK_TIME.test(t) || (!phone && BLOCK_WITHOUT_PHONE.test(t));
}

/**
 * Showings before this are not brought in (owner, Dec 8 2026: "Remove all leads from before November 2026.
 * We are starting fresh"): a calendar read never makes them again.
 */
export const CALENDAR_FLOOR = '2026-11-01T04:00:00.000Z';

/** The phone and name in an event's description, for a title that has none ("Woodland street", then "Pat Doe 555-201-0147" below). */
export function fromDescription(description: string | null | undefined): { phone: string | null; name: string | null } {
  const text = String(description ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
  for (const line of text.split(/\n+/)) {
    const t = parseShowingTitle(line);
    if (t.phone) return { phone: t.phone, name: t.name };
  }
  return { phone: null, name: null };
}

/**
 * A title with no phone takes it from the description, and the renter's name too when the title has
 * none or names a place ("Woodland street"), not a person.
 */
function withDescription(title: ShowingTitle, description: string | null | undefined) {
  if (title.phone) return;
  const d = fromDescription(description);
  title.phone = d.phone;
  if (d.name && (!title.name || SHOWING_WORD.test(title.name))) title.name = d.name;
}

/* What makes an event on an agent's own calendar a showing, besides a unit in its title: a street, or the
   words the team uses for one. A phone alone isn't enough there: an agent's calendar holds their own errands. */
const SHOWING_WORD = /\b(showing|show|tour|viewing|view|walk ?through|apt|apartment|unit|street|st|avenue|ave|road|rd|lane|ln|drive|dr|place|pl|court|ct|blvd|terrace|way)\b/i;
const NOT_SHOWING = /\b(meeting|conference|call|calls|interview|lunch|training|review|sync|standup|doctor|dentist|birthday)\b/i;

/**
 * A showing booked on an agent's own calendar, by someone else on the team with the agent invited, or by the
 * agent (owner, Dec 8 2026: "The portal Calendar is missing a lot of showings from the Google Calendar"; they
 * were on other staff calendars with the agent invited, not on the leasing calendar). The same rules as
 * the leasing calendar's own showings, except who made it, plus: the phone and name may be in the description;
 * a title with no unit needs a phone and a street or showing word, or a phone that is a lead's; never a meeting.
 * Events the leasing calendar made are its own read's (`calendar`), and come in once by their id.
 */
export function agentShowingOf(ev: CalendarEvent, agentEmail: string, calendar: string, leadPhones: Set<string>):
  { title: ShowingTitle; start: string; end: string; cancelled: boolean } | null {
  if (ev.recurringEventId) return null;
  if (ev.eventType && ev.eventType.toLowerCase() !== 'default') return null;
  const domain = calendar.split('@')[1]?.toLowerCase();
  const owner = (ev.organizer?.email ?? ev.creator?.email ?? agentEmail).toLowerCase();
  if (owner === calendar.toLowerCase() || !owner.endsWith(`@${domain}`)) return null;
  const start = ev.start?.dateTime, end = ev.end?.dateTime;
  if (!start || !end) return null;
  const title = parseShowingTitle(ev.summary);
  if (NOT_SHOWING.test(String(ev.summary ?? ''))) return null;
  withDescription(title, ev.description);
  if (blocksTime(ev.summary, title.phone)) return null;
  const isShowing = title.units.length > 0
    || (!!title.phone && (leadPhones.has(title.phone) || SHOWING_WORD.test(String(ev.summary ?? ''))));
  if (!isShowing) return null;
  const s = new Date(start), e = new Date(end);
  if (Number.isNaN(+s) || Number.isNaN(+e) || +e <= +s) return null;
  return { title, start: s.toISOString(), end: e.toISOString(), cancelled: ev.status === 'cancelled' };
}

export type UnitPick = { id: string; name: string; property_id: string | null; status: string };

/**
 * The unit a code names. Unit names repeat between properties ("99-304" is in two), so a code that
 * names more than one unit takes the one in the lead's property, else the one that can be offered
 * (vacant or on notice), else none: a guess would put a showing on the wrong building.
 */
export function unitFor(code: string, units: UnitPick[], propertyId: string | null): UnitPick | null {
  const same = units.filter((u) => u.name.toUpperCase() === code.toUpperCase());
  if (same.length <= 1) return same[0] ?? null;
  const here = propertyId ? same.filter((u) => u.property_id === propertyId) : [];
  if (here.length === 1) return here[0];
  const open = same.filter((u) => u.status === 'vacant' || u.status === 'notice');
  return open.length === 1 ? open[0] : null;
}

/*
 * The leasing calendar's other events (owner, Dec 7 2026: "I think it should also include other events
 * from the Leasing calendar since it reflects the agent's availability"): meetings, days off, showings
 * not brought in. Shown on the calendar page by their title and time, and taken off the free times of
 * the agents they are for. Read live when the page opens; nothing is kept.
 */
/**
 * One of the leasing calendar's own events. `agentIds`: the agents it is for (none: everyone). `blocks`:
 * whether it takes time away from those agents' free times; an event marked "Show as available", or a day
 * off of someone who isn't a leasing agent, is shown but blocks no one.
 */
export type OtherEvent = { id: string; title: string; start: string; end: string; allDay: boolean; agentIds: string[]; blocks: boolean };

/* A day off, a vacation, out of office: whose it is is in its title, never in who was invited (Dec 8 2026:
   the office invites the whole team, leasing agents included, to everyone's days off, so one staff member's "Out of
   Office" had every agent off for a week and the calendar showed no free time from Dec 15 to Jan 6). */
const OFF = /\b(off|vacation|vacay|ooo|pto|sick|holiday|leave)\b|out of (the )?office|day off|personal day/i;
/** The office closed: every agent is off, whoever was invited. */
const CLOSED = /\b(closed|closure|holiday|christmas|thanksgiving)\b|new year/i;

const nyMidnight = (day: string) => {
  // New York midnight of a day, as an instant: -05:00 or -04:00, whichever New York keeps that day.
  for (const off of ['-05:00', '-04:00']) {
    const t = new Date(`${day}T00:00:00${off}`);
    if (new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(t) === '00') return t.toISOString();
  }
  return new Date(`${day}T05:00:00Z`).toISOString();
};

/**
 * One event as the calendar page shows it, or null when it isn't one to show: cancelled, a working-place
 * marker or a birthday, or a showing the portal already holds (`known`). A day off is the agent its title
 * names ("Sam off", "Sam on vacation"), whoever was invited; someone else's day off blocks no one; a day
 * the office is closed blocks everyone. Any other event's agents are the teammates invited (by email);
 * with none, an agent whose first name (or its start) is a word of the title, when only one agent has
 * that first name; for nobody in particular, every agent. An event marked "Show as available" blocks no one.
 */
export function otherEventOf(ev: CalendarEvent, calendar: string, agents: { id: string; name: string; email: string | null }[], known: Set<string>): OtherEvent | null {
  if (!ev?.id || ev.status === 'cancelled' || known.has(ev.id)) return null;
  const type = String(ev.eventType ?? 'default').toLowerCase();
  if (type === 'workinglocation' || type === 'birthday' || type === 'fromgmail') return null;
  const allDay = !ev.start?.dateTime && !!ev.start?.date;
  const start = ev.start?.dateTime ? new Date(ev.start.dateTime).toISOString() : ev.start?.date ? nyMidnight(ev.start.date) : null;
  const end = ev.end?.dateTime ? new Date(ev.end.dateTime).toISOString() : ev.end?.date ? nyMidnight(ev.end.date) : null;
  if (!start || !end || Number.isNaN(Date.parse(start)) || Date.parse(end) <= Date.parse(start)) return null;
  const title = String(ev.summary ?? '');
  // The agents the title names by first name, or by its start ("Sam" for Samantha), each one once.
  const words = title.toLowerCase().split(/[^a-z']+/).filter(Boolean);
  const firstOf = (a: { name: string }) => a.name.split(/\s+/)[0].toLowerCase();
  const byName = agents.filter((a) => words.some((w) => w === firstOf(a) || (w.length >= 3 && firstOf(a).startsWith(w))));
  const named = byName.length && new Set(byName.map(firstOf)).size === byName.length ? byName.map((a) => a.id) : [];
  if (OFF.test(title) || CLOSED.test(title)) {
    // Someone's day off: only an agent it names is off; anyone else's is shown and blocks no one. A day
    // the office is closed, naming no agent, is every agent's.
    if (named.length) return { id: ev.id, title: title.trim(), start, end, allDay, agentIds: named, blocks: true };
    return { id: ev.id, title: title.trim(), start, end, allDay, agentIds: [], blocks: CLOSED.test(title) };
  }
  const cal = calendar.toLowerCase();
  const invited = new Set((ev.attendees ?? []).filter((a) => a.email && a.email.toLowerCase() !== cal && a.responseStatus !== 'declined').map((a) => a.email!.toLowerCase()));
  let agentIds = agents.filter((a) => a.email && invited.has(a.email.toLowerCase())).map((a) => a.id);
  if (!agentIds.length) agentIds = named;
  const blocks = String(ev.transparency ?? '').toLowerCase() !== 'transparent';
  return { id: ev.id, title: title.trim() || 'Busy', start, end, allDay, agentIds, blocks };
}
