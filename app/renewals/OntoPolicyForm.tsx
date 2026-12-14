'use client';

/**
 * Renewed by adding it to a policy already in force, in one step (owner, Dec 2 2026: 2-8 Baldwin's Ace
 * policy expired and the carrier added 2-8 Baldwin to Lexington 019000417-01). Opened from the renewal
 * (the expiring policy is fixed, pick the policy that took it on) or from that policy (it is fixed, pick
 * the expiring policy). Set beside the expiring premium as a quote would be; the rules are lib/renewal-onto.
 */
import { useMemo, useState } from 'react';
import { Alert, Button, Seg, fmtDate, fmtMoney } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { continueOnPolicy } from '@/lib/renewal-actions';
import { yearlyRate } from '@/lib/renewal-onto';

export type OntoOld = {
  id: string; policy_number: string; type?: string | null; carrier?: string | null;
  expiration_date: string; premium: number | null; renewalOpen: boolean;
  properties: { propertyId: string; name: string; premium: number | null }[];
};
export type OntoTarget = {
  id: string; policy_number: string; type?: string | null; carrier?: string | null;
  effective_date: string; expiration_date: string; pay_type?: string | null;
};

const label = (p: { policy_number: string; type?: string | null; carrier?: string | null }) =>
  [p.policy_number, p.type, p.carrier].filter(Boolean).join(' · ');

