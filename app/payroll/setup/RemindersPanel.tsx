'use client';

/**
 * The standing reminders on pay runs (owner, Nov 23 2026): what nothing in Fingercheck brings up by
 * itself and has to be done — paying Arrive Taxi — each ticked off on the run, on the step it is set
 * to, on every run of a kind or only on the runs chosen. Added, changed, paused and removed here.
 */

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { addReminder, deleteReminder, updateReminder } from '@/lib/payroll-reminder-actions';
import { setPayrollSetting } from '@/lib/payroll-review-actions';
import ReminderDrawer, { periodWords, type Reminder } from '@/components/payroll/ReminderDrawer';
import { Badge, Button, Card, CardBody, CardHead, Confirm, DataTable, Empty } from '@/components/ui';
import { REMINDER_STEPS, reminderStepWords } from '@/lib/payroll-reminder-steps';

export type { Reminder };

const RUN_WORDS: Record<Reminder['run_type'], string> = {
  regular: 'Every regular payroll', commission: 'Every commission payroll', both: 'Every payroll',
};

export default function RemindersPanel({ reminders, periods = {}, wireOn = false }: {
  reminders: Reminder[];
  /** Whether Step 12, the wire to Fingercheck, is on (lib/payroll-wire). */
  wireOn?: boolean;
  /** The pay periods chosen reminders name, for saying which runs: id → kind and dates. */
  periods?: Record<string, { runType: string; startsOn: string; endsOn: string }>;
}) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup.emails', 'edit');
  const [editing, setEditing] = useState<Reminder | 'new' | null>(null);
  const [removing, setRemoving] = useState<Reminder | null>(null);
  const [wireAsk, setWireAsk] = useState<null | 'on' | 'off'>(null);
  const onWire = reminders.filter((r) => r.active && r.step_key === 'wire').length;
  const on = reminders.filter((r) => r.active).length;
  const runsOf = (r: Reminder) => {
    if (!r.period_ids?.length) return RUN_WORDS[r.run_type] ?? r.run_type;
    const named = r.period_ids.map((id) => periods[id]).filter(Boolean);
    return named.length === 1 ? periodWords(named[0]) : `${r.period_ids.length} chosen runs`;
  };

  return (
    <>
    {/* The wire to Fingercheck (owner, Nov 24 2026): Fingercheck drafts the account now, so the step is off,
        and can be turned back on. Off, its reminders are off and no wire email goes out. */}
    <Card>
      <CardHead title="Send the wire to Fingercheck (Step 12)"
        sub={wireOn ? 'On: each run waits for the wire to be ticked as sent, and the notice list is reminded each business morning and afternoon until it is.'
          : 'Off: Fingercheck drafts Nova’s account for the direct deposits. The step is skipped on every run, and its reminders and emails are off.'}
        actions={<>
          <Badge tone={wireOn ? 'ok' : 'neutral'}>{wireOn ? 'On' : 'Off'}</Badge>
          {canEdit && <Button size="sm" disabled={busy} onClick={() => setWireAsk(wireOn ? 'off' : 'on')}>{wireOn ? 'Turn off…' : 'Turn on…'}</Button>}
        </>} />
    </Card>
    {wireAsk && (
      <Confirm title={wireAsk === 'off' ? 'Turn the wire step off?' : 'Turn the wire step on?'}
        confirmLabel={wireAsk === 'off' ? 'Turn it off' : 'Turn it on'} busy={busy}
        onClose={() => { if (!busy) setWireAsk(null); }}
        onConfirm={async () => { const r = await run(() => setPayrollSetting('wire_step', wireAsk)); if (r.ok) setWireAsk(null); }}>
        {wireAsk === 'off'
          ? <p className="n-m0">Step 12 is skipped on every open run and every run after, so closing no longer waits for it. The
              {onWire ? ` ${onWire} reminder${onWire === 1 ? '' : 's'} set on the wire step` : ' reminders set on the wire step'} are off with it,
              and the morning and afternoon wire emails stop. A run that already ticked its wire keeps it. Nothing else changes.</p>
          : <p className="n-m0">Step 12 comes back on every open run: once a payroll is processed, closing waits for the wire to be ticked as
              sent, and the notice list is emailed each business morning and afternoon from the day after processing until it is.</p>}
      </Confirm>
    )}
    <Card clip>
      {/* The section above says what reminders are; the card says how many, and adds one. */}
      <CardHead title={`${reminders.length} reminder${reminders.length === 1 ? '' : 's'}`}
        sub="Also added from a run’s Payroll Entry or wire step."
        actions={canEdit ? <Button size="sm" variant="primary" onClick={() => setEditing('new')}>Add a reminder</Button>
          : <Badge>{on} on</Badge>} />
      <DataTable<Reminder> caption="Reminders on pay runs" stickyKey="payroll.setup.reminders"
        rows={reminders} rowKey={(r) => r.id} onRowClick={canEdit ? (r) => setEditing(r) : undefined}
        empty={<Empty title="No reminders yet">Add one for anything that has to be done on a payroll.</Empty>}
        columns={[
          { key: 'text', label: 'Reminder', render: (r) => <span className={r.active ? 'n-strong' : 'n-muted'}>{r.text}</span> },
          { key: 'step_key', label: 'Ticked on', sortValue: (r) => REMINDER_STEPS.find((x) => x.key === r.step_key)?.n ?? 99, render: (r) => reminderStepWords(r.step_key) },
          { key: 'runs', label: 'Which runs', sortValue: (r) => runsOf(r), render: (r) => runsOf(r) },
          // A reminder on the wire is off with it while the wire is off (lib/payroll-wire).
          { key: 'active', label: 'State', sortValue: (r) => (r.active ? 1 : 0), render: (r) => (!r.active ? <Badge>Paused</Badge>
            : r.step_key === 'wire' && !wireOn ? <Badge>Off with the wire</Badge> : <Badge tone="ok">On</Badge>) },
          ...(canEdit ? [{ key: 'act', label: '', noSort: true, className: 'actions', render: (r: Reminder) => (
            <span className="n-row nowrap end">
              <Button size="sm" onClick={(e: any) => { e.stopPropagation?.(); setEditing(r); }}>Change</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={(e: any) => { e.stopPropagation?.(); setRemoving(r); }}>Remove</Button>
            </span>
          ) }] : []),
        ]} />
      <CardBody>
        <p className="n-sub n-m0">A change shows on every open run at once. A run already closed keeps what was ticked on it.</p>
      </CardBody>

      {editing && <ReminderDrawer key={editing === 'new' ? 'new' : editing.id} reminder={editing === 'new' ? null : editing} busy={busy}
        onClose={() => setEditing(null)}
        onSave={async (v) => {
          const r = await run(() => (editing === 'new' ? addReminder(v) : updateReminder(editing.id, v)));
          if (r.ok) setEditing(null);
        }} />}
      {removing && (
        <Confirm title="Remove this reminder?" confirmLabel="Remove" danger busy={busy} onClose={() => setRemoving(null)}
          onConfirm={async () => { const r = await run(() => deleteReminder(removing.id)); if (r.ok) setRemoving(null); }}>
          <p className="n-m0">“{removing.text}” stops showing on every open run. To stop it for a while instead, change it and pause it.</p>
        </Confirm>
      )}
    </Card>
    </>
  );
}
