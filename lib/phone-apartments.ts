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
import type { LeasingFacts, Offered } from '@/lib/phone-account-core';

export type OfferedUnit = { street: string | null; city: string | null; place_id: string | null; bedrooms: number | null; rent_cents: number | null };
export type Fact = { place_id: string | null; topic: string; answer: string | null };
/** What a renter asks about first, in the order it is told. */
const TOPICS = ['heat', 'hot_water', 'electricity', 'parking', 'laundry', 'elevator'];
const streetOf = (v: string | null) => String(v ?? '').split(/\b(?:unit|apt|apartment)\b/i)[0].trim();

const SIZES: [RegExp, number][] = [[/\bstudios?\b/i, 0], [/\b(?:one|1)[- ]?(?:bed|br\b)/i, 1], [/\b(?:two|2)[- ]?(?:bed|br\b)/i, 2], [/\b(?:three|3)[- ]?(?:bed|br\b)/i, 3], [/\b(?:four|4)[- ]?(?:bed|br\b)/i, 4]];
/** Leasing keeps facts by building, and some speak of one size ("included for two-bedrooms"): never said of another. Pure. */
export function factFits(fact: string, bedrooms: number): boolean { const named = SIZES.filter(([re]) => re.test(fact)).map(([, n]) => n); return !named.length || named.includes(bedrooms); }

/** One line for each building and size. Pure. */
export function offeredRows(units: OfferedUnit[], facts: Fact[]): Offered[] {
  const by = new Map<string, Offered>();
  for (const u of units) {
    const street = streetOf(u.street);
    if (!street || u.bedrooms === null || !u.rent_cents) continue;
    const key = `${street.toLowerCase()}|${u.city ?? ''}|${u.bedrooms}`, had = by.get(key);
    if (had) { had.rent_from = Math.min(had.rent_from, u.rent_cents); had.rent_to = Math.max(had.rent_to, u.rent_cents); continue; }
    const known = TOPICS.map((t) => facts.find((f) => f.topic === t && f.place_id && f.place_id === u.place_id)?.answer?.trim()).filter((x): x is string => !!x && factFits(x, u.bedrooms!));
    by.set(key, { street, city: u.city, bedrooms: u.bedrooms, rent_from: u.rent_cents, rent_to: u.rent_cents, facts: [...new Set(known)] });
  }
  return [...by.values()].sort((a, b) => a.bedrooms - b.bedrooms || a.rent_from - b.rent_from);
}

/** How to apply and to see one, as Leasing confirmed it for every building. Pure. */
export function leasingFactsOf(facts: Fact[]): LeasingFacts {
  const every = (t: string) => facts.find((f) => !f.place_id && f.topic === t)?.answer?.trim() ?? null;
  return { apply_url: /https:\/\/[^\s,;)]+/.exec(every('application') ?? '')?.[0].replace(/\.$/, '') ?? null, fee: every('application_fee'), showings: every('showings'), documents: every('documents'), move_in: every('move_in_costs') };
}

async function confirmed(db: any): Promise<Fact[]> {
  const r = await readAll(() => db.from('leasing_knowledge').select('place_id, topic, answer').eq('status', 'confirmed').order('id'));
  if (r.error) throw new Error(`Leasing’s building facts could not be read: ${r.error.message}`);
  return r.data as Fact[];
}
export const leasingFacts = async (db: any): Promise<LeasingFacts> => leasingFactsOf(await confirmed(db));

export async function refreshApartments(db: any, now: Date = new Date()): Promise<number> {
  const foundation = await loadPropertyFoundation(db);
  const [hidden, units, facts] = await Promise.all([hiddenProperties(db, undefined, foundation), readAll(() => db.from('leasing_units')
    .select('street, property_id, rm_unit_id, place_id, bedrooms, rent_cents, kind, place:leasing_places(city), facts:leasing_unit_facts(offer)').is('gone_at', null).eq('status', 'vacant').order('id')), confirmed(db)]);
  if (units.error) throw new Error(`The open apartments could not be read: ${units.error.message}`);
  const open = (units.data as any[]).filter((u) => { const f = Array.isArray(u.facts) ? u.facts[0] : u.facts;
    return (!u.kind || u.kind === 'residential') && (!f || f.offer !== false) && !hidden.has(u.property_id) && !excludedFrom(foundation, 'leasing', u.property_id, u.rm_unit_id); });
  const list = offeredRows(open.map((u) => ({ street: u.street, city: u.place?.city ?? null, place_id: u.place_id, bedrooms: u.bedrooms === null ? null : Number(u.bedrooms), rent_cents: u.rent_cents === null ? null : Number(u.rent_cents) })), facts);
  const { error } = await db.from('phone_apartments').upsert({ id: true, apartments: list, facts: leasingFactsOf(facts), read_at: now.toISOString() });
  if (error) throw new Error(`The open apartments could not be kept: ${error.message}`);
  return list.length;
}
