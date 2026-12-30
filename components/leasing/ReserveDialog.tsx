'use client';

import { useMemo, useState } from 'react';
import { Alert, Button, DL, Dialog, Field, Seg, TextButton, fmtDate, fmtMoney } from '@/components/ui';
import { reserveUnitForLead } from '@/lib/leasing-unit-actions';
import { splitName } from '@/lib/leasing-reserve-core';
import { fmtPhone } from '@/lib/leasing-core';
import { useRun } from '@/lib/useRun';
import type { LeadRm, UnitChoice } from '@/lib/leasing-data';

/**
 * Reserve a unit for a lead in Rent Manager (owner, Dec 29 and 30 2026). Rent Manager needs the unit, the move-in day and
 * a prospect in the unit's own location:
 *   - a lead with a prospect (the usual case: the background check after the application puts the applicant in Rent
 *     Manager) reserves only in that prospect's location. To reserve elsewhere the prospect is moved first: everything
 *     on it goes to a new prospect in the other location, and the old one is marked lost, Rented Elsewhere, with a
 *     comment naming where they went;
 *   - a lead with none gets a new prospect, filled from the lead (name, email, phone); only what Rent Manager needs and
 *     the lead lacks (the last name) is asked for.
 */
export default function ReserveDialog({ leadId, leadName, leadEmail, leadPhone, rm, units, locations, today, onClose }: {
  leadId: string; leadName: string | null; leadEmail?: string | null; leadPhone?: string | null; rm: LeadRm | null; units: UnitChoice[];
  /** Rent Manager's locations by id, to name them. */
  locations: Record<number, string>;
  today: string; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const homes = useMemo(() => units.filter((u) => u.status === 'vacant' && !/^Not an apartment$/.test(u.shape))
    .sort((a, b) => a.property_name.localeCompare(b.property_name) || a.name.localeCompare(b.name, undefined, { numeric: true })), [units]);
  const locName = (id: number) => locations[id] ?? `Location ${id}`;
  const [where, setWhere] = useState<'here' | 'move'>('here');
  const others = useMemo(() => [...new Set(homes.map((u) => u.rm_location_id))].filter((l) => !rm || l !== rm.rm_location_id)
    .sort((a, b) => locName(a).localeCompare(locName(b))), [homes, rm]); // eslint-disable-line react-hooks/exhaustive-deps
  const [toLoc, setToLoc] = useState<number | ''>('');
  const moving = !!rm && where === 'move';
  const shown = !rm ? homes : moving ? (toLoc === '' ? [] : homes.filter((u) => u.rm_location_id === toLoc)) : homes.filter((u) => u.rm_location_id === rm.rm_location_id);
  const [unitId, setUnitId] = useState('');
  const [moveIn, setMoveIn] = useState('');
  const start = splitName(leadName);
  const [first, setFirst] = useState(start.first);
  const [last, setLast] = useState(start.last);
  const [naming, setNaming] = useState(!start.last);
  const unit = shown.find((u) => u.id === unitId) ?? null;
  const missing = moving && toLoc === '' ? 'Choose the location to move the prospect to.' : !unit ? 'Choose the unit.' : !moveIn ? 'Give the move-in date.'
    : !rm && !last.trim() ? 'Give the last name for Rent Manager.' : null;
  const save = () => run(() => reserveUnitForLead({ leadId, unitId, moveIn, first, last, transfer: moving }))
    .then((r) => { if (r.ok) onClose(); });
  const pick = (k: 'here' | 'move') => { setWhere(k); setUnitId(''); setToLoc(''); };

  return (
    <Dialog title="Reserve a unit in Rent Manager" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!!missing} onClick={() => void save()}>{moving ? 'Move and reserve in Rent Manager' : 'Reserve in Rent Manager'}</Button></>}>
      <div className="n-stack tight">
        {rm && <>
          <Field label="Where" htmlFor="res-where" hint={`The prospect is in ${locName(rm.rm_location_id)}. A unit is reserved in the prospect’s own location.`}>
            <Seg label="Where to reserve" value={where} onChange={pick} items={[
              { key: 'here', label: `In ${locName(rm.rm_location_id)}` },
              ...(others.length ? [{ key: 'move' as const, label: 'Move to another location' }] : []),
            ]} />
          </Field>
          {moving && <>
            <Field label="Move the prospect to" htmlFor="res-loc">
              <select id="res-loc" className="n-select" value={toLoc} onChange={(e) => { setToLoc(e.target.value ? Number(e.target.value) : ''); setUnitId(''); }} required>
                <option value="">Choose a location</option>
                {others.map((l) => <option key={l} value={l}>{locName(l)}</option>)}
              </select>
            </Field>
            <Alert tone="warn" title="The prospect moves to another location">
              Everything on the prospect in {locName(rm.rm_location_id)} (each person on it, their phones and details, the notes and the files) is copied to a
              new prospect in {toLoc === '' ? 'the location you choose' : locName(toLoc)}, holding the unit. The prospect in {locName(rm.rm_location_id)} is then
              marked lost, “Rented Elsewhere”, with a comment saying where they went. The SSN isn’t copied: Rent Manager sends it masked, so add it there.
            </Alert>
          </>}
        </>}
        <Field label="Unit" htmlFor="res-unit" hint="Vacant units the team offers. A reserved unit leaves the offered list and goes to Units › Reserved.">
          <select id="res-unit" className="n-select" value={unitId} onChange={(e) => setUnitId(e.target.value)} required disabled={moving && toLoc === ''}>
            <option value="">{shown.length ? 'Choose a unit' : moving && toLoc === '' ? 'Choose the location first' : 'No vacant unit here'}</option>
            {shown.map((u) => <option key={u.id} value={u.id}>{u.property_name}, {u.name}{u.shape ? ` (${u.shape})` : ''}{u.rent_cents != null ? `, ${fmtMoney(u.rent_cents / 100)}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Move-in date" htmlFor="res-day" hint="The day on the reservation in Rent Manager. The make-ready board shows it as the day the unit must be ready.">
          <input id="res-day" type="date" className="n-input" min={today} value={moveIn} onChange={(e) => setMoveIn(e.target.value)} required />
        </Field>
        {!rm && <>
          <Alert tone="info" title="A new prospect in Rent Manager">
            This lead isn’t in Rent Manager yet, so a prospect is made to hold the unit, from what the portal has on the lead.
          </Alert>
          {naming ? <div className="n-form-grid">
            <Field label="First name" htmlFor="res-first" optional><input id="res-first" className="n-input" maxLength={60} value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
            <Field label="Last name" htmlFor="res-last" hint={start.last ? undefined : 'Rent Manager needs a last name, and the lead has none.'}>
              <input id="res-last" className="n-input" maxLength={60} value={last} onChange={(e) => setLast(e.target.value)} required />
            </Field>
          </div> : <DL items={[
            { label: 'Name', value: <>{`${first} ${last}`.trim()} <TextButton onClick={() => setNaming(true)}>Change</TextButton></> },
          ]} />}
          <DL items={[
            { label: 'Email', value: leadEmail || 'None on the lead' },
            { label: 'Phone', value: leadPhone ? fmtPhone(leadPhone) : 'None on the lead' },
          ]} />
        </>}
        {unit && moveIn && <p className="n-sub n-m0">{unit.name} at {unit.property_name} will be held from now, moving in {fmtDate(moveIn)}.</p>}
      </div>
    </Dialog>
  );
}
