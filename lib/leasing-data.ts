/**
 * Leasing: what the pages read (server only), through the signed-in person's own client, so row
 * level security decides what each person sees. Every page checks its permission before calling these.
 */
import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { formChoices, nodeOf, withParts, type Foundation } from '@/lib/property-foundation';
import { withCovers } from '@/lib/leasing-closing-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanHours, tallyTodos, type Hours, type TodoTally } from '@/lib/leasing-contacts-core';
import { englishOf } from '@/lib/leasing-english';
import { zillowRelay } from '@/lib/leasing-autoreply-core';
import { DEFAULT_LOST_REASONS, fmtPhone, type Stage, type Source } from '@/lib/leasing-core';
import type { UnitKind, UnitStatus } from '@/lib/leasing-units-core';

export type LeasingSettings = {
  mailbox: string | null; import_label: string; first_contact_minutes: number; follow_up_days: number; lost_reasons: string[];
  parking_types: string[]; showing_minutes: number; calendar: string | null;
  /** A link with {id} (Telebroad's call id) and {phone}, to open a call or text in Telebroad. */
  telebroad_link: string | null;
  /** Where a text conversation opens in Telebroad: {phone}, {line}. */
  telebroad_text_link: string | null;
  /** Where Telebroad emails voicemails (blank: the leasing inbox). */
  voicemail_mailbox: string | null;
  /** The Telebroad line a text to a lead goes from, when they never texted on one (owner, Dec 8 2026). */
  text_line: string | null;
  /** Properties never shown for showings: the office, a property not rented through leasing (owner, Dec 8 2026). */
  hidden_property_ids: string[];
  /** Domains and addresses that are never renters: their emails are never listed on Leasing today (owner, Dec 10 2026). */
  not_renter_senders: string[];
  /** Automatic replies to new leads (owner, Dec 10 2026): drafted, and sent without a person only when both are on. */
  autoreply_draft: boolean; autoreply_send: boolean; autoreply_since: string | null; autoreply_sources: string[];
  /** The email signature's parts; the agent's name comes from the lead's agent (owner, Dec 10 2026). */
  signature_closing: string; signature_company: string; signature_phone: string | null; signature_website: string | null; signature_email: string | null;
  /** The office's address and fax on the signature (owner, Dec 14 2026: "like the attached"). */
  signature_address: string | null; signature_fax: string | null;
  /** A prospect's address in Rent Manager, with {prospectId} (and {displayId}, {locationId}), for the lead page (owner, Dec 30 2026). */
  rm_prospect_url: string | null;
};
export const DEFAULT_PARKING_TYPES = ['Off-street lot', 'Driveway', 'Garage', 'Carport', 'Street parking only'];
export const DEFAULT_SETTINGS: LeasingSettings = {
  mailbox: null, import_label: 'Portal/Imported', first_contact_minutes: 60, follow_up_days: 2, lost_reasons: DEFAULT_LOST_REASONS,
  parking_types: DEFAULT_PARKING_TYPES, showing_minutes: 30, calendar: null, telebroad_link: null, telebroad_text_link: null, voicemail_mailbox: null,
  text_line: null, hidden_property_ids: [], not_renter_senders: [],
  autoreply_draft: false, autoreply_send: false, autoreply_since: null, autoreply_sources: ['zillow', 'website', 'email'],
  signature_closing: 'Best regards,', signature_company: 'Nova Realty Management', signature_phone: null, signature_website: null, signature_email: null,
  signature_address: null, signature_fax: null, rm_prospect_url: null,
};

export async function loadLeasingSettings(sb: SupabaseClient): Promise<LeasingSettings> {
  const BASE = 'mailbox, import_label, first_contact_minutes, follow_up_days, lost_reasons, parking_types, showing_minutes, calendar, telebroad_link, telebroad_text_link, voicemail_mailbox, text_line, hidden_property_ids, not_renter_senders';
  const REPLIES = 'autoreply_draft, autoreply_send, autoreply_since, autoreply_sources, signature_closing, signature_company, signature_phone, signature_website, signature_email';
  let { data, error } = await sb.from('leasing_settings').select(`${BASE}, ${REPLIES}, signature_address, signature_fax`).eq('id', 1).maybeSingle();
  // Before 2027-01-14-leasing-knowledge-texts-signature.sql: everything but the signature's address and fax.
  if (error) ({ data, error } = await sb.from('leasing_settings').select(`${BASE}, ${REPLIES}`).eq('id', 1).maybeSingle());
  // A database without the automatic replies' columns yet (2027-01-12-leasing-places-autoreply.sql not applied) still
  // reads its inbox and the rest: replies stay off rather than every setting falling back to empty.
  if (error) ({ data } = await sb.from('leasing_settings').select(BASE).eq('id', 1).maybeSingle());
  if (!data) return DEFAULT_SETTINGS;
  // Read alone, so a database before 2027-02-16-leasing-move-release.sql still reads every other setting.
  const { data: link } = await sb.from('leasing_settings').select('rm_prospect_url').eq('id', 1).maybeSingle();
  return {
    rm_prospect_url: (link as any)?.rm_prospect_url ?? null,
    mailbox: data.mailbox ?? null, import_label: data.import_label || DEFAULT_SETTINGS.import_label,
    first_contact_minutes: data.first_contact_minutes ?? 60, follow_up_days: data.follow_up_days ?? 2,
    lost_reasons: data.lost_reasons?.length ? data.lost_reasons : DEFAULT_LOST_REASONS,
    parking_types: Array.isArray(data.parking_types) ? data.parking_types : DEFAULT_PARKING_TYPES,
    showing_minutes: data.showing_minutes ?? 30, calendar: data.calendar ?? null, telebroad_link: data.telebroad_link ?? null, telebroad_text_link: (data as any).telebroad_text_link ?? null,
    voicemail_mailbox: data.voicemail_mailbox ?? null,
    text_line: (data as any).text_line ?? null, hidden_property_ids: Array.isArray((data as any).hidden_property_ids) ? (data as any).hidden_property_ids : [],
    not_renter_senders: Array.isArray((data as any).not_renter_senders) ? (data as any).not_renter_senders : [],
    autoreply_draft: (data as any).autoreply_draft === true, autoreply_send: (data as any).autoreply_send === true && (data as any).autoreply_draft === true,
    autoreply_since: (data as any).autoreply_since ?? null,
    autoreply_sources: Array.isArray((data as any).autoreply_sources) ? (data as any).autoreply_sources : DEFAULT_SETTINGS.autoreply_sources,
    signature_closing: (data as any).signature_closing ?? DEFAULT_SETTINGS.signature_closing, signature_company: (data as any).signature_company ?? DEFAULT_SETTINGS.signature_company,
    signature_phone: (data as any).signature_phone ?? null, signature_website: (data as any).signature_website ?? null, signature_email: (data as any).signature_email ?? null,
    signature_address: (data as any).signature_address ?? null, signature_fax: (data as any).signature_fax ?? null,
  };
}

