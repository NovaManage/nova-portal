'use client';

import { Button, DataTable, Pills, Confirm, type ConfirmSpec, Badge, Empty } from '@/components/ui';

import { useState } from 'react';
import { Drawer as Modal } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { saveRunType, generatePeriods, savePeriod, deletePeriod } from '@/lib/payroll-actions';
import { WithHidden, NoteInput } from '@/components/Hidden';
import {
  day, periodLabel, daysIn, todayISO, WEEKDAYS, type RunType, type Period,
} from '@/lib/payroll';

/** The rule in a sentence, built from the run type's own fields. */
function ruleOf(rt: RunType): string {
  if (rt.cadence === 'biweekly') {
    const endDow = rt.period_anchor_end
      ? WEEKDAYS[new Date(rt.period_anchor_end + 'T00:00:00').getDay()] : 'a fixed weekday';
    const startDow = rt.period_anchor_end
      ? WEEKDAYS[(new Date(rt.period_anchor_end + 'T00:00:00').getDay() + 1) % 7] : 'the day after';
    return `A fortnight, ${startDow} to ${endDow}, processed ${lag(rt.process_lag_days)}.`;
  }
  const d = rt.month_start_day ?? 1;
  return `The ${ord(d)} of one month to the ${ord(d - 1 || 28)} of the next, `
       + `processed ${lag(rt.process_lag_days)}.`;
}

const lag = (n: number) =>
  n === 0 ? 'the day it ends'
  : n === 1 ? 'the next day'
  : `${n} days later`;

const ord = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
};

