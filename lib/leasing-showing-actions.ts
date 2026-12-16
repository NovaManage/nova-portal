'use server';

/**
 * Leasing: showings and calls (owner, Dec 7 2026). Written with the person's own session, so row
 * level security and their property limit decide; each action checks Edit on Leads first.
 *
 * A showing is also an event on the leasing Google Calendar with the agent invited
 * (lib/leasing-calendar.ts), written in the same request by lib/leasing-showing-calendar.ts. If Google can't be
 * reached the showing is still booked in the portal and says the calendar wasn't written, so nothing is lost; the
 * calendar read tries again every few minutes.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll } from '@/lib/permissions/server';
import { portalUrl } from '@/lib/payroll-notify';
import { fmtPhone, type Stage } from '@/lib/leasing-core';
import { advance, callTitle, nyToIso, overlaps, spoke } from '@/lib/leasing-sync-core';
import { busyTimes, calendarConfigured } from '@/lib/leasing-calendar';
import { calendarOf, stopsOf, writeShowingEvent } from '@/lib/leasing-showing-calendar';
import { cleanGap, cleanUnitIds, farLine, planShowing, type Plan, type Stop } from '@/lib/leasing-route-core';
import type { Result as Done } from '@/lib/actions';

// The shared answer (lib/actions.ts), with the showing's id, and the calendar clash when it refuses one.
type Result = Done & { id?: string; clash?: string };
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const touch = () => revalidatePath('/leasing', 'layout');

async function me(): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const who = await signedIn(sb);
  if (!who) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, [['leasing.leads.leads', 'edit']]);
  return refused ? { error: refused } : { sb, id: who.id };
}

const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * A showing as the drawer sends it. The agent and at least one unit are required (owner, Dec 14 2026). `minutes` is the
 * time at each unit and `between` the time chosen between units (none to an hour); the showing lasts the time at each
 * unit for every unit plus the time between them (lib/leasing-route-core.ts).
 * `unit_id` alone is still read, for a caller that sends one unit.
 */
export type ShowingInput = { lead_id: string; agent_id?: string | null; unit_id?: string | null; unit_ids?: string[]; date: string; time: string; minutes?: number;
  between?: number | null; note?: string | null; anyway?: boolean };

function check(x: ShowingInput, now: Date): { ok: true; start: string; perUnit: number; gap: number; note: string | null; unitIds: string[] } | { ok: false; error: string } {
  if (!isId(x.lead_id)) return { ok: false, error: 'No such lead.' };
  if (!isId(x.agent_id)) return { ok: false, error: 'Choose the agent who will show it.' };
  const unitIds = cleanUnitIds(x.unit_ids?.length ? x.unit_ids : [x.unit_id]);
  if (!unitIds.length) return { ok: false, error: 'Choose the unit to show.' };
  const start = nyToIso(x.date, x.time);
  if (!start) return { ok: false, error: 'Choose the day and the time of the showing.' };
  if (Date.parse(start) < +now - 60 * 60_000) return { ok: false, error: 'That time has passed. Choose a time ahead.' };
  const perUnit = Math.round(Number(x.minutes ?? 30));
  if (!Number.isFinite(perUnit) || perUnit < 10 || perUnit > 180) return { ok: false, error: 'The time at a unit is 10 minutes to 3 hours.' };
  const gap = cleanGap(x.between ?? 0);
  if (gap == null) return { ok: false, error: 'The time between units is none to an hour.' };
  const note = String(x.note ?? '').trim().slice(0, 500) || null;
  return { ok: true, start, perUnit, gap, note, unitIds };
}

/** The units, their order and the showing's length; refused when a unit isn't one the person can see. */
async function planOf(sb: any, unitIds: string[], perUnit: number, gap: number, start: string): Promise<{ ok: true; plan: Plan; end: string } | { ok: false; error: string }> {
  const stops = await stopsOf(sb, unitIds);
  if (stops.length !== unitIds.length) return { ok: false, error: 'A unit chosen isn’t in the list any more. Choose it again.' };
  const plan = planShowing(stops, perUnit, gap);
  if (plan.minutes > 8 * 60) return { ok: false, error: 'That showing would last more than 8 hours. Show fewer units at a time.' };
  return { ok: true, plan, end: new Date(Date.parse(start) + plan.minutes * 60_000).toISOString() };
}

/** Units far apart in one showing: not recommended, so booking asks first (the drawer offers another agent or day). */
const farWarning = (p: Plan) => p.far.length ? `Not recommended: ${farLine(p.far[0])}` : null;

