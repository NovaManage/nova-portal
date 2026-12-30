'use client';

import ListingSection, { LeasingFilter, ListedCell, ReservedNotice, leasingMatch, listedSort } from '@/components/unit-listing/ListingSection';
import { listingKey, type BrokerChoice, type Listing } from '@/lib/unit-listing';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRun } from '@/lib/useRun';
import ReadLine, { NotYet, ReadFailed, type RunInfo } from '@/components/compliance/ReadLine';
import { linkInspection, setMoveOutReason } from '@/lib/compliance-actions';
import {
  EVICTION_LABEL, INSPECTION_LABEL, REASONS, REASON_LABEL, TENANCY_BUCKETS, actionDue, addDays, daysBetween, inspectionTone,
  tenancyBucket, tenancyText, type Reason,
} from '@/lib/compliance-core';
import type { InspLite, MoveOut } from '@/lib/compliance-data';

import {
  Alert, Badge, BarList, Button, Card, CardBody, CardHead, Chip, DataTable, DatePicker, DL, Drawer, Empty, Field, Figures, Footnote, Icon, LinkButton, Money,
  Page, PageHead, PropertyFilter, Seg, Tabs, TextButton, Timeline, Toolbar, fmtDate, plural, usePropertyPick, useSticky, type BarItem, type Column, type Tone,
} from '@/components/ui';
import { groupNamesOf, matchesPick, NO_PICK, type Foundation } from '@/lib/property-foundation';
import { dtf } from '@/lib/dates';

/** A note quoted from Rent Manager often carries its own quote marks: ours replace them, never double them. */
const unquote = (t: string) => String(t).trim().replace(/^["“”']+|["“”']+$/g, '');

/*
 * Two questions, two tabs.
 *  Inspections — was the process followed for every move-out? AppWork's move-out inspection
 *  created, assigned to a technician, and done within the days set on Setup; and done properly:
 *  every item checked, the charges found, approved. Most behind first.
 *  Why they left — the reasons, how long they stayed, and the short stays to hold against the
 *  leasing, by property and month by month.
 * A move-out opens in a panel beside the list (not under its row), with Previous and Next, so
 * the list stays where it was. Inspections are never work orders: no work orders show here.
 */

const nyDay = (iso: string | null | undefined) => (iso ? dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso)) : null);
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '0%');
/** The middle value (the average of the two middle ones when there are an even number). */
const median = (xs: number[]) => { if (!xs.length) return null; const t = [...xs].sort((a, b) => a - b), m = Math.floor(t.length / 2); return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2; };
/** An eviction, everywhere on this page (the tag on a row, the figure, by property, month by month): the reason
    is Eviction. That is the contest rule (closed as Evicted, or left while a case was open) less those whose notes
    give another reason, and as a person may set it. One definition, so every eviction figure agrees. */
const isEviction = (r: MoveOut) => r.reason === 'eviction';
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const appworkUrl = (id: number) => `https://admin.appworkco.com/inspections/${id}`;
/** The portfolio group a move-out's property is in, if any. */
const portfolioOf = (r: MoveOut) => r.portfolio;
const place = (r: MoveOut) => `${r.property}${r.unit ? `\u00a0· ${r.unit}` : ''}`;
/** Every day from one to the other, for the date range's calendars. */
const everyDay = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 20_000; d = addDays(d, 1)) out.push(d);
  return out;
};
/** One tone for one state, wherever its pill shows: "Assigned, not done" is blue in every list, never red in
    one and blue in the next. How late it is has its own badge ("N days overdue"), in How it was done. */
const stateTone = (s: MoveOut['status']): Tone => (inspectionTone({ state: s.state, overdue: 0 }));
/** Why they left, in words read from the notes, unless it only restates the reason: an eviction read from the
    case in Rent Manager carries a stock line ("Eviction case in Rent Manager"), which the reason Eviction
    beside it already says. Reasons read from the notes (and every other reason) keep the tenant's words. */
const evidenceOf = (r: MoveOut) => (r.reason === 'eviction' && r.reason_auto === 'eviction' ? null : r.reason_evidence);

const URGENCY_RANK = { late: 0, act: 1, watch: 2, ok: 3 } as const;

type Range = '60' | 'month' | 'last' | '365' | 'all' | 'dates';
/* Date range (owner, Dec 10 2026): any two days, beside the set ranges. */
const RANGES: Array<{ key: Range; label: string }> = [
  { key: '60', label: '60 days' }, { key: 'month', label: 'This month' }, { key: 'last', label: 'Last month' },
  { key: '365', label: '12 months' }, { key: 'all', label: 'Every move-out' }, { key: 'dates', label: 'Date range' },
];
const isDay = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
type Show = 'all' | 'action' | 'none' | 'unassigned' | 'assigned' | 'done' | 'late';

function rangeOf(r: Range, today: string, dates?: { from: string; to: string }): { from: string; to: string } {
  if (r === 'dates' && dates && isDay(dates.from) && isDay(dates.to)) return dates.from <= dates.to ? dates : { from: dates.to, to: dates.from };
  if (r === '60') return { from: addDays(today, -60), to: today };
  if (r === '365') return { from: addDays(today, -365), to: today };
  if (r === 'all') return { from: '0000-01-01', to: today };
  const first = `${today.slice(0, 7)}-01`;
  if (r === 'month') return { from: first, to: today };
  const lastEnd = addDays(first, -1);
  return { from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd };
}

/** Someone has to do something: no inspection, nobody on it, overdue, or done with items left unchecked. */
/* The one rule for "Needs action" (lib/compliance-core), as the menu, Today and Home count it. The
   page's list already leaves out what hasn't happened and units let again (but the one open now). */
