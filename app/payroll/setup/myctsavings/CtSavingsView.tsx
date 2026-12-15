'use client';

import { todayNY } from '@/lib/dates';
import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { setPayrollSetting, addCtSavingsEntry } from '@/lib/payroll-review-actions';
import { Hidden, WithHidden } from '@/components/Hidden';
import { Button, CardHead, Count, DataTable, DL, Empty, Field, SetupCard, fmtDate, fmtDateTime, fmtMoney, orNotSet } from '@/components/ui';

/* The rate and the flat amount are fields of their own: one taken out for this person
   (lib/permissions/redact) says Hidden, never blank. */
const contribution = (r: any) => {
  const h = (k: string) => r.__hidden?.includes(k);
  if (r.contribution_pct != null) return `${Number(r.contribution_pct)}%`;
  if (r.flat_amount != null) return fmtMoney(r.flat_amount);
  return h('contribution_pct') || h('flat_amount') ? <Hidden /> : '';
};

/** Sorted as a number: a percentage first, then a flat amount; a hidden one sorts with the empty. */
const contributionSort = (r: any) =>
  (r.contribution_pct != null ? Number(r.contribution_pct) : r.flat_amount != null ? 1000 + Number(r.flat_amount) : null);

const STATUS: Record<string, string> = { enrolled: 'Enrolled', opted_out: 'Opted out', not_eligible: 'Not eligible' };
const today = () => todayNY();

