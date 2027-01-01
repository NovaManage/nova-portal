/**
 * The apartments the phone receptionist may offer to someone looking to rent, and how to apply (owner, Jan 1 2027:
 * "do absolutely everything possible"; about one call in five is from someone looking). Read from Leasing's own
 * units every 20 minutes with the accounts (lib/phone-directory) into phone_apartments: only apartments that are
 * vacant and offered, by building and bedrooms, with the facts Leasing confirmed for that building. Never a unit
 * number, how many there are, or why one is held back. What is said is decided in lib/phone-account-core.
 * Server only: `db` is the service-role client, which the route has guarded.
 */
import { hiddenProperties } from '@/lib/leasing-data';
import { excludedFrom } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { readAll } from '@/lib/supabase/read-all';
import { apartmentsToSend, type LeasingFacts, type Offered, type PlaceRef } from '@/lib/phone-apartments-core';

export type OfferedUnit = { street: string | null; city: string | null; place_id: string | null; bedrooms: number | null; rent_cents: number | null; bathrooms?: number | null; sqft?: number | null; heat?: boolean | null; lat?: number | null; lng?: number | null; group?: string | null };
export type Fact = { place_id: string | null; topic: string; answer: string | null };
/** What a renter asks about first, in the order it is told. */
const TOPICS = ['heat', 'hot_water', 'electricity', 'parking', 'laundry', 'elevator'];
const streetOf = (v: string | null) => String(v ?? '').split(/\b(?:unit|apt|apartment)\b/i)[0].trim();

const SIZES: [RegExp, number][] = [[/\bstudios?\b/i, 0], [/\b(?:one|1)[- ]?(?:bed|br\b)/i, 1], [/\b(?:two|2)[- ]?(?:bed|br\b)/i, 2], [/\b(?:three|3)[- ]?(?:bed|br\b)/i, 3], [/\b(?:four|4)[- ]?(?:bed|br\b)/i, 4]];
/** Leasing keeps facts by building, and some speak of one size ("included for two-bedrooms"): never said of another. Pure. */
export function factFits(fact: string, bedrooms: number): boolean { const named = SIZES.filter(([re]) => re.test(fact)).map(([, n]) => n); return !named.length || named.includes(bedrooms); }

/** "Cold flat" is the trade's word for heat and hot water not included, which is what a renter needs to hear. */
const COLD = /\bcold flat\b|\brented cold\b/i;
const plain = (facts: string[], heat: boolean | null | undefined): string[] => {
  const said = facts.flatMap((f) => f.split(/(?<=[a-z0-9])\.\s+/i)).map((f) => f.replace(/[.\s]*$/, '').trim()).filter(Boolean);
  if (said.some((f) => COLD.test(f))) return ['Heat and hot water are not included.', ...said.filter((f) => !COLD.test(f) && !/\b(heat|hot water)\b/i.test(f)).map((f) => `${f}.`)];
  const yes = (f: string) => /\bincluded\b/i.test(f) && !/\bnot\b/i.test(f) && /\b(heat|hot water)\b/i.test(f), got = said.filter(yes), warm = heat === true || got.some((f) => /\bheat\b/i.test(f)), hot = got.some((f) => /\bhot water\b/i.test(f));
  const rest = said.filter((f) => !yes(f)), same = (a: string) => a.toLowerCase().replace(/\b(is|are)\b/g, '').replace(/\s+/g, ' ');
  return [...(warm && hot ? ['Heat and hot water are included.'] : warm ? ['Heat is included.'] : hot ? ['Hot water is included.'] : []), ...rest.filter((f, i) => !rest.some((g, k) => k !== i && same(g).startsWith(same(f)) && (same(g) !== same(f) || k < i))).map((f) => `${f}.`)]; };
const cleanStreet = (v: string) => v.replace(/\bAve\b\.?/i, 'Avenue').replace(/\bHwy\b\.?/i, 'Highway').replace(/\bSt\b\.?$/i, 'Street');

/** One line for each building and size, with how many. Pure. */
export function offeredRows(units: OfferedUnit[], facts: Fact[]): Offered[] {
  const by = new Map<string, Offered>();
  for (const u of units) {
    const street = cleanStreet(streetOf(u.street)), size = Number(u.sqft) || null;
    if (!street || u.bedrooms === null || !u.rent_cents) continue;
    const key = `${street.toLowerCase()}|${u.city ?? ''}|${u.bedrooms}`, had = by.get(key);
    if (had) { had.count = (had.count ?? 1) + 1; had.rent_from = Math.min(had.rent_from, u.rent_cents); had.rent_to = Math.max(had.rent_to, u.rent_cents);
      if (size) { had.sqft_from = Math.min(had.sqft_from ?? size, size); had.sqft_to = Math.max(had.sqft_to ?? size, size); } continue; }
    const known = [...TOPICS, 'other'].map((t) => facts.find((f) => f.topic === t && f.place_id && f.place_id === u.place_id)?.answer?.trim()).filter((x): x is string => !!x && factFits(x, u.bedrooms!));
    by.set(key, { street, city: u.city, bedrooms: u.bedrooms, rent_from: u.rent_cents, rent_to: u.rent_cents, count: 1, baths: u.bathrooms ?? null, sqft_from: size, sqft_to: size, lat: u.lat ?? null, lng: u.lng ?? null, group: u.group ?? null, facts: plain(known, u.heat) });
  }
  return [...by.values()].sort((a, b) => a.bedrooms - b.bedrooms || a.rent_from - b.rent_from);
}

