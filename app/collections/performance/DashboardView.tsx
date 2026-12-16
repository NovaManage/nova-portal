'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useRmRead } from '@/components/collections/useRmRead';
import { refreshDashboard } from '@/lib/collections-dashboard-actions';
import type { PerfDay, PerfLast, PerfRun } from '@/lib/collections-performance-data';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, DatePicker, Empty, Footnote, Icon, Kpi, Menu, Page, PageHead, PropertyFilter, Seg, Tabs, Toolbar,
  sortRows, usePropertyPick, useSticky, fmtDate, fmtDateTime, fmtMoney, type Column,
} from '@/components/ui';
import { matchesPick, NO_PICK, pickIsEmpty, pickOptions, type Foundation } from '@/lib/property-foundation';
import { exportName, saveFile, tablePdf, tableXlsx, type ExportCol, type ExportTable } from '@/lib/table-export';

/*
 * Collections performance, read every day at a glance: one sentence on how the month
 * stands, the headline figures (a short amount always with its exact value to the cent),
 * the breakdown by portfolio or by manager three levels deep, and the tenants with a
 * balance, all on one page. A day picker shows any day kept, as it stood that day.
 */

type Coll = { portfolio: string; property: string; manager: string; rent_charged: number; s8_charged: number; other_charged: number; rent_open: number; s8_open: number; other_open: number };
type Owe = { id: number; tenant: string; units: string; property: string; portfolio: string; manager: string; status: string; moved_out: string;
  open_rent: number; open_s8: number; open_other: number; open_prior: number; open_s8_prior: number; unapplied: number; balance: number; sub_removed?: number };
type Sub = { id: number; tenant: string; units: string; property: string; portfolio: string; manager: string; moved_out: string; status: string;
  s_month: number; s_1: number; s_2: number; s_3_5: number; s_6_11: number; s_12p: number; s_total: number; balance: number; agency: string };

/* Since Dec 15 2026 a row's portfolio is its property group's name (lib/collections-dashboard dashboardPlaces).
   A day kept from before names it by the old code, shown in words; nothing new is ever written with these. */
const OLD_CODES = ['SBM', 'CRA', 'CT', 'AD', 'SD', 'NB'];
const OLD_NAMES: Record<string, string> = { SBM: 'SBM', CRA: 'Carriage-Regency', CT: 'BHNV CT', AD: 'Alden-Dean', SD: 'Silas Deane', NB: 'West Main Street' };
const pname = (p: string) => OLD_NAMES[p] ?? p;
const BUCKETS: [keyof Sub, string][] = [['s_month', 'This month'], ['s_1', '1 month'], ['s_2', '2 months'], ['s_3_5', '3–5 months'], ['s_6_11', '6–11 months'], ['s_12p', '12+ months']];
const NO_AGENCY = 'No subsidy set in RM';
/** The two tenant lists' first sort, shared by the table and its download. */
const OWES_SORT = { key: 'balance', dir: 'desc' } as const;
const SUB_SORT = { key: 's_total', dir: 'desc' } as const;

