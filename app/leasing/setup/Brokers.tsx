'use client';

import { useState } from 'react';
import type { BrokerView } from '@/lib/leasing-data';
import { brokerMissing, usPhone } from '@/lib/leasing-brokers-core';
import { saveBroker } from '@/lib/leasing-unit-actions';
import { useRun } from '@/lib/useRun';
import { Alert, Badge, Button, DataTable, Drawer, Empty, Field, PageSection, SetupCard, Switch, type Column } from '@/components/ui';

export type PersonChoice = { id: string; name: string; email: string | null };

/** One broker: a person signed up with the Outside broker role, and the details Leasing keeps for them (none yet, perhaps). */
type Row = { key: string; person: PersonChoice | null; broker: BrokerView | null };

/**
 * Outside brokers on Leasing setup. A broker is a person signed up to the portal with the Outside broker role
 * (Administration › Users); there is no broker without a sign-in (owner, Dec 30 2026: "based on the user permission and
 * require a user login"). Each one signed up shows here; one whose details are missing says so, and the broker is asked
 * for them on their own page when they sign in. Turning a broker off hides every unit from them at once.
 */
export default function Brokers({ brokers, people, canEdit }: { brokers: BrokerView[]; people: PersonChoice[]; canEdit: boolean }) {
  const { run, busy } = useRun();
  const [editing, setEditing] = useState<Row | null>(null);
  // Everyone with the role, with their details; then any broker kept from before with no such sign-in (kept, never shared with).
  const rows: Row[] = [
    ...people.map((p) => ({ key: p.id, person: p, broker: brokers.find((b) => b.user_id === p.id) ?? null })),
    ...brokers.filter((b) => !b.user_id || !people.some((p) => p.id === b.user_id)).map((b) => ({ key: b.id, person: null, broker: b })),
  ];
  const needs = rows.filter((r) => r.person && (!r.broker || brokerMissing(r.broker).length)).length;
  const cols: Column<Row>[] = [
    { key: 'name', label: 'Broker', sortValue: (r) => r.broker?.name ?? r.person?.name ?? '', render: (r) => <>
      <div className="n-strong">{r.broker?.name || r.person?.name}</div>
      {r.broker?.firm ? <div className="n-sub">{r.broker.firm}</div> : r.broker ? <div className="n-sub">No firm given</div> : null}</> },
    { key: 'contact', label: 'Contact', noSort: true, render: (r) => <>
      {(r.person?.email ?? r.broker?.email) && <div>{r.person?.email ?? r.broker?.email}</div>}
      {r.broker?.phone ? <div className="n-sub">{r.broker.phone}</div> : <div className="n-sub">No phone yet</div>}</> },
    { key: 'state', label: 'Sees units', sortValue: (r) => rank(r), render: (r) => state(r) },
    ...(canEdit ? [{ key: 'edit', label: '', noSort: true, render: (r: Row) => (r.person
      ? <Button size="sm" onClick={() => setEditing(r)}>{r.broker ? 'Edit' : 'Add their details'}</Button> : null) }] as Column<Row>[] : []),
  ];
  const save = (r: Row, b: Partial<BrokerView>) => run(() => saveBroker({ id: r.broker?.id ?? null, user_id: r.person?.id ?? null, name: b.name ?? '',
    firm: b.firm ?? null, email: r.person?.email ?? b.email ?? null, phone: b.phone ?? null, active: b.active !== false })).then((x) => { if (x.ok) setEditing(null); return x; });

  return (
    <PageSection id="brokers" title="Outside brokers"
      sub="Brokers outside Nova who may lease units for us. Each signs in to see only Units for brokers; a unit is shared with every broker or with chosen ones from Units, the make-ready board or Move-outs.">
      <SetupCard id="brokers" title="The brokers" clip canEdit={canEdit}
        sub="Everyone signed up on Administration › Users with the Outside broker role. To add a broker, sign them up there; they show here at once.">
        {needs > 0 && <Alert tone="warn" title={`${needs === 1 ? 'One broker is' : `${needs} brokers are`} missing details`}>
          A broker needs a name and a phone before units are shared with them. They are asked for them when they sign in{canEdit ? ', or you can add them here' : ''}.
        </Alert>}
        <DataTable columns={cols} rows={rows} rowKey={(r) => r.key} stickyKey="leasing.setup.brokers" defaultSort={{ key: 'state', dir: 'asc' }}
          empty={<Empty title="No outside brokers yet">Sign a broker up on Administration › Users with the Outside broker role. They show here at once.</Empty>} />
      </SetupCard>
      {editing && <BrokerDrawer row={editing} busy={busy} onSave={(b) => save(editing, b)} onClose={() => setEditing(null)} />}
    </PageSection>
  );
}

