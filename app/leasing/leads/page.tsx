import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadLeads, loadPropertyChoices } from '@/lib/leasing-data';
import LeadsView from './LeadsView';

export const dynamic = 'force-dynamic';

/** Every lead of the period chosen (90 days unless asked), filtered on the page; and adding one by hand. */
export default async function LeasingLeads({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.leads', 'view')) notFound();
  const sp = await searchParams;
  const days = sp.days === '365' ? 365 : sp.days === '30' ? 30 : 90;
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [p, leads, agents, properties] = await Promise.all([myPermissions(), loadLeads(sb, since), loadAgents(sb), loadPropertyChoices(sb)]);
  return (
    <LeadsView leads={leads} days={days} agents={agents.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, property_ids: a.property_ids }))}
      properties={properties} canEdit={holds(p, 'leasing.leads.leads', 'edit')}
      startAdding={sp.add === '1'} stage={sp.stage ?? null} />
  );
}
