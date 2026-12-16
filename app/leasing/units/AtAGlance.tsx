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
import { Alert, Badge, Card, CardHead, DataTable, Figures, TextButton, fmtDate, fmtMoney, plural, type Column } from '@/components/ui';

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
  // Easy to read (owner, Dec 16 2026: "it somehow makes me dizzy looking at it ... maybe because of the different
  // colors"): one unit a line, in one ink: its name (opens it), its rent, then in grey when it frees up, who it is
  // held for, or its offer. A held unit is grey throughout.
  const entry = (u: UnitView, place: string) => {
    const offer = offerFor(offers, u, today);
    const notes = [u.status === 'notice' ? (u.move_out_date ? `free ${short(u.move_out_date)}` : 'on notice') : null,
      u.status === 'reserved' ? (u.held_for ? `held for ${u.held_for}` : 'held') : null,
      offer ? offerWords(offer, fmtDate).replace(/ until .*/, '').toLowerCase() : null].filter(Boolean);
    return (
      <div key={u.id} className={u.status === 'reserved' ? 'n-muted' : undefined} title={status(u, offers, today)}>
        <TextButton size="sm" onClick={() => onOpen(u)} aria-label={`Open ${u.name}, ${place}: ${status(u, offers, today)}`}>{u.name}</TextButton>
        {' '}<span className="n-tabular">{u.rent_cents === null ? 'no rent' : rent(u.rent_cents)}</span>
        {/* The dot is held to the words before it (no-break spaces), so a narrow column never starts a line with it. */}
        {notes.length > 0 && <span className="n-muted">{`\u00a0·\u00a0${notes.join('\u00a0· ')}`}</span>}
      </div>);
  };
  // The summary catches the eye (owner, Dec 16 2026: "a little more visible"): a green badge with how many are available,
  // the rents beside it; "None available" where there are none, never an empty cell.
  const summary = (m: GlanceSum | undefined) => (!m || (!m.open && !m.held) ? <span className="n-muted">None available</span> : (
    <span className="n-chips">
      <Badge tone={m.open ? 'ok' : 'neutral'}>{m.open ? `${m.open} available` : 'None available'}</Badge>
      {m.open > 0 && <span className="n-strong n-tabular">{range(m.min, m.max)}</span>}
      {m.held > 0 && <span className="n-muted">{`${m.held} held`}</span>}
    </span>));
  const cell = (k: SizeKey) => (r: GlanceRow<UnitView>) => (r.level === 'location' ? null :
    <div className="n-stack tight">{summary(r.sums[k])}
      {r.level === 'property' && (r.cells[k] ?? []).map((u) => entry(u, r.property_name ?? ''))}</div>);

  const cols: Column<GlanceRow<UnitView>>[] = [
    // The town heads its block with its summary (owner, Dec 16 2026: "the town to be the main kind of header"); under it
    // the Rent Manager location, then each property with its units, as the "Available" sheet had them.
    { key: 'place', label: 'Town and property', noSort: true, render: (r) => r.level === 'town'
      ? <><span className="n-strong">{r.city}</span><span className="n-sub">{`${r.open} available${r.count > r.open ? `${SEP}${r.count - r.open} held` : ''}`}</span></>
      : r.level === 'location' ? <span className="n-indent-1 n-muted">{r.location}</span>
      : <span className="n-indent-2">{r.property_name}</span> },
    ...sizes.map((s) => ({ key: `size_${s.key}`, label: s.label, noSort: true, render: cell(s.key) })),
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
        sub={all ? `${plural(open, 'unit')} available (vacant or on notice)${all > open ? `, ${all - open} held` : ''}, by town, Rent Manager location and property; open a unit for its details.`
          : 'Nothing offered is vacant or on notice under these filters.'} />
      {specials.length > 0 && <Alert tone="info" title={`${specials.join('; ')}.`}>Open a unit for the terms; the automatic replies tell renters about it.</Alert>}
      <DataTable compact columns={cols} rows={rows} rowKey={(r) => r.key} stickyKey="leasing.units.glance"
        rowClass={(r) => (r.level === 'town' ? 'total' : undefined)}
        empty="No offered unit is vacant, on notice or held. Clear the filters, or switch units on under Every unit." />
    </Card>
  </>;
}