export type LeadRow = {
  id: string; name: string | null; email: string | null; phone: string | null; source: Source; source_detail: string | null;
  property_id: string | null; listing_id: string | null; listing_name: string | null; property_name: string | null;
  stage: Stage; lost_reason: string | null; agent_id: string | null; agent_name: string | null;
  received_at: string; first_contact_at: string | null; last_activity_at: string; waiting_since: string | null;
  message: string | null; about: Record<string, string> | null; conversation_url: string | null;
  /** Their Zillow relay address, when they wrote through Zillow Rental Manager: a reply to it lands in the Zillow conversation. */
  zillow?: string | null;
  /** The message in English when it was written in Spanish (lib/leasing-english.ts); on the lead's own page only. */
  message_english?: string | null;
};

const LEAD_COLS = 'id, name, email, phone, source, source_detail, property_id, listing_id, stage, lost_reason, agent_id, received_at, first_contact_at, last_activity_at, waiting_since, message, about, conversation_url, lead_key, property:properties(name), listing:leasing_listings(name), agent:leasing_agents(name)';

const shape = (r: any): LeadRow => ({
  id: r.id, name: r.name, email: r.email, phone: r.phone, source: r.source, source_detail: r.source_detail,
  property_id: r.property_id, listing_id: r.listing_id, listing_name: r.listing?.name ?? null, property_name: r.property?.name ?? null,
  stage: r.stage, lost_reason: r.lost_reason, agent_id: r.agent_id, agent_name: r.agent?.name ?? null,
  received_at: r.received_at, first_contact_at: r.first_contact_at, last_activity_at: r.last_activity_at, waiting_since: r.waiting_since,
  message: r.message, about: r.about, conversation_url: r.conversation_url, zillow: zillowRelay(r.lead_key),
  ...(r.message_english !== undefined ? { message_english: englishOf(r.message, r.message_english) } : {}),
});

/** Leads received since a day (ISO), newest first, every one (paged past the API's 1,000 rows). */
/** Every lead, newest first; with since, those that came in since then. */
export async function loadLeads(sb: SupabaseClient, since?: string): Promise<LeadRow[]> {
  const { data, error } = await readAll(() => {
    let q = sb.from('leasing_leads').select(LEAD_COLS);
    if (since) q = q.gte('received_at', since);
    return q.order('received_at', { ascending: false }).order('id');
  });
  if (error) throw new Error(error.message);
  return data.map(shape);
}

/** The leads still being worked, whenever they came in (Today's queue). */
export async function loadOpenLeads(sb: SupabaseClient): Promise<LeadRow[]> {
  const { data, error } = await readAll(() => sb.from('leasing_leads').select(LEAD_COLS).not('stage', 'in', '(moved,lost)')
    .order('received_at', { ascending: true }).order('id'));
  if (error) throw new Error(error.message);
  return data.map(shape);
}

/**
 * What is waiting on the team now, by the one rule (lib/leasing-contacts-core.ts tallyTodos): what Leasing
 * today lists, and what the Leasing menu and Home count, so the three never say different numbers.
 */
export async function leasingWaiting(sb: SupabaseClient, now = new Date()): Promise<TodoTally & { settings: LeasingSettings; open: LeadRow[]; showings: Showing[] }> {
  const [settings, open, showings] = await Promise.all([loadLeasingSettings(sb), loadOpenLeads(sb), loadBookedShowings(sb)]);
  return { ...tallyTodos(open, showings, now, { targetMin: settings.first_contact_minutes, followDays: settings.follow_up_days }), settings, open, showings };
}

export async function loadLead(sb: SupabaseClient, id: string): Promise<LeadRow | null> {
  const { data } = await sb.from('leasing_leads').select(`${LEAD_COLS}, message_english`).eq('id', id).maybeSingle();
  return data ? shape(data) : null;
}

