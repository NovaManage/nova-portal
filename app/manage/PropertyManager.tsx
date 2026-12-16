'use client';

import { Badge, Button, Card, CardHead, DataTable, Drawer, Empty, Footnote, Icon, TextButton, Toolbar, useSticky, type Column } from '@/components/ui';
import { useAddSignal } from './addSignal';
import AddInsuranceProperty from '../policies/AddInsuranceProperty';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import { useCan } from '@/components/Session';
import { saveProperty, setPropertyActive, deleteRef } from '@/lib/actions';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";

type Prop = {
  id: string; name: string; entity_id: string | null; unit_count: number | null;
  in_rent_manager: boolean; parent_property_id: string | null; active: boolean;
  /** Set on a property that is a Rent Manager property; a part ties through its parent. */
  rm_property_id?: number | null;
  /** When its owner and unit count were first taken from Rent Manager (then kept in step). */
  rm_synced_at?: string | null;
  /** Where it came from: Rent Manager, a part, or made by Insurance for what it binds (not in Rent Manager yet). */
  source?: 'rent_manager' | 'part' | 'insurance' | null;
  /** Managed by Nova, Insurance only (insured, not managed), or no longer managed. */
  status?: 'managed' | 'insurance_only' | 'not_managed' | null;
};
type Building = { id: string; name: string; city: string | null; unit_count: number | null; property_id: string | null; note: string | null; active: boolean };

/**
 * Properties are the spine of this system — policies allocate to them, accruals
 * post against them, and analytics group by them. Adding one is a bigger act
 * than adding a carrier, so it gets its own tab and its own dialog.
 */
