'use server';

/**
 * Insurance › Setup: taking each property's owning entity and unit count from Rent Manager
 * (owner, Nov 26 2026). Reviewed once, then automatic: a property's differences wait here until
 * someone applies them, and from then on the morning read keeps it in step (lib/rm-properties).
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, refusalAll, isLimited } from '@/lib/permissions/server';
import { syncRmProperties, rmDetailsChanges, applyRmDetails } from '@/lib/rm-properties';

import type { Result } from '@/lib/actions';

/** Read Rent Manager's properties, owners and units again now. */
export async function readRentManagerNow(): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.lists.properties', 'edit');
  if (refused) return { ok: false, error: refused };
  // Reads and rewrites every property at once: not for someone limited to certain properties.
  if (await isLimited()) return { ok: false, error: 'This reads every property, so it is for someone with no property limit.' };
  const r = await syncRmProperties(supabaseAdmin());
  if (r.ok === false) return { ok: false, error: r.error };
  revalidatePath('/manage');
  return { ok: true, message: [`Read ${r.read} Rent Manager properties.`,
    r.kept ? `${r.kept} kept in step.` : '',
    r.toReview ? `${r.toReview} to review below.` : 'Nothing to review.',
    r.problems.length ? `${r.problems.length} could not be read: ${r.problems[0]}` : ''].filter(Boolean).join(' ') };
}

/**
 * Applies Rent Manager's owning entity and unit count to the properties picked (their first review),
 * with the person's own session, so the database's rules decide as for any edit.
 */
export async function applyRentManagerDetails(propertyIds: string[]): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['insurance.lists.properties', 'edit'], ['insurance.lists.types', 'edit']]);
  if (refused) return { ok: false, error: refused };
  if (!propertyIds.length) return { ok: false, error: 'Tick the properties to take from Rent Manager.' };
  const all = await rmDetailsChanges(sb);
  if ('error' in all) return { ok: false, error: all.error };
  const picked = all.filter((c) => propertyIds.includes(c.id));
  const r = await applyRmDetails(sb, picked, true);
  revalidatePath('/manage'); revalidatePath('/insurance');
  if (r.problems.length) return { ok: false, error: `${r.applied} applied. ${r.problems.join(' ')}` };
  return { ok: true, message: `${r.applied} propert${r.applied === 1 ? 'y takes' : 'ies take'} their owner and units from Rent Manager, and stay in step from now on.` };
}

/**
 * A property whose details already match Rent Manager is marked reviewed too, so it is kept in step
 * by the morning read without anyone having to apply a change that isn't there.
 */
export async function markMatchingReviewed(): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'insurance.lists.properties', 'edit');
  if (refused) return { ok: false, error: refused };
  const all = await rmDetailsChanges(sb);
  if ('error' in all) return { ok: false, error: all.error };
  const differing = new Set(all.map((c) => c.id));
  // The Rent Manager tie of each property, to mark it reviewed (Setup › Properties): the editor's own read.
  const { data: props } = await sb.from('properties').select('id')
    .is('parent_property_id', null).not('rm_property_id', 'is', null).is('rm_synced_at', null).eq('active', true);
  const same = (props ?? []).map((p: any) => p.id).filter((id: string) => !differing.has(id));
  if (same.length) {
    const { error } = await sb.from('properties').update({ rm_synced_at: new Date().toISOString() }).in('id', same);
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath('/manage');
  return { ok: true, message: `${same.length} already matching Rent Manager, now kept in step.` };
}
