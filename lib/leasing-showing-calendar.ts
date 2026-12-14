/**
 * Leasing: the leasing Google Calendar kept exactly as the portal's showings are (owner, Dec 14 2026: "Make sure that
 * any changes in the portal to showings reflect on the Google Calendar EXACTLY in real time"). Server only.
 *
 * Every change to a showing, or to what its event says, writes the event in the same request, before the person is
 * answered: booked or moved (created or rewritten), cancelled (deleted), shown or a no-show (marked in its title), the
 * renter's name, phone or email, the agent's name or email. An event deleted from the calendar by hand is written
 * again. If Google can't be reached the showing keeps `calendar_error`, the person is told, and the calendar read
 * (lib/leasing-calendar-import.ts, every few minutes) tries again until it is written.
 *
 * Not a server action module: these take the caller's client, so the caller's own checks (refusalAll, the cron's
 * secret) have already run.
 */
import { portalUrl } from '@/lib/payroll-notify';
import { fmtPhone } from '@/lib/leasing-core';
import { calendarConfigured, createShowingEvent, deleteShowingEvent, eventGone, updateShowingEvent, type ShowingEvent } from '@/lib/leasing-calendar';
import type { Stop } from '@/lib/leasing-route-core';

export async function calendarOf(sb: any): Promise<string | null> {
  const { data } = await sb.from('leasing_settings').select('calendar, mailbox').eq('id', 1).maybeSingle();
  return (data?.calendar || data?.mailbox || null) as string | null;
}

/** The units of a showing with where their buildings are, in the order given. Units not seen are left out. */
export async function stopsOf(sb: any, ids: string[]): Promise<(Stop & { street: string | null })[]> {
  if (!ids.length) return [];
  const { data } = await sb.from('leasing_units').select('id, name, street, property_id, place_id, property:properties(name), place:leasing_places(lat, lng)').in('id', ids);
  const by = new Map(((data ?? []) as any[]).map((u) => [u.id, u]));
  return ids.map((id) => by.get(id)).filter(Boolean).map((u: any) => ({ id: u.id, name: u.name, street: u.street ?? null, property_id: u.property_id,
    property_name: u.property?.name ?? null, place_id: u.place_id ?? null, lat: u.place?.lat == null ? null : Number(u.place.lat), lng: u.place?.lng == null ? null : Number(u.place.lng) }));
}

type Row = { id: string; lead_id: string; agent_id: string | null; unit_id: string | null; unit_ids: string[] | null; starts_at: string; ends_at: string;
  status: string; note: string | null; google_event_id: string | null };
const ROW = 'id, lead_id, agent_id, unit_id, unit_ids, starts_at, ends_at, status, note, google_event_id';

/** What the calendar event says: who, where (every unit, in order), how to reach them, how it went, and the lead's page. */
export async function eventFor(sb: any, s: Omit<Row, 'id' | 'google_event_id' | 'status' | 'unit_id'> & { status?: string }): Promise<ShowingEvent> {
  const [{ data: lead }, { data: agent }, stops] = await Promise.all([
    sb.from('leasing_leads').select('name, phone, email, property:properties(name)').eq('id', s.lead_id).maybeSingle(),
    s.agent_id ? sb.from('leasing_agents').select('name, email').eq('id', s.agent_id).maybeSingle() : Promise.resolve({ data: null }),
    stopsOf(sb, s.unit_ids ?? []),
  ]);
  const label = (u: { name: string; property_name?: string | null }) => `${u.name}, ${u.property_name ?? ''}`.replace(/, $/, '');
  const where = stops.length ? stops.length > 1 ? `${label(stops[0])} and ${stops.length - 1} more` : label(stops[0]) : lead?.property?.name ?? 'the property';
  const how = s.status === 'showed' ? 'Shown: ' : s.status === 'no_show' ? 'No-show: ' : 'Showing: ';
  return {
    title: `${how}${lead?.name ?? 'a renter'}, ${where}`,
    description: [agent?.name && `Agent: ${agent.name}`, lead?.phone && `Phone: ${fmtPhone(lead.phone)}`, lead?.email && `Email: ${lead.email}`,
      stops.length > 1 && `Units, in order:\n${stops.map((u, i) => `${i + 1}. ${label(u)}${u.street ? ` (${u.street})` : ''}`).join('\n')}`,
      s.note && `Note: ${s.note}`, `In the portal: ${portalUrl()}/leasing/leads/${s.lead_id}`].filter(Boolean).join('\n'),
    location: stops[0]?.street ?? null, start: s.starts_at, end: s.ends_at, agentEmail: agent?.email ?? null,
  };
}

