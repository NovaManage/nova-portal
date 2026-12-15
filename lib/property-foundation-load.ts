import { buildFoundation, type Foundation, type FoundationGroup, type FoundationProperty, type FoundationRm } from '@/lib/property-foundation';

/**
 * The property foundation, read once (docs/property-foundation-plan.md): every portal property with its
 * parts, every active group with its members, and Rent Manager's locations and short codes. Read with
 * the person's own session, so it is what they may see (the property list, groups and Rent Manager's
 * list are readable by anyone signed in; a limited person's records are cut by row level security).
 *
 * Every module reads properties through this, never a query of its own (npm run check:properties).
 */
export async function loadPropertyFoundation(sb: any): Promise<Foundation> {
  const page = async <T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> => {
    const out: T[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await q(from, from + 999);
      if (error) throw new Error(`The property list could not be read: ${error.message}`);
      out.push(...(data ?? []));
      if (!data || data.length < 1000) return out;
    }
  };
  const [props, groups, members, rm] = await Promise.all([
    page<FoundationProperty>((f, t) => sb.from('properties').select('id, name, parent_property_id, rm_location_id, rm_property_id, active').order('id').range(f, t)),
    page<Omit<FoundationGroup, 'members'>>((f, t) => sb.from('property_groups').select('id, name, kind, active').order('id').range(f, t)),
    page<{ group_id: string; property_id: string }>((f, t) => sb.from('property_group_members').select('group_id, property_id').order('group_id').order('property_id').range(f, t)),
    page<FoundationRm>((f, t) => sb.from('rm_properties').select('location_id, property_id, location_name, short_name, name').order('location_id').order('property_id').range(f, t)),
  ]);
  const by = new Map<string, string[]>();
  for (const m of members) by.set(m.group_id, [...(by.get(m.group_id) ?? []), m.property_id]);
  return buildFoundation(props, groups.map((g) => ({ ...g, members: by.get(g.id) ?? [] })), rm);
}
