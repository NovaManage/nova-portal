'use client';

import { useMemo } from 'react';
import { Card, CardHead, DataTable, Empty, Footnote, Money, Seg, Toolbar, fmtMoney, fmtPct, useSticky, type Column } from '@/components/ui';
import type { Foundation } from '@/lib/property-foundation';
import { ReportPickBar, useReportPick } from '../analytics/useReportPick';

type Row = {
  policy_year: number; property: string; written_on: string;
  building: string; city: string | null;
  unit_count: number; total_units: number; pct_of_property: string;
  category: string; policy_type: string; premium_share: string;
  /** The Rent Manager property the building's premium is written under (for the shared property filter). */
  property_id: string;
};

/**
 * Cost per building. Insurance is written at property level, so this is the
 * property's premium spread across its buildings by unit share — a derived
 * proportion, not a figure any carrier quoted.
 */
/** The row v_building_cost gives for units placed above the buildings (2027-02-01-insurance-building-cost-by-units.sql). */
export const REST = 'Rest of the property';

export default function BuildingTable({ rows, foundation }: { rows: Row[]; foundation: Foundation }) {
  const years = useMemo(
    () => [...new Set(rows.map((r) => r.policy_year))].sort(), [rows]);
  const [year, setYear] = useSticky<number | 'all'>('ins.buildings.year', 'all');
  // The Reports pick, shared with the other tabs (the entity is not on a building, so it is not offered here).
  const rp = useReportPick(foundation);
  const property = rp.placed;
  /** One property picked and nothing else: its name is the card's subject, so the column goes. */
  const oneProperty = rp.place.properties.length === 1 && !rp.place.portfolios.length && !rp.place.groups.length && !rp.place.locations.length;
  const placeIds = useMemo(() => rows.filter((r) => year === 'all' || r.policy_year === year).map((r) => r.property_id), [rows, year]);

  const table = useMemo(() => {
    const m = new Map<string, {
      property: string; writtenOn: string; building: string; city: string | null;
      units: number; totalUnits: number; pct: number; premium: number; cents: number;
    }>();
    for (const r of rows) {
      if (year !== 'all' && r.policy_year !== year) continue;
      if (property && !rp.inPick(r.property_id)) continue;
      // By the building itself (each row names it), so two levels' "Rest of the property" stay apart.
      const k = `${r.property_id}|${r.building}`;
      if (!m.has(k)) m.set(k, {
        property: r.property, writtenOn: r.written_on, building: r.building, city: r.city,
        units: r.unit_count, totalUnits: r.total_units,
        pct: Number(r.pct_of_property), premium: 0, cents: 0,
      });
      // Added up in whole cents (the view ties each premium to the penny), shown in dollars.
      m.get(k)!.cents += Math.round(Number(r.premium_share) * 100);
    }
    for (const v of m.values()) v.premium = v.cents / 100;
    return [...m.values()].sort((a, b) =>
      a.property.localeCompare(b.property) || b.premium - a.premium);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, year, rp.place, foundation]);

  const total = table.reduce((s, r) => s + r.premium, 0);
  // The view's own row for units placed above the buildings is not a building.
  const restCount = table.filter((r) => r.building === REST).length;
  const buildingCount = table.length - restCount;
  const peak = Math.max(...table.map((r) => r.premium), 1);

  type B = (typeof table)[number];
  const cols: Column<B>[] = [
    { key: 'building', label: 'Building', render: (r) => <>{r.building}{r.city && <div className="n-sub">{r.city}</div>}</> },
    ...(!oneProperty ? [{ key: 'property', label: 'Property', render: (r: B) => (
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
        <CardHead title="Cost by building" sub={<>{buildingCount} building{buildingCount === 1 ? '' : 's'}{restCount ? `, and units outside a building at ${restCount} propert${restCount === 1 ? 'y' : 'ies'}` : ''}&nbsp;· <Money value={total} whole /></>} />
        <Toolbar>
          <Seg label="Policy year" value={String(year)} onChange={(k) => setYear(k === 'all' ? 'all' : Number(k))}
            items={[{ key: 'all', label: 'All years' }, ...years.map((y) => ({ key: String(y), label: String(y) }))]} />
          <ReportPickBar foundation={foundation} pick={rp} propertyIds={placeIds} />
        </Toolbar>
        <DataTable columns={cols} rows={table} rowKey={(r) => `${r.property}|${r.building}`} stickyKey="ins.history.buildings" caption="Cost by building"
          totalsLabel={(rs) => `Total, ${rs.length} buildings`}
          empty={<Empty title="Nothing yet">Building costs appear once policies on the parent property go live.</Empty>} />
      </Card>
      <Footnote>Insurance is written at property level, so these are the property’s premiums spread across its buildings by the units Rent Manager lists in each, to the penny; units not placed in a building show as “Rest of the property”, and a property with no buildings is one row. It answers which address carries what proportion of the cost; it is not a per-building premium from a carrier, and it is not what posts to the books.</Footnote>
    </>
  );
}
