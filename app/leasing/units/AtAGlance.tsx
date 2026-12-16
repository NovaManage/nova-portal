'use client';

/**
 * Units at a glance (owner, Dec 15 2026): the apartments the team offers that are vacant, on notice or held, by size,
 * portfolio, city and property, the way the "Available" sheet had them, so whoever answers a lead sees in a second what
 * we have, where, and what it costs. The rules (what is shown, the order) are in lib/leasing-glance-core.ts.
 */
import { useMemo } from 'react';
import type { OfferView, UnitView } from '@/lib/leasing-data';
import type { Foundation } from '@/lib/property-foundation';
import { glance, type GlanceRow, type GlanceSum, type SizeKey } from '@/lib/leasing-glance-core';
import { nodeOf } from '@/lib/property-foundation';
import { offerFor, offersOn, offerWords } from '@/lib/leasing-closing-core';
import { SEP } from '@/lib/leasing-units-core';
import { Alert, Card, CardHead, DataTable, Figures, TextButton, fmtDate, fmtMoney, plural, type Column } from '@/components/ui';

const rent = (c: number | null) => (c === null ? 'Rent not set' : fmtMoney(c / 100, { whole: c % 100 === 0 }));
const range = (min: number | null, max: number | null) => (min === null ? 'Rent not set'
  : min === max ? rent(min) : `${rent(min)} to ${rent(max)}`);

/** What a unit's entry says when pointed at: when it is free, who it is held for, and the move-in offer if there is one. */
function status(u: UnitView, offers: OfferView[], today: string): string {
  const free = u.status === 'notice' ? (u.move_out_date ? `Free ${fmtDate(u.move_out_date)}` : 'On notice')
    : u.status === 'reserved' ? (u.held_for ? `Held for ${u.held_for}` : 'Held for an applicant') : 'Vacant now';
  return [free, ...offersOn(offers, u, today).map((o) => offerWords(o, fmtDate))].join(SEP);
}

/** The short date on a unit on notice: "12/30", as the sheet wrote it. */
const short = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export default function AtAGlance({ units, foundation, offers, today, onOpen }: {
  /** The units under the page's property filter and search; the snapshot keeps the offered ones that can be rented. */
  units: UnitView[]; foundation: Foundation; offers: OfferView[]; today: string; onOpen: (u: UnitView) => void;
}) {
  // Each unit under its Rent Manager location, from the property foundation (a part counts under its property's).
  const { sizes, rows } = useMemo(() => glance(units.map((u) => ({ ...u, location: nodeOf(foundation, u.property_id)?.locationName ?? null }))), [units, foundation]);

  // One look, like the sheet (owner, Dec 16 2026: "see it in one look what we have available, which City, what unit
  // type, and which property, shouldn't be a long list to scroll through"): each unit is one short entry, its name and
  // rent, side by side in its size's cell; on notice adds the day it frees up, held is grey with who it is held for.
  const entry = (u: UnitView, place: string) => (
    <span key={u.id} className={u.status === 'reserved' ? 'n-muted' : undefined} title={status(u, offers, today)}>
      <TextButton size="sm" onClick={() => onOpen(u)} aria-label={`Open ${u.name}, ${place}: ${status(u, offers, today)}`}>{u.name}</TextButton>
      {' '}<span className={u.status === 'reserved' ? undefined : 'n-strong'}>{u.rent_cents === null ? 'no rent' : rent(u.rent_cents)}</span>
      {u.status === 'notice' && <span className="n-muted">{' '}{u.move_out_date ? short(u.move_out_date) : 'notice'}</span>}
      {u.status === 'reserved' && <span>{' '}{u.held_for ? `held, ${u.held_for}` : 'held'}</span>}
      {offerFor(offers, u, today) && <span className="n-muted">{' '}{offerWords(offerFor(offers, u, today)!, fmtDate).replace(/ until .*/, '').toLowerCase()}</span>}
    </span>);
  // A town's size at a glance first (owner, Dec 16 2026: "I need a summary for each town by unit type"): how many are
  // open and their rents, then each property the same way every time: its name on its own line, its units under it.
  const summary = (m: GlanceSum) => (
    <span><span className="n-strong">{m.open ? `${m.open} open` : 'None open'}</span>
      <span className="n-muted">{m.open ? ` ${SEP}${range(m.min, m.max)}` : ''}{m.held ? `${SEP}${m.held} held` : ''}</span></span>);
  const cell = (k: SizeKey) => (r: GlanceRow<UnitView>) => {
    const places = r.cells[k];
    if (!places?.length) return null;
    return <div className="n-stack tight">{summary(r.sums[k]!)}{places.map((p) => (
      <div key={p.property_id}><span className="n-sub">{p.property_name}</span>
        <div className="n-chips">{p.units.map((u) => entry(u, p.property_name))}</div></div>))}</div>;
  };
  const cols: Column<GlanceRow<UnitView>>[] = [
    { key: 'city', label: 'Town', render: (r) => <><span className="n-strong">{r.city}</span>
      <span className="n-sub">{r.open} open{r.count > r.open ? `${SEP}${r.count - r.open} held` : ''}</span></> },
    ...sizes.map((s) => ({ key: `size_${s.key}`, label: s.label, sortValue: (r: GlanceRow<UnitView>) => r.cells[s.key]?.reduce((n, p) => n + p.units.length, 0) ?? null, render: cell(s.key) })),
  ];

  // A move-in special is usually on every property (the December promotion): said once above the grid, not on each unit.
  const specials = [...new Set(units.flatMap((u) => offersOn(offers, u, today)).filter((o) => o.kind === 'no_proration').map((o) => offerWords(o, fmtDate)))];
  const open = sizes.reduce((n, s) => n + s.ready, 0);
  const all = sizes.reduce((n, s) => n + s.count, 0);
  return <>
    <Figures items={sizes.map((s) => ({ label: s.label, value: String(s.count),
      sub: `${range(s.min, s.max)}${s.count > s.ready ? `${SEP}${s.count - s.ready} held` : ''}` }))} />
    <Card>
      <CardHead title="What we have to offer"
        sub={all ? `${plural(open, 'unit')} vacant or on notice${all > open ? `, ${all - open} held` : ''}, by Rent Manager location, town and property. A date is when a unit on notice frees up. Open a unit for its details.`
          : 'Nothing offered is vacant or on notice under these filters.'} />
      {specials.length > 0 && <Alert tone="info" title={`${specials.join('; ')}.`}>Open a unit for the terms; the automatic replies tell renters about it.</Alert>}
      <DataTable compact columns={cols} rows={rows} rowKey={(r) => r.key} stickyKey="leasing.units.glance"
        groupBy={(r) => r.location} groupBand={(loc, rs) => <><span className="n-strong">{loc}</span>
          <span className="n-muted">{`${SEP}${plural(rs.reduce((n, r) => n + r.open, 0), 'unit')} open`}</span></>}
        empty="No offered unit is vacant, on notice or held. Clear the filters, or switch units on under Every unit." />
    </Card>
  </>;
}
