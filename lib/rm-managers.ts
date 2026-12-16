/**
 * Who manages a unit, from Rent Manager only (portal consistency sweep B6, Dec 15 2026): the unit's own
 * "Property Manager" field where it has one, else the manager on its property. A property like
 * Carriage-Regency is split between managers by building, so the property alone cannot say whose
 * tenant it is. Never another section's setup (CLAUDE.md: Collections never reads Payroll's manager
 * assignments).
 *
 * Before this file it was worked out three ways: Collections' managersFor (lib/collections-rm.ts), the
 * Collections Dashboard's unitManager (lib/collections-dashboard.ts) and Compliance's move-out run
 * (lib/compliance-run.ts). Only two of them ignored Rent Manager's "not a valid …" placeholder, so the
 * same unit could have a manager on one page and none on another. Their move to this file is in
 * docs/portal-consistency-plan.md (B6 follow-ups).
 *
 * Each read names its location; a unit or property id from one location is never looked up in another.
 */
import type { RmClient } from '@/lib/rm-client';

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The unit's "Property Manager" field, or '' when it is empty or Rent Manager's "not a valid …" placeholder. */
export function unitPmField(unit: { UserDefinedValues?: Array<{ Name?: unknown; Value?: unknown }> | null }): string {
  const v = (unit.UserDefinedValues ?? []).find((x) => /^property\s*manager$/i.test(clean(x?.Name)));
  const name = clean(v?.Value);
  return /not a valid/i.test(name) ? '' : name;
}

/** The one rule: the unit's field, else the property's manager, else nobody (null). */
export const pmOf = (unitField: string | null | undefined, propertyManager: string | null | undefined): string | null =>
  clean(unitField) || clean(propertyManager) || null;

/**
 * Reads the managers of one location: the property managers always, and the units' field for the
 * units asked for (every unit when `unitIds` is left out). Returns the lookup `(unitId, propertyId)`.
 * A read that fails leaves that side empty rather than stop the caller, as the callers did before.
 */
export async function rmManagers(rm: Pick<RmClient, 'getAll'>, locationId: number, unitIds?: number[]) {
  const byProperty = new Map<number, string>();
  const byUnit = new Map<number, string>();
  try {
    for (const p of await rm.getAll('Properties', locationId, { fields: 'PropertyID,ManagerName' })) {
      const name = clean(p.ManagerName);
      if (name) byProperty.set(Number(p.PropertyID), name);
    }
  } catch { /* no property managers: the unit's field still answers */ }
  const read = async (filters?: string) => {
    for (const u of await rm.getAll('Units', locationId, { fields: 'UnitID,UserDefinedValues', embeds: 'UserDefinedValues', ...(filters ? { filters } : {}) })) {
      const name = unitPmField(u);
      if (name) byUnit.set(Number(u.UnitID), name);
    }
  };
  try {
    if (!unitIds) await read();
    else {
      const ids = [...new Set(unitIds.filter((x) => x > 0))];
      for (let i = 0; i < ids.length; i += 150) await read(`UnitID,in,(${ids.slice(i, i + 150).join(',')})`);
    }
  } catch { /* no unit fields: the property's manager still answers */ }
  return (unitId: number | null | undefined, propertyId: number | null | undefined): string | null =>
    pmOf(unitId ? byUnit.get(Number(unitId)) : null, propertyId ? byProperty.get(Number(propertyId)) : null);
}
