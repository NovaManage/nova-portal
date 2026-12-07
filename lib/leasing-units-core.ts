/**
 * Leasing: available units, the rules (docs/leasing-plan.md phase 5). Pure functions, no I/O, so
 * scripts/test-leasing-units.mts checks each one.
 *
 * Rent Manager is the source of every unit: its type, size, address, asking rent and who is in it.
 * The portal adds only what Rent Manager doesn't hold (floor, elevator, step-free, offer it or hold it
 * back; leasing_unit_facts). Locations are separate databases: a unit is its location and UnitID
 * together, never carried across.
 */

export type UnitStatus = 'vacant' | 'reserved' | 'notice' | 'occupied' | 'off';
export const UNIT_STATUSES: { key: UnitStatus; label: string }[] = [
  { key: 'vacant', label: 'Vacant' },
  { key: 'notice', label: 'On notice' },
  { key: 'reserved', label: 'Held for an applicant' },
  { key: 'occupied', label: 'Occupied' },
  { key: 'off', label: 'Off the market' },
];
export const statusLabel = (s: UnitStatus) => UNIT_STATUSES.find((x) => x.key === s)?.label ?? s;
/** What leasing can offer now or soon. */
export const isAvailable = (s: UnitStatus) => s === 'vacant' || s === 'notice';

const day = (v: any): string | null => {
  if (!v || typeof v !== 'string') return null;
  const d = v.slice(0, 10);
  // Rent Manager writes "0001-01-01" for no date.
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d > '1900-01-01' ? d : null;
};
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A notice with no move-out date is believed for this long; after that it is an old note, not a notice. */
export const NOTICE_WITHOUT_DATE_DAYS = 90;

/**
 * A unit's status from Rent Manager's CurrentOccupancyStatus, on the business day `today`
 * (America/New_York, YYYY-MM-DD):
 *   - empty: nobody and nothing on it, so vacant;
 *   - CurrentProspectReservation: a prospect holds it (the screening service put them in);
 *   - CurrentUnitStatus: a unit status in Rent Manager (an office, a model, down): off the market;
 *   - CurrentOccupant with a notice: on notice while the move-out date is today or later, or, with no
 *     move-out date, for NOTICE_WITHOUT_DATE_DAYS after the notice. Older notices are left on tenants
 *     who stayed (seen on live data: notices from 2023 on current tenants), so they are not believed.
 */
export function unitStatus(occ: any, today: string): { status: UnitStatus; since: string | null; moveOut: string | null; notice: string | null } {
  const type = occ && typeof occ === 'object' ? String(occ.OccupancyType ?? '') : '';
  const start = day(occ?.StartDate);
  if (!type) return { status: 'vacant', since: null, moveOut: null, notice: null };
  if (type === 'CurrentProspectReservation') return { status: 'reserved', since: start, moveOut: null, notice: null };
  if (type === 'CurrentUnitStatus') return { status: 'off', since: start, moveOut: null, notice: null };
  const notice = day(occ.NoticeDate);
  const moveOut = day(occ.ExpectedMoveOutDate);
  if (notice) {
    if (moveOut ? moveOut >= today : addDays(notice, NOTICE_WITHOUT_DATE_DAYS) >= today) {
      return { status: 'notice', since: notice, moveOut, notice };
    }
  }
  return { status: 'occupied', since: start, moveOut: null, notice: null };
}

/** The asking rent on `today`, in cents: the market rent whose dates cover today (no end date = still
    current); if none covers it, the latest that started. Null when Rent Manager has none. */
export function currentRentCents(rents: any[] | null | undefined, today: string): number | null {
  const rows = (Array.isArray(rents) ? rents : [])
    .map((r) => ({ from: day(r?.FromDate) ?? '0000-00-00', to: day(r?.ToDate), amount: Number(r?.Amount) }))
    .filter((r) => Number.isFinite(r.amount));
  if (!rows.length) return null;
  const covering = rows.filter((r) => r.from <= today && (!r.to || r.to >= today));
  const pick = (covering.length ? covering : rows.filter((r) => r.from <= today))
    .sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0))[0];
  return pick ? Math.round(pick.amount * 100) : null;
}

