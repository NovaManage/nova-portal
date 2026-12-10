import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadEvents, loadLead, loadLeadRm, loadLeadShowings, loadLeasingSettings, loadOffers, loadPropertyChoices, loadUnitChoices } from '@/lib/leasing-data';
import { offerFor, offerWords } from '@/lib/leasing-closing-core';
import { todayNY, dayWords } from '@/lib/dates';
import { phoneWords, signatureText } from '@/lib/leasing-autoreply-core';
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
  const today = todayNY();
  const [p, events, agents, properties, settings, showings, rm, units, offers, { data: reply }] = await Promise.all([
    myPermissions(), loadEvents(sb, id), loadAgents(sb, { removed: true }), loadPropertyChoices(sb), loadLeasingSettings(sb),
    loadLeadShowings(sb, id), loadLeadRm(sb, id), loadUnitChoices(sb), loadOffers(sb, today),
    sb.from('leasing_autoreplies').select('id, status, subject, body, flags, facts, drafted_at, sent_at, sent_auto, error').eq('lead_id', id).maybeSingle(),
  ]);
  // An automatic reply is signed by the lead's agent (owner, Dec 10 2026).
  const signature = signatureText({ ...settings, signature_phone: phoneWords(settings.signature_phone) }, lead.agent_name ?? reply?.facts?.agent_name ?? null);
  // A first-month offer on the unit they saw last, else on their property (owner, Dec 8 2026).
  const lastUnit = [...showings].filter((s) => s.unit_id).sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0]?.unit_id ?? null;
  const { data: lastUnitRow } = lastUnit ? await sb.from('leasing_units').select('property_id').eq('id', lastUnit).maybeSingle() : { data: null };
  const offer = offerFor(offers, { id: lastUnit, property_id: [lastUnitRow?.property_id ?? null, lead.property_id] }, today);
  return (
    <LeadView lead={lead} events={events} canEdit={holds(p, 'leasing.leads.leads', 'edit')}
      agents={agents.filter((a) => a.active || a.id === lead.agent_id).map((a) => ({ id: a.id, name: a.name, property_ids: a.property_ids, hours: a.hours }))}
      properties={properties} lostReasons={settings.lost_reasons} targetMin={settings.first_contact_minutes}
      showings={showings} rm={rm} units={units} showingMinutes={settings.showing_minutes} telebroadLink={settings.telebroad_link} telebroadTextLink={settings.telebroad_text_link}
      offer={offer ? offerWords(offer, dayWords(offer.ends_on)) : null} reply={reply ?? null} signature={signature} />
  );
}
