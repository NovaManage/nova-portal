import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { formChoices } from '@/lib/property-foundation';
import { readAll } from '@/lib/supabase/read-all';
import type { ScopeChoices } from './PropertyScope';

/**
 * What a property limit can be made of, read with the signed-in person's own client. Permissions and
 * People (an invitation's planned access) both read it here.
 *
 *   - Properties come from the one property foundation, as every other property choice in the portal
 *     (owner, Dec 16 2026): each Rent Manager property with its parts folded under it, whole tree kept
 *     (`tree`), because a limit holds in every module, Insurance included, and the database takes a
 *     ticked property's parts at every depth (`private.scoped_property_ids_for`). Properties no longer
 *     managed stay on offer, and `keep` adds any a saved limit already names, so a limit always reads back
 *     as it was saved.
 *   - Portfolios and groups are every property group, inactive ones too (a saved limit may name one).
 *   - Rent Manager locations as the morning read last found them, with how many of their properties are
 *     in the portal (a location limit covers every one, now and later).
 */
export async function loadScopeChoices(sb: any, keep: Iterable<string> = []): Promise<ScopeChoices> {
  const [f, groups, rmLinks] = await Promise.all([
    loadPropertyFoundation(sb, { tree: true }),
    readAll(() => sb.from('property_groups').select('id, name, kind, active').order('name').order('id')),
    readAll(() => sb.from('rm_properties').select('location_id, property_id, location_name, is_property, gone_at')
      .order('location_id').order('property_id')),
  ]);
  const inPortal = new Set(f.properties.filter((p) => !p.isPart && p.rmPropertyId != null && p.locationId != null)
    .map((p) => `${p.locationId}|${p.rmPropertyId}`));
  const locs = new Map<number, { id: number; name: string; confirmed: number; total: number }>();
  for (const l of (rmLinks.data as any[]).filter((x) => x.is_property && !x.gone_at)) {
    const x = locs.get(l.location_id) ?? { id: l.location_id, name: l.location_name ?? `Location ${l.location_id}`, confirmed: 0, total: 0 };
    x.total++; if (inPortal.has(`${l.location_id}|${l.property_id}`)) x.confirmed++;
    locs.set(l.location_id, x);
  }
  return {
    properties: formChoices(f, { inactive: true, keep }),
    groups: (groups.data as any[]).filter((g) => g.id),
    locations: [...locs.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
