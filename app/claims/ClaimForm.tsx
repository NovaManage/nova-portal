'use client';

import { Button, Drawer, Field, PropertySelect, fmtDate } from '@/components/ui';
import { useId, useState } from 'react';
import { useRun } from '@/lib/useRun';
import { saveClaim } from '@/lib/actions';
import { useCan } from '@/components/Session';
import { Hidden } from '@/components/Hidden';

/**
 * One form for a claim, wherever it is opened from.
 *
 * The claims page needs to pick the policy first; the policy record already
 * knows it. Everything below that is the same form, so it lives in one place
 * rather than drifting apart in two.
 */

import { CLAIM_STATUS } from './status';
export { CLAIM_STATUS, STATUS_CHIP } from './status';

export default function ClaimForm({ claim, policyId, policies, properties, carriers, onClose }: {
  /** An existing claim, or {} for a new one. */
  claim: any;
  /** Fixed when opened from a policy; otherwise the form asks. */
  policyId?: string;
  policies?: any[];
  properties: any[];
  carriers: any[];
  onClose: () => void;
}) {
  const editsAmounts = useCan('insurance.claims.amounts', 'edit');
  const canEmail = useCan('insurance.claims.claims.adjuster_email', 'edit');
  const canPhone = useCan('insurance.claims.claims.adjuster_phone', 'edit');
  const { run, busy } = useRun();
  const [policy, setPolicy] = useState<string>(
    claim.policy_id ?? policyId ?? (policies?.[0]?.id ?? ''));
  const [status, setStatus] = useState<string>(claim.status ?? 'open');
  const [property, setProperty] = useState<string>(claim.property_id ?? '');

  const fid = useId();
  const id = (k: string) => `${fid}-${k}`;
  const shown = (k: 'adjuster_email' | 'adjuster_phone') =>
    claim.__hidden?.includes(k) ? <Hidden /> : (claim[k] || 'Not recorded');

  return (
    <Drawer title={claim.id ? 'Edit the claim' : 'Record a claim'} onClose={onClose} wide
      note={claim.id ? undefined : 'A claim recorded here shows on its policy too.'}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form={id('form')} busy={busy} disabled={!policy}>
          {claim.id ? 'Save the claim' : 'Record the claim'}
        </Button>
      </>}>
      <form id={id('form')} className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!policy) return;
        const r = await run(() =>
          saveClaim(policy, claim.id ?? null, new FormData(e.currentTarget)));
        if (r.ok) onClose();
      }}>
        {!policyId && policies && (
          <Field label="Which policy" htmlFor={id('policy')}
            hint={<>The policy in force on the date of loss, not today&rsquo;s renewal of it. One that ended before the
              portal tracked it is added first as a past policy (New policy › A past policy, for the record).</>}>
            <select id={id('policy')} className="n-select" value={policy} onChange={(e) => setPolicy(e.target.value)}>
              {policies.map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.policy_number}&nbsp;· {p.policy_types?.code}
                  {p.carriers?.name ? `\u00a0· ${p.carriers.name}` : ''}
                  {/* The term, so a past policy and its later renewal (often the same number) are told apart. */}
                  {p.effective_date ? `\u00a0· ${fmtDate(p.effective_date)} to ${fmtDate(p.expiration_date)}` : ''}
                  {p.record_only ? '\u00a0· past policy' : ''}
                </option>
              ))}
            </select>
          </Field>
        )}

        <div className="n-grid c3">
          <Field label="Date of loss" htmlFor={id('loss')}>
            <input id={id('loss')} className="n-input" type="date" name="date_of_loss" defaultValue={claim.date_of_loss ?? ''} />
          </Field>
          <Field label="Reported" htmlFor={id('reported')}>
            <input id={id('reported')} className="n-input" type="date" name="reported_date" defaultValue={claim.reported_date ?? ''} />
          </Field>
          <Field label="Claim number" htmlFor={id('number')}>
            <input id={id('number')} className="n-input" name="claim_number" defaultValue={claim.claim_number ?? ''} />
          </Field>
        </div>

        <div className="n-grid c3">
          <Field label="Property" htmlFor={id('property')}>
            {/* The property choice every form has (PropertySelect), each part under its property; the form posts it. */}
            <PropertySelect id={id('property')} choices={properties} value={property || null} none="Not tied to one property"
              onChange={(v) => setProperty(v ?? '')} />
            <input type="hidden" name="property_id" value={property} />
          </Field>
          <Field label="Handled by" htmlFor={id('carrier')}>
            <select id={id('carrier')} className="n-select" name="carrier_id" defaultValue={claim.carrier_id ?? ''}>
              <option value="">The policy&rsquo;s carrier</option>
              {carriers.map((c: any) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Status" htmlFor={id('status')}>
            <select id={id('status')} className="n-select" name="status" value={status} onChange={(e) => setStatus(e.target.value)}>
              {Object.entries(CLAIM_STATUS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </Field>
        </div>

        <div className="n-grid c2">
          <Field label="What happened" htmlFor={id('cause')}>
            <input id={id('cause')} className="n-input" name="cause" defaultValue={claim.cause ?? ''}
              placeholder="water damage, slip and fall, fire" />
          </Field>
          {/* Reserve, paid and deductible are Claims › Amounts: offered only to someone who can change them (review H5). */}
          {editsAmounts && <Field label="Deductible" htmlFor={id('deductible')}>
            <input id={id('deductible')} className="n-input money" name="deductible" inputMode="decimal"
              defaultValue={claim.deductible ?? ''} />
          </Field>}
        </div>

        <Field label="Detail" htmlFor={id('detail')}>
          <textarea id={id('detail')} className="n-textarea" name="description" rows={3} defaultValue={claim.description ?? ''}
            placeholder="Burst riser on the third floor, four units affected." />
        </Field>

        {editsAmounts && <div className="n-grid c2">
          <Field label="Reserve" htmlFor={id('reserve')} hint="What the carrier is holding against it today.">
            <input id={id('reserve')} className="n-input money" name="reserve_amount" inputMode="decimal"
              defaultValue={claim.reserve_amount ?? ''} />
          </Field>
          <Field label="Paid" htmlFor={id('paid')}>
            <input id={id('paid')} className="n-input money" name="paid_amount" inputMode="decimal"
              defaultValue={claim.paid_amount ?? ''} />
          </Field>
        </div>}

        <div className="n-grid c3">
          <Field label="Adjuster" htmlFor={id('adjuster')}>
            <input id={id('adjuster')} className="n-input" name="adjuster_name" defaultValue={claim.adjuster_name ?? ''} />
          </Field>
          {/* Fields of their own: an input only for someone who may change them; anyone else
              sees the value (or Hidden), and the save leaves it as it is. */}
          <Field label="Their email" htmlFor={canEmail ? id('email') : undefined}>
            {canEmail ? <input id={id('email')} className="n-input" name="adjuster_email" autoComplete="off" defaultValue={claim.adjuster_email ?? ''} />
              : <div>{shown('adjuster_email')}</div>}
          </Field>
          <Field label="Their phone" htmlFor={canPhone ? id('phone') : undefined}>
            {canPhone ? <input id={id('phone')} className="n-input" type="tel" name="adjuster_phone" defaultValue={claim.adjuster_phone ?? ''} />
              : <div>{shown('adjuster_phone')}</div>}
          </Field>
        </div>

        {(status === 'closed' || status === 'settled' || status === 'denied') && (
          <div className="n-grid c2">
            <Field label="Closed on" htmlFor={id('closed')}>
              <input id={id('closed')} className="n-input" type="date" name="closed_date" defaultValue={claim.closed_date ?? ''} />
            </Field>
            <Field label="How it ended" htmlFor={id('outcome')}>
              <input id={id('outcome')} className="n-input" name="outcome" defaultValue={claim.outcome ?? ''}
                placeholder="Settled at $14,200 net of the deductible." />
            </Field>
          </div>
        )}
      </form>
    </Drawer>
  );
}
