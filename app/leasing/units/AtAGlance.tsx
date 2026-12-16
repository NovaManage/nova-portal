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
import { Alert, Badge, Button, Card, CardHead, DataTable, Figures, TextButton, fmtDate, fmtMoney, plural, useSticky, type Column } from '@/components/ui';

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
  // The town is the main line (owner, Dec 16 2026: "I just want the town to be the main, have its summary, and properties
  // folded under it with their summaries"): a town's properties show when it is opened. Which towns are open is kept.
  const [opened, setOpened] = useSticky<string[]>('leasing.units.glance.open', []);
  const { townOf, propsIn } = useMemo(() => {
    const townOf = new Map<string, string>(), propsIn = new Map<string, number>();
    let town = '';
    for (const r of rows) {
      if (r.level === 'town') town = r.key;
      else { townOf.set(r.key, town); propsIn.set(town, (propsIn.get(town) ?? 0) + 1); }
    }
    return { townOf, propsIn };
  }, [rows]);
  const isOpen = (town: string) => opened.includes(town);
  const flip = (town: string) => setOpened(isOpen(town) ? opened.filter((k) => k !== town) : [...opened, town]);
  const towns = rows.filter((r) => r.level === 'town').map((r) => r.key);
  const allOpen = towns.length > 0 && towns.every(isOpen);
  // One town (a search or a filter down to it): nothing to fold, its properties show.
  const shown = towns.length <= 1 ? rows : rows.filter((r) => r.level === 'town' || isOpen(townOf.get(r.key) ?? ''));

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
        {notes.length > 0 && <span className="n-muted">{` ${SEP}${notes.join(SEP)}`}</span>}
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
  const cell = (k: SizeKey) => (r: GlanceRow<UnitView>) => (
    <div className="n-stack tight">{summary(r.sums[k])}
      {r.level === 'property' && (r.cells[k] ?? []).map((u) => entry(u, r.property_name ?? ''))}</div>);

  const cols: Column<GlanceRow<UnitView>>[] = [
    { key: 'place', label: 'Town and property', noSort: true, render: (r) => r.level === 'town'
      ? <><span className="n-strong">{r.city}</span><span className="n-sub">{`${r.open} available${r.count > r.open ? `${SEP}${r.count - r.open} held` : ''}`}</span>
        {towns.length > 1 && <TextButton size="sm" aria-expanded={isOpen(r.key)} onClick={() => flip(r.key)}>
          {isOpen(r.key) ? 'Fold the properties' : `Show ${plural(propsIn.get(r.key) ?? 0, 'property', 'properties')}`}</TextButton>}</>
      : <span className="n-indent-1">{r.property_name}</span> },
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
        sub={all ? `${plural(open, 'unit')} available (vacant or on notice)${all > open ? `, ${all - open} held` : ''}, by Rent Manager location and town; open a town for its properties, and a unit for its details.`
          : 'Nothing offered is vacant or on notice under these filters.'}
        actions={towns.length > 1 ? <Button size="sm" onClick={() => setOpened(allOpen ? [] : towns)}>{allOpen ? 'Fold every town' : 'Show every property'}</Button> : undefined} />
      {specials.length > 0 && <Alert tone="info" title={`${specials.join('; ')}.`}>Open a unit for the terms; the automatic replies tell renters about it.</Alert>}
      <DataTable compact columns={cols} rows={shown} rowKey={(r) => r.key} stickyKey="leasing.units.glance"
        rowClass={(r) => (r.level === 'town' ? 'total' : undefined)}
        groupBy={(r) => r.location} groupBand={(loc, rs) => <><span className="n-strong">{loc}</span>
          <span className="n-muted">{`${SEP}${rs.filter((r) => r.level === 'town').reduce((n, r) => n + r.open, 0)} available`}</span></>}
        empty="No offered unit is vacant, on notice or held. Clear the filters, or switch units on under Every unit." />
    </Card>
  </>;
}