/** Missing details first, then paused, then those who see units, then any left without a sign-in. */
function rank(r: Row) {
  if (!r.person) return 3;
  if (!r.broker || brokerMissing(r.broker).length) return 0;
  return r.broker.active ? 2 : 1;
}

function state(r: Row) {
  if (!r.person) return <><Badge>Not signed up</Badge><div className="n-sub">No sign-in with the Outside broker role, so nothing is shared with them.</div></>;
  if (!r.broker) return <><Badge tone="warn">Needs details</Badge><div className="n-sub">Name and phone, asked for when they sign in</div></>;
  const missing = brokerMissing(r.broker);
  if (missing.length) return <><Badge tone="warn">Needs details</Badge><div className="n-sub">No {missing.join(' or ')} yet</div></>;
  return r.broker.active ? <Badge tone="ok">On</Badge> : <Badge>Paused</Badge>;
}

function BrokerDrawer({ row, busy, onSave, onClose }: { row: Row; busy: boolean; onSave: (b: Partial<BrokerView>) => Promise<any>; onClose: () => void }) {
  const [b, setB] = useState<Partial<BrokerView>>(row.broker ?? { name: row.person?.name ?? '', active: true });
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const save = () => onSave(b).then((r) => setErr(r && !r.ok ? { field: r.field, text: r.error } : null));
  const blur = () => {
    if (!b.phone?.trim()) return;
    const f = usPhone(b.phone);
    if (f) { setB({ ...b, phone: f }); setErr(null); } else setErr({ field: 'phone', text: 'That isn’t a US phone number: give ten digits with the area code, like (203) 555-0147.' });
  };
  return (
    <Drawer title={row.broker ? `Edit ${row.broker.name}` : `Details for ${row.person?.name}`} context={row.person?.email ?? undefined} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!b.name?.trim()} onClick={() => void save()}>Save the broker</Button></>}>
      <div className="n-stack tight">
        <Field label="Name" htmlFor="br-name" error={err?.field === 'name' ? err.text : undefined}><input id="br-name" className="n-input" maxLength={120} value={b.name ?? ''} onChange={(e) => setB({ ...b, name: e.target.value })} /></Field>
        <div className="n-form-grid">
          <Field label="Firm" htmlFor="br-firm" optional><input id="br-firm" className="n-input" maxLength={120} value={b.firm ?? ''} onChange={(e) => setB({ ...b, firm: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="br-phone" error={err?.field === 'phone' ? err.text : undefined}><input id="br-phone" type="tel" inputMode="tel" className="n-input" maxLength={40}
            placeholder="(203) 555-0147" value={b.phone ?? ''} onChange={(e) => setB({ ...b, phone: e.target.value })} onBlur={blur} /></Field>
        </div>
        <Field label="Sees units" htmlFor="br-active" hint="Off pauses every unit shared with this broker.">
          <Switch id="br-active" on={b.active !== false} onChange={(on) => setB({ ...b, active: on })} label="Broker sees units" />
        </Field>
        {err && !['name', 'phone'].includes(err.field ?? '') && <Alert tone="stop">{err.text}</Alert>}
      </div>
    </Drawer>
  );
}
