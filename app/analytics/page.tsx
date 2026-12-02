import { supabaseServer } from '@/lib/supabase/server';
import ReportsView from './ReportsView';
import { insurancePart } from '@/lib/insurance-part';
import { cashMonths, readScheduledCash } from '@/lib/insurance-months';
import { ReportPart } from '../policies/PolicyParts';
import { Empty, Page, PageHead } from '@/components/ui';
import { refusal } from '@/lib/permissions/server';
import { readRenewalEstimates, estimateRows, estimateAccrualRows, bases, type Estimate } from '@/lib/renewal-estimate';
import { todayNY } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/**
 * Insurance › Reports (owner, Nov 26 2026: Analytics and History are one page, nothing of either
 * lost): what the programme costs and where (the analytics), what each property has cost across
 * policy years, and the same one level down, by building.
 */
export default async function Reports({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sb = await supabaseServer();
  const { tab } = await searchParams;
  // Someone limited to certain properties: premium at their properties only (lib/insurance-part).
  const part = await insurancePart(sb, 'insurance.reports');
  if (part) return <ReportPart part={part} title="What your properties have cost"
    lede="Premium by policy year, property and coverage, worked out from the share allocated to your properties, expired terms included." />;
  const [{ data: history }, { data: buildings }] = await Promise.all([
    sb.from('v_history').select('*').order('policy_year').limit(20000),
    sb.from('v_building_cost').select('*').limit(20000),
  ]);
  // The analytics are premiums and costs: Policies › Money and accruals (security review H2).
  if (await refusal(sb, 'insurance.policies.money', 'view')) {
    return (
      <Page template="list">
        <PageHead title="Insurance reports" lede="What insurance has cost, by property and policy year, and by building." />
        <ReportsView startTab={tab} analytics={null} history={history ?? []} buildings={buildings ?? []}
          hidden={<Empty title="Hidden">These figures are premiums and costs, which are part of Policies › Money and accruals.</Empty>} />
      </Page>
    );
  }
  const months = cashMonths();
  const [byYear, mix, financing, renewalChange, cash, renewalCash, live] = await Promise.all([
    sb.from('v_history').select('*').limit(20000),
    sb.from('v_funding_mix').select('*').order('policy_year', { ascending: false }),
    sb.from('v_financing_cost').select('*').order('policy_year', { ascending: false }),
    sb.from('v_renewal_change').select('*').limit(60),
    // Per policy, so the property filter can narrow it (the old monthly sum had no policy on it).
    readScheduledCash(sb, months).then((data) => ({ data })),
    // Renewals not yet recorded: estimated from recent renewals, paid by the expiring policy's terms.
    readRenewalEstimates(sb, months, todayNY()).catch(() => [] as Estimate[]),
    sb.from('v_policy_list').select('effective_status, total_premium'),
  ]);


  // Which properties, entities and groups each policy touches — the analytics
  // filter needs this to narrow anything that is recorded per policy.
  const { data: allocs } = await sb.from('policy_allocations_seen')
    .select('policy_id, premium, ended_date, entities(name), properties(name, parent_property_id)')
    .limit(20000);
  const { data: props } = await sb.from('properties')
    .select('id, name, parent_property_id, property_group_members(property_groups(name))');

  const nameById = new Map((props ?? []).map((p: any) => [p.id, p.name]));
  const groupsOf = new Map((props ?? []).map((p: any) => [
    p.name,
    (p.property_group_members ?? [])
      .map((m: any) => m.property_groups?.name).filter(Boolean) as string[],
  ]));

  const scope = new Map<string, { properties: string[]; entities: string[]; groups: string[] }>();
  for (const a of allocs ?? []) {
    const pname = (a as any).properties?.name;
    const parent = (a as any).properties?.parent_property_id;
    const rolled = parent ? nameById.get(parent) : null;
    if (!scope.has(a.policy_id)) {
      scope.set(a.policy_id, { properties: [], entities: [], groups: [] });
    }
    const e = scope.get(a.policy_id)!;
    if (pname) {
      e.properties.push(pname);
      if (rolled) e.properties.push(rolled as string);
      e.groups.push(...(groupsOf.get(pname) ?? []));
      if (rolled) e.groups.push(...(groupsOf.get(rolled as string) ?? []));
    }
    const ename = (a as any).entities?.name;
    if (ename) e.entities.push(ename);
  }

  /* Insurance expense by month for the same twelve months, every row (the view has one per month,
     property, kind and category, past the thousand rows one read returns). */
  const accrualRows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await sb.from('v_monthly_accrual').select('period_month, entity, property, rollup_property, policy_type, amount')
      .gte('period_month', months[0]).lte('period_month', months[months.length - 1]).range(from, from + 999);
    accrualRows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  /* For the cash report (owner, Nov 27 2026): each policy's properties with their share of its premium,
     so a portfolio's cash is its part of each payment, and each policy's number, kind and carrier. */
  const shareLines = (allocs ?? []).map((a: any) => {
    const name = a.properties?.name ?? null;
    const parent = a.properties?.parent_property_id ? (nameById.get(a.properties.parent_property_id) as string) ?? null : null;
    return { policy_id: a.policy_id, property: name, parent, entity: a.entities?.name ?? null,
      groups: [...new Set([...(groupsOf.get(name) ?? []), ...(parent ? groupsOf.get(parent) ?? [] : [])])],
      premiumCents: a.premium == null ? null : Math.round(Number(a.premium) * 100), ended_date: a.ended_date ?? null };
  });
  const { data: polInfo } = await sb.from('policies_seen').select('id, policy_number, pay_type, policy_types(code), carriers(name)').limit(5000);
  const policies = Object.fromEntries(((polInfo ?? []) as any[]).map((p) => [p.id,
    { number: p.policy_number, type: p.policy_types?.code ?? null, carrier: p.carriers?.name ?? null, pay_type: p.pay_type }]));

  return (
    <Page template="dashboard">
      <PageHead title="Insurance reports"
        lede="Cash going out each month for any property, group or entity, the expense by month as the journals spread it, what the programme costs and where, and each property's cost over the years. Drafts are left out; figures appear as policies go live." />
      <ReportsView startTab={tab} history={history ?? []} buildings={buildings ?? []}
        money={{ months, scheduled: cash.data ?? [], renewals: estimateRows(renewalCash as Estimate[], months),
          renewalBases: bases(renewalCash as Estimate[]), renewalCount: (renewalCash as Estimate[]).length,
          accrual: [...accrualRows,
            ...estimateAccrualRows(renewalCash as Estimate[], months, shareLines.reduce((m, l) => m.set(l.policy_id, [...(m.get(l.policy_id) ?? []), l]), new Map<string, any[]>()))],
          shareLines, policies,
          groupsOfProperty: Object.fromEntries(groupsOf) }}
        analytics={{
        history: byYear.data ?? [],
        cash: cash.data ?? [],
        renewalCash: estimateRows(renewalCash as Estimate[], months),
        months: months,
        financing: financing.data ?? [],
        mix: mix.data ?? [],
        renewalChange: renewalChange.data ?? [],
        live: live.data ?? [],
        scope: Object.fromEntries(scope),
      }} />
    </Page>
  );
}
