'use client';

import { useMemo, useState } from 'react';
import { Alert, Button, Dialog, Field, fmtDate, fmtMoney } from '@/components/ui';
import { reserveUnitForLead } from '@/lib/leasing-unit-actions';
import { splitName } from '@/lib/leasing-reserve-core';
import { useRun } from '@/lib/useRun';
import type { LeadRm, UnitChoice } from '@/lib/leasing-data';

/**
 * Reserve a unit for a lead in Rent Manager (owner, Dec 29 2026: "any RM requirements to be able to post the
 * reservation ... built out in the portal as a required form"). Rent Manager needs the unit, the move-in day and a
 * prospect in the unit's own location: the lead's, when the outcomes read found one there, else a new one made with the
 * name given here (first and last, as Rent Manager keeps them) and the lead's email and phone.
 */
export default function ReserveDialog({ leadId, leadName, rm, units, today, onClose }: {
  leadId: string; leadName: string | null; rm: LeadRm | null; units: UnitChoice[]; today: string; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const homes = useMemo(() => units.filter((u) => u.status === 'vacant' && !/^Not an apartment$/.test(u.shape))
    .sort((a, b) => a.property_name.localeCompare(b.property_name) || a.name.localeCompare(b.name, undefined, { numeric: true })), [units]);
  const [unitId, setUnitId] = useState('');
  const [moveIn, setMoveIn] = useState('');
  const start = splitName(leadName);
  const [first, setFirst] = useState(start.first);
  const [last, setLast] = useState(start.last);
  const unit = homes.find((u) => u.id === unitId) ?? null;
  // The lead's prospect holds it only when it is in the unit's location: each location is its own database.
  const own = !!unit && !!rm && rm.rm_location_id === unit.rm_location_id;
  const needsName = !!unit && !own;
  const missing = !unitId ? 'Choose the unit.' : !moveIn ? 'Give the move-in date.' : needsName && !last.trim() ? 'Give the last name for Rent Manager.' : null;
  const save = () => run(() => reserveUnitForLead({ leadId, unitId, moveIn, first, last })).then((r) => { if (r.ok) onClose(); });

  return (
    <Dialog title="Reserve a unit in Rent Manager" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!!missing} onClick={() => void save()}>Reserve in Rent Manager</Button></>}>
      <div className="n-stack tight">
        <Field label="Unit" htmlFor="res-unit" hint="Vacant units the team offers. A reserved unit leaves the offered list and goes to Units › Reserved.">
          <select id="res-unit" className="n-select" value={unitId} onChange={(e) => setUnitId(e.target.value)} required>
            <option value="">Choose a unit</option>
            {homes.map((u) => <option key={u.id} value={u.id}>{u.property_name}, {u.name}{u.shape ? ` (${u.shape})` : ''}{u.rent_cents != null ? `, ${fmtMoney(u.rent_cents / 100)}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Move-in date" htmlFor="res-day" hint="The day on the reservation in Rent Manager. The make-ready board shows it as the day the unit must be ready.">
          <input id="res-day" type="date" className="n-input" min={today} value={moveIn} onChange={(e) => setMoveIn(e.target.value)} required />
        </Field>
        {unit && own && <p className="n-sub n-m0">It is reserved on this lead’s prospect in Rent Manager (prospect {rm!.rm_prospect_id}), which moves to {unit.property_name} if it was at another property.</p>}
        {needsName && <>
          <Alert tone="info" title="A new prospect in Rent Manager">
            {rm ? 'This lead’s prospect is in another Rent Manager location, ' : 'This lead has no prospect in Rent Manager yet, '}so a new one is made at {unit!.property_name} to hold the unit, with the lead’s email and phone.
          </Alert>
          <div className="n-form-grid">
            <Field label="First name" htmlFor="res-first" optional><input id="res-first" className="n-input" maxLength={60} value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
            <Field label="Last name" htmlFor="res-last"><input id="res-last" className="n-input" maxLength={60} value={last} onChange={(e) => setLast(e.target.value)} required /></Field>
          </div>
        </>}
        {unit && moveIn && <p className="n-sub n-m0">{unit.name} at {unit.property_name} will be held from now, moving in {fmtDate(moveIn)}.</p>}
      </div>
    </Dialog>
  );
}
