/**
 * Leasing: reading every property's units from Rent Manager (owner, Dec 7 2026). Server only.
 *
 * Every two hours in the office's day (pg_cron → /api/cron/leasing-units) and on "Read units now"
 * (the Units page), the portal reads each location's units for the portal's Rent Manager properties,
 * with their type, address, market rents and current occupancy, and the last move-out of each vacant
 * unit. GET only: nothing is written to Rent Manager. Each location is its own database: a unit is its
 * location and UnitID together, and each is placed only among its own property's parts and buildings.
 *
 * A unit Rent Manager no longer lists is marked gone, never deleted, so the team's facts about it are
 * kept. A location that can't be read is left as it was, never marked gone.
 *
 * Runs with the service-role client: the cron route checks CRON_SECRET, and the button's server action
 * checks leasing.read_units before calling it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { withRm, rmConfigured } from '@/lib/rm-client';
import { todayNY } from '@/lib/dates';
import { readAll } from '@/lib/supabase/read-all';
import { locatePlaces, savePlaces } from '@/lib/leasing-places';
import { applyReservations, reconcileReservations, placeUnit, readTypeAlone, reservationOf, unitRow, type Reservation, type PortalBuilding, type PortalProperty, type StatusType, type TypeChoice } from '@/lib/leasing-units-core';
import type { Result as Done } from '@/lib/actions';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { partForStreet } from '@/lib/property-foundation';

export type UnitCounts = { locations: number; units: number; vacant: number; reserved: number; gone: number;
  unplaced: number; byName: number; problems: string[] };
/** The shared answer (lib/actions.ts) with what was read; `setup` when it isn't set up yet. */
export type UnitReadResult = (Done & { ok: true; counts: UnitCounts }) | (Done & { ok: false; setup?: boolean });

const FIELDS = 'UnitID,PropertyID,UnitTypeID,Name,Bedrooms,Bathrooms,SquareFootage,UnitType,PrimaryAddress,MarketRent,CurrentOccupancyStatus,UnitStatuses';
const EMBEDS = 'UnitType,PrimaryAddress,MarketRent,CurrentOccupancyStatus,UnitStatuses';

