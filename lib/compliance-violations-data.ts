/**
 * Compliance › Violations and Section 8: what the pages read. Every read is the person's own session, so
 * row level security decides what they see (their properties only, nothing without View); the pages check
 * their part before calling these. Where a case stands is worked out here from its rows
 * (lib/compliance-violations-core.ts), never stored.
 */
import {
  appealOf, callFor, caseDue, categoryLabel, hapLost, lookupUrl, stageOf, timing, KIND_SHORT, SEP, type AppealResult, type AppealState, type CallWhy,
  type Item, type Kind, type LetterDoc, type Order, type Stage,
  needsSetting, type OrderWord,
} from '@/lib/compliance-violations-core';
import { unitScope, type ScopeGroup, type ScopeProperty } from '@/lib/compliance-make-ready-core';

type Db = { from: (t: string) => any };

export type VioSettings = { email_on: boolean; email_to: string[]; email_cc: string[]; email_last_on: string | null; due_soon_days: number;
  city_default_days: number; s8_default_days: number; order_priority_id: number | null;
  appeal_days: number; call_again_days: number; telebroad_call_link: string | null; telebroad_number_link: string | null };
export const DEFAULT_SETTINGS: VioSettings = { email_on: false, email_to: [], email_cc: [], email_last_on: null, due_soon_days: 7,
  city_default_days: 21, s8_default_days: 30, order_priority_id: null, appeal_days: 10, call_again_days: 7, telebroad_call_link: null, telebroad_number_link: null };

export async function loadVioSettings(sb: Db): Promise<VioSettings> {
  const { data } = await sb.from('compliance_vio_settings').select('email_on, email_to, email_cc, email_last_on, due_soon_days, city_default_days, s8_default_days, order_priority_id, appeal_days, call_again_days, telebroad_call_link, telebroad_number_link').eq('id', 1).maybeSingle();
  return data ? { ...DEFAULT_SETTINGS, ...data, email_to: data.email_to ?? [], email_cc: data.email_cc ?? [] } : DEFAULT_SETTINGS;
}

export type Issuer = { id: string; kind: Kind; name: string; department: string | null; inspection_firm: string | null; phone: string | null;
  email: string | null; notes: string | null; active: boolean; lookup_link: string | null };
export async function loadIssuers(sb: Db): Promise<Issuer[]> {
  const { data } = await sb.from('compliance_vio_issuers').select('id, kind, name, department, inspection_firm, phone, email, notes, active, lookup_link').order('kind').order('name');
  return (data ?? []) as Issuer[];
}

const CASE_COLS = 'id, kind, category, issuer_id, ref_no, property_id, rm_location_id, rm_unit_id, unit_name, address, contact_name, contact_email, contact_phone, '
  + 'inspector_name, letter_date, inspection_date, received_on, reinspect_requested_on, reinspect_on, reinspect_window, cited_on, closed_on, closed_how, '
  + 'fine_assessed, fine_cents, fine_paid_on, fine_threat, rm_tenant_id, tenant_name, tenant_phone, tenant_email, hap_cents, hap_read_at, abated_from, contract_ends, follow_by, '
  + 'summary, notes, created_at, created_by, updated_at, appeal_filed_on, appeal_hearing_on, appeal_result, appeal_decided_on, appeal_fine_cents, appeal_note';

export type CaseRecord = {
  id: string; kind: Kind; category: string; issuer_id: string | null; ref_no: string | null; property_id: string; rm_location_id: number | null;
  rm_unit_id: number | null; unit_name: string | null; address: string | null; contact_name: string | null; contact_email: string | null;
  contact_phone: string | null; inspector_name: string | null; letter_date: string | null; inspection_date: string | null; received_on: string;
  reinspect_requested_on: string | null; reinspect_on: string | null; reinspect_window: string | null; cited_on: string | null;
  closed_on: string | null; closed_how: string | null; fine_assessed: boolean; fine_cents: number | null; fine_paid_on: string | null;
  fine_threat: string | null; rm_tenant_id: number | null; tenant_name: string | null; tenant_phone: string | null; tenant_email: string | null; hap_cents: number | null; hap_read_at: string | null;
  abated_from: string | null; contract_ends: string | null; follow_by: string | null; summary: string | null; notes: string | null;
  created_at: string; created_by: string | null; updated_at: string;
  appeal_filed_on: string | null; appeal_hearing_on: string | null; appeal_result: AppealResult | null; appeal_decided_on: string | null;
  appeal_fine_cents: number | null; appeal_note: string | null;
};

