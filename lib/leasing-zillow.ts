/**
 * Leasing: reading Zillow's emails to the leasing inbox (owner, Dec 3 2026).
 *
 * Nova lists on Zillow for free, so Zillow's lead delivery API (which posts each lead to an
 * endpoint) is not open to it; the leasing inbox is the only place a lead arrives. Until now an
 * Apps Script in the inquiries sheet read it, one property at a time. This file is that reading,
 * done once for every property and every kind of Zillow email, as a pure function the inbox reader
 * and the tests share. It reads; it never sends, archives or decides anything.
 *
 * Zillow sends two families of email, and the sheet's script knew both:
 *
 *  - "New Zillow Group Rentals Contact: <listing>" from Zillow Rentals' client services address, for
 *    the listings Zillow carries for a whole community (Garden Street Apartments). The renter's
 *    name sits before "says:", with their email and phone as mailto: and tel: links.
 *  - Rental Manager emails, for a single unit (9 Vine St #102): "<name> says:" or "<name> requested
 *    an application:", with an About section (credit score, income, pets, lease length, bedrooms,
 *    occupants) and a link to answer in Zillow's own inbox. Rental Manager hides the renter's
 *    email and phone, so the conversation link is what ties later messages to the lead.
 *    "You received a reply to your listing" is a later message in a conversation already open;
 *    the script skipped it, but the leasing team needs to see it, so it is read as a reply.
 *
 * Zillow changes its HTML without notice, so nothing here leans on one exact tag: the HTML is
 * turned into lines of text first and read by its words, and an email that is from Zillow but
 * can't be read is returned as `unreadable` (never dropped) for a person to look at.
 */

export type ZillowKind = 'inquiry' | 'application' | 'tour' | 'reply' | 'unreadable' | 'not_zillow';

export type ZillowLead = {
  kind: ZillowKind;
  /** Which family of email it was. */
  format: 'community' | 'rental_manager' | null;
  /** The listing as Zillow names it: a community's name or a unit's address. */
  listing: string | null;
  name: string | null;
  email: string | null;
  /** Digits only, ten of them, when there is a US number. */
  phone: string | null;
  message: string | null;
  /** Rental Manager's link to the conversation; the key that ties replies to their lead. */
  conversationUrl: string | null;
  /**
   * The renter's own relay address at convo.zillow.com (a long random name, one per renter's
   * conversation). Zillow's newer links name the listing, not the renter (Dec 2026: six renters on
   * 101 Vine shared one link and became one lead), so this is the surer key.
   */
  relay?: string | null;
  /** Rental Manager's About section, as Zillow words it (money stays text: "$3,000/mo"). */
  about: {
    creditScore: string | null; income: string | null; pets: string | null; leaseLength: string | null;
    bedrooms: string | null; occupants: string | null; moveIn: string | null;
  };
};

export type InboxEmail = { from: string; subject: string; html?: string | null; text?: string | null };

/** Where Zillow's lead emails come from. A forward from inside Nova is not a lead. */
const ZILLOW_SENDER = /@(?:[\w-]+\.)*(?:zillow\.com|zillowrentals\.com|zillowgroup\.com|hotpads\.com|trulia\.com)\b/i;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", rsquo: '’', lsquo: '‘', ndash: '–', mdash: '—' };
export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+|#39);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** The HTML as lines of words: one line per block, links and styles gone, entities decoded. */
export function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|tr|td|th|li|h\d|table|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text).split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean);
}