export type LeadEvent = { id: string; at: string; kind: string; body: string | null; detail: any; source: string; by_name: string | null;
  /** Telebroad's id for a call read from it; whether the whole email can be opened (kept with the entry, or in the inbox). */
  tb_id: string | null; email: boolean;
  /** Telebroad's id for a text read from it. */
  sms_id: string | null;
  /** The body in English when it was written in Spanish (lib/leasing-english.ts). */
  english: string | null };
export async function loadEvents(sb: SupabaseClient, leadId: string): Promise<LeadEvent[]> {
  const { data } = await sb.from('leasing_events').select('id, at, kind, body, detail, source, by, ext_id, gmail_id, english, has_email:email->>subject').eq('lead_id', leadId).order('at', { ascending: false }).limit(500);
  const byIds = [...new Set((data ?? []).map((e) => e.by).filter(Boolean))];
  const names = new Map<string, string>();
  if (byIds.length) {
    const { data: people } = await sb.from('profiles').select('id, full_name, email').in('id', byIds);
    for (const p of people ?? []) names.set(p.id, p.full_name || p.email);
  }
  return (data ?? []).map((e) => ({ id: e.id, at: e.at, kind: e.kind, body: e.body, detail: e.detail, source: e.source, by_name: e.by ? names.get(e.by) ?? null : null,
    tb_id: typeof e.ext_id === 'string' && e.ext_id.startsWith('tb:') ? e.ext_id.slice(3) : null,
    sms_id: typeof e.ext_id === 'string' && /^tbsms:[^:]+$/.test(e.ext_id) ? e.ext_id.slice(6) : null, email: (e as any).has_email != null || (!!e.gmail_id && ['email', 'zillow', 'zillow_reply'].includes(e.kind)),
    english: englishOf(e.body, (e as any).english) }));
}

export type Agent = { id: string; name: string; email: string | null; phone: string | null; active: boolean; sort: number; property_ids: string[];
  /** Taken off the team: kept only for the leads and showings that name them (2027-01-03 migration). */
  removed?: boolean;
  /** Working hours by weekday; a day left out is a day off (lib/leasing-contacts-core.ts cleanHours). */
  hours: Hours;
  /** On their email signature: "Leasing Coordinator", and their extension on the leasing line (2027-01-14 migration). */
  title?: string | null; phone_ext?: string | null };
/** The team's agents; with `removed`, also the ones taken off it (a lead or showing may still name one). */
export async function loadAgents(sb: SupabaseClient, o: { removed?: boolean } = {}): Promise<Agent[]> {
  const q = (cols: string) => {
    let x = sb.from('leasing_agents').select(cols).order('sort').order('name');
    if (!o.removed) x = x.is('removed_at', null);
    return x;
  };
  const [first, { data: links }] = await Promise.all([
    q('id, name, email, phone, active, sort, hours, removed_at, title, phone_ext'),
    sb.from('leasing_agent_properties').select('agent_id, property_id'),
  ]);
  // Before the title and extension columns, the agents without them.
  const agents = first.error ? (await q('id, name, email, phone, active, sort, hours, removed_at')).data : first.data;
  return (agents ?? []).map(({ removed_at, ...a }: any) => ({ ...a, removed: !!removed_at, hours: cleanHours(a.hours), property_ids: (links ?? []).filter((l) => l.agent_id === a.id).map((l) => l.property_id) }));
}

export type Listing = { id: string; name: string; property_id: string | null; first_seen_at: string; last_seen_at: string; leads: number };
export async function loadListings(sb: SupabaseClient): Promise<Listing[]> {
  const { data } = await sb.from('leasing_listings').select('id, name, property_id, first_seen_at, last_seen_at').order('last_seen_at', { ascending: false });
  const counts = new Map<string, number>();
  // Every lead with a listing, paged: one read stops at 1,000 rows, so busy listings were counted short.
  const { data: c } = await readAll<{ listing_id: string }>(() => sb.from('leasing_leads').select('listing_id').not('listing_id', 'is', null).order('id'));
  for (const r of c ?? []) counts.set(r.listing_id, (counts.get(r.listing_id) ?? 0) + 1);
  return (data ?? []).map((l) => ({ ...l, leads: counts.get(l.id) ?? 0 }));
}

/**
 * The portal's properties a lead can be for, from the one property foundation (`formChoices`): Rent Manager
 * properties Leasing keeps, each building after its property as "Building — under Property", then the levels
 * (a condo of buildings) as property groups (owner, Dec 16 2026). `path` runs from the Rent Manager property down
 * to it, so an agent covering a property or a group covers what is under it. `keep` keeps ids records already
 * point at (an agent's, a listing's) on the list even when it would leave them out, so a form never drops them.
 */
export type LeasingPropertyChoice = { id: string; name: string; path: string[]; depth: number; parent: string | null; short: string; level?: boolean };
export async function loadPropertyChoices(sb: SupabaseClient, keep: Iterable<string> = []): Promise<LeasingPropertyChoice[]> {
  const f = await loadPropertyFoundation(sb);
  return formChoices(f, { module: 'leasing', keep }).map((c) => ({ ...c, path: nodeOf(f, c.id)?.path ?? [c.id] }));
}

export type InboxRun = { id: string; started_at: string; finished_at: string | null; status: string; trigger: string; counts: any; error: string | null };
export async function loadInboxRuns(sb: SupabaseClient, n = 10): Promise<InboxRun[]> {
  const { data } = await sb.from('leasing_inbox_runs').select('id, started_at, finished_at, status, trigger, counts, error').order('started_at', { ascending: false }).limit(n);
  return data ?? [];
}