/** What else the agent has then: their other showings in the portal, and busy blocks on the leasing calendar. */
async function clashes(sb: any, agentId: string | null, start: string, end: string, skip: string | null): Promise<string | null> {
  if (agentId) {
    let q = sb.from('leasing_showings').select('id, starts_at, ends_at').eq('agent_id', agentId).eq('status', 'booked')
      .lt('starts_at', end).gt('ends_at', start);
    if (skip) q = q.neq('id', skip);
    const { data } = await q;
    if (data?.length) return `The agent already has a showing at ${when.format(new Date(data[0].starts_at))}.`;
  }
  const cal = await calendarOf(sb);
  if (cal && calendarConfigured()) {
    try {
      const busy = await busyTimes(cal, start, end);
      // The showing being moved is itself on the calendar: its own time doesn't count against it.
      const { data: own } = skip ? await sb.from('leasing_showings').select('starts_at, ends_at').eq('id', skip).maybeSingle() : { data: null };
      const other = busy.filter((b) => !own || !(Date.parse(b.start) === Date.parse(own.starts_at) && Date.parse(b.end) === Date.parse(own.ends_at)));
      if (overlaps(other, start, end).length) return 'The leasing calendar is busy then (an agent’s event or another showing).';
    } catch { /* the calendar can't be asked: book without the check */ }
  }
  return null;
}

/** Book a showing for a lead: on the leasing calendar with the agent invited, and the lead moves to Showing booked. */
export async function bookShowing(x: ShowingInput): Promise<Result> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  const c = check(x, new Date());
  if (c.ok === false) return c;
  const { data: lead } = await m.sb.from('leasing_leads').select('id, stage, first_contact_at, agent_id').eq('id', x.lead_id).maybeSingle();
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const agentId = x.agent_id!;
  const p = await planOf(m.sb, c.unitIds, c.perUnit, c.gap, c.start);
  if (p.ok === false) return p;
  if (!x.anyway) {
    const clash = farWarning(p.plan) ?? await clashes(m.sb, agentId, c.start, p.end, null);
    if (clash) return { ok: false, error: `${clash} Choose another time, or book it anyway.`, clash };
  }
  const row = { lead_id: x.lead_id, agent_id: agentId, unit_id: c.unitIds[0], unit_ids: c.unitIds, gap_minutes: c.gap, starts_at: c.start, ends_at: p.end, note: c.note,
    created_by: m.id, updated_by: m.id };
  const { data: s, error } = await m.sb.from('leasing_showings').insert(row).select('id').single();
  if (error || !s) return { ok: false, error: `The showing wasn’t booked: ${error?.message ?? 'no answer'}.` };

  // On the leasing calendar before the person is answered (lib/leasing-showing-calendar.ts).
  const calNote = await writeShowingEvent(m.sb, s.id);

  const iso = new Date().toISOString();
  await m.sb.from('leasing_events').insert({ lead_id: x.lead_id, at: iso, kind: 'showing', source: 'person', by: m.id, body: c.note,
    detail: { title: `Showing booked for ${when.format(new Date(c.start))}`, showing_id: s.id } });
  const next = advance(lead.stage as Stage, 'booked');
  const patch: Record<string, unknown> = { last_activity_at: iso, updated_at: iso, updated_by: m.id, waiting_since: null };
  if (!lead.agent_id) patch.agent_id = agentId;
  if (next && lead.stage !== 'lost') {
    patch.stage = next;
    if (!lead.first_contact_at) patch.first_contact_at = iso;
    await m.sb.from('leasing_events').insert({ lead_id: x.lead_id, at: iso, kind: 'stage', source: 'person', by: m.id, detail: { from: lead.stage, to: next } });
  }
  await m.sb.from('leasing_leads').update(patch).eq('id', x.lead_id);
  touch();
  return { ok: true, id: s.id, message: `Booked for ${when.format(new Date(c.start))}.${calNote}` };
}

/** Move a showing, or change its agent, unit or note; the calendar event follows. */
export async function changeShowing(id: string, x: ShowingInput): Promise<Result> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  if (!isId(id)) return { ok: false, error: 'No such showing.' };
  const c = check(x, new Date());
  if (c.ok === false) return c;
  const { data: old } = await m.sb.from('leasing_showings').select('id, lead_id, status, google_event_id').eq('id', id).maybeSingle();
  if (!old) return { ok: false, error: 'No such showing, or it isn’t yours to see.' };
  if (old.status !== 'booked') return { ok: false, error: 'Only a booked showing can be moved. Book a new one.' };
  const p = await planOf(m.sb, c.unitIds, c.perUnit, c.gap, c.start);
  if (p.ok === false) return p;
  if (!x.anyway) {
    const clash = farWarning(p.plan) ?? await clashes(m.sb, x.agent_id!, c.start, p.end, id);
    if (clash) return { ok: false, error: `${clash} Choose another time, or move it anyway.`, clash };
  }
  const row = { lead_id: old.lead_id, agent_id: x.agent_id!, unit_id: c.unitIds[0], unit_ids: c.unitIds, gap_minutes: c.gap, starts_at: c.start, ends_at: p.end, note: c.note };
  const up = await m.sb.from('leasing_showings').update({ ...row, updated_at: new Date().toISOString(), updated_by: m.id }).eq('id', id).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The showing wasn’t changed.' };
  const calNote = await writeShowingEvent(m.sb, id);
  await m.sb.from('leasing_events').insert({ lead_id: old.lead_id, at: new Date().toISOString(), kind: 'showing', source: 'person', by: m.id,
    detail: { title: `Showing moved to ${when.format(new Date(c.start))}`, showing_id: id } });
  touch();
  return { ok: true, message: `Moved to ${when.format(new Date(c.start))}.${calNote}` };
}