/** A US phone as ten digits, or null. Zillow writes 555-555-0134, (555) 555-0134 or +15555550134. */
export function normPhone(s: string | null | undefined): string | null {
  const d = String(s ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 ? ten : null;
}

export function normEmail(s: string | null | undefined): string | null {
  const e = String(s ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** "N/A" and blanks are absences; the sheet wrote "N/A" where Zillow gave no name. */
const clean = (s: string | null | undefined) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t && !/^n\/?a$/i.test(t) ? t : null;
};

/** The About section's labels as Zillow words them, each with the line that follows it. */
const ABOUT: [keyof ZillowLead['about'], RegExp][] = [
  ['creditScore', /^credit score$/i], ['income', /^(?:yearly |annual |monthly )?income$/i], ['pets', /^pets?$/i],
  ['leaseLength', /^lease length$/i], ['bedrooms', /^(?:number of )?bedrooms$/i], ['occupants', /^(?:number of )?occupants$/i],
  ['moveIn', /^(?:desired )?move[- ]in(?: date)?$/i],
];

const SAYS = /^(.*?)\s*(says|requested an application|wants to tour|requested a tour)\s*:?\s*$/i;
const SUBJECT_COMMUNITY = /new zillow group rentals contact:\s*(.+)$/i;
/* "Ada is requesting information about 9 Vine St #102, New Britain, CT, 06052", and the same for an application or a tour. */
const SUBJECT_RM = /^(?:re:\s*)?(.+?)\s+is\s+requesting\s+(information about|an application for|a tour of|to tour)\s+(.+?)\s*$/i;

/** First mailto/tel in the HTML that is the renter's: not Zillow's and not Nova's own. */
function linkValue(html: string, scheme: 'mailto' | 'tel', skip: RegExp | null): string | null {
  const re = new RegExp(`href=["']${scheme}:([^"'?]+)`, 'gi');
  for (const m of html.matchAll(re)) {
    const v = decodeEntities(decodeURIComponent(m[1])).trim();
    if (skip && skip.test(v)) continue;
    return v;
  }
  return null;
}

export function parseZillowEmail(mail: InboxEmail, opts: { ownDomains?: string[] } = {}): ZillowLead {
  const empty: ZillowLead = {
    kind: 'not_zillow', format: null, listing: null, name: null, email: null, phone: null, message: null, conversationUrl: null,
    about: { creditScore: null, income: null, pets: null, leaseLength: null, bedrooms: null, occupants: null, moveIn: null },
  };
  if (!ZILLOW_SENDER.test(mail.from)) return empty;

  const html = mail.html ?? '';
  const lines = html ? htmlToLines(html) : (mail.text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const all = lines.join('\n');
  const subject = decodeEntities(mail.subject ?? '').trim();
  const own = ['zillow.com', 'zillowrentals.com', 'zillowgroup.com', 'hotpads.com', 'trulia.com', ...(opts.ownDomains ?? [])];
  const notRenter = new RegExp(`@(?:[\\w-]+\\.)*(?:${own.map((d) => d.replace(/\./g, '\\.')).join('|')})$`, 'i');

  const out: ZillowLead = { ...empty, about: { ...empty.about }, kind: 'unreadable' };

  /* ---- the family and the listing, from the subject ---------------------------------- */
  const cm = subject.match(SUBJECT_COMMUNITY);
  const rm = subject.match(SUBJECT_RM);
  if (cm) { out.format = 'community'; out.listing = clean(cm[1]); }
  else if (rm) {
    out.format = 'rental_manager'; out.listing = clean(rm[3]); out.name = clean(rm[1]);
    out.kind = /application/i.test(rm[2]) ? 'application' : /tour/i.test(rm[2]) ? 'tour' : 'inquiry';
  }
  // A relay name is a long random string; a short word ("rentals") is Zillow's shared sender.
  const relay = mail.from.match(/<?([a-z0-9]{16,})@convo\.zillow\.com>?/i)?.[1];
  if (relay) out.relay = relay.toLowerCase();
  const conv = html.match(/href=["'](https:\/\/(?:www\.)?zillow\.com\/rental-manager\/inbox\/[^"']+)["']/i);
  if (conv) {
    out.conversationUrl = decodeEntities(conv[1]);
    out.format ??= 'rental_manager';
  }

  /* A later message in a conversation already open. Its sender is the renter named in it. */
  if (/received a (?:new )?(?:reply|message) (?:to|about|on) your listing/i.test(all) || /^re:/i.test(subject) && out.format === 'rental_manager') {
    out.kind = 'reply';
  }

  /* ---- the renter's words: "<name> says:" and the lines under it --------------------- */
  const at = lines.findIndex((l) => SAYS.test(l));
  if (at >= 0) {
    const m = lines[at].match(SAYS)!;
    out.name = clean(m[1]) ?? out.name;
    if (out.kind !== 'reply') {
      out.kind = /application/i.test(m[2]) ? 'application' : /tour/i.test(m[2]) ? 'tour' : 'inquiry';
    }
    // The message runs until the next label, link line or the About section.
    const body: string[] = [];
    for (const l of lines.slice(at + 1)) {
      if (/^(about|reply|respond|view|email|phone|questions|credit score|income|pets?|lease length|move[- ]in|(number of )?(bedrooms|occupants))\b/i.test(l)) break;
      // The contact lines under the message: an address or a number standing alone.
      if (/^\S+@\S+\.\S+$/.test(l) || normPhone(l) && /^[+\d().\-\s]+$/.test(l)) break;
      body.push(l);
      if (body.join(' ').length > 2000) break;
    }
    out.message = clean(body.join('\n'));
  }

  /* ---- a later message ("New message from a renter"): its words are under RENTER'S MESSAGE, whole (the lines at the
     top are cut short with "..."), up to Zillow's message id; the renter is under RENTER'S NAME (owner, Dec 16 2026:
     the chat showed these messages empty). */
  const label = (l: string) => l.replace(/[’‘]/g, "'").toUpperCase();
  const said = lines.findIndex((l) => label(l) === "RENTER'S MESSAGE");
  if (said >= 0 && !out.message) {
    const body: string[] = [];
    for (const l of lines.slice(said + 1)) {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(l) || /^RENTER'S [A-Z]+$/.test(label(l))) break;
      body.push(l);
      if (body.join(' ').length > 4000) break;
    }
    out.message = clean(body.join('\n'));
    const who = lines.findIndex((l) => label(l) === "RENTER'S NAME");
    if (who >= 0 && lines[who + 1] && label(lines[who + 1]) !== "RENTER'S MESSAGE") out.name ??= clean(lines[who + 1]);
    if (out.relay) out.format ??= 'rental_manager';
    if (out.format === 'rental_manager' && (out.kind === 'unreadable' || out.kind === 'inquiry')) out.kind = 'reply';
  }

  /* ---- contact details: links first, then labelled lines ---------------------------- */
  out.email = normEmail(linkValue(html, 'mailto', notRenter))
    ?? normEmail(all.match(/^email:?\s*(\S+@\S+)$/im)?.[1]);
  if (out.email && notRenter.test(out.email)) out.email = null;
  out.phone = normPhone(linkValue(html, 'tel', null)) ?? normPhone(all.match(/^phone:?\s*([+\d().\-\s]{10,})$/im)?.[1]);
  // Someone on our own domain who wrote through Zillow (owner, Dec 16 2026: a test from a staff Zillow account was set
  // aside as unreadable): with a "<name> says:" message and no other way to reach them, their address is the contact.
  // Zillow's own addresses never are.
  if (!out.email && !out.phone && at >= 0) {
    const zillowOwn = new RegExp(`@(?:[\\w-]+\\.)*(?:${own.slice(0, 5).map((d) => d.replace(/\./g, '\\.')).join('|')})$`, 'i');
    const mine = [...html.matchAll(/href=["']mailto:([^"'?]+)/gi)].map((m) => normEmail(decodeEntities(decodeURIComponent(m[1])).trim()))
      .concat([...all.matchAll(/^(\S+@\S+\.\S+)$/gm)].map((m) => normEmail(m[1])))
      .find((e) => e && !zillowOwn.test(e));
    if (mine) out.email = mine;
  }

  /* ---- the About section: a label line, then its value line ------------------------- */
  for (let i = 0; i < lines.length - 1; i++) {
    for (const [key, re] of ABOUT) if (re.test(lines[i]) && out.about[key] == null) out.about[key] = clean(lines[i + 1]);
  }

  if (out.kind === 'unreadable' && out.format && (out.name || out.email || out.phone)) out.kind = 'inquiry';
  // From Zillow but nothing to act on (a receipt, a listing notice): not a lead, say so.
  if (!out.format && !out.name && !out.email && !out.phone) out.kind = 'not_zillow';
  return out;
}

/**
 * One key per lead, so a second email from the same renter about the same listing joins the first:
 * the conversation link when Zillow gives one, else the email, else the phone, each with the listing.
 * Null when the email names nobody, so it can't be merged by guesswork.
 */
export function leadKey(l: ZillowLead): string | null {
  const listing = (l.listing ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (l.relay) return `zrelay:${l.relay}`;
  if (l.conversationUrl) {
    // "inbox/<listing>/<conversation>" in Zillow's newer links (byProperty); "inbox/<conversation>" before.
    const m = l.conversationUrl.match(/inbox\/(?:messages\/)?([\w-]+)(?:\/(\d{6,}))?/i);
    if (m) return `zrm:${m[2] ?? m[1]}`;
  }
  if (l.email) return `email:${l.email}|${listing}`;
  if (l.phone) return `phone:${l.phone}|${listing}`;
  return null;
}
