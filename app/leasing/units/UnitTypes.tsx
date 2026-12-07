'use client';

import { useState } from 'react';
import type { UnitTypeView } from '@/lib/leasing-data';
import { SEP, UNIT_KINDS, kindLabel, typeLabel, type UnitKind } from '@/lib/leasing-units-core';
import { saveUnitType } from '@/lib/leasing-unit-actions';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Badge, Button, Card, CardHead, DataTable, Drawer, Field, plural, type Column } from '@/components/ui';

const BEDS = [0, 1, 2, 3, 4, 5, 6];
const BATHS = [1, 1.5, 2, 2.5, 3];

/** What the portal reads a type as now: the team's choice, else the reader's. */
const current = (t: UnitTypeView) => t.team ?? { ...t.read, unitsOwn: false };

/** Rent Manager's own Bedrooms and Bathrooms on the type, as the office typed them. */
function rmFields(t: UnitTypeView): string {
  if (t.rm_bedrooms === null && t.rm_bathrooms === null) return '';
  return `Rent Manager’s fields: ${t.rm_bedrooms ?? 0} bed, ${t.rm_bathrooms ?? 0} bath`;
}

/*
 * Unit types (owner, Dec 7 2026: "recheck every single unit type in RM to match it to a portal unit
 * type"): every type of every Rent Manager location the portal reads, what the portal reads it as and
 * from what, and, for someone who sees every property, a way to set it by hand.
 */
export default function UnitTypes({ types, canEdit }: { types: UnitTypeView[]; canEdit: boolean }) {
  const [open, setOpen] = useState<UnitTypeView | null>(null);
  const rows = types.filter((t) => t.units > 0 || canEdit);
  if (!rows.length) return null;
  const cols: Column<UnitTypeView>[] = [
    { key: 'name', label: 'Rent Manager’s type', render: (t) => <>
      <div className="n-strong">{t.name}</div>
      {(t.comment && t.comment !== t.name) && <div className="n-sub">{t.comment}</div>}</> },
    { key: 'read', label: 'In the portal', sortValue: (t) => typeLabel(current(t)), render: (t) => <>
      <div>{typeLabel(current(t))}</div>
      <div className="n-sub">{t.team ? 'Set by the team' : t.read.kind === 'residential' && t.read.bedrooms === null
        ? 'The type doesn’t say; each unit’s own fields' : 'From the type’s name and note'}</div></> },
    { key: 'units', label: 'Units', kind: 'num', render: (t) => (t.units ? t.units.toLocaleString('en-US') : <span className="n-sub">None</span>) },
    { key: 'where', label: 'Where', phoneHide: true, sortValue: (t) => t.where[0] ?? '~', render: (t) => (t.where.length
      ? <>{t.where.slice(0, 2).join(', ')}{t.where.length > 2 && <span className="n-sub"> and {t.where.length - 2} more</span>}</>
      : <span className="n-sub">No unit at the portal’s properties</span>) },
  ];
  const unsized = rows.filter((t) => !t.team && t.read.kind === 'residential' && t.read.bedrooms === null && t.units > 0).length;
  return (
    <Card clip aria-label="Unit types">
      <CardHead title="Unit types" sub={`Each type Rent Manager uses and the portal type it is read as.${canEdit ? ' Open one to set it by hand.' : ''}`} />
      {unsized > 0 && <Alert tone="info" title={`${plural(unsized, 'type')} doesn’t say a size`}>
        Their units are read from each unit’s own Bedrooms and Bathrooms in Rent Manager. Set the type here if all its units are the same.
      </Alert>}
      <DataTable rows={rows} rowKey={(t) => t.id} columns={cols} defaultSort={{ key: 'units', dir: 'desc' }} stickyKey="leasing.unit-types"
        pageSize={25} onRowClick={canEdit ? (t) => setOpen(t) : undefined} />
      {open && <TypeDrawer type={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function TypeDrawer({ type: t, onClose }: { type: UnitTypeView; onClose: () => void }) {
  const { run, busy } = useAct();
  const c = current(t);
  const [kind, setKind] = useState<UnitKind>(c.kind);
  const [beds, setBeds] = useState(c.unitsOwn || c.bedrooms === null ? 'own' : String(c.bedrooms));
  const [baths, setBaths] = useState(String(c.bathrooms ?? 1));
  const [den, setDen] = useState(c.den);
  const own = kind === 'residential' && beds === 'own';
  const done = (r: any) => { if (r?.ok) onClose(); };
  const save = () => run(() => saveUnitType(t.id, { kind, unitsOwn: own, bedrooms: own || kind !== 'residential' ? null : Number(beds),
    bathrooms: own ? null : Number(baths), den: !own && den })).then(done);
  return (
    <Drawer title={t.name} context={[t.comment, rmFields(t)].filter(Boolean).join(SEP)} onClose={onClose}
      footer={<>
        {t.team && <Button busy={busy} onClick={() => run(() => saveUnitType(t.id, null)).then(done)}>Go back to what the type says</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={save}>Save for {plural(t.units, 'unit')}</Button></>}
      note="Saving reads the units from Rent Manager again, so every unit of this type shows it at once. Rent Manager itself isn’t changed.">
      <div className="n-stack loose">
        <dl className="n-dl">
          <div><dt>The type says</dt><dd>{typeLabel({ ...t.read })}{t.team && <> <Badge tone="info">The team set it to {typeLabel(t.team)}</Badge></>}</dd></div>
          <div><dt>Used at</dt><dd>{t.where.length ? t.where.join(', ') : 'No unit at the portal’s properties'}</dd></div>
        </dl>
        <div className="n-form-grid">
          <Field label="Kind of unit" htmlFor="t-kind">
            <select id="t-kind" className="n-select" value={kind} onChange={(e) => setKind(e.target.value as UnitKind)}>
              {UNIT_KINDS.map((k) => <option key={k.key} value={k.key}>{kindLabel(k.key)}</option>)}
            </select>
          </Field>
          {kind === 'residential' && <Field label="Bedrooms" htmlFor="t-beds">
            <select id="t-beds" className="n-select" value={beds} onChange={(e) => setBeds(e.target.value)}>
              {BEDS.map((b) => <option key={b} value={String(b)}>{b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`}</option>)}
              <option value="own">Different sizes: each unit’s own</option>
            </select>
          </Field>}
          {!own && <Field label="Bathrooms" htmlFor="t-baths">
            <select id="t-baths" className="n-select" value={baths} onChange={(e) => setBaths(e.target.value)}>
              {BATHS.map((b) => <option key={b} value={String(b)}>{b}</option>)}
            </select>
          </Field>}
        </div>
        {kind === 'residential' && !own && beds !== '0' && <label className="n-check">
          <input type="checkbox" checked={den} onChange={(e) => setDen(e.target.checked)} /> Has a den</label>}
      </div>
    </Drawer>
  );
}
