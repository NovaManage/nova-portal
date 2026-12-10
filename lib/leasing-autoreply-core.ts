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
import { freeSlots, nyDay, type Hours, type Slot } from '@/lib/leasing-contacts-core';

/* ------------------------------------------------------------------ is a lead due a reply */

export const AUTOREPLY_SOURCES = [
  { key: 'zillow', label: 'Zillow' },
  { key: 'website', label: 'Website form' },
  { key: 'email', label: 'Email' },
  { key: 'other_site', label: 'Another site' },
] as const;
export type AutoSource = (typeof AUTOREPLY_SOURCES)[number]['key'];

/** A lead is answered automatically only this long after it came in: an older one is a person's to answer. */
export const AUTOREPLY_WINDOW_HOURS = 24;

export type DueLead = { source: string; stage: string; email: string | null; received_at: string; first_contact_at: string | null };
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
  if (!l.email) return { due: false, why: 'The lead has no email address.' };
  const at = Date.parse(l.received_at);
  if (s.autoreply_since && at < Date.parse(s.autoreply_since)) return { due: false, why: 'The lead came in before automatic replies were turned on.' };
  if (+now - at > AUTOREPLY_WINDOW_HOURS * 3_600_000) return { due: false, why: `The lead came in more than ${AUTOREPLY_WINDOW_HOURS} hours ago.` };
  return { due: true };
}

/* ------------------------------------------------------------------ what they asked about */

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

/* ------------------------------------------------------------------ the units */

export type Place = { id: string; street: string; city: string | null; state: string | null; zip: string | null; lat: number | null; lng: number | null; neighbourhood: string | null };
export type Unit = {
  id: string; name: string; property_id: string; place_id: string | null; kind: string; bedrooms: number | null; bathrooms: number | null;
  den: boolean | null; rent_cents: number | null; status: string; move_out_date: string | null; offer: boolean; first_month_cents?: number | null;
};
/** A unit as the reply may name it: only what a renter may be told. */
export type UnitFact = {
  id: string; name: string; bedrooms: number | null; bathrooms: number | null; rent_cents: number | null; first_month_cents: number | null;
  street: string | null; city: string | null; neighbourhood: string | null; available: string; miles: number | null; where: Tier | 'asked';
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
export function alternatives(o: { asked: { unit: Unit | null; place: Place | null; property_id: string | null; bedrooms: number | null };
  units: Unit[]; places: Place[]; today: string; max?: number }): UnitFact[] {
  const max = o.max ?? 3;
  const byId = new Map(o.places.map((p) => [p.id, p]));
  const origin = o.asked.place ?? (o.asked.unit?.place_id ? byId.get(o.asked.unit.place_id) ?? null : null)
    ?? (o.asked.property_id ? o.units.filter((u) => u.property_id === o.asked.property_id).map((u) => (u.place_id ? byId.get(u.place_id) : null)).find(Boolean) ?? null : null);
  const beds = o.asked.bedrooms ?? o.asked.unit?.bedrooms ?? null;
  const cap = o.asked.unit?.rent_cents ? Math.round(o.asked.unit.rent_cents * (1 + PRICE_ROOM)) : null;
  const open = o.units.filter((u) => isOpen(u) && u.id !== o.asked.unit?.id && (cap === null || u.rent_cents === null || u.rent_cents <= cap));
  const withBeds = (d: number) => open.filter((u) => beds === null || (u.bedrooms !== null && Math.abs(u.bedrooms - beds) === d));
  const pool = beds === null ? open : withBeds(0).length ? withBeds(0) : withBeds(1);

  const scored = pool.map((u) => {
    const p = u.place_id ? byId.get(u.place_id) ?? null : null;
    const miles = origin?.lat != null && p?.lat != null ? milesBetween({ lat: origin.lat!, lng: origin.lng! }, { lat: p.lat!, lng: p.lng! }) : null;
    const sameCity = Boolean(origin?.city && p?.city && origin.city.toLowerCase() === p.city.toLowerCase());
    const tier: Tier = origin && p && p.id === origin.id ? 'same building'
      : miles !== null && miles <= NEARBY_MILES ? 'nearby' : !origin || sameCity ? 'same city' : 'another city';
    return { u, p, miles, tier };
  });
  const order: Tier[] = ['same building', 'nearby', 'same city', 'another city'];
  const ref = o.asked.unit?.rent_cents ?? null;
  scored.sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier)
    || (a.miles ?? 1e9) - (b.miles ?? 1e9)
    || (ref === null ? 0 : Math.abs((a.u.rent_cents ?? ref) - ref) - Math.abs((b.u.rent_cents ?? ref) - ref))
    || (a.u.rent_cents ?? 0) - (b.u.rent_cents ?? 0) || a.u.name.localeCompare(b.u.name));
  // The nearest ring that has any, and the next one only to fill up to `max`: never another city when the
  // same city has enough.
  const out = scored.slice(0, max);
  return out.map(({ u, p, miles, tier }) => unitFact(u, p, o.today, tier, miles));
}

