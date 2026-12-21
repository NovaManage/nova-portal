'use client';

import { useState } from 'react';
import { setModuleExclusion, unitsOf } from '@/lib/module-exclusion-actions';
import { useRun } from '@/lib/useRun';
import { Alert, Button, Card, CardBody, CardHead, Confirm, DataTable, Empty, Field, type Column } from '@/components/ui';

export type LeftOutRow = { key: string; propertyId: string; label: string; rmUnitId: number | null; unitName: string | null };

/**
 * Units Collections leaves out (module_exclusions, module 'collections'), set and brought back only here
 * (owner, Dec 21 2026: a condo unit the company neither owns nor manages, where it only collects the HOA fee
 * and cannot issue an NTQ, came up on every review; "only in Setup", not on the review). The review's read
 * leaves the unit out from its next run (`unitLeftOut`).
 */
export default function LeftOut({ rows, choices, canEdit }: { rows: LeftOutRow[]; choices: Array<{ id: string; label: string }>; canEdit: boolean }) {
  const { run, busy } = useRun();
  const [propertyId, setPropertyId] = useState('');
  const [units, setUnits] = useState<Array<{ rmUnitId: number; name: string }> | null>(null);
  const [unit, setUnit] = useState('');
  const [why, setWhy] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, setAsk] = useState<LeftOutRow | null>(null);

  const pick = async (id: string) => {
    setPropertyId(id); setUnit(''); setUnits(null); setProblem(null);
    if (!id) return;
    const r = await unitsOf(id, 'collections');
    if (r.ok === true) setUnits(r.units); else setProblem(r.error);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = units?.find((x) => String(x.rmUnitId) === unit);
    if (!u) return;
    const r = await run(() => setModuleExclusion('collections', propertyId, true, { rmUnitId: u.rmUnitId, name: u.name }, why));
    if (r?.ok) { setPropertyId(''); setUnits(null); setUnit(''); setWhy(''); }
  };

  const what = (r: LeftOutRow) => (r.rmUnitId != null ? `Unit ${r.unitName ?? r.rmUnitId}` : 'The whole property, with its parts');
  const columns: Column<LeftOutRow>[] = [
    { key: 'label', label: 'Property', render: (r) => <span className="n-strong">{r.label}</span> },
    { key: 'unitName', label: 'Left out', sortValue: (r) => r.unitName ?? '', render: what },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (r) => (
      <Button size="sm" variant="ghost" disabled={busy || !canEdit} onClick={() => setAsk(r)}>Bring back</Button>
    ) },
  ];
  return (
    <Card aria-labelledby="left-out-h">
      <CardHead id="left-out-h" title="Units left out" level={3}
        sub="Never listed on the review day, whatever they owe, such as a condo unit the company neither owns nor manages." />
      {canEdit && (
        <CardBody>
          <form className="n-stack" onSubmit={submit}>
            <div className="n-form-grid">
              <Field label="Property" htmlFor="left-out-property">
                <select id="left-out-property" className="n-select" required value={propertyId} disabled={busy} onChange={(e) => pick(e.target.value)}>
                  <option value="">Pick a property…</option>
                  {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
              <Field label="Unit" htmlFor="left-out-unit" hint={units && !units.length ? 'Rent Manager has no units read for it yet.' : undefined}>
                <select id="left-out-unit" className="n-select" required value={unit} disabled={busy || !units?.length} onChange={(e) => setUnit(e.target.value)}>
                  <option value="">Pick a unit…</option>
                  {(units ?? []).map((u) => <option key={u.rmUnitId} value={String(u.rmUnitId)}>{u.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Why" htmlFor="left-out-why" optional>
              <input id="left-out-why" className="n-input" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
            </Field>
            {problem && <Alert tone="stop" role="alert">{problem}</Alert>}
            <div className="n-row end"><Button type="submit" variant="primary" busy={busy} disabled={!unit}>Leave the unit out</Button></div>
          </form>
        </CardBody>
      )}
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.key} stickyKey="collections-left-out" caption="Units left out of Collections"
        empty={<Empty title="No unit is left out">{canEdit ? 'Pick a property and unit above to leave it out of the review.' : 'Every unit is read on the review day.'}</Empty>} />
      {ask && (
        <Confirm title={`Bring ${ask.rmUnitId != null ? `unit ${ask.unitName ?? ask.rmUnitId} of ${ask.label}` : ask.label} back into Collections?`}
          confirmLabel="Bring back" busy={busy} onClose={() => setAsk(null)}
          onConfirm={() => { const r = ask; setAsk(null); run(() => setModuleExclusion('collections', r.propertyId, false, r.rmUnitId != null ? { rmUnitId: r.rmUnitId, name: r.unitName } : null)); }}>
          <p>It is listed again on the next review day when it owes.</p>
        </Confirm>
      )}
    </Card>
  );
}
