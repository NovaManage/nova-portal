'use client';

import { useMemo, useState } from 'react';
import { Button, DataTable, Empty, Menu, PropertyFilter, Drawer as Modal, Confirm, type ConfirmSpec } from '@/components/ui';
import { usePayrollPick } from '@/components/payroll/usePayrollPick';
import { NoteInput } from '@/components/Hidden';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { saveUnit, setUnitActive, deleteUnit } from '@/lib/payroll-actions';

export default function UnitsPanel({ units, properties, foundation }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  const [q, setQ] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);

  /* Several codes naming one Rent Manager unit is expected — Fingercheck
     refuses the duplicates Rent Manager allows — but two codes naming the same
     unit inside one property is a mistake worth seeing. */
  const dupInProperty = useMemo(() => {
    const seen = new Map<string, number>();
    for (const u of units) {
      if (!u.active || !u.rm_unit || u.is_property) continue;
      const k = `${u.short_name ?? ''}|${u.rm_unit.trim().toLowerCase()}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    return seen;
  }, [units]);

  const activeCount = units.filter((u: any) => u.active).length;
  const retiredCount = units.length - activeCount;

  /* The shared property filter, by the code's property (its short name): for showing only. A code
     with no property, or one whose property has no confirmed link, shows only while nothing is picked. */
  const place = usePayrollPick('payroll.setup.units', foundation, properties);
  const others = useMemo(() => units.filter((u: any) => {
    if (!showRetired && !u.active) return false;
    if (!q.trim()) return true;
    return `${u.code} ${u.rm_unit ?? ''} ${u.short_name ?? ''} ${u.building ?? ''} ${u.rm_property ?? ''}`
      .toLowerCase().includes(q.trim().toLowerCase());
  }), [units, showRetired, q]);
  const placeRows = useMemo(() => others.map((u: any) => place.idFor(u.short_name)), [others, place]);
  const rows = useMemo(() => others.filter((u: any) => place.matches(u.short_name)), [others, place]);

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>Codes &amp; units <span className="n-tabular n-sub">
            {activeCount.toLocaleString()} in use
            {retiredCount > 0 && `\u00a0· ${retiredCount.toLocaleString()} retired`}
            {rows.length !== (showRetired ? units.length : activeCount)
              && `\u00a0· ${rows.length.toLocaleString()} match`}</span></h2>
          <div className="n-row">
            <input className="n-input auto" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find…"
              aria-label="Find a code" />
            <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place.pick} onChange={place.setPick} />
            <label className="n-check n-nowrap">
              <input type="checkbox" checked={showRetired}
                onChange={(e) => setShowRetired(e.target.checked)} />
              Show retired
            </label>
            {canEdit && (
              <Button variant="primary" onClick={() => setEditing('new')}>+ Add a code</Button>
            )}
          </div>
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            The Fingercheck code is the key every import matches on: it is what a punch, a
            commission row or a job code is looked up by, and it decides which property and
            which Rent Manager unit the money lands on. One Rent Manager unit can be reached
            by more than one code, but a code means exactly one unit. Loading the listing
            refreshes the rows that came from it and leaves anything added here alone.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.units" caption="Codes and units" pageSize={500}
          rows={rows} rowKey={(u) => u.id} onRowClick={(u) => setEditing(u)}
          rowClass={(u) => (u.active ? undefined : 'dim')}
          empty={units.length ? <Empty title="Nothing matches">Clear the search or the property filter, or tick Show retired.</Empty> : undefined}
          columns={[
            { key: 'code', label: 'Fingercheck code', className: 'n-mono', width: '10rem' },
            { key: 'rm_unit', label: 'Rent Manager unit', width: '12rem', sortValue: (u) => (u.is_property ? '' : u.rm_unit), render: (u) => {
              const twice = u.rm_unit && !u.is_property
                && (dupInProperty.get(`${u.short_name ?? ''}|${u.rm_unit.trim().toLowerCase()}`) ?? 1) > 1;
              return <span className="n-mono">
                {u.is_property ? (
                  <span className="n-badge"
                    title="The code is the property itself: the hours bill to the property, not unit turn">
                    the property
                  </span>
                ) : u.rm_unit}
                {u.is_office && <>{' '}<span className="n-badge"
                  title="Contractor hours here are on no owner’s bill until someone says what the work was">Nova’s office</span></>}
                {twice && <>{' '}<span className="n-badge warn"
                  title="Two codes in this property name the same unit">twice</span></>}
              </span>;
            } },
            { key: 'short_name', label: 'Property', render: (u) => u.short_name ?? <span className="n-badge warn">none</span> },
            /* Only when some code has a building: a column of dashes says nothing (owner, Nov 19 2026). */
            ...(units.some((x: any) => x.building) ? [{ key: 'building', label: 'Building', render: (u: any) => <span className="n-sub">{u.building ?? ''}</span> }] : []),
            { key: 'origin', label: 'From', sortValue: (u) => (u.origin === 'manual' ? 'added here' : 'listing'), render: (u) => (
              /* Plain words, the one added by hand in bold: a column of badges on every row read as noise. */
              u.origin === 'manual' ? <strong className="n-strong">Added here</strong> : <span className="n-sub">Listing</span>
            ) },
            { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (u) => (canEdit && (
              <>
                {/* The row's one common action, and the rare ones behind "⋯" (as on People), so a
                    long register is not a wall of buttons and fits a tablet. */}
                <div className="n-row nowrap n-push">
                <Button size="sm" onClick={() => setEditing(u)}>Edit</Button>
                <Menu label={`More for ${u.code}`} items={[
                  { label: u.active ? 'Retire' : 'Restore', disabled: busy, onSelect: () => run(() => setUnitActive(u.id, !u.active)) },
                  'divider',
                  { label: 'Delete…', danger: true, disabled: busy, onSelect: () => setConfirmSpec({
                    title: `Delete ${u.code}`, danger: true,
                    body: (<p>An import meeting this code afterwards will stop and ask what it means. Retire it instead if it is simply no longer in use — that keeps old runs readable.</p>),
                    confirmLabel: 'Delete',
                    onConfirm: async () => {
                      const r = await run(() => deleteUnit(u.id));
                      if (r.ok) setConfirmSpec(null);
                    },
                  }) },
                ]} />
                </div>
              </>
            )) },
          ]} />
        {units.length === 0 && (
          <Empty title="No unit codes yet">Update the codes and units from a listing file, above.</Empty>
        )}
      </div>

      {editing && (
        <Modal title={editing === 'new' ? 'Add a code' : `Edit ${editing.code}`}
          onClose={() => setEditing(null)}>
          <form className="n-stack loose" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveUnit(editing === 'new' ? null : editing.id, fd));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Fingercheck code</label>
                <input name="code" required autoFocus className="n-input n-tabular"
                  defaultValue={editing === 'new' ? '' : editing.code} />
                <div className="n-sub">Unique. This is what an import matches on.</div>
              </div>
              <div className="n-field">
                <label>Rent Manager unit</label>
                <input name="rm_unit" className="n-input n-tabular"
                  defaultValue={editing === 'new' ? '' : editing.rm_unit ?? ''} />
                <div className="n-sub">May repeat across properties — that is expected.</div>
              </div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Property</label>
                <select className="n-select" name="short_name" defaultValue={editing === 'new' ? '' : editing.short_name ?? ''}>
                  <option value="">— none —</option>
                  {properties.filter((p: any) => p.active).map((p: any) => (
                    <option key={p.short_name} value={p.short_name}>
                      {p.short_name}&nbsp;· {p.payroll_location ?? 'no location'}
                    </option>
                  ))}
                </select>
              </div>
              <div className="n-field">
                <label>Building</label>
                <input className="n-input" name="building" defaultValue={editing === 'new' ? '' : editing.building ?? ''} />
              </div>
            </div>
            <div className="n-field">
              <label>Note</label>
              <NoteInput stored={editing === 'new' ? null : editing.note}
                placeholder="e.g. renamed in Fingercheck because 205 was taken" />
            </div>
            <div className="n-stack tight">
              <label className="n-check">
                <input type="checkbox" name="is_property"
                  defaultChecked={editing !== 'new' && Boolean(editing.is_property)} />
                This code is the property itself, not an apartment in it
              </label>
              <div className="n-sub">
                Fingercheck’s general job for a building — a common area, a roof, the grounds.
                Hours on it bill to the property’s labour account instead of unit turn, with no
                unit against them, and a contractor on one is flagged so the punch gets read.
              </div>
            </div>
            <div className="n-stack tight">
              <label className="n-check">
                <input type="checkbox" name="is_office"
                  defaultChecked={editing !== 'new' && Boolean(editing.is_office)} />
                This is Nova’s own office
              </label>
              <div className="n-sub">
                Contractor hours here are not billed to the property’s owner. The run holds them until
                someone says what the work was and which owner, or Nova, pays for it.
              </div>
            </div>
            <div className="n-row end">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {editing === 'new' ? 'Add it' : 'Save'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {confirmSpec && <Confirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onClose={() => setConfirmSpec(null)}
          onConfirm={() => { void confirmSpec.onConfirm(); }}>{confirmSpec.body}</Confirm>}
    </>
  );
}
