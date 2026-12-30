'use client';

import { usePoll } from '@/lib/usePoll';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRun } from '@/lib/useRun';
import {
  addCrew, addItemToAppWork, addUnit, assignInspectionInAppWork, boardPulse, bringUnitBack, changeItemInAppWork, importVacantsSheet, refreshBoard, saveWeek, setUnitAside, setUnitWeek, savePlan, setCrewActive,
} from '@/lib/compliance-make-ready-actions';
import ListingSection, { LeasingFilter, ListedCell, ReservedNotice, leasingMatch, listedSort } from '@/components/unit-listing/ListingSection';
import { listingKey, type BrokerChoice, type Listing } from '@/lib/unit-listing';
import { PLAN_STATUSES, PLAN_STATUS_LABEL, PRIORITIES, addDays, mondayOf, priorityLabel, statusWord, weekDays, weekUnits, type PlanStatus } from '@/lib/compliance-make-ready-core';
import type { Board, BoardItem, BoardUnit, Crew } from '@/lib/compliance-make-ready-data';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Dialog, Disclosure, DL, Drawer, Empty, Field, Figures, Footnote, Freshness, Icon, LinkButton, Mark,
  Menu, MultiSelect, Page, PageHead, Pills, PropertyFilter, Switch, Tabs, TextButton, Timeline, Toolbar, fmtDate, fmtDateTime, plural, usePropertyPick, useSticky, type Column, type MenuItem,
} from '@/components/ui';
import { matchesPick, NO_PICK, PICK_ADDRESS, pickFromNames, pickIsEmpty, pickNames, type PropertyPick } from '@/lib/property-foundation';

/*
 * Three tabs over one board.
 *  Units — the units being turned this week (owner, Dec 3 2026: the week is planned, and the list opens on
 *  its units; every vacant unit is one press away), the ones that need someone first: moved in with work still open,
 *  no items 24 hours after the inspection, behind schedule. A unit opens in a panel beside the list
 *  with its items as AppWork holds them, open first, one line each (who it is assigned to in AppWork, its
 *  day, when it was done), each item's history folded until wanted; then the plan.
 *  Week plan — where a week is planned (owner, Dec 3 2026): the week's units, each with its scope of work
 *  one click away, picked with Pick the week's units; then the crews down the side and the days across,
 *  Monday to Saturday, for those units: who is where. One place for the week, not a button and a tab.
 *  Crews — the crews the operations lead and Ivan give whole units to (a crew takes a unit's turnover, never a
 *  single task). They live in the portal only.
 * Items are AppWork's: a change here is sent to AppWork, then the card is read back.
 */

type Tab = 'units' | 'week' | 'crews';
type Show = 'turning' | 'vacant' | 'to_turn' | 'waiting' | 'attention' | 'moved_in' | 'no_items' | 'late' | 'ready' | 'aside' | 'all';
/* AppWork's board. It can't be opened on one unit: its page keeps its search on screen only (tried
   Nov 18 2026: ?search= does nothing), so the page says which unit to search for beside the link. */
const APPWORK_BOARD = 'https://admin.appworkco.com/make_ready';
const wd = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
const place = (u: BoardUnit) => u.card?.property_name ?? (u.plan.loc ? `${u.plan.loc} (from the sheet)` : u.scope.propertyName ?? 'Not on AppWork’s board');
/** Who is in the unit, as Rent Manager has it. */
const RM_WORDS: Record<string, string> = { vacant: 'Vacant', reserved: 'Vacant, held for an applicant', occupied: 'Lived in', off: 'Not for rent (a unit status)' };
const serious = (u: BoardUnit) => u.flags.some((f) => f.tone === 'stop');
/** Where a unit's move-out inspection stands in AppWork, for a unit waiting for it. */
const waitingWords = (u: BoardUnit) => {
  // Move-outs' answer first: the card can carry a cancelled inspection, or none, while the real one is open.
  const st = u.moveOut ? u.moveOut.state ?? '' : u.card?.inspection_status ?? '';
  if (/open|progress|sched/i.test(st)) return 'is open there, not done yet';
  if (/cancel/i.test(st)) return 'was cancelled there';
  if (/complete/i.test(st)) return 'on the card was done for the last tenant, not this move-out';
  return 'has not been made there yet';
};
/** The move-out inspection's id in AppWork: the one Move-outs matched, else the card's. */
const inspectionId = (u: BoardUnit) => (u.moveOut ? u.moveOut.inspectionId : u.card?.inspection_id ?? null);
const asideWords = (u: BoardUnit) => (u.plan.set_aside_until ? `Set aside until ${fmtDate(u.plan.set_aside_until, { year: false })}` : 'Set aside');
/** A vacant unit: nobody lives in it, whether it is still to turn, ready or set aside, as Rent Manager counts (owner, Dec 30 2026). */
const vacantNow = (u: BoardUnit) => !u.gone && !u.livedIn;
/** Vacant and still to turn (one let with work open has its own list). */
const toTurn = (u: BoardUnit) => turning(u) && !u.livedIn;
/** Still to turn: not ready, or let with work still open. A unit lived in that came from the sheet or by hand is not followed,
    and one set aside for later waits off the list. */
const turning = (u: BoardUnit) => !u.gone && !u.setAside && (!u.ready || u.flags.some((f) => f.key === 'moved_in'));
/** Being turned: picked for this week, or carried over from last week not finished, and still on the
    board; one finished this week stays on the week's list, shown Ready. */
const thisWeek = (u: BoardUnit) => u.thisWeek && !u.gone && !u.setAside;

const SHOWS = ['turning', 'vacant', 'to_turn', 'waiting', 'attention', 'moved_in', 'no_items', 'late', 'ready', 'aside', 'all'] as const;
const isShow = (v: string | null): v is Show => !!v && (SHOWS as readonly string[]).includes(v);

