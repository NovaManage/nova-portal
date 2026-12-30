'use client';

import { useMemo, useState } from 'react';
import type { OfferView, KnowledgeView, PlaceView, TurnView, UnitRead, UnitTypeView, UnitView } from '@/lib/leasing-data';
import Reserved from './Reserved';
import ListingSection, { ReservedNotice } from '@/components/unit-listing/ListingSection';
import type { BrokerChoice } from '@/lib/unit-listing';
import { matchesPick, NO_PICK, type Foundation } from '@/lib/property-foundation';
import Offers, { OfferDrawer, type Special } from './Offers';
import { noProrationTerms, offersOn, offerWords } from '@/lib/leasing-closing-core';
import UnitTypes from './UnitTypes';
import Places from './Places';
import RentersTold from './RentersTold';
import AtAGlance from './AtAGlance';
import { SEP, UNIT_KINDS, daysEmpty, isAvailable, statusLabel, unitShape, type UnitStatus } from '@/lib/leasing-units-core';
import { readUnitsNow, saveUnitFacts, setUnitOffer } from '@/lib/leasing-unit-actions';
import { useRun } from '@/lib/useRun';
import {
  Alert, Badge, Button, Card, DataTable, Drawer, Field, Figures, Page, PageHead, Pills, Toolbar, fmtDate, fmtDateTime, fmtMoney, plural,
  PropertyFilter, Seg, Switch, Tabs, usePropertyPick, useSticky, type Column, type Tone,
} from '@/components/ui';
import { plainError } from '@/lib/plain-error';

type Show = 'available' | 'occupied' | 'off' | 'all';
const TONE: Record<UnitStatus, Tone> = { vacant: 'warn', notice: 'info', reserved: 'teal', occupied: 'neutral', off: 'slate' };

/** The floors a unit can be on (owner, Dec 7 2026: up to 15). */
const FLOORS = [-1, 0, ...Array.from({ length: 15 }, (_, i) => i + 1)];
const floorLabel = (f: number) => (f === 0 ? 'Ground floor' : f < 0 ? 'Basement' : `Floor ${f}`);

/** What a unit is like beyond Rent Manager: "Floor 2 · Elevator · Step-free · Parking: Driveway", in words. */
function access(u: UnitView): string {
  const bits: string[] = [];
  if (u.floor !== null) bits.push(floorLabel(u.floor));
  if (u.elevator !== null) bits.push(u.elevator ? 'Elevator' : 'No elevator');
  if (u.step_free) bits.push('Step-free');
  if (u.parking_included !== null) bits.push(u.parking_included ? `Parking${u.parking_type ? `: ${u.parking_type}` : ' included'}` : 'No parking');
  return bits.join(SEP);
}

/** Why a unit is off the market, or that it is being made ready, from its Rent Manager unit status. */
function rmStatus(u: UnitView): string {
  if (!u.rm_status) return u.status === 'off' ? 'A unit status in Rent Manager' : '';
  const until = u.rm_status_until ? ` until ${fmtDate(u.rm_status_until)}` : '';
  return u.status === 'vacant' ? `Being made ready (${u.rm_status})${until}` : `${u.rm_status}${until}`;
}

/** When a unit can be offered: now (vacant); who holds a reserved one; why one is off the market. */
function when(u: UnitView, today: string): string {
  if (u.status === 'vacant') {
    const d = daysEmpty(u.last_move_out, today);
    return d === null ? 'Now' : d === 0 ? `Now${SEP}empty since today` : `Now${SEP}empty ${plural(d, 'day')}`;
  }
  // Who it is held for, as Rent Manager names the prospect (owner, Dec 16 2026), and the move-in on the reservation.
  if (u.status === 'reserved') return [u.held_for ? `Reserved for ${u.held_for}` : 'Reserved', u.reserved_move_in && `moving in ${fmtDate(u.reserved_move_in)}`].filter(Boolean).join(', ');
  if (u.status === 'off') return [rmStatus(u), u.status_since && `since ${fmtDate(u.status_since)}`].filter(Boolean).join(' ')
    + (u.rm_status_note ? `: ${u.rm_status_note}` : '');
  return '';
}


