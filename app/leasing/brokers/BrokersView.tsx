'use client';

import { useMemo, useState } from 'react';
import type { BrokerPage, BrokerUnit } from '@/lib/leasing-brokers';
import { brokerMissing } from '@/lib/leasing-brokers-core';
import { saveMyBrokerDetails } from '@/lib/leasing-unit-actions';
import { SEP } from '@/lib/leasing-units-core';
import { useRun } from '@/lib/useRun';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Empty, Field, Figures, Page, PageHead, Pills, PlaceMap, Seg, Toolbar,
  fmtMoney, plural, useSticky, type Column, type MapPin,
} from '@/components/ui';

const floorWords = (f: number | null) => (f === null ? null : f === 0 ? 'Ground floor' : f < 0 ? 'Basement' : `Floor ${f}`);
const beds = (b: number | null) => (b === null ? null : b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`);
const shape = (u: BrokerUnit) => [beds(u.bedrooms), u.bathrooms === null ? null : `${u.bathrooms} bath`, u.den ? 'den' : null].filter(Boolean).join(SEP);
const facts = (u: BrokerUnit) => [u.sqft ? `${u.sqft.toLocaleString('en-US')} sq ft` : null, floorWords(u.floor),
  u.elevator === null ? null : u.elevator ? 'Elevator' : 'Stairs', u.step_free ? 'Step-free' : null,
  u.parking_included === null ? null : u.parking_included ? (u.parking_type || 'Parking included') : 'No parking',
  u.heat_included === null ? null : u.heat_included ? 'Heat included' : 'Heat not included'].filter(Boolean) as string[];
const NO_TOWN = 'Other';
/** The street and unit as Rent Manager writes them ("124 Farmington Street Unit 1C"), else the unit's own name. */
const address = (u: BrokerUnit) => u.street || u.name;
const townOf = (u: BrokerUnit) => u.city || NO_TOWN;
/** One pin per building: the units at the same spot share it. */
const spot = (u: BrokerUnit) => (u.lat === null || u.lng === null ? null : `${u.lat.toFixed(5)},${u.lng.toFixed(5)}`);
const money = (c: number | null) => (c === null ? null : fmtMoney(c / 100, { whole: true }));
type View = 'towns' | 'map' | 'list';

/**
 * Units for outside brokers (owner, Dec 30 2026: "much nicer ... all the units listed for them on a map view too, it
 * should show them by town, make it look nice, professional and sophisticated"). Three ways to look: by town (cards
 * under each town), on a map (a pin per building, by town), or a plain list. A broker who hasn't given their details is
 * asked for them first.
 */
export default function BrokersView({ broker, staff, inactive, needsDetails, units }: BrokerPage) {
  const [view, setView] = useSticky<View>('leasing.brokers.view', 'towns');
  const [bed, setBed] = useSticky('leasing.brokers.beds', '');
  const [most, setMost] = useSticky('leasing.brokers.most', '');
  const [town, setTown] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const words = q.trim().toLowerCase();

  const bedChoices = [...new Set(units.map((u) => u.bedrooms).filter((b): b is number => b !== null))].sort((a, b) => a - b);
  const rents = units.map((u) => u.rent_cents).filter((c): c is number => c !== null).sort((a, b) => a - b);
  // Rent ceilings in steps of $250 across the rents on offer.
  const ceilings = rents.length ? [...new Set(rents.map((c) => Math.ceil(c / 25000) * 25000))].sort((a, b) => a - b) : [];
  const rows = units.filter((u) => (bed === '' || String(u.bedrooms) === bed) && (!most || (u.rent_cents ?? 0) <= Number(most))
    && (!words || [u.name, u.street, u.city, u.property_name, u.neighbourhood].some((x) => x?.toLowerCase().includes(words))));
  const towns = useMemo(() => {
    const m = new Map<string, BrokerUnit[]>();
    for (const u of rows) m.set(townOf(u), [...(m.get(townOf(u)) ?? []), u]);
    return [...m].sort((a, b) => Number(a[0] === NO_TOWN) - Number(b[0] === NO_TOWN) || b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [rows]);
  const inTown = town ? rows.filter((u) => townOf(u) === town) : rows;

  if (broker && needsDetails && !broker.phone && !inactive && !units.length) {
    return (
      <Page template="form">
        <PageHead title="Welcome to Nova Management’s broker units" lede="Before the units shared with you show here, tell the leasing team how to reach you." />
        <Details broker={broker} first />
      </Page>);
  }

  const cols: Column<BrokerUnit>[] = [
    { key: 'name', label: 'Unit', sortValue: (u) => `${townOf(u)} ${u.street ?? ''} ${u.name}`, render: (u) => <>
      <div className="n-strong">{address(u)}</div>
      <div className="n-sub">{[u.city, u.neighbourhood, u.property_name].filter(Boolean).join(SEP)}</div></> },
    { key: 'bedrooms', label: 'Size', sortValue: (u) => (u.bedrooms ?? -1) * 10 + (u.bathrooms ?? 0), render: (u) => <>
      <div>{shape(u) || 'Size not listed'}</div>{u.sqft ? <div className="n-sub">{u.sqft.toLocaleString('en-US')} sq ft</div> : null}</> },
    { key: 'rent_cents', label: 'Rent', kind: 'money', sortValue: (u) => u.rent_cents ?? -1, render: (u) => <>
      {u.rent_cents === null ? <span className="n-sub">Ask the leasing team</span> : fmtMoney(u.rent_cents / 100)}
      {u.specials.map((s) => <div key={s} className="n-sub">{s}</div>)}</> },
    { key: 'extras', label: 'Floor, parking and heat', noSort: true, render: (u) => facts(u).filter((f) => !/sq ft/.test(f)).join(SEP) || <span className="n-sub">Not listed</span> },
    ...(staff ? [{ key: 'shared', label: 'Shared with', sortValue: (u: BrokerUnit) => u.shared ?? '', render: (u: BrokerUnit) => u.shared }] as Column<BrokerUnit>[] : []),
  ];

  // The map's pins: one per building, labelled with its lowest rent (or how many units when none has a rent).
  const spots = new Map<string, BrokerUnit[]>();
  for (const u of inTown.length || !town ? rows : []) { const k = spot(u); if (k) spots.set(k, [...(spots.get(k) ?? []), u]); }
  const pins: MapPin[] = [...spots].map(([k, us]) => {
    const low = us.map((u) => u.rent_cents).filter((c): c is number => c !== null).sort((a, b) => a - b)[0] ?? null;
    return { id: k, lat: us[0].lat!, lng: us[0].lng!, label: us.length > 1 ? `${us.length} · ${money(low) ?? 'units'}` : money(low) ?? '1 unit',
      title: `${(us[0].street ?? us[0].property_name).replace(/\s+(Unit|Apt|#)\s*\S+$/i, '')}, ${us[0].city ?? ''}: ${plural(us.length, 'unit')}${low !== null ? ` from ${money(low)}` : ''}` };
  });
  const focus = town ? [...spots].filter(([, us]) => us.some((u) => townOf(u) === town)).map(([k]) => k) : null;
  const unplaced = rows.filter((u) => !spot(u)).length;
  const atSpot = picked ? spots.get(picked) ?? [] : [];

  return (
    <Page template="list">
      <PageHead title={staff ? 'Units shared with brokers' : 'Available units'} short="Units shared with outside brokers."
        lede={staff ? 'Every unit shared with outside brokers that is vacant, offered and not reserved, and who sees it. A unit is shared from Units, the make-ready board or Move-outs.'
          : `Units Nova Management offers through ${broker!.firm ?? broker!.name}. Each is vacant and free to lease; a unit reserved for someone leaves this page. Specials show only where you may offer them.`} />
      {inactive && <Alert tone="warn" title="Your broker access is paused">Nova Management has paused the units shared with you. Ask the leasing team to turn it back on.</Alert>}
      {broker && needsDetails && !inactive && <Details broker={broker} />}
      {!inactive && (units.length ? <>
        <Figures label="The units" items={[
          { label: 'Available now', value: units.length, sub: plural(new Set(units.map(townOf)).size, 'town') },
          rents.length ? { label: 'Rents', value: money(rents[0])!, sub: rents.length > 1 ? `to ${money(rents[rents.length - 1])} a month` : 'a month' } : null,
          bedChoices.length ? { label: 'Sizes', value: bedChoices.map((b) => (b === 0 ? 'Studio' : `${b} bd`)).join(', ') } : null,
          { label: 'With a special', value: units.filter((u) => u.specials.length).length, sub: 'You may offer it' },
        ]} />
        <Card>
          <Toolbar end={<Seg label="Show the units" value={view} onChange={(v) => { setView(v); setPicked(null); }}
            items={[{ key: 'towns', label: 'By town' }, { key: 'map', label: 'Map' }, { key: 'list', label: 'List' }]} />}>
            <input className="n-input n-search" type="search" aria-label="Find a unit" placeholder="Street, town or neighbourhood" value={q} onChange={(e) => setQ(e.target.value)} />
            {bedChoices.length > 1 && <select className="n-select" aria-label="Bedrooms" value={bed} onChange={(e) => setBed(e.target.value)}>
              <option value="">Any size</option>{bedChoices.map((b) => <option key={b} value={String(b)}>{beds(b)}</option>)}
            </select>}
            {ceilings.length > 1 && <select className="n-select" aria-label="Rent up to" value={most} onChange={(e) => setMost(e.target.value)}>
              <option value="">Any rent</option>{ceilings.map((c) => <option key={c} value={String(c)}>Up to {money(c)}</option>)}
            </select>}
            {(bed || most || words || town) && <Button size="sm" onClick={() => { setBed(''); setMost(''); setQ(''); setTown(''); }}>Clear filters</Button>}
          </Toolbar>
          {view !== 'list' && towns.length > 1 && <Toolbar>
            <Pills label="Town" value={town || 'all'} onChange={(k) => { setTown(k === 'all' ? '' : k); setPicked(null); }}
              items={[{ key: 'all', label: 'Every town', count: rows.length }, ...towns.map(([t, us]) => ({ key: t, label: t, count: us.length }))]} />
          </Toolbar>}
          {!rows.length ? <CardBody><Empty title="No unit matches">Clear the filters to see every unit.</Empty></CardBody>
            : view === 'list' ? <DataTable columns={cols} rows={rows} rowKey={(u) => u.id} defaultSort={{ key: 'rent_cents', dir: 'asc' }} stickyKey="leasing.brokers"
                pageSize={50} caption="Units shared with brokers" empty="No unit matches. Clear the filters." />
            : view === 'map' ? <CardBody>
                <div className="n-stack">
                  <PlaceMap label="Map of the units" pins={pins} focus={focus} selected={picked} onSelect={setPicked} />
                  <p className="n-sub n-m0">{picked ? '' : 'Pick a building on the map to see its units. '}
                    {unplaced ? `${plural(unplaced, 'unit')} couldn’t be placed on the map; ${unplaced === 1 ? 'it is' : 'they are'} under By town and List.` : ''}</p>
                  {atSpot.length > 0 && <Listings units={atSpot} staff={staff} />}
                </div>
              </CardBody>
            : <CardBody>
                <div className="n-stack loose">
                  {towns.filter(([t]) => !town || t === town).map(([t, us]) => (
                    <section key={t} className="n-stack" aria-labelledby={`town-${t}`}>
                      <div className="n-town">
                        <h2 id={`town-${t}`} className="n-town-name">{t}</h2>
                        <span className="n-sub">{townLine(us)}</span>
                      </div>
                      <Listings units={[...us].sort((a, b) => (a.rent_cents ?? 9e9) - (b.rent_cents ?? 9e9))} staff={staff} />
                    </section>))}
                </div>
              </CardBody>}
        </Card>
      </> : <Card><CardBody><Empty title="No units shared right now">{staff ? 'Share a vacant unit from Units, the make-ready board or Move-outs.' : 'New units show here as soon as Nova shares them with you.'}</Empty></CardBody></Card>)}
    </Page>
  );
}

/** "4 units · from $1,350 · 1 to 3 bedrooms". */
function townLine(us: BrokerUnit[]) {
  const rs = us.map((u) => u.rent_cents).filter((c): c is number => c !== null).sort((a, b) => a - b);
  const bs = us.map((u) => u.bedrooms).filter((b): b is number => b !== null).sort((a, b) => a - b);
  return [plural(us.length, 'unit'), rs.length ? `from ${money(rs[0])}` : null,
    bs.length ? (bs[0] === bs[bs.length - 1] ? beds(bs[0]) : `${bs[0] === 0 ? 'studio' : bs[0]} to ${beds(bs[bs.length - 1])}`) : null].filter(Boolean).join(SEP);
}

/** The units as cards: the rent first, then the size, the address, and what renters ask about. */
function Listings({ units, staff }: { units: BrokerUnit[]; staff: boolean }) {
  return (
    <div className="n-listings">
      {units.map((u) => (
        <article key={u.id} className="n-listing" aria-label={`${u.street ?? u.property_name}, ${u.name}`}>
          <div className="n-row between">
            <span className="n-listing-rent">{u.rent_cents === null ? 'Ask us' : <>{money(u.rent_cents)} <small>a month</small></>}</span>
            {u.specials.length > 0 && <Badge tone="ok">Special</Badge>}
          </div>
          <span className="n-listing-shape">{shape(u) || 'Size not listed'}</span>
          <span className="n-listing-where">{address(u)}<span className="n-sub">{[u.neighbourhood, u.city].filter(Boolean).join(', ')}</span></span>
          {u.specials.map((s) => <span key={s} className="n-sub">{s}</span>)}
          {facts(u).length > 0 && <ul className="n-listing-facts">{facts(u).map((f) => <li key={f}>{f}</li>)}</ul>}
          {staff && u.shared && <span className="n-sub">Shared with {u.shared === 'Every broker' ? 'every broker' : u.shared}</span>}
        </article>))}
    </div>
  );
}

/** A broker's own details: asked for once, before units are shared with them, and changeable after. */
function Details({ broker, first = false }: { broker: NonNullable<BrokerPage['broker']>; first?: boolean }) {
  const { run, busy } = useRun();
  const [name, setName] = useState(broker.name ?? '');
  const [firm, setFirm] = useState(broker.firm ?? '');
  const [phone, setPhone] = useState(broker.phone ?? '');
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const missing = brokerMissing({ name, phone });
  const save = () => run(() => saveMyBrokerDetails({ name, firm, phone })).then((r) => setErr(r.ok ? null : { field: (r as any).field, text: (r as any).error }));
  return (
    <Card>
      <CardHead title={first ? 'Your details' : 'Finish your details'} sub={broker.email ? `Signed in as ${broker.email}.` : undefined} />
      <CardBody>
        <div className="n-stack">
          <div className="n-form-grid">
            <Field label="Your name" htmlFor="bd-name" error={err?.field === 'name' ? err.text : undefined}>
              <input id="bd-name" className="n-input" maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Phone" htmlFor="bd-phone" hint="Where the leasing team can reach you." error={err?.field === 'phone' ? err.text : undefined}>
              <input id="bd-phone" type="tel" className="n-input" maxLength={40} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
            <Field label="Firm" htmlFor="bd-firm" optional>
              <input id="bd-firm" className="n-input" maxLength={120} autoComplete="organization" value={firm} onChange={(e) => setFirm(e.target.value)} /></Field>
          </div>
          <div><Button variant="primary" busy={busy} disabled={missing.length > 0} onClick={() => void save()}>Save my details</Button></div>
        </div>
      </CardBody>
    </Card>
  );
}
