'use server';

/**
 * Leasing: showings and calls (owner, Dec 7 2026). Written with the person's own session, so row
 * level security and their property limit decide; each action checks Edit on Leads first.
 *
 * A showing is also an event on the leasing Google Calendar with the agent invited
 * (lib/leasing-calendar.ts). If Google can't be reached the showing is still booked in the portal and
 * says the calendar wasn't written, so nothing is lost; booking again writes it.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll } from '@/lib/permissions/server';
import { portalUrl } from '@/lib/payroll-notify';
import { fmtPhone, type Stage } from '@/lib/leasing-core';
import { advance, callTitle, nyToIso, overlaps, spoke } from '@/lib/leasing-sync-core';
import { busyTimes, calendarConfigured, createShowingEvent, deleteShowingEvent, updateShowingEvent, type ShowingEvent } from '@/lib/leasing-calendar';

type Result = { ok: true; message: string; id?: string } | { ok: false; error: string; clash?: string };
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const touch = () => revalidatePath('/leasing', 'layout');

async function me(): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const who = await signedIn(sb);
  if (!who) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, [['leasing.leads.leads', 'edit']]);
  return refused ? { error: refused } : { sb, id: who.id };
}

async function calendarOf(sb: any): Promise<string | null> {
  const { data } = await sb.from('leasing_settings').select('calendar, mailbox').eq('id', 1).maybeSingle();
  return (data?.calendar || data?.mailbox || null) as string | null;
}

const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What the calendar event says: who, where, how to reach them, and the lead's page. */
async function eventFor(sb: any, s: { lead_id: string; agent_id: string | null; unit_id: string | null; starts_at: string; ends_at: string; note: string | null }): Promise<ShowingEvent> {
  const [{ data: lead }, { data: agent }, { data: unit }] = await Promise.all([
    sb.from('leasing_leads').select('name, phone, email, property:properties(name)').eq('id', s.lead_id).maybeSingle(),
    s.agent_id ? sb.from('leasing_agents').select('name, email').eq('id', s.agent_id).maybeSingle() : Promise.resolve({ data: null }),
    s.unit_id ? sb.from('leasing_units').select('name, street, property:properties(name)').eq('id', s.unit_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const where = unit ? `${unit.name}, ${unit.property?.name ?? ''}`.replace(/, $/, '') : lead?.property?.name ?? 'the property';
  return {
    title: `Showing: ${lead?.name ?? 'a renter'}, ${where}`,
    description: [agent?.name && `Agent: ${agent.name}`, lead?.phone && `Phone: ${fmtPhone(lead.phone)}`, lead?.email && `Email: ${lead.email}`,
      s.note && `Note: ${s.note}`, `In the portal: ${portalUrl()}/leasing/leads/${s.lead_id}`].filter(Boolean).join('\n'),
    location: unit?.street ?? null, start: s.starts_at, end: s.ends_at, agentEmail: agent?.email ?? null,
  };
}

export type ShowingInput = { lead_id: string; agent_id?: string | null; unit_id?: string | null; date: string; time: string; minutes?: number;
  note?: string | null; anyway?: boolean };

function check(x: ShowingInput, now: Date): { ok: true; start: string; end: string; note: string | null } | { ok: false; error: string } {
  if (!isId(x.lead_id)) return { ok: false, error: 'No such lead.' };
  if (x.agent_id && !isId(x.agent_id)) return { ok: false, error: 'Choose the agent from the list.' };
  if (x.unit_id && !isId(x.unit_id)) return { ok: false, error: 'Choose the unit from the list.' };
  const start = nyToIso(x.date, x.time);
  if (!start) return { ok: false, error: 'Choose the day and the time of the showing.' };
  if (Date.parse(start) < +now - 60 * 60_000) return { ok: false, error: 'That time has passed. Choose a time ahead.' };
  const minutes = Math.round(Number(x.minutes ?? 30));
  if (!Number.isFinite(minutes) || minutes < 10 || minutes > 180) return { ok: false, error: 'A showing lasts 10 minutes to 3 hours.' };
  const note = String(x.note ?? '').trim().slice(0, 500) || null;
  return { ok: true, start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString(), note };
}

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
  const agentId = x.agent_id || lead.agent_id || null;
  if (!x.anyway) {
    const clash = await clashes(m.sb, agentId, c.start, c.end, null);
    if (clash) return { ok: false, error: `${clash} Choose another time, or book it anyway.`, clash };
  }
  const row = { lead_id: x.lead_id, agent_id: agentId, unit_id: x.unit_id || null, starts_at: c.start, ends_at: c.end, note: c.note,
    created_by: m.id, updated_by: m.id };
  const { data: s, error } = await m.sb.from('leasing_showings').insert(row).select('id').single();
  if (error || !s) return { ok: false, error: `The showing wasn’t booked: ${error?.message ?? 'no answer'}.` };

  let calNote = '';
  const cal = await calendarOf(m.sb);
  if (!cal || !calendarConfigured()) {
    calNote = ' It isn’t on the leasing calendar: Google isn’t connected yet.';
    await m.sb.from('leasing_showings').update({ calendar_error: 'Google isn’t connected, so the leasing calendar wasn’t written.' }).eq('id', s.id);
  } else {
    try {
      const id = await createShowingEvent(cal, await eventFor(m.sb, row));
      await m.sb.from('leasing_showings').update({ google_event_id: id, calendar_error: null }).eq('id', s.id);
    } catch (e: any) {
      calNote = ' The leasing calendar couldn’t be written; the showing is kept here.';
      await m.sb.from('leasing_showings').update({ calendar_error: String(e?.message ?? e).slice(0, 300) }).eq('id', s.id);
    }
  }

  const iso = new Date().toISOString();
  await m.sb.from('leasing_events').insert({ lead_id: x.lead_id, at: iso, kind: 'showing', source: 'person', by: m.id, body: c.note,
    detail: { title: `Showing booked for ${when.format(new Date(c.start))}`, showing_id: s.id } });
  const next = advance(lead.stage as Stage, 'booked');
  const patch: Record<string, unknown> = { last_activity_at: iso, updated_at: iso, updated_by: m.id, waiting_since: null };
  if (!lead.agent_id && agentId) patch.agent_id = agentId;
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
  if (!x.anyway) {
    const clash = await clashes(m.sb, x.agent_id || null, c.start, c.end, id);
    if (clash) return { ok: false, error: `${clash} Choose another time, or move it anyway.`, clash };
  }
  const row = { lead_id: old.lead_id, agent_id: x.agent_id || null, unit_id: x.unit_id || null, starts_at: c.start, ends_at: c.end, note: c.note };
  const up = await m.sb.from('leasing_showings').update({ ...row, updated_at: new Date().toISOString(), updated_by: m.id }).eq('id', id).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The showing wasn’t changed.' };
  let calNote = '';
  const cal = await calendarOf(m.sb);
  if (cal && calendarConfigured()) {
    try {
      const ev = await eventFor(m.sb, row);
      if (old.google_event_id) await updateShowingEvent(cal, old.google_event_id, ev);
      else await m.sb.from('leasing_showings').update({ google_event_id: await createShowingEvent(cal, ev) }).eq('id', id);
      await m.sb.from('leasing_showings').update({ calendar_error: null }).eq('id', id);
    } catch (e: any) {
      calNote = ' The leasing calendar couldn’t be changed.';
      await m.sb.from('leasing_showings').update({ calendar_error: String(e?.message ?? e).slice(0, 300) }).eq('id', id);
    }
  }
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
  if (status === 'cancelled' && s.google_event_id) {
    const cal = await calendarOf(m.sb);
    if (cal && calendarConfigured()) await deleteShowingEvent(cal, s.google_event_id).catch(() => null);
  }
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
  return { ok: true, message: `${title}.` };
}

/** A day's busy times for booking: the leasing calendar's busy blocks and the portal's booked showings, with their agents. */
export type BusyTime = { start: string; end: string; what: string; agent_id?: string | null; showing_id?: string };
export async function dayForBooking(date: string): Promise<{ ok: true; busy: BusyTime[]; calendar: boolean } | { ok: false; error: string }> {
  const m = await me();
  if ('error' in m) return { ok: false, error: m.error };
  const start = nyToIso(date, '00:00'), end = nyToIso(date, '23:59');
  if (!start || !end) return { ok: false, error: 'Choose a day.' };
  const { data: shows } = await m.sb.from('leasing_showings').select('id, starts_at, ends_at, agent_id, agent:leasing_agents(name)').eq('status', 'booked')
    .gte('starts_at', start).lte('starts_at', end).order('starts_at');
  const busy: BusyTime[] = (shows ?? []).map((s: any) => ({ start: s.starts_at, end: s.ends_at, what: `Showing${s.agent?.name ? `, ${s.agent.name}` : ''}`,
    agent_id: s.agent_id ?? null, showing_id: s.id }));
  const cal = await calendarOf(m.sb);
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
  return { ok: true, busy, calendar };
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


