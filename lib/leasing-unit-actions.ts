'use server';

/**
 * Leasing: the Units page's actions (owner, Dec 7 2026). The facts the team keeps about a unit (floor,
 * elevator, step-free access, a note, offer it or hold it back) are written with the person's own
 * session, so row level security and their property limit decide. "Read units now" reads Rent Manager
 * (GET only) with the service client, after the person's own permission is checked.
 */
import { randomUUID } from 'crypto';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { myPermissions, refusalAll, type Need } from '@/lib/permissions/server';
import { brokerOnly } from '@/lib/access';
import { readLeasingUnits } from '@/lib/leasing-units';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf } from '@/lib/property-foundation';
import { UNIT_KINDS, type UnitKind } from '@/lib/leasing-units-core';
import type { Result as Done } from '@/lib/actions';

type Result = Done;
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

async function who(checks: Array<[string, Need]>): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  return refused ? { error: refused } : { sb, id: me.id };
}

export type UnitFactsInput = { floor?: number | null; elevator?: boolean | null; step_free?: boolean | null; offer?: boolean; note?: string | null;
  parking_included?: boolean | null; parking_type?: string | null; held_reason?: string | null };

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
  const heldReason = x.held_reason === undefined ? undefined : String(x.held_reason ?? '').trim().slice(0, 200) || null;
  const { data: unit } = await me.sb.from('leasing_units').select('id, name').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  // Offered or not is set only when given: the unit's drawer leaves it to the listing (lib/unit-listing-actions.ts).
  const row: Record<string, unknown> = { id: unitId, floor, elevator: x.elevator ?? null, step_free: x.step_free ?? null, note,
    parking_included: x.parking_included ?? null, parking_type: x.parking_included === false ? null : parkingType,
    updated_at: new Date().toISOString(), updated_by: me.id };
  if (typeof x.offer === 'boolean') { row.offer = x.offer; row.held_reason = x.offer ? null : heldReason ?? null; }
  else if (heldReason !== undefined) row.held_reason = heldReason;
  const { error } = await me.sb.from('leasing_unit_facts').upsert(row, { onConflict: 'id' });
  if (error) return { ok: false, error: `It couldn’t be saved: ${error.message}` };
  revalidatePath('/leasing/units');
  return { ok: true, message: `Saved ${unit.name}.` };
}

/** Offer a unit to renters or hold it back, from its row on Units; the other facts stay as they are. */
export async function setUnitOffer(unitId: string, offer: boolean, reason?: string | null): Promise<Result> {
  if (!isId(unitId) || typeof offer !== 'boolean') return { ok: false, error: 'That unit wasn’t found.' };
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { data: unit } = await me.sb.from('leasing_units').select('id, name').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  // Only offer and who changed it: an upsert sets just these columns, so the floor and notes are kept.
  const { error } = await me.sb.from('leasing_unit_facts')
    .upsert({ id: unitId, offer, held_reason: offer ? null : String(reason ?? '').trim().slice(0, 200) || null, updated_at: new Date().toISOString(), updated_by: me.id }, { onConflict: 'id' });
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
  const bits = [`${c.vacant} vacant`, `${c.reserved} reserved`];
  if (c.gone) bits.push(`${c.gone} no longer in Rent Manager`);
  return { ok: true, message: `Read ${c.units.toLocaleString('en-US')} units: ${bits.join(' · ')}.${c.problems.length ? ` ${c.problems.join(' ')}` : ''}` };
}

export type UnitTypeInput = { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean; unitsOwn: boolean } | null;

/**
 * Set what a Rent Manager unit type is in the portal (null: back to what the reader makes of it), then
 * read the units again so every unit of the type shows it at once (owner, Dec 7 2026: "match each type
 * in Rent Manager to a portal unit type"). One type covers every unit of its kind at its location, so
 * only a person who sees every property may change it (row level security checks that as well).
 */