/** The days a vacant unit has been empty: from the last move-out to today. */
export function daysEmpty(lastMoveOut: string | null, today: string): number | null {
  if (!lastMoveOut) return null;
  const n = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${lastMoveOut}T12:00:00Z`)) / 86_400_000);
  return n >= 0 ? n : null;
}

/* ------------------------------------------------------------------ which part a unit is in */

/** A street, compared without case, punctuation or the long and short forms of street words. */
export function normStreet(s: string | null | undefined): string {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').replace(/\broad\b/g, 'rd').replace(/\bboulevard\b/g, 'blvd')
    .replace(/\bplace\b/g, 'pl').replace(/\bcourt\b/g, 'ct').replace(/\bdrive\b/g, 'dr').replace(/\blane\b/g, 'ln')
    .split(/\s+/).filter(Boolean).join(' ');
}

export type PortalProperty = { id: string; parent_property_id: string | null; rm_location_id: number | null; rm_property_id: number | null };
export type PortalBuilding = { id: string; property_id: string; name: string };
export type Placement = { property_id: string; building_id: string | null; how: 'address' | 'unit name' | 'property' };

/**
 * The portal property (the Rent Manager property itself, or a part under it) and building a unit
 * belongs to. Parts are made in the portal, each with its buildings named by street ("7 Woodland
 * Street"); Rent Manager has one property and gives each unit an address ("7 Woodland Street Unit
 * 101"). So:
 *   1. the building of the property or any part under it whose street begins the unit's address
 *      (the longest, so "140 Main St" never takes "14 Main St"'s units);
 *   2. else, the one building whose street number begins the unit's name ("140-6"), when exactly one
 *      does (a typo in the address: live data has "Hawthrone");
 *   3. else the Rent Manager property itself, with no building.
 * Null when no portal property is tied to the unit's Rent Manager property.
 */
export function placeUnit(unit: { location_id: number; rm_property_id: number; name: string; street: string | null },
  props: PortalProperty[], buildings: PortalBuilding[]): Placement | null {
  const top = props.find((p) => p.rm_location_id === unit.location_id && p.rm_property_id === unit.rm_property_id && !p.parent_property_id);
  if (!top) return null;
  const family = new Set([top.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of props) if (p.parent_property_id && family.has(p.parent_property_id) && !family.has(p.id)) { family.add(p.id); grew = true; }
  }
  const mine = buildings.filter((b) => family.has(b.property_id) && /^\d/.test(b.name.trim()));
  const street = normStreet(unit.street);
  if (street) {
    const hit = mine.map((b) => ({ b, n: normStreet(b.name) }))
      .filter(({ n }) => n && (street === n || street.startsWith(`${n} `)))
      .sort((a, b) => b.n.length - a.n.length)[0];
    if (hit) return { property_id: hit.b.property_id, building_id: hit.b.id, how: 'address' };
  }
  const num = /^(\d+)\s*-/.exec(unit.name.trim())?.[1];
  if (num) {
    const hits = mine.filter((b) => normStreet(b.name).split(' ')[0] === num);
    if (hits.length === 1) return { property_id: hits[0].property_id, building_id: hits[0].id, how: 'unit name' };
  }
  return { property_id: top.id, building_id: null, how: 'property' };
}

/** Between short facts: a non-breaking space before the dot, so a wrapped line never starts with "·" (check:layout). */
export const SEP = '\u00a0· ';

/** "2 bd · 1 ba · 775 sq ft", from what Rent Manager has. */
export function unitShape(u: { bedrooms: number | null; bathrooms: number | null; sqft: number | null }): string {
  const parts: string[] = [];
  if (u.bedrooms !== null && u.bedrooms !== undefined) parts.push(u.bedrooms === 0 ? 'Studio' : `${u.bedrooms} bd`);
  if (u.bathrooms !== null && u.bathrooms !== undefined) parts.push(`${u.bathrooms} ba`);
  if (u.sqft) parts.push(`${u.sqft.toLocaleString('en-US')} sq ft`);
  return parts.join(SEP);
}

/** A Rent Manager unit, read with the embeds lib/leasing-units.ts asks for, as a row of leasing_units. */
export function unitRow(u: any, location_id: number, today: string) {
  const st = unitStatus(u.CurrentOccupancyStatus, today);
  const addr = u.PrimaryAddress && typeof u.PrimaryAddress === 'object' ? u.PrimaryAddress : null;
  const num = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    rm_location_id: location_id,
    rm_unit_id: Number(u.UnitID),
    rm_property_id: Number(u.PropertyID),
    name: String(u.Name ?? u.UnitID).trim(),
    street: addr?.Street ? String(addr.Street).trim() : null,
    unit_type: u.UnitType?.Name ? String(u.UnitType.Name).trim() : null,
    unit_type_note: u.UnitType?.Comment ? String(u.UnitType.Comment).trim() || null : null,
    bedrooms: num(u.Bedrooms),
    bathrooms: num(u.Bathrooms),
    sqft: num(u.SquareFootage) || null,
    rent_cents: currentRentCents(u.MarketRent, today),
    status: st.status,
    status_since: st.since,
    notice_date: st.notice,
    move_out_date: st.moveOut,
  };
}