export default function MakeReadyView({ board, today, canEdit, canRefresh, canTasks, connected, writesOn, initialOpen, initialTab, initialShow, initialCrew, initialQ,
  initialLocation, initialPortfolio, initialProperty, initialGroup, initialTasks, listings, brokers, canList }: {
  board: Board; today: string; canEdit: boolean; canRefresh: boolean; canTasks: boolean; connected: boolean; writesOn: boolean;
  /** How each unit is listed for leasing, keyed by its Rent Manager location and UnitID; the brokers to share it with; whether the person may list it. */
  listings: Record<string, Listing>; brokers: BrokerChoice[]; canList: boolean;
  initialOpen: number | null; initialTab: Tab | null; initialShow: string | null; initialCrew: string | null; initialQ: string | null;
  initialLocation: string | null; initialPortfolio: string | null; initialProperty: string | null; initialGroup: string | null;
  /** Open tasks to show units by (?task=Paint,Clean). */
  initialTasks: string[] | null;
}) {
  const { crews, state, foundation } = board;
  const router = useRouter();
  const [tab, setTab] = useSticky<Tab>('cm.mr.tab', initialTab ?? 'units');
  const [show, setShow] = useSticky<Show>('cm.mr.show', isShow(initialShow) ? initialShow : 'turning');
  // The crew is kept by name in the address (a link a person can read), by id on the page.
  const crewIdOf = (name: string | null) => (name ? crews.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id ?? '' : '');
  const [crewPick, setCrewPick] = useSticky('cm.mr.crew', crewIdOf(initialCrew));
  // Listed for leasing or not, reserved, shared with outside brokers (owner, Dec 30 2026: "add new filters to accommodate the new stuff").
  const [leasingPick, setLeasingPick] = useSticky<'' | 'listed' | 'not_listed' | 'reserved' | 'brokers'>('cm.mr.leasing', '');
  const [q, setQ] = useSticky('cm.mr.q', initialQ ?? '');
  /* Location, portfolio, group and property: the one property filter every module shares (owner, Dec 15
     2026), kept by name in the address (several joined by "|"), by id on the page. */
  const fromAddress = (): PropertyPick => pickFromNames(foundation, { locations: initialLocation, portfolios: initialPortfolio, groups: initialGroup, properties: initialProperty });
  const [pick, setPick] = usePropertyPick('cm.mr');
  /* Open tasks (owner, Dec 10 2026): only the units with any of the chosen tasks still to do, to see
     where a trade is needed. Kept by name, in the address too. */
  const [tasks, setTasks] = useSticky<string[]>('cm.mr.tasks', initialTasks ?? []);
  /* The whole board follows it: the counts, the list, the week plan and the crews. A part counts under its property. */
  const units = board.units.filter((u) => matchesPick(foundation, u.propertyId, pick));
  const scoped = !pickIsEmpty(pick);
  const placeRows = useMemo(() => board.units.map((u) => u.propertyId), [board.units]);
  const [open, setOpen] = useState<number | null>(initialOpen);
  const [adding, setAdding] = useState(false);
  // The week shown on the Week plan tab (its Monday), and whether its units are being picked.
  const [weekShown, setWeekShown] = useSticky('cm.mr.week', mondayOf(today));
  const [planning, setPlanning] = useState(false);
  const planWeek = () => { setTab('week'); setWeekShown(board.week.monday); setPlanning(true); };
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const { run, busy } = useRun();

  /* The filters are in the address, so a link or a refresh shows the same list; what the address
     says wins over what this tab remembered from earlier in the session (which useSticky loads
     after the first paint). An address that names any filter sets them all, so a link from Today
     (?show=no_items) never keeps a search typed earlier. */
  useEffect(() => {
    if (!(initialTab || initialShow || initialCrew || initialQ || initialLocation || initialPortfolio || initialProperty || initialGroup || initialTasks)) return;
    setTab(initialTab ?? 'units');
    setShow(isShow(initialShow) ? initialShow : 'turning');
    setCrewPick(crewIdOf(initialCrew));
    setQ(initialQ ?? '');
    setPick(fromAddress());
    setTasks(initialTasks ?? []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const u = new URL(window.location.href);
    const put = (k: string, v: string | null, dflt: string) => { if (v && v !== dflt) u.searchParams.set(k, v); else u.searchParams.delete(k); };
    put('tab', tab, 'units'); put('show', show, 'turning'); put('crew', crews.find((c) => c.id === crewPick)?.name ?? null, ''); put('q', q.trim(), '');
    for (const [k, d] of PICK_ADDRESS) put(k, pickNames(foundation, d, pick[d]), '');
    put('task', tasks.join(','), '');
    put('open', open != null ? String(open) : null, '');
    window.history.replaceState(null, '', u.toString());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, show, crewPick, q, open, pick, tasks]);

  /* AppWork sends no notice when its board changes, so while the page is open it asks every 20
     seconds (and once on opening) whether it changed; the server asks AppWork's change feed and reads
     the board only if so, and the page then shows the new read (owner, Nov 30 2026: as close to live
     as can be; it was every minute). */
  useEffect(() => {
    if (!connected) return;
    void boardPulse().then((r) => { if (r.ok && r.changed) router.refresh(); }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);
  // Then every 20 seconds, one question at a time, none while hidden (lib/usePoll).
  usePoll(async () => {
    const r = await boardPulse();
    if (r.ok && r.changed) router.refresh();
  }, 20_000, connected);

  const crewName = useMemo(() => new Map(crews.map((c) => [c.id, c.name])), [crews]);
  const live = units.filter(turning);
  const nVacant = units.filter(vacantNow).length, nToTurn = live.filter(toTurn).length;
  const week = units.filter(thisWeek);
  const has = (u: BoardUnit, k: string) => u.flags.some((f) => f.key === k);
  const flagged = (k: string) => live.filter((u) => has(u, k)).length;
  const nMoved = flagged('moved_in'), nNoItems = flagged('no_items'), nLate = flagged('late');
  const nAttention = live.filter(serious).length;
  const nReady = units.filter((u) => !u.gone && !u.setAside && u.ready && !has(u, 'moved_in')).length;
  const nAside = units.filter((u) => u.setAside && !u.gone).length;
  const nWaiting = live.filter((u) => u.waitingInspection).length;
  const toggle = (k: Show) => { setTab('units'); setShow(show === k ? 'turning' : k); };

  /* The tasks to choose from: those still open on some unit being turned, with how many units have
     each, most first; a task chosen earlier that no unit has open any more is dropped. */
  const taskItems = useMemo(() => {
    const n = new Map<string, number>();
    for (const u of units) if (turning(u)) for (const name of new Set(u.openNames)) n.set(name, (n.get(name) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ key: name, label: name, count }));
  }, [units]);
  const taskPick = tasks.filter((t) => taskItems.some((x) => x.key === t));
  const rows = units.filter((u) => {
    if (show === 'turning' && !thisWeek(u)) return false;
    if (show === 'vacant' && !vacantNow(u)) return false;
    if (show === 'to_turn' && !toTurn(u)) return false;
    if (show === 'waiting' && !(turning(u) && u.waitingInspection)) return false;
    if (show === 'attention' && !(turning(u) && serious(u))) return false;
    if ((show === 'moved_in' || show === 'no_items' || show === 'late') && !(turning(u) && has(u, show))) return false;
    if (show === 'ready' && (u.gone || u.setAside || turning(u))) return false;
    if (show === 'aside' && !(u.setAside && !u.gone)) return false;
    if (crewPick && u.plan.crew_id !== crewPick) return false;
    if (taskPick.length && !u.openNames.some((n) => taskPick.includes(n))) return false;
    if (leasingPick && !leasingMatch(listingOf(listings, u), leasingPick)) return false;
    const s = q.trim().toLowerCase();
    return !s || `${u.plan.unit_label} ${u.card?.property_name ?? ''} ${u.unitType ?? ''} ${u.plan.note ?? ''}`.toLowerCase().includes(s);
  });

  const order = [...rows].sort((a, b) => Number(a.gone) - Number(b.gone) || Number(serious(b)) - Number(serious(a)) || (a.plan.priority ?? 999) - (b.plan.priority ?? 999)
    || a.plan.unit_label.localeCompare(b.plan.unit_label, undefined, { numeric: true }));
  const idx = open == null ? -1 : order.findIndex((u) => u.plan.id === open);
  // A unit opened from a link still opens when the filters leave it out.
  const current = board.units.find((u) => u.plan.id === open) ?? null;

  /* The property filter narrows the whole board (the counts too), and sits in each tab's own
     toolbar, beside the list it narrows (owner, Dec 3 2026: closer to the register). */
  /* Full size, like the search and the drop-downs beside it, and the same as every other register's (it was the
     small size here, so the board's filters looked unlike the rest of the portal). */
  const placeFilter = <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={pick} onChange={setPick} />;
  const scopeBar = <>
    {placeFilter}
    {scoped && <TextButton onClick={() => setPick(NO_PICK)}>Clear filters</TextButton>}
  </>;
  // On the Units tab, Clear filters clears every filter in its bar, as on every other register.
  const filtering = scoped || !!q.trim() || !!crewPick || taskPick.length > 0 || !!leasingPick;
  const clearAll = () => { setQ(''); setCrewPick(''); setTasks([]); setLeasingPick(''); setPick(NO_PICK); };

  const refresh = async () => {
    setResult(null);
    const r = await refreshBoard();
    setResult(r.ok === false ? { ok: false, text: r.error } : { ok: true, text: 'Read just now.' });
    if (r.ok) await run(async () => r);
  };

  const readLine = state.read_at
    ? <>AppWork’s board last read {fmtDateTime(state.read_at)}{state.cards != null ? <>&nbsp;· {plural(state.cards, 'card')}</> : null}</>
    : 'AppWork’s board has not been read yet.';

  const columns: Column<BoardUnit>[] = [
    { key: 'unit', label: 'Unit', sortValue: (u) => u.plan.unit_label, render: (u) => (
      <div className="n-stack tight">
        <span className="n-strong">{u.plan.unit_label}</span>
        <span className="n-sub">{place(u)}</span>
      </div>) },
    { key: 'type', label: 'Unit type', sortValue: (u) => u.unitType, render: (u) => (u.unitType ?? <span className="n-sub">{u.card ? 'Not found in Rent Manager' : 'Not looked up yet'}</span>) },
    { key: 'status', label: 'Status', sortValue: (u) => (u.gone ? 'zz' : u.ready ? 'z' : u.plan.plan_status), render: (u) => (
      /* "Not started" is where every unit begins (two in three on the board), so it is left blank and the
         column shows what differs from it (owner, Nov 19 2026: a column that says the same on most rows says nothing). */
      <div className="n-row tight">
        {(u.ready || u.plan.plan_status !== 'not_started') && <Badge tone={u.ready ? 'ok' : u.plan.plan_status === 'on_hold' ? 'warn' : u.plan.plan_status === 'in_process' ? 'info' : 'neutral'}>{statusWord(u.ready, u.plan)}</Badge>}
        {u.waitingInspection && !u.gone && <Badge tone="warn">Waiting for the inspection</Badge>}
        {u.plan.leased && <Badge tone="teal">Leased</Badge>}
        {u.gone && <Badge>Lived in, not followed</Badge>}
        {u.setAside && <Badge tone="slate">{asideWords(u)}</Badge>}
        {/* Which units are this week's shows only where the list holds others too. */}
        {show !== 'turning' && thisWeek(u) && <Badge tone="info">This week</Badge>}
        {show === 'turning' && u.fromLastWeek && <Badge tone="info">From last week</Badge>}
      </div>) },
    /* Listed for leasing or not, and a reserved unit's move-in, the turn's deadline (owner, Dec 30 2026: "only listed or
       not, nothing more to it; if there's a move-in date add it to this column too"). */
    { key: 'listed', label: 'Listed', sortValue: (u) => listedSort(listingOf(listings, u)), render: (u) => <ListedCell listing={listingOf(listings, u)} today={today} /> },
    /* Priority has its own column: beside the status, a unit not started (its status left blank) read
       as if its status were its priority (owner, Nov 30 2026: 183-A9). */
    { key: 'priority', label: 'Priority', sortValue: (u) => u.plan.priority, render: (u) => (u.plan.priority != null
      ? <Badge tone={u.plan.priority === 1 ? 'stop' : u.plan.priority === 2 ? 'warn' : 'slate'}>{priorityLabel(u.plan.priority)}</Badge> : null) },
    { key: 'items', label: 'Items', sortValue: (u) => (u.counts.total - u.counts.na ? u.counts.done / (u.counts.total - u.counts.na) : -1), render: (u) => {
      const of = u.counts.total - u.counts.na;
      return of ? (
        <div className="n-stack tight">
          <span className="n-strong">{u.counts.done} of {of} done</span>
          {u.openNames.length > 0 && <span className="n-sub">Open: {u.openNames.join(', ')}</span>}
          <div className="n-progress" role="img" aria-label={`${u.counts.done} of ${of} items done`}>
            <span style={{ '--w': `${Math.round((u.counts.done / of) * 100)}%` } as React.CSSProperties} />
          </div>
        </div>) : null; // No items yet: blank here; "No items after 24 hours" says it where it matters.
    } },
    { key: 'crew', label: 'Crew', sortValue: (u) => (u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? null : null),
      render: (u) => (u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? 'A crew no longer listed' : null) },
    { key: 'next', label: 'Next day', kind: 'date', sortValue: (u) => u.nextDay, render: (u) => (u.nextDay
      ? <span className={u.nextDay < today ? 'n-tone-stop' : undefined}>{fmtDate(u.nextDay)}</span> : null) },
    { key: 'inspected', label: 'Inspected', kind: 'date', phoneHide: true, sortValue: (u) => u.plan.inspection_done_at,
      render: (u) => (u.plan.inspection_done_at ? fmtDate(u.plan.inspection_done_at) : null) },
    { key: 'needs', label: 'Needs attention', sortValue: (u) => u.flags.filter((f) => f.tone === 'stop').length * 10 + u.flags.length, render: (u) => (u.flags.length
      ? <div className="n-row tight">{u.flags.map((f) => <Badge key={f.key} tone={f.tone}>{f.label}</Badge>)}</div>
      : null) },
  ];

  return (
    <Page template="list">
      <PageHead title={`${plural(week.length, 'unit')} being turned this week`}
        lede={`The units planned for this week, from the move-out inspection to ready: the items in AppWork, which crew has them and when, and what is behind. ${plural(nVacant, 'vacant unit')} in all, ${nToTurn} still to turn.`}
        short="This week’s units, from the inspection to ready."
        actions={<>
          <Freshness line={readLine} warn={state.read_ok === false ? <>{state.error} The page shows the last good read.</> : undefined} result={result}
            action={canRefresh && connected ? <Button size="sm" onClick={refresh} busy={busy}>Refresh now</Button> : undefined} />
          {canEdit && <Button variant="primary" onClick={() => setAdding(true)} disabled={!board.others.length}>Add a unit</Button>}
        </>} />

      {!connected && <Alert tone="warn" title="AppWork’s board is not connected">The portal needs its AppWork sign-in (APPWORK_ADMIN_EMAIL and APPWORK_ADMIN_PASSWORD in Vercel) to read the board.</Alert>}
      {connected && canEdit && !writesOn && <Alert tone="info" title="Changes to items stay in the portal for now">
        Adding, scheduling and completing items is switched off on this deploy, so nothing is sent to AppWork. Plans and crews still save.</Alert>}
      {canEdit && !state.sheet_imported_at && state.read_ok && (
        <Alert tone="info" title="Bring in the operations lead’s sheet"
          action={{ label: busy ? 'Bringing it in…' : 'Bring in the sheet', onClick: () => { if (!busy) void run(() => importVacantsSheet()); } }}>
          The Vacants sheet of Nov 18 (Nova South, Carriage and SBM) comes onto the board once: each unit with its crew, status, leased and what was written, matched to its card in AppWork.
        </Alert>)}

      {board.units.length === 0 ? (
        <Card><Empty title="No unit is being turned yet">
          A unit comes onto the board by itself once its move-out inspection is done in AppWork.{canEdit ? ' You can also add one from AppWork’s board, or bring in the operations lead’s sheet.' : ''}
        </Empty></Card>
      ) : units.length === 0 ? (
        <Card>
          {scopeBar && <Toolbar>{scopeBar}</Toolbar>}
          <Empty title="No unit here">No unit on the board is at the places picked. Pick others, or press Clear filters.</Empty>
        </Card>
      ) : <>
        <Figures label="Show units" items={[
          { label: 'Needs attention', value: nAttention, tone: nAttention ? 'stop' : undefined, onClick: () => toggle('attention'),
            pressed: show === 'attention', sub: `${nMoved} moved in · ${nNoItems} no items · ${nLate} behind` },
          { label: 'Moved in, not finished', value: nMoved, tone: nMoved ? 'stop' : undefined, sub: 'A tenant is in and items are still open',
            onClick: () => toggle('moved_in'), pressed: show === 'moved_in' },
          { label: 'No items after 24 hours', value: nNoItems, tone: nNoItems ? 'stop' : undefined, sub: 'Inspected, nothing on the card yet',
            onClick: () => toggle('no_items'), pressed: show === 'no_items' },
          { label: 'Ready', value: nReady, onClick: () => toggle('ready'), pressed: show === 'ready',
            sub: 'Every item done, or marked ready in AppWork' },
        ]} />

        {!board.week.planned && <Alert tone="info" title={week.length ? 'This week is not planned yet' : 'No unit is planned for this week'}
          action={canEdit ? { label: 'Plan the week', onClick: planWeek } : undefined}>
          {week.length
            ? `Being turned shows last week’s ${plural(week.length, 'unit')} still not ready, carried over. Plan the week on the Week plan tab to add this week’s.`
            : `Being turned shows the units planned for the week. ${canEdit ? 'Plan the week on the Week plan tab to pick them' : 'Once the week is planned they show here'}; Every vacant unit shows them all now.`}
        </Alert>}

        <Tabs label="Make-ready board" idPrefix="mr" value={tab} onChange={setTab}
          items={[{ key: 'units', label: 'Units' }, { key: 'week', label: 'Week plan' }, { key: 'crews', label: 'Crews' }]} />

        {tab === 'units' && <Card>
          {/* The fields together on one row (the search, then the property filter in the order every register has it,
              then the crew and open tasks), the pills on their own below, so like shapes sit side by side (owner, Dec 3 2026). */}
          <Toolbar end={<span className="n-sub">{plural(rows.length, 'unit')}</span>}>
            <div className="n-search">
              <Icon name="search" />
              <input className="n-input" type="search" placeholder="Unit, property or note" aria-label="Find a unit" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {placeFilter}
            <select className="n-select" aria-label="Crew" value={crewPick} onChange={(e) => setCrewPick(e.target.value)}>
              <option value="">Every crew</option>
              {crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {taskItems.length > 0 && <MultiSelect size="md" label="Open tasks" all="Any open task" noun="tasks" value={taskPick} onChange={setTasks} items={taskItems} />}
            <LeasingFilter value={leasingPick} onChange={setLeasingPick} />
            {filtering && <TextButton onClick={clearAll}>Clear filters</TextButton>}
          </Toolbar>
          <Toolbar>
            <Pills label="Which units" value={show} onChange={setShow} items={[
              { key: 'turning', label: 'Being turned', count: week.length }, { key: 'vacant', label: 'Every vacant unit', count: nVacant },
              { key: 'to_turn', label: 'Still to turn', count: nToTurn },
              { key: 'waiting', label: 'Waiting for the inspection', count: nWaiting },
              { key: 'attention', label: 'Needs attention', count: nAttention },
              { key: 'moved_in', label: 'Moved in, not finished', count: nMoved }, { key: 'no_items', label: 'No items', count: nNoItems },
              { key: 'late', label: 'Behind', count: nLate }, { key: 'ready', label: 'Ready', count: nReady },
              { key: 'aside', label: 'Set aside', count: nAside }, { key: 'all', label: 'Every unit', count: units.length },
            ]} />
          </Toolbar>
          <DataTable columns={columns} rows={order} rowKey={(u) => String(u.plan.id)} onRowClick={(u) => setOpen(u.plan.id)}
            /* No row tint: a third of the units have a serious flag, so a tint marked no exception; the
               Needs attention column says it on the row (owner, Nov 19 2026). */
            selected={(u) => u.plan.id === open} stickyKey="cm.mr.sort" pageSize={100}
            caption="Units being turned" empty={show === 'turning' && !week.length
              ? <Empty title="No unit planned for this week">{canEdit ? 'Press Plan the week to pick the units the crews turn this week, or show every vacant unit.' : 'Show every vacant unit to see them all.'}</Empty>
              : <Empty title="No unit matches">Change the search, the places, the crew, the open tasks or which units to show, or press Clear filters.</Empty>} />
        </Card>}

        {tab === 'week' && <WeekPlan units={units} picks={board.picks} crews={crews} crewName={crewName} today={today} monday={weekShown} setMonday={setWeekShown}
          canEdit={canEdit} scopeBar={scopeBar} onPlan={() => setPlanning(true)} onOpen={(id) => setOpen(id)} />}
        {tab === 'crews' && <Crews crews={crews} units={live} canEdit={canEdit} scopeBar={scopeBar} />}

        <Footnote>Items, their days and whether they are done are AppWork’s: a change here is sent to AppWork and read back.
          Crews, status, priority, leased and notes are the portal’s own. A unit counts as moved in from Rent Manager’s move-in, else AppWork’s.</Footnote>
      </>}

      {/* Tasks change in AppWork only for someone who may (Change tasks in AppWork) and when writes are on. */}
      {current && <UnitRecord u={current} board={board} today={today} canEdit={canEdit} listing={listingOf(listings, current)} brokers={brokers} canList={canList} writesOn={writesOn && connected && canTasks} crewName={crewName}
        onClose={() => setOpen(null)} position={idx >= 0 ? `${idx + 1} of ${order.length}` : null}
        prev={idx > 0 ? () => setOpen(order[idx - 1].plan.id) : null}
        next={idx >= 0 && idx < order.length - 1 ? () => setOpen(order[idx + 1].plan.id) : null} />}
      {adding && <AddUnit board={board} onClose={() => setAdding(false)} />}
      {planning && <PlanWeek board={board} units={units} today={today} monday={weekShown < board.week.monday ? board.week.monday : weekShown}
        crewName={crewName} onClose={() => setPlanning(false)} />}
    </Page>
  );
}

/* ------------------------------------------------------------ the week */

/** A unit's state in words, for the week's lists. */
const stateBadges = (u: BoardUnit) => (
  <div className="n-row tight">
    {(u.ready || u.plan.plan_status !== 'not_started') && <Badge tone={u.ready ? 'ok' : u.plan.plan_status === 'on_hold' ? 'warn' : u.plan.plan_status === 'in_process' ? 'info' : 'neutral'}>{statusWord(u.ready, u.plan)}</Badge>}
    {u.waitingInspection && !u.gone && <Badge tone="warn">Waiting for the inspection</Badge>}
    {u.plan.leased && <Badge tone="teal">Leased</Badge>}
    {u.plan.priority != null && <Badge tone={u.plan.priority === 1 ? 'stop' : u.plan.priority === 2 ? 'warn' : 'slate'}>{priorityLabel(u.plan.priority)}</Badge>}
  </div>);

/**
 * A unit's scope of work, to decide whether to turn it this week (owner, Dec 3 2026: "to know which units
 * to pick when planning my week I need to see the scope of work and related details"): every task on its
 * AppWork card with who has it and its day, then the facts that weigh on it.
 */
function ScopeOfWork({ u, crewName, today }: { u: BoardUnit; crewName: Map<string, string>; today: string }) {
  const open = u.items.filter((i) => i.state === 'open');
  const done = u.items.filter((i) => i.state === 'done');
  const na = u.items.length - open.length - done.length;
  const vacant = u.card?.move_out_date ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${u.card.move_out_date.slice(0, 10)}T12:00:00Z`)) / 86_400_000)) : null;
  return (
    <div className="n-stack tight">
      {!u.card ? <p className="n-sub n-m0">Not on AppWork’s make-ready board, so it has no tasks there.</p>
        : !u.items.length ? <p className="n-sub n-m0">No tasks on its AppWork card yet: the work the inspection found has not been added.</p>
        : <>
          <p className="n-strong n-m0">{`Scope of work: ${plural(open.length, 'task')} open, ${done.length} done${na ? `, ${na} not needed` : ''}`}</p>
          {open.length > 0 && <ul className="n-list n-small">
            {open.map((i) => (
              <li key={i.item_id}><span>
                <span className="n-strong">{i.name}</span>
                <span className="n-sub">{[i.status, i.assignee ? `with ${i.assignee}` : 'nobody assigned', i.scheduled ? `on ${fmtDate(i.scheduled, { year: false })}` : 'no day yet']
                  .filter(Boolean).join(' · ')}</span>
              </span></li>))}
          </ul>}
          {done.length > 0 && <p className="n-sub n-m0">Done: {done.map((i) => i.name).join(', ')}.</p>}
        </>}
      <DL items={[
        { label: 'Moved out', value: u.card?.move_out_date ? `${fmtDate(u.card.move_out_date)}${vacant != null ? ` (vacant ${plural(vacant, 'day')})` : ''}` : 'Not recorded' },
        { label: 'Inspection done', value: u.plan.inspection_done_at
          ? <>{fmtDate(u.plan.inspection_done_at)}{inspectionId(u) ? <> · <a className="n-link" href={`https://admin.appworkco.com/inspections/${inspectionId(u)}`}
            target="_blank" rel="noreferrer">See it in AppWork</a></> : null}</>
          : u.waitingInspection ? `Not yet: it ${waitingWords(u)}` : 'Not recorded' },
        u.expectedMoveIn ? { label: 'Move-in AppWork expects', value: `${fmtDate(u.expectedMoveIn)}${u.expectedMoveIn < today ? ' (passed; still vacant)' : ''}` } : null,
        { label: 'Unit type', value: [u.unitType, u.card?.floor_plan].filter(Boolean).join(' · ') || 'Not known' },
        u.card?.reno_type ? { label: 'Renovation', value: u.card.reno_type } : null,
        { label: 'Crew', value: u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? 'A crew no longer listed' : 'Nobody yet' },
        u.plan.note ? { label: 'Note', value: u.plan.note } : null,
        u.card?.aw_note ? { label: 'Note in AppWork', value: u.card.aw_note } : null,
      ]} />
    </div>
  );
}

