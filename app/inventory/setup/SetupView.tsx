'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, TabLinks, Card, CardHead, CardBody, CardFoot, DataTable, Badge, Button, Alert, Dialog, Switch, Footnote, Empty, TextButton,
  type Column } from '@/components/ui';
import { fmtDateTime, fmtMoney, plural } from '@/components/ui/format';
import { CATEGORY_LABEL, type Category, type Item } from '@/lib/inventory-data';
import { saveItem, saveSettings, saveRmMap, saveCustomer, type ItemInput } from '@/lib/inventory-office';
import { readRentManagerNow } from '@/lib/inventory-billing-actions';

type Location = { id: number; name: string; customerId: number | null; vendorId: number | null; bankId: number | null;
  gl: Record<string, number>; chargeTypes: Record<string, number>; confirmedAt: string | null };
type Can = { catalog: boolean; billing: boolean; rm: boolean; readNow: boolean };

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

/** A labelled box for a Rent Manager number: empty means not set. */
function NumberBox({ label, value, onChange, disabled, hint }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; disabled?: boolean; hint?: string }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  return (
    <label className="n-field">
      <span className="n-label">{label}</span>
      <input className="n-input n-tabular" inputMode="numeric" value={text} disabled={disabled}
        onChange={(e) => { setText(e.target.value); onChange(int(e.target.value)); }} />
      {hint && <span className="n-hint">{hint}</span>}
    </label>
  );
}

