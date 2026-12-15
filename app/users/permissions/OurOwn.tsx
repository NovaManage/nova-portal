'use client';

import { useState } from 'react';
import { setModuleExclusion, unitsOf } from '@/lib/module-exclusion-actions';
import { useRun } from '@/lib/useRun';
import { Alert, Button, Card, CardBody, CardHead, Confirm, DataTable, Empty, Field, type Column } from '@/components/ui';

export type OwnRow = { key: string; propertyId: string; label: string; rmUnitId: number | null; unitName: string | null };

/**
 * The company's own (owner, Dec 15 2026: "assign on the permissions"): a property or a single unit that is
 * Nova's own, not a tenancy or an owner's building, left out of every module. Stored as a module_exclusions
 * row with module 'all'; every module leaves it out through the property foundation (excludedFrom).
 */
export default function OurOwn({ rows, choices, canEdit }: { rows: OwnRow[]; choices: Array<{ id: string; label: string }>; canEdit: boolean }) {
  const { run, busy } = useRun();
  const [propertyId, setPropertyId] = useState('');
  const [units, setUnits] = useState<Array<{ rmUnitId: number; name: string }> | null>(null);
  const [unit, setUnit] = useState('');
  const [why, setWhy] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, setAsk] = useState<OwnRow | null>(null);

  const pick = async (id: string) => {
    setPropertyId(id); setUnit(''); setUnits(null); setProblem(null);
    if (!id) return;
    const r = await unitsOf(id);
    if (r.ok === true) setUnits(r.units); else setProblem(r.error);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = units?.find((x) => String(x.rmUnitId) === unit) ?? null;
    const r = await run(() => setModuleExclusion('all', propertyId, true, u ? { rmUnitId: u.rmUnitId, name: u.name } : null, why));
    if (r?.ok) { setPropertyId(''); setUnits(null); setUnit(''); setWhy(''); }
  };

  const columns: Column<OwnRow>[] = [
    { key: 'label', label: 'Property', render: (r) => <span className="n-strong">{r.label}</span> },
    { key: 'unitName', label: 'What is ours', sortValue: (r) => r.unitName ?? '',
      render: (r) => (r.rmUnitId != null ? `Unit ${r.unitName ?? r.rmUnitId}` : 'The whole property, with its parts') },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (r) => (
      <Button size="sm" variant="ghost" disabled={busy || !canEdit} onClick={() => setAsk(r)}>Remove</Button>
    ) },
  ];

  return (
    <Card aria-labelledby="own-h">
      <CardHead id="own-h" title="The company’s own"
        sub="A property or unit that is the company’s own, such as its office, is left out of every module: no rent, collections, inspections, leasing, inventory or insurance work is counted or sent for it." />
      {canEdit && (
        <CardBody>
          <form className="n-stack" onSubmit={submit}>
            <div className="n-form-grid">
              <Field label="Property" htmlFor="own-property">
                <select id="own-property" className="n-select" required value={propertyId} disabled={busy} onChange={(e) => pick(e.target.value)}>
                  <option value="">Pick a property…</option>
                  {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
              <Field label="Unit" htmlFor="own-unit" optional hint={units && !units.length ? 'Rent Manager has no units read for it yet: the whole property is marked.' : undefined}>
                <select id="own-unit" className="n-select" value={unit} disabled={busy || !units?.length} onChange={(e) => setUnit(e.target.value)}>
                  <option value="">The whole property</option>
                  {(units ?? []).map((u) => <option key={u.rmUnitId} value={String(u.rmUnitId)}>{u.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Why" htmlFor="own-why" optional>
              <input id="own-why" className="n-input" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
            </Field>
            {problem && <Alert tone="stop" role="alert">{problem}</Alert>}
            <div className="n-row end"><Button type="submit" variant="primary" busy={busy} disabled={!propertyId}>Mark as the company’s own</Button></div>
          </form>
        </CardBody>
      )}
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.key} stickyKey="own-marks" caption="The company’s own properties and units"
        empty={<Empty title="Nothing is marked as the company’s own">Mark the company’s own property or unit above, and every module leaves it out.</Empty>} />
      {ask && (
        <Confirm title={`Remove the mark on ${ask.rmUnitId != null ? `unit ${ask.unitName ?? ask.rmUnitId}` : ask.label}?`} confirmLabel="Remove" busy={busy}
          onClose={() => setAsk(null)}
          onConfirm={() => { const r = ask; setAsk(null); run(() => setModuleExclusion('all', r.propertyId, false, r.rmUnitId != null ? { rmUnitId: r.rmUnitId, name: r.unitName } : null)); }}>
          <p>It is counted again in every module from the next page you open or job that runs.</p>
        </Confirm>
      )}
    </Card>
  );
}
