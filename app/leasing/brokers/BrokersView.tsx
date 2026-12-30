'use client';

import { useEffect, useMemo, useState } from 'react';
import type { BrokerPage, BrokerUnit } from '@/lib/leasing-brokers';
import { brokerMissing, usPhone } from '@/lib/leasing-brokers-core';
import { saveMyBrokerDetails } from '@/lib/leasing-unit-actions';
import { SEP } from '@/lib/leasing-units-core';
import { useRun } from '@/lib/useRun';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Empty, Field, Figures, MultiSelect, Page, PageHead, PlaceMap, Seg, TextButton, Toolbar,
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

/** What a renter asks for, as filters (owner, Dec 30 2026: "useful filters for them", not Nova's own). */
const MUST: Array<{ key: string; label: string; has: (u: BrokerUnit) => boolean }> = [
  { key: 'heat', label: 'Heat included', has: (u) => u.heat_included === true },
  { key: 'parking', label: 'Parking included', has: (u) => u.parking_included === true },
  { key: 'elevator', label: 'Elevator', has: (u) => u.elevator === true },
  { key: 'step_free', label: 'Step-free entry', has: (u) => u.step_free === true },
  { key: 'ground', label: 'Ground floor', has: (u) => u.floor === 0 },
  { key: 'special', label: 'Has a special', has: (u) => u.specials.length > 0 },
];
const SORTS: Array<{ key: string; label: string; by: (a: BrokerUnit, b: BrokerUnit) => number }> = [
  { key: 'rent', label: 'Lowest rent first', by: (a, b) => (a.rent_cents ?? 9e9) - (b.rent_cents ?? 9e9) },
  { key: 'rent_desc', label: 'Highest rent first', by: (a, b) => (b.rent_cents ?? -1) - (a.rent_cents ?? -1) },
  { key: 'beds', label: 'Most bedrooms first', by: (a, b) => (b.bedrooms ?? -1) - (a.bedrooms ?? -1) || (a.rent_cents ?? 9e9) - (b.rent_cents ?? 9e9) },
  { key: 'size', label: 'Largest first', by: (a, b) => (b.sqft ?? -1) - (a.sqft ?? -1) },
];
/** Bedrooms as chosen: studio, 1, 2, 3 and "4 or more". */
const bedKey = (b: number | null) => (b === null ? '' : b >= 4 ? '4' : String(b));
const BED_LABEL: Record<string, string> = { 0: 'Studio', 1: '1 bedroom', 2: '2 bedrooms', 3: '3 bedrooms', 4: '4 or more bedrooms' };

/**
 * Units for outside brokers (owner, Dec 30 2026: "much nicer ... all the units listed for them on a map view too, it
 * should show them by town, make it look nice, professional and sophisticated"; then: useful filters for brokers, more
 * colour, a nicer map, and a listing picked on the map says a little and links to its full details). Three ways to look:
 * by town (cards under each town, each town its own colour), on a map (a pin per building; picking one shows a short card
 * with links to the details), or a plain list. A broker who hasn't given their details is asked for them first.
 */
