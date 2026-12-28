'use client';

import { useEffect, useMemo, useState } from 'react';
import { assignedPeriod, type AssignedJob, type AssignedRead } from '@/lib/compliance-actions';
import { addDays, type Period } from '@/lib/compliance-core';
import {
  assignedVsCompleted, balances, inspectionCounts, keptOf, monthsOf, teamTotal, type InspFlow, type TechFlow,
} from '@/lib/compliance-assigned';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Drawer, Empty, Figures, Footnote, MultiSelect, Seg, TextButton, Toolbar,
  fmtDate, plural, useSticky, type Column,
} from '@/components/ui';

/*
 * Assigned and completed (owner, Dec 22 2026): for the period the page shows, how many jobs each technician
 * was given, how many of those were completed, and how the open work moved from the start to the end. Worked
 * out in the browser from each work order's history (lib/compliance-assigned); the ranking under it is not
 * touched by it. It sits over the ranking, the team's total first and ten technicians showing, and holds its
 * space while it is read, so the ranking stays near and nothing moves (owner, Dec 23 2026). These are job counts, not effort, and the card says so.
 * Closed until it is asked for, and not read until then (owner, Dec 28 2026).
 */

type Kind = 'orders' | 'inspections' | 'both';
type Row = { techId: number; name: string; o: TechFlow | null; i: InspFlow | null };
type Bucket = { key: string; label: string; ids: number[]; inspections?: boolean };

const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);
const num = (n: number) => n.toLocaleString('en-US');
const share = (n: number, of: number) => `${num(n)} of ${num(of)}\u00a0· ${pct(n, of)}%`;
/** How many technicians show before "Show all". */
const FIRST = 10;

/** The numbers a row shows, for work orders, inspections or both. */
function nums(r: Row, kind: Kind) {
  const o = kind !== 'inspections' ? r.o : null, i = kind !== 'orders' ? r.i : null;
  const add = (a: number | undefined, b: number | undefined) => (a ?? 0) + (b ?? 0);
  return {
    assigned: add(o?.assigned, i?.created),
    // Assigned and left with him: not cancelled, not moved away. Inspections have neither here.
    kept: add(o ? keptOf(o) : 0, i?.created),
    doneOfAssigned: add(o?.ofAssigned.completed, i?.createdDone),
    completed: add(o?.completed, i?.completed),
    openStart: add(o?.openStart, i?.openStart),
    openEnd: add(o?.openEnd, i?.openEnd),
  };
}

