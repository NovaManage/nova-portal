/**
 * Leasing: what the company website may show beside Rent Manager's own listing (owner, Dec 28 2026:
 * units not offered say "currently unavailable", and pending move-ins are counted). Pure, no reads.
 *
 * The website reads its open units from Rent Manager's listing, which knows neither which vacant units
 * the leasing team holds back nor which are reserved. This gives it both, by Rent Manager property and
 * unit number only: never who a unit is held for, why it is held back, a rent, a date or a note.
 */

/** A hold older than this is one nobody closed in Rent Manager, not a move-in on its way. */
export const PENDING_DAYS = 90;

export type WebsiteUnit = { rm_location_id: number; rm_property_id: number; name: string; status: string; status_since: string | null;
  bedrooms: number | string | null; bathrooms: number | string | null; kind: string | null; offer: boolean };

/** `held`: vacant units not offered. `pending`: reserved units as [unit, bedrooms, bathrooms]. Both by "location-property". */
export type WebsiteAvailability = { as_of: string | null; held: Record<string, string[]>; pending: Record<string, Array<[string, number | null, number]>> };

export function websiteAvailability(units: WebsiteUnit[], today: string, asOf: string | null): WebsiteAvailability {
  const out: WebsiteAvailability = { as_of: asOf, held: {}, pending: {} };
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - PENDING_DAYS * 864e5).toISOString().slice(0, 10);
  for (const u of units) {
    if (u.kind && u.kind !== 'residential') continue;
    const key = `${u.rm_location_id}-${u.rm_property_id}`;
    if (u.status === 'vacant' && !u.offer) (out.held[key] ??= []).push(u.name);
    if (u.status === 'reserved' && u.status_since && u.status_since >= since) {
      (out.pending[key] ??= []).push([u.name, u.bedrooms === null ? null : Number(u.bedrooms), Number(u.bathrooms) || 1]);
    }
  }
  return out;
}
