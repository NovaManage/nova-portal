'use client';

/**
 * Step 6 of a commission run: the agent who is not on payroll sends a list of move-ins and is paid by
 * check (owner, Dec 29 2026). The list is loaded, every unit is held against this payroll and Rent
 * Manager (lib/payroll-commission-agent), the check to write is laid out, and once a person has written
 * it in Rent Manager it is read back line by line. The portal writes nothing there.
 */

import { useState } from 'react';
import {
  Alert, Badge, Button, DataTable, Drawer, Empty, Field, Figures, FileDrop, Fold, Money, TextButton,
  fmtDate, fmtDateTime, shrinkPhoto,
} from '@/components/ui';
import { Hidden, WithHidden } from '@/components/Hidden';
import { noteSeed } from '@/lib/permissions/redact';
import { checkLine } from '@/lib/payroll-commission-agent';
import {
  checkAgentList, decideAgentUnit, fixAgentUnit, loadAgentList, noAgentList, setCommissionAgent,
} from '@/lib/payroll-commission-actions';

const STATUS: Record<string, { label: string; tone?: 'ok' | 'warn' | 'neutral' }> = {
  ok: { label: 'Good to pay', tone: 'ok' }, repeat: { label: 'Listed twice' }, paid: { label: 'Already paid' }, unchecked: { label: 'Not checked' },
  unknown: { label: 'No such unit', tone: 'warn' }, not_charged: { label: 'Owner not charged', tone: 'warn' },
  transfer: { label: 'A transfer', tone: 'warn' }, late: { label: 'Missed this payroll', tone: 'warn' },
  no_move_in: { label: 'No move-in', tone: 'warn' }, not_read: { label: 'Could not check', tone: 'warn' },
};
const cents = (v: number | null | undefined) => (v == null ? <Hidden /> : <Money value={v / 100} />);
const usDate = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const base64Of = (f: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(new Error('That file could not be read.'));
  r.readAsDataURL(f);
});

export default function AgentStep({ run, agent, period, canEdit, act, busy }: any) {
  const [setting, setSetting] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const { who, list, judged } = agent;
  const rows: any[] = judged?.rows ?? [];
  const row = rows.find((r) => r.i === open) ?? null;
  const pay = rows.filter((r) => r.pay);
  const left = pay.filter((r) => r.paidOn?.kind !== 'check');

  if (!who) return <>
    <Empty title="Nobody is set as paid by check" action={agent.canSet && canEdit ? <Button variant="primary" onClick={() => setSetting(true)}>Set the agent</Button> : undefined}>
      {agent.canSet ? 'Set the agent’s vendor in Rent Manager and what one move-in pays. It is kept for every run.' : 'Someone with Edit on Payroll setup’s emails and notices sets the agent here.'}
    </Empty>
    {setting && <WhoDrawer who={null} locations={agent.locations} act={act} busy={busy} onClose={() => setSetting(false)} />}
  </>;

  return (
    <div className="n-stack">
      <div className="n-row between">
        <span className="n-sub">{who.vendorName}, vendor {who.vendorId} in {who.locationName}, {cents(who.amountCents)} a move-in</span>
        {agent.canSet && canEdit && <TextButton onClick={() => setSetting(true)}>Change</TextButton>}
      </div>

      {agent.none && !list && canEdit && (
        <div><Button size="sm" busy={busy} onClick={() => act(() => noAgentList(run.id, false))}>A list came after all</Button></div>
      )}
      {!agent.none && (!list || replacing) && canEdit && (
        <LoadList run={run} act={act} busy={busy} replacing={!!list} onDone={() => setReplacing(false)} />
      )}

      {list && <>
        <Figures label="The list" items={[
          { label: 'On the list', value: String(judged.distinct), sub: list.count > judged.distinct ? `${list.count - judged.distinct} listed twice` : undefined },
          { label: 'Need a look', value: agent.checkedAt ? String(judged.needs) : '—', tone: judged.needs ? 'warn' : undefined },
          { label: 'To pay', value: agent.checkedAt ? cents(judged.payCents) : '—', sub: agent.checkedAt ? `${pay.length} move-in${pay.length === 1 ? '' : 's'}` : undefined },
          { label: 'Not paid', value: agent.checkedAt ? String(rows.filter((r) => !r.pay && !r.needs && r.status !== 'repeat').length) : '—' },
        ]} />
        {list.totalsAgree === false && (
          <Alert tone="warn" title="The list’s own total is not its units times the amount for one.">
            A unit may be missing from it, or a line was not read. Compare the units below with the list as it was sent.
          </Alert>
        )}
        <DataTable<any> stickyKey="commission.agent" caption="The agent’s list" rows={rows} rowKey={(r) => String(r.i)}
          onRowClick={(r) => setOpen(r.i)} attention={(r) => r.needs}
          columns={[
            { key: 'code', label: 'Unit', render: (r) => <><div className="n-mono n-strong">{r.code}</div><div className="n-sub">{r.property ?? 'Not on the listing'}</div></> },
            { key: 'tenant', label: 'Tenant in Rent Manager', sortValue: (r) => r.tenant ?? '', render: (r) => (r.tenant
              ? <><div>{r.tenant}</div><div className="n-sub">Moved in {fmtDate(r.moveIn)}</div></> : <span className="n-muted">—</span>) },
            { key: 'status', label: 'What the check found', phoneWide: true, sortValue: (r) => STATUS[r.status].label, render: (r) => (
              <div className="n-stack tight">
                <span><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></span>
                <span className="n-sub"><WithHidden text={r.words} /></span>
              </div>) },
            { key: 'pay', label: 'On the check', kind: 'money', sortValue: (r) => (r.pay ? 1 : 0), render: (r) => (
              r.needs ? <Badge tone="warn">Decide</Badge> : !r.pay ? <span className="n-muted">{r.status === 'unchecked' ? '—' : 'No'}</span> : <>
                <div>{cents(r.cents)}</div>{r.paidOn && <div className="n-sub">{r.paidOn.kind === 'check' ? `Check ${r.paidOn.number}` : 'Bill, not paid yet'}</div>}</>) },
            { key: 'open', label: '', noSort: true, className: 'num', render: (r) => <TextButton arrow onClick={() => setOpen(r.i)}>Open</TextButton> },
          ]} />
        {list.other.length > 0 && (
          <Fold flat open={list.other.some((o: string) => /\d.*-|-.*\d/.test(o)) || undefined} title="Lines with no unit on them" summary={`${list.other.length} not read as a unit`}>
            <ul className="n-bullets">{list.other.map((o: string, i: number) => <li key={i}><WithHidden text={o} /></li>)}</ul>
          </Fold>
        )}
        {agent.checkedAt && !judged.needs && left.length > 0 && <CheckToWrite who={who} period={period} rows={left} total={judged.leftCents} />}
        <div className="n-row">
          {canEdit && !replacing && <Button size="sm" disabled={busy} onClick={() => setReplacing(true)}>Replace the list</Button>}
          {canEdit && agent.checkedAt && (judged.needs > 0 || judged.done) && (
            <Button size="sm" disabled={busy} onClick={() => act(() => checkAgentList(run.id))}>Check Rent Manager again</Button>
          )}
          <span className="n-footnote">{list.fileName ?? 'Pasted'}, {fmtDateTime(list.at)}{agent.checkedAt ? `. Checked in Rent Manager ${fmtDateTime(agent.checkedAt)}` : ''}.</span>
        </div>
      </>}

      {row && <UnitDrawer key={`${row.i}|${row.code}`} run={run} row={row} canEdit={canEdit} act={act} busy={busy} onClose={() => setOpen(null)} />}
      {setting && <WhoDrawer who={who} locations={agent.locations} act={act} busy={busy} onClose={() => setSetting(false)} />}
    </div>
  );
}