const pct2 = (n: number) => `${(n * 100).toFixed(2)}%`;
const int = (n: number) => n.toLocaleString('en-US');
/** The report's dates arrive as 11/15/2026 (and "moved out 11/12/2026"); the portal shows Nov 15, 2026. Display only. */
const usDate = (t: string) => t ? t.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (_, m, d, y) => fmtDate(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`)) : t;
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + Number(f(x) || 0), 0);
/** 80%+ on track, 70–79.99% watch, under 70% behind: the state colours, as the original report had them. */
const band = (p: number) => (p >= 0.8 ? 'ok' : p >= 0.7 ? 'warn' : 'stop') as 'ok' | 'warn' | 'stop';
const uniq = (a: string[]) => [...new Set(a.filter(Boolean))].sort();
const portOrder = (a: string[]) => OLD_CODES.filter((p) => a.includes(p)).concat(uniq(a).filter((p) => !OLD_CODES.includes(p)));
/** A figure in a pill: never broken across lines ("63.5 / 0%" on a phone at 160% text, Dec 16 2026); the table scrolls instead. */
const Pct = ({ p }: { p: number }) => <Badge tone={band(p)} className="n-tabular">{pct2(p)}</Badge>;
/** 11/29/2026 as 2026-11-29, for a file name. */
const isoDay = (t: string) => t.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/, (_, m, d, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);

/** % collected, charged, open and owed for one slice of the collections rows and the owes list. */
function collStats(cs: Coll[], os: Owe[]) {
  const rc = sum(cs, (r) => r.rent_charged), sc = sum(cs, (r) => r.s8_charged), oc = sum(cs, (r) => r.other_charged);
  const ro = sum(cs, (r) => r.rent_open), so = sum(cs, (r) => r.s8_open), oo = sum(cs, (r) => r.other_open);
  const ch = rc + sc + oc, op = ro + so + oo;
  return { pct_rent: rc ? 1 - ro / rc : 0, pct_s8: sc ? 1 - so / sc : 0, has_s8: Math.abs(sc) > 0.004, pct_total: ch ? 1 - op / ch : 0,
    charged: ch, open: op, owing: os.length, owed: sum(os, (o) => o.balance) };
}
/** This month's Section 8 charged and % collected, and open Section 8 of every age, for one slice. */
function subStats(cs: Coll[], ss: Sub[]) {
  const ch = sum(cs, (r) => r.s8_charged), op = sum(cs, (r) => r.s8_open);
  const om = sum(ss, (r) => r.s_month), ot = sum(ss, (r) => r.s_total);
  return { pct: ch ? 1 - op / ch : 0, has: Math.abs(ch) > 0.004, charged: ch, open_month: om, open_prior: ot - om, open_total: ot,
    tenants: ss.filter((r) => r.s_total > 0.004).length };
}

type Tab = 'collections' | 'subsidy';

export default function DashboardView({ run, foundation, last, days = [], latest = null, canRefresh, part = false,
  showIssues = false, tabs = ['collections', 'subsidy'] }: {
  run: PerfRun | null; last: PerfLast | null;
  /** The one property foundation, for the property filter (each row carries its property_id: withPlaces). */
  foundation: Foundation;
  /** Every day kept, newest first; one per day. */
  days?: PerfDay[]; latest?: string | null;
  canRefresh: boolean;
  /** Someone limited to certain properties: the rows are already only theirs (performancePart). */
  part?: boolean;
  /** Data problems (the part of that name): what the last read couldn't use. */
  showIssues?: boolean;
  /** The figures this person holds: Collections figures and Subsidy figures are parts of their own. */
  tabs?: Tab[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [tab, setTab] = useState<Tab>(tabs[0] ?? 'collections');
  // A link ending #subsidy opens the Subsidy tab.
  useEffect(() => { if (window.location.hash === '#subsidy') setTab('subsidy'); }, []);
  const go = (t: Tab) => { setTab(t); history.replaceState(null, '', `${window.location.pathname}${window.location.search}${t === 'subsidy' ? '#subsidy' : ''}`); };
  const showDay = (day: string) => router.push(`${pathname}${day === latest ? '' : `?day=${day}`}${tab === 'subsidy' ? '#subsidy' : ''}`);
  const reader = useRmRead(async () => { const r = await refreshDashboard(); if (r.ok) router.push(pathname); return r; });

  const failed = last && last.status === 'failed' && (!run || new Date(last.started_at) > new Date(run.finished_at));
  const running = last && last.status === 'running' && Date.now() - new Date(last.started_at).getTime() < 6 * 60_000;
  const d = run?.data;
  const earlier = run && latest && run.as_of !== latest;

  return (
    <Page template="list">
      <PageHead title="Collections performance"
        lede={d ? (tab === 'collections' ? collTakeaway(d) : subTakeaway(d)) : 'Not worked out yet.'}
        // The day shown and Refresh now sit together: both are about which day's figures these are.
        actions={run || canRefresh ? <>
          {run && <DayPicker days={days} value={run.as_of} latest={latest} onPick={showDay} />}
          {canRefresh && <Button variant="primary" busy={reader.reading || !!running} onClick={reader.read}>{running ? 'Reading Rent Manager…' : 'Refresh now'}</Button>}
        </> : undefined} />

      {run && <Tabs label="Show" idPrefix="perf" value={tab} onChange={go}
        items={([{ key: 'collections', label: 'Collections' }, { key: 'subsidy', label: 'Subsidy' }] as { key: Tab; label: string }[]).filter((t) => tabs.includes(t.key))} />}
      {run && d && <p className="n-sub">{d.month}&nbsp;· charges through {usDate(d.through)}&nbsp;· {run.trigger === 'refresh' ? 'refreshed' : 'worked out'} from Rent Manager {fmtDateTime(run.finished_at)}.</p>}
      {reader.alert}
      {earlier && <Alert tone="info" title={`You are looking at ${fmtDate(run!.as_of, { weekday: true })}, kept as it stood that day.`}
        action={{ label: `Back to the latest (${fmtDate(latest!, { year: false })})`, onClick: () => showDay(latest!) }} />}
      {failed && <Alert tone={run ? 'warn' : 'stop'} title={run ? `The latest run (${fmtDateTime(last!.started_at)}) failed; this is the last good one.` : 'The last run failed.'}>{last!.error}</Alert>}

      {run && !d ? (
        <Card className="n-maxw"><Empty title="Hidden">The figures are part of Collections figures and Subsidy figures, which you don’t have.</Empty></Card>
      ) : !run ? (
        <Card className="n-maxw"><Empty title="No figures yet">{canRefresh ? 'Press Refresh now to work the figures out from Rent Manager (a minute or two).'
          : 'The figures are worked out each morning; they will show here after the first run.'}</Empty></Card>
      ) : tab === 'collections'
        ? <Collections key={run.as_of} foundation={foundation} coll={d.collections} owes={d.owes} month={d.month} through={usDate(d.through)} day={isoDay(d.through)} issues={showIssues && !part ? run.issues : null} part={part} />
        : <Subsidy key={run.as_of} foundation={foundation} coll={d.collections} subsidy={d.subsidy} month={d.month} through={usDate(d.through)} day={isoDay(d.through)} issues={showIssues && !part ? run.issues : null} part={part} />}
    </Page>
  );
}

/**
 * The day shown: a calendar where only the days kept can be picked (one a day, each as it stood
 * that day), with a step back and forward to the day kept before or after.
 */
function DayPicker({ days, value, latest, onPick }: { days: PerfDay[]; value: string; latest: string | null; onPick: (d: string) => void }) {
  const kept = useMemo(() => days.map((d) => d.as_of), [days]);
  if (days.length < 2) return <span className="n-sub">Showing {fmtDate(value, { weekday: true })}</span>;
  const i = kept.indexOf(value);
  const older = kept[i + 1]; const newer = i > 0 ? kept[i - 1] : undefined;
  return (
    <div className="n-row tight fit" role="group" aria-label="The day shown">
      <Button size="sm" icon variant="secondary" disabled={!older} onClick={() => older && onPick(older)} aria-label="The day before"><Icon name="arrowLeft" /></Button>
      <DatePicker label="Day to show" value={value} available={kept} onChange={onPick} note="Only days with figures kept can be picked."
        text={value === latest ? `Latest\u00a0· ${fmtDate(value, { weekday: true })}` : undefined} />
      <Button size="sm" icon variant="secondary" disabled={!newer} onClick={() => newer && onPick(newer)} aria-label="The day after"><Icon name="arrowRight" /></Button>
    </div>
  );
}

/** One sentence on how the month stands. */
function collTakeaway(d: { collections: Coll[]; owes: Owe[]; month: string }) {
  const t = collStats(d.collections, d.owes);
  const ports = portOrder(d.collections.map((r) => r.portfolio)).map((p) => ({ p, s: collStats(d.collections.filter((r) => r.portfolio === p), []) }));
  const high = [...ports].sort((a, b) => b.s.pct_total - a.s.pct_total)[0];
  const low = [...ports].sort((a, b) => a.s.pct_total - b.s.pct_total)[0];
  const most = uniq(d.owes.map((o) => o.manager)).map((m) => { const os = d.owes.filter((o) => o.manager === m); return { m, owed: sum(os, (o) => o.balance), n: os.length }; })
    .sort((a, b) => b.owed - a.owed)[0];
  return `${pct2(t.pct_total)} of ${d.month} charges collected so far.`
    + (high && low ? ` ${pname(high.p)} leads at ${pct2(high.s.pct_total)}; ${pname(low.p)} trails at ${pct2(low.s.pct_total)}.` : '')
    + (most ? ` ${most.m}’s tenants owe the most, ${fmtMoney(most.owed)} across ${int(most.n)} tenants.` : '');
}
function subTakeaway(d: { collections: Coll[]; subsidy: Sub[] }) {
  const t = subStats(d.collections, d.subsidy);
  const old = sum(d.subsidy, (r) => r.s_3_5 + r.s_6_11 + r.s_12p);
  return `${pct2(t.pct)} of this month’s Section 8 collected. ${fmtMoney(t.open_total)} of Section 8 is open across ${int(t.tenants)} tenants; ${fmtMoney(old)} of it is 3 or more months old.`;
}

/** A headline amount: short ($1.2M) with its exact value to the cent beneath it, always. */
const Amount = ({ label, v, sub }: { label: string; v: number; sub: React.ReactNode }) =>
  <Kpi label={label} value={fmtMoney(v, { whole: true })} sub={<><span className="n-tabular">{fmtMoney(v)}</span><br />{sub}</>} />;

/* --------------------------------------------------- the grouped breakdown */

type Level = 'portfolio' | 'manager';
type TreeCol<S> = { key: string; label: string; num?: boolean; value: (s: S) => number; cell: (s: S) => React.ReactNode };

/**
 * A breakdown three levels deep: portfolio → manager → property, or manager → portfolio →
 * property. A middle row with one property names it instead of opening. Every column sorts
 * (each level in its own order); Expand all opens every level.
 */
function Grouped<S>({ title, sub, coll, stats, cols, first, stickyKey }: {
  title: string; sub: string; coll: Coll[]; stickyKey: string; first: (top: Level) => string;
  stats: (cs: Coll[], key: { portfolio?: string; manager?: string; property?: string }) => S; cols: TreeCol<S>[];
}) {
  const [top, setTop] = useSticky<Level>(`${stickyKey}.by`, 'portfolio');
  const [sort, setSort] = useSticky<{ key: string; dir: 1 | -1 } | null>(`${stickyKey}.sort`, null);
  const mid: Level = top === 'portfolio' ? 'manager' : 'portfolio';
  const label = (lv: Level, v: string) => (lv === 'portfolio' ? pname(v) : v);
  const order = (lv: Level, vals: string[], scope: (v: string) => S) => {
    const base = lv === 'portfolio' ? portOrder(vals) : uniq(vals);
    if (!sort) return base;
    const col = cols.find((c) => c.key === sort.key);
    if (sort.key === 'name') return [...base].sort((a, b) => label(lv, a).localeCompare(label(lv, b)) * sort.dir);
    return col ? [...base].sort((a, b) => (col.value(scope(a)) - col.value(scope(b))) * sort.dir) : base;
  };
  const tops = order(top, coll.map((r) => r[top]), (t) => stats(coll.filter((r) => r[top] === t), { [top]: t }));
  const midsOf = (t: string) => { const tc = coll.filter((r) => r[top] === t); return order(mid, tc.map((r) => r[mid]), (m) => stats(tc.filter((r) => r[mid] === m), { [top]: t, [mid]: m })); };
  const propsOf = (t: string, m: string) => uniq(coll.filter((r) => r[top] === t && r[mid] === m).map((r) => r.property));
  const keys = tops.flatMap((t) => [t, ...midsOf(t).filter((m) => propsOf(t, m).length > 1).map((m) => `${t}|${m}`)]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const allOpen = tops.length > 0 && tops.every((t) => open.has(t));
  const flip = (k: string) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const tog = (k: string, text: string, depth: number) => (
    <button type="button" className={`n-link${depth ? ` n-indent-${depth}` : ''}`} aria-expanded={open.has(k)} onClick={() => flip(k)}>
      {open.has(k) ? '▾' : '▸'} {text}</button>);
  const th = (key: string, text: string, num?: boolean) => {
    const on = sort?.key === key;
    return <th key={key} scope="col" className={num ? 'num' : undefined} aria-sort={on ? (sort!.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="n-sort" onClick={() => setSort(on ? (sort!.dir === -1 ? { key, dir: 1 } : null) : { key, dir: num ? -1 : 1 })}>{text}
        <span className="n-sort-dir"><Icon name={on ? (sort!.dir === 1 ? 'sortUp' : 'sortDown') : 'sort'} size={10} strokeWidth={2.2} /></span></button></th>;
  };
  const row = (k: string, name: React.ReactNode, s: S, strong?: boolean) => (
    <tr key={k}><td className={strong ? 'title' : undefined}>{name}</td>{cols.map((c) => <td key={c.key} className={c.num ? 'num' : undefined}>{c.cell(s)}</td>)}</tr>);

  return (
    <Card clip>
      <CardHead title={title} sub={sub} actions={<>
        <Seg label="Break down by" value={top} onChange={(v) => { setTop(v); setOpen(new Set()); }} items={[{ key: 'portfolio', label: 'By portfolio' }, { key: 'manager', label: 'By manager' }]} />
        <Button size="sm" variant="ghost" aria-expanded={allOpen} onClick={() => setOpen(allOpen ? new Set() : new Set(keys))}>{allOpen ? 'Collapse all' : 'Expand all'}</Button>
      </>} />
      <div className="n-table-wrap" tabIndex={0} role="region" aria-label={title}>
        <table className="n-table compact">
          <thead><tr>{th('name', first(top))}{cols.map((c) => th(c.key, c.label, c.num))}</tr></thead>
          <tbody>{tops.map((t) => {
            const tc = coll.filter((r) => r[top] === t);
            return <Fragment key={t}>
              {row(t, tog(t, label(top, t), 0), stats(tc, { [top]: t }), true)}
              {open.has(t) && midsOf(t).map((m) => {
                const mc = tc.filter((r) => r[mid] === m);
                const props = propsOf(t, m);
                const k = `${t}|${m}`;
                return <Fragment key={k}>
                  {row(k, props.length > 1 ? tog(k, label(mid, m), 1)
                    : <span className="n-indent-1">{label(mid, m)}{props.length === 1 && props[0] !== label(mid, m) && <span className="n-muted">&nbsp;· {props[0]}</span>}</span>,
                    stats(mc, { [top]: t, [mid]: m }))}
                  {props.length > 1 && open.has(k) && props.map((p) => row(`${k}|${p}`, <span className="n-muted n-indent-2">{p}</span>,
                    stats(mc.filter((r) => r.property === p), { [top]: t, [mid]: m, property: p })))}
                </Fragment>;
              })}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
    </Card>
  );
}

/** Which owes or subsidy rows belong to a slice of the breakdown. */
const inSlice = (r: { portfolio: string; manager: string; property: string }, k: { portfolio?: string; manager?: string; property?: string }) =>
  (!k.portfolio || r.portfolio === k.portfolio) && (!k.manager || r.manager === k.manager) && (!k.property || r.property === k.property);

/* ------------------------------------------------------------- collections */

function Collections({ foundation, coll, owes, month, through, day, issues, part }: { foundation: Foundation; coll: Coll[]; owes: Owe[]; month: string; through: string; day: string; issues: any; part?: boolean }) {
  const m1 = month.split(' ')[0];
  const t = collStats(coll, owes);
  const stats = (cs: Coll[], k: any) => collStats(cs, owes.filter((o) => inSlice(o, k)));
  type S = ReturnType<typeof collStats>;
  const cols: TreeCol<S>[] = [
    { key: 'pct_rent', label: '% rent', num: true, value: (s) => s.pct_rent, cell: (s) => <Pct p={s.pct_rent} /> },
    { key: 'pct_s8', label: '% Section 8', num: true, value: (s) => s.pct_s8, cell: (s) => s.has_s8 ? <Pct p={s.pct_s8} /> : <span className="n-muted">No S8</span> },
    { key: 'pct_total', label: '% total', num: true, value: (s) => s.pct_total, cell: (s) => <Pct p={s.pct_total} /> },
    { key: 'charged', label: 'Charged', num: true, value: (s) => s.charged, cell: (s) => fmtMoney(s.charged) },
    { key: 'open', label: 'Open', num: true, value: (s) => s.open, cell: (s) => fmtMoney(s.open) },
    { key: 'owing', label: 'Tenants owing', num: true, value: (s) => s.owing, cell: (s) => int(s.owing) },
    { key: 'owed', label: 'Owed', num: true, value: (s) => s.owed, cell: (s) => fmtMoney(s.owed) },
  ];
  return <>
    <div className="n-grid c4" role="group" aria-label="Headline figures">
      <Kpi label="Collected of this month’s charges" value={pct2(t.pct_total)} meter={t.pct_total * 100} sub={<>{m1} charges through {through}, {part ? 'your properties only' : 'all portfolios'}</>} />
      <Amount label="Charged this month" v={t.charged} sub="Rent, Section 8 and other, net of credits" />
      <Amount label="Still open this month" v={t.open} sub="This month’s charges not yet paid" />
      <Amount label="Tenant balances owed" v={t.owed} sub={<>{int(t.owing)} tenants with a balance</>} />
    </div>
    <Grouped title="Collected, by where" sub="% = 1 − open ÷ charged: green 80% and up, amber 70–79.99%, red under 70%. Open a row for the next level down." coll={coll}
      stats={stats} cols={cols} first={(top) => (top === 'portfolio' ? 'Portfolio' : 'Manager')} stickyKey="coll.perf.coll" />
    <Issues issues={issues} />
    <WhoOwes foundation={foundation} owes={owes} through={through} day={day} part={part} />
    <Footnote>Scope: tenants with a unit only. Each property counts under its portfolio (Lists › Property groups). Applicants, scanning and dummy accounts,
      properties that are not in the portal, are no longer managed or are in no portfolio, and those left out in Setup, are left out.
      Collected means payments only: ordinary credits reduce charges, and write-offs stay in charges as not collected. Worked out by the portal from Rent Manager
      with the formulas of the Collections by Property and Dashboard Owes reports, as of {through}.</Footnote>
    {part && <PartNote />}
  </>;
}

/** Said under each tab for someone limited to certain properties. */
const PartNote = () => (
  <Footnote>You are limited to certain properties, so every figure here is worked out from your properties’ rows alone.
    Carriage-Regency’s collected figures are kept by manager across the whole location, so they show only to someone with the whole
    Carriage – Regency location; its tenants who owe are listed by their own property as usual.</Footnote>
);

/** A manager list and a search box, and the one property filter (location, portfolio, group, property); kept for the session. */
function useFilters<R extends { manager: string; portfolio: string; property: string; tenant: string; units: string; property_id?: string | null }>(rows: R[], key: string, foundation: Foundation) {
  const [f, setF] = useSticky(`coll.perf.${key}.filters`, { pm: '', q: '' });
  const [place, setPlace] = usePropertyPick(`coll.perf.${key}`);
  const pms = uniq(rows.map((r) => r.manager));
  const byPm = rows.filter((r) => !f.pm || r.manager === f.pm);
  const q = f.q.trim().toLowerCase();
  const own = byPm.filter((r) => !q || `${r.tenant} ${r.units} ${r.property}`.toLowerCase().includes(q));
  const shown = own.filter((r) => matchesPick(foundation, r.property_id, place));
  const placeRows = useMemo(() => own.map((r) => r.property_id), [own]);
  const filtered = Boolean(f.pm || f.q || !pickIsEmpty(place));
  const controls = <>
    <div className="n-search"><Icon name="search" />
      <input className="n-input sm" placeholder="Tenant, unit or property" aria-label="Find a tenant" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
    <select className="n-select sm" aria-label="Property manager" value={f.pm} onChange={(e) => setF({ ...f, pm: e.target.value })}>
      <option value="">Every manager</option>{pms.map((m) => <option key={m}>{m}</option>)}</select>
    <PropertyFilter size="sm" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
    {filtered && <Button size="sm" variant="ghost" onClick={() => { setF({ pm: '', q: '' }); setPlace(NO_PICK); }}>Clear filters</Button>}
  </>;
  // The filters in words, for the top of a download: a list cut down should say so.
  const picked = pickOptions(foundation, placeRows, place);
  const said = (d: 'locations' | 'portfolios' | 'groups' | 'properties', word: string) => place[d].length
    ? `${word} ${place[d].map((k) => picked[d].find((o) => o.key === k)?.label ?? k).join(', ')}` : '';
  const on = [f.pm && `manager ${f.pm}`, said('locations', 'location'), said('portfolios', 'portfolio'), said('groups', 'group'), said('properties', 'property'),
    q && `search “${f.q.trim()}”`].filter(Boolean);
  return { shown, controls, filters: on as string[] };
}

/** Download the list as shown, as a PDF or an Excel workbook. */
function Download({ table, day, what }: { table: () => ExportTable; day: string; what: string }) {
  const [failed, setFailed] = useState(false);
  const run = async (kind: 'pdf' | 'xlsx') => {
    setFailed(false);
    try {
      const t = table();
      saveFile(kind === 'pdf' ? await tablePdf(t) : tableXlsx(t), exportName(t.title, day, kind));
    } catch (e) { console.error(e); setFailed(true); }
  };
  return <>
    {failed && <span className="n-sub" role="alert">The download didn’t work. Try again.</span>}
    <Menu text="Download" label={`Download ${what}`} items={[{ label: 'PDF', onSelect: () => run('pdf') }, { label: 'Excel', onSelect: () => run('xlsx') }]} />
  </>;
}

/** Lines at the top of a download: when, which list, what was filtered out. */
const aboutLines = (through: string, count: string, filters: string[], part?: boolean, extra?: string) => [
  `Collections performance, as of ${through}. ${count}.`,
  ...(filters.length ? [`Filtered to ${filters.join(', ')}.`] : []),
  ...(extra ? [extra] : []),
  ...(part ? ['Your properties only.'] : []),
];

/**
 * Who still owes, narrowed to this month's open charges (owner, Dec 15 2026): tenants with any charge from this
 * month still open, or only this month's rent still open. The 11th and 14th email links here with `?owes=rent`.
 */
type OpenNow = '' | 'month' | 'rent';
const OPEN_NOW: Record<Exclude<OpenNow, ''>, { label: string; said: string; test: (o: Owe) => boolean }> = {
  month: { label: 'Open charges from this month', said: 'open charges from this month', test: (o) => o.open_rent + o.open_s8 + o.open_other > 0.004 },
  rent: { label: 'Open rent from this month', said: 'open rent from this month', test: (o) => o.open_rent > 0.004 },
};
const openNowTest = (k: OpenNow) => (k ? OPEN_NOW[k].test : () => true);

function WhoOwes({ foundation, owes, through, day, part }: { foundation: Foundation; owes: Owe[]; through: string; day: string; part?: boolean }) {
  const [exSub, setExSub] = useSticky('coll.perf.exsub', false);
  const [openNow, setOpenNow] = useSticky<OpenNow>('coll.perf.owes.open', '');
  // A link from the 11th/14th email names the filter; it wins over what was kept.
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('owes');
    if (v === 'month' || v === 'rent') setOpenNow(v);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const base = useMemo(() => exSub ? owes.map((o) => {
    const removed = Math.round((o.open_s8 + (o.open_s8_prior || 0)) * 100) / 100;
    return { ...o, open_s8: 0, open_prior: Math.round((o.open_prior - (o.open_s8_prior || 0)) * 100) / 100,
      balance: Math.round((o.balance - removed) * 100) / 100, sub_removed: removed };
  }) : owes, [owes, exSub]);
  const { shown: placed, controls, filters: placeWords } = useFilters(base, 'owes', foundation);
  const shown = placed.filter(openNowTest(openNow));
  const filters = openNow ? [...placeWords, OPEN_NOW[openNow].said] : placeWords;
  const owing = shown.filter((o) => o.balance > 0.004);
  const dropped = shown.length - owing.length;
  const cols: Column<Owe>[] = [
    { key: 'tenant', label: 'Tenant', render: (o) => <><span className="n-strong">{o.tenant}</span><span className="n-sub">{o.units}&nbsp;· {o.property}</span></> },
    { key: 'manager', label: 'Manager' },
    { key: 'status', label: 'Status', sortValue: (o) => o.moved_out || o.status, render: (o) => usDate(o.moved_out) || o.status },
    { key: 'open_rent', label: 'Month rent', kind: 'money', total: 'sum' },
    { key: 'open_s8', label: 'Month S8', kind: 'money', total: 'sum' },
    { key: 'open_other', label: 'Month other', kind: 'money', total: 'sum' },
    { key: 'open_prior', label: 'Prior months', kind: 'money', total: 'sum' },
    { key: 'unapplied', label: 'Unapplied', kind: 'money', total: 'sum' },
    { key: 'balance', label: 'Balance owed', kind: 'money', total: 'sum' },
  ];
  // The table's own sort, so the download lists the tenants in the order they are on screen.
  const [sort] = useSticky<{ key: string; dir: 'asc' | 'desc' } | null>('sort.coll.perf.owes', OWES_SORT);
  const table = (): ExportTable => {
    const money = (label: string): ExportCol => ({ label, money: true, width: 11 });
    return {
      title: exSub ? 'Who still owes, subsidy taken out' : 'Who still owes',
      about: aboutLines(through, `${int(owing.length)} tenants with a balance`, filters, part,
        exSub ? `Open Section 8 taken out: ${fmtMoney(sum(shown, (o) => o.sub_removed ?? 0))}${dropped ? `; ${int(dropped)} tenants owing only subsidy left off` : ''}.` : undefined),
      columns: [{ label: 'Tenant', width: 22 }, { label: 'Unit', width: 10 }, { label: 'Property', width: 20 }, { label: 'Manager', width: 15 }, { label: 'Status', width: 12 },
        money('Month rent'), money('Month S8'), money('Month other'), money('Prior months'), money('Unapplied'), { label: 'Balance owed', money: true, width: 12 }],
      rows: sortRows(owing, cols, sort).map((o) => [o.tenant, o.units, o.property, o.manager, usDate(o.moved_out) || o.status,
        o.open_rent, o.open_s8, o.open_other, o.open_prior, o.unapplied, o.balance]),
      totalsLabel: `Total, ${int(owing.length)} tenants`,
      footnote: '“Unapplied” is the balance minus open charges: negative for payments or credits not yet applied. “Take out subsidy” removes open Section 8, this month’s and prior months’.',
    };
  };
  return (
    <Card clip>
      <CardHead title={`${int(owing.length)} tenants with a balance`}
        sub={<>Balance above zero in Rent Manager on {through}, lease active any day this month (move-outs marked with the date), or charged this month.
          {exSub && <> {fmtMoney(sum(shown, (o) => o.sub_removed ?? 0))} of subsidy taken out{dropped ? `; ${int(dropped)} owing only subsidy left off` : ''}.</>}</>} />
      <Toolbar end={<><label className="n-check"><input type="checkbox" checked={exSub} onChange={(e) => setExSub(e.target.checked)} /> Take out subsidy</label>
        <Download table={table} day={day} what="the tenants with a balance" /></>}>{controls}
        <select className="n-select sm" aria-label="Open this month" value={openNow} onChange={(e) => setOpenNow(e.target.value as OpenNow)}>
          <option value="">Every balance</option>
          {(Object.keys(OPEN_NOW) as Array<Exclude<OpenNow, ''>>).map((k) => <option key={k} value={k}>{OPEN_NOW[k].label}</option>)}</select></Toolbar>
      <DataTable pageSize={100} columns={cols} rows={owing} rowKey={(o) => String(o.id)} stickyKey="coll.perf.owes" defaultSort={OWES_SORT}
        totalsLabel={(rs) => `Total, ${int(rs.length)} tenants`} caption="Tenants with a balance" compact
        empty={<Empty title="Nobody owes anything here.">Clear the filters to see every tenant.</Empty>} />
      <CardBody><Footnote>“Unapplied” is the balance minus open charges: negative for payments or credits not yet applied. “Take out subsidy” removes open Section 8, this month’s and prior months’.</Footnote></CardBody>
    </Card>
  );
}

/* ---------------------------------------------------------------- subsidy */

function Subsidy({ foundation, coll, subsidy, month, through, day, issues, part }: { foundation: Foundation; coll: Coll[]; subsidy: Sub[]; month: string; through: string; day: string; issues: any; part?: boolean }) {
  const m1 = month.split(' ')[0];
  const t = subStats(coll, subsidy);
  const s8Open = sum(coll, (r) => r.s8_open);
  const old = sum(subsidy, (r) => r.s_3_5 + r.s_6_11 + r.s_12p);
  const rows = useMemo(() => subsidy.map((r) => ({ ...r, agency: r.agency || NO_AGENCY })), [subsidy]);
  const agencies = useMemo(() => {
    const m = new Map<string, { agency: string; tenants: number; month: number; prior: number; total: number; oldest: number }>();
    for (const r of rows) {
      if (!(r.s_total > 0.004)) continue;
      const a = m.get(r.agency) ?? { agency: r.agency, tenants: 0, month: 0, prior: 0, total: 0, oldest: 0 };
      a.tenants++; a.month += r.s_month; a.total += r.s_total; a.prior = a.total - a.month;
      a.oldest = Math.max(a.oldest, ...BUCKETS.map(([k], i) => (Number(r[k]) > 0.004 ? i + 1 : 0)));
      m.set(r.agency, a);
    }
    return [...m.values()];
  }, [rows]);
  const aging = BUCKETS.map(([k, l], i) => ({ k: String(k), l, i, open: sum(subsidy, (r) => Number(r[k])), n: subsidy.filter((r) => Number(r[k]) > 0.004).length }));
  const stats = (cs: Coll[], k: any) => subStats(cs, subsidy.filter((r) => inSlice(r, k)));
  type S = ReturnType<typeof subStats>;
  const cols: TreeCol<S>[] = [
    { key: 'pct', label: '% collected', num: true, value: (s) => s.pct, cell: (s) => s.has ? <Pct p={s.pct} /> : <span className="n-muted">None charged</span> },
    { key: 'charged', label: 'Charged', num: true, value: (s) => s.charged, cell: (s) => fmtMoney(s.charged) },
    { key: 'open_month', label: 'Open this month', num: true, value: (s) => s.open_month, cell: (s) => fmtMoney(s.open_month) },
    { key: 'open_prior', label: 'Open before', num: true, value: (s) => s.open_prior, cell: (s) => fmtMoney(s.open_prior) },
    { key: 'tenants', label: 'Tenants', num: true, value: (s) => s.tenants, cell: (s) => int(s.tenants) },
    { key: 'open_total', label: 'Total open', num: true, value: (s) => s.open_total, cell: (s) => fmtMoney(s.open_total) },
  ];
  // Only what has Section 8: charged this month, or still open from before.
  const subColl = coll.filter((r) => Math.abs(r.s8_charged) > 0.004
    || subsidy.some((s) => s.s_total > 0.004 && s.portfolio === r.portfolio && s.manager === r.manager && s.property === r.property));

  return <>
    <div className="n-grid c4" role="group" aria-label="Headline figures">
      <Kpi label="Subsidy collected this month" value={pct2(t.pct)} meter={t.pct * 100} sub={<>{m1} Section 8 charges through {through}</>} />
      <Amount label="Subsidy charged this month" v={t.charged} sub={<>Still open: {fmtMoney(s8Open)}</>} />
      <Amount label="Open Section 8, all months" v={t.open_total} sub={<>{fmtMoney(t.open_prior)} of it from earlier months</>} />
      <Kpi label="Tenants with open subsidy" value={int(t.tenants)} sub={<>{fmtMoney(old)} is 3 or more months old</>} />
    </div>
    <Grouped title="Subsidy, by where" sub="% collected = 1 − open ÷ charged for this month’s Section 8. Open = not yet paid, this month and earlier." coll={subColl}
      stats={stats} cols={cols} first={(top) => (top === 'portfolio' ? 'Portfolio' : 'Manager')} stickyKey="coll.perf.sub" />
    <div className="n-grid c2">
      <Card clip>
        <CardHead title="Age of open subsidy" sub={`By the month it was charged, counted back from ${m1}. Three months or older is late.`} />
        <DataTable cards={false} compact columns={[
          { key: 'l', label: 'Charged', sortValue: (a: any) => a.i, render: (a: any) => a.i >= 3 ? <span className="n-row">{a.l}<Badge tone="stop">Late</Badge></span> : a.l },
          { key: 'n', label: 'Tenants', kind: 'num' }, { key: 'open', label: 'Open', kind: 'money', total: 'sum' },
        ]} rows={aging} rowKey={(a: any) => a.k} stickyKey="coll.perf.aging" totalsLabel={() => 'Total'} caption="Age of open subsidy" />
      </Card>
      <Card clip>
        <CardHead title="By housing authority" sub="The agency set on the tenant in Rent Manager." />
        <DataTable cards={false} compact columns={[
          { key: 'agency', label: 'Agency' }, { key: 'tenants', label: 'Tenants', kind: 'num', total: 'sum' },
          // This month's open Section 8 per agency, as the old dashboard had it (owner, Dec 2026).
          { key: 'month', label: 'This month', kind: 'money', total: 'sum' },
          { key: 'prior', label: 'Before', kind: 'money', total: 'sum' }, { key: 'total', label: 'Total open', kind: 'money', total: 'sum' },
          { key: 'oldest', label: 'Oldest', render: (a: any) => BUCKETS[a.oldest - 1]?.[1] ?? '' },
        ]} rows={agencies} rowKey={(a: any) => a.agency} stickyKey="coll.perf.agency" defaultSort={{ key: 'total', dir: 'desc' }} totalsLabel={() => 'Total'} caption="By housing authority" />
      </Card>
    </div>
    <Issues issues={issues} />
    <SubTenants foundation={foundation} rows={rows} through={through} day={day} part={part} />
    <Footnote>Subsidy = the Section 8 charge type in each Rent Manager location (Section 8 Abatement is not counted). Every amount is worked out
      from Rent Manager with the same formulas as the Collections tab, as of {through}.</Footnote>
    {part && <PartNote />}
  </>;
}

function SubTenants({ foundation, rows, through, day, part }: { foundation: Foundation; rows: Sub[]; through: string; day: string; part?: boolean }) {
  const [agency, setAgency] = useSticky('coll.perf.agency.pick', '');
  const open = rows.filter((r) => r.s_total > 0.004);
  const { shown, controls, filters } = useFilters(open, 'sub', foundation);
  const agencies = uniq(shown.map((r) => r.agency));
  const ag = agencies.includes(agency) ? agency : '';
  const list = shown.filter((r) => !ag || r.agency === ag);
  const cols: Column<Sub>[] = [
    { key: 'tenant', label: 'Tenant', render: (r) => <><span className="n-strong">{r.tenant}</span><span className="n-sub">{r.units}&nbsp;· {r.property}{r.moved_out ? `\u00a0· ${usDate(r.moved_out)}` : ''}</span></> },
    { key: 'manager', label: 'Manager' }, { key: 'agency', label: 'Agency' },
    ...BUCKETS.map(([k, l]) => ({ key: String(k), label: l, kind: 'money' as const, total: 'sum' as const })),
    { key: 's_total', label: 'Total open', kind: 'money', total: 'sum' },
  ];
  const [sort] = useSticky<{ key: string; dir: 'asc' | 'desc' } | null>('sort.coll.perf.subtenants', SUB_SORT);
  const table = (): ExportTable => ({
    title: 'Who still owes subsidy',
    about: aboutLines(through, `${int(list.length)} tenants with open subsidy`, ag ? [...filters, `agency ${ag}`] : filters, part,
      'Every tenant counted this month with Section 8 not yet paid, by the month it was charged.'),
    columns: [{ label: 'Tenant', width: 20 }, { label: 'Unit', width: 9 }, { label: 'Property', width: 18 }, { label: 'Manager', width: 14 }, { label: 'Agency', width: 16 },
      { label: 'Status', width: 11 }, ...BUCKETS.map(([, l]) => ({ label: l, money: true, width: 10 })), { label: 'Total open', money: true, width: 11 }],
    rows: sortRows(list, cols, sort).map((r) => [r.tenant, r.units, r.property, r.manager, r.agency, usDate(r.moved_out) || r.status,
      ...BUCKETS.map(([k]) => Number(r[k]) || 0), r.s_total]),
    totalsLabel: `Total, ${int(list.length)} tenants`,
    footnote: 'Subsidy = the Section 8 charge type in each Rent Manager location (Section 8 Abatement is not counted).',
  });
  return (
    <Card clip>
      <CardHead title={`${int(list.length)} tenants with open subsidy`} sub="Every tenant counted this month (lease active any day of the month, so move-outs this month included) with Section 8 not yet paid, whatever their total balance." />
      <Toolbar end={<Download table={table} day={day} what="the tenants with open subsidy" />}>{controls}
        <select className="n-select sm" aria-label="Agency" value={ag} onChange={(e) => setAgency(e.target.value)}>
          <option value="">Every agency</option>{agencies.map((a) => <option key={a}>{a}</option>)}</select>
      </Toolbar>
      <DataTable pageSize={100} columns={cols} rows={list} rowKey={(r) => String(r.id)} stickyKey="coll.perf.subtenants" defaultSort={SUB_SORT}
        totalsLabel={(rs) => `Total, ${int(rs.length)} tenants`} caption="Tenants with open subsidy" compact
        empty={<Empty title="No open subsidy here.">Clear the filters to see every tenant.</Empty>} />
    </Card>
  );
}

function Issues({ issues }: { issues: { problems: string[]; investigate: string[]; left_out: string[] } | null }) {
  const all: Array<['stop' | 'warn' | 'neutral', string, string]> = [...(issues?.problems ?? []).map((t) => ['stop', 'Problem', t] as any), ...(issues?.investigate ?? []).map((t) => ['warn', 'Check', t] as any),
    ...(issues?.left_out ?? []).map((t) => ['neutral', 'Left out', t] as any)];
  if (!all.length) return null;
  return (
    <Card>
      <CardHead title="To look into" sub="Admins only." />
      <CardBody><ul className="n-stack tight">{all.map(([c, l, t], i) => <li key={i}><Badge tone={c}>{l}</Badge> <span className="n-sub">{t}</span></li>)}</ul></CardBody>
    </Card>
  );
}
