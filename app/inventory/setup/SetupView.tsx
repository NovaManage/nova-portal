'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRun } from '@/lib/useRun';
import { useToast } from '@/components/Toast';
import { PageSection, CardBody, DataTable, Badge, Button, Dialog, Switch, Footnote, Empty, TextButton,
  Alert, DL, Field, Fold, PropertySelect, SetupPage, SetupCard, useSetupCards, type Column, type SectionGroup } from '@/components/ui';
import { fmtDateTime, fmtMoney, plural } from '@/components/ui/format';
import { CATEGORY_LABEL, type Category, type Item } from '@/lib/inventory-data';
import { saveItem, saveSettings, saveRmMap, saveCustomer, savePlaces, propertyUnits, rmChoices, rmItems, findCustomers,
  planChoices, savePlan, checkLocations, saveFound, locationBanks, saveLocationAccounts,
  type ItemInput, type PlaceChange, type LocationCheck } from '@/lib/inventory-office';
import { readRentManagerNow } from '@/lib/inventory-billing-actions';
import { accountLabel, stillNeeds, suggestFor, type Account, type Choice, type Choices, type Plan } from '@/lib/inventory-rm-setup';
import { plainError } from '@/lib/plain-error';

type Location = { id: number; name: string; customerId: number | null; vendorId: number | null; bankId: number | null;
  gl: Record<string, number>; chargeTypes: Record<string, number>; labels: Record<string, string>; confirmedAt: string | null; poUserId?: number | null };
type Can = { catalog: boolean; billing: boolean; rm: boolean; readNow: boolean };
type Prop = { id: string; name: string; rm_location_id: number; active: boolean };
type Customer = { propertyId: string; id: number; name: string | null };
type NotBuilding = { locationId: number; locationName: string | null; name: string };
type Out = { locations: Set<number>; properties: Set<string>; units: Set<string> };
type ExcludedRow = { location_id: number | null; property_id: string | null; unit_id: string | null };
const outOf = (rows: ExcludedRow[]): Out => ({
  locations: new Set(rows.filter((r) => r.location_id != null).map((r) => Number(r.location_id))),
  properties: new Set(rows.filter((r) => r.location_id == null && !r.unit_id && r.property_id).map((r) => r.property_id!)),
  units: new Set(rows.filter((r) => r.unit_id).map((r) => r.unit_id!)),
});
const flip = <T,>(set: Set<T>, v: T, inIt: boolean) => { const n = new Set(set); if (inIt) n.delete(v); else n.add(v); return n; };

const CATS = Object.keys(CATEGORY_LABEL) as Category[];
const KIND: Record<string, string> = { fridge: 'Fridge', range_electric: 'Electric range', range_gas: 'Gas range' };
const priceWords = (i: Item) => i.price_rule === 'percent' ? `Cost + ${(i.price_bp ?? 0) / 100}%`
  : i.price_rule === 'add' ? `Cost + ${fmtMoney((i.price_cents ?? 0) / 100)}`
  : i.price_rule === 'flat' ? `${fmtMoney((i.price_cents ?? 0) / 100)} flat` : 'At cost';
const blank = (): ItemInput => ({ id: null, category: 'flooring', name: '', name_es: '', unit_word: 'piece', appliance_kind: null, size: null, rm_item_id: null,
  price_rule: 'percent', price: '10', photo_required: true, reorder_point: null, active: true });
const toInput = (i: Item): ItemInput => ({ id: i.id, category: i.category, name: i.name, name_es: i.name_es, unit_word: i.unit_word, appliance_kind: i.appliance_kind,
  size: i.size, rm_item_id: i.rm_item_id, price_rule: i.price_rule, price: i.price_rule === 'percent' ? String((i.price_bp ?? 0) / 100)
    : i.price_cents != null ? (i.price_cents / 100).toFixed(2) : '', photo_required: i.photo_required, reorder_point: i.reorder_point, active: i.active });
const int = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
const none = (words = 'Not picked') => <span className="n-sub">{words}</span>;
/** How a saved Rent Manager number reads: its name when one was kept, else the number itself. */
const named = (id: number | null | undefined, label: string | undefined) => (id == null ? none() : label ? label : `Number ${id}`);