const needsAction = (m: MoveOut) => actionDue(m.status);
/** The process was missed: done after the days allowed, or still not done past them. */
const missed = (m: MoveOut) => !neverEmpty(m) && (m.status.onTime === false || (m.status.state !== 'done' && m.status.state !== 'scheduled' && m.status.overdue > 0));
/** The next tenant was already in when this lease was closed: the unit was never empty, so no inspection was missed. */
const neverEmpty = (m: MoveOut) => !!m.reoccupied_on && m.reoccupied_on < m.move_out;
/** The unit has a new tenant: the inspection question is past, so it is not on the Inspections tab. */
const isLet = (r: MoveOut, today: string) => !!r.reoccupied_on && r.reoccupied_on <= today;

export default function MoveOutsView({ rows: raw, foundation, today, inspectDays, good, last, canRefresh, canMark, initialShow, initialTab, initialOpen, listings, brokers, canList }: {
  rows: MoveOut[]; foundation: Foundation; today: string; inspectDays: number; good: RunInfo; last: RunInfo;
  /** How each vacated unit is listed for leasing, keyed by its Rent Manager location and UnitID (owner, Dec 29 2026). */
  listings: Record<string, Listing>; brokers: BrokerChoice[]; canList: boolean;
  canRefresh: boolean; canMark: boolean; initialShow: Show; initialTab: 'inspections' | 'why'; initialOpen?: string | null;
}) {
  /* Each move-out's portfolio is the portfolio group its property is in (owner, Dec 15 2026: portfolios
     come from the property groups, not a list kept in the code). */
  const rows = useMemo(() => raw.map((r) => ({ ...r, portfolio: groupNamesOf(foundation, r.property_id).portfolios.join(', ') })), [raw, foundation]);
  const [tab, setTab] = useSticky<'inspections' | 'why'>('cm.mo.tab', initialTab);
  // Opened on one move-out (from search or Today): a range wide enough to show it. A move-out
  // older than the last 60 days would otherwise land on a list without it.
  const [range, setRange] = useSticky<Range>('cm.mo.range', '60');
  const [dates, setDates] = useSticky('cm.mo.dates', { from: addDays(today, -30), to: today });
  // The property filter every module shares (location, portfolio, group, property; owner, Dec 15 2026).
  const [pick, setPick, picked] = usePropertyPick('cm.mo');
  const [q, setQ] = useSticky('cm.mo.q', '');
  const [show, setShow] = useSticky<Show>('cm.mo.show', initialShow);
  // Listed for leasing or not, reserved, shared with brokers (owner, Dec 30 2026).
  const [leasingPick, setLeasingPick] = useSticky('cm.mo.leasing', '');
  const listingFor = (r: MoveOut) => (r.reoccupied_on ? null : listings[listingKey(r.location_id, r.rm_unit_id)] ?? null);
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);

  // A link's own instructions (?show, ?tab, ?open) win over what the session remembered.
  // The address as the page was opened, read once (React runs effects twice in development, and the
  // address is rewritten in between).
  const firstUrl = useRef<string | null>(null);
  useEffect(() => {
    const u = new URL(firstUrl.current ??= window.location.href);
    if (u.searchParams.get('show') === 'action') setShow('action');
    if (u.searchParams.get('tab') === 'why') setTab('why');
    else if (u.searchParams.has('open') || u.searchParams.has('show')) setTab('inspections');
    if (initialOpen) {
      const hit = rows.find((r) => r.key === initialOpen);
      if (hit && hit.move_out < rangeOf('60', today).from) setRange('all');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The tab and the open move-out are kept in the address, so a link or a reload shows the same.
  useEffect(() => {
    const u = new URL(window.location.href);
    if (tab === 'why') u.searchParams.set('tab', 'why'); else u.searchParams.delete('tab');
    if (open) u.searchParams.set('open', open); else u.searchParams.delete('open');
    u.searchParams.delete('show');
    window.history.replaceState(null, '', u.toString());
  }, [tab, open]);

  const { from, to } = rangeOf(range, today, dates);
  // The search, then the property filter, which counts its own choices from what the search leaves.
  const searched = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => !t || `${r.tenant} ${r.property} ${r.unit ?? ''} ${r.manager ?? ''} ${r.inspection?.assigned_to ?? ''}`.toLowerCase().includes(t));
  }, [rows, q]);
  const placeRows = useMemo(() => searched.map((r) => r.property_id), [searched]);
  const scoped = useMemo(() => searched.filter((r) => matchesPick(foundation, r.property_id, pick) && (!leasingPick || leasingMatch(listingFor(r), leasingPick))),
    [searched, foundation, pick, leasingPick, listings]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every day from the first move-out read to today can be picked for the date range.
  const pickable = useMemo(() => everyDay(rows[rows.length - 1]?.move_out ?? addDays(today, -365), today), [rows, today]);
  const past = scoped.filter((r) => r.move_out >= from && r.move_out <= to);
  const coming = scoped.filter((r) => r.move_out > today && r.move_out <= addDays(today, 30));
  const firstDay = from === '0000-01-01' ? rows[rows.length - 1]?.move_out : from;

  // The order the open record's Previous and Next follow: the list it was opened from, as shown.
  const [order, setOrder] = useState<string[]>([]);
  const openRow = open ? rows.find((r) => r.key === open) ?? null : null;
  // Opened from a link, the record follows the move-outs in the range, most behind first.
  const seq = open && order.includes(open) ? order
    : [...past].sort((a, b) => URGENCY_RANK[a.status.urgency] - URGENCY_RANK[b.status.urgency] || a.move_out.localeCompare(b.move_out)).map((r) => r.key);
  const at = open ? seq.indexOf(open) : -1;

  return (
    <Page template="list">
      <PageHead title="Move-out inspections"
        lede={rows.length ? takeaway(past.filter((r) => !isLet(r, today)), today, inspectDays, rangeLabel(range, from, to), Boolean(q.trim() || picked)) : 'Nothing read yet.'}
        short={rows.length ? `Each inspection is due within ${plural(inspectDays, 'day')} of the move-out.` : undefined}
        actions={<ReadLine good={good} last={last} canRefresh={canRefresh} />} />
      <ReadFailed good={good} last={last} />

      {!rows.length ? <NotYet canRefresh={canRefresh} error={last?.status === 'failed' ? last.error : null} /> : <>
        <Tabs label="Move-outs" idPrefix="mo" value={tab} onChange={setTab}
          items={[{ key: 'inspections', label: 'Inspections' }, { key: 'why', label: 'Why they left' }]} />

        <Toolbar end={<span className="n-sub">Moved out {fmtDate(firstDay)} to {fmtDate(to)}</span>}>
          <div className="n-search">
            <Icon name="search" />
            <input className="n-input" type="search" placeholder="Tenant, property, unit, technician" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search move-outs" />
          </div>
          <Seg label="Moved out" items={RANGES} value={range} onChange={(r) => {
            // Picking Date range starts from the range shown, so the list doesn't jump.
            if (r === 'dates' && range !== 'dates') setDates({ from: firstDay && firstDay > '0000-01-01' ? firstDay : from, to });
            setRange(r);
          }} />
          {range === 'dates' && <>
            <DatePicker label="Moved out from" value={dates.from} available={pickable} onChange={(d) => setDates({ ...dates, from: d })} text={`From ${fmtDate(dates.from)}`} />
            <DatePicker label="Moved out to" value={dates.to} available={pickable} onChange={(d) => setDates({ ...dates, to: d })} text={`To ${fmtDate(dates.to)}`} />
          </>}
          <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={pick} onChange={setPick} />
          <LeasingFilter value={leasingPick} onChange={setLeasingPick} />
          {(picked || leasingPick) && <TextButton onClick={() => { setPick(NO_PICK); setLeasingPick(''); }}>Clear filters</TextButton>}
        </Toolbar>

        <div role="tabpanel" id={`mo-panel-${tab}`} aria-labelledby={`mo-${tab}`} className="n-stack loose">
          {tab === 'inspections'
            ? <Inspections rows={past} coming={coming} today={today} inspectDays={inspectDays} show={show} setShow={setShow} listingFor={listingFor}
                openKey={open} onOpen={(k, list) => { setOrder(list); setOpen(k); }} />
            : <WhyTheyLeft rows={past} today={today} openKey={open} onOpen={(k, list) => { setOrder(list); setOpen(k); }} />}
        </div>
      </>}

      {openRow && (
        <MoveOutRecord key={openRow.key} r={openRow} canMark={canMark} listing={openRow.reoccupied_on ? null : listings[listingKey(openRow.location_id, openRow.rm_unit_id)] ?? null}
          brokers={brokers} canList={canList} inspectDays={inspectDays} today={today}
          onClose={() => setOpen(null)}
          prev={at > 0 ? () => setOpen(seq[at - 1]) : null}
          next={at >= 0 && at < seq.length - 1 ? () => setOpen(seq[at + 1]) : null}
          position={at >= 0 ? `${at + 1} of ${seq.length}` : null} />
      )}
    </Page>
  );
}