export type Skipped = { gmail_id: string; received_at: string; from_addr: string; subject: string; reason: string; snippet?: string | null };
/** Emails from Zillow the reader couldn't read, not yet dealt with: Today lists them. */
export async function loadUnreadable(sb: SupabaseClient): Promise<Skipped[]> {
  // Zillow's that couldn't be read, and others that might be a renter writing in (owner, Dec 9 2026).
  const { data } = await sb.from('leasing_inbox_skipped').select('gmail_id, received_at, from_addr, subject, reason, snippet')
    .in('reason', ['unreadable', 'other']).is('dismissed_at', null).order('received_at', { ascending: false }).limit(50);
  return data ?? [];
}

/* ------------------------------------------------------------------ units */

export type UnitView = {
  id: string; name: string; street: string | null; property_id: string; property_name: string; building_name: string | null;
  /** The town of its building (Leasing's places, from Rent Manager's address). */
  city: string | null;
  unit_type: string | null; unit_type_note: string | null; bedrooms: number | null; bathrooms: number | null; sqft: number | null;
  kind: UnitKind; den: boolean; heat_included: boolean | null;
  rent_cents: number | null; status: UnitStatus; status_since: string | null; notice_date: string | null; move_out_date: string | null;
  /** Held for an applicant: their name as Rent Manager's prospect (null when not held, or the name couldn't be read). */
  held_for: string | null;
  last_move_out: string | null; placed_by: string; rm_status: string | null; rm_status_note: string | null; rm_status_until: string | null;
  floor: number | null; elevator: boolean | null; step_free: boolean | null; offer: boolean; note: string | null;
  parking_included: boolean | null; parking_type: string | null; held_reason: string | null;
  /** The property groups (portfolios and others) its property, or the property it is part of, belongs to. */
  group_ids: string[];
  /** Its Rent Manager location and UnitID, and the prospect holding it (owner, Dec 29 2026). */
  rm_location_id: number; rm_unit_id: number; rm_prospect_id: number | null;
  /** A reserved unit: the move-in on its Rent Manager reservation, and the team's note on it. */
  reserved_move_in: string | null; reserved_note: string | null;
  /** Which outside brokers see it (none, all, or those chosen), and whether they may offer Nova's specials on it. */
  broker_share: BrokerShare; broker_ids: string[]; broker_specials: boolean; specials_ids: string[];
  /** The page its offer was last switched on, when not Units: the make-ready board or Move-outs. */
  listed_from: 'units' | 'make_ready' | 'move_outs' | null;
};
export type BrokerShare = 'none' | 'all' | 'some';

export type PropertyGroup = { id: string; name: string; kind: string };

/** A Rent Manager unit type, what the reader makes of it and what the team set instead, with where it is used. */
export type UnitTypeView = {
  id: string; rm_location_id: number; rm_unit_type_id: number; name: string; comment: string | null;
  rm_bedrooms: number | null; rm_bathrooms: number | null;
  read: { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean };
  team: { kind: UnitKind; bedrooms: number | null; bathrooms: number | null; den: boolean; unitsOwn: boolean } | null;
  set_at: string | null; units: number; where: string[];
};

/**
 * Every unit type of the locations the portal reads, with how many of the person's units use each and at
 * which properties. A type no unit of theirs uses is still listed, last, so the whole list can be checked.
 */
export async function loadUnitTypes(sb: SupabaseClient): Promise<UnitTypeView[]> {
  const num = (v: any) => (v === null || v === undefined ? null : Number(v));
  const { data, error } = await sb.from('leasing_unit_types').select('*').order('rm_location_id').order('name');
  if (error) throw new Error(error.message);
  const use = new Map<string, { n: number; where: Set<string> }>();
  for (let from = 0; ; from += 1000) {
    const { data: us, error: ue } = await sb.from('leasing_units').select('rm_location_id, rm_unit_type_id, property:properties(name)')
      .is('gone_at', null).not('rm_unit_type_id', 'is', null).range(from, from + 999);
    if (ue) throw new Error(ue.message);
    for (const u of (us ?? []) as any[]) {
      const k = `${u.rm_location_id}:${u.rm_unit_type_id}`;
      const e = use.get(k) ?? { n: 0, where: new Set<string>() };
      e.n++; if (u.property?.name) e.where.add(u.property.name);
      use.set(k, e);
    }
    if (!us || us.length < 1000) break;
  }
  return (data ?? []).map((t: any) => {
    const u = use.get(`${t.rm_location_id}:${t.rm_unit_type_id}`);
    return { id: t.id, rm_location_id: t.rm_location_id, rm_unit_type_id: t.rm_unit_type_id, name: t.name, comment: t.comment,
      rm_bedrooms: num(t.rm_bedrooms), rm_bathrooms: num(t.rm_bathrooms),
      read: { kind: t.read_kind, bedrooms: num(t.read_bedrooms), bathrooms: num(t.read_bathrooms), den: !!t.read_den },
      team: t.team_kind ? { kind: t.team_kind, bedrooms: num(t.team_bedrooms), bathrooms: num(t.team_bathrooms), den: !!t.team_den, unitsOwn: !!t.team_units_own } : null,
      set_at: t.set_at, units: u?.n ?? 0, where: [...(u?.where ?? [])].sort() };
  });
}

