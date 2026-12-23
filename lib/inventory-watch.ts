/**
 * Inventory: what the portal reads from Rent Manager (it never writes here). Server-only, called by the
 * watch job (app/api/cron/inventory-watch) and Setup's "Read Rent Manager now", after their own checks.
 *
 * - Units: every unit of every property the portal has, from that property's own location, so the field can
 *   pick "73-C06" and the run can bill it. A unit no longer in Rent Manager is kept (its history needs it)
 *   but marked gone, and offered no more.
 * - Setup: one row per location for its accounts, made the first time the location is seen; its name is
 *   Rent Manager's display name, kept current. A location left out of Inventory isn't read.
 * - Paid: the invoices and bills the portal posted are read back, and marked paid when Rent Manager says so
 *   (ePay makes the deposits; a person prints the checks).
 */
import { rmConfigured, withRm, type RmOpts } from '@/lib/rm-client';
import { locationName } from '@/lib/inventory-scope';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export async function readUnits(db: any, rmOpts: RmOpts = {}): Promise<{ units: number; gone: number; locations: number }> {
  if (!rmConfigured()) throw new Error('Rent Manager isn’t set up on the server.');
  const [foundation, { data: out }] = await Promise.all([
    loadPropertyFoundation(db),
    db.from('inventory_excluded').select('location_id').not('location_id', 'is', null),
  ]);
  // A location left out of Inventory (Setup › Places) isn't read: its units are kept as they were.
  const skip = new Set<number>((out ?? []).map((r: any) => Number(r.location_id)));
  const byLoc = new Map<number, Map<number, string>>();
  // Each Rent Manager property, from the one property foundation.
  const props = foundation.properties.filter((n) => n.rmPropertyId != null && n.locationId != null)
    .map((n) => ({ id: n.id, rm_location_id: n.locationId!, rm_property_id: n.rmPropertyId! }));
  for (const p of props) {
    if (skip.has(p.rm_location_id)) continue;
    if (!byLoc.has(p.rm_location_id)) byLoc.set(p.rm_location_id, new Map());
    byLoc.get(p.rm_location_id)!.set(p.rm_property_id, p.id);
  }
  let units = 0;
  let gone = 0;
  await withRm(async (rm) => {
    const { data: locs } = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
    for (const l of (Array.isArray(locs) ? locs : [])) {
      const id = Number(l.LocationID ?? l.ID);
      if (!byLoc.has(id)) continue;
      // The name people know (FriendlyName, "Carriage - Regency"), not the database's ("carriageregency"); kept
      // current on every read. A new location gets its row; an existing one only its name.
      const name = locationName(l, id);
      // Written only when it changed, so the change log isn't filled each morning.
      const { data: had } = await db.from('inventory_rm_map').select('location_name').eq('location_id', id).maybeSingle();
      if (!had) await db.from('inventory_rm_map').insert({ location_id: id, location_name: name });
      else if (had.location_name !== name) await db.from('inventory_rm_map').update({ location_name: name }).eq('location_id', id);
    }
    for (const [loc, propMap] of byLoc) {
      const rows = await rm.getAll('Units', loc, { fields: 'UnitID,Name,PropertyID' });
      const now = new Date().toISOString();
      const mine = rows.filter((u: any) => propMap.has(u.PropertyID)).map((u: any) => ({
        rm_location_id: loc, rm_unit_id: u.UnitID, rm_property_id: u.PropertyID, property_id: propMap.get(u.PropertyID), name: String(u.Name).trim(),
        seen_at: now, gone_at: null,
      }));
      for (let i = 0; i < mine.length; i += 500) {
        const { error } = await db.from('inventory_units').upsert(mine.slice(i, i + 500), { onConflict: 'rm_location_id,rm_unit_id' });
        if (error) throw new Error(`Units for location ${loc}: ${error.message}`);
      }
      units += mine.length;
      // Read whole (getAll refuses a partial list), so a unit not seen now is gone from Rent Manager.
      const { data: lost } = await db.from('inventory_units').update({ gone_at: now }).eq('rm_location_id', loc).lt('seen_at', now).is('gone_at', null).select('id');
      gone += lost?.length ?? 0;
    }
  }, rmOpts);
  return { units, gone, locations: byLoc.size };
}

/** Marks the posted invoices and bills that Rent Manager shows as fully paid. */
export async function readPaid(db: any, rmOpts: RmOpts = {}): Promise<number> {
  if (!rmConfigured()) return 0;
  const { data: open } = await db.from('inventory_rm_postings').select('id, kind, location_id, rm_id')
    .eq('state', 'posted').is('paid_at', null).in('kind', ['invoice', 'location_bill', 'vendor_bill']).not('rm_id', 'is', null).limit(100);
  if (!open?.length) return 0;
  let paid = 0;
  await withRm(async (rm) => {
    for (const p of open) {
      const path = p.kind === 'invoice' ? `Invoices/${p.rm_id}` : `Bills/${p.rm_id}`;
      const row = (await rm.request('GET', path, { locationId: p.location_id })).data;
      const r = Array.isArray(row) ? row[0] : row;
      if (r?.IsFullyAllocated) {
        await db.from('inventory_rm_postings').update({ paid_at: new Date().toISOString() }).eq('id', p.id);
        paid++;
      }
    }
  }, rmOpts);
  return paid;
}