/**
 * The Week plan tab: the week's units (picked, and last week's not finished, carried over), each with its
 * scope of work, and then the crews' days for them. A week is picked here, with Pick the week's units.
 */
function WeekPlan({ units, picks, crews, crewName, today, monday, setMonday, canEdit, scopeBar, onPlan, onOpen }: {
  units: BoardUnit[]; picks: Board['picks']; crews: Crew[]; crewName: Map<string, string>; today: string; monday: string; setMonday: (m: string) => void;
  canEdit: boolean; scopeBar: React.ReactNode; onPlan: () => void; onOpen: (id: number) => void;
}) {
  const days = weekDays(monday);
  const thisMonday = mondayOf(today);
  const byId = new Map(units.map((u) => [u.plan.id, u]));
  const wk = weekUnits(picks, monday, (id) => byId.get(id)?.finished ?? true);
  const mine = units.filter((u) => wk.ids.has(u.plan.id) && !u.gone && !u.setAside);
  const [shown, setShown] = useState<Set<number>>(new Set());
  const flip = (id: number) => setShown((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  type Cell = { unit: BoardUnit; items: BoardItem[] };
  type Row = { id: string; name: string; byDay: Map<string, Cell[]>; unplanned: Cell[]; late: Cell[] };
  const rows: Row[] = [...crews.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name })), { id: '', name: 'No crew yet' }].map((c) => {
    const byDay = new Map<string, Cell[]>(days.map((d) => [d, []]));
    const unplanned: Cell[] = [], late: Cell[] = [];
    for (const u of mine.filter((x) => (x.plan.crew_id ?? '') === c.id)) {
      const open = u.items.filter((i) => i.state === 'open');
      const put = (list: Cell[], its: BoardItem[]) => { if (its.length) list.push({ unit: u, items: its }); };
      for (const d of days) put(byDay.get(d)!, open.filter((i) => i.scheduled === d));
      put(unplanned, open.filter((i) => !i.scheduled));
      put(late, open.filter((i) => i.scheduled && i.scheduled < today && i.scheduled < days[0]));
    }
    return { id: c.id, name: c.name, byDay, unplanned, late };
  }).filter((r) => r.id || [...r.byDay.values()].some((l) => l.length) || r.unplanned.length || r.late.length);

  const cell = (list: Cell[], tone?: 'stop') => (list.length ? (
    <ul className="n-list n-small">
      {list.map(({ unit, items }) => (
        <li key={unit.plan.id}>
          <span><TextButton size="sm" onClick={() => onOpen(unit.plan.id)}>{unit.plan.unit_label}</TextButton>
            <span className={tone === 'stop' ? 'n-tone-stop' : 'n-sub'}> {items.map((i) => i.name).join(', ')}</span></span>
        </li>))}
    </ul>) : null); // A day with nothing planned is an empty cell, never "None".

  const units_ = (r: Row) => new Set([...r.byDay.values()].flat().map((x) => x.unit.plan.id)).size;
  const columns: Column<Row>[] = [
    { key: 'crew', label: 'Crew', sortValue: (r) => (r.id ? r.name : '￿'), render: (r) => (
      <div className="n-stack tight"><span className="n-strong">{r.name}</span><span className="n-sub">{plural(units_(r), 'unit')} on these days</span></div>) },
    ...days.map((d): Column<Row> => ({ key: d, label: `${wd(d)} ${fmtDate(d, { year: false })}`, noSort: true, render: (r) => cell(r.byDay.get(d)!) })),
  ];
  /* Work that is behind, and work with no day yet, are their own lists under the week (DESIGN.md, week plans):
     the week holds only the days something is planned. */
  type Line = Cell & { crew: string; key: string };
  const lines = (pick: (r: Row) => Cell[]): Line[] => rows.flatMap((r) => pick(r).map((c) => ({ ...c, crew: r.name, key: `${r.id}-${c.unit.plan.id}` })));
  const behind = lines((r) => r.late), noDay = lines((r) => r.unplanned);
  const lineCols = (stop: boolean): Column<Line>[] => [
    { key: 'unit', label: 'Unit', sortValue: (l) => l.unit.plan.unit_label, render: (l) => <TextButton size="sm" onClick={() => onOpen(l.unit.plan.id)}>{l.unit.plan.unit_label}</TextButton> },
    { key: 'crew', label: 'Crew', sortValue: (l) => l.crew },
    ...(stop ? [{ key: 'day', label: 'Was planned', kind: 'date', sortValue: (l: Line) => l.items.map((i) => i.scheduled).sort()[0] ?? null,
      render: (l: Line) => <span className="n-tone-stop">{fmtDate(l.items.map((i) => i.scheduled).filter(Boolean).sort()[0] as string)}</span> } as Column<Line>] : []),
    { key: 'items', label: 'Open items', noSort: true, render: (l) => l.items.map((i) => i.name).join(', ') },
  ];
  const unitCols: Column<BoardUnit>[] = [
    { key: 'unit', label: 'Unit', sortValue: (u) => u.plan.unit_label, render: (u) => (
      <div className="n-stack tight">
        <span><TextButton size="sm" onClick={() => onOpen(u.plan.id)}>{u.plan.unit_label}</TextButton></span>
        <span className="n-sub">{place(u)}</span>
      </div>) },
    { key: 'why', label: 'On the week', sortValue: (u) => (wk.carried.has(u.plan.id) ? 1 : 0), render: (u) => (wk.carried.has(u.plan.id)
      ? <Badge tone="info">From last week</Badge> : <span className="n-sub">Picked</span>) },
    { key: 'status', label: 'Status', sortValue: (u) => (u.ready ? 'z' : u.plan.plan_status), render: stateBadges },
    { key: 'items', label: 'Scope of work', sortValue: (u) => u.counts.open, render: (u) => (u.counts.total - u.counts.na
      ? <div className="n-stack tight"><span>{`${u.counts.open} open of ${u.counts.total - u.counts.na}`}</span>
        {u.openNames.length > 0 && <span className="n-sub">{u.openNames.join(', ')}</span>}</div>
      : <span className="n-sub">No tasks yet</span>) },
    { key: 'crew', label: 'Crew', sortValue: (u) => (u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? null : null),
      render: (u) => (u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? 'A crew no longer listed' : null) },
    { key: 'more', label: 'Details', noSort: true, width: 132, render: (u) => (
      <TextButton size="sm" aria-expanded={shown.has(u.plan.id)} onClick={() => flip(u.plan.id)}>{shown.has(u.plan.id) ? 'Hide' : 'Show the work'}</TextButton>) },
  ];
  const week = `${fmtDate(days[0], { year: false })} to ${fmtDate(days[5])}`;
  const canPlan = canEdit && monday >= thisMonday;
  return <>
    <Card>
      <CardHead title={`Week of ${week} · ${plural(mine.length, 'unit')}`}
        sub={monday === thisMonday ? 'The units being turned this week: those picked for it, and last week’s not finished yet. Show the work to see a unit’s scope.'
          : monday > thisMonday ? 'The units picked for that week, and those still not finished that will carry over to it.' : 'The units turned that week.'}
        actions={<div className="n-row tight">
          <Button size="sm" onClick={() => setMonday(addDays(monday, -7))}><Icon name="arrowLeft" size={14} />Last week</Button>
          <Button size="sm" onClick={() => setMonday(thisMonday)} disabled={monday === thisMonday}>This week</Button>
          <Button size="sm" onClick={() => setMonday(addDays(monday, 7))}>Next week<Icon name="arrowRight" size={14} /></Button>
          {canPlan && <Button size="sm" variant="primary" onClick={onPlan}>Pick the week’s units</Button>}
        </div>} />
      {scopeBar && <Toolbar>{scopeBar}</Toolbar>}
      <DataTable columns={unitCols} rows={mine} rowKey={(u) => String(u.plan.id)} caption={`Units for the week of ${week}`} stickyKey="cm.mr.weekunits"
        defaultSort={{ key: 'why', dir: 'desc' }} onRowClick={(u) => flip(u.plan.id)} selected={(u) => shown.has(u.plan.id)}
        expanded={(u) => (shown.has(u.plan.id) ? <ScopeOfWork u={u} crewName={crewName} today={today} /> : null)}
        empty={<Empty title="No unit planned for this week">{canPlan ? 'Press Pick the week’s units to choose the units the crews turn that week.' : 'Nothing was picked for it.'}</Empty>} />
    </Card>
    <Card>
      <CardHead title="The crews’ days" sub="The week’s units by crew, with their open tasks on the day AppWork has for them. A unit’s crew is set on the unit." />
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.id || 'none'} defaultSort={null} caption="The crews’ week"
        empty={<Empty title="No open tasks">Nothing is open on the week’s units.</Empty>} />
      {behind.length > 0 && <>
        <CardHead title={`Behind · ${behind.length}`} sub="Open items whose day has passed, before this week." />
        <DataTable columns={lineCols(true)} rows={behind} rowKey={(l) => l.key} caption="Behind" defaultSort={{ key: 'day', dir: 'asc' }} />
      </>}
      {noDay.length > 0 && <>
        <CardHead title={`No day yet · ${noDay.length}`} sub="Open items with no day in AppWork: give each a day so its crew can plan it." />
        <DataTable columns={lineCols(false)} rows={noDay} rowKey={(l) => l.key} caption="No day yet" />
      </>}
    </Card>
  </>;
}

