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
/** A town: in each size's cell, its properties (by name) with their units, the cheapest open one first. */
export type GlanceRow<U extends GlanceUnit> = { key: string; city: string; cells: Partial<Record<SizeKey, GlancePlace<U>[]>>; count: number };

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
    const open = of.filter((u) => u.status !== 'reserved');
    const rents = open.map((u) => u.rent_cents).filter((r): r is number => r !== null);
    return { ...s, count: of.length, ready: open.length, min: rents.length ? Math.min(...rents) : null, max: rents.length ? Math.max(...rents) : null };
  }).filter((s) => s.count > 0);

  const rows = new Map<string, GlanceRow<U>>();
  for (const u of on) {
    const city = u.city?.trim() || 'Town not known';
    const row = rows.get(city) ?? { key: city, city, cells: {}, count: 0 };
    const places = (row.cells[sizeOf(u.bedrooms)] ??= []);
    let place = places.find((p) => p.property_id === u.property_id);
    if (!place) places.push(place = { property_id: u.property_id, property_name: u.property_name, units: [] });
    place.units.push(u);
    row.count++;
    rows.set(city, row);
  }
  // In a cell: properties by name; under each, open before held, then the lowest rent, then the unit's name.
  const order = (a: U, b: U) => (a.status === 'reserved' ? 1 : 0) - (b.status === 'reserved' ? 1 : 0)
    || (a.rent_cents ?? 1e12) - (b.rent_cents ?? 1e12) || a.name.localeCompare(b.name, 'en', { numeric: true });
  for (const r of rows.values()) for (const k of Object.keys(r.cells) as SizeKey[]) {
    r.cells[k]!.sort((a, b) => a.property_name.localeCompare(b.property_name));
    for (const p of r.cells[k]!) p.units.sort(order);
  }
  const last = (s: string) => (s === 'Town not known' ? 1 : 0);
  return { sizes, rows: [...rows.values()].sort((a, b) => last(a.city) - last(b.city) || a.city.localeCompare(b.city)) };
}