export default function AssignedSection({ period, periodLabel, when, today, exclude, team }: {
  period: Period; periodLabel: string; when: string; today: string; exclude: string[];
  /** How many technicians the page lists: the rows held open while this is read. */
  team: number;
}) {
  const [cache, setCache] = useState<Record<string, AssignedRead | { error: string }>>({});
  const [kind, setKind] = useSticky<Kind>('cm.tech.assigned.kind', 'orders');
  // Closed each time the page opens; once opened it stays open from period to period.
  const [shown, setShown] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [why, setWhy] = useState(false);
  const pkey = `${period.from}|${period.to}`;
  useEffect(() => {
    if (!shown || cache[pkey]) return;
    /* Asked for once the period has settled: the browser sends these reads one after another, so stepping
       through months quickly would wait for every month passed on the way (owner, Dec 23 2026). */
    const t = setTimeout(() => {
      assignedPeriod({ from: period.from, to: period.to })
        .then((x) => setCache((m) => ({ ...m, [pkey]: x.ok ? x : { error: (x as { error: string }).error } })))
        .catch((e) => setCache((m) => ({ ...m, [pkey]: { error: String(e?.message ?? e) } })));
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, shown]);
  const data = cache[pkey];
  const read = data && 'orders' in data ? data : null;

  const work = useMemo(() => {
    if (!read) return null;
    const names = new Map(Object.entries(read.names).map(([k, v]) => [Number(k), v]));
    const flows = assignedVsCompleted(read.orders, period.from, period.to, names);
    const insp = inspectionCounts(read.inspections, period.from, period.to);
    const byId = new Map<number, Row>();
    const row = (id: number) => byId.get(id) ?? byId.set(id, { techId: id, name: names.get(id) ?? `Technician ${id}`, o: null, i: null }).get(id)!;
    for (const f of flows.techs) row(f.techId).o = f;
    for (const f of insp) row(f.techId).i = f;
    const rows = [...byId.values()].filter((r) => !exclude.includes(r.name));
    return { rows, flows, months: monthsOf(period.from, period.to), names };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, period.from, period.to, exclude.join('|')]);

  const rows = work ? work.rows.filter((r) => { const n = nums(r, kind); return n.assigned || n.completed || n.openStart || n.openEnd; }) : [];
  // Everyone together, from the summed counts: a share here is never an average of the shares below it.
  const all = teamTotal(rows.map((r) => nums(r, kind)), ['assigned', 'kept', 'doneOfAssigned', 'completed', 'openStart', 'openEnd']);
  const total = all.assigned;
  const byHolder = work ? work.rows.reduce((a, r) => a + (r.o?.byHolder ?? 0), 0) : 0;
  const undated = work && kind !== 'inspections' ? work.flows.undated : 0;
  const held = kind !== 'inspections' ? byHolder : 0;
  const notFinal = held + undated;
  const unbalanced = work ? work.rows.filter((r) => r.o && !balances(r.o)) : [];
  // Assigned lately and not done yet is normal: the share completed keeps rising for a while after a period ends.
  const recent = period.to >= addDays(today, -30);
  const what = kind === 'orders' ? 'work orders' : kind === 'inspections' ? 'inspections' : 'work orders and inspections';
  const openRow = openId != null ? rows.find((r) => r.techId === openId) ?? work?.rows.find((r) => r.techId === openId) ?? null : null;
  const compareRows = rows.filter((r) => picked.includes(String(r.techId)));

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Technician', width: 240, sortValue: (r) => r.name, render: (r) => <>
      <span className="n-strong">{r.name}</span>
      {r.o && !balances(r.o) && <> <Badge tone="stop">Doesn’t add up</Badge></>}
    </> },
    { key: 'assigned', label: 'Assigned', kind: 'num', total: 'sum', sortValue: (r) => nums(r, kind).assigned, render: (r) => nums(r, kind).assigned },
    { key: 'kept', label: 'Completed of kept', kind: 'num', total: share(all.doneOfAssigned, all.kept), sortValue: (r) => pct(nums(r, kind).doneOfAssigned, nums(r, kind).kept),
      render: (r) => { const n = nums(r, kind); return <span className="n-strong">{share(n.doneOfAssigned, n.kept)}</span>; } },
    { key: 'done', label: 'Completed of assigned', kind: 'num', total: share(all.doneOfAssigned, all.assigned), sortValue: (r) => pct(nums(r, kind).doneOfAssigned, nums(r, kind).assigned),
      render: (r) => { const n = nums(r, kind); return share(n.doneOfAssigned, n.assigned); } },
    { key: 'open', label: 'Open at start → end', kind: 'num', total: `${num(all.openStart)} → ${num(all.openEnd)}`, sortValue: (r) => nums(r, kind).openEnd,
      render: (r) => { const n = nums(r, kind); return `${n.openStart} → ${n.openEnd}`; } },
  ];
  /* A period in which nobody was given anything (a quiet day): a column of noughts says nothing, so the
     columns about what was assigned give way to what was completed, and the card says nothing was assigned. */
  const noneGiven = !!work && total === 0 && rows.length > 0;
  const anyDone = rows.some((r) => nums(r, kind).completed > 0);
  const shownColumns: Column<Row>[] = noneGiven ? [columns[0],
    ...(anyDone ? [{ key: 'completed', label: 'Completed in the period', kind: 'num' as const, total: 'sum' as const, sortValue: (r: Row) => nums(r, kind).completed, render: (r: Row) => nums(r, kind).completed }] : []),
    columns[columns.length - 1]] : columns;

  return (
    <Card>
      <CardHead title={`Assigned and completed\u00a0· ${periodLabel}`}
        sub={shown ? 'How many jobs each technician was given in the period, how many of those were completed, and the open work held from the start of the period to its end. These are job counts, not effort: a five-minute job and a two-day job count the same.'
          : 'How many jobs each technician was given, and how many of those were completed. These are job counts, not effort.'}
        actions={<>
          {shown && (!work || rows.length > 1) && <>
            <MultiSelect label="Technicians to compare" all="Pick technicians to compare" noun="technicians" noAll value={picked} onChange={setPicked}
              items={rows.map((r) => ({ key: String(r.techId), label: r.name }))} />
            <Button size="sm" disabled={compareRows.length < 2} onClick={() => setComparing(true)}>Compare {compareRows.length >= 2 ? compareRows.length : ''}</Button>
          </>}
          <Button size="sm" variant={shown ? 'ghost' : undefined} aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide assigned and completed' : 'Show assigned and completed'}</Button>
        </>} />
      {shown && <>
      <Toolbar>
        <Seg label="Count" value={kind} onChange={setKind}
          items={[{ key: 'orders', label: 'Work orders' }, { key: 'inspections', label: 'Inspections' }, { key: 'both', label: 'Both' }]} />
      </Toolbar>
      {data && 'error' in data && <CardBody><Alert tone="stop" title="Assigned and completed could not be read">{data.error}</Alert></CardBody>}
      {!(data && 'error' in data) && <>
        {/* One line that is always here, so the notices do not push the table down when the numbers arrive. */}
        <CardBody>
          <p className="n-m0 n-hold-lines" aria-live="polite">
            {!work ? <span className="n-muted">Reading {what} from {fmtDate(period.from)} to {fmtDate(period.to)}…</span>
              : notFinal > 0 ? <><Badge tone="warn">Can still change</Badge> {plural(notFinal, 'work order')} not fully read from AppWork yet.{' '}
                <TextButton aria-expanded={why} onClick={() => setWhy(!why)}>{why ? 'Hide why' : 'Why'}</TextButton></>
              : noneGiven ? null : <span className="n-muted">Every {kind === 'inspections' ? 'inspection' : 'work order'} in this period has been read from AppWork.</span>}
            {noneGiven && <>{notFinal > 0 && ' '}No {what} were given to a technician {when}{anyDone ? '.' : ', and none completed.'}</>}
          </p>
        </CardBody>
        {why && notFinal > 0 && (
          <CardBody>
            <Alert tone="warn" title="These numbers are not final until this is gone">
              {held > 0 && <p className="n-m0">{plural(held, 'work order')} in this period {held === 1 ? 'is' : 'are'} counted for whoever holds {held === 1 ? 'it' : 'them'} now, on the day AppWork says {held === 1 ? 'it was' : 'they were'} assigned.</p>}
              {undated > 0 && <p className="n-m0">{plural(undated, 'cancelled work order')} {undated === 1 ? 'has' : 'have'} no cancellation date yet, so the portal cannot say when {undated === 1 ? 'it was' : 'they were'} cancelled or who had {undated === 1 ? 'it' : 'them'}. Any cancelled in this period will be added.</p>}
              <p className="n-m0">The reads every three hours fill in the history from AppWork, newest first.</p>
            </Alert>
          </CardBody>
        )}
        {unbalanced.length > 0 && kind !== 'inspections' && (
          <CardBody>
            <Alert tone="stop" title={`${plural(unbalanced.length, 'technician')} whose numbers don’t add up`}>
              Open at start, plus assigned and reopened, less completed, cancelled and moved away, should be open at the end: {unbalanced.map((r) => r.name).join(', ')}.
            </Alert>
          </CardBody>
        )}
        {/* A quiet day has other columns, so it keeps its own order: a remembered sort on Assigned would find no column. */}
        <DataTable key={noneGiven ? 'quiet' : 'usual'} caption={`Assigned and completed, ${what}`} stickyKey={noneGiven ? 'cm.tech.assigned.quiet' : 'cm.tech.assigned'}
          rows={rows} rowKey={(r) => String(r.techId)} columns={shownColumns} loading={work ? undefined : team}
          defaultSort={{ key: noneGiven ? (anyDone ? 'completed' : 'open') : 'assigned', dir: 'desc' }} onRowClick={(r) => setOpenId(r.techId)} selected={(r) => r.techId === openId}
          totalsTop totalsLabel={(rs) => `Total, ${plural(rs.length, 'technician')}`} pageSize={FIRST} showAll="technicians"
          empty={<Empty title={`No ${what} were given to a technician or open with one ${when}`}>Try another period.</Empty>} />
        <CardBody>
          <Footnote>
            Assigned counts the {what} given to the technician {when}, each once.
            {' '}The total adds up every technician’s counts, and its shares are worked out from those sums.
            {kind !== 'inspections' && ' A work order that moved between technicians counts once for each of them, so it is in the total more than once.'}
            {kind !== 'inspections' && ' Kept is what was left with the technician: assigned, less cancelled and moved away. Completed of kept is how many of those the technician has completed as of now, so only work still open brings it down. Completed of assigned is the same completions out of everything assigned, so cancelled and moved away bring it down too. Neither counts in the ranking.'}
            {kind !== 'orders' && ' Inspections count for whoever holds them now, as given on the day they were created: AppWork gives the portal no history for an inspection; cancelled ones are left out.'}
            {' '}With nothing to count, a share shows 0 of 0 and 0%.
            {recent && ' This period is recent, so both shares are still rising as the technicians finish what they were given.'}
            {' '}Open at start → end is what the technician held open just before the first day and at the end of the last, in New York days.
            {kind !== 'inspections' && ' A past period can change: both shares are as of now, so an order finished, reopened, cancelled or given to someone else later changes them, and history that reaches the portal late changes any number here.'}
          </Footnote>
        </CardBody>
      </>}
      </>}
      {openRow && work && read && (
        <AssignedRecord r={openRow} kind={kind} total={total} read={read} months={work.months} period={period} periodLabel={periodLabel} when={when}
          recent={recent} onClose={() => setOpenId(null)} />
      )}
      {comparing && compareRows.length >= 2 && (
        <Drawer wide onClose={() => setComparing(false)} title={`Compare ${plural(compareRows.length, 'technician')}`} context={`Assigned and completed\u00a0· ${periodLabel}`}
          footer={<Button onClick={() => setComparing(false)}>Close</Button>}>
          <CompareTable rows={compareRows} kind={kind} total={total} />
          <Footnote>Job counts, not effort. Kept is assigned, less cancelled and moved away. Both shares are as of now{recent ? ', and still rising for this recent period' : ''}.</Footnote>
        </Drawer>
      )}
    </Card>
  );
}

