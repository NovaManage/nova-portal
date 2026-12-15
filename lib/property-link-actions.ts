'use server';

/**
 * The one property list (Administration › Properties). Rent Manager is the source: every
 * portal property is a Rent Manager property, or a part under one
 * (scripts/sql/2026-11-18-rm-property-source.sql). Here someone who manages permissions:
 *   - reads Rent Manager again (also done every morning) and AppWork,
 *   - ties each property already in the portal to its Rent Manager property, once,
 *   - adds a Rent Manager property the portal doesn't have, or marks it not a real building,
 *   - links AppWork and Payroll names to portal properties.
 *
 * The database says the same (property policies and the properties_source trigger) and keeps
 * every decision in perm_audit or the change log. Rent Manager and AppWork are only read.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { awProperties } from '@/lib/appwork';
import { syncRmProperties } from '@/lib/rm-properties';
import { propose, refreshPlan, type Seen } from '@/lib/property-links';
import { refusal } from '@/lib/permissions/server';
import type { Result } from '@/lib/actions';

const PATH = '/users/properties';

async function manager(sb: any): Promise<{ id: string } | string> {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return 'Not signed in.';
  const { data: ok, error } = await sb.rpc('can_manage_permissions');
  if (error) return error.message;
  if (!ok) return 'Only someone who manages permissions can change the property list.';
  return { id: user.id };
}

const dbError = (e: any) => String(e?.message ?? e).replace(/^.*?ERROR:\s*/, '');

async function appworkSeen(): Promise<{ seen: Seen[]; problems: string[] }> {
  try {
    const props = await awProperties();
    return { seen: props.map((p) => ({ system: 'appwork' as const, location_id: null, ext_id: String(p.id),
      ext_code: p.code, ext_name: p.name.trim() })), problems: [] };
  } catch (e: any) {
    return { seen: [], problems: [`AppWork's properties could not be read (${String(e?.message ?? e).slice(0, 120)}).`] };
  }
}

/** Payroll's own short names, with the Rent Manager name it keeps for each. */
async function payrollSeen(): Promise<Seen[]> {
  // Only the two naming columns are read (never a note), and only after the manager check.
  const { data } = await supabaseAdmin().from('payroll_properties').select('short_name, rm_property');
  return (data ?? []).filter((r: any) => r.short_name).map((r: any) => ({
    system: 'payroll' as const, location_id: null, ext_id: String(r.short_name),
    ext_code: String(r.short_name), ext_name: String(r.rm_property ?? r.short_name), rm_name: r.rm_property ?? null,
  }));
}

/** Read Rent Manager (and AppWork, and Payroll's names) again now. */
export async function refreshPropertyLinks(): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };

  const rm = await syncRmProperties(supabaseAdmin());
  if (rm.ok === false) return { ok: false, error: rm.error };

  const [{ data: props, error: pe }, { data: stored, error: se }] = await Promise.all([
    sb.from('properties').select('id, name, active'),
    sb.from('property_links').select('system, location_id, ext_id, status, property_id'),
  ]);
  if (pe || se) return { ok: false, error: (pe ?? se)!.message };
  const [aw, payroll] = await Promise.all([appworkSeen(), payrollSeen()]);
  const plan = refreshPlan(propose(props ?? [], [...aw.seen, ...payroll]), stored ?? []);
  for (const batch of [plan.undecided, plan.decided]) {
    if (!batch.length) continue;
    const { error } = await sb.from('property_links').upsert(batch, { onConflict: 'system,location_id,ext_id' });
    if (error) return { ok: false, error: `The AppWork and Payroll links were not updated: ${error.message}` };
  }
  revalidatePath(PATH);
  const problems = [...rm.problems, ...aw.problems];
  const bits = [`Read ${rm.read} Rent Manager properties`];
  if (rm.renamed) bits.push(`${rm.renamed} renamed to match`);
  if (rm.added) bits.push(`${rm.added} new ones added`);
  if (rm.gone) bits.push(`${rm.gone} no longer in Rent Manager`);
  if (rm.untied) bits.push(`${rm.untied} still to tie`);
  return { ok: true, message: `${bits.join(' · ')}.${problems.length ? ` ${problems.join(' ')}` : ''}` };
}

/**
 * Tie a property already in the portal to its Rent Manager property; it takes Rent Manager's
 * name. A part can be tied too, when Rent Manager keeps it as a property of its own (its
 * Rent Manager records then follow it, and the morning read never adds it again).
 */
export async function tieProperty(propertyId: string, locationId: number, rmPropertyId: number): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data, error } = await sb.from('properties')
    .update({ rm_location_id: locationId, rm_property_id: rmPropertyId })
    .eq('id', propertyId).is('rm_property_id', null).select('name');
  if (error) {
    return { ok: false, error: /properties_rm_one/.test(error.message)
      ? 'Another property in the portal is already that Rent Manager property.' : dbError(error) };
  }
  if (!data?.length) return { ok: false, error: 'Nothing was tied. Reload: it may already be tied.' };
  revalidatePath(PATH);
  return { ok: true, message: `Tied. It is now called ${data[0].name}, as in Rent Manager.` };
}

