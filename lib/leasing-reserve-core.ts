/**
 * Leasing: reserving a unit for a lead in Rent Manager, the rules (owner, Dec 29 2026: "reserve units for leads within
 * the portal ... push that in to Rent Manager; any RM requirements ... built out in the portal as a required form").
 * Pure, so scripts/test-leasing-reserve.mts checks each one.
 *
 * In Rent Manager a reservation is two fields on the prospect: ReservedUnitID and ReservedMoveIn (read from live data,
 * Dec 29 2026: there is no reservation record or action of its own). Rent Manager shows it on the unit from the move-in
 * day (CurrentProspectReservation) and before then only in the unit's history (FutureProspectReservation). What it needs:
 *   - a prospect in the unit's own location (each location is its own database), on the unit's property;
 *   - the unit, and the move-in day.
 * A prospect is saved whole: Rent Manager refuses a partial record (as it does a tenant, lib/collections-rm-write.ts), so
 * the record read is sent back with only these fields changed.
 */

/** A real calendar day, YYYY-MM-DD: February 30 is not one (Date would roll it into March). */
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
const rmDay = (d: string) => `${d}T00:00:00`;

/** What Rent Manager sends with a record that it fills itself: never sent back. */
const READ_ONLY = ['LocationID', 'Location', 'CreateDate', 'UpdateDate', 'CreateUserID', 'UpdateUserID', 'LastNameFirstName', 'MetaTag'];

/**
 * A move-in day a reservation may have: a real day, from a month back (a unit held from a few days ago) to two years
 * ahead. Rent Manager takes any date; the portal keeps a typo ("2062") from reaching it.
 */
export function moveInProblem(day: unknown, today: string): string | null {
  if (!isDay(day)) return 'Give the move-in date.';
  const back = new Date(Date.parse(`${today}T12:00:00Z`) - 31 * 86_400_000).toISOString().slice(0, 10);
  const ahead = new Date(Date.parse(`${today}T12:00:00Z`) + 730 * 86_400_000).toISOString().slice(0, 10);
  if (day < back) return 'The move-in date is more than a month ago. Check the year.';
  if (day > ahead) return 'The move-in date is more than two years away. Check the year.';
  return null;
}

/** Whether a unit can be reserved: vacant only. One held, lived in or off the market is not free. */
export function unitProblem(u: { status: string; gone_at?: string | null } | null): string | null {
  if (!u || u.gone_at) return 'That unit isn’t in Rent Manager any more.';
  if (u.status === 'reserved') return 'That unit is already reserved.';
  if (u.status === 'occupied' || u.status === 'notice') return 'Someone lives in that unit.';
  if (u.status === 'off') return 'That unit is off the market in Rent Manager.';
  return u.status === 'vacant' ? null : 'That unit can’t be reserved.';
}

/** A name split the way Rent Manager keeps it: first name, then the rest as the last name. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const words = String(full ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return { first: '', last: '' };
  if (words.length === 1) return { first: '', last: words[0] };
  return { first: words[0], last: words.slice(1).join(' ') };
}

/**
 * The prospect to send to reserve a unit: the whole record as read, with the reservation, the unit's property, and the
 * prospect's own move-in day when it has none. A prospect already holding another unit is refused, not moved: that is
 * a decision for Rent Manager.
 */
export function reserveRecord(read: Record<string, any>, x: { unitId: number; propertyId: number; moveIn: string }):
  { ok: true; record: Record<string, any> } | { ok: false; error: string } {
  if (!read || !Number(read.ProspectID)) return { ok: false, error: 'The prospect couldn’t be read from Rent Manager.' };
  const held = Number(read.ReservedUnitID);
  if (held > 0 && held !== x.unitId && /^lost$/i.test(String(read.ProspectStatus ?? '')) === false) {
    return { ok: false, error: 'This lead’s prospect in Rent Manager already has another unit reserved. Release it in Rent Manager first.' };
  }
  const record: Record<string, any> = {};
  for (const [k, v] of Object.entries(read)) if (!READ_ONLY.includes(k)) record[k] = v;
  record.PropertyID = x.propertyId;
  record.ReservedUnitID = x.unitId;
  record.ReservedMoveIn = rmDay(x.moveIn);
  if (!isDay(String(read.MoveInDate ?? '').slice(0, 10)) || String(read.MoveInDate).startsWith('0001')) record.MoveInDate = rmDay(x.moveIn);
  return { ok: true, record };
}

/** The prospect sent back with only its move-in changed: the reservation's, and its own when it matched the old one or was empty. */
export function moveInRecord(read: Record<string, any>, x: { unitId: number; moveIn: string }):
  { ok: true; record: Record<string, any> } | { ok: false; error: string } {
  if (!read || !Number(read.ProspectID)) return { ok: false, error: 'The prospect couldn’t be read from Rent Manager.' };
  if (Number(read.ReservedUnitID) !== x.unitId) return { ok: false, error: 'The prospect in Rent Manager no longer holds this unit. Read units again.' };
  const record: Record<string, any> = {};
  for (const [k, v] of Object.entries(read)) if (!READ_ONLY.includes(k)) record[k] = v;
  const own = String(read.MoveInDate ?? '').slice(0, 10), was = String(read.ReservedMoveIn ?? '').slice(0, 10);
  record.ReservedMoveIn = rmDay(x.moveIn);
  if (!isDay(own) || own.startsWith('0001') || own === was) record.MoveInDate = rmDay(x.moveIn);
  return { ok: true, record };
}

/**
 * A new prospect to hold the unit, for a lead with no prospect in the unit's location: their name, the unit's property,
 * the reservation, and their email and phone as Rent Manager keeps them (a contact; the phone with the location's own
 * type for a mobile, when it has one).
 */
export function newProspect(x: { first: string; last: string; propertyId: number; unitId: number; moveIn: string;
  email?: string | null; phone?: string | null; phoneTypeId?: number | null }): Record<string, any> {
  const contact: Record<string, any> = { FirstName: x.first, LastName: x.last, IsPrimary: true };
  if (x.email) contact.Email = x.email;
  const digits = String(x.phone ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (digits.length === 10 && x.phoneTypeId) {
    contact.PhoneNumbers = [{ PhoneNumber: `(${digits.slice(0, 3)})${digits.slice(3, 6)}-${digits.slice(6)}`, PhoneNumberTypeID: x.phoneTypeId, IsPrimary: true }];
  }
  return { FirstName: x.first, LastName: x.last, PropertyID: x.propertyId, ReservedUnitID: x.unitId,
    ReservedMoveIn: rmDay(x.moveIn), MoveInDate: rmDay(x.moveIn), Contacts: [contact] };
}

/** The location's phone type for a mobile ("Cell", "Mobile"), else none: its IDs mean nothing in another location. */
export function mobileType(types: Array<{ PhoneNumberTypeID?: any; Name?: any; Description?: any }>): number | null {
  const t = types.find((x) => /\b(cell|mobile)\b/i.test(`${x.Name ?? ''} ${x.Description ?? ''}`));
  const id = Number(t?.PhoneNumberTypeID);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Whether Rent Manager holds what was sent: the prospect read back has the unit and the day. */
export const saved = (back: any, x: { unitId: number; moveIn: string }) =>
  Number(back?.ReservedUnitID) === x.unitId && String(back?.ReservedMoveIn ?? '').slice(0, 10) === x.moveIn;
