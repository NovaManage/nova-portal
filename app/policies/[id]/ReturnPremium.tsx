'use client';

/**
 * Record how a return premium came back (owner, Nov 26 2026): a refund check, a credit taken off the
 * next installments, or the installments re-set. For properties taken off mid-term and for a
 * cancelled policy. The rules are in lib/return-premium.ts; this only asks for what happened.
 */

import { useState } from 'react';
import { Button, Drawer, Seg, fmtDate, fmtMoney } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { recordReturnPremium } from '@/lib/return-premium-actions';
import type { HowBack } from '@/lib/return-premium';

export type OpenReturn = { allocationId: string; name: string; endedDate: string | null; summary: string; decided?: string | null };

export default function ReturnPremiumDrawer({ policy, open, ended, installments, onClose }: {
  policy: any; open: OpenReturn[]; ended: boolean;
  /** The installments still scheduled (kind installment or full payment). */
  installments: { due_date: string; amount: number | string }[];
  onClose: () => void;
}) {
  const { run, busy } = useRun();
  const [how, setHow] = useState<HowBack | 'unknown'>('check');
  // The undecided ones are ticked; when every one is decided, all of them (to update the decision).
  const [picked, setPicked] = useState<string[]>((open.some((o) => !o.decided) ? open.filter((o) => !o.decided) : open).map((o) => o.allocationId));
  const toggle = (id: string) => setPicked((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const firstOff = open.map((o) => o.endedDate).filter(Boolean).sort()[0] ?? null;
  const later = installments.filter((i) => !firstOff || i.due_date >= firstOff)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  return (
    <Drawer title="How the payments change" context={policy.policy_number} onClose={onClose}
      note="You can undo this from Activity."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="return-premium" disabled={busy || (!ended && !picked.length)}>
          Record it</Button>
      </>}>
      <p className="n-sub">
        {ended
          ? 'How the money came back on this cancelled policy. The refund drives the write-off, as it always has.'
          : 'How the money comes back for the properties taken off. A credit or new installments change the schedule (what Nova pays); a check does not. Either way the journals (what Nova should have paid) are trued up to it, to the cent, in the month the money comes back.'}
      </p>
      <form id="return-premium" className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set('how', how);
        if (ended) fd.set('received', '1');
        for (const id of picked) fd.append('allocation_id', id);
        const r = await run(() => recordReturnPremium(policy.id, fd));
        if (r.ok) onClose();
      }}>
        {!ended && (
          <fieldset className="n-fieldset n-stack tight">
            <legend className="n-strong">For the properties taken off</legend>
            <div className="n-hint">One already decided can be decided again: the new answer replaces it.</div>
            {open.map((o) => (
              <label key={o.allocationId} className="n-check">
                <input type="checkbox" checked={picked.includes(o.allocationId)} onChange={() => toggle(o.allocationId)} />
                <span>{o.name}<span className="n-sub n-block">{o.summary}{o.decided ? `; ${o.decided}` : '; payments not decided yet'}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        <PaymentsChoice how={how} setHow={setHow} later={later} firstOff={firstOff} ended={ended} />
      </form>
    </Drawer>
  );
}

/**
 * How the payments change after a property comes off or a policy is cancelled (owner, Nov 26 2026).
 * Asked when it happens, so the schedule and the monthly cash show the expected payments at once;
 * "Not known yet" leaves them and flags the policy until someone decides. Blank amounts are the
 * expected ones (what was written off, or the refund the carrier should send).
 */
export function PaymentsChoice({ how, setHow, later, firstOff, ended, allowUnknown }: {
  how: HowBack | 'unknown'; setHow: (h: HowBack | 'unknown') => void;
  later: { due_date: string; amount: number | string }[]; firstOff: string | null; ended: boolean; allowUnknown?: boolean;
}) {
  return (
    <>
        <Seg<HowBack | 'unknown'> label="How the payments change" value={how} onChange={setHow} items={[
          ...(allowUnknown ? [{ key: 'unknown' as const, label: 'Not known yet' }] : []),
          { key: 'check', label: 'A refund check' },
          { key: 'credited', label: 'Taken off the next installments' },
          { key: 'reset', label: 'Installments re-set' },
        ]} />
        {how === 'check' && (
          <>
            <p className="n-hint">The installments run on unchanged (paid in full to the end), so the schedule stays as it is;
              the carrier or finance company sends the return premium back as a check, and the journals are trued up to it.</p>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="rp-amount">The check</label>
                <input id="rp-amount" className="n-input money" name="amount" placeholder="as expected" />
                <div className="n-hint">Blank: {ended ? 'the refund the carrier should send' : 'what was written off'}. 0 if nothing is coming back.</div></div>
              <div className="n-field"><label htmlFor="rp-date">{allowUnknown ? 'Expected on' : 'Received on'}</label>
                <input id="rp-date" type="date" name="date" required /></div>
            </div>
          </>
        )}
        {how === 'credited' && (
          <>
            <p className="n-hint">What was overpaid was deducted from the next installments: each one from the date is reduced,
              in order, until the credit is used up.</p>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="rp-amount">The credit</label>
                <input id="rp-amount" className="n-input money" name="amount" placeholder="as expected" />
                <div className="n-hint">Blank: {ended ? 'the refund the carrier should send' : 'what was written off'}.</div></div>
              <div className="n-field"><label htmlFor="rp-date">From the installment due on or after</label>
                <input id="rp-date" type="date" name="date" required defaultValue={later[0]?.due_date ?? ''} /></div>
            </div>
          </>
        )}
        {how === 'reset' && (
          <>
            <p className="n-hint">The carrier or finance company re-set the installments to the right amount from a date. Each
              installment from then on is lowered to the new amount; together the cuts are the return premium.
              {ended ? ' A note that stopped altogether is a new installment of 0.' : ''}</p>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="rp-new">The new installment</label>
                <input id="rp-new" className="n-input money" name="new_installment" required placeholder="0.00" /></div>
              <div className="n-field"><label htmlFor="rp-date">From the installment due on or after</label>
                <input id="rp-date" type="date" name="date" required defaultValue={later[0]?.due_date ?? ''} /></div>
            </div>
          </>
        )}
        {how === 'unknown' && (
          <p className="n-hint">The payments stay as scheduled for now, and the policy is flagged on it and on Today until
            someone decides (Actions › How the payments change).</p>
        )}
        {how !== 'check' && how !== 'unknown' && (
          <div className="n-hint">
            {later.length
              ? <>Installments scheduled{firstOff ? ` from ${fmtDate(firstOff)}` : ''}: {later.slice(0, 6).map((i) =>
                  `${fmtDate(i.due_date, { year: false })} ${fmtMoney(i.amount)}`).join(', ')}{later.length > 6 ? ', …' : ''}.</>
              : 'No installments are scheduled after that date. Record it as a refund check instead.'}
          </div>
        )}
    </>
  );
}
