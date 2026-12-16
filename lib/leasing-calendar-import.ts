/**
 * Leasing: the showings the team puts on the leasing Google Calendar by hand come into the portal
 * (owner, Dec 7 2026: "There are currently a lot of scheduled events on the Leasing calendar can you
 * bring them in to the portal? Make sure you only bring in the ones that are relevant ... you will also
 * be able to see which agents we have based on who has scheduled showings and match them to their unit
 * and prospect"). Server only, with the service-role client: the cron route checks CRON_SECRET, the
 * "Read everything now" action its person's rights.
 *
 * Which events are showings, and what their titles say, is lib/leasing-calendar-core.ts. Each showing is
 * kept once (leasing_showings.google_event_id, unique), with:
 *  - its agent: the teammate invited; one the portal doesn't know yet is added to the agents, taking leads,
 *    with no hours and no properties (set them on Leasing setup);
 *  - its lead: the lead with the title's phone (the latest one before the showing), else a new lead from the
 *    calendar (source 'calendar') with the title's name and phone, at the unit's property;
 *  - its unit: the first unit named in the title that the portal can tell apart (unitFor); the others go in
 *    the showing's note.
 * A showing booked here moves its lead to Showing booked, like booking in the portal. A showing moved on the
 * calendar moves here; one deleted there is cancelled here. Showings booked in the portal are events too:
 * they are recognised by their id and only follow moves and deletions. Nothing is written to Google.
 *
 * Each agent's own calendar is read too (owner, Dec 8 2026: "The portal Calendar is missing a lot of
 * showings from the Google Calendar"): other staff book showings on their own calendars and invite the
 * agent, so they never reach the leasing calendar. A showing there is agentShowingOf's (a unit, or a phone
 * with a street or a lead's phone), the agent is the calendar's owner, and an event on both calendars comes
 * in once, by its id. Nothing that starts before November 2026 is brought in (CALENDAR_FLOOR).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { CALENDAR_SCOPE, gapi, googleConfigured, GoogleError } from '@/lib/google-workspace';
import { retryShowingEvents } from '@/lib/leasing-showing-calendar';
import { normPhone } from '@/lib/leasing-core';
import { advance } from '@/lib/leasing-sync-core';
import { agentName, agentOf, agentShowingOf, CALENDAR_FLOOR, showingOf, unitFor, type CalendarEvent, type UnitPick } from '@/lib/leasing-calendar-core';
import type { Stage } from '@/lib/leasing-core';
import type { Result as Done } from '@/lib/actions';

const CAL = 'https://www.googleapis.com/calendar/v3';
/** The first read looks this far back and ahead; later reads ask Google for what changed since the last. */
const BACK_DAYS = 120, AHEAD_DAYS = 180;
const OVERLAP_MS = 10 * 60_000;

/** The shared answer (lib/actions.ts) with what was read; `setup` when it isn't set up yet. */
export type CalendarResult = (Done & { ok: true; counts: Record<string, number> }) | (Done & { ok: false; setup?: boolean });

async function events(calendar: string, q: Record<string, string>): Promise<CalendarEvent[]> {
  const out: CalendarEvent[] = [];
  let page: string | undefined;
  for (let i = 0; i < 20; i++) {
    const u = new URL(`${CAL}/calendars/${encodeURIComponent(calendar)}/events`);
    for (const [k, v] of Object.entries({ singleEvents: 'true', showDeleted: 'true', maxResults: '250', ...q })) u.searchParams.set(k, v);
    if (page) u.searchParams.set('pageToken', page);
    const r = await gapi<{ items?: CalendarEvent[]; nextPageToken?: string }>(calendar, CALENDAR_SCOPE, u.toString());
    out.push(...(r.items ?? []));
    page = r.nextPageToken;
    if (!page) break;
  }
  return out;
}

type LeadRow = { id: string; name: string | null; phone: string | null; stage: Stage; property_id: string | null; agent_id: string | null;
  received_at: string; first_contact_at: string | null; last_activity_at: string };