export async function saveUnitType(typeId: string, x: UnitTypeInput): Promise<Result> {
  if (!isId(typeId)) return { ok: false, error: 'That unit type wasn’t found.' };
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  let row: Record<string, any> = { team_kind: null, team_bedrooms: null, team_bathrooms: null, team_den: null, team_units_own: false };
  if (x) {
    if (!UNIT_KINDS.some((k) => k.key === x.kind)) return { ok: false, error: 'Choose what kind of unit it is.' };
    const n = (v: any) => (v === null || v === undefined || (v as any) === '' ? null : Number(v));
    const beds = x.kind === 'residential' && !x.unitsOwn ? n(x.bedrooms) : null;
    const baths = x.unitsOwn ? null : n(x.bathrooms);
    if (x.kind === 'residential' && !x.unitsOwn && (beds === null || !Number.isInteger(beds) || beds < 0 || beds > 8)) {
      return { ok: false, error: 'Choose the bedrooms: a studio or 1 to 8.' };
    }
    if (baths !== null && (!(baths * 2 === Math.round(baths * 2)) || baths < 0 || baths > 6)) return { ok: false, error: 'Choose the bathrooms from the list.' };
    row = { team_kind: x.kind, team_bedrooms: beds, team_bathrooms: baths, team_den: x.kind === 'residential' && !x.unitsOwn ? !!x.den : false,
      team_units_own: x.kind === 'residential' && !!x.unitsOwn };
  }
  const { data, error } = await me.sb.from('leasing_unit_types')
    .update({ ...row, set_by: x ? me.id : null, set_at: x ? new Date().toISOString() : null }).eq('id', typeId).select('name');
  if (error) return { ok: false, error: `It couldn’t be saved: ${error.message}` };
  // An update refused by row level security changes nothing and says nothing.
  if (!data?.length) return { ok: false, error: 'Only someone who sees every property can change a unit type, since it covers every unit of that type.' };
  const db = supabaseAdmin();
  const read = db ? await readLeasingUnits(db, { trigger: 'person', by: me.id }) : null;
  revalidatePath('/leasing/units');
  const name = data[0].name;
  if (!read || read.ok === false) return { ok: true, message: `Saved “${name}”. Its units show it after the next read of Rent Manager.` };
  return { ok: true, message: x ? `Saved “${name}”; its units show it now.` : `“${name}” is back to what Rent Manager’s type says; its units show it now.` };
}

/**
 * A first-month offer on a property, or on one of its units, until its end date (owner, Dec 8 2026: "the
 * first month that the prospect moves in we only charge $99", turned on per property or unit, with an end
 * date). The amount is whole cents, $99 unless said otherwise; the payments step expects it for the first month.
 * Saves first-month offers on one or more properties and units at once (owner, Dec 8 2026: "Make the property and
 * unit dropdown for the special able to select more than one"). A unit chosen gets its own offer; a property with
 * none of its units chosen gets one offer for every unit there. All are saved together or none.
 */
