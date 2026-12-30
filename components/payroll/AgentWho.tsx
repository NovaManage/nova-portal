'use client';

/**
 * Who the commission agent paid by check is: a vendor in one Rent Manager location, and what one move-in
 * pays (lib/payroll-commission-agent AGENT_SETTING). Kept for every run; set on Payroll setup, or on the
 * step of a commission run that uses it.
 */

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { Button, Drawer, Empty, Field, Money, TextButton } from '@/components/ui';
import { Hidden } from '@/components/Hidden';
import { setCommissionAgent } from '@/lib/payroll-commission-actions';

export type AgentWhoIs = { locationId: number; locationName: string; vendorId: number; vendorName: string; amountCents: number | null };

export default function AgentWho({ who, canSet, locations }: { who: AgentWhoIs | null; canSet: boolean; locations: { id: number; name: string }[] }) {
  const [open, setOpen] = useState(false);
  return <>
    {!who ? (
      <Empty title="Nobody is set as paid by check" action={canSet ? <Button variant="primary" onClick={() => setOpen(true)}>Set the agent and rate</Button> : undefined}>
        {canSet ? 'Set the agent’s vendor in Rent Manager and what one move-in pays. It is kept for every commission run.'
          : 'It takes Edit on Pay runs and on Emails and notices, in Payroll setup, to set the agent.'}
      </Empty>
    ) : (
      <div className="n-row between">
        <span className="n-sub">{who.vendorName}, vendor {who.vendorId} in {who.locationName}, {who.amountCents == null ? <Hidden /> : <Money value={who.amountCents / 100} />} a move-in</span>
        {canSet && <TextButton onClick={() => setOpen(true)}>Change the agent or rate</TextButton>}
      </div>
    )}
    {open && <WhoDrawer who={who} locations={locations} onClose={() => setOpen(false)} />}
  </>;
}

function WhoDrawer({ who, locations, onClose }: { who: AgentWhoIs | null; locations: { id: number; name: string }[]; onClose: () => void }) {
  const { run, busy } = useRun();
  const [locationId, setLocation] = useState(String(who?.locationId ?? ''));
  const [vendorId, setVendor] = useState(String(who?.vendorId ?? ''));
  const [amount, setAmount] = useState(who?.amountCents != null ? (who.amountCents / 100).toFixed(2) : '');
  const save = async () => {
    const r = await run(() => setCommissionAgent({ locationId: Number(locationId), vendorId: Number(vendorId), amount }));
    if (r.ok) onClose();
  };
  return (
    <Drawer title="The agent paid by check" context="Kept for every commission run" onClose={onClose}
      footer={<Button variant="primary" busy={busy} disabled={!locationId || !vendorId.trim() || !amount.trim()} onClick={save}>Save</Button>}>
      <div className="n-stack">
        <Field label="Rent Manager location" htmlFor="agent-loc" hint="Where the vendor record is, and where the check is written.">
          <select id="agent-loc" className="n-select" value={locationId} onChange={(e) => setLocation(e.target.value)}>
            <option value="">Choose one</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        <Field label="Vendor number" htmlFor="agent-vendor" hint="From the vendor’s page in that location. The name is read from Rent Manager.">
          <input id="agent-vendor" className="n-input" inputMode="numeric" value={vendorId} onChange={(e) => setVendor(e.target.value)} />
        </Field>
        <Field label="Paid for one move-in" htmlFor="agent-amount">
          <input id="agent-amount" className="n-input money" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}
