'use client';

import { useState } from 'react';
import type { OfferView, UnitView } from '@/lib/leasing-data';
import { removeOffer, saveOffer } from '@/lib/leasing-unit-actions';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Button, Card, CardHead, DataTable, Dialog, Drawer, Field, fmtDate, fmtMoney, type Column } from '@/components/ui';

/*
 * First-month offers (owner, Dec 8 2026: "a feature that we can turn on that we offer sometimes that the
 * first month that the prospect moves in we only charge $99"): on a property or one unit, until an end date.
 * Shown beside the unit's rent and expected by the lead's Payments received step.
 */
export default function Offers({ offers, canEdit, onAdd }: { offers: OfferView[]; canEdit: boolean; onAdd: () => void }) {
  const [removing, setRemoving] = useState<OfferView | null>(null);
  const { run, busy } = useAct();
  if (!offers.length && !canEdit) return null;
  const cols: Column<OfferView>[] = [
    { key: 'where', label: 'On', sortValue: (o) => `${o.property_name} ${o.unit_name ?? ''}`, render: (o) => <>
      <div className="n-strong">{o.unit_name ? `Unit ${o.unit_name}` : 'Every unit'}</div><div className="n-sub">{o.property_name}</div></> },
    { key: 'first_month_cents', label: 'First month', kind: 'money', render: (o) => fmtMoney(o.first_month_cents / 100) },
    { key: 'ends_on', label: 'Until', render: (o) => <>{fmtDate(o.ends_on)}{o.starts_on && <div className="n-sub">From {fmtDate(o.starts_on)}</div>}</> },
    { key: 'note', label: 'Note', phoneHide: true, noSort: true, render: (o) => o.note ?? <span className="n-sub">None</span> },
    ...(canEdit ? [{ key: 'end', label: '', noSort: true, render: (o: OfferView) => <Button size="sm" variant="ghost" onClick={() => setRemoving(o)}>Remove</Button> } as Column<OfferView>] : []),
  ];
  return (
    <Card clip aria-label="First-month offers">
      <CardHead title="First-month offers" sub={OFFER_LINE}
        actions={canEdit ? <Button size="sm" onClick={onAdd}>Add an offer</Button> : null} />
      <DataTable rows={offers} rowKey={(o) => o.id} columns={cols} defaultSort={{ key: 'ends_on', dir: 'asc' }} stickyKey="leasing.offers"
        empty="No offer on now. Add one to charge less for the first month at a property or a unit." />
      {removing && <Dialog title="Remove this offer?" onClose={() => setRemoving(null)}
        footer={<><Button onClick={() => setRemoving(null)}>Keep it</Button>
          <Button variant="danger" busy={busy} onClick={() => run(() => removeOffer(removing.id)).then((r) => { if (r?.ok) setRemoving(null); })}>Remove</Button></>}>
        <p>{removing.unit_name ? `Unit ${removing.unit_name}` : 'Every unit'} at {removing.property_name} goes back to the full first month. A lead already
          signed keeps what Rent Manager charged them.</p>
      </Dialog>}
    </Card>
  );
}

/** What an offer does, said wherever one is set. Nothing goes to Rent Manager (owner, Dec 8 2026: "The portal does not
 * have to post the charge to RM at all"). */
export const OFFER_LINE = 'A lower first month for a property or one unit, until a date. It shows on the units and the leads, and the lead’s Payments received step expects it for the first month; the deposit stays the same. Nothing is posted to Rent Manager: charge the first month there as usual.';

/** Add an offer; from a unit's drawer it starts on that unit. */
export function OfferDrawer({ units, onClose, start }: { units: UnitView[]; onClose: () => void; start?: { property_id: string; unit_id: string } }) {
  const { run, busy } = useAct();
  const properties = [...new Map(units.map((u) => [u.property_id, u.property_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const [x, setX] = useState({ property_id: start?.property_id ?? '', unit_id: start?.unit_id ?? '', first_month: '99', starts_on: '', ends_on: '', note: '' });
  const [error, setError] = useState<string | null>(null);
  const here = units.filter((u) => u.property_id === x.property_id).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const save = async () => {
    setError(null);
    const r = await run(() => saveOffer({ ...x, unit_id: x.unit_id || null, starts_on: x.starts_on || null }), { quiet: true });
    if (r?.ok) onClose(); else if (r && r.ok === false) setError(r.error);
  };
  return (
    <Drawer title="Add a first-month offer" context="Units" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save the offer</Button></>}>
      <div className="n-stack loose">
        {error && <Alert tone="stop" title={error} />}
        <p className="n-sub">{OFFER_LINE}</p>
        <Field label="Property" htmlFor="o-prop">
          <select id="o-prop" className="n-select" value={x.property_id} onChange={(e) => setX({ ...x, property_id: e.target.value, unit_id: '' })}>
            <option value="">Choose the property</option>
            {properties.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label="Unit" htmlFor="o-unit" optional hint="Left as every unit, the offer is on each unit at the property; a unit’s own offer comes first.">
          <select id="o-unit" className="n-select" value={x.unit_id} disabled={!x.property_id} onChange={(e) => setX({ ...x, unit_id: e.target.value })}>
            <option value="">Every unit</option>
            {here.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="First month" htmlFor="o-amount" hint="What the first month’s rent is while the offer is on.">
          <span className="n-with-unit"><span>$</span><input id="o-amount" className="n-input" inputMode="decimal" value={x.first_month}
            onChange={(e) => setX({ ...x, first_month: e.target.value })} /></span>
        </Field>
        <div className="n-form-grid">
          <Field label="From" htmlFor="o-from" optional hint="Left empty, from today.">
            <input id="o-from" className="n-input" type="date" value={x.starts_on} onChange={(e) => setX({ ...x, starts_on: e.target.value })} />
          </Field>
          <Field label="Until" htmlFor="o-until" hint="The last day it is on.">
            <input id="o-until" className="n-input" type="date" value={x.ends_on} onChange={(e) => setX({ ...x, ends_on: e.target.value })} />
          </Field>
        </div>
        <Field label="Note" htmlFor="o-note" optional>
          <input id="o-note" className="n-input" value={x.note} maxLength={300} onChange={(e) => setX({ ...x, note: e.target.value })} />
        </Field>
      </div>
    </Drawer>
  );
}
