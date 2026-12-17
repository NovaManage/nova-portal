/**
 * Leasing: the automatic reply to a new lead (owner, Dec 10 2026: "When a new lead arrives (by Zillow email,
 * website form or email), draft and, once the owner turns it on, send a reply in Nova's voice ... answer the
 * question; say whether the unit is available; offer matching offered alternatives by bedrooms, price and
 * location; invite them to a showing using the agent's free times; follow the Fair Housing rules ... never
 * sent twice. Start with drafts that a person approves before anything sends on its own").
 *
 * Everything the reply states as a fact is worked out here, in code, from the portal's own data: which unit
 * they asked about and whether it is offered, the alternatives, their rents, and the showing times. Claude
 * (lib/leasing-autoreply.ts, through `ask`) only writes the words around those facts, and the draft is checked
 * against them before anyone can send it: a price, a unit or a time that isn't in the facts holds it for a
 * person, and so does wording the Fair Housing rules forbid. Pure, so it is tested (scripts/test-leasing-autoreply.mts).
 */
import { normStreet } from '@/lib/leasing-units-core';
import { buildingStreet, milesBetween } from '@/lib/leasing-places-core';
import { cleanEmail, freeSlots, nyDay, type Hours, type Slot } from '@/lib/leasing-contacts-core';
import { fmtMoney } from '@/components/ui/format';

/* ------------------------------------------------------------------ is a lead due a reply */

export const AUTOREPLY_SOURCES = [
  { key: 'zillow', label: 'Zillow' },
  { key: 'website', label: 'Website form' },
  { key: 'email', label: 'Email' },
  { key: 'other_site', label: 'Another site' },
  { key: 'text', label: 'Texts' },
  { key: 'phone', label: 'Calls (answered by text)' },
] as const;
export type AutoSource = (typeof AUTOREPLY_SOURCES)[number]['key'];

/** A lead is answered automatically only this long after it came in: an older one is a person's to answer. */
export const AUTOREPLY_WINDOW_HOURS = 24;

export type DueLead = { source: string; stage: string; email: string | null; phone?: string | null; received_at: string; first_contact_at: string | null };
export type AutoSettings = { autoreply_draft: boolean; autoreply_send: boolean; autoreply_since: string | null; autoreply_sources: string[] };

/**
 * Whether a lead gets an automatic draft, and if not, why (in words, for the lead page). Only a new lead,
 * not answered yet by anyone, from a source setup lists, with an email address, that came in after drafting
 * was turned on and within the last day. A lead that already has a draft never gets another (the table's
 * unique lead_id is the guard; this is the polite check before it).
 */
export function autoReplyDue(l: DueLead, s: AutoSettings, now: Date, hasDraft: boolean): { due: true } | { due: false; why: string } {
  if (!s.autoreply_draft) return { due: false, why: 'Automatic replies are off in Leasing setup.' };
  if (hasDraft) return { due: false, why: 'This lead already has its automatic reply.' };
  if (!s.autoreply_sources.includes(l.source)) return { due: false, why: 'Leads from this source aren’t answered automatically.' };
  if (l.stage !== 'new' || l.first_contact_at) return { due: false, why: 'Someone has already answered this lead.' };
  if (!replyChannel(l, null)) return { due: false, why: 'The lead has no email address or phone number.' };
  const at = Date.parse(l.received_at);
  if (s.autoreply_since && at < Date.parse(s.autoreply_since)) return { due: false, why: 'The lead came in before automatic replies were turned on.' };
  if (+now - at > AUTOREPLY_WINDOW_HOURS * 3_600_000) return { due: false, why: `The lead came in more than ${AUTOREPLY_WINDOW_HOURS} hours ago.` };
  return { due: true };
}

/**
 * The one message the portal sends into a Zillow chat (owner, Dec 17 2026: "Zillow messaging sucks and we will not receive
 * emails for every message a lead sends us through the Zillow chat ... every lead that we get needs a contact through
 * Phone, Text, or email"). A Rental Manager lead that came with only Zillow's relay address is asked, kindly, for a phone
 * number or an email, and why: Zillow's chat doesn't reliably reach us. Fixed words, not Claude's: nothing else is ever
 * written into a Zillow chat from the portal.
 */