function LoadList({ run, act, busy, replacing, onDone }: any) {
  const [text, setText] = useState('');
  const send = async (from: any) => { const r = await act(() => loadAgentList(run.id, from)); if (r.ok) { setText(''); onDone(); } };
  return (
    <div className="n-stack">
      <FileDrop compact label={replacing ? 'Load a new list' : 'Load the list'} busy={busy} accept="application/pdf,image/jpeg,image/png,image/webp"
        hint="The PDF, or a photo of it"
        onFiles={async ([f]) => { const b = await shrinkPhoto(f, 2400); await send({ base64: await base64Of(b), name: f.name }); }} />
      <Field label="Or paste it" htmlFor="agent-list" hint="One unit a line, like 50-N415. Headings and totals can stay.">
        <textarea id="agent-list" className="n-textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="n-row">
        <Button busy={busy} disabled={!text.trim()} onClick={() => send({ text })}>Read what I pasted</Button>
        {replacing ? <Button variant="ghost" onClick={onDone}>Keep the list as it is</Button>
          : <Button variant="ghost" disabled={busy} onClick={() => act(() => noAgentList(run.id, true))}>No list this month</Button>}
      </div>
    </div>
  );
}

/** The check, laid out as the office writes it. */
function CheckToWrite({ who, period, rows, total }: any) {
  return (
    <section className="n-stack tight" aria-labelledby="agent-check">
      <h3 id="agent-check" className="n-h3">The check to write in Rent Manager</h3>
      <ul className="n-bullets">
        <li>{who.locationName}, to {who.vendorName} (vendor {who.vendorId}), from account 1491.</li>
        <li>Memo: <strong className="n-strong">Commission {usDate(period.startsOn)} - {usDate(period.endsOn)}</strong></li>
        <li>One line for each move-in below: property Nova Realty Management LLC, account 5003, the comment as written here.</li>
      </ul>
      <DataTable<any> compact stickyKey="commission.agent.check" caption="Lines of the check" rows={rows} rowKey={(r) => String(r.i)}
        totalsLabel={(rs) => `Total, ${rs.length} line${rs.length === 1 ? '' : 's'}`}
        columns={[
          { key: 'line', label: 'Comment', sortValue: (r) => r.code, render: (r) => checkLine(r) },
          { key: 'cents', label: 'Amount', kind: 'money', render: (r) => cents(r.cents), total: cents(total) },
        ]} />
      <p className="n-footnote n-m0">Once it is written, look for it below: the portal reads it back and matches every line. It never writes a check itself.</p>
    </section>
  );
}