/** A case as the list, Today and the email show it. */
export type CaseRow = CaseRecord & {
  issuer: string | null; property: string; follow_name: string | null; due: string | null; stage: Stage; late: boolean; dueSoon: boolean;
  daysLate: number; lateItems: number; openItems: number; tenantItems: number; toSet: number; assigned: string | null; tickets: string[];
  hap_lost_cents: number; place: string; title: string;
  /** Whether to call for the re-inspection, and why. */
  call: { why: CallWhy; since: string | null } | null;
  /** A citation's appeal: to file (by when), filed, at a hearing, decided. */
  appeal: { state: AppealState; due: string | null; late: boolean } | null;
  /** The sender's phone, and its records search for this case (Hartford: Accela). */
  issuer_phone: string | null; lookup: string | null;
};

/** Where a case is, in words: the address and unit, else the property. */
export const placeOf = (c: { address: string | null; unit_name: string | null }, property: string) =>
  [c.address || property, c.unit_name && !(c.address ?? '').toLowerCase().includes(c.unit_name.toLowerCase()) ? `Unit ${c.unit_name}` : null].filter(Boolean).join(', ');

async function names(sb: Db, ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter(Boolean))] as string[];
  const out = new Map<string, string>();
  if (!want.length) return out;
  const { data } = await sb.from('profiles').select('id, full_name, email').in('id', want);
  for (const p of data ?? []) out.set(p.id, p.full_name || p.email);
  return out;
}