export function contactAsk(l: { name: string | null; listing_name: string | null }): { subject: string; body: string } {
  const first = String(l.name ?? '').trim().split(/\s+/)[0];
  const hi = first && /^[\p{L}'-]{2,}$/u.test(first) ? `Hi ${first[0].toUpperCase()}${first.slice(1)},` : 'Hi there,';
  const about = l.listing_name ? ` about ${l.listing_name}` : '';
  return {
    subject: l.listing_name ? `Re: ${l.listing_name}` : 'Re: your Zillow inquiry',
    body: [
      hi,
      `Thank you so much for reaching out${about}! We’d love to help you find your next home.`,
      'We don’t have a reliable way of keeping track of Zillow chats, and we wouldn’t want to miss a message from you. Could you reply with a phone number we can call or text, or an email address where we can reach you? Then we can answer your questions and set up a showing right away.',
      'Thank you, and we look forward to hearing from you!',
    ].join('\n\n'),
  };
}

/**
 * Whether a lead is due that message on its own: it came through Zillow with only its relay address (no phone, no email),
 * is open, came in within the reply window, and hasn't been asked yet.
 */
export function contactAskDue(l: { lead_key: string | null; phone: string | null; email: string | null; stage: string; received_at: string },
  asked: boolean, now: Date): { due: true } | { due: false; why: string } {
  if (!zillowRelay(l.lead_key)) return { due: false, why: 'They didn’t write through a Zillow chat.' };
  if (l.phone || l.email) return { due: false, why: 'We have a phone or email for them: contact them that way.' };
  if (l.stage === 'lost' || l.stage === 'moved') return { due: false, why: 'The lead is closed.' };
  if (asked) return { due: false, why: 'They were asked already.' };
  if (+now - Date.parse(l.received_at) > AUTOREPLY_WINDOW_HOURS * 3_600_000) return { due: false, why: `The lead came in more than ${AUTOREPLY_WINDOW_HOURS} hours ago.` };
  return { due: true };
}

/**
 * How to answer them (owner, Dec 14 2026: "when drafting a reply to a text it gives it to me as an email, should
 * be a reply to text via text"): the way they last reached us when we can answer that way, a text for a lead
 * who texted or called, an email for one who wrote; else whichever we have. Null when we have neither.
 */
export function replyChannel(l: { source: string; email: string | null; phone?: string | null }, lastIn: 'email' | 'text' | 'call' | 'zillow' | null): Channel | null {
  const can = { email: Boolean(l.email), text: Boolean(l.phone) };
  const want: Channel = lastIn === 'text' || lastIn === 'call' ? 'text' : lastIn ? 'email' : l.source === 'text' || l.source === 'phone' ? 'text' : 'email';
  if (can[want]) return want;
  const other: Channel = want === 'email' ? 'text' : 'email';
  return can[other] ? other : null;
}
export type Channel = 'email' | 'text';

/**
 * A Zillow renter's relay address: Rental Manager writes from a random address at convo.zillow.com, one per renter; an
 * email to it is posted into their Zillow chat. From the lead's key (`zrelay:<name>`, lib/leasing-zillow.ts). The portal
 * writes to it only to ask for a phone or email (`contactAsk`, owner, Dec 17 2026): Zillow's chat isn't a way we answer.
 */
export function zillowRelay(leadKey: string | null | undefined): string | null {
  const m = String(leadKey ?? '').match(/^zrelay:([a-z0-9]{16,})$/);
  return m ? `${m[1]}@convo.zillow.com` : null;
}
/** Whether an address is a Zillow relay: what was sent to it shows in Zillow, not in an inbox. */
export const isZillowRelay = (to: string | null | undefined) => /^[a-z0-9]{16,}@convo\.zillow\.com$/i.test(String(to ?? '').trim());

/* ------------------------------------------------------------------ the conversation so far */

export type TimelineEvent = { at: string; kind: string; body: string | null; detail: any; email?: any };
export type Said = { at: string; who: 'them' | 'us'; how: 'email' | 'text' | 'call' | 'zillow'; words: string };

/**
 * The conversation so far, oldest first, the last `max` messages (Dec 14 2026: a reply drafted after the renter
 * had already answered "The studio apartment" asked them nothing new and offered the wrong size): their Zillow
 * inquiry, emails and texts each way with only the writer's own words (quoted mail and signatures cut), and
 * what each call was about. Notes, stages and drafts aren't conversation.
 */
export function conversationOf(events: TimelineEvent[], max = 10): Said[] {
  const out: Said[] = [];
  for (const e of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const d = e.detail ?? {};
    const dir = String(d.direction ?? '');
    const ours = dir === 'out' || dir === 'outgoing';
    let how: Said['how'] | null = null, words = '';
    if (e.kind === 'zillow' || e.kind === 'zillow_reply') { how = 'zillow'; words = String(e.body ?? ''); }
    else if (e.kind === 'email') { how = 'email'; words = cleanEmail(e.body ?? e.email?.text ?? '', 3000); }
    else if (e.kind === 'text') { how = 'text'; words = String(e.body ?? ''); }
    else if (e.kind === 'call') {
      how = 'call';
      const bullets = Array.isArray(d.bullets) ? d.bullets.join(' ') : '';
      words = [d.title, bullets].filter(Boolean).join(': ');
    }
    if (!how) continue;
    words = words.replace(/\s+/g, ' ').trim().slice(0, 700);
    if (!words) continue;
    out.push({ at: e.at, who: e.kind === 'zillow' || e.kind === 'zillow_reply' ? 'them' : how === 'call' ? (dir === 'outgoing' ? 'us' : 'them') : ours ? 'us' : 'them', how, words });
  }
  return out.slice(-max);
}

/** How they last reached us, for the channel to answer on. */
export function lastInbound(said: Said[]): Said['how'] | null {
  for (let i = said.length - 1; i >= 0; i--) if (said[i].who === 'them') return said[i].how;
  return null;
}

/* ------------------------------------------------------------------ what they asked about */

/**
 * What a Zillow listing offers, from "Your listing": a community listing covers several buildings, with a
 * starting rent and a range of sizes ("$995+", "Studio to 2 bedrooms"), and its address is the office's, not a
 * unit's (Dec 14 2026: a draft told a renter it couldn't say whether the leasing office was available). Null
 * when the inquiry carries no listing.
 */
export function listingRange(text: string | null | undefined): { community: boolean; rent_from_cents: number | null; beds_min: number | null; beds_max: number | null } | null {
  const t = String(text ?? '').replace(/\s+/g, ' ');
  const at = t.search(/your listing/i);
  if (at < 0) return null;
  const seg = t.slice(at, at + 400);
  const price = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\+)?/.exec(seg);
  const bed = (w: string) => (/studio/i.test(w) ? 0 : Number(w));
  const range = /(studio|\d+)\s*(?:bedrooms?|beds?|bd)?\s*(?:to|-|–)\s*(\d+)\s*(?:bedrooms?|beds?|bd)/i.exec(seg);
  const one = /(\d+)\s*(?:bedrooms?|beds?|bd)\b|\b(studio)\b/i.exec(seg);
  const beds_min = range ? bed(range[1]) : one ? bed(one[1] ?? one[2]) : null;
  const beds_max = range ? bed(range[2]) : beds_min;
  return {
    community: Boolean(price?.[2] || (range && beds_max !== beds_min)),
    rent_from_cents: price ? Number(price[1].replace(/,/g, '')) * 100 : null,
    beds_min, beds_max,
  };
}


/**
 * The listing's address in a Zillow inquiry: Zillow writes it under "Your listing", after the price and the
 * size ("FOR RENT $995+ Studio to 2 bedrooms, 1 bathroom 12 Example St, Hartford, CT"), or as the listing's
 * own name ("12 Example St #5, Hartford, CT, 06112"). Null when there is none (a community's name).
 */