/** Every unit Rent Manager still lists, at the properties the person can see, with the team's facts and its groups. */
/**
 * The properties left out of showings in Leasing setup, with their parts (a unit sits in a part of the
 * Rent Manager property). Owner, Dec 8 2026: "we don't show all properties", the office among them.
 */
export async function hiddenProperties(sb: SupabaseClient, settings?: LeasingSettings, foundation?: Foundation): Promise<Set<string>> {
  const ids = (settings ?? (await loadLeasingSettings(sb))).hidden_property_ids;
  if (!ids.length) return new Set();
  return withParts(foundation ?? (await loadPropertyFoundation(sb)), ids);
}

export async function loadUnits(sb: SupabaseClient): Promise<{ units: UnitView[]; groups: PropertyGroup[]; foundation: Foundation }> {
  const out: UnitView[] = [];
  const foundation = await loadPropertyFoundation(sb);
  const hidden = await hiddenProperties(sb, undefined, foundation);
  const num = (v: any) => (v === null || v === undefined ? null : Number(v));
  // A part is in its parent's groups, at every level: a portfolio lists the Rent Manager property, the units sit in its parts.
  const groupsOf = (id: string) => nodeOf(foundation, id)?.groupIds ?? [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('leasing_units')
      .select('id, name, street, property_id, unit_type, unit_type_note, bedrooms, bathrooms, sqft, kind, den, heat_included, rent_cents, status, status_since, notice_date, move_out_date, last_move_out, held_for, placed_by, rm_status, rm_status_note, rm_status_until, rm_location_id, rm_unit_id, rm_prospect_id, reserved_move_in, property:properties(name), building:buildings(name), place:leasing_places(city), facts:leasing_unit_facts(floor, elevator, step_free, offer, note, parking_included, parking_type, held_reason, reserved_note, broker_share, broker_specials, listed_from), brokers:leasing_unit_brokers(broker_id), deals:leasing_unit_broker_specials(broker_id)')
      .is('gone_at', null).order('name').range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as any[]) {
      if (hidden.has(r.property_id)) continue;
      const f = Array.isArray(r.facts) ? r.facts[0] : r.facts;
      out.push({ id: r.id, name: r.name, street: r.street, property_id: r.property_id, property_name: r.property?.name ?? 'A property',
        building_name: r.building?.name ?? null, city: r.place?.city ?? null, unit_type: r.unit_type, unit_type_note: r.unit_type_note,
        bedrooms: num(r.bedrooms), bathrooms: num(r.bathrooms), sqft: num(r.sqft), kind: r.kind ?? 'residential', den: !!r.den, heat_included: r.heat_included,
        rent_cents: num(r.rent_cents), status: r.status, held_for: r.status === 'reserved' ? r.held_for ?? null : null,
        status_since: r.status_since, notice_date: r.notice_date, move_out_date: r.move_out_date, last_move_out: r.last_move_out, placed_by: r.placed_by,
        rm_status: r.rm_status, rm_status_note: r.rm_status_note, rm_status_until: r.rm_status_until,
        floor: f?.floor ?? null, elevator: f?.elevator ?? null, step_free: f?.step_free ?? null, offer: f ? f.offer !== false : true, note: f?.note ?? null,
        parking_included: f?.parking_included ?? null, parking_type: f?.parking_type ?? null, held_reason: f?.held_reason ?? null,
        group_ids: groupsOf(r.property_id),
        rm_location_id: r.rm_location_id, rm_unit_id: r.rm_unit_id, rm_prospect_id: r.status === 'reserved' ? r.rm_prospect_id ?? null : null,
        reserved_move_in: r.status === 'reserved' ? r.reserved_move_in ?? null : null, reserved_note: f?.reserved_note ?? null,
        broker_share: f?.broker_share ?? 'none', broker_specials: !!f?.broker_specials, specials_ids: ((r.deals ?? []) as any[]).map((b) => b.broker_id), listed_from: f?.listed_from ?? null,
        broker_ids: ((r.brokers ?? []) as any[]).map((b) => b.broker_id) });
    }
    if (!data || data.length < 1000) break;
  }
  const used = new Set(out.flatMap((u) => u.group_ids));
  return { units: out, groups: (foundation.groups as PropertyGroup[]).filter((g) => used.has(g.id)), foundation };
}

/** An outside broker (owner, Dec 29 2026), kept on Leasing setup and chosen on a unit. */
export type BrokerView = { id: string; user_id: string | null; name: string; firm: string | null; email: string | null; phone: string | null; active: boolean };
export async function loadBrokers(sb: SupabaseClient): Promise<BrokerView[]> {
  const { data, error } = await sb.from('leasing_brokers').select('id, user_id, name, firm, email, phone, active').order('name');
  // Before scripts/sql/2027-02-15-leasing-reserve-list-brokers.sql is in place, or for someone who can't see them: none.
  if (error) return [];
  return (data ?? []) as BrokerView[];
}

/** A reserved unit's turn on the make-ready board: whether it is finished, in words, and the board's unit to open. */
export type TurnView = { planId: number; done: boolean; words: string };
const PLAN_WORDS: Record<string, string> = { not_started: 'Not started', in_process: 'In process', on_hold: 'On hold', done: 'Done' };
/**
 * The latest turn on the make-ready board of each unit given, by its Rent Manager location and UnitID (owner, Dec 29
 * 2026: "pull the turn status from Make Ready if it is complete or not with a link to that unit"). Complete when the
 * board marks it Done or AppWork has it completed. Read with the person's own session: Units reads the board's units.
 */