export default function CalendarPanel({ runTypes, periods }: {
  runTypes: RunType[]; periods: Period[];
}) {
  const { run, busy } = useRun();
  // The run types are setup; the pay periods themselves belong to Pay runs.
  const canEdit = useCan('payroll.setup', 'edit');
  const canEditPeriods = useCan('payroll.runs', 'edit');
  const [which, setWhich] = useState(runTypes[0]?.key ?? '');
  const [editingType, setEditingType] = useState<RunType | null>(null);
  const [editingPeriod, setEditingPeriod] = useState<Period | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);

  const today = todayISO();
  const rt = runTypes.find((r) => r.key === which);
  const mine = periods.filter((p) => p.run_type === which);

  // The period being worked on now: the most recent one that has already ended.
  const currentId = mine.find((p) => p.ends_on <= today)?.id;

  return (
    <>
      <Pills<string> label="Run type" value={which} onChange={(k) => setWhich(k as any)}
        items={runTypes.map((r) => ({ key: r.key, label: r.label, count: periods.filter((p) => p.run_type === r.key).length }))} />

      {rt && (
        <>
          <div className="n-card">
            <header className="n-card-head">
              <h2>{rt.label}</h2>
              {canEdit && (
                <Button size="sm" onClick={() => setEditingType(rt)}>
                  Edit the rule
                </Button>
              )}
            </header>
            <div className="n-card-body">
              <p className="n-m0">{ruleOf(rt)}</p>
              {rt.blurb && (
                <p className="n-sub n-m0 n-mt-4">{rt.blurb}</p>
              )}
            </div>
          </div>

          <div className="n-card">
            <header className="n-card-head">
              <h2>Periods <span className="n-tabular n-sub">
                {mine.length}</span></h2>
              {canEditPeriods && (
                <Button size="sm" disabled={busy}
                  onClick={() => {
                    const from = mine[0]?.ends_on ?? today;
                    // A year on, as a calendar day: worked in UTC so the browser's own clock can't move it a day.
                    const [y, m, d] = from.split('-').map(Number);
                    const to = new Date(Date.UTC(y + 1, m - 1, d)).toISOString().slice(0, 10);
                    run(() => generatePeriods(which, from, to));
                  }}>
                  Generate another year
                </Button>
              )}
            </header>

            {/* The newest first; a period still to come is quiet. */}
            <DataTable<Period> stickyKey="payroll.setup.periods" caption={`${rt.label} periods`} pageSize={40}
              rows={mine} rowKey={(p) => p.id} rowClass={(p) => (p.ends_on <= today ? undefined : 'dim')}
              empty={<Empty title="No periods yet">Use Generate another year, above.</Empty>}
              columns={[
                { key: 'starts_on', label: 'Period', render: (p) => <>
                  <span className={p.id === currentId ? 'n-strong' : undefined}>{periodLabel(p)}</span>
                  {p.id === currentId && <>{' '}<Badge tone="gold">Latest closed</Badge></>}
                  {p.ends_on > today && <>{' '}<Badge tone="neutral">Not ended yet</Badge></>}
                </> },
                { key: 'days', label: 'Days', kind: 'num', sortValue: (p) => daysIn(p), render: (p) => daysIn(p) },
                { key: 'process_on', label: 'Processed on', kind: 'date', render: (p) => day(p.process_on) },
                { key: 'note', label: 'Note', render: (p) => <span className="n-sub">{p.note == null ? '—' : <WithHidden text={p.note} />}</span> },
                { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (p) => (canEditPeriods && (
                  <>
                    <Button size="sm" onClick={() => setEditingPeriod(p)}>Edit</Button>{' '}
                    <Button size="sm" disabled={busy}
                      onClick={() => setConfirmSpec({
                        title: `Remove ${periodLabel(p)}`,
                        danger: true,
                        body: (<p>
                          Generating again will put it straight back with its
                          original dates. Remove a period only when it should
                          never have existed.
                        </p>),
                        confirmLabel: 'Remove it',
                        onConfirm: async () => {
                          const res = await run(() => deletePeriod(p.id));
                          if (res.ok) setConfirmSpec(null);
                        },
                      })}>Remove</Button>
                  </>
                )) },
              ]} />
          </div>
        </>
      )}

      {editingType && (
        <Modal title={`Edit ${editingType.label}`} onClose={() => setEditingType(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            fd.set('cadence', editingType.cadence);
            const r = await run(() => saveRunType(editingType.key, fd));
            if (r.ok) setEditingType(null);
          }}>
            <div className="n-field">
              <label>Name</label>
              <input className="n-input" name="label" required defaultValue={editingType.label} />
            </div>
            <div className="n-field">
              <label>What it covers</label>
              <input className="n-input" name="blurb" defaultValue={editingType.blurb ?? ''} />
            </div>
            <div className="n-form-grid">
              {editingType.cadence === 'biweekly' ? (
                <div className="n-field">
                  <label>A period that ended on</label>
                  <input className="n-input" type="date" name="period_anchor_end"
                    defaultValue={editingType.period_anchor_end ?? ''} required />
                  <div className="n-sub">
                    One real end date is enough — it fixes both the weekday and which
                    fortnight of the two the cycle is on.
                  </div>
                </div>
              ) : (
                <div className="n-field">
                  <label>Period starts on day</label>
                  <input type="number" name="month_start_day" className="num" min={1} max={28}
                    defaultValue={editingType.month_start_day ?? 1} required />
                  <div className="n-sub">1 to 28, so every month has that day.</div>
                </div>
              )}
              <div className="n-field">
                <label>Processed how many days after it ends</label>
                <input type="number" name="process_lag_days" className="num" min={0} max={31}
                  defaultValue={editingType.process_lag_days} required />
              </div>
            </div>
            <div className="n-alert warn">
              Periods already on file keep the dates they have. Changing the rule only
              affects periods generated from here on.
            </div>
            <div className="n-row end">
              <Button onClick={() => setEditingType(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>Save the rule</Button>
            </div>
          </form>
        </Modal>
      )}

      {editingPeriod && (
        <Modal title={`Edit ${periodLabel(editingPeriod)}`} onClose={() => setEditingPeriod(null)}>
          <p className="n-sub n-m0">
            For the weeks a holiday moves things. Editing one period changes nothing about
            the rule or about any other period.
          </p>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => savePeriod(editingPeriod.id, fd));
            if (r.ok) setEditingPeriod(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Starts</label>
                <input className="n-input" type="date" name="starts_on" required
                  defaultValue={editingPeriod.starts_on} />
              </div>
              <div className="n-field">
                <label>Ends</label>
                <input className="n-input" type="date" name="ends_on" required
                  defaultValue={editingPeriod.ends_on} />
              </div>
            </div>
            <div className="n-field">
              <label>Processed on</label>
              <input className="n-input" type="date" name="process_on" required
                defaultValue={editingPeriod.process_on} />
            </div>
            <div className="n-field">
              <label>Note</label>
              <NoteInput stored={editingPeriod.note} placeholder="why this one is different" />
            </div>
            <div className="n-row end">
              <Button onClick={() => setEditingPeriod(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>Save the period</Button>
            </div>
          </form>
        </Modal>
      )}

      {confirmSpec && (
        <Confirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onClose={() => setConfirmSpec(null)}
          onConfirm={() => { void confirmSpec.onConfirm(); }}>{confirmSpec.body}</Confirm>
      )}
    </>
  );
}