/** Add a Rent Manager property the portal doesn't have yet (normally done by the morning read once the tie-up is done). */
export async function addRmProperty(locationId: number, rmPropertyId: number): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data: r } = await sb.from('rm_properties').select('name, is_property, gone_at')
    .eq('location_id', locationId).eq('property_id', rmPropertyId).maybeSingle();
  if (!r) return { ok: false, error: 'That Rent Manager property is not on the list. Read Rent Manager again.' };
  if (!r.is_property) return { ok: false, error: 'That entry is marked as not a real property. Undo that first.' };
  if (r.gone_at) return { ok: false, error: 'Rent Manager no longer has that property.' };
  const { error } = await sb.from('properties').insert({ name: r.name, rm_location_id: locationId, rm_property_id: rmPropertyId });
  if (error) {
    return { ok: false, error: /properties_rm_one/.test(error.message)
      ? 'That Rent Manager property is already in the portal.' : dbError(error) };
  }
  revalidatePath(PATH);
  return { ok: true, message: `${r.name} added.` };
}

/** Mark a Rent Manager entry as not a real building (All Locations, a test property...), or undo that. */
export async function markRmProperty(locationId: number, rmPropertyId: number, isProperty: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data, error } = await sb.from('rm_properties').update({ is_property: isProperty })
    .eq('location_id', locationId).eq('property_id', rmPropertyId).select('name');
  if (error) return { ok: false, error: dbError(error) };
  if (!data?.length) return { ok: false, error: 'Nothing was changed. Reload and try again.' };
  // One already added to the portal is switched off rather than deleted: records may point at it.
  if (!isProperty) {
    await sb.from('properties').update({ active: false })
      .eq('rm_location_id', locationId).eq('rm_property_id', rmPropertyId);
  }
  revalidatePath(PATH);
  return { ok: true, message: isProperty ? `${data[0].name} is a property again.` : `${data[0].name} marked as not a real property.` };
}

type Decision = { status: 'confirmed'; property_id: string } | { status: 'not_a_property' } | { status: 'proposed' };

/** AppWork and Payroll links: confirm, correct, mark "not a property", or put back to undecided. */
export async function decidePropertyLinks(ids: string[], d: Decision): Promise<Result> {
  if (!ids.length) return { ok: false, error: 'Pick at least one.' };
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  if (d.status === 'confirmed') {
    const { data: p } = await sb.from('properties').select('id').eq('id', d.property_id).maybeSingle();
    if (!p) return { ok: false, error: 'That property is not on the list.' };
  }
  const patch = d.status === 'confirmed' ? { status: 'confirmed', property_id: d.property_id }
    : d.status === 'not_a_property' ? { status: 'not_a_property', property_id: null }
    : { status: 'proposed' };
  const { data: changed, error } = await sb.from('property_links').update(patch).in('id', ids).select('id');
  if (error) return { ok: false, error: error.message };
  // The database refuses silently; say so rather than claim it took.
  if ((changed?.length ?? 0) !== ids.length) {
    return { ok: false, error: `Only ${changed?.length ?? 0} of ${ids.length} were changed. Reload and check the list.` };
  }
  revalidatePath(PATH);
  return { ok: true, message: d.status === 'confirmed' ? `${ids.length} confirmed.`
    : d.status === 'not_a_property' ? `${ids.length} marked as not a property.` : `${ids.length} put back to check.` };
}

/** Confirm each AppWork or Payroll proposal as matched, in one go. */
export async function confirmProposed(ids: string[]): Promise<Result> {
  if (!ids.length) return { ok: false, error: 'Nothing to confirm.' };
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data: rows, error: re } = await sb.from('property_links').select('id, property_id, status').in('id', ids);
  if (re) return { ok: false, error: re.message };
  const ready = (rows ?? []).filter((r: any) => r.status === 'proposed' && r.property_id).map((r: any) => r.id);
  if (!ready.length) return { ok: false, error: 'None of those has a match to confirm.' };
  const { data: changed, error } = await sb.from('property_links').update({ status: 'confirmed' })
    .in('id', ready).eq('status', 'proposed').select('id');
  if (error) return { ok: false, error: error.message };
  revalidatePath(PATH);
  return { ok: true, message: `${changed?.length ?? 0} confirmed.` };
}

/**
 * "No longer managed" (owner, Dec 15 2026: "we no longer manage that property so it will be dead anyways
 * and will need the option to exclude it from everything"). Switches the property off
 * (`properties.active = false`): it and every part under it leave every picker, filter, count, run and
 * email (lib/property-foundation.ts `managed`). Its records stay, and switching it back brings it back.
 *
 * Needs Edit on the part that owns the property list (insurance.lists.properties), as the database's
 * rule on properties does. The change log records it (the properties table's trigger: field `active`).
 */
export async function setNoLongerManaged(propertyId: string, noLongerManaged: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const no = await refusal(sb, 'insurance.lists.properties', 'edit');
  if (no) return { ok: false, error: no };
  const { data, error } = await sb.from('properties').update({ active: !noLongerManaged })
    .eq('id', propertyId).is('parent_property_id', null).select('name');
  if (error) return { ok: false, error: dbError(error) };
  // Row level security refuses an update without an error: say so rather than claim it took.
  if (!data?.length) return { ok: false, error: 'Nothing was changed. Reload: you may not be able to edit the property list.' };
  revalidatePath(PATH);
  return { ok: true, message: noLongerManaged
    ? `${data[0].name} is no longer managed. It and its parts are left out of every list, count, run and email.`
    : `${data[0].name} is managed again.` };
}
