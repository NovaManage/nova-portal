'use client';

import { useState, useEffect, useId } from 'react';
import { Hidden } from '@/components/Hidden';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { searchTenants, addCaseByHand } from '@/lib/collections-actions';
import { todayNY } from '@/lib/collections';
import { Alert, Button, Confirm, Drawer, Empty, Field, Icon, fmtMoney } from '@/components/ui';

/** Starts the process for a tenant the review missed, or that was left out and now should not be. */
/** `ntqFee`: the fee posted when the NTQ is issued (Collections setup), said in the confirmation; null when setup can't be read. */
export default function AddTenant({ ntqFee }: { ntqFee: number | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const path = usePathname();
  const id = useId();
  const [open, setOpen] = useState(false);
  // Opened from the "+ Add a tenant" button at the foot of the module menu (?add=1).
  useEffect(() => { if (params.get('add') === '1') setOpen(true); }, [params]);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [pick, setPick] = useState<any>(null);
  const [start, setStart] = useState<'ntq' | 'intake' | 'attorney'>('ntq');
  const [d, setD] = useState({ issued_on: '', served_on: '', quit_on: '' });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Issuing the NTQ or starting an intake writes to Rent Manager, so it is confirmed first (COL-01).
  const [sure, setSure] = useState(false);

  const reset = () => { if (params.get('add')) router.replace(path); setOpen(false); setQ(''); setRows(null); setPick(null); setStart('ntq'); setD({ issued_on: '', served_on: '', quit_on: '' }); setNote(''); setErr(null); };
  const search = async () => {
    setBusy(true); setErr(null);
    const r = await searchTenants(q); setBusy(false);
    if (!r.ok) setErr(r.error ?? 'The search did not work.'); else setRows(r.rows ?? []);
  };
  const add = async () => {
    setBusy(true); setErr(null);
    const r = await addCaseByHand({ location_id: pick.location_id, tenant_id: pick.tenant_id, start,
      issued_on: d.issued_on || undefined, served_on: d.served_on || undefined, quit_on: d.quit_on || undefined, note });
    setBusy(false);
    if (!r.ok) { setErr((r as any).error ?? 'The tenant was not added.'); return; }
    reset(); router.push(`/collections/cases/${r.caseId}`);
  };
  const ready = pick && note.trim().length >= 5 && (start !== 'attorney' || d.issued_on);
  if (!open) return null;

  return (
    <>
    <Drawer context="Collections" title="Add a tenant" onClose={reset} steps={['Find the tenant', 'Start the case']} at={pick ? 1 : 0}
      note={pick && start !== 'attorney' ? 'This writes to Rent Manager at once.' : undefined}
      footer={pick ? <><Button onClick={() => setPick(null)}>Back</Button>
        <Button variant="primary" disabled={!ready} busy={busy} onClick={() => (start === 'attorney' ? add() : setSure(true))}>{start === 'ntq' ? 'Add and issue the NTQ' : start === 'intake' ? 'Add as an attorney intake' : 'Add at the attorney'}</Button></>
        : <Button onClick={reset}>Cancel</Button>}>
      {err && <Alert tone="stop" title="That did not work.">{err}</Alert>}
      {!pick ? <>
        <p className="n-sub">For a tenant the monthly review missed, or one left out who now should not be.</p>
        <form className="n-row" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <div className="n-search n-grow"><Icon name="search" />
            <input className="n-input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tenant name" aria-label="Tenant name" /></div>
          <Button type="submit" variant="primary" disabled={q.trim().length < 2} busy={busy}>Search Rent Manager</Button>
        </form>
        {rows && (rows.length === 0 ? <Empty title="No tenant by that name.">Try the last name only.</Empty> : (
          <fieldset className="n-choices">
            <legend>{rows.length === 1 ? 'One tenant found: pick it to go on' : `${rows.length} tenants found: pick one to go on`}</legend>
            {/* Each pick is its own group: arrow keys would otherwise pick the next tenant and move on. */}
            {rows.map((r) => (
            <label key={`${r.location_id}:${r.tenant_id}`} className="n-choice">
              <span className="n-row between"><span><input type="radio" name={`${id}-tenant-${r.location_id}-${r.tenant_id}`} checked={false} onChange={() => setPick(r)} /><b>{r.name}</b></span><span className="n-tabular">{r.balance == null ? <Hidden /> : fmtMoney(r.balance)}</span></span>
              <small>{r.property}&nbsp;· {r.location_name}&nbsp;· RM #{r.display_id}&nbsp;· {r.status}</small>
            </label>))}</fieldset>
        ))}
      </> : <>
        <div className="n-stack tight"><b>{pick.name}</b><span className="n-sub">{pick.property}&nbsp;· {pick.location_name}&nbsp;· {pick.balance == null ? "" : `owes ${fmtMoney(pick.balance)}`}</span></div>
        <fieldset className="n-choices">
          <legend>Where does the case start?</legend>
          <label className="n-choice"><span><input type="radio" checked={start === 'ntq'} onChange={() => setStart('ntq')} /><b>Start a NTQ</b></span>
            <small>Issued in Rent Manager right away, and the NTQ letter is made, ready to print.</small></label>
          <label className="n-choice"><span><input type="radio" checked={start === 'intake'} onChange={() => setStart('intake')} /><b>Attorney intake</b></span>
            <small>Too involved for Nova’s own NTQ: the attorney does the whole process from the NTQ on. The eviction is started in Rent Manager; you fill out the intake from the case.</small></label>
          <label className="n-choice"><span><input type="radio" checked={start === 'attorney'} onChange={() => setStart('attorney')} /><b>Send to the attorney</b></span>
            <small>The NTQ is already done. Enter its dates; the case starts at the attorney file.</small></label>
        </fieldset>
        {start === 'attorney' && <div className="n-form-grid">
          <Field label="NTQ issued" htmlFor={`${id}-i`}><input id={`${id}-i`} className="n-input" type="date" max={todayNY()} value={d.issued_on} onChange={(e) => setD({ ...d, issued_on: e.target.value })} /></Field>
          <Field label="Served" optional htmlFor={`${id}-s`}><input id={`${id}-s`} className="n-input" type="date" max={todayNY()} value={d.served_on} onChange={(e) => setD({ ...d, served_on: e.target.value })} /></Field>
          <Field label="Quit date" optional hint="Only if it is not the usual 32 days." htmlFor={`${id}-q`}><input id={`${id}-q`} className="n-input" type="date" value={d.quit_on} onChange={(e) => setD({ ...d, quit_on: e.target.value })} /></Field>
        </div>}
        {/* An intake the attorney already started: its own dates, so its steps are due from them (owner, Nov 2026). */}
        {start === 'intake' && <div className="n-form-grid">
          <Field label="Started" optional hint="If the attorney started it before today." htmlFor={`${id}-si`}><input id={`${id}-si`} className="n-input" type="date" max={todayNY()} value={d.issued_on} onChange={(e) => setD({ ...d, issued_on: e.target.value })} /></Field>
          <Field label="Served" optional htmlFor={`${id}-ss`}><input id={`${id}-ss`} className="n-input" type="date" max={todayNY()} value={d.served_on} onChange={(e) => setD({ ...d, served_on: e.target.value })} /></Field>
        </div>}
        <Field label="Why" htmlFor={`${id}-w`} hint="Required. Kept on the case.">
          <textarea id={`${id}-w`} className="n-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is this tenant added by hand?" /></Field>
      </>}
    </Drawer>
    {/* After the drawer, so it is the top dialog: Escape and Tab belong to it. */}
    {sure && pick && <Confirm
      title={start === 'ntq' ? (pick.balance == null ? `Issue the NTQ for ${pick.name}` : `Issue the NTQ for ${pick.name}, ${fmtMoney(pick.balance)} owed`) : `Start ${pick.name} as an attorney intake`}
      confirmLabel={start === 'ntq' ? (ntqFee != null ? `Add, issue the NTQ and post ${fmtMoney(ntqFee)}` : 'Add and issue the NTQ') : 'Add as an attorney intake'} busy={busy}
      onClose={() => setSure(false)} onConfirm={async () => { setSure(false); await add(); }}>
      <p>{start === 'ntq'
        ? `This starts the eviction in Rent Manager at Notice To Quit, posts the ${ntqFee != null ? `${fmtMoney(ntqFee)} ` : ''}NTQ fee and a note on the tenant, and makes the letter, ready to print.`
        : 'This starts the eviction in Rent Manager and leaves the NTQ and the case to the attorney.'}</p>
    </Confirm>}
    </>
  );
}
