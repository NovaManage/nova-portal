'use server';

/**
 * The property structure, edited on Administration › Properties (owner, Dec 15 2026): portfolios and
 * groups, and building breakdowns (parts) with their street addresses. Every one traces back to a Rent
 * Manager location and property: a part sits under a Rent Manager property or a part of one, a group holds
 * properties (each one of those), and nothing top-level is made here (properties_source says the same).
 *
 * Who: someone who manages permissions (the page's own rule), with Edit on the part that owns what changes
 * (Property groups for groups, Properties and buildings for parts and streets). Row level security and the
 * triggers decide it again, and every change is in the change log under Administration.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import type { Result } from '@/lib/actions';
import { nameKey, propertyLabel, statusOf } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { readAll } from '@/lib/supabase/read-all';

const PATH = '/users/properties';
const dbError = (e: any) => String(e?.message ?? e).replace(/^.*?ERROR:\s*/, '');

async function manager(sb: any, part: 'insurance.lists.groups' | 'insurance.lists.properties'): Promise<string | null> {
  const { data: ok, error } = await sb.rpc('can_manage_permissions');
  if (error) return error.message;
  if (!ok) return 'Only someone who manages permissions changes the property structure.';
  return refusal(sb, part, 'edit');
}

/** Clean lines into a list: one street (or member) per line, blanks and repeats dropped. */
const lines = (xs: string[]) => [...new Map(xs.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()];

/* ------------------------------------------------------------------ portfolios and groups */

export async function saveGroup(id: string | null, g: { name: string; kind: 'portfolio' | 'group'; note?: string | null; members: string[] }): Promise<Result> {
  const sb = await supabaseServer();
  const no = await manager(sb, 'insurance.lists.groups');
  if (no) return { ok: false, error: no };
  const name = g.name.replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, error: 'A portfolio or group needs a name.', field: 'name' };
  if (g.kind !== 'portfolio' && g.kind !== 'group') return { ok: false, error: 'Choose portfolio or group.', field: 'kind' };
  const members = [...new Set(g.members.filter(Boolean))];
  if (members.length) {
    const { data: found, error } = await sb.from('properties').select('id').in('id', members);
    if (error) return { ok: false, error: dbError(error) };
    if ((found ?? []).length !== members.length) return { ok: false, error: 'One of the properties is not on the list any more. Reload and pick again.', field: 'members' };
    // Insurance only is in no portfolio or group (owner, Dec 15 2026); the database refuses it too (private.guard_group_member).
    const f = await loadPropertyFoundation(sb, { tree: true });
    const io = members.filter((m) => statusOf(f, m) === 'insurance_only');
    if (io.length) return { ok: false, field: 'members', error: `${io.map((m) => propertyLabel(f, m)).join(', ')} ${io.length === 1 ? 'is' : 'are'} insurance only, so ${io.length === 1 ? 'it isn\'t' : 'they aren\'t'} in any portfolio or group. Take ${io.length === 1 ? 'it' : 'them'} out and save again.` };
  }
  const row = { name, kind: g.kind, note: g.note?.trim() || null };
  const { data, error } = id
    ? await sb.from('property_groups').update(row).eq('id', id).select('id')
    : await sb.from('property_groups').insert(row).select('id');
  if (error) return { ok: false, field: 'name', error: /property_groups_name_key/.test(error.message) ? `There is already a portfolio or group called ${name}.` : dbError(error) };
  const gid = data?.[0]?.id;
  if (!gid) return { ok: false, error: 'Nothing was saved. Reload: you may not be able to change groups.' };

  // Members are set to exactly what was picked: what left is taken out, what is new is added.
  const { data: had, error: he } = await sb.from('property_group_members').select('property_id').eq('group_id', gid);
  if (he) return { ok: false, error: dbError(he) };
  const before = new Set((had ?? []).map((r: any) => r.property_id as string));
  const gone = [...before].filter((x) => !members.includes(x));
  const added = members.filter((x) => !before.has(x));
  if (gone.length) {
    const { data: del, error: de } = await sb.from('property_group_members').delete().eq('group_id', gid).in('property_id', gone).select('property_id');
    if (de) return { ok: false, error: dbError(de) };
    // Row level security refuses a delete without an error: say so rather than claim it took.
    if ((del ?? []).length !== gone.length) return { ok: false, error: 'Some properties could not be taken out of the group. Reload and check.' };
  }
  if (added.length) {
    const { error: ae } = await sb.from('property_group_members').insert(added.map((p) => ({ group_id: gid, property_id: p })));
    if (ae) return { ok: false, error: dbError(ae) };
  }
  revalidatePath(PATH);
  return { ok: true, message: `${name} saved: ${members.length} propert${members.length === 1 ? 'y' : 'ies'}.` };
}

