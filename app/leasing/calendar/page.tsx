import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { loadAgents, loadShowingsBetween, type Showing } from '@/lib/leasing-data';
import { nyToIso } from '@/lib/leasing-sync-core';
import { todayNY } from '@/lib/dates';
import CalendarView from './CalendarView';

export const dynamic = 'force-dynamic';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Monday of a day's week, New York days. */
const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));

/**
 * The showings calendar: one week of showings by agent and day (Monday to Sunday, New York time), and
 * the showings that went past still marked booked, waiting for someone to say whether the renter came.
 */
export default async function LeasingCalendar({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.calendar', 'view')) notFound();
  const { week } = await searchParams;
  const today = todayNY();
  const start = monday(/^\d{4}-\d{2}-\d{2}$/.test(week ?? '') && !Number.isNaN(Date.parse(week!)) ? week! : today);
  const now = new Date().toISOString();
  const [showings, agents, waiting] = await Promise.all([
    loadShowingsBetween(sb, nyToIso(start, '00:00')!, nyToIso(addDays(start, 7), '00:00')!),
    loadAgents(sb),
    loadShowingsBetween(sb, nyToIso(addDays(today, -60), '00:00')!, now).then((s: Showing[]) => s.filter((x) => x.status === 'booked')),
  ]);
  return (
    <CalendarView week={start} today={today} prev={addDays(start, -7)} next={addDays(start, 7)} thisWeek={monday(today)}
      days={Array.from({ length: 7 }, (_, i) => addDays(start, i))} showings={showings} waiting={waiting}
      agents={agents.map((a) => ({ id: a.id, name: a.name, active: a.active }))} />
  );
}