export function listingAddress(text: string | null | undefined): { street: string; unit: string | null; city: string | null; state: string | null } | null {
  const t = String(text ?? '').replace(/\s+/g, ' ');
  const at = t.search(/your listing/i);
  const seg = at >= 0 ? t.slice(at) : t;
  // "<number> <words>[ #unit], <city>, <ST>" — the street starts at a house number ("12", "2-8", "12A").
  const re = /(?:^|[\s:])(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?\s+[A-Za-z0-9 .'-]+?(?:\s*(?:#|apt\.?|unit)\s*[A-Za-z0-9-]+)?),\s*([A-Za-z .'-]+?),\s*([A-Z]{2})\b/i;
  const m = re.exec(seg);
  if (!m) return null;
  const full = m[1].trim();
  const u = /(?:#|\bapt\.?|\bunit)\s*([A-Za-z0-9-]+)\s*$/i.exec(full);
  // A size line before the street ("1 bathroom 12 Example St") is cut at the last size word.
  const street = (buildingStreet(full) ?? full).replace(/^.*\b(?:bathrooms?|bedrooms?|baths?|beds?|studio)\s+/i, '').trim();
  return { street, unit: u ? u[1] : null, city: m[2].trim(), state: m[3].toUpperCase() };
}

/** Bedrooms asked for, from Zillow's details or their own words ("2 bedroom", "2br", "a studio", "three bedrooms"). */
export function bedroomsAsked(about: Record<string, string> | null | undefined, message: string | null | undefined): number | null {
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  const fromAbout = about?.Bedrooms ?? about?.bedrooms;
  if (fromAbout !== undefined && fromAbout !== null && /\d/.test(String(fromAbout))) return Number(String(fromAbout).match(/\d+/)![0]);
  if (fromAbout && /studio/i.test(String(fromAbout))) return 0;
  const t = String(message ?? '').toLowerCase();
  if (/\bstudio\b/.test(t)) return 0;
  const m = /\b(\d|one|two|three|four|five)[\s-]*(?:bed(?:room)?s?|br|bd|bdrm)\b/.exec(t);
  if (!m) return null;
  return /\d/.test(m[1]) ? Number(m[1]) : words[m[1]];
}

/**
 * Whether the renter asked how many units there are (owner, Dec 15 2026: "I don't want the auto replies to tell the
 * prospect how many units of that type is available in a property without them asking for it, this way we can push
 * whichever unit we want to"). Read from what they wrote, in English or Spanish.
 */
export function askedHowMany(texts: (string | null | undefined)[]): boolean {
  const re = /\bhow many\b|\bnumber of (?:units|apartments|vacanc)|\bany (?:other|more) (?:units|apartments|ones)\b|\bcu[aá]nt[oa]s\b/i;
  return texts.some((t) => re.test(String(t ?? '')));
}

/* ------------------------------------------------------------------ the units */

export type Place = { id: string; street: string; city: string | null; state: string | null; zip: string | null; lat: number | null; lng: number | null; neighbourhood: string | null };
export type Unit = {
  id: string; name: string; property_id: string; place_id: string | null; kind: string; bedrooms: number | null; bathrooms: number | null;
  den: boolean | null; rent_cents: number | null; status: string; move_out_date: string | null; offer: boolean; first_month_cents?: number | null;
  heat_included?: boolean | null; parking?: string | null;
  /** A no-prorated-rent offer on it now, in a renter's words with its terms (Dec 16 2026). */
  special?: string | null;
};
/**
 * A unit as the reply may name it: only what a renter may be told. `count` is how many like it are offered there, the
 * one they asked about included: the team sees it on the draft, and the reply says it only when the renter asked how many (askedHowMany).
 */
export type UnitFact = {
  id: string; name: string; bedrooms: number | null; bathrooms: number | null; rent_cents: number | null; first_month_cents: number | null;
  street: string | null; city: string | null; neighbourhood: string | null; available: string; miles: number | null; where: Tier | 'asked';
  heat_included?: boolean | null; parking?: string | null; count?: number; special?: string | null;
  /** Above the budget the renter gave: offered as the closest there is, said plainly. */
  over_budget?: boolean;
};
export type Tier = 'same building' | 'nearby' | 'same city' | 'another city';

/** A unit that can be offered to a renter now: offered by the team, an apartment, empty or coming empty. */
export const isOpen = (u: Unit) => u.offer && u.kind === 'residential' && (u.status === 'vacant' || u.status === 'notice');

/** When it can be moved into, in words: now, or from the expected move-out (the day after). */
export function availableWords(u: Pick<Unit, 'status' | 'move_out_date'>, today: string): string {
  if (u.status === 'vacant' || !u.move_out_date || u.move_out_date < today) return 'available now';
  const d = new Date(`${u.move_out_date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return `available from ${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}`;
}

/**
 * The place and unit a lead asked about: the listing's street (and city) matched to a place, then its unit
 * ("#5" to the unit named "5" or ending "-5"); else the lead's property. Never matched across cities.
 */
export function askedPlace(addr: ReturnType<typeof listingAddress>, places: Place[], units: Unit[], propertyId: string | null):
  { place: Place | null; unit: Unit | null; property_id: string | null } {
  let place: Place | null = null;
  if (addr) {
    const s = normStreet(addr.street);
    const city = (addr.city ?? '').toLowerCase().trim();
    place = places.find((p) => normStreet(p.street) === s && (!city || !p.city || p.city.toLowerCase().trim() === city)) ?? null;
  }
  let unit: Unit | null = null;
  if (place && addr?.unit) {
    // "#5" is the unit Rent Manager names "5", "101-5" or "101-05": the last part, leading zeros aside.
    const bare = (x: string) => x.toLowerCase().replace(/^0+(?=[0-9a-z])/, '');
    const tok = bare(addr.unit);
    const here = units.filter((u) => u.place_id === place!.id);
    unit = here.find((u) => bare(u.name) === tok) ?? here.find((u) => bare(u.name.split(/[-\s]/).pop() ?? '') === tok) ?? null;
  }
  const property_id = unit?.property_id ?? (place ? units.find((u) => u.place_id === place!.id)?.property_id ?? null : null) ?? propertyId;
  return { place, unit, property_id };
}

/** Within this many miles is "nearby". */
export const NEARBY_MILES = 2;
/** An alternative may cost up to this much more than what they asked about. */
export const PRICE_ROOM = 0.15;

/**
 * Other offered units to suggest (owner, Dec 10 2026: "near the one they asked about, across the city, or in
 * another city if nothing fits"): the same bedrooms (a studio is 0), else one more or fewer when none has the
 * same; no more than 15% above the asked rent when there is one; the nearest ring that has any (same
 * building, within two miles, the same city, then another city), nearest and closest in price first. At most `max`.
 */
export function alternatives(o: { asked: { unit: Unit | null; place: Place | null; property_id: string | null; bedrooms: number | null;
  /** A town they named, when no building was matched: the search starts there. */
  city?: string | null;
  /** The most they said they can pay, in cents. */
  budget_cents?: number | null };
  units: Unit[]; places: Place[]; today: string; max?: number; range?: ReturnType<typeof listingRange> }): UnitFact[] {
  const max = o.max ?? 3;
  const byId = new Map(o.places.map((p) => [p.id, p]));
  const openAt = (p: Place) => o.units.filter((u) => u.place_id === p.id && isOpen(u)).length;
  const inTown = o.asked.city ? o.places.filter((p) => p.city && p.city.toLowerCase().trim() === o.asked.city!.toLowerCase().trim()) : [];
  const origin = o.asked.place ?? (o.asked.unit?.place_id ? byId.get(o.asked.unit.place_id) ?? null : null)
    ?? (o.asked.property_id ? o.units.filter((u) => u.property_id === o.asked.property_id).map((u) => (u.place_id ? byId.get(u.place_id) : null)).find(Boolean) ?? null : null)
    // Only a town (Dec 16 2026: "try to get out of the prospect what they are looking for and ... match their needs as close
    // as possible"): its building with the most open units stands for it, so the town comes first and the nearest towns next.
    ?? ([...inTown].sort((a, b) => openAt(b) - openAt(a))[0] ?? null);
  const beds = o.asked.bedrooms ?? o.asked.unit?.bedrooms ?? null;
  const budget = o.asked.budget_cents ?? null;
  const cap = budget !== null ? Math.round(budget * (1 + PRICE_ROOM)) : o.asked.unit?.rent_cents ? Math.round(o.asked.unit.rent_cents * (1 + PRICE_ROOM)) : null;
  // A community listing ("Studio to 2 bedrooms") offers its own range of sizes when they didn't name one.
  const r = o.range?.community && o.range.beds_min !== null ? o.range : null;
  const pick = (capped: boolean) => {
    const open = o.units.filter((u) => isOpen(u) && u.id !== o.asked.unit?.id && (!capped || cap === null || u.rent_cents === null || u.rent_cents <= cap));
    const withBeds = (d: number) => open.filter((u) => beds === null || (u.bedrooms !== null && Math.abs(u.bedrooms - beds) === d));
    const inRange = r ? open.filter((u) => u.bedrooms !== null && u.bedrooms >= r.beds_min! && u.bedrooms <= (r.beds_max ?? r.beds_min!)) : [];
    return beds === null ? (inRange.length ? inRange : open) : withBeds(0).length ? withBeds(0) : withBeds(1);
  };
  // Never nothing to offer (owner, Dec 16 2026: "try to please and get the prospect to rent with us even if we do not meet
  // their needs completely"): when nothing is within their budget, the closest in price, marked as over it.
  let pool = pick(true);
  const stretched = !pool.length && cap !== null;
  if (stretched) pool = pick(false);

  const scored = pool.map((u) => {
    const p = u.place_id ? byId.get(u.place_id) ?? null : null;
    const miles = origin?.lat != null && p?.lat != null ? milesBetween({ lat: origin.lat!, lng: origin.lng! }, { lat: p.lat!, lng: p.lng! }) : null;
    const sameCity = Boolean(origin?.city && p?.city && origin.city.toLowerCase() === p.city.toLowerCase());
    const tier: Tier = origin && p && p.id === origin.id ? 'same building'
      : miles !== null && miles <= NEARBY_MILES ? 'nearby' : !origin || sameCity ? 'same city' : 'another city';
    return { u, p, miles, tier };
  });
  const order: Tier[] = ['same building', 'nearby', 'same city', 'another city'];
  const ref = stretched ? 0 : o.asked.unit?.rent_cents ?? budget;
  scored.sort((a, b) => (stretched ? (a.u.rent_cents ?? 1e12) - (b.u.rent_cents ?? 1e12) : 0) || order.indexOf(a.tier) - order.indexOf(b.tier)
    || (a.miles ?? 1e9) - (b.miles ?? 1e9)
    || (ref === null ? 0 : Math.abs((a.u.rent_cents ?? ref) - ref) - Math.abs((b.u.rent_cents ?? ref) - ref))
    || (a.u.rent_cents ?? 0) - (b.u.rent_cents ?? 0) || a.u.name.localeCompare(b.u.name));
  // Units alike in one building (same size, rent and move-in) are one line with a count (Dec 14 2026: a draft
  // listed three identical one-bedrooms at one address). The nearest ring first, the next only to fill up to `max`.
  const lines: { key: string; f: UnitFact; tier: Tier; beds: number | null; rent: number }[] = [];
  for (const x of scored) {
    const f = unitFact(x.u, x.p, o.today, x.tier, x.miles);
    if (budget !== null && f.rent_cents !== null && f.rent_cents > budget) f.over_budget = true;
    const key = [x.p?.id ?? x.u.id, f.bedrooms, f.bathrooms, f.rent_cents, f.first_month_cents, f.available].join('|');
    const had = lines.find((l) => l.key === key);
    if (had) { had.f.count = (had.f.count ?? 1) + 1; continue; }
    lines.push({ key, f: { ...f, count: 1 }, tier: x.tier, beds: f.bedrooms, rent: f.rent_cents ?? 0 });
  }
  // A community's reply covers each size it offers before a second line of one size: the cheapest of each first.
  if (r && beds === null) {
    const seen = new Set<number | null>();
    const first = lines.filter((l) => (seen.has(l.beds) ? false : (seen.add(l.beds), true))).sort((a, b) => (a.beds ?? 0) - (b.beds ?? 0) || a.rent - b.rent);
    const rest = lines.filter((l) => !first.includes(l));
    return [...first, ...rest].slice(0, max).map((l) => l.f);
  }
  // The unit they asked about counts among those like it in its building (Dec 16 2026: asked how many one-bedrooms a
  // building had, a draft said 4 where there were 5, the asked one being left out of the count).
  const a = o.asked.unit;
  if (a && isOpen(a)) {
    const fa = unitFact(a, a.place_id ? byId.get(a.place_id) ?? null : null, o.today, 'asked');
    const key = [a.place_id ?? a.id, fa.bedrooms, fa.bathrooms, fa.rent_cents, fa.first_month_cents, fa.available].join('|');
    const same = lines.find((l) => l.key === key);
    if (same) same.f.count = (same.f.count ?? 1) + 1;
  }
  return lines.slice(0, max).map((l) => l.f);
}

/**
 * A town of ours a renter names ("anything in New Britain?"), when exactly one is named: where to look first.
 * Towns come from the buildings' addresses, so a town with no building of ours is not found (and the reply offers the nearest).
 */
export function townInWords(words: string | null | undefined, places: Place[]): string | null {
  const text = ` ${String(words ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ')} `;
  const towns = [...new Set(places.map((p) => p.city?.trim()).filter(Boolean) as string[])];
  const hits = towns.filter((t) => text.includes(` ${t.toLowerCase()} `));
  // "East Hartford" also contains "Hartford": the longer name wins.
  const kept = hits.filter((t) => !hits.some((o) => o !== t && o.toLowerCase().includes(t.toLowerCase())));
  return kept.length === 1 ? kept[0] : null;
}

/** The most a renter says they can pay a month ("my budget is $1,200", "under 1300", "up to $1,450"), in cents. */
export function budgetInWords(words: string | null | undefined): number | null {
  const t = String(words ?? '').toLowerCase().replace(/,(?=\d{3})/g, '');
  const m = t.match(/\b(?:budget(?: is| of)?|under|up to|no more than|not more than|less than|max(?:imum)?|at most|afford(?: up to)?|around|about|presupuesto(?: es| de)?|hasta|menos de)\s*(?:is\s*)?\$?\s*(\d{3,5})(?:\.\d{2})?\b/)
    ?? t.match(/\$\s*(\d{3,5})(?:\.\d{2})?\s*(?:a month|per month|\/mo|monthly|max|or less|budget)/);
  if (!m) return null;
  const d = Number(m[1]);
  return d >= 400 && d <= 10000 ? d * 100 : null;
}

const STREET_WORD = 'street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|place|pl|court|ct|terrace|ter|way|parkway|pkwy|circle|cir|highway|hwy';
/**
 * A street a renter names in their own words ("anything on Sumner Street?"), as they wrote it, when it isn't one of our
 * buildings' streets: the reply says we have nothing there right now and offers what is closest (Dec 16 2026).
 */
export function otherStreetInWords(words: string | null | undefined, places: Place[]): string | null {
  // Case matters for the name (capitalised words), not for the street word ("Street", "street", "St").
  const word = STREET_WORD.split('|').map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join('|');
  const re = new RegExp(`\\b((?:\\d+[a-z]?\\s+)?(?:[A-Z][a-z]+\\s+){1,3}(?:${word}))\\b\\.?`, 'g');
  const ours = new Set(places.map((p) => normStreet(p.street).replace(/^\d+[a-z]?\s+/, '')).filter(Boolean));
  for (const m of String(words ?? '').matchAll(re)) {
    const raw = m[1].trim();
    const name = normStreet(raw).replace(/^\d+[a-z]?\s+/, '');
    if (!name || ours.has(name)) continue;
    return raw.replace(/^(?:On|At|In|Near|Around|By)\s+/, '');
  }
  return null;
}

/**
 * The building a renter names by its street alone ("one bedrooms on Sumner Street"), when no listing names one
 * (Dec 16 2026: such a lead was told nothing was known about Sumner Street, where four one-bedrooms were open).
 * Their house number decides when they gave one; else, of the buildings on that street, the one with the most
 * open units. None when they name two different streets, or none of ours.
 */
export function placeInWords(words: string | null | undefined, places: Place[], units: Unit[]): Place | null {
  const text = ` ${normStreet(words)} `;
  const nameOf = (p: Place) => normStreet(p.street).replace(/^\d+[a-z]?\s+/, '');
  const hits = places.filter((p) => p.street && nameOf(p).includes(' ') && text.includes(` ${nameOf(p)} `));
  if (!hits.length || new Set(hits.map(nameOf)).size > 1) return null;
  const exact = hits.find((p) => text.includes(` ${normStreet(p.street)} `));
  if (exact) return exact;
  const open = (p: Place) => units.filter((u) => u.place_id === p.id && isOpen(u)).length;
  return [...hits].sort((a, b) => open(b) - open(a))[0];
}

export function unitFact(u: Unit, p: Place | null, todayIso: string, where: UnitFact['where'], miles: number | null = null): UnitFact {
  return { id: u.id, name: u.name, bedrooms: u.bedrooms, bathrooms: u.bathrooms, rent_cents: u.rent_cents, first_month_cents: u.first_month_cents ?? null,
    street: p?.street ?? null, city: p?.city ?? null, neighbourhood: p?.neighbourhood ?? null, available: availableWords(u, todayIso),
    miles: miles === null ? null : Math.round(miles * 10) / 10, where, heat_included: u.heat_included ?? null, parking: u.parking ?? null, special: u.special ?? null };
}

/** What the reply may say about the unit asked for: open (and when), or not available. Never why (a tenant, an applicant). */
export function askedStatus(u: Unit | null, todayIso: string): 'unknown' | 'available' | 'not available' | string {
  if (!u) return 'unknown';
  return isOpen(u) ? availableWords(u, todayIso) : 'not available';
}

/* ------------------------------------------------------------------ showing times */

/**
 * Up to `count` showing times to offer, from the agent's free times (their hours less their showings and the
 * leasing calendar's busy times, the same rule as the calendar and the booking drawer): no sooner than
 * `leadHours` from now, one a day on different days, alternating earlier and later in the day so they have a choice.
 */
export function pickSlots(hours: Hours | null | undefined, busy: Slot[], o: { now: Date; minutes: number; days?: number; count?: number; leadHours?: number }): Slot[] {
  if (!hours) return [];
  const count = o.count ?? 3, days = o.days ?? 7;
  const soonest = +o.now + (o.leadHours ?? 2) * 3_600_000;
  const out: Slot[] = [];
  for (let i = 0; i < days && out.length < count; i++) {
    const day = nyDay(new Date(+o.now + i * 86_400_000).toISOString());
    const free = freeSlots(hours, day, busy, { minutes: o.minutes, now: o.now }).filter((s) => Date.parse(s.start) >= soonest);
    if (!free.length) continue;
    // Earlier in the day on the first, later on the next, and so on.
    out.push(out.length % 2 === 0 ? free[0] : free[free.length - 1]);
  }
  return out;
}

/** "Thursday, December 11 at 2:30 PM", New York time. */
export function slotWords(s: Slot): string {
  const d = new Date(s.start);
  const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  return `${day} at ${time}`;
}

/* ------------------------------------------------------------------ what only a person answers */

/**
 * What a renter wrote that a person answers, never the automatic reply (owner, Dec 10 2026: "Leave the income
 * and voucher to a person to decide for now"; "if someone asks for a person it should get to a person"). Each
 * holds the draft for a person, in words, whatever Claude makes of the message. Read in English and Spanish,
 * kept wide on purpose: a draft held without need costs a person a minute, a draft sent that should not have
 * been can't be taken back.
 */
const FOR_A_PERSON: { re: RegExp; why: string }[] = [
  { re: /\b(speak|talk|chat)\s+(to|with)\s+(a|an|the|some)?\s*(person|human|someone|somebody|agent|manager|representative|rep|leasing (agent|office)|real person|live person)\b|\b(real|live|actual)\s+(person|human)\b|\b(call|phone|ring)\s+me\b|\bgive me a (call|ring)\b|\b(can|could|would)\s+(someone|somebody|you|an agent)\s+(please\s+)?(call|phone)\b|\bnot a (bot|robot|machine)\b|\bhablar con (alguien|una persona|un agente)\b|\bll[aá]m(a|e)me\b|\bme pueden llamar\b/i,
    why: 'They asked for a person: call or write to them yourself.' },
  { re: /\b(section\s*8|vouchers?|hcv|housing choice|rap\b|rental assistance|housing (authority|assistance|program)|case\s*worker|subsid(y|ized)|programs?\b|dss|secci[oó]n\s*8|vale de vivienda)\b/i,
    why: 'They asked about a voucher or a housing program: a person answers that.' },
  { re: /\b(income|salary|how much (do|should) i (need to )?make|make enough|earn|pay ?stubs?|ssi|ssdi|disability (check|income|benefits?)|credit( score)?|co-?signer|guarantor|ingresos|cr[eé]dito)\b/i,
    why: 'They asked about income, credit or a co-signer: a person answers that.' },
  { re: /\b(felon(y|ies)|criminal|record|background check|evict(ed|ion)s?|desalojo)\b/i,
    why: 'They asked about a background or eviction check: a person answers that.' },
];

/** The reasons a renter's own words go to a person (none when the automatic reply may answer). */
export function forAPerson(message: string | null | undefined): string[] {
  const t = String(message ?? '');
  return [...new Set(FOR_A_PERSON.filter((f) => f.re.test(t)).map((f) => f.why))];
}

/* ------------------------------------------------------------------ the checks before sending */

/**
 * Wording a reply to a renter must never use (the federal Fair Housing Act, and Connecticut's, which also
 * protects lawful source of income, so a voucher is never refused or discouraged). Each is a reason to hold
 * the draft for a person, in words. Not a legal review: a short list of what an automatic writer might slip
 * into, kept deliberately wide.
 */
const FAIR_HOUSING: { re: RegExp; why: string }[] = [
  { re: /\b(no|not for)\s+(kids|children|families)\b|\badults?[\s-]only\b|\bno\s+families\b|\bchild[\s-]?free\b/i, why: 'It mentions children or families.' },
  { re: /\b(perfect|ideal|great|suited)\s+for\s+(a\s+)?(single|singles|couples?|bachelors?|young professionals?|professionals?|students?|seniors?|retirees?|families|a family)\b/i, why: 'It says who the home suits (singles, couples, families…).' },
  { re: /\b(mature|older|young)\s+(person|people|tenants?|couple|adults?)\b/i, why: 'It mentions age.' },
  { re: /\b(christian|jewish|muslim|catholic|church|synagogue|mosque|temple)\b/i, why: 'It mentions religion.' },
  { re: /\b(hispanic|latino|latina|black|white|asian|caucasian|african[\s-]american|race|racial|ethnic|ethnicity|national origin|immigrants?|citizens?|citizenship)\b/i, why: 'It mentions race, ethnicity, national origin or citizenship.' },
  { re: /\b(english[\s-]speaking|must speak english|english only)\b/i, why: 'It mentions language.' },
  { re: /\b(no|not|don'?t|do not|can'?t|cannot|won'?t)\s+(take|accept|allow|do)?\s*(section\s*8|vouchers?|housing (assistance|programs?)|rental assistance|programs?)\b|\b(section\s*8|vouchers?)\s+(is\s+|are\s+)?not\s+(accepted|allowed|welcome)\b/i, why: 'It turns away a voucher or housing assistance (lawful source of income is protected).' },
  { re: /\b(handicap(ped)?|disabled|wheelchairs?|able[\s-]bodied|crippled|mental(ly)? ill|sober|recovering)\b/i, why: 'It mentions disability or health.' },
  { re: /\b(pregnan\w*|married|unmarried|gay|lesbian|straight|gender|male|female|man|woman|men|women|husband|wife)\b/i, why: 'It mentions sex, marital status, pregnancy or orientation.' },
  { re: /\b(safe|safer|good|bad|exclusive|quiet|nice|rough)\s+(neighbou?rhood|area|block|community)\b|\bgood schools?\b|\b(crime|integrated|diverse)\b/i, why: 'It describes the neighbourhood or its people (steering).' },
  { re: /\bno\s+(pets?|dogs?|cats?|animals?)\b(?![^.]*\b(assistance|service|support)\s+animals?\b)/i, why: 'It says no pets without saying assistance animals are welcome.' },
];

export function fairHousingFlags(text: string): string[] {
  return [...new Set(FAIR_HOUSING.filter((f) => f.re.test(text)).map((f) => f.why))];
}

/** Every dollar amount written ($1,250 / $1250.00 / $99). */
export function amountsIn(text: string): number[] {
  return [...text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?/g)].map((m) => Number(m[1].replace(/,/g, '')) * 100 + Number(m[2] ?? 0));
}

export type ReplyFacts = {
  asked: { unit: UnitFact | null; status: string; street: string | null; city: string | null; bedrooms: number | null;
    /** The most they said they can pay, in cents; a street they named that isn't one of ours (Dec 16 2026). */
    budget_cents?: number | null; street_not_ours?: string | null;
    listing?: { community: boolean; rent_from_cents: number | null; beds_min: number | null; beds_max: number | null; name: string | null } | null };
  alternatives: UnitFact[];
  slots: { start: string; words: string }[];
  /** The renter's own showings booked in the portal from now on: the only ones a reply may call booked or confirmed. */
  booked?: { start: string; words: string }[];
  /** What the team confirmed renters may be told, for every building and for the buildings above (leasing_knowledge). */
  known?: KnownFacts;
  /** Amounts the reply may write, in cents: rents and first-month offers above, and amounts in what the team confirmed (fees). */
  amounts: number[];
};

/* ------------------------------------------------------------------ what each building comes with */

/**
 * What a renter may be told about a building or about renting with Nova (owner, Dec 14 2026: "learn more about
 * the properties and what is included"). The inbox reading suggests each from what the team wrote; a person
 * confirms it on Units, and only a confirmed one reaches a reply. Income, credit, vouchers, background checks
 * and pets aren't here: a person answers those (owner, Dec 10 2026).
 */
export const KNOWLEDGE_TOPICS = [
  { key: 'heat', label: 'Heat', group: 'included' },
  { key: 'hot_water', label: 'Hot water', group: 'included' },
  { key: 'cooking_gas', label: 'Cooking gas', group: 'included' },
  { key: 'electricity', label: 'Electricity', group: 'included' },
  { key: 'water_sewer', label: 'Water and sewer', group: 'included' },
  { key: 'trash', label: 'Trash', group: 'included' },
  { key: 'parking', label: 'Parking', group: 'included' },
  { key: 'laundry', label: 'Laundry', group: 'included' },
  { key: 'appliances', label: 'Appliances', group: 'included' },
  { key: 'air_conditioning', label: 'Air conditioning', group: 'included' },
  { key: 'storage', label: 'Storage', group: 'included' },
  { key: 'outdoor_space', label: 'Outdoor space', group: 'included' },
  { key: 'elevator', label: 'Elevator', group: 'included' },
  { key: 'internet', label: 'Internet and cable', group: 'included' },
  { key: 'smoking', label: 'Smoking', group: 'included' },
  { key: 'application', label: 'How to apply', group: 'renting' },
  { key: 'application_fee', label: 'Application fee', group: 'renting' },
  { key: 'security_deposit', label: 'Security deposit', group: 'renting' },
  { key: 'move_in_costs', label: 'Money to move in', group: 'renting' },
  { key: 'documents', label: 'Documents to bring', group: 'renting' },
  { key: 'lease_length', label: 'Lease length', group: 'renting' },
  { key: 'showings', label: 'How showings work', group: 'renting' },
  { key: 'office_hours', label: 'Office hours', group: 'renting' },
  { key: 'other', label: 'Other', group: 'renting' },
] as const;
export type KnowledgeTopic = (typeof KNOWLEDGE_TOPICS)[number]['key'];
export const topicLabel = (k: string) => KNOWLEDGE_TOPICS.find((t) => t.key === k)?.label ?? k;

export type KnowledgeRow = { place_id: string | null; topic: string; answer: string | null; status: string };
export type KnownFacts = { every_building: Record<string, string>; buildings: { street: string; city: string | null; facts: Record<string, string> }[] };

/**
 * The confirmed facts a reply may use: those true of every building, and those of each building named in the
 * reply (the one asked about and the alternatives'), by topic label. A building's own answer is listed with it;
 * the general one still stands for the rest.
 */
export function knownFacts(rows: KnowledgeRow[], places: { id: string; street: string; city: string | null }[]): KnownFacts {
  const ok = rows.filter((r) => r.status === 'confirmed' && r.answer?.trim());
  const every: Record<string, string> = {};
  for (const r of ok.filter((r) => !r.place_id)) every[topicLabel(r.topic)] = r.answer!.trim();
  const buildings = places.map((p) => {
    const facts: Record<string, string> = {};
    for (const r of ok.filter((r) => r.place_id === p.id)) facts[topicLabel(r.topic)] = r.answer!.trim();
    return { street: p.street, city: p.city, facts };
  }).filter((b) => Object.keys(b.facts).length);
  return { every_building: every, buildings };
}

/**
 * Checks a draft against what it was made from, before anyone can send it: every dollar amount is a rent or
 * offer in the facts, it says nothing the Fair Housing rules forbid, it is not empty or too long, and it has no
 * place-holder left unfilled. Each problem is a reason to hold it for a person.
 */
export function checkDraft(d: { subject: string; body: string }, f: ReplyFacts, channel: Channel = 'email', howManyAsked = false): string[] {
  const flags: string[] = [];
  const text = `${d.subject}\n${d.body}`;
  if ((channel === 'email' && !d.subject.trim()) || !d.body.trim()) flags.push('The draft is empty.');
  if (d.body.length > (channel === 'text' ? TEXT_MAX : 4000)) flags.push(channel === 'text' ? `The text is longer than ${TEXT_MAX} characters.` : 'The draft is longer than a first answer should be.');
  if (/[{[]\s*[a-z_ ]+\s*[}\]]/i.test(text)) flags.push('A place-holder was left in the draft.');
  const allowed = new Set(f.amounts);
  const stray = amountsIn(text).filter((a) => !allowed.has(a));
  if (stray.length) flags.push(`It names an amount that isn’t a rent or offer in the portal (${stray.map((c) => fmtMoney(c / 100, { whole: c % 100 === 0 })).join(', ')}).`);
  flags.push(...fairHousingFlags(text));
  if (!howManyAsked && saysHowMany(text)) flags.push('It says how many units like it there are, and the renter didn’t ask.');
  if (!f.booked?.length && saysBooked(text)) flags.push('It says a showing is booked, and none is booked in the portal: book it first, or change the words.');
  return flags;
}

/**
 * A draft that tells the renter their showing is set ("is confirmed", "you're all set", "see you Thursday"), not one
 * that says it will be ("once it is confirmed", "the agent will confirm"). Dec 16 2026.
 */
export function saysBooked(text: string): boolean {
  const re = /\b(?:(?:is|are|has been|have been)\s+(?:now\s+)?(?:confirmed|booked|scheduled)|confirmed for|you(?:'|’)?re all set|you are all set|we(?:'|’)?ll see you|see you (?:then|on|this|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)|(?:queda|est[aá]) (?:confirmad[ao]|agendad[ao]|programad[ao]))\b/gi;
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index! - 30), m.index!).toLowerCase();
    if (!/\b(?:once|when|until|after|before|if|as soon as|una vez|cuando)\b[^.!?]*$/.test(before)) return true;
  }
  return false;
}

/** A draft that tells the renter how many alike units there are ("2 available", "three of them", "only one left"). */
export function saysHowMany(text: string): boolean {
  const n = '(?:\\d+|two|three|four|five|six|several|a few|multiple)';
  return new RegExp(`\\(\\s*\\d+\\s+(?:available|left)\\s*\\)|\\b${n}\\s+(?:of (?:them|these)|like (?:it|this|that|this one))\\b|\\bonly (?:one|\\d+|two|three|a few) (?:\\w+ )?left\\b|\\b${n} (?:more |other )?(?:identical |similar )?(?:units|apartments|ones) (?:just )?like\\b|\\b${n} (?:units|apartments) of (?:this|that|the same) (?:type|size|kind)\\b`, 'i').test(text);
}

/** A text reply is at most this long: about four text messages. */
export const TEXT_MAX = 640;

/** Amounts in the facts, in cents: each unit's rent and first-month offer, and any amount in a confirmed answer (a fee). */
export function factAmounts(units: (UnitFact | null)[], known?: KnownFacts | null, range?: { rent_from_cents: number | null } | null, budget?: number | null): number[] {
  const out = new Set<number>();
  if (known) for (const t of [...Object.values(known.every_building), ...known.buildings.flatMap((b) => Object.values(b.facts))]) for (const a of amountsIn(t)) out.add(a);
  if (range?.rent_from_cents) out.add(range.rent_from_cents);
  for (const u of units) {
    if (!u) continue;
    if (u.rent_cents) out.add(u.rent_cents);
    if (u.first_month_cents !== null && u.first_month_cents !== undefined) out.add(u.first_month_cents);
  }
  if (budget) out.add(budget);
  return [...out];
}

/* ------------------------------------------------------------------ the signature */

export type SignatureSettings = { signature_closing: string; signature_company: string; signature_phone: string | null; signature_website: string | null;
  signature_email: string | null; mailbox: string | null; signature_address?: string | null; signature_fax?: string | null };
/** Who signs: the agent's name, title and extension from the portal (Leasing setup › Agents), never typed into a template. */
export type Signer = { name: string | null; title?: string | null; phone_ext?: string | null };

const signerOf = (x: Signer | string | null | undefined): Signer => (x == null ? { name: null } : typeof x === 'string' ? { name: x } : x);
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** A phone the way the team's signature writes it: 860.555.0100. Anything else is kept as typed. */
export function phoneDots(p: string | null | undefined): string | null {
  const d = String(p ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (!d) return null;
  return d.length === 10 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` : String(p).trim();
}

/** The signature's lines, the same in the plain text and the HTML: a part left empty in setup is left out. */
export function signatureParts(s: SignatureSettings, who: Signer | string | null | undefined) {
  const a = signerOf(who);
  const company = clean(s.signature_company);
  const title = clean(a.title);
  const phone = phoneDots(s.signature_phone);
  const ext = clean(a.phone_ext).replace(/\D/g, '');
  const site = clean(s.signature_website);
  return {
    closing: clean(s.signature_closing),
    name: clean(a.name) || 'The leasing team',
    role: [title, company].filter(Boolean).join(', '),
    address: clean(s.signature_address),
    phone: phone ? `${phone}${ext ? ` #${ext}` : ''}` : '',
    phoneHref: phone ? `tel:${phone}${ext ? `,${ext}` : ''}` : '',
    fax: phoneDots(s.signature_fax) ?? '',
    email: clean(s.signature_email ?? s.mailbox),
    website: site.replace(/^https?:\/\//i, ''),
    websiteHref: site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : '',
  };
}

/**
 * The email signature as plain text (owner, Dec 14 2026: "like the attached, obviously with the user's info"):
 * the sign-off, the name, the title with the company, the office's address, the phone with the person's
 * extension and the fax, the email and the website.
 */
export function signatureText(s: SignatureSettings, who: Signer | string | null | undefined): string {
  const p = signatureParts(s, who);
  return [p.closing, p.name, p.role, p.address, [p.phone, p.fax && `Fax: ${p.fax}`].filter(Boolean).join(' | '),
    [p.email, p.website].filter(Boolean).join(' | ')].filter(Boolean).join('\n');
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/*
 * The signature's colours are the team's own email signature's (gold and grey), written into the email itself:
 * an email carries its styles inline, so the portal's design tokens can't reach it.
 */
const GOLD = '#D4AF60', RULE = '#CAA932', GREY = '#646464', INK = '#212121';

/**
 * The same signature as HTML, laid out like the team's own (Dec 14 2026): a thin gold rule, the logo (sent inside
 * the email, `logoSrc` "cid:…", so no mail client blocks it), a gold line beside it, then the name in gold, the title and company in grey, and the address, phone
 * and fax, email and website, each a link.
 */
export function signatureHtml(s: SignatureSettings, who: Signer | string | null | undefined, logoSrc: string | null = null): string {
  const p = { ...signatureParts(s, who), logo: logoSrc ?? '' };
  const small = (inner: string, top: number) => `<tr><td style="padding-top:${top}px;white-space:nowrap;font-family:Arial,sans-serif;font-size:11px;line-height:1.2;color:${INK};">${inner}</td></tr>`;
  const link = (href: string, text: string, color = INK) => `<a href="${esc(href)}" style="color:${color};text-decoration:none;">${esc(text)}</a>`;
  const sep = '&nbsp;|&nbsp;';
  const rows = [
    `<tr><td style="font-family:Arial,sans-serif;line-height:1.2;"><span style="font-weight:bold;font-size:18px;color:${GOLD};">${esc(p.name)}</span>${p.role ? `<br><span style="font-weight:bold;font-size:13px;line-height:1.6;color:${GREY};">${esc(p.role)}</span>` : ''}</td></tr>`,
    p.address ? small(link(`https://maps.google.com/?q=${encodeURIComponent(p.address)}`, p.address), 14) : '',
    p.phone || p.fax ? small([p.phone && link(p.phoneHref, p.phone), p.fax && `Fax: ${esc(p.fax)}`].filter(Boolean).join(sep), p.address ? 7 : 14) : '',
    p.email || p.website ? small([p.email && link(`mailto:${p.email}`, p.email, GOLD), p.website && link(p.websiteHref, p.website, GOLD)].filter(Boolean).join(sep), 3) : '',
  ].join('');
  const logo = p.logo ? `<td style="vertical-align:middle;padding:0 14px 0 1px;width:94px;text-align:center;"><img src="${esc(p.logo)}" width="94" height="94" alt="${esc(clean(s.signature_company) || 'Logo')}" style="display:block;width:94px;height:94px;border:0;"></td>` : '';
  return [
    p.closing ? `<p style="margin:0 0 12px;font-family:Arial,sans-serif;font-size:14px;color:${INK};">${esc(p.closing)}</p>` : '',
    `<table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;"><tr><td style="height:2px;line-height:2px;font-size:0;background:${GOLD};background:linear-gradient(90deg,${GOLD},#F0F0F0);">&nbsp;</td></tr><tr><td style="height:10px;line-height:10px;font-size:0;">&nbsp;</td></tr></table>`,
    `<table border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;color:#000;"><tr>${logo}`,
    `<td style="vertical-align:top;padding:0 0 0 14px;${p.logo ? `border-left:1px solid ${RULE};` : ''}"><table border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rows}</table></td>`,
    '</tr></table>',
  ].join('');
}

/** The body of an email as HTML: each paragraph a paragraph, each "- " line a list item, links left as written. */
export function bodyHtml(text: string): string {
  const paras = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  return paras.map((para) => {
    const lines = para.split('\n');
    if (lines.every((l) => /^\s*[-•*]\s+/.test(l))) {
      return `<ul style="margin:0 0 12px;padding-left:20px;">${lines.map((l) => `<li>${esc(l.replace(/^\s*[-•*]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p style="margin:0 0 12px;">${lines.map(esc).join('<br>')}</p>`;
  }).join('');
}

/** The whole email as HTML: the body, then the signature. */
export function emailHtml(body: string, s: SignatureSettings, who: Signer | string | null | undefined, logoSrc: string | null = null): string {
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.45;color:${INK};">${bodyHtml(body)}${signatureHtml(s, who, logoSrc)}</div>`;
}

/** How a text ends: the agent's first name and the company, short ("Jordan, Nova Realty Management"). */
export function textSignOff(who: Signer | string | null | undefined, company: string): string {
  const first = clean(signerOf(who).name).split(' ')[0];
  return [first, clean(company)].filter(Boolean).join(', ');
}

/** The body and its signature, once: a body that already ends with the signature isn't signed twice. */
export function signed(body: string, signature: string): string {
  const b = body.replace(/\s+$/, '');
  if (!signature.trim() || b.endsWith(signature.trim())) return b;
  return `${b}\n\n${signature}`;
}

/** A phone number as people write it: (860) 555-0100. Anything else is kept as typed. */
export function phoneWords(p: string | null | undefined): string | null {
  const d = String(p ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (!d) return null;
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p).trim();
}
