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
  return { name: head && /[A-Za-z]{2}/.test(head) ? head : null, units, phone };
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
  if (!title.units.length && !title.phone) return null;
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
export type OtherEvent = { id: string; title: string; start: string; end: string; allDay: boolean; agentIds: string[] };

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
 * marker or a birthday, or a showing the portal already holds (`known`). Its agents are the teammates
 * invited (by email); with none, an agent whose first name is a word of the title ("Sam off"), when
 * only one agent has that first name. An event for nobody in particular is for every agent.
 */
export function otherEventOf(ev: CalendarEvent, calendar: string, agents: { id: string; name: string; email: string | null }[], known: Set<string>): OtherEvent | null {
  if (!ev?.id || ev.status === 'cancelled' || known.has(ev.id)) return null;
  const type = String(ev.eventType ?? 'default').toLowerCase();
  if (type === 'workinglocation' || type === 'birthday' || type === 'fromgmail') return null;
  const allDay = !ev.start?.dateTime && !!ev.start?.date;
  const start = ev.start?.dateTime ? new Date(ev.start.dateTime).toISOString() : ev.start?.date ? nyMidnight(ev.start.date) : null;
  const end = ev.end?.dateTime ? new Date(ev.end.dateTime).toISOString() : ev.end?.date ? nyMidnight(ev.end.date) : null;
  if (!start || !end || Number.isNaN(Date.parse(start)) || Date.parse(end) <= Date.parse(start)) return null;
  const cal = calendar.toLowerCase();
  const invited = new Set((ev.attendees ?? []).filter((a) => a.email && a.email.toLowerCase() !== cal && a.responseStatus !== 'declined').map((a) => a.email!.toLowerCase()));
  let agentIds = agents.filter((a) => a.email && invited.has(a.email.toLowerCase())).map((a) => a.id);
  if (!agentIds.length) {
    const words = new Set(String(ev.summary ?? '').toLowerCase().split(/[^a-z']+/).filter(Boolean));
    const byFirst = agents.filter((a) => words.has(a.name.split(/\s+/)[0].toLowerCase()));
    const firsts = new Set(byFirst.map((a) => a.name.split(/\s+/)[0].toLowerCase()));
    if (byFirst.length && firsts.size === byFirst.length) agentIds = byFirst.map((a) => a.id);
  }
  return { id: ev.id, title: String(ev.summary ?? '').trim() || 'Busy', start, end, allDay, agentIds };
}
