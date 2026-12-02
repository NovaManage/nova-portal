'use client';

/**
 * Add or change a standing payroll reminder: what to do, the step it is ticked on, and which runs
 * show it — every run of a kind, this run only, or runs chosen from the pay calendar (owner, Nov 23
 * 2026). Used on Payroll setup and on a run's Payroll Entry and wire steps.
 */

import { useEffect, useState } from 'react';
import { reminderPeriods, type ReminderInput } from '@/lib/payroll-reminder-actions';
import { Button, Drawer, Field, Switch, fmtDate } from '@/components/ui';
import { REMINDER_STEPS } from '@/lib/payroll-reminder-steps';

export type Reminder = { id: string; text: string; step_key: string; run_type: 'regular' | 'commission' | 'both';
  active: boolean; period_ids?: string[] | null };
type Period = { id: string; runType: string; startsOn: string; endsOn: string; open: boolean };
type Which = 'regular' | 'commission' | 'both' | 'this' | 'chosen';

const KIND: Record<string, string> = { regular: 'Contractors & payroll', commission: 'Commission' };
export const periodWords = (p: { runType: string; startsOn: string; endsOn: string }) =>
  `${KIND[p.runType] ?? p.runType}, ${fmtDate(p.startsOn, { year: false })} – ${fmtDate(p.endsOn, { year: false })}`;

export default function ReminderDrawer({ reminder, busy, onClose, onSave, thisRun = null, defaultStep }: {
  reminder: Reminder | null; busy: boolean; onClose: () => void; onSave: (v: ReminderInput) => void;
  /** The step a new reminder starts on: the one in hand. */
  defaultStep?: string;
  /** Opened from a run: its pay period and kind, so "This run only" can be offered and is the default. */
  thisRun?: { periodId: string; runType: 'regular' | 'commission'; label: string } | null;
}) {
  const [text, setText] = useState(reminder?.text ?? '');
  const [stepKey, setStepKey] = useState<string>(reminder?.step_key ?? defaultStep ?? (thisRun?.runType === 'commission' ? 'wire' : 'entry'));
  const startWhich: Which = reminder
    ? (reminder.period_ids?.length ? 'chosen' : reminder.run_type)
    : thisRun ? 'this' : 'regular';
  const [which, setWhich] = useState<Which>(startWhich);
  const [chosen, setChosen] = useState<string[]>(reminder?.period_ids ?? (thisRun ? [thisRun.periodId] : []));
  const [active, setActive] = useState(reminder?.active ?? true);
  const [periods, setPeriods] = useState<Period[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  /* The calendar is read only when someone wants to choose runs. */
  useEffect(() => {
    if (which !== 'chosen' || periods) return;
    reminderPeriods().then((r) => { if (r.ok) setPeriods(r.periods); else setError((r as { error: string }).error); });
  }, [which, periods]);

  const runType: Reminder['run_type'] = which === 'commission' ? 'commission' : which === 'both' ? 'both'
    : which === 'regular' ? 'regular' : (thisRun?.runType ?? reminder?.run_type ?? 'regular');
  const periodIds = which === 'this' && thisRun ? [thisRun.periodId] : which === 'chosen' ? chosen : null;
  const ready = text.trim() && (which !== 'chosen' || chosen.length > 0);
  const options: { key: Which; label: string }[] = [
    ...(thisRun ? [{ key: 'this' as Which, label: 'This run only' }] : []),
    { key: 'regular', label: 'Every regular payroll' },
    { key: 'commission', label: 'Every commission payroll' },
    { key: 'both', label: 'Every payroll' },
    { key: 'chosen', label: 'Runs I choose' },
  ];

  return (
    <Drawer title={reminder ? 'Change the reminder' : 'Add a reminder'} context={thisRun ? thisRun.label : 'Reminders on every run'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!ready}
          onClick={() => onSave({ text, stepKey, runType, active, periodIds })}>{reminder ? 'Save' : 'Add'}</Button></>}>
      <Field label="What to do" htmlFor="rem-text" hint="Said as the line to tick, e.g. “Pay Arrive Taxi.”">
        <input id="rem-text" className="n-input" autoFocus maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Field label="Ticked on" htmlFor="rem-step"
        hint="Any step of the run: the step is not done until it is ticked. On a commission run it shows on the step of the same name, or with the wire.">
        <select id="rem-step" className="n-select" value={stepKey} onChange={(e) => setStepKey(e.target.value)}>
          {REMINDER_STEPS.map((s) => <option key={s.key} value={s.key}>Step {s.n}: {s.title}</option>)}
        </select>
      </Field>
      <Field label="Which runs" htmlFor="rem-which">
        <div className="n-checks" role="radiogroup" id="rem-which" aria-label="Which runs">
          {options.map((o) => (
            <label key={o.key} className="n-check">
              <input type="radio" name="rem-which" checked={which === o.key} onChange={() => setWhich(o.key)} />
              {o.label}{o.key === 'this' && thisRun ? <span className="n-sub"> ({thisRun.label})</span> : null}
            </label>
          ))}
        </div>
      </Field>
      {which === 'chosen' && (
        <Field label="The runs" htmlFor="rem-runs" hint="Runs open now and the pay calendar’s periods ahead." error={error}>
          {!periods ? <span className="n-sub" role="status">Reading the pay calendar…</span> : periods.length === 0
            ? <span className="n-sub">No runs open and no periods ahead in the pay calendar.</span> : (
              <div className="n-checks" id="rem-runs" role="group" aria-label="The runs">
                {periods.map((p) => {
                  const on = chosen.includes(p.id);
                  return (
                    <label key={p.id} className="n-check">
                      <input type="checkbox" checked={on} onChange={() => setChosen(on ? chosen.filter((x) => x !== p.id) : [...chosen, p.id])} />
                      {periodWords(p)}{p.open ? <span className="n-sub"> (open now)</span> : null}
                    </label>
                  );
                })}
              </div>
            )}
        </Field>
      )}
      <Field label="On" htmlFor="rem-on" hint="Paused, it shows on no run until it is switched back on.">
        <Switch id="rem-on" label="Show this reminder on runs" on={active} onChange={setActive} />
      </Field>
    </Drawer>
  );
}
