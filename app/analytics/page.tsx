import { supabaseServer } from '@/lib/supabase/server';
import ReportsView from './ReportsView';
import { insurancePart } from '@/lib/insurance-part';
import { cashMonths, readScheduledCash } from '@/lib/insurance-months';
import { ReportPart } from '../policies/PolicyParts';
import { Empty, Page, PageHead } from '@/components/ui';
import { refusal } from '@/lib/permissions/server';
import { readRenewalEstimates, estimateRows, estimateAccrualRows, bases, type Estimate } from '@/lib/renewal-estimate';
import { todayNY } from '@/lib/dates';
import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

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
  // Read whole: one read stops at 1,000 rows whatever .limit asks, so the figures past it went missing.
  // The history view has one row per allocation and group; the building view one per allocation and building.
  const [{ data: history }, { data: buildings }, foundation] = await Promise.all([
    readAll(() => sb.from('v_history').select('*').order('policy_year').order('allocation_id').order('group_name')),
    readAll(() => sb.from('v_building_cost').select('*').order('policy_year').order('property_id').order('building')
      .order('written_on').order('policy_type').order('category').order('premium_share')),
    loadPropertyFoundation(sb, { tree: true }),
  ]);
  // The analytics are premiums and costs: Policies › Money and accruals (security review H2).
  if (await refusal(sb, 'insurance.policies.money', 'view')) {
    return (
      <Page template="list">
        <PageHead title="Insurance reports" lede="What insurance has cost, by property and policy year, and by building." />
        <ReportsView startTab={tab} analytics={null} history={history ?? []} buildings={buildings ?? []} foundation={foundation}
          hidden={<Empty title="Hidden">These figures are premiums and costs, which are part of Policies › Money and accruals.</Empty>} />
      </Page>
    );
  }
  const months = cashMonths();
  const byYear = { data: history };
  const [mix, financing, renewalChange, cash, renewalCash, live] = await Promise.all([
    sb.from('v_funding_mix').select('*').order('policy_year', { ascending: false }),
    sb.from('v_financing_cost').select('*').order('policy_year', { ascending: false }),
    sb.from('v_renewal_change').select('*').limit(60),
    // Per policy, so the property filter can narrow it (the old monthly sum had no policy on it).
    readScheduledCash(sb, months).then((data) => ({ data })),
    // Renewals not yet recorded: estimated from recent renewals, paid by the expiring policy's terms.
    readRenewalEstimates(sb, months, todayNY()).catch(() => [] as Estimate[]),
    sb.from('v_policy_list').select('effective_status, total_premium'),
  ]);


  // Which properties (and parts) and entities each policy touches: the filter narrows anything recorded
  // per policy with them (the shared property filter; a part counts under its property).
  const { data: allocs } = await readAll(() => sb.from('policy_allocations_seen')
    .select('id, policy_id, premium, ended_date, property_id, entities(name), properties(name, parent_property_id)').order('id'));
  const nameById = new Map(foundation.properties.map((p) => [p.id, p.name]));

  const scope = new Map<string, { properties: string[]; entities: string[] }>();
  for (const a of allocs ?? []) {
    if (!scope.has(a.policy_id)) scope.set(a.policy_id, { properties: [], entities: [] });
    const e = scope.get(a.policy_id)!;
    if (a.property_id && !e.properties.includes(a.property_id)) e.properties.push(a.property_id);
    const ename = (a as any).entities?.name;
    if (ename && !e.entities.includes(ename)) e.entities.push(ename);
  }

  /* Insurance expense by month for the same twelve months, every row (the view has one per month,
     property, kind and category, past the thousand rows one read returns). */
  // In a fixed order, so no row falls between two pages (the shared readAll).
  const { data: accrualRows } = await readAll(() => sb.from('v_monthly_accrual')
    .select('period_month, entity, property, rollup_property, policy_type, category, amount, property_id')
    .gte('period_month', months[0]).lte('period_month', months[months.length - 1])
    .order('period_month').order('entity').order('property_id').order('policy_type').order('category'));

  /* For the cash report (owner, Nov 27 2026): each policy's properties with their share of its premium,
     so a portfolio's cash is its part of each payment, and each policy's number, kind and carrier. */
  const shareLines = (allocs ?? []).map((a: any) => {
    const name = a.properties?.name ?? null;
    const parent = a.properties?.parent_property_id ? (nameById.get(a.properties.parent_property_id) as string) ?? null : null;
    return { policy_id: a.policy_id, property: name, parent, entity: a.entities?.name ?? null, property_id: a.property_id ?? null,
      // Groups are matched by the shared property filter, by property_id; names stay for the words on screen.
      groups: [] as string[],
      premiumCents: a.premium == null ? null : Math.round(Number(a.premium) * 100), ended_date: a.ended_date ?? null };
  });
  const { data: polInfo } = await readAll(() => sb.from('policies_seen').select('id, policy_number, pay_type, policy_types(code), carriers(name)').order('id'));
  const policies = Object.fromEntries(((polInfo ?? []) as any[]).map((p) => [p.id,
    { number: p.policy_number, type: p.policy_types?.code ?? null, carrier: p.carriers?.name ?? null, pay_type: p.pay_type }]));

  return (
    <Page template="dashboard">
      <PageHead title="Insurance reports"
        lede="Cash going out each month for any property, group or entity, the expense by month as the journals spread it, what the programme costs and where, and each property's cost over the years. Drafts are left out; figures appear as policies go live." />
      <ReportsView startTab={tab} history={history ?? []} buildings={buildings ?? []} foundation={foundation}
        money={{ months, scheduled: cash.data ?? [], renewals: estimateRows(renewalCash as Estimate[], months),
          renewalBases: bases(renewalCash as Estimate[]), renewalCount: (renewalCash as Estimate[]).length,
          accrual: [...accrualRows,
            ...estimateAccrualRows(renewalCash as Estimate[], months, shareLines.reduce((m, l) => m.set(l.policy_id, [...(m.get(l.policy_id) ?? []), l]), new Map<string, any[]>()))],
          shareLines, policies }}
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