/** A box for a Rent Manager number, used only where Rent Manager can't be read to offer names (the test project). */
function NumberInput({ id, value, onChange }: { id: string; value: number | null | undefined; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  return <input id={id} className="n-input n-tabular" inputMode="numeric" value={text} onChange={(e) => { setText(e.target.value); onChange(int(e.target.value)); }} />;
}

/** A pick from a location's own Rent Manager list; without the list, its number. */
function Pick({ id, label, hint, list, value, onChange, optional }: {
  id: string; label: string; hint?: string; list: Choice[] | null; value: number | null | undefined; onChange: (v: number | null) => void; optional?: boolean;
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint} optional={optional}>
      {list == null ? <NumberInput id={id} value={value} onChange={onChange} /> : (
        <select id={id} className="n-select" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
          <option value="">{optional ? 'None' : 'Pick one'}</option>
          {value != null && !list.some((c) => c.id === value) && <option value={value}>Number {value} (not in this location: pick again)</option>}
          {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
    </Field>
  );
}

/** Finds a customer account in the billing location by name and picks it. */
function CustomerPick({ id, value, label, onChange }: { id: string; value: number | null; label: string | null; onChange: (id: number | null, name: string | null) => void }) {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<Choice[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const find = async () => {
    setBusy(true); setError(null);
    const r = await findCustomers(words);
    setBusy(false);
    if (!r.ok) { setError(plainError(r.error)); return; }
    setFound(r.customers);
  };
  return (
    <div className="n-stack tight">
      <Field label="Customer account it’s invoiced to" htmlFor={`${id}-find`} error={error}
        hint={value != null ? `Now: ${label ?? `number ${value}`}. In the billing location.` : 'In the billing location: type part of its name.'}>
        <div className="n-row nowrap">
          <input id={`${id}-find`} className="n-input" value={words} onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } }} />
          <Button busy={busy} onClick={find}>Find</Button>
        </div>
      </Field>
      {found === null && <Field label="Its Rent Manager number" htmlFor={`${id}-num`} hint="Rent Manager can’t be read from here, so type the number.">
        <NumberInput id={`${id}-num`} value={value} onChange={(v) => onChange(v, null)} />
      </Field>}
      {found && (found.length === 0 ? <p className="n-sub">No customer account has that in its name.</p> : (
        <Field label="Pick it" htmlFor={`${id}-pick`}>
          <select id={`${id}-pick`} className="n-select" value={value ?? ''}
            onChange={(e) => { const c = found.find((x) => x.id === Number(e.target.value)); onChange(c?.id ?? null, c?.name ?? null); }}>
            <option value="">Pick one</option>
            {found.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      ))}
    </div>
  );
}

export default function SetupView({ can, items, settings, locations, properties, customers, excluded, notBuildings, lastRead, plan }: {
  can: Can; items: Item[]; plan: Plan;
  settings: { cap: string; autoPost: boolean; staleDays: number; billingLocation: number | null };
  locations: Location[]; properties: Prop[]; customers: Customer[]; excluded: ExcludedRow[]; notBuildings: NotBuilding[]; lastRead: string | null;
}) {
  const { run, busy } = useRun();
  const toast = useToast();
  /** Runs an action that is not a card's Save (an item, a Clear, a read), through useRun with its own words. True when it worked. */
  const act = async (f: () => Promise<{ ok: boolean; error?: string; message?: string }>, done?: string | ((r: any) => string)) => {
    const r = await run(async () => {
      const x = await f();
      return x.ok ? { ok: true, message: typeof done === 'function' ? done(x) : done ?? x.message ?? 'Saved.' } : { ok: false, error: plainError(x.error ?? 'That didn’t work.') };
    });
    return r.ok;
  };

  /* Every field reads as words until its card's Edit (Add, Change) is pressed, one card at a time, as on
     every setup page (owner, Dec 2026: "match all others including the field's edits"): the shared Setup
     card (components/ui/Setup.tsx). The page holds which card is open, for the units dialog and the Clears. */
  const cards = useSetupCards();
  const edit = cards.open;

  /* ---------------------------------------------------------------- catalog */
  const [editing, setEditing] = useState<ItemInput | null>(null);
  /* The Rent Manager item is picked from the billing location's own inventory items, read once when an item
     is first opened (owner, Dec 21 2026: linked through Rent Manager, never typed). */
  const [rmList, setRmList] = useState<Choice[] | null | undefined>(undefined);
  const [rmListError, setRmListError] = useState<string | null>(null);
  const editingOpen = editing != null;
  useEffect(() => {
    if (!editingOpen || rmList !== undefined || rmListError) return;
    let live = true;
    rmItems().then((r) => { if (!live) return; if (r.ok) setRmList(r.items); else setRmListError(plainError(r.error)); });
    return () => { live = false; };
  }, [editingOpen, rmList, rmListError]);
  const itemColumns: Column<Item>[] = [
    { key: 'name', label: 'Item', render: (i) => <>{i.name} {!i.active && <Badge tone="neutral">Not stocked</Badge>}</> },
    { key: 'name_es', label: 'In Spanish', phoneHide: true },
    { key: 'category', label: 'Type', render: (i) => CATEGORY_LABEL[i.category] },
    { key: 'price', label: 'Billed at', noSort: true, render: priceWords },
    // A number not set is a blank cell; the items missing their Rent Manager item are said once above the table.
    { key: 'rm_item_name', label: 'Rent Manager item', phoneHide: true, render: (i) => (i.rm_item_id == null ? '' : i.rm_item_name ?? `Number ${i.rm_item_id}`) },
    { key: 'reorder_point', label: 'Reorder at', kind: 'num', phoneHide: true, render: (i) => (i.reorder_point == null ? '' : String(i.reorder_point)) },
    ...(can.catalog ? [{ key: 'edit', label: '', noSort: true, render: (i: Item) => <Button size="sm" variant="ghost" onClick={() => setEditing(toInput(i))}>Change</Button> }] : []),
  ];

  // The run holds back what is taken of an item with no Rent Manager item (inventory-run-core), so it is said.
  const stocked = items.filter((i) => i.active).length;
  const noRm = items.filter((i) => i.active && i.rm_item_id == null).length;

  /* ---------------------------------------------------------------- billing switches */
  const [s, setS] = useState(settings);
  const sDirty = JSON.stringify(s) !== JSON.stringify(settings);
  const saveS = () => saveSettings(s);
  const billingId = settings.billingLocation;
  const home = locations.find((l) => l.id === billingId) ?? null;
  const locName = (id: number) => locations.find((l) => l.id === id)?.name ?? notBuildings.find((n) => n.locationId === id)?.locationName ?? `Location ${id}`;

  /* ---------------------------------------------------------------- places */
  const saved = outOf(excluded);
  const [out, setOut] = useState<Out>(saved);
  const [unitProp, setUnitProp] = useState<Record<string, string>>(
    Object.fromEntries(excluded.filter((r) => r.unit_id).map((r) => [r.unit_id!, r.property_id!])));
  const [unitsOf, setUnitsOf] = useState<{ property: Prop; units: { id: string; name: string }[] | null; find: string } | null>(null);
  const shown = locations.filter((l) => !saved.locations.has(l.id));
  const leftOutNames = locations.filter((l) => saved.locations.has(l.id)).map((l) => l.name);
  const locIds = [...new Set([...locations.map((l) => l.id), ...properties.map((p) => p.rm_location_id), ...notBuildings.map((n) => n.locationId)])]
    .filter((id) => Number.isInteger(id)).sort((a, b) => locName(a).localeCompare(locName(b)));
  const placeChanges = (loc: number): PlaceChange[] => {
    const props = properties.filter((p) => p.rm_location_id === loc);
    const ids = new Set(props.map((p) => p.id));
    return [
      ...(out.locations.has(loc) !== saved.locations.has(loc) ? [{ locationId: loc, included: !out.locations.has(loc) }] : []),
      ...props.filter((p) => out.properties.has(p.id) !== saved.properties.has(p.id)).map((p) => ({ propertyId: p.id, included: !out.properties.has(p.id) })),
      ...[...new Set([...out.units, ...saved.units])].filter((u) => ids.has(unitProp[u]) && out.units.has(u) !== saved.units.has(u))
        .map((u) => ({ unitId: u, included: !out.units.has(u) })),
    ];
  };
  const unitsOut = (propertyId: string) => [...out.units].filter((u) => unitProp[u] === propertyId).length;
  const openUnits = async (property: Prop) => {
    setUnitsOf({ property, units: null, find: '' });
    const r = await propertyUnits(property.id);
    if (!r.ok) { setUnitsOf(null); toast(plainError(r.error), false); return; }
    setUnitProp((m) => ({ ...m, ...Object.fromEntries(r.units.map((u) => [u.id, property.id])) }));
    setUnitsOf({ property, units: r.units, find: '' });
  };
  const findWords = (unitsOf?.find ?? '').toLowerCase().trim();
  const unitRows = (unitsOf?.units ?? []).filter((u) => !findWords || u.name.toLowerCase().includes(findWords));
  const unitsLocked = !unitsOf || edit !== `place${unitsOf.property.rm_location_id}`;

  /* ---------------------------------------------------------------- own accounts */
  const [own, setOwn] = useState<{ property: string; id: number | null; name: string | null }>({ property: '', id: null, name: null });
  const propName = new Map(properties.map((p) => [p.id, p.name]));
  const saveOwn = async () => {
    const r = await saveCustomer(own.property, own.id);
    if (r.ok) setOwn({ property: '', id: null, name: null });
    return r;
  };
  const ownList = customers.length === 0 ? <p className="n-sub">None: every property is invoiced to its location’s account.</p> : (
                  <ul className="n-list">
                    {customers.map((c) => (
                      <li key={c.propertyId}><span className="n-grow">{propName.get(c.propertyId) ?? 'A property'}&nbsp;· {c.name ?? <>customer <span className="n-tabular">{c.id}</span></>}</span>
                        {can.rm && <TextButton disabled={busy || edit !== null} onClick={() => act(() => saveCustomer(c.propertyId, null), 'Back on its location’s account.')}>Clear</TextButton>}</li>
                    ))}
                  </ul>
                );

  const notReady = shown.filter((l) => !l.confirmedAt).length;
  const groups: SectionGroup[] = [
    { title: 'What is stocked', items: [{ id: 'catalog', label: 'Catalog and prices', count: items.filter((i) => i.active).length }] },
    { title: 'Billing', items: [
      { id: 'billing', label: 'Billing switches' },
      { id: 'rm', label: 'Rent Manager accounts', count: notReady ? `${notReady} not ready` : shown.length },
      { id: 'own', label: 'Billed to their own account', count: customers.length },
    ] },
    { title: 'Where', items: [{ id: 'places', label: 'Places Inventory serves', count: locIds.filter((id) => !saved.locations.has(id)).length }] },
  ];

  return (
    <SetupPage module="Inventory" href="/inventory" groups={groups} cards={cards} canEditAny={can.catalog || can.billing || can.rm}
      lede="What is stocked and how it is billed, the Rent Manager accounts each location posts to, and the places Inventory serves."
      actions={can.readNow ? <Button variant="primary" busy={busy} title="Reads each location’s name, properties and units. It never writes to Rent Manager."
        onClick={() => act(readRentManagerNow, (r) => r.message ?? 'Read.')}>Read Rent Manager now</Button> : null}>

        <PageSection id="catalog" title="Catalog and prices"
          sub="Appliances are a type and a size only; brand, model and serial belong to each appliance. A price rule changes what is billed from the next run on.">
          {noRm > 0 && <Alert tone="warn" slim title={noRm === stocked
            ? 'No stocked item has a Rent Manager item yet, so what is taken is held back from billing.'
            : `${plural(noRm, 'stocked item has', 'stocked items have')} no Rent Manager item yet, so what is taken of ${noRm === 1 ? 'it' : 'them'} is held back from billing.`} />}
          <SetupCard id="catalog" title="Items" sub="Each item’s Spanish name, how it is billed, and its Rent Manager item." clip canEdit={can.catalog}
            actions={<Button size="sm" disabled={edit !== null} onClick={() => setEditing(blank())}>Add an item</Button>}>
            {items.length === 0 ? <CardBody><Empty title="No items yet">Add an item to offer it to the field.</Empty></CardBody> :
              <DataTable columns={itemColumns} rows={items} rowKey={(i) => i.id} defaultSort={{ key: 'category', dir: 'asc' }} stickyKey="inventory-catalog" caption="Catalog" />}
          </SetupCard>
        </PageSection>

        <PageSection id="billing" title="Billing switches" sub="How each Monday’s run is cut into checks and posted.">
          <SetupCard id="billing" title="Checks and posting" sub="The most on one check, whether Monday posts by itself, and when an appliance waits too long."
            canEdit={can.billing} dirty={sDirty} onSave={saveS} onCancel={() => setS(settings)}
            view={<DL items={[
                { label: 'Most on one check', value: fmtMoney(Number(settings.cap)) },
                { label: 'Posting', value: settings.autoPost ? 'Each Monday, without a click' : 'Waits for someone to press Post on the run’s page' },
                { label: 'An appliance waits too long after', value: `${settings.staleDays} days` },
              ]} />}>
            <div className="n-form-grid">
                <Field label="Most on one check" htmlFor="s-cap" hint="A location’s week of one item type is cut into checks of no more than this.">
                  <input id="s-cap" className="n-input n-tabular" inputMode="decimal" value={s.cap} onChange={(e) => setS({ ...s, cap: e.target.value })} />
                </Field>
                <Field label="An appliance waits too long after" htmlFor="s-stale" hint="Days in the warehouse or on order before it shows on Today.">
                  <input id="s-stale" className="n-input n-tabular" inputMode="numeric" value={String(s.staleDays)} onChange={(e) => setS({ ...s, staleDays: int(e.target.value) ?? 0 })} />
                </Field>
                <div className="n-row">
                  <Switch on={s.autoPost} label="Post each Monday without a click" onChange={(v) => setS({ ...s, autoPost: v })} />
                  <span>Post each Monday without a click</span>
                </div>
              </div>
          </SetupCard>
        </PageSection>

        <PageSection id="rm" title="Rent Manager accounts"
          sub={`Set once: Nova’s vendor and the account for each type, by name and number. The portal finds them in each location’s own Rent Manager; each location only needs its customer account. A location with everything it needs is ready; nothing posts for one that isn’t. ${lastRead ? `Units last read ${fmtDateTime(lastRead)}; they are read each morning.` : 'Not read from Rent Manager yet.'}`}>
          <SetupCard id="home" title="The billing location" sub="Invoices to the properties, and Nova’s purchases, are made here. The customer accounts are in it."
            canEdit={can.billing} word={billingId == null ? 'Add' : 'Change'} dirty={sDirty} onSave={saveS} onCancel={() => setS(settings)}
            view={<DL items={[{ label: 'Billing location', value: billingId == null ? none('Not picked: nothing posts until it is') : locName(billingId) }]} />}>
            <div className="n-form-grid">
                  <Field label="Billing location" htmlFor="s-home" hint={locations.some((l) => l.confirmedAt) ? 'Moving it means each location’s customer account is picked again.' : undefined}>
                    <select id="s-home" className="n-select" value={s.billingLocation ?? ''} onChange={(e) => setS({ ...s, billingLocation: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Pick a location</option>
                      {shown.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </Field>
                </div>
          </SetupCard>
          <PlanCard plan={plan} can={can.rm} billingSet={billingId != null} />
          {home && <BillingCard l={home} can={can.rm} />}
          {shown.length === 0 ? <Empty title="No locations yet">Read Rent Manager to list them.</Empty> : (
            <LocationsCheck shown={shown} planSet={!!plan.vendorName} can={can.rm} canSave={can.rm} homeSet={billingId != null} billingId={billingId} />
          )}
          {leftOutNames.length > 0 && <Footnote>Left out of Inventory, so not asked about here: {leftOutNames.join(', ')}. Put them back under Places.</Footnote>}
        </PageSection>

        <PageSection id="own" title="Properties billed to their own account"
          sub="A portfolio inside a location: its takes are invoiced to its own customer account in the billing location, not its location’s.">
          <SetupCard id="own" title="The properties" sub="Each one’s customer account in the billing location." canEdit={can.rm} word="Add"
            dirty={own.property !== '' && own.id != null} onSave={saveOwn} onCancel={() => setOwn({ property: '', id: null, name: null })}
            view={ownList}>
            <div className="n-stack">
              {ownList}
              <div className="n-form-grid">
                  <Field label="Property" htmlFor="o-prop">
                    {/* The property choice every form has; only Rent Manager properties, since each has its own customer account. */}
                    <PropertySelect id="o-prop" choices={properties.filter((p) => p.active)} value={own.property || null} none="Pick a property"
                      onChange={(v) => setOwn({ ...own, property: v ?? '' })} />
                  </Field>
                  <CustomerPick id="o-cust" value={own.id} label={own.name} onChange={(id, name) => setOwn({ ...own, id, name })} />
                </div>
            </div>
          </SetupCard>
        </PageSection>

        <PageSection id="places" title="Places Inventory serves"
          sub="Leave out a location, a property or a unit that Inventory doesn’t serve. It isn’t offered to the field and gets no new stock or appliance; what already happened there stays and is billed.">
          {locIds.length === 0 && <Empty title="No locations yet">Read Rent Manager to list them.</Empty>}
          {locIds.map((id) => {
            const id_ = `place${id}`;
            const open = edit === id_;
            const off = out.locations.has(id);
            const props = properties.filter((p) => p.rm_location_id === id);
            const kept = notBuildings.filter((n) => n.locationId === id);
            const inCount = props.filter((p) => p.active && !out.properties.has(p.id)).length;
            const changes = placeChanges(id);
            const inPortal = props.length > 0 || locations.some((l) => l.id === id);
            // The same rows closed and open: a property's switch shows only while its location's card is open.
            const placeBody = (props.length > 0 && !off || kept.length > 0) ? (
                    <div className="n-stack">
                      {!off && props.length > 0 && <ul className="n-list">
                        {props.map((p) => {
                          const pOff = out.properties.has(p.id);
                          const n = unitsOut(p.id);
                          return (
                            <li key={p.id}>
                              <span className="n-grow">{p.name} {!p.active ? <Badge tone="neutral">Inactive in the portal</Badge>
                                : pOff ? <Badge tone="neutral">Left out</Badge> : n > 0 && <Badge tone="warn">{n} {n === 1 ? 'unit' : 'units'} left out</Badge>}</span>
                              {p.active && <span className="n-row nowrap">
                                {!pOff && <TextButton onClick={() => openUnits(p)}>Units</TextButton>}
                                {open && <Switch on={!pOff} label={`${p.name} in Inventory`} onChange={(v) => setOut({ ...out, properties: flip(out.properties, p.id, v) })} />}
                              </span>}
                            </li>
                          );
                        })}
                      </ul>}
                      {props.some((p) => !p.active) && <p className="n-sub">An inactive property isn’t offered to the field. It is made active in Administration › Properties.</p>}
                      {kept.length > 0 && (
                        <Fold flat title={`${kept.length} Rent Manager ${kept.length === 1 ? 'entry' : 'entries'} marked “not a real building”`}
                          summary="Not in the portal, so not in Inventory.">
                          <p>{kept.map((k) => k.name).join(', ')}</p>
                          <p className="n-sub">If one of these is a building Inventory serves, an admin brings it in with “Undo: it is a property” in{' '}
                            <Link href="/users/properties">Administration › Properties</Link>. It then shows here.</p>
                        </Fold>
                      )}
                    </div>
            ) : null;
            return (
              <SetupCard key={id} id={id_} title={locName(id)}
                sub={!inPortal ? 'No property of this location is in the portal.'
                  : off ? 'Left out: not read from Rent Manager and not offered to the field.'
                  : `${inCount} of ${props.length} ${props.length === 1 ? 'property' : 'properties'} in Inventory.`}
                canEdit={can.rm} word="Change" dirty={changes.length > 0}
                meta={!inPortal ? null : open ? <Switch on={!off} label={`${locName(id)} in Inventory`} onChange={(v) => setOut({ ...out, locations: flip(out.locations, id, v) })} />
                  : off ? <Badge tone="neutral">Left out</Badge> : null}
                onSave={inPortal ? async () => { const r = await savePlaces(changes); return r.ok ? { ok: true, message: `${r.saved} saved.` } : r; } : undefined}
                onCancel={() => setOut(saved)}
                view={placeBody} >
                {placeBody}
              </SetupCard>
            );
          })}
        </PageSection>

      {unitsOf && (
        <Dialog title={`Units of ${unitsOf.property.name}`} onClose={() => setUnitsOf(null)}
          footer={<Button variant="primary" onClick={() => setUnitsOf(null)}>Done</Button>}>
          {unitsOf.units == null ? <p className="n-muted">Loading the units…</p> : unitsOf.units.length === 0
            ? <p className="n-muted">No units read from Rent Manager for this property yet.</p> : (
            <>
              <p className="n-muted">{unitsLocked ? `Press Change on ${locName(unitsOf.property.rm_location_id)} to leave units out.`
                : 'A unit switched off is left out. Save on the location’s card when you are done.'}</p>
              {unitsOf.units.length > 12 && (
                <Field label="Find a unit" htmlFor="u-find">
                  <input id="u-find" className="n-input" value={unitsOf.find} onChange={(e) => setUnitsOf({ ...unitsOf, find: e.target.value })} /></Field>
              )}
              <ul className="n-list n-scroll tall">
                {unitRows.map((u) => (
                  <li key={u.id}><span className="n-grow">{u.name}</span>
                    {unitsLocked ? (out.units.has(u.id) ? <Badge tone="neutral">Left out</Badge> : null)
                      : <Switch on={!out.units.has(u.id)} label={`Unit ${u.name} in Inventory`} onChange={(v) => setOut({ ...out, units: flip(out.units, u.id, v) })} />}</li>
                ))}
                {unitRows.length === 0 && <li><span className="n-muted">No unit matches.</span></li>}
              </ul>
            </>
          )}
        </Dialog>
      )}

      {editing && (
        <Dialog title={editing.id ? `Change ${editing.name}` : 'Add an item'} onClose={() => setEditing(null)}
          footer={<><Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={async () => { if (await act(() => saveItem(editing))) setEditing(null); }}>Save</Button></>}>
          <Field label="Type" htmlFor="i-cat">
            <select id="i-cat" className="n-select" value={editing.category} disabled={!!editing.id}
              onChange={(e) => { const c = e.target.value as Category; setEditing({ ...editing, category: c, appliance_kind: c === 'appliances' ? 'fridge' : null,
                size: c === 'appliances' ? editing.size ?? '' : null }); }}>
              {CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select></Field>
          {editing.category === 'appliances' && (
            <div className="n-form-grid">
              <Field label="Appliance" htmlFor="i-kind">
                <select id="i-kind" className="n-select" value={editing.appliance_kind ?? 'fridge'} onChange={(e) => setEditing({ ...editing, appliance_kind: e.target.value })}>
                  {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></Field>
              <Field label="Size" htmlFor="i-size">
                <input id="i-size" className="n-input" value={editing.size ?? ''} placeholder="30 in" onChange={(e) => setEditing({ ...editing, size: e.target.value })} /></Field>
            </div>
          )}
          <Field label="Name" htmlFor="i-name">
            <input id="i-name" className="n-input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
          <Field label="Name in Spanish" htmlFor="i-es">
            <input id="i-es" className="n-input" value={editing.name_es} onChange={(e) => setEditing({ ...editing, name_es: e.target.value })} /></Field>
          {editing.category !== 'appliances' && (
            <Field label="Counted by the" htmlFor="i-unit">
              <select id="i-unit" className="n-select" value={editing.unit_word} onChange={(e) => setEditing({ ...editing, unit_word: e.target.value })}>
                <option value="piece">Piece</option><option value="case">Case</option>
              </select></Field>
          )}
          <div className="n-form-grid">
            <Field label="Billed at" htmlFor="i-rule">
              <select id="i-rule" className="n-select" value={editing.price_rule} onChange={(e) => setEditing({ ...editing, price_rule: e.target.value as ItemInput['price_rule'] })}>
                <option value="percent">Cost plus a percent</option><option value="add">Cost plus dollars</option>
                <option value="flat">A flat price</option><option value="none">At cost</option>
              </select></Field>
            {editing.price_rule !== 'none' && (
              <Field label={editing.price_rule === 'percent' ? 'Percent' : 'Dollars'} htmlFor="i-price">
                <input id="i-price" className="n-input n-tabular" inputMode="decimal" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} /></Field>
            )}
          </div>
          <div className="n-form-grid">
            {rmListError ? (
              <Field label="Rent Manager item" htmlFor="i-rm" optional>
                <Alert tone="stop" slim title={rmListError} /></Field>
            ) : rmList === undefined ? (
              <Field label="Rent Manager item" htmlFor="i-rm" hint="Reading the billing location’s items…" optional>
                <select id="i-rm" className="n-select" disabled><option>{editing.rm_item_id == null ? 'Not picked' : 'Reading…'}</option></select></Field>
            ) : (
              <Pick id="i-rm" label="Rent Manager item" hint={rmList ? "From the billing location’s inventory items in Rent Manager." : "Its number in the billing location: Rent Manager can’t be read on this server."} list={rmList}
                value={editing.rm_item_id} onChange={(v) => setEditing({ ...editing, rm_item_id: v })} optional />
            )}
            {editing.category !== 'appliances' && <Field label="Reorder at" htmlFor="i-reorder" optional>
              <NumberInput id="i-reorder" value={editing.reorder_point} onChange={(v) => setEditing({ ...editing, reorder_point: v })} /></Field>}
          </div>
          <div className="n-row"><Switch on={editing.photo_required} label="A photo with every take" onChange={(v) => setEditing({ ...editing, photo_required: v })} /><span>A photo with every take</span></div>
          <div className="n-row"><Switch on={editing.active} label="Stocked" onChange={(v) => setEditing({ ...editing, active: v })} /><span>Stocked (shown on the phones)</span></div>
        </Dialog>
      )}
    </SetupPage>
  );
}

/**
 * The accounts that are the same in every location, set once (owner, Dec 23 2026): Nova's vendor by its name and
 * each type's expense account by its number, picked from the billing location's lists. Each location's own
 * vendor and accounts are then found in that location's Rent Manager (LocationsCheck).
 */
function PlanCard({ plan, can, billingSet }: { plan: Plan; can: boolean; billingSet: boolean }) {
  const [d, setD] = useState<Plan>(plan);
  const [lists, setLists] = useState<{ vendors: Choice[] | null; accounts: Account[] | null } | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(plan);
  const begin = async () => {
    setError(null); setLists(undefined);
    const r = await planChoices();
    if (!r.ok) { setError(plainError(r.error)); return; }
    setLists({ vendors: r.vendors, accounts: r.accounts });
  };
  const accountWords = (ref: string | undefined) => (ref ? ref : none());
  return (
    <SetupCard id="plan" title="The same in every location" canEdit={can && billingSet} word={plan.vendorName ? 'Edit' : 'Add'}
      sub="Nova’s vendor and the expense account for each type. Picked once; found in each location by name and number."
      dirty={dirty} onOpen={begin} onCancel={() => { setD(plan); setLists(undefined); setError(null); }} onSave={() => savePlan(d)}
      view={<DL items={[
        { label: 'Nova’s vendor', value: plan.vendorName ?? none() },
        ...CATS.map((c) => ({ label: `Expense account: ${CATEGORY_LABEL[c].toLowerCase()}`, value: accountWords(plan.expense[c]) })),
      ]} />}>
      {error ? <p className="n-sub">{error} Press Cancel and try again.</p> : lists === undefined ? <p className="n-muted">Reading the billing location’s vendors and accounts from Rent Manager…</p> : (
        <div className="n-stack">
          <p className="n-sub">{lists.vendors ? 'Picked from the billing location. Each location must have a vendor with this name and accounts with these numbers.'
            : 'Rent Manager can’t be read from here, so type the vendor’s name and each account number.'}</p>
          <div className="n-form-grid">
            <Field label="Nova’s vendor" htmlFor="p-v">
              {lists.vendors ? (
                <select id="p-v" className="n-select" value={d.vendorName ?? ''} onChange={(e) => setD({ ...d, vendorName: e.target.value || null })}>
                  <option value="">Pick one</option>
                  {[...new Set(lists.vendors.map((v) => v.name))].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              ) : <input id="p-v" className="n-input" value={d.vendorName ?? ''} onChange={(e) => setD({ ...d, vendorName: e.target.value })} />}
            </Field>
          </div>
          <h4 className="n-h3">Expense account for each type</h4>
          <div className="n-form-grid">
            {CATS.map((c) => (
              <Field key={c} label={CATEGORY_LABEL[c]} htmlFor={`p-${c}`}>
                {lists.accounts ? (
                  <select id={`p-${c}`} className="n-select" value={d.expense[c] ?? ''} onChange={(e) => setD({ ...d, expense: { ...d.expense, [c]: e.target.value || undefined } })}>
                    <option value="">Pick one</option>
                    {lists.accounts.map((a) => <option key={a.id} value={a.ref}>{accountLabel(a)}</option>)}
                  </select>
                ) : <input id={`p-${c}`} className="n-input n-tabular" value={d.expense[c] ?? ''} onChange={(e) => setD({ ...d, expense: { ...d.expense, [c]: e.target.value } })} />}
              </Field>
            ))}
          </div>
        </div>
      )}
    </SetupCard>
  );
}

type Extras = { gl: Record<string, number>; chargeTypes: Record<string, number>; poUserId: number | null };

/**
 * What only the billing location has: Nova's purchases (a stock account per type, Nova's own property) and the
 * invoices to the properties (a charge type per type), picked by name from its own lists.
 */
function BillingCard({ l, can }: { l: Location; can: boolean }) {
  const start: Extras = { gl: l.gl, chargeTypes: l.chargeTypes, poUserId: l.poUserId ?? null };
  const [d, setD] = useState<Extras>(start);
  const [lists, setLists] = useState<Choices | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(start);
  const begin = async () => {
    setError(null);
    const r = await rmChoices(l.id);
    if (!r.ok) { setError(plainError(r.error)); setLists(undefined); return; }
    setLists(r.choices);
    if (r.choices) {
      const ct = { ...l.chargeTypes };
      for (const cat of CATS) if (ct[cat] == null) { const s = suggestFor(cat, r.choices.chargeTypes); if (s != null) ct[cat] = s; }
      setD({ ...start, chargeTypes: ct });
    }
  };
  const setGl = (k: string, v: number | null) => { const gl = { ...d.gl }; if (v == null) delete gl[k]; else gl[k] = v; setD({ ...d, gl }); };
  const setCt = (k: string, v: number | null) => { const ct = { ...d.chargeTypes }; if (v == null) delete ct[k]; else ct[k] = v; setD({ ...d, chargeTypes: ct }); };
  const lab = (k: string) => l.labels[k];
  // Saved with the location's other accounts as they are: only these change here.
  const save = () => saveRmMap({ locationId: l.id, customerId: l.customerId, vendorId: l.vendorId, bankId: l.bankId, gl: d.gl, chargeTypes: d.chargeTypes,
    poUserId: d.poUserId });
  return (
    <SetupCard id="home-extras" title={`Only in ${l.name}`} canEdit={can} sub="Nova’s purchases (a stock account per type, Nova’s own property) and the invoices to the properties (a charge type per type)."
      dirty={dirty && lists !== undefined} onOpen={begin} onCancel={() => { setD(start); setLists(undefined); setError(null); }} onSave={save}
      view={<DL items={[
        ...CATS.map((c) => ({ label: `Stock account: ${CATEGORY_LABEL[c].toLowerCase()}`, value: named(l.gl[`stock_${c}`], lab(`gl:stock_${c}`)) })),
        { label: 'Nova’s own property (purchase bills)', value: named(l.gl.nova_property, lab('gl:nova_property')) },
        { label: 'Requested by (purchase orders)', value: named(l.poUserId ?? undefined, lab('po_user')) },
        ...CATS.map((c) => ({ label: `Charge type: ${CATEGORY_LABEL[c].toLowerCase()}`, value: named(l.chargeTypes[c], lab(`ct:${c}`)) })),
      ]} />}>
      {error ? <p className="n-sub">{error} Press Cancel and try again.</p> : lists === undefined ? <p className="n-muted">Reading {l.name}’s accounts from Rent Manager…</p> : (
        <div className="n-stack">
          <h4 className="n-h3">Stock account for each type</h4>
          <div className="n-form-grid">
            {CATS.map((c) => <Pick key={c} id={`h-s${c}`} label={CATEGORY_LABEL[c]} list={lists?.accounts ?? null} value={d.gl[`stock_${c}`]} onChange={(v) => setGl(`stock_${c}`, v)} />)}
            <Pick id="h-np" label="Nova’s own property" hint="Purchase bills are entered on it." list={lists?.properties ?? null} value={d.gl.nova_property}
              onChange={(v) => setGl('nova_property', v)} />
            <Pick id="h-pu" label="Requested by" hint="The Rent Manager user each purchase order names. Rent Manager refuses one without."
              list={lists ? lists.users ?? [] : null} value={d.poUserId ?? undefined} onChange={(v) => setD({ ...d, poUserId: v })} />
          </div>
          <h4 className="n-h3">Charge type for each type</h4>
          <div className="n-form-grid">
            {CATS.map((c) => <Pick key={c} id={`h-t${c}`} label={CATEGORY_LABEL[c]} list={lists?.chargeTypes ?? null} value={d.chargeTypes[c]} onChange={(v) => setCt(c, v)} />)}
          </div>
        </div>
      )}
    </SetupCard>
  );
}

/**
 * Every location in one place. Its vendor and expense accounts are found in its own Rent Manager by the
 * plan, checked each time the page opens; Save keeps what was found. Each one's own choices are its customer
 * account (in the billing location) and, optionally, its bank.
 */
function LocationsCheck({ shown, planSet, can, canSave, homeSet, billingId }: {
  shown: Location[]; planSet: boolean; can: boolean; canSave: boolean; homeSet: boolean; billingId: number | null;
}) {
  const [checks, setChecks] = useState<LocationCheck[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const { run, busy } = useRun();
  const check = async () => {
    setReading(true); setError(null);
    const r = await checkLocations();
    setReading(false);
    if (!r.ok) { setError(plainError(r.error)); return; }
    setChecks(r.checks);
  };
  // Read each location's Rent Manager when the page opens, so what is shown is what Rent Manager has now.
  useEffect(() => { if (planSet) check(); }, [planSet]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = new Map((checks ?? []).map((c) => [c.locationId, c]));
  const changed = (checks ?? []).filter((c) => c.changes.length > 0);
  const save = async () => { const r = await run(async () => { const x = await saveFound(); return x.ok ? { ok: true, message: x.message } : { ok: false, error: plainError(x.error) }; }); if (r.ok) check(); };

  return (
    <>
      {!planSet ? <Alert tone="info" slim title="Set Nova’s vendor and the accounts above: the portal then finds them in each location." />
        : reading ? <p className="n-muted">Checking each location’s Rent Manager…</p>
        : error ? <Alert tone="stop" slim title={error} />
        : checks === null ? <p className="n-sub">Rent Manager can’t be read from here, so each location shows what was saved.</p>
        : changed.length > 0 ? (
          <Alert tone="warn" slim title={`Rent Manager differs from what is saved for ${plural(changed.length, 'location')}: ${changed.map((c) => shown.find((l) => l.id === c.locationId)?.name).filter(Boolean).join(', ')}.`}
            tools={canSave ? <Button size="sm" variant="primary" busy={busy} onClick={save}>Save what Rent Manager has</Button> : undefined} />
        ) : <p className="n-sub">Every location matches its Rent Manager.{' '}<TextButton onClick={check}>Check again</TextButton></p>}
      {shown.map((l) => <LocationCard key={l.id} l={l} check={byId.get(l.id) ?? null} home={l.id === billingId} homeSet={homeSet} can={can} />)}
    </>
  );
}

function LocationCard({ l, check, home, homeSet, can }: { l: Location; check: LocationCheck | null; home: boolean; homeSet: boolean; can: boolean }) {
  const id = `rm${l.id}`;
  const [customer, setCustomer] = useState<{ id: number | null; name: string | null }>({ id: l.customerId, name: l.labels.customer ?? null });
  const [bank, setBank] = useState<number | null>(l.bankId);
  const [banks, setBanks] = useState<Choice[] | null | undefined>(undefined);
  const dirty = customer.id !== l.customerId || bank !== l.bankId;
  const needs = stillNeeds({ customerId: l.customerId, vendorId: l.vendorId, bankId: l.bankId, gl: l.gl, chargeTypes: l.chargeTypes }, home);
  const missing = check?.found.missing ?? [];
  const begin = async () => { const r = await locationBanks(l.id); setBanks(r.ok ? r.banks : null); };
  const cancel = () => { setCustomer({ id: l.customerId, name: l.labels.customer ?? null }); setBank(l.bankId); setBanks(undefined); };
  const accounts = CATS.map((c) => l.gl[c] == null ? null : `${CATEGORY_LABEL[c]}: ${l.labels[`gl:${c}`] ?? `number ${l.gl[c]}`}`).filter(Boolean);
  return (
    <SetupCard id={id} title={l.name} canEdit={can} word={l.customerId == null ? 'Add' : 'Change'}
      sub={home ? 'The billing location: invoices to the properties and Nova’s purchases are made here.' : undefined}
      meta={l.confirmedAt ? <Badge tone="ok">Ready</Badge> : <Badge tone="warn">Not ready</Badge>}
      dirty={dirty} onOpen={begin} onCancel={cancel}
      onSave={() => saveLocationAccounts({ locationId: l.id, customerId: customer.id, bankId: bank })}
      view={<div className="n-stack">
        {missing.length > 0 && <p className="n-sub">Not in its Rent Manager: {missing.join('; ')}.</p>}
        {check && check.changes.length > 0 && <p className="n-sub">Rent Manager differs: {check.changes.join(', ')}.</p>}
        {!l.confirmedAt && needs.length > 0 && <p className="n-sub">Still needs {needs.join(', ')}.</p>}
        <DL items={[
          { label: 'Customer account it’s invoiced to', value: named(l.customerId, l.labels.customer) },
          { label: 'Nova’s vendor', value: named(l.vendorId, l.labels.vendor) },
          { label: 'Expense accounts', value: accounts.length ? accounts.join('; ') : none() },
          { label: 'Bank its checks come from', value: l.bankId == null ? none('The location’s usual bank') : named(l.bankId, l.labels.bank) },
        ]} />
      </div>}>
      <div className="n-form-grid">
        {homeSet ? <CustomerPick id={`${id}-c`} value={customer.id} label={customer.name} onChange={(v, n) => setCustomer({ id: v, name: n })} />
          : <p className="n-sub">Pick the billing location first: the customer accounts are in it.</p>}
        {banks === undefined ? <p className="n-muted">Reading {l.name}’s banks…</p>
          : <Pick id={`${id}-b`} label="Bank its checks come from" optional hint="Left empty, Rent Manager uses the location’s usual bank."
              list={banks} value={bank} onChange={setBank} />}
      </div>
    </SetupCard>
  );
}
