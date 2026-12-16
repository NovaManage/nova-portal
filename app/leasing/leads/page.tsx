import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadLeads, loadLeasingSettings, loadBookedShowings, loadPropertyChoices } from '@/lib/leasing-data';
import { leadTodo, TODO_KINDS, type Todo, type TodoKey } from '@/lib/leasing-contacts-core';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import LeadsView, { type ListLead } from './LeadsView';

export const dynamic = 'force-dynamic';

/**
 * Every lead, newest first (owner, Dec 8 2026: "I want the register to always show all leads"; the 30, 90 and
 * 365-day choice is gone), each with what is outstanding on it (lib/leasing-contacts-core.ts leadTodo), filtered on the page; and
 * adding one by hand. Today's counts open this page filtered to one kind of work (?todo=).
 */
export default async function LeasingLeads({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.leads', 'view')) notFound();
  const sp = await searchParams;
  const now = new Date();
  const [p, leads, agents, properties, settings, showings, foundation] = await Promise.all([myPermissions(), loadLeads(sb), loadAgents(sb),
    loadPropertyChoices(sb), loadLeasingSettings(sb), loadBookedShowings(sb), loadPropertyFoundation(sb)]);
  const byLead = new Map<string, typeof showings>();
  for (const s of showings) byLead.set(s.lead_id, [...(byLead.get(s.lead_id) ?? []), s]);
  const todos: Record<string, Todo | null> = {};
  for (const l of leads) todos[l.id] = leadTodo(l, byLead.get(l.id) ?? [], now, { targetMin: settings.first_contact_minutes, followDays: settings.follow_up_days });
  const todo = TODO_KINDS.some((k) => k.key === sp.todo) ? sp.todo as TodoKey : null;
  // Only what the list shows and searches goes to the browser (owner, Dec 16 2026: "Make sure all pages load quick"):
  // every lead whole (their message, Zillow's details) was over 3 MB a page; the lead's own page has the rest.
  const list: ListLead[] = leads.map((l) => ({ id: l.id, name: l.name, phone: l.phone, email: l.email, property_id: l.property_id, property_name: l.property_name,
    listing_name: l.listing_name, stage: l.stage, lost_reason: l.lost_reason, waiting_since: l.waiting_since, source: l.source,
    agent_name: l.agent_name, received_at: l.received_at }));
  return (
    <LeadsView leads={list} todos={todos} todo={todo} agents={agents.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, property_ids: a.property_ids }))}
      properties={properties} foundation={foundation} canEdit={holds(p, 'leasing.leads.leads', 'edit')}
      startAdding={sp.add === '1'} stage={sp.stage ?? null} />
  );
}
