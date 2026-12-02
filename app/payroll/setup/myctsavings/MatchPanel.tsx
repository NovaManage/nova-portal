'use client';

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { confirmCtsavingsMatches } from '@/lib/ctsavings-actions';
import { Hidden } from '@/components/Hidden';
import { Button, DataTable } from '@/components/ui';

/**
 * Each participant in the latest MyCTSavings export and the Fingercheck
 * employee they are. A match is proposed only where exactly one name fits;
 * An admin confirms it once and it is remembered by Participant ID.
 */
export default function MatchPanel({ data }: { data: any }) {
  const canConfirm = useCan('payroll.confirm_ctsavings', 'allow');
  const { run: act, busy } = useRun();
  const [pick, setPick] = useState<Record<string, string>>(() =>
    Object.fromEntries(data.participants.filter((p: any) => p.proposal).map((p: any) => [p.id, p.proposal.id])));
  const [only, setOnly] = useState(true);
  if (!data.participants.length) {
    return (
      <div className="n-card"><header className="n-card-head"><h2>Matches to Fingercheck</h2></header>
        <div className="n-card-body n-sub">No export uploaded yet. It is uploaded on each run, at Step 4 (Payroll Entry).</div></div>
    );
  }
  // Only a blank-ID participant can be matched here; one with an ID that is not in Fingercheck is shown, not matched.
  const open = data.participants.filter((p: any) => !p.match && !p.externalId);
  const shown = only ? open : data.participants;
  const ready = open.filter((p: any) => pick[p.id]);
  return (
    <div className="n-card">
      <header className="n-card-head">
        <h2>Matches to Fingercheck</h2>
        <div className="n-row">
          <span className={`n-badge ${open.length ? 'warn' : 'ok'}`}>{data.participants.length - open.length} of {data.participants.length} confirmed</span>
          <label className="n-check n-m0"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only unconfirmed</label>
        </div>
      </header>
      <div className="n-card-body n-sub">
        From the export uploaded {new Date(data.uploadedAt).toLocaleString('en-US', { timeZone: 'America/New_York',
          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. The External Payroll ID is the Fingercheck
        employee number and matches by itself. Only where it is blank is a name match proposed — where exactly one Fingercheck
        employee has the same last name and first name — and it counts once confirmed here. Nothing is guessed.
      </div>
      <DataTable<any> compact stickyKey="payroll.ctsavings.matches" caption="Matches to Fingercheck"
        rows={shown} rowKey={(p) => p.id}
        columns={[
          { key: 'name', label: 'Participant', render: (p) => <>{p.name} <span className="n-sub">#{p.id}</span></> },
          { key: 'status', label: 'Status' },
          { key: 'ratePct', label: 'Rate', kind: 'num', sortValue: (p) => (data.rateHidden ? null : p.ratePct ?? null),
            render: (p) => (data.rateHidden ? <Hidden /> : p.ratePct != null ? `${p.ratePct}%` : '') },
          { key: 'match', label: 'Fingercheck employee', sortValue: (p) => p.match?.name ?? (p.externalId ? `~${p.externalId}` : null),
            render: (p) => (p.match ? <><span className="n-badge ok">{p.match.name}</span>{' '}
              <span className="n-sub">{p.how === 'payroll_id' ? `by External Payroll ID ${p.externalId}` : 'confirmed by name'}</span></>
              : p.externalId ? <span className="n-badge stop">Not in Fingercheck: no active employee {p.externalId}</span> : (
              <select className="n-select" value={pick[p.id] ?? ''} disabled={!canConfirm} aria-label={`Fingercheck employee for ${p.name}`}
                onChange={(e) => setPick({ ...pick, [p.id]: e.target.value })}>
                <option value="">— not matched —</option>
                {data.employees.map((e: any) => <option key={e.id} value={e.id}>{e.name}{p.proposal?.id === e.id ? ' (proposed)' : ''}</option>)}
              </select>
            )) },
        ]} />
      {canConfirm && open.length > 0 && (
        <div className="n-card-body n-row">
          <Button variant="primary" disabled={busy || !ready.length}
            onClick={() => act(() => confirmCtsavingsMatches(ready.map((p: any) => ({ participantId: p.id, employeeId: pick[p.id] }))))}>
            Confirm {ready.length} match{ready.length === 1 ? '' : 'es'}</Button>
          {open.length - ready.length > 0 && <span className="n-sub">
            {open.length - ready.length} without a match stay flagged on the run.</span>}
        </div>
      )}
    </div>
  );
}
