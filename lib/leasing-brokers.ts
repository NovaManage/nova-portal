/**
 * Leasing: the units Nova shares with outside brokers (owner, Dec 29 2026: "a portal for outside Nova Management
 * company brokers to be able to see our available units that we allow them to try to lease out ... only if it is not
 * reserved ... the option to decide if we want them to be able to offer the same specials").
 *
 * Server only, with the service-role client: the page checks Units for brokers (View) first. An outside broker never
 * reads Leasing's tables themselves; what they see is decided here:
 *   - a unit shared with every broker, or with them by name (an active broker row tied to their sign-in);
 *   - vacant, offered, an apartment, not reserved, at a managed property Leasing doesn't leave out;
 *   - Nova's specials only where the unit allows brokers to offer them;
 *   - no team notes, no reason held back, no tenant or prospect names.
 * Nova's own people (no broker row) see every shared unit, with who it is shared with.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readAll } from '@/lib/supabase/read-all';
import { offersOn, offerWords } from '@/lib/leasing-closing-core';
import { loadLeasingSettings, loadOffers } from '@/lib/leasing-data';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { excludedFrom, withParts } from '@/lib/property-foundation';
import { dayWords } from '@/lib/dates';

export type BrokerUnit = {
  id: string; name: string; street: string | null; city: string | null; property_name: string; property_id: string;
  bedrooms: number | null; bathrooms: number | null; sqft: number | null; den: boolean; heat_included: boolean | null;
  rent_cents: number | null; floor: number | null; elevator: boolean | null; step_free: boolean | null;
  parking_included: boolean | null; parking_type: string | null;
  /** The specials the broker may offer, in words; none when Nova keeps them for its own team. */
  specials: string[];
  /** For Nova's own people: who it is shared with. */
  shared: string | null;
};

/** No property list goes to the page: a broker learns of the properties that have a unit shared with them, nothing more. */
export type BrokerPage = { broker: { name: string; firm: string | null } | null; inactive: boolean; units: BrokerUnit[] };

export async function loadBrokerUnits(db: SupabaseClient, userId: string, today: string): Promise<BrokerPage> {
  const { data: me } = await db.from('leasing_brokers').select('id, name, firm, active').eq('user_id', userId).maybeSingle();
  const foundation = await loadPropertyFoundation(db);
  // A broker turned off on Leasing setup sees nothing.
  if (me && !me.active) return { broker: { name: me.name, firm: me.firm }, inactive: true, units: [] };
  const [settings, offers, brokers] = await Promise.all([loadLeasingSettings(db as any), loadOffers(db as any, today),
    db.from('leasing_brokers').select('id, name, active')]);
  const names = new Map(((brokers.data ?? []) as any[]).map((b) => [b.id, b.name]));
  const hidden = withParts(foundation, settings.hidden_property_ids);
  const { data: rows, error } = await readAll<any>(() => db.from('leasing_units')
    .select('id, name, street, property_id, bedrooms, bathrooms, sqft, den, heat_included, rent_cents, status, kind, rm_unit_id, property:properties(name), place:leasing_places(city), '
      + 'facts:leasing_unit_facts!inner(offer, broker_share, broker_specials, floor, elevator, step_free, parking_included, parking_type), brokers:leasing_unit_brokers(broker_id)')
    .is('gone_at', null).eq('status', 'vacant').eq('kind', 'residential')
    .eq('facts.offer', true).in('facts.broker_share', ['all', 'some']).order('name').order('id'));
  if (error) throw new Error(error.message);
  const units: BrokerUnit[] = [];
  for (const r of rows) {
    const f = Array.isArray(r.facts) ? r.facts[0] : r.facts;
    if (!f || f.offer === false || f.broker_share === 'none') continue;
    const chosen = ((r.brokers ?? []) as any[]).map((b) => b.broker_id as string);
    if (me && f.broker_share === 'some' && !chosen.includes(me.id)) continue;
    if (hidden.has(r.property_id) || excludedFrom(foundation, 'leasing', r.property_id, r.rm_unit_id ?? null)) continue;
    units.push({
      id: r.id, name: r.name, street: r.street, city: r.place?.city ?? null, property_name: r.property?.name ?? 'A property', property_id: r.property_id,
      bedrooms: r.bedrooms == null ? null : Number(r.bedrooms), bathrooms: r.bathrooms == null ? null : Number(r.bathrooms), sqft: r.sqft == null ? null : Number(r.sqft),
      den: !!r.den, heat_included: r.heat_included, rent_cents: r.rent_cents == null ? null : Number(r.rent_cents),
      floor: f.floor ?? null, elevator: f.elevator ?? null, step_free: f.step_free ?? null, parking_included: f.parking_included ?? null, parking_type: f.parking_type ?? null,
      specials: f.broker_specials ? offersOn(offers, { id: r.id, property_id: r.property_id }, today).map((o) => offerWords(o, dayWords)) : [],
      shared: me ? null : f.broker_share === 'all' ? 'Every broker' : chosen.map((b) => names.get(b)).filter(Boolean).join(', ') || 'Chosen brokers',
    });
  }
  return { broker: me ? { name: me.name, firm: me.firm } : null, inactive: false, units };
}
