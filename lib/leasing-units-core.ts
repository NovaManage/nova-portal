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
export type UnitKind = 'residential' | 'commercial' | 'parking' | 'storage';
export const UNIT_KINDS: { key: UnitKind; label: string }[] = [
  { key: 'residential', label: 'Apartment' },
  { key: 'commercial', label: 'Store or office' },
  { key: 'parking', label: 'Garage or parking' },
  { key: 'storage', label: 'Storage' },
];
export const kindLabel = (k: UnitKind) => UNIT_KINDS.find((x) => x.key === k)?.label ?? k;
export const UNIT_STATUSES: { key: UnitStatus; label: string }[] = [
  { key: 'vacant', label: 'Vacant' },
  // Kept so an older row still reads; no unit is on notice any more (owner, Dec 29 2026, below).
  { key: 'notice', label: 'On notice' },
  { key: 'reserved', label: 'Reserved' },
  { key: 'occupied', label: 'Occupied' },
  { key: 'off', label: 'Off the market' },
];
export const statusLabel = (s: UnitStatus) => UNIT_STATUSES.find((x) => x.key === s)?.label ?? s;
/** What leasing can offer: a vacant unit. A tenant's notice is not a vacancy (owner, Dec 29 2026: "we only care if
    someone actually moved out, not if they said they will move out"). */
export const isAvailable = (s: UnitStatus) => s === 'vacant';

const day = (v: any): string | null => {
  if (!v || typeof v !== 'string') return null;
  const d = v.slice(0, 10);
  // Rent Manager writes "0001-01-01" for no date.
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d > '1900-01-01' ? d : null;
};

/**
 * A unit's status from Rent Manager's CurrentOccupancyStatus:
 *   - empty: nobody and nothing on it, so vacant (a future reservation is found from the prospects: applyReservations);
 *   - CurrentProspectReservation: a prospect holds it;
 *   - CurrentUnitStatus: a unit status in Rent Manager (an office, a model, down): off the market;
 *   - CurrentOccupant: occupied, with or without a notice. A unit is offered only once the tenant has moved out
 *     (owner, Dec 29 2026: on-notice units are off Leasing and the make-ready board).
 */
export function unitStatus(occ: any, _today?: string): { status: UnitStatus; since: string | null; moveOut: string | null; notice: string | null; prospect?: number | null } {
  const type = occ && typeof occ === 'object' ? String(occ.OccupancyType ?? '') : '';
  const start = day(occ?.StartDate);
  if (!type) return { status: 'vacant', since: null, moveOut: null, notice: null };
  if (type === 'CurrentProspectReservation') {
    // The prospect it is held for, in this unit's location (Rent Manager writes -1 for none).
    const p = Number(occ.ProspectID);
    return { status: 'reserved', since: start, moveOut: null, notice: null, prospect: Number.isInteger(p) && p > 0 ? p : null };
  }
  if (type === 'CurrentUnitStatus') return { status: 'off', since: start, moveOut: null, notice: null };
  return { status: 'occupied', since: start, moveOut: null, notice: null };
}

/** A Rent Manager prospect holding a unit: its ReservedUnitID and ReservedMoveIn (owner, Dec 29 2026). */
export type Reservation = { prospectId: number; unitId: number; moveIn: string | null; name: string | null; lost: boolean };

