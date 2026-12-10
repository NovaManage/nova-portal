import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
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
  const [p, settings, listings, agents, properties, runs, jobs] = await Promise.all([
    myPermissions(), loadLeasingSettings(sb), loadListings(sb), loadAgents(sb), loadPropertyChoices(sb), loadInboxRuns(sb, 12), loadJobRuns(sb, 20),
  ]);
  return (
    <SetupView settings={settings} listings={listings} agents={agents} properties={properties} runs={runs} jobs={jobs}
      can={{
        general: holds(p, 'leasing.settings.general', 'edit'), listings: holds(p, 'leasing.settings.listings', 'edit'),
        agents: holds(p, 'leasing.settings.agents', 'edit'), leads: holds(p, 'leasing.leads.leads', 'edit'),
        read: holds(p, 'leasing.settings', 'edit') && holds(p, 'leasing.read_inbox', 'allow'),
      }}
      google={googleConfigured()} archiving={archiveEnabled()} webhook={Boolean(process.env.TELEBROAD_WEBHOOK_SECRET)} ai={aiConfigured()} />
  );
}
