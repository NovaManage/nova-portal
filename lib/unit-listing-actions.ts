'use server';

/**
 * Listing a unit for leasing and sharing it with outside brokers, from Leasing › Units, the make-ready board or
 * Move-outs (owner, Dec 29 2026). On Units it needs Edit on units. On the board and Move-outs it needs the page and its
 * own action, "List units for leasing" (owner: "a permission item and not available to everyone with access to
 * Compliance"); the person proves they see the unit there by reading its row with their own session, and the listing
 * is then saved with the service client, since Compliance people don't edit Leasing's tables.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { listingProblem, specialsChoice, type BrokerShare } from '@/lib/unit-listing';
import type { Result } from '@/lib/actions';

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

/** `specialsIds`: the brokers who may offer Nova's specials (owner, Dec 30 2026: per broker); every one who sees it is saved as all. */
export type ListingInput = { offer: boolean; share: BrokerShare; brokerIds: string[]; specialsIds: string[] };
export type ListingFrom = { from: 'units'; unitId: string } | { from: 'make_ready'; planId: number } | { from: 'move_outs'; locationId: number; leaseId: number };

const CHECKS: Record<ListingFrom['from'], Array<[string, Need]>> = {
  units: [['leasing.units.units', 'edit']],
  make_ready: [['compliance.make_ready.board', 'view'], ['compliance.list_units_mr', 'allow']],
  move_outs: [['compliance.move_outs.inspections', 'view'], ['compliance.list_units_mo', 'allow']],
};

export async function saveListing(where: ListingFrom, x: ListingInput): Promise<Result> {
  if (!where || !CHECKS[where.from]) return { ok: false, error: 'That unit wasn’t found.' };
  if (typeof x?.offer !== 'boolean') return { ok: false, error: 'Say whether it is offered.' };
  const bad = listingProblem(x);
  if (bad) return { ok: false, error: bad };
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { ok: false, error: 'Not signed in.' };
  const refused = await refusalAll(sb, CHECKS[where.from]);
  if (refused) return { ok: false, error: refused };

  // The unit, found from the row the person sees on their own page (their property limit decides).
  let loc: number | null = null, rmUnit: number | null = null, unitId: string | null = null;
  if (where.from === 'units') {
    if (!isId(where.unitId)) return { ok: false, error: 'That unit wasn’t found.' };
    unitId = where.unitId;
    const { data } = await sb.from('leasing_units').select('id').eq('id', unitId).maybeSingle();
    if (!data) return { ok: false, error: 'That unit wasn’t found, or it is at a property you don’t have.' };
  } else if (where.from === 'make_ready') {
    const { data } = await sb.from('compliance_make_readies').select('card_id, rm_location_id, rm_unit_id').eq('id', Number(where.planId)).maybeSingle();
    if (!data) return { ok: false, error: 'That unit isn’t on the board, or it is at a property you don’t have.' };
    loc = data.rm_location_id; rmUnit = data.rm_unit_id;
    // A unit from AppWork's board: its Rent Manager unit is on its card.
    if ((!loc || !rmUnit) && data.card_id) {
      const { data: card } = await sb.from('compliance_mr_cards').select('rm_location_id, rm_unit_id').eq('card_id', data.card_id).maybeSingle();
      loc = card?.rm_location_id ?? null; rmUnit = card?.rm_unit_id ?? null;
    }
  } else {
    const { data } = await sb.from('compliance_move_outs').select('location_id, rm_unit_id').eq('location_id', Number(where.locationId)).eq('lease_id', Number(where.leaseId)).maybeSingle();
    if (!data) return { ok: false, error: 'That move-out wasn’t found, or it is at a property you don’t have.' };
    loc = data.location_id; rmUnit = data.rm_unit_id;
  }
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  if (!unitId) {
    if (!loc || !rmUnit) return { ok: false, error: 'This unit isn’t matched to Rent Manager yet, so Leasing can’t list it.' };
    const { data } = await db.from('leasing_units').select('id').eq('rm_location_id', loc).eq('rm_unit_id', rmUnit).is('gone_at', null).maybeSingle();
    if (!data) return { ok: false, error: 'Leasing hasn’t read this unit from Rent Manager yet. Try again after the next units read.' };
    unitId = data.id;
  }
  // Brokers chosen must be real, active ones.
  let brokerIds: string[] = [];
  if (x.share === 'some') {
    const ids = [...new Set(x.brokerIds.filter(isId))];
    const { data } = await db.from('leasing_brokers').select('id').in('id', ids).eq('active', true).not('user_id', 'is', null);
    brokerIds = ((data ?? []) as any[]).map((b) => b.id);
    if (!brokerIds.length) return { ok: false, error: 'Choose at least one active broker.' };
  }
  // Who may offer the specials: among the brokers who see it. Every one who sees it is saved as all.
  let seeing = brokerIds;
  if (x.share === 'all') {
    const { data } = await db.from('leasing_brokers').select('id').eq('active', true).not('user_id', 'is', null);
    seeing = ((data ?? []) as any[]).map((b) => b.id);
  }
  const deals = specialsChoice(x.share, seeing, Array.isArray(x.specialsIds) ? x.specialsIds.filter(isId) : []);
  const now = new Date().toISOString();
  const { error } = await db.from('leasing_unit_facts').upsert({ id: unitId, offer: x.offer, held_reason: x.offer ? null : undefined, broker_share: x.share,
    broker_specials: deals.all, listed_from: where.from, updated_at: now, updated_by: me.id }, { onConflict: 'id' });
  if (error) return { ok: false, error: `It couldn’t be saved: ${error.message}` };
  // The chosen brokers: replace the list. The service client isn't refused a delete, so the delete always takes.
  const del = await db.from('leasing_unit_brokers').delete().eq('unit_id', unitId);
  if (del.error) return { ok: false, error: `The brokers couldn’t be changed: ${del.error.message}` };
  if (brokerIds.length) {
    const ins = await db.from('leasing_unit_brokers').insert(brokerIds.map((b) => ({ unit_id: unitId, broker_id: b, created_by: me.id })));
    if (ins.error) return { ok: false, error: `The brokers couldn’t be saved: ${ins.error.message}` };
  }
  const delS = await db.from('leasing_unit_broker_specials').delete().eq('unit_id', unitId);
  if (delS.error) return { ok: false, error: `Who may offer the specials couldn’t be changed: ${delS.error.message}` };
  if (deals.ids.length) {
    const insS = await db.from('leasing_unit_broker_specials').insert(deals.ids.map((b) => ({ unit_id: unitId, broker_id: b, created_by: me.id })));
    if (insS.error) return { ok: false, error: `Who may offer the specials couldn’t be saved: ${insS.error.message}` };
  }
  revalidatePath('/leasing/units');
  revalidatePath('/leasing/brokers');
  if (where.from === 'make_ready') revalidatePath('/compliance/make-ready');
  if (where.from === 'move_outs') revalidatePath('/compliance/move-outs');
  const shared = x.share === 'all' ? ' Every outside broker sees it.' : x.share === 'some' ? ` ${brokerIds.length} chosen broker${brokerIds.length === 1 ? '' : 's'} see it.` : '';
  return { ok: true, message: x.offer ? `Listed for leasing.${shared}` : 'Held back from leasing.' };
}