/* ------------------------------------------------------------ planning the week */

/**
 * Pick the units the crews turn in a week (owner, Dec 3 2026), from the Week plan tab. It starts from the
 * week as it stands: the units picked for it and last week's not finished, carried over and ticked
 * already, so planning is mostly adding new ones. Each unit's scope of work opens in place. A carried unit
 * unticked is kept as taken off that week.
 */
function PlanWeek({ board, units, today, monday: start, crewName, onClose }: {
  board: Board; units: BoardUnit[]; today: string; monday: string; crewName: Map<string, string>; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const thisMonday = mondayOf(today);
  const byId = new Map(board.units.map((u) => [u.plan.id, u]));
  const weekOf_ = (w: string) => weekUnits(board.picks, w, (id) => byId.get(id)?.finished ?? true);
  const [weekOf, setWeekOf] = useState(start);
  const [carried, setCarried] = useState<Set<number>>(() => weekOf_(start).carried);
  const startFor = (w: string) => new Set([...weekOf_(w).ids].filter((id) => { const u = byId.get(id); return u && !u.gone && !u.setAside; }));
  const [picked, setPicked] = useState<Set<number>>(() => startFor(start));
  const [q, setQ] = useState('');
  const [shown, setShown] = useState<Set<number>>(new Set());
  const choose = (w: string) => { setWeekOf(w); setPicked(startFor(w)); setCarried(weekOf_(w).carried); };
  const flip = (set: (f: (x: Set<number>) => Set<number>) => void, id: number) => set((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Every unit still to turn, and any on the week (one finished stays, to be taken off).
  const s = q.trim().toLowerCase();
  const rows = units.filter((u) => !u.gone && !u.setAside && (turning(u) || picked.has(u.plan.id) || carried.has(u.plan.id)))
    .filter((u) => !s || `${u.plan.unit_label} ${u.card?.property_name ?? ''} ${u.plan.note ?? ''} ${u.openNames.join(' ')}`.toLowerCase().includes(s));
  const cols: Column<BoardUnit>[] = [
    { key: 'pick', label: 'That week', noSort: true, render: (u) => (
      <label className="n-check n-tap" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={picked.has(u.plan.id)} onChange={() => flip(setPicked, u.plan.id)}
        aria-label={`Turn ${u.plan.unit_label} that week`} /></label>) },
    { key: 'unit', label: 'Unit', sortValue: (u) => u.plan.unit_label, render: (u) => (
      <div className="n-stack tight"><span className="n-strong">{u.plan.unit_label}</span><span className="n-sub">{place(u)}</span>
        {carried.has(u.plan.id) && <span><Badge tone="info">From last week, not finished</Badge></span>}</div>) },
    { key: 'status', label: 'Status', sortValue: (u) => (u.ready ? 'z' : u.plan.plan_status), render: stateBadges },
    { key: 'items', label: 'Scope of work', sortValue: (u) => u.counts.open, render: (u) => (u.counts.total - u.counts.na
      ? <div className="n-stack tight"><span>{`${u.counts.open} open of ${u.counts.total - u.counts.na}`}</span>
        {u.openNames.length > 0 && <span className="n-sub">{u.openNames.join(', ')}</span>}</div>
      : <span className="n-sub">No tasks yet</span>) },
    { key: 'crew', label: 'Crew', sortValue: (u) => (u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? null : null),
      render: (u) => (u.plan.crew_id ? crewName.get(u.plan.crew_id) ?? 'A crew no longer listed' : null) },
    { key: 'inspected', label: 'Inspected', kind: 'date', phoneHide: true, sortValue: (u) => u.plan.inspection_done_at,
      render: (u) => (u.plan.inspection_done_at ? fmtDate(u.plan.inspection_done_at) : null) },
    { key: 'more', label: 'Details', noSort: true, width: 132, render: (u) => (
      <TextButton size="sm" aria-expanded={shown.has(u.plan.id)} onClick={(e) => { e.stopPropagation(); flip(setShown, u.plan.id); }}>
        {shown.has(u.plan.id) ? 'Hide' : 'Show the work'}</TextButton>) },
  ];
  const label = (w: string) => `${w === thisMonday ? 'This week' : w === addDays(thisMonday, 7) ? 'Next week' : 'Week'}, ${fmtDate(w, { year: false })} to ${fmtDate(addDays(w, 5), { year: false })}`;
  const weeks = [...new Set([thisMonday, addDays(thisMonday, 7), start])].sort();
  const off = [...carried].filter((id) => !picked.has(id));
  return (
    <Drawer wide title="Pick the week’s units" context={label(weekOf)} onClose={onClose}
      note="Last week’s units not finished are ticked already. Show the work to see a unit’s tasks. Nothing is sent to AppWork."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void run(() => saveWeek({ week_of: weekOf, ids: [...picked], off })).then(({ ok }) => ok && onClose())}>
          {`Save the week (${plural(picked.size, 'unit')})`}</Button>
      </>}>
      <Toolbar end={<span className="n-sub">{plural(picked.size, 'unit')} picked{off.length ? `, ${off.length} from last week left off` : ''}</span>}>
        <select className="n-select" aria-label="Which week" value={weekOf} onChange={(e) => choose(e.target.value)}>
          {weeks.map((w) => <option key={w} value={w}>{label(w)}</option>)}
        </select>
        <input className="n-input n-search" type="search" placeholder="Unit, property, task or note" aria-label="Find a unit" value={q} onChange={(e) => setQ(e.target.value)} />
      </Toolbar>
      <DataTable columns={cols} rows={rows} rowKey={(u) => String(u.plan.id)} compact caption="Units to pick from" onRowClick={(u) => flip(setShown, u.plan.id)}
        selected={(u) => picked.has(u.plan.id)} defaultSort={{ key: 'inspected', dir: 'asc' }}
        expanded={(u) => (shown.has(u.plan.id) ? <ScopeOfWork u={u} crewName={crewName} today={today} /> : null)}
        empty={<Empty title="No unit to pick">Every vacant unit is ready or set aside.</Empty>} />
    </Drawer>
  );
}

/* ------------------------------------------------------------ crews */

function Crews({ crews, units, canEdit, scopeBar }: { crews: Crew[]; units: BoardUnit[]; canEdit: boolean; scopeBar: React.ReactNode }) {
  const { run, busy } = useRun();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(false);
  const mine = (id: string) => units.filter((u) => u.plan.crew_id === id);
  const open = (id: string) => mine(id).reduce((a, u) => a + u.counts.open, 0);
  const columns: Column<Crew>[] = [
    { key: 'name', label: 'Crew', sortValue: (c) => c.name, render: (c) => <span className="n-strong">{c.name}</span> },
    { key: 'units', label: 'Units being turned', kind: 'num', sortValue: (c) => mine(c.id).length, render: (c) => mine(c.id).length },
    { key: 'open', label: 'Open items on them', kind: 'num', sortValue: (c) => open(c.id), render: (c) => open(c.id) },
    { key: 'state', label: 'On the list', sortValue: (c) => (c.active ? 0 : 1), render: (c) => (c.active ? 'Yes' : <Badge>Taken off</Badge>) },
    ...(canEdit && editing ? [{ key: 'act', label: 'Change', noSort: true, render: (c: Crew) => (
      <TextButton size="sm" disabled={busy} onClick={() => run(() => setCrewActive({ id: c.id, active: !c.active }))}>
        {c.active ? 'Take off the list' : 'Put back on the list'}</TextButton>) }] : []),
  ];
  return (
    <Card>
      <CardHead title={plural(crews.filter((c) => c.active).length, 'crew')}
        sub="Who the operations lead and the maintenance lead give a unit’s turnover to. A crew takes the whole unit; crews are kept in the portal only, never in AppWork."
        actions={canEdit ? <Button size="sm" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit crews'}</Button> : null} />
      {/* The units counted for each crew follow the property filter. */}
      {scopeBar && <Toolbar>{scopeBar}</Toolbar>}
      {canEdit && editing && <CardBody>
        <form className="n-inline-form" onSubmit={(e) => { e.preventDefault(); void run(() => addCrew({ name })).then(({ ok }) => ok && setName('')); }}>
          <Field label="New crew" htmlFor="mr-crew"><input id="mr-crew" className="n-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
          <Button type="submit" busy={busy} disabled={!name.trim()}>Add the crew</Button>
        </form>
      </CardBody>}
      <DataTable columns={columns} rows={crews} rowKey={(c) => c.id} caption="Crews" empty={<Empty title="No crews yet">Add the first crew above.</Empty>} />
    </Card>
  );
}

/* ------------------------------------------------------------ adding a unit */

function AddUnit({ board, onClose }: { board: Board; onClose: () => void }) {
  const { run, busy } = useRun();
  const [card, setCard] = useState('');
  return (
    <Drawer title="Add a unit to the board" context="From AppWork’s make-ready board" onClose={onClose}
      note="A unit also comes on by itself once its move-out inspection is done."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!card} onClick={() => run(() => addUnit({ card_id: Number(card) })).then(({ ok }) => ok && onClose())}>Add the unit</Button>
      </>}>
      <Field label="Unit" htmlFor="mr-add" hint={`${plural(board.others.length, 'unit')} on AppWork’s board that are not on this one.`}>
        <select id="mr-add" className="n-select" value={card} onChange={(e) => setCard(e.target.value)}>
          <option value="">Pick a unit</option>
          {board.others.map((c) => <option key={c.card_id} value={c.card_id}>{c.unit_number}{c.property_name ? ` · ${c.property_name}` : ''}{c.move_out_date ? ` · moved out ${fmtDate(c.move_out_date)}` : ''}</option>)}
        </select>
      </Field>
    </Drawer>
  );
}

