'use server';

import { revalidatePath } from 'next/cache';
import type { Result } from '@/lib/actions';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll, refusalAny, isLimited, type Need } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { rmConfigured } from '@/lib/rm-client';
import { appworkConfigured } from '@/lib/appwork';
import { todayNY } from '@/lib/dates';
import { REASONS, REASON_LABEL, addDays, handoffText, typedOverCap, type Reason, type Span } from '@/lib/compliance-core';
import { signedIn, type TechOrder } from '@/lib/compliance-data';
import { runCompliance } from '@/lib/compliance-run';
import { dtf } from '@/lib/dates';


/** Who is asking, and whether they may: every check listed must pass. */
async function who(checks: Array<[string, Need]>): Promise<{ ok: true; sb: any; id: string } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  // Checked locally against Supabase's published key: no round trip. Row level security still guards every read and write.
  const id = await signedIn(sb);
  if (!id) return { ok: false, error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  if (refused) return { ok: false, error: refused };
  return { ok: true, sb, id };
}

/* Setting why a tenant left, or linking an inspection: Edit on Move-out inspections' parts (owner, Nov 2026). */
const MARK: Array<[string, Need]> = [['compliance.move_outs.reasons', 'edit']];

const touch = () => { revalidatePath('/compliance', 'layout'); };

/**
 * Read Rent Manager and AppWork again now (Refresh compliance data; it only reads). What it
 * reads is saved with the service-role client, so the check is made here.
 */
