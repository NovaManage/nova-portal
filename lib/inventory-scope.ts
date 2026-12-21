/**
 * Inventory: the places left out (Setup › Places). A whole Rent Manager location, one property, or one unit
 * can be left out: the field isn't offered it, stock and appliances can't go there, and a location left out
 * isn't read from Rent Manager or asked about in Setup. What already happened there stays, and is billed.
 *
 * The check itself is pure (`leftOut`) so it is tested without a database; `loadExcluded` reads the list
 * with the caller's own session (every Inventory page may read it).
 */
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf } from '@/lib/property-foundation';


export type Excluded = { locations: Set<number>; properties: Set<string>; units: Set<string> };
export const NOTHING_EXCLUDED: Excluded = { locations: new Set(), properties: new Set(), units: new Set() };

/** A place: a unit (id, its property and location) or a property alone (a common area). */
export type Place = { unitId?: string | null; propertyId?: string | null; locationId?: number | null };

/** Whether a place is left out of Inventory: its location, its property or the unit itself. */
export function leftOut(x: Excluded, p: Place): boolean {
  if (p.locationId != null && x.locations.has(p.locationId)) return true;
  if (p.propertyId && x.properties.has(p.propertyId)) return true;
  return !!(p.unitId && x.units.has(p.unitId));
}

/** The rows of inventory_excluded as sets. A row with a unit leaves out that unit only, never its property. */
export function excludedFrom(rows: { location_id: number | null; property_id: string | null; unit_id: string | null }[]): Excluded {
  const x: Excluded = { locations: new Set(), properties: new Set(), units: new Set() };
  for (const r of rows ?? []) {
    if (r.location_id != null) x.locations.add(Number(r.location_id));
    else if (r.unit_id) x.units.add(r.unit_id);
    else if (r.property_id) x.properties.add(r.property_id);
  }
  return x;
}

export async function loadExcluded(sb: any): Promise<Excluded> {
  const { data, error } = await sb.from('inventory_excluded').select('location_id, property_id, unit_id');
  if (error) throw new Error(error.message);
  return excludedFrom(data ?? []);
}

/** A location's name as people know it: Rent Manager's display name, else its database name, else its number. */
export function locationName(l: { FriendlyName?: unknown; Name?: unknown }, id: number): string {
  const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return pick(l.FriendlyName) ?? pick(l.Name) ?? `Location ${id}`;
}

/** The field's answer when a place is left out (English and Spanish, as the phone pages are). */
export const LEFT_OUT = {
  en: 'That place isn’t in Inventory. Ask the office.',
  es: 'Ese lugar no está en el inventario. Pregunte a la oficina.',
};

/**
 * Whether a unit or a property is left out, read with the caller's session. A unit is looked up for its
 * property and location; a property alone for its location.
 */
export async function placeLeftOut(sb: any, p: { unitId?: string | null; propertyId?: string | null }): Promise<boolean> {
  // The list of places left out and the unit are read together: one wait, not two.
  const [x, unit] = await Promise.all([
    loadExcluded(sb),
    p.unitId ? sb.from('inventory_units').select('id, property_id, rm_location_id').eq('id', p.unitId).maybeSingle() : null,
  ]);
  if (!x.locations.size && !x.properties.size && !x.units.size) return false;
  if (p.unitId) {
    const u = unit?.data;
    return !!u && leftOut(x, { unitId: u.id, propertyId: u.property_id, locationId: u.rm_location_id });
  }
  if (p.propertyId) {
    // Its location from the one property foundation: its own, or its Rent Manager property's for a part.
    const n = nodeOf(await loadPropertyFoundation(sb), p.propertyId);
    return !!n && leftOut(x, { propertyId: n.id, locationId: n.locationId });
  }
  return false;
}
