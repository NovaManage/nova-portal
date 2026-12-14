'use client';

/**
 * What the new policy starts with, chosen while entering it from the renewal (owner, Nov 26 2026):
 * the properties that renew with it (one sold or moved elsewhere comes off here, so the new policy
 * and its payments start without it), and how it is paid, with each payment it makes, month by
 * month, before anything goes live. The payments are worked out by the same rule the policy's own
 * schedule uses (noteSchedule), so what is shown here is what the schedule will be.
 */

import { useMemo, useState } from 'react';
import { DataTable, fmtDate, fmtMoney } from '@/components/ui';
import { PAY_TYPE_LABEL } from '@/lib/format';
import { noteSchedule } from '@/lib/accrual';

const num = (v: string) => { const n = parseFloat(String(v).replace(/[$,\s]/g, '')); return Number.isNaN(n) ? 0 : n; };

/** The properties on the policy, ticked to renew; an unticked one is left off the new policy. */
export function RenewingProperties({ lines, startOff = [] }: { lines: { key: string; name: string; premium: number | null }[];
  /** Lines already renewed on another policy (combined there): unticked to start (owner, Dec 14 2026). */
  startOff?: string[] }) {
  const [off, setOff] = useState<string[]>(startOff.filter((k) => lines.some((l) => l.key === k)));
  if (lines.length < 2) return null;
  return (
    <fieldset className="n-fieldset n-stack tight">
      <legend className="n-strong">Properties that renew</legend>
      {lines.map((l) => (
        <label key={l.key} className="n-check">
          <input type="checkbox" checked={!off.includes(l.key)}
            onChange={() => setOff((xs) => (xs.includes(l.key) ? xs.filter((x) => x !== l.key) : [...xs, l.key]))} />
          <span>{l.name}{l.premium != null && <span className="n-sub"> · {fmtMoney(l.premium)} this term</span>}</span>
        </label>
      ))}
      {off.map((k) => <input key={k} type="hidden" name="drop_key" value={k} />)}
      <div className="n-hint">Untick one that was sold or is moving to another policy: the new policy starts without it,
        and the premium is shared over the ones that renew.{startOff.length > 0 ? ' Those already renewed on another policy are unticked.' : ''}</div>
    </fieldset>
  );
}

/** How the new policy is paid, and what goes out each month. */
export function PayPlanFields({ premium, start, payType: initialPay }: {
  premium: number | null; start: string; payType: string | null;
}) {
  const [pay, setPay] = useState(initialPay ?? '');
  const [prem, setPrem] = useState(premium != null ? String(premium) : '');
  const [down, setDown] = useState('');
  const [count, setCount] = useState('9');
  const [first, setFirst] = useState('');
  const [charge, setCharge] = useState('');
  const [fee, setFee] = useState('');
  const planned = pay === 'financed' || pay === 'carrier_installment';

  const payments = useMemo(() => {
    const p = num(prem);
    if (!p) return [];
    if (pay === 'paid_in_full') return [{ due: start, cents: Math.round(p * 100), what: 'Paid in full' }];
    if (!planned || !first || !num(count)) return [];
    const rows = noteSchedule({ downPayment: num(down), installmentCount: Math.floor(num(count)), firstInstallmentDate: first,
      downPaymentDate: start, financeFee: num(charge), coversPremium: p }, [{ policyId: 'new', premium: p }], 'new', p);
    const feeCents = Math.round(num(fee) * 100);
    return rows.map((r) => ({ due: r.dueDate, cents: r.premiumCents + r.chargeCents + (r.kind === 'installment' ? feeCents : 0),
      what: r.kind === 'down_payment' ? 'Down payment' : 'Installment' }));
  }, [pay, prem, down, count, first, charge, fee, start, planned]);
  const total = payments.reduce((t, x) => t + x.cents, 0);

  return (
    <fieldset className="n-fieldset n-stack tight">
      <legend className="n-strong">How it is paid</legend>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor="nt-premium">Premium</label>
          <input id="nt-premium" className="n-input money" name="total_premium" value={prem} onChange={(e) => setPrem(e.target.value)} required /></div>
        <div className="n-field"><label htmlFor="nt-pay">How it is paid</label>
          <select id="nt-pay" className="n-select" name="pay_type" value={pay} onChange={(e) => setPay(e.target.value)}>
            <option value="">Same as now</option>
            {Object.entries(PAY_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
      </div>
      {planned && (
        <>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="nt-down">Down payment</label>
              <input id="nt-down" className="n-input money" name="down_payment" value={down} onChange={(e) => setDown(e.target.value)} placeholder="0.00" /></div>
            <div className="n-field"><label htmlFor="nt-count">Installments</label>
              <input id="nt-count" className="n-input" inputMode="numeric" name="installment_count" value={count} onChange={(e) => setCount(e.target.value)} /></div>
          </div>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="nt-first">First installment due</label>
              <input id="nt-first" type="date" name="first_installment_date" value={first} onChange={(e) => setFirst(e.target.value)} /></div>
            <div className="n-field"><label htmlFor="nt-charge">{pay === 'financed' ? 'Finance charge, in all' : 'Plan charge, in all'}</label>
              <input id="nt-charge" className="n-input money" name="finance_fee" value={charge} onChange={(e) => setCharge(e.target.value)} placeholder="0.00" /></div>
          </div>
          {pay === 'carrier_installment' && (
            <div className="n-field"><label htmlFor="nt-fee">Fee on each installment</label>
              <input id="nt-fee" className="n-input money" name="installment_fee" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" /></div>
          )}
          <input type="hidden" name="down_payment_date" value={start} />
        </>
      )}
      {pay === 'escrow' && <p className="n-hint">Escrowed: the servicer pays, so nothing goes out from Nova.</p>}
      {payments.length > 0 && (
        <div className="n-stack tight" aria-label="What goes out">
          <div className="n-label">What goes out, {payments.length} payment{payments.length === 1 ? '' : 's'}, {fmtMoney(total / 100)} in all</div>
          <DataTable caption="What goes out" rows={payments.map((x, i) => ({ ...x, i }))} rowKey={(x: any) => String(x.i)} defaultSort={null}
            columns={[
              { key: 'due', label: 'Due', noSort: true, render: (x: any) => fmtDate(x.due) },
              { key: 'what', label: 'What', noSort: true },
              { key: 'cents', label: 'Amount', kind: 'money', noSort: true, sortValue: (x: any) => x.cents / 100, render: (x: any) => fmtMoney(x.cents / 100) },
            ]} />
          <p className="n-hint">Saved with the new policy as its plan; the policy's schedule is built from it when it goes live, and can be
            corrected from the agreement on its page.</p>
        </div>
      )}
      {planned && !payments.length && <p className="n-hint">Give the first installment date to see each payment.</p>}
    </fieldset>
  );
}