export async function deleteGroup(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const no = await manager(sb, 'insurance.lists.groups');
  if (no) return { ok: false, error: no };
  // A group that sets someone's property limit stays until the limit no longer names it.
  const { count, error: se } = await sb.from('perm_scope').select('profile_id', { count: 'exact', head: true }).eq('kind', 'group').eq('ref', id);
  if (se) return { ok: false, error: dbError(se) };
  if (count) return { ok: false, error: `This group sets ${count} ${count === 1 ? 'person’s' : 'people’s'} property limit. Change their limit on Permissions first.` };
  const { data, error } = await sb.from('property_groups').delete().eq('id', id).select('name');
  if (error) return { ok: false, error: dbError(error) };
  if (!data?.length) return { ok: false, error: 'Nothing was deleted. Reload: you may not be able to change groups.' };
  revalidatePath(PATH);
  return { ok: true, message: `${data[0].name} deleted. The properties in it are unchanged.` };
}

/* ------------------------------------------------------------------ building breakdowns (parts) */

export async function savePart(id: string | null, p: { name: string; parentId?: string | null; streets: string[] }): Promise<Result> {
  const sb = await supabaseServer();
  const no = await manager(sb, 'insurance.lists.properties');
  if (no) return { ok: false, error: no };
  const name = p.name.replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, error: 'A part needs a name.', field: 'name' };
  const streets = lines(p.streets);
  if (streets.some((s) => s.length > 200)) return { ok: false, error: 'A street address is at most 200 characters.', field: 'streets' };

  let partId = id;
  if (!id) {
    if (!p.parentId) return { ok: false, error: 'Pick the property this part sits under.', field: 'parent' };
    const { data, error } = await sb.from('properties').insert({ name, parent_property_id: p.parentId }).select('id');
    if (error) return { ok: false, field: 'name', error: /properties_name_uniq/.test(error.message)
      ? `Another property or part is already called ${name}. Name it with its property, such as “Maple Court - ${name}”.` : dbError(error) };
    partId = data?.[0]?.id ?? null;
    if (!partId) return { ok: false, error: 'The part was not added. Reload: you may not be able to change the property list.' };
  } else {
    const { data: was, error: we } = await sb.from('properties').select('name, parent_property_id, rm_property_id').eq('id', id).maybeSingle();
    if (we) return { ok: false, error: dbError(we) };
    if (!was?.parent_property_id) return { ok: false, error: 'That is a Rent Manager property, not a part: its name comes from Rent Manager.' };
    if (was.name !== name) {
      if (was.rm_property_id != null) return { ok: false, error: 'This part is tied to its own Rent Manager property, so its name comes from Rent Manager.', field: 'name' };
      const { data, error } = await sb.from('properties').update({ name }).eq('id', id).select('id');
      if (error) return { ok: false, field: 'name', error: /properties_name_uniq/.test(error.message)
        ? `Another property or part is already called ${name}.` : dbError(error) };
      if (!data?.length) return { ok: false, error: 'The name was not saved. Reload and check.' };
    }
  }

  // Street addresses: set to exactly what is listed.
  const { data: had, error: he } = await sb.from('property_streets').select('id, street').eq('property_id', partId);
  if (he) return { ok: false, error: dbError(he) };
  const keep = new Set(streets.map((s) => s.toLowerCase()));
  const gone = (had ?? []).filter((r: any) => !keep.has(String(r.street).toLowerCase())).map((r: any) => r.id);
  const have = new Set((had ?? []).map((r: any) => String(r.street).toLowerCase()));
  const added = streets.filter((s) => !have.has(s.toLowerCase()));
  if (gone.length) {
    const { data: del, error: de } = await sb.from('property_streets').delete().in('id', gone).select('id');
    if (de) return { ok: false, error: dbError(de) };
    if ((del ?? []).length !== gone.length) return { ok: false, error: 'Some street addresses could not be taken off. Reload and check.' };
  }
  if (added.length) {
    const { error: ae } = await sb.from('property_streets').insert(added.map((street) => ({ property_id: partId, street, top_property_id: partId, street_key: '' })));
    if (ae) return { ok: false, field: 'streets', error: /property_streets_one_part/.test(ae.message)
      ? 'One of those street addresses already belongs to another part of this property. A street is in one part only.' : dbError(ae) };
  }
  revalidatePath(PATH);
  return { ok: true, message: `${name} saved${streets.length ? ` with ${streets.length} street address${streets.length === 1 ? '' : 'es'}` : ''}.` };
}

