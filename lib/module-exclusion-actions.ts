'use server';

/**
 * Leaving a property (with its parts) or one Rent Manager unit out of one module, or bringing it back
 * (owner, Dec 15 2026; module_exclusions, 2027-01-27-shared-module-exclusions.sql). The one way every
 * module's setup page does it, so no module keeps an exclusion list of its own (check:properties
 * own-exclusion). Reading it is the property foundation's job (excludedFrom).
 *
 * Who: Edit on the property list, or on that module's own setup part (MODULE_EXCLUSION_WRITER, the same
 * parts as the database's private.module_exclusion_writer). Row level security decides it again, and the
 * change log records every change under Administration.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAny } from '@/lib/permissions/server';
import { EXCLUSION_MODULES, OUR_OWN, nodeOf, topOf as topOfNode, type ExclusionModule } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { MODULE_EXCLUSION_WRITER } from '@/lib/module-exclusions';
import type { Result } from '@/lib/actions';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readAll } from '@/lib/supabase/read-all';

export async function setModuleExclusion(module: ExclusionModule | typeof OUR_OWN, propertyId: string, leaveOut: boolean,
  unit: { rmUnitId: number; name?: string | null } | null = null, why: string | null = null): Promise<Result> {
  if (module !== OUR_OWN && !(EXCLUSION_MODULES as readonly string[]).includes(module)) return { ok: false, error: 'That is not a module.' };
  if (!propertyId) return { ok: false, error: 'Pick a property.' };
  if (unit && !(Number.isInteger(unit.rmUnitId) && unit.rmUnitId > 0)) return { ok: false, error: 'That is not a Rent Manager unit.' };
  const sb = await supabaseServer();
  // The company's own is set only from Permissions (Property ties); a single module's by its setup or the property list.
  const no = module === OUR_OWN ? await refusal(sb, MODULE_EXCLUSION_WRITER[OUR_OWN], 'edit')
    : await refusalAny(sb, [['insurance.lists.properties', 'edit'], [MODULE_EXCLUSION_WRITER[module], 'edit']]);
  if (no) return { ok: false, error: no };

  const which = (q: any) => {
    const r = q.eq('module', module).eq('property_id', propertyId);
    return unit ? r.eq('rm_unit_id', unit.rmUnitId) : r.is('rm_unit_id', null);
  };
  if (leaveOut) {
    const { error } = await sb.from('module_exclusions').insert({ module, property_id: propertyId,
      rm_unit_id: unit?.rmUnitId ?? null, unit_name: unit ? (unit.name ?? null) : null, why: why?.trim().slice(0, 500) || null });
    // Already left out (the unique index): nothing to do, and nothing went wrong.
    if (error && error.code !== '23505') return { ok: false, error: `It was not left out: ${error.message}` };
  } else {
    const { data, error } = await which(sb.from('module_exclusions').delete()).select('id');
    if (error) return { ok: false, error: `It was not brought back: ${error.message}` };
    // Row level security refuses a delete without an error: look again rather than claim it took.
    if (!data?.length) {
      const { count } = await which(sb.from('module_exclusions').select('id', { count: 'exact', head: true }));
      if (count) return { ok: false, error: 'It was not brought back: you may not be able to change this. Reload and check.' };
    }
  }
  revalidatePath('/', 'layout');
  const what = unit ? `Unit ${unit.name ?? unit.rmUnitId}` : 'The property';
  if (module === OUR_OWN) return { ok: true, message: leaveOut ? `${what} is marked as the company's own and left out of every module.` : `${what} is no longer marked as the company's own.` };
  const name = module[0].toUpperCase() + module.slice(1);
  return { ok: true, message: leaveOut ? `${what} is left out of ${name}.` : `${what} is back in ${name}.` };
}

/**
 * The Rent Manager units of a property, for leaving one unit out: as the company's own on Permissions, or out
 * of one module on its setup page (`module`). Read from the shared unit list Leasing keeps (leasing_units, every
 * unit of every portal property, by its own location and PropertyID) with the service client, after checking
 * the person may see Property ties, or that module's setup part or the property list.
 */
export async function unitsOf(propertyId: string, module?: ExclusionModule): Promise<{ ok: true; units: Array<{ rmUnitId: number; name: string }> } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const no = module && (EXCLUSION_MODULES as readonly string[]).includes(module)
    ? await refusalAny(sb, [['insurance.lists.properties', 'view'], [MODULE_EXCLUSION_WRITER[module], 'view']])
    : await refusal(sb, MODULE_EXCLUSION_WRITER[OUR_OWN], 'view');
  if (no) return { ok: false, error: no };
  const f = await loadPropertyFoundation(sb);
  const top = nodeOf(f, topOfNode(f, propertyId));
  if (!top) return { ok: false, error: 'That property is not on the list.' };
  if (top.locationId == null || top.rmPropertyId == null) return { ok: true, units: [] };
  const db = supabaseAdmin();
  const { data, error: ue } = await readAll<{ rm_unit_id: number; name: string }>(() => db.from('leasing_units').select('rm_unit_id, name')
    .eq('rm_location_id', top.locationId).eq('rm_property_id', top.rmPropertyId).is('gone_at', null).order('name').order('rm_unit_id'));
  if (ue) return { ok: false, error: ue.message };
  return { ok: true, units: data.filter((u) => u.rm_unit_id != null).map((u) => ({ rmUnitId: Number(u.rm_unit_id), name: String(u.name) })) };
}
