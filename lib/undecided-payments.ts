/**
 * Policies where how the payments change is not decided yet (owner, Nov 26 2026): a property taken
 * off mid-term with no decision, or a cancelled policy still scheduled to pay installments after it
 * ended. Today lists them until someone decides (the policy's Actions › How the payments change),
 * because until then the schedule and the monthly cash still show the old amounts. The policy page
 * works out the same from the rows it already has (PolicyRecord, undecidedRemovals/cancelUndecided).
 */
export async function undecidedPayments(sb: any): Promise<{ id: string; policy_number: string; why: string }[]> {
  const { data: acts } = await sb.from('policy_actions_seen').select('policy_id, kind, prior')
    .is('undone_at', null).in('kind', ['remove_property', 'return_premium']);
  const decided = new Map<string, Set<string>>();
  for (const a of (acts ?? []) as any[]) if (a.kind === 'return_premium') {
    const s = decided.get(a.policy_id) ?? new Set<string>();
    for (const k of a.prior?.return_for ?? []) s.add(k);
    decided.set(a.policy_id, s);
  }
  const removed = new Map<string, number>();
  for (const a of (acts ?? []) as any[]) {
    if (a.kind !== 'remove_property' || !a.prior?.ended_allocation_id) continue;
    if (decided.get(a.policy_id)?.has(a.prior.ended_allocation_id)) continue;
    removed.set(a.policy_id, (removed.get(a.policy_id) ?? 0) + 1);
  }
  const { data: cancelled } = await sb.from('policies_seen').select('id, cancellation_date')
    .eq('status', 'cancelled').in('pay_type', ['financed', 'carrier_installment']);
  const candidates = ((cancelled ?? []) as any[]).filter((p) => p.cancellation_date && !decided.get(p.id)?.has('cancel'));
  const stillDue = new Set<string>();
  if (candidates.length) {
    const { data: due } = await sb.from('cash_events').select('policy_id, due_date').eq('kind', 'installment')
      .in('policy_id', candidates.map((p) => p.id));
    const endOf = new Map(candidates.map((p) => [p.id, p.cancellation_date]));
    for (const d of (due ?? []) as any[]) if (d.due_date > endOf.get(d.policy_id)) stillDue.add(d.policy_id);
  }
  const ids = [...new Set([...removed.keys(), ...stillDue])];
  if (!ids.length) return [];
  const { data: pols } = await sb.from('policies_seen').select('id, policy_number, pay_type').in('id', ids);
  return ((pols ?? []) as any[]).filter((p) => p.pay_type !== 'escrow').map((p) => ({
    id: p.id, policy_number: p.policy_number,
    why: stillDue.has(p.id) ? 'Cancelled, with installments still scheduled after it ended'
      : `${removed.get(p.id)} propert${removed.get(p.id) === 1 ? 'y' : 'ies'} taken off; the installments still show the old amounts`,
  })).sort((a, b) => a.policy_number.localeCompare(b.policy_number));
}