export default function CtSavingsView({ people, code, roster }: any) {
  // The deduction code is a payroll setting; the roster entries are MyCTSavings confirmations.
  const canSettings = useCan('payroll.manage_settings', 'allow');
  const canRoster = useCan('payroll.confirm_ctsavings', 'allow');
  const canPct = useCan('payroll.people.payroll_ctsavings_roster.contribution_pct', 'edit');
  const canFlat = useCan('payroll.people.payroll_ctsavings_roster.flat_amount', 'edit');
  const { run: act, busy } = useRun();
  const [c, setC] = useState(code);
  const blank = { employeeId: '', status: 'enrolled', pct: '', flat: '', effective: today(), note: '' };
  const [f, setF] = useState<any>(blank);

  // Each person's current entry: the latest by effective date, then by when it was entered.
  const current = new Map<string, any>();
  for (const r of [...roster].sort((a: any, b: any) => String(a.effective_date).localeCompare(String(b.effective_date))
    || String(a.entered_at).localeCompare(String(b.entered_at)))) {
    if (r.effective_date <= today()) current.set(r.employee_id, r);
  }

  return (
    <>
      {/* The two forms keep a form's width (side by side on a wide screen, each at reading width), so a
          short code and a note are not drawn as fields a screen wide; the roster tables below take the width. */}
      <div className="n-form-page n-form-cols">
      <SetupCard id="cts-code" title="Deduction code" sub="The Fingercheck deduction that is MyCTSavings." canEdit={canSettings} word={code ? 'Edit' : 'Add'}
        dirty={c !== code} onCancel={() => setC(code)} onSave={() => setPayrollSetting('ctsavings_code', c)}
        view={<div className="n-stack n-small">
            <p className="n-m0 n-measure">
              The Fingercheck deduction that is MyCTSavings. On the Oct 14 checks the only retirement
              deduction was <span className="n-tabular">401KP</span> (code type K1): 30 people, $2,709.96.
              More than one code can go here, separated by commas, so a payroll that ran under an
              older code still reads back right. Any code beginning <span className="n-tabular">401</span>
              {' '}or <span className="n-tabular">ROTH</span> is counted as the plan whether it is listed
              here or not — so moving to a Roth 401(k) needs nothing added. A garnishment or a
              child-support order is never counted.
            </p>
            <DL items={[{ label: 'MyCTSavings deduction code', value: orNotSet(code), mono: true }]} />
          </div>}>
        <div className="n-stack n-small">
            <p className="n-m0 n-measure">
              The Fingercheck deduction that is MyCTSavings. On the Oct 14 checks the only retirement
              deduction was <span className="n-tabular">401KP</span> (code type K1): 30 people, $2,709.96.
              More than one code can go here, separated by commas, so a payroll that ran under an
              older code still reads back right. Any code beginning <span className="n-tabular">401</span>
              {' '}or <span className="n-tabular">ROTH</span> is counted as the plan whether it is listed
              here or not — so moving to a Roth 401(k) needs nothing added. A garnishment or a
              child-support order is never counted.
            </p>
          <Field label="MyCTSavings deduction code" htmlFor="cts-code">
            <input id="cts-code" className="n-input auto n-tabular" value={c} onChange={(e) => setC(e.target.value)} />
          </Field>
        </div>
      </SetupCard>

      {canRoster && (
        <div className="n-card">
          <header className="n-card-head"><h2>Record a change</h2></header>
          <div className="n-card-body n-toolbar-form">
            <div className="n-field">
              <label htmlFor="cts-emp">Employee</label>
              <select id="cts-emp" className="n-select" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
                <option value="">— pick —</option>
                {people.map((p: any) => <option key={p.id} value={p.id}>{p.name}{p.number ? ` (${p.number})` : ''}</option>)}
              </select>
            </div>
            <div className="n-field">
              <label htmlFor="cts-status">Status</label>
              <select id="cts-status" className="n-select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {f.status === 'enrolled' && <>
              {canPct && <div className="n-field">
                <label htmlFor="cts-pct">Contribution %</label>
                <input id="cts-pct" className="n-input money narrow" value={f.pct}
                  onChange={(e) => setF({ ...f, pct: e.target.value, flat: e.target.value ? '' : f.flat })} />
              </div>}
              {canFlat && <div className="n-field">
                <label htmlFor="cts-flat">{canPct ? 'or flat $' : 'Flat $'}</label>
                <input id="cts-flat" className="n-input money narrow" value={f.flat}
                  onChange={(e) => setF({ ...f, flat: e.target.value, pct: e.target.value ? '' : f.pct })} />
              </div>}
            </>}
            <div className="n-field">
              <label htmlFor="cts-eff">Effective</label>
              <input id="cts-eff" className="n-input" type="date" value={f.effective}
                onChange={(e) => setF({ ...f, effective: e.target.value })} />
            </div>
            <div className="n-field">
              <label htmlFor="cts-note">Note</label>
              <input id="cts-note" className="n-input" value={f.note}
                onChange={(e) => setF({ ...f, note: e.target.value })} />
            </div>
            <Button variant="primary" disabled={busy || !f.employeeId}
              onClick={async () => { const r = await act(() => addCtSavingsEntry(f)); if (r.ok) setF(blank); }}>
              Record</Button>
          </div>
        </div>
      )}
      </div>

      <div className="n-card">
        <CardHead title={<>Now {current.size > 0 && <Count n={current.size} tone="quiet" />}</>} />
        <DataTable<any> compact stickyKey="payroll.ctsavings.now" caption="On the roster now"
          rows={[...current.values()]} rowKey={(r) => r.id} defaultSort={{ key: 'employee_name', dir: 'asc' }}
          empty={<Empty title="Nobody on the roster yet">The roster fills from the MyCTSavings export uploaded on a run (Step 4), or from Record a change.</Empty>}
          columns={[
            { key: 'employee_name', label: 'Employee' },
            { key: 'status', label: 'Status', sortValue: (r) => STATUS[r.status], render: (r) => STATUS[r.status] },
            { key: 'contribution', label: 'Contribution', sortValue: contributionSort, render: (r) => contribution(r) },
            { key: 'effective_date', label: 'Since', kind: 'date', render: (r: any) => fmtDate(r.effective_date) },
            { key: 'note', label: 'Note', render: (r) => <WithHidden text={r.note} /> },
          ]} />
      </div>

      <div className="n-card">
        <CardHead title={<>History {roster.length > 0 && <Count n={roster.length} tone="quiet" />}</>} />
        <DataTable<any> compact stickyKey="payroll.ctsavings.history" caption="Roster history"
          rows={roster} rowKey={(r) => r.id}
          empty={<Empty title="Nothing entered yet" />}
          columns={[
            { key: 'entered_at', label: 'Entered', kind: 'date',
              render: (r) => fmtDateTime(r.entered_at) },
            { key: 'entered_by_name', label: 'By', render: (r) => r.entered_by_name ?? '' },
            { key: 'employee_name', label: 'Employee' },
            { key: 'status', label: 'Status', sortValue: (r) => STATUS[r.status], render: (r) => STATUS[r.status] },
            { key: 'contribution', label: 'Contribution', sortValue: contributionSort, render: (r) => contribution(r) },
            { key: 'effective_date', label: 'Effective', kind: 'date', render: (r: any) => fmtDate(r.effective_date) },
            { key: 'note', label: 'Note', render: (r) => <WithHidden text={r.note} /> },
          ]} />
      </div>
    </>
  );
}