/** How to apply and to see one, as Leasing confirmed it for every building. Pure. */
export function leasingFactsOf(facts: Fact[]): LeasingFacts {
  const every = (t: string) => facts.find((f) => !f.place_id && f.topic === t)?.answer?.trim() ?? null;
  return { apply_url: /https:\/\/[^\s,;)]+/.exec(every('application') ?? '')?.[0].replace(/\.$/, '') ?? null, fee: every('application_fee'), showings: every('showings'), documents: every('documents'), move_in: every('move_in_costs'), appliances: every('appliances'), signing: every('lease_length') };
}

async function confirmed(db: any): Promise<Fact[]> {
  const r = await readAll(() => db.from('leasing_knowledge').select('place_id, topic, answer').eq('status', 'confirmed').order('id'));
  if (r.error) throw new Error(`Leasing’s building facts could not be read: ${r.error.message}`);
  return r.data as Fact[];
}
export const leasingFacts = async (db: any): Promise<LeasingFacts> => leasingFactsOf(await confirmed(db));

/** The lines to text or email for what somebody asked, from the copy the receptionist answers from. */
export async function openApartments(db: any, ask: Record<string, unknown>): Promise<string[]> {
  const { data, error } = await db.from('phone_apartments').select('apartments, facts').eq('id', true).maybeSingle();
  if (error) throw new Error(`The open apartments could not be read: ${error.message}`);
  return data ? apartmentsToSend(ask, data.apartments, data.facts) : [];
}

export async function refreshApartments(db: any, now: Date = new Date()): Promise<number> {
  const foundation = await loadPropertyFoundation(db);
  const [hidden, units, facts, where, set] = await Promise.all([hiddenProperties(db, undefined, foundation), readAll(() => db.from('leasing_units')
    .select('street, property_id, rm_unit_id, rm_location_id, place_id, bedrooms, bathrooms, sqft, heat_included, rent_cents, kind, place:leasing_places(city, lat, lng), facts:leasing_unit_facts(offer)').is('gone_at', null).eq('status', 'vacant').order('id')), confirmed(db),
    readAll(() => db.from('leasing_places').select('street, city, lat, lng, rm_location_id, property_id').not('lat', 'is', null).order('id')), db.from('phone_settings').select('communities').eq('id', true).maybeSingle()]);
  if (where.error) throw new Error(`The buildings could not be read: ${where.error.message}`);
  const groupOf = (loc: unknown): string | null => set.data?.communities?.[String(loc)] ?? null;
  if (units.error) throw new Error(`The open apartments could not be read: ${units.error.message}`);
  const open = (units.data as any[]).filter((u) => { const f = Array.isArray(u.facts) ? u.facts[0] : u.facts;
    return (!u.kind || u.kind === 'residential') && (!f || f.offer !== false) && !hidden.has(u.property_id) && !excludedFrom(foundation, 'leasing', u.property_id, u.rm_unit_id); });
  const list = offeredRows(open.map((u) => ({ street: u.street, city: u.place?.city ?? null, place_id: u.place_id, bedrooms: u.bedrooms === null ? null : Number(u.bedrooms), rent_cents: u.rent_cents === null ? null : Number(u.rent_cents),
    bathrooms: u.bathrooms == null ? null : Number(u.bathrooms), sqft: u.sqft == null ? null : Number(u.sqft), heat: u.heat_included, lat: u.place?.lat == null ? null : Number(u.place.lat), lng: u.place?.lng == null ? null : Number(u.place.lng), group: groupOf(u.rm_location_id) })), facts);
  // Where every building is, so a street with nothing open is still a place she can measure from. Not one Nova's own office or a hidden property.
  const near: PlaceRef[] = (where.data as any[]).filter((p) => p.property_id && !hidden.has(p.property_id) && /^\d/.test(String(p.street ?? ''))).map((p) => ({ street: String(p.street), city: p.city ?? null, lat: Number(p.lat), lng: Number(p.lng), group: groupOf(p.rm_location_id) }));
  const { error } = await db.from('phone_apartments').upsert({ id: true, apartments: list, facts: { ...leasingFactsOf(facts), places: near }, read_at: now.toISOString() });
  if (error) throw new Error(`The open apartments could not be kept: ${error.message}`);
  return list.length;
}
