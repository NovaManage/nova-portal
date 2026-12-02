/**
 * Reads, from Rent Manager, what the commission check needs (lib/payroll-commission-rm.ts):
 * the run's units, their leases and lease terms, the move-in rent, GL 5003 bill lines on
 * them, and every location's move-outs around the period (for transfers).
 *
 * GET only, through the shared login (lib/rm-client withRm). Every call names its location,
 * and every id read is kept with the location it came from: a charge type, a GL account, a
 * unit or a tenant is never looked up in another location. Server only.
 */

import { withRm, type RmClient } from '@/lib/rm-client';
import {
  addDays, isRentType, type LineTarget, type RmBackBill, type RmLease, type RmLocationRead, type RmRentLine, type RmTerm,
} from '@/lib/payroll-commission-rm';

const d10 = (s: unknown) => { const t = String(s ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !t.startsWith('0001') ? t : null; };
const clean = (s: unknown) => String(s ?? '').trim();
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const lease = (l: any): RmLease => ({ leaseId: Number(l.LeaseID), tenantId: Number(l.TenantID), unitId: Number(l.UnitID ?? -1),
  propertyId: Number(l.PropertyID ?? -1), moveIn: d10(l.MoveInDate), moveOut: d10(l.MoveOutDate) });

/** How far back a GL 5003 line on a unit is looked for: longer than any tenancy we would bill again. */
const BACK_BILL_YEARS = 4;

export type RmReadResult = { reads: RmLocationRead[]; errors: string[]; locations: { id: number; name: string }[] };

export async function readCommissionRm(
  targets: LineTarget[], period: { startsOn: string; endsOn: string },
  /** Every Nova location (for transfers between them), id and name. */
  allLocations: { id: number; name: string }[],
): Promise<RmReadResult> {
  const errors: string[] = [];
  const byLoc = new Map<number, LineTarget[]>();
  for (const t of targets) if (t.rm && t.typeCode !== 'INS') byLoc.set(t.rm.locationId, [...(byLoc.get(t.rm.locationId) ?? []), t]);
  const from = addDays(period.startsOn, -75);
  const to = addDays(period.endsOn, 30);

  const reads = await withRm(async (rm) => {
    const out: RmLocationRead[] = [];
    for (const loc of allLocations) {
      try {
        out.push(await readLocation(rm, loc, byLoc.get(loc.id) ?? [], from, to, period));
      } catch (e: any) {
        errors.push(`${loc.name}: ${e?.message ?? String(e)}`);
      }
    }
    return out;
  }, { patient: true });
  return { reads, errors, locations: allLocations };
}

async function readLocation(rm: RmClient, loc: { id: number; name: string }, targets: LineTarget[], from: string, to: string,
  period: { startsOn: string; endsOn: string }): Promise<RmLocationRead> {
  const id = loc.id;
  const read: RmLocationRead = { locationId: id, locationName: loc.name, units: [], leases: [], terms: [], moveOuts: [],
    places: [], tenants: [], rents: [], backBills: [] };

  // Every location: who moved out around the period, so a move-in anywhere can be seen as a transfer.
  read.moveOuts = (await rm.getAll('Leases', id, { filters: `MoveOutDate,ge,${from};MoveOutDate,le,${to}`,
    fields: 'LeaseID,TenantID,UnitID,PropertyID,MoveInDate,MoveOutDate' })).map(lease).filter((l) => l.moveOut);

  const propertyIds = [...new Set(targets.map((t) => t.rm!.propertyId))];
  if (propertyIds.length) {
    read.units = (await rm.getAll('Units', id, { filters: `PropertyID,in,(${propertyIds.join(',')})`, fields: 'UnitID,Name,PropertyID' }))
      .map((u: any) => ({ unitId: Number(u.UnitID), name: clean(u.Name), propertyId: Number(u.PropertyID) }));
  }
  const wanted = new Set(targets.map((t) => `${t.rm!.propertyId}|${(t.unitName ?? t.code).trim().toLowerCase()}`));
  const unitIds = read.units.filter((u) => wanted.has(`${u.propertyId}|${u.name.toLowerCase()}`)).map((u) => u.unitId);

  for (const part of chunks(unitIds, 100)) {
    read.leases.push(...(await rm.getAll('Leases', id, { filters: `UnitID,in,(${part.join(',')})`,
      fields: 'LeaseID,TenantID,UnitID,PropertyID,MoveInDate,MoveOutDate' })).map(lease));
    read.terms.push(...(await rm.getAll('LeaseRenewals', id, { filters: `UnitID,in,(${part.join(',')})`,
      fields: 'LeaseRenewalID,ParentLeaseID,UnitID,StartDate,EndDate,CreateDate' }))
      .map((r: any): RmTerm => ({ leaseId: Number(r.ParentLeaseID), unitId: Number(r.UnitID), start: d10(r.StartDate),
        end: d10(r.EndDate), created: d10(r.CreateDate) })));
  }

  // The tenants this check speaks of: the latest in each unit, and everyone who moved out.
  const latest = new Map<number, RmLease>();
  for (const l of read.leases) {
    const cur = latest.get(l.unitId);
    if (l.moveIn && (!cur || String(l.moveIn) > String(cur.moveIn))) latest.set(l.unitId, l);
  }
  const movedIn = [...latest.values()].filter((l) => l.moveIn && l.moveIn >= addDays(period.startsOn, -45));
  const names = [...new Set([...latest.values()].map((l) => l.tenantId).concat(read.moveOuts.map((l) => l.tenantId)))];
  const withRent = new Set(movedIn.map((l) => l.tenantId));

  // Rent charge types by their own names, in this location only.
  const rentTypes = new Map<number, string>();
  if (withRent.size) {
    for (const c of await rm.getAll('ChargeTypes', id, { fields: 'ChargeTypeID,Name,Description' })) {
      if (isRentType(clean(c.Name), clean(c.Description))) rentTypes.set(Number(c.ChargeTypeID), clean(c.Description) || clean(c.Name));
    }
  }
  for (const part of chunks(names, 100)) {
    const rentPart = part.filter((t) => withRent.has(t));
    const rows = await rm.getAll('Tenants', id, { filters: `TenantID,in,(${part.join(',')})`, fields: 'TenantID,FirstName,LastName' });
    for (const t of rows) read.tenants.push({ tenantId: Number(t.TenantID), first: clean(t.FirstName), last: clean(t.LastName) });
    if (!rentPart.length) continue;
    const rich = await rm.getAll('Tenants', id, { filters: `TenantID,in,(${rentPart.join(',')})`,
      fields: 'TenantID,RecurringCharges', embeds: 'RecurringCharges' });
    for (const t of rich) {
      for (const c of (t.RecurringCharges ?? []) as any[]) {
        const type = rentTypes.get(Number(c.ChargeTypeID));
        if (!type) continue;
        read.rents.push({ tenantId: Number(t.TenantID), unitId: Number(c.UnitID ?? -1), amount: Number(c.Amount ?? 0),
          from: d10(c.FromDate), to: d10(c.ToDate), type } as RmRentLine);
      }
    }
  }

  // The move-outs' units and properties, by name, for saying where a transfer came from.
  const placeUnits = [...new Set(read.moveOuts.map((l) => l.unitId).filter((u) => u > 0))];
  const unitName = new Map<number, string>(read.units.map((u) => [u.unitId, u.name]));
  for (const part of chunks(placeUnits.filter((u) => !unitName.has(u)), 100)) {
    for (const u of await rm.getAll('Units', id, { filters: `UnitID,in,(${part.join(',')})`, fields: 'UnitID,Name' })) {
      unitName.set(Number(u.UnitID), clean(u.Name));
    }
  }
  const propName = new Map<number, string>();
  if (read.moveOuts.length) {
    for (const p of await rm.getAll('Properties', id, { fields: 'PropertyID,ShortName,Name' })) {
      propName.set(Number(p.PropertyID), clean(p.ShortName) || clean(p.Name));
    }
  }
  read.places = read.moveOuts.map((l) => ({ unitId: l.unitId, unit: unitName.get(l.unitId) ?? `#${l.unitId}`,
    propertyId: l.propertyId, property: propName.get(l.propertyId) ?? '' }));

  // GL 5003 — Commission Expense — by its number here, then every bill line coded to it on these units.
  if (unitIds.length) {
    const gl = (await rm.getAll('GLAccounts', id, { filters: 'Reference,eq,5003', fields: 'GLAccountID,Reference' }))[0];
    if (gl) {
      const glId = Number(gl.GLAccountID);
      const since = addDays(period.startsOn, -365 * BACK_BILL_YEARS);
      const mine = new Set(unitIds);
      const bills = await rm.getAll('Bills', id, { filters: `BillDetails.GLAccountID,eq,${glId};PostDate,ge,${since}`,
        fields: 'BillID,PostDate,Comment,BillDetails', embeds: 'BillDetails' });
      for (const b of bills) {
        for (const d of (b.BillDetails ?? []) as any[]) {
          if (Number(d.GLAccountID) !== glId || !mine.has(Number(d.UnitID))) continue;
          read.backBills.push({ unitId: Number(d.UnitID), date: d10(d.PostDate) ?? d10(b.PostDate), amount: Number(d.Amount ?? 0),
            type: clean(d.Comment), bill: clean(b.Comment) } as RmBackBill);
        }
      }
    }
  }
  return read;
}
