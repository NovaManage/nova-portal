import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadEvents, loadLead, loadLeadRm, loadLeadShowings, loadLeasingSettings, loadOffers, loadPropertyChoices, loadUnitChoices } from '@/lib/leasing-data';
import { rmProspectLink } from '@/lib/leasing-reserve-core';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { noProrationTerms, offerWords, offersOn } from '@/lib/leasing-closing-core';
import { todayNY, dayWords } from '@/lib/dates';
import { signatureHtml, textSignOff } from '@/lib/leasing-autoreply-core';
import { signerFor } from '@/lib/leasing-autoreply';
import { signedIn } from '@/lib/supabase/who';
import LeadView from './LeadView';

export const dynamic = 'force-dynamic';

/** One lead: who they are, what they asked, its stage and agent, and everything that happened. */
export default async function LeasingLead({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.leads', 'view')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const today = todayNY();
  // Everything at once, the lead itself included (owner, Dec 16 2026: "Make sure all pages load quick"): reading the
  // lead first, then the rest, then who is signed in, was three waits in a row before the page could draw.
  // Row level security decides: a lead at a property outside the person's limit reads as no lead.
  // The property choices keep the lead's own property even when Leasing leaves it out (#108), so they wait on the lead alone.
  const leadP = loadLead(sb, id);
  const [lead, me, p, events, agents, properties, settings, showings, rm, units, offers, { data: reply }, foundation] = await Promise.all([
    leadP, signedIn(sb), myPermissions(), loadEvents(sb, id), loadAgents(sb, { removed: true }),
    leadP.then((l) => loadPropertyChoices(sb, l?.property_id ? [l.property_id] : [])), loadLeasingSettings(sb),
    loadLeadShowings(sb, id), loadLeadRm(sb, id), loadUnitChoices(sb), loadOffers(sb, today),
    sb.from('leasing_autoreplies').select('id, status, channel, to_email, subject, body, flags, facts, drafted_at, sent_at, sent_auto, error').eq('lead_id', id).maybeSingle(),
    loadPropertyFoundation(sb),
  ]);
  if (!lead) notFound();
  // A reply a person sends is signed by them (owner, Dec 14 2026: "with the user's info"): their agent name, title
  // and extension when they are on the leasing team. Shown as the renter will see it.
  // A first-month offer on the unit they saw last, else on their property (owner, Dec 8 2026).
  const lastUnit = [...showings].filter((s) => s.unit_id).sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0]?.unit_id ?? null;
  // The unit the lead's prospect holds in Rent Manager, if any (read by the units read, both ways: owner, Dec 30 2026).
  const [signer, { data: lastUnitRow }, { data: heldRows }] = await Promise.all([
    signerFor(sb as any, { userId: me?.id ?? null, agentId: lead.agent_id, agentName: lead.agent_name ?? reply?.facts?.agent_name ?? null }),
    lastUnit ? sb.from('leasing_units').select('property_id').eq('id', lastUnit).maybeSingle() : Promise.resolve({ data: null as any }),
    rm ? sb.from('leasing_units').select('id, name, reserved_move_in, status_since, property:properties(name)').is('gone_at', null).eq('status', 'reserved')
      .eq('rm_location_id', rm.rm_location_id).eq('rm_prospect_id', rm.rm_prospect_id).order('name') : Promise.resolve({ data: [] as any[] }),
  ]);
  // Each Rent Manager location by name, from the one property foundation (its locations, else a property's own).
  const locations: Record<number, string> = {};
  for (const n of foundation.properties) if (n.locationId != null && n.locationName && !locations[n.locationId]) locations[n.locationId] = n.locationName;
  for (const l of foundation.locations) locations[l.id] = l.name;
  const held = ((heldRows ?? []) as any[]).map((u) => ({ id: u.id as string, name: u.name as string, property_name: (Array.isArray(u.property) ? u.property[0] : u.property)?.name ?? 'A property',
    move_in: (u.reserved_move_in ?? u.status_since ?? null) as string | null }));
  const rmLink = rm ? rmProspectLink(settings.rm_prospect_url, rm.rm_location_id, rm.rm_prospect_id) : null;
  const signature = { html: signatureHtml(settings, signer, '/nova-mark.png'), text: textSignOff(signer, settings.signature_company) };
  // Every kind on now: a lower first month and no prorated rent (Dec 16 2026), so the agent sees what they may offer.
  const on = offersOn(offers, { id: lastUnit, property_id: [lastUnitRow?.property_id ?? null, lead.property_id] }, today);
  return (
    <LeadView lead={lead} events={events} canEdit={holds(p, 'leasing.leads.leads', 'edit')} today={today}
      canReserve={holds(p, 'leasing.leads.leads', 'edit') && holds(p, 'leasing.reserve_unit', 'allow')}
      agents={agents.filter((a) => a.active || a.id === lead.agent_id).map((a) => ({ id: a.id, name: a.name, property_ids: a.property_ids, hours: a.hours }))}
      properties={properties} lostReasons={settings.lost_reasons} targetMin={settings.first_contact_minutes}
      locations={locations} held={held} rmLink={rmLink}
      showings={showings} rm={rm} units={units} showingMinutes={settings.showing_minutes} telebroadLink={settings.telebroad_link} telebroadTextLink={settings.telebroad_text_link}
      offer={on.length ? on.map((o) => o.kind === 'no_proration' ? `${offerWords(o, dayWords)}. ${noProrationTerms(o, dayWords)}` : offerWords(o, dayWords)).join('. ') : null} reply={reply ?? null} signature={signature} />
  );
}