const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export async function readLeasingUnits(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; by?: string | null; now?: Date }): Promise<UnitReadResult> {
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).', setup: true };
  const now = o.now ?? new Date();
  const today = todayNY(now);
  let foundation: Awaited<ReturnType<typeof loadPropertyFoundation>>;
  try { foundation = await loadPropertyFoundation(db); } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
  const { data: blds, error: be } = await db.from('buildings').select('id, property_id, name, active');
  if (be) return { ok: false, error: `The portal's buildings could not be read: ${be.message}` };
  // The portal's properties from the one foundation: a Rent Manager property with its own tie, each part under it.
  const portal: PortalProperty[] = foundation.properties.filter((n) => n.active).map((n) => ({ id: n.id, parent_property_id: n.parentId,
    rm_location_id: n.isPart ? null : n.locationId, rm_property_id: n.rmPropertyId }));
  const buildings = (blds ?? []).filter((b: any) => b.active !== false) as PortalBuilding[];
  const tops = portal.filter((p) => !p.parent_property_id && p.rm_location_id && p.rm_property_id);
  const byLocation = new Map<number, number[]>();
  for (const p of tops) byLocation.set(p.rm_location_id!, [...(byLocation.get(p.rm_location_id!) ?? []), p.rm_property_id!]);
  if (!byLocation.size) return { ok: false, error: 'No portal property is tied to Rent Manager yet.', setup: true };

  const { data: run } = await db.from('leasing_unit_reads')
    .insert({ trigger: o.trigger, by: o.by ?? null, status: 'running', started_at: now.toISOString() }).select('id').single();
  const counts: UnitCounts = { locations: 0, units: 0, vacant: 0, reserved: 0, gone: 0, unplaced: 0, byName: 0, problems: [] };
  const finish = async (status: 'done' | 'failed', error: string | null) => {
    if (run) await db.from('leasing_unit_reads').update({ status, error, counts, finished_at: new Date().toISOString() }).eq('id', run.id);
  };

  try {
    const seenAt = new Date().toISOString();
    await withRm(async (rm) => {
      for (const [loc, propertyIds] of byLocation) {
        let raw: any[] = [];
        try {
          for (const ids of chunks(propertyIds, 100)) {
            raw.push(...await rm.getAll('Units', loc, { fields: FIELDS, embeds: EMBEDS, filters: `PropertyID,in,(${ids.join(',')})` }));
          }
        } catch (e: any) {
          counts.problems.push(`Location ${loc} could not be read (${String(e?.message ?? e).slice(0, 160)}); its units were left as they were.`);
          continue;
        }
        // The location's own unit status types (Make Ready, Down, Unrentable...): their IDs mean nothing elsewhere.
        const types = new Map<number, StatusType>();
        try {
          for (const t of await rm.getAll('UnitStatusTypes', loc, {})) {
            types.set(Number(t.UnitStatusTypeID), { id: Number(t.UnitStatusTypeID), name: String(t.Name ?? '').trim(),
              description: t.Description ? String(t.Description).trim() : null, isVacant: t.IsVacant === true });
          }
        } catch (e: any) {
          counts.problems.push(`Location ${loc}: unit status types could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
        }
        const choices = await readUnitTypes(db, rm, loc, seenAt, counts);
        // Every reservation in the location, from its prospects (owner, Dec 29 2026): Rent Manager shows a reservation on
        // the unit only from its move-in day, so a future one is found here. A year back is enough to find the move-in of
        // every reservation Rent Manager already shows.
        const held: Reservation[] = [];
        try {
          const since = new Date(Date.parse(`${today}T12:00:00Z`) - 400 * 86_400_000).toISOString().slice(0, 10);
          for (const p of await rm.getAll('Prospects', loc, { fields: 'ProspectID,Name,FirstName,LastName,ReservedUnitID,ReservedMoveIn,ProspectStatus',
            filters: `ReservedUnitID,gt,0;ReservedMoveIn,ge,${since}` })) {
            const r = reservationOf(p);
            if (r) held.push(r);
          }
        } catch (e: any) {
          counts.problems.push(`Location ${loc}: reservations could not be read (${String(e?.message ?? e).slice(0, 120)}); units reserved for a later move-in show as vacant until the next read.`);
        }
        const rows = applyReservations(raw.map((u) => unitRow(u, loc, today, types, choices)), held, today);

        // The last move-out of each vacant unit, from its own location's leases.
        const vacantIds = rows.filter((r) => r.status === 'vacant').map((r) => r.rm_unit_id);
        const lastOut = new Map<number, string>();
        try {
          for (const ids of chunks(vacantIds, 150)) {
            const leases = await rm.getAll('Leases', loc, { fields: 'UnitID,MoveOutDate', filters: `UnitID,in,(${ids.join(',')})` });
            for (const l of leases) {
              const d = typeof l.MoveOutDate === 'string' ? l.MoveOutDate.slice(0, 10) : null;
              if (d && d > '1900-01-01' && d <= today && (!lastOut.has(Number(l.UnitID)) || lastOut.get(Number(l.UnitID))! < d)) lastOut.set(Number(l.UnitID), d);
            }
          }
        } catch (e: any) {
          counts.problems.push(`Location ${loc}: move-out dates could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
        }

        // Who each held unit is held for (owner, Dec 16 2026): the prospect's name, from this location's own prospects.
        const heldFor = new Map<number, string>();
        for (const r of rows) if (r.rm_prospect_id && r.reserved_name) heldFor.set(r.rm_prospect_id, r.reserved_name);
        const prospectIds = [...new Set(rows.map((r) => r.rm_prospect_id).filter((p): p is number => !!p && !heldFor.has(p)))];
        try {
          for (const ids of chunks(prospectIds, 150)) {
            for (const p of await rm.getAll('Prospects', loc, { fields: 'ProspectID,Name,FirstName,LastName', filters: `ProspectID,in,(${ids.join(',')})` })) {
              const name = String(p.Name ?? [p.FirstName, p.LastName].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
              if (name) heldFor.set(Number(p.ProspectID), name);
            }
          }
        } catch (e: any) {
          counts.problems.push(`Location ${loc}: the names of prospects holding units could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
        }

        const out: any[] = [];
        for (const r of rows) {
          const place = placeUnit({ location_id: loc, rm_property_id: r.rm_property_id, name: r.name, street: r.street }, portal, buildings,
            (top, st) => partForStreet(foundation, top, st));
          if (!place) { counts.unplaced++; continue; }
          if (place.how === 'unit name') counts.byName++;
          const { reserved_name: _n, ...row } = r;
          out.push({ ...row, property_id: place.property_id, building_id: place.building_id, placed_by: place.how,
            last_move_out: r.status === 'vacant' ? lastOut.get(r.rm_unit_id) ?? null : null, seen_at: seenAt, gone_at: null,
            held_for: r.rm_prospect_id ? heldFor.get(r.rm_prospect_id) ?? null : null });
          if (r.status === 'vacant') counts.vacant++;
          if (r.status === 'reserved') counts.reserved++;
        }
        // Where each unit is (owner, Dec 10 2026): its building's place, else its property's.
        const portalByRm = new Map(tops.filter((p) => p.rm_location_id === loc).map((p) => [p.rm_property_id!, p.id] as [number, string]));
        const placed = await savePlaces(db, rm, loc, propertyIds, portalByRm, out, seenAt, counts.problems);
        for (const part of chunks(placed, 500)) {
          const { error } = await db.from('leasing_units').upsert(part, { onConflict: 'rm_location_id,rm_unit_id' });
          if (error) throw new Error(`The units could not be saved: ${error.message}`);
        }
        counts.units += out.length;
        counts.locations++;

        // Units of the properties just read that Rent Manager no longer lists.
        const { data: gone, error: ge } = await db.from('leasing_units').update({ gone_at: seenAt })
          .eq('rm_location_id', loc).in('rm_property_id', propertyIds).is('gone_at', null).lt('seen_at', seenAt).select('id');
        if (ge) throw new Error(`Units no longer in Rent Manager could not be marked: ${ge.message}`);
        counts.gone += gone?.length ?? 0;
      }
    }, { patient: o.trigger === 'schedule' });
    // New places located (lat/lng) a few at a time; the rest on the next read.
    const where = await locatePlaces(db, { max: 25, until: Date.now() + 45_000 });
    if (where.error) counts.problems.push(`Places could not be located: ${where.error}`);
    else if (where.missed) counts.problems.push(`${where.missed} place${where.missed === 1 ? '' : 's'} couldn’t be located; place ${where.missed === 1 ? 'it' : 'them'} on Units if it keeps happening.`);
    await finish('done', counts.problems.length ? counts.problems.join(' ') : null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await finish('failed', msg);
    return { ok: false, error: msg };
  }
}

/**
 * Every unit type of one location, kept in leasing_unit_types with what the reader makes of it (owner,
 * Dec 7 2026: each Rent Manager type matched to a portal unit type), and the team's choices for the
 * location's types to apply to its units. A location whose types can't be read keeps its list as it was
 * and its units are still read: the team's choices already saved still apply.
 */
async function readUnitTypes(db: SupabaseClient, rm: any, loc: number, seenAt: string, counts: UnitCounts): Promise<Map<number, TypeChoice>> {
  const num = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  try {
    const list = await rm.getAll('UnitTypes', loc, { fields: 'UnitTypeID,Name,Comment,Bedrooms,Bathrooms' });
    const rows = list.map((t: any) => {
      const name = String(t.Name ?? '').trim() || `Type ${t.UnitTypeID}`;
      const comment = t.Comment ? String(t.Comment).trim() || null : null;
      const r = readTypeAlone({ name, comment, beds: t.Bedrooms, baths: t.Bathrooms });
      return { rm_location_id: loc, rm_unit_type_id: Number(t.UnitTypeID), name, comment, rm_bedrooms: num(t.Bedrooms), rm_bathrooms: num(t.Bathrooms),
        read_kind: r.kind, read_bedrooms: r.bedrooms, read_bathrooms: r.bathrooms, read_den: r.den, seen_at: seenAt };
    });
    if (rows.length) {
      const { error } = await db.from('leasing_unit_types').upsert(rows, { onConflict: 'rm_location_id,rm_unit_type_id' });
      if (error) counts.problems.push(`Location ${loc}: its unit types could not be saved (${error.message.slice(0, 120)}).`);
    }
  } catch (e: any) {
    counts.problems.push(`Location ${loc}: its unit types could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
  }
  const { data } = await db.from('leasing_unit_types').select('rm_unit_type_id, team_kind, team_bedrooms, team_bathrooms, team_den, team_units_own')
    .eq('rm_location_id', loc).not('team_kind', 'is', null);
  return new Map((data ?? []).map((t: any) => [Number(t.rm_unit_type_id), { kind: t.team_kind, bedrooms: num(t.team_bedrooms),
    bathrooms: num(t.team_bathrooms), den: !!t.team_den, unitsOwn: !!t.team_units_own } as TypeChoice]));
}

/**
 * The quick reservations read (owner, Dec 30 2026: reservations both ways, "if someone removes the reservation from RM it
 * reflects in the portal too"): every ten minutes in the office's day (pg_cron → /api/cron/leasing-reservations), each
 * location's prospects that hold a unit, applied to the portal's vacant and reserved units by
 * `reconcileReservations`. GET only. A location that can't be read is left as it was; the full read every two hours
 * still settles everything else.
 */
export async function readReservations(db: SupabaseClient): Promise<Done & { counts?: { locations: number; changed: number; problems: string[] } }> {
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).' };
  const today = todayNY();
  const counts = { locations: 0, changed: 0, problems: [] as string[] };
  const { data, error } = await readAll<any>(() => db.from('leasing_units').select('id, rm_location_id, rm_unit_id, status, rm_prospect_id, reserved_move_in, held_for')
    .is('gone_at', null).in('status', ['vacant', 'reserved']).order('id'));
  if (error) return { ok: false, error: `The units could not be read: ${error.message}` };
  const byLoc = new Map<number, any[]>();
  for (const u of (data ?? []) as any[]) byLoc.set(Number(u.rm_location_id), [...(byLoc.get(Number(u.rm_location_id)) ?? []), u]);
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 400 * 86_400_000).toISOString().slice(0, 10);
  await withRm(async (rm) => {
    for (const [loc, rows] of byLoc) {
      try {
        const held: Reservation[] = [];
        for (const p of await rm.getAll('Prospects', loc, { fields: 'ProspectID,Name,FirstName,LastName,ReservedUnitID,ReservedMoveIn,ProspectStatus',
          filters: `ReservedUnitID,gt,0;ReservedMoveIn,ge,${since}` })) {
          const r = reservationOf(p);
          if (r) held.push(r);
        }
        for (const { id, ...patch } of reconcileReservations(rows, held, today)) {
          const { error: ue } = await db.from('leasing_units').update(patch).eq('id', id);
          if (ue) counts.problems.push(ue.message); else counts.changed++;
        }
        counts.locations++;
      } catch (e: any) {
        counts.problems.push(`Location ${loc}: reservations could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
      }
    }
  }, { patient: true });
  return { ok: true, message: `${counts.changed} unit${counts.changed === 1 ? '' : 's'} changed`, counts };
}
