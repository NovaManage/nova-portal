'use client';

import { useState } from 'react';
import { useAct } from '@/components/collections/useAct';
import type { Issuer, VioSettings } from '@/lib/compliance-violations-data';
import { connectAppworkUpdates, saveIssuer, saveVioSettings } from '@/lib/compliance-violations-actions';
import { KIND_SHORT, type Kind } from '@/lib/compliance-violations-core';
import {
  Badge, Button, Card, CardBody, CardHead, Confirm, DataTable, Dialog, Field, Switch, fmtDate, type Column,
} from '@/components/ui';

/**
 * Compliance setup › Violations and Section 8: the morning email (off until the office turns it on,
 * owner Dec 9 2026), the default days to comply, the AppWork work order's priority, the authorities
 * that send the letters, and AppWork's updates to the portal. Saved with its own button: it is a
 * separate subject from the move-out rules above it.
 */
export default function ViolationsSetup({ settings, issuers, canEdit, canIssuers, canConnect }: {
  settings: VioSettings; issuers: Issuer[]; canEdit: boolean; canIssuers: boolean; canConnect: boolean;
}) {
  const { run, busy } = useAct();
  const start = { email_on: settings.email_on, email_to: settings.email_to.join(', '), email_cc: settings.email_cc.join(', '),
    due_soon_days: String(settings.due_soon_days), city_default_days: String(settings.city_default_days), s8_default_days: String(settings.s8_default_days),
    order_priority_id: settings.order_priority_id == null ? '' : String(settings.order_priority_id) };
  const [initial, setInitial] = useState(start);
  const [v, setV] = useState(start);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const [issuer, setIssuer] = useState<Partial<Issuer> | null>(null);
  const [connect, setConnect] = useState(false);

  const save = () => run(() => saveVioSettings({
    email_on: v.email_on, email_to: v.email_to, email_cc: v.email_cc, due_soon_days: Number(v.due_soon_days),
    city_default_days: Number(v.city_default_days), s8_default_days: Number(v.s8_default_days),
    order_priority_id: v.order_priority_id.trim() === '' ? null : Number(v.order_priority_id),
  })).then((ok) => { if (ok) setInitial(v); });

  const days = (k: 'due_soon_days' | 'city_default_days' | 's8_default_days', id: string, unit: string) => (
    <span className="n-with-unit">
      <input id={id} className="n-input" type="number" inputMode="numeric" min={1} max={365} value={v[k]} disabled={!canEdit} onChange={(e) => set({ [k]: e.target.value } as any)} />
      <span>{unit}</span>
    </span>
  );

  const cols: Column<Issuer>[] = [
    { key: 'name', label: 'Name', render: (i) => <>{i.name}{!i.active && <> <Badge>No longer in use</Badge></>}{i.department && <span className="n-sub">{i.department}</span>}</> },
    { key: 'kind', label: 'Sends', render: (i) => KIND_SHORT[i.kind] },
    { key: 'contact', label: 'Contact', noSort: true, render: (i) => <>{i.phone ?? ''}{i.email && <span className="n-sub">{i.email}</span>}</> },
  ];

  return <>
    <Card>
      <CardHead title="Violations and Section 8" sub="The morning email of cases late and due, and how long items have to be fixed when a letter gives no time." />
      <CardBody>
        <div className="n-stack loose">
          <Field label="Morning email" htmlFor="vs-email" hint={settings.email_last_on ? `Last sent ${fmtDate(settings.email_last_on)}.` : 'Each morning: the cases late, those due soon, and units whose payment is abated. Nothing is sent on a morning with nothing to say.'}>
            <Switch id="vs-email" label="Send the morning email" on={v.email_on} disabled={!canEdit} onChange={(x) => set({ email_on: x })} />
          </Field>
          <Field label="Send it to" htmlFor="vs-to" hint="One or more addresses, separated by commas.">
            <input id="vs-to" className="n-input" value={v.email_to} disabled={!canEdit} onChange={(e) => set({ email_to: e.target.value })} />
          </Field>
          <Field label="Copy to" htmlFor="vs-cc" optional>
            <input id="vs-cc" className="n-input" value={v.email_cc} disabled={!canEdit} onChange={(e) => set({ email_cc: e.target.value })} />
          </Field>
          <div className="n-form-grid">
            <Field label="Due soon" htmlFor="vs-soon" hint="A case due within this many days is shown as due soon.">{days('due_soon_days', 'vs-soon', 'days')}</Field>
            <Field label="City: time to comply" htmlFor="vs-city" hint="For an item the letter gives no time for.">{days('city_default_days', 'vs-city', 'days')}</Field>
            <Field label="Section 8: time to comply" htmlFor="vs-s8" hint="For an item the letter gives no time for.">{days('s8_default_days', 'vs-s8', 'days')}</Field>
            <Field label="Work order priority" htmlFor="vs-prio" optional hint="AppWork’s priority number for these work orders; empty uses AppWork’s default.">
              <input id="vs-prio" className="n-input" inputMode="numeric" value={v.order_priority_id} disabled={!canEdit} onChange={(e) => set({ order_priority_id: e.target.value })} />
            </Field>
          </div>
          {canEdit && <div className="n-row">
            <Button busy={busy} disabled={!dirty} onClick={save}>Save these</Button>
            {dirty && <Button variant="ghost" onClick={() => setV(initial)}>Undo</Button>}
          </div>}
          {canConnect && <div className="n-row">
            <Button onClick={() => setConnect(true)}>Connect AppWork’s updates</Button>
            <span className="n-sub">So a case shows its technician and “done” within minutes, not the next morning.</span>
          </div>}
        </div>
      </CardBody>
    </Card>

    <Card>
      <CardHead title="Who sends the letters" sub="Cities, departments and housing authorities. A new one is added when a letter from it is first filed."
        actions={canIssuers ? <Button size="sm" onClick={() => setIssuer({ kind: 'city', active: true })}>Add one</Button> : null} />
      <DataTable caption="Who sends the letters" stickyKey="cm.setup.issuers" rows={issuers} rowKey={(i) => i.id} columns={cols} compact
        onRowClick={canIssuers ? (i) => setIssuer(i) : undefined}
        rowClass={(i) => (i.active ? undefined : 'dim')}
        empty={<CardBody><span className="n-sub">None yet.</span></CardBody>} />
    </Card>

    {issuer && <IssuerDialog issuer={issuer} busy={busy} onClose={() => setIssuer(null)}
      onSave={(i) => run(() => saveIssuer(i as any)).then((ok) => { if (ok) setIssuer(null); })} />}
    {connect && <Confirm title="Connect AppWork’s updates?" confirmLabel="Connect them" busy={busy} onClose={() => setConnect(false)}
      onConfirm={() => run(() => connectAppworkUpdates()).then((ok) => { if (ok) setConnect(false); })}>
      <p>This asks AppWork to tell the portal whenever a work order changes. It adds one webhook in AppWork’s settings; nothing else changes there.</p>
    </Confirm>}
  </>;
}

