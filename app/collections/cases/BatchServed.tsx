'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { proposeServedBatch, attachServedPart } from '@/lib/collections-actions';
import { Alert, Badge, Button, DataTable, Drawer, DropZone, Icon, RowToggle, fmtDate, type Column } from '@/components/ui';
import { caseMatchesSearch } from '@/lib/collections-batch-parts';

type Row = {
  pages: number[]; tenant_name: string | null; address: string | null; served_on: string | null; quit_on: string | null;
  is_ntq: boolean; signed: boolean; marshal_return: boolean; problems: string;
  case_id: string | null; case_name: string | null; why: string;
  pick: string; q?: string; state?: 'working' | 'done' | 'error'; msg?: string; mismatch?: string; anyway?: string;
};

const pg = (p: number[]) => p.length === 1 ? `p. ${p[0]}` : `pp. ${p[0]}–${p[p.length - 1]}`;

/**
 * Served NTQs back from the marshal in one PDF: the portal reads which pages are
 * whose, proposes the case for each, and, once a person agrees, splits the
 * file, attaches each part to its case and posts it to Rent Manager.
 */
export default function BatchServed() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<'idle' | 'reading' | 'review' | 'attaching' | 'finished'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const [pages, setPages] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [cases, setCases] = useState<{ id: string; name: string; unit: string | null; property_short: string | null }[]>([]);
  /* The file as uploaded, kept in the browser so a row's pages can be shown before anything is
     attached: cut the same way the server cuts them, from the same file, so what is seen is what goes. */
  const file = useRef<File | null>(null);
  const [seen, setSeen] = useState<{ i: number; url: string | null; error?: string } | null>(null);
  // One part is shown at a time; the one before is let go so a long batch does not hold every part in memory.
  useEffect(() => () => { if (seen?.url) URL.revokeObjectURL(seen.url); }, [seen?.url]);

  const showPages = async (i: number, pages: number[]) => {
    if (seen?.i === i) { setSeen(null); return; }
    setSeen({ i, url: null });
    try {
      if (!file.current) throw new Error('The uploaded file is no longer here; upload it again.');
      const { PDFDocument } = await import('pdf-lib');
      const src = await PDFDocument.load(await file.current.arrayBuffer(), { ignoreEncryption: true });
      const out = await PDFDocument.create();
      for (const p of await out.copyPages(src, pages.map((n) => n - 1))) out.addPage(p);
      const url = URL.createObjectURL(new Blob([await out.save() as BlobPart], { type: 'application/pdf' }));
      setSeen((s) => (s?.i === i ? { i, url } : (URL.revokeObjectURL(url), s)));
    } catch (e: any) {
      setSeen((s) => (s?.i === i ? { i, url: null, error: String(e?.message ?? e) } : s));
    }
  };

  const start = async (file_: File) => {
    setErr(null); setStage('reading');
    try {
      const p = `batches/${Date.now()}.pdf`;
      const { error } = await supabaseBrowser().storage.from('collections-docs').upload(p, file_, { contentType: 'application/pdf' });
      if (error) throw new Error(error.message);
      const r = await proposeServedBatch(p);
      if (!r.ok) throw new Error(r.error ?? 'Could not read the PDF.');
      file.current = file_; setSeen(null);
      setPath(p); setPages(r.pages ?? 0); setCases(r.cases ?? []);
      setRows((r.groups ?? []).map((g: any) => ({ ...g, pick: g.case_id ?? '' })));
      setStage('review');
    } catch (e: any) { setErr(String(e?.message ?? e)); setStage('idle'); }
    finally { if (input.current) input.current.value = ''; }
  };

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const attachOne = async (i: number, r: Row) => {
    set(i, { state: 'working', msg: undefined });
    const res = await attachServedPart(path, r.pages, r.pick, r, r.mismatch ? r.anyway : undefined);
    set(i, res.ok ? { state: 'done', msg: res.message, mismatch: undefined } : { state: 'error', msg: (res as any).error, mismatch: (res as any).mismatch });
  };
  const attachAll = async () => {
    setStage('attaching');
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.pick || r.state === 'done') continue;
      await attachOne(i, r);
    }
    setStage('finished');
    router.refresh();
  };
  const close = () => { setStage('idle'); setRows([]); setErr(null); setSeen(null); file.current = null; router.refresh(); };
  const chosen = rows.filter((r) => r.pick && r.state !== 'done').length;
  const busy = stage === 'reading' || stage === 'attaching';

  const cols: Column<Row & { i: number }>[] = [
    { key: 'pages', label: 'Pages', sortValue: (r) => r.pages[0], render: (r) => <RowToggle open={seen?.i === r.i} className="n-mono"
        aria-label={`${seen?.i === r.i ? 'Hide' : 'See'} ${pg(r.pages)}`} onClick={() => showPages(r.i, r.pages)}>{pg(r.pages)}</RowToggle> },
    { key: 'tenant_name', label: 'On the page', render: (r) => r.is_ntq ? <div className="n-stack tight">
        <span className="n-strong">{r.tenant_name ?? 'Name not readable'}</span>
        <span className="n-sub">{r.address ?? 'Address not readable'}{r.served_on ? `\u00a0· served ${fmtDate(r.served_on)}` : ''}</span>
        <span className="n-row"><Badge tone={r.signed ? 'ok' : 'stop'}>{r.signed ? 'Signed' : 'Not signed'}</Badge>
          <Badge tone={r.marshal_return ? 'ok' : 'stop'}>{r.marshal_return ? 'Marshal’s return' : 'No return of service'}</Badge></span>
        {r.problems && <span className="n-sub">{r.problems}</span>}</div>
      /* The reader's own reason often just repeats "not an NTQ"; say it once. */
      : <span className="n-sub">Not a notice{r.problems && !/not an? (ntq|notice)/i.test(r.problems) ? `: ${r.problems}` : ''}</span> },
    { key: 'pick', label: 'Case', sortValue: (r) => cases.find((c) => c.id === r.pick)?.name ?? '', render: (r) => {
      /* What the portal could not match is found by hand: the search narrows this row's list to the
         cases whose name, property or unit hold every word typed. The case already chosen stays listed. */
      const searching = !r.case_id && r.state !== 'done';
      const shown = searching && r.q ? cases.filter((c) => c.id === r.pick || caseMatchesSearch(c, r.q!)) : cases;
      const found = r.q ? cases.filter((c) => caseMatchesSearch(c, r.q!)).length : 0;
      return <div className="n-stack tight">
        {searching && <div className="n-search"><Icon name="search" />
          <input className="n-input sm" type="search" value={r.q ?? ''} disabled={busy} placeholder="Find a case: name, property or unit"
            aria-label={`Find a case for ${pg(r.pages)}`} onChange={(e) => {
              const q = e.target.value;
              const hits = cases.filter((c) => caseMatchesSearch(c, q));
              // One case left: chosen for the person, who still sees it (and its pages) before attaching.
              set(r.i, { q, ...(q.trim() && hits.length === 1 ? { pick: hits[0].id, state: undefined, msg: undefined, mismatch: undefined } : {}) });
            }} /></div>}
        <select className="n-select sm" value={r.pick} disabled={busy || r.state === 'done'} aria-label={`Case for ${pg(r.pages)}`}
          onChange={(e) => set(r.i, { pick: e.target.value, state: undefined, msg: undefined, mismatch: undefined })}>
          <option value="">Skip these pages</option>
          {shown.map((c) => <option key={c.id} value={c.id}>{c.name}&nbsp;· {c.property_short} {c.unit}</option>)}
        </select>
        {searching && r.q?.trim() ? <span className="n-sub">{found === 0 ? 'No case waiting for its served NTQ matches that.' : `${found} case${found === 1 ? '' : 's'} match${found === 1 ? 'es' : ''}.`}</span> : null}
        {!r.pick && r.is_ntq && <span className="n-sub">{r.why}</span>}</div>;
    } },
    { key: 'state', label: 'Result', render: (r) => r.state === 'working' ? <span className="n-sub">Working…</span>
      : r.state === 'done' ? <Badge tone="ok">{r.msg ?? 'Attached'}</Badge>
      : r.state === 'error' ? <div className="n-stack tight"><span className="n-sub">{r.msg}</span>
          {r.mismatch && <><input className="n-input sm" placeholder="Why it is this tenant (to attach anyway)" value={r.anyway ?? ''} aria-label="Why it is this tenant"
            onChange={(e) => set(r.i, { anyway: e.target.value })} />
            <Button size="sm" variant="ghost" disabled={busy || (r.anyway ?? '').trim().length < 5} onClick={() => attachOne(r.i, rows[r.i])}>Attach anyway</Button></>}</div>
      : '' },
  ];

  return (
    <>
      <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && start(e.target.files[0])} />
      <DropZone what="the served NTQs" disabled={stage === 'reading'} onFile={start}>
        <Button busy={stage === 'reading'} onClick={() => input.current?.click()}>
          {stage === 'reading' ? 'Reading the PDF (a minute)…' : 'Upload served NTQs (one PDF)'}</Button>
      </DropZone>
      {err && <Alert tone="stop" title="The PDF was not read.">{err}</Alert>}

      {(stage === 'review' || stage === 'attaching' || stage === 'finished') && (
        <Drawer wide context={`Served NTQs\u00a0· ${pages} page${pages === 1 ? '' : 's'}`} title="Match each served NTQ to its case" onClose={close}
          steps={['Read the PDF', 'Match pages to cases', 'Attach and post to Rent Manager']} at={stage === 'finished' ? 3 : stage === 'attaching' ? 2 : 1}
          note="Each part is checked against its case before it is posted."
          footer={stage === 'finished'
            ? <Button variant="primary" onClick={close}>Done</Button>
            : <><Button disabled={busy} onClick={close}>Cancel</Button>
                <Button variant="primary" busy={stage === 'attaching'} disabled={!chosen} onClick={attachAll}>
                  {stage === 'attaching' ? 'Attaching and posting to Rent Manager…' : `Attach ${chosen} and post to Rent Manager`}</Button></>}>
          <p className="n-sub">Each tenant’s pages, as the portal read them, and the case they go to. Open a row’s pages to see exactly what will be attached. Change a case if it is wrong, or find one for pages the portal could not match; a case that already has its served NTQ uploaded is skipped and cannot be chosen; choose “Skip these pages” to leave them out. Each part is attached to its case and posted to the tenant in Rent Manager.</p>
          <DataTable columns={cols} rows={rows.map((r, i) => ({ ...r, i }))} rowKey={(r) => String(r.i)} stickyKey="coll.batch" caption="Served NTQs in the PDF"
            expanded={(r) => seen?.i !== r.i ? null : <div className="n-stack">
              {seen.error ? <Alert tone="stop" title="The pages could not be shown.">{seen.error}</Alert>
                : seen.url ? <>
                  <span className="n-sub">{r.pick ? <>These pages go to <span className="n-strong">{cases.find((c) => c.id === r.pick)?.name}</span>.</> : 'These pages are skipped.'}
                    &nbsp;<a className="n-link" href={seen.url} target="_blank" rel="noreferrer">Open in a new tab</a></span>
                  <iframe className="n-docframe" title={`${pg(r.pages)} of the batch`} src={`${seen.url}#toolbar=0&view=FitH`} /></>
                : <span className="n-skel block doc" aria-hidden="true" />}
            </div>} />
        </Drawer>
      )}
    </>
  );
}
