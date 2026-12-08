'use client';

import { useRouter } from 'next/navigation';
import type { Showing } from '@/lib/leasing-data';
import type { OtherEvent } from '@/lib/leasing-calendar-core';
import { SHOWING_LABEL } from '@/components/leasing/Showings';
import { freeRanges, freeSlots, hoursSummary, weekdayOf, type Hours, type Slot } from '@/lib/leasing-contacts-core';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, Empty, Figures, MonthGrid, Page, PageHead, Seg, TimeGrid, Toolbar,
  fmtDate, fmtTime, type AllDayEvent, type CalTone, type MonthItem, type TimeGridEvent,
} from '@/components/ui';

/** The New York day, and the minute of that day, of an instant. */
const NY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ny = (iso: string) => {
  const p = Object.fromEntries(NY.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
};
const dayOf = (iso: string) => ny(iso).day;
const dayHead = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthWords = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Each agent's colour on the calendar, in the order of the team: the category colours, round again past six. */
// Slate is kept for a showing with no agent yet.
const TONES: CalTone[] = ['info', 'plum', 'teal', 'rose', 'gold'];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

type Agent = { id: string; name: string; hours: Hours };

/*
 * The showings calendar (owner, Dec 7 2026: "Make the Calendar look more like a calendar"; "Whenever I change
 * anything on the Calendar it jumps up to the top of the page, I don't want that"; the past showings still
 * marked booked are flagged on Leads and Today, not here). The week is a desk calendar: the days side by
 * side, the hours down the side, each showing a block in its agent's colour, the leasing calendar's other
 * events (meetings, days off) in grey, all-day ones above. The month is a square per day. "Only free times"
 * shows each agent's open times instead: their hours on Leasing setup, less their showings and their events
 * on the leasing calendar. Every choice keeps the page where it is.
 */
export default function CalendarView({ view, today, agentId, free, month, nav, days, showings, others, calendar, calendarError, minutes, agents }: {
  view: 'week' | 'month'; today: string; agentId: string | null; free: boolean; month: string;
  nav: { prev: string; next: string; now: string | null }; days: string[]; showings: Showing[];
  others: OtherEvent[]; calendar: boolean; calendarError: string | null; minutes: number; agents: Agent[];
}) {
  const router = useRouter();
  const agent = agents.find((a) => a.id === agentId) ?? null;
  const go = (url: string) => router.push(url, { scroll: false });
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

  const first = (n: string) => n.split(' ')[0];
  const toneOf = new Map(agents.map((a, i) => [a.id, TONES[i % TONES.length]]));
  const nameOf = new Map(agents.map((a) => [a.id, first(a.name)]));
  const people = agent ? [agent] : agents;
  const mine = (agentOf: string | null) => !agent || agentOf === agent.id;
  const shown = showings.filter((s) => s.status !== 'cancelled' && mine(s.agent_id));
  const nowIso = new Date().toISOString();
  /** The calendar's other events that concern the agent chosen (theirs, and the ones for everyone); all of them for every agent. */
  const events = others.filter((e) => !agent || !e.agentIds.length || e.agentIds.includes(agent.id));
  const forWhom = (e: OtherEvent) => (e.agentIds.length ? e.agentIds.map((i) => nameOf.get(i) ?? 'an agent').join(', ') : e.blocks ? 'Everyone' : 'for information, no agent is busy');
  /** The days an all-day event covers (its end is the midnight after its last day). */
  const allDayOn = (e: OtherEvent, d: string) => dayOf(e.start) <= d && dayOf(new Date(Date.parse(e.end) - 1).toISOString()) >= d;
  const busyOf = (a: Agent): Slot[] => others.filter((e) => e.blocks && (!e.agentIds.length || e.agentIds.includes(a.id))).map((e) => ({ start: e.start, end: e.end }));
  /** An agent's free times on a day, as ranges: their hours less their showings and their calendar events. */
  const freeOn = (a: Agent, d: string) => (d < today ? [] : freeRanges(freeSlots(a.hours, d,
    [...busyOf(a), ...showings.filter((s) => s.agent_id === a.id && s.status === 'booked').map((s) => ({ start: s.starts_at, end: s.ends_at }))],
    { minutes, step: 15, now: new Date() })));

  const showingLabel = (s: Showing) => [`${fmtTime(s.starts_at)} to ${fmtTime(s.ends_at)}`, s.lead_name ?? 'A renter', s.agent_name ? `with ${s.agent_name}` : 'no agent yet',
    s.unit_name ? `${s.unit_name}${s.property_name ? `, ${s.property_name}` : ''}` : s.property_name, SHOWING_LABEL[s.status]].filter(Boolean).join('\u00a0· ');
  // Not marked yet only while the lead is still at the showing: one who applied since is past it (owner, Dec 8 2026).
  const late = (s: Showing) => s.status === 'booked' && s.ends_at < nowIso && (!s.lead_stage || ['new', 'contacted', 'booked'].includes(s.lead_stage));
  // In the block: the agent (with every agent shown) and a result still missing; the unit is in its hover and the lead's page.
  const showingSub = (s: Showing) => [!agent ? (s.agent_name ? first(s.agent_name) : 'No agent yet') : null, agent ? s.unit_name : null,
    s.status === 'booked' ? (late(s) ? 'Not marked yet' : null) : SHOWING_LABEL[s.status]].filter(Boolean).join('\n');
  // Always the agent's own color, a renter who didn't come too (crossed out and saying so), so a block always
  // matches its agent in the key above (owner, Dec 8 2026: "the calendar tiles do not match their agent color").
  const showingTone = (s: Showing): CalTone => toneOf.get(s.agent_id ?? '') ?? 'slate';
  const range = view === 'month' ? monthWords(month) : `${fmtDate(days[0])} to ${fmtDate(days[6])}`;
  const count = (st: Showing['status']) => showings.filter((s) => s.status === st && mine(s.agent_id)).length;

  let body: React.ReactNode;
  if (view === 'week') {
    const timed: TimeGridEvent[] = [];
    const allDay: AllDayEvent[] = [];
    if (free) {
      for (const a of people) for (const d of days) for (const r of freeOn(a, d)) {
        timed.push({ id: `${a.id}-${r.start}`, day: d, start: ny(r.start).minute, end: ny(r.end).minute || 1440, tone: 'free',
          title: agent ? 'Free' : `${first(a.name)} free`, sub: `${fmtTime(r.start)} to ${fmtTime(r.end)}`,
          label: `${a.name} is free ${dayHead(d)}, ${fmtTime(r.start)} to ${fmtTime(r.end)}` });
      }
      for (const a of people) for (const d of days) if (d >= today && !a.hours[weekdayOf(d)] && Object.keys(a.hours).length) {
        allDay.push({ id: `off-${a.id}-${d}`, day: d, title: `${first(a.name)} off`, label: `${a.name} doesn’t work ${dayHead(d)}`, tone: 'quiet' });
      }
    } else {
      for (const s of shown) {
        const a = ny(s.starts_at), b = ny(s.ends_at);
        timed.push({ id: s.id, day: a.day, start: a.minute, end: b.day === a.day ? b.minute : 1440, href: `/leasing/leads/${s.lead_id}`,
          title: s.lead_name ?? 'A renter', sub: [fmtTime(s.starts_at), showingSub(s)].filter(Boolean).join('\n'), tone: showingTone(s),
          struck: s.status === 'no_show', label: showingLabel(s) });
      }
      for (const e of events) {
        if (e.allDay) { for (const d of days) if (allDayOn(e, d)) allDay.push({ id: `${e.id}-${d}`, day: d, title: e.title, tone: 'quiet', label: `${e.title}, all day, ${forWhom(e)}` }); continue; }
        const a = ny(e.start), b = ny(e.end);
        if (!days.includes(a.day)) continue;
        timed.push({ id: e.id, day: a.day, start: a.minute, end: b.day === a.day ? b.minute : 1440, tone: 'quiet', title: e.title,
          sub: [fmtTime(e.start), agent ? null : forWhom(e)].filter(Boolean).join('\n'), label: `${fmtTime(e.start)} to ${fmtTime(e.end)} · ${e.title} · ${forWhom(e)} · on the leasing calendar` });
      }
    }
    // The hours shown: 8 AM to 8 PM, widened to the agents' hours and to anything earlier or later.
    const hours = people.flatMap((a) => Object.values(a.hours).flatMap((day) => day ?? []));
    const from = Math.max(6 * 60, Math.min(8 * 60, ...hours.map((h) => toMin(h[0])), ...timed.map((t) => t.start)));
    // An hour past the last event: a block with more words than its time holds grows down into it.
    const to = Math.min(24 * 60, Math.max(20 * 60, ...hours.map((h) => toMin(h[1])), ...timed.map((t) => t.end + 60)));
    const n = ny(nowIso);
    body = <TimeGrid caption={`Showings, ${range}`} from={from} to={to} events={timed} allDay={allDay}
      days={days.map((d) => ({ key: d, label: dayHead(d), today: d === today, muted: d < today }))}
      now={days.includes(n.day) ? n : undefined} />;
  } else {
    const weekOf = (d: string) => href({ view: 'week', at: `week=${d}` });
    const itemsFor = (d: string): MonthItem[] => {
      if (free) return people.flatMap((a) => freeOn(a, d).map((r) => ({ id: `${a.id}-${r.start}`, tone: 'free' as CalTone,
        title: `${agent ? '' : `${first(a.name)} `}${fmtTime(r.start)}–${fmtTime(r.end)}`, label: `${a.name} is free ${fmtTime(r.start)} to ${fmtTime(r.end)}` })));
      const list: MonthItem[] = shown.filter((s) => dayOf(s.starts_at) === d).sort((x, y) => x.starts_at.localeCompare(y.starts_at)).map((s) => ({
        id: s.id, href: `/leasing/leads/${s.lead_id}`, tone: showingTone(s), struck: s.status === 'no_show',
        title: `${fmtTime(s.starts_at)} ${s.lead_name ?? 'A renter'}${!agent && s.agent_name ? `\u00a0· ${first(s.agent_name)}` : ''}`, label: showingLabel(s) }));
      const theirs = events.filter((e) => (e.allDay ? allDayOn(e, d) : dayOf(e.start) === d)).sort((x, y) => Number(y.allDay) - Number(x.allDay) || x.start.localeCompare(y.start))
        .map((e) => ({ id: `${e.id}-${d}`, tone: 'quiet' as CalTone, title: `${e.allDay ? '' : `${fmtTime(e.start)} `}${e.title}`, label: `${e.title} · ${forWhom(e)} · on the leasing calendar` }));
      return [...list, ...theirs];
    };
    body = <MonthGrid caption={`Showings, ${range}`} itemsFor={itemsFor} max={5} moreHref={weekOf} dayHref={weekOf}
      days={days.map((d) => ({ key: d, label: Number(d.slice(8)), today: d === today, muted: d.slice(0, 7) !== month }))} />;
  }

  return (
    <Page template="list">
      <PageHead title="Showings calendar"
        lede={view === 'month' ? `${agent ? `${agent.name}’s month` : 'The month for every agent'}, New York time. Open a showing to see its lead, where it is moved or marked.`
          : `The week of ${range}, New York time. Open a showing to see its lead, where it is moved or marked.`}
        short={range} />
      <Figures label={range} items={[
        { label: 'Showings', value: String(count('booked') + count('showed') + count('no_show')), sub: count('cancelled') ? `and ${count('cancelled')} cancelled` : 'none cancelled' },
        { label: 'Still booked', value: String(count('booked')) },
        { label: 'Came', value: String(count('showed')) },
        { label: 'Didn’t come', value: String(count('no_show')), tone: count('no_show') ? 'warn' : undefined },
      ]} />
      {calendarError && <Alert tone="warn" title="The leasing calendar couldn’t be read, so its other events aren’t shown">{calendarError}</Alert>}
      <Card clip aria-label={view === 'month' ? 'The month' : 'The week'}>
        {/* Previous and next sit on the calendar itself, beside the dates they change (owner, Dec 8 2026). Buttons,
            not links: a link's move went back to the top of the page however it was told not to. */}
        <CardHead title={view === 'month' ? (agent ? `${agent.name}, ${range}` : range) : agent ? `${agent.name}, ${range}` : range}
          actions={<>
            <Button size="sm" onClick={() => go(href({ at: nav.prev }))}>{view === 'month' ? 'Previous month' : 'Previous week'}</Button>
            {nav.now !== null && <Button size="sm" onClick={() => go(href({ at: '' }))}>{view === 'month' ? 'This month' : 'This week'}</Button>}
            <Button size="sm" onClick={() => go(href({ at: nav.next }))}>{view === 'month' ? 'Next month' : 'Next week'}</Button>
          </>}
          sub={free ? 'Green blocks are free times: each agent’s hours less their showings and their events on the leasing calendar.'
            : <span className="n-row">{people.map((a) => <Badge key={a.id} tone={toneOf.get(a.id) as any}>{a.name}</Badge>)}
              {shown.some((s) => !toneOf.has(s.agent_id ?? '')) && <Badge tone="slate">No agent yet</Badge>}
              {calendar && <Badge>Grey: the leasing calendar’s other events</Badge>}
              {agent && <span className="n-sub">Works {hoursSummary(agent.hours)}.</span>}</span>} />
        <Toolbar>
          <Seg<'week' | 'month'> label="Show" value={view} items={[{ key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }]}
            onChange={(v) => go(href({ view: v, at: v === 'month' ? `month=${(days.includes(today) ? today : days[0]).slice(0, 7)}` : `week=${days.includes(today) ? today : days[0]}` }))} />
          <select className="n-select" aria-label="Agent" value={agentId ?? ''} onChange={(e) => go(href({ agent: e.target.value || null }))}>
            <option value="">Every agent</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <Seg<'all' | 'free'> label="What to see" value={free ? 'free' : 'all'} items={[{ key: 'all', label: 'Showings' }, { key: 'free', label: 'Only free times' }]}
            onChange={(v) => go(href({ free: v === 'free' }))} />
        </Toolbar>
        {free && (!calendar || people.some((a) => !Object.keys(a.hours).length)) && <CardBody><div className="n-stack">
          {!calendar && <Alert tone="info" title="The leasing calendar can’t be read, so free times leave out its other events">
            Only the showings booked in the portal are taken away from the agents’ hours.</Alert>}
          {people.some((a) => !Object.keys(a.hours).length) && <Alert tone="info" title="Some agents have no working hours yet">
            Set their hours on Leasing setup, under Agents and their hours, to see their free times.</Alert>}
        </div></CardBody>}
        {!agents.length ? <CardBody><Empty title="No agents yet">Add the leasing agents on Leasing setup; their showings show here.</Empty></CardBody> : body}
      </Card>
    </Page>
  );
}