/*
 * Units, on the list template: every unit Rent Manager lists at the person's properties, the vacant ones first; the
 * reserved ones on a tab of their own (owner, Dec 29 2026). A row opens the unit, where someone with Edit keeps the facts Rent Manager
 * doesn't hold: floor, elevator, step-free access, a note, and whether to offer it or hold it back.
 */
export default function UnitsView({ units, foundation, types, parkingTypes, lastRead, today, rm, can, hidden = 0, offers = [], places = [], knowledge = [], turns = {}, brokers = [] }: {
  /** Each reserved unit's turn on the make-ready board, by `location:UnitID`. */
  turns?: Record<string, TurnView>;
  /** Outside brokers a unit can be shared with. */
  brokers?: BrokerChoice[];
  places?: PlaceView[];
  /** What renters may be told about each building (the inbox reading's suggestions and what the team confirmed). */
  knowledge?: KnowledgeView[];
  offers?: OfferView[];
  /** Properties left out of showings in Leasing setup: their units aren't listed. */
  hidden?: number;
  units: UnitView[]; foundation: Foundation; types: UnitTypeView[]; parkingTypes: string[]; lastRead: UnitRead | null; today: string; rm: boolean;
  can: { edit: boolean; read: boolean; types: boolean; moveIn?: boolean; release?: boolean };
}) {
  const { run, busy } = useRun();
  const [show, setShow] = useSticky<Show>('leasing.units.show', 'available');
  // At a glance (the "Available" sheet's view: by size, portfolio, town and property) or every unit, one row each.
  const [view, setView] = useSticky<'glance' | 'list' | 'reserved'>('leasing.units.view', 'glance');
  // The property filter every module shares (location, portfolio, group, property): a part counts under its property.
  const [place, setPlace, placed] = usePropertyPick('leasing.units');
  const [beds, setBeds] = useSticky('leasing.units.beds', '');
  const [kind, setKind] = useSticky('leasing.units.kind', '');
  const [offered, setOffered] = useSticky('leasing.units.offered.v2', 'yes')  // offered only unless asked (owner, Dec 7 2026);
  const [q, setQ] = useSticky('leasing.units.q', '');
  /* The open unit by its id, read fresh from the list each render: a copy kept from the click showed the old listing after
     a save, and the form put it back (owner, Dec 30 2026). */
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId ? units.find((u) => u.id === openId) ?? null : null;
  const setOpen = (u: UnitView | null) => setOpenId(u?.id ?? null);
  const [offering, setOffering] = useState<string | null>(null);
  // Adding a first-month offer: for anything (from the page), or starting on one unit (from its drawer).
  const [adding, setAdding] = useState<null | { property_id: string; unit_id: string }>(null);
  const [changing, setChanging] = useState<Special | null>(null);

  const words = q.trim().toLowerCase();
  // Reserved units have their own tab, so Every unit leaves them out (owner, Dec 29 2026).
  const byStatus = (u: UnitView) => u.status !== 'reserved' && (show === 'all' ? true : show === 'available' ? isAvailable(u.status) : u.status === show);
  const byWords = (u: UnitView) => !words || [u.name, u.street, u.property_name, u.building_name, u.unit_type, u.note, u.rm_status, u.rm_status_note, u.held_reason]
    .some((x) => x?.toLowerCase().includes(words));
  // Each filter, so each one's choices can be drawn from the list narrowed by all the others.
  const filters: Record<string, (u: UnitView) => boolean> = {
    place: (u) => matchesPick(foundation, u.property_id, place),
    beds: (u) => beds === '' || String(u.bedrooms) === beds,
    kind: (u) => !kind || u.kind === kind,
    // Offered or held back by the team (owner, Dec 7 2026: "show only Offered or not offered").
    // Shared with outside brokers too (owner, Dec 30 2026: "a new filter for units that outside brokers have access to").
    offered: (u) => offered === 'all' || (offered === 'brokers' ? u.offer && u.broker_share !== 'none' : (offered === 'yes') === u.offer),
    status: byStatus, words: byWords,
  };
  const except = (skip: string) => units.filter((u) => Object.entries(filters).every(([k, f]) => k === skip || f(u)));

  const placeRows = useMemo(() => except('place').map((u) => u.property_id), [units, beds, kind, offered, show, words]);
  const bedChoices = useMemo(() => [...new Set(except('beds').map((u) => u.bedrooms).filter((b): b is number => b !== null))].sort((a, b) => a - b),
    [units, place, kind, offered, show, words]);
  const kindChoices = useMemo(() => UNIT_KINDS.filter((k) => except('kind').some((u) => u.kind === k.key)), [units, place, beds, offered, show, words]);

  // The figures and status counts follow every filter but the status.
  const inScope = except('status').filter((u) => u.status !== 'reserved');
  const reserved = units.filter((u) => u.status === 'reserved');
  const rows = units.filter((u) => Object.values(filters).every((f) => f(u)));
  const glanceUnits = units.filter((u) => filters.place(u) && filters.words(u));
  const n = (s: UnitStatus) => inScope.filter((u) => u.status === s).length;
  const vacant = inScope.filter((u) => u.status === 'vacant');
  const empties = vacant.map((u) => daysEmpty(u.last_move_out, today)).filter((d): d is number => d !== null).sort((a, b) => a - b);
  const median = empties.length ? empties[Math.floor(empties.length / 2)] : null;
  const held = inScope.filter((u) => isAvailable(u.status) && !u.offer).length;
  const pills = ([
    { key: 'available', label: 'Vacant', count: n('vacant') },
    { key: 'occupied', label: 'Occupied', count: n('occupied') },
    { key: 'off', label: 'Off the market', count: n('off') },
    { key: 'all', label: 'Every unit', count: inScope.length },
  ] as { key: Show; label: string; count: number }[]).filter((p) => p.count > 0 || p.key === show || p.key === 'all');

  const toggleOffer = (u: UnitView, on: boolean) => {
    setOffering(u.id);
    run(() => setUnitOffer(u.id, on)).finally(() => setOffering(null));
  };

  const cols: Column<UnitView>[] = [
    { key: 'name', label: 'Unit', render: (u) => <>
      <div className="n-strong">{u.name}</div><div className="n-sub">{u.street ?? 'No address in Rent Manager'}</div></> },
    { key: 'property_name', label: 'Property', render: (u) => <>
      <div>{u.property_name}</div>{u.building_name && <div className="n-sub">{u.building_name}</div>}</> },
    { key: 'bedrooms', label: 'Type', sortValue: (u) => (u.kind === 'residential' ? (u.bedrooms ?? -1) * 10 + (u.bathrooms ?? 0) : 1000),
      render: (u) => <>
        <div>{unitShape({ ...u, sqft: null }) || 'Size not in Rent Manager'}</div>
        {(u.sqft || u.unit_type) && <div className="n-sub">{[u.sqft && `${u.sqft.toLocaleString('en-US')} sq ft`, u.unit_type && `Rent Manager: ${u.unit_type}`].filter(Boolean).join(SEP)}</div>}</> },
    { key: 'rent_cents', label: 'Asking rent', kind: 'money', sortValue: (u) => u.rent_cents ?? -1,
      render: (u) => <>
        {u.rent_cents === null ? <span className="n-sub">Not set</span> : fmtMoney(u.rent_cents / 100)}
        {offersOn(offers, u, today).map((o) => <div key={o.id} className="n-sub">{offerWords(o, fmtDate)}</div>)}</> },
    { key: 'status', label: 'Status', sortValue: (u) => ['vacant', 'reserved', 'occupied', 'off', 'notice'].indexOf(u.status), render: (u) => <>
      <Badge tone={TONE[u.status]}>{statusLabel(u.status)}</Badge>
      {when(u, today) && <div className="n-sub">{when(u, today)}</div>}
      {u.status === 'vacant' && u.rm_status && <div className="n-sub">{rmStatus(u)}</div>}</> },
    { key: 'offer', label: 'Offered', sortValue: (u) => (u.offer ? 0 : 1), render: (u) => (
      // Its own click: switching it doesn't open the unit.
      <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Switch on={u.offer} label={`Offer ${u.name} to renters`} disabled={!can.edit || offering === u.id || busy}
          onChange={(on) => toggleOffer(u, on)} />
        {!u.offer && u.held_reason && <div className="n-sub">{u.held_reason}</div>}
        {/* Whether outside brokers see it (owner, Dec 30 2026). */}
        {/* Only whether brokers see it (owner, Dec 30 2026): which brokers is in the unit's details. */}
        {u.offer && <div className="n-sub">{u.broker_share === 'none' ? 'Not shared with brokers' : 'Shared with brokers'}</div>}
      </span>) },
    { key: 'floor', label: 'Floor and access', sortValue: (u) => u.floor ?? 99, render: (u) => access(u) || <span className="n-sub">Not noted yet</span> },
  ];

  const select = (label: string, value: string, set: (v: string) => void, all: string, opts: [string, string][]) => (
    opts.length || value ? <select className="n-select" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{all}</option>
      {opts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select> : null);
  const filtered = !!(placed || beds !== '' || kind || offered !== 'yes' || words);

  return (
    <Page template="list">
      <PageHead title={plural(rows.length, 'unit')}
        lede={`From Rent Manager${lastRead?.finished_at ? `, read ${fmtDateTime(lastRead.finished_at)}` : ''}. Vacant units can be offered; switch one off to hold it back. Reserved units have their own tab. Floor, access and parking are the team’s notes.${hidden ? ` ${plural(hidden, 'property is', 'properties are')} left out in Leasing setup.` : ''}`}
        short="Units from Rent Manager."
        actions={<>
          {can.edit && <Button onClick={() => setAdding({ property_id: '', unit_id: '' })}>Add a move-in offer</Button>}
          {can.read && <Button variant="primary" busy={busy} onClick={() => run(() => readUnitsNow())}>Read units now</Button>}
        </>} />
      {!rm && <Alert tone="warn" title="Rent Manager isn’t connected">The units are read from Rent Manager; until its settings are in Vercel, this list doesn’t change.</Alert>}
      {lastRead?.status === 'failed' && <Alert tone="stop" title="The last read of Rent Manager failed">{lastRead.error ? plainError(lastRead.error) : 'Try “Read units now”.'}</Alert>}
      <Seg label="Show the units" value={view} onChange={setView} items={[
        { key: 'glance', label: 'At a glance', title: 'What is free to offer, by size, portfolio, town and property' },
        { key: 'list', label: 'Every unit', title: 'One row for each unit not reserved, with every filter' },
        { key: 'reserved', label: `Reserved (${reserved.length})`, title: 'Units reserved in Rent Manager: move-in, notes and the turn' },
      ]} />
      {view === 'glance' ? <>
        <Toolbar>
          <input className="n-input n-search" type="search" aria-label="Find a unit" placeholder="Unit, street, property or note"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
          {(placed || words) && <Button size="sm" onClick={() => { setPlace(NO_PICK); setQ(''); }}>Clear filters</Button>}
        </Toolbar>
        <AtAGlance units={glanceUnits} foundation={foundation} offers={offers} today={today} onOpen={setOpen} />
      </> : view === 'reserved' ? (
        <Reserved units={reserved} foundation={foundation} turns={turns} today={today} canEdit={can.edit} canMoveIn={!!can.moveIn} canRelease={!!can.release} onOpen={setOpen} />
      ) : <>
        <Figures items={[
          { label: 'Vacant', value: String(n('vacant')), sub: median === null ? 'Ready to offer' : `Empty a median of ${plural(median, 'day')}`,
            onClick: () => setShow('available'), pressed: show === 'available' },
          { label: 'Reserved', value: String(reserved.length), sub: 'On the Reserved tab', onClick: () => setView('reserved') },
          { label: 'Held back by the team', value: String(held), sub: 'Vacant, not offered',
            onClick: () => { setShow('available'); setOffered('no'); }, pressed: show === 'available' && offered === 'no' },
        ]} />
      {show === 'off' && <Alert tone="info" title="Off the market: a unit status in Rent Manager">
        The office has put these units in a unit status in Rent Manager (Down, Unrentable, Inactive, Construction, Remodel and the like), so
        they can’t be rented. To bring one back, end its unit status in Rent Manager (the unit’s Status tab); it returns here as vacant on the
        next read. A unit in Make Ready or a turn counts as vacant, being made ready. To keep a vacant unit from being offered without
        changing Rent Manager, switch off Offered instead.
      </Alert>}
      {(offers.length > 0 || can.edit) && <Offers offers={offers} canEdit={can.edit} onAdd={() => setAdding({ property_id: '', unit_id: '' })} onChange={setChanging} />}
      <Card>
        <Toolbar>
          <input className="n-input n-search" type="search" aria-label="Find a unit" placeholder="Unit, street, property or note"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
          {select('Kind of unit', kind, setKind, 'Every kind', kindChoices.map((k) => [k.key, k.label]))}
          {select('Bedrooms', beds, setBeds, 'Any bedrooms', bedChoices.map((b) => [String(b), b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`]))}
          <select className="n-select" aria-label="Offered" value={offered} onChange={(e) => setOffered(e.target.value)}>
            <option value="all">Offered or not</option>
            <option value="yes">Offered only</option>
            <option value="no">Not offered only</option>
            <option value="brokers">Shared with outside brokers</option>
          </select>
          {filtered && <Button size="sm" onClick={() => { setPlace(NO_PICK); setBeds(''); setKind(''); setOffered('yes'); setQ(''); }}>Clear filters</Button>}
          <Pills<Show> label="Status" value={show} onChange={setShow} items={pills} />
        </Toolbar>
        <DataTable columns={cols} rows={rows} rowKey={(u) => u.id} onRowClick={(u) => setOpen(u)}
          defaultSort={{ key: 'status', dir: 'asc' }} stickyKey="leasing.units" pageSize={50}
          attention={(u) => u.status === 'vacant' && u.offer}
          empty={units.length ? 'No unit matches. Clear the filters or choose another status.'
            : 'No units yet. They arrive with the next read of Rent Manager.'} />
      </Card>
      </>}
      <RentersTold rows={knowledge} places={places} canEdit={can.edit} />
      <Places places={places} canEdit={can.edit} />
      <UnitTypes types={types} canEdit={can.types} />
      {open && <UnitDrawer offers={offersOn(offers, open, today)} unit={open} today={today} canEdit={can.edit} parkingTypes={parkingTypes} onClose={() => setOpen(null)} brokers={brokers}
        onOffer={() => { setAdding({ property_id: open.property_id, unit_id: open.id }); setOpen(null); }} />}
      {adding && <OfferDrawer units={units} foundation={foundation} start={adding} onClose={() => setAdding(null)} />}
      {changing && <OfferDrawer units={units} foundation={foundation} special={changing} onClose={() => setChanging(null)} />}
    </Page>
  );
}

type YesNo = '' | 'yes' | 'no';
type F = { floor: string; elevator: YesNo; step_free: boolean; offer: boolean; note: string; parking: YesNo; parking_type: string; held_reason: string };
const yn = (v: boolean | null): YesNo => (v === null ? '' : v ? 'yes' : 'no');
const fromYn = (v: YesNo) => (v === '' ? null : v === 'yes');

function UnitDrawer({ unit: u, today, canEdit, parkingTypes, onClose, offers, onOffer, brokers }: {
  brokers: BrokerChoice[];
  /** The move-in offers on this unit today, first month first. */
  offers: OfferView[]; onOffer: () => void;
  unit: UnitView; today: string; canEdit: boolean; parkingTypes: string[]; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const [f, setF] = useState<F>({ floor: u.floor === null ? '' : String(u.floor), elevator: yn(u.elevator),
    step_free: !!u.step_free, offer: u.offer, note: u.note ?? '', parking: yn(u.parking_included), parking_type: u.parking_type ?? '',
    held_reason: u.held_reason ?? '' });
  // A kind taken off the list on setup still shows on a unit that has it.
  const kinds = u.parking_type && !parkingTypes.includes(u.parking_type) ? [...parkingTypes, u.parking_type] : parkingTypes;
  /* Three tabs, not one long list (owner, Dec 30 2026: "the whole details is one big list of items and makes me dizzy"):
     what Rent Manager says, how it is listed, and the team's own notes. Saving the notes keeps the drawer open. */
  const [tab, setTab] = useState<'unit' | 'leasing' | 'notes'>('unit');
  const save = () => run(() => saveUnitFacts(u.id, { floor: f.floor === '' ? null : Number(f.floor), elevator: fromYn(f.elevator),
    step_free: f.step_free, note: f.note, parking_included: fromYn(f.parking), parking_type: f.parking === 'yes' ? f.parking_type || null : null,
    held_reason: u.offer ? undefined : f.held_reason }));
  const listing = { unitId: u.id, offer: u.offer, share: u.broker_share, brokerIds: u.broker_ids, specials: u.broker_specials, specialsIds: u.specials_ids ?? [], status: u.status, heldFor: u.held_for, moveIn: u.reserved_move_in };
  return (
    <Drawer wide title={u.name} context={[u.property_name, u.building_name].filter(Boolean).join(SEP)} onClose={onClose}
      footer={canEdit && tab === 'notes' ? <><Button onClick={onClose}>Close</Button><Button variant="primary" busy={busy} onClick={save}>Save the notes</Button></>
        : <Button onClick={onClose}>Close</Button>}
      note="Rent Manager’s details change only in Rent Manager.">
      <div className="n-row tight">
        <Badge tone={TONE[u.status]}>{statusLabel(u.status)}</Badge>
        {u.offer ? <Badge tone="ok">Offered</Badge> : <Badge>Held back</Badge>}
        {u.offer && u.broker_share !== 'none' && <Badge tone="info">Shared with brokers</Badge>}
        {when(u, today) && <span className="n-sub">{when(u, today)}</span>}
      </div>
      <ReservedNotice listing={listing} />
      <Tabs idPrefix="u-tab" label="The unit’s details" value={tab} onChange={setTab} items={[
        { key: 'unit', label: 'The unit' },
        { key: 'leasing', label: u.status === 'reserved' ? 'Leasing: reserved' : u.offer ? 'Leasing: offered' : 'Leasing: held back' },
        { key: 'notes', label: 'Floor, parking and notes' },
      ]} />
      {tab === 'unit' && <div id="u-tab-panel-unit" role="tabpanel">
        <dl className="n-dl">
          <div><dt>Address</dt><dd>{u.street ?? 'No address in Rent Manager'}</dd></div>
          <div><dt>Type</dt><dd>{unitShape(u) || 'Size not in Rent Manager'}{u.heat_included !== null && <>{SEP}{u.heat_included ? 'Heat included' : 'Heat not included'}</>}</dd></div>
          {u.unit_type && <><div><dt>Rent Manager’s type</dt><dd>{u.unit_type}</dd></div></>}
          {u.rm_status && <><div><dt>Unit status in Rent Manager</dt><dd>{rmStatus(u)}{u.rm_status_note && <div className="n-sub">{u.rm_status_note}</div>}</dd></div></>}
          {u.unit_type_note && <><div><dt>Rent Manager’s note</dt><dd>{u.unit_type_note}</dd></div></>}
          <div><dt>Asking rent</dt><dd>{u.rent_cents === null ? 'Not set in Rent Manager' : fmtMoney(u.rent_cents / 100)}</dd></div>
          <div><dt>Move-in offers</dt><dd>{offers.length ? offers.map((o) => <div key={o.id}>{offerWords(o, fmtDate)}{o.unit_id ? '' : `, on every unit at ${u.property_name}`}
            {o.kind === 'no_proration' && <div className="n-sub">{noProrationTerms(o, fmtDate)}</div>}{o.note && <div className="n-sub">{o.note}</div>}</div>)
            : 'None'}{canEdit && <div><Button size="sm" onClick={onOffer}>{offers.length ? 'Give this unit its own offer' : 'Give this unit a move-in offer'}</Button></div>}</dd></div>
          {u.placed_by === 'property' && <><div><dt>Building</dt><dd>No building’s street matched this unit’s address, so it is listed under the property.</dd></div></>}
        </dl>
      </div>}
      {tab === 'leasing' && <div id="u-tab-panel-leasing" role="tabpanel">
        <ListingSection id="u-listing" bare canList={canEdit} brokers={brokers} where={{ from: 'units', unitId: u.id }} listing={listing} />
      </div>}
      {tab === 'notes' && <div id="u-tab-panel-notes" role="tabpanel" className="n-stack">
        {canEdit ? <>
          <div className="n-form-grid">
            <Field label="Floor" htmlFor="u-floor" optional>
              <select id="u-floor" className="n-select" value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })}>
                <option value="">Not noted</option>
                {FLOORS.map((x) => <option key={x} value={String(x)}>{floorLabel(x)}</option>)}
                {f.floor !== '' && !FLOORS.includes(Number(f.floor)) && <option value={f.floor}>{floorLabel(Number(f.floor))}</option>}
              </select>
            </Field>
            <Field label="Elevator" htmlFor="u-elev" optional>
              <select id="u-elev" className="n-select" value={f.elevator} onChange={(e) => setF({ ...f, elevator: e.target.value as F['elevator'] })}>
                <option value="">Not noted</option><option value="yes">Elevator to this unit</option><option value="no">Stairs only</option>
              </select>
            </Field>
            <Field label="Step-free from the street to the door" htmlFor="u-step">
              <Switch id="u-step" on={f.step_free} onChange={(on) => setF({ ...f, step_free: on })} label="Step-free from the street to the door" />
            </Field>
          </div>
          <div className="n-form-grid">
            <Field label="Parking" htmlFor="u-park" optional>
              <select id="u-park" className="n-select" value={f.parking} onChange={(e) => setF({ ...f, parking: e.target.value as YesNo })}>
                <option value="">Not noted</option><option value="yes">Included with the unit</option><option value="no">Not included</option>
              </select>
            </Field>
            {f.parking === 'yes' && <Field label="Kind of parking" htmlFor="u-park-kind" optional hint="The list is kept on Leasing setup.">
              <select id="u-park-kind" className="n-select" value={f.parking_type} onChange={(e) => setF({ ...f, parking_type: e.target.value })}>
                <option value="">Not said</option>
                {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </Field>}
          </div>
          {!u.offer && <Field label="Why it is held back" htmlFor="u-held" optional hint="Kept for a transfer, an owner’s family, a renovation…">
            <input id="u-held" className="n-input" maxLength={200} value={f.held_reason} onChange={(e) => setF({ ...f, held_reason: e.target.value })} />
          </Field>}
          <Field label="Note for the team" htmlFor="u-note" optional hint="What renters ask about: laundry, a view, a recent renovation.">
            <textarea id="u-note" className="n-input" rows={3} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </> : <dl className="n-dl">
          <div><dt>Floor and access</dt><dd>{access(u) || 'Not noted yet'}</dd></div>
          {!u.offer && <div><dt>Held back</dt><dd>{u.held_reason || 'No reason noted'}</dd></div>}
          <div><dt>Note</dt><dd>{u.note || 'None'}</dd></div>
        </dl>}
      </div>}
    </Drawer>
  );
}
