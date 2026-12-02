'use client';

/**
 * Renewing a property policy and a liability policy on the same property as one package, and a
 * package as separate property and liability policies (owner, Nov 25 2026). Used from a renewal's
 * last step and from the policy page; the rules are in lib/renewal-package.ts.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Seg } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { PAY_TYPE_LABEL } from '@/lib/format';
import { PROPERTY_CODES, LIABILITY_CODES, isPackage, combinePartners, combinedKinds } from '@/lib/renewal-package';
import { renewAsPackage, renewAsSeparate } from '@/lib/renewal-actions';
import { PayPlanFields } from './NewTermFields';

export type RenewMode = 'same' | 'package' | 'separate';

/** Which ways this policy can renew besides as itself. */
export function renewModes(policy: { id: string; code: string | null; propertyIds: string[] }, neighbours: any[]) {
  // Any live policy on the same property can renew with this one as one policy (owner, Nov 26 2026),
  // not only a property and a liability policy as a package.
  const partners = combinePartners({ id: policy.id, propertyIds: policy.propertyIds }, neighbours);
  return {
    partners,
    package: partners.length > 0,
    separate: isPackage(policy.code),
  };
}

export function RenewModePicker({ value, onChange, modes }: {
  value: RenewMode; onChange: (m: RenewMode) => void; modes: { package: boolean; separate: boolean };
}) {
  if (!modes.package && !modes.separate) return null;
  return (
    <Seg<RenewMode> label="How it renews" value={value} onChange={onChange} items={[
      { key: 'same', label: 'As it is' },
      ...(modes.package ? [{ key: 'package' as const, label: 'As one with another policy' }] : []),
      ...(modes.separate ? [{ key: 'separate' as const, label: 'As separate policies' }] : []),
    ]} />
  );
}

const yearOn = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * One policy in place of this one and another on the same property: a package for a property and a
 * liability policy, or one policy of their kind for two umbrellas, two floods (owner, Nov 26 2026).
 */
