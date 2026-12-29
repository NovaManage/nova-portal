'use client';

import { useState } from 'react';
import type { BrokerView } from '@/lib/leasing-data';
import { saveBroker } from '@/lib/leasing-unit-actions';
import { useRun } from '@/lib/useRun';
import { Badge, Button, DataTable, Drawer, Empty, Field, PageSection, SetupCard, Switch, type Column } from '@/components/ui';

export type PersonChoice = { id: string; name: string; email: string | null };

/**
 * Outside brokers on Leasing setup (owner, Dec 29 2026: "We will be signing them up to our portal as outside brokers
 * users and they will only have a view permission to this page only"). A broker is a person signed up to the portal
 * (Administration › Users, the Outside broker role) tied here to their firm; a unit is then shared with every broker or
 * with the ones chosen. Turning a broker off hides every unit from them at once.
 */
export default function Brokers({ brokers, people, canEdit }: { brokers: BrokerView[]; people: PersonChoice[]; canEdit: boolean }) {
  const { run, busy } = useRun();
  const [editing, setEditing] = useState<Partial<BrokerView> | null>(null);
  const taken = new Set(brokers.map((b) => b.user_id).filter(Boolean));
  const login = (id: string | null) => (id ? people.find((p) => p.id === id) : null);
  const cols: Column<BrokerView>[] = [
    { key: 'name', label: 'Broker', render: (b) => <><div className="n-strong">{b.name}</div>{b.firm && <div className="n-sub">{b.firm}</div>}</> },
    { key: 'email', label: 'Contact', noSort: true, render: (b) => <>{b.email && <div>{b.email}</div>}{b.phone && <div className="n-sub">{b.phone}</div>}
      {!b.email && !b.phone && <span className="n-sub">None given</span>}</> },
    { key: 'user_id', label: 'Signs in as', sortValue: (b) => login(b.user_id)?.name ?? '', render: (b) => (login(b.user_id)
      ? <>{login(b.user_id)!.name}{login(b.user_id)!.email && <div className="n-sub">{login(b.user_id)!.email}</div>}</>
      : <Badge tone="warn">Not tied to a sign-in yet</Badge>) },
    { key: 'active', label: 'Sees units', sortValue: (b) => (b.active ? 0 : 1), render: (b) => (b.active ? <Badge tone="ok">On</Badge> : <Badge>Paused</Badge>) },
    ...(canEdit ? [{ key: 'edit', label: '', noSort: true, render: (b: BrokerView) => <Button size="sm" onClick={() => setEditing(b)}>Edit</Button> }] as Column<BrokerView>[] : []),
  ];
  const save = (b: Partial<BrokerView>) => run(() => saveBroker({ id: b.id ?? null, user_id: b.user_id ?? null, name: b.name ?? '', firm: b.firm ?? null,
    email: b.email ?? null, phone: b.phone ?? null, active: b.active !== false })).then((r) => { if (r.ok) setEditing(null); });

  return (
    <PageSection id="brokers" title="Outside brokers"
      sub="Brokers outside Nova who may lease units for us. Each signs in to see only Units for brokers; a unit is shared with every broker or with chosen ones from Units, the make-ready board or Move-outs.">
      <SetupCard id="brokers" title="The brokers" sub="Add a broker once they are signed up with the Outside broker role." clip canEdit={canEdit}
        actions={<Button size="sm" onClick={() => setEditing({ active: true })}>Add a broker</Button>}>
        <DataTable columns={cols} rows={brokers} rowKey={(b) => b.id} stickyKey="leasing.setup.brokers"
          empty={<Empty title="No outside brokers yet">Sign a broker up on Administration › Users with the Outside broker role, then add them here.</Empty>} />
      </SetupCard>
      {editing && <BrokerDrawer broker={editing} people={people.filter((p) => !taken.has(p.id) || p.id === editing.user_id)} busy={busy}
        onSave={save} onClose={() => setEditing(null)} />}
    </PageSection>
  );
}

function BrokerDrawer({ broker, people, busy, onSave, onClose }: {
  broker: Partial<BrokerView>; people: PersonChoice[]; busy: boolean; onSave: (b: Partial<BrokerView>) => void; onClose: () => void;
}) {
  const [b, setB] = useState<Partial<BrokerView>>(broker);
  const pick = (id: string) => {
    const p = people.find((x) => x.id === id);
    setB({ ...b, user_id: id || null, name: b.name || p?.name || '', email: b.email || p?.email || null });
  };
  return (
    <Drawer title={broker.id ? `Edit ${broker.name}` : 'Add an outside broker'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!b.name?.trim()} onClick={() => onSave(b)}>Save the broker</Button></>}>
      <div className="n-stack tight">
        <Field label="Signs in as" htmlFor="br-user" hint="The person signed up to the portal for this broker. Until they are tied, they see no units.">
          <select id="br-user" className="n-select" value={b.user_id ?? ''} onChange={(e) => pick(e.target.value)}>
            <option value="">Not tied yet</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.email ? ` (${p.email})` : ''}</option>)}
          </select>
        </Field>
        <Field label="Name" htmlFor="br-name"><input id="br-name" className="n-input" maxLength={120} value={b.name ?? ''} onChange={(e) => setB({ ...b, name: e.target.value })} /></Field>
        <Field label="Firm" htmlFor="br-firm" optional><input id="br-firm" className="n-input" maxLength={120} value={b.firm ?? ''} onChange={(e) => setB({ ...b, firm: e.target.value })} /></Field>
        <div className="n-form-grid">
          <Field label="Email" htmlFor="br-email" optional><input id="br-email" type="email" className="n-input" value={b.email ?? ''} onChange={(e) => setB({ ...b, email: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="br-phone" optional><input id="br-phone" className="n-input" maxLength={40} value={b.phone ?? ''} onChange={(e) => setB({ ...b, phone: e.target.value })} /></Field>
        </div>
        <Field label="Sees units" htmlFor="br-active" hint="Off pauses every unit shared with this broker.">
          <Switch id="br-active" on={b.active !== false} onChange={(on) => setB({ ...b, active: on })} label="Broker sees units" />
        </Field>
      </div>
    </Drawer>
  );
}