export async function saveOffer(x: { special_id?: string | null; property_ids: string[]; unit_ids?: string[]; kind?: 'first_month' | 'no_proration'; first_month?: string; move_in_from?: string | null;
  starts_on?: string | null; ends_on: string; note?: string }): Promise<Result> {
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const props = [...new Set(Array.isArray(x.property_ids) ? x.property_ids : [])];
  const unitIds = [...new Set(Array.isArray(x.unit_ids) ? x.unit_ids : [])];
  if (!props.length || !props.every(isId)) return { ok: false, error: 'Choose at least one property.' };
  if (!unitIds.every(isId)) return { ok: false, error: 'Choose the units from the list.' };
  if (props.length > 200 || unitIds.length > 500) return { ok: false, error: 'That is more than one offer can be saved on at once.' };
  // Two kinds (Dec 16 2026): a lower first month, or no prorated rent moving in from a day (the rest of that month free,
  // the next month and the deposit paid in full).
  const kind = x.kind === 'no_proration' ? 'no_proration' : 'first_month';
  const day = /^\d{4}-\d{2}-\d{2}$/;
  let cents: number | null = null;
  if (kind === 'first_month') {
    const typed = String(x.first_month ?? '').replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(typed)) return { ok: false, error: 'The first month is an amount in dollars, like 99.' };
    cents = Math.round(Number(typed) * 100);
    if (cents > 1_000_000) return { ok: false, error: 'The first month is at most $10,000.' };
  } else {
    if (!day.test(String(x.move_in_from ?? ''))) return { ok: false, error: 'Give the first move-in day the offer covers.' };
    if (x.move_in_from! > x.ends_on) return { ok: false, error: 'The first move-in day is after the offer ends.' };
  }
  if (!day.test(String(x.ends_on ?? ''))) return { ok: false, error: 'Give the last day of the offer.' };
  if (x.starts_on && !day.test(x.starts_on)) return { ok: false, error: 'The first day isn’t a date.' };
  if (x.starts_on && x.starts_on > x.ends_on) return { ok: false, error: 'The offer starts after it ends.' };
  let units: { id: string; property_id: string }[] = [];
  if (unitIds.length) {
    const { data } = await me.sb.from('leasing_units').select('id, property_id').in('id', unitIds);
    units = (data ?? []) as any[];
  }
  // A unit is at a property chosen when it sits in it or in a building under it (the one property foundation).
  const f = units.length ? await loadPropertyFoundation(me.sb) : null;
  const holders = (u: { property_id: string }) => props.filter((p) => (f ? nodeOf(f, u.property_id)?.path ?? [u.property_id] : [u.property_id]).includes(p));
  if (units.length !== unitIds.length || units.some((u) => !holders(u).length)) return { ok: false, error: 'A unit chosen isn’t at the properties chosen.' };
  // A property chosen with units of its own chosen has the offer on those units only.
  const withUnit = new Set(units.flatMap(holders));
  const base = { kind, first_month_cents: cents, move_in_from: kind === 'no_proration' ? x.move_in_from : null, starts_on: x.starts_on || null, ends_on: x.ends_on, note: String(x.note ?? '').trim().slice(0, 300) || null, created_by: me.id };
  // One special, however many properties and units (owner, Dec 16 2026): its rows share a special_id. Changing it saves
  // the new rows first and then takes the old ones off, so the special is never missing in between; a refused delete
  // returns no error, so it is checked, and the new rows are taken back if the old ones stay.
  const editing = x.special_id ? String(x.special_id) : null;
  if (editing && !isId(editing)) return { ok: false, error: 'No such offer.' };
  let old: string[] = [];
  if (editing) {
    const { data } = await me.sb.from('leasing_offers').select('id').eq('special_id', editing);
    old = (data ?? []).map((r: any) => r.id);
    if (!old.length) return { ok: false, error: 'That offer is gone: it was removed or ended. Open the page again.' };
  }
  const special = editing ?? randomUUID();
  const rows = [...units.map((u) => ({ ...base, special_id: special, property_id: u.property_id, unit_id: u.id })),
    ...props.filter((p) => !withUnit.has(p)).map((p) => ({ ...base, special_id: special, property_id: p, unit_id: null }))];
  const ins = await me.sb.from('leasing_offers').insert(rows).select('id');
  if (ins.error || (ins.data?.length ?? 0) !== rows.length) {
    if (ins.data?.length) await me.sb.from('leasing_offers').delete().in('id', ins.data.map((r: any) => r.id));
    return { ok: false, error: `The offer wasn’t saved${ins.error ? `: ${ins.error.message}` : ''}.` };
  }
  if (old.length) {
    const del = await me.sb.from('leasing_offers').delete().in('id', old).select('id');
    if (del.error || (del.data?.length ?? 0) !== old.length) {
      await me.sb.from('leasing_offers').delete().in('id', ins.data!.map((r: any) => r.id));
      return { ok: false, error: 'The offer wasn’t changed: you may not have Edit on Units.' };
    }
  }
  revalidatePath('/leasing', 'layout');
  const where = `${props.length === 1 ? 'one property' : `${props.length} properties`}${unitIds.length ? `, ${unitIds.length === 1 ? 'one unit' : `${unitIds.length} units`}` : ''}`;
  return { ok: true, message: `${editing ? 'Offer changed' : 'Offer saved'}: ${where}.` };
}

/** Ends a special now, everywhere it is on: taken off, so it no longer shows or counts. A refused delete returns no error, so it is checked. */
export async function removeOffer(specialId: string): Promise<Result> {
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(specialId)) return { ok: false, error: 'No such offer.' };
  // The whole special, at every property and unit it covers.
  const del = await me.sb.from('leasing_offers').delete().eq('special_id', specialId).select('id');
  if (del.error || !del.data?.length) return { ok: false, error: 'The offer wasn’t removed: you may not have Edit on Units.' };
  revalidatePath('/leasing', 'layout');
  return { ok: true, message: 'Offer removed.' };
}