export default function BrokersView({ broker, staff, inactive, needsDetails, units }: BrokerPage) {
  const [view, setView] = useSticky<View>('leasing.brokers.view', 'towns');
  const [bedsPick, setBedsPick] = useSticky<string[]>('leasing.brokers.bedrooms', []);
  const [baths, setBaths] = useSticky('leasing.brokers.baths', '');
  const [least, setLeast] = useSticky('leasing.brokers.least', '');
  const [most, setMost] = useSticky('leasing.brokers.most', '');
  const [must, setMust] = useSticky<string[]>('leasing.brokers.must', []);
  const [sort, setSort] = useSticky('leasing.brokers.sort', 'rent');
  const [townsPick, setTownsPick] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const words = q.trim().toLowerCase();

  // A unit opened from the map: brought into view and marked, once its view has drawn.
  useEffect(() => {
    if (!shown) return;
    const el = document.getElementById(`unit-${shown}`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }); }
  }, [shown, view]);

  const allTowns = useMemo(() => [...new Set(units.map(townOf))].sort((a, b) => Number(a === NO_TOWN) - Number(b === NO_TOWN) || a.localeCompare(b)), [units]);
  // Colours follow the towns in the order they are shown (most units first), so neighbours never share one.
  const hueOrder = useMemo(() => [...allTowns].sort((a, b) => Number(a === NO_TOWN) - Number(b === NO_TOWN)
    || units.filter((u) => townOf(u) === b).length - units.filter((u) => townOf(u) === a).length || a.localeCompare(b)), [allTowns, units]);
  const tone = (t: string) => (hueOrder.indexOf(t) % 6) + 1;
  const bedChoices = [...new Set(units.map((u) => bedKey(u.bedrooms)).filter(Boolean))].sort();
  const bathChoices = [...new Set(units.map((u) => u.bathrooms).filter((b): b is number => b !== null))].sort((a, b) => a - b);
  const rents = units.map((u) => u.rent_cents).filter((c): c is number => c !== null).sort((a, b) => a - b);
  // Rent steps of $250 across the rents on offer, for the lowest and highest the renter will pay.
  const steps = rents.length ? [...new Set(rents.flatMap((c) => [Math.floor(c / 25000) * 25000, Math.ceil(c / 25000) * 25000]))].sort((a, b) => a - b) : [];
  const musts = MUST.filter((m) => units.some(m.has));
  const by = SORTS.find((x) => x.key === sort) ?? SORTS[0];
  const rows = units.filter((u) => (!bedsPick.length || bedsPick.includes(bedKey(u.bedrooms)))
    && (!baths || (u.bathrooms ?? 0) >= Number(baths))
    && (!least || (u.rent_cents ?? 0) >= Number(least)) && (!most || (u.rent_cents ?? 0) <= Number(most))
    && must.every((k) => MUST.find((m) => m.key === k)?.has(u) ?? true)
    && (!townsPick.length || townsPick.includes(townOf(u)))
    && (!words || [u.name, u.street, u.city, u.property_name, u.neighbourhood].some((x) => x?.toLowerCase().includes(words)))).sort(by.by);
  const towns = useMemo(() => {
    const m = new Map<string, BrokerUnit[]>();
    for (const u of rows) m.set(townOf(u), [...(m.get(townOf(u)) ?? []), u]);
    return [...m].sort((a, b) => Number(a[0] === NO_TOWN) - Number(b[0] === NO_TOWN) || b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [rows]);
  const filtered = bedsPick.length || baths || least || most || must.length || townsPick.length || words;
  const clear = () => { setBedsPick([]); setBaths(''); setLeast(''); setMost(''); setMust([]); setTownsPick([]); setQ(''); };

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
      <div className="n-row tight"><span className={`n-chip n-hue-${tone(townOf(u))}`}>{townOf(u)}</span>
        {u.neighbourhood && <span className="n-sub">{u.neighbourhood}</span>}</div></> },
    { key: 'bedrooms', label: 'Size', sortValue: (u) => (u.bedrooms ?? -1) * 10 + (u.bathrooms ?? 0), render: (u) => <>
      <div className="n-strong">{shape(u) || 'Size not listed'}</div>{u.sqft ? <div className="n-sub">{u.sqft.toLocaleString('en-US')} sq ft</div> : null}</> },
    { key: 'rent_cents', label: 'Rent', kind: 'money', sortValue: (u) => u.rent_cents ?? -1, render: (u) => <>
      {u.rent_cents === null ? <span className="n-sub">Ask the leasing team</span> : <span className="n-strong">{fmtMoney(u.rent_cents / 100)}</span>}
      {u.specials.length > 0 && <div><Badge tone="ok">Special</Badge></div>}
      {u.specials.map((x) => <div key={x} className="n-sub">{x}</div>)}</> },
    { key: 'extras', label: 'Floor, parking and heat', noSort: true, render: (u) => facts(u).filter((f) => !/sq ft/.test(f)).join(SEP) || <span className="n-sub">Not listed</span> },
  ];

  // The map's pins: one per building, labelled with its lowest rent (or how many units when none has a rent).
  const spots = new Map<string, BrokerUnit[]>();
  for (const u of rows) { const k = spot(u); if (k) spots.set(k, [...(spots.get(k) ?? []), u]); }
  const pins: MapPin[] = [...spots].map(([k, us]) => {
    const low = us.map((u) => u.rent_cents).filter((c): c is number => c !== null).sort((a, b) => a - b)[0] ?? null;
    return { id: k, lat: us[0].lat!, lng: us[0].lng!, label: us.length > 1 ? `${us.length} · ${money(low) ?? 'units'}` : money(low) ?? '1 unit',
      title: `${building(us[0])}, ${us[0].city ?? ''}: ${plural(us.length, 'unit')}${low !== null ? ` from ${money(low)}` : ''}` };
  });
  const unplaced = rows.filter((u) => !spot(u)).length;
  const atSpot = picked ? spots.get(picked) ?? [] : [];
  const open = (u: BrokerUnit, to: View) => { setPicked(null); if (to === 'list') setQ(address(u)); setView(to); setShown(u.id); };

  return (
    <Page template="list">
      <PageHead title={staff ? 'Units shared with brokers' : 'Available units'} short="Units shared with outside brokers."
        lede={staff ? 'Every unit shared with outside brokers that is vacant, offered and not reserved. Who sees each one is on the unit in Units.'
          : `Units Nova Management offers through ${broker!.firm ?? broker!.name}. Each is vacant and free to lease; a unit reserved for someone leaves this page. Specials show only where you may offer them.`} />
      {inactive && <Alert tone="warn" title="Your broker access is paused">Nova Management has paused the units shared with you. Ask the leasing team to turn it back on.</Alert>}
      {broker && needsDetails && !inactive && <Details broker={broker} />}
      {!inactive && (units.length ? <>
        <Figures label="The units" items={[
          { label: 'Available now', value: units.length, sub: plural(allTowns.length, 'town') },
          rents.length ? { label: 'Rents', value: money(rents[0])!, sub: rents.length > 1 ? `to ${money(rents[rents.length - 1])} a month` : 'a month' } : null,
          bedChoices.length ? { label: 'Sizes', value: bedChoices.map((b) => (b === '0' ? 'Studio' : b === '4' ? '4+ bd' : `${b} bd`)).join(', ') } : null,
          { label: 'With a special', value: units.filter((u) => u.specials.length).length, sub: staff ? 'For brokers allowed it' : 'You may offer it' },
        ]} />
        <Card>
          <Toolbar end={<Seg label="Show the units" value={view} onChange={(v) => { setView(v); setPicked(null); }}
            items={[{ key: 'towns', label: 'By town' }, { key: 'map', label: 'Map' }, { key: 'list', label: 'List' }]} />}>
            <input className="n-input n-search" type="search" aria-label="Find a unit" placeholder="Street, town or neighbourhood" value={q} onChange={(e) => setQ(e.target.value)} />
            {allTowns.length > 1 && <MultiSelect label="Towns" all="Every town" noun="towns" bulk value={townsPick} onChange={setTownsPick}
              items={allTowns.map((t) => ({ key: t, label: t, count: units.filter((u) => townOf(u) === t).length }))} />}
            {bedChoices.length > 1 && <MultiSelect label="Bedrooms" all="Any bedrooms" noun="sizes" value={bedsPick} onChange={setBedsPick}
              items={bedChoices.map((b) => ({ key: b, label: BED_LABEL[b], count: units.filter((u) => bedKey(u.bedrooms) === b).length }))} />}
            {bathChoices.length > 1 && <select className="n-select sm" aria-label="Bathrooms" value={baths} onChange={(e) => setBaths(e.target.value)}>
              <option value="">Any baths</option>{bathChoices.filter((b) => b > bathChoices[0]).map((b) => <option key={b} value={String(b)}>{b}+ baths</option>)}
            </select>}
            {steps.length > 1 && <select className="n-select sm" aria-label="Lowest rent" value={least} onChange={(e) => setLeast(e.target.value)}>
              <option value="">No minimum</option>{steps.slice(0, -1).map((c) => <option key={c} value={String(c)}>From {money(c)}</option>)}
            </select>}
            {steps.length > 1 && <select className="n-select sm" aria-label="Highest rent" value={most} onChange={(e) => setMost(e.target.value)}>
              <option value="">No maximum</option>{steps.slice(1).map((c) => <option key={c} value={String(c)}>Up to {money(c)}</option>)}
            </select>}
            {musts.length > 0 && <MultiSelect label="Must have" all="Anything" noun="must-haves" value={must} onChange={setMust}
              items={musts.map((m) => ({ key: m.key, label: m.label, count: units.filter(m.has).length }))} />}
            {view !== 'map' && <select className="n-select sm" aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value)}>
              {SORTS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>}
            {filtered && <Button size="sm" onClick={clear}>Clear filters</Button>}
          </Toolbar>
          {!rows.length ? <CardBody><Empty title="No unit matches">Clear the filters to see every unit.</Empty></CardBody>
            : view === 'list' ? <DataTable columns={cols} rows={rows} rowKey={(u) => u.id} stickyKey="leasing.brokers"
                pageSize={50} caption="Units shared with brokers" empty="No unit matches. Clear the filters." />
            : view === 'map' ? <CardBody>
                <div className="n-stack">
                  <PlaceMap label="Map of the units" pins={pins} selected={picked} onSelect={setPicked}
                    popup={atSpot.length > 0 && <MapCard units={atSpot} onOpen={open} />} />
                  <p className="n-sub n-m0">Pick a price on the map to see the units there.
                    {unplaced ? ` ${plural(unplaced, 'unit')} couldn’t be placed on the map; ${unplaced === 1 ? 'it is' : 'they are'} under By town and List.` : ''}</p>
                </div>
              </CardBody>
            : <CardBody>
                <div className="n-stack loose">
                  {towns.map(([t, us]) => (
                    <section key={t} className={`n-stack n-hue-${tone(t)}`} aria-labelledby={`town-${t}`}>
                      <div className="n-town">
                        <h2 id={`town-${t}`} className="n-town-name">{t}</h2>
                        <span className="n-sub">{townLine(us)}</span>
                      </div>
                      <Listings units={us} shown={shown} />
                    </section>))}
                </div>
              </CardBody>}
        </Card>
      </> : <Card><CardBody><Empty title="No units shared right now">{staff ? 'Share a vacant unit from Units, the make-ready board or Move-outs.' : 'New units show here as soon as Nova shares them with you.'}</Empty></CardBody></Card>)}
    </Page>
  );
}

