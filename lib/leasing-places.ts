/**
 * Leasing: the places of the units read (owner, Dec 10 2026), saved by the units read and located by the
 * US Census geocoder. Server only; runs with the service-role client inside the units read
 * (lib/leasing-units.ts), whose caller has checked CRON_SECRET or leasing.read_units.
 *
 * Rent Manager is only read (each property's address list). The geocoder is sent a building's address and
 * nothing else: no person, no unit, no rent. A place the team placed by hand is never located again.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildingStreet, censusUrl, locateDue, oneLine, placeKey, propertyAddress, readCensus } from '@/lib/leasing-places-core';

type UnitForPlace = { rm_property_id: number; street: string | null; city?: string | null; state?: string | null; zip?: string | null; property_id: string };
type PlaceRow = { place_key: string; rm_location_id: number; rm_property_id: number; property_id: string; is_property: boolean;
  street: string; city: string | null; state: string | null; zip: string | null; seen_at: string };

/**
 * One location's places: each property's own address (read from Rent Manager) and each building its units
 * are at. Saved (their position and neighbourhood are kept), and each unit is given its place's id: its
 * building's, else its property's. Returns the units with `place_id` set.
 */
export async function savePlaces<T extends UnitForPlace>(db: SupabaseClient, rm: any, loc: number, propertyIds: number[],
  portalByRm: Map<number, string>, units: T[], seenAt: string, problems: string[]): Promise<(T & { place_id: string | null })[]> {
  const rows = new Map<string, PlaceRow>();
  const ofProperty = new Map<number, string>();
  try {
    const props = await rm.getAll('Properties', loc, { fields: 'PropertyID,Addresses', embeds: 'Addresses', filters: `PropertyID,in,(${propertyIds.join(',')})` });
    for (const p of props) {
      const a = propertyAddress(p.Addresses);
      const pid = portalByRm.get(Number(p.PropertyID));
      if (!a || !pid) continue;
      const key = placeKey(loc, a.street, a.city, a.zip);
      rows.set(key, { place_key: key, rm_location_id: loc, rm_property_id: Number(p.PropertyID), property_id: pid, is_property: true, ...a, seen_at: seenAt });
      ofProperty.set(Number(p.PropertyID), key);
    }
  } catch (e: any) {
    problems.push(`Location ${loc}: property addresses could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
  }
  const keyOf = new Map<T, string>();
  for (const u of units) {
    const street = buildingStreet(u.street);
    if (!street) continue;
    const key = placeKey(loc, street, u.city, u.zip);
    keyOf.set(u, key);
    if (!rows.has(key)) {
      rows.set(key, { place_key: key, rm_location_id: loc, rm_property_id: u.rm_property_id, property_id: u.property_id, is_property: false,
        street, city: u.city ?? null, state: u.state ?? null, zip: u.zip ?? null, seen_at: seenAt });
    }
  }
  const ids = new Map<string, string>();
  const list = [...rows.values()];
  for (let i = 0; i < list.length; i += 500) {
    // Only Rent Manager's columns are sent: a place's position and neighbourhood stay as they were.
    const { data, error } = await db.from('leasing_places').upsert(list.slice(i, i + 500), { onConflict: 'place_key' }).select('id, place_key');
    if (error) { problems.push(`Location ${loc}: places could not be saved (${error.message.slice(0, 120)}).`); break; }
    for (const r of data ?? []) ids.set(r.place_key, r.id);
  }
  return units.map((u) => {
    const key = keyOf.get(u) ?? ofProperty.get(u.rm_property_id);
    return { ...u, place_id: (key && ids.get(key)) || null };
  });
}

/**
 * Places with no position asked of the Census geocoder, one at a time, until `max` or `until`. A place it
 * can't find is tried again on a later read, three times in all; then the team places it by hand on Units.
 */
export async function locatePlaces(db: SupabaseClient, o: { max?: number; until?: number; fetcher?: typeof fetch } = {}): Promise<{ located: number; missed: number; error?: string }> {
  const f = o.fetcher ?? fetch;
  const { data, error } = await db.from('leasing_places').select('id, street, city, state, zip, lat, located_by, locate_tries')
    .is('lat', null).lt('locate_tries', 3).order('locate_tries').limit(o.max ?? 25);
  if (error) return { located: 0, missed: 0, error: error.message };
  let located = 0, missed = 0;
  for (const p of (data ?? []).filter(locateDue)) {
    if (o.until && Date.now() > o.until) break;
    const now = new Date().toISOString();
    let found: ReturnType<typeof readCensus> = null;
    let why: string | null = null;
    try {
      const r = await f(censusUrl(oneLine(p)), { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } });
      if (!r.ok) why = `The geocoder answered ${r.status}.`;
      else { found = readCensus(await r.json()); if (!found) why = 'The geocoder found no match for this address.'; }
    } catch (e: any) {
      why = `The geocoder couldn’t be reached (${String(e?.message ?? e).slice(0, 120)}).`;
    }
    if (found) {
      located++;
      await db.from('leasing_places').update({ lat: found.lat, lng: found.lng, located_by: 'census', located_at: now, locate_error: null,
        locate_tries: (p.locate_tries ?? 0) + 1 }).eq('id', p.id).is('lat', null);
    } else {
      missed++;
      await db.from('leasing_places').update({ locate_error: why, locate_tries: (p.locate_tries ?? 0) + 1 }).eq('id', p.id).is('lat', null);
    }
  }
  return { located, missed };
}
