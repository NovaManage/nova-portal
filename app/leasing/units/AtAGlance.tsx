'use client';

/**
 * Units at a glance (owner, Dec 15 2026): the apartments the team offers that are vacant, on notice or held, by size,
 * portfolio, city and property, the way the "Available" sheet had them, so whoever answers a lead sees in a second what
 * we have, where, and what it costs. The rules (what is shown, the order) are in lib/leasing-glance-core.ts.
 */
import { useMemo } from 'react';
import type { OfferView, UnitView } from '@/lib/leasing-data';
import { groupNamesOf, type Foundation } from '@/lib/property-foundation';
import { glance, type GlanceRow, type SizeKey } from '@/lib/leasing-glance-core';
import { offerFor, offerWords } from '@/lib/leasing-closing-core';
import { SEP } from '@/lib/leasing-units-core';
import { Card, CardHead, DataTable, Figures, TextButton, fmtDate, fmtMoney, plural, type Column } from '@/components/ui';

const rent = (c: number | null) => (c === null ? 'Rent not set' : fmtMoney(c / 100));
const range = (min: number | null, max: number | null) => (min === null ? 'Rent not set'
  : min === max ? rent(min) : `${rent(min)} to ${rent(max)}`);

/** A unit's line under its rent: when it is free, and the move-in offer if there is one. */
function status(u: UnitView, offers: OfferView[], today: string): string {
  const free = u.status === 'notice' ? (u.move_out_date ? `Free ${fmtDate(u.move_out_date)}` : 'On notice')
    : u.status === 'reserved' ? 'Held for an applicant' : 'Vacant now';
  const o = offerFor(offers, u, today);
  return [free, o && offerWords(o, fmtDate(o.ends_on))].filter(Boolean).join(SEP);
}

export default function AtAGlance({ units, foundation, offers, today, onOpen }: {
  /** The units under the page's property filter and search; the snapshot keeps the offered ones that can be rented. */
  units: UnitView[]; foundation: Foundation; offers: OfferView[]; today: string; onOpen: (u: UnitView) => void;
}) {
  const { sizes, rows } = useMemo(() => glance(units, (id) => groupNamesOf(foundation, id).portfolios[0] ?? null), [units, foundation]);

  const cell = (k: SizeKey) => (r: GlanceRow<UnitView>) => {
    const list = r.cells[k];
    if (!list?.length) return null;
    return <div className="n-stack tight">{list.map((u) => (
      <div key={u.id}>
        <TextButton size="sm" onClick={() => onOpen(u)} aria-label={`Open ${u.name}, ${r.property_name}`}>{u.name}</TextButton>
        {' '}<span className="n-strong">{rent(u.rent_cents)}</span>
        <div className="n-sub">{status(u, offers, today)}</div>
      </div>))}</div>;
  };

  const cols: Column<GlanceRow<UnitView>>[] = [
    { key: 'property_name', label: 'Property', render: (r) => <>
      <div className="n-strong">{r.property_name}</div><div className="n-sub">{plural(r.count, 'unit')}</div></> },
    ...sizes.map((s) => ({ key: `size_${s.key}`, label: s.label, sortValue: (r: GlanceRow<UnitView>) => r.cells[s.key]?.length ?? null, render: cell(s.key) })),
  ];

  const open = sizes.reduce((n, s) => n + s.ready, 0);
  const all = sizes.reduce((n, s) => n + s.count, 0);
  return <>
    <Figures items={sizes.map((s) => ({ label: s.label, value: String(s.count),
      sub: `${range(s.min, s.max)}${s.count > s.ready ? `${SEP}${s.count - s.ready} held` : ''}` }))} />
    <Card>
      <CardHead title="What we have to offer"
        sub={all ? `${plural(open, 'unit')} vacant or on notice${all > open ? `, ${all - open} held for an applicant` : ''}, by portfolio and town. Open a unit for its details.`
          : 'Nothing offered is vacant or on notice under these filters.'} />
      <DataTable columns={cols} rows={rows} rowKey={(r) => r.key} stickyKey="leasing.units.glance"
        groupBy={(r) => `${r.portfolio}${SEP}${r.city}`}
        empty="No offered unit is vacant, on notice or held. Clear the filters, or switch units on under Every unit." />
    </Card>
  </>;
}
