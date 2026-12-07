'use client';

/**
 * The guided audit of one contractor the Preview register does not match (owner, Dec 7 2026: "not
 * take me to a page that has a ton of information"). One step at a time in a drawer, each saying
 * what it found in a sentence or two, what to check yourself, and only the rows it is about; the
 * last step is the one fix, with its button. The steps themselves are lib/payroll-gap-audit.
 */
import { useMemo, useState } from 'react';
import { Alert, Button, DataTable, Drawer, Field, Mark, fmtMoney } from '@/components/ui';
import { gapAudit, type AuditStep } from '@/lib/payroll-gap-audit';

const MARK = { ok: 'done', look: 'attention', info: 'todo' } as const;
/* The progress line takes a word or two per step, so on a phone it stays a line, not a screen; the full
   title is the step's own heading. */
const SHORT: Record<AuditStep['key'], string> = { flag: 'The flag', earlier: 'Earlier punches', register_only: 'Register-only pay',
  days: 'This period', fix: 'The fix' };

export default function GapAudit({ w, period, canAct = false, busy = false, onAccept, onPull, onClose }: {
  w: any; period: { start: string; end: string };
  canAct?: boolean; busy?: boolean;
  onAccept?: (reason: string) => Promise<any>;
  onPull?: () => Promise<any>;
  onClose: () => void;
}) {
  const audit = useMemo(() => gapAudit(w, period), [w, period]);
  const [at, setAt] = useState(0);
  const step: AuditStep = audit.steps[at];
  const last = at === audit.steps.length - 1;
  const diff = Number(w.difference ?? 0);
  /* The reason a gap is accepted with, said for the cause found; it can be changed before saving. */
  const [reason, setReason] = useState(audit.cause === 'earlier' ? 'Earlier punches already paid on an earlier check'
    : audit.cause === 'held' ? 'Hours held for a later payroll' : '');
  const canAccept = canAct && onAccept && !w.explained && !w.accept && Math.abs(diff) > 0.05 && ['earlier', 'held', 'typed_in'].includes(audit.cause);

  return (
    <Drawer title={`${w.name}: why the register differs`} context={`Guided audit · step ${at + 1} of ${audit.steps.length}`}
      steps={audit.steps.map((s) => SHORT[s.key])} at={at} onClose={onClose}
      note="Nothing changes until you press a button on the last step."
      footer={<>
        {at > 0 && <Button onClick={() => setAt(at - 1)}>&larr; Back</Button>}
        {!last && <Button variant="primary" onClick={() => setAt(at + 1)}>Next &rarr;</Button>}
        {last && <Button onClick={onClose}>Done</Button>}
      </>}>
      <div className="n-stack">
        <div className="n-row">
          <Mark state={MARK[step.tone]} />
          <h3 className="n-h3 n-m0">{step.title}</h3>
        </div>
        {step.says.map((t, i) => <p key={i} className="n-measure n-m0">{t}</p>)}
        {step.check && <Alert tone="info" title="Check this yourself">{step.check}</Alert>}
        {step.rows && step.rows.length > 0 && (
          <DataTable caption={step.title} compact cards={false} stickyKey={`gap-audit-${step.key}`}
            rows={step.rows.map((r, i) => ({ ...r, i }))} rowKey={(r: any) => String(r.i)}
            columns={[
              { key: 'label', label: step.key === 'register_only' ? 'Pay type' : 'Day' },
              { key: 'hours', label: 'Hours', kind: 'num', render: (r: any) => (r.hours == null ? '—' : Number(r.hours).toFixed(2)) },
              { key: 'amount', label: step.key === 'register_only' ? 'Register over punches' : 'Pay', kind: 'money', render: (r: any) => fmtMoney(r.amount) },
              ...(step.rows.some((r) => r.note) ? [{ key: 'note', label: '' }] : []),
            ]} />
        )}
        {last && canAccept && (
          <div className="n-stack tight">
            <Field label="If the gap is right as it is, accept it with a reason" htmlFor="audit-reason"
              hint="It stops holding the run while the gap is still this amount. Recorded in the run’s history.">
              <input id="audit-reason" className="n-input" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div className="n-row">
              {audit.cause === 'earlier' && onPull && (
                <Button variant="primary" busy={busy} onClick={async () => { await onPull(); onClose(); }}>Pull from Fingercheck now</Button>
              )}
              <Button disabled={!reason.trim()} busy={busy}
                onClick={async () => { const r = await onAccept!(reason.trim()); if (r?.ok !== false) onClose(); }}>
                Accept the {fmtMoney(Math.abs(diff))} gap
              </Button>
            </div>
          </div>
        )}
        {last && !canAccept && audit.cause === 'earlier' && canAct && onPull && (
          <div><Button variant="primary" busy={busy} onClick={async () => { await onPull(); onClose(); }}>Pull from Fingercheck now</Button></div>
        )}
      </div>
    </Drawer>
  );
}