export async function refreshCompliance(): Promise<Result> {
  /* Refresh now is an action on Today, Move-outs and Technicians, each its own (owner's rule 2): any
     one will do, and each already needs its page. */
  const sb0 = await supabaseServer();
  const why = await refusalAny(sb0, [['compliance.today_refresh', 'allow'], ['compliance.refresh', 'allow'], ['compliance.tech_refresh', 'allow']]);
  if (why) return { ok: false, error: why };
  const me = await who([]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).' };
  if (!appworkConfigured()) return { ok: false, error: 'AppWork is not connected (APPWORK_* settings in Vercel).' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const r = await runCompliance(db, { asOf: todayNY(), trigger: 'refresh', by: me.id });
  touch();
  if (r.ok === false) return { ok: false, error: r.error };
  // The counts cover every property; someone limited to certain properties is told only that it worked.
  if (await isLimited(me.sb)) return { ok: true, message: 'Read again.' };
  return { ok: true, message: `Read again · ${r.counts.move_outs} move-outs, ${r.counts.aw_orders} work orders` };
}

/**
 * Why a tenant left, as a person says it, and a note. It is a judgement on the record, not a
 * figure, but it is still a change: it needs Mark a move-out (no longer open to read-only).
 * Blank goes back to what the notes said.
 */
export async function setMoveOutReason(input: { location_id: number; lease_id: number; reason: string | null; note: string | null }): Promise<Result> {
  const me = await who(MARK);
  if ('error' in me) return { ok: false, error: me.error };
  const reason = input.reason && (REASONS as readonly string[]).includes(input.reason) ? (input.reason as Reason) : null;
  const note = (input.note ?? '').trim().slice(0, 1000) || null;
  const { data, error } = await me.sb.from('compliance_move_outs')
    .update({ reason_set: reason, reason_note: note, set_by: me.id, set_at: new Date().toISOString() })
    .eq('location_id', input.location_id).eq('lease_id', input.lease_id).select('lease_id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Nothing was changed (no access to this move-out).' };
  touch();
  return { ok: true, message: reason ? `Reason set: ${REASON_LABEL[reason]}` : 'Saved' };
}

/**
 * Say which AppWork inspection is this move-out's, when the portal did not find it. Null goes
 * back to the portal's own match.
 */
export async function linkInspection(input: { location_id: number; lease_id: number; inspection_id: number | null }): Promise<Result> {
  const me = await who(MARK);
  if ('error' in me) return { ok: false, error: me.error };
  if (input.inspection_id != null) {
    const { data: o } = await me.sb.from('compliance_inspections').select('inspection_id').eq('inspection_id', input.inspection_id).maybeSingle();
    if (!o) return { ok: false, error: `AppWork inspection ${input.inspection_id} is not among those read.` };
  }
  const { data, error } = await me.sb.from('compliance_move_outs')
    .update({ inspection_id: input.inspection_id, set_by: me.id, set_at: new Date().toISOString() })
    .eq('location_id', input.location_id).eq('lease_id', input.lease_id).select('lease_id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Nothing was changed (no access to this move-out).' };
  touch();
  return { ok: true, message: input.inspection_id ? `Inspection ${input.inspection_id} is this move-out’s` : 'Back to the portal’s own match' };
}

/**
 * Every technician's jobs (work orders and inspections) for a period, at once: open now, and completed between two days
 * (New York). Technicians asks for this as soon as it shows a period, before anyone opens a row,
 * so a row opens with them already there.
 */
export async function periodOrders(input: { from: string; to: string }): Promise<{ ok: true; open: Record<string, TechOrder[]>; done: Record<string, TechOrder[]> } | { ok: false; error: string }> {
  const me = await who([['compliance.technicians', 'view']]);
  if ('error' in me) return { ok: false, error: me.error };
  const day = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (!day(input.from) || !day(input.to)) return { ok: false, error: 'Bad dates.' };
  const cols = 'order_id, assigned_to, assigned_to_type, completed_by, completed_by_type, property_name, unit_number, category, subcategory, description, status, created_at_aw, completed_at, work_minutes, work_spans';
  const all = async (build: () => any) => {
    const out: any[] = [];
    for (let from = 0; from < 20_000; from += 1000) {
      const { data, error } = await build().range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    return out;
  };
  const { data: good } = await me.sb.from('compliance_runs').select('started_at').eq('status', 'done').order('finished_at', { ascending: false }).limit(1).maybeSingle();
  // A New York day runs to 5 AM UTC the next morning at most: a day either side, then cut exactly here.
  const doneTo = `${addDays(input.to, 1)}T12:00:00Z`;
  const icols = 'inspection_id, assigned_to, template, property_name, unit_number, status, created_at_aw, completed_at';
  const [o, d, io, id] = await Promise.all([
    all(() => { let q = me.sb.from('compliance_work_orders').select(cols).eq('state', 'open').not('assigned_to', 'is', null);
      if (good?.started_at) q = q.gte('seen_at', good.started_at); return q.order('order_id'); }),
    // Completed: whoever completed it is credited, so one closed by a technician it was no longer assigned to is read too.
    all(() => me.sb.from('compliance_work_orders').select(cols).eq('state', 'completed').or('assigned_to.not.is.null,completed_by.not.is.null')
      .gte('completed_at', `${input.from}T00:00:00Z`).lte('completed_at', doneTo).order('order_id')),
    // Inspections are his work too (as AppWork counts them), when assigned to a technician.
    all(() => { let q = me.sb.from('compliance_tech_inspections').select(icols).eq('state', 'open').not('assigned_to', 'is', null).not('tech_id', 'is', null);
      if (good?.started_at) q = q.gte('seen_at', good.started_at); return q.order('inspection_id'); }),
    all(() => me.sb.from('compliance_tech_inspections').select(icols).eq('state', 'completed').not('assigned_to', 'is', null).not('tech_id', 'is', null)
      .gte('completed_at', `${input.from}T00:00:00Z`).lte('completed_at', doneTo).order('inspection_id')),
  ]);
  const ny = (iso: string | null) => (iso ? dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso)) : '');
  // Time typed by hand that someone accepted as real time is marked, as the feed marks it (owner, Dec 3 2026).
  const typedIds = [...o, ...d].filter((r) => Array.isArray(r.work_spans) && r.work_spans.some((x: any) => Array.isArray(x) && x.length === 3)).map((r) => Number(r.order_id));
  const accepted = new Set<string>();
  for (let i = 0; i < typedIds.length; i += 500) {
    const { data, error } = await me.sb.from('compliance_accepted_time').select('order_id, span_start').in('order_id', typedIds.slice(i, i + 500));
    if (error && error.code !== '42P01') return { ok: false, error: error.message }; // 42P01: before the table is in place
    for (const a of data ?? []) accepted.add(`${a.order_id}:${a.span_start}`);
  }
  const spansOf = (r: any): Span[] | null => (Array.isArray(r.work_spans)
    ? r.work_spans.map((x: any) => (x.length === 3 && accepted.has(`${r.order_id}:${x[0]}`) ? [x[0], x[1], 2] : x)) : null);
  /* Who had each order, from its assignment history (owner, Dec 22 2026), said on an order that changed hands. */
  const handed = new Map<number, string>();
  const orderIds = [...o, ...d].map((r) => Number(r.order_id));
  for (let i = 0; i < orderIds.length; i += 500) {
    const { data, error } = await me.sb.from('compliance_order_assignments').select('order_id, kind, tech_name, at')
      .in('order_id', orderIds.slice(i, i + 500)).order('at');
    if (error && error.code !== '42P01') return { ok: false, error: error.message }; // 42P01: before the table is in place
    const by = new Map<number, Array<{ kind: string; tech_name: string | null }>>();
    for (const a of data ?? []) (by.get(Number(a.order_id)) ?? by.set(Number(a.order_id), []).get(Number(a.order_id))!).push(a);
    for (const [id, list] of by) { const t = handoffText(list); if (t) handed.set(id, t); }
  }
  const map = (r: any): TechOrder => ({ kind: 'order', id: Number(r.order_id), property: r.property_name ?? '', unit: r.unit_number ?? '',
    category: [r.category, r.subcategory].filter(Boolean).join(' · '), description: String(r.description ?? '').slice(0, 160), status: r.status ?? '',
    created_at: r.created_at_aw, completed_at: r.completed_at, work_minutes: r.work_minutes != null ? Number(r.work_minutes) : null,
    spans: spansOf(r), handoff: handed.get(Number(r.order_id)) ?? null });
  // A completed order counts for the technician who completed it; until that is known, or when an admin closed it, for its assignee.
  const credited = (r: any) => (r.completed_by && /tech/i.test(r.completed_by_type ?? '') ? r.completed_by
    : r.assigned_to && /tech/i.test(r.assigned_to_type ?? 'tech') ? r.assigned_to : null);
  const mapI = (r: any): TechOrder => ({ kind: 'inspection', id: Number(r.inspection_id), property: r.property_name ?? '', unit: r.unit_number ?? '',
    category: r.template ? `Inspection · ${r.template}` : 'Inspection', description: '', status: r.status ?? '',
    created_at: r.created_at_aw, completed_at: r.completed_at, work_minutes: null });
  const open: Record<string, TechOrder[]> = {}, done: Record<string, TechOrder[]> = {};
  const addOpen = (r: any, x: TechOrder) => (open[r.assigned_to] ??= []).push(x);
  const addDone = (r: any, x: TechOrder) => { const day = ny(x.completed_at); if (day >= input.from && day <= input.to) (done[r.assigned_to] ??= []).push(x); };
  for (const r of o) addOpen(r, map(r));
  for (const r of io) addOpen(r, mapI(r));
  for (const r of d) { const who = credited(r); if (who) addDone({ assigned_to: who }, map(r)); }
  for (const r of id) addDone(r, mapI(r));
  for (const k of Object.keys(open)) open[k].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const k of Object.keys(done)) done[k].sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)));
  return { ok: true, open, done };
}

