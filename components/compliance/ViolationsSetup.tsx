'use client';

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import type { Issuer, VioSettings } from '@/lib/compliance-violations-data';
import { connectAppworkUpdates, saveIssuer, saveVioSettings } from '@/lib/compliance-violations-actions';
import { KIND_SHORT, type Kind } from '@/lib/compliance-violations-core';
import {
  Badge, Button, CardBody, Confirm, DataTable, Dialog, DL, Field, SetupCard, Switch, fmtDate, orNotSet, plural, type Column,
} from '@/components/ui';

/**
 * Compliance setup › Violations and Section 8: the morning email (off until the office turns it on,
 * owner Dec 9 2026), the default days to comply, the AppWork work order's priority, the authorities
 * that send the letters, and AppWork's updates to the portal. Two Setup cards (components/ui/Setup.tsx):
 * the settings, read as words until Edit, saved with the card's own Save; and the authorities, each edited
 * in its own dialog.
 */
export default function ViolationsSetup({ settings, issuers, canEdit, canIssuers, canConnect }: {
  settings: VioSettings; issuers: Issuer[]; canEdit: boolean; canIssuers: boolean; canConnect: boolean;
}) {
  const { run, busy } = useRun();
  const start = { email_on: settings.email_on, email_to: settings.email_to.join(', '), email_cc: settings.email_cc.join(', '),
    due_soon_days: String(settings.due_soon_days), city_default_days: String(settings.city_default_days), s8_default_days: String(settings.s8_default_days),
    order_priority_id: settings.order_priority_id == null ? '' : String(settings.order_priority_id),
    appeal_days: String(settings.appeal_days), call_again_days: String(settings.call_again_days),
    telebroad_call_link: settings.telebroad_call_link ?? '', telebroad_number_link: settings.telebroad_number_link ?? '' };
  const [initial, setInitial] = useState(start);
  const [v, setV] = useState(start);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const [issuer, setIssuer] = useState<Partial<Issuer> | null>(null);
  const [connect, setConnect] = useState(false);

  const save = () => saveVioSettings({
    email_on: v.email_on, email_to: v.email_to, email_cc: v.email_cc, due_soon_days: Number(v.due_soon_days),
    city_default_days: Number(v.city_default_days), s8_default_days: Number(v.s8_default_days),
    order_priority_id: v.order_priority_id.trim() === '' ? null : Number(v.order_priority_id),
    appeal_days: Number(v.appeal_days), call_again_days: Number(v.call_again_days),
    telebroad_call_link: v.telebroad_call_link.trim() || null, telebroad_number_link: v.telebroad_number_link.trim() || null,
  }).then((r) => { if (r.ok) setInitial(v); return r; });

  const days = (k: 'due_soon_days' | 'city_default_days' | 's8_default_days' | 'appeal_days' | 'call_again_days', id: string, unit: string) => (
    <span className="n-with-unit">
      <input id={id} className="n-input" type="number" inputMode="numeric" min={1} max={365} value={v[k]} onChange={(e) => set({ [k]: e.target.value } as any)} />
      <span>{unit}</span>
    </span>
  );

  const cols: Column<Issuer>[] = [
    { key: 'name', label: 'Name', render: (i) => <>{i.name}{!i.active && <> <Badge>No longer in use</Badge></>}{i.department && <span className="n-sub">{i.department}</span>}</> },
    { key: 'kind', label: 'Sends', render: (i) => KIND_SHORT[i.kind] },
    { key: 'contact', label: 'Contact', noSort: true, render: (i) => <>{i.phone ?? ''}{i.email && <span className="n-sub">{i.email}</span>}</> },
  ];

  const dayWords = (x: string) => plural(Number(x), 'day');
  return <>
    <SetupCard id="violations" title="The morning email and the times" sub="The morning email of cases late and due, and how long items have to be fixed when a letter gives no time."
      canEdit={canEdit} dirty={dirty} onSave={save} onCancel={() => setV(initial)}
      view={<div className="n-stack loose">
        <DL items={[
          { label: 'Morning email', value: v.email_on ? `On${settings.email_last_on ? `: last sent ${fmtDate(settings.email_last_on)}` : ''}` : 'Off' },
          { label: 'Sent to', value: orNotSet(v.email_to) },
          { label: 'Copied to', value: orNotSet(v.email_cc, 'Nobody') },
          { label: 'Due soon', value: `Within ${dayWords(v.due_soon_days)}` },
          { label: 'City: time to comply', value: dayWords(v.city_default_days) },
          { label: 'Section 8: time to comply', value: dayWords(v.s8_default_days) },
          { label: 'Work order priority', value: orNotSet(v.order_priority_id, 'AppWork’s default') },
          { label: 'Call again after', value: dayWords(v.call_again_days) },
          { label: 'Days to appeal a citation', value: dayWords(v.appeal_days) },
          { label: 'Telebroad link to a call', value: orNotSet(v.telebroad_call_link) },
          { label: 'Telebroad link to a phone number', value: orNotSet(v.telebroad_number_link, 'Not set: the portal’s own call list only') },
        ]} />
        {canConnect && <div className="n-row">
            <Button onClick={() => setConnect(true)}>Connect AppWork’s updates</Button>
            <span className="n-sub">So a case shows its technician and “done” within minutes, not the next morning.</span>
          </div>}
      </div>}>
      <div className="n-stack loose">
          <Field label="Morning email" htmlFor="vs-email" hint={settings.email_last_on ? `Last sent ${fmtDate(settings.email_last_on)}.` : 'Each morning: the cases late, those due soon, and units whose payment is abated. Nothing is sent on a morning with nothing to say.'}>
            <Switch id="vs-email" label="Send the morning email" on={v.email_on} onChange={(x) => set({ email_on: x })} />
          </Field>
          <Field label="Send it to" htmlFor="vs-to" hint="One or more addresses, separated by commas.">
            <input id="vs-to" className="n-input" value={v.email_to} onChange={(e) => set({ email_to: e.target.value })} />
          </Field>
          <Field label="Copy to" htmlFor="vs-cc" optional>
            <input id="vs-cc" className="n-input" value={v.email_cc} onChange={(e) => set({ email_cc: e.target.value })} />
          </Field>
          <div className="n-form-grid">
            <Field label="Due soon" htmlFor="vs-soon" hint="A case due within this many days is shown as due soon.">{days('due_soon_days', 'vs-soon', 'days')}</Field>
            <Field label="City: time to comply" htmlFor="vs-city" hint="For an item the letter gives no time for.">{days('city_default_days', 'vs-city', 'days')}</Field>
            <Field label="Section 8: time to comply" htmlFor="vs-s8" hint="For an item the letter gives no time for.">{days('s8_default_days', 'vs-s8', 'days')}</Field>
            <Field label="Work order priority" htmlFor="vs-prio" optional hint="AppWork’s priority number for these work orders; empty uses AppWork’s default.">
              <input id="vs-prio" className="n-input" inputMode="numeric" value={v.order_priority_id} onChange={(e) => set({ order_priority_id: e.target.value })} />
            </Field>
            <Field label="Call again after" htmlFor="vs-again" hint="When a call for the re-inspection brings no date in this many days, the case asks for another call.">{days('call_again_days', 'vs-again', 'days')}</Field>
            <Field label="Days to appeal a citation" htmlFor="vs-appeal" hint="Counted from the citation’s date. A cited case whose work isn’t finished asks for the appeal until then.">{days('appeal_days', 'vs-appeal', 'days')}</Field>
          </div>
          <Field label="Telebroad link to a call" htmlFor="vs-tbcall" optional hint="Where a call in a case’s call history opens; put {id} where the call’s number goes.">
            <input id="vs-tbcall" className="n-input" placeholder="https://…{id}" value={v.telebroad_call_link} onChange={(e) => set({ telebroad_call_link: e.target.value })} />
          </Field>
          <Field label="Telebroad link to a phone number" htmlFor="vs-tbnum" optional hint="A page in Telebroad with all calls with a number; put {phone} where its ten digits go. Empty: the portal’s own call list only.">
            <input id="vs-tbnum" className="n-input" placeholder="https://…{phone}" value={v.telebroad_number_link} onChange={(e) => set({ telebroad_number_link: e.target.value })} />
          </Field>
      </div>
    </SetupCard>

    <SetupCard id="issuers" title="Who sends the letters" sub="Cities, departments and housing authorities. A new one is added when a letter from it is first filed." clip
      canEdit={canIssuers} actions={<Button size="sm" onClick={() => setIssuer({ kind: 'city', active: true })}>Add one</Button>}>
      <DataTable caption="Who sends the letters" stickyKey="cm.setup.issuers" rows={issuers} rowKey={(i) => i.id} columns={cols} compact
        onRowClick={canIssuers ? (i) => setIssuer(i) : undefined}
        rowClass={(i) => (i.active ? undefined : 'dim')}
        empty={<CardBody><span className="n-sub">None yet.</span></CardBody>} />
    </SetupCard>

    {issuer && <IssuerDialog issuer={issuer} busy={busy} onClose={() => setIssuer(null)}
      onSave={(i) => run(() => saveIssuer(i as any)).then(({ ok }) => { if (ok) setIssuer(null); })} />}
    {connect && <Confirm title="Connect AppWork’s updates?" confirmLabel="Connect them" busy={busy} onClose={() => setConnect(false)}
      onConfirm={() => run(() => connectAppworkUpdates()).then(({ ok }) => { if (ok) setConnect(false); })}>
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
      <Field label="Link to their records" htmlFor="is-lookup" optional hint="A search of their online records; put {address} or {ref} where the case’s street or reference goes.">
        <input id="is-lookup" className="n-input" maxLength={400} placeholder="https://…{address}" value={i.lookup_link ?? ''} onChange={(e) => set({ lookup_link: e.target.value })} />
      </Field>
      <Field label="Notes" htmlFor="is-notes" optional><textarea id="is-notes" className="n-textarea" rows={2} maxLength={1000} value={i.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
      <label className="n-check"><input type="checkbox" checked={i.active !== false} onChange={(e) => set({ active: e.target.checked })} /><span>Still in use</span></label>
    </div>
  </Dialog>;
}
