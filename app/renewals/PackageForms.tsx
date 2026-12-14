'use client';

/**
 * Renewing a property policy and a liability policy on the same property as one package, and a
 * package as separate policies (each with its own carrier) (owner, Nov 25 2026). Used from a renewal's
 * last step and from the policy page; the rules are in lib/renewal-package.ts.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Seg, TextButton } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { PAY_TYPE_LABEL } from '@/lib/format';
import { PROPERTY_CODES, LIABILITY_CODES, MAX_PARTS, isPackage, combineCandidates, combinedKinds, type StructurePart, type CombineWith } from '@/lib/renewal-package';
import { renewAsPackage, renewAsSeparate } from '@/lib/renewal-actions';
import { PayPlanFields } from './NewTermFields';

export type RenewMode = 'same' | 'package' | 'separate';

/** Which ways this policy can renew besides as itself. */
export function renewModes(policy: { id: string; code: string | null; propertyIds: string[]; expiration_date?: string | null;
  carrier?: string | null }, neighbours: any[]) {
  // Any policy in force when this one ends can renew with it as one policy (owner, Nov 26 2026; any property
  // since Dec 14 2026), the likeliest first; a package, or any policy with two or more properties, can renew
  // as separate policies (by kind, or divided by its properties).
  const partners = combineCandidates({ id: policy.id, propertyIds: policy.propertyIds,
    expiration_date: policy.expiration_date ?? null, carrier: policy.carrier ?? null }, neighbours);
  return {
    partners,
    package: partners.length > 0,
    separate: isPackage(policy.code) || new Set(policy.propertyIds).size >= 2,
  };
}

export function RenewModePicker({ value, onChange, modes }: {
  value: RenewMode; onChange: (m: RenewMode) => void; modes: { package: boolean; separate: boolean };
}) {
  if (!modes.package && !modes.separate) return null;
  return (
    <Seg<RenewMode> label="How it renews" value={value} onChange={onChange} items={[
      { key: 'same', label: 'As it is' },
      ...(modes.package ? [{ key: 'package' as const, label: 'As one with other policies' }] : []),
      ...(modes.separate ? [{ key: 'separate' as const, label: 'As separate policies' }] : []),
    ]} />
  );
}

const yearOn = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
};

/** A policy's label in a list: number, kind, carrier, and draft when it is one. */
const partnerLabel = (p: any) => [p.policy_number, p.type ?? p.code, p.carrier, p.is_draft ? 'draft' : null].filter(Boolean).join(' · ');

/**
 * One policy in place of this one and others (owner, Nov 26 2026; any policies since Dec 14 2026): a package
 * for a property and a liability policy, one policy of their kind for two umbrellas or two GL policies with
 * nothing in common, or this policy with some properties brought in from another. Given the combined quote's
 * list, it enters exactly that; without one, one other policy is picked and taken whole.
 */