/** How a showing went: shown (the lead moves to Showed), a no-show, or cancelled (taken off the calendar). */
export async function setShowingStatus(id: string, status: 'showed' | 'no_show' | 'cancelled'): Promise<Result> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  if (!isId(id) || !['showed', 'no_show', 'cancelled'].includes(status)) return { ok: false, error: 'Choose what happened.' };
  const { data: s } = await m.sb.from('leasing_showings').select('id, lead_id, status, starts_at, google_event_id').eq('id', id).maybeSingle();
  if (!s) return { ok: false, error: 'No such showing, or it isn’t yours to see.' };
  if (status !== 'cancelled' && Date.parse(s.starts_at) > Date.now() + 30 * 60_000) return { ok: false, error: 'The showing hasn’t happened yet.' };
  const iso = new Date().toISOString();
  const up = await m.sb.from('leasing_showings').update({ status, updated_at: iso, updated_by: m.id }).eq('id', id).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The showing wasn’t changed.' };
  // Cancelled: off the calendar, and the agent is told. Shown or a no-show: the event says so, quietly.
  const calNote = await writeShowingEvent(m.sb, id, status === 'cancelled');
  const title = status === 'showed' ? 'Shown the unit' : status === 'no_show' ? 'Didn’t come to the showing' : 'Showing cancelled';
  await m.sb.from('leasing_events').insert({ lead_id: s.lead_id, at: iso, kind: 'showing', source: 'person', by: m.id, detail: { title, showing_id: id } });
  const { data: lead } = await m.sb.from('leasing_leads').select('stage').eq('id', s.lead_id).maybeSingle();
  const patch: Record<string, unknown> = { last_activity_at: iso, updated_at: iso, updated_by: m.id };
  if (status === 'showed' && lead) {
    const next = advance(lead.stage as Stage, 'showed');
    if (next && lead.stage !== 'lost') {
      patch.stage = next;
      await m.sb.from('leasing_events').insert({ lead_id: s.lead_id, at: iso, kind: 'stage', source: 'person', by: m.id, detail: { from: lead.stage, to: next } });
    }
  }
  // A cancelled or missed showing leaves the lead to be booked again: back to Contacted from Showing booked.
  if (status !== 'showed' && lead?.stage === 'booked') {
    const { data: other } = await m.sb.from('leasing_showings').select('id').eq('lead_id', s.lead_id).eq('status', 'booked').limit(1);
    if (!other?.length) {
      patch.stage = 'contacted';
      await m.sb.from('leasing_events').insert({ lead_id: s.lead_id, at: iso, kind: 'stage', source: 'person', by: m.id, detail: { from: 'booked', to: 'contacted' } });
    }
  }
  await m.sb.from('leasing_leads').update(patch).eq('id', s.lead_id);
  touch();
  return { ok: true, message: `${title}.${calNote}` };
}

/** A day's busy times for booking: the leasing calendar's busy blocks and the portal's booked showings, with their agents. */
export type BusyTime = { start: string; end: string; what: string; agent_id?: string | null; showing_id?: string };
async function busyRange(sb: any, start: string, end: string): Promise<{ busy: BusyTime[]; calendar: boolean }> {
  const { data: shows } = await sb.from('leasing_showings').select('id, starts_at, ends_at, agent_id, agent:leasing_agents(name)').eq('status', 'booked')
    .gte('starts_at', start).lte('starts_at', end).order('starts_at');
  const busy: BusyTime[] = (shows ?? []).map((s: any) => ({ start: s.starts_at, end: s.ends_at, what: `Showing${s.agent?.name ? `, ${s.agent.name}` : ''}`,
    agent_id: s.agent_id ?? null, showing_id: s.id }));
  const cal = await calendarOf(sb);
  let calendar = false;
  if (cal && calendarConfigured()) {
    try {
      for (const b of await busyTimes(cal, start, end)) {
        if (!busy.some((x: any) => Date.parse(x.start) === Date.parse(b.start) && Date.parse(x.end) === Date.parse(b.end))) busy.push({ ...b, what: 'Busy on the leasing calendar' });
      }
      calendar = true;
    } catch { /* shown without the calendar */ }
  }
  busy.sort((a: any, b: any) => Date.parse(a.start) - Date.parse(b.start));
  return { busy, calendar };
}

