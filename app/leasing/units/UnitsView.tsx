'use client';

import { useMemo, useState } from 'react';
import type { UnitRead, UnitView } from '@/lib/leasing-data';
import { SEP, daysEmpty, isAvailable, statusLabel, unitShape, type UnitStatus } from '@/lib/leasing-units-core';
import { readUnitsNow, saveUnitFacts } from '@/lib/leasing-unit-actions';
import { useAct } from '@/components/leasing/useAct';
import {
  Alert, Badge, Button, Card, DataTable, Drawer, Field, Figures, Page, PageHead, Pills, Toolbar, fmtDate, fmtDateTime, fmtMoney, plural,
  useSticky, type Column, type Tone,
} from '@/components/ui';

type Show = 'available' | 'reserved' | 'occupied' | 'off' | 'all';
const TONE: Record<UnitStatus, Tone> = { vacant: 'warn', notice: 'info', reserved: 'teal', occupied: 'neutral', off: 'slate' };

/** What a unit is like beyond Rent Manager: "2nd floor · elevator · step-free", in words. */
function access(u: UnitView): string {
  const bits: string[] = [];
  if (u.floor !== null) bits.push(u.floor === 0 ? 'Ground floor' : u.floor < 0 ? 'Lower level' : `Floor ${u.floor}`);
  if (u.elevator !== null) bits.push(u.elevator ? 'Elevator' : 'No elevator');
  if (u.step_free) bits.push('Step-free');
  return bits.join(SEP);
}

/** When a unit can be offered: now (vacant) or from its move-out (on notice). */
function when(u: UnitView, today: string): string {
  if (u.status === 'vacant') {
    const d = daysEmpty(u.last_move_out, today);
    return d === null ? 'Now' : d === 0 ? `Now${SEP}empty since today` : `Now${SEP}empty ${plural(d, 'day')}`;
  }
  if (u.status === 'notice') return u.move_out_date ? `Moves out ${fmtDate(u.move_out_date)}` : `Notice given ${fmtDate(u.notice_date)}, no move-out date`;
  if (u.status === 'reserved') return u.status_since ? `Held since ${fmtDate(u.status_since)}` : 'Held';
  return '';
}

/*
 * Units, on the list template: every unit Rent Manager lists at the person's properties, the vacant and
 * on-notice ones first. A row opens the unit, where someone with Edit keeps the facts Rent Manager
 * doesn't hold: floor, elevator, step-free access, a note, and whether to offer it or hold it back.
 */