export function PackageForm({ cycleId, policy, partners, types, carriers, premium, carrierId, start, onDone, onCancel, defaultOther }: {
  cycleId: string | null; policy: any; partners: any[]; types: any[]; carriers: any[]; defaultOther?: string | null;
  premium: number | null; carrierId: string | null; start: string; onDone: (id: string) => void; onCancel: () => void;
}) {
  const { run, busy } = useRun();
  const [other, setOther] = useState<string>(partners.find((p: any) => p.id === defaultOther)?.id ?? partners[0]?.id ?? '');
  const partner = partners.find((p: any) => p.id === other);
  const ownCode = types.find((t: any) => t.id === policy.policy_type_id)?.code ?? policy.policy_types?.code ?? null;
  const { kinds, preferred } = combinedKinds(types, [ownCode, partner?.code ?? null]);
  const asPackage = kinds.every((t: any) => isPackage(t.code));
  return (
    <form className="n-stack" onSubmit={async (e) => {
      e.preventDefault();
      const r: any = await run(() => renewAsPackage(cycleId, [policy.id, other], new FormData(e.currentTarget)), false);
      if (r.ok && r.id) onDone(r.id);
    }}>
      <p className="n-sub">Use this when the carrier writes this policy and another one as a single policy from now on: a
        property and a liability policy as one package, or an umbrella and an excess as one umbrella. Both end at
        renewal, the new policy carries every property either covered, and each old policy links to it, so each
        history shows where it went. Enter the new policy with the number on its binder (it can be the same number
        as one of the old ones).</p>
      <div className="n-field"><label htmlFor="pkg-other">Together with</label>
        <select id="pkg-other" className="n-select" value={other} onChange={(e) => setOther(e.target.value)} required>
          {partners.map((p: any) => <option key={p.id} value={p.id}>{p.policy_number} · {p.type ?? p.code}
            {p.carrier ? ` · ${p.carrier}` : ''}{p.is_draft ? ' · draft' : ''}</option>)}
        </select></div>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor="pkg-type">{asPackage ? 'Kind of package' : 'Kind of policy'}</label>
          <select key={other} id="pkg-type" className="n-select" name="policy_type_id" required defaultValue={preferred ?? ''}>
            {kinds.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
        <div className="n-field"><label htmlFor="pkg-number">Policy number</label>
          <input id="pkg-number" name="policy_number" required placeholder="from the binder" /></div>
      </div>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor="pkg-eff">Starts</label>
          <input id="pkg-eff" type="date" name="effective_date" defaultValue={start} required /></div>
        <div className="n-field"><label htmlFor="pkg-exp">Expires</label>
          <input id="pkg-exp" type="date" name="expiration_date" defaultValue={yearOn(start)} required /></div>
      </div>
      <div className="n-field"><label htmlFor="pkg-carrier">Carrier</label>
        <select id="pkg-carrier" className="n-select" name="carrier_id" defaultValue={carrierId ?? ''}>
          <option value="">—</option>
          {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <PayPlanFields premium={premium} start={start} payType={null} />
      <p className="n-hint">Each property’s share of the premium is spread in the proportions the two policies carried,
        to the penny. Check it against the broker’s breakdown on the new policy.</p>
      <div className="n-row end">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy || !other || !kinds.length}>{asPackage ? 'Enter the package' : 'Enter the new policy'}</Button>
      </div>
    </form>
  );
}

/** A property policy and a liability policy in place of this package. */
export function SeparateForm({ cycleId, policy, types, carriers, carrierId, start, onDone, onCancel, parts }: {
  cycleId: string | null; policy: any; types: any[]; carriers: any[]; carrierId: string | null;
  /** The premiums of a quote offered as separate policies, property first. */
  parts?: { type_code: string | null; premium: number | null }[] | null;
  start: string; onDone: (id: string) => void; onCancel: () => void;
}) {
  const { run, busy } = useRun();
  const pick = (codes: string[]) => types.find((t: any) => codes.includes(String(t.code).toUpperCase()))?.id ?? '';
  const part = (k: 'a' | 'b', label: string, codes: string[]) => (
    <fieldset className="n-fieldset n-stack tight">
      <legend className="n-strong">{label}</legend>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor={`sep-${k}-type`}>Kind</label>
          <select id={`sep-${k}-type`} className="n-select" name={`${k}_policy_type_id`} defaultValue={pick(codes)} required>
            {types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
        <div className="n-field"><label htmlFor={`sep-${k}-number`}>Policy number</label>
          <input id={`sep-${k}-number`} name={`${k}_policy_number`} required /></div>
      </div>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor={`sep-${k}-premium`}>Premium</label>
          <input id={`sep-${k}-premium`} className="n-input money" name={`${k}_total_premium`} required
            defaultValue={parts?.[k === 'a' ? 0 : 1]?.premium ?? ''} /></div>
        <div className="n-field"><label htmlFor={`sep-${k}-carrier`}>Carrier</label>
          <select id={`sep-${k}-carrier`} className="n-select" name={`${k}_carrier_id`} defaultValue={carrierId ?? ''}>
            <option value="">—</option>
            {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>
      </div>
    </fieldset>
  );
  return (
    <form className="n-stack" onSubmit={async (e) => {
      e.preventDefault();
      const r: any = await run(() => renewAsSeparate(cycleId, policy.id, new FormData(e.currentTarget)), false);
      if (r.ok && r.id) onDone(r.id);
    }}>
      <p className="n-sub">The package ends at renewal and two policies take its place, each carrying its properties.
        Both link back to the package, and its history shows both.</p>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor="sep-eff">Start</label>
          <input id="sep-eff" type="date" name="effective_date" defaultValue={start} required /></div>
        <div className="n-field"><label htmlFor="sep-exp">Expire</label>
          <input id="sep-exp" type="date" name="expiration_date" defaultValue={yearOn(start)} required /></div>
      </div>
      {part('a', 'The property policy', PROPERTY_CODES)}
      {part('b', 'The liability policy', LIABILITY_CODES)}
      <div className="n-row end">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy}>Enter both policies</Button>
      </div>
    </form>
  );
}

/** Where a new policy is finished: its own page. */
export function useOpenPolicy() {
  const router = useRouter();
  return (id: string) => router.push(`/policies/${id}`);
}
