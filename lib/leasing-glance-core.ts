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
export type GlanceRow<U extends GlanceUnit> = { key: string; portfolio: string; city: string; property_id: string; property_name: string;
  cells: Partial<Record<SizeKey, U[]>>; count: number };

/**
 * The sizes on offer (each with how many, how many are open now or on notice, and the rent from and to) and the rows:
 * by portfolio, then city, then property, the cheapest unit first in each cell. Units held for an applicant are shown
 * but not counted as open. `portfolioOf` names a property's portfolio ("No portfolio" when it has none).
 */
export function glance<U extends GlanceUnit>(units: U[], portfolioOf: (propertyId: string) => string | null): { sizes: GlanceSize[]; rows: GlanceRow<U>[] } {
  const on = units.filter(onGlance);
  const sizes = SIZES.map((s) => {
    const of = on.filter((u) => sizeOf(u.bedrooms) === s.key);
    const open = of.filter((u) => u.status !== 'reserved');
    const rents = open.map((u) => u.rent_cents).filter((r): r is number => r !== null);
    return { ...s, count: of.length, ready: open.length, min: rents.length ? Math.min(...rents) : null, max: rents.length ? Math.max(...rents) : null };
  }).filter((s) => s.count > 0);

  const rows = new Map<string, GlanceRow<U>>();
  for (const u of on) {
    const portfolio = portfolioOf(u.property_id) ?? 'No portfolio';
    const city = u.city?.trim() || 'Town not known';
    const key = `${portfolio}|${city}|${u.property_id}`;
    const row = rows.get(key) ?? { key, portfolio, city, property_id: u.property_id, property_name: u.property_name, cells: {}, count: 0 };
    const k = sizeOf(u.bedrooms);
    (row.cells[k] ??= []).push(u);
    row.count++;
    rows.set(key, row);
  }
  // In a cell: open before held, then the lowest rent, then the unit's name.
  const order = (a: U, b: U) => (a.status === 'reserved' ? 1 : 0) - (b.status === 'reserved' ? 1 : 0)
    || (a.rent_cents ?? 1e12) - (b.rent_cents ?? 1e12) || a.name.localeCompare(b.name, 'en', { numeric: true });
  for (const r of rows.values()) for (const k of Object.keys(r.cells) as SizeKey[]) r.cells[k]!.sort(order);
  const last = (s: string, none: string) => (s === none ? 1 : 0);
  return {
    sizes,
    rows: [...rows.values()].sort((a, b) => last(a.portfolio, 'No portfolio') - last(b.portfolio, 'No portfolio') || a.portfolio.localeCompare(b.portfolio)
      || last(a.city, 'Town not known') - last(b.city, 'Town not known') || a.city.localeCompare(b.city) || a.property_name.localeCompare(b.property_name)),
  };
}