export async function loadTurns(sb: SupabaseClient, units: Array<{ rm_location_id: number; rm_unit_id: number }>): Promise<Record<string, TurnView>> {
  const out: Record<string, TurnView> = {};
  const ids = [...new Set(units.map((u) => u.rm_unit_id))];
  for (let k = 0; k < ids.length; k += 300) {
    const part = ids.slice(k, k + 300);
    // A turn names its Rent Manager unit on its AppWork card, or on itself when it came from Rent Manager with no card.
    const { data: cards, error: ce } = await sb.from('compliance_mr_cards').select('card_id, rm_location_id, rm_unit_id, completed_on').in('rm_unit_id', part);
    if (ce) return out;
    const cardOf = new Map(((cards ?? []) as any[]).map((c) => [Number(c.card_id), c]));
    const [byUnit, byCard] = await Promise.all([
      sb.from('compliance_make_readies').select('id, card_id, rm_location_id, rm_unit_id, plan_status, added_at').in('rm_unit_id', part),
      cardOf.size ? sb.from('compliance_make_readies').select('id, card_id, rm_location_id, rm_unit_id, plan_status, added_at').in('card_id', [...cardOf.keys()])
        : Promise.resolve({ data: [] as any[], error: null }),
    ]);
    if (byUnit.error || byCard.error) return out;
    const plans = new Map<number, any>();
    for (const p of [...(byUnit.data ?? []), ...(byCard.data ?? [])] as any[]) plans.set(Number(p.id), p);
    // Oldest first, so the newest turn of a unit wins.
    for (const p of [...plans.values()].sort((a, b) => String(a.added_at).localeCompare(String(b.added_at)))) {
      const card = p.card_id ? cardOf.get(Number(p.card_id)) : null;
      const loc = p.rm_location_id ?? card?.rm_location_id, unit = p.rm_unit_id ?? card?.rm_unit_id;
      if (loc == null || unit == null) continue;
      const done = p.plan_status === 'done' || !!card?.completed_on;
      out[`${loc}:${unit}`] = { planId: Number(p.id), done, words: done ? 'Complete' : PLAN_WORDS[p.plan_status] ?? 'In process' };
    }
  }
  return out;
}

export type UnitRead = { id: string; trigger: 'schedule' | 'person'; status: 'running' | 'done' | 'failed'; started_at: string;
  finished_at: string | null; counts: any; error: string | null };
export async function loadUnitReads(sb: SupabaseClient, n: number): Promise<UnitRead[]> {
  const { data } = await sb.from('leasing_unit_reads').select('id, trigger, status, started_at, finished_at, counts, error')
    .order('started_at', { ascending: false }).limit(n);
  return (data ?? []) as UnitRead[];
}

/* ------------------------------------------------------------------ showings, calls, Rent Manager */

export type Showing = { id: string; lead_id: string; lead_name: string | null; agent_id: string | null; agent_name: string | null;
  unit_id: string | null; unit_name: string | null; property_name: string | null; starts_at: string; ends_at: string;
  /** Every unit it is for, in the order they are seen (owner, Dec 14 2026); the first is unit_id. */
  unit_ids: string[]; gap_minutes: number | null; units: { id: string; name: string; property_name: string | null }[];
  status: 'booked' | 'showed' | 'no_show' | 'cancelled'; note: string | null; on_calendar: boolean; calendar_error: string | null;
  /** Its event on the leasing calendar, so the calendar page shows it once. */
  google_event_id?: string | null;
  /** The lead's stage, so a showing it has gone past is no longer waiting to be marked. */
  lead_stage?: string | null };
const SHOWING_COLS = 'id, lead_id, agent_id, unit_id, unit_ids, gap_minutes, starts_at, ends_at, status, note, google_event_id, calendar_error, lead:leasing_leads(name, phone, stage, property:properties(name)), agent:leasing_agents(name), unit:leasing_units(name, property:properties(name))';
const showingOf = (s: any): Showing => ({ id: s.id, lead_id: s.lead_id, lead_name: s.lead?.name ?? (s.lead?.phone ? fmtPhone(s.lead.phone) : null),
  agent_id: s.agent_id, agent_name: s.agent?.name ?? null, unit_id: s.unit_id, unit_name: s.unit?.name ?? null,
  gap_minutes: s.gap_minutes ?? null, unit_ids: Array.isArray(s.unit_ids) && s.unit_ids.length ? s.unit_ids : s.unit_id ? [s.unit_id] : [],
  units: s.unit_id ? [{ id: s.unit_id, name: s.unit?.name ?? 'A unit', property_name: s.unit?.property?.name ?? null }] : [],
  property_name: s.unit?.property?.name ?? s.lead?.property?.name ?? null, starts_at: s.starts_at, ends_at: s.ends_at, status: s.status,
  note: s.note, on_calendar: !!s.google_event_id, calendar_error: s.calendar_error, google_event_id: s.google_event_id ?? null, lead_stage: s.lead?.stage ?? null });

