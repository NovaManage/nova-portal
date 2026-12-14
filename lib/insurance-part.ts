/**
 * Insurance for someone limited to certain properties (owner, Nov 2026): their part of the
 * policies, read only. Server only.
 *
 * A policy covers several properties, and its own figures (total premium, taxes, the payment
 * schedule, financing, quotes, documents) are for every one of them. So a limited person
 * never reads the policy whole: the policies table and everything over a whole policy are
 * readable only by people with no limit (scripts/sql/2026-11-19-property-scope-their-part.sql).
 * What they get instead:
 *   - the allocations and accruals at their properties, read with their own session (row level
 *     security cuts them down) and cut down again here by their scope;
 *   - for the policies those allocations are on, only the words that describe a policy (number,
 *     type, carrier, broker, dates, state), read with the service client after the area check,
 *     never a money column;
 *   - every figure worked out from their rows alone (lib/permissions/scope-part).
 * The renewal's stage is read the same way (its words, never its quotes).
 */
import { supabaseAdmin } from '@/lib/supabase/admin';
import { myScope, refusal } from '@/lib/permissions/server';
import { partByProperty, partPolicies, seesAll, type Scope } from '@/lib/permissions/scope-part';

/** The words that describe a policy: nothing here is an amount. */
const POLICY_WORDS = 'id, policy_number, effective_date, expiration_date, pay_type, status, is_draft, record_only, source_row, '
  + 'policy_type, category, carrier, brokerage, effective_status, has_successor';

export type PartPolicy = {
  id: string; policy_number: string; effective_date: string; expiration_date: string; pay_type: string | null;
  status: string; is_draft: boolean; record_only: boolean; source_row: number | null; policy_type: string; category: string;
  carrier: string | null; brokerage: string | null; effective_status: string; has_successor: boolean;
  /** Their allocations' premium added up, to the cent (dollars, as text, like the list view). */
  total_premium: string; premium_missing: boolean;
  policy_allocations: PartAllocationRow[];
};
export type PartAllocationRow = {
  id: string; policy_id: string; premium: string | null; property_id: string | null; ended_date: string | null;
  properties: { name: string; unit_count: number | null; parent_property_id: string | null } | null;
  entities: { name: string } | null;
};
export type PartAccrual = { policy_id: string; property_id: string | null; period_month: string; category: string; amount: string };

/** `money`: whether they hold Policies › Money and accruals; without it no premium shows (review H2). */
export type InsurancePart = { scope: Scope; policies: PartPolicy[]; accruals: PartAccrual[]; money: boolean };

/** Every row of a read that can run past the thousand rows one read returns. */
async function readAll(q: () => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await q().range(from, from + 999);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * Their part, or null for someone with no limit (who reads the pages as before). `area` is
 * the area of the page asking; a person who may not see it gets nothing.
 */
export async function insurancePart(sb: any, area: 'insurance.policies' | 'insurance.renewals' | 'insurance.reports',
  opts: { accruals?: boolean } = {}): Promise<InsurancePart | null> {
  const scope = await myScope();
  if (seesAll(scope)) return null;
  const money = !(await refusal(sb, 'insurance.policies.money', 'view'));
  const empty: InsurancePart = { scope, policies: [], accruals: [], money };
  if (await refusal(sb, area, 'view', { part: true })) return empty;

  const allocs = partByProperty(await readAll(() => sb.from('policy_allocations_seen')
    .select('id, policy_id, premium, property_id, ended_date, properties(name, unit_count, parent_property_id), entities(name)')
    .order('id')), scope) as PartAllocationRow[];
  const ids = [...new Set(allocs.map((a) => a.policy_id))];
  const admin = supabaseAdmin();
  if (!ids.length || !admin) return empty;

  const [words, accrualRows] = await Promise.all([
    readAll(() => admin.from('v_policy_list').select(POLICY_WORDS).in('id', ids).order('id')),
    opts.accruals
      ? readAll(() => sb.from('accrual_entries').select('policy_id, property_id, period_month, category, amount')
        .in('policy_id', ids).order('period_month'))
      : Promise.resolve([]),
  ]);
  return {
    scope, money,
    // The policy's own total is never read; total_premium is theirs alone.
    policies: partPolicies(words as any[], allocs, scope) as PartPolicy[],
    accruals: partByProperty(accrualRows as PartAccrual[], scope),
  };
}

/**
 * Where each of their policies' renewals stands, by its stage's name only. `part` is what
 * insurancePart gave them: only its policies are asked about.
 */
export async function renewalStages(sb: any, part: InsurancePart): Promise<Record<string, string>> {
  const policyIds = part.policies.map((p) => p.id);
  const admin = supabaseAdmin();
  if (!admin || !policyIds.length || await refusal(sb, 'insurance.renewals', 'view', { part: true })) return {};
  const { data } = await admin.from('renewal_cycles_seen').select('policy_id, stage, closed_at').in('policy_id', policyIds);
  const out: Record<string, string> = {};
  for (const c of (data ?? []) as any[]) if (!c.closed_at || !out[c.policy_id]) out[c.policy_id] = c.stage;
  return out;
}