/** The range picked, as the intro sentence names it. */
function rangeLabel(r: Range, from: string, to: string) {
  if (r === 'dates') return `from ${fmtDate(from)} to ${fmtDate(to)}`;
  if (r === 'all') return 'since the first move-out read';
  if (r === '60') return 'in the last 60 days';
  if (r === '365') return 'in the last 12 months';
  if (r === 'month') return 'this month';
  return `in ${new Date(`${from}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })}`;
}

/** One sentence on where things stand, over the range picked: the same move-outs the figures below count. */
function takeaway(rows: MoveOut[], today: string, inspectDays: number, when: string, filtering = false) {
  const recent = rows.filter((r) => r.move_out <= today);
  const none = recent.filter((r) => r.status.state === 'none').length;
  const un = recent.filter((r) => r.status.state === 'unassigned').length;
  const late = recent.filter((r) => r.status.state !== 'done' && r.status.overdue > 0).length;
  const rule = `Each inspection should be done within ${plural(inspectDays, 'day')} of the move-out.`;
  // With a search or a filter on, nothing shown means nothing matched, not that nobody moved out.
  if (!recent.length) return filtering ? `No move-outs ${when} match the search or filters. ${rule}` : `No move-outs ${when}. ${rule}`;
  if (!none && !un && !late) return `Every move-out ${when} followed the process. ${rule}`;
  const bits = [none && `${plural(none, 'move-out')} with no inspection in AppWork`, un && `${plural(un, 'inspection')} nobody is assigned to`,
    late && `${plural(late, 'move-out')} past ${plural(inspectDays, 'day')} and not inspected`].filter(Boolean);
  return `${when[0].toUpperCase()}${when.slice(1)}: ${bits.join(', ')}. ${rule}`;
}

/* ============================================================ inspections */

const SHOW_LABEL: Record<Show, string> = {
  all: 'Every move-out', action: 'Needs action', none: 'No inspection', unassigned: 'Not assigned', assigned: 'Assigned, not done', done: 'Inspected', late: 'Not on time',
};

function Inspections({ rows, coming, today, inspectDays, show, setShow, openKey, onOpen, listingFor }: {
  rows: MoveOut[]; coming: MoveOut[]; today: string; inspectDays: number; show: Show; setShow: (s: Show) => void;
  listingFor: (r: MoveOut) => Listing | null;
  openKey: string | null; onOpen: (k: string, list: string[]) => void;
}) {
  const let_ = rows.filter((r) => r.move_out <= today && isLet(r, today) && r.key !== openKey).length;
  // A unit let again drops out of the list, except the one open now.
  const moved = rows.filter((r) => r.move_out <= today && (!isLet(r, today) || r.key === openKey));
  const count = (f: (r: MoveOut) => boolean) => moved.filter(f).length;
  const filtered = moved.filter((r) => show === 'all' || (show === 'action' ? needsAction(r) : show === 'late' ? missed(r) : r.status.state === show));
  // Most behind first; the list's order is what Previous and Next follow.
  const sorted = useMemo(() => [...filtered].sort((a, b) => URGENCY_RANK[a.status.urgency] - URGENCY_RANK[b.status.urgency] || a.move_out.localeCompare(b.move_out)), [filtered]);

  const done = moved.filter((r) => r.status.state === 'done');
  const onTime = done.filter((r) => r.status.onTime).length;
  const withAction = done.filter((r) => (actionItems(r.inspection) ?? 0) > 0);
  const actionTotal = withAction.reduce((a, r) => a + (actionItems(r.inspection) ?? 0), 0);
  const medLag = median(done.map((r) => r.status.toDone).filter((x): x is number => x != null));
  const toggle = (s: Show) => setShow(show === s ? 'all' : s);
  const nAction = count(needsAction), nNone = count((r) => r.status.state === 'none'), nUn = count((r) => r.status.state === 'unassigned');

  return <>
    <Figures label="Show move-outs" items={[
      { label: 'Needs action', value: nAction, tone: nAction ? 'stop' : undefined, onClick: () => toggle('action'), pressed: show === 'action',
        sub: `${nNone} not in AppWork\u00a0· ${nUn} not assigned\u00a0· ${nAction - nNone - nUn} overdue` },
      { label: 'No inspection', value: nNone, onClick: () => toggle('none'), pressed: show === 'none', sub: 'Not created in AppWork' },
      { label: 'Not assigned', value: nUn, onClick: () => toggle('unassigned'), pressed: show === 'unassigned', sub: 'In AppWork, no technician on it' },
      { label: 'Assigned, not done', value: count((r) => r.status.state === 'assigned'), onClick: () => toggle('assigned'), pressed: show === 'assigned', sub: 'A technician has it' },
      { label: `Not within ${plural(inspectDays, 'day')}`, value: count(missed), onClick: () => toggle('late'), pressed: show === 'late',
        sub: `${pct(onTime, done.length)} of those inspected were on time${medLag == null ? '' : `; typically ${plural(medLag, 'day')}`}` },
      { label: 'Inspected', value: done.length, onClick: () => toggle('done'), pressed: show === 'done',
        sub: `${pct(done.length, moved.length)} of ${moved.length}\u00a0· ${actionTotal} action items found in ${withAction.length}` },
    ]} />

    <Card>
      <CardHead title={show === 'all' ? `${plural(sorted.length, 'move-out')}` : `${SHOW_LABEL[show]}: ${plural(sorted.length, 'move-out')}`}
        sub={<>Click a move-out to see its inspection and why the tenant left.{let_ > 0 ? ` ${plural(let_, 'unit')} let again since the move-out ${let_ === 1 ? 'is' : 'are'} past the question and not shown.` : ''}</>}
        actions={show !== 'all' ? <Chip onRemove={() => setShow('all')} removeLabel="Show every move-out">{SHOW_LABEL[show]}</Chip> : null} />
      <DataTable caption="Move-outs and their inspections" stickyKey="cm.mo.inspections" rows={sorted} rowKey={(r) => r.key}
        columns={moveOutColumns(today, inspectDays, false, listingFor)} pageSize={50}
        onRowClick={(r) => onOpen(r.key, sorted.map((x) => x.key))}
        selected={(r) => r.key === openKey} attention={(r) => r.status.urgency === 'late'}
        empty={<Empty ok={show === 'action'} title={show === 'action' ? 'Nothing needs doing' : 'No move-outs here'}>
          {show === 'action' ? 'Every move-out here followed the process.' : 'Try another range, or clear the filters.'}</Empty>} />
    </Card>

    {coming.length > 0 && (
      <Card>
        <CardHead title={`Moving out in the next 30 days\u00a0· ${coming.length}`} sub="The inspection should be in AppWork and assigned before the keys come back." />
        <DataTable caption="Moving out in the next 30 days" stickyKey="cm.mo.coming" rows={coming} rowKey={(r) => r.key}
          defaultSort={{ key: 'moved', dir: 'asc' }} columns={moveOutColumns(today, inspectDays, true, listingFor)}
          onRowClick={(r) => onOpen(r.key, coming.map((x) => x.key))} selected={(r) => r.key === openKey} />
      </Card>
    )}
  </>;
}

function moveOutColumns(today: string, inspectDays: number, upcoming: boolean, listingFor?: (r: MoveOut) => Listing | null): Column<MoveOut>[] {
  return [
    { key: 'status', label: 'Inspection', sortValue: (r) => URGENCY_RANK[r.status.urgency] * 1e8 + Number(r.move_out.replaceAll('-', '')),
      render: (r) => <>
        <Badge tone={upcoming && !r.inspection ? 'neutral' : stateTone(r.status)}>{upcoming && !r.inspection ? 'Not opened yet' : INSPECTION_LABEL[r.status.state]}</Badge>
        <span className="n-sub">{r.inspection?.assigned_to ?? (r.inspection ? 'Nobody assigned' : 'Not in AppWork')}</span>
      </> },
    { key: 'tenant', label: 'Tenant', sortValue: (r) => r.tenant, render: (r) => <>
      <span className="n-strong">{r.tenant}</span>
      {/* Eviction is said once, in Why they left; a transfer is tagged only when that column gives another reason. */}
      {r.transfer && r.reason !== 'transfer' && <span className="n-sub"><Badge tone="teal">Transfer</Badge></span>}
    </> },
    { key: 'unit', label: 'Unit', sortValue: (r) => `${r.property} ${r.unit ?? ''}`, render: (r) => <>
      {place(r)}<span className="n-sub">{[portfolioOf(r), r.unit_type].filter(Boolean).join('\u00a0· ')}</span></> },
    { key: 'moved', label: upcoming ? 'Moving out' : 'Moved out', width: 120, sortValue: (r) => r.move_out, render: (r) => <>
      {fmtDate(r.move_out)}<span className="n-sub">{r.months != null ? `after ${tenancyText(r.months)}` : 'move-in unknown'}</span></> },
    { key: 'how', label: upcoming ? 'When' : 'How it was done', sortValue: (r) => (r.status.state === 'done' ? r.status.toDone : daysBetween(r.move_out, today) + 1000),
      render: (r) => <HowCell r={r} upcoming={upcoming} inspectDays={inspectDays} today={today} /> },
    // Listed for leasing or not, and the move-in when it is reserved (owner, Dec 30 2026), after How it was done; nothing for a unit let again.
    ...(listingFor ? [{ key: 'listed', label: 'Listed', sortValue: (r: MoveOut) => listedSort(listingFor(r)),
      render: (r: MoveOut) => (r.reoccupied_on ? <span className="n-sub">Let again</span> : <ListedCell listing={listingFor(r)} today={today} />) }] : []),
    { key: 'why', label: 'Why they left', sortValue: (r) => REASON_LABEL[r.reason], render: (r) => <>
      {REASON_LABEL[r.reason]}{r.reason_set ? ' (set by hand)' : ''}
      {r.reason_note ? <span className="n-sub">{r.reason_note}</span> : evidenceOf(r) ? <span className="n-sub n-said">“{unquote(evidenceOf(r)!)}”</span> : null}
    </> },
  ];
}

/** How it was done, in one cell: when, against the days allowed, and whether every item was checked. */
function HowCell({ r, upcoming, inspectDays, today }: { r: MoveOut; upcoming?: boolean; inspectDays: number; today: string }) {
  const s = r.status, i = r.inspection;
  if (upcoming) return <>in {plural(daysBetween(today, r.move_out), 'day')}</>;
  if (s.state === 'done') {
    return <>
      {s.toDone === 0 ? 'Same day' : `${plural(s.toDone ?? 0, 'day')} after`}{s.onTime ? '' : <> <Badge tone="warn">over {inspectDays}</Badge></>}
      <span className="n-sub">{actionText(i)}{i?.cost_cents ? <>&nbsp;· <Money value={i.cost_cents / 100} /> charges</> : ''}{i?.approved ? '\u00a0· approved' : ''}</span>
    </>;
  }
  return <>
    {s.overdue > 0 ? <Badge tone="stop">{plural(s.overdue, 'day')} overdue</Badge> : <span>due {fmtDate(s.dueBy)}</span>}
    <span className="n-sub">{plural(daysBetween(r.move_out, today), 'day')} since the move-out</span>
  </>;
}

/** Items marked for work: all the items less those marked "no action". */
const actionItems = (i: InspLite | null) => (i?.items != null && i.no_action != null ? Math.max(0, i.items - i.no_action) : null);
const actionText = (i: InspLite | null) => {
  const a = actionItems(i);
  return a == null ? 'items not read' : a === 0 ? `no action items (of ${i!.items})` : `${plural(a, 'action item')} of ${i!.items}`;
};

/* ------------------------------------------------------------ the record */

/** One move-out, in a panel beside the list: the process, the inspection, and why the tenant left (which may be set here). */
function MoveOutRecord({ r, canMark, inspectDays, today, onClose, prev, next, position, listing, brokers, canList }: {
  r: MoveOut; canMark: boolean; inspectDays: number; today: string; onClose: () => void;
  listing: Listing | null; brokers: BrokerChoice[]; canList: boolean;
  prev: (() => void) | null; next: (() => void) | null; position: string | null;
}) {
  const { run, busy } = useRun();
  const [reason, setReason] = useState<string>(r.reason_set ?? '');
  const [note, setNote] = useState(r.reason_note ?? '');
  const dirty = reason !== (r.reason_set ?? '') || note !== (r.reason_note ?? '');
  const i = r.inspection, s = r.status;
  const save = () => run(() => setMoveOutReason({ location_id: r.location_id, lease_id: r.lease_id, reason: reason || null, note }));
  const others = r.unit_inspections.filter((o) => o.id !== r.inspection?.id);
  const upcoming = r.move_out > today;

  const steps = [
    r.notice_date ? { when: fmtDate(r.notice_date), what: 'Notice given' } : null,
    { when: fmtDate(r.move_out), what: upcoming ? 'Moves out' : 'Moved out', who: r.move_in ? `Moved in ${fmtDate(r.move_in)}; stayed ${tenancyText(r.months)}` : 'Move-in unknown' },
    { when: i ? fmtDate(nyDay(i.created_at)) : '', what: i ? 'Inspection created in AppWork' : 'No inspection in AppWork yet',
      who: i ? `${s.toCreate ? `${plural(s.toCreate, 'day')} after the move-out` : 'By the move-out'}\u00a0· ${i.template}` : undefined },
    i ? { when: '', what: i.assigned_to ? `Assigned to ${i.assigned_to}` : 'Nobody assigned yet' } : null,
    { when: i?.completed_at ? fmtDate(nyDay(i.completed_at)) : '', what: s.state === 'done' ? 'Inspected' : 'Not inspected yet',
      who: s.state === 'done' ? `${plural(s.toDone ?? 0, 'day')} after the move-out${s.onTime ? ', on time' : `, over the ${inspectDays} allowed`}`
        : isLet(r, today) ? 'Not needed: the unit is lived in'
        : s.overdue > 0 ? `${plural(s.overdue, 'day')} overdue (due ${fmtDate(s.dueBy)})` : `Due by ${fmtDate(s.dueBy)}` },
  ].filter(Boolean) as Array<{ when: string; what: string; who?: string }>;

  const caseFact = r.eviction === 'no' ? 'No eviction case' : `${EVICTION_LABEL[r.eviction]}${r.eviction_detail ? `: ${r.eviction_detail}` : ''}`;
  const caseNote = r.eviction !== 'no' && !isEviction(r) ? `Not counted as an eviction: the reason is “${REASON_LABEL[r.reason]}”.`
    : isEviction(r) && r.eviction === 'no' ? 'Counted as an eviction because the reason was set to Eviction.' : null;

  return (
    <Drawer wide onClose={onClose} title={r.tenant}
      context={<>{place(r)}{portfolioOf(r) ? <>&nbsp;· {portfolioOf(r)}</> : null}{position ? `\u00a0· ${position}` : ''}</>}
      note={canMark ? (r.set_at ? `Reason last set ${fmtDate(r.set_at)}` : 'You can change the reason again at any time.') : undefined}
      footer={<>
        <Button onClick={prev ?? undefined} disabled={!prev}><Icon name="arrowLeft" size={14} />Previous</Button>
        <Button onClick={next ?? undefined} disabled={!next}>Next<Icon name="arrowRight" size={14} /></Button>
        {canMark && <Button variant="primary" onClick={save} disabled={!dirty} busy={busy}>Save the reason</Button>}
      </>}>
      <div className="n-row">
        <Badge tone={upcoming && !i ? 'neutral' : stateTone(s)}>{upcoming && !i ? 'Not opened yet' : INSPECTION_LABEL[s.state]}</Badge>
        {isEviction(r) && <Badge tone="rose">Eviction</Badge>}
        {r.transfer && <Badge tone="teal">Transfer</Badge>}
        {isLet(r, today) && <Badge>{neverEmpty(r) ? 'Lived in since' : 'Let again'} {fmtDate(r.reoccupied_on)}</Badge>}
      </div>
      <ReservedNotice listing={listing} />

      {s.state !== 'done' && isLet(r, today) && (
        <Alert tone="info" title="No inspection needed now">
          Rent Manager has another tenant in this unit since {fmtDate(r.reoccupied_on)}{neverEmpty(r) ? `, before this lease was given its move-out of ${fmtDate(r.move_out)}` : ''}.
        </Alert>
      )}
      {s.state !== 'done' && !upcoming && !isLet(r, today) && s.overdue > 0 && (
        <Alert tone="stop" title={`${plural(s.overdue, 'day')} overdue`}>
          {i ? (i.assigned_to ? `${i.assigned_to} has the inspection but has not completed it.` : 'The inspection is in AppWork but nobody is assigned to it.')
            : 'There is no move-out inspection in AppWork for this unit. Create it in AppWork and assign a technician.'}
        </Alert>
      )}

      <section className="n-stack tight" aria-labelledby="mo-process">
        <h3 id="mo-process" className="n-h3">The process</h3>
        <Timeline items={steps} />
      </section>

      <section className="n-stack tight" aria-labelledby="mo-insp">
        <div className="n-row between">
          <h3 id="mo-insp" className="n-h3">The inspection</h3>
          {i && <LinkButton size="sm" href={appworkUrl(i.id)} target="_blank" rel="noreferrer">Open in AppWork<Icon name="external" size={14} /></LinkButton>}
        </div>
        {i ? <DL items={[
          { label: 'Template', value: `${i.template || 'Inspection'} #${i.id}${r.linked ? ' (linked by hand)' : ''}` },
          { label: 'Status', value: i.state === 'completed' ? 'Completed' : i.assigned_to ? 'Open, assigned' : 'Open, not assigned' },
          { label: 'Technician', value: `${i.assigned_to ?? 'Nobody'}${i.completed_by && i.completed_by !== i.assigned_to ? `; completed by ${i.completed_by}` : ''}` },
          { label: 'Action items', value: actionItems(i) == null ? 'Not read' : `${actionItems(i)} of ${i.items ?? 0} ${i.items === 1 ? 'item needs' : 'items need'} action` },
          { label: 'Charges found', value: i.has_charges || i.cost_cents ? <Money value={(i.cost_cents ?? 0) / 100} /> : 'None' },
          { label: 'Approved', value: i.approved ? 'Yes' : 'Not yet' },
        ]} /> : <p className="n-sub">No move-out inspection in AppWork for {r.unit ?? 'this unit'}.</p>}
        {(others.length > 0 || r.linked) && (
          <div className="n-stack tight">
            {others.length > 0 && <>
              <span className="n-label">Other move-out inspections at this unit</span>
              <ul className="n-list">
                {others.map((o) => (
                  <li key={o.id}>
                    <span><span className="n-strong">#{o.id} {o.template}</span>
                      <span className="n-sub">&nbsp;· created {fmtDate(nyDay(o.created_at))}&nbsp;· {o.state === 'completed' ? `done ${fmtDate(nyDay(o.completed_at))}` : 'open'}&nbsp;· {o.assigned_to ?? 'nobody assigned'}</span></span>
                    {canMark && <Button size="sm" disabled={busy}
                      onClick={() => run(() => linkInspection({ location_id: r.location_id, lease_id: r.lease_id, inspection_id: o.id }))}>This is the one for this move-out</Button>}
                  </li>
                ))}
              </ul>
            </>}
            {canMark && r.linked && <div><Button size="sm" variant="ghost" disabled={busy}
              onClick={() => run(() => linkInspection({ location_id: r.location_id, lease_id: r.lease_id, inspection_id: null }))}>Go back to the portal’s own match</Button></div>}
          </div>
        )}
      </section>

      {/* Listing the unit for leasing once it is vacated (owner, Dec 29 2026); a unit let again since has nothing to list. */}
      {!r.reoccupied_on && <section className="n-stack tight" aria-labelledby="mo-listing-h">
        <h3 id="mo-listing-h" className="n-h3">Leasing</h3>
        <ListingSection id="mo-listing" bare listing={listing} brokers={brokers} canList={canList} where={{ from: 'move_outs', locationId: r.location_id, leaseId: r.lease_id }} />
      </section>}

      <section className="n-stack tight" aria-labelledby="mo-why">
        <h3 id="mo-why" className="n-h3">Why they left</h3>
        <DL items={[
          { label: 'Read from Rent Manager’s notes', value: <>{REASON_LABEL[r.reason_auto]}{r.reason_evidence && <span className="n-sub n-said"> “{unquote(r.reason_evidence)}”</span>}</> },
          { label: 'Manager', value: r.manager || 'Not recorded' },
          { label: 'Eviction case', value: <>{caseFact}{caseNote && <span className="n-sub">{caseNote}</span>}</> },
          r.transfer && { label: 'Transfer', value: 'Signed a new lease in another Nova unit right after.' },
        ]} />
        {canMark ? (
          <div className="n-form-grid">
            <Field label="Reason" htmlFor="mo-reason" hint="Leave it as read from the notes unless you know better.">
              <select id="mo-reason" className="n-select" value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">As read from the notes ({REASON_LABEL[r.reason_auto]})</option>
                {REASONS.map((k) => <option key={k} value={k}>{REASON_LABEL[k]}</option>)}
              </select>
            </Field>
            <Field label="Note" htmlFor="mo-note" optional hint="What the tenant said, what went wrong in leasing.">
              <textarea id="mo-note" className="n-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        ) : r.reason_note ? <p>{r.reason_note}</p> : null}
      </section>

      {r.notes.length > 0 && (
        <section className="n-stack tight" aria-labelledby="mo-notes">
          <h3 id="mo-notes" className="n-h3">Rent Manager’s notes</h3>
          <Timeline items={r.notes.slice(-5).reverse().map((n) => ({ when: fmtDate(n.date, { year: false }), what: n.text, who: n.category }))} />
        </section>
      )}
    </Drawer>
  );
}