/** A prospect as Rent Manager gives it, read as a reservation; null when it holds no unit. */
export function reservationOf(p: any): Reservation | null {
  const unitId = Number(p?.ReservedUnitID), prospectId = Number(p?.ProspectID);
  if (!Number.isInteger(unitId) || unitId <= 0 || !Number.isInteger(prospectId) || prospectId <= 0) return null;
  const name = String(p?.Name ?? [p?.FirstName, p?.LastName].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim() || null;
  return { prospectId, unitId, moveIn: day(p?.ReservedMoveIn), name, lost: /^lost$/i.test(String(p?.ProspectStatus ?? '').trim()) };
}

/**
 * Reservations on the units of one location. A reservation lives on the prospect (ReservedUnitID, ReservedMoveIn), and
 * Rent Manager shows it on the unit only from its move-in day (CurrentProspectReservation); before then the unit reads
 * empty (FutureProspectReservation is only in its history). So:
 *   - a unit Rent Manager already shows reserved takes its prospect's move-in;
 *   - a vacant unit a prospect reserves with a move-in after today is reserved too, from the prospect;
 *   - a prospect marked Lost, or whose move-in is past on a unit Rent Manager doesn't show held, is an old note
 *     (prospects keep ReservedUnitID after someone else moved in: seen on live data from 2023), so it changes nothing.
 * Only within one location: a prospect and a unit are tied by their IDs in the same database.
 */
export function applyReservations<T extends { rm_unit_id: number; status: UnitStatus; status_since: string | null; rm_prospect_id: number | null }>(
  rows: T[], reservations: Reservation[], today: string): Array<T & { reserved_move_in: string | null; reserved_name: string | null }> {
  const byProspect = new Map(reservations.map((r) => [r.prospectId, r]));
  const future = new Map<number, Reservation>();
  for (const r of reservations) {
    if (r.lost || !r.moveIn || r.moveIn <= today) continue;
    const had = future.get(r.unitId);
    if (!had || r.moveIn < had.moveIn!) future.set(r.unitId, r);
  }
  return rows.map((row) => {
    if (row.status === 'reserved') {
      const r = row.rm_prospect_id ? byProspect.get(row.rm_prospect_id) : undefined;
      const own = r && r.unitId === row.rm_unit_id ? r : undefined;
      return { ...row, reserved_move_in: own?.moveIn ?? row.status_since, reserved_name: own?.name ?? null };
    }
    const f = row.status === 'vacant' ? future.get(row.rm_unit_id) : undefined;
    if (f) return { ...row, status: 'reserved' as UnitStatus, status_since: null, rm_prospect_id: f.prospectId, reserved_move_in: f.moveIn, reserved_name: f.name };
    return { ...row, reserved_move_in: null, reserved_name: null };
  });
}

/** A unit as the quick reservations read sees it in the portal. */
export type HeldRow = { id: string; rm_unit_id: number; status: UnitStatus; rm_prospect_id: number | null; reserved_move_in: string | null; held_for: string | null };
export type HeldPatch = { id: string; status: UnitStatus; rm_prospect_id: number | null; reserved_move_in: string | null; held_for: string | null; status_since?: null };

/**
 * Rent Manager's reservations onto the portal's units between full units reads (owner, Dec 30 2026: "if someone reserves a
 * unit in RM it will show in the portal as well, and if someone removes the reservation from RM it reflects in the portal
 * too"). Read every few minutes from the location's prospects alone, so only what the prospects decide is changed:
 *   - a vacant unit a live prospect now holds for a later move-in becomes reserved, for them (as `applyReservations`);
 *   - a reserved unit whose move-in is still ahead goes back to vacant when no live prospect holds it any more (taken off
 *     or marked lost in Rent Manager), or follows the prospect that holds it now;
 *   - the move-in and the name follow the prospect.
 * A unit whose move-in has come is left to the full read: from that day Rent Manager shows the reservation on the unit.
 */
export function reconcileReservations(rows: HeldRow[], reservations: Reservation[], today: string): HeldPatch[] {
  const live = reservations.filter((r) => !r.lost);
  const byUnit = new Map<number, Reservation>();
  for (const r of live) {
    const had = byUnit.get(r.unitId);
    if (!had || (r.moveIn ?? '9999') < (had.moveIn ?? '9999')) byUnit.set(r.unitId, r);
  }
  const out: HeldPatch[] = [];
  for (const row of rows) {
    const r = byUnit.get(row.rm_unit_id);
    if (row.status === 'vacant') {
      if (r && r.moveIn && r.moveIn > today) out.push({ id: row.id, status: 'reserved', rm_prospect_id: r.prospectId, reserved_move_in: r.moveIn, held_for: r.name, status_since: null });
      continue;
    }
    if (row.status !== 'reserved' || !row.reserved_move_in || row.reserved_move_in <= today) continue;
    if (!r) { out.push({ id: row.id, status: 'vacant', rm_prospect_id: null, reserved_move_in: null, held_for: null, status_since: null }); continue; }
    if (r.prospectId !== row.rm_prospect_id || r.moveIn !== row.reserved_move_in || (r.name && r.name !== row.held_for)) {
      out.push({ id: row.id, status: 'reserved', rm_prospect_id: r.prospectId, reserved_move_in: r.moveIn, held_for: r.name ?? row.held_for });
    }
  }
  return out;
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
 * The property is the building part whose street address the unit's is (`partFor`, the foundation's
 * `partForStreet`, owner Dec 16 2026: a unit sits in its building, not in the condo or the block above it),
 * by the unit's address, else by the building found; else the property the building row names.
 * Null when no portal property is tied to the unit's Rent Manager property.
 */
export function placeUnit(unit: { location_id: number; rm_property_id: number; name: string; street: string | null },
  props: PortalProperty[], buildings: PortalBuilding[], partFor?: (topId: string, street: string | null) => string | null): Placement | null {
  const top = props.find((p) => p.rm_location_id === unit.location_id && p.rm_property_id === unit.rm_property_id && !p.parent_property_id);
  if (!top) return null;
  const family = new Set([top.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of props) if (p.parent_property_id && family.has(p.parent_property_id) && !family.has(p.id)) { family.add(p.id); grew = true; }
  }
  const mine = buildings.filter((b) => family.has(b.property_id) && /^\d/.test(b.name.trim()));
  // The part a street is in, never the Rent Manager property itself (that is the last resort below).
  const part = (st: string | null) => { const p = partFor?.(top.id, st) ?? null; return p && p !== top.id ? p : null; };
  const street = normStreet(unit.street);
  if (street) {
    const hit = mine.map((b) => ({ b, n: normStreet(b.name) }))
      .filter(({ n }) => n && (street === n || street.startsWith(`${n} `)))
      .sort((a, b) => b.n.length - a.n.length)[0];
    if (hit) return { property_id: part(unit.street) ?? part(hit.b.name) ?? hit.b.property_id, building_id: hit.b.id, how: 'address' };
    const byPart = part(unit.street);
    if (byPart) return { property_id: byPart, building_id: null, how: 'address' };
  }
  const num = /^(\d+)\s*-/.exec(unit.name.trim())?.[1];
  if (num) {
    const hits = mine.filter((b) => normStreet(b.name).split(' ')[0] === num);
    if (hits.length === 1) return { property_id: part(hits[0].name) ?? hits[0].property_id, building_id: hits[0].id, how: 'unit name' };
  }
  return { property_id: top.id, building_id: null, how: 'property' };
}

/** Between short facts: a non-breaking space before the dot, so a wrapped line never starts with "·" (check:layout). */
export const SEP = '\u00a0· ';

/* ------------------------------------------------------------------ what kind of unit, and its size */

export type UnitType = { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean; heat: boolean | null };

const NUM = String.raw`(\d+(?:\.\d+)?)`;
/** Rent Manager's words for a unit that is not an apartment. Checked in the type's name, its comment and the unit's own name. */
const NOT_HOMES: [UnitKind, RegExp][] = [
  ['commercial', /\b(stores?|retail|commercial|office|ofce|shop|restaurant|laundromat)\b/],
  ['parking', /\b(garages?|parking|carport)\b/],
  ['storage', /\b(storage|locker)\b/],
];

/** Lower case, with the ways a half is written ("1 and a half", "1½") as .5. */
function plainType(s: string | null | undefined): string {
  return String(s ?? '').toLowerCase().replace(/½/g, '.5')
    .replace(/\b(\d+)\s*(?:and|&)\s*(?:a\s+)?half\b/g, '$1.5').replace(/\bone\s+and\s+(?:a\s+)?half\b/g, '1.5')
    .replace(/\b(\d+)\s*-\s*(?:1\/2|half)\b/g, '$1.5')
    // "1Bed/a Bath", "one bath", "Two Bedrooms": a number written as a word.
    .replace(/\b(a|an|one|single|two|three|four|five|six)\s*(?=(?:bd|bds|bdr|bdrm|bdrms|bed|beds|bedroom|bedrooms|ba|bth|bath|baths|bathroom|bathrooms|brs?)\b)/g,
      (_m, w: string) => `${NUMBER_WORDS[w]} `);
}
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/**
 * What a type's name or comment says about beds and baths. Each location names its types its own way:
 *   "2/1", "3/1.5", "1/1 CF"            beds/baths
 *   "2Bd/1BR", "1Bed/ 1 bath", "3bd/2br"  BR is the bath when Bd is the bedroom (one location's habit)
 *   "1br w den"                        BR alone is the bedroom
 *   "1 Bedroom 1 Bath", "2 Bdrm"       spelled out
 *   "Studio", "Efficiency"             no bedroom
 *   "1 and a half Bath"                1.5 baths
 * A text that says nothing ("Apartment", "TBD", a street name) gives nulls.
 */
export function parseTypeText(text: string | null | undefined): { beds: number | null; baths: number | null; studio: boolean; den: boolean } {
  const t = plainType(text);
  const out = { beds: null as number | null, baths: null as number | null, studio: /\b(studio|efficiency|eff)\b/.test(t), den: /\bden\b/.test(t) };
  if (!t.trim()) return out;
  const slash = new RegExp(String.raw`^\s*${NUM}\s*/\s*${NUM}\b`).exec(t);
  if (slash) { out.beds = Number(slash[1]); out.baths = Number(slash[2]); }
  const bd = new RegExp(String.raw`${NUM}\s*(?:bd|bds|bdr|bdrm|bdrms|bed|beds|bedroom|bedrooms)\b`).exec(t);
  const ba = new RegExp(String.raw`${NUM}\s*(?:ba|bth|bath|baths|bathroom|bathrooms)\b`).exec(t);
  const br = new RegExp(String.raw`${NUM}\s*brs?\b`).exec(t);
  if (bd) out.beds = Number(bd[1]);
  if (ba) out.baths = Number(ba[1]);
  if (br) {
    // "2Bd/1BR": with a Bd already, BR is the bathroom; "1br w den": alone, it is the bedroom.
    if (bd && out.baths === null) out.baths = Number(br[1]);
    else if (!bd && out.beds === null) out.beds = Number(br[1]);
  }
  if (out.studio && out.beds === null) out.beds = 0;
  return out;
}

/**
 * A unit's kind, bedrooms and bathrooms, from everything Rent Manager says about it, most specific
 * first:
 *   1. the words of its type's name, then the type's comment (one location keeps the size only in the
 *      comment: a type named "SV07" with "2Bd 1Br");
 *   2. the unit's own Bedrooms and Bathrooms;
 *   3. the type's own Bedrooms and Bathrooms (often 0 and 0, or wrong: a "1/1" type set to 2 beds).
 * Rules on top (owner, Dec 7 2026):
 *   - a store, office, garage or storage unit is not an apartment: no bedrooms, and it is never offered
 *     to renters as one;
 *   - every apartment has a bathroom, a studio too: 0 baths is read as 1;
 *   - a studio has no bedroom, whatever a field says; "Studio" with "1Bed/1bath" is a 1 bedroom (the
 *     name's numbers win over the word);
 *   - 0 beds and 0 baths in a field, with no word for it, is a blank field, not a studio;
 *   - half a bedroom ("1.5Bd") is a bedroom and a den.
 */
export function readUnitType(type: { name?: string | null; comment?: string | null; beds?: any; baths?: any } | null,
  unit: { name?: string | null; beds?: any; baths?: any }): UnitType {
  const n = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const typeName = String(type?.name ?? ''), comment = String(type?.comment ?? '');
  const words = plainType(`${typeName} ${comment}`);
  const unitName = plainType(unit.name);
  const a = parseTypeText(typeName), b = parseTypeText(comment);
  // The type's name and the unit's name say what it is; the comment only when it gives no size (a
  // comment like "2 bed with a garage" is still an apartment).
  const sized = a.beds !== null || b.beds !== null || a.studio || b.studio;
  const kind = (NOT_HOMES.find(([, re]) => re.test(plainType(typeName)) || re.test(unitName) || (!sized && re.test(plainType(comment))))?.[0]) ?? 'residential';
  const heat = /\bheat(?:\s+and\s+hot\s+water)?\s+(?:is\s+)?incl/.test(words) || /\bheat\s+included\b/.test(words) ? true
    : /\bcold\s+flat\b|\bcf\b|\bno\s+heat\b|\btenant\s+pays\s+heat\b/.test(words) ? false : null;
  const den = a.den || b.den;
  if (kind !== 'residential') {
    const baths = a.baths ?? b.baths ?? n(unit.baths) ?? n(type?.baths);
    return { kind, bedrooms: null, bathrooms: baths && baths > 0 ? baths : null, den: false, heat };
  }
  // A pair of fields both 0 is a field nobody filled in, unless a word says studio.
  const field = (beds: number | null, baths: number | null) => (beds === 0 && (baths ?? 0) === 0 ? { beds: null, baths: null } : { beds, baths });
  const u = field(n(unit.beds), n(unit.baths)), t = field(n(type?.beds), n(type?.baths));
  let beds = a.beds ?? b.beds ?? u.beds ?? t.beds;
  let baths = a.baths ?? b.baths ?? u.baths ?? t.baths;
  let halfRoom = false;
  if (beds !== null && !Number.isInteger(beds)) { beds = Math.floor(beds); halfRoom = true; }
  if (beds === null && (a.studio || b.studio)) beds = 0;
  if (baths === null || baths <= 0) baths = 1;
  return { kind, bedrooms: beds, bathrooms: baths, den: den || halfRoom, heat };
}

/**
 * What a Rent Manager unit type is by itself, before any unit: the portal unit type it matches. A type
 * that says nothing about its size ("Apartment", "TBD", a street) has no bedrooms or bathrooms here, and
 * each of its units keeps its own.
 */
export function readTypeAlone(type: { name?: string | null; comment?: string | null; beds?: any; baths?: any }):
  { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean } {
  const t = readUnitType(type, { name: '', beds: null, baths: null });
  const sized = t.kind !== 'residential' || t.bedrooms !== null;
  return { kind: t.kind, bedrooms: t.bedrooms, bathrooms: sized ? t.bathrooms : null, den: t.den };
}

/** What the team set a Rent Manager type to on the Units page, in place of what the reader made of it. */
export type TypeChoice = { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean; unitsOwn: boolean };

/**
 * A unit's kind and size once the team's choice for its type is applied: the team's kind always; for an
 * apartment, the team's size, or each unit's own Bedrooms and Bathrooms when the team said the type
 * covers units of different sizes. Heat stays as the type's words say.
 */
export function applyTypeChoice(t: UnitType, c: TypeChoice | null | undefined, unit: { name?: string | null; beds?: any; baths?: any }): UnitType {
  if (!c) return t;
  if (c.kind !== 'residential') return { ...t, kind: c.kind, bedrooms: null, den: false, bathrooms: c.bathrooms && c.bathrooms > 0 ? c.bathrooms : null };
  if (c.unitsOwn) { const own = readUnitType(null, unit); return { ...t, kind: 'residential', bedrooms: own.bedrooms, bathrooms: own.bathrooms, den: false }; }
  return { ...t, kind: 'residential', bedrooms: c.bedrooms ?? t.bedrooms, bathrooms: c.bathrooms && c.bathrooms > 0 ? c.bathrooms : 1, den: c.den };
}

/** "2 bd + den · 1 ba", "Studio · 1 ba", "Store or office", or that each unit keeps its own size. */
export function typeLabel(c: { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean; unitsOwn?: boolean }): string {
  if (c.kind !== 'residential') return kindLabel(c.kind);
  if (c.unitsOwn || c.bedrooms === null) return 'Each unit’s own size';
  return unitShape({ kind: 'residential', bedrooms: c.bedrooms, bathrooms: c.bathrooms ?? 1, den: c.den, sqft: null });
}

/* ------------------------------------------------------------------ a unit status (off the market, or being made ready) */

/** One of a location's unit status types ("Make Ready", "Down", "Unrentable"), with Rent Manager's own flags. */
export type StatusType = { id: number; name: string; description: string | null; isVacant: boolean };

/**
 * A unit Rent Manager has put in a unit status: a status type Rent Manager marks as vacant (Make Ready, a
 * turn) is a vacant unit being made ready, still offered; any other (Down, Unrentable, Inactive,
 * Construction, Storage, Remodel) is off the market, with its name as the reason.
 */
export function readUnitStatus(occ: any, statuses: any[] | null | undefined, types: Map<number, StatusType>):
  { ready: boolean; reason: string | null; note: string | null; until: string | null } | null {
  if (!occ || occ.OccupancyType !== 'CurrentUnitStatus') return null;
  const own = (Array.isArray(statuses) ? statuses : []).find((s) => Number(s?.UnitStatusID) === Number(occ.UnitStatusID));
  const type = own ? types.get(Number(own.UnitStatusTypeID)) : undefined;
  const reason = type ? (type.description && type.description.length <= 40 && type.description !== type.name ? type.description : type.name) : null;
  return { ready: !!type?.isVacant, reason, note: own?.Comment ? String(own.Comment).trim().slice(0, 200) || null : null, until: day(own?.ToDate) };
}

/** "2 bd · 1 ba · 775 sq ft", from what Rent Manager has. */
export function unitShape(u: { bedrooms: number | null; bathrooms: number | null; sqft: number | null; den?: boolean | null; kind?: UnitKind | null }): string {
  const parts: string[] = [];
  if (u.kind && u.kind !== 'residential') parts.push(kindLabel(u.kind));
  else if (u.bedrooms !== null && u.bedrooms !== undefined) parts.push(u.bedrooms === 0 ? 'Studio' : `${u.bedrooms} bd${u.den ? ' + den' : ''}`);
  if (u.bathrooms !== null && u.bathrooms !== undefined) parts.push(`${u.bathrooms} ba`);
  if (u.sqft) parts.push(`${u.sqft.toLocaleString('en-US')} sq ft`);
  return parts.join(SEP);
}

/** A Rent Manager unit, read with the embeds lib/leasing-units.ts asks for, as a row of leasing_units. */
export function unitRow(u: any, location_id: number, today: string, types: Map<number, StatusType> = new Map(),
  choices: Map<number, TypeChoice> = new Map()) {
  let st = unitStatus(u.CurrentOccupancyStatus, today);
  const us = readUnitStatus(u.CurrentOccupancyStatus, u.UnitStatuses, types);
  // A unit being made ready is vacant: it can be shown and offered.
  if (us?.ready) st = { ...st, status: 'vacant' };
  const addr = u.PrimaryAddress && typeof u.PrimaryAddress === 'object' ? u.PrimaryAddress : null;
  const num = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const typeId = num(u.UnitType?.UnitTypeID ?? u.UnitTypeID);
  const own = { name: u.Name, beds: u.Bedrooms, baths: u.Bathrooms };
  const t = applyTypeChoice(readUnitType(u.UnitType ? { name: u.UnitType.Name, comment: u.UnitType.Comment, beds: u.UnitType.Bedrooms, baths: u.UnitType.Bathrooms } : null, own),
    typeId === null ? null : choices.get(typeId), own);
  return {
    rm_location_id: location_id,
    rm_unit_id: Number(u.UnitID),
    rm_property_id: Number(u.PropertyID),
    name: String(u.Name ?? u.UnitID).trim(),
    street: addr?.Street ? String(addr.Street).trim() : null,
    city: addr?.City ? String(addr.City).trim() : null,
    state: addr?.State ? String(addr.State).trim() : null,
    zip: addr?.PostalCode ? String(addr.PostalCode).trim() : null,
    rm_unit_type_id: typeId,
    unit_type: u.UnitType?.Name ? String(u.UnitType.Name).trim() : null,
    unit_type_note: u.UnitType?.Comment ? String(u.UnitType.Comment).trim() || null : null,
    kind: t.kind,
    bedrooms: t.bedrooms,
    bathrooms: t.bathrooms,
    den: t.den,
    heat_included: t.heat,
    sqft: num(u.SquareFootage) || null,
    rent_cents: currentRentCents(u.MarketRent, today),
    status: st.status,
    status_since: st.since,
    notice_date: st.notice,
    move_out_date: st.moveOut,
    rm_status: us?.reason ?? null,
    rm_status_note: us?.note ?? null,
    rm_status_until: us?.until ?? null,
    // Who it is held for: the prospect's ID here, their name filled in by the read (lib/leasing-units.ts).
    rm_prospect_id: st.status === 'reserved' ? st.prospect ?? null : null,
  };
}
