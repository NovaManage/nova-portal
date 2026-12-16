import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import PropertyLimitNote from '@/components/PropertyLimitNote';
import { holds, isLimited, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadInboxRuns, loadJobRuns, loadLeasingSettings, loadListings, loadPropertyChoices } from '@/lib/leasing-data';
import { googleConfigured } from '@/lib/google-workspace';
import { archiveEnabled } from '@/lib/leasing-inbox';
import { aiConfigured } from '@/lib/ai';
import SetupView from './SetupView';

export const dynamic = 'force-dynamic';
// "Read everything now" runs every reader and the leads' history in one press (lib/leasing-actions.ts).
export const maxDuration = 300;

/** The leasing inbox, the answer targets, lost reasons, Zillow listings and agents, and the inbox reads. */
export default async function LeasingSetup() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.settings', 'view')) notFound();
  // Every property's listings and agents: not for someone limited to certain properties (permissions part 4).
  if (await isLimited()) return <PropertyLimitNote what="Leasing setup" />;
  const [p, settings, listings, agents, runs, jobs, { data: reading }, { data: costs }] = await Promise.all([
    myPermissions(), loadLeasingSettings(sb), loadListings(sb), loadAgents(sb), loadInboxRuns(sb, 12), loadJobRuns(sb, 20),
    sb.from('leasing_research_runs').select('status, from_month, to_month, cursor, counts, error, started_at, updated_at, finished_at').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    // What the reading has cost: the server's ledger, read as the server (no signed-in person reads ai_usage).
    (supabaseAdmin() ?? sb).from('ai_usage').select('cost_usd, at').eq('purpose', 'leasing_research'),
  ]);
  // Every property choice, keeping what an agent, a listing or the hidden list already holds.
  const properties = await loadPropertyChoices(sb, [...settings.hidden_property_ids, ...listings.map((l) => l.property_id).filter(Boolean) as string[],
    ...agents.flatMap((a) => a.property_ids)]);
  // This reading's own spending: what earlier readings spent isn't counted against it.
  const research = reading ? { ...reading, spent: (costs ?? []).filter((r: any) => r.at >= reading.started_at).reduce((t: number, r: any) => t + Number(r.cost_usd ?? 0), 0) } : null;
  return (
    <SetupView settings={settings} listings={listings} agents={agents} properties={properties} runs={runs} jobs={jobs}
      can={{
        general: holds(p, 'leasing.settings.general', 'edit'), listings: holds(p, 'leasing.settings.listings', 'edit'),
        agents: holds(p, 'leasing.settings.agents', 'edit'), leads: holds(p, 'leasing.leads.leads', 'edit'),
        read: holds(p, 'leasing.settings', 'edit') && holds(p, 'leasing.read_inbox', 'allow'),
      }}
      google={googleConfigured()} archiving={archiveEnabled()} webhook={Boolean(process.env.TELEBROAD_WEBHOOK_SECRET)} ai={aiConfigured()} research={research as any} />
  );
}
