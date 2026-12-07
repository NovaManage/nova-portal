'use server';

/**
 * Leasing: the Units page's actions (owner, Dec 7 2026). The facts the team keeps about a unit (floor,
 * elevator, step-free access, a note, offer it or hold it back) are written with the person's own
 * session, so row level security and their property limit decide. "Read units now" reads Rent Manager
 * (GET only) with the service client, after the person's own permission is checked.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { readLeasingUnits } from '@/lib/leasing-units';

type Result = { ok: true; message: string } | { ok: false; error: string };
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

async function who(checks: Array<[string, Need]>): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  return refused ? { error: refused } : { sb, id: me.id };
}

export type UnitFactsInput = { floor?: number | null; elevator?: boolean | null; step_free?: boolean | null; offer?: boolean; note?: string | null;
  parking_included?: boolean | null; parking_type?: string | null };

/** Floors offered on the unit: a basement, the ground floor and up to the 15th (owner, Dec 7 2026). */
const FLOOR_MIN = -1, FLOOR_MAX = 15;

/** Save what the team knows about a unit that Rent Manager doesn't hold. */
export async function saveUnitFacts(unitId: string, x: UnitFactsInput): Promise<Result> {
  if (!isId(unitId)) return { ok: false, error: 'That unit wasn’t found.' };
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const floor = x.floor === null || x.floor === undefined || (x.floor as any) === '' ? null : Number(x.floor);
  if (floor !== null && (!Number.isInteger(floor) || floor < FLOOR_MIN || floor > FLOOR_MAX)) {
    return { ok: false, error: 'Choose the floor from the list: the basement, the ground floor or floors 1 to 15.' };
  }
  const parkingType = String(x.parking_type ?? '').trim().slice(0, 60) || null;
  const note = (x.note ?? '').trim() || null;
  if (note && note.length > 500) return { ok: false, error: 'Keep the note under 500 characters.' };
  const { data: unit } = await me.sb.from('leasing_units').select('id, name').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  const row = { id: unitId, floor, elevator: x.elevator ?? null, step_free: x.step_free ?? null, offer: x.offer !== false, note,
    parking_included: x.parking_included ?? null, parking_type: x.parking_included === false ? null : parkingType,
    updated_at: new Date().toISOString(), updated_by: me.id };
  const { error } = await me.sb.from('leasing_unit_facts').upsert(row, { onConflict: 'id' });
  if (error) return { ok: false, error: `It couldn’t be saved: ${error.message}` };
  revalidatePath('/leasing/units');
  return { ok: true, message: `Saved ${unit.name}.` };
}

/** Offer a unit to renters or hold it back, from its row on Units; the other facts stay as they are. */
export async function setUnitOffer(unitId: string, offer: boolean): Promise<Result> {
  if (!isId(unitId) || typeof offer !== 'boolean') return { ok: false, error: 'That unit wasn’t found.' };
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { data: unit } = await me.sb.from('leasing_units').select('id, name').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  // Only offer and who changed it: an upsert sets just these columns, so the floor and notes are kept.
  const { error } = await me.sb.from('leasing_unit_facts')
    .upsert({ id: unitId, offer, updated_at: new Date().toISOString(), updated_by: me.id }, { onConflict: 'id' });
  if (error) return { ok: false, error: `It couldn’t be changed: ${error.message}` };
  revalidatePath('/leasing/units');
  return { ok: true, message: offer ? `${unit.name} is offered to renters.` : `${unit.name} is held back.` };
}

/** Read every property's units from Rent Manager now, as the schedule does every two hours. */
export async function readUnitsNow(): Promise<Result> {
  const me = await who([['leasing.units', 'edit'], ['leasing.read_units', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const r = await readLeasingUnits(db, { trigger: 'person', by: me.id });
  revalidatePath('/leasing/units');
  if (r.ok === false) return { ok: false, error: r.error };
  const c = r.counts;
  const bits = [`${c.vacant} vacant`, `${c.notice} on notice`, `${c.reserved} held for an applicant`];
  if (c.gone) bits.push(`${c.gone} no longer in Rent Manager`);
  return { ok: true, message: `Read ${c.units.toLocaleString('en-US')} units: ${bits.join(' · ')}.${c.problems.length ? ` ${c.problems.join(' ')}` : ''}` };
}
