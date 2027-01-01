/**
 * Looking for an apartment on the phone (owner's test call, Jan 1 2027). The first search knew only bedrooms, a town and
 * a top rent. Asked for Wethersfield Avenue and Alden Street she said there was nothing, while both had two-bedrooms:
 * the question never carried the street, and the answer stopped at six lines. Now the search takes what a person says
 * (streets, a part of town, a landmark, "Nova South"), puts a real distance on every building, and always hands over
 * everything that is open, so "I can't confirm" is never the answer. Pure: nothing is read here.
 * Used by supabase/functions/phone-caller; tested by test:phone-account.
 */
import { dollars as exact } from '@/lib/phone-account-core';

/** Rents are said without cents. */
const dollars = (cents: number) => exact(cents).replace(/\.00$/, '');

export type Offered = { street: string; city: string | null; bedrooms: number; rent_from: number; rent_to: number; facts: string[];
  /** How many are open at this building and size. */
  count?: number; baths?: number | null; sqft_from?: number | null; sqft_to?: number | null; lat?: number | null; lng?: number | null;
  /** Nova's own name for the group of buildings, as staff and the tenant app say it ("Nova South"). */
  group?: string | null };
/** Every building, with or without something open, so a street nobody has an opening on can still be placed. */
export type PlaceRef = { street: string; city: string | null; lat: number; lng: number; group: string | null };
export type LeasingFacts = { apply_url: string | null; fee: string | null; showings: string | null; documents: string | null; move_in: string | null;
  appliances?: string | null; signing?: string | null; places?: PlaceRef[] };
type Spot = { lat: number; lng: number };

const SUFFIX = new Set(['street', 'st', 'avenue', 'ave', 'road', 'rd', 'place', 'pl', 'highway', 'hwy', 'boulevard', 'blvd', 'drive', 'dr', 'stree', 'stdeet']);
const words = (v: unknown) => String(v ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/** "858-860 & 866 Park Avenue" → "park": the name people say. */
export const streetName = (street: string) => words(street).filter((w) => !/\d/.test(w) && !SUFFIX.has(w)).join(' ');
/** Names the phone hears wrong in ways spelling can't bridge. */
const HEARD: Record<string, string> = { sayless: 'fales', sayles: 'fales', sales: 'fales', fails: 'fales', failes: 'fales', willow: 'wheeler', willy: 'wyllys', schultz: 'shultas', gillet: 'gillett', whetmore: 'whitmore', weathersfield: 'wethersfield', withersfield: 'wethersfield' };
const sound = (w: string) => w.replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/[cqk]+/g, 'k').replace(/z/g, 's').replace(/(.)\1+/g, '$1').replace(/^[aeiouy]/, 'A').replace(/[aeiouyh]/g, '').replace(/(.)\1+/g, '$1');
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length];
}
const sameWord = (said: string, real: string) => { const s = HEARD[said] ?? said; return s === real || (s.length >= 4 && real.length >= 4 && apart(s, real) <= 2 && sound(s) === sound(real)); };

/** Parts of town and landmarks callers name, with about where they are. Distances are said as "about". */
const AREAS: Array<[string[], Spot, string]> = [
  [['downtown hartford', 'hartford downtown', 'downtown'], { lat: 41.7660, lng: -72.6735 }, 'Hartford'], [['asylum hill'], { lat: 41.7705, lng: -72.6955 }, 'Hartford'], [['west end'], { lat: 41.7665, lng: -72.7095 }, 'Hartford'],
  [['south end'], { lat: 41.7420, lng: -72.6780 }, 'Hartford'], [['barry square'], { lat: 41.7470, lng: -72.6800 }, 'Hartford'], [['frog hollow'], { lat: 41.7560, lng: -72.6880 }, 'Hartford'], [['south green'], { lat: 41.7550, lng: -72.6740 }, 'Hartford'],
  [['north end'], { lat: 41.7860, lng: -72.6800 }, 'Hartford'], [['hartford hospital'], { lat: 41.7545, lng: -72.6785 }, 'Hartford'], [['saint francis', 'st francis'], { lat: 41.7745, lng: -72.6985 }, 'Hartford'], [['trinity college'], { lat: 41.7480, lng: -72.6900 }, 'Hartford'],
  [['bushnell park', 'bushnell'], { lat: 41.7645, lng: -72.6800 }, 'Hartford'], [['union station'], { lat: 41.7690, lng: -72.6815 }, 'Hartford'], [['west hartford'], { lat: 41.7620, lng: -72.7420 }, 'Hartford'], [['downtown new britain'], { lat: 41.6670, lng: -72.7800 }, 'New Britain'], [['central connecticut', 'ccsu'], { lat: 41.6920, lng: -72.7640 }, 'New Britain'],
  [['downtown bridgeport'], { lat: 41.1790, lng: -73.1890 }, 'Bridgeport'], [['downtown waterbury'], { lat: 41.5560, lng: -73.0410 }, 'Waterbury'],
];