/** The names of a showing's other units: one read for every showing that has more than one. */
async function withUnits(sb: SupabaseClient, list: Showing[]): Promise<Showing[]> {
  const extra = [...new Set(list.flatMap((s) => s.unit_ids.slice(1)))];
  if (!extra.length) return list;
  const { data } = await sb.from('leasing_units').select('id, name, property:properties(name)').in('id', extra);
  const by = new Map(((data ?? []) as any[]).map((u) => [u.id, { id: u.id, name: u.name as string, property_name: (u.property?.name ?? null) as string | null }]));
  return list.map((s) => s.unit_ids.length < 2 ? s
    : { ...s, units: s.unit_ids.map((id, i) => (i === 0 && s.units[0]) || by.get(id) || { id, name: 'A unit no longer in Rent Manager', property_name: null }) });
}

export async function loadLeadShowings(sb: SupabaseClient, leadId: string): Promise<Showing[]> {
  const { data } = await sb.from('leasing_showings').select(SHOWING_COLS).eq('lead_id', leadId).order('starts_at', { ascending: false });
  return withUnits(sb, (data ?? []).map(showingOf));
}
/** Showings between two instants (a day on Today), earliest first. */
export async function loadShowingsBetween(sb: SupabaseClient, from: string, to: string): Promise<Showing[]> {
  const { data } = await sb.from('leasing_showings').select(SHOWING_COLS).gte('starts_at', from).lt('starts_at', to).order('starts_at');
  return withUnits(sb, (data ?? []).map(showingOf));
}

/** Every showing still marked booked, past and to come: what the leads' to-dos read (only a few hundred, unlike all showings). */
export async function loadBookedShowings(sb: SupabaseClient): Promise<Showing[]> {
  const { data, error } = await readAll(() => sb.from('leasing_showings').select(SHOWING_COLS).eq('status', 'booked').order('starts_at').order('id'));
  if (error) throw new Error(error.message);
  return (data ?? []).map(showingOf);
}

export type LeadRm = { rm_location_id: number; rm_prospect_id: number; matched_by: string; rm_stage: string | null; rm_status: string | null;
  applied_on: string | null; seen_at: string;
  /** What Rent Manager showed from approval on (lib/leasing-sync.ts readClosing): the lease and the deposit and first month. */
  closing: { lease?: { sent_at: string | null; signed_at: string | null }; pay?: import('@/lib/leasing-closing-core').Payments; offer_cents?: number | null; read_at?: string } | null };
export async function loadLeadRm(sb: SupabaseClient, leadId: string): Promise<LeadRm | null> {
  const { data } = await sb.from('leasing_lead_rm').select('rm_location_id, rm_prospect_id, matched_by, rm_stage, rm_status, applied_on, seen_at, closing').eq('id', leadId).maybeSingle();
  return (data as LeadRm) ?? null;
}

export type UnitChoice = { id: string; name: string; property_id: string; property_name: string; shape: string; status: string;
  /** Its Rent Manager location: a reservation is made on the lead's prospect in that location (owner, Dec 29 2026). */
  rm_location_id: number; rent_cents: number | null;
  /** Where its building is, to work out the drive between the units of one showing (lib/leasing-route-core.ts). */
  place_id: string | null; lat: number | null; lng: number | null };
/** Units a showing can be for: vacant (never on notice, owner Dec 29 2026), offered, apartments, at the properties the person sees and not left out in Leasing setup. */
export async function loadUnitChoices(sb: SupabaseClient): Promise<UnitChoice[]> {
  const hidden = await hiddenProperties(sb);
  const { data } = await readAll(() => sb.from('leasing_units').select('id, name, property_id, bedrooms, bathrooms, status, kind, place_id, rm_location_id, rent_cents, place:leasing_places(lat, lng), property:properties(name), facts:leasing_unit_facts(offer)')
    .is('gone_at', null).eq('status', 'vacant').order('name').order('id'));
  return ((data ?? []) as any[]).filter((u) => { const f = Array.isArray(u.facts) ? u.facts[0] : u.facts; return !hidden.has(u.property_id) && (!f || f.offer !== false); })
    .map((u) => ({ id: u.id, name: u.name, property_id: u.property_id, property_name: u.property?.name ?? 'A property', status: u.status,
      rm_location_id: Number(u.rm_location_id), rent_cents: u.rent_cents == null ? null : Number(u.rent_cents),
      place_id: u.place_id ?? null, lat: u.place?.lat == null ? null : Number(u.place.lat), lng: u.place?.lng == null ? null : Number(u.place.lng),
      shape: u.kind && u.kind !== 'residential' ? 'Not an apartment' : u.bedrooms === null ? '' : `${Number(u.bedrooms) === 0 ? 'Studio' : `${Number(u.bedrooms)} bd`}, ${Number(u.bathrooms ?? 1)} ba` }));
}

export type LineCall = { id: string; at: string; outside_number: string; status: string; talk_sec: number; agent_name: string | null; calls: number;
  /** Telebroad's id for the latest call, to open it there. */
  tb_call_id: string | null;
  /** What was said, Telebroad's AI summary of the latest call that has one; null while there is none yet. */
  summary: string | null; bullets: string[];
  /** Whether Telebroad's summary is still being looked for (a call minutes old, say). */
  pending: boolean };