export function unitFact(u: Unit, p: Place | null, todayIso: string, where: UnitFact['where'], miles: number | null = null): UnitFact {
  return { id: u.id, name: u.name, bedrooms: u.bedrooms, bathrooms: u.bathrooms, rent_cents: u.rent_cents, first_month_cents: u.first_month_cents ?? null,
    street: p?.street ?? null, city: p?.city ?? null, neighbourhood: p?.neighbourhood ?? null, available: availableWords(u, todayIso),
    miles: miles === null ? null : Math.round(miles * 10) / 10, where };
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
  asked: { unit: UnitFact | null; status: string; street: string | null; city: string | null; bedrooms: number | null };
  alternatives: UnitFact[];
  slots: { start: string; words: string }[];
  /** Amounts the reply may write, in cents: rents and first-month offers above, and any setup lists (fees). */
  amounts: number[];
};

/**
 * Checks a draft against what it was made from, before anyone can send it: every dollar amount is a rent or
 * offer in the facts, it says nothing the Fair Housing rules forbid, it is not empty or too long, and it has no
 * place-holder left unfilled. Each problem is a reason to hold it for a person.
 */
export function checkDraft(d: { subject: string; body: string }, f: ReplyFacts): string[] {
  const flags: string[] = [];
  const text = `${d.subject}\n${d.body}`;
  if (!d.subject.trim() || !d.body.trim()) flags.push('The draft is empty.');
  if (d.body.length > 4000) flags.push('The draft is longer than a first answer should be.');
  if (/[{[]\s*[a-z_ ]+\s*[}\]]/i.test(text)) flags.push('A place-holder was left in the draft.');
  const allowed = new Set(f.amounts);
  const stray = amountsIn(text).filter((a) => !allowed.has(a));
  if (stray.length) flags.push(`It names an amount that isn’t a rent or offer in the portal (${stray.map((c) => `$${(c / 100).toLocaleString('en-US')}`).join(', ')}).`);
  flags.push(...fairHousingFlags(text));
  return flags;
}

/** Amounts in the facts, in cents: each unit's rent and first-month offer. */
export function factAmounts(units: (UnitFact | null)[]): number[] {
  const out = new Set<number>();
  for (const u of units) {
    if (!u) continue;
    if (u.rent_cents) out.add(u.rent_cents);
    if (u.first_month_cents !== null && u.first_month_cents !== undefined) out.add(u.first_month_cents);
  }
  return [...out];
}

/* ------------------------------------------------------------------ the signature */

export type SignatureSettings = { signature_closing: string; signature_company: string; signature_phone: string | null; signature_website: string | null; signature_email: string | null; mailbox: string | null };

/**
 * The email signature (owner, Dec 10 2026: "the agent's name (from the portal's data, never hard-coded),
 * Nova Realty Management, phone, website and the leasing email"): the sign-off, the agent's name (else "The
 * leasing team"), the company, the phone and website on one line, and the leasing email. A part left empty
 * in setup is left out.
 */
export function signatureText(s: SignatureSettings, agentName: string | null | undefined): string {
  const name = String(agentName ?? '').replace(/\s+/g, ' ').trim() || 'The leasing team';
  const contact = [s.signature_phone, s.signature_website].map((x) => String(x ?? '').trim()).filter(Boolean).join(' | ');
  const email = String(s.signature_email ?? s.mailbox ?? '').trim();
  return [String(s.signature_closing ?? '').trim(), name, String(s.signature_company ?? '').trim(), contact, email].filter(Boolean).join('\n');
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