/** The building's street, without the unit ("124 Farmington Street"). */
const building = (u: BrokerUnit) => (u.street ?? u.property_name).replace(/\s+(Unit|Apt|#)\s*\S+$/i, '');

/** A building picked on the map: a few words on each unit, and links to its full details (owner, Dec 30 2026). */
function MapCard({ units, onOpen }: { units: BrokerUnit[]; onOpen: (u: BrokerUnit, to: View) => void }) {
  const first = units.slice(0, 3);
  return (
    <div className="n-stack tight">
      <div>
        <div className="n-strong">{building(units[0])}</div>
        <div className="n-sub">{[units[0].neighbourhood, units[0].city].filter(Boolean).join(', ')}{SEP}{plural(units.length, 'unit')}</div>
      </div>
      {first.map((u) => (
        <div key={u.id} className="n-map-pop-unit">
          <div className="n-row between">
            <span className="n-strong">{u.rent_cents === null ? 'Ask us' : `${money(u.rent_cents)} a month`}</span>
            {u.specials.length > 0 && <Badge tone="ok">Special</Badge>}
          </div>
          <div className="n-sub">{[shape(u) || 'Size not listed', u.sqft ? `${u.sqft.toLocaleString('en-US')} sq ft` : null].filter(Boolean).join(SEP)}</div>
          {/* Two buttons with space between, not two links run together (owner, Dec 30 2026). */}
          <div className="n-row">
            <Button size="sm" variant="primary" onClick={() => onOpen(u, 'towns')}>See all details</Button>
            <Button size="sm" onClick={() => onOpen(u, 'list')}>Show in the list</Button>
          </div>
        </div>))}
      {units.length > first.length && <TextButton onClick={() => onOpen(units[first.length], 'towns')}>{plural(units.length - first.length, 'more unit')} here: see them by town</TextButton>}
    </div>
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
function Listings({ units, shown }: { units: BrokerUnit[]; shown: string | null }) {
  return (
    <div className="n-listings">
      {units.map((u) => (
        <article key={u.id} id={`unit-${u.id}`} tabIndex={-1} className="n-listing" aria-current={u.id === shown ? 'true' : undefined}
          aria-label={`${u.street ?? u.property_name}, ${u.name}`}>
          <div className="n-row between">
            <span className="n-listing-rent">{u.rent_cents === null ? 'Ask us' : <>{money(u.rent_cents)} <small>a month</small></>}</span>
            {u.specials.length > 0 && <Badge tone="ok">Special</Badge>}
          </div>
          <span className="n-listing-shape">{shape(u) || 'Size not listed'}</span>
          <span className="n-listing-where">{address(u)}<span className="n-sub">{[u.neighbourhood, u.city].filter(Boolean).join(', ')}</span></span>
          {u.specials.map((x) => <span key={x} className="n-listing-special">{x}</span>)}
          {facts(u).length > 0 && <ul className="n-listing-facts">{facts(u).map((f) => <li key={f}>{f}</li>)}</ul>}
        </article>))}
    </div>
  );
}

/** Formats a phone as it is left, or says at once that it isn't one (the server checks it again on save). */
function phoneBlur(v: string, set: (s: string) => void, setErr: (e: { field?: string; text: string } | null) => void) {
  if (!v.trim()) return;
  const f = usPhone(v);
  if (f) { set(f); setErr(null); } else setErr({ field: 'phone', text: 'That isn’t a US phone number: give ten digits with the area code, like (203) 555-0147.' });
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
              <input id="bd-phone" type="tel" inputMode="tel" className="n-input" maxLength={40} autoComplete="tel" placeholder="(203) 555-0147" value={phone}
                onChange={(e) => setPhone(e.target.value)} onBlur={() => phoneBlur(phone, setPhone, setErr)} /></Field>
            <Field label="Firm" htmlFor="bd-firm" optional>
              <input id="bd-firm" className="n-input" maxLength={120} autoComplete="organization" value={firm} onChange={(e) => setFirm(e.target.value)} /></Field>
          </div>
          <div><Button variant="primary" busy={busy} disabled={missing.length > 0} onClick={() => void save()}>Save my details</Button></div>
        </div>
      </CardBody>
    </Card>
  );
}