export function PackageForm({ cycleId, policy, partners, types, carriers, premium, carrierId, start, onDone, onCancel, defaultOther,
  combine, typeCode }: {
  cycleId: string | null; policy: any; partners: any[]; types: any[]; carriers: any[]; defaultOther?: string | null;
  premium: number | null; carrierId: string | null; start: string; onDone: (id: string) => void; onCancel: () => void;
  /** The chosen quote's other policies, whole or some properties each. */
  combine?: CombineWith[] | null;
  /** The chosen quote's kind for the one policy. */
  typeCode?: string | null;
}) {
  const { run, busy } = useRun();
  const fixed = !!combine?.length;
  const [other, setOther] = useState<string>(partners.find((p: any) => p.id === defaultOther)?.id ?? partners[0]?.id ?? '');
  const entries: CombineWith[] = fixed ? combine! : other ? [{ policy_id: other, property_ids: null }] : [];
  const others = entries.map((e) => ({ e, p: partners.find((x: any) => x.id === e.policy_id) ?? null }));
  const ownCode = types.find((t: any) => t.id === policy.policy_type_id)?.code ?? policy.policy_types?.code ?? null;
  const { kinds, preferred } = combinedKinds(types, [ownCode, ...others.map(({ p }) => p?.code ?? null)]);
  const quoted = typeCode ? types.find((t: any) => String(t.code).toUpperCase() === String(typeCode).toUpperCase()) : null;
  // The quote's kind is offered even when the rule would not (a property and a liability policy quoted as one GL).
  const kindList = quoted && !kinds.some((t: any) => t.id === quoted.id) ? [...kinds, quoted] : kinds;
  const asPackage = kindList.every((t: any) => isPackage(t.code));
  const propName = (p: any, id: string) => p?.lines?.find((l: any) => l.property_id === id)?.name ?? 'a property';
  return (
    <form className="n-stack" onSubmit={async (e) => {
      e.preventDefault();
      const r: any = await run(() => renewAsPackage(cycleId, [policy.id, ...entries.map((x) => x.policy_id)], new FormData(e.currentTarget)), false);
      if (r.ok && r.id) onDone(r.id);
    }}>
      <p className="n-sub">Use this when the carrier writes this policy and others as a single policy from now on: a property and
        a liability policy as one package, two GL policies as one, an umbrella and an excess as one umbrella, or this policy
        with some properties of another. A policy taken in whole ends at renewal and its renewal closes; one giving only some
        properties keeps the rest and renews them on its own. Every policy links to the new one, so each history shows where
        it went. Enter the new policy with the number on its binder (it can be the same number as one of the old ones).</p>
      {fixed ? (
        <div className="n-field">
          <span className="n-label">Together with</span>
          <ul className="n-list">
            {others.map(({ e, p }, i) => (
              <li key={e.policy_id}>
                <span className="n-strong">{p ? partnerLabel(p) : 'A policy no longer listed'}</span>
                <span className="n-sub n-block">{e.property_ids == null ? 'All of it'
                  : `Only ${e.property_ids.map((id) => propName(p, id)).join(', ')}; the rest of it renews on its own`}</span>
                <input type="hidden" name={`with_${i}_policy`} value={e.policy_id} />
                {(e.property_ids ?? []).map((id) => <input key={id} type="hidden" name={`with_${i}_props`} value={id} />)}
              </li>
            ))}
          </ul>
          <span className="n-hint">As the chosen quote offered it.</span>
        </div>
      ) : (
        <div className="n-field"><label htmlFor="pkg-other">Together with</label>
          <select id="pkg-other" className="n-select" value={other} onChange={(e) => setOther(e.target.value)} required>
            {partners.map((p: any) => <option key={p.id} value={p.id}>{partnerLabel(p)}</option>)}
          </select>
          <input type="hidden" name="with_0_policy" value={other} /></div>
      )}
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor="pkg-type">{asPackage ? 'Kind of package' : 'Kind of policy'}</label>
          <select key={other} id="pkg-type" className="n-select" name="policy_type_id" required defaultValue={quoted?.id ?? preferred ?? ''}>
            {kindList.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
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
      <p className="n-hint">Each property’s share of the premium is spread in the proportions the old policies carried,
        to the penny. Check it against the broker’s breakdown on the new policy.</p>
      <div className="n-row end">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy || !entries.length || !kindList.length}>{asPackage ? 'Enter the package' : 'Enter the new policy'}</Button>
      </div>
    </form>
  );
}

/**
 * Two or more policies in place of this one: a package as a property and a liability policy, each with its
 * own carrier (owner, Dec 10 2026), and another kind when the offer has one (an umbrella); or any policy
 * divided by its properties (owner, Dec 14 2026), each new policy carrying the properties ticked for it.
 */