export async function readCalendar(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date }): Promise<CalendarResult> {
  const now = o.now ?? new Date();
  const { data: s } = await db.from('leasing_settings').select('calendar, mailbox').eq('id', 1).maybeSingle();
  const calendar = String(s?.calendar || s?.mailbox || '').trim().toLowerCase();
  if (!calendar) return { ok: false, error: 'No leasing calendar is set. Add the inbox address in Leasing setup.', setup: true };
  if (!googleConfigured()) return { ok: false, error: 'Google Workspace is not connected yet: GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel.', setup: true };

  // One read at a time: two at once (the schedule and "Read everything now", Dec 7 2026) each made a lead
  // for the same new phone. A read still running from the last four minutes is left to finish.
  const { data: busy } = await db.from('leasing_job_runs').select('id').eq('job', 'calendar').eq('status', 'running')
    .gte('started_at', new Date(+now - 4 * 60_000).toISOString()).limit(1);
  if (busy?.length) return { ok: true, counts: { events: 0, showings: 0, leads: 0, agents: 0, moved: 0, cancelled: 0, units: 0, waiting: 1 } };
  const { data: run } = await db.from('leasing_job_runs').insert({ job: 'calendar', trigger: o.trigger, status: 'running' }).select('id').single();
  const counts: Record<string, number> = { events: 0, showings: 0, leads: 0, agents: 0, moved: 0, cancelled: 0, units: 0 };
  const finish = async (status: 'done' | 'failed', error: string | null) => {
    if (run) await db.from('leasing_job_runs').update({ status, counts, error, finished_at: new Date().toISOString() }).eq('id', run.id);
  };
  try {
    // Showings the portal couldn't write to the calendar when they changed (Google down for a moment): written first,
    // so the events read next already show them and the portal's change isn't taken back.
    counts.rewritten = (await retryShowingEvents(db)).written;
    const { data: last } = await db.from('leasing_job_runs').select('started_at, counts').eq('job', 'calendar').eq('status', 'done')
      .order('started_at', { ascending: false }).limit(1);
    const q: Record<string, string> = last?.[0]
      ? { updatedMin: new Date(Date.parse(last[0].started_at) - OVERLAP_MS).toISOString(), timeMin: new Date(+now - 400 * 86_400_000).toISOString() }
      : { timeMin: new Date(+now - BACK_DAYS * 86_400_000).toISOString(), timeMax: new Date(+now + AHEAD_DAYS * 86_400_000).toISOString() };
    const own = await events(calendar, q);
    // Removed agents are known too, so they aren't added again; their showings come in with no agent.
    const { data: agentRows } = await db.from('leasing_agents').select('id, email, removed_at, active, created_at');
    const agents = new Map((agentRows ?? []).filter((a: any) => a.email).map((a: any) => [String(a.email).toLowerCase(), a.removed_at ? '' : a.id as string]));
    // Each active agent's own calendar, on the team's domain: from the last read, or all of it for an agent added since.
    const domain = calendar.split('@')[1];
    const list: { ev: CalendarEvent; from: string }[] = own.map((ev) => ({ ev, from: calendar }));
    const seen = new Set(own.map((e) => e.id));
    counts.agentCalendars = 0; counts.unreadCalendars = 0;
    for (const a of (agentRows ?? []) as any[]) {
      const email = String(a.email ?? '').toLowerCase();
      if (!email || a.removed_at || a.active === false || !email.endsWith(`@${domain}`) || email === calendar) continue;
      // The first read that reads agents' calendars at all reads each from November on.
      const fresh = !last?.[0] || (last[0] as any).counts?.agentCalendars === undefined || (a.created_at && a.created_at > last[0].started_at);
      const aq = fresh ? { timeMin: CALENDAR_FLOOR, timeMax: new Date(+now + AHEAD_DAYS * 86_400_000).toISOString() } : q;
      try {
        for (const ev of await events(email, aq)) if (!seen.has(ev.id)) { seen.add(ev.id); list.push({ ev, from: email }); }
        counts.agentCalendars++;
      } catch {
        // One agent's calendar that can't be read (not in Google Workspace, say) doesn't stop the others.
        counts.unreadCalendars++;
      }
    }
    counts.events = list.length;
    if (!list.length) { await finish('done', null); return { ok: true, counts }; }

    const had: any[] = [];
    const ids = list.map((x) => x.ev.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await db.from('leasing_showings').select('id, starts_at, ends_at, status, google_event_id, updated_at, calendar_error').in('google_event_id', ids.slice(i, i + 200));
      had.push(...(data ?? []));
    }
    const byEvent = new Map(had.map((x: any) => [x.google_event_id as string, x]));
    const units: UnitPick[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from('leasing_units').select('id, name, property_id, status').is('gone_at', null).range(from, from + 999);
      units.push(...((data ?? []) as UnitPick[]));
      if (!data || data.length < 1000) break;
    }
    const leads: LeadRow[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from('leasing_leads').select('id, name, phone, stage, property_id, agent_id, received_at, first_contact_at, last_activity_at')
        .not('phone', 'is', null).order('received_at').range(from, from + 999);
      leads.push(...((data ?? []) as LeadRow[]));
      if (!data || data.length < 1000) break;
    }

    const leadPhones = new Set(leads.map((l) => l.phone!).filter(Boolean));
    for (const { ev, from } of list) {
      const was = byEvent.get(ev.id);
      const mine = from === calendar;
      const sh = mine ? showingOf(ev, calendar) : agentShowingOf(ev, from, calendar, leadPhones);
      if (was) {
        // Known already (booked here, or read before): it only follows the calendar's moves and deletions.
        // On an agent's calendar, a deletion counts only for an event the leasing calendar didn't make: that one's own read follows it.
        const organizer = String(ev.organizer?.email ?? '').toLowerCase();
        if (ev.status === 'cancelled' && !mine && organizer === calendar) continue;
        // The portal changed it after this copy of the event (or hasn't written its change yet): the portal's is the
        // one that stands, and the calendar is brought to it (owner, Dec 14 2026: the calendar follows the portal).
        if (was.calendar_error || (ev.updated && was.updated_at && Date.parse(ev.updated) <= Date.parse(was.updated_at))) continue;
        if (ev.status === 'cancelled') {
          if (was.status === 'booked') { await db.from('leasing_showings').update({ status: 'cancelled', updated_by: null, updated_at: now.toISOString() }).eq('id', was.id); counts.cancelled++; }
        } else if (ev.start?.dateTime && ev.end?.dateTime) {
          const st = new Date(ev.start.dateTime).toISOString(), en = new Date(ev.end.dateTime).toISOString();
          if (st !== new Date(was.starts_at).toISOString() || en !== new Date(was.ends_at).toISOString()) {
            await db.from('leasing_showings').update({ starts_at: st, ends_at: en, updated_by: null, updated_at: now.toISOString() }).eq('id', was.id);
            counts.moved++;
          }
        }
        continue;
      }
      if (!sh || sh.cancelled) continue;
      if (sh.start < CALENDAR_FLOOR) continue;

      // The agent: the teammate invited, added when the portal doesn't know them yet; on an agent's own calendar, that agent.
      let agentId: string | null = mine ? null : agents.get(from) || null;
      const a = mine ? agentOf(ev, calendar) : null;
      if (a) {
        const known = agents.get(a.email);
        agentId = known || null;
        if (known === undefined) {
          const { data: made } = await db.from('leasing_agents').insert({ name: agentName(a), email: a.email, active: true }).select('id').single();
          if (made) { agentId = made.id; agents.set(a.email, made.id); counts.agents++; }
        }
      }

      // The lead: by the title's phone (the latest that came in before the showing), else a new one.
      const phone = normPhone(sh.title.phone);
      // A lead that moved in is done (owner, Dec 8 2026): a showing from before its move-in is left out; a later
      // one is a new search (a tenant moving within the portfolio) and gets a lead of its own below.
      const done = phone ? leads.find((l) => l.phone === phone && l.stage === 'moved' && sh.start <= l.last_activity_at) : null;
      if (done) continue;
      const open = leads.filter((l) => l.stage !== 'moved');
      let lead = phone ? [...open].reverse().find((l) => l.phone === phone && l.received_at <= sh.end) ?? open.find((l) => l.phone === phone) ?? null : null;
      const firstUnit = (pid: string | null) => {
        for (const code of sh.title.units) { const u = unitFor(code, units, pid); if (u) return u; }
        return null;
      };
      // A lead another read made for this phone since this one started is found, not made again.
      if (!lead && phone) {
        const { data: fresh } = await db.from('leasing_leads').select('id, name, phone, stage, property_id, agent_id, received_at, first_contact_at, last_activity_at')
          .eq('phone', phone).neq('stage', 'moved').order('received_at', { ascending: false }).limit(1);
        if (fresh?.[0]) { lead = fresh[0] as LeadRow; leads.push(lead); }
      }
      let unit = firstUnit(lead?.property_id ?? null);
      if (!lead) {
        const came = ev.created && ev.created < sh.start ? new Date(ev.created).toISOString() : sh.start;
        const { data: made, error } = await db.from('leasing_leads').insert({
          lead_key: `calendar:${ev.id}`, source: 'calendar', name: sh.title.name, phone, property_id: unit?.property_id ?? null, agent_id: agentId,
          stage: 'booked', received_at: came, first_contact_at: came, last_activity_at: sh.start, created_by: null, updated_by: null,
          message: ev.summary?.slice(0, 500) ?? null,
        }).select('id, name, phone, stage, property_id, agent_id, received_at, first_contact_at, last_activity_at').single();
        if (error || !made) continue;   // made by an overlapping read
        lead = made as LeadRow;
        leads.push(lead);
        counts.leads++;
        await db.from('leasing_events').insert({ lead_id: lead.id, at: came, kind: 'note', source: 'calendar', ext_id: `cal:${ev.id}:lead`,
          body: mine ? 'Came in through a showing on the leasing calendar.' : 'Came in through a showing on the agent’s own calendar.', detail: { title: mine ? 'From the leasing calendar' : 'From the agent’s calendar' } });
        unit = firstUnit(lead.property_id);
      }

      const others = sh.title.units.filter((c) => c !== unit?.name.toUpperCase());
      const note = [others.length ? `Also asked to see ${others.join(', ')}.` : '', mine ? 'From the leasing calendar.' : 'From the agent’s own calendar.'].filter(Boolean).join(' ');
      const { data: show, error } = await db.from('leasing_showings').insert({
        lead_id: lead.id, agent_id: agentId, unit_id: unit?.id ?? null, unit_ids: unit ? [unit.id] : [], starts_at: sh.start, ends_at: sh.end, status: 'booked', note,
        google_event_id: ev.id, created_by: null, updated_by: null,
      }).select('id').single();
      if (error || !show) continue;
      counts.showings++;
      if (unit) counts.units++;
      const at = ev.created && ev.created < sh.start ? new Date(ev.created).toISOString() : sh.start;
      await db.from('leasing_events').insert({ lead_id: lead.id, at, kind: 'showing', source: 'calendar', ext_id: `cal:${ev.id}`,
        detail: { title: `Showing booked on ${mine ? 'the' : 'the agent’s'} calendar for ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(sh.start))}`, showing_id: show.id } });

      // The lead moves to Showing booked, as when booked in the portal, and takes the agent if it has none.
      const patch: Record<string, unknown> = {};
      const next = lead.stage === 'lost' ? null : advance(lead.stage, 'booked');
      if (next) {
        patch.stage = next;
        if (!lead.first_contact_at) patch.first_contact_at = at;
        await db.from('leasing_events').insert({ lead_id: lead.id, at, kind: 'stage', source: 'calendar', ext_id: `cal:${ev.id}:stage`, detail: { from: lead.stage, to: next } });
      }
      if (!lead.agent_id && agentId) patch.agent_id = agentId;
      if (!lead.property_id && unit?.property_id) patch.property_id = unit.property_id;
      if (sh.start > lead.last_activity_at && sh.start <= now.toISOString()) patch.last_activity_at = sh.start;
      if (Object.keys(patch).length) { await db.from('leasing_leads').update(patch).eq('id', lead.id); Object.assign(lead, patch); }
    }
    await finish('done', null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = e instanceof GoogleError ? e.message : `The calendar read stopped: ${String(e?.message ?? e).slice(0, 300)}`;
    await finish('failed', msg);
    return { ok: false, error: msg, setup: e instanceof GoogleError && e.kind === 'setup' };
  }
}
