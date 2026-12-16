'use client';

import { useMemo, useState } from 'react';
import { Button, DataTable, Drawer as Modal, Confirm, Figures, PropertyFilter, type ConfirmSpec, Empty } from '@/components/ui';
import { usePayrollPick } from '@/components/payroll/usePayrollPick';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { saveManagerAssignment, deleteManagerAssignment } from '@/lib/payroll-actions';
import { WithHidden, NoteInput } from '@/components/Hidden';

export default function ManagersPanel({ assignments, properties, foundation }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);

  /* A property may be split between two managers — Carriage is 202 and 258 —
     so what matters is that the parts add up to the property, not that there
     is one row each. */
  const check = useMemo(() => {
    const byProp = new Map<string, number>();
    for (const a of assignments) {
      byProp.set(a.short_name, (byProp.get(a.short_name) ?? 0) + a.units);
    }
    const off: { short: string; assigned: number; actual: number }[] = [];
    for (const p of properties) {
      if (!p.active) continue;
      const assigned = byProp.get(p.short_name);
      if (assigned === undefined) continue;
      if (assigned !== (p.units ?? 0)) {
        off.push({ short: p.short_name, assigned, actual: p.units ?? 0 });
      }
    }
    const unassigned = properties.filter((p: any) =>
      p.active && (p.units ?? 0) > 0 && !byProp.has(p.short_name));
    return { off, unassigned };
  }, [assignments, properties]);

  /* The shared property filter narrows the table only. The checks above and the units each manager's pay
     divides over stay whole: a manager's pay is split over all their properties, whatever is shown. */
  const place = usePayrollPick('payroll.setup.managers', foundation, properties);
  const placeRows = useMemo(() => assignments.map((a: any) => place.idFor(a.short_name)), [assignments, place]);
  const rows = useMemo(() => assignments.filter((a: any) => place.matches(a.short_name)), [assignments, place]);

  const byManager = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of assignments) m.set(a.manager_name, (m.get(a.manager_name) ?? 0) + a.units);
    return [...m.entries()].sort((x, y) => y[1] - x[1]);
  }, [assignments]);

  return (
    <>
      {check.off.length > 0 && (
        <div className="n-alert stop">
          <strong>{check.off.length} propert{check.off.length === 1 ? 'y does' : 'ies do'} not
          add up.</strong>{' '}
          {check.off.slice(0, 4).map((o) => `${o.short}: ${o.assigned} assigned of ${o.actual}`).join('; ')}
          {check.off.length > 4 ? '…' : ''}. A manager&rsquo;s pay is split by these units, so a
          gap means part of their pay lands nowhere.
        </div>
      )}
      {check.unassigned.length > 0 && (
        <div className="n-alert warn">
          <strong>{check.unassigned.length} propert{check.unassigned.length === 1 ? 'y has' : 'ies have'} no
          manager.</strong> {check.unassigned.slice(0, 8).map((p: any) => p.short_name).join(', ')}
          {check.unassigned.length > 8 ? '…' : ''}. That is fine if nobody manages them.
        </div>
      )}

      {byManager.length > 0 && (
        <Figures label="Units each manager's pay divides over"
          items={byManager.map(([name, units]) => ({ label: name, value: units, sub: 'units their pay divides over' }))} />
      )}

      <div className="n-card">
        <header className="n-card-head">
          <h2>Who manages what <span className="n-tabular n-sub">
            {rows.length === assignments.length ? assignments.length : `${rows.length} of ${assignments.length}`}</span></h2>
          <div className="n-row">
            <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place.pick} onChange={place.setPick} />
            {canEdit && (
              <Button variant="primary" onClick={() => setEditing('new')}>+ Add an assignment</Button>
            )}
          </div>
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            A setting, not part of any run: these stay put from one fortnight to the next.
            A manager&rsquo;s gross, tax and workers comp are split across their properties in
            proportion to these units, to the exact cent.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.managers" caption="Who manages what"
          rows={rows} rowKey={(a) => a.id} onRowClick={(a) => setEditing(a)}
          empty={assignments.length ? <Empty title="Nothing at the properties chosen">Clear the property filter to see every assignment.</Empty>
            : <Empty title="Nobody is assigned yet." />}
          totalsLabel={(rs) => `Total, ${rs.length} assignment${rs.length === 1 ? '' : 's'}`}
          columns={[
            { key: 'short_name', label: 'Property', render: (a) => <>
              {a.short_name}
              {assignments.filter((x: any) => x.short_name === a.short_name).length > 1 && <>{' '}<span className="n-badge">split</span></>}
            </> },
            { key: 'manager_name', label: 'Manager' },
            { key: 'units', label: 'Units', kind: 'num', total: 'sum' },
            { key: 'has', label: 'Property has', kind: 'num',
              sortValue: (a) => properties.find((x: any) => x.short_name === a.short_name)?.units ?? null,
              render: (a) => <span className="n-muted">{properties.find((x: any) => x.short_name === a.short_name)?.units ?? '—'}</span> },
            { key: 'note', label: 'Note', render: (a) => <span className="n-sub">{a.note == null ? null : <WithHidden text={a.note} />}</span> },
            { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (a) => (canEdit && (
              <>
                <Button size="sm" onClick={() => setEditing(a)}>Edit</Button>{' '}
                <Button size="sm" disabled={busy}
                  onClick={() => setConfirmSpec({
                    title: `Remove ${a.manager_name} from ${a.short_name}`,
                    danger: true,
                    body: (<p>
                      Their pay will then divide over their remaining properties,
                      and this one will carry no manager cost.
                    </p>),
                    confirmLabel: 'Remove',
                    onConfirm: async () => {
                      const r = await run(() => deleteManagerAssignment(a.id));
                      if (r.ok) setConfirmSpec(null);
                    },
                  })}>Remove</Button>
              </>
            )) },
          ]} />
      </div>

      {editing && (
        <Modal title={editing === 'new' ? 'Assign a manager' : `${editing.short_name}\u00a0· ${editing.manager_name}`}
          onClose={() => setEditing(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveManagerAssignment(editing === 'new' ? null : editing.id, fd));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Property</label>
                <select className="n-select" name="short_name" required
                  defaultValue={editing === 'new' ? '' : editing.short_name}>
                  <option value="">—</option>
                  {properties.filter((p: any) => p.active).map((p: any) => (
                    <option key={p.short_name} value={p.short_name}>
                      {p.short_name}&nbsp;· {p.units ?? 0} units
                    </option>
                  ))}
                </select>
              </div>
              <div className="n-field">
                <label>Units they hold</label>
                <input name="units" type="number" className="n-input" required min={1}
                  defaultValue={editing === 'new' ? '' : editing.units} />
                <div className="n-sub">
                  All of them, unless the property is split between two managers.
                </div>
              </div>
            </div>
            <div className="n-field">
              <label>Manager</label>
              <input className="n-input" name="manager_name" required
                defaultValue={editing === 'new' ? '' : editing.manager_name}
                placeholder="exactly as the payroll export writes it" />
              <div className="n-sub">
                Matched by name against the PM Payroll Export, so spelling matters.
              </div>
            </div>
            <div className="n-field">
              <label>Note</label>
              <NoteInput stored={editing === 'new' ? null : editing.note} />
            </div>
            <div className="n-row end">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {editing === 'new' ? 'Assign' : 'Save'}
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