export function OntoPolicyForm({ olds, targets, finCos = [], seesMoney, onDone, onCancel, defaultTargetId }: {
  olds: OntoOld[]; targets: OntoTarget[]; finCos?: { id: string; name: string }[];
  seesMoney: boolean; onDone: () => void; onCancel: () => void;
  /** The policy a chosen quote offered to add this one to (owner, Dec 14 2026). */
  defaultTargetId?: string | null;
}) {
  const { run, busy } = useRun();
  // With more than one to choose from nothing is picked for you: the wrong policy would take the premium.
  const [oldId, setOldId] = useState(olds.length === 1 ? olds[0].id : '');
  const [targetId, setTargetId] = useState(targets.some((t) => t.id === defaultTargetId) ? defaultTargetId!
    : targets.length === 1 ? targets[0].id : '');
  const old = olds.find((o) => o.id === oldId) ?? null;
  const target = targets.find((t) => t.id === targetId) ?? null;
  const [from, setFrom] = useState(olds.length === 1 ? olds[0].expiration_date : '');
  const [premiums, setPremiums] = useState<Record<string, string>>({});
  const [financeChoice, setFinanceChoice] = useState<string>('');
  const financed = target?.pay_type === 'financed';

  const added = useMemo(() => (old?.properties ?? []).reduce((a, p) => {
    const v = Number(String(premiums[p.propertyId] ?? '').replace(/[$,\s]/g, ''));
    return premiums[p.propertyId]?.trim() && Number.isFinite(v) ? a + Math.round(v * 100) : a;
  }, 0) / 100, [old, premiums]);
  const allEntered = !!old && old.properties.every((p) => String(premiums[p.propertyId] ?? '').trim() !== '');
  const yearly = target && from && allEntered ? yearlyRate(added, from, target.expiration_date) : null;

  if (!olds.length || !targets.length) return null;
  return (
    <form className="n-stack" onSubmit={async (e) => {
      e.preventDefault();
      if (!old || !target) return;
      const r = await run(() => continueOnPolicy(old.id, target.id, new FormData(e.currentTarget)));
      if (r.ok) onDone();
    }}>
      <p className="n-sub">For when the carrier didn’t renew a policy but added its properties to one you already have.
        In one step the properties go on that policy at the endorsement’s premium, the renewal closes as not renewed,
        and the two policies are linked. The old policy is left as it is: it ended on its own, so nothing is written off.</p>

      <div className="n-field">
        <label htmlFor="onto-old">The policy that expired</label>
        {olds.length === 1
          ? <div id="onto-old" className="n-strong">{label(olds[0])}<span className="n-sub">{' '}· ended {fmtDate(olds[0].expiration_date)}</span></div>
          : <select id="onto-old" className="n-select" value={oldId} onChange={(e) => {
              setOldId(e.target.value); setPremiums({});
              setFrom(olds.find((o) => o.id === e.target.value)?.expiration_date ?? '');
            }}>
              <option value="">Pick the policy</option>
              {olds.map((o) => <option key={o.id} value={o.id}>{label(o)}{' '}· ended {fmtDate(o.expiration_date)}</option>)}
            </select>}
        {old && !old.renewalOpen && <div className="n-hint">Its renewal is already closed, so the two policies are only linked.</div>}
      </div>

      <div className="n-field">
        <label htmlFor="onto-target">The policy that took it on</label>
        {targets.length === 1
          ? <div id="onto-target" className="n-strong">{label(targets[0])}<span className="n-sub">{' '}· to {fmtDate(targets[0].expiration_date)}</span></div>
          : <select id="onto-target" className="n-select" value={targetId} onChange={(e) => { setTargetId(e.target.value); setFinanceChoice(''); }}>
              <option value="">Pick the policy</option>
              {targets.map((t) => <option key={t.id} value={t.id}>{label(t)}{' '}· to {fmtDate(t.expiration_date)}</option>)}
            </select>}
      </div>

      <div className="n-field">
        <label htmlFor="onto-from">On it from</label>
        <input id="onto-from" type="date" name="effective_date" required value={from}
          min={old?.expiration_date} max={target?.expiration_date} onChange={(e) => setFrom(e.target.value)} />
        <div className="n-hint">The day {old?.policy_number ?? 'the old policy'} ended, unless the endorsement says otherwise.</div>
      </div>

      <div className="n-field">
        <label htmlFor="onto-premium-0">Premium on the endorsement</label>
        <div className="n-stack tight">
          {(old?.properties ?? []).map((p, i) => (
            <div key={p.propertyId} className="n-label-field">
              <span className="n-small">{p.name}
                {seesMoney && p.premium != null && <span className="n-sub">{' '}· {fmtMoney(p.premium)} a year on {old!.policy_number}</span>}
              </span>
              <input id={i === 0 ? 'onto-premium-0' : undefined} aria-label={`Premium for ${p.name}`}
                className="n-input money" name={`premium_${p.propertyId}`} required placeholder="0.00"
                value={premiums[p.propertyId] ?? ''} onChange={(e) => setPremiums({ ...premiums, [p.propertyId]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="n-hint">What the carrier charged to add it, for the rest of {target?.policy_number ?? 'that policy'}’s term. 0 if nothing.</div>
      </div>

      {/* Set beside the expiring premium as a quote is: the added premium covers part of a year, so it is
          also shown as a year at the same rate. */}
      {seesMoney && allEntered && target && (
        <Alert tone="info" title={`Added for ${fmtMoney(added)}, to ${fmtDate(target.expiration_date)}`}>
          {yearly != null && <>About {fmtMoney(yearly)} a year at that rate</>}
          {yearly != null && old?.premium != null && <>, against {fmtMoney(old.premium)} a year on {old.policy_number}
            {' '}({yearly <= old.premium ? `${fmtMoney(old.premium - yearly)} less` : `${fmtMoney(yearly - old.premium)} more`}).</>}
          {yearly != null && old?.premium == null && '.'}
        </Alert>
      )}

      {financed && (
        <div className="n-field">
          <label id="onto-finance">How is the added premium financed?</label>
          <Seg label="How is the added premium financed?" value={financeChoice as any} onChange={(k: any) => setFinanceChoice(k)}
            items={[{ key: 'existing', label: 'The existing agreement was revised' }, { key: 'new', label: 'A second agreement was written' }]} />
          <input type="hidden" name="finance_choice" value={financeChoice} />
          <div className="n-hint">{financeChoice === 'existing'
            ? `Afterwards, open ${target!.policy_number}’s Terms and enter the lender’s restated figures.`
            : financeChoice === 'new' ? 'Its charge accrues over its own term, against the property.'
            : `${target!.policy_number} is financed. Pick one: neither is a safe default.`}</div>
        </div>
      )}
      {financed && financeChoice === 'new' && (old?.properties.length ?? 0) > 1 && (
        <Alert tone="warn" title="A second agreement can be recorded here for one property only">
          Add these one at a time with Add a property mid-term on {target!.policy_number}, then close the renewal.
        </Alert>
      )}
      {financed && financeChoice === 'new' && (old?.properties.length ?? 0) === 1 && (
        <>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="onto-fin-down">Down payment</label>
              <input id="onto-fin-down" className="n-input money" name="fin_down_payment" placeholder="0.00" /></div>
            <div className="n-field"><label htmlFor="onto-fin-count">Installments</label>
              <input id="onto-fin-count" className="n-input money" type="number" min={1} name="fin_installment_count" required /></div>
          </div>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="onto-fin-first">First installment</label>
              <input id="onto-fin-first" type="date" name="fin_first_installment_date" required /></div>
            <div className="n-field"><label htmlFor="onto-fin-fee">Finance fee</label>
              <input id="onto-fin-fee" className="n-input money" name="fin_finance_fee" placeholder="0.00" /></div>
          </div>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="onto-fin-co">Lender</label>
              <select id="onto-fin-co" className="n-select" name="fin_company_id" defaultValue="">
                <option value="">—</option>
                {finCos.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select></div>
            <div className="n-field"><label htmlFor="onto-fin-no">Agreement number</label>
              <input id="onto-fin-no" name="fin_agreement_number" /></div>
          </div>
        </>
      )}

      <div className="n-row end">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy || !old || !target || !allEntered || (financed && !financeChoice)}>
          {old?.renewalOpen ? 'Add it and close the renewal' : 'Add it and link the policies'}</Button>
      </div>
    </form>
  );
}
