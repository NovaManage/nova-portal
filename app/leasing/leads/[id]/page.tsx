import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadEvents, loadLead, loadLeadRm, loadLeadShowings, loadLeasingSettings, loadPropertyChoices, loadUnitChoices } from '@/lib/leasing-data';
import LeadView from './LeadView';

export const dynamic = 'force-dynamic';

/** One lead: who they are, what they asked, its stage and agent, and everything that happened. */
export default async function LeasingLead({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.leads', 'view')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // Row level security decides: a lead at a property outside the person's limit reads as no lead.
  const lead = await loadLead(sb, id);
  if (!lead) notFound();
  const [p, events, agents, properties, settings, showings, rm, units] = await Promise.all([
    myPermissions(), loadEvents(sb, id), loadAgents(sb, { removed: true }), loadPropertyChoices(sb), loadLeasingSettings(sb),
    loadLeadShowings(sb, id), loadLeadRm(sb, id), loadUnitChoices(sb),
  ]);
  return (
    <LeadView lead={lead} events={events} canEdit={holds(p, 'leasing.leads.leads', 'edit')}
      agents={agents.filter((a) => a.active || a.id === lead.agent_id).map((a) => ({ id: a.id, name: a.name, property_ids: a.property_ids, hours: a.hours }))}
      properties={properties} lostReasons={settings.lost_reasons} targetMin={settings.first_contact_minutes}
      showings={showings} rm={rm} units={units} showingMinutes={settings.showing_minutes} telebroadLink={settings.telebroad_link} telebroadTextLink={settings.telebroad_text_link} />
  );
}