/** Two or more technicians side by side: a line per number, a column each. */
function CompareTable({ rows, kind, total }: { rows: Row[]; kind: Kind; total: number }) {
  type Line = { key: string; label: string; v: (r: Row) => string | number };
  const o = (r: Row) => r.o;
  const lines: Line[] = [
    { key: 'assigned', label: 'Assigned', v: (r) => nums(r, kind).assigned },
    { key: 'kept', label: 'Completed of kept', v: (r) => { const n = nums(r, kind); return share(n.doneOfAssigned, n.kept); } },
    { key: 'done', label: 'Completed of assigned', v: (r) => { const n = nums(r, kind); return share(n.doneOfAssigned, n.assigned); } },
    { key: 'completed', label: 'Completed in the period, whenever assigned', v: (r) => nums(r, kind).completed },
    { key: 'open', label: 'Open at start → end', v: (r) => { const n = nums(r, kind); return `${n.openStart} → ${n.openEnd}`; } },
    { key: 'share', label: 'Share of all assigned', v: (r) => `${pct(nums(r, kind).assigned, total)}%` },
    ...(kind !== 'inspections' ? [
      { key: 'reopenedDone', label: 'Reopened after completed (work orders)', v: (r: Row) => o(r)?.reopenedDone ?? 0 },
      { key: 'reopenedCancelled', label: 'Brought back after cancelled (work orders)', v: (r: Row) => o(r)?.reopenedCancelled ?? 0 },
      { key: 'cancelled', label: 'Times cancelled', v: (r: Row) => o(r)?.cancelled ?? 0 },
      { key: 'cancelledOrders', label: 'Different work orders cancelled', v: (r: Row) => new Set(o(r)?.orders.cancelled ?? []).size },
      { key: 'moved', label: 'Moved away (work orders)', v: (r: Row) => o(r)?.movedAway ?? 0 },
    ] : []),
  ];
  const cols: Column<Line>[] = [
    { key: 'label', label: 'Number', noSort: true, render: (l) => <span className="n-strong">{l.label}</span> },
    ...rows.map((r) => ({ key: `t${r.techId}`, label: r.name, kind: 'num' as const, noSort: true, render: (l: Line) => l.v(r) })),
  ];
  return <DataTable caption="Technicians compared" rows={lines} rowKey={(l) => l.key} columns={cols} compact />;
}