export default function SetupView({ tab, can, items, settings, locations, properties, customers, lastRead }: {
  tab: 'catalog' | 'billing' | 'rm'; can: Can; items: Item[];
  settings: { cap: string; autoPost: boolean; staleDays: number; billingLocation: number | null };
  locations: Location[]; properties: { id: string; name: string }[]; customers: Record<string, number>; lastRead: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<ItemInput | null>(null);
  const [s, setS] = useState(settings);
  const [maps, setMaps] = useState<Record<number, Location & { confirm: boolean }>>(
    Object.fromEntries(locations.map((l) => [l.id, { ...l, confirm: !!l.confirmedAt }])));
  const [pick, setPick] = useState<{ property: string; customer: number | null }>({ property: '', customer: null });
  const act = async (key: string, f: () => Promise<{ ok: boolean; error?: string }>, done?: string | ((r: any) => string)) => {
    setBusy(key); setError(null); setNote(null);
    const r = await f();
    setBusy(null);
    if (!r.ok) { setError(r.error ?? 'It didn’t work.'); return false; }
    setNote(typeof done === 'function' ? done(r) : done ?? 'Saved.');
    router.refresh();
    return true;
  };
  const billingId = s.billingLocation;

  const itemColumns: Column<Item>[] = [
    { key: 'name', label: 'Item', render: (i) => <>{i.name} {!i.active && <Badge tone="neutral">Not stocked</Badge>}</> },
    { key: 'name_es', label: 'In Spanish', phoneHide: true },
    { key: 'category', label: 'Type', render: (i) => CATEGORY_LABEL[i.category] },
    { key: 'price', label: 'Billed at', noSort: true, render: priceWords },
    // A number not set is a blank cell; the items missing their Rent Manager item are said once above the table.
    { key: 'rm_item_id', label: 'Rent Manager item', kind: 'num', phoneHide: true, render: (i) => (i.rm_item_id == null ? '' : String(i.rm_item_id)) },
    { key: 'reorder_point', label: 'Reorder at', kind: 'num', phoneHide: true, render: (i) => (i.reorder_point == null ? '' : String(i.reorder_point)) },
    ...(can.catalog ? [{ key: 'edit', label: '', noSort: true, render: (i: Item) => <TextButton onClick={() => setEditing(toInput(i))}>Change</TextButton> }] : []),
  ];

  // The run holds back what is taken of an item with no Rent Manager item (inventory-run-core), so it is said.
  const stocked = items.filter((i) => i.active).length;
  const noRm = items.filter((i) => i.active && i.rm_item_id == null).length;
  const catalog = (
    <>
      {noRm > 0 && <Alert tone="warn" slim title={noRm === stocked
        ? 'No stocked item has a Rent Manager item yet, so what is taken is held back from billing.'
        : `${plural(noRm, 'stocked item has', 'stocked items have')} no Rent Manager item yet, so what is taken of ${noRm === 1 ? 'it' : 'them'} is held back from billing.`} />}
      {items.length === 0 ? <Empty title="No items yet" /> :
        <DataTable columns={itemColumns} rows={items} rowKey={(i) => i.id} defaultSort={{ key: 'category', dir: 'asc' }} stickyKey="inventory-catalog" caption="Catalog" />}
      <Footnote>Appliances are a type and a size only; brand, model and serial belong to each appliance. A price rule changes what is billed from the next run on.</Footnote>
    </>
  );

  const billing = (
    <Card>
      <CardHead title="Billing switches" />
      <CardBody>
        <label className="n-field"><span className="n-label">Most on one check</span>
          <input className="n-input n-tabular" inputMode="decimal" value={s.cap} disabled={!can.billing} onChange={(e) => setS({ ...s, cap: e.target.value })} />
          <span className="n-hint">A location’s week of one item type is cut into checks of no more than this.</span></label>
        <label className="n-field"><span className="n-label">Billing location</span>
          <select className="n-select" value={s.billingLocation ?? ''} disabled={!can.billing}
            onChange={(e) => setS({ ...s, billingLocation: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Pick the location that invoices the properties</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select></label>
        <label className="n-field"><span className="n-label">An appliance waits too long after</span>
          <input className="n-input n-tabular" inputMode="numeric" value={String(s.staleDays)} disabled={!can.billing}
            onChange={(e) => setS({ ...s, staleDays: int(e.target.value) ?? 0 })} />
          <span className="n-hint">Days in the warehouse or on order before it shows on Today.</span></label>
        <div className="n-row">
          <Switch on={s.autoPost} disabled={!can.billing} label="Post each Monday without a click" onChange={(v) => setS({ ...s, autoPost: v })} />
          <span>Post each Monday without a click</span>
        </div>
        {!s.autoPost && <p className="n-muted">Each run waits for someone to press Post on its page.</p>}
      </CardBody>
      {can.billing && <CardFoot><Button variant="primary" busy={busy === 'settings'} onClick={() => act('settings', () => saveSettings(s))}>Save</Button></CardFoot>}
    </Card>
  );

  const set = (id: number, patch: Partial<Location & { confirm: boolean }>) => setMaps({ ...maps, [id]: { ...maps[id], ...patch, confirm: false } });
  const setIn = (id: number, field: 'gl' | 'chargeTypes', key: string, v: number | null) => {
    const next = { ...maps[id][field] };
    if (v == null) delete next[key]; else next[key] = v;
    set(id, { [field]: next });
  };
  const rm = (
    <>
      <Card>
        <CardHead title="Read from Rent Manager" sub={lastRead ? `Units last read ${fmtDateTime(lastRead)}. They are read each morning.` : 'Not read yet.'}
          actions={can.readNow ? <Button busy={busy === 'read'} onClick={() => act('read', readRentManagerNow, (r) => r.message)}>Read Rent Manager now</Button> : undefined} />
      </Card>
      {locations.length === 0 && <Empty title="No locations yet">Read Rent Manager to list them.</Empty>}
      {locations.map((l) => {
        const m = maps[l.id];
        const home = l.id === billingId;
        return (
          <Card key={l.id}>
            <CardHead title={`${l.name} (location ${l.id})`} sub={home ? 'The billing location: invoices to the properties are made here.' : undefined}
              actions={l.confirmedAt ? <Badge tone="ok">Confirmed</Badge> : <Badge tone="warn">Not confirmed</Badge>} />
            <CardBody>
              <div className="n-stack">
              <p className="n-muted">Every number here is looked up in {l.name} itself. A number from another location is wrong here.</p>
              <div className="n-stack tight"><h3 className="n-h3">Accounts</h3>
              <div className="n-grid c3">
                <NumberBox label="Customer account it’s billed to" value={m.customerId} disabled={!can.rm} onChange={(v) => set(l.id, { customerId: v })}
                  hint="In the billing location." />
                <NumberBox label="Nova’s vendor" value={m.vendorId} disabled={!can.rm} onChange={(v) => set(l.id, { vendorId: v })} />
                <NumberBox label="Bank its checks come from" value={m.bankId} disabled={!can.rm} onChange={(v) => set(l.id, { bankId: v })} />
              </div></div>
              <div className="n-stack tight"><h3 className="n-h3">Expense account for each type</h3>
              <div className="n-grid c4">
                {CATS.map((c) => <NumberBox key={c} label={CATEGORY_LABEL[c]} value={m.gl[c]} disabled={!can.rm} onChange={(v) => setIn(l.id, 'gl', c, v)} />)}
              </div></div>
              {home && <>
                <div className="n-stack tight"><h3 className="n-h3">Nova’s purchases: stock account for each type</h3>
                <div className="n-grid c4">
                  {CATS.map((c) => <NumberBox key={`s${c}`} label={CATEGORY_LABEL[c]} value={m.gl[`stock_${c}`]} disabled={!can.rm}
                    onChange={(v) => setIn(l.id, 'gl', `stock_${c}`, v)} />)}
                </div>
                <div className="n-grid c4">
                  <NumberBox label="Nova’s own property" value={m.gl.nova_property} disabled={!can.rm} onChange={(v) => setIn(l.id, 'gl', 'nova_property', v)}
                    hint="Purchase bills are entered on it." />
                </div></div>
                <div className="n-stack tight"><h3 className="n-h3">Invoices to the properties: income charge type for each type</h3>
                <div className="n-grid c4">
                  {CATS.map((c) => <NumberBox key={`c${c}`} label={CATEGORY_LABEL[c]} value={m.chargeTypes[c]} disabled={!can.rm}
                    onChange={(v) => setIn(l.id, 'chargeTypes', c, v)} />)}
                </div></div>
              </>}
              </div>
              {can.rm && <div className="n-row">
                <Switch on={m.confirm} label={`I checked these in ${l.name}`} onChange={(v) => setMaps({ ...maps, [l.id]: { ...m, confirm: v } })} />
                <span>I checked these in {l.name}</span>
              </div>}
            </CardBody>
            {can.rm && <CardFoot><Button variant="primary" busy={busy === `rm${l.id}`} onClick={() => act(`rm${l.id}`, () => saveRmMap({
              locationId: l.id, customerId: m.customerId, vendorId: m.vendorId, bankId: m.bankId, gl: m.gl, chargeTypes: m.chargeTypes, confirm: m.confirm,
            }), m.confirm ? 'Saved and confirmed.' : 'Saved. Nothing posts for it until it is confirmed.')}>Save {l.name}</Button></CardFoot>}
          </Card>
        );
      })}
      <Card>
        <CardHead title="Properties billed to their own account" sub="A portfolio inside a location: its takes go on its own customer account in the billing location." />
        <CardBody>
          {Object.keys(customers).length === 0 ? <p className="n-muted">None. Every property is billed to its location’s account.</p> : (
            <ul className="n-list">
              {properties.filter((p) => customers[p.id] != null).map((p) => (
                <li key={p.id}><span className="n-grow">{p.name}&nbsp;· customer <span className="n-tabular">{customers[p.id]}</span></span>
                  {can.rm && <TextButton disabled={!!busy} onClick={() => act(`c${p.id}`, () => saveCustomer(p.id, null), 'Back on its location’s account.')}>Clear</TextButton>}</li>
              ))}
            </ul>
          )}
          {can.rm && (
            <div className="n-row">
              <label className="n-field"><span className="n-label">Property</span>
                <select className="n-select" value={pick.property} onChange={(e) => setPick({ ...pick, property: e.target.value })}>
                  <option value="">Pick a property</option>
                  {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select></label>
              <NumberBox key={pick.property} label="Customer account" value={pick.customer} onChange={(v) => setPick({ ...pick, customer: v })} />
              <Button disabled={!pick.property || pick.customer == null} busy={!!busy && busy.startsWith('c')}
                onClick={() => act(`c${pick.property}`, () => saveCustomer(pick.property, pick.customer), 'Saved.')}>Save</Button>
            </div>
          )}
        </CardBody>
      </Card>
    </>
  );

  return (
    <Page template="list">
      <PageHead title="Inventory setup" short="The catalog, the billing switches and Rent Manager."
        lede="What is stocked and how it is billed, and the Rent Manager accounts each location posts to."
        actions={tab === 'catalog' && can.catalog ? <Button variant="primary" onClick={() => setEditing(blank())}>Add an item</Button> : undefined} />
      <TabLinks label="Setup" current={`/inventory/setup?tab=${tab}`} items={[
        { href: '/inventory/setup?tab=catalog', label: 'Catalog and prices' },
        { href: '/inventory/setup?tab=billing', label: 'Billing switches' },
        { href: '/inventory/setup?tab=rm', label: 'Rent Manager', count: locations.filter((l) => !l.confirmedAt).length || null },
      ]} />
      {error && <Alert tone="stop" slim title={error} />}
      {note && <Alert tone="info" slim title={note} />}
      {tab === 'catalog' ? catalog : tab === 'billing' ? billing : rm}

      {editing && (
        <Dialog title={editing.id ? `Change ${editing.name}` : 'Add an item'} onClose={() => setEditing(null)}
          footer={<><Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="primary" busy={busy === 'item'} onClick={async () => { if (await act('item', () => saveItem(editing))) setEditing(null); }}>Save</Button></>}>
          <label className="n-field"><span className="n-label">Type</span>
            <select className="n-select" value={editing.category} disabled={!!editing.id}
              onChange={(e) => { const c = e.target.value as Category; setEditing({ ...editing, category: c, appliance_kind: c === 'appliances' ? 'fridge' : null,
                size: c === 'appliances' ? editing.size ?? '' : null }); }}>
              {CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select></label>
          {editing.category === 'appliances' && (
            <div className="n-row">
              <label className="n-field"><span className="n-label">Appliance</span>
                <select className="n-select" value={editing.appliance_kind ?? 'fridge'} onChange={(e) => setEditing({ ...editing, appliance_kind: e.target.value })}>
                  {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></label>
              <label className="n-field"><span className="n-label">Size</span>
                <input className="n-input" value={editing.size ?? ''} placeholder="30 in" onChange={(e) => setEditing({ ...editing, size: e.target.value })} /></label>
            </div>
          )}
          <label className="n-field"><span className="n-label">Name</span>
            <input className="n-input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
          <label className="n-field"><span className="n-label">Name in Spanish</span>
            <input className="n-input" value={editing.name_es} onChange={(e) => setEditing({ ...editing, name_es: e.target.value })} /></label>
          {editing.category !== 'appliances' && (
            <label className="n-field"><span className="n-label">Counted by the</span>
              <select className="n-select" value={editing.unit_word} onChange={(e) => setEditing({ ...editing, unit_word: e.target.value })}>
                <option value="piece">Piece</option><option value="case">Case</option>
              </select></label>
          )}
          <div className="n-row">
            <label className="n-field"><span className="n-label">Billed at</span>
              <select className="n-select" value={editing.price_rule} onChange={(e) => setEditing({ ...editing, price_rule: e.target.value as ItemInput['price_rule'] })}>
                <option value="percent">Cost plus a percent</option><option value="add">Cost plus dollars</option>
                <option value="flat">A flat price</option><option value="none">At cost</option>
              </select></label>
            {editing.price_rule !== 'none' && (
              <label className="n-field"><span className="n-label">{editing.price_rule === 'percent' ? 'Percent' : 'Dollars'}</span>
                <input className="n-input n-tabular" inputMode="decimal" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} /></label>
            )}
          </div>
          <div className="n-row">
            <NumberBox label="Rent Manager item" value={editing.rm_item_id} onChange={(v) => setEditing({ ...editing, rm_item_id: v })} hint="In the billing location." />
            {editing.category !== 'appliances' && <NumberBox label="Reorder at" value={editing.reorder_point} onChange={(v) => setEditing({ ...editing, reorder_point: v })} />}
          </div>
          <div className="n-row"><Switch on={editing.photo_required} label="A photo with every take" onChange={(v) => setEditing({ ...editing, photo_required: v })} /><span>A photo with every take</span></div>
          <div className="n-row"><Switch on={editing.active} label="Stocked" onChange={(v) => setEditing({ ...editing, active: v })} /><span>Stocked (shown on the phones)</span></div>
        </Dialog>
      )}
    </Page>
  );
}