function IssuerDialog({ issuer, busy, onClose, onSave }: { issuer: Partial<Issuer>; busy: boolean; onClose: () => void; onSave: (i: Partial<Issuer>) => void }) {
  const [i, setI] = useState<Partial<Issuer>>(issuer);
  const set = (p: Partial<Issuer>) => setI({ ...i, ...p });
  const text = (k: 'name' | 'department' | 'inspection_firm' | 'phone' | 'email', label: string, optional = true) => (
    <Field label={label} htmlFor={`is-${k}`} optional={optional}>
      <input id={`is-${k}`} className="n-input" maxLength={160} value={i[k] ?? ''} onChange={(e) => set({ [k]: e.target.value })} />
    </Field>
  );
  return <Dialog title={issuer.id ? issuer.name : 'Add who sends letters'} onClose={onClose}
    footer={<div className="n-row"><Button variant="primary" busy={busy} disabled={!i.name?.trim()} onClick={() => onSave(i)}>Save</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>}>
    <div className="n-stack">
      <Field label="Sends" htmlFor="is-kind">
        <select id="is-kind" className="n-select" value={i.kind} onChange={(e) => set({ kind: e.target.value as Kind })}>
          <option value="city">City violations</option><option value="section8">Section 8 inspections</option>
        </select>
      </Field>
      {text('name', 'Name', false)}
      {text('department', 'Department')}
      {i.kind === 'section8' && text('inspection_firm', 'Inspection firm')}
      {text('phone', 'Phone')}
      {text('email', 'Email')}
      <Field label="Notes" htmlFor="is-notes" optional><textarea id="is-notes" className="n-textarea" rows={2} maxLength={1000} value={i.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
      <label className="n-check"><input type="checkbox" checked={i.active !== false} onChange={(e) => set({ active: e.target.checked })} /><span>Still in use</span></label>
    </div>
  </Dialog>;
}