export function SeparateForm({ cycleId, policy, types, carriers, carrierId, start, onDone, onCancel, parts }: {
  cycleId: string | null; policy: any; types: any[]; carriers: any[]; carrierId: string | null;
  /** The parts of a quote offered as separate policies: kind, premium, carrier and properties each. */
  parts?: StructurePart[] | null;
  start: string; onDone: (id: string) => void; onCancel: () => void;
}) {
  const { run, busy } = useRun();
  const typeOf = (code: string | null | undefined) => types.find((t: any) => String(t.code).toUpperCase() === String(code ?? '').toUpperCase())?.id ?? '';
  const pick = (codes: string[]) => types.find((t: any) => codes.includes(String(t.code).toUpperCase()))?.id ?? '';
  const props = [...new Map((policy.policy_allocations ?? []).filter((a: any) => !a.ended_date && a.property_id)
    .map((a: any) => [a.property_id, a.properties?.name ?? 'A property'])).entries()] as [string, string][];
  const byProperty = props.length >= 2;
  const allIds = props.map(([id]) => id);
  const ownType = policy.policy_type_id ?? typeOf(policy.policy_types?.code);
  const pkg = isPackage(policy.policy_types?.code);
  const [rows, setRows] = useState(() => (parts && parts.length >= 2
    ? parts.map((p, i) => ({ key: i + 1, type: typeOf(p.type_code), carrier: p.carrier_id ?? carrierId ?? '',
      premium: p.premium == null ? '' : String(p.premium), props: p.property_ids ?? allIds }))
    : pkg || !byProperty
      ? [{ key: 1, type: pick(PROPERTY_CODES), carrier: carrierId ?? '', premium: '', props: allIds },
        { key: 2, type: pick(LIABILITY_CODES), carrier: carrierId ?? '', premium: '', props: allIds }]
      // Not a package: divided by its properties, the same kind on each, the last property on its own to start.
      : [{ key: 1, type: ownType, carrier: carrierId ?? '', premium: '', props: allIds.slice(0, -1) },
        { key: 2, type: ownType, carrier: carrierId ?? '', premium: '', props: allIds.slice(-1) }]));
  const setRow = (key: number, patch: any) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // A package's parts are other kinds than a package; a policy divided by property keeps its own kind too.
  const kinds = pkg ? types.filter((t: any) => !isPackage(t.code)) : types;
  const part = (r: typeof rows[number], i: number) => (
    <fieldset key={r.key} className="n-fieldset n-stack tight">
      <legend className="n-strong">{`New policy ${i + 1}`}</legend>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor={`sep-${i}-type`}>Kind</label>
          <select id={`sep-${i}-type`} className="n-select" name={`p${i}_policy_type_id`} value={r.type} required
            onChange={(e) => setRow(r.key, { type: e.target.value })}>
            <option value="">Choose…</option>
            {kinds.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
        <div className="n-field"><label htmlFor={`sep-${i}-number`}>Policy number</label>
          <input id={`sep-${i}-number`} name={`p${i}_policy_number`} required placeholder="from its binder" /></div>
      </div>
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor={`sep-${i}-premium`}>Premium</label>
          <input id={`sep-${i}-premium`} className="n-input money" name={`p${i}_total_premium`} required value={r.premium}
            onChange={(e) => setRow(r.key, { premium: e.target.value })} /></div>
        <div className="n-field"><label htmlFor={`sep-${i}-carrier`}>Carrier</label>
          <select id={`sep-${i}-carrier`} className="n-select" name={`p${i}_carrier_id`} value={r.carrier}
            onChange={(e) => setRow(r.key, { carrier: e.target.value })}>
            <option value="">—</option>
            {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>
      </div>
      {byProperty && (
        <fieldset className="n-fieldset n-stack tight">
          <legend className="n-label">Properties it covers</legend>
          <div className="n-checkcols">
            {props.map(([id, name]) => (
              <label key={id} className="n-check">
                <input type="checkbox" name={`p${i}_props`} value={id} checked={r.props.includes(id)}
                  onChange={() => setRow(r.key, { props: r.props.includes(id) ? r.props.filter((x: string) => x !== id) : [...r.props, id] })} />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {rows.length > 2 && <TextButton className="n-small" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
        Leave this policy out</TextButton>}
    </fieldset>
  );
  return (
    <form className="n-stack" onSubmit={async (e) => {
      e.preventDefault();
      const r: any = await run(() => renewAsSeparate(cycleId, policy.id, new FormData(e.currentTarget)), false);
      if (r.ok && r.id) onDone(r.id);
    }}>
      <p className="n-sub">This policy ends at renewal and separate policies take its place, each with its own carrier: a package
        as a property and a liability policy, or the policy divided by its properties. Every property goes on one of them;
        two of the same kind can’t share a property. All of them link back to this policy, and its history shows them.</p>
      <input type="hidden" name="part_count" value={rows.length} />
      {byProperty && <input type="hidden" name="parts_by_property" value="1" />}
      <div className="n-form-grid">
        <div className="n-field"><label htmlFor="sep-eff">Start</label>
          <input id="sep-eff" type="date" name="effective_date" defaultValue={start} required /></div>
        <div className="n-field"><label htmlFor="sep-exp">Expire</label>
          <input id="sep-exp" type="date" name="expiration_date" defaultValue={yearOn(start)} required /></div>
      </div>
      {rows.map(part)}
      {rows.length < MAX_PARTS && (
        <TextButton className="n-small" onClick={() => setRows((rs) => [...rs,
          { key: rs.reduce((m, x) => Math.max(m, x.key), 0) + 1, type: pkg ? '' : ownType, carrier: rs[rs.length - 1]?.carrier ?? '',
            premium: '', props: pkg ? allIds : [] }])}>
          Add another policy</TextButton>
      )}
      <div className="n-row end">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy}>{rows.length === 2 ? 'Enter both policies' : `Enter the ${rows.length} policies`}</Button>
      </div>
    </form>
  );
}

/** Where a new policy is finished: its own page. */
export function useOpenPolicy() {
  const router = useRouter();
  return (id: string) => router.push(`/policies/${id}`);
}