function AssignedRecord({ r, kind, total, read, months, period, periodLabel, when, recent, onClose }: {
  r: Row; kind: Kind; total: number; read: AssignedRead; months: { key: string; from: string; to: string }[];
  period: Period; periodLabel: string; when: string; recent: boolean; onClose: () => void;
}) {
  const n = nums(r, kind);
  const o = r.o, i = r.i;
  const [show, setShow] = useState<string | null>(null);
  const buckets: Bucket[] = [
    ...(o && kind !== 'inspections' ? [
      { key: 'openStart', label: 'Work orders open at the start', ids: o.orders.openStart },
      { key: 'assigned', label: 'Work orders assigned', ids: o.orders.assigned },
      // One order can be reopened, completed or cancelled more than once: the list names it once.
      { key: 'reopenedDone', label: 'Work orders reopened after they were completed', ids: [...new Set(o.orders.reopenedDone)] },
      { key: 'reopenedCancelled', label: 'Work orders brought back after they were cancelled', ids: [...new Set(o.orders.reopenedCancelled)] },
      { key: 'completed', label: 'Work orders completed', ids: [...new Set(o.orders.completed)] },
      { key: 'cancelled', label: 'Work orders cancelled', ids: [...new Set(o.orders.cancelled)] },
      { key: 'movedAway', label: 'Work orders moved away', ids: o.orders.movedAway },
      { key: 'openEnd', label: 'Work orders open at the end', ids: o.orders.openEnd },
      { key: 'ofCompleted', label: 'Assigned, completed by them', ids: o.orders.ofAssigned.completed },
      { key: 'ofOpen', label: 'Assigned, still open with them', ids: o.orders.ofAssigned.open },
      { key: 'ofCancelled', label: 'Assigned, cancelled', ids: o.orders.ofAssigned.cancelled },
      { key: 'ofMoved', label: 'Assigned, moved away', ids: o.orders.ofAssigned.movedAway },
    ] : []),
    ...(i && kind !== 'orders' ? [
      { key: 'iOpenStart', label: 'Inspections open at the start', ids: i.orders.openStart, inspections: true },
      { key: 'iCreated', label: 'Inspections created', ids: i.orders.created, inspections: true },
      { key: 'iCompleted', label: 'Inspections completed', ids: i.orders.completed, inspections: true },
      { key: 'iOpenEnd', label: 'Inspections open at the end', ids: i.orders.openEnd, inspections: true },
    ] : []),
  ];
  const chosen = buckets.find((b) => b.key === show) ?? null;
  const pick = (key: string) => setShow(show === key ? null : key);
  type Flow = { key: string; label: string; n: number; sign: string; sub?: string };
  // A line counts each time it happened, so that the lines add up; the different orders are said when fewer.
  const times = (ids: number[]) => { const n = new Set(ids).size; return n < ids.length ? plural(n, 'different work order') : null; };
  const flow: Flow[] = o && kind !== 'inspections' ? [
    { key: 'openStart', label: 'Open at the start', n: o.openStart, sign: '' },
    { key: 'assigned', label: 'Assigned', n: o.assigned, sign: '+' },
    { key: 'reopenedDone', label: 'Reopened after it was completed, back to them', n: o.reopenedDone, sign: '+', sub: times(o.orders.reopenedDone) ?? undefined },
    { key: 'reopenedCancelled', label: 'Brought back after it was cancelled', n: o.reopenedCancelled, sign: '+', sub: times(o.orders.reopenedCancelled) ?? undefined },
    { key: 'completed', label: 'Completed', n: o.completed, sign: '−', sub: [times(o.orders.completed), o.completedReopenedLater ? `${o.completedReopenedLater} reopened later` : null].filter(Boolean).join('; ') || undefined },
    { key: 'cancelled', label: 'Cancelled', n: o.cancelled, sign: '−', sub: times(o.orders.cancelled) ?? undefined },
    { key: 'movedAway', label: 'Moved away to someone else', n: o.movedAway, sign: '−' },
    { key: 'openEnd', label: 'Open at the end', n: o.openEnd, sign: '=' },
  ] : [];
  const fate: Flow[] = o && kind !== 'inspections' ? [
    { key: 'ofCompleted', label: 'Completed by them', n: o.ofAssigned.completed, sign: '' },
    { key: 'ofOpen', label: 'Still open with them', n: o.ofAssigned.open, sign: '' },
    { key: 'ofCancelled', label: 'Cancelled', n: o.ofAssigned.cancelled, sign: '' },
    { key: 'ofMoved', label: 'Moved away (someone else holds or completed it)', n: o.ofAssigned.movedAway, sign: '' },
  ] : [];
  const flowCols: Column<Flow>[] = [
    { key: 'label', label: 'Work orders', noSort: true, render: (f) => <>{f.sign && <span className="n-mono">{f.sign}&nbsp;</span>}<span className="n-strong">{f.label}</span>{f.sub && <span className="n-sub">{f.sub}</span>}</> },
    { key: 'n', label: 'How many', kind: 'num', noSort: true, render: (f) => f.n },
  ];
  // Month by month, when the period spans more than one.
  const names = useMemo(() => new Map(Object.entries(read.names).map(([k, v]) => [Number(k), v])), [read]);
  const perMonth = useMemo(() => (months.length < 2 ? [] : months.map((m) => {
    const f = assignedVsCompleted(read.orders, m.from, m.to, names).techs.find((x) => x.techId === r.techId) ?? null;
    const ins = inspectionCounts(read.inspections, m.from, m.to).find((x) => x.techId === r.techId) ?? null;
    return { key: m.key, from: m.from, ...nums({ ...r, o: f, i: ins }, kind) };
  })), [months, read, names, r, kind]);
  type M = (typeof perMonth)[number];
  const monthCols: Column<M>[] = [
    { key: 'key', label: 'Month', sortValue: (m) => m.key, render: (m) => new Date(`${m.from}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) },
    { key: 'assigned', label: 'Assigned', kind: 'num', sortValue: (m) => m.assigned, render: (m) => m.assigned },
    { key: 'kept', label: 'Completed of kept', kind: 'num', sortValue: (m) => pct(m.doneOfAssigned, m.kept), render: (m) => <span className="n-strong">{share(m.doneOfAssigned, m.kept)}</span> },
    { key: 'done', label: 'Completed of assigned', kind: 'num', sortValue: (m) => pct(m.doneOfAssigned, m.assigned), render: (m) => share(m.doneOfAssigned, m.assigned) },
    { key: 'completed', label: 'Completed in the month', kind: 'num', sortValue: (m) => m.completed, render: (m) => m.completed },
    { key: 'open', label: 'Open at start → end', kind: 'num', sortValue: (m) => m.openEnd, render: (m) => `${m.openStart} → ${m.openEnd}` },
  ];
  const jobCols: Column<AssignedJob>[] = [
    { key: 'where', label: 'Where', sortValue: (j) => j.where, render: (j) => <><span className="n-strong">{j.where || 'No place given'}</span>
      <span className="n-sub"><a className="n-link" href={`https://admin.appworkco.com/${chosen?.inspections ? 'inspections' : 'orders'}/${j.id}`} target="_blank" rel="noreferrer">
        {chosen?.inspections ? `Inspection #${j.id}` : `Work order #${j.id}`}</a></span></> },
    { key: 'what', label: 'What', render: (j) => j.what || 'No category' },
    { key: 'created', label: 'Created', sortValue: (j) => j.created ?? '', render: (j) => fmtDate(j.created) },
    { key: 'completed', label: 'Completed', sortValue: (j) => j.completed ?? '', render: (j) => (j.completed ? fmtDate(j.completed) : 'Not completed') },
  ];
  const jobs = chosen ? chosen.ids.map((id) => (chosen.inspections ? read.inspJobs[id] : read.jobs[id])).filter(Boolean) : [];
  // A list in which nothing is completed (still open, cancelled) has no such column, rather than an empty one.
  const shownJobCols = jobs.some((j) => j.completed) ? jobCols : jobCols.filter((c) => c.key !== 'completed');
  return (
    <Drawer wide onClose={onClose} title={r.name} context={`Assigned and completed\u00a0· ${periodLabel}`} footer={<Button onClick={onClose}>Close</Button>}>
      {o && !balances(o) && kind !== 'inspections' && <Alert tone="stop" title="These numbers don’t add up">Open at the start, plus assigned and reopened, less completed, cancelled and moved away, is not what was held open at the end.</Alert>}
      {o && o.byHolder > 0 && kind !== 'inspections' && <Alert tone="warn" title={o.byHolder === 1 ? 'A work order here is counted by who holds it now' : `${o.byHolder} work orders here are counted by who holds them now`}>
        {o.byHolder === 1 ? 'Its history has' : 'Their history has'} not been read from AppWork yet; the reads every three hours fill it in.</Alert>}
      <Figures label={`${r.name}, assigned and completed`} items={[
        { label: 'Assigned', value: n.assigned, sub: `${pct(n.assigned, total)}% of all ${total.toLocaleString('en-US')} assigned${kind === 'both' ? `; ${o?.assigned ?? 0} work orders, ${i?.created ?? 0} inspections` : ''}` },
        { label: 'Completed of kept', value: `${pct(n.doneOfAssigned, n.kept)}%`, sub: `${n.doneOfAssigned} of ${n.kept}, as of now${recent ? '; still rising' : ''}` },
        { label: 'Completed of assigned', value: `${pct(n.doneOfAssigned, n.assigned)}%`, sub: `${n.doneOfAssigned} of ${n.assigned}, cancelled and moved away included` },
        { label: 'Completed in the period', value: n.completed, sub: 'Whenever they were assigned (Jobs done in the ranking counts these)' },
        { label: 'Open at start → end', value: `${n.openStart} → ${n.openEnd}` },
      ]} />
      {flow.length > 0 && (
        <section className="n-stack tight" aria-labelledby="a-flow">
          <h3 id="a-flow" className="n-h3">How the work orders add up</h3>
          <DataTable caption="How the work orders add up" rows={flow} rowKey={(f) => f.key} columns={flowCols} compact onRowClick={(f) => pick(f.key)} selected={(f) => f.key === show} />
          <p className="n-sub n-m0">{o && balances(o) ? 'It adds up.' : 'It does not add up; see above.'} Click a line to see the work orders behind it.</p>
        </section>
      )}
      {fate.length > 0 && (
        <section className="n-stack tight" aria-labelledby="a-fate">
          <h3 id="a-fate" className="n-h3">What became of the {plural(o!.assigned, 'work order')} assigned, as of now</h3>
          <DataTable caption="What became of the work orders assigned" rows={fate} rowKey={(f) => f.key} columns={flowCols} compact onRowClick={(f) => pick(f.key)} selected={(f) => f.key === show} />
        </section>
      )}
      {i && kind !== 'orders' && (
        <section className="n-stack tight" aria-labelledby="a-insp">
          <h3 id="a-insp" className="n-h3">Inspections</h3>
          <DataTable caption="Inspections" compact rowKey={(f) => f.key} columns={flowCols} onRowClick={(f) => pick(f.key)} selected={(f) => f.key === show} rows={[
            { key: 'iOpenStart', label: 'Open at the start', n: i.openStart, sign: '' },
            { key: 'iCreated', label: 'Created, theirs now', n: i.created, sign: '+' },
            { key: 'iCompleted', label: 'Completed', n: i.completed, sign: '−' },
            { key: 'iOpenEnd', label: 'Open at the end', n: i.openEnd, sign: '=' },
          ]} />
          <p className="n-sub n-m0">By the day each was created and whoever holds it now: AppWork gives the portal no history for inspections.</p>
        </section>
      )}
      {chosen && (
        <section className="n-stack tight" aria-labelledby="a-jobs">
          <h3 id="a-jobs" className="n-h3">{chosen.label}&nbsp;· {jobs.length}</h3>
          <DataTable caption={chosen.label} rows={jobs} rowKey={(j) => String(j.id)} columns={shownJobCols} compact defaultSort={{ key: 'created', dir: 'desc' }}
            empty={<Empty title="None" />} />
        </section>
      )}
      {perMonth.length > 1 && (
        <section className="n-stack tight" aria-labelledby="a-months">
          <h3 id="a-months" className="n-h3">Month by month</h3>
          <DataTable caption="Assigned and completed, month by month" rows={perMonth} rowKey={(m) => m.key} columns={monthCols} compact defaultSort={{ key: 'key', dir: 'asc' }} />
        </section>
      )}
      <Footnote>Job counts, not effort. A work order completed, reopened and completed again counts as completed twice; the two shares count it once, if it is completed now. Kept is assigned, less cancelled and moved away. Only work reopened after it was completed can say anything about how well it was done; a cancelled order brought back does not. Days are New York days.</Footnote>
    </Drawer>
  );
}
