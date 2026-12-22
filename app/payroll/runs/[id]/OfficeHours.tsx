'use client';

import { useState } from 'react';
import { Badge, Button, DataTable, Drawer as Modal } from '@/components/ui';
import { dayWords } from '@/lib/dates';
import { WithHidden } from '@/components/Hidden';
import { officeKey, parseOfficeDecision } from '@/lib/payroll-engine';
import { decideOfficeHours } from '@/lib/payroll-run-actions';

type Group = { key: string; employee: string; code: string; days: { key: string; date: string; hours: number }[];
  hours: number; decision: { billAs: string | null; note: string } | null };

/**
 * Contractor hours punched at Nova's own office (owner, Dec 22 2026). The office is in an owner's
 * building, so its code used to bill that owner. They are on no bill until someone says what the work
 * was and who pays: a unit's owner, or Nova itself. One row per person and decision.
 */
export default function OfficeHours({ runId, lines, adjustments, canEdit, act, busy }: any) {
  const [deciding, setDeciding] = useState<Group | null>(null);
  const kept = new Map<string, string>((adjustments ?? []).filter((a: any) => a.kind === 'office_unit').map((a: any) => [a.key, a.value]));
  const groups = new Map<string, Group>();
  for (const l of lines) {
    const id = officeKey(l);
    const decision = parseOfficeDecision(kept.get(id));
    const k = [l.employee, l.code, decision ? `${decision.billAs ?? ''}|${decision.note}` : 'open'].join('|');
    const g = groups.get(k) ?? { key: k, employee: l.employee, code: l.code, days: [], hours: 0, decision };
    const day = g.days.find((d) => d.key === id);
    if (day) day.hours += l.hours; else g.days.push({ key: id, date: l.date, hours: l.hours });
    g.hours += l.hours;
    groups.set(k, g);
  }
  const rows = [...groups.values()].sort((a, b) => Number(Boolean(a.decision)) - Number(Boolean(b.decision)) || a.employee.localeCompare(b.employee));
  const open = rows.filter((g) => !g.decision).length;

  return (
    <div className={`n-card${open ? ' stop' : ''}`}>
      <header className="n-card-head"><h2>Contractor hours at Nova’s office</h2></header>
      <div className="n-card-body">
        <p className="n-sub n-measure n-m0">
          The office is not a unit Nova renovates, so these hours are not billed to the building’s owner.
          Say what the work was and who pays for it. If the job on the punch is simply wrong, correct it in Fingercheck and pull again.
        </p>
      </div>
      <DataTable<Group> stickyKey="payroll.run.office" caption="Contractor hours at Nova’s office" rows={rows} rowKey={(g) => g.key}
        columns={[
          { key: 'employee', label: 'Contractor' },
          { key: 'days', label: 'Days', sortValue: (g) => g.days[0].date,
            render: (g) => <span className="n-sub">{g.days.map((d) => dayWords(d.date, { year: false })).join(', ')}</span> },
          { key: 'hours', label: 'Hours', kind: 'num', render: (g) => g.hours.toFixed(2) },
          { key: 'decision', label: 'Who pays', sortValue: (g) => (g.decision ? g.decision.billAs ?? 'Nova' : ''),
            render: (g) => (!g.decision ? <Badge tone="stop">Not decided</Badge>
              : g.decision.billAs ? <>Owner of <span className="n-mono">{g.decision.billAs}</span></> : 'Nova, billed to nobody') },
          { key: 'note', label: 'What the work was', sortValue: (g) => g.decision?.note ?? '',
            render: (g) => <WithHidden text={g.decision?.note ?? ''} /> },
          { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (g) => canEdit && (g.decision
            ? <Button size="sm" disabled={busy} onClick={() => act(() => decideOfficeHours(runId, g.days.map((d) => d.key), null))}>Take back</Button>
            : <Button size="sm" variant="primary" disabled={busy} onClick={() => setDeciding(g)}>Decide…</Button>) },
        ]} />
      {deciding && <Decide group={deciding} busy={busy} onClose={() => setDeciding(null)}
        onSave={async (keys, decision) => { const r = await act(() => decideOfficeHours(runId, keys, decision)); if (r.ok) setDeciding(null); }} />}
    </div>
  );
}

function Decide({ group, busy, onClose, onSave }: { group: Group; busy: boolean; onClose: () => void;
  onSave: (keys: string[], decision: { billAs: string | null; note: string }) => void }) {
  const [days, setDays] = useState(() => new Set(group.days.map((d) => d.key)));
  const [payer, setPayer] = useState<'owner' | 'nova' | null>(null);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const ready = days.size > 0 && note.trim() && (payer === 'nova' || (payer === 'owner' && code.trim()));
  return (
    <Modal title={`${group.employee}: hours at Nova’s office`} onClose={onClose}>
      <form className="n-stack" onSubmit={(e) => { e.preventDefault(); if (ready) onSave([...days], { billAs: payer === 'owner' ? code.trim() : null, note }); }}>
        <div className="n-field" role="group" aria-labelledby="office-days">
          <label id="office-days">Days this is for</label>
          <div className="n-checks">
            {group.days.map((d) => (
              <label key={d.key} className="n-check">
                <input type="checkbox" checked={days.has(d.key)} onChange={(e) => {
                  const next = new Set(days);
                  if (e.target.checked) next.add(d.key); else next.delete(d.key);
                  setDays(next);
                }} />
                {dayWords(d.date, { weekday: true, year: false })}: {d.hours.toFixed(2)} hours
              </label>
            ))}
          </div>
        </div>
        <div className="n-field">
          <label htmlFor="office-note">What the work was</label>
          <textarea id="office-note" className="n-textarea" rows={3} required maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="n-field" role="radiogroup" aria-labelledby="office-payer">
          <label id="office-payer">Who pays for it</label>
          <div className="n-checks">
            <label className="n-check"><input type="radio" name="payer" checked={payer === 'owner'} onChange={() => setPayer('owner')} />
              A property owner</label>
            <label className="n-check"><input type="radio" name="payer" checked={payer === 'nova'} onChange={() => setPayer('nova')} />
              Nova: it was work for the office, so nobody is billed</label>
          </div>
        </div>
        {payer === 'owner' && (
          <div className="n-field">
            <label htmlFor="office-code">Code of the unit or property the work was for</label>
            <input id="office-code" className="n-input n-tabular" required value={code} onChange={(e) => setCode(e.target.value)} />
            <div className="n-sub">The owner is billed under this code. Codes are on Payroll setup, under Properties &amp; codes.</div>
          </div>
        )}
        <div className="n-row end">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !ready}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
