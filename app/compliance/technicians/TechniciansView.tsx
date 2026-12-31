'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import ReadLine, { NotYet, ReadFailed, type RunInfo } from '@/components/compliance/ReadLine';
import { acceptTypedTime, periodOrders } from '@/lib/compliance-actions';
import { useRun } from '@/lib/useRun';
import {
  JOB_HOURS_CAP, addDays, daysBetween, dayMinutes, feedOrders, hoursText, lastWorkedDay, minutesText, openTone, periodFor, shiftPeriod, techTable, waitingDays,
  type Feed, type Grain, type Period, type TechRow, type TechSettings, type WorkOrder,
} from '@/lib/compliance-core';
import type { LastInApp, TechOrder } from '@/lib/compliance-data';
import AssignedSection from './AssignedSection';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, DatePicker, Drawer, Empty, Figures, Footnote, Icon, Page, PageHead, Seg,
  CountSpark, Skeleton, Toolbar, fmtDate, fmtDateTime, fmtTime, plural, useSticky, type Column,
} from '@/components/ui';
import { dtf } from '@/lib/dates';

/*
 * The technicians, ranked, for one period: a day (yesterday by default — the day the morning
 * read covers), a week, a month, or any range. Everything is worked out here from one compact
 * read, so a new period, range or sort shows at once. The figures and columns say in words what
 * they count. A flagged technician carries the flag on his row, and the reasons first thing in
 * his record (there is no separate flagged block over the table: it pushed the data down).
 */

type Mode = Grain | 'range';

const wd = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const mon = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const hoursOf = (rows: TechRow[]) => rows.reduce((a, r) => a + (r.hours ?? 0), 0);
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const nyDay = (ms: number) => dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms));

function label(mode: Mode, p: Period, yesterday: string) {
  if (mode === 'day') return p.from === yesterday ? `Yesterday, ${wd(p.from)} ${fmtDate(p.from)}` : `${wd(p.from)} ${fmtDate(p.from)}`;
  if (mode === 'month') return mon(p.from);
  if (mode === 'week') return `Week of ${fmtDate(p.from, { year: false })} to ${fmtDate(p.to)}`;
  return `${fmtDate(p.from)} to ${fmtDate(p.to)}`;
}

/** The day and the time someone last used the AppWork app, as two short lines; in words when never, or when AppWork has nobody by that name. */
function lastInAppText(at: string | null | undefined, today: string): { day: string; time: string | null } {
  if (at === undefined) return { day: 'Not known', time: null };
  if (!at) return { day: 'Never', time: null };
  const d = nyDay(Date.parse(at));
  return { day: d === today ? 'Today' : d === addDays(today, -1) ? 'Yesterday' : fmtDate(at, { year: d.slice(0, 4) !== today.slice(0, 4) }), time: fmtTime(at) };
}

type Row = TechRow & { trend: number[] | null };