/** Calls to the leasing line from numbers that are no lead, not set aside: one row per number, its latest call. */
export async function loadLineCalls(sb: SupabaseClient): Promise<LineCall[]> {
  const { data } = await readAll(() => sb.from('leasing_calls').select('id, at, outside_number, status, talk_sec, agent_name, tb_call_id, transcript')
    .is('lead_id', null).is('dismissed_at', null).eq('leasing_queue', true).order('at', { ascending: false }).order('id'));
  const by = new Map<string, LineCall>();
  for (const c of (data ?? []) as any[]) {
    const t = c.transcript ?? {};
    const had = by.get(c.outside_number);
    if (had) {
      had.calls++;
      // The newest call's summary; an earlier call's when the newest has none.
      if (!had.summary && t.summary) { had.summary = t.summary; had.bullets = Array.isArray(t.bullets) ? t.bullets : []; }
    } else {
      by.set(c.outside_number, { id: c.id, at: c.at, outside_number: c.outside_number, status: c.status, talk_sec: c.talk_sec, agent_name: c.agent_name,
        calls: 1, tb_call_id: c.tb_call_id ?? null, summary: t.summary ?? null, bullets: Array.isArray(t.bullets) ? t.bullets : [], pending: !t.done });
    }
  }
  return [...by.values()];
}

export type JobRun = { id: string; job: 'phone' | 'outcomes' | 'email' | 'texts' | 'calendar'; trigger: string; status: string; started_at: string; finished_at: string | null; counts: any; error: string | null };
export async function loadJobRuns(sb: SupabaseClient, n = 12): Promise<JobRun[]> {
  const { data } = await sb.from('leasing_job_runs').select('id, job, trigger, status, started_at, finished_at, counts, error').order('started_at', { ascending: false }).limit(n);
  return (data ?? []) as JobRun[];
}

export type OfferView = { id: string; special_id: string; property_id: string; property_name: string; unit_id: string | null; unit_name: string | null;
  kind: 'first_month' | 'no_proration'; first_month_cents: number | null; move_in_from: string | null; starts_on: string | null; ends_on: string; note: string | null };
/** First-month offers still on or to come (owner, Dec 8 2026: "$99 first month", per property or unit, with an end date). */
export async function loadOffers(sb: SupabaseClient, today: string): Promise<OfferView[]> {
  const [{ data }, foundation] = await Promise.all([
    sb.from('leasing_offers').select('id, special_id, property_id, unit_id, kind, first_month_cents, move_in_from, starts_on, ends_on, note, property:properties(name), unit:leasing_units(name)')
      .gte('ends_on', today).order('ends_on'),
    loadPropertyFoundation(sb),
  ]);
  return withCovers(((data ?? []) as any[]).map((o) => ({ id: o.id, special_id: o.special_id ?? o.id, property_id: o.property_id, property_name: o.property?.name ?? 'A property', unit_id: o.unit_id,
    unit_name: o.unit?.name ?? null, kind: o.kind ?? 'first_month', first_month_cents: o.first_month_cents, move_in_from: o.move_in_from ?? null, starts_on: o.starts_on, ends_on: o.ends_on, note: o.note })), foundation);
}

/** Where every building is (Units › Where the buildings are): each place with its units and how many are offered. */
export type PlaceView = {
  id: string; property_name: string; street: string; city: string | null; state: string | null; zip: string | null; is_property: boolean;
  lat: number | null; lng: number | null; located_by: 'census' | 'person' | null; locate_error: string | null; neighbourhood: string | null; units: number; offered: number;
};
export async function loadPlaces(sb: SupabaseClient): Promise<PlaceView[]> {
  const [{ data: places }, { data: units }] = await Promise.all([
    sb.from('leasing_places').select('id, street, city, state, zip, is_property, lat, lng, located_by, locate_error, neighbourhood, property:properties(name)'),
    sb.from('leasing_units').select('place_id, facts:leasing_unit_facts(offer)').is('gone_at', null).not('place_id', 'is', null),
  ]);
  const count = new Map<string, { units: number; offered: number }>();
  for (const u of (units ?? []) as any[]) {
    const c = count.get(u.place_id) ?? { units: 0, offered: 0 };
    const f = Array.isArray(u.facts) ? u.facts[0] : u.facts;
    c.units++; if (f?.offer) c.offered++;
    count.set(u.place_id, c);
  }
  return ((places ?? []) as any[]).map((p) => ({
    id: p.id, property_name: p.property?.name ?? 'A property', street: p.street, city: p.city, state: p.state, zip: p.zip, is_property: p.is_property,
    lat: p.lat === null ? null : Number(p.lat), lng: p.lng === null ? null : Number(p.lng), located_by: p.located_by, locate_error: p.locate_error,
    neighbourhood: p.neighbourhood, units: count.get(p.id)?.units ?? 0, offered: count.get(p.id)?.offered ?? 0,
  }));
}

/** What renters may be told about each building and about renting in general (Units › What renters are told). */
export type KnowledgeView = {
  id: string; place_id: string | null; street: string | null; city: string | null; topic: string; answer: string | null; suggested: string | null;
  status: 'suggested' | 'confirmed' | 'dismissed'; said_count: number; said_first: string | null; said_last: string | null; conflict: string | null;
  evidence: { said: string; month: string }[]; updated_at: string;
};
export async function loadKnowledge(sb: SupabaseClient): Promise<KnowledgeView[]> {
  const { data, error } = await sb.from('leasing_knowledge')
    .select('id, place_id, topic, answer, suggested, status, said_count, said_first, said_last, conflict, evidence, updated_at, place:leasing_places(street, city)');
  // Before 2027-01-14-leasing-knowledge-texts-signature.sql there is nothing to show.
  if (error) return [];
  return ((data ?? []) as any[]).map((r) => ({ ...r, street: r.place?.street ?? null, city: r.place?.city ?? null, evidence: Array.isArray(r.evidence) ? r.evidence : [], place: undefined }));
}

