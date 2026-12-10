/**
 * Inventory: what the portal reads from Rent Manager (it never writes here). Server-only, called by the
 * watch job (app/api/cron/inventory-watch) and Setup's "Read Rent Manager now", after their own checks.
 *
 * - Units: every unit of every property the portal has, from that property's own location, so the field can
 *   pick "73-C06" and the run can bill it. A unit no longer in Rent Manager is kept (its history needs it)
 *   but marked gone, and offered no more.
 * - Setup: one row per location for its accounts, made the first time the location is seen.
 * - Paid: the invoices and bills the portal posted are read back, and marked paid when Rent Manager says so
 *   (ePay makes the deposits; a person prints the checks).
 */
import { rmConfigured, withRm } from '@/lib/rm-client';

export async function readUnits(db: any): Promise<{ units: number; gone: number; locations: number }> {
  if (!rmConfigured()) throw new Error('Rent Manager isn’t set up on the server.');
  const { data: props } = await db.from('properties').select('id, rm_location_id, rm_property_id').not('rm_property_id', 'is', null);
  const byLoc = new Map<number, Map<number, string>>();
  for (const p of props ?? []) {
    if (!byLoc.has(p.rm_location_id)) byLoc.set(p.rm_location_id, new Map());
    byLoc.get(p.rm_location_id)!.set(p.rm_property_id, p.id);
  }
  let units = 0;
  let gone = 0;
  await withRm(async (rm) => {
    const { data: locs } = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
    for (const l of (Array.isArray(locs) ? locs : [])) {
      const id = Number(l.LocationID ?? l.ID);
      if (byLoc.has(id)) await db.from('inventory_rm_map').upsert({ location_id: id, location_name: String(l.Name ?? `Location ${id}`) },
        { onConflict: 'location_id', ignoreDuplicates: true });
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
  });
  return { units, gone, locations: byLoc.size };
}

/** Marks the posted invoices and bills that Rent Manager shows as fully paid. */
export async function readPaid(db: any): Promise<number> {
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
  });
  return paid;
}
