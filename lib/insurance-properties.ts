import { nodeOf, pickerChoices, type Foundation } from '@/lib/property-foundation';

/**
 * The properties Insurance's pickers offer (owner, Dec 15 2026: "Insurance shows any property it insures,
 * whatever its status"). Everything Insurance may use, from the shared foundation:
 *   - managed properties;
 *   - "Insurance only" ones, whether tied to Rent Manager (insured, not managed) or made by Insurance;
 *   - Nova's own (left out of every other module).
 * Plus `alsoIds`: anything a record already points at, such as a policy's own properties, so a property no
 * longer managed stays on the policy that covers it. Parts are labelled "Part — under Property".
 */
export type InsuranceChoice = { id: string; name: string; parent_property_id: string | null; insuranceOnly: boolean };

export function insurancePropertyChoices(f: Foundation, alsoIds: Iterable<string> = []): InsuranceChoice[] {
  const ids = new Set(pickerChoices(f, { module: 'insurance' }).map((c) => c.id));
  for (const id of alsoIds) if (id) ids.add(id);
  // The foundation's tree order, so each part follows its property.
  return f.properties.filter((p) => ids.has(p.id)).map((p) => ({
    id: p.id, name: p.label, parent_property_id: p.parentId,
    insuranceOnly: Boolean((nodeOf(f, p.id) as any)?.insuranceOnly || (nodeOf(f, p.id) as any)?.status === 'insurance_only'),
  }));
}