export default function TechniciansView({ feed, lastInApp, hasRun, good, last, today, yesterday, settings, canRefresh, canAccept, start }: {
  /** What the address asked for when the page opened. */
  start: { grain: string | null; day: string | null; from: string | null; to: string | null; open: string | null };
  lastInApp: LastInApp; feed: Feed; hasRun: boolean; good: RunInfo; last: RunInfo; today: string; yesterday: string; canAccept: boolean;
  settings: TechSettings; canRefresh: boolean;
}) {
  const [keptMode, setMode] = useSticky<Mode>('cm.tech.mode', 'day');
  const [keptAnchor, setAnchor] = useSticky('cm.tech.anchor', yesterday);
  const [keptRange, setRange] = useSticky<Period>('cm.tech.range', { from: addDays(yesterday, -6), to: yesterday });
  const [open, setOpen] = useState<string | null>(start.open);
  /* The period the address asks for (?grain=month&day=…, ?grain=range&from=…&to=…; ?open= alone means yesterday)
     is shown from the first drawing, then kept like any other choice. It used to open on yesterday and change a
     moment later, which moved the page and read yesterday's work for nobody (owner, Dec 23 2026). */
  const asked = useMemo(() => {
    const g = start.grain;
    if (g === 'range' && isDay(start.from) && isDay(start.to)) return { mode: 'range' as Mode, range: { from: start.from!, to: start.to! } };
    if (g === 'week' || g === 'month' || g === 'day') return { mode: g as Mode, anchor: isDay(start.day) ? start.day! : yesterday };
    return start.open && !g ? { mode: 'day' as Mode, anchor: yesterday } : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [opening, setOpening] = useState(!!asked);
  const mode = (opening && asked?.mode) || keptMode, anchor = (opening && asked?.anchor) || keptAnchor, range = (opening && asked?.range) || keptRange;
  // The days the calendars offer: the last three years, to today.
  const pickable = useMemo(() => { const out: string[] = []; for (let d = addDays(today, -1096); d <= today; d = addDays(d, 1)) out.push(d); return out; }, [today]);
  // Everyone is listed by default, those with nothing done in the period too, in a list of their own (owner, Nov 26 2026): a
  // technician with no finished jobs still has open work worth seeing. The button hides them.
  const [showIdle, setShowIdle] = useState(true);
  const [help, setHelp] = useState(false);

  // The period is kept in the address, so a link or a refresh opens the same view — without a trip to the server.
  // ?open=<name> opens that technician (the Today page links each one here).
  useEffect(() => {
    if (!asked) return;
    setMode(asked.mode);
    if (asked.anchor) setAnchor(asked.anchor);
    if (asked.range) setRange(asked.range);
    setOpening(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const q = mode === 'range' ? `?grain=range&from=${range.from}&to=${range.to}` : `?grain=${mode}&day=${anchor}`;
    window.history.replaceState(null, '', `${window.location.pathname}${q}${open ? `&open=${encodeURIComponent(open)}` : ''}`);
  }, [mode, anchor, range, open]);

  const orders: WorkOrder[] = useMemo(() => feedOrders(feed), [feed]);

  const period: Period = mode === 'range' ? (range.from <= range.to ? range : { from: range.to, to: range.from }) : periodFor(mode, anchor);

  /* Every technician's work orders for the period, asked for as soon as the period shows — not when
     a row is opened — and kept, so opening a row, or coming back to a period, is instant. */
  const [details, setDetails] = useState<Record<string, { open: Record<string, TechOrder[]>; done: Record<string, TechOrder[]> } | { error: string }>>({});
  const pkey = `${period.from}|${period.to}`;
  // Bumped after a change in a record (time typed by hand accepted), so the period is read again.
  const [reread, setReread] = useState(0);
  useEffect(() => {
    if (!hasRun || details[pkey]) return;
    // Once the period has settled (AssignedSection says why).
    const t = setTimeout(() => {
      periodOrders({ from: period.from, to: period.to })
        .then((x) => setDetails((m) => ({ ...m, [pkey]: x.ok ? { open: x.open, done: x.done } : { error: (x as { error: string }).error } })))
        .catch((e) => setDetails((m) => ({ ...m, [pkey]: { error: String(e?.message ?? e) } })));
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, hasRun, reread]);
  const here = details[pkey];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => techTable(orders, period, today, settings), [orders, period.from, period.to, today, settings]);

  // Jobs done per week, the twelve weeks up to the period's end, per technician.
  const trend = useMemo(() => {
    const start = periodFor('week', addDays(period.to, -77)).from;
    const out: Record<string, number[]> = {};
    for (const o of orders) {
      if (o.state !== 'completed' || !o.completedAt || !o.assignedTo) continue;
      const w = Math.floor(daysBetween(start, nyDay(Date.parse(o.completedAt))) / 7);
      if (w >= 0 && w < 12) (out[o.assignedTo] ??= Array(12).fill(0))[w]++;
    }
    return out;
  }, [orders, period.to]);

  const head = (lede?: React.ReactNode) => (
    <PageHead title="Technicians" lede={lede} actions={<ReadLine good={good} last={last} canRefresh={canRefresh} />} />
  );
  if (!hasRun) return <Page template="list">{head()}<NotYet canRefresh={canRefresh} error={last?.status === 'failed' ? last.error : null} /></Page>;

  const active = rows.filter((r) => r.completed > 0);
  const idle = rows.filter((r) => r.completed === 0);
  const totals = (() => {
    const done = active.reduce((a, r) => a + r.completed, 0);
    const inPeriod = orders.filter((o) => o.state === 'completed' && o.completedAt && o.assignedTo && !settings.exclude.includes(o.assignedTo)
      && (() => { const d = nyDay(Date.parse(o.completedAt!)); return d >= period.from && d <= period.to; })());
    const med = (xs: number[]) => { if (!xs.length) return null; const t = [...xs].sort((a, b) => a - b), m = Math.floor(t.length / 2); return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2; };
    const leads = inPeriod.map((o) => (o.createdAt ? (Date.parse(o.completedAt!) - Date.parse(o.createdAt)) / 3_600_000 : null)).filter((x): x is number => x != null && x >= 0);
    const works = inPeriod.map((o) => o.workMinutes).filter((x): x is number => x != null && x >= 0);
    // Every technician's hours, those with nothing finished too: time on jobs not finished yet is work (owner, Dec 3 2026).
    return { done, lead: med(leads), work: med(works), started: works.length, hours: rows.reduce((a, r) => a + (r.hours ?? 0), 0),
      openHours: rows.reduce((a, r) => a + r.openHours, 0),
      leftOut: rows.reduce((a, r) => a + r.hoursLeftOut, 0), open: rows.reduce((a, r) => a + r.open, 0) };
  })();

  const withTrend = (r: TechRow): Row => ({ ...r, trend: trend[r.name] ?? null });
  const list = active.map(withTrend), idleList = idle.map(withTrend);
  /* A quiet period (a weekend, a holiday) says so and offers the last day somebody completed a job, rather than
     a table of blanks that looks broken (owner, Dec 28 2026). */
  const lastWorked = active.length ? null : lastWorkedDay(orders, period.from, settings);
  const step = (n: number) => {
    if (mode === 'range') { const len = daysBetween(period.from, period.to) + 1; setRange({ from: addDays(period.from, n * len), to: addDays(period.to, n * len) }); }
    else setAnchor(shiftPeriod(mode, period, n).from);
  };
  const canNext = mode === 'range' ? addDays(period.to, 1) <= yesterday : shiftPeriod(mode as Grain, period, 1).from <= yesterday;
  const when = mode === 'day' ? (period.from === yesterday ? 'yesterday' : 'that day') : mode === 'range' ? 'in that range' : `that ${mode}`;
  const first = rows.find((r) => r.rank === 1);
  const openRow = open ? rows.find((r) => r.name === open) ?? null : null;
  const maxDone = Math.max(1, ...active.map((x) => x.completed));
  /* When nobody did enough jobs to be ranked, a Rank column of blanks and "not ranked" on every row said the
     same thing over and over: the column goes, the reason is said once over the list, and it is in jobs-done order. */
  const ranked = rows.some((r) => r.rank != null);
  // A blank figure says why: nobody finished a job, or none of the jobs carried the time it needs.
  const noTime = (n: number) => (n === 0 ? 'No finished jobs' : 'Not started in the app');

  const columns: Column<Row>[] = [
    ...(!ranked ? [] : [{ key: 'rank', label: 'Rank', width: 64, sortValue: (r) => r.rank, render: (r: Row) => (r.rank != null ? <span className="n-mono n-strong">{r.rank}</span> : <span className="n-muted">not ranked</span>) } as Column<Row>]),
    { key: 'name', label: 'Technician', width: 260, render: (r) => <>
      <span className="n-strong">{r.name}</span>{r.flags.length > 0 && <> <Badge tone="stop">Flagged</Badge></>}
      {ranked && <span className="n-sub">{r.rank != null
        ? `Places #${r.ranks.completed} jobs, #${r.ranks.lead} wait${r.ranks.work != null ? `, #${r.ranks.work} job time` : ''}, total ${r.score}`
        : `Under ${plural(settings.minToRank, 'job')}: listed, not ranked`}</span>}
      {r.completed > 0 && r.workKnown < r.completed && <span className="n-sub">{r.workKnown} of {r.completed} jobs started in the app</span>}
    </> },
    { key: 'completed', label: 'Jobs done', kind: 'num', total: 'sum',
      render: (r) => <><span className="n-share" aria-hidden="true"><span style={{ '--w': `${(r.completed / maxDone) * 100}%` } as React.CSSProperties} /></span>{r.completed}</> },
    { key: 'leadHours', label: 'Tenant waited', kind: 'num', render: (r) => (r.leadHours != null ? hoursText(r.leadHours) : 'Not known') },
    // Two words, as in the record: a long phrase in a column that never wraps took the room of the names (Dec 31 2026).
    { key: 'workMinutes', label: 'Job took', kind: 'num', render: (r) => (r.workMinutes != null ? minutesText(r.workMinutes) : <span className="n-muted">Not timed</span>) },
    /* Time on jobs not finished yet is in the hours, and said under them (owner, Dec 3 2026: technicians were
       held to account for days they worked on jobs they had not finished). */
    { key: 'hours', label: 'Hours worked', kind: 'num', total: `${hoursOf(active).toFixed(1)} h`, sortValue: (r) => r.hours ?? 0, render: (r) => (
      <div className="n-stack tight"><span>{`${(r.hours ?? 0).toFixed(1)} h`}</span>{r.openHours > 0 && <span className="n-sub">{`${r.openHours.toFixed(1)} h on jobs not finished`}</span>}</div>) },
    { key: 'open', label: 'Open now', kind: 'num', total: 'sum', render: (r) => {
      const t = openTone(r, settings.openLimit);
      return <Badge tone={t}>{r.open}</Badge>;
    } },
    { key: 'oldestOpenDays', label: 'Oldest open', kind: 'num', render: (r) => (r.oldestOpenDays != null ? plural(r.oldestOpenDays, 'day') : 'none') },
    // Beside the open work: who has work waiting and has not opened the app (owner, Dec 31 2026).
    { key: 'lastInApp', label: 'Last in the app', kind: 'date', sortValue: (r) => { const at = lastInApp.at[r.name]; return at === undefined ? null : at ?? ''; }, render: (r) => {
      const t = lastInAppText(lastInApp.at[r.name], today);
      return t.time ? <>{t.day}<span className="n-sub">{t.time}</span></> : <span className="n-muted">{t.day}</span>;
    } },
    { key: 'trend', label: 'Last 12 weeks', sortValue: (r) => (r.trend ? r.trend.reduce((a, b) => a + b, 0) : 0), render: (r) => (r.trend ? <CountSpark values={r.trend} label="Jobs done per week, last 12 weeks" /> : 'none') },
  ];
  /* Those with nothing completed in the period have their own list, with only the columns that say something of
     them: in the one table their jobs, wait and job time were blank, row after row (owner, Dec 28 2026). */
  const idleHours = hoursOf(idle);
  const idleWidths: Record<string, number> = { open: 160, oldestOpenDays: 180, lastInApp: 200, trend: 260 };
  const idleColumns: Column<Row>[] = [
    { key: 'name', label: 'Technician', width: 420, render: (r) => <><span className="n-strong">{r.name}</span>{r.flags.length > 0 && <> <Badge tone="stop">Flagged</Badge></>}</> },
    ...(idleHours > 0 ? [{ key: 'hours', label: 'Hours worked', kind: 'num', total: `${idleHours.toFixed(1)} h`, sortValue: (r: Row) => r.hours ?? 0, render: (r: Row) => `${(r.hours ?? 0).toFixed(1)} h` } as Column<Row>] : []),
    // The room goes to the name: a column of two-digit counts is narrow.
    ...columns.filter((c) => idleWidths[c.key]).map((c) => ({ ...c, width: idleWidths[c.key] })),
  ];

  return (
    <Page template="list">
      {head(<>{totals.done
        ? `${plural(totals.done, 'job')} done ${when} by ${plural(active.length, 'technician')}, ${totals.hours.toFixed(1)} hours on jobs${first ? `; ${first.name} ranks first` : ''}. A job is a work order or an inspection.`
        : `No work orders or inspections were completed ${when}.`}</>)}
      <ReadFailed good={good} last={last} />

      <Toolbar end={mode === 'range' ? (
        <>
          <DatePicker label="From" value={range.from} available={pickable.filter((d) => d <= yesterday)} text={`From ${fmtDate(range.from)}`} onChange={(d) => setRange({ ...range, from: d })} />
          <DatePicker label="To" value={range.to} available={pickable} text={`To ${fmtDate(range.to)}`} onChange={(d) => setRange({ ...range, to: d })} />
        </>
      ) : (
        <DatePicker label="Go to a day" value={anchor} available={pickable} text="Go to a day" onChange={setAnchor} />
      )}>
        <Seg label="Period" value={mode} onChange={(g) => {
          if (g === 'range') setRange({ from: period.from, to: period.to });
          else setAnchor(period.to > yesterday ? yesterday : period.to);
          setMode(g);
        }} items={[{ key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }, { key: 'range', label: 'Date range' }]} />
        <div className="n-row">
          <Button icon size="sm" aria-label="Earlier" onClick={() => step(-1)}><Icon name="arrowLeft" size={14} /></Button>
          <span className="n-strong" aria-live="polite">{label(mode, period, yesterday)}</span>
          <Button icon size="sm" aria-label="Later" disabled={!canNext} onClick={() => step(1)}><Icon name="arrowRight" size={14} /></Button>
        </div>
      </Toolbar>

      <Figures label={`The technicians, ${label(mode, period, yesterday)}`} items={[
        { label: 'Jobs done', value: totals.done, sub: `Work orders and inspections completed ${when}, all technicians` },
        { label: 'Hours worked', value: `${totals.hours.toFixed(1)} h`,
          sub: `When the timers ran in AppWork, day by day${totals.openHours > 0 ? `, ${totals.openHours.toFixed(1)} h of it on jobs not finished yet` : ''}${totals.leftOut ? `; ${plural(totals.leftOut, 'timer')} left running not counted` : ''}` },
        { label: 'Tenant waited, typically', value: totals.lead != null ? hoursText(totals.lead) : totals.done ? 'Not known' : 'No finished jobs', word: totals.lead == null, sub: 'From the request being made to the job being done' },
        { label: 'A job took, typically', value: totals.work != null ? minutesText(totals.work) : noTime(totals.done), word: totals.work == null, sub: `Start to Complete; ${totals.started} of ${totals.done} started in the app` },
        { label: 'Open now', value: totals.open, sub: 'Work orders and inspections assigned to a technician today, whatever the period' },
      ]} />

      {/* Assigned and completed (owner, Dec 22 2026): its own card, so the ranking stays as it is; over the ranking
          since Dec 23 2026, under the period and the figures that both follow. */}
      <AssignedSection period={period} periodLabel={label(mode, period, yesterday)} when={when} today={today} exclude={settings.exclude} team={rows.length} />

      <Card>
        <CardHead title={`${ranked ? 'Ranking' : 'Technicians'}\u00a0· ${label(mode, period, yesterday)}`}
          sub={!active.length ? undefined : ranked ? 'Ranked on jobs done, how long tenants waited and how long jobs took. Click a technician to see their work orders and inspections.'
            : `Nobody is ranked: nobody completed ${plural(settings.minToRank, 'job')} or more ${when}, the fewest to be ranked. Most jobs done first; click a technician to see their work orders and inspections.`}
          actions={<Button size="sm" variant="ghost" onClick={() => setHelp(!help)} aria-expanded={help}>{help ? 'Hide how the ranking works' : 'How the ranking works'}</Button>} />
        {help && (
          <CardBody>
            <div className="n-stack tight n-measure">
              <p><span className="n-strong">Rank.</span> Each technician gets a place on three measures: most jobs done, shortest wait for the tenant, and
                quickest job. The three places are added up and the lowest total ranks first, as the PM contest is scored. Ties share a place.
                Someone with fewer than {plural(settings.minToRank, 'job')} done in the period is listed but not ranked, so two quick jobs cannot top the table.</p>
              <p><span className="n-strong">Jobs done</span> counts work orders and inspections (move-out, move-in or any other) the technician completed, as AppWork
                counts the technician's completed tasks. AppWork keeps time on an inspection but does not give it to the portal, and gives only the day it was completed, so an inspection adds no hours and its wait is counted in whole days.</p>
              <p><span className="n-strong">Tenant waited</span> is the time from the work order being created (by the office or the tenant) to the technician
                completing it. <span className="n-strong">Job took</span> is from when the technician first pressed Start in the AppWork app to completing. Both are the
                typical job (the middle one), so a single job left over a weekend does not skew it.</p>
              <p><span className="n-strong">Hours worked</span> is counted day by day from when the technician’s timer ran in the AppWork app (Start to Stop),
                on every work order, finished or not: a day’s hours are the time timed that day, whichever job it was on and whenever the job was completed.
                Two jobs timed at once count once; a stretch that runs past midnight counts on each day for its part. Time added by hand counts on the day it was added.
                A timer left running more than {JOB_HOURS_CAP} hours is not counted, since it was not worked straight through; nor is time typed in over {JOB_HOURS_CAP} hours,
                until someone who can change the technicians’ hours accepts it as real time in the technician’s record. Work never timed in the app has no hours,
                and an inspection adds none (AppWork does not give its time to the portal).</p>
              <p><span className="n-strong">Job took</span> is separate: for each finished job, from the first Start to Complete.</p>
              <p><span className="n-strong">Last in the app</span> is when the technician was last active in the AppWork app, as AppWork’s own Technicians page has it (Last Activity there), whatever
                period is shown. It is read about every half hour{lastInApp.readAt ? `, last ${fmtDateTime(lastInApp.readAt)}` : ''}. It does not count in the ranking.</p>
              <p><span className="n-strong">Flagged</span>: more than {settings.openLimit} open work orders and inspections, or any open longer than {plural(settings.staleDays, 'day')}.
                Open counts are as of today, whatever period is shown. The limits are on <Link href="/compliance/setup">Setup</Link>.</p>
            </div>
          </CardBody>
        )}
        {/* Its own remembered order when unranked: a remembered sort on Rank would find no column and leave the list unsorted. */}
        <DataTable caption={ranked ? 'Technicians ranked' : 'Technicians, by jobs done'} stickyKey={ranked ? 'cm.tech.rank' : 'cm.tech.unranked'}
          rows={list} rowKey={(r) => r.name} columns={columns}
          defaultSort={ranked ? { key: 'rank', dir: 'asc' } : { key: 'completed', dir: 'desc' }} onRowClick={(r) => setOpen(r.name)} selected={(r) => r.name === open}
          totalsLabel={(rs) => `Total, ${plural(rs.length, 'technician')}`}
          empty={<Empty title={`No jobs were completed ${when}`}
            action={lastWorked && <Button size="sm" onClick={() => { setMode('day'); setAnchor(lastWorked.day); }}>Go to {wd(lastWorked.day)} {fmtDate(lastWorked.day)}</Button>}>
            {lastWorked ? `The last day before that with completed jobs was ${wd(lastWorked.day)} ${fmtDate(lastWorked.day)}, with ${plural(lastWorked.done, 'job')}.` : 'The portal has no completed jobs from before that either.'}
            {idle.length > 0 && ' The open work each technician has is in the list below.'}</Empty>} />
        {active.length > 0 && (
          <CardBody>
            <Footnote>Tenant waited and Job took are the typical job of the period; Not timed means none of the jobs was started in the AppWork app. Hours worked is the period’s total. Open now and Oldest open are as of today.
              Last in the app is when AppWork last had them active in its app{lastInApp.readAt ? `, read ${fmtDateTime(lastInApp.readAt)}` : ''}. The 12 weeks line is jobs done per week up to the end of the period.</Footnote>
          </CardBody>
        )}
      </Card>

      {idle.length > 0 && (
        <Card clip>
          <CardHead title={`Nothing completed ${when}\u00a0· ${plural(idle.length, 'technician')}`}
            sub={`${idleHours > 0 ? 'Hours worked are on jobs not finished in the period.' : `No timer ran in AppWork ${when} either.`} Open now and Oldest open are as of today. Click a technician to see their open work.`}
            actions={<Button size="sm" variant="ghost" aria-expanded={showIdle} onClick={() => setShowIdle(!showIdle)}>{showIdle ? 'Hide these' : 'Show these'}</Button>} />
          {showIdle && (
            <DataTable caption="Technicians with nothing completed" stickyKey="cm.tech.idle" rows={idleList} rowKey={(r) => r.name} columns={idleColumns}
              defaultSort={{ key: 'open', dir: 'desc' }} onRowClick={(r) => setOpen(r.name)} selected={(r) => r.name === open}
              totalsLabel={(rs) => `Total, ${plural(rs.length, 'technician')}`} />
          )}
        </Card>
      )}

      {openRow && (
        <TechRecord r={openRow} today={today} when={when} settings={settings} periodLabel={label(mode, period, yesterday)} period={period} lastInApp={lastInAppText(lastInApp.at[openRow.name], today)}
          data={here && 'open' in here ? { open: here.open[openRow.name] ?? [], done: here.done[openRow.name] ?? [] } : null}
          error={here && 'error' in here ? here.error : null} onClose={() => setOpen(null)} canAccept={canAccept}
          onChanged={() => { setDetails((m) => { const n = { ...m }; delete n[pkey]; return n; }); setReread((x) => x + 1); }} />
      )}
    </Page>
  );
}

function TechRecord({ r, today, data, error: err, when, settings, periodLabel, period, lastInApp, onClose, canAccept, onChanged }: {
  lastInApp: { day: string; time: string | null };
  r: TechRow; today: string; data: { open: TechOrder[]; done: TechOrder[] } | null; error: string | null; when: string;
  settings: TechSettings; periodLabel: string; period: Period; onClose: () => void; canAccept: boolean; onChanged: () => void;
}) {
  const { run, busy } = useRun();
  /* Time typed in by hand over the cap, on the days of the period: not counted unless someone with Edit
     accepts it as real time (owner, Dec 3 2026: "leave the typed in by hand hours as is, but add the
     option to accept that time as real time and include it"). */
  type Typed = { key: string; order: TechOrder; start: number; minutes: number; at: string; accepted: boolean };
  const typed: Typed[] = data ? [...data.open, ...data.done].flatMap((o) => (o.spans ?? [])
    .filter((sp) => sp.length === 3 && sp[1] > JOB_HOURS_CAP * 60)
    .map((sp) => ({ key: `${o.id}:${sp[0]}`, order: o, start: sp[0], minutes: sp[1], at: new Date((sp[0] + sp[1]) * 60_000).toISOString(), accepted: sp[2] === 2 }))
    .filter((t) => { const d = nyDay(Date.parse(t.at)); return d >= period.from && d <= period.to; })) : [];
  const accept = (t: Typed, on: boolean) => void run(() => acceptTypedTime({ order_id: t.order.id, span_start: t.start, on })).then(({ ok }) => ok && onChanged());
  // Minutes his timers ran on a job in the period, as Hours worked counts them.
  const timed = (o: TechOrder) => (o.spans?.length ? dayMinutes(o.spans, period).minutes : 0);
  // Calendar days in New York, as the "Oldest open" column counts them, so the two always agree.
  const age = (iso: string | null) => waitingDays(iso, today);
  const where = (o: TechOrder) => `${o.property}${o.unit ? `\u00a0· ${o.unit}` : ''}`;
  // AppWork numbers work orders and inspections separately, so the number says which it is.
  const ref = (o: TechOrder) => (o.kind === 'inspection' ? `Inspection #${o.id}` : `Work order #${o.id}`);
  // The number opens it in AppWork, in a new tab (work orders at /orders, inspections at /inspections).
  const link = (o: TechOrder) => (
    <span className="n-sub"><a className="n-link" href={`https://admin.appworkco.com/${o.kind === 'inspection' ? 'inspections' : 'orders'}/${o.id}`}
      target="_blank" rel="noreferrer" aria-label={`${ref(o)}, open in AppWork`}>{ref(o)}</a></span>
  );
  const key = (o: TechOrder) => `${o.kind}-${o.id}`;
  const openCols: Column<TechOrder>[] = [
    { key: 'property', label: 'Where', sortValue: where, render: (o) => <><span className="n-strong">{where(o)}</span>{link(o)}</> },
    // No status: everything listed here is open and assigned to him.
    { key: 'category', label: 'What', render: (o) => <>{o.category || 'No category'}{o.description && <span className="n-sub">{o.description}</span>}</> },
    { key: 'created_at', label: 'Created', render: (o) => fmtDate(o.created_at) },
    { key: 'timed', label: `Worked ${when}`, kind: 'num', sortValue: timed, render: (o) => (timed(o) > 0 ? minutesText(timed(o)) : '0 min') },
    { key: 'waiting', label: 'Waiting', kind: 'num', sortValue: (o) => age(o.created_at), render: (o) => {
      const a = age(o.created_at);
      return a != null && a > settings.staleDays ? <Badge tone="warn">{plural(a, 'day')}</Badge> : a != null ? plural(a, 'day') : 'not known';
    } },
  ];
  const doneCols: Column<TechOrder>[] = [
    { key: 'property', label: 'Where', sortValue: where, render: (o) => <><span className="n-strong">{where(o)}</span>{link(o)}</> },
    { key: 'category', label: 'What', render: (o) => o.category || 'No category' },
    { key: 'completed_at', label: 'Completed', render: (o) => fmtDate(o.completed_at) },
    { key: 'wait', label: 'Tenant waited', kind: 'num', sortValue: (o) => (o.created_at && o.completed_at ? Date.parse(o.completed_at) - Date.parse(o.created_at) : null),
      render: (o) => { const h = o.created_at && o.completed_at ? (Date.parse(o.completed_at) - Date.parse(o.created_at)) / 3_600_000 : null; return hoursText(h == null ? null : Math.round(h * 10) / 10); } },
    { key: 'timed', label: `Timed ${when}`, kind: 'num', sortValue: timed, render: (o) => (timed(o) > 0 ? minutesText(timed(o)) : '0 min') },
    // How long the job took, start to complete: shown beside its hours, not added into them (owner, Dec 3 2026).
    /* A job with no start time says so in two words: a long phrase here, in a number column that never wraps, pushed
       the column past the drawer's right edge (owner, Dec 22 2026). The footnote under the table says why. */
    { key: 'work_minutes', label: 'Start to complete', kind: 'num', render: (o) => (o.work_minutes != null ? minutesText(o.work_minutes)
      : <span className="n-muted">Not timed</span>) },
  ];
  // With nothing timed on any open job in the period, no column of noughts.
  const shownOpenCols = data?.open.some((o) => timed(o) > 0) ? openCols : openCols.filter((c) => c.key !== 'timed');
  /* Every day of the period up to today, a day with nothing timed included: that is the day someone asks about. */
  const last = period.to < today ? period.to : today;
  const days = daysBetween(period.from, last) >= 1
    ? Array.from({ length: daysBetween(period.from, last) + 1 }, (_, i) => addDays(period.from, i)).map((day) => ({ day, minutes: r.byDay[day] ?? 0 })) : [];
  const dayCols: Column<{ day: string; minutes: number }>[] = [
    { key: 'day', label: 'Day', sortValue: (d) => d.day, render: (d) => fmtDate(d.day, { weekday: true }) },
    { key: 'minutes', label: 'Hours worked', kind: 'num', sortValue: (d) => d.minutes, render: (d) => (d.minutes > 0 ? `${(d.minutes / 60).toFixed(1)} h` : <span className="n-muted">Nothing timed</span>) },
  ];
  return (
    <Drawer wide onClose={onClose} title={r.name} context={`Technician\u00a0· ${periodLabel}`}
      footer={<Button onClick={onClose}>Close</Button>}>
      {r.flags.length > 0 && (
        <Alert tone="stop" title="Flagged: too much open work" action={{ href: '/compliance/setup', label: 'See the limits' }}>
          {r.flags.join('. ')}.{r.oldestOpenDays != null && ` The oldest has waited ${plural(r.oldestOpenDays, 'day')}.`} The limits: over {settings.openLimit} open,
          or any open longer than {plural(settings.staleDays, 'day')}.
        </Alert>
      )}
      <Figures label={`${r.name} in figures`} items={[
        { label: 'Rank', value: r.rank ?? 'Not ranked', word: r.rank == null, sub: r.rank != null ? `Places added up: ${r.score}` : `Under ${plural(settings.minToRank, 'job')} done` },
        { label: 'Jobs done', value: r.completed, sub: `Completed ${when}` },
        { label: 'Hours worked', value: `${(r.hours ?? 0).toFixed(1)} h`, sub: [r.openHours > 0 ? `${r.openHours.toFixed(1)} h on jobs not finished yet` : 'When the timers ran, day by day',
          r.hoursLeftOut ? `${plural(r.hoursLeftOut, 'timer')} left running, not counted` : ''].filter(Boolean).join('; ') },
        { label: 'Open now', value: r.open, tone: r.open > settings.openLimit ? 'stop' : undefined, sub: r.oldestOpenDays != null ? `Oldest ${plural(r.oldestOpenDays, 'day')}` : 'Nothing open' },
        { label: 'Last in the app', value: lastInApp.day, word: true, sub: lastInApp.time ? `${lastInApp.time}, in the AppWork app` : lastInApp.day === 'Never' ? 'AppWork has no activity in its app' : 'AppWork has no technician by this name' },
      ]} />
      {err && <Alert tone="stop" title="This technician's work orders and inspections could not be read">{err}</Alert>}
      {!data && !err && <Skeleton lines={4} />}
      {days.length > 1 && (
        <section className="n-stack tight" aria-labelledby="t-days">
          <h3 id="t-days" className="n-h3">Hours by day</h3>
          <DataTable caption="Hours worked each day" rows={days} rowKey={(d) => d.day} columns={dayCols} compact defaultSort={{ key: 'day', dir: 'asc' }}
            empty={<Empty title="No days in this period" />} />
        </section>
      )}
      {typed.length > 0 && (
        <section className="n-stack tight" aria-labelledby="t-typed">
          <h3 id="t-typed" className="n-h3">Time typed in by hand, over {JOB_HOURS_CAP} hours&nbsp;· {typed.length}</h3>
          <p className="n-sub n-m0">Typed in the app rather than timed, so it says how long, not when. It is not counted unless it is accepted as real time{canAccept ? '' : ' by someone who can change the technicians’ hours'}.</p>
          <DataTable caption="Time typed in by hand over the cap" rows={typed} rowKey={(t) => t.key} compact defaultSort={{ key: 'at', dir: 'asc' }} columns={[
            { key: 'where', label: 'Where', sortValue: (t) => where(t.order), render: (t) => <><span className="n-strong">{where(t.order)}</span>{link(t.order)}</> },
            { key: 'at', label: 'Typed in', kind: 'date', sortValue: (t) => t.at, render: (t) => fmtDateTime(t.at) },
            { key: 'minutes', label: 'Time typed', kind: 'num', sortValue: (t) => t.minutes, render: (t) => minutesText(t.minutes) },
            { key: 'state', label: 'Counted', sortValue: (t) => (t.accepted ? 1 : 0), render: (t) => (t.accepted
              ? <Badge tone="ok">Accepted, counted</Badge> : <Badge tone="warn">Not counted</Badge>) },
            ...(canAccept ? [{ key: 'act', label: 'Change', noSort: true, render: (t: Typed) => (
              <Button size="sm" busy={busy} onClick={() => accept(t, !t.accepted)}>{t.accepted ? 'Stop counting it' : 'Accept as worked'}</Button>) } as Column<Typed>] : []),
          ]} />
        </section>
      )}
      {data && <>
        <section className="n-stack tight" aria-labelledby="t-done">
          <h3 id="t-done" className="n-h3">Done {when}&nbsp;· {data.done.length}</h3>
          <DataTable caption="Work orders and inspections done" stickyKey="cm.tech.done" rows={data.done} rowKey={key} columns={doneCols} compact
            empty={<Empty title="None done" />} />
          {data.done.some((o) => o.work_minutes == null) && <p className="n-sub">
            Not timed: the job was never started in the AppWork app, or it is an inspection, which AppWork keeps no start time for.</p>}
        </section>
        <section className="n-stack tight" aria-labelledby="t-open">
          <h3 id="t-open" className="n-h3">Open now&nbsp;· {data.open.length}</h3>
          <DataTable caption="Open work orders and inspections" stickyKey="cm.tech.open" rows={data.open} rowKey={key} columns={shownOpenCols} compact
            defaultSort={{ key: 'waiting', dir: 'desc' }} attention={(o) => (age(o.created_at) ?? 0) > settings.staleDays}
            empty={<Empty ok title="Nothing open" />} />
        </section>
      </>}
    </Drawer>
  );
}