export default function PropertyManager({ properties, entities, adding, buildings = [], headless, locations = [] }: {
  headless?: boolean;
  /** Rent Manager's locations, for a property Insurance adds. */
  locations?: Array<{ id: number; name: string }>;
  properties: Prop[]; entities: { id: string; name: string }[];
  /** The buildings under each property, shown in its row (owner, Nov 26 2026: no Buildings tab). */
  buildings?: Building[];
  /** Presses of the page head's "Add a part". */
  adding?: number;
}) {
  const toast = useToast();
  const router = useRouter();
  const canEdit = useCan('admin.properties', 'edit');
  // Insurance adds a property it covers that Rent Manager doesn't have yet (owner, Dec 15 2026).
  const canAddInsured = useCan('insurance.lists.properties', 'edit');
  const [addingInsured, setAddingInsured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showHidden, setShowHidden] = useSticky('ins.lists.hidden', false);
  const [q, setQ] = useSticky('ins.lists.properties.q', '');
  const [dlg, setDlg] = useState<null | { row?: Prop }>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [openBuildings, setOpenBuildings] = useState<string | null>(null);
  useAddSignal(adding, () => setDlg({}));
  const buildingsOf = (id: string) => buildings.filter((b) => b.active && b.property_id === id);
  /** Owner and units come from Rent Manager on a tied property once reviewed (Setup › Properties). */
  const fromRm = (p?: Prop) => !!p && p.rm_property_id != null && !p.parent_property_id && !!p.rm_synced_at;

  const entityName = (id: string | null) =>
    entities.find((e) => e.id === id)?.name ?? null;
  const parentName = (id: string | null) =>
    properties.find((p) => p.id === id)?.name ?? null;

  /** Prevents choosing a parent that already sits beneath this property. */
  const isDescendant = (candidateId: string, ofId?: string): boolean => {
    if (!ofId) return false;
    let cur = properties.find((p) => p.id === candidateId)?.parent_property_id ?? null;
    let hops = 0;
    while (cur && hops < 12) {
      if (cur === ofId) return true;
      cur = properties.find((p) => p.id === cur)?.parent_property_id ?? null;
      hops++;
    }
    return false;
  };

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return properties.filter((p) => {
      if (!showHidden && !p.active) return false;
      if (!n) return true;
      return [p.name, entityName(p.entity_id)].filter(Boolean)
        .join(' ').toLowerCase().includes(n);
    });
  }, [properties, q, showHidden, entities]);

  // A part's units are inside its property's: count each Rent Manager property once (Dec 15 2026).
  const totalUnits = rows.reduce((s, p) => s + (p.parent_property_id ? 0 : p.unit_count ?? 0), 0);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const r = await saveProperty(dlg?.row?.id ?? null, new FormData(e.currentTarget));
    setBusy(false);
    toast(r.ok ? (r as any).message : (r as any).error, r.ok);
    if (r.ok) { setDlg(null); router.refresh(); }
  }

  async function toggle(p: Prop) {
    setBusy(true);
    const r = await setPropertyActive(p.id, !p.active);
    setBusy(false);
    toast(r.ok ? (r as any).message : (r as any).error, r.ok);
    if (r.ok) router.refresh();
  }

  const cols: Column<Prop>[] = [
    // The name opens the property (as a click on the row does): no Edit button on every row.
    { key: 'name', label: 'Property', render: (p) => <>{canEdit ? <TextButton onClick={() => setDlg({ row: p })}>{p.name}</TextButton> : p.name}{!p.active && <> <Badge>hidden</Badge></>}{p.source === 'insurance'
      ? <> <Badge>Insurance only, not in Rent Manager</Badge></>
      : p.status === 'insurance_only' ? <> <Badge>Insurance only</Badge></>
      : p.rm_property_id == null && !p.parent_property_id && <> <Badge tone="warn">not tied to Rent Manager yet</Badge></>}</> },
    { key: 'entity', label: 'Owning entity', sortValue: (p) => entityName(p.entity_id), render: (p) => entityName(p.entity_id) ?? <Badge tone="warn">not assigned</Badge> },
    { key: 'unit_count', label: 'Units', kind: 'num', total: totalUnits.toLocaleString('en-US'), render: (p) => p.unit_count ?? <span className="n-muted">Not recorded</span> },
    /* No Rent Manager column (owner, Nov 19 2026): every property is tied now, so it was blank on nearly every
       row. A part is tied through the property it rolls up to (that column says which), and a property not tied
       yet says so beside its name, where the exception is seen. */
    ...(buildings.length ? [{ key: 'buildings', label: 'Buildings', noSort: true, render: (p: Prop) => {
      const n = buildingsOf(p.id).length;
      return n ? <TextButton className="n-nowrap" onClick={(e: any) => { e.stopPropagation?.(); setOpenBuildings(openBuildings === p.id ? null : p.id); }}
        aria-expanded={openBuildings === p.id}>{openBuildings === p.id ? 'Hide' : `${n} building${n === 1 ? '' : 's'}`}</TextButton> : <span className="n-muted">None</span>;
    } } as Column<Prop>] : []),
    ...(rows.some((p) => p.parent_property_id) ? [{ key: 'parent', label: 'Rolls up to', sortValue: (p: Prop) => parentName(p.parent_property_id), render: (p: Prop) => parentName(p.parent_property_id) ?? null } as Column<Prop>] : []),
  ];

  return (
    <>
      <Card clip>
        {headless ? <div className="n-card-body"><p className="n-sub n-measure n-m0">{totalUnits.toLocaleString('en-US')} units. Every policy allocates to properties and every accrual posts against one; they come from Rent Manager, and a part sits under one. A property’s buildings open from its row.</p></div>
          : <CardHead title={`Properties\u00a0· ${rows.length}`} sub={<>{totalUnits.toLocaleString('en-US')} units. Every policy allocates to properties and every accrual posts against one; they come from Rent Manager, and a part sits under one.</>} />}
        <Toolbar end={<>
          {canAddInsured && <TextButton onClick={() => setAddingInsured(true)}>Add a property Insurance covers</TextButton>}
          <label className="n-check"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden</label>
        </>}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by property or entity" aria-label="Filter by property or entity" />
          </div>
        </Toolbar>
        <DataTable columns={cols} rows={rows} rowKey={(p) => p.id} stickyKey="ins.lists.properties" caption="Properties"
          onRowClick={canEdit ? (p) => setDlg({ row: p }) : undefined} totalsLabel={(rs) => `Total, ${rs.length} properties`}
          expanded={(p) => (openBuildings === p.id ? (
            <ul className="n-bullets">
              {buildingsOf(p.id).map((b) => <li key={b.id}>{b.name}{b.city ? `, ${b.city}` : ''}
                {b.unit_count != null ? <span className="n-sub">&nbsp;· {b.unit_count} units</span> : null}
                {b.note ? <span className="n-sub">&nbsp;· {b.note}</span> : null}</li>)}
            </ul>
          ) : null)}
          empty={<Empty title="Nothing matches">Clear the filter, or add a part.</Empty>} />
      </Card>
      <Footnote>Every property comes from Rent Manager; a part is tied through the property it rolls up to. A property is rarely deleted: accruals and allocations point at it. Hiding one takes it out of the pickers and leaves every policy that uses it intact. Delete works only when nothing points at it.</Footnote>

      {addingInsured && (
        <Drawer title="Add a property Insurance covers" context="Properties" onClose={() => setAddingInsured(false)}>
          <AddInsuranceProperty locations={locations} entities={entities} onCancel={() => setAddingInsured(false)}
            onAdded={() => { setAddingInsured(false); router.refresh(); }} />
        </Drawer>
      )}
      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}

      {dlg && (
        <Drawer title={dlg.row ? `Edit ${dlg.row.name}` : 'Add a part under a property'} context="Properties"
          onClose={() => setDlg(null)} note="Recorded in the change log."
          footer={<>
            {dlg.row && canEdit && (
              <>
                <Button size="sm" disabled={busy} onClick={async () => { const r = dlg.row!; setDlg(null); await toggle(r); }}>{dlg.row.active ? 'Hide it' : 'Restore it'}</Button>
                <Button size="sm" variant="quiet-danger" disabled={busy} onClick={() => {
                  const p = dlg.row!;
                  setDlg(null);
                  setConfirmSpec({
                    title: `Delete ${p.name}`, danger: true,
                    body: <p>Only possible if no policy line, accrual entry, building or other property points at it. Otherwise hide it.</p>,
                    confirmLabel: 'Delete it',
                    onConfirm: async () => {
                      setBusy(true);
                      const r = await deleteRef('properties', p.id);
                      setBusy(false);
                      toast(r.ok ? (r as any).message : (r as any).error, r.ok);
                      if (r.ok) { setConfirmSpec(null); router.refresh(); }
                    },
                  });
                }}>Delete…</Button>
              </>
            )}
            <Button onClick={() => setDlg(null)}>Cancel</Button>
            <Button type="submit" form="prop-form" variant="primary" busy={busy}>{dlg.row ? 'Save' : 'Add the part'}</Button>
          </>}>
          <form id="prop-form" className="n-stack" onSubmit={submit}>
            <div className="n-field">
              <label htmlFor="prop-name">{dlg.row && !dlg.row.parent_property_id ? 'Property name' : 'Name of the part'}</label>
              {dlg.row?.rm_property_id != null ? (
                <>
                  <input id="prop-name" name="name" defaultValue={dlg.row.name} readOnly aria-readonly="true" />
                  <div className="n-hint">From Rent Manager. Rename it there; the portal follows the next morning.</div>
                </>
              ) : (
                <>
                  <input id="prop-name" name="name" defaultValue={dlg.row?.name ?? ''} required autoFocus />
                  <div className="n-hint">
                    {dlg.row && !dlg.row.parent_property_id
                      ? 'Not tied to Rent Manager yet: Administration › Properties ties it, and it then takes Rent Manager’s name.'
                      : 'A condo section, building or other part insured finer than Rent Manager.'}
                  </div>
                </>
              )}
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="prop-entity-id">Owning entity</label>
                <select id="prop-entity-id" className="n-select" name="entity_id" defaultValue={dlg.row?.entity_id ?? ''}>
                  <option value="">— not assigned —</option>
                  {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
                {fromRm(dlg.row) && <div className="n-hint">From Rent Manager (Billing Name 1, or the owner), kept in step each morning.</div>}
              </div>
              <div className="n-field">
                <label htmlFor="prop-unit-count">Unit count</label>
                <input id="prop-unit-count" className="n-input money" type="number" min={0} name="unit_count"
                  defaultValue={dlg.row?.unit_count ?? ''} />
                <div className="n-hint">{fromRm(dlg.row) ? 'From Rent Manager, kept in step each morning. ' : ''}Used for cost per unit.</div>
              </div>
            </div>
            {dlg.row?.rm_property_id != null ? (
              <input type="hidden" name="parent_property_id" value="" />
            ) : (
            <div className="n-field">
              <label htmlFor="prop-parent-property-id">Part of</label>
              <select id="prop-parent-property-id" className="n-select" name="parent_property_id" required={!dlg.row || !!dlg.row.parent_property_id}
                defaultValue={dlg.row?.parent_property_id ?? ''}>
                {dlg.row && !dlg.row.parent_property_id
                  ? <option value="">— stands alone (until tied to Rent Manager) —</option>
                  : <option value="" disabled>Pick the property it is part of…</option>}
                {properties
                  .filter((p) => p.id !== dlg.row?.id && !isDescendant(p.id, dlg.row?.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.parent_property_id
                        ? ` — under ${properties.find((x) => x.id === p.parent_property_id)?.name}`
                        : ''}
                    </option>
                  ))}
              </select>
              <div className="n-hint">
                Every part ties to Rent Manager through the property it is under. Levels can nest
                — 34 Willard under Willard Square under Carriage-Regency — and reporting rolls all
                the way to the top.
              </div>
            </div>
            )}
          </form>
        </Drawer>
      )}
    </>
  );
}