/**
 * Write one showing's event to match it now. Returns '' when the calendar matches, else a sentence for the person.
 * `notify`: Google emails the agent (booked, moved, a new agent, cancelled); otherwise the event is changed quietly.
 */
const GOOGLE = { configured: calendarConfigured, create: createShowingEvent, update: updateShowingEvent, remove: deleteShowingEvent };
export type CalendarApi = typeof GOOGLE;

export async function writeShowingEvent(sb: any, id: string, notify = true, g: CalendarApi = GOOGLE): Promise<string> {
  const { data: s } = await sb.from('leasing_showings').select(ROW).eq('id', id).maybeSingle() as { data: Row | null };
  if (!s) return '';
  const cal = await calendarOf(sb);
  const fail = async (msg: string, say: string) => {
    await sb.from('leasing_showings').update({ calendar_error: msg.slice(0, 300) }).eq('id', id);
    return say;
  };
  if (!cal || !g.configured()) {
    if (s.status === 'cancelled' && !s.google_event_id) return '';
    return fail('Google isn’t connected, so the leasing calendar wasn’t written.', ' It isn’t on the leasing calendar: Google isn’t connected yet.');
  }
  try {
    if (s.status === 'cancelled') {
      if (s.google_event_id) await g.remove(cal, s.google_event_id);
    } else {
      const ev = await eventFor(sb, { ...s, unit_ids: s.unit_ids?.length ? s.unit_ids : s.unit_id ? [s.unit_id] : [] });
      let eventId = s.google_event_id;
      if (eventId) {
        try { await g.update(cal, eventId, ev, notify); }
        // Deleted from the calendar for good: written again, so the calendar shows what the portal has.
        catch (e) { if (eventGone(e)) eventId = null; else throw e; }
      }
      if (!eventId) eventId = await g.create(cal, ev);
      if (eventId !== s.google_event_id) await sb.from('leasing_showings').update({ google_event_id: eventId }).eq('id', id);
    }
    await sb.from('leasing_showings').update({ calendar_error: null }).eq('id', id);
    return '';
  } catch (e: any) {
    return fail(String(e?.message ?? e), ' The leasing calendar couldn’t be written just now; it is tried again in a few minutes.');
  }
}

/**
 * The events of a lead's or an agent's showings from today on, rewritten after what they say changed (the renter's
 * name or phone, the agent's name or email). Past showings keep what they said. Quiet unless the agent changed.
 */
export async function rewriteShowingEvents(sb: any, by: { lead_id?: string; agent_id?: string }, notify = false, g: CalendarApi = GOOGLE): Promise<string> {
  const from = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  let q = sb.from('leasing_showings').select('id').in('status', ['booked', 'showed', 'no_show']).gte('starts_at', from);
  if (by.lead_id) q = q.eq('lead_id', by.lead_id);
  else if (by.agent_id) q = q.eq('agent_id', by.agent_id);
  else return '';
  const { data } = await q.limit(200);
  let note = '';
  for (const r of (data ?? []) as { id: string }[]) note ||= await writeShowingEvent(sb, r.id, notify, g);
  return note;
}

/**
 * Showings whose event couldn't be written (Google down, not connected yet), tried again: from the calendar read, so
 * the calendar catches up within minutes without anyone booking again.
 */
export async function retryShowingEvents(sb: any, g: CalendarApi = GOOGLE): Promise<{ tried: number; written: number }> {
  const from = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { data } = await sb.from('leasing_showings').select('id').not('calendar_error', 'is', null).gte('starts_at', from).order('starts_at').limit(50);
  let written = 0;
  for (const r of (data ?? []) as { id: string }[]) if (!(await writeShowingEvent(sb, r.id, true, g))) written++;
  return { tried: data?.length ?? 0, written };
}
