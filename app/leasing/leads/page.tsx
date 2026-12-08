import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadAgents, loadLeads, loadLeasingSettings, loadBookedShowings, loadOpenLeads, loadPropertyChoices } from '@/lib/leasing-data';
import { leadTodo, TODO_KINDS, type Todo, type TodoKey } from '@/lib/leasing-contacts-core';
import LeadsView from './LeadsView';

export const dynamic = 'force-dynamic';

/**
 * The leads that came in within the period chosen (30, 90 or 365 days; 90 unless asked), and under To do every
 * lead with work waiting whenever it came in, so no waiting work is hidden by the period; each with what is outstanding on it (lib/leasing-contacts-core.ts leadTodo), filtered on the page; and
 * adding one by hand. Today's counts open this page filtered to one kind of work (?todo=).
 */
export default async function LeasingLeads({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.leads', 'view')) notFound();
  const sp = await searchParams;
  const days = sp.days === '365' ? 365 : sp.days === '30' ? 30 : 90;
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const now = new Date();
  const [p, recent, open, agents, properties, settings, showings] = await Promise.all([myPermissions(), loadLeads(sb, since), loadOpenLeads(sb), loadAgents(sb),
    loadPropertyChoices(sb), loadLeasingSettings(sb), loadBookedShowings(sb)]);
  const seen = new Set(recent.map((l) => l.id));
  const leads = [...recent, ...open.filter((l) => !seen.has(l.id))];
  const byLead = new Map<string, typeof showings>();
  for (const s of showings) byLead.set(s.lead_id, [...(byLead.get(s.lead_id) ?? []), s]);
  const todos: Record<string, Todo | null> = {};
  for (const l of leads) todos[l.id] = leadTodo(l, byLead.get(l.id) ?? [], now, { targetMin: settings.first_contact_minutes, followDays: settings.follow_up_days });
  const todo = TODO_KINDS.some((k) => k.key === sp.todo) ? sp.todo as TodoKey : null;
  return (
    <LeadsView leads={leads} todos={todos} todo={todo} days={days} since={since} agents={agents.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, property_ids: a.property_ids }))}
      properties={properties} canEdit={holds(p, 'leasing.leads.leads', 'edit')}
      startAdding={sp.add === '1'} stage={sp.stage ?? null} />
  );
}