export async function deletePart(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const no = await manager(sb, 'insurance.lists.properties');
  if (no) return { ok: false, error: no };
  const { data, error } = await sb.rpc('delete_property_part', { part: id });
  if (error) return { ok: false, error: dbError(error) };
  const moved = Object.entries((data?.moved ?? {}) as Record<string, number>).filter(([k]) => k !== 'groups_left');
  const n = moved.reduce((t, [, v]) => t + Number(v), 0);
  revalidatePath(PATH);
  return { ok: true, message: `${data?.name ?? 'The part'} deleted.${n ? ` ${n} record${n === 1 ? '' : 's'} moved to the property above it.` : ''}` };
}

/* ------------------------------------------------------------------ Insurance's own properties */

/**
 * A property Insurance binds before Rent Manager has it (owner, Dec 15 2026: "Insurance of course needs its
 * own property creations based on what we bind"; agreed with the Insurance session). The one way to make one:
 * Insurance's Setup and its bind flow call this. It is a top-level property with source 'insurance', its Rent
 * Manager location if known (optional), and is tied to the Rent Manager property on Administration › Properties
 * once Rent Manager has it, on the same row, so every policy keeps pointing at it.
 *
 * Refused when Rent Manager already has a property of that name (or whose name is that street) in that location,
 * or in any location when none is given: tie that one, or add a part under it, instead. Something bound on a
 * building, lot or garage of a Rent Manager property is a part of it (savePart), not this.
 *
 * Who: Edit on Insurance's property list (Setup › Properties and buildings); properties_source says the same.
 */
export async function createInsuranceProperty(p: { name: string; rmLocationId?: number | null; street?: string | null;
  city?: string | null; state?: string | null; zip?: string | null; entityId?: string | null; unitCount?: number | null }):
  Promise<{ ok: true; message: string; id: string } | { ok: false; error: string; field?: string }> {
  const sb = await supabaseServer();
  const no = await refusal(sb, 'insurance.lists.properties', 'edit');
  if (no) return { ok: false, error: no };
  const name = String(p.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, error: 'The property needs a name.', field: 'name' };
  const loc = p.rmLocationId == null ? null : Number(p.rmLocationId);
  if (loc != null && !(Number.isInteger(loc) && loc > 0)) return { ok: false, error: 'That is not a Rent Manager location.', field: 'rmLocationId' };

  // Rent Manager's own list, in that location (or every location): a match is tied, never made twice.
  const rmList = () => {
    const q = sb.from('rm_properties').select('location_id, location_name, name, short_name').eq('is_property', true).is('gone_at', null);
    return (loc != null ? q.eq('location_id', loc) : q).order('location_id').order('name');
  };
  const { data: rm, error: re } = await readAll<{ location_id: number; location_name: string | null; name: string; short_name: string | null }>(rmList);
  if (re) return { ok: false, error: dbError(re) };
  if (loc != null && !(rm ?? []).length) {
    const { count } = await sb.from('rm_properties').select('property_id', { count: 'exact', head: true }).eq('location_id', loc);
    if (!count) return { ok: false, error: 'Rent Manager has no location with that number.', field: 'rmLocationId' };
  }
  const keys = new Set([nameKey(name), nameKey(p.street)].filter(Boolean));
  const hit = (rm ?? []).find((r) => keys.has(nameKey(r.name)) || (r.short_name && keys.has(nameKey(r.short_name))));
  if (hit) {
    return { ok: false, field: 'name', error: `Rent Manager already has ${hit.name} in ${hit.location_name ?? `location ${hit.location_id}`}. `
      + 'Tie the policy to that property (or a part under it) instead of making another.' };
  }

  const { data, error } = await sb.from('properties').insert({
    name, source: 'insurance', rm_location_id: loc, entity_id: p.entityId || null, unit_count: p.unitCount ?? null,
    street: p.street?.trim() || null, city: p.city?.trim() || null, state: p.state?.trim() || null, zip: p.zip?.trim() || null,
  }).select('id');
  if (error) {
    return { ok: false, field: 'name', error: /properties_name_uniq/.test(error.message)
      ? `There is already a property or part called ${name}. Use it, or give this one a name of its own.` : dbError(error) };
  }
  const id = data?.[0]?.id;
  if (!id) return { ok: false, error: 'The property was not added. Reload: you may not be able to change the property list.' };
  revalidatePath(PATH);
  revalidatePath('/manage');
  return { ok: true, id, message: `${name} added as Insurance's own property. Tie it on Administration › Properties once Rent Manager has it.` };
}
