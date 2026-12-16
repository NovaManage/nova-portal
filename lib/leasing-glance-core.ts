/**
 * Leasing: what we have, at a glance (owner, Dec 15 2026: "a snapshot of all the units that are available by unit type,
 * portfolio, City, property, kind of the same way the Google Sheet had it, that the user can come in and see in a second
 * what we have, where we have it and what it costs, to know right away what to offer to leads").
 *
 * The sheet ("Vacancy Master List", tab Available) has a column for each size (Studio, 1, 2, 3 and 4 bedrooms), and in
 * each the units under their portfolio and town, with the rent and who is pending on it. Here: the apartments the
 * team offers that are vacant, on notice or held for an applicant, one row per property under its portfolio and city,
 * a column for each size. Pure, so it is tested (scripts/test-leasing-units.mts).
 */

export type GlanceUnit = {
  id: string; name: string; property_id: string; property_name: string; city: string | null; kind: string;
  /** Its Rent Manager location's name (the property foundation's), for the location bands. */
  location?: string | null;
  bedrooms: number | null; rent_cents: number | null; status: string; move_out_date: string | null; offer: boolean;
};

/** A size column: studio, 1, 2, 3, then 4 and more together, and one for a size Rent Manager doesn't give. */
export type SizeKey = '0' | '1' | '2' | '3' | '4+' | '?';
export const SIZES: { key: SizeKey; label: string }[] = [
  { key: '0', label: 'Studio' }, { key: '1', label: '1 bedroom' }, { key: '2', label: '2 bedrooms' },
  { key: '3', label: '3 bedrooms' }, { key: '4+', label: '4+ bedrooms' }, { key: '?', label: 'Size not in Rent Manager' },
];
export const sizeOf = (beds: number | null): SizeKey => (beds === null ? '?' : beds >= 4 ? '4+' : (String(beds) as SizeKey));

/** On the snapshot: an apartment the team offers, vacant, on notice or held for an applicant. */
export const onGlance = (u: GlanceUnit) => u.kind === 'residential' && u.offer && ['vacant', 'notice', 'reserved'].includes(u.status);

export type GlanceSize = { key: SizeKey; label: string; count: number; ready: number; min: number | null; max: number | null };
/** A property's units of one size, in a town's cell. */
export type GlancePlace<U extends GlanceUnit> = { property_id: string; property_name: string; units: U[] };
/** A town's units of one size: how many are open (vacant or on notice), how many held, the open rents from and to. */
export type GlanceSum = { open: number; held: number; min: number | null; max: number | null };
/** A town in a Rent Manager location: in each size's cell, a summary, then its properties (by name) with their units. */
export type GlanceRow<U extends GlanceUnit> = { key: string; location: string; city: string; cells: Partial<Record<SizeKey, GlancePlace<U>[]>>;
  sums: Partial<Record<SizeKey, GlanceSum>>; count: number; open: number };

/** How many open and held, and the open rents from and to. */
export function sumOf(units: GlanceUnit[]): GlanceSum {
  const open = units.filter((u) => u.status !== 'reserved');
  const rents = open.map((u) => u.rent_cents).filter((r): r is number => r !== null);
  return { open: open.length, held: units.length - open.length, min: rents.length ? Math.min(...rents) : null, max: rents.length ? Math.max(...rents) : null };
}

/**
 * The sizes on offer (each with how many, how many are open now or on notice, and the rent from and to) and the rows:
 * one per town, and in each size's cell the town's properties with their units. Units held for an applicant are shown
 * but not counted as open. A row per town, not per property, so the whole list fits in one look like the sheet (owner,
 * Dec 16 2026: "which City, what unit type, and which property ... shouldn't be a long list to scroll through"); the
 * page's property filter still picks a portfolio.
 */
export function glance<U extends GlanceUnit>(units: U[]): { sizes: GlanceSize[]; rows: GlanceRow<U>[] } {
  const on = units.filter(onGlance);
  const sizes = SIZES.map((s) => {
    const of = on.filter((u) => sizeOf(u.bedrooms) === s.key);
    const sum = sumOf(of);
    return { ...s, count: of.length, ready: sum.open, min: sum.min, max: sum.max };
  }).filter((s) => s.count > 0);

  // A row per town within its Rent Manager location (owner, Dec 16 2026: "it is not grouped by RM location, and I need a
  // summary for each town by unit type"): the same town in two locations is two rows, each under its own location.
  const rows = new Map<string, GlanceRow<U>>();
  for (const u of on) {
    const city = u.city?.trim() || 'Town not known';
    const location = u.location?.trim() || 'Location not known';
    const key = `${location}|${city}`;
    const row = rows.get(key) ?? { key, location, city, cells: {}, sums: {}, count: 0, open: 0 };
    const places = (row.cells[sizeOf(u.bedrooms)] ??= []);
    let place = places.find((p) => p.property_id === u.property_id);
    if (!place) places.push(place = { property_id: u.property_id, property_name: u.property_name, units: [] });
    place.units.push(u);
    row.count++;
    if (u.status !== 'reserved') row.open++;
    rows.set(key, row);
  }
  // In a cell: properties by name; under each, open before held, then the lowest rent, then the unit's name.
  const order = (a: U, b: U) => (a.status === 'reserved' ? 1 : 0) - (b.status === 'reserved' ? 1 : 0)
    || (a.rent_cents ?? 1e12) - (b.rent_cents ?? 1e12) || a.name.localeCompare(b.name, 'en', { numeric: true });
  for (const r of rows.values()) for (const k of Object.keys(r.cells) as SizeKey[]) {
    r.cells[k]!.sort((a, b) => a.property_name.localeCompare(b.property_name));
    for (const p of r.cells[k]!) p.units.sort(order);
    r.sums[k] = sumOf(r.cells[k]!.flatMap((p) => p.units));
  }
  const last = (s: string) => (s === 'Town not known' || s === 'Location not known' ? 1 : 0);
  return { sizes, rows: [...rows.values()].sort((a, b) => last(a.location) - last(b.location) || a.location.localeCompare(b.location)
    || last(a.city) - last(b.city) || a.city.localeCompare(b.city)) };
}
