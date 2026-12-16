'use client';

import { useState } from 'react';
import type { OfferView, UnitView } from '@/lib/leasing-data';
import { removeOffer, saveOffer } from '@/lib/leasing-unit-actions';
import { useRun } from '@/lib/useRun';
import { Button, Confirm, DataTable, Drawer, Field, Fold, MultiSelect, PropertyPicker, fmtDate, fmtMoney, type Column } from '@/components/ui';
import { formChoices, nodeOf, type Foundation } from '@/lib/property-foundation';

/*
 * First-month offers (owner, Dec 8 2026: "a feature that we can turn on that we offer sometimes that the
 * first month that the prospect moves in we only charge $99"): on a property or one unit, until an end date.
 * Shown beside the unit's rent and expected by the lead's Payments received step.
 */
export default function Offers({ offers, canEdit, onAdd }: { offers: OfferView[]; canEdit: boolean; onAdd: () => void }) {
  const [removing, setRemoving] = useState<OfferView | null>(null);
  const { run, busy } = useRun();
  if (!offers.length && !canEdit) return null;
  const cols: Column<OfferView>[] = [
    { key: 'where', label: 'On', sortValue: (o) => `${o.property_name} ${o.unit_name ?? ''}`, render: (o) => <>
      <div className="n-strong">{o.unit_name ? `Unit ${o.unit_name}` : 'Every unit'}</div><div className="n-sub">{o.property_name}</div></> },
    { key: 'first_month_cents', label: 'First month', kind: 'money', render: (o) => fmtMoney(o.first_month_cents / 100) },
    { key: 'ends_on', label: 'Until', render: (o) => <>{fmtDate(o.ends_on)}{o.starts_on && <div className="n-sub">From {fmtDate(o.starts_on)}</div>}</> },
    { key: 'note', label: 'Note', phoneHide: true, noSort: true, render: (o) => o.note ?? <span className="n-sub">None</span> },
    ...(canEdit ? [{ key: 'end', label: '', noSort: true, render: (o: OfferView) => <Button size="sm" variant="ghost" onClick={() => setRemoving(o)}>Remove</Button> } as Column<OfferView>] : []),
  ];
  // One line at the top of the page, folded (owner, Dec 8 2026: "Make sure the offer option and list do not take up
  // too much of the page on top"); the list opens under it. Adding one is the page's "Add a first-month offer".
  const sum = !offers.length ? 'None on now.'
    : `${offers.length} on now: ${[...new Set(offers.map((o) => o.property_name))].slice(0, 3).join(', ')}${new Set(offers.map((o) => o.property_name)).size > 3 ? ' and more' : ''}.`;
  return (
    <Fold title="First-month offers" summary={sum}>
      {offers.length
        ? <DataTable rows={offers} rowKey={(o) => o.id} columns={cols} defaultSort={{ key: 'ends_on', dir: 'asc' }} stickyKey="leasing.offers" />
        : <p className="n-sub">No offer on now. {canEdit ? <>Add one to charge less for the first month at a property or a unit. <Button size="sm" onClick={onAdd}>Add a first-month offer</Button></> : null}</p>}
      <p className="n-footnote">Nothing is posted to Rent Manager: charge the first month there as usual.</p>
      {removing && <Confirm danger title="Remove this offer?" confirmLabel="Remove" busy={busy} onClose={() => setRemoving(null)}
        onConfirm={() => run(() => removeOffer(removing.id)).then((r) => { if (r.ok) setRemoving(null); })}>
        <p>{removing.unit_name ? `Unit ${removing.unit_name}` : 'Every unit'} at {removing.property_name} goes back to the full first month. A lead already
          signed keeps what Rent Manager charged them.</p>
      </Confirm>}
    </Fold>
  );
}

/** What an offer does, said wherever one is set. Nothing goes to Rent Manager (owner, Dec 8 2026: "The portal does not
 * have to post the charge to RM at all"). */
export const OFFER_LINE = 'A lower first month for properties or units, until a date. It shows on the units and the leads, and the lead’s Payments received step expects it for the first month; the deposit stays the same. Nothing is posted to Rent Manager: charge the first month there as usual.';

/** Add offers on one or more properties and units; from a unit's drawer it starts on that unit. */
export function OfferDrawer({ units, foundation, onClose, start }: { units: UnitView[]; foundation: Foundation; onClose: () => void; start?: { property_id: string; unit_id: string } }) {
  const { run, busy } = useRun();
  // The one property list (owner, Dec 16 2026): Rent Manager properties with their buildings folded in, and the
  // property groups; only those with a unit here. An offer on a property covers its buildings (withCovers).
  const pathOf = (id: string) => nodeOf(foundation, id)?.path ?? [id];
  const withUnits = new Set(units.flatMap((u) => pathOf(u.property_id)));
  const choices = formChoices(foundation, { module: 'leasing', keep: start ? [start.property_id] : [] }).filter((c) => withUnits.has(c.id));
  const [x, setX] = useState({ property_ids: start?.property_id ? [start.property_id] : [] as string[], unit_ids: start?.unit_id ? [start.unit_id] : [] as string[],
    first_month: '99', starts_on: '', ends_on: '', note: '' });
  const many = x.property_ids.length > 1;
  // The units of the properties chosen, each named with its property when there are several.
  const under = (u: UnitView, ids: string[]) => pathOf(u.property_id).some((p) => ids.includes(p));
  const here = units.filter((u) => under(u, x.property_ids))
    .sort((a, b) => a.property_name.localeCompare(b.property_name) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const save = async () => {
    const r = await run(() => saveOffer({ ...x, starts_on: x.starts_on || null }));
    if (r?.ok) onClose();
  };
  return (
    <Drawer title="Add a first-month offer" context="Units" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save the offer</Button></>}>
      <div className="n-stack loose">
        <p className="n-sub">{OFFER_LINE}</p>
        <Field label="Properties" htmlFor="o-prop" hint="Choose one or more.">
          <PropertyPicker id="o-prop" choices={choices} value={x.property_ids}
            onChange={(v) => setX({ ...x, property_ids: v, unit_ids: x.unit_ids.filter((id) => { const u = units.find((y) => y.id === id); return !!u && under(u, v); }) })} />
        </Field>
        <Field label="Units" htmlFor="o-unit" optional hint="None chosen: every unit at the properties. A property with units chosen has the offer on those units only; a unit’s own offer comes first.">
          <MultiSelect id="o-unit" form noAll disabled={!x.property_ids.length} label="Units" all="Every unit" noun="units" value={x.unit_ids}
            items={here.map((u) => ({ key: u.id, label: many ? `${u.name}, ${u.property_name}` : u.name }))}
            onChange={(v) => setX({ ...x, unit_ids: v })} />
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
