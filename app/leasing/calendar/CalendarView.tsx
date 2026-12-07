'use client';

import Link from 'next/link';
import type { Showing } from '@/lib/leasing-data';
import { SHOWING_LABEL, SHOWING_TONE, showingWhen } from '@/components/leasing/Showings';
import {
  Badge, Card, CardBody, CardHead, DayGrid, DayStack, Empty, Figures, LinkButton, Page, PageHead, QueueRow, fmtDate, fmtTime, plural, type DayGridRow,
} from '@/components/ui';

/** The New York day a showing starts on. */
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayHead = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/*
 * The showings calendar, on the list template: the week's showings in a grid of agents by day, each
 * opening its lead (where a showing is booked, moved and marked), the week's counts, and the showings
 * that went past still marked booked.
 */
export default function CalendarView({ week, today, prev, next, thisWeek, days, showings, waiting, agents }: {
  week: string; today: string; prev: string; next: string; thisWeek: string; days: string[];
  showings: Showing[]; waiting: Showing[]; agents: { id: string; name: string; active: boolean }[];
}) {
  const count = (st: Showing['status']) => showings.filter((s) => s.status === st).length;
  // Every active agent has a row, so an empty day shows as free; an agent no longer active only with a showing.
  const used = new Set(showings.map((s) => s.agent_id ?? ''));
  const people = agents.filter((a) => a.active || used.has(a.id));
  const rows: DayGridRow[] = [...people.map((a) => ({ key: a.id, label: a.name })), ...(used.has('') ? [{ key: '', label: 'No agent yet' }] : [])]
    .map((r) => ({
      key: r.key || 'none', label: r.label,
      cell: (d: string) => {
        const mine = showings.filter((s) => (s.agent_id ?? '') === r.key && dayOf(s.starts_at) === d);
        return mine.length ? <DayStack>{mine.map((s) => (
          <Link key={s.id} href={`/leasing/leads/${s.lead_id}`} className="n-link" title={[s.unit_name, s.property_name, SHOWING_LABEL[s.status]].filter(Boolean).join(' · ')}>
            <span className="n-strong">{fmtTime(s.starts_at)}</span> {s.lead_name ?? 'A renter'}
            {s.status !== 'booked' && <> <Badge tone={SHOWING_TONE[s.status]}>{SHOWING_LABEL[s.status]}</Badge></>}
          </Link>))}</DayStack> : null;
      },
      tone: (d: string) => (showings.some((s) => (s.agent_id ?? '') === r.key && dayOf(s.starts_at) === d && s.status === 'no_show') ? 'warn' : undefined),
    }));
  const range = `${fmtDate(days[0])} to ${fmtDate(days[6])}`;
  return (
    <Page template="list">
      <PageHead title="Showings calendar" lede={`The week of ${range}, New York time. Open a showing to see its lead, where it is moved or marked.`}
        short={range}
        actions={<>
          <LinkButton href={`/leasing/calendar?week=${prev}`} size="sm">Previous week</LinkButton>
          {week !== thisWeek && <LinkButton href="/leasing/calendar" size="sm">This week</LinkButton>}
          <LinkButton href={`/leasing/calendar?week=${next}`} size="sm">Next week</LinkButton>
        </>} />
      <Figures label={range} items={[
        { label: 'Showings', value: String(showings.length - count('cancelled')), sub: count('cancelled') ? `and ${count('cancelled')} cancelled` : 'none cancelled' },
        { label: 'Still booked', value: String(count('booked')) },
        { label: 'Came', value: String(count('showed')) },
        { label: 'Didn’t come', value: String(count('no_show')), tone: count('no_show') ? 'warn' : undefined },
      ]} />
      {waiting.length > 0 && <Card aria-label="Waiting for a result">
        <CardHead title="Did they come?" sub={`${plural(waiting.length, 'showing')} in the last 60 days went past still marked booked. Open each to mark whether the renter came.`} />
        <CardBody>
          {waiting.slice(0, 30).map((s) => (
            <QueueRow key={s.id} state="attention" title={s.lead_name ?? 'A renter'} line="Mark whether they came."
              where={[showingWhen(s), s.unit_name ? `${s.unit_name}, ${s.property_name ?? ''}`.replace(/, $/, '') : s.property_name, s.agent_name ? `with ${s.agent_name}` : 'no agent']}
              href={`/leasing/leads/${s.lead_id}`} go="Open the lead" />))}
          {waiting.length > 30 && <p className="n-sub">And {waiting.length - 30} more.</p>}
        </CardBody>
      </Card>}
      <Card clip aria-label="The week">
        <CardHead title="By agent and day" sub={showings.length ? undefined : 'No showing this week.'} />
        {rows.length ? <DayGrid caption={`Showings, ${range}`} rows={rows}
          days={days.map((d) => ({ key: d, label: dayHead(d), today: d === today }))} />
          : <CardBody><Empty title="No agents yet">Add the leasing agents on Leasing setup; their showings show here.</Empty></CardBody>}
      </Card>
    </Page>
  );
}