/* ------------------------------------------------- reservations (owner, Dec 29 2026) */

/**
 * Reserve a vacant unit for a lead in Rent Manager. The person needs Edit on leads and the Reserve units action, and
 * must see the lead and the unit with their own session (their property limit); Rent Manager is then written with the
 * service client through lib/leasing-reserve.ts, which logs every attempt.
 */
export async function reserveUnitForLead(x: { leadId: string; unitId: string; moveIn: string; first?: string; last?: string; transfer?: boolean }): Promise<Result> {
  if (!isId(x?.leadId) || !isId(x?.unitId)) return { ok: false, error: 'Choose the unit to reserve.' };
  const me = await who([['leasing.leads.leads', 'edit'], ['leasing.reserve_unit', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const [{ data: lead }, { data: unit }] = await Promise.all([
    me.sb.from('leasing_leads').select('id').eq('id', x.leadId).maybeSingle(),
    me.sb.from('leasing_units').select('id, facts:leasing_unit_facts(offer)').eq('id', x.unitId).maybeSingle(),
  ]);
  if (!lead) return { ok: false, error: 'That lead wasn’t found, or it is at a property you don’t have.' };
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const { reserveUnit } = await import('@/lib/leasing-reserve');
  const r = await reserveUnit(db, { leadId: x.leadId, unitId: x.unitId, moveIn: String(x.moveIn ?? ''), first: String(x.first ?? '').slice(0, 60),
    last: String(x.last ?? '').slice(0, 60), by: me.id, transfer: x.transfer === true });
  revalidatePath('/leasing/units');
  revalidatePath(`/leasing/leads/${x.leadId}`);
  return r;
}

/**
 * Take a unit's reservation off, in Rent Manager and then the portal (owner, Dec 30 2026). The same power as reserving
 * one: Reserve units in Rent Manager, on a lead the person can edit; the unit must be one they can see.
 */
export async function releaseReservation(unitId: string, leadId?: string | null): Promise<Result> {
  if (!isId(unitId)) return { ok: false, error: 'That unit wasn’t found.' };
  const me = await who([['leasing.leads.leads', 'edit'], ['leasing.reserve_unit', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { data: unit } = await me.sb.from('leasing_units').select('id').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const { releaseUnit } = await import('@/lib/leasing-reserve');
  const r = await releaseUnit(db, { unitId, by: me.id });
  revalidatePath('/leasing/units');
  revalidatePath('/compliance/make-ready');
  if (leadId && isId(leadId)) revalidatePath(`/leasing/leads/${leadId}`);
  return r;
}

/** Change a reserved unit's move-in date in Rent Manager (and so on the make-ready board). */
export async function setReservedMoveIn(unitId: string, moveIn: string): Promise<Result> {
  if (!isId(unitId)) return { ok: false, error: 'That unit wasn’t found.' };
  const me = await who([['leasing.units.units', 'edit'], ['leasing.move_in_rm', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { data: unit } = await me.sb.from('leasing_units').select('id').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const { setMoveIn } = await import('@/lib/leasing-reserve');
  const r = await setMoveIn(db, { unitId, moveIn: String(moveIn ?? ''), by: me.id });
  revalidatePath('/leasing/units');
  revalidatePath('/compliance/make-ready');
  return r;
}

/** The team's note on a reserved unit (kept in the portal; Rent Manager doesn't hold it). */
export async function saveReservedNote(unitId: string, note: string): Promise<Result> {
  if (!isId(unitId)) return { ok: false, error: 'That unit wasn’t found.' };
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const text = String(note ?? '').trim();
  if (text.length > 1000) return { ok: false, error: 'Keep the note under 1,000 characters.' };
  const { data: unit } = await me.sb.from('leasing_units').select('id, name').eq('id', unitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  const { error } = await me.sb.from('leasing_unit_facts')
    .upsert({ id: unitId, reserved_note: text || null, updated_at: new Date().toISOString(), updated_by: me.id }, { onConflict: 'id' });
  if (error) return { ok: false, error: `It couldn’t be saved: ${error.message}` };
  revalidatePath('/leasing/units');
  return { ok: true, message: text ? `Saved the note on ${unit.name}.` : `Cleared the note on ${unit.name}.` };
}

/* ------------------------------------------------------- outside brokers (owner, Dec 29 2026) */

/** Add or change an outside broker on Leasing setup: a person signed up to the portal, and their firm. */
export async function saveBroker(x: { id?: string | null; user_id?: string | null; name: string; firm?: string | null; email?: string | null; phone?: string | null; active?: boolean }): Promise<Result> {
  const me = await who([['leasing.settings.brokers', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const name = String(x?.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, error: 'Give the broker’s name.' };
  if (name.length > 120) return { ok: false, error: 'Keep the name under 120 characters.' };
  const email = String(x.email ?? '').trim().toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'That email doesn’t look right.' };
  const userId = isId(x.user_id) ? x.user_id : null;
  // A broker is a person signed up with the Outside broker role; there is no broker without a sign-in (owner, Dec 30 2026).
  if (!isId(x.id) && !userId) return { ok: false, error: 'Sign the broker up on Administration › Users with the Outside broker role first.' };
  if (userId) {
    const { data: p } = await me.sb.from('profiles').select('perm_template').eq('id', userId).maybeSingle();
    if (p?.perm_template !== 'outside_broker') return { ok: false, error: 'Only a person with the Outside broker role can be a broker.' };
  }
  const row: Record<string, unknown> = { name, firm: String(x.firm ?? '').trim().slice(0, 120) || null, email, phone: String(x.phone ?? '').trim().slice(0, 40) || null,
    user_id: userId, active: x.active !== false, updated_at: new Date().toISOString(), updated_by: me.id };
  const q = isId(x.id) ? me.sb.from('leasing_brokers').update(row).eq('id', x.id).select('id') : me.sb.from('leasing_brokers').insert({ ...row, created_by: me.id }).select('id');
  const { data, error } = await q;
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? 'That person is already a broker.' : `It couldn’t be saved: ${error.message}` };
  if (!data?.length) return { ok: false, error: 'It wasn’t saved: you may not have Edit on brokers.' };
  revalidatePath('/leasing/setup');
  return { ok: true, message: `Saved ${name}.` };
}

/**
 * A broker's own details, from their units page (owner, Dec 30 2026: an outside broker signs in, and is asked for what
 * Leasing setup needs). Only an outside broker (their permissions give them Units for brokers alone), only their own
 * row, tied to their sign-in. A row Leasing paused stays paused: a broker can't turn themselves back on.
 */
export async function saveMyBrokerDetails(x: { name: string; firm?: string | null; phone: string }): Promise<Result> {
  const me = await who([['leasing.brokers.units', 'view']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!brokerOnly(await myPermissions())) return { ok: false, error: 'Only an outside broker gives their details here; Leasing setup keeps the brokers.' };
  const name = String(x?.name ?? '').replace(/\s+/g, ' ').trim();
  const phone = String(x?.phone ?? '').replace(/\s+/g, ' ').trim();
  const firm = String(x?.firm ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, error: 'Give your name.', field: 'name' };
  if (name.length > 120) return { ok: false, error: 'Keep the name under 120 characters.', field: 'name' };
  if (phone.replace(/\D/g, '').length < 10) return { ok: false, error: 'Give a phone number with its area code.', field: 'phone' };
  if (phone.length > 40 || firm.length > 120) return { ok: false, error: 'That is longer than a phone or firm name can be.' };
  // The service client writes the one row tied to this sign-in: a broker can't write Leasing's tables themselves.
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const { data: profile } = await db.from('profiles').select('email').eq('id', me.id).maybeSingle();
  const now = new Date().toISOString();
  const { data: row } = await db.from('leasing_brokers').select('id').eq('user_id', me.id).maybeSingle();
  const fields = { name, firm: firm || null, phone, email: profile?.email ?? null, updated_at: now, updated_by: me.id };
  const { error } = row
    ? await db.from('leasing_brokers').update(fields).eq('id', row.id)
    : await db.from('leasing_brokers').insert({ ...fields, user_id: me.id, active: true, created_by: me.id });
  if (error) return { ok: false, error: `Your details couldn’t be saved: ${error.message}` };
  revalidatePath('/leasing/brokers');
  revalidatePath('/leasing/setup');
  return { ok: true, message: 'Thank you. Your details are saved.' };
}
