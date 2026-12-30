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

/* ------------------------------------------- moving a prospect to another location, and releasing (owner, Dec 30 2026) */

/** The prospect sent back with its reservation taken off (owner, Dec 30 2026: "the option to remove it in the portal"). */
export function releaseRecord(read: Record<string, any>, x: { unitId: number }):
  { ok: true; record: Record<string, any> } | { ok: false; error: string } {
  if (!read || !Number(read.ProspectID)) return { ok: false, error: 'The prospect couldn’t be read from Rent Manager.' };
  if (Number(read.ReservedUnitID) !== x.unitId) return { ok: false, error: 'The prospect in Rent Manager no longer holds this unit. Read units again.' };
  const record: Record<string, any> = {};
  for (const [k, v] of Object.entries(read)) if (!READ_ONLY.includes(k)) record[k] = v;
  record.ReservedUnitID = null;
  record.ReservedMoveIn = null;
  return { ok: true, record };
}

/** Whether the prospect read back holds no unit any more. */
export const released = (back: any) => !(Number(back?.ReservedUnitID) > 0);

/** A lookup by name in one location: Rent Manager's IDs for the same name differ from location to location. */
const byName = (rows: any[], idKey: string) => new Map(rows.map((r) => [String(r?.Name ?? '').trim().toLowerCase(), Number(r?.[idKey])]));

