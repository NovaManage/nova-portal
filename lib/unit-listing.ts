/**
 * Listing a unit for leasing, shared by Leasing › Units, the make-ready board and Move-outs (owner, Dec 29 2026: "the
 * people assigning and assessing the work ... should be able to say this unit is ready to be leased out and the leasing
 * team would pick up from there"). One flag, leasing_unit_facts.offer, and one choice of which outside brokers see the
 * unit, whichever page sets them. Read with the person's own session: the board and Move-outs read Leasing's units.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type BrokerShare = 'none' | 'all' | 'some';
/** `specials`: every broker who sees it may offer Nova's specials; otherwise only `specialsIds` (owner, Dec 30 2026: per broker). */
export type Listing = { unitId: string; offer: boolean; share: BrokerShare; brokerIds: string[]; specials: boolean; specialsIds: string[]; status: string; heldFor: string | null; moveIn: string | null };
export type BrokerChoice = { id: string; name: string; firm: string | null };
export const SHARE_LABEL: Record<BrokerShare, string> = { none: 'No outside brokers', all: 'Every outside broker', some: 'Chosen brokers' };

export const listingKey = (loc: number | null | undefined, unit: number | null | undefined) => (loc && unit ? `${loc}:${unit}` : '');

/** The listing of each unit given by its Rent Manager location and UnitID, keyed `loc:unit`. */
export async function loadListings(sb: SupabaseClient, units: Array<{ loc: number | null; unit: number | null }>): Promise<Record<string, Listing>> {
  const out: Record<string, Listing> = {};
  const ids = [...new Set(units.map((u) => Number(u.unit)).filter((x) => x > 0))];
  for (let k = 0; k < ids.length; k += 300) {
    const { data, error } = await sb.from('leasing_units')
      .select('id, rm_location_id, rm_unit_id, status, held_for, reserved_move_in, facts:leasing_unit_facts(offer, broker_share, broker_specials), brokers:leasing_unit_brokers(broker_id), deals:leasing_unit_broker_specials(broker_id)')
      .is('gone_at', null).in('rm_unit_id', ids.slice(k, k + 300));
    // Before the listing columns exist, or for someone who can't read Leasing's units: no switch.
    if (error) return out;
    for (const r of (data ?? []) as any[]) {
      const f = Array.isArray(r.facts) ? r.facts[0] : r.facts;
      out[listingKey(r.rm_location_id, r.rm_unit_id)] = { unitId: r.id, offer: f ? f.offer !== false : true, share: f?.broker_share ?? 'none',
        specials: !!f?.broker_specials, specialsIds: ((r.deals ?? []) as any[]).map((b) => b.broker_id), brokerIds: ((r.brokers ?? []) as any[]).map((b) => b.broker_id), status: r.status,
        heldFor: r.status === 'reserved' ? r.held_for ?? null : null, moveIn: r.status === 'reserved' ? r.reserved_move_in ?? null : null };
    }
  }
  return out;
}

/** Active outside brokers to choose from. */
export async function loadBrokerChoices(sb: SupabaseClient): Promise<BrokerChoice[]> {
  // Only a broker who signs in can be chosen (owner, Dec 30 2026: "require a user login to be able to be an outside broker").
  const { data, error } = await sb.from('leasing_brokers').select('id, name, firm').eq('active', true).not('user_id', 'is', null).order('name');
  return error ? [] : ((data ?? []) as BrokerChoice[]);
}

/** What a listing choice must be: a share of none, all or chosen brokers, and at least one broker when chosen. */
export function listingProblem(x: { share: unknown; brokerIds: unknown }): string | null {
  if (!['none', 'all', 'some'].includes(String(x.share))) return 'Choose which outside brokers see it.';
  if (x.share === 'some' && (!Array.isArray(x.brokerIds) || !x.brokerIds.length)) return 'Choose at least one broker, or pick every broker or none.';
  return null;
}

/**
 * Who may offer Nova's specials, as saved: every broker who sees the unit (`all`), or the chosen ones among them. Choosing
 * every broker who sees it is saved as every broker, so one added later may too; a broker who doesn't see the unit is dropped.
 */
export function specialsChoice(share: BrokerShare, seeing: string[], chosen: string[]): { all: boolean; ids: string[] } {
  if (share === 'none') return { all: false, ids: [] };
  const picked = [...new Set(chosen)].filter((b) => seeing.includes(b));
  if (seeing.length && picked.length === seeing.length) return { all: true, ids: [] };
  return { all: false, ids: picked };
}

/** Whether one broker may offer the specials on a unit. */
export const maySpecials = (l: { specials: boolean; specialsIds: string[] }, brokerId: string | null) =>
  l.specials || (!!brokerId && l.specialsIds.includes(brokerId));
