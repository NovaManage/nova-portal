/**
 * Repairs the receptionist takes by phone: which apartment a caller means, and the words on the
 * work order (owner, Dec 31 2026). Pure, tested in scripts/test-phone-repairs.mts.
 *
 * An order made on the wrong apartment emails the wrong resident and sends a technician to the wrong door, so
 * nothing here is a best guess: the building number, the street, the city when one was given and the apartment
 * must all fit, and fit exactly one unit. Anything else goes to a person, with why.
 */

export type RepairRequest = {
  id: number; caller_name: string | null; callback_number: string | null; street_address: string; city: string | null;
  unit: string | null; problem: string; location_in_unit: string | null; permission_to_enter: string | null; created_at: string;
};
/** A Rent Manager unit as the portal keeps it (leasing_units), with its property's name. */
export type KnownUnit = { name: string; street: string | null; city: string | null; property_id: string | null; property_name: string | null; rm_location_id?: number | null; rm_unit_id?: number | null; rm_property_id?: number | null };

const SUFFIX = new Set(['street', 'st', 'str', 'avenue', 'ave', 'av', 'road', 'rd', 'place', 'pl', 'highway', 'hwy', 'boulevard', 'blvd', 'drive', 'dr', 'lane', 'ln', 'court', 'ct']);
const WAY: Record<string, string> = { n: 'north', s: 'south', e: 'east', w: 'west' };
const words = (v: string | null | undefined) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