const miles = (a: Spot, b: Spot) => { const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 3958.8; };
const far = (m: number) => (m < 0.12 ? 'right around the corner' : m < 0.35 ? 'about a quarter mile away' : m < 0.7 ? 'about half a mile away' : m < 1.25 ? 'about a mile away' : m < 1.75 ? 'about a mile and a half away' : `about ${Math.round(m)} miles away`);

const beds = (n: number) => (n === 0 ? 'studio' : n === 1 ? 'one-bedroom' : n === 2 ? 'two-bedroom' : n === 3 ? 'three-bedroom' : `${n}-bedroom`);
const ASK = { studio: 0, efficiency: 0, one: 1, two: 2, three: 3, four: 4, five: 5 } as Record<string, number>;
const centre = (xs: Spot[]): Spot => ({ lat: xs.reduce((s, x) => s + x.lat, 0) / xs.length, lng: xs.reduce((s, x) => s + x.lng, 0) / xs.length });

/** What the caller named: streets we have, a group of buildings, a part of town, and towns. Longest names first, so "West Main" is not "Main". Pure. */
export function placesSaid(said: unknown, places: Array<{ street: string; city: string | null; group?: string | null }>): { streets: string[]; group: string | null; area: { name: string; at: Spot; city: string } | null; towns: string[]; left: string[] } {
  let w = words(said);
  const take = (phrase: string[], same: (a: string, b: string) => boolean, need?: (at: number, n: number) => boolean): boolean => {
    for (let i = 0; i + phrase.length <= w.length; i++) if (phrase.every((p, k) => same(w[i + k], p)) && (!need || need(i, phrase.length))) { w = [...w.slice(0, i), '|', ...w.slice(i + phrase.length)]; return true; }
    return false;
  };
  const is = (a: string, b: string) => a === b;
  const groups = [...new Set(places.map((p) => p.group).filter((g): g is string => !!g))], group = groups.find((g) => take(words(g), is)) ?? null;
  const cities = [...new Set(places.map((p) => p.city).filter((c): c is string => !!c))];
  let area: { name: string; at: Spot; city: string } | null = null;
  for (const [names, at, city] of AREAS) for (const n of names) if (!area && take(words(n), is)) area = { name: n, at, city };
  // A street that is also a town (Wethersfield) is the street only with its number or "Avenue" beside it.
  const named = (i: number, n: number) => SUFFIX.has(w[i + n]) || /^\d+$/.test(w[i - 1] ?? '');
  /** Everyday words that are also a street: only with "Street" or a number beside them. */
  const COMMON = new Set(['park', 'main']);
  const streets: string[] = [];
  for (const s of [...new Set(places.map((p) => streetName(p.street)).filter(Boolean))].sort((a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length)) {
    const town = COMMON.has(s) || cities.some((c) => c.toLowerCase() === s);
    if (take(s.split(' '), sameWord, town ? named : undefined)) { streets.push(s); while (take(s.split(' '), is, town ? named : undefined)) { /* said twice */ } }
  }
  const towns = cities.filter((c) => take(words(c), (a, b) => sameWord(a, b)));
  // In a list of streets, "Wethersfield" is the avenue too.
  if (streets.length > 1) for (const c of towns) if (places.some((p) => streetName(p.street) === c.toLowerCase()) && !streets.includes(c.toLowerCase())) streets.push(c.toLowerCase());
  const skip = new Set(['near', 'the', 'in', 'on', 'at', 'area', 'of', 'around', 'by', 'close', 'to', 'and', 'or', 'any', 'anything', 'all', 'ct', 'connecticut', 'location', 'apartment', 'apartments', 'building', 'buildings', 'side', 'part', 'town', 'neighborhood', 'somewhere', 'want', 'something', 'a', 'my', 'from', 'city', 'portfolio', 'unit', 'units']);
  return { streets, group, area, towns, left: w.filter((x) => x !== '|' && !skip.has(x) && !SUFFIX.has(x) && !/^\d+$/.test(x)) };
}

/** How a street is said: the way most of its buildings are written, so one typing slip ("Wyllys Ave") doesn't rename it. */
function streetTitle(streets: string[]): string | undefined {
  const count = new Map<string, number>();
  for (const s of streets) { const t = s.replace(/^[\d\s&,-]+/, '').replace(/\bHwy\b/, 'Highway').replace(/\bAve\b/, 'Avenue'); count.set(t, (count.get(t) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Everything open that fits, what they named first, then by distance. The same answer for everyone who asks the same thing. Pure. */
export function apartmentsFor(ask: { near?: unknown; bedrooms?: unknown; town?: unknown; max_rent?: unknown }, list: Offered[], facts: LeasingFacts): Record<string, unknown> {
  const b = String(ask.bedrooms ?? '').toLowerCase(), digit = /\d/.exec(b)?.[0], word = Object.keys(ASK).find((k) => b.includes(k));
  const want = digit !== undefined ? Number(digit) : word !== undefined ? ASK[word] : null, max = Math.round(Number(String(ask.max_rent ?? '').replace(/[^\d.]/g, '')) * 100) || null;
  const places: Array<{ street: string; city: string | null; group?: string | null; lat?: number | null; lng?: number | null }> = [...(facts.places ?? []), ...list];
  // Whichever field she put it in, it is read the same way.
  const said = placesSaid(`${ask.near ?? ''} | ${ask.town ?? ''}`.replace('|', ' , '), places);
  const nameOf = (x: { street: string }) => streetName(x.street), size = want === null ? 'apartment' : beds(want);
  const at = (x: { lat?: number | null; lng?: number | null }): Spot | null => (x.lat != null && x.lng != null ? { lat: Number(x.lat), lng: Number(x.lng) } : null);
  // Vine Street is in two towns: a town said with it settles which.
  const inTown = (x: { city: string | null }) => !said.towns.length || (x.city !== null && said.towns.includes(x.city));
  const streetPlaces = (s: string) => { const all = places.filter((p) => nameOf(p) === s), here = all.filter(inTown); return here.length ? here : all; };
  // A town named with one street of several says nothing about the others: it only chooses where the street is in more than one.
  const cityOf = new Map(said.streets.map((s) => [s, new Set(streetPlaces(s).map((p) => p.city))])), onIt = (x: { street: string; city: string | null }, s: string) => nameOf(x) === s && !!cityOf.get(s)?.has(x.city), named = (x: { street: string; city: string | null }) => said.streets.some((s) => onIt(x, s));
  const targets = [...said.streets.map((s) => streetPlaces(s).map(at).filter((x): x is Spot => !!x)).filter((x) => x.length).map(centre), ...(said.area ? [said.area.at] : [])];
  const dist = (x: Offered) => { const p = at(x); return p && targets.length ? Math.min(...targets.map((t) => miles(t, p))) : null; };
  const line = (x: Offered) => { const d = dist(x), n = x.count ?? 1, on = named(x);
    return `${n > 1 ? `${n} ${beds(x.bedrooms)}s` : beds(x.bedrooms)} at ${x.street}${x.city ? `, ${x.city}` : ''}: ${x.rent_from === x.rent_to ? dollars(x.rent_from) : `${dollars(x.rent_from)} to ${dollars(x.rent_to)}`} a month${x.sqft_from ? `, ${x.sqft_from === x.sqft_to ? '' : 'from '}${x.sqft_from} square feet` : ''}${d !== null && !on ? `, ${far(d)}` : ''}${x.facts.length ? `. ${x.facts.join(' ')}` : ''}`; };
  const sum = (xs: Offered[]) => xs.reduce((s, x) => s + (x.count ?? 1), 0);
  const scope = list.filter((x) => (!said.group || x.group === said.group) && (said.streets.length || said.area ? true : inTown(x)));
  const fits = scope.filter((x) => want === null || x.bedrooms === want), ok = (x: Offered) => !max || x.rent_from <= max, near = (x: Offered) => max !== null && x.rent_from > max && x.rent_from <= max * 1.15;
  const byRent = (x: Offered, y: Offered) => x.rent_from - y.rent_from, byDist = (x: Offered, y: Offered) => (dist(x) ?? 999) - (dist(y) ?? 999) || byRent(x, y);
  const onStreet: Record<string, unknown> = {};
  for (const s of said.streets) {
    const here = scope.filter((x) => onIt(x, s)), right = here.filter((x) => want === null || x.bedrooms === want).sort(byRent), title = streetTitle(streetPlaces(s).map((p) => p.street)) ?? s;
    onStreet[title] = right.length ? right.map(line) : here.length ? [`No ${size} there right now, but there is: ${here.sort(byRent).map(line).join(' | ')}`] : ['Nothing open there right now.'];
  }
  const rest = fits.filter((x) => !named(x));
  const by = rest.filter(ok).sort(byDist), walk = by.filter((x) => (dist(x) ?? 99) <= 5), closest = targets.length ? (walk.length ? walk.slice(0, 6) : by.slice(0, 2)) : [], all = [...fits].sort(targets.length ? byDist : byRent);
  const within = fits.filter(ok), tens = (xs: Offered[]) => [Math.min(...xs.map((x) => x.rent_from)), Math.max(...xs.map((x) => x.rent_to))];
  const where = said.group ?? (said.towns.length && !said.streets.length ? said.towns.join(' and ') : null);
  return {
    found: fits.length > 0,
    how_many: fits.length ? `${sum(fits)} open ${want === null ? '' : `${size} `}apartment${sum(fits) === 1 ? '' : 's'} in ${where ?? 'all our towns'}, in ${new Set(fits.map((x) => x.street)).size} building${new Set(fits.map((x) => x.street)).size === 1 ? '' : 's'}, ${tens(fits)[0] === tens(fits)[1] ? `at ${dollars(tens(fits)[0])}` : `from ${dollars(tens(fits)[0])} to ${dollars(tens(fits)[1])}`} a month.${max ? ` ${sum(within) || 'None'} at or under ${dollars(max)}.` : ''}`
      : `No open ${want === null ? '' : `${size} `}apartment${where ? ` in ${where}` : ''} right now.`,
    ...(said.streets.length ? { on_what_they_named: onStreet } : {}),
    ...(closest.length ? { closest_to_there: closest.map(line) } : {}),
    ...(max ? { at_or_under_their_rent: within.sort(targets.length ? byDist : byRent).map(line), ...(fits.some(near) ? { a_little_more: fits.filter(near).sort(byRent).slice(0, 5).map(line) } : {}) } : {}),
    everything_open: (fits.length ? all : [...scope.length ? scope : list].sort(byRent)).map(line),
    ...(said.left.length && !said.streets.length && !said.area && !said.group && !said.towns.length ? { place_not_known: 'The place they named isn’t a street or area you can place. Ask what it’s close to: a street, a hospital, downtown.' } : {}),
    application_fee: facts.fee, showings: facts.showings, documents: facts.documents, money_to_move_in: facts.move_in, comes_with: facts.appliances ?? null, signing: facts.signing ?? null, can_text_application: !!facts.apply_url, can_send_these: 'By text to this phone, or by email to a tenant’s address on file: send_to_resident, what: apartments, with the same place, size and rent.', specials: 'None are noted. Leasing would know of any, and sets any different price.',
    tell: 'This is everything open, so you can answer any follow-up from it without looking again: another street, another price, how many, what’s closest. Start with what they named. If nothing is there, say so and go straight to the closest one or two with how far they are. Say two or three at a time, with street, rent and what’s included, and offer more. Where something isn’t stated, such as heat or parking, say Leasing can confirm it. Nothing is held for anyone. To see one: name, number, which one, and two days and times, sent to Leasing.',
  };
}

/** What goes in the text or email when they ask to have them in writing: what they named, then the closest, then by price. At most `max`. Pure. */
export function apartmentsToSend(ask: { near?: unknown; bedrooms?: unknown; town?: unknown; max_rent?: unknown }, list: Offered[], facts: LeasingFacts, max = 6): string[] {
  const r = apartmentsFor(ask, list, facts) as any;
  if (!r.found) return [];
  const named = (Object.values(r.on_what_they_named ?? {}) as string[][]).flat().filter((l) => !/^No(thing)?\b/.test(l));
  return [...new Set<string>([...named, ...(r.closest_to_there ?? []), ...(r.at_or_under_their_rent ?? []), ...(r.closest_to_there || r.at_or_under_their_rent ? [] : r.everything_open)])].slice(0, max);
}
