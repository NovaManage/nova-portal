'use client';

import { useState } from 'react';
import { Button, DataTable, Drawer as Modal, Confirm, type ConfirmSpec, Menu } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { saveListingLocation, saveLocation, setLocationActive, deleteLocation } from '@/lib/payroll-actions';
import { WithHidden, NoteInput } from '@/components/Hidden';

export default function LocationsPanel({ locations, listingLocations }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  const [editing, setEditing] = useState<any | null>(null);
  const [editingLoc, setEditingLoc] = useState<any | 'new' | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);

  return (
    <>
      <div className="n-card">
        <header className="n-card-head"><h2>What the listing&rsquo;s Location column means</h2></header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            The listing names a location; a bill needs to know which block it lands in.
            These five lines are the whole translation. SBM is the only one where a payroll
            run and a commission run part company.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.listing-locations" caption="What the listing's Location column means"
          rows={listingLocations} rowKey={(l) => l.listing_label} onRowClick={(l) => setEditing(l)}
          columns={[
            { key: 'listing_label', label: 'On the listing', className: 'n-mono' },
            { key: 'payroll_location', label: 'Payroll & contractors bill to', render: (l) => l.payroll_location ?? <span className="n-badge warn">not set</span> },
            { key: 'commission_location', label: 'Commission bills to', render: (l) => l.commission_location ?? <span className="n-badge warn">not set</span> },
            { key: 'act', label: '', noSort: true, className: 'num', render: (l) => (canEdit && (
              <Button size="sm" onClick={() => setEditing(l)}>Edit</Button>
            )) },
          ]} />
      </div>

      <div className="n-card">
        <header className="n-card-head">
          <h2>Bill blocks</h2>
          {canEdit && (
            <Button variant="primary" onClick={() => setEditingLoc('new')}>+ Add a block</Button>
          )}
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            Each block is one bill, and the Rent Manager account its header posts against.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.blocks" caption="Bill blocks"
          rows={locations} rowKey={(l) => l.key} onRowClick={(l) => setEditingLoc(l)}
          rowClass={(l) => (l.active ? undefined : 'dim')}
          columns={[
            { key: 'label', label: 'Block', render: (l) => <span className="n-strong">{l.label}</span> },
            { key: 'rm_account', label: 'RM account', render: (l) => <span className="n-mono">{l.rm_account ?? <span className="n-badge warn">none</span>}</span> },
            { key: 'note', label: 'Note', render: (l) => <span className="n-sub">{l.note == null ? '—' : <WithHidden text={l.note} />}</span> },
            { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (l) => (canEdit && (
              <>
                {/* Edit, and the rare ones behind "⋯" (as on People and Properties). */}
                <span className="n-row nowrap n-push">
                <Button size="sm" onClick={() => setEditingLoc(l)}>Edit</Button>
                <Menu label={`More for ${l.label ?? l.code ?? ''}`} items={[
                  { label: l.active ? 'Hide' : 'Restore', disabled: busy, onSelect: () => run(() => setLocationActive(l.key, !l.active)) },
                  'divider',
                  { label: 'Delete…', danger: true, disabled: busy, onSelect: () => setConfirmSpec({
                    title: `Delete ${l.label}`, danger: true,
                    body: (<p>
                      Only possible while nothing bills to it. Hiding keeps every run
                      that used it readable.
                    </p>),
                    confirmLabel: 'Delete',
                    onConfirm: async () => {
                      const r = await run(() => deleteLocation(l.key));
                      if (r.ok) setConfirmSpec(null);
                    },
                  }) },
                ]} />
                </span>
              </>
            )) },
          ]} />
      </div>

      {confirmSpec && <Confirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onClose={() => setConfirmSpec(null)}
          onConfirm={() => { void confirmSpec.onConfirm(); }}>{confirmSpec.body}</Confirm>}

      {editing && (
        <Modal title={editing.listing_label} onClose={() => setEditing(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveListingLocation(editing.listing_label, fd));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Payroll &amp; contractors</label>
                <select className="n-select" name="payroll_location" defaultValue={editing.payroll_location ?? ''}>
                  <option value="">—</option>
                  {locations.map((l: any) => (
                    <option key={l.key} value={l.key}>{l.label}</option>
                  ))}
                </select>
              </div>
              <div className="n-field">
                <label>Commission</label>
                <select className="n-select" name="commission_location" defaultValue={editing.commission_location ?? ''}>
                  <option value="">—</option>
                  {locations.map((l: any) => (
                    <option key={l.key} value={l.key}>{l.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <input type="hidden" name="sort_order" value={editing.sort_order ?? 99} />
            <div className="n-row end">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Save</Button>
            </div>
          </form>
        </Modal>
      )}

      {editingLoc && (
        <Modal title={editingLoc === 'new' ? 'Add a bill block' : `Edit ${editingLoc.label}`}
          onClose={() => setEditingLoc(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() =>
              saveLocation(editingLoc === 'new' ? null : editingLoc.key, fd));
            if (r.ok) setEditingLoc(null);
          }}>
            <div className="n-field">
              <label>Name</label>
              <input className="n-input" name="label" required autoFocus
                defaultValue={editingLoc === 'new' ? '' : editingLoc.label} />
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Rent Manager account</label>
                <input name="rm_account" className="n-input n-tabular"
                  defaultValue={editingLoc === 'new' ? '' : editingLoc.rm_account ?? ''} />
              </div>
              <div className="n-field">
                <label>Order</label>
                <input name="sort_order" type="number" className="n-input"
                  defaultValue={editingLoc === 'new' ? 99 : editingLoc.sort_order} />
              </div>
            </div>
            <div className="n-field">
              <label>Note</label>
              <NoteInput stored={editingLoc === 'new' ? null : editingLoc.note} />
            </div>
            <div className="n-row end">
              <Button onClick={() => setEditingLoc(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Save</Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
