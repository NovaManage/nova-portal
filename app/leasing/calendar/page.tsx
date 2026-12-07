import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { loadAgents, loadLeasingSettings, loadShowingsBetween, type Showing } from '@/lib/leasing-data';
import { nyToIso } from '@/lib/leasing-sync-core';
import { calendarEvents, calendarConfigured } from '@/lib/leasing-calendar';
import { otherEventOf, type OtherEvent } from '@/lib/leasing-calendar-core';
import { todayNY } from '@/lib/dates';
import CalendarView from './CalendarView';

export const dynamic = 'force-dynamic';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Monday of a day's week, New York days. */
const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const isDay = (d?: string) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d!));

/**
 * The showings calendar: a week of showings by agent and day, or one agent's month (owner, Dec 7 2026:
 * "choose an agent and have a month view calendar for that agent ... And an option to see only available
 * slots"), New York time; the free times are the agent's hours less their showings and the leasing
 * calendar's other events. Below, the showings gone past still marked booked. The calendar's other events
 * (meetings, days off) are read live from Google and shown with their titles (owner, Dec 7 2026).
 */
export default async function LeasingCalendar({ searchParams }: { searchParams: Promise<{ week?: string; month?: string; view?: string; agent?: string; free?: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.calendar', 'view')) notFound();
  const q = await searchParams;
  const today = todayNY();
  const view: 'week' | 'month' = q.view === 'month' ? 'month' : 'week';
  const agents = (await loadAgents(sb)).filter((a) => a.active);
  const agent = agents.find((a) => a.id === q.agent)?.id ?? null;

  // The days shown: a week from its Monday, or a month's weeks from the Monday on or before its 1st.
  const month = /^\d{4}-\d{2}$/.test(q.month ?? '') ? q.month! : today.slice(0, 7);
  const first = view === 'month' ? monday(`${month}-01`) : monday(isDay(q.week) ? q.week! : today);
  const lastOfMonth = addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1);
  const daysTo = (d: string) => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${first}T12:00:00Z`)) / 86_400_000);
  const span = view === 'month' ? Math.ceil((daysTo(lastOfMonth) + 1) / 7) * 7 : 7;
  const from = nyToIso(first, '00:00')!, to = nyToIso(addDays(first, span), '00:00')!;
  const now = new Date().toISOString();

  const [showings, waiting, settings] = await Promise.all([
    loadShowingsBetween(sb, from, to),
    loadShowingsBetween(sb, nyToIso(addDays(today, -60), '00:00')!, now).then((s: Showing[]) => s.filter((x) => x.status === 'booked')),
    loadLeasingSettings(sb),
  ]);
  // The leasing calendar's other events in the days shown, each for the agents it names (none: everyone).
  let others: OtherEvent[] = [];
  let calendar = false;
  let calendarError: string | null = null;
  const cal = (settings.calendar ?? settings.mailbox ?? '').toLowerCase();
  if (cal && calendarConfigured()) {
    try {
      const known = new Set(showings.map((s) => s.google_event_id).filter(Boolean) as string[]);
      const team = agents.map((a) => ({ id: a.id, name: a.name, email: a.email }));
      others = (await calendarEvents(cal, from, to)).map((e) => otherEventOf(e, cal, team, known)).filter((e): e is OtherEvent => !!e);
      calendar = true;
    } catch (e: any) { calendarError = String(e?.message ?? e).slice(0, 300); }
  }
  const prevMonth = addDays(`${month}-01`, -1).slice(0, 7), nextMonth = addDays(`${month}-28`, 7).slice(0, 7);
  return (
    <CalendarView view={view} today={today} agentId={agent} free={q.free === '1'} month={month}
      nav={view === 'month'
        ? { prev: `month=${prevMonth}`, next: `month=${nextMonth}`, now: month !== today.slice(0, 7) ? '' : null }
        : { prev: `week=${addDays(first, -7)}`, next: `week=${addDays(first, 7)}`, now: first !== monday(today) ? '' : null }}
      days={Array.from({ length: span }, (_, i) => addDays(first, i))} showings={showings} waiting={waiting}
      others={others} calendar={calendar} calendarError={calendarError} minutes={settings.showing_minutes}
      agents={agents.map((a) => ({ id: a.id, name: a.name, hours: a.hours }))} />
  );
}