export default function UnitsView({ units, lastRead, today, rm, can }: {
  units: UnitView[]; lastRead: UnitRead | null; today: string; rm: boolean; can: { edit: boolean; read: boolean };
}) {
  const { run, busy } = useAct();
  const [show, setShow] = useSticky<Show>('leasing.units.show', 'available');
  const [property, setProperty] = useSticky('leasing.units.property', '');
  const [beds, setBeds] = useSticky('leasing.units.beds', '');
  const [q, setQ] = useSticky('leasing.units.q', '');
  const [open, setOpen] = useState<UnitView | null>(null);

  const properties = useMemo(() => [...new Map(units.map((u) => [u.property_id, u.property_name])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])), [units]);
  const bedChoices = useMemo(() => [...new Set(units.map((u) => u.bedrooms).filter((b): b is number => b !== null))].sort((a, b) => a - b), [units]);
  const inScope = units.filter((u) => (!property || u.property_id === property) && (beds === '' || String(u.bedrooms) === beds));
  const words = q.trim().toLowerCase();
  const rows = inScope
    .filter((u) => (show === 'all' ? true : show === 'available' ? isAvailable(u.status) : u.status === show))
    .filter((u) => !words || [u.name, u.street, u.property_name, u.building_name, u.unit_type, u.note].some((x) => x?.toLowerCase().includes(words)));
  const n = (s: UnitStatus) => inScope.filter((u) => u.status === s).length;
  const vacant = inScope.filter((u) => u.status === 'vacant');
  const empties = vacant.map((u) => daysEmpty(u.last_move_out, today)).filter((d): d is number => d !== null).sort((a, b) => a - b);
  const median = empties.length ? empties[Math.floor(empties.length / 2)] : null;
  const held = inScope.filter((u) => isAvailable(u.status) && !u.offer).length;

  const cols: Column<UnitView>[] = [
    { key: 'name', label: 'Unit', render: (u) => <>
      <div className="n-strong">{u.name}</div><div className="n-sub">{u.street ?? 'No address in Rent Manager'}</div></> },
    { key: 'property_name', label: 'Property', render: (u) => <>
      <div>{u.property_name}</div>{u.building_name && <div className="n-sub">{u.building_name}</div>}</> },
    { key: 'bedrooms', label: 'Type', sortValue: (u) => (u.bedrooms ?? -1) * 10 + (u.bathrooms ?? 0), render: (u) => <>
      <div>{unitShape({ ...u, sqft: null }) || 'Not in Rent Manager'}</div>
      {(u.sqft || u.unit_type) && <div className="n-sub">{[u.sqft && `${u.sqft.toLocaleString('en-US')} sq ft`, u.unit_type].filter(Boolean).join(SEP)}</div>}</> },
    { key: 'rent_cents', label: 'Asking rent', kind: 'money', sortValue: (u) => u.rent_cents ?? -1,
      render: (u) => (u.rent_cents === null ? <span className="n-sub">Not set</span> : fmtMoney(u.rent_cents / 100)) },
    { key: 'status', label: 'Status', sortValue: (u) => ['vacant', 'notice', 'reserved', 'occupied', 'off'].indexOf(u.status), render: (u) => <>
      <Badge tone={TONE[u.status]}>{statusLabel(u.status)}</Badge>{!u.offer && isAvailable(u.status) && <> <Badge tone="outline">Held back</Badge></>}
      {when(u, today) && <div className="n-sub">{when(u, today)}</div>}</> },
    { key: 'floor', label: 'Floor and access', sortValue: (u) => u.floor ?? 99, render: (u) => access(u) || <span className="n-sub">Not noted yet</span> },
  ];

  return (
    <Page template="list">
      <PageHead title={plural(rows.length, 'unit')}
        lede={`From Rent Manager${lastRead?.finished_at ? `, read ${fmtDateTime(lastRead.finished_at)}` : ''}. Vacant and on-notice units can be offered; floor, elevator and step-free access are the team’s notes.`}
        short="Units from Rent Manager."
        actions={can.read ? <Button variant="primary" busy={busy} onClick={() => run(() => readUnitsNow())}>Read units now</Button> : null} />
      {!rm && <Alert tone="warn" title="Rent Manager isn’t connected">The units are read from Rent Manager; until its settings are in Vercel, this list doesn’t change.</Alert>}
      {lastRead?.status === 'failed' && <Alert tone="stop" title="The last read of Rent Manager failed">{lastRead.error ?? 'Try “Read units now”.'}</Alert>}
      <Figures items={[
        { label: 'Vacant', value: String(n('vacant')), sub: median === null ? 'Ready to offer' : `Empty a median of ${plural(median, 'day')}`,
          onClick: () => setShow('available'), pressed: show === 'available' },
        { label: 'On notice', value: String(n('notice')), sub: 'Can be shown before they leave' },
        { label: 'Held for an applicant', value: String(n('reserved')), onClick: () => setShow('reserved'), pressed: show === 'reserved' },
        { label: 'Held back by the team', value: String(held), sub: 'Vacant or on notice, not offered' },
      ]} />
      <Card>
        <Toolbar>
          <input className="n-input n-search" type="search" aria-label="Find a unit" placeholder="Unit, street, property or note"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="n-select" aria-label="Property" value={property} onChange={(e) => setProperty(e.target.value)}>
            <option value="">Every property</option>
            {properties.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select className="n-select" aria-label="Bedrooms" value={beds} onChange={(e) => setBeds(e.target.value)}>
            <option value="">Any bedrooms</option>
            {bedChoices.map((b) => <option key={b} value={String(b)}>{b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`}</option>)}
          </select>
          <Pills<Show> label="Status" value={show} onChange={setShow} items={[
            { key: 'available', label: 'Vacant or on notice', count: n('vacant') + n('notice') },
            { key: 'reserved', label: 'Held for an applicant', count: n('reserved') },
            { key: 'occupied', label: 'Occupied', count: n('occupied') },
            { key: 'off', label: 'Off the market', count: n('off') },
            { key: 'all', label: 'All', count: inScope.length },
          ]} />
        </Toolbar>
        <DataTable columns={cols} rows={rows} rowKey={(u) => u.id} onRowClick={(u) => setOpen(u)}
          defaultSort={{ key: 'status', dir: 'asc' }} stickyKey="leasing.units" pageSize={50}
          attention={(u) => u.status === 'vacant' && u.offer}
          empty={units.length ? 'No unit matches. Clear the search or choose another status, property or size.'
            : 'No units yet. They arrive with the next read of Rent Manager.'} />
      </Card>
      {open && <UnitDrawer unit={open} today={today} canEdit={can.edit} onClose={() => setOpen(null)} />}
    </Page>
  );
}

type F = { floor: string; elevator: '' | 'yes' | 'no'; step_free: boolean; offer: boolean; note: string };

function UnitDrawer({ unit: u, today, canEdit, onClose }: { unit: UnitView; today: string; canEdit: boolean; onClose: () => void }) {
  const { run, busy } = useAct();
  const [f, setF] = useState<F>({ floor: u.floor === null ? '' : String(u.floor), elevator: u.elevator === null ? '' : u.elevator ? 'yes' : 'no',
    step_free: !!u.step_free, offer: u.offer, note: u.note ?? '' });
  const [error, setError] = useState<string | null>(null);
  const save = () => run(() => saveUnitFacts(u.id, { floor: f.floor === '' ? null : Number(f.floor), elevator: f.elevator === '' ? null : f.elevator === 'yes',
    step_free: f.step_free, offer: f.offer, note: f.note }), { quiet: true }).then((r) => { if (r?.ok) onClose(); else if (r) setError((r as any).error); });
  return (
    <Drawer title={u.name} context={[u.property_name, u.building_name].filter(Boolean).join(SEP)} onClose={onClose}
      footer={canEdit ? <><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save the unit</Button></>
        : <Button onClick={onClose}>Close</Button>}
      note="Rent Manager’s details change only in Rent Manager.">
      <div className="n-stack loose">
        {error && <Alert tone="stop" title={error} />}
        <dl className="n-dl">
          <div><dt>Status</dt><dd><Badge tone={TONE[u.status]}>{statusLabel(u.status)}</Badge>{when(u, today) && <> {when(u, today)}</>}</dd></div>
          <div><dt>Address</dt><dd>{u.street ?? 'No address in Rent Manager'}</dd></div>
          <div><dt>Type</dt><dd>{[unitShape(u), u.unit_type].filter(Boolean).join(SEP) || 'Not in Rent Manager'}</dd></div>
          {u.unit_type_note && <><div><dt>Rent Manager’s note</dt><dd>{u.unit_type_note}</dd></div></>}
          <div><dt>Asking rent</dt><dd>{u.rent_cents === null ? 'Not set in Rent Manager' : fmtMoney(u.rent_cents / 100)}</dd></div>
          {u.placed_by === 'property' && <><div><dt>Building</dt><dd>No building’s street matched this unit’s address, so it is listed under the property.</dd></div></>}
        </dl>
        {canEdit ? <>
          <div className="n-form-grid">
            <Field label="Floor" htmlFor="u-floor" optional hint="0 is the ground floor.">
              <input id="u-floor" className="n-input" type="number" inputMode="numeric" min={-2} max={60} value={f.floor}
                onChange={(e) => setF({ ...f, floor: e.target.value })} />
            </Field>
            <Field label="Elevator" htmlFor="u-elev" optional>
              <select id="u-elev" className="n-select" value={f.elevator} onChange={(e) => setF({ ...f, elevator: e.target.value as F['elevator'] })}>
                <option value="">Not noted</option><option value="yes">Elevator to this unit</option><option value="no">Stairs only</option>
              </select>
            </Field>
          </div>
          <label className="n-check"><input type="checkbox" checked={f.step_free} onChange={(e) => setF({ ...f, step_free: e.target.checked })} /> Step-free from the street to the door</label>
          <label className="n-check"><input type="checkbox" checked={f.offer} onChange={(e) => setF({ ...f, offer: e.target.checked })} /> Offer this unit to renters</label>
          <Field label="Note for the team" htmlFor="u-note" optional hint="What renters ask about: parking, laundry, a view, a recent renovation.">
            <textarea id="u-note" className="n-input" rows={3} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </> : <dl className="n-dl">
          <div><dt>Floor and access</dt><dd>{access(u) || 'Not noted yet'}</dd></div>
          <div><dt>Offered</dt><dd>{u.offer ? 'Yes' : 'Held back by the team'}</dd></div>
          {u.note && <><div><dt>Note</dt><dd>{u.note}</dd></div></>}
        </dl>}
      </div>
    </Drawer>
  );
}
