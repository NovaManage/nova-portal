import { buildFoundation, type LevelsAs, type Foundation, type FoundationGroup, type FoundationProperty, type FoundationRm, type ModuleExclusion, type FoundationStreet } from '@/lib/property-foundation';

/**
 * The property foundation, read once (docs/property-foundation-plan.md): every portal property with its
 * parts, every active group with its members, and Rent Manager's locations and short codes. Read with
 * the person's own session, so it is what they may see (the property list, groups and Rent Manager's
 * list are readable by anyone signed in; a limited person's records are cut by row level security).
 *
 * Every module reads properties through this, never a query of its own (npm run check:properties).
 *
 * `tree` keeps every level a property (Insurance, which insures a condo or a block as one, and the
 * administration pages that edit the structure). Every other page leaves it out: there a level is a group
 * of the buildings under it (owner, Dec 16 2026), and its pickers offer Rent Manager properties and buildings.
 */
export async function loadPropertyFoundation(sb: any, opts: { tree?: boolean } = {}): Promise<Foundation> {
  const levels: LevelsAs = opts.tree ? 'properties' : 'groups';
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
    propertiesWithSource(sb, page),
    page<Omit<FoundationGroup, 'members'>>((f, t) => sb.from('property_groups').select('id, name, kind, active').order('id').range(f, t)),
    page<{ group_id: string; property_id: string }>((f, t) => sb.from('property_group_members').select('group_id, property_id').order('group_id').order('property_id').range(f, t)),
    page<FoundationRm>((f, t) => sb.from('rm_properties').select('location_id, property_id, location_name, short_name, name').order('location_id').order('property_id').range(f, t)),
  ]);
  const [exclusions, streets] = await Promise.all([moduleExclusions(sb), propertyStreets(sb)]);
  const by = new Map<string, string[]>();
  for (const m of members) by.set(m.group_id, [...(by.get(m.group_id) ?? []), m.property_id]);
  return buildFoundation(props, groups.map((g) => ({ ...g, members: by.get(g.id) ?? [] })), rm, exclusions, streets, { levels });
}

/**
 * The property list with where each comes from (properties.source, 2027-01-29-shared-insurance-properties.sql),
 * its status and what it counts under (properties.status, counts_under_id, 2027-01-30-shared-property-status.sql).
 * Before those migrations the columns aren't there (42703): read the most this database has, so no page fails
 * on the order the code and the migrations go live in.
 */
async function propertiesWithSource(sb: any, page: <T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>) => Promise<T[]>) {
  const base = 'id, name, parent_property_id, rm_location_id, rm_property_id, active';
  let cols = base;
  for (const extra of [', source, status, counts_under_id', ', source', '']) {
    const probe = await sb.from('properties').select(`${base}${extra}`).limit(1);
    if (!probe.error) { cols = `${base}${extra}`; break; }
    if (probe.error.code !== '42703' && !/source|status|counts_under_id/.test(String(probe.error.message))) {
      throw new Error(`The property list could not be read: ${probe.error.message}`);
    }
  }
  return page<FoundationProperty>((f, t) => sb.from('properties').select(cols).order('id').range(f, t));
}

/** Before its migration (2027-01-28-shared-property-structure.sql) the table isn't there: no streets, not a broken page. */
const missingTable = (error: any, table: string) => error?.code === '42P01' || error?.code === 'PGRST205'
  || (String(error?.message ?? '').includes(table) && /does not exist|could not find/i.test(String(error?.message ?? '')));

async function propertyStreets(sb: any): Promise<FoundationStreet[]> {
  const out: FoundationStreet[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('property_streets').select('property_id, street').order('id').range(from, from + 999);
    if (error) {
      if (missingTable(error, 'property_streets')) return [];
      throw new Error(`The parts' street addresses could not be read: ${error.message}`);
    }
    out.push(...((data ?? []) as FoundationStreet[]));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * What each module leaves out (module_exclusions, 2027-01-27-shared-module-exclusions.sql), as far as this
 * person may read it. Until that migration is applied the table isn't there, and nothing is left out
 * rather than every page failing; any other error stops the page like the rest of the foundation.
 */
async function moduleExclusions(sb: any): Promise<ModuleExclusion[]> {
  const out: ModuleExclusion[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('module_exclusions').select('module, property_id, rm_unit_id, unit_name')
      .order('id').range(from, from + 999);
    if (error) {
      if (missingTable(error, 'module_exclusions')) return [];
      throw new Error(`What each module leaves out could not be read: ${error.message}`);
    }
    out.push(...((data ?? []) as ModuleExclusion[]));
    if (!data || data.length < 1000) return out;
  }
}
