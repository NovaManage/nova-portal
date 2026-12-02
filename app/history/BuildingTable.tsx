'use client';

import { useMemo } from 'react';
import { Card, CardHead, DataTable, Empty, Footnote, Money, Seg, Toolbar, fmtMoney, fmtPct, useSticky, type Column } from '@/components/ui';

type Row = {
  policy_year: number; property: string; written_on: string;
  building: string; city: string | null;
  unit_count: number; total_units: number; pct_of_property: string;
  category: string; policy_type: string; premium_share: string;
};

/**
 * Cost per building. Insurance is written at property level, so this is the
 * property's premium spread across its buildings by unit share — a derived
 * proportion, not a figure any carrier quoted.
 */
export default function BuildingTable({ rows }: { rows: Row[] }) {
  const years = useMemo(
    () => [...new Set(rows.map((r) => r.policy_year))].sort(), [rows]);
  const [year, setYear] = useSticky<number | 'all'>('ins.buildings.year', 'all');
  const [property, setProperty] = useSticky('ins.buildings.property', '');

  const properties = useMemo(
    () => [...new Set(rows.map((r) => r.property))].sort(), [rows]);

  const table = useMemo(() => {
    const m = new Map<string, {
      property: string; writtenOn: string; building: string; city: string | null;
      units: number; totalUnits: number; pct: number; premium: number;
    }>();
    for (const r of rows) {
      if (year !== 'all' && r.policy_year !== year) continue;
      if (property && r.property !== property) continue;
      const k = `${r.property}|${r.building}`;
      if (!m.has(k)) m.set(k, {
        property: r.property, writtenOn: r.written_on, building: r.building, city: r.city,
        units: r.unit_count, totalUnits: r.total_units,
        pct: Number(r.pct_of_property), premium: 0,
      });
      m.get(k)!.premium += Number(r.premium_share);
    }
    return [...m.values()].sort((a, b) =>
      a.property.localeCompare(b.property) || b.premium - a.premium);
  }, [rows, year, property]);

  const total = table.reduce((s, r) => s + r.premium, 0);
  const peak = Math.max(...table.map((r) => r.premium), 1);

  type B = (typeof table)[number];
  const cols: Column<B>[] = [
    { key: 'building', label: 'Building', render: (r) => <>{r.building}{r.city && <div className="n-sub">{r.city}</div>}</> },
    ...(!property ? [{ key: 'property', label: 'Property', render: (r: B) => (
      <>{r.property}{r.writtenOn !== r.property && <div className="n-sub">written on {r.writtenOn}</div>}</>) }] : []),
    { key: 'units', label: 'Units', kind: 'num', total: 'sum', render: (r) => r.units ?? <span className="n-sub">Not recorded</span> },
    { key: 'pct', label: 'Share of property', kind: 'num', render: (r) => fmtPct(r.pct) },
    { key: 'premium', label: 'Premium', kind: 'money', total: 'sum' },
    { key: 'perunit', label: 'Per unit', kind: 'money', sortValue: (r) => (r.units ? r.premium / r.units : null),
      render: (r) => (r.units ? fmtMoney(r.premium / r.units) : <span className="n-sub">Not recorded</span>) },
    { key: 'bar', label: 'Of the largest', noSort: true, phoneHide: true, render: (r) => (
      <div className="n-meter gold" role="img" aria-label={fmtPct((r.premium / peak) * 100)}><span className="n-meter-fill" style={{ '--w': `${Math.max(1, (r.premium / peak) * 100)}%` } as React.CSSProperties} /></div>
    ) },
  ];
  return (
    <>
      <Card clip>
        <CardHead title="Cost by building" sub={<>{table.length} buildings&nbsp;· <Money value={total} whole /></>} />
        <Toolbar>
          <Seg label="Policy year" value={String(year)} onChange={(k) => setYear(k === 'all' ? 'all' : Number(k))}
            items={[{ key: 'all', label: 'All years' }, ...years.map((y) => ({ key: String(y), label: String(y) }))]} />
          <select className="n-select sm" value={property} onChange={(e) => setProperty(e.target.value)} aria-label="Property">
            <option value="">All properties</option>
            {properties.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </Toolbar>
        <DataTable columns={cols} rows={table} rowKey={(r) => `${r.property}|${r.building}`} stickyKey="ins.history.buildings" caption="Cost by building"
          totalsLabel={(rs) => `Total, ${rs.length} buildings`}
          empty={<Empty title="Nothing yet">Building costs appear once policies on the parent property go live.</Empty>} />
      </Card>
      <Footnote>Insurance is written at property level, so these are the property’s premiums spread across its buildings by unit share. It answers which address carries what proportion of the cost; it is not a per-building premium from a carrier, and it is not what posts to the books.</Footnote>
    </>
  );
}
