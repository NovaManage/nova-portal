'use client';

import { useState } from 'react';
import type { OfferView, UnitView } from '@/lib/leasing-data';
import { removeOffer, saveOffer } from '@/lib/leasing-unit-actions';
import { useRun } from '@/lib/useRun';
import { noProrationTerms, offerWords, specialsOf, whereWords, type Special as SpecialOf } from '@/lib/leasing-closing-core';
export type { Special };
type Special = SpecialOf<OfferView>;
import { Button, Confirm, DataTable, Drawer, Field, Fold, MultiSelect, PropertyPicker, Seg, TextButton, fmtDate, type Column } from '@/components/ui';
import { formChoices, nodeOf, type Foundation } from '@/lib/property-foundation';

/*
 * Move-in offers, on a property or one unit, until an end date. Two kinds:
 * - a lower first month (owner, Dec 8 2026: "a feature that we can turn on that we offer sometimes that the first month
 *   that the prospect moves in we only charge $99"), expected by the lead's Payments received step;
 * - no prorated rent (owner, Dec 16 2026, the leasing manager's December promotion: move in as early as Dec 28 with no
 *   prorated rent, the unit move-in ready, the deposit paid in full with January's rent).
 * Shown beside the unit's rent, on the lead, and told to renters by the automatic replies.
 */
export default function Offers({ offers, canEdit, onAdd, onChange }: { offers: OfferView[]; canEdit: boolean; onAdd: () => void; onChange: (sp: Special) => void }) {
  const [removing, setRemoving] = useState<Special | null>(null);
  const { run, busy } = useRun();
  if (!offers.length && !canEdit) return null;
  const specials = specialsOf(offers);
  // One line per special, with every property and unit it is on (owner, Dec 16 2026: "one line each special and include
  // all properties and units in that, instead of having separate lines for each property"); Change adds or takes off
  // properties and units, or changes its terms.
  const cols: Column<Special>[] = [
    { key: 'kind', label: 'Offer', sortValue: (sp) => offerWords(sp.first, fmtDate), render: (sp) => <>
      <div className="n-strong">{offerWords(sp.first, fmtDate)}</div>
      {sp.first.kind === 'no_proration' && <div className="n-sub">{noProrationTerms(sp.first, fmtDate)}</div>}</> },
    { key: 'where', label: 'On', sortValue: (sp) => sp.properties.length, render: (sp) => <>
      <div>{sp.properties.length === 1 ? 'One property' : `${sp.properties.length} properties`}</div><div className="n-sub">{whereWords(sp)}</div></> },
    { key: 'ends_on', label: 'Until', sortValue: (sp) => sp.first.ends_on, render: (sp) => <>{fmtDate(sp.first.ends_on)}{sp.first.starts_on && <div className="n-sub">From {fmtDate(sp.first.starts_on)}</div>}</> },
    { key: 'note', label: 'Note', phoneHide: true, noSort: true, render: (sp) => sp.first.note ?? <span className="n-sub">None</span> },
    ...(canEdit ? [{ key: 'end', label: '', noSort: true, render: (sp: Special) => <span className="n-chips">
      <Button size="sm" onClick={() => onChange(sp)}>Change</Button>
      <Button size="sm" variant="ghost" onClick={() => setRemoving(sp)}>Remove</Button></span> } as Column<Special>] : []),
  ];
  const sum = !specials.length ? 'None on now.'
    : `${specials.map((sp) => `${sp.first.kind === 'no_proration' ? 'No prorated rent' : 'Lower first month'} at ${sp.properties.length > 3 ? `${sp.properties.length} properties` : sp.properties.map((p) => p.name).join(', ')}`).join('; ')}.`;
  return (
    <Fold title="Move-in offers" summary={sum}>
      {specials.length
        ? <DataTable rows={specials} rowKey={(sp) => sp.id} columns={cols} defaultSort={{ key: 'ends_on', dir: 'asc' }} stickyKey="leasing.offers.specials" />
        : <p className="n-sub">No offer on now. {canEdit ? <>Add one to charge less for the first month, or no prorated rent, at a property or a unit. <Button size="sm" onClick={onAdd}>Add a move-in offer</Button></> : null}</p>}
      <p className="n-footnote">Nothing is posted to Rent Manager: charge the first month there as usual, and with no prorated rent, charge no rent for the days before the next month.</p>
      {removing && <Confirm danger title="Remove this offer?" confirmLabel="Remove" busy={busy} onClose={() => setRemoving(null)}
        onConfirm={() => run(() => removeOffer(removing.id)).then((r) => { if (r.ok) setRemoving(null); })}>
        <p>{whereWords(removing)} {removing.properties.length === 1 && !removing.properties[0].units.length ? 'goes' : 'go'} back to {removing.first.kind === 'no_proration' ? 'prorated rent' : 'the full first month'}.
          A lead already signed keeps what Rent Manager charged them.</p>
      </Confirm>}
    </Fold>
  );
}

/** What an offer does, said wherever one is set. Nothing goes to Rent Manager (owner, Dec 8 2026: "The portal does not
 * have to post the charge to RM at all"). */
