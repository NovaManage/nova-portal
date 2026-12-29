'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CaseRow, PropertyPick, UnitPick } from '@/lib/compliance-violations-data';
import { suggestUnit } from '@/lib/compliance-violations-actions';
import { matchUnit, SEP, type UnitFlag } from '@/lib/compliance-violations-core';
import { Button, Dialog, Field, Seg } from '@/components/ui';

/** The case's Rent Manager unit, chosen or accepted: shared by the case and the register of cases. */

export const unitKey = (u: { rm_location_id: number | null; rm_unit_id: number | null }) => (u.rm_unit_id != null ? `${u.rm_location_id}-${u.rm_unit_id}` : '');
export const unitLine = (u: UnitPick) => `${u.name}${u.street ? `${SEP}${u.street}` : ''}`;
/** The units of a property and of every part under it (the property foundation's rule). */
export const unitsAt = (units: UnitPick[], properties: PropertyPick[], propertyId: string) => {
  const within = new Set(properties.find((p) => p.id === propertyId)?.within ?? [propertyId]);
  return units.filter((u) => u.property_id && within.has(u.property_id));
};
/** What a chosen unit saves: its id and its location together, since a unit's id means nothing in another location. */
const unitFields = (u: UnitPick) => ({ rm_location_id: u.rm_location_id, rm_unit_id: u.rm_unit_id, unit_name: u.name.trim(), ...(u.property_id ? { property_id: u.property_id } : {}) });

/**
 * Choose the case's Rent Manager unit, with the one at the case's address offered when only one fits. A
 * flagged unit can also be accepted as it is, with a reason (owner, Dec 29 2026).
 */
export function UnitDialog({ r, flag, properties, units, busy, onClose, onSave, onAccept }: { r: CaseRow; flag: UnitFlag | null; properties: PropertyPick[];
  units: UnitPick[]; busy: boolean; onClose: () => void; onSave: (f: Record<string, any>) => void; onAccept: (why: string) => void }) {
  const here = useMemo(() => unitsAt(units, properties, r.property_id), [units, properties, r.property_id]);
  const found = useMemo(() => matchUnit(r.address, r.unit_name, units).unit as UnitPick | null, [units, r.address, r.unit_name]);
  const [mode, setMode] = useState<'fix' | 'accept'>('fix');
  const [why, setWhy] = useState('');
  const [key, setKey] = useState(found ? unitKey(found) : '');
  const [ai, setAi] = useState<{ looking: boolean; key: string | null; why: string }>({ looking: !found, key: null, why: '' });
  // The address alone does not say: AI looks through Rent Manager's list. The person still saves it.
  useEffect(() => {
    if (found) return;
    let live = true;
    suggestUnit(r.id).then((s) => {
      if (!live) return;
      setAi('error' in s ? { looking: false, key: null, why: '' } : { looking: false, key: s.key, why: s.why });
      if (!('error' in s) && s.key) setKey((k) => k || s.key!);
    }).catch(() => live && setAi({ looking: false, key: null, why: '' }));
    return () => { live = false; };
  }, [found, r.id]);
  const unit = units.find((u) => unitKey(u) === key) ?? null;
  const same = !!unit && key === unitKey(r);
  // A likely unit at another property is offered too: the case may be filed under the wrong one.
  const elsewhere = units.filter((u) => (unitKey(u) === ai.key || (found && unitKey(u) === unitKey(found))) && !here.includes(u));
  const hint = same ? 'The case is already on this unit. If it is right, accept it as it is.'
    : found && key === unitKey(found) ? 'Found by the case’s address. Check that it is the right one.'
    : ai.looking ? 'AI is looking for it in Rent Manager…'
    : ai.key && key === ai.key ? `Suggested by AI. ${ai.why} Check that it is the right one.`
    : `${!ai.key && ai.why ? `AI found no single unit: ${ai.why} ` : ''}For a whole building, choose the unit the work is in, or make the order in AppWork and link it.`;
  const accept = !!flag && mode === 'accept';
  return <Dialog title={r.rm_unit_id ? 'Check the unit' : 'Choose the unit'} onClose={onClose}
    footer={<div className="n-row">
      {accept ? <Button variant="primary" busy={busy} disabled={!why.trim()} onClick={() => onAccept(why.trim())}>Accept the unit</Button>
        : <Button variant="primary" busy={busy} disabled={!unit || same} onClick={() => unit && onSave(unitFields(unit))}>Save the unit</Button>}
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
    </div>}>
    <div className="n-stack">
      <p>{flag ? flag.line : <>The case is at {r.address || r.property}{r.unit_name ? <>, and names the unit “{r.unit_name}”</> : null}.</>}</p>
      {flag && <Seg label="Fix or accept the unit" value={mode} onChange={setMode} items={[{ key: 'fix', label: 'Fix the unit' }, { key: 'accept', label: 'Accept as it is' }]} />}
      {accept ? <Field label="Why it is right" htmlFor="cu-why" hint={r.rm_unit_id ? 'Kept on the case’s timeline. The case is no longer flagged unless its unit or address changes.'
          : 'Kept on the case’s timeline. The case stays without a unit, so its work order is made in AppWork and linked here.'}>
          <input id="cu-why" className="n-input" maxLength={300} value={why} onChange={(e) => setWhy(e.target.value)} />
        </Field>
        : here.length + elsewhere.length === 0 && !ai.looking ? <p className="n-sub">Rent Manager has no units at {r.property}. Check the property in the case’s details, or make the order in AppWork and link it.</p>
        : <Field label="Unit in Rent Manager" htmlFor="cu-unit" hint={hint}>
          <select id="cu-unit" className="n-select" value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">Not chosen</option>
            {elsewhere.length > 0 && <optgroup label="At another property (the case moves there)">{elsewhere.map((u) => <option key={unitKey(u)} value={unitKey(u)}>{unitLine(u)}</option>)}</optgroup>}
            {here.map((u) => <option key={unitKey(u)} value={unitKey(u)}>{unitLine(u)}</option>)}
          </select>
        </Field>}
    </div>
  </Dialog>;
}