/* ------------------------------------------------------------ one unit */

const ACTION_WORDS: Record<string, string> = {
  create: 'Item added in AppWork', change_item: 'Day changed in AppWork', complete: 'Marked complete in AppWork', mark_na: 'Marked N/A in AppWork',
  revert: 'Opened again in AppWork', comment: 'Comment added in AppWork', assign: 'Assigned in AppWork',
  assign_inspection: 'Move-out inspection assigned in AppWork',
};
const GROUP: Record<BoardItem['state'], string> = { open: 'Open', done: 'Done', na: 'Not needed (N/A)' };
const ORDER: Record<BoardItem['state'], number> = { open: 0, done: 1, na: 2 };

/** A unit's listing for leasing, by its Rent Manager unit (on the turn itself, else on its AppWork card). */
function listingOf(listings: Record<string, Listing>, u: BoardUnit): Listing | null {
  return listings[listingKey(u.plan.rm_location_id ?? u.card?.rm_location_id, u.plan.rm_unit_id ?? u.card?.rm_unit_id)] ?? null;
}

function UnitRecord({ u, board, today, canEdit, writesOn, crewName, onClose, prev, next, position, listing, brokers, canList }: {
  u: BoardUnit; board: Board; today: string; canEdit: boolean; writesOn: boolean; crewName: Map<string, string>;
  listing: Listing | null; brokers: BrokerChoice[]; canList: boolean;
  onClose: () => void; prev: (() => void) | null; next: (() => void) | null; position: string | null;
}) {
  const { run, busy } = useRun();
  const p = u.plan;
  const [status, setStatus] = useState<PlanStatus>(p.plan_status);
  const [crew, setCrew] = useState(p.crew_id ?? '');
  const [priority, setPriority] = useState(p.priority == null ? '' : String(p.priority));
  const [beds, setBeds] = useState(p.bedrooms == null ? '' : String(p.bedrooms));
  const [leased, setLeased] = useState(p.leased);
  const [note, setNote] = useState(p.note ?? '');
  const [shown, setShown] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<{ item: BoardItem; kind: 'day' | 'comment' | 'assign' } | null>(null);
  // The plan shows as text until Edit is pressed, so nothing changes by a stray click (owner, Nov 18 2026).
  const [editing, setEditing] = useState(false);
  const [asiding, setAsiding] = useState(false);
  const [assigning, setAssigning] = useState(false);
  /* The unit's details in four tabs, not one long list (owner, Dec 30 2026: "the whole details is one big list of items
     and makes me dizzy looking at and hard to find the important details"). The tab stays as Previous and Next move on. */
  const [tab, setTab] = useState<'tasks' | 'unit' | 'leasing' | 'plan'>('tasks');
  /* The page refreshes itself when AppWork changes; that never wipes a plan being edited. The form
     follows the stored plan only while it isn't being edited, and starts over on another unit. */
  useEffect(() => {
    if (editing) return;
    setStatus(p.plan_status); setCrew(p.crew_id ?? ''); setPriority(p.priority == null ? '' : String(p.priority));
    setBeds(p.bedrooms == null ? '' : String(p.bedrooms)); setLeased(p.leased); setNote(p.note ?? '');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, editing]);
  useEffect(() => { setEditing(false); }, [p.id]);
  const dirty = status !== p.plan_status || crew !== (p.crew_id ?? '') || priority !== (p.priority == null ? '' : String(p.priority))
    || beds !== (p.bedrooms == null ? '' : String(p.bedrooms)) || leased !== p.leased || note !== (p.note ?? '');
  const save = () => run(() => savePlan({ id: p.id, plan_status: status, crew_id: crew || null, priority: priority ? Number(priority) : null,
    bedrooms: beds ? Number(beds) : null, leased, note }));

  const crews = board.crews.filter((c) => c.active || c.id === p.crew_id);
  const history = board.writes.filter((w) => w.card_id != null && w.card_id === p.card_id).slice(0, 20);
  // Open first (the most behind first), then done (latest first), then not needed.
  const items = [...u.items].sort((a, b) => ORDER[a.state] - ORDER[b.state]
    || (a.state === 'done' ? (b.completed ?? '').localeCompare(a.completed ?? '') : (a.scheduled ?? '9').localeCompare(b.scheduled ?? '9'))
    || a.name.localeCompare(b.name));
  const can = canEdit && writesOn;
  const of = u.counts.total - u.counts.na;
  const toggle = (id: number) => setShown((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const act = (i: BoardItem, action: 'complete' | 'mark_na' | 'revert') => run(() => changeItemInAppWork({ item_id: i.item_id, action }));

  const columns: Column<BoardItem>[] = [
    { key: 'task', label: 'Task', noSort: true, render: (i) => {
      const late = i.state === 'open' && i.scheduled && i.scheduled < today;
      return (
        <span className="n-row tight">
          {i.state === 'done' ? <Mark state="done" label="Done" /> : i.state === 'open' ? <Mark state={late ? 'blocked' : 'todo'} label={late ? 'Behind' : 'Open'} /> : null}
          <span className={i.state === 'na' ? 'n-sub' : 'n-strong'}>{i.name}</span>
          {late && <Badge tone="stop">Behind</Badge>}
        </span>);
    } },
    { key: 'who', label: 'Assigned to', noSort: true, render: (i) => (i.assignee ?? <span className="n-sub">Nobody</span>) },
    { key: 'day', label: 'Day', noSort: true, render: (i) => (i.scheduled
      ? <span className={i.state === 'open' && i.scheduled < today ? 'n-tone-stop' : undefined}>{fmtDate(i.scheduled, { year: false })}</span>
      : <span className="n-sub">No day</span>) },
    { key: 'done', label: 'Done', noSort: true, render: (i) => (i.state === 'done' ? fmtDate(i.completed, { year: false, missing: 'Yes' })
      : <span className="n-sub">{i.state === 'na' ? 'Not needed' : 'Not yet'}</span>) },
    { key: 'hist', label: 'History', noSort: true, render: (i) => (
      <TextButton size="sm" onClick={() => toggle(i.item_id)} aria-expanded={shown.has(i.item_id)}>
        {shown.has(i.item_id) ? 'Hide' : i.comments.length ? `Show (${plural(i.comments.length, 'comment')})` : 'Show'}</TextButton>) },
    ...(can ? [{ key: 'act', label: 'Change', noSort: true, render: (i: BoardItem) => {
      const menu: MenuItem[] = i.state === 'open' ? [
        { label: 'Mark complete', onSelect: () => act(i, 'complete'), disabled: busy },
        { label: 'Assign to someone else', onSelect: () => setEdit({ item: i, kind: 'assign' }) },
        { label: 'Change the day', onSelect: () => setEdit({ item: i, kind: 'day' }) },
        { label: 'Add a comment', onSelect: () => setEdit({ item: i, kind: 'comment' }) },
        'divider',
        { label: 'Not needed (N/A)', onSelect: () => act(i, 'mark_na'), disabled: busy },
      ] : [
        { label: 'Open it again', onSelect: () => act(i, 'revert'), disabled: busy },
        { label: 'Add a comment', onSelect: () => setEdit({ item: i, kind: 'comment' }) },
      ];
      return <Menu items={menu} label={`Change ${i.name}`} />;
    } }] : []),
  ];

  return (
    <Drawer wide onClose={onClose} title={p.unit_label}
      context={<>{place(u)}{position ? `\u00a0· ${position}` : ''}</>}
      note={canEdit ? (editing ? 'Nothing is saved until you press Save the plan.' : 'Changes to a task go to AppWork; the plan changes with Edit the plan.') : undefined}
      footer={<>
        <Button onClick={prev ?? undefined} disabled={!prev}><Icon name="arrowLeft" size={14} />Previous</Button>
        <Button onClick={next ?? undefined} disabled={!next}>Next<Icon name="arrowRight" size={14} /></Button>
        {canEdit && editing && <Button onClick={() => { setEditing(false); setStatus(p.plan_status); setCrew(p.crew_id ?? '');
          setPriority(p.priority == null ? '' : String(p.priority)); setLeased(p.leased); setNote(p.note ?? ''); }}>Cancel</Button>}
        {canEdit && editing && <Button variant="primary" onClick={() => void save().then(({ ok }) => ok && setEditing(false))} disabled={!dirty} busy={busy}>Save the plan</Button>}
      </>}>
      <div className="n-row tight">
        <Badge tone={u.ready ? 'ok' : 'neutral'}>{statusWord(u.ready, p)}</Badge>
        {p.crew_id && <Badge tone="slate">Crew: {crewName.get(p.crew_id) ?? 'not listed'}</Badge>}
        {u.card?.reno_type && <Badge tone="plum">{u.card.reno_type}</Badge>}
        {p.leased && <Badge tone="teal">Leased</Badge>}
        {p.priority != null && <Badge tone={p.priority === 1 ? 'stop' : p.priority === 2 ? 'warn' : 'slate'}>{priorityLabel(p.priority)}</Badge>}
        {u.gone && <Badge>Lived in, not followed</Badge>}
        {u.setAside && <Badge tone="slate">{asideWords(u)}</Badge>}
        {!u.card && <Badge tone="warn">Not on AppWork’s board</Badge>}
        {u.waitingInspection && !u.gone && <Badge tone="warn">Waiting for the inspection</Badge>}
        {thisWeek(u) && <Badge tone="info">Being turned this week</Badge>}
      </div>
      <ReservedNotice listing={listing} />
      {u.waitingInspection && !u.gone && (
        <Alert tone="warn" title="Waiting for the move-out inspection"
          action={can && canAssignInspection(u) ? { label: 'Assign the inspection', onClick: () => setAssigning(true) } : { label: 'See the move-outs', href: '/compliance/move-outs' }}>
          {u.card ? <>The unit is vacant, and its move-out inspection {waitingWords(u)}.</>
            : <>Rent Manager has the unit vacant, and AppWork’s make-ready board has no card for it yet. Its move-out inspection {waitingWords(u)}.</>} The work starts once it is done; the board then takes the day it was done.
          {canAssignInspection(u) && u.inspectionAssignee && <> It was assigned from here to {u.inspectionAssignee}.</>}
        </Alert>)}

      {u.setAside && (
        <Alert tone="info" title={asideWords(u)}
          action={canEdit ? { label: busy ? 'Bringing it back…' : 'Bring it back now', onClick: () => { if (!busy) void run(() => bringUnitBack({ id: p.id })); } } : undefined}>
          {p.set_aside_note ? `“${p.set_aside_note}” ` : ''}Set aside {fmtDate(p.set_aside_at)}. It stays off the list, the flags and the week plan
          {p.set_aside_until ? ` and comes back by itself on ${fmtDate(p.set_aside_until)}.` : ' until someone brings it back.'}
        </Alert>)}
      {u.flags.map((f) => <Alert key={f.key} tone={f.tone} title={f.label}>{f.line}</Alert>)}

      <Tabs idPrefix="mr-tab" label="The unit’s details" value={tab} onChange={setTab} items={[
        { key: 'tasks', label: of ? `Tasks ${u.counts.done} of ${of}` : 'Tasks' },
        { key: 'unit', label: 'The unit' },
        { key: 'leasing', label: listing ? (listing.status === 'reserved' ? 'Leasing: reserved' : listing.offer ? 'Leasing: listed' : 'Leasing: not listed') : 'Leasing' },
        { key: 'plan', label: 'The plan' },
      ]} />

      {tab === 'tasks' && <section id="mr-tab-panel-tasks" role="tabpanel" className="n-stack tight" aria-labelledby="mr-items">
        <div className="n-row between">
          <h3 id="mr-items" className="n-h3">{of ? `Tasks: ${u.counts.done} of ${of} done` : 'Tasks in AppWork'}</h3>
          {u.card && <span className="n-row tight">
            <span className="n-sub">Search for {u.card.unit_number} there</span>
            <LinkButton size="sm" href={APPWORK_BOARD} target="_blank" rel="noreferrer">Open in AppWork<Icon name="external" size={14} /></LinkButton>
          </span>}
        </div>
        {of > 0 && <>
          <div className="n-progress" role="img" aria-label={`${u.counts.done} of ${of} tasks done`}>
            <span style={{ '--w': `${Math.round((u.counts.done / of) * 100)}%` } as React.CSSProperties} />
          </div>
          <p className="n-sub n-m0">{u.counts.open ? `Open: ${u.openNames.join(', ')}.` : 'Nothing open.'}{u.doneNames.length ? ` Done: ${u.doneNames.join(', ')}.` : ''}</p>
        </>}
        {!u.card ? <p className="n-sub">This unit has no card on AppWork’s make-ready board, so it has no tasks. {p.source === 'sheet' ? 'It came from the operations lead’s sheet.' : 'Rent Manager has it vacant; the card’s tasks show here once AppWork has one.'}</p>
          : !u.items.length ? <p className="n-sub">{u.waitingInspection ? 'No tasks yet: the maintenance lead adds the work in AppWork once the inspection finds it.' : 'No tasks on the card yet. The maintenance lead adds the work the inspection found in AppWork.'}</p>
          : <DataTable columns={columns} rows={items} rowKey={(i) => String(i.item_id)} defaultSort={null} compact caption={`Tasks on ${p.unit_label}`}
              groupBy={(i) => i.state} groupBand={(k, rs) => `${GROUP[k as BoardItem['state']]}\u00a0· ${rs.length}`}
              expanded={(i) => (shown.has(i.item_id) ? <TaskHistory i={i} /> : null)} />}
        {can && u.card && <AddItem cardId={u.card.card_id} categories={board.state.categories} people={board.state.people} />}
      </section>}

      {tab === 'unit' && <section id="mr-tab-panel-unit" role="tabpanel" className="n-stack tight" aria-labelledby="mr-facts">
        <h3 id="mr-facts" className="n-h3">The unit</h3>
        <DL items={[
          { label: 'Moved out', value: fmtDate(u.card?.move_out_date, { missing: 'Not recorded' }) },
          { label: 'Inspection done', value: p.inspection_done_at ? fmtDateTime(p.inspection_done_at) : u.waitingInspection ? 'Not yet' : 'Not recorded' },
          { label: 'Moved in', value: u.movedInOn ? fmtDate(u.movedInOn) : 'Nobody yet' },
          /* A date on a vacant card is the move-in AppWork expects, not one that happened (44-B4, Dec 3 2026). */
          u.expectedMoveIn ? { label: 'Move-in AppWork expects', value: `${fmtDate(u.expectedMoveIn)}${u.expectedMoveIn < today ? ' (passed; still vacant)' : ''}` } : null,
          /* A unit from Rent Manager with no card has no type looked up yet: the row waits for its card. */
          u.card || u.unitType ? { label: 'Unit type (Rent Manager)', value: u.unitType ?? 'Not found in Rent Manager' } : null,
          (u.card?.rm_status ?? p.rm_status) ? { label: 'In Rent Manager', value: RM_WORDS[(u.card?.rm_status ?? p.rm_status)!] } : null,
          u.card?.aw_note ? { label: 'Note in AppWork', value: u.card.aw_note } : null,
          { label: 'On the board since', value: `${fmtDate(p.added_at)}${p.source === 'sheet' ? ', from the operations lead’s sheet' : p.source === 'added' ? ', added by hand' : p.source === 'rent_manager' && !p.inspection_done_at ? ', vacant in Rent Manager' : u.waitingInspection || !p.inspection_done_at ? ', vacant in AppWork' : ', when inspected'}` },
        ]} />
      </section>}

      {tab === 'leasing' && <div id="mr-tab-panel-leasing" role="tabpanel">
        <ListingSection id="mr-listing" bare listing={listing} brokers={brokers} canList={canList} where={{ from: 'make_ready', planId: p.id }} />
      </div>}

      {tab === 'plan' && <section id="mr-tab-panel-plan" role="tabpanel" className="n-stack tight" aria-labelledby="mr-plan">
        <div className="n-row between">
          <h3 id="mr-plan" className="n-h3">The plan</h3>
          {canEdit && !editing && <span className="n-row tight">
            {/* Putting a unit on this week's plan, or taking it off (one carried over from last week too). */}
            {!u.setAside && !u.gone && (u.thisWeek
              ? <Button size="sm" busy={busy} onClick={() => void run(() => setUnitWeek({ id: p.id, week_of: board.week.monday, on: false }))}>Take off this week</Button>
              : <Button size="sm" busy={busy} onClick={() => void run(() => setUnitWeek({ id: p.id, week_of: board.week.monday, on: true }))}>Turn it this week</Button>)}
            {!u.setAside && <Button size="sm" onClick={() => setAsiding(true)}>Set aside for later</Button>}
            <Button size="sm" onClick={() => setEditing(true)}>Edit the plan</Button>
          </span>}
        </div>
        {canEdit && editing ? <>
          <div className="n-form-grid">
            <Field label="Crew for the turnover" htmlFor="mr-unit-crew" hint="The crew that takes the whole unit.">
              <select id="mr-unit-crew" className="n-select" value={crew} onChange={(e) => setCrew(e.target.value)}>
                <option value="">Nobody yet</option>
                {crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Status" htmlFor="mr-status">
              <select id="mr-status" className="n-select" value={status} onChange={(e) => setStatus(e.target.value as PlanStatus)}>
                {PLAN_STATUSES.map((st) => <option key={st} value={st}>{PLAN_STATUS_LABEL[st]}</option>)}
              </select>
            </Field>
            <Field label="Priority" htmlFor="mr-prio" optional>
              <select id="mr-prio" className="n-select" value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">Not set</option>
                {PRIORITIES.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
                {priority && !PRIORITIES.some((o) => String(o.value) === priority) && <option value={priority}>{priorityLabel(Number(priority))}</option>}
              </select>
            </Field>
          </div>
          <Field label="Leased" htmlFor="mr-leased" hint="On: a new tenant is waiting for it.">
            <Switch id="mr-leased" on={leased} onChange={setLeased} label="Leased" />
          </Field>
          <Field label="Note" htmlFor="mr-note" optional hint="What the crew needs to know.">
            <textarea id="mr-note" className="n-textarea" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </> : <DL items={[
          { label: 'Leased', value: p.leased ? 'Yes: a new tenant is waiting for it' : 'No' },
          { label: 'Crew for the turnover', value: p.crew_id ? crewName.get(p.crew_id) ?? 'A crew no longer listed' : 'Nobody yet' },
          { label: 'Status', value: PLAN_STATUS_LABEL[p.plan_status] },
          { label: 'Priority', value: priorityLabel(p.priority) ?? 'Not set' },
          { label: 'Note', value: p.note || 'None' },
        ]} />}
      </section>}

      {tab === 'plan' && history.length > 0 && (
        <Disclosure summary={`Changes sent to AppWork from the portal (${history.length})`}>
          <Timeline items={history.map((w) => ({
            when: fmtDateTime(w.at),
            what: `${ACTION_WORDS[w.action] ?? w.action}${w.detail?.item || w.detail?.category ? `: ${w.detail.item ?? w.detail.category}` : w.action === 'assign_inspection' && w.detail?.to ? ` to ${w.detail.to}` : ''}${w.ok ? '' : ' (did not go through)'}`,
            who: w.ok ? undefined : w.error ?? undefined,
          }))} />
        </Disclosure>)}

      {assigning && u.card && <AssignInspection u={u} people={board.state.people} onClose={() => setAssigning(false)} />}
      {asiding && <SetAside unit={p.unit_label} id={p.id} today={today} onClose={() => setAsiding(false)} />}
      {edit && (edit.kind === 'assign'
        ? <AssignTo i={edit.item} people={board.state.people} onClose={() => setEdit(null)} />
        : <TaskEdit item={edit.item} kind={edit.kind} onClose={() => setEdit(null)} />)}
    </Drawer>
  );
}

/** Assign a task to someone else in AppWork: from AppWork's own assign list (technicians and contractors, vendors, office). */
function AssignTo({ i, people, onClose }: { i: BoardItem; people: Board['state']['people']; onClose: () => void }) {
  const { run, busy } = useRun();
  const current = i.assignee_kind && i.assignee_id != null ? `${i.assignee_kind}:${i.assignee_id}` : '';
  const [pick, setPick] = useState(current);
  const known = people.some((x) => `${x.kind}:${x.id}` === current);
  const name = (v: string) => people.find((x) => `${x.kind}:${x.id}` === v)?.name ?? i.assignee ?? 'them';
  const go = () => {
    const [kind, id] = pick.split(':');
    return run(() => changeItemInAppWork({ item_id: i.item_id, action: 'assign', to: pick ? { kind: kind as any, id: Number(id) } : null }))
      .then(({ ok }) => ok && onClose());
  };
  return (
    <Dialog title={`Who has ${i.name}?`} onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={pick === current} onClick={go}>{pick ? `Assign to ${name(pick)} in AppWork` : 'Take the assignee off in AppWork'}</Button>
      </>}>
      <Field label="Assigned to" htmlFor={`mr-as-${i.item_id}`} hint={`Now: ${i.assignee ?? 'nobody'}.`}>
        <PersonSelect id={`mr-as-${i.item_id}`} people={people} value={pick} onChange={setPick}
          extra={current && !known ? { value: current, label: i.assignee ?? 'Someone not on the list' } : null} />
      </Field>
    </Dialog>
  );
}

/** An open move-out inspection on the unit's card: one that can be assigned from here. */
const canAssignInspection = (u: BoardUnit) => !!u.card?.inspection_id && inspectionId(u) === u.card.inspection_id && /open|progress|sched|pending/i.test(u.card.inspection_status ?? '');

/** Assign the unit's move-out inspection in AppWork, to a technician or an office user (owner, Dec 10 2026). */
function AssignInspection({ u, people, onClose }: { u: BoardUnit; people: Board['state']['people']; onClose: () => void }) {
  const { run, busy } = useRun();
  const [pick, setPick] = useState('');
  const who = people.filter((x) => x.kind === 'tech' || x.kind === 'admin');
  const name = who.find((x) => `${x.kind}:${x.id}` === pick)?.name;
  const go = () => {
    const [kind, id] = pick.split(':');
    return run(() => assignInspectionInAppWork({ card_id: u.card!.card_id, to: { kind: kind as 'tech' | 'admin', id: Number(id) } })).then(({ ok }) => ok && onClose());
  };
  return (
    <Dialog title={`Who does ${u.plan.unit_label}’s move-out inspection?`} onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!pick} onClick={go}>{name ? `Assign to ${name} in AppWork` : 'Assign in AppWork'}</Button>
      </>}>
      <Field label="Assign to" htmlFor={`mr-insp-${u.plan.id}`}
        hint={who.length ? `${u.inspectionAssignee ? `Last assigned from here to ${u.inspectionAssignee}. ` : ''}A technician or an office user from AppWork’s own list.` : 'AppWork’s list is read with the board; read it again to assign here.'}>
        <PersonSelect id={`mr-insp-${u.plan.id}`} people={who} value={pick} onChange={setPick} />
      </Field>
    </Dialog>
  );
}

/** AppWork's own assign list, by kind (technicians and contractors, vendors, office); a value is `kind:id`, empty for nobody. */
function PersonSelect({ id, people, value, onChange, extra }: { id: string; people: Board['state']['people']; value: string; onChange: (v: string) => void;
  extra?: { value: string; label: string } | null }) {
  const group = (k: string) => people.filter((x) => x.kind === k);
  return (
    <select id={id} className="n-select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Nobody</option>
      {extra && <option value={extra.value}>{extra.label}</option>}
      {[['tech', 'Technicians and contractors'], ['vendor', 'Vendors'], ['admin', 'Office']].map(([k, label]) => group(k).length > 0 && (
        <optgroup key={k} label={label}>{group(k).map((x) => <option key={`${x.kind}:${x.id}`} value={`${x.kind}:${x.id}`}>{x.name}</option>)}</optgroup>))}
    </select>
  );
}

/** Set a unit aside: too much work to start now, done later. A day it comes back by itself, or none. */
function SetAside({ unit, id, today, onClose }: { unit: string; id: number; today: string; onClose: () => void }) {
  const { run, busy } = useRun();
  const [until, setUntil] = useState('');
  const [note, setNote] = useState('');
  const bad = !!until && until <= today;
  return (
    <Dialog title={`Set ${unit} aside for later`} onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={bad}
          onClick={() => void run(() => setUnitAside({ id, until: until || null, note: note || null })).then(({ ok }) => ok && onClose())}>
          {until ? `Set aside until ${fmtDate(until)}` : 'Set aside'}</Button>
      </>}>
      <p className="n-m0">It leaves the list, the flags, Compliance today and the week plan. Nothing changes in AppWork.</p>
      <Field label="Bring it back on" htmlFor="mr-aside-until" optional error={bad ? 'Pick a day after today.' : undefined}
        hint="Leave it empty to keep it aside until someone brings it back.">
        <input id="mr-aside-until" type="date" className="n-input" min={addDays(today, 1)} value={until} onChange={(e) => setUntil(e.target.value)} />
      </Field>
      <Field label="Why" htmlFor="mr-aside-note" optional hint="For example: needs a full gut; do it in the slow season.">
        <textarea id="mr-aside-note" className="n-textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}

/** One task's history: who added it and when, then every comment, newest first. Folded until asked for. */
function TaskHistory({ i }: { i: BoardItem }) {
  const items = [
    ...[...i.comments].reverse().map((c) => ({ when: c.at ? fmtDateTime(c.at) : '', what: c.text, who: c.by ?? undefined })),
    { when: i.created_at_aw ? fmtDateTime(i.created_at_aw) : '', what: 'Added in AppWork', who: i.created_by ?? undefined },
  ];
  return <Timeline items={items} />;
}

/** Change a task's day, or comment on it, in AppWork. */
function TaskEdit({ item, kind, onClose }: { item: BoardItem; kind: 'day' | 'comment'; onClose: () => void }) {
  const { run, busy } = useRun();
  const [day, setDay] = useState(item.scheduled ?? '');
  const [text, setText] = useState('');
  const go = () => run(() => (kind === 'day'
    ? changeItemInAppWork({ item_id: item.item_id, action: 'change_item', day: day || null })
    : changeItemInAppWork({ item_id: item.item_id, action: 'comment', comment: text }))).then(({ ok }) => ok && onClose());
  return (
    <Dialog title={kind === 'day' ? `When is ${item.name}?` : `Comment on ${item.name}`} onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={go} disabled={kind === 'day' ? day === (item.scheduled ?? '') : !text.trim()}>
          {kind === 'day' ? (day ? `Move to ${fmtDate(day, { year: false })} in AppWork` : 'Take the day off in AppWork') : 'Add the comment in AppWork'}</Button>
      </>}>
      {kind === 'day'
        ? <Field label="Day" htmlFor={`mr-day-${item.item_id}`} hint="Leave it empty for no day."><input id={`mr-day-${item.item_id}`} type="date" className="n-input" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        : <Field label="Comment" htmlFor={`mr-cm-${item.item_id}`}><textarea id={`mr-cm-${item.item_id}`} className="n-textarea" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>}
    </Dialog>
  );
}

/**
 * Add a task to the unit's card in AppWork: what kind of work, its day, who has it (owner, Nov 30 2026:
 * assign it right as it is added), and what exactly (a comment). Folded until wanted.
 */
function AddItem({ cardId, categories, people }: { cardId: number; categories: Array<{ id: number; name: string }>; people: Board['state']['people'] }) {
  const { run, busy } = useRun();
  const [cat, setCat] = useState('');
  const [day, setDay] = useState('');
  const [who, setWho] = useState('');
  const [comment, setComment] = useState('');
  const add = () => {
    const [kind, id] = who.split(':');
    return run(() => addItemToAppWork({ card_id: cardId, category_id: Number(cat), day: day || null, comment: comment || null,
      to: who ? { kind: kind as 'tech' | 'vendor' | 'admin', id: Number(id) } : null }))
      .then(({ ok }) => { if (ok) { setCat(''); setDay(''); setWho(''); setComment(''); } });
  };
  return (
    <Disclosure summary="Add a task in AppWork">
      <div className="n-stack tight">
        <div className="n-form-grid">
          <Field label="Work" htmlFor={`mr-cat-${cardId}`}>
            <select id={`mr-cat-${cardId}`} className="n-select" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Pick the kind of work</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Day" htmlFor={`mr-day-new-${cardId}`} optional>
            <input id={`mr-day-new-${cardId}`} type="date" className="n-input" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Assign to" htmlFor={`mr-who-new-${cardId}`} optional hint={people.length ? undefined : 'AppWork’s list is read with the board; read it again to assign here.'}>
            <PersonSelect id={`mr-who-new-${cardId}`} people={people} value={who} onChange={setWho} />
          </Field>
        </div>
        <Field label="What exactly" htmlFor={`mr-what-${cardId}`} optional hint="Goes on the task in AppWork as a comment.">
          <input id={`mr-what-${cardId}`} className="n-input" maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        <div><Button busy={busy} disabled={!cat} onClick={add}>Add to AppWork</Button></div>
      </div>
    </Disclosure>
  );
}
