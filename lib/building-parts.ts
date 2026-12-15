/**
 * Which buildings become parts (owner, Dec 15 2026: buildings become parts; docs/property-foundation-plan.md,
 * phase 4). Pure, tested in scripts/test-property-foundation.mts. The migration and its dry run
 * (scripts/sql/2027-01-26-insurance-buildings-to-parts.sql, plan-2027-01-26-…) apply the same rule in SQL, and
 * the test-data seed applies it here; change all three together.
 *
 * In this order, for each building:
 *   hidden       a hidden building moves nowhere.
 *   folded       a building counted as part of another adds its units to that one.
 *   duplicate    its name only repeats its property's name or street, or, when the property is itself a part
 *                ("Parent - 211 Homestead"), the part's own words. A property named "117 Pine Street - 120
 *                Hillside Avenue" is one name, so its words after " - " count only on a part (live, Dec 15 2026).
 *   only         the property's one active building is the property itself, whatever it is called (live:
 *                "34 Willard" under 34 Willard Street, "69 Gillett Street" under Gillette).
 *   catch-all    a building of one unit or none whose name has no street number of its own, or a number range
 *                ("Federal Street", "Shultas Place", "9-31 Vine Street"): a bucket, not a building. With nothing
 *                pointing at it, it is dropped; otherwise it is left for the owner to decide.
 *   part         every other building: a part named "Property - building".
 */

export type PlanBuilding = {
  id: string; name: string; property_id: string; unit_count: number | null; active: boolean; part_of_id: string | null;
  /** How many records point at the building (Leasing units placed in it, buildings folded into it). */
  refs?: number;
};
export type PlanProperty = { id: string; name: string; street?: string | null; parent_property_id?: string | null };
export type PlanAction = 'hidden' | 'folded' | 'duplicate' | 'only' | 'catch-all dropped' | 'catch-all left' | 'part';
export type PlanRow = { id: string; action: PlanAction; partName: string | null; units: number };

/** Words compared without case, punctuation or the usual street abbreviations. */
export const buildingWords = (x: string | null | undefined): string => String(x ?? '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\bst\b/g, 'street').replace(/\bave\b/g, 'avenue').replace(/\brd\b/g, 'road').replace(/\bblvd\b/g, 'boulevard')
  .replace(/\bdr\b/g, 'drive').replace(/\s+/g, ' ').trim();

/** A bucket rather than a building: one unit or none, and no street number of its own (or a number range). */
export const isCatchAll = (name: string, units: number): boolean =>
  units <= 1 && (!/^\s*\d/.test(name) || /^\s*\d+\s*-\s*\d+/.test(name));

export function buildingPlan(buildings: PlanBuilding[], properties: PlanProperty[]): PlanRow[] {
  const prop = new Map(properties.map((p) => [p.id, p]));
  const folded = new Map<string, number>();
  for (const b of buildings) if (b.active && b.part_of_id) folded.set(b.part_of_id, (folded.get(b.part_of_id) ?? 0) + (b.unit_count ?? 0));
  const standing = new Map<string, number>();
  for (const b of buildings) if (b.active && !b.part_of_id) standing.set(b.property_id, (standing.get(b.property_id) ?? 0) + 1);
  return buildings.map((b) => {
    const p = prop.get(b.property_id)!;
    const units = (b.unit_count ?? 0) + (folded.get(b.id) ?? 0);
    const row = (action: PlanAction): PlanRow => ({ id: b.id, action, partName: action === 'part' ? `${p.name} - ${b.name}` : null, units });
    if (!b.active) return row('hidden');
    if (b.part_of_id) return row('folded');
    const n = buildingWords(b.name);
    const tail = p.parent_property_id ? buildingWords(p.name.replace(/^.* - /, '')) : null;
    if (n === buildingWords(p.name) || n === tail || (p.street && n === buildingWords(p.street))) return row('duplicate');
    if ((standing.get(b.property_id) ?? 0) === 1) return row('only');
    if (isCatchAll(b.name, units)) return row((b.refs ?? 0) > 0 ? 'catch-all left' : 'catch-all dropped');
    return row('part');
  });
}
