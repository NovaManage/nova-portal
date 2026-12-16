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
/** A property's units of one size. */
export type GlancePlace<U extends GlanceUnit> = { property_id: string; property_name: string; units: U[] };
/** A town's or a property's units of one size: how many are available (vacant or on notice), how many held, the
 *  available rents from and to. */
export type GlanceSum = { open: number; held: number; min: number | null; max: number | null };
/**
 * A row: a town (its summary for each size), then each of its properties (its summary and its units for each size),
 * under the town's Rent Manager location (owner, Dec 16 2026: "sorted by town first and then by property, it should
 * also have a summary for the town and for the property").
 */
export type GlanceRow<U extends GlanceUnit> = { key: string; level: 'town' | 'property'; location: string; city: string;
  property_id: string | null; property_name: string | null; cells: Partial<Record<SizeKey, U[]>>;
  sums: Partial<Record<SizeKey, GlanceSum>>; count: number; open: number };

/** How many available and held, and the available rents from and to. */
export function sumOf(units: GlanceUnit[]): GlanceSum {
  const open = units.filter((u) => u.status !== 'reserved');
  const rents = open.map((u) => u.rent_cents).filter((r): r is number => r !== null);
  return { open: open.length, held: units.length - open.length, min: rents.length ? Math.min(...rents) : null, max: rents.length ? Math.max(...rents) : null };
}

/**
 * The sizes on offer (each with how many, how many are available now or on notice, and the rent from and to) and the
 * rows: per Rent Manager location, each town (by name, "Town not known" last) with its summary, then its properties by
 * name, each with its summary and its units. Units held for an applicant are shown but not counted as available.
 */
export function glance<U extends GlanceUnit>(units: U[]): { sizes: GlanceSize[]; rows: GlanceRow<U>[] } {
  const on = units.filter(onGlance);
  const sizes = SIZES.map((s) => {
    const of = on.filter((u) => sizeOf(u.bedrooms) === s.key);
    const sum = sumOf(of);
    return { ...s, count: of.length, ready: sum.open, min: sum.min, max: sum.max };
  }).filter((s) => s.count > 0);

  // In a cell: available before held, then the lowest rent, then the unit's name.
  const order = (a: U, b: U) => (a.status === 'reserved' ? 1 : 0) - (b.status === 'reserved' ? 1 : 0)
    || (a.rent_cents ?? 1e12) - (b.rent_cents ?? 1e12) || a.name.localeCompare(b.name, 'en', { numeric: true });
  const rowOf = (key: string, level: 'town' | 'property', location: string, city: string, us: U[], p?: { id: string; name: string }): GlanceRow<U> => {
    const cells: Partial<Record<SizeKey, U[]>> = {};
    const sums: Partial<Record<SizeKey, GlanceSum>> = {};
    for (const u of us) (cells[sizeOf(u.bedrooms)] ??= []).push(u);
    for (const k of Object.keys(cells) as SizeKey[]) { cells[k]!.sort(order); sums[k] = sumOf(cells[k]!); }
    const open = us.filter((u) => u.status !== 'reserved').length;
    return { key, level, location, city, property_id: p?.id ?? null, property_name: p?.name ?? null,
      cells: level === 'property' ? cells : {}, sums, count: us.length, open };
  };

  const towns = new Map<string, { location: string; city: string; units: U[] }>();
  for (const u of on) {
    const city = u.city?.trim() || 'Town not known';
    const location = u.location?.trim() || 'Location not known';
    const key = `${location}|${city}`;
    const t = towns.get(key) ?? { location, city, units: [] };
    t.units.push(u);
    towns.set(key, t);
  }
  const last = (s: string) => (s === 'Town not known' || s === 'Location not known' ? 1 : 0);
  const rows: GlanceRow<U>[] = [];
  for (const [key, t] of [...towns].sort(([, a], [, b]) => last(a.location) - last(b.location) || a.location.localeCompare(b.location)
    || last(a.city) - last(b.city) || a.city.localeCompare(b.city))) {
    rows.push(rowOf(key, 'town', t.location, t.city, t.units));
    const props = new Map<string, { name: string; units: U[] }>();
    for (const u of t.units) {
      const p = props.get(u.property_id) ?? { name: u.property_name, units: [] };
      p.units.push(u);
      props.set(u.property_id, p);
    }
    for (const [id, p] of [...props].sort(([, a], [, b]) => a.name.localeCompare(b.name, 'en', { numeric: true })))
      rows.push(rowOf(`${key}|${id}`, 'property', t.location, t.city, p.units, { id, name: p.name }));
  }
  return { sizes, rows };
}