/** In pages of 1,000: a year of cases and their items can pass the API's row limit. */
async function all(q: () => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * Cases with what the list needs. `open` reads only open cases (Today, Home, the email); otherwise every
 * case, newest first, closed ones included.
 */
export async function loadCases(sb: Db, today: string, opts: { open?: boolean; ids?: string[] } = {}): Promise<CaseRow[]> {
  const settings = await loadVioSettings(sb);
  const cases: CaseRecord[] = await all(() => {
    let q = sb.from('compliance_vio_cases').select(CASE_COLS).order('received_on', { ascending: false }).order('id');
    if (opts.open) q = q.is('closed_on', null);
    if (opts.ids) q = q.in('id', opts.ids);
    return q;
  });
  if (!cases.length) return [];
  const ids = cases.map((c) => c.id);
  const items: (Item & { case_id: string })[] = [];
  const orders: (Order & { case_id: string })[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const part = ids.slice(i, i + 300);
    items.push(...await all(() => sb.from('compliance_vio_items').select('id, case_id, responsible, paperwork, due_on, state, order_word, order_checked_at').in('case_id', part).order('id')));
    orders.push(...await all(() => sb.from('compliance_vio_orders').select('case_id, order_id, ticket, state, status, assigned_to, completed_at').in('case_id', part).order('order_id')));
  }
  const [{ data: issuers }, { data: props }, who] = await Promise.all([
    sb.from('compliance_vio_issuers').select('id, name, phone, lookup_link'),
    sb.from('properties').select('id, name'),
    names(sb, cases.map((c) => c.follow_by)),
  ]);
  const issuer = new Map((issuers ?? []).map((x: any) => [x.id, x.name]));
  const issuerRow = new Map<string, any>((issuers ?? []).map((x: any) => [x.id, x]));
  const prop = new Map((props ?? []).map((x: any) => [x.id, x.name]));
  const itemsOf = new Map<string, Item[]>(), ordersOf = new Map<string, Order[]>();
  for (const i of items) itemsOf.set(i.case_id, [...(itemsOf.get(i.case_id) ?? []), i]);
  for (const o of orders) ordersOf.set(o.case_id, [...(ordersOf.get(o.case_id) ?? []), o]);
  return cases.map((c) => {
    const its = itemsOf.get(c.id) ?? [], ords = ordersOf.get(c.id) ?? [];
    const stage = stageOf(c, its, ords, today);
    const tm = timing(c, its, today, settings.due_soon_days, stage);
    const live = ords.filter((o) => o.state !== 'cancelled');
    const property = (prop.get(c.property_id) as string) ?? 'A property';
    const iss = c.issuer_id ? (issuer.get(c.issuer_id) as string) ?? null : null;
    return {
      ...c, issuer: iss, property, follow_name: c.follow_by ? who.get(c.follow_by) ?? null : null,
      due: tm.due ?? caseDue(its), stage, late: tm.late, dueSoon: tm.dueSoon, daysLate: tm.daysLate, lateItems: tm.lateItems,
      openItems: its.filter((i) => (i.state === 'open' || i.state === 'not_fixed') && i.responsible !== 'tenant').length,
      tenantItems: its.filter((i) => (i.state === 'open' || i.state === 'not_fixed') && i.responsible === 'tenant').length,
      toSet: its.filter((i: any) => needsSetting(i)).length,
      assigned: live.map((o) => o.assigned_to).filter(Boolean).at(-1) ?? null,
      tickets: live.map((o) => o.ticket || `#${o.order_id}`),
      hap_lost_cents: c.kind === 'section8' ? hapLost(c.hap_cents, c.abated_from, c.closed_on, today) : 0,
      place: placeOf(c, property),
      title: [KIND_SHORT[c.kind], categoryLabel(c.kind, c.category), iss].filter(Boolean).join(SEP),
      call: c.closed_on ? null : callFor(stage, c, today, settings.call_again_days, its.some((i) => (i.state === 'open' || i.state === 'not_fixed') && i.responsible !== 'tenant')),
      appeal: appealOf(c, its, settings.appeal_days, today),
      issuer_phone: c.issuer_id ? issuerRow.get(c.issuer_id)?.phone ?? null : null,
      lookup: c.issuer_id ? lookupUrl(issuerRow.get(c.issuer_id)?.lookup_link, c) : null,
    };
  });
}

/* ------------------------------------------------------------------ one case */

export type CaseItem = Item & { id: string; seq: number; code: string | null; action: string | null; location: string | null;
  comply_text: string | null; comply_days: number | null; comply_hours: number | null; fixed_on: string | null;
  order_word: OrderWord | null; order_note: string | null; order_id: number | null; order_checked_at: string | null };
export type CaseOrder = Order & { ticket: string | null; made_here: boolean; assigned_at: string | null; seen_at: string | null; linked_at: string };
export type CaseDoc = { id: string; file_name: string; mime: string | null; pages: number | null; status: string; created_at: string;
  reading: { documents?: LetterDoc[] } | null; uploaded_by: string | null };
export type CaseEvent = { id: string; at: string; by_name: string | null; kind: string; text: string };

export type CaseDetail = { row: CaseRow; items: CaseItem[]; orders: CaseOrder[]; docs: CaseDoc[]; events: CaseEvent[];
  writes: { at: string; action: string; ok: boolean; status: number | null; order_id: number | null }[] };

export async function loadCase(sb: Db, id: string, today: string): Promise<CaseDetail | null> {
  const [row] = await loadCases(sb, today, { ids: [id] });
  if (!row) return null;
  const [{ data: items }, { data: orders }, { data: docs }, { data: events }, { data: writes }] = await Promise.all([
    sb.from('compliance_vio_items').select('id, seq, code, description, action, location, responsible, paperwork, comply_text, comply_days, comply_hours, due_on, state, fixed_on, order_word, order_note, order_id, order_checked_at')
      .eq('case_id', id).order('seq').order('id'),
    sb.from('compliance_vio_orders').select('order_id, ticket, made_here, status, state, assigned_to, assigned_at, completed_at, seen_at, linked_at').eq('case_id', id).order('linked_at'),
    sb.from('compliance_vio_docs').select('id, file_name, mime, pages, status, created_at, reading, uploaded_by').eq('case_id', id).order('created_at'),
    sb.from('compliance_vio_events').select('id, at, by, kind, text').eq('case_id', id).order('at', { ascending: false }).limit(300),
    sb.from('compliance_vio_writes').select('at, action, ok, status, order_id').eq('case_id', id).order('at', { ascending: false }).limit(50),
  ]);
  const who = await names(sb, (events ?? []).map((e: any) => e.by));
  return {
    row, items: (items ?? []) as CaseItem[], orders: (orders ?? []) as CaseOrder[], docs: (docs ?? []) as CaseDoc[],
    events: (events ?? []).map((e: any) => ({ id: e.id, at: e.at, by_name: e.by ? who.get(e.by) ?? null : null, kind: e.kind, text: e.text })),
    writes: (writes ?? []) as any[],
  };
}

/* ------------------------------------------------------------------ letters waiting */

export type InboxDoc = { id: string; file_name: string; mime: string | null; size_bytes: number | null; pages: number | null; status: string;
  read_error: string | null; read_at: string | null; created_at: string; uploaded_by: string | null; uploader: string | null;
  documents: LetterDoc[]; case_id: string | null };

/** Letters uploaded and not yet dealt with: still uploading, waiting to be read, or read and waiting for a person. */
export async function loadInbox(sb: Db): Promise<InboxDoc[]> {
  const { data } = await sb.from('compliance_vio_docs').select('id, file_name, mime, size_bytes, pages, status, read_error, read_at, created_at, uploaded_by, reading, case_id')
    .in('status', ['uploading', 'read']).order('created_at', { ascending: false }).limit(200);
  const who = await names(sb, (data ?? []).map((d: any) => d.uploaded_by));
  return (data ?? []).map((d: any) => ({ ...d, uploader: d.uploaded_by ? who.get(d.uploaded_by) ?? null : null,
    documents: Array.isArray(d.reading?.documents) ? d.reading.documents : [] }));
}

export async function loadDoc(sb: Db, id: string): Promise<InboxDoc | null> {
  const { data: d } = await sb.from('compliance_vio_docs').select('id, file_name, mime, size_bytes, pages, status, read_error, read_at, created_at, uploaded_by, reading, case_id')
    .eq('id', id).maybeSingle();
  if (!d) return null;
  const who = await names(sb, [d.uploaded_by]);
  return { ...d, uploader: d.uploaded_by ? who.get(d.uploaded_by) ?? null : null, documents: Array.isArray(d.reading?.documents) ? d.reading.documents : [] };
}

/* ------------------------------------------------------------------ pickers */

export type UnitPick = { rm_location_id: number; rm_unit_id: number; property_id: string | null; name: string; street: string | null };
/** Rent Manager's units (as Leasing keeps them, every two hours), for finding a letter's unit. */
export async function loadUnits(sb: Db): Promise<UnitPick[]> {
  return all(() => sb.from('leasing_units').select('rm_location_id, rm_unit_id, property_id, name, street').is('gone_at', null).order('rm_location_id').order('rm_unit_id'));
}

export type PropertyPick = { id: string; name: string; parent_property_id: string | null; rm_location_id: number | null; rm_property_id: number | null };
export async function loadProperties(sb: Db): Promise<PropertyPick[]> {
  const { data } = await sb.from('properties').select('id, name, parent_property_id, rm_location_id, rm_property_id').eq('active', true).order('name');
  return (data ?? []) as PropertyPick[];
}

/** The people who can follow a case: everyone signed in to a module the portal shows names of. */
export async function loadPeople(sb: Db): Promise<{ id: string; name: string }[]> {
  const { data } = await sb.from('profiles').select('id, full_name, email, active').eq('active', true).order('full_name');
  return (data ?? []).map((p: any) => ({ id: p.id, name: p.full_name || p.email })).filter((p: any) => p.name);
}

/** Open cases for matching a new letter to (by number, unit, authority). */
export async function loadOpenForMatch(sb: Db) {
  const { data } = await sb.from('compliance_vio_cases').select('id, kind, issuer_id, ref_no, rm_unit_id, rm_location_id, property_id, address, inspection_date, tenant_name, closed_on, received_on')
    .or(`closed_on.is.null,received_on.gte.${new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10)}`).limit(5000);
  return (data ?? []) as any[];
}

/* ------------------------------------------------------------------ portfolios and groups */

export type CaseScope = { portfolios: { id: string; name: string }[]; groups: { id: string; name: string }[]; ofCase: Record<string, string[]> };

/**
 * The portfolios and other groups the list filters by (owner, Dec 14 2026), as the make-ready board has
 * them: a case is in every group that holds its property or that property's parent. Only groups that
 * hold a case are offered.
 */
export async function loadCaseScope(sb: Db, cases: { id: string; property_id: string }[]): Promise<CaseScope> {
  const [propRows, groupRows] = await Promise.all([
    all(() => sb.from('properties').select('id, name, parent_property_id').order('id')),
    all(() => sb.from('property_groups').select('id, name, kind, active, property_group_members(property_id)').order('id')),
  ]);
  const props = new Map<string, ScopeProperty>(propRows.map((p: any) => [p.id, { id: p.id, name: p.name, parent_property_id: p.parent_property_id ?? null }]));
  const groups: ScopeGroup[] = groupRows.filter((g: any) => g.active !== false).map((g: any) => ({ id: g.id, name: g.name, kind: g.kind ?? null,
    members: (g.property_group_members ?? []).map((m: any) => m.property_id).filter(Boolean) }));
  const ofCase: Record<string, string[]> = {};
  const used = new Set<string>();
  for (const c of cases) {
    const ids = unitScope(c.property_id, props, groups).groupIds;
    ofCase[c.id] = ids;
    ids.forEach((id) => used.add(id));
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const pick = (portfolio: boolean) => groups.filter((g) => used.has(g.id) && (g.kind === 'portfolio') === portfolio)
    .map((g) => ({ id: g.id, name: g.name })).sort(byName);
  return { portfolios: pick(true), groups: pick(false), ofCase };
}
