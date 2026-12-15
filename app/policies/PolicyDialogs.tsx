'use client';

import { Badge, Drawer, Button, TextButton, fmtMoney } from '@/components/ui';
import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useToast } from '@/components/Toast';
import AddInsuranceProperty from './AddInsuranceProperty';
import { PAY_TYPE_LABEL, CATEGORY_LABEL, groupTypes } from '@/lib/format';
import { createPolicy, renewPolicy } from '@/lib/actions';
import { useCan } from '@/components/Session';
import { todayNY } from '@/lib/dates';

const addYear = (iso: string) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y + 1, m - 1, d)).toISOString().slice(0, 10);
};

/* ------------------------------------------------------------- new policy */

export function NewPolicyButton({ carriers, ptypes, brokerages, contacts, properties, locations = [], entities = [] }: any) {
  const editsMoney = useCan('insurance.policies.money', 'edit');
  const params = useSearchParams();
  const [open, setOpen] = useState(false);

  // The rail's "+ New policy" links here with ?new=1 so the dialog can be
  // opened from any page in the app, not just this one.
  useEffect(() => { if (params.get('new') === '1') setOpen(true); }, [params]);
  const [busy, setBusy] = useState(false);
  const [eff, setEff] = useState('');
  // A policy to track (a draft that goes live), or a past policy kept for the record (lib/past-policy).
  const [past, setPast] = useState(false);
  const [brokerageId, setBrokerageId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  // Properties added here that Rent Manager doesn't have yet (Insurance only), shown until the page reloads.
  const [added, setAdded] = useState<any[]>([]);
  const [adding, setAdding] = useState(false);
  const canAddProperty = useCan('insurance.lists.properties', 'edit');
  const toast = useToast();
  const router = useRouter();

  const visibleContacts = useMemo(
    () => contacts.filter((c: any) => !brokerageId || c.brokerage_id === brokerageId),
    [contacts, brokerageId]
  );
  const matches = useMemo(() => {
    const n = search.trim().toLowerCase();
    return [...added, ...properties].filter((p: any) => !n || p.name.toLowerCase().includes(n));
  }, [properties, added, search]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    picked.forEach((id) => fd.append('property_ids', id));
    if (past) fd.set('record_only', '1');
    setBusy(true);
    const r: any = await createPolicy(fd);
    setBusy(false);
    toast(r.ok ? r.message : r.error, r.ok);
    if (r.ok) { setOpen(false); router.push(`/policies/${r.id}`); }
  }

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>New policy</Button>
      {open && (
        <Drawer title="New policy"
          context={past ? 'Kept for the record: it never goes live' : 'Starts as a draft: nothing posts until it goes live'}
          onClose={() => setOpen(false)}
          note={past ? 'A past policy posts nothing and is never paid through the portal.' : 'A draft generates no accruals.'}
          footer={<>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="new-policy" disabled={busy}>
              {busy ? 'Creating…' : past ? 'Record the past policy' : 'Create draft'}</Button>
          </>}>
          <form id="new-policy" onSubmit={submit} className="n-stack">
            <fieldset className="n-choices">
              <legend>What you are entering</legend>
              <label className="n-choice">
                <span><input type="radio" name="kind" checked={!past} onChange={() => setPast(false)} />A policy to track</span>
                <small>Starts as a draft and posts its schedule once it goes live.</small>
              </label>
              <label className="n-choice">
                <span><input type="radio" name="kind" checked={past} onChange={() => setPast(true)} />A past policy, for the record</span>
                <small>Ended before the portal tracked it. For its claims and its place before a later policy.</small>
              </label>
            </fieldset>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-policy-number">Policy number</label>
                <input id="pdlg-policy-number" name="policy_number" required autoFocus />
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-policy-type-id">Type</label>
                <select id="pdlg-policy-type-id" className="n-select" name="policy_type_id" required>
                  <option value="">—</option>
                  {groupTypes(ptypes).map((g) => (
                    <optgroup key={g.category} label={CATEGORY_LABEL[g.category]}>
                      {g.types.map((t: any) =>
                        <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
            </div>

            {/* Without a pay type (a past policy) the carrier has the row to itself, not half of it. */}
            <div className={past ? 'n-stack' : 'n-form-grid'}>
              <div className="n-field">
                <label htmlFor="pdlg-carrier-id">Carrier</label>
                <select id="pdlg-carrier-id" className="n-select" name="carrier_id">
                  <option value="">—</option>
                  {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              {/* A past policy is never paid through the portal, so it has no pay type. */}
              {!past && <div className="n-field">
                <label htmlFor="pdlg-pay-type">Pay type</label>
                <select id="pdlg-pay-type" className="n-select" name="pay_type">
                  <option value="">—</option>
                  {Object.entries(PAY_TYPE_LABEL).map(([k, v]) =>
                    <option key={k} value={k}>{v}</option>)}
                </select>
              </div>}
            </div>

            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-brokerage-id">Brokerage</label>
                <select id="pdlg-brokerage-id" className="n-select" name="brokerage_id" value={brokerageId}
                  onChange={(e) => setBrokerageId(e.target.value)}>
                  <option value="">—</option>
                  {brokerages.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-broker-contact-id">Contact</label>
                <select id="pdlg-broker-contact-id" className="n-select" name="broker_contact_id">
                  <option value="">—</option>
                  {visibleContacts.map((c: any) =>
                    <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </div>

            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-effective-date">Effective</label>
                <input id="pdlg-effective-date" type="date" name="effective_date" required value={eff}
                  onChange={(e) => setEff(e.target.value)} />
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-expiration-date">Expires</label>
                <input id="pdlg-expiration-date" type="date" name="expiration_date" required
                  key={eff} defaultValue={addYear(eff)} max={past ? todayNY() : undefined} />
                <div className="n-hint">{past
                  ? 'By today, and by the start of the policy that came after it.'
                  : 'Defaults to a year out.'}</div>
              </div>
            </div>

            {/* The premium is Money and accruals: entered only by someone who can change it (review H5). */}
            {editsMoney && <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-total-premium">Total premium</label>
                <input id="pdlg-total-premium" className="n-input money" name="total_premium" required={!past} placeholder="0.00" />
                <div className="n-hint">{past
                  ? 'If you know it, from the declarations page. Kept for the record; counted nowhere.'
                  : 'Everything invoiced, taxes and fees included.'}</div>
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-taxes-and-fees">Of which taxes &amp; fees</label>
                <input id="pdlg-taxes-and-fees" className="n-input money" name="taxes_and_fees" placeholder="optional" />
                <div className="n-hint">Used only for refund maths.</div>
              </div>
            </div>}

            <div className="n-field">
              <label htmlFor="pdlg-properties-covered-selec">Properties covered ({picked.length} selected)</label>
              <input id="pdlg-properties-covered-selec" value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter properties…" />
              <div className="n-picklist" role="group" aria-label="Properties covered">
                {matches.map((p: any) => {
                  const on = picked.includes(p.id);
                  return (
                    <label key={p.id} className="n-check">
                      <input type="checkbox" checked={on}
                        onChange={() => setPicked(on
                          ? picked.filter((x) => x !== p.id) : [...picked, p.id])} />
                      <span className="n-grow">{p.name}{p.insuranceOnly && <> <Badge>Insurance only</Badge></>}</span>
                      {p.unit_count && <span className="n-sub n-tabular">{p.unit_count} units</span>}
                    </label>
                  );
                })}
              </div>
              {canAddProperty && (adding
                ? <AddInsuranceProperty locations={locations} entities={entities} onCancel={() => setAdding(false)}
                    onAdded={(p) => { setAdded([{ ...p, insuranceOnly: true }, ...added]); setPicked([...picked, p.id]); setAdding(false); }} />
                : <TextButton type="button" onClick={() => setAdding(true)}>Not in the list? Add a property Insurance covers</TextButton>)}
              <div className="n-hint">
                {past
                  ? 'The properties it covered. A later policy on the same property can then be linked as coming after it.'
                  : 'One property means the breakdown ties automatically. Several means the broker split is needed before it can go live.'}
              </div>
            </div>

          </form>
        </Drawer>
      )}
    </>
  );
}

/* ----------------------------------------------------------------- renewal */

/**
 * Renew a policy. With `onClose`, it is opened from elsewhere (a policy's Actions menu): no
 * button of its own, and the window is open for as long as it is shown.
 */
export function RenewButton({ policy, carriers, hasBreakdown, onClose: closed }: any) {
  // A renewal carries the premium forward: Money and accruals at Edit (review H5; renewPolicy says the same).
  const editsMoney = useCan('insurance.policies.money', 'edit');
  const [shown, setShown] = useState(false);
  const open = closed ? true : shown;
  const setOpen = (v: boolean) => { if (closed && !v) closed(); else setShown(v); };
  const [busy, setBusy] = useState(false);
  const [eff, setEff] = useState(policy.expiration_date);
  const toast = useToast();
  const router = useRouter();

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const r: any = await renewPolicy(policy.id, new FormData(e.currentTarget));
    setBusy(false);
    toast(r.ok ? r.message : r.error, r.ok);
    if (r.ok) { setOpen(false); router.push(`/policies/${r.id}`); }
  }

  if (!editsMoney) return null;
  return (
    <>
      {!closed && <Button size="sm" onClick={() => setOpen(true)}>Renew…</Button>}
      {open && (
        <Drawer title={`Renew ${policy.policy_number}`} context="Creates a new draft that follows this policy" onClose={() => setOpen(false)}
          note="The current policy is not changed."
          footer={<>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="renew-policy" busy={busy}>Create the renewal draft</Button>
          </>}>
          <p className="n-sub">
            This creates a <strong>new draft</strong> pointing back at this policy. Nothing
            about the current record changes — its accruals, documents and history stay
            exactly as they are, and the two appear side by side in renewal analytics.
          </p>
          <form id="renew-policy" onSubmit={submit} className="n-stack">
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-policy-number-2">New policy number</label>
                <input id="pdlg-policy-number-2" name="policy_number" defaultValue={policy.policy_number} required />
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-carrier-id-2">Carrier</label>
                <select id="pdlg-carrier-id-2" className="n-select" name="carrier_id" defaultValue={policy.carrier_id ?? ''}>
                  <option value="">—</option>
                  {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <div className="n-hint">Change it if you moved markets.</div>
              </div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-effective-date-2">Effective</label>
                <input id="pdlg-effective-date-2" type="date" name="effective_date" value={eff} required
                  onChange={(e) => setEff(e.target.value)} />
                <div className="n-hint">Defaults to the day this one expires.</div>
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-expiration-date-2">Expires</label>
                <input id="pdlg-expiration-date-2" type="date" name="expiration_date" key={eff}
                  defaultValue={addYear(eff)} required />
              </div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-total-premium-2">New total premium</label>
                <input id="pdlg-total-premium-2" className="n-input money" name="total_premium"
                  defaultValue={policy.total_premium} required />
                <div className="n-hint">Was {fmtMoney(policy.total_premium)}.</div>
              </div>
              <div className="n-field">
                <label htmlFor="pdlg-taxes-and-fees-2">Of which taxes &amp; fees</label>
                <input id="pdlg-taxes-and-fees-2" className="n-input money" name="taxes_and_fees"
                  defaultValue={policy.taxes_and_fees ?? ''} placeholder="optional" />
              </div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="pdlg-pay-type-2">Pay type</label>
                <select id="pdlg-pay-type-2" className="n-select" name="pay_type" defaultValue={policy.pay_type ?? ''}>
                  <option value="">—</option>
                  {Object.entries(PAY_TYPE_LABEL).map(([k, v]) =>
                    <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>
            {hasBreakdown && (
              <label className="n-check">
                <input type="checkbox" name="carry_breakdown" />
                <span>
                  Carry last year’s property split forward, scaled to the new premium.
                  <span className="n-hint n-block">
                    A starting point only — replace it with the broker’s actual breakdown
                    before going live.
                  </span>
                </span>
              </label>
            )}
          </form>
        </Drawer>
      )}
    </>
  );
}
