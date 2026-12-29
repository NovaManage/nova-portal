/**
 * Leasing: reserving a unit for a lead in Rent Manager, and changing a reserved unit's move-in (owner, Dec 29 2026).
 * Server only. The rules are in lib/leasing-reserve-core.ts.
 *
 * Runs with the service-role client: the server actions (lib/leasing-unit-actions.ts) check the person's permission
 * (Reserve units in Rent Manager, Change move-in dates in Rent Manager) and that they can see the lead and the unit
 * with their own session before calling here. Every write needs RM_ENABLE_POSTING and goes through the leasing scope
 * of lib/rm-client.ts (a prospect, nothing else), and is kept in leasing_rm_writes with Rent Manager's answer. Only the
 * unit's own location is used: its prospect, its property and its phone types belong to that location alone.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { withRm, rmConfigured, rmPostingEnabled } from '@/lib/rm-client';
import { todayNY } from '@/lib/dates';
import { mobileType, moveInProblem, moveInRecord, newProspect, reserveRecord, saved, unitProblem } from '@/lib/leasing-reserve-core';
import type { Result } from '@/lib/actions';

type Unit = { id: string; name: string; status: string; gone_at: string | null; rm_location_id: number; rm_unit_id: number; rm_property_id: number;
  rm_prospect_id: number | null };
const UNIT = 'id, name, status, gone_at, rm_location_id, rm_unit_id, rm_property_id, rm_prospect_id';
const one = (d: any) => (Array.isArray(d) ? d[0] : d) ?? null;

function ready(): string | null {
  if (!rmConfigured()) return 'Rent Manager isn’t connected (RM_* settings in Vercel).';
  if (!rmPostingEnabled()) return 'Writing to Rent Manager is switched off (RM_ENABLE_POSTING), so nothing was reserved.';
  return null;
}

async function log(db: SupabaseClient, row: Record<string, unknown>) {
  await db.from('leasing_rm_writes').insert(row);
}

/**
 * Reserve a vacant unit for a lead: on the lead's prospect in the unit's location (sent back whole with the
 * reservation), or on a new prospect made with the name given and the lead's email and phone. Read back from Rent
 * Manager before the portal shows it reserved.
 */
export async function reserveUnit(db: SupabaseClient, x: { leadId: string; unitId: string; moveIn: string; first: string; last: string; by: string }): Promise<Result> {
  const stop = ready();
  if (stop) return { ok: false, error: stop };
  const today = todayNY();
  const bad = moveInProblem(x.moveIn, today);
  if (bad) return { ok: false, error: bad };
  const { data: unit } = await db.from('leasing_units').select(UNIT).eq('id', x.unitId).maybeSingle<Unit>();
  const no = unitProblem(unit);
  if (no) return { ok: false, error: no };
  const u = unit!;
  const [{ data: lead }, { data: link }] = await Promise.all([
    db.from('leasing_leads').select('id, name, email, phone').eq('id', x.leadId).maybeSingle(),
    db.from('leasing_lead_rm').select('rm_location_id, rm_prospect_id').eq('id', x.leadId).maybeSingle(),
  ]);
  if (!lead) return { ok: false, error: 'That lead wasn’t found.' };
  // The lead's prospect, only when it is in the unit's own location: a prospect ID means nothing in another one.
  const prospectId = link && Number(link.rm_location_id) === u.rm_location_id ? Number(link.rm_prospect_id) : null;
  if (!prospectId && (!x.first.trim() && !x.last.trim())) return { ok: false, error: 'Give the name for the new prospect in Rent Manager.' };
  if (!prospectId && !x.last.trim()) return { ok: false, error: 'Give the last name for the new prospect in Rent Manager.' };
  const loc = u.rm_location_id;
  const base = { by: x.by, lead_id: x.leadId, unit_id: u.id, rm_location_id: loc, rm_unit_id: u.rm_unit_id };
  let pid = prospectId;
  try {
    const back = await withRm(async (rm) => {
      if (pid) {
        const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc });
        const rec = reserveRecord(one(r.data), { unitId: u.rm_unit_id, propertyId: u.rm_property_id, moveIn: x.moveIn });
        if (rec.ok === false) throw new Error(rec.error);
        await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [rec.record] });
        await log(db, { ...base, action: 'reserve', rm_prospect_id: pid, ok: true, detail: { move_in: x.moveIn, property: u.rm_property_id } });
      } else {
        const types = await rm.getAll('PhoneNumberTypes', loc, {}).catch(() => [] as any[]);
        const body = newProspect({ first: x.first.trim(), last: x.last.trim(), propertyId: u.rm_property_id, unitId: u.rm_unit_id, moveIn: x.moveIn,
          email: lead.email, phone: lead.phone, phoneTypeId: mobileType(types) });
        const r = await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [body] });
        pid = Number(one(r.data)?.ProspectID) || null;
        if (!pid) throw new Error('Rent Manager didn’t say which prospect it made.');
        await log(db, { ...base, action: 'create_prospect', rm_prospect_id: pid, ok: true, detail: { move_in: x.moveIn, property: u.rm_property_id } });
        // The new prospect is the lead's in this location: the outcomes read follows it from now on.
        await db.from('leasing_lead_rm').upsert({ id: x.leadId, rm_location_id: loc, rm_prospect_id: pid, matched_by: 'portal', seen_at: new Date().toISOString() }, { onConflict: 'id' });
      }
      const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc, query: { fields: 'ProspectID,Name,ReservedUnitID,ReservedMoveIn' } });
      return one(r.data);
    });
    if (!saved(back, { unitId: u.rm_unit_id, moveIn: x.moveIn })) {
      return { ok: false, error: 'Rent Manager took the save but doesn’t show the reservation. Check the prospect in Rent Manager before trying again.' };
    }
    const name = String(back?.Name ?? `${x.first} ${x.last}`).replace(/\s+/g, ' ').trim() || lead.name;
    await db.from('leasing_units').update({ status: 'reserved', status_since: x.moveIn <= today ? x.moveIn : null, rm_prospect_id: pid,
      held_for: name, reserved_move_in: x.moveIn }).eq('id', u.id);
    await db.from('leasing_events').insert({ lead_id: x.leadId, at: new Date().toISOString(), kind: 'rm', source: 'person', by: x.by,
      detail: { title: `Reserved ${u.name} in Rent Manager`, unit_id: u.id, move_in: x.moveIn } });
    return { ok: true, message: `${u.name} is reserved in Rent Manager for ${name}, moving in ${x.moveIn}.` };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await log(db, { ...base, action: pid ? 'reserve' : 'create_prospect', rm_prospect_id: pid, ok: false, error: msg, detail: { move_in: x.moveIn } });
    return { ok: false, error: `Rent Manager didn’t reserve it: ${msg}` };
  }
}

