/**
 * Leasing: what the pages read (server only), through the signed-in person's own client, so row
 * level security decides what each person sees. Every page checks its permission before calling these.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_LOST_REASONS, type Stage, type Source } from '@/lib/leasing-core';

export type LeasingSettings = {
  mailbox: string | null; import_label: string; first_contact_minutes: number; follow_up_days: number; lost_reasons: string[];
};
export const DEFAULT_SETTINGS: LeasingSettings = {
  mailbox: null, import_label: 'Portal/Imported', first_contact_minutes: 60, follow_up_days: 2, lost_reasons: DEFAULT_LOST_REASONS,
};

export async function loadLeasingSettings(sb: SupabaseClient): Promise<LeasingSettings> {
  const { data } = await sb.from('leasing_settings').select('mailbox, import_label, first_contact_minutes, follow_up_days, lost_reasons').eq('id', 1).maybeSingle();
  if (!data) return DEFAULT_SETTINGS;
  return {
    mailbox: data.mailbox ?? null, import_label: data.import_label || DEFAULT_SETTINGS.import_label,
    first_contact_minutes: data.first_contact_minutes ?? 60, follow_up_days: data.follow_up_days ?? 2,
    lost_reasons: data.lost_reasons?.length ? data.lost_reasons : DEFAULT_LOST_REASONS,
  };
}

export type LeadRow = {
  id: string; name: string | null; email: string | null; phone: string | null; source: Source; source_detail: string | null;
  property_id: string | null; listing_id: string | null; listing_name: string | null; property_name: string | null;
  stage: Stage; lost_reason: string | null; agent_id: string | null; agent_name: string | null;
  received_at: string; first_contact_at: string | null; last_activity_at: string; waiting_since: string | null;
  message: string | null; about: Record<string, string> | null; conversation_url: string | null;
};

const LEAD_COLS = 'id, name, email, phone, source, source_detail, property_id, listing_id, stage, lost_reason, agent_id, received_at, first_contact_at, last_activity_at, waiting_since, message, about, conversation_url, property:properties(name), listing:leasing_listings(name), agent:leasing_agents(name)';

const shape = (r: any): LeadRow => ({
  id: r.id, name: r.name, email: r.email, phone: r.phone, source: r.source, source_detail: r.source_detail,
  property_id: r.property_id, listing_id: r.listing_id, listing_name: r.listing?.name ?? null, property_name: r.property?.name ?? null,
  stage: r.stage, lost_reason: r.lost_reason, agent_id: r.agent_id, agent_name: r.agent?.name ?? null,
  received_at: r.received_at, first_contact_at: r.first_contact_at, last_activity_at: r.last_activity_at, waiting_since: r.waiting_since,
  message: r.message, about: r.about, conversation_url: r.conversation_url,
});

/** Leads received since a day (ISO), newest first, every one (paged past the API's 1,000 rows). */
export async function loadLeads(sb: SupabaseClient, since: string): Promise<LeadRow[]> {
  const out: LeadRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('leasing_leads').select(LEAD_COLS).gte('received_at', since)
      .order('received_at', { ascending: false }).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []).map(shape));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** The leads still being worked, whenever they came in (Today's queue). */
export async function loadOpenLeads(sb: SupabaseClient): Promise<LeadRow[]> {
  const out: LeadRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('leasing_leads').select(LEAD_COLS).not('stage', 'in', '(moved,lost)')
      .order('received_at', { ascending: true }).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []).map(shape));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function loadLead(sb: SupabaseClient, id: string): Promise<LeadRow | null> {
  const { data } = await sb.from('leasing_leads').select(LEAD_COLS).eq('id', id).maybeSingle();
  return data ? shape(data) : null;
}

export type LeadEvent = { id: string; at: string; kind: string; body: string | null; detail: any; source: string; by_name: string | null };
export async function loadEvents(sb: SupabaseClient, leadId: string): Promise<LeadEvent[]> {
  const { data } = await sb.from('leasing_events').select('id, at, kind, body, detail, source, by').eq('lead_id', leadId).order('at', { ascending: false }).limit(500);
  const byIds = [...new Set((data ?? []).map((e) => e.by).filter(Boolean))];
  const names = new Map<string, string>();
  if (byIds.length) {
    const { data: people } = await sb.from('profiles').select('id, full_name, email').in('id', byIds);
    for (const p of people ?? []) names.set(p.id, p.full_name || p.email);
  }
  return (data ?? []).map((e) => ({ id: e.id, at: e.at, kind: e.kind, body: e.body, detail: e.detail, source: e.source, by_name: e.by ? names.get(e.by) ?? null : null }));
}

export type Agent = { id: string; name: string; email: string | null; phone: string | null; active: boolean; sort: number; property_ids: string[] };
export async function loadAgents(sb: SupabaseClient): Promise<Agent[]> {
  const [{ data: agents }, { data: links }] = await Promise.all([
    sb.from('leasing_agents').select('id, name, email, phone, active, sort').order('sort').order('name'),
    sb.from('leasing_agent_properties').select('agent_id, property_id'),
  ]);
  return (agents ?? []).map((a) => ({ ...a, property_ids: (links ?? []).filter((l) => l.agent_id === a.id).map((l) => l.property_id) }));
}

export type Listing = { id: string; name: string; property_id: string | null; first_seen_at: string; last_seen_at: string; leads: number };
export async function loadListings(sb: SupabaseClient): Promise<Listing[]> {
  const { data } = await sb.from('leasing_listings').select('id, name, property_id, first_seen_at, last_seen_at').order('last_seen_at', { ascending: false });
  const counts = new Map<string, number>();
  const { data: c } = await sb.from('leasing_leads').select('listing_id').not('listing_id', 'is', null).limit(20000);
  for (const r of c ?? []) counts.set(r.listing_id, (counts.get(r.listing_id) ?? 0) + 1);
  return (data ?? []).map((l) => ({ ...l, leads: counts.get(l.id) ?? 0 }));
}

/** The portal's properties a lead can be for: Rent Manager properties and their parts, by name. */
export async function loadPropertyChoices(sb: SupabaseClient): Promise<{ id: string; name: string }[]> {
  const { data } = await sb.from('properties').select('id, name, active').order('name');
  return (data ?? []).filter((p: any) => p.active !== false).map((p) => ({ id: p.id, name: p.name }));
}

export type InboxRun = { id: string; started_at: string; finished_at: string | null; status: string; trigger: string; counts: any; error: string | null };
export async function loadInboxRuns(sb: SupabaseClient, n = 10): Promise<InboxRun[]> {
  const { data } = await sb.from('leasing_inbox_runs').select('id, started_at, finished_at, status, trigger, counts, error').order('started_at', { ascending: false }).limit(n);
  return data ?? [];
}

export type Skipped = { gmail_id: string; received_at: string; from_addr: string; subject: string; reason: string };
/** Emails from Zillow the reader couldn't read, not yet dealt with: Today lists them. */
export async function loadUnreadable(sb: SupabaseClient): Promise<Skipped[]> {
  const { data } = await sb.from('leasing_inbox_skipped').select('gmail_id, received_at, from_addr, subject, reason')
    .eq('reason', 'unreadable').is('dismissed_at', null).order('received_at', { ascending: false }).limit(50);
  return data ?? [];
}