/* ============================================================ why they left */

type PropRow = { property: string; n: number; ev: number; early: number; med: number | null };

function WhyTheyLeft({ rows, today, openKey, onOpen }: { rows: MoveOut[]; today: string; openKey: string | null; onOpen: (k: string, list: string[]) => void }) {
  const [pick, setPick] = useSticky<string | null>('cm.mo.whypick', null);
  const all = rows.filter((r) => r.move_out <= today);
  const transfers = all.filter((r) => r.transfer).length;
  const left = all.filter((r) => !r.transfer);
  const evs = left.filter(isEviction);
  const evClosed = evs.filter((r) => r.eviction === 'eviction').length;
  const evCase = evs.filter((r) => r.eviction === 'during_case').length;
  const early = left.filter((r) => r.months != null && r.months < 12);
  const medStay = median(left.map((r) => r.months).filter((x): x is number => x != null));

  const byReason: BarItem[] = REASONS.filter((k) => k !== 'transfer').map((k) => ({ key: k, label: REASON_LABEL[k], n: left.filter((r) => r.reason === k).length,
    // Category hues, not state: rose where the tenancy went wrong, slate where the unit or building did.
    tone: ((['eviction', 'nonpayment', 'skipped', 'lease_violation'] as Reason[]).includes(k) ? 'rose' : (['conditions', 'neighbors'] as Reason[]).includes(k) ? 'slate' : k === 'unknown' ? 'mute' : 'ink') as BarItem['tone'] }))
    .filter((x) => x.n).sort((a, b) => (a.key === 'unknown' ? 1 : b.key === 'unknown' ? -1 : b.n - a.n));
  const byStay: BarItem[] = TENANCY_BUCKETS.map((b) => ({ key: b.key, label: b.label, n: left.filter((r) => tenancyBucket(r.months) === b.key).length,
    tone: (b.key === 'lt6' ? 'stop' : b.key === '6to12' ? 'warn' : 'ink') as BarItem['tone'] }));

  const props: PropRow[] = useMemo(() => {
    const m = new Map<string, MoveOut[]>();
    for (const r of left) (m.get(r.property) ?? m.set(r.property, []).get(r.property)!).push(r);
    return [...m.entries()].map(([p, rs]) => ({ property: p, n: rs.length, ev: rs.filter(isEviction).length,
      early: rs.filter((r) => r.months != null && r.months < 12).length, med: median(rs.map((r) => r.months).filter((x): x is number => x != null)) }));
  }, [left]);

  const months: BarItem[] = useMemo(() => {
    const m = new Map<string, { ev: number; other: number }>();
    for (const r of left) { const k = r.move_out.slice(0, 7); const v = m.get(k) ?? { ev: 0, other: 0 }; if (isEviction(r)) v.ev++; else v.other++; m.set(k, v); }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([k, v]) => ({
      key: k, label: monthName(k), n: v.ev + v.other, parts: [{ n: v.ev, tone: 'rose' as const }, { n: v.other, tone: 'ink' as const }],
      note: v.ev ? plural(v.ev, 'eviction') : undefined,
    }));
  }, [left]);

  const listed = pick ? left.filter((r) => r.reason === pick || tenancyBucket(r.months) === pick) : early;
  const pickLabel = pick ? (REASON_LABEL[pick as Reason] ?? TENANCY_BUCKETS.find((b) => b.key === pick)?.label) : null;
  const togglePick = (k: string) => setPick(pick === k ? null : k);

  if (!left.length) return <Card><Empty title="No move-outs in this period">Try a longer range.</Empty></Card>;
  const listCols: Column<MoveOut>[] = [
    { key: 'tenant', label: 'Tenant', render: (r) => <span className="n-strong">{r.tenant}</span> },
    { key: 'unit', label: 'Unit', sortValue: (r) => `${r.property} ${r.unit ?? ''}`, render: (r) => <>{place(r)}{r.unit_type && <span className="n-sub">{r.unit_type}</span>}</> },
    { key: 'move_in', label: 'Moved in', render: (r) => fmtDate(r.move_in) },
    { key: 'move_out', label: 'Moved out', render: (r) => fmtDate(r.move_out) },
    { key: 'months', label: 'Stayed', kind: 'num', render: (r) => tenancyText(r.months) },
    { key: 'why', label: 'Why they left', sortValue: (r) => REASON_LABEL[r.reason], render: (r) => <>{REASON_LABEL[r.reason]}{r.reason_set ? ' (set by hand)' : ''}
      {r.reason_note ? <span className="n-sub">{r.reason_note}</span> : evidenceOf(r) ? <span className="n-sub n-said">“{unquote(evidenceOf(r)!)}”</span> : null}</> },
    { key: 'manager', label: 'Manager', render: (r) => r.manager ?? 'Not recorded' },
  ];
  const propCols: Column<PropRow>[] = [
    { key: 'property', label: 'Property' },
    { key: 'n', label: 'Moved out', kind: 'num', total: 'sum' },
    { key: 'ev', label: 'Evictions', kind: 'num', total: 'sum' },
    { key: 'early', label: 'Within a year', kind: 'num', total: 'sum', render: (p) => `${p.early}\u00a0· ${pct(p.early, p.n)}` },
    { key: 'med', label: 'Median stay', kind: 'num', render: (p) => tenancyText(p.med) },
  ];

  return <>
    <Figures label="Why they left, in figures" items={[
      { label: 'Moved out', value: left.length, sub: transfers ? `${plural(transfers, 'transfer')} to another Nova unit left out` : 'Transfers are left out' },
      { label: 'Evictions', value: pct(evs.length, left.length), tone: evs.length / left.length > 0.3 ? 'stop' : undefined,
        sub: `${evs.length} of ${left.length}: ${evClosed} closed as Evicted, ${evCase} left while a case was open${evs.length - evClosed - evCase ? `, ${evs.length - evClosed - evCase} set by hand` : ''}` },
      { label: 'Left within a year', value: pct(early.length, left.length), tone: early.length / left.length > 0.25 ? 'stop' : early.length ? 'warn' : undefined,
        onClick: () => setPick(null), pressed: !pick, sub: `${plural(early.length, 'short stay')}, listed below` },
      { label: 'Median stay', value: tenancyText(medStay), sub: 'From move-in to move-out' },
    ]} />

    {/* Why and how long: a pair of equals, side by side from 1600px (CMP-04). */}
    <div className="n-pair-wide even">
      <Card>
        <CardHead title="Why they left" sub="Rose: the tenancy went wrong. Slate: the unit or building. Click a reason to list those move-outs." />
        <CardBody>
          <BarList label="Why they left" items={byReason} onPick={togglePick} picked={pick} />
          {byReason.some((b) => b.key === 'unknown') && <Footnote>“Not recorded”: no note in Rent Manager says why. Open the move-out and set it.</Footnote>}
        </CardBody>
      </Card>
      <Card>
        <CardHead title="How long they stayed" sub="A tenant gone within a year is a question for the leasing: screening, expectations, the unit." />
        <CardBody><BarList label="How long they stayed" items={byStay} onPick={togglePick} picked={pick} /></CardBody>
      </Card>
    </div>

    <Card>
      <CardHead title={pick ? `${pickLabel}\u00a0· ${listed.length}` : `Short stays, for the leasing review\u00a0· ${listed.length}`}
        sub={pick ? 'Shortest stay first. Click a move-out to open it.' : 'Everyone who left within twelve months of moving in, shortest first. Click one to open it.'}
        actions={pick ? <Button size="sm" onClick={() => setPick(null)}>Back to short stays</Button> : null} />
      <DataTable caption="Move-outs listed for the leasing review" stickyKey="cm.mo.why" rows={listed} rowKey={(r) => r.key} columns={listCols}
        defaultSort={{ key: 'months', dir: 'asc' }} onRowClick={(r) => onOpen(r.key, listed.map((x) => x.key))} selected={(r) => r.key === openKey}
        pageSize={50} empty={<Empty title="Nobody left within a year in this period" />} />
    </Card>

    {/* By property beside Month by month from 1600px: the table keeps a measure instead of
        running across the frame, and the short card is not left alone on a row (CMP-04, CMP-05). */}
    <div className="n-pair-wide">
      <Card clip>
        <CardHead title="By property" sub="Evictions counted as in the figure above." />
        <DataTable caption="Move-outs by property" stickyKey="cm.mo.byprop" rows={props} rowKey={(p) => p.property} columns={propCols} cards={false} compact
          defaultSort={{ key: 'n', dir: 'desc' }} pageSize={25} totalsLabel={(rs) => `Total, ${plural(rs.length, 'property', 'properties')}`} />
      </Card>
      <Card>
        <CardHead title="Month by month" sub="Rose: evictions. Ink: everyone else. Newest month first." />
        <CardBody><BarList label="Move-outs month by month" items={months} share={false} /></CardBody>
      </Card>
    </div>
  </>;
}
