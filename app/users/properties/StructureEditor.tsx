'use client';

import { useMemo, useState } from 'react';
import { saveGroup, deleteGroup, savePart, deletePart } from '@/lib/property-structure-actions';
import { useRun } from '@/lib/useRun';
import {
  Badge, Button, Card, CardHead, Confirm, DataTable, Drawer, Empty, Field, Icon, MultiSelect, Seg, type Column,
} from '@/components/ui';

export type GroupRow = { id: string; name: string; kind: 'portfolio' | 'group'; note: string | null; members: string[] };
export type PartRow = { id: string; name: string; label: string; parentId: string; topId: string; topName: string; where: string; streets: string[]; tied: boolean; parts: number };
export type Choice = { id: string; label: string };

type GroupForm = { id: string | null; name: string; kind: 'portfolio' | 'group'; note: string; members: string[] };
type PartForm = { id: string | null; name: string; parentId: string; streets: string };

/**
 * The property structure (owner, Dec 15 2026): portfolios and groups, and the building breakdowns (parts)
 * under each Rent Manager property with their street addresses, so a unit is placed in its building by
 * street. Every one traces back to Rent Manager: a part sits under a Rent Manager property or a part of
 * one, and a group holds properties and parts. Nothing top-level is made here.
 */
export default function StructureEditor({ groups, parts, choices, memberChoices, canGroups, canParts }: {
  groups: GroupRow[]; parts: PartRow[];
  /** Every Rent Manager property and part, in tree order, labelled "Part — under Property". */
  choices: Choice[];
  /** What a portfolio or group may hold: the same, less what is insurance only (owner, Dec 15 2026). */
  memberChoices: Choice[];
  canGroups: boolean; canParts: boolean;
}) {
  const { run, busy } = useRun();
  const [gForm, setGForm] = useState<GroupForm | null>(null);
  const [pForm, setPForm] = useState<PartForm | null>(null);
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const [ask, setAsk] = useState<{ kind: 'group'; row: GroupRow } | { kind: 'part'; row: PartRow } | null>(null);
  const label = useMemo(() => new Map(choices.map((c) => [c.id, c.label])), [choices]);
  // Folded by property (owner's review, Dec 15 2026: 88 parts made the page too long): one row per Rent Manager
  // property with how many parts it has, opening to its parts.
  const [open, setOpen] = useState<Set<string>>(new Set());
  const tops = useMemo(() => {
    const m = new Map<string, { id: string; name: string; where: string; parts: PartRow[] }>();
    for (const p of parts) {
      const t = m.get(p.topId) ?? { id: p.topId, name: p.topName, where: p.where, parts: [] };
      t.parts.push(p);
      m.set(p.topId, t);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [parts]);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const membersText = (g: GroupRow) => {
    const names = g.members.map((m) => label.get(m) ?? 'A property not on the list').sort((a, b) => a.localeCompare(b));
    return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  };

  const submitGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gForm) return;
    setErr(null);
    const r = await run(() => saveGroup(gForm.id, { name: gForm.name, kind: gForm.kind, note: gForm.note, members: gForm.members }));
    if (r?.ok) setGForm(null); else if (r?.field) setErr({ field: r.field, text: r.error ?? '' });
  };
  const submitPart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pForm) return;
    setErr(null);
    const r = await run(() => savePart(pForm.id, { name: pForm.name, parentId: pForm.parentId, streets: pForm.streets.split('\n') }));
    if (r?.ok) setPForm(null); else if (r?.field) setErr({ field: r.field, text: r.error ?? '' });
  };

  const groupCols: Column<GroupRow>[] = [
    { key: 'name', label: 'Name', render: (g) => <><span className="n-strong">{g.name}</span>{g.note && <span className="n-sub">{g.note}</span>}</> },
    { key: 'kind', label: 'Kind', render: (g) => (g.kind === 'portfolio' ? <Badge tone="gold">Portfolio</Badge> : <Badge>Group</Badge>) },
    { key: 'members', label: 'Properties', sortValue: (g) => g.members.length,
      render: (g) => (g.members.length ? <><span className="n-strong">{g.members.length}</span><span className="n-sub">{membersText(g)}</span></> : <span className="n-muted">None yet</span>) },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (g) => (
      <span className="n-btn-group">
        <Button size="sm" disabled={busy || !canGroups} onClick={() => { setErr(null); setGForm({ id: g.id, name: g.name, kind: g.kind, note: g.note ?? '', members: g.members }); }}>Edit</Button>
        <Button size="sm" variant="ghost" disabled={busy || !canGroups} onClick={() => setAsk({ kind: 'group', row: g })}>Delete</Button>
      </span>
    ) },
  ];

  type Top = (typeof tops)[number];
  const topCols: Column<Top>[] = [
    { key: 'name', label: 'Rent Manager property', render: (t) => <span className="n-strong">{t.name}</span> },
    { key: 'where', label: 'Location' },
    { key: 'parts', label: 'Parts', sortValue: (t) => t.parts.length, render: (t) => t.parts.length },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (t) => (
      <span className="n-btn-group">
        <Button size="sm" aria-expanded={open.has(t.id)} onClick={() => toggle(t.id)}>{open.has(t.id) ? 'Hide parts' : 'Show parts'}</Button>
        {canParts && <Button size="sm" variant="ghost" disabled={busy}
          onClick={() => { setErr(null); setPForm({ id: null, name: '', parentId: t.id, streets: '' }); }}>Add a part</Button>}
      </span>
    ) },
  ];

  const partCols: Column<PartRow>[] = [
    { key: 'label', label: 'Part', render: (p) => <><span className="n-strong">{p.name}</span>
      {p.parentId !== p.topId && <span className="n-sub">Under {label.get(p.parentId) ?? p.topName}</span>}</> },
    { key: 'streets', label: 'Street addresses', sortValue: (p) => p.streets.length,
      // Empty when it has none: the card says a unit then stays with the property (check:layout: no repeated placeholder).
      render: (p) => p.streets.join('; ') },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (p) => (
      <span className="n-btn-group">
        <Button size="sm" disabled={busy || !canParts} onClick={() => { setErr(null); setPForm({ id: p.id, name: p.name, parentId: p.parentId, streets: p.streets.join('\n') }); }}>Edit</Button>
        <Button size="sm" variant="ghost" disabled={busy || !canParts || p.tied} onClick={() => setAsk({ kind: 'part', row: p })}>Delete</Button>
      </span>
    ) },
  ];

  return (
    <>
      <Card aria-labelledby="groups-h">
        <CardHead id="groups-h" title="Portfolios and groups"
          sub="Each holds Rent Manager properties and their parts. Filters, reports and property limits in every module use them."
          actions={canGroups && <Button onClick={() => { setErr(null); setGForm({ id: null, name: '', kind: 'portfolio', note: '', members: [] }); }} disabled={busy}><Icon name="plus" />Add a portfolio or group</Button>} />
        <DataTable columns={groupCols} rows={groups} rowKey={(g) => g.id} stickyKey="props-groups" caption="Portfolios and groups"
          empty={<Empty title="No portfolios or groups yet">Add one to gather properties for filters, reports and property limits.</Empty>} />
      </Card>

      <Card aria-labelledby="parts-h">
        <CardHead id="parts-h" title="Building breakdowns"
          sub="Parts split a Rent Manager property into buildings. A unit at a part’s street address is placed in that part; with none, it stays with the property."
          actions={canParts && <Button onClick={() => { setErr(null); setPForm({ id: null, name: '', parentId: '', streets: '' }); }} disabled={busy}><Icon name="plus" />Add a part</Button>} />
        <DataTable columns={topCols} rows={tops} rowKey={(t) => t.id} stickyKey="props-part-tops" caption="Rent Manager properties split into parts"
          expanded={(t) => (open.has(t.id)
            ? <DataTable columns={partCols} rows={t.parts} rowKey={(p) => p.id} stickyKey="props-parts" caption={`The parts of ${t.name}`} compact />
            : null)}
          empty={<Empty title="No property is split into parts yet">Add a part to split a Rent Manager property into its buildings.</Empty>} />
      </Card>

      {gForm && (
        <Drawer title={gForm.id ? `Edit ${gForm.name || 'the group'}` : 'Add a portfolio or group'} onClose={() => setGForm(null)}
          footer={<div className="n-row end"><Button onClick={() => setGForm(null)}>Cancel</Button><Button type="submit" form="group-form" variant="primary" busy={busy}>Save</Button></div>}>
          <form id="group-form" className="n-stack" onSubmit={submitGroup}>
            <Field label="Name" htmlFor="g-name" error={err?.field === 'name' ? err.text : undefined}>
              <input id="g-name" className="n-input" required maxLength={120} value={gForm.name} onChange={(e) => setGForm({ ...gForm, name: e.target.value })} />
            </Field>
            <Field label="Kind" hint="A portfolio is how the owners' properties are reported; a group is any other set, such as an area.">
              <Seg label="Kind" value={gForm.kind} onChange={(k) => setGForm({ ...gForm, kind: k })}
                items={[{ key: 'portfolio', label: 'Portfolio' }, { key: 'group', label: 'Group' }]} />
            </Field>
            <Field label="Properties and parts" htmlFor="g-members" error={err?.field === 'members' ? err.text : undefined}
              hint="A property brings its parts with it. Pick a part alone to hold only that building. Insurance-only properties and parts aren't in portfolios or groups.">
              <MultiSelect id="g-members" form noAll label="Properties and parts" all="None" noun="properties"
                items={memberChoices.map((c) => ({ key: c.id, label: c.label }))} value={gForm.members} onChange={(v) => setGForm({ ...gForm, members: v })} />
            </Field>
            <Field label="Note" htmlFor="g-note" optional>
              <input id="g-note" className="n-input" maxLength={300} value={gForm.note} onChange={(e) => setGForm({ ...gForm, note: e.target.value })} />
            </Field>
          </form>
        </Drawer>
      )}

      {pForm && (
        <Drawer title={pForm.id ? `Edit ${pForm.name || 'the part'}` : 'Add a part'} onClose={() => setPForm(null)}
          footer={<div className="n-row end"><Button onClick={() => setPForm(null)}>Cancel</Button><Button type="submit" form="part-form" variant="primary" busy={busy}>Save</Button></div>}>
          <form id="part-form" className="n-stack" onSubmit={submitPart}>
            {!pForm.id && (
              <Field label="Under" htmlFor="p-parent" error={err?.field === 'parent' ? err.text : undefined} hint="The Rent Manager property it splits, or a part of it.">
                <select id="p-parent" className="n-select" required value={pForm.parentId} onChange={(e) => setPForm({ ...pForm, parentId: e.target.value })}>
                  <option value="">Pick the property it sits under…</option>
                  {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Name" htmlFor="p-name" error={err?.field === 'name' ? err.text : undefined} hint="The building as the office calls it, such as “101 Vine Street”.">
              <input id="p-name" className="n-input" required maxLength={120} value={pForm.name} onChange={(e) => setPForm({ ...pForm, name: e.target.value })} />
            </Field>
            <Field label="Street addresses" htmlFor="p-streets" optional error={err?.field === 'streets' ? err.text : undefined}
              hint="One per line, as Rent Manager writes the units’ addresses. A unit at one of them is placed in this part; “7 Woodland Street” takes “7 Woodland St Unit 2”.">
              <textarea id="p-streets" className="n-input" rows={5} value={pForm.streets} onChange={(e) => setPForm({ ...pForm, streets: e.target.value })} />
            </Field>
          </form>
        </Drawer>
      )}

      {ask?.kind === 'group' && (
        <Confirm title={`Delete ${ask.row.name}?`} confirmLabel="Delete" danger busy={busy} onClose={() => setAsk(null)}
          onConfirm={() => { const id = ask.row.id; setAsk(null); run(() => deleteGroup(id)); }}>
          <p>The {ask.row.kind} goes, and filters, reports and limits stop offering it. Its {ask.row.members.length} propert{ask.row.members.length === 1 ? 'y stays' : 'ies stay'} as they are.</p>
        </Confirm>
      )}
      {ask?.kind === 'part' && (
        <Confirm title={`Delete ${ask.row.name}?`} confirmLabel="Delete the part" danger busy={busy} onClose={() => setAsk(null)}
          onConfirm={() => { const id = ask.row.id; setAsk(null); run(() => deletePart(id)); }}>
          <p>Everything that points at {ask.row.name} moves to {label.get(ask.row.parentId) ?? ask.row.topName}: units, cases, policies and records in every module
            {ask.row.parts > 0 ? `, and its ${ask.row.parts} part${ask.row.parts === 1 ? '' : 's'}` : ''}.</p>
          <p>Its street addresses, the groups it is in on its own, and what modules leave out of it go with it.</p>
        </Confirm>
      )}
    </>
  );
}
