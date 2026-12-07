/**
 * Leasing: showings on the leasing Google Calendar (owner, Dec 7 2026). Server only.
 *
 * The leasing agents' own calendars are synced into the leasing calendar, so its free/busy shows when
 * an agent is taken. A showing booked in the portal is an event on the leasing calendar, acting as the
 * leasing mailbox through the Workspace service account (calendar scope, domain-wide delegation),
 * with the agent invited, so it is shared with them and lands on their own calendar. Changing or
 * cancelling the showing changes or deletes the event, and the agent is told by Google.
 */
import { CALENDAR_SCOPE, gapi, googleConfigured } from '@/lib/google-workspace';

const CAL = 'https://www.googleapis.com/calendar/v3';
export const calendarConfigured = googleConfigured;

export type ShowingEvent = {
  title: string; description: string; location: string | null; start: string; end: string; agentEmail: string | null;
};

const body = (e: ShowingEvent) => ({
  summary: e.title, description: e.description, ...(e.location ? { location: e.location } : {}),
  start: { dateTime: e.start, timeZone: 'America/New_York' }, end: { dateTime: e.end, timeZone: 'America/New_York' },
  attendees: e.agentEmail ? [{ email: e.agentEmail }] : [],
  // Shown as busy on the leasing calendar, and the agent gets the usual reminder.
  transparency: 'opaque', reminders: { useDefault: true },
});

/** A new event on the calendar; the agent is invited (and emailed by Google). Returns its id. */
export async function createShowingEvent(calendar: string, e: ShowingEvent): Promise<string> {
  const r = await gapi<any>(calendar, CALENDAR_SCOPE, `${CAL}/calendars/${encodeURIComponent(calendar)}/events?sendUpdates=all`, { method: 'POST', body: body(e) });
  return String(r.id);
}

export async function updateShowingEvent(calendar: string, id: string, e: ShowingEvent): Promise<void> {
  await gapi(calendar, CALENDAR_SCOPE, `${CAL}/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}?sendUpdates=all`, { method: 'PATCH', body: body(e) });
}

/** The event taken off the calendar; one already gone is no error. */
export async function deleteShowingEvent(calendar: string, id: string): Promise<void> {
  try {
    await gapi(calendar, CALENDAR_SCOPE, `${CAL}/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}?sendUpdates=all`, { method: 'DELETE' });
  } catch (e: any) {
    if (!/not found|deleted|HTTP 410|HTTP 404/i.test(String(e?.message))) throw e;
  }
}

/** When the leasing calendar (with the agents' calendars in it) is busy between two times. Only times, never what. */
export async function busyTimes(calendar: string, from: string, to: string): Promise<{ start: string; end: string }[]> {
  const r = await gapi<any>(calendar, CALENDAR_SCOPE, `${CAL}/freeBusy`, {
    method: 'POST', body: { timeMin: from, timeMax: to, timeZone: 'America/New_York', items: [{ id: calendar }] },
  });
  const busy = r?.calendars?.[calendar]?.busy ?? [];
  return busy.map((b: any) => ({ start: String(b.start), end: String(b.end) }));
}