/**
 * Accept time a technician typed in by hand as real time, or take that back (owner, Dec 3 2026: typed
 * time stays as it is, under the 8-hour cap, but someone with Edit can accept an entry, and it then counts
 * in full). Only an entry the work order has, typed and over the cap; the row is written with the person's
 * own session, and a delete refused by row level security is caught by reading back.
 */
export async function acceptTypedTime(input: { order_id: number; span_start: number; on: boolean }): Promise<Result> {
  const me = await who([['compliance.technicians.ranking', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const order = Number(input.order_id), start = Number(input.span_start);
  if (!Number.isInteger(order) || !Number.isInteger(start)) return { ok: false, error: 'That entry is not known.' };
  const { data: w, error: e1 } = await me.sb.from('compliance_work_orders').select('order_id, assigned_to, work_spans').eq('order_id', order).maybeSingle();
  if (e1) return { ok: false, error: e1.message };
  const span = (Array.isArray(w?.work_spans) ? w.work_spans : []).find((x: any) => Array.isArray(x) && x.length === 3 && Number(x[0]) === start) as Span | undefined;
  if (!w || !span) return { ok: false, error: 'That typed-in time is no longer on the work order. Refresh the page.' };
  if (!typedOverCap(span)) return { ok: false, error: 'Only time typed in over 8 hours needs accepting; the rest already counts.' };
  const hours = `${(span[1] / 60).toFixed(1)} h`;
  if (input.on) {
    const { error } = await me.sb.from('compliance_accepted_time').upsert({ order_id: order, span_start: start, minutes: span[1] }, { onConflict: 'order_id,span_start', ignoreDuplicates: true });
    if (error) return { ok: false, error: error.message };
  } else {
    const { error } = await me.sb.from('compliance_accepted_time').delete().eq('order_id', order).eq('span_start', start);
    if (error) return { ok: false, error: error.message };
  }
  const { count } = await me.sb.from('compliance_accepted_time').select('order_id', { count: 'exact', head: true }).eq('order_id', order).eq('span_start', start);
  if (input.on ? !count : count) return { ok: false, error: 'It could not be changed (you may not change the technicians’ hours).' };
  revalidatePath('/compliance/technicians');
  return { ok: true, message: input.on ? `${hours} typed in by ${w.assigned_to ?? 'the technician'} now counts as worked` : `${hours} typed in by hand no longer counts` };
}

export async function saveComplianceSettings(input: {
  inspect_days: number; move_out_templates: number[]; open_limit: number; stale_days: number; min_to_rank: number; exclude_techs: string[];
  excluded_properties: string[];
}): Promise<Result> {
  /* Each section is its own part (owner, Nov 2026): Move-out inspection settings and Technician
     settings. Only the sections the person can change are written; the rest keep what is stored. */
  const sb0 = await supabaseServer();
  const [moveOuts, techSet] = await Promise.all([
    refusalAll(sb0, [['compliance.settings.move_outs', 'edit']]), refusalAll(sb0, [['compliance.settings.technicians', 'edit']])]);
  if (moveOuts && techSet) return { ok: false, error: moveOuts };
  const me = await who([]);
  if ('error' in me) return { ok: false, error: me.error };
  const int = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const days = int(input.inspect_days, 0, 60), limit = int(input.open_limit, 1, 500), stale = int(input.stale_days, 1, 365), min = int(input.min_to_rank, 1, 100);
  if ((!moveOuts && days == null) || (!techSet && (limit == null || stale == null || min == null))) return { ok: false, error: 'Each number must be a whole number in range.' };
  const templates = [...new Set((input.move_out_templates ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20);
  const techs = [...new Set((input.exclude_techs ?? []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 100);
  // Rent Manager properties as "location:PropertyID", as Collections keeps them: never a name.
  const leftOut = [...new Set((input.excluded_properties ?? []).map((x) => String(x).trim()).filter((x) => /^\d+:\d+$/.test(x)))].slice(0, 200);
  const { data, error } = await me.sb.from('compliance_settings').update({
    ...(moveOuts ? {} : { inspect_days: days, move_out_templates: templates, excluded_properties: leftOut }),
    ...(techSet ? {} : { open_limit: limit, stale_days: stale, min_to_rank: min, exclude_techs: techs }),
    updated_by: me.id, updated_at: new Date().toISOString(),
  }).eq('id', true).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Nothing was saved.' };
  touch();
  return { ok: true, message: 'Saved. A change of template or of the properties left out takes effect at the next read.' };
}
