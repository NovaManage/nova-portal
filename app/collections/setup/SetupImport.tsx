'use client';

import { useState } from 'react';
import { useRun, type Res } from '@/lib/useRun';
import { importSheetNow, importSheetRowAs, skipSheetRow, searchTenants } from '@/lib/collections-actions';
import { Button, Card, CardBody, CardHead, Disclosure, Empty, Figures, LinkButton } from '@/components/ui';

const LABEL: Record<string, string> = { imported: 'Imported', unmatched: 'To match by hand', pending: 'Waiting', duplicate: 'Duplicates', skipped: 'Left out' };

/** The Eviction Status sheet's rows in the portal, and the few a person has to match. */
export default function SetupImport({ counts, rows, canImport }: {
  counts: Record<string, number>; rows: any[]; canImport: boolean;
}) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const shown = Object.entries(LABEL).filter(([k]) => counts[k]);
  return (
    <Card clip>
      <CardHead title="Eviction Status sheet" sub="Every row of the sheet (Nova South, Carriage-Regency, SBM Portfolio and the Stipulation tab) brought into the portal, matched to its tenant in Rent Manager. Nothing is written to Rent Manager."
        actions={<>
          {canImport && (counts.pending ?? 0) > 0 && <Button variant="primary" busy={busy} onClick={() => run(importSheetNow)}>{busy ? 'Importing (a few minutes)…' : 'Import the waiting rows'}</Button>}
          <LinkButton variant="ghost" href="/collections/court">Open Legal cases →</LinkButton></>} />
      <CardBody>
        <div className="n-stack">
          {shown.length ? <Figures label="The sheet’s rows" items={shown.map(([k, l]) => ({ label: l, value: counts[k] }))} /> : <Empty title="No rows from the sheet." />}
          {rows.length > 0 && <p className="n-sub">These rows could not be matched with confidence. Find the tenant, or leave the row out.</p>}
        </div>
      </CardBody>
      {rows.map((r) => <Unmatched key={r.id} r={r} canImport={canImport} busy={busy} run={run} />)}
    </Card>
  );
}

function Unmatched({ r, canImport, busy, run }: { r: any; canImport: boolean; busy: boolean; run: any }) {
  const [q, setQ] = useState(String(r.cells?.[1] ?? '').split(/\s+/).pop() ?? '');
  const [hits, setHits] = useState<any[] | null>(null);
  const [looking, setLooking] = useState(false);
  const find = async () => { setLooking(true); const x = await searchTenants(q, true); setHits(x.rows ?? []); setLooking(false); };
  return (
    <Disclosure row summary={<span className="n-stack tight n-grow"><span className="n-strong">{r.cells?.[1]}</span>
      <span className="n-sub">{r.cells?.[0]}&nbsp;· {r.tab}, row {r.row_no}{r.cells?.[2] ? `\u00a0· sent ${r.cells[2]}` : ''}{r.note ? `\u00a0· ${r.note}` : ''}</span></span>}>
      {canImport ? <div className="n-stack tight">
        <form className="n-row" onSubmit={(e) => { e.preventDefault(); find(); }}>
          <input className="n-input sm auto" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tenant name" />
          <Button size="sm" type="submit" busy={looking}>Find the tenant</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => skipSheetRow(r.id))}>Leave this row out</Button>
        </form>
        {hits && (hits.length === 0 ? <p className="n-sub">No one found. Try the last name only.</p>
          : hits.map((h) => (
            <Button key={`${h.location_id}:${h.tenant_id}`} size="sm" variant="ghost" disabled={busy}
              onClick={() => run(() => importSheetRowAs(r.id, h.location_id, h.tenant_id))}>
              {h.name}&nbsp;· {h.location_name}&nbsp;· {h.property}&nbsp;· {h.status}&nbsp;· #{h.display_id}</Button>)))}
      </div> : <p className="n-sub">Only someone who may import the sheet can match it.</p>}
    </Disclosure>
  );
}
