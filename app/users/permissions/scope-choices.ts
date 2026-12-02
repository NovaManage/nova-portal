import type { ScopeChoices } from './PropertyScope';

/**
 * What a property limit can be made of, read with the signed-in person's own client: the portal's
 * properties, the property groups, and the Rent Manager locations as the morning read last found
 * them, with how many of their properties are in the portal (a location limit covers every one).
 * Permissions and People (an invitation's planned access) both read it here.
 */
export async function loadScopeChoices(sb: any): Promise<ScopeChoices> {
  const [props, groups, rmLinks] = await Promise.all([
    sb.from('properties').select('id, name, active, parent_property_id, rm_location_id, rm_property_id').order('name'),
    sb.from('property_groups').select('id, name, kind, active').order('name'),
    sb.from('rm_properties').select('location_id, property_id, location_name, is_property, gone_at'),
  ]);
  const inPortal = new Set((props.data ?? []).filter((p: any) => p.rm_property_id != null)
    .map((p: any) => `${p.rm_location_id}|${p.rm_property_id}`));
  const locs = new Map<number, { id: number; name: string; confirmed: number; total: number }>();
  for (const l of (rmLinks.data ?? []).filter((x: any) => x.is_property && !x.gone_at)) {
    const x = locs.get(l.location_id) ?? { id: l.location_id, name: l.location_name ?? `Location ${l.location_id}`, confirmed: 0, total: 0 };
    x.total++; if (inPortal.has(`${l.location_id}|${l.property_id}`)) x.confirmed++;
    locs.set(l.location_id, x);
  }
  return {
    properties: (props.data ?? []) as any,
    groups: ((groups.data ?? []) as any[]).filter((g) => g.id),
    locations: [...locs.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