/** "36 Forest Street Unit 4" → building 36, street "forest". A range or no number has no building. */
export function addressOf(street: string | null | undefined): { building: string; street: string[] } | null {
  const text = String(street ?? '').split(/\b(?:unit|apt|apartment|suite)\b|#|,|\n/i)[0].trim();
  if (/^\d+\s*(?:-|–|&|to\b|and\b)\s*\d+/i.test(text)) return null;      // "97-99 Sample Street" names two buildings
  const w = words(text);
  if (!w.length || !/^\d+$/.test(w[0])) return null;
  const name = w.slice(1).map((x) => WAY[x] ?? x);
  while (name.length > 1 && SUFFIX.has(name[name.length - 1])) name.pop();
  return name.length ? { building: String(Number(w[0])), street: name } : null;
}

const FLOOR: Record<string, string> = { first: '1', second: '2', third: '3', fourth: '4', ground: '1', '1st': '1', '2nd': '2', '3rd': '3', '4th': '4' };
/**
 * An apartment's name with only its spelling set aside: case, spaces, "Apt", leading zeros, "2nd Fl" for
 * "second floor", "North" for "N". Letters and numbers are never swapped or dropped: "6B" is not "B6".
 */
export function unitKey(v: string | null | undefined): string {
  let w = words(v).filter((x) => !['unit', 'apt', 'apartment', 'suite', 'number', 'no'].includes(x));
  if (w.some((x) => /^(fl|flr|floor)$/.test(x))) {
    const rest = w.filter((x) => !/^(fl|flr|floor)$/.test(x)).map((x) => FLOOR[x] ?? x);
    if (rest.length === 1 && /^\d+$/.test(rest[0])) return `floor${Number(rest[0])}`;
    w = [...rest, 'floor'];
  }
  return w.map((x) => ({ north: 'n', south: 's', east: 'e', west: 'w' } as Record<string, string>)[x] ?? x).join('')
    .replace(/\d+/g, (d) => String(Number(d)));
}

/** The unit's own part of Rent Manager's name: "36-4" → "4", "11V-201" → "201". */
const shortName = (name: string) => { const i = name.indexOf('-'); return i < 0 ? '' : name.slice(i + 1); };

/**
 * Where a unit is. The building number is the one in the unit's own name ("41-2"), which AppWork uses too: Rent
 * Manager has a few units whose street carries the number next door (Dec 31 2026). Without a street of its own,
 * the street is its property's.
 */
function placeOf(u: KnownUnit) {
  const own = addressOf(u.street);
  const n = /^(\d+)[A-Za-z]?-/.exec(u.name)?.[1];
  if (own) return n ? { ...own, building: String(Number(n)) } : own;
  const street = words(u.property_name).filter((x) => !/^\d+$/.test(x)).map((x) => WAY[x] ?? x);
  while (street.length > 1 && SUFFIX.has(street[street.length - 1])) street.pop();
  return n && street.length ? { building: String(Number(n)), street } : null;
}
/** The same street: every word the same, but for one last word that is "street" misspelled in Rent Manager. */
const sameStreet = (ours: string[], said: string[]) =>
  said.every((x, i) => ours[i] === x) && (ours.length === said.length || (ours.length === said.length + 1 && /^st/.test(ours[ours.length - 1])));

/**
 * How a street sounds. The phone writes what it hears, and a street with an unusual spelling comes back as the
 * usual one ("Wyllys" as "Willis", owner's test call, Jan 1 2027). Only spellings that are said the same are
 * joined; two streets that sound different never are.
 */
const soundOf = (street: string[]) => street.map((w) => w
  .replace(/^wh/, 'w').replace(/^wr/, 'r').replace(/^kn/, 'n').replace(/ph/g, 'f').replace(/ck|q/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c(?!h)/g, 'k')
  .replace(/y/g, 'i').replace(/z/g, 's').replace(/(.)\1+/g, '$1').replace(/(?<=..)e$/, '').replace(/te$/, 't')).join(' ');

export type Match = { unit: KnownUnit; why?: undefined } | { unit: null; why: string };

/** The one unit a caller means, or why a person must look. */
export function matchUnit(r: Pick<RepairRequest, 'street_address' | 'city' | 'unit'>, units: KnownUnit[]): Match {
  const said = addressOf(r.street_address);
  if (!said) return { unit: null, why: `“${r.street_address}” is not one building number and a street.` };
  const there = units.map((u) => ({ u, p: placeOf(u) })).filter((x) => x.p?.building === said.building);
  let building = there.filter((x) => sameStreet(x.p!.street, said.street)).map((x) => x.u);
  if (!building.length) {
    // No street spelled that way at this number: one that sounds the same is meant, if it is the only one.
    const alike = there.filter((x) => soundOf(x.p!.street) === soundOf(said.street));
    if (new Set(alike.map((x) => `${x.p!.street.join(' ')}|${words(x.u.city).join(' ')}`)).size === 1) building = alike.map((x) => x.u);
  }
  if (!building.length) return { unit: null, why: `No Nova building is at “${r.street_address}”.` };
  const city = words(r.city).join(' ');
  if (city && building.some((u) => u.city && words(u.city).join(' ') !== city)) {
    return { unit: null, why: `The caller said ${r.city}, but ${r.street_address} is in ${building.find((u) => u.city)!.city}.` };
  }
  // "36-4" for apartment 4 at number 36: the building's own number in front is set aside.
  const typed = String(r.unit ?? '').trim().replace(new RegExp(`^${said.building}[A-Za-z]?\\s*-\\s*(?=\\S)`), '');
  const want = unitKey(typed);
  if (!want) return { unit: null, why: 'The caller gave no apartment.' };
  const hits = building.filter((u) => unitKey(shortName(u.name)) === want);
  if (hits.length === 1) return { unit: hits[0] };
  return { unit: null, why: hits.length ? `More than one unit at ${r.street_address} is called “${r.unit}”.` : `${r.street_address} has no apartment “${r.unit}”.` };
}

/** AppWork's unit for a Rent Manager unit: the same name exactly, and only one of it. */
export function appworkUnit<U extends { number: string }>(units: U[], rmName: string): U | null {
  const hits = units.filter((u) => u.number.trim().toLowerCase() === rmName.trim().toLowerCase());
  return hits.length === 1 ? hits[0] : null;
}

/** Written on each order, so an order AppWork made without answering is found again and never made twice. */
export const orderMark = (id: number) => `Phone request ${id}.`;
export const hasMark = (description: unknown, id: number) => String(description ?? '').includes(orderMark(id));

/** Staff trying her out give their name as "Test …" (owner, Jan 1 2027): what they ask for is saved and never acted on. Only the name decides, so "the smoke detector test fails" stays a real repair. */
export const isTestName = (name: string | null | undefined) => /^\s*(this is a )?test(ing|er)?\b/i.test(String(name ?? ''));

/** Only a clear yes lets a technician in. */
export const mayEnter = (v: string | null | undefined) => /^(yes|y|true)\b/i.test(String(v ?? '').trim());
export const phoneWords = (v: string | null | undefined) => {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : '';
};

/** `english`: the problem in English, when it was told in another language. AppWork picks the kind of repair from the words, and filed a refrigerator told in Spanish under air conditioning (Jan 1 2027). */
export function orderText(r: RepairRequest, english?: string | null): string {
  const who = [r.caller_name, phoneWords(r.callback_number)].filter(Boolean).join(', ');
  return [
    english?.trim() || r.problem.trim(),
    english?.trim() ? `In the caller's words: ${r.problem.trim()}` : '',
    r.location_in_unit ? `Where: ${r.location_in_unit}` : '',
    `Permission to enter: ${mayEnter(r.permission_to_enter) ? 'yes' : r.permission_to_enter || 'not given'}`,
    who ? `Called in by ${who}` : '',
    `Taken by the phone receptionist. ${orderMark(r.id)}`,
  ].filter(Boolean).join('\n');
}

const COMMON = new Set(['the', 'and', 'for', 'not', 'with', 'that', 'this', 'has', 'have', 'been', 'was', 'are', 'its', 'broken', 'working', 'work', 'tenant', 'caller', 'says', 'unit', 'apartment', 'please', 'needs', 'need', 'where', 'yes', 'enter', 'permission', 'called', 'phone', 'request', 'taken', 'after', 'hours', 'receptionist']);
const topic = (v: string) => new Set(words(v).filter((x) => x.length > 2 && !/^\d+$/.test(x) && !COMMON.has(x)));
/** Is this open order already for the same repair? Most of the caller's own words must be in it. */
export function sameRepair(problem: string, description: string): boolean {
  const a = topic(problem), b = topic(description);
  if (!a.size) return false;
  const shared = [...a].filter((x) => b.has(x)).length;
  return shared >= 2 && shared / Math.min(a.size, b.size) >= 0.6;
}

/** "New voicemail from … in mailbox 302." */
export const voicemailBox = (subject: string) => /new voicemail from .*\bin mailbox\s+(\w+)/i.exec(subject.replace(/\s+/g, ' '))?.[1] ?? null;
export const voicemailCaller = (subject: string) => {
  const m = /new voicemail from\s+(.*?)\s+in mailbox/i.exec(subject.replace(/\s+/g, ' '))?.[1] ?? '';
  const phone = phoneWords(m.match(/\+?1?\d{10}(?!\d)/)?.[0]);
  const name = m.replace(/\+?1?\d{10}(?!\d)/, '').replace(/["<>()]/g, '').trim();
  return { name, phone };
};

/** Telebroad's own transcript from its email's table, or that there is none. */
export function voicemailTranscript(m: { html: string | null; text: string | null }): string {
  const plain = m.html
    ? m.html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<\/(td|th|tr|p|div)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&#0?39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    : String(m.text ?? '').replace(/\|/g, '\n');
  const lines = plain.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const i = lines.findIndex((x) => /^transcript\b/i.test(x));
  const said = i < 0 ? '' : lines[i].replace(/^transcript(ion)?\s*:?\s*/i, '') || lines[i + 1] || '';
  return !said || /^(n\/?a|none|-)$/i.test(said) ? 'No transcript. Listen to the recording.' : said.slice(0, 2000);
}

/**
 * Where a call is the receptionist's own: her line, the closed-hours menu, the extensions in front of her, the
 * plugin Telebroad shows for the flow since the main numbers go straight to it (Jan 1 2027), and those numbers.
 */
const HER_LINES = new Set(['0618892', '0618876', '69402', '726', '600', '601', '602', '8602568000', '8602001676', '8607247028', '8609205150']);
/**
 * Whether a person picked up. Telebroad's numeric status is how many answered, and she counts as one, so on her
 * lines it takes two. A call transferred on to someone's voicemail comes back as 1, which is right: nobody helped them.
 * It decides whether the next call is a repeat caller's, so a call only she took must never look answered.
 */
export function personAnswered(kind: 'incoming' | 'outgoing', b: { statusText?: unknown; status?: unknown; calledNumber?: unknown }): boolean {
  if (!/^answered/i.test(String(b.statusText ?? ''))) return false;
  const to = String(b.calledNumber ?? '').replace(/\D/g, '');
  if (kind === 'outgoing' || !HER_LINES.has(to.length === 11 ? to.replace(/^1/, '') : to)) return true;
  return Number(b.status) >= 2;
}