/** The location's own lost reason "Rented Elsewhere" (every location has one, read Dec 30 2026), else none. */
export function rentedElsewhereId(reasons: any[]): number | null {
  const r = reasons.find((x) => /^rented\s+elsewhere$/i.test(String(x?.Name ?? '').trim()) && x?.IsActive !== false
    && (!x?.ProspectStatus || /^lost$/i.test(String(x.ProspectStatus))));
  const id = Number(r?.ProspectLostReasonID);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Fields of a contact that are the person, copied as they are; IDs and Rent Manager's own fields are left behind. */
const CONTACT_COPY = ['FirstName', 'LastName', 'MiddleName', 'IsActive', 'IsPrimary', 'DateOfBirth', 'Comment', 'Email', 'License', 'Vehicle',
  'IsShowOnBill', 'Employer', 'ApplicantType', 'AnnualIncome', 'Title', 'Salutation', 'AltEmail', 'IsShowOnStatements'];
/** Fields of the prospect that are the renter's, not the location's: copied as they are. */
const PROSPECT_COPY = ['FirstName', 'LastName', 'WebMessage', 'Comment', 'ExpectedLeaseStart', 'ExpectedLeaseEnd', 'ExpectedLeasePeriod',
  'ExpectedRentDueDay', 'FirstContact', 'LastContact', 'DesiredMoveIn', 'MaxRent', 'MinRent', 'Bedrooms', 'Bathrooms', 'Occupants', 'Pets'];

export type TransferLookups = {
  /**
   * The new location's phone types (PhoneNumberTypeID and Name). Rent Manager has no list of them to read (Dec 30 2026:
   * PhoneNumberTypes is no resource); they are taken from the phones of the location's own prospects
   * (`Contacts.PhoneNumbers.PhoneNumberType`), and the old prospect's phones are read with their type the same way.
   */
  toPhoneTypes: Array<{ PhoneNumberTypeID: any; Name: any }>;
  /** The new location's user-defined fields for prospects: a value is copied only to a field of the same name and kind. */
  toFields: any[];
};

/** Phone types seen on a location's prospects (each phone read with its `PhoneNumberType`), one per ID. */
export function phoneTypesSeen(prospects: any[]): Array<{ PhoneNumberTypeID: number; Name: string }> {
  const out = new Map<number, string>();
  for (const p of prospects) for (const c of p?.Contacts ?? []) for (const ph of c?.PhoneNumbers ?? []) {
    const t = ph?.PhoneNumberType, id = Number(t?.PhoneNumberTypeID ?? ph?.PhoneNumberTypeID);
    if (id > 0 && t?.Name && !out.has(id)) out.set(id, String(t.Name));
  }
  return [...out].map(([PhoneNumberTypeID, Name]) => ({ PhoneNumberTypeID, Name }));
}

/** One line for an address: kept in the new prospect's comment, since Rent Manager's address types can't be read. */
const addressLine = (a: any) => [a?.Street, a?.City, [a?.State, a?.PostalCode].filter((v) => String(v ?? '').trim()).join(' ')]
  .map((v) => String(v ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');

/**
 * The renter as a new prospect in another location (owner, Dec 30 2026: "take ALL information we have in location 1 and
 * put it in location 2"): every contact (the applicant and anyone else on the prospect) with their phones, the
 * prospect's own fields and its user-defined values, on the new unit's property with the reservation. Every ID is the
 * old location's and means nothing in the new one, so none is carried: phone types and fields are matched by name, and a
 * value with no match is left out and named. Addresses go in the comment (their types can't be read to match). The
 * whole SSN is copied after the prospect is made, person by person (`ssnPairs`; owner, Dec 30 2026: "make sure it gets
 * transferred over the full SSN"), and so are the history and its files (lib/leasing-reserve.ts).
 */
export function transferRecord(read: Record<string, any>, x: { propertyId: number; unitId: number; moveIn: string; fromLocation: string }, k: TransferLookups):
  { ok: true; record: Record<string, any>; left: string[] } | { ok: false; error: string } {
  if (!read || !Number(read.ProspectID)) return { ok: false, error: 'The prospect couldn’t be read from Rent Manager.' };
  const left: string[] = [];
  const phoneTypes = byName(k.toPhoneTypes, 'PhoneNumberTypeID');
  const record: Record<string, any> = {};
  for (const f of PROSPECT_COPY) if (read[f] !== undefined && read[f] !== null && read[f] !== '') record[f] = read[f];
  record.PropertyID = x.propertyId;
  record.ReservedUnitID = x.unitId;
  record.ReservedMoveIn = rmDay(x.moveIn);
  record.MoveInDate = rmDay(x.moveIn);
  const notes: string[] = [];
  const contacts = (Array.isArray(read.Contacts) ? read.Contacts : []).map((c: any) => {
    const out: Record<string, any> = {};
    for (const f of CONTACT_COPY) if (c?.[f] !== undefined && c[f] !== null && c[f] !== '') out[f] = c[f];
    const who = `${out.FirstName ?? ''} ${out.LastName ?? ''}`.trim();
    const phones = (c?.PhoneNumbers ?? []).filter((p: any) => String(p?.PhoneNumber ?? '').trim()).map((p: any) => {
      const name = String(p?.PhoneNumberType?.Name ?? '').trim();
      const t = name ? phoneTypes.get(name.toLowerCase()) : undefined;
      if (!t) { notes.push(`Phone${who ? ` of ${who}` : ''}${name ? ` (${name})` : ''}: ${p.PhoneNumber}`); return null; }
      return { PhoneNumber: p.PhoneNumber, Extension: p.Extension || '', PhoneNumberTypeID: t, IsPrimary: !!p.IsPrimary };
    }).filter(Boolean);
    if (phones.length) out.PhoneNumbers = phones;
    for (const a of c?.Addresses ?? []) { const line = addressLine(a); if (line) notes.push(`Address${who ? ` of ${who}` : ''}: ${line}`); }
    return out;
  }).filter((c: any) => c.FirstName || c.LastName);
  if (!contacts.length) contacts.push({ FirstName: read.FirstName ?? '', LastName: read.LastName ?? '', IsPrimary: true });
  if (!contacts.some((c: any) => c.IsPrimary)) contacts[0].IsPrimary = true;
  record.Contacts = contacts;
  const fields = byName(k.toFields, 'UserDefinedFieldID');
  const kinds = new Map(k.toFields.map((f: any) => [String(f?.Name ?? '').trim().toLowerCase(), String(f?.FieldType ?? '')]));
  const udv = (Array.isArray(read.UserDefinedValues) ? read.UserDefinedValues : [])
    .filter((v: any) => v?.Value !== undefined && v.Value !== null && String(v.Value).trim() !== '' && v.FieldType !== 'File')
    .map((v: any) => {
      const key = String(v.Name ?? '').trim().toLowerCase();
      const id = fields.get(key);
      if (!id || (kinds.get(key) && v.FieldType && kinds.get(key) !== v.FieldType)) { notes.push(`${v.Name}: ${v.Value}`); return null; }
      return { UserDefinedFieldID: id, Value: v.Value };
    }).filter(Boolean);
  if (udv.length) record.UserDefinedValues = udv;
  const head = `Moved from ${x.fromLocation} (prospect ${read.ProspectDisplayID ?? read.ProspectID}) by the Nova portal.`;
  record.Comment = [String(read.Comment ?? '').trim(), head, ...notes].filter(Boolean).join('\n');
  if (!String(record.LastName ?? '').trim()) return { ok: false, error: 'The prospect in Rent Manager has no last name; add it there first.' };
  return { ok: true, record, left };
}

/**
 * The old prospect sent back as lost, "Rented Elsewhere", with a comment naming where they went, and its reservation
 * (if any) taken off so the old location's unit is free (owner, Dec 30 2026).
 */
export function lostRecord(read: Record<string, any>, x: { reasonId: number; note: string }):
  { ok: true; record: Record<string, any> } | { ok: false; error: string } {
  if (!read || !Number(read.ProspectID)) return { ok: false, error: 'The prospect couldn’t be read from Rent Manager.' };
  const record: Record<string, any> = {};
  for (const [k, v] of Object.entries(read)) if (!READ_ONLY.includes(k)) record[k] = v;
  record.ProspectStatus = 'Lost';
  record.ProspectLostReasonID = x.reasonId;
  const was = String(read.Comment ?? '').trim();
  record.Comment = was ? `${was}\n${x.note}` : x.note;
  record.ReservedUnitID = null;
  record.ReservedMoveIn = null;
  return { ok: true, record };
}

/** The comment on the prospect left behind: where they went and when, so anyone in the old location can follow. */
export const transferNote = (toLocation: string, toDisplayId: number | null, day: string) =>
  `Rented elsewhere: moved to ${toLocation}${toDisplayId ? ` (prospect ${toDisplayId})` : ''} from the Nova portal on ${day}.`;

/**
 * A prospect's address in Rent Manager from Leasing's own pattern (owner, Dec 30 2026: "a link to the prospect the same
 * way collections has it"): {prospectId}, {displayId} and {locationId} filled in, and novaLoc=<location> added, as
 * Collections does for a tenant, so the location helper in Chrome opens it in the prospect's own location. Null without a pattern.
 */
export function rmProspectLink(pattern: string | null | undefined, locationId: number, prospectId: number, displayId?: number | null): string | null {
  const p = String(pattern ?? '').trim();
  if (!/^https:\/\//.test(p) || !prospectId) return null;
  const url = p.replaceAll('{prospectId}', String(prospectId)).replaceAll('{displayId}', String(displayId ?? prospectId)).replaceAll('{locationId}', String(locationId));
  // Added at the end, exactly as Collections' tenant links do (the location helper reads it there).
  return /[?&]novaLoc=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}novaLoc=${locationId}`;
}

/**
 * Each person on the old prospect who has an SSN, paired with the same person on the new one (by first and last name,
 * each new contact used once), so the whole number can be read from one location and written to the other. A person
 * with no match is named, to add by hand. Only the contacts' IDs and names: the number itself never passes through here.
 */
export function ssnPairs(oldContacts: any[], newContacts: any[]): { pairs: { from: number; to: number; who: string; last4: string }[]; unmatched: string[] } {
  const key = (c: any) => `${String(c?.FirstName ?? '').trim().toLowerCase()}|${String(c?.LastName ?? '').trim().toLowerCase()}`;
  const free = (newContacts ?? []).filter((c: any) => Number(c?.ContactID) > 0);
  const pairs: { from: number; to: number; who: string; last4: string }[] = [];
  const unmatched: string[] = [];
  for (const c of oldContacts ?? []) {
    const masked = String(c?.FederalTaxID ?? '').trim();
    if (!masked || !(Number(c?.ContactID) > 0)) continue;
    const who = `${c.FirstName ?? ''} ${c.LastName ?? ''}`.replace(/\s+/g, ' ').trim() || 'the applicant';
    const i = free.findIndex((n: any) => key(n) === key(c));
    if (i < 0) { unmatched.push(who); continue; }
    pairs.push({ from: Number(c.ContactID), to: Number(free[i].ContactID), who, last4: masked.replace(/\D/g, '').slice(-4) });
    free.splice(i, 1);
  }
  return { pairs, unmatched };
}
