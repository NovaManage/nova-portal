'use client';

import { groupNamesOf, type Foundation } from '@/lib/property-foundation';
import { useMemo, useState } from 'react';
import { CATEGORY_SHORT } from '@/lib/format';
import { ReportPickBar, useReportPick } from '../analytics/useReportPick';
import {
  Badge, Band, Card, CardHead, DataTable, Empty, Figures, Footnote, Icon, Money, Seg, Spark, Toolbar, fmtMoney, fmtPct, useSticky, type Column,
} from '@/components/ui';


type Row = {
  policy_year: number; entity: string; property: string | null;
  group_name: string | null; unit_count: number | null; category: string;
  /** One per allocation; the view repeats it once per group. */
  allocation_id?: string; property_id?: string | null;
  policy_type: string; carrier: string | null; premium: string;
  policy_id: string; policy_number: string; status: string;
};

const GRAINS = [
  { k: 'property', label: 'Property' },
  { k: 'entity',   label: 'Entity' },
  { k: 'group',    label: 'Group' },
  { k: 'category', label: 'Coverage' },
] as const;

const EMPTY: Foundation = { properties: [], groups: [], locations: [], exclusions: [], levels: 'properties' };

export default function HistoryTable({ rows, foundation }: { rows: Row[]; foundation?: Foundation }) {
  const [grain, setGrain] = useSticky<'property' | 'entity' | 'group' | 'category'>('ins.history.grain', 'property');
  const [split, setSplit] = useSticky<'total' | 'type'>('ins.history.split', 'total');
  const [q, setQ] = useSticky('ins.history.q', '');
  // The same filter as every other Reports tab (owner, Dec 16 2026: every list has the same portfolio, group and property filter).
  const rp = useReportPick(foundation ?? EMPTY);
  const [open, setOpen] = useState<string | null>(null);
  // Every column sorts in the table itself (remembered for the session); this is the starting order.
  const sortKey = 'name' as string; const sortDir = 'asc' as 'asc' | 'desc';

  const allYears = useMemo(
    () => [...new Set(rows.map((r) => r.policy_year))].sort(),
    [rows]
  );
  const [from, setFrom] = useState<number>(allYears[0] ?? 0);
  const [to, setTo] = useState<number>(allYears[allYears.length - 1] ?? 0);
  const years = allYears.filter((y) => y >= from && y <= to);

  const keyOf = (r: Row) => (
    grain === 'property' ? r.property
    : grain === 'entity' ? r.entity
    : grain === 'category' ? (CATEGORY_SHORT[r.category] ?? r.category)
    : r.group_name
  ) ?? '(ungrouped)';

  /* The view repeats each allocation once per group of its top property; each allocation counts once (by its
     id: two lines of one policy on two parts of one property are two allocations, which a key by property name
     merged). For the group grain each allocation is then repeated once per group the shared foundation puts it
     in (portfolios and other groups, a part under its property's), so an Insurance-only part is not counted in
     its parent's groups (owner, Dec 15 2026). */
  const source = useMemo(() => {
    const seen = new Set<string>();
    const once = rows.filter((r) => rp.inPick(r.property_id ?? null, r.entity)).filter((r) => {
      const k = r.allocation_id ?? `${r.policy_id}|${r.property ?? r.entity}|${r.policy_type}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (grain !== 'group') return once;
    if (!foundation) return rows;
    return once.flatMap((r) => {
      const g = groupNamesOf(foundation, r.property_id);
      const names = [...g.portfolios, ...g.groups];
      return names.length ? names.map((n) => ({ ...r, group_name: n })) : [{ ...r, group_name: null }];
    });
  }, [rows, grain, foundation, rp.place, rp.entity]);

  /** grain → year → total, plus a per-policy-type split for the drill-down. */
  const table = useMemo(() => {
    const m = new Map<string, {
      years: Map<number, number>; units: number | null;
      types: Map<string, Map<number, number>>;
    }>();
    for (const r of source) {
      const k = keyOf(r);
      if (q && !k.toLowerCase().includes(q.trim().toLowerCase())) continue;
      if (!m.has(k)) m.set(k, { years: new Map(), units: null, types: new Map() });
      const e = m.get(k)!;
      const amt = Number(r.premium);
      e.years.set(r.policy_year, (e.years.get(r.policy_year) ?? 0) + amt);
      if (grain === 'property' && r.unit_count) e.units = r.unit_count;
      if (!e.types.has(r.policy_type)) e.types.set(r.policy_type, new Map());
      const t = e.types.get(r.policy_type)!;
      t.set(r.policy_year, (t.get(r.policy_year) ?? 0) + amt);
    }
    const out = [...m.entries()];
    const last = years[years.length - 1];
    out.sort(([ka, a], [kb, b]) => {
      let cmp = 0;
      if (sortKey === 'name') cmp = ka.localeCompare(kb);
      else if (sortKey === 'units') cmp = (a.units ?? 0) - (b.units ?? 0);
      else if (sortKey === 'change') {
        const d = (e: any) => {
          const l = e.years.get(last), p = e.years.get(years[years.length - 2]);
          return l != null && p ? ((l - p) / p) * 100 : -Infinity;
        };
        cmp = d(a) - d(b);
      } else if (sortKey.startsWith('y:')) {
        const y = Number(sortKey.slice(2));
        cmp = (a.years.get(y) ?? 0) - (b.years.get(y) ?? 0);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return out;
  }, [source, grain, q, sortKey, sortDir, years]);

  const colTotal = (y: number) =>
    table.reduce((s, [, e]) => s + (e.years.get(y) ?? 0), 0);
  const grandTotal = years.reduce((s, y) => s + colTotal(y), 0);

  const delta = (e: any) => {
    if (years.length < 2) return null;
    const last = e.years.get(years[years.length - 1]);
    const prev = e.years.get(years[years.length - 2]);
    if (!last || !prev) return null;
    return ((last - prev) / prev) * 100;
  };

  const grainLabel = GRAINS.find((g) => g.k === grain)!.label;
  type T = { key: string; units: number | null; years: Map<number, number>; types: Map<string, Map<number, number>> };
  const data: T[] = table.map(([key, e]) => ({ key, ...e }));
  const last = years[years.length - 1];
  const prev = years[years.length - 2];
  const lastTotal = last != null ? colTotal(last) : 0;
  const prevTotal = prev != null ? colTotal(prev) : 0;

  /* Words in a figure column are the body font (n-sub), not mono. A column that would say the
     same words on every row is left out and said once in the footnote instead: with one year
     there is no change to show, and with no unit counts there is no cost per unit. */
  const showUnits = grain === 'property' && data.some((e) => e.units);
  const unitsMissing = grain === 'property' && data.length > 0 && !showUnits;
  const cols: Column<T>[] = [
    { key: 'key', label: grainLabel },
    ...(showUnits ? [{ key: 'units', label: 'Units', kind: 'num' as const, render: (e: T) => e.units ?? <span className="n-sub">Not recorded</span> }] : []),
    ...years.map((y) => ({
      key: `y${y}`, label: String(y), kind: 'money' as const, total: 'sum' as const,
      sortValue: (e: T) => e.years.get(y) ?? 0, render: (e: T) => fmtMoney(e.years.get(y) ?? 0),
    })),
    ...(years.length > 2 ? [{ key: 'trend', label: 'Trend', noSort: true,
      render: (e: T) => <Spark values={years.map((y) => e.years.get(y) ?? 0)} /> }] : []),
    ...(years.length > 1 ? [{ key: 'change', label: 'Change', kind: 'num' as const, sortValue: (e: T) => delta(e),
      // A rise of more than a tenth stands out, a fall reads as good news: the eye goes to what moved (Nov 26 2026).
      render: (e: T) => { const d = delta(e); return d == null ? <span className="n-sub">No prior year</span>
        : <Badge tone={d > 10 ? 'warn' : d < -10 ? 'ok' : 'neutral'}>{d > 0 ? '▲' : d < 0 ? '▼' : ''} {fmtPct(Math.abs(d))}</Badge>; },
      total: prevTotal ? fmtPct(((lastTotal - prevTotal) / prevTotal) * 100) : undefined }] : []),
    ...(showUnits ? [{ key: 'perunit', label: 'Per unit', kind: 'money' as const,
      sortValue: (e: T) => (e.units ? (e.years.get(last) ?? 0) / e.units : null),
      render: (e: T) => (!e.units ? <span className="n-sub">Not recorded</span> : fmtMoney((e.years.get(last) ?? 0) / e.units)) }] : []),
  ];
  const opened = data.find((e) => e.key === open) ?? null;

  /* The opened row's drill-down: one line per policy type, or the year-on-year change,
     percent and per unit. A year with no cost shows $0 (zero is a value); a dash is a change with
     no prior year to compare it with (see the footnote). */
  type D = { key: string; label: React.ReactNode; cells: Map<number, string> };
  const drillRows: D[] = !opened ? [] : split === 'type'
    ? [...opened.types.entries()].sort().map(([t, ys]) => ({ key: t, label: <Badge>{t}</Badge>,
      cells: new Map(years.map((y) => [y, fmtMoney(ys.get(y) ?? 0)] as [number, string])) }))
    : [
      { key: 'change', label: 'Change on prior year', cells: new Map(years.map((y, i) => {
        const cur = opened.years.get(y); const prv = i > 0 ? opened.years.get(years[i - 1]) : undefined;
        return [y, cur != null && prv ? fmtMoney(cur - prv, { sign: true }) : '—'] as [number, string];
      })) },
      { key: 'pct', label: 'Percent', cells: new Map(years.map((y, i) => {
        const cur = opened.years.get(y); const prv = i > 0 ? opened.years.get(years[i - 1]) : undefined;
        return [y, cur != null && prv ? fmtPct(((cur - prv) / prv) * 100) : '—'] as [number, string];
      })) },
      ...(opened.units ? [{ key: 'unit', label: 'Per unit', cells: new Map(years.map((y) =>
        [y, fmtMoney((opened.years.get(y) ?? 0) / opened.units!)] as [number, string])) }] : []),
    ];
  const drillCols: Column<D>[] = [
    { key: 'key', label: split === 'type' ? 'Policy type' : 'Year on year', noSort: true, render: (r) => r.label },
    ...years.map((y) => ({ key: `d${y}`, label: String(y), kind: 'num' as const, noSort: true, render: (r: D) => r.cells.get(y) })),
  ];

  return (
    <>
      <Figures label="Premium across the years" items={[
        { label: `Premium, ${years[0] ?? ''}–${last ?? ''}`, value: <Money value={grandTotal} whole />, sub: `${years.length} policy year${years.length === 1 ? '' : 's'}` },
        { label: `Premium, ${last ?? ''}`, value: <Money value={lastTotal} whole />, sub: 'the latest policy year shown' },
        { label: 'Change on the year before', value: prevTotal ? fmtPct(((lastTotal - prevTotal) / prevTotal) * 100) : fmtPct(0),
          sub: prevTotal ? `${fmtMoney(lastTotal - prevTotal, { whole: true, sign: true })} against ${prev}` : 'one year shown: nothing to compare' },
        { label: `${grainLabel === 'Coverage' ? 'Coverages' : grainLabel === 'Property' ? 'Properties' : `${grainLabel === 'Entity' ? 'Entities' : 'Groups'}`}`, value: String(data.length), sub: 'with premium in these years' },
      ]} />
      <Card clip>
        <CardHead title={`Premium by ${grainLabel.toLowerCase()}, by policy year`}
          sub="Open a row for its year-on-year change, cost per unit, or the split by policy type." />
        <Toolbar>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter by ${grainLabel.toLowerCase()}`} aria-label={`Filter by ${grainLabel.toLowerCase()}`} />
          </div>
          {foundation && <ReportPickBar foundation={foundation} pick={rp} propertyIds={rows.map((r) => r.property_id)}
            entities={[...new Set(rows.map((r) => r.entity).filter(Boolean))].sort()} />}
          <Seg label="Group by" value={grain} onChange={(k) => { setGrain(k); setOpen(null); }} items={GRAINS.map((g) => ({ key: g.k, label: g.label }))} />
          <Seg label="Show" value={split} onChange={setSplit} items={[{ key: 'total', label: 'Year on year' }, { key: 'type', label: 'By policy type' }]} />
          <span className="n-row">
            <select className="n-select sm" value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="From year">
              {allYears.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <span className="n-sub">to</span>
            <select className="n-select sm" value={to} onChange={(e) => setTo(Number(e.target.value))} aria-label="To year">
              {allYears.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </span>
        </Toolbar>
        <DataTable columns={cols} rows={data} rowKey={(e) => e.key} stickyKey={`ins.history.${grain}`} caption="History by year" cards={false}
          onRowClick={(e) => setOpen(open === e.key ? null : e.key)} selected={(e) => e.key === open}
          defaultSort={{ key: 'key', dir: 'asc' }} totalsLabel={() => 'Total'}
          empty={<Empty title="Nothing to show yet">Totals appear as policies go live; drafts are excluded.</Empty>} />
        {opened && (
          <div aria-live="polite">
            <Band>{opened.key}: {split === 'type' ? 'by policy type' : 'year on year'}</Band>
            <DataTable columns={drillCols} rows={drillRows} rowKey={(r) => r.key} caption={`${opened.key} by year`}
              cards={false} compact defaultSort={null}
              empty={<Empty title={`Nothing recorded for ${opened.key}`} />} />
          </div>
        )}
      </Card>
      <Footnote>Expired terms are included, so a property reads across its renewals, and sub-properties roll up to their Rent Manager parent. A year with no policy shows $0; a change needs both years, and a dash marks one that has no prior year.
        {years.length === 1 && ' One policy year is shown, so there is no change to show: widen the years to compare.'}
        {unitsMissing && ' No property here has a unit count recorded, so there is no units or cost per unit column.'}</Footnote>
    </>
  );
}