export const OFFER_LINE = 'A lower first month, or no prorated rent, for properties or units, until a date. It shows on the units and the leads, and the automatic replies tell renters about it. Nothing is posted to Rent Manager: charge the rent there as the offer says.';

/** Add offers on one or more properties and units; from a unit's drawer it starts on that unit. */
export function OfferDrawer({ units, foundation, onClose, start, special }: { units: UnitView[]; foundation: Foundation; onClose: () => void; start?: { property_id: string; unit_id: string };
  /** The special being changed: its terms, properties and units filled in. */
  special?: Special | null }) {
  const { run, busy } = useRun();
  // The one property list (owner, Dec 16 2026): Rent Manager properties with their buildings folded in, and the
  // property groups; only those with a unit here. An offer on a property covers its buildings (withCovers).
  const pathOf = (id: string) => nodeOf(foundation, id)?.path ?? [id];
  const withUnits = new Set(units.flatMap((u) => pathOf(u.property_id)));
  const keep = [...(start ? [start.property_id] : []), ...(special?.properties.map((p) => p.id) ?? [])];
  const choices = formChoices(foundation, { module: 'leasing', keep }).filter((c) => withUnits.has(c.id) || keep.includes(c.id));
  // "Every property" is every Rent Manager property with a unit here (not its buildings or the groups, which it covers).
  const everyProperty = choices.filter((c) => !c.parent && !c.level).map((c) => c.id);
  const f = special?.first;
  const [x, setX] = useState(f ? {
    property_ids: special!.properties.map((p) => p.id), unit_ids: special!.rows.map((o) => o.unit_id).filter((id): id is string => !!id),
    kind: f.kind, first_month: f.first_month_cents === null ? '99' : String(f.first_month_cents / 100), move_in_from: f.move_in_from ?? '',
    starts_on: f.starts_on ?? '', ends_on: f.ends_on, note: f.note ?? '' } : {
    property_ids: start?.property_id ? [start.property_id] : [] as string[], unit_ids: start?.unit_id ? [start.unit_id] : [] as string[],
    kind: 'first_month' as 'first_month' | 'no_proration', first_month: '99', move_in_from: '', starts_on: '', ends_on: '', note: '' });
  const many = x.property_ids.length > 1;
  // The units of the properties chosen, each named with its property when there are several.
  const under = (u: UnitView, ids: string[]) => pathOf(u.property_id).some((p) => ids.includes(p));
  const here = units.filter((u) => under(u, x.property_ids))
    .sort((a, b) => a.property_name.localeCompare(b.property_name) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const save = async () => {
    const r = await run(() => saveOffer({ ...x, special_id: special?.id ?? null, starts_on: x.starts_on || null, move_in_from: x.move_in_from || null }));
    if (r?.ok) onClose();
  };
  return (
    <Drawer title={special ? 'Change the move-in offer' : 'Add a move-in offer'} context="Units" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>{special ? 'Save the changes' : 'Save the offer'}</Button></>}>
      <div className="n-stack loose">
        <p className="n-sub">{special ? 'Add or take off properties and units, or change the terms. It stays one offer.' : OFFER_LINE}</p>
        <Field label="Offer">
          <Seg label="Offer" value={x.kind} onChange={(k) => setX({ ...x, kind: k })}
            items={[{ key: 'first_month', label: 'Lower first month' }, { key: 'no_proration', label: 'No prorated rent' }]} />
        </Field>
        <Field label="Properties" htmlFor="o-prop" hint={<>Choose one or more.{' '}
          <TextButton size="sm" onClick={() => setX({ ...x, property_ids: everyProperty, unit_ids: [] })}>Choose every property</TextButton></>}>
          <PropertyPicker id="o-prop" choices={choices} value={x.property_ids}
            onChange={(v) => setX({ ...x, property_ids: v, unit_ids: x.unit_ids.filter((id) => { const u = units.find((y) => y.id === id); return !!u && under(u, v); }) })} />
        </Field>
        <Field label="Units" htmlFor="o-unit" optional hint="None chosen: every unit at the properties. A property with units chosen has the offer on those units only; a unit’s own offer comes first.">
          <MultiSelect id="o-unit" form noAll disabled={!x.property_ids.length} label="Units" all="Every unit" noun="units" value={x.unit_ids}
            items={here.map((u) => ({ key: u.id, label: many ? `${u.name}, ${u.property_name}` : u.name }))}
            onChange={(v) => setX({ ...x, unit_ids: v })} />
        </Field>
        {x.kind === 'first_month' ? <Field label="First month" htmlFor="o-amount" hint="What the first month’s rent is while the offer is on.">
          <span className="n-with-unit"><span>$</span><input id="o-amount" className="n-input" inputMode="decimal" value={x.first_month}
            onChange={(e) => setX({ ...x, first_month: e.target.value })} /></span>
        </Field> : <Field label="Move in from" htmlFor="o-movein" hint="The first move-in day with no rent charged for the rest of that month. The renter pays the full security deposit and the next month’s rent, and the unit must be ready to move in.">
          <input id="o-movein" className="n-input" type="date" value={x.move_in_from} onChange={(e) => setX({ ...x, move_in_from: e.target.value })} />
        </Field>}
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
