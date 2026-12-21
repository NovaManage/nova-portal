'use client';

import { useState } from 'react';
import { setModuleExclusion } from '@/lib/module-exclusion-actions';
import { useRun } from '@/lib/useRun';
import { Button, Card, CardHead, Confirm, DataTable, Empty, type Column } from '@/components/ui';

export type LeftOutRow = { key: string; propertyId: string; label: string; rmUnitId: number | null; unitName: string | null };

/**
 * What Collections leaves out one property or unit at a time (module_exclusions, module 'collections'),
 * with a way to bring each back (owner, Dec 21 2026: a condo unit the company neither owns nor manages,
 * where it only collects an HOA fee and cannot issue an NTQ). A unit is left out from the review with
 * "Leave the unit out…"; this is where it is seen and brought back.
 */
export default function LeftOut({ rows, canEdit }: { rows: LeftOutRow[]; canEdit: boolean }) {
  const { run, busy } = useRun();
  const [ask, setAsk] = useState<LeftOutRow | null>(null);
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
        sub="Never listed on the review day, such as a condo unit the company neither owns nor manages. Left out from the review with “Leave the unit out…”." />
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.key} stickyKey="collections-left-out" caption="Properties and units left out of Collections"
        empty={<Empty title="No unit is left out">A unit left out from the review with “Leave the unit out…” is listed here.</Empty>} />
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