/** Change a reserved unit's move-in on its prospect in Rent Manager, then in the portal (the make-ready board reads it). */
export async function setMoveIn(db: SupabaseClient, x: { unitId: string; moveIn: string; by: string }): Promise<Result> {
  const stop = ready();
  if (stop) return { ok: false, error: stop.replace('nothing was reserved', 'the move-in wasn’t changed') };
  const bad = moveInProblem(x.moveIn, todayNY());
  if (bad) return { ok: false, error: bad };
  const { data: u } = await db.from('leasing_units').select(UNIT).eq('id', x.unitId).maybeSingle<Unit>();
  if (!u || u.gone_at) return { ok: false, error: 'That unit isn’t in Rent Manager any more.' };
  if (u.status !== 'reserved' || !u.rm_prospect_id) return { ok: false, error: 'That unit isn’t reserved in Rent Manager.' };
  const loc = u.rm_location_id, pid = u.rm_prospect_id;
  const base = { by: x.by, unit_id: u.id, rm_location_id: loc, rm_unit_id: u.rm_unit_id, rm_prospect_id: pid, action: 'move_in' };
  try {
    const back = await withRm(async (rm) => {
      const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc });
      const rec = moveInRecord(one(r.data), { unitId: u.rm_unit_id, moveIn: x.moveIn });
      if (rec.ok === false) throw new Error(rec.error);
      await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [rec.record] });
      const b = await rm.request('GET', `Prospects/${pid}`, { locationId: loc, query: { fields: 'ProspectID,ReservedUnitID,ReservedMoveIn' } });
      return one(b.data);
    });
    if (!saved(back, { unitId: u.rm_unit_id, moveIn: x.moveIn })) {
      await log(db, { ...base, ok: false, error: 'Read back without the new date', detail: { move_in: x.moveIn } });
      return { ok: false, error: 'Rent Manager took the save but still shows the old move-in. Check the prospect in Rent Manager.' };
    }
    await log(db, { ...base, ok: true, detail: { move_in: x.moveIn } });
    await db.from('leasing_units').update({ reserved_move_in: x.moveIn }).eq('id', u.id);
    return { ok: true, message: `${u.name} moves in ${x.moveIn}: changed in Rent Manager and on the make-ready board.` };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await log(db, { ...base, ok: false, error: msg, detail: { move_in: x.moveIn } });
    return { ok: false, error: `Rent Manager didn’t change it: ${msg}` };
  }
}