function UnitDrawer({ run, row, canEdit, act, busy, onClose }: any) {
  const [reason, setReason] = useState(noteSeed(row.decision?.reason));
  const [code, setCode] = useState('');
  const then = async (fn: () => Promise<any>) => { const r = await act(fn); if (r.ok) onClose(); };
  const b = row.backCharge;
  const decidable = canEdit && !['repeat', 'unchecked'].includes(row.status);
  return (
    <Drawer title={row.code} context={row.property ?? 'Not on the listing'} onClose={onClose}>
      <div className="n-stack">
        <div className="n-stack tight">
          <span><Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge></span>
          <p className="n-m0"><WithHidden text={row.words} /></p>
          <p className="n-sub n-m0">On the list as “<WithHidden text={row.raw} />”.{row.tenant ? ` ${row.tenant} moved in ${fmtDate(row.moveIn)}.` : ''}</p>
        </div>

        {b && (
          <section className="n-boxed" aria-label="The back-charge">
            <div className="n-strong">Back-charge the owner first</div>
            <p className="n-m0">In {b.location}, bill {b.property}, unit {b.unit}, account 5003, with the comment “Move In”
              {b.charge != null ? <>, for <Money value={b.charge} /> (from a rent of <Money value={b.rent} />)</> : '. Rent Manager has no rent for the tenant yet, so work out the amount by hand'}.</p>
            <p className="n-sub n-m0">Then check Rent Manager again: the portal sees the bill and puts the unit on the check. When the late request
              reaches next month’s run, it is flagged as already back-billed.</p>
          </section>
        )}

        {canEdit && row.status === 'unknown' && (
          <Field label="Which unit is it?" htmlFor="agent-unit" hint={row.suggest.length ? 'The units offered are one letter or digit away. Ask the agent if you are not sure.' : undefined}>
            <div className="n-inline-form">
              {row.suggest.map((c: string) => <Button key={c} size="sm" busy={busy} onClick={() => then(() => fixAgentUnit(run.id, row.i, row.code, c))}>{c}</Button>)}
              <input id="agent-unit" className="n-input" value={code} placeholder="Unit code" onChange={(e) => setCode(e.target.value)} />
              <Button size="sm" busy={busy} disabled={!code.trim()} onClick={() => then(() => fixAgentUnit(run.id, row.i, row.code, code))}>Use this unit</Button>
            </div>
          </Field>
        )}

        {row.decision && (
          <div className="n-row">
            <span className="n-sub">{row.decision.pay ? 'Paid by decision: ' : 'Left off by decision'}{row.decision.reason && <WithHidden text={row.decision.reason} />}</span>
            {canEdit && <Button size="sm" variant="ghost" busy={busy} onClick={() => then(() => decideAgentUnit(run.id, row.code, null, null))}>Undo</Button>}
          </div>
        )}
        {decidable && !row.decision && (
          <section className="n-stack tight" aria-labelledby="agent-decide">
            <h3 id="agent-decide" className="n-h3">Decide</h3>
            {!row.pay && (
              <Field label="Pay it anyway" htmlFor="agent-reason" hint="Say why. The reason is kept with the run.">
                <textarea id="agent-reason" className="n-textarea" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            )}
            <div className="n-row">
              {!row.pay && <Button busy={busy} disabled={!reason.trim()} onClick={() => then(() => decideAgentUnit(run.id, row.code, true, reason))}>Pay it for this reason</Button>}
              {(row.pay || row.needs) && <Button busy={busy} onClick={() => then(() => decideAgentUnit(run.id, row.code, false, null))}>Leave it off the check</Button>}
            </div>
          </section>
        )}
      </div>
    </Drawer>
  );
}

function WhoDrawer({ who, locations, act, busy, onClose }: any) {
  const [locationId, setLocation] = useState(String(who?.locationId ?? ''));
  const [vendorId, setVendor] = useState(String(who?.vendorId ?? ''));
  const [amount, setAmount] = useState(who?.amountCents != null ? (who.amountCents / 100).toFixed(2) : '');
  const save = async () => {
    const r = await act(() => setCommissionAgent({ locationId: Number(locationId), vendorId: Number(vendorId), amount }));
    if (r.ok) onClose();
  };
  return (
    <Drawer title="The agent paid by check" context="Kept for every commission run" onClose={onClose}
      footer={<Button variant="primary" busy={busy} disabled={!locationId || !vendorId.trim() || !amount.trim()} onClick={save}>Save</Button>}>
      <div className="n-stack">
        <Field label="Rent Manager location" htmlFor="agent-loc" hint="Where the vendor record is, and where the check is written.">
          <select id="agent-loc" className="n-select" value={locationId} onChange={(e) => setLocation(e.target.value)}>
            <option value="">Choose one</option>
            {(locations ?? []).map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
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
