'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Showing } from '@/lib/leasing-data';
import type { OtherEvent } from '@/lib/leasing-calendar-core';
import { SHOWING_LABEL, SHOWING_TONE, showingWhen } from '@/components/leasing/Showings';
import { freeRanges, freeSlots, hoursLabel, hoursSummary, weekdayOf, type Hours, type Slot } from '@/lib/leasing-contacts-core';
import {
  Alert, Badge, Card, CardBody, CardHead, DayGrid, DayStack, Empty, Figures, LinkButton, Page, PageHead, QueueRow, Seg, Toolbar,
  fmtDate, fmtTime, plural, type DayGridRow,
} from '@/components/ui';

/** The New York day a showing starts on. */
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayHead = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthWords = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const WEEK_COLS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

type Agent = { id: string; name: string; hours: Hours };

/*
 * The showings calendar, on the list template (owner, Dec 7 2026: "Give the user the option to choose an
 * agent and have a month view calendar for that agent so they can see better that agent's calendar at
 * once. And an option to see only available slots"). The week shows every agent (or one) by day; the month
 * shows one agent's weeks. "Only free times" swaps the showings for the agent's free times: their hours
 * on Leasing setup, less their showings and the leasing calendar's busy times. Each showing opens its lead.
 */
export default function CalendarView({ view, today, agentId, free, month, nav, days, showings, waiting, others, calendar, calendarError, minutes, agents }: {
  view: 'week' | 'month'; today: string; agentId: string | null; free: boolean; month: string;
  nav: { prev: string; next: string; now: string | null }; days: string[]; showings: Showing[]; waiting: Showing[];
  others: OtherEvent[]; calendar: boolean; calendarError: string | null; minutes: number; agents: Agent[];
}) {
  const router = useRouter();
  const agent = agents.find((a) => a.id === agentId) ?? null;
  // The address with one setting changed, the rest kept.
  const href = (x: Partial<{ view: string; agent: string | null; free: boolean; at: string }>) => {
    const p = new URLSearchParams();
    const v = x.view ?? view;
    if (v === 'month') p.set('view', 'month');
    const a = x.agent === undefined ? agentId : x.agent;
    if (a) p.set('agent', a);
    if (x.free ?? free) p.set('free', '1');
    if (x.at !== undefined) { if (x.at) { const [k, val] = x.at.split('='); p.set(k, val); } }
    else if (v === view) { if (view === 'month') p.set('month', month); else p.set('week', days[0]); }
    const s = p.toString();
    return `/leasing/calendar${s ? `?${s}` : ''}`;
  };

  const shown = showings.filter((s) => s.status !== 'cancelled');
  const mine = (a: string | null, d: string) => shown.filter((s) => (s.agent_id ?? '') === (a ?? '') && dayOf(s.starts_at) === d);
  /** The calendar's other events for an agent (theirs, and the ones for everyone) on a day; with no agent, all of them. */
  const eventsOn = (a: Agent | null, d: string) => others.filter((e) => (!a || !e.agentIds.length || e.agentIds.includes(a.id))
    && dayOf(e.start) <= d && (e.allDay ? dayOf(new Date(Date.parse(e.end) - 1).toISOString()) : dayOf(e.end)) >= d)
    .sort((x, y) => Number(y.allDay) - Number(x.allDay) || x.start.localeCompare(y.start));
  const busyOf = (a: Agent): Slot[] => others.filter((e) => !e.agentIds.length || e.agentIds.includes(a.id)).map((e) => ({ start: e.start, end: e.end }));
  /** An agent's free times on a day, as ranges: their hours less their showings and their calendar events. */
  const freeOn = (a: Agent, d: string) => freeRanges(freeSlots(a.hours, d,
    [...busyOf(a), ...shown.filter((s) => s.agent_id === a.id && s.status === 'booked').map((s) => ({ start: s.starts_at, end: s.ends_at }))],
    { minutes, step: 15, now: new Date() }));
  /** One of the calendar's other events, in a day's cell. */
  const first = (n: string) => n.split(' ')[0];
  const nameOf = new Map(agents.map((a) => [a.id, first(a.name)]));
  const eventLine = (e: OtherEvent, withAgent: boolean) => (
    <span key={e.id} className="n-sub" title={`On the leasing calendar${e.agentIds.length ? `, for ${e.agentIds.map((i) => nameOf.get(i) ?? 'an agent').join(', ')}` : ''}`}>
      {e.allDay ? 'All day' : fmtTime(e.start)} {e.title}{withAgent && e.agentIds.length ? `\u00a0· ${e.agentIds.map((i) => nameOf.get(i)).filter(Boolean).join(', ')}` : ''}
    </span>);
  const range = view === 'month' ? monthWords(month) : `${fmtDate(days[0])} to ${fmtDate(days[6])}`;
  // With one agent chosen, the showings waiting for a result are theirs.
  const late = agent ? waiting.filter((s) => s.agent_id === agent.id) : waiting;
  /** A list in two columns, the first the longer. */
  const halves = <T,>(l: T[]) => [l.slice(0, Math.ceil(l.length / 2)), l.slice(Math.ceil(l.length / 2))].filter((c) => c.length);
  const count = (st: Showing['status']) => showings.filter((s) => s.status === st && (!agent || s.agent_id === agent.id)).length;

  /** One day's cell: the agent's showings (each opening its lead), or with "only free times" their free times. */
  const cell = (a: Agent | null, d: string, withDate = false) => {
    const list = mine(a?.id ?? null, d);
    const freeList = a && d >= today ? freeOn(a, d) : [];
    const off = a && !a.hours[weekdayOf(d)];
    return (
      <DayStack>
        {withDate && <span className={d.slice(0, 7) === month ? 'n-strong' : 'n-sub'}>{Number(d.slice(8))}{d === today ? ' · today' : ''}</span>}
        {free ? (
          !a ? null : d < today ? <span className="n-sub">Past</span>
            : !Object.keys(a.hours).length ? <span className="n-sub">Hours not set</span>
            : off ? <span className="n-sub">Off</span>
            : freeList.length ? freeList.map((r) => <span key={r.start}>{fmtTime(r.start)} to {fmtTime(r.end)}</span>)
            : <span className="n-sub">Fully booked</span>
        ) : <>
          {list.map((s) => (
            <Link key={s.id} href={`/leasing/leads/${s.lead_id}`} className="n-link" title={[s.unit_name, s.property_name, SHOWING_LABEL[s.status]].filter(Boolean).join(' · ')}>
              <span className="n-strong">{fmtTime(s.starts_at)}</span> {s.lead_name ?? 'A renter'}
              {s.status !== 'booked' && <> <Badge tone={SHOWING_TONE[s.status]}>{SHOWING_LABEL[s.status]}</Badge></>}
            </Link>))}
          {a && eventsOn(a, d).filter((e) => e.agentIds.length || withDate || agentId).map((e) => eventLine(e, false))}
          {a && withDate && !list.length && d >= today && (off ? <span className="n-sub">Off</span>
            : freeList.length === 1 ? <span className="n-sub">Free {fmtTime(freeList[0].start)} to {fmtTime(freeList[0].end)}</span>
            : freeList.length ? <span className="n-sub">Free at {freeList.length} times</span> : null)}
        </>}
      </DayStack>
    );
  };

  /** A day of the month for every agent: each showing with its agent, or with "only free times" each agent's free times. */
  const everyone = (d: string) => {
    const list = shown.filter((s) => dayOf(s.starts_at) === d).sort((x, y) => x.starts_at.localeCompare(y.starts_at));
    return (
      <DayStack>
        <span className={d.slice(0, 7) === month ? 'n-strong' : 'n-sub'}>{Number(d.slice(8))}{d === today ? ' · today' : ''}</span>
        {free ? (d < today ? <span className="n-sub">Past</span>
          : agents.filter((a) => a.hours[weekdayOf(d)]).map((a) => {
            const r = freeOn(a, d);
            return <span key={a.id}>{first(a.name)}: {r.length ? r.map((x) => `${fmtTime(x.start)}–${fmtTime(x.end)}`).join(', ') : 'booked'}</span>;
          }))
          : list.map((s) => (
            <Link key={s.id} href={`/leasing/leads/${s.lead_id}`} className="n-link" title={[s.unit_name, s.property_name, s.agent_name, SHOWING_LABEL[s.status]].filter(Boolean).join(' · ')}>
              <span className="n-strong">{fmtTime(s.starts_at)}</span> {s.lead_name ?? 'A renter'}{s.agent_name ? <span className="n-sub">{'\u00a0· '}{first(s.agent_name)}</span> : null}
              {s.status !== 'booked' && <> <Badge tone={SHOWING_TONE[s.status]}>{SHOWING_LABEL[s.status]}</Badge></>}
            </Link>))}
        {!free && eventsOn(null, d).map((e) => eventLine(e, true))}
      </DayStack>
    );
  };

  let grid: { days: { key: string; label: string; today?: boolean }[]; rows: DayGridRow[] };
  if (view === 'month') {
    const weeks = Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
    grid = {
      days: WEEK_COLS.map((c, i) => ({ key: String(i), label: c })),
      rows: weeks.map((wk) => ({
        key: wk[0], label: `Week of ${new Date(`${wk[0]}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`,
        cell: (i: string) => (agent ? cell(agent, wk[Number(i)], true) : everyone(wk[Number(i)])),
        tone: (i: string) => (wk[Number(i)] === today ? 'in' : shown.some((s) => (!agent || s.agent_id === agent.id) && dayOf(s.starts_at) === wk[Number(i)] && s.status === 'no_show') ? 'warn' : undefined),
      })),
    };
  } else {
    const used = new Set(shown.map((s) => s.agent_id ?? ''));
    const people = agent ? [agent] : agents;
    grid = {
      days: days.map((d) => ({ key: d, label: dayHead(d), today: d === today })),
      rows: [...people.map((a) => ({ key: a.id, label: a.name, a })), ...(!agent && !free && used.has('') ? [{ key: '', label: 'No agent yet', a: null }] : [])]
        .map((r) => ({
          key: r.key || 'none', label: r.label, title: r.a ? hoursSummary(r.a.hours) : undefined,
          cell: (d: string) => cell(r.a, d),
          tone: (d: string) => (mine(r.a?.id ?? null, d).some((s) => s.status === 'no_show') ? 'warn' as const : undefined),
        })),
    };
    // The calendar's events for nobody in particular (an office closing), once, in their own row.
    const team = others.filter((e) => !e.agentIds.length);
    if (!agent && !free && team.length) grid.rows.push({ key: 'team', label: 'The whole team', title: 'Events on the leasing calendar for no agent in particular',
      cell: (d: string) => <DayStack>{eventsOn(null, d).filter((e) => !e.agentIds.length).map((e) => eventLine(e, false))}</DayStack> });
  }

  return (
    <Page template="list">
      <PageHead title="Showings calendar"
        lede={view === 'month' ? `${agent ? `${agent.name}’s month` : 'The month for every agent'}, New York time. Open a showing to see its lead, where it is moved or marked.`
          : `The week of ${range}, New York time. Open a showing to see its lead, where it is moved or marked.`}
        short={range}
        actions={<>
          <LinkButton href={href({ at: nav.prev })} size="sm">{view === 'month' ? 'Previous month' : 'Previous week'}</LinkButton>
          {nav.now !== null && <LinkButton href={href({ at: '' })} size="sm">{view === 'month' ? 'This month' : 'This week'}</LinkButton>}
          <LinkButton href={href({ at: nav.next })} size="sm">{view === 'month' ? 'Next month' : 'Next week'}</LinkButton>
        </>} />
      <Figures label={range} items={[
        { label: 'Showings', value: String(count('booked') + count('showed') + count('no_show')), sub: count('cancelled') ? `and ${count('cancelled')} cancelled` : 'none cancelled' },
        { label: 'Still booked', value: String(count('booked')) },
        { label: 'Came', value: String(count('showed')) },
        { label: 'Didn’t come', value: String(count('no_show')), tone: count('no_show') ? 'warn' : undefined },
      ]} />
      {late.length > 0 && <Card aria-label="Waiting for a result">
        <CardHead title="Did they come?" sub={`${plural(late.length, 'showing')} in the last 60 days went past still marked booked. Open each to mark whether the renter came.`} />
        <CardBody>
          {/* Two columns from a desk up: one column of rows ran past 1,400px on a wide screen, the title a long way from its link. */}
          <div className={late.length > 1 ? 'n-grid c2' : undefined}>
            {halves(late.slice(0, 30)).map((col, i) => (
              <div key={i}>
                {col.map((s) => (
                  <QueueRow key={s.id} state="attention" title={s.lead_name ?? 'A renter'} line="Mark whether they came."
                    where={[showingWhen(s), s.unit_name ? `${s.unit_name}, ${s.property_name ?? ''}`.replace(/, $/, '') : s.property_name, s.agent_name ? `with ${s.agent_name}` : 'no agent']}
                    href={`/leasing/leads/${s.lead_id}`} go="Open the lead" />))}
              </div>))}
          </div>
          {late.length > 30 && <p className="n-sub">And {late.length - 30} more.</p>}
        </CardBody>
      </Card>}
      {calendarError && <Alert tone="warn" title="The leasing calendar couldn’t be read, so its other events aren’t shown">{calendarError}</Alert>}
      <Card clip aria-label={view === 'month' ? 'The month' : 'The week'}>
        <CardHead title={view === 'month' ? (agent ? `${agent.name}, ${range}` : range) : agent ? `${agent.name}, by day` : 'By agent and day'}
          sub={agent ? `Works ${hoursSummary(agent.hours)}.${calendar ? ' Grey lines are the leasing calendar’s other events.' : ''}` : free ? 'Each agent’s free times: their hours less their showings and their events on the leasing calendar.' : calendar ? 'Grey lines are the leasing calendar’s other events: meetings, days off, showings not brought in.' : undefined} />
        <Toolbar>
          <Seg<'week' | 'month'> label="Show" value={view} items={[{ key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }]}
            onChange={(v) => router.push(href({ view: v, at: v === 'month' ? `month=${(days.includes(today) ? today : days[0]).slice(0, 7)}` : `week=${days.includes(today) ? today : days[0]}` }))} />
          <select className="n-select" aria-label="Agent" value={agentId ?? ''} onChange={(e) => router.push(href({ agent: e.target.value || null }))}>
            <option value="">Every agent</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <Seg<'all' | 'free'> label="What to see" value={free ? 'free' : 'all'} items={[{ key: 'all', label: 'Showings' }, { key: 'free', label: 'Only free times' }]}
            onChange={(v) => router.push(href({ free: v === 'free' }))} />
        </Toolbar>
        {free && (!calendar || (agent ? [agent] : agents).some((a) => !Object.keys(a.hours).length)) && <CardBody><div className="n-stack">
          {!calendar && <Alert tone="info" title="The leasing calendar can’t be read, so free times leave out its other events">
            Only the showings booked in the portal are taken away from the agents’ hours.</Alert>}
          {(agent ? [agent] : agents).some((a) => !Object.keys(a.hours).length) && <Alert tone="info" title="Some agents have no working hours yet">
            Set their hours on Leasing setup, under Agents and their hours, to see their free times.</Alert>}
        </div></CardBody>}
        {!agents.length ? <CardBody><Empty title="No agents yet">Add the leasing agents on Leasing setup; their showings show here.</Empty></CardBody>
          : <DayGrid caption={`Showings, ${range}`} rows={grid.rows} days={grid.days} />}
        {!free && agent && view === 'week' && <CardBody><p className="n-sub">{days.map((d) => `${dayHead(d)}: ${hoursLabel(agent.hours[weekdayOf(d)])}`).join(' · ')}</p></CardBody>}
      </Card>
    </Page>
  );
}
