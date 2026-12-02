'use client';

import { Badge, Button, Card, CardHead, DataTable, Drawer, Empty, TextButton, type Column } from '@/components/ui';
import { useAddSignal } from './addSignal';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import { useCan } from '@/components/Session';
import { saveGroup, setGroupMembers, deleteRef } from '@/lib/actions';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";

/**
 * Groups are how portfolios, locations and any other cut of the estate get
 * named. A property may sit in more than one, so "SBM Portfolio" and "Hartford"
 * can both exist without either owning it.
 */
export default function GroupManager({ groups, properties, adding, headless }: {
  headless?: boolean;
  groups: any[]; properties: { id: string; name: string }[];
  /** Presses of the page head's "Add a group". */
  adding?: number;
}) {
  const toast = useToast();
  const router = useRouter();
  const canEdit = useCan('insurance.lists', 'edit');
  const [busy, setBusy] = useState(false);
  const [dlg, setDlg] = useState<null | { row?: any }>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  const [q, setQ] = useState('');

  function open(row?: any) {
    setPicks(row ? (row.members ?? []).map((m: any) => m.id) : []);
    setQ('');
    setDlg({ row });
  }
  useAddSignal(adding, () => open());

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const r: any = await saveGroup(dlg?.row?.id ?? null, new FormData(e.currentTarget));
    if (r.ok) await setGroupMembers(r.id, picks);
    setBusy(false);
    toast(r.ok ? 'Group saved.' : r.error, r.ok);
    if (r.ok) { setDlg(null); router.refresh(); }
  }

  const matches = properties.filter((p) =>
    !q || p.name.toLowerCase().includes(q.trim().toLowerCase()));

  const units = (g: any) => (g.members ?? []).reduce((t: number, m: any) => t + (m.unit_count ?? 0), 0);
  const cols: Column<any>[] = [
    // The name opens the group (as a click on the row does): no Edit button on every row.
    { key: 'name', label: 'Group', render: (g) => <>{canEdit ? <TextButton onClick={() => open(g)}>{g.name}</TextButton> : g.name}{g.note && <div className="n-sub">{g.note}</div>}</> },
    { key: 'kind', label: 'Kind', render: (g) => <Badge>{g.kind}</Badge> },
    { key: 'members', label: 'Properties', kind: 'num', sortValue: (g) => (g.members ?? []).length, render: (g) => (g.members ?? []).length },
    { key: 'units', label: 'Units', kind: 'num', sortValue: units, render: (g) => units(g) },
  ];

  return (
    <>
      <Card clip>
        {headless ? <div className="n-card-body"><p className="n-sub n-measure n-m0">Groups drive the portfolio filter on the policy list and the group view on Reports. Editing membership here changes both immediately.</p></div>
          : <CardHead title={`Property groups\u00a0· ${groups.length}`} sub="Groups drive the portfolio filter on the policy list and the group view on Reports. Editing membership here changes both immediately." />}
        <DataTable columns={cols} rows={groups} rowKey={(g) => g.id} stickyKey="ins.lists.groups" caption="Property groups"
          onRowClick={canEdit ? (g) => open(g) : undefined}
          empty={<Empty title="No groups yet">Add one to filter policies by portfolio.</Empty>} />
      </Card>

      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}

      {dlg && (
        <Drawer title={dlg.row ? `Edit ${dlg.row.name}` : 'Add a group'} context="Property groups" onClose={() => setDlg(null)}
          note="The properties themselves are not changed."
          footer={<>
            {dlg.row && canEdit && (
              <Button size="sm" variant="quiet-danger" disabled={busy} onClick={() => {
                const g = dlg.row;
                setDlg(null);
                setConfirmSpec({
                  title: `Delete ${g.name}`, danger: true,
                  body: <p>The group and its membership go. The properties themselves are untouched.</p>,
                  confirmLabel: 'Delete the group',
                  onConfirm: async () => {
                    setBusy(true);
                    const r = await deleteRef('property_groups', g.id);
                    setBusy(false);
                    toast(r.ok ? (r as any).message : (r as any).error, r.ok);
                    if (r.ok) { setConfirmSpec(null); router.refresh(); }
                  },
                });
              }}>Delete…</Button>
            )}
            <Button onClick={() => setDlg(null)}>Cancel</Button>
            <Button type="submit" form="grp-form" variant="primary" busy={busy}>{dlg.row ? 'Save the group' : 'Add the group'}</Button>
          </>}>
          <form id="grp-form" className="n-stack" onSubmit={submit}>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="grp-name">Group name</label>
                <input id="grp-name" name="name" defaultValue={dlg.row?.name ?? ''} required autoFocus />
              </div>
              <div className="n-field">
                <label htmlFor="grp-kind">Kind</label>
                <select id="grp-kind" className="n-select" name="kind" defaultValue={dlg.row?.kind ?? 'portfolio'}>
                  <option value="portfolio">Portfolio</option>
                  <option value="location">Location</option>
                  <option value="ad hoc">Ad hoc</option>
                </select>
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="grp-note">Note</label>
              <input id="grp-note" name="note" defaultValue={dlg.row?.note ?? ''} placeholder="optional" />
            </div>
            <div className="n-field">
              <label htmlFor="grp-properties-in-this-group">Properties in this group ({picks.length})</label>
              <input id="grp-properties-in-this-group" value={q} onChange={(e) => setQ(e.target.value)}
                placeholder="Filter properties" aria-label="Filter properties" />
              <div className="n-picklist" role="group" aria-label="Properties in this group">
                {matches.map((p) => {
                  const on = picks.includes(p.id);
                  return (
                    <label key={p.id} className="n-check">
                      <input type="checkbox" checked={on}
                        onChange={() => setPicks(on
                          ? picks.filter((x) => x !== p.id) : [...picks, p.id])} />
                      <span>{p.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </form>
        </Drawer>
      )}
    </>
  );
}