export async function dayForBooking(date: string): Promise<{ ok: true; busy: BusyTime[]; calendar: boolean } | { ok: false; error: string }> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  const start = nyToIso(date, '00:00'), end = nyToIso(date, '23:59');
  if (!start || !end) return { ok: false, error: 'Choose a day.' };
  return { ok: true, ...(await busyRange(m.sb, start, end)) };
}

/**
 * The busy times of the days after one (up to two weeks), in one read: for "another day" when the units chosen are
 * far apart or the agent is full (owner, Dec 14 2026). The drawer works out each agent's free times from them.
 */
export async function daysForBooking(from: string, days: number): Promise<{ ok: true; busy: BusyTime[]; calendar: boolean } | { ok: false; error: string }> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  const n = Math.min(14, Math.max(1, Math.round(Number(days) || 7)));
  const start = nyToIso(from, '00:00');
  if (!start) return { ok: false, error: 'Choose a day.' };
  const end = new Date(Date.parse(start) + n * 86_400_000).toISOString();
  return { ok: true, ...(await busyRange(m.sb, start, end)) };
}

/* ------------------------------------------------------------------ calls to the leasing line */

/** A call to the leasing line from a number that is no lead, made a lead: every call from that number goes on its timeline. */
export async function leadFromCall(callId: string, x: { name?: string | null; property_id?: string | null }): Promise<Result> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  if (!isId(callId) || (x.property_id && !isId(x.property_id))) return { ok: false, error: 'Choose the property from the list.' };
  const { data: call } = await m.sb.from('leasing_calls').select('id, outside_number, at, lead_id').eq('id', callId).maybeSingle();
  if (!call) return { ok: false, error: 'That call wasn’t found.' };
  if (call.lead_id) return { ok: false, error: 'That call is on a lead already.' };
  const { data: calls } = await m.sb.from('leasing_calls').select('id, tb_call_id, at, direction, status, talk_sec, agent_name, leasing_queue, transcript')
    .eq('outside_number', call.outside_number).is('lead_id', null).order('at');
  const list = calls ?? [];
  const first = list[0]?.at ?? call.at;
  const talked = list.find((c: any) => spoke(c));
  const name = String(x.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
  const iso = new Date().toISOString();
  const { data: lead, error } = await m.sb.from('leasing_leads').insert({
    source: 'phone', source_detail: 'Called the leasing line', phone: call.outside_number, name, property_id: x.property_id || null,
    stage: talked ? 'contacted' : 'new', first_contact_at: talked?.at ?? null, received_at: first, last_activity_at: list[list.length - 1]?.at ?? first,
    created_by: m.id, updated_by: m.id,
  }).select('id').single();
  if (error || !lead) return { ok: false, error: `The lead wasn’t made: ${error?.message ?? 'no answer'}.` };
  await m.sb.from('leasing_calls').update({ lead_id: lead.id }).in('id', list.map((c: any) => c.id));
  if (list.length) {
    await m.sb.from('leasing_events').insert(list.map((c: any) => ({ lead_id: lead.id, at: c.at, kind: 'call', source: 'telebroad', ext_id: `tb:${c.tb_call_id}`, by: m.id,
      detail: { title: callTitle(c), direction: c.direction, status: c.status, talk_sec: c.talk_sec, agent: c.agent_name, leasing_queue: c.leasing_queue,
        // Telebroad's summary, when it was found while the call was on Today, comes with it.
        ...(c.transcript?.done ? { tr_done: c.transcript.done, summary: c.transcript.summary ?? undefined, bullets: c.transcript.bullets ?? undefined } : {}) } })));
  }
  touch();
  return { ok: true, id: lead.id, message: `Made a lead from ${fmtPhone(call.outside_number)}.` };
}

/** Not a renter (a tenant, a vendor, a wrong number): its calls to the leasing line leave Today. */
export async function setCallAside(callId: string): Promise<Result> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  if (!isId(callId)) return { ok: false, error: 'That call wasn’t found.' };
  const { data: call } = await m.sb.from('leasing_calls').select('outside_number').eq('id', callId).maybeSingle();
  if (!call) return { ok: false, error: 'That call wasn’t found.' };
  const up = await m.sb.from('leasing_calls').update({ dismissed_at: new Date().toISOString(), dismissed_by: m.id })
    .eq('outside_number', call.outside_number).is('lead_id', null).is('dismissed_at', null).select('id');
  if (up.error) return { ok: false, error: 'It wasn’t set aside.' };
  touch();
  return { ok: true, message: `Set aside ${fmtPhone(call.outside_number)}.` };
}


