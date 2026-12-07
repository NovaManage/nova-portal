'use client';

import { useState } from 'react';
import type { Agent, InboxRun, JobRun, LeasingSettings, Listing } from '@/lib/leasing-data';
import { fmtPhone } from '@/lib/leasing-core';
import { readInboxNow, saveAgent, saveLeasingSettings, tieListing } from '@/lib/leasing-actions';
import { useAct } from '@/components/leasing/useAct';
import SheetImport from '@/components/leasing/SheetImport';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, Chip, DataTable, Drawer, Field, Page, PageHead, SaveBar, fmtDateTime, plural, type Column,
} from '@/components/ui';

type Choice = { id: string; name: string };
type V = { mailbox: string; import_label: string; first_contact_minutes: number | ''; follow_up_days: number | ''; lost_reasons: string[]; parking_types: string[];
  calendar: string; showing_minutes: number; telebroad_link: string };

/*
 * Leasing setup, on the form template: the inbox the portal reads and how, the answer targets, the
 * reasons a lead is lost, each Zillow listing's property, the agents and what they cover, and the
 * inbox reads. Each card is changed only by someone with Edit on its part.
 */
export default function SetupView({ settings, listings, agents, properties, runs, jobs, can, google, archiving }: {
  settings: LeasingSettings; listings: Listing[]; agents: Agent[]; properties: Choice[]; runs: InboxRun[]; jobs: JobRun[];
  can: { general: boolean; listings: boolean; agents: boolean; read: boolean; leads: boolean }; google: boolean; archiving: boolean;
}) {
  const { run, busy } = useAct();
  const start: V = { mailbox: settings.mailbox ?? '', import_label: settings.import_label, first_contact_minutes: settings.first_contact_minutes,
    follow_up_days: settings.follow_up_days, lost_reasons: settings.lost_reasons, parking_types: settings.parking_types,
    calendar: settings.calendar ?? '', showing_minutes: settings.showing_minutes, telebroad_link: settings.telebroad_link ?? '' };
  const [initial, setInitial] = useState(start);
  const [v, setV] = useState(start);
  const [reason, setReason] = useState('');
  const [parking, setParking] = useState('');
  const [agent, setAgent] = useState<Partial<Agent> | null>(null);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = <K extends keyof V>(k: K, x: V[K]) => setV({ ...v, [k]: x });
  const save = () => run(() => saveLeasingSettings({ ...v, first_contact_minutes: Number(v.first_contact_minutes), follow_up_days: Number(v.follow_up_days) }))
    .then((r) => { if (r?.ok) setInitial(v); });
  const addParking = () => { const r = parking.trim(); if (r && !v.parking_types.includes(r)) set('parking_types', [...v.parking_types, r]); setParking(''); };
  const addReason = () => { const r = reason.trim(); if (r && !v.lost_reasons.includes(r)) set('lost_reasons', [...v.lost_reasons, r]); setReason(''); };
  const propName = new Map(properties.map((p) => [p.id, p.name]));
  const untied = listings.filter((l) => !l.property_id).length;
  const last = runs[0] ?? null;

  const listingCols: Column<Listing>[] = [
    { key: 'name', label: 'Zillow listing', render: (l) => <span className="n-strong">{l.name}</span> },
    { key: 'property_id', label: 'Property', sortValue: (l) => (l.property_id ? propName.get(l.property_id) ?? '' : ''), render: (l) => (
      <select className="n-select" aria-label={`Property for ${l.name}`} value={l.property_id ?? ''} disabled={!can.listings || busy}
        onChange={(e) => run(() => tieListing(l.id, e.target.value || null))}>
        <option value="">Not tied yet</option>
        {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>) },
    { key: 'leads', label: 'Leads', kind: 'num' },
    { key: 'last_seen_at', label: 'Last inquiry', kind: 'date', render: (l) => fmtDateTime(l.last_seen_at) },
  ];
  const agentCols: Column<Agent>[] = [
    { key: 'name', label: 'Agent', render: (a) => <><span className="n-strong">{a.name}</span>{!a.active && <> <Badge>Not taking leads</Badge></>}</> },
    { key: 'contact', label: 'Reach them', sortValue: (a) => a.email ?? '', render: (a) => [a.phone && fmtPhone(a.phone), a.email].filter(Boolean).join(' · ') || 'Not given' },
    { key: 'covers', label: 'Covers', sortValue: (a) => a.property_ids.length, render: (a) => (a.property_ids.length
      ? a.property_ids.map((id) => propName.get(id) ?? 'A property').join(', ') : 'No property yet') },
    { key: 'edit', label: '', noSort: true, render: (a) => (can.agents ? <Button size="sm" onClick={() => setAgent(a)}>Change</Button> : null) },
  ];
  const runCols: Column<InboxRun>[] = [
    { key: 'started_at', label: 'When', kind: 'date', render: (r) => fmtDateTime(r.started_at) },
    { key: 'trigger', label: 'How', render: (r) => (r.trigger === 'schedule' ? 'Every five minutes' : 'Read now') },
    { key: 'status', label: 'Result', render: (r) => <>
      <Badge tone={r.status === 'done' ? 'ok' : r.status === 'failed' ? 'stop' : 'info'}>{r.status === 'done' ? 'Worked' : r.status === 'failed' ? 'Failed' : 'Reading'}</Badge>
      {r.error && <div className="n-sub">{r.error}</div>}</> },
    { key: 'counts', label: 'What it found', sortValue: (r) => r.counts?.read ?? 0, render: (r) => (r.counts
      ? `${plural(r.counts.read ?? 0, 'email')} · ${plural(r.counts.leads ?? 0, 'new lead')} · ${plural(r.counts.messages ?? 0, 'message')}${r.counts.unreadable ? ` · ${r.counts.unreadable} unreadable` : ''}`
      : 'Nothing yet') },
  ];
  const jobCols: Column<JobRun>[] = [
    { key: 'started_at', label: 'When', kind: 'date', render: (r) => fmtDateTime(r.started_at) },
    { key: 'job', label: 'What', render: (r) => (r.job === 'phone' ? 'Calls from Telebroad' : 'Outcomes from Rent Manager') },
    { key: 'status', label: 'Result', render: (r) => <>
      <Badge tone={r.status === 'done' ? 'ok' : r.status === 'failed' ? 'stop' : 'info'}>{r.status === 'done' ? 'Worked' : r.status === 'failed' ? 'Failed' : 'Reading'}</Badge>
      {r.error && <div className="n-sub">{r.error}</div>}</> },
    { key: 'counts', label: 'What it found', sortValue: (r) => r.counts?.calls ?? r.counts?.prospects ?? 0, render: (r) => (!r.counts ? 'Nothing yet'
      : r.job === 'phone' ? [plural(r.counts.calls ?? 0, 'call'), `${r.counts.onLeads ?? 0} on leads`, `${r.counts.newNumbers ?? 0} on the leasing line from new numbers`].join(' · ')
        : [plural(r.counts.prospects ?? 0, 'prospect'), `${r.counts.matched ?? 0} matched to leads`,
          `${(r.counts.applied ?? 0) + (r.counts.approved ?? 0) + (r.counts.moved ?? 0)} moved forward`].join(' · ')) },
  ];

  return (
    <Page template="form">
      <PageHead title="Leasing setup"
        lede="Where Zillow’s emails are read from, how fast a lead should be answered, and who covers which property."
        actions={can.read ? <Button variant="primary" busy={busy} onClick={() => run(() => readInboxNow())}>Read the inbox now</Button> : null} />

      <div className="n-form-page n-form-cols">
        {!google && <div className="n-span"><Alert tone="warn" title="The inbox isn’t connected yet">
          The portal reads the leasing inbox through Google Workspace. Until an admin adds the service account’s key in Vercel
          (GOOGLE_SERVICE_ACCOUNT_JSON), Zillow’s leads don’t arrive here: add them by hand on Leads.
        </Alert></div>}

        <Card>
          <CardHead title="The leasing inbox" sub={last ? `Last read ${fmtDateTime(last.started_at)}.` : 'Not read yet.'} />
          <CardBody>
            <div className="n-stack loose">
              <Field label="Inbox address" htmlFor="s-mailbox" hint="Where Zillow sends inquiries. The portal looks only at emails from Zillow.">
                <input id="s-mailbox" className="n-input" type="email" value={v.mailbox} disabled={!can.general} onChange={(e) => set('mailbox', e.target.value)} />
              </Field>
              <Field label="Label for emails read" htmlFor="s-label"
                hint={archiving ? 'Each email read is taken out of the inbox and filed under this label. Nothing is deleted.'
                  : 'Archiving is off (LEASING_ARCHIVE_EMAILS), so emails stay in the inbox. Once on, each one read is filed under this label.'}>
                <input id="s-label" className="n-input" value={v.import_label} disabled={!can.general} onChange={(e) => set('import_label', e.target.value)} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHead title="Targets" sub="What Leasing today holds each lead to." />
          <CardBody>
            <div className="n-stack loose">
              <Field label="Answer a new lead within" htmlFor="s-target" hint="Past this, a new lead shows as late.">
                <span className="n-with-unit"><input id="s-target" className="n-input" type="number" inputMode="numeric" min={5} max={1440}
                  value={String(v.first_contact_minutes)} disabled={!can.general}
                  onChange={(e) => set('first_contact_minutes', e.target.value === '' ? '' : Number(e.target.value))} /><span>minutes</span></span>
              </Field>
              <Field label="Follow up a contacted lead after" htmlFor="s-follow" hint="With no showing booked and nothing done for this long, it comes back on Today.">
                <span className="n-with-unit"><input id="s-follow" className="n-input" type="number" inputMode="numeric" min={1} max={30}
                  value={String(v.follow_up_days)} disabled={!can.general}
                  onChange={(e) => set('follow_up_days', e.target.value === '' ? '' : Number(e.target.value))} /><span>days</span></span>
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHead title="Showings" sub="Booked on the leasing Google Calendar, with the agent invited so it is on their own calendar." />
          <CardBody>
            <div className="n-stack loose">
              <Field label="Leasing calendar" htmlFor="s-calendar" optional hint="The calendar the agents’ calendars are synced into. Left empty, the inbox address’s own calendar.">
                <input id="s-calendar" className="n-input" type="email" value={v.calendar} placeholder={v.mailbox || undefined} disabled={!can.general} onChange={(e) => set('calendar', e.target.value)} />
              </Field>
              <Field label="A showing usually takes" htmlFor="s-showing">
                <select id="s-showing" className="n-select" value={String(v.showing_minutes)} disabled={!can.general} onChange={(e) => set('showing_minutes', Number(e.target.value))}>
                  {[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : '1½ hours'}</option>)}
                </select>
              </Field>
              <Field label="Open a call in Telebroad" htmlFor="s-tb" optional
                hint="A call’s or text’s address in Telebroad, with {id} where the call’s id goes (or {phone} for the number). Each call and text on a lead’s timeline then links to it.">
                <input id="s-tb" className="n-input" type="url" value={v.telebroad_link} placeholder="https://…{id}" disabled={!can.general}
                  onChange={(e) => set('telebroad_link', e.target.value)} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card className="n-span">
          <CardHead title="Why a lead is lost" sub="Chosen from this list when a lead is marked lost, so the reasons can be counted." />
          <CardBody>
            <div className="n-stack">
              <div className="n-chips">
                {v.lost_reasons.map((r) => (
                  <Chip key={r} removeLabel={`Take “${r}” off the list`}
                    onRemove={can.general && v.lost_reasons.length > 1 ? () => set('lost_reasons', v.lost_reasons.filter((x) => x !== r)) : undefined}>{r}</Chip>
                ))}
              </div>
              {can.general && <div className="n-inline-form">
                <input className="n-input" aria-label="A new reason" placeholder="Another reason" value={reason} maxLength={80}
                  onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addReason(); } }} />
                <Button onClick={addReason} disabled={!reason.trim()}>Add the reason</Button>
              </div>}
            </div>
          </CardBody>
        </Card>

        <Card className="n-span">
          <CardHead title="Kinds of parking" sub="Chosen on a unit in Units when parking comes with it, so renters can be told what they get." />
          <CardBody>
            <div className="n-stack">
              <div className="n-chips">
                {v.parking_types.map((r) => (
                  <Chip key={r} removeLabel={`Take “${r}” off the list`}
                    onRemove={can.general ? () => set('parking_types', v.parking_types.filter((x) => x !== r)) : undefined}>{r}</Chip>
                ))}
                {!v.parking_types.length && <span className="n-sub">None yet: units can still say parking is included.</span>}
              </div>
              {can.general && <div className="n-inline-form">
                <input className="n-input" aria-label="A new kind of parking" placeholder="Another kind of parking" value={parking} maxLength={60}
                  onChange={(e) => setParking(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addParking(); } }} />
                <Button onClick={addParking} disabled={!parking.trim()}>Add the kind</Button>
              </div>}
            </div>
          </CardBody>
        </Card>

        <Card className="n-span">
          <CardHead title={plural(listings.length, 'Zillow listing')}
            sub={untied ? `${untied} not tied to a property yet: their leads have no property until it is.` : 'Each listing is tied to its property. A new one appears here with its first inquiry.'} />
          <DataTable columns={listingCols} rows={listings} rowKey={(l) => l.id} defaultSort={{ key: 'last_seen_at', dir: 'desc' }}
            stickyKey="leasing.setup.listings" attention={(l) => !l.property_id} pageSize={50}
            empty="No listing yet. Each Zillow listing appears here with its first inquiry." />
        </Card>

        <Card className="n-span">
          <CardHead title={plural(agents.length, 'agent')} sub="A new Zillow lead goes to the first agent taking leads who covers its property."
            actions={can.agents ? <Button size="sm" onClick={() => setAgent({ name: '', email: '', phone: '', active: true, property_ids: [] })}>Add an agent</Button> : null} />
          <DataTable columns={agentCols} rows={agents} rowKey={(a) => a.id} stickyKey="leasing.setup.agents"
            empty="No agent yet. Add the leasing agents so leads can be given to them." />
        </Card>

        <Card className="n-span">
          <CardHead title="Inbox reads" sub="Every five minutes, and each time someone reads it now." />
          <DataTable columns={runCols} rows={runs} rowKey={(r) => r.id} defaultSort={{ key: 'started_at', dir: 'desc' }} stickyKey="leasing.setup.runs"
            empty={settings.mailbox ? 'Not read yet.' : 'Not read yet: add the inbox address above first.'} />
        </Card>

        {can.general && can.leads && <SheetImport properties={properties} />}

        <Card className="n-span">
          <CardHead title="Phone and Rent Manager reads" sub="Calls are read from Telebroad every five minutes; Rent Manager’s prospects every two hours from 6 AM to 8 PM." />
          <DataTable columns={jobCols} rows={jobs} rowKey={(r) => r.id} defaultSort={{ key: 'started_at', dir: 'desc' }} stickyKey="leasing.setup.jobs"
            empty="Not read yet." />
        </Card>

        {!can.general && <div className="n-span"><Alert tone="info">You can see this setup but not change it. Ask an admin.</Alert></div>}
      </div>
      {can.general && dirty && <SaveBar onSave={save} onUndo={() => setV(initial)} busy={busy} />}
      {agent && <AgentDrawer agent={agent} properties={properties} onClose={() => setAgent(null)} />}
    </Page>
  );
}

function AgentDrawer({ agent, properties, onClose }: { agent: Partial<Agent>; properties: Choice[]; onClose: () => void }) {
  const { run, busy } = useAct();
  const [a, setA] = useState({ name: agent.name ?? '', email: agent.email ?? '', phone: agent.phone ? fmtPhone(agent.phone) : '', active: agent.active !== false, property_ids: agent.property_ids ?? [] });
  const [error, setError] = useState<string | null>(null);
  const toggle = (id: string) => setA({ ...a, property_ids: a.property_ids.includes(id) ? a.property_ids.filter((x) => x !== id) : [...a.property_ids, id] });
  const save = async () => {
    setError(null);
    const r = await run(() => saveAgent({ id: agent.id ?? null, ...a }), { quiet: true });
    if (r?.ok) onClose(); else if (r && r.ok === false) setError(r.error);
  };
  return (
    <Drawer title={agent.id ? agent.name : 'Add an agent'} context="Leasing setup" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>{agent.id ? 'Save the agent' : 'Add the agent'}</Button></>}>
      <div className="n-stack loose">
        {error && <Alert tone="stop" title={error} />}
        <Field label="Name" htmlFor="a-name"><input id="a-name" className="n-input" value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} /></Field>
        <div className="n-form-grid">
          <Field label="Phone" htmlFor="a-phone" optional><input id="a-phone" className="n-input" type="tel" value={a.phone} onChange={(e) => setA({ ...a, phone: e.target.value })} /></Field>
          <Field label="Email" htmlFor="a-email" optional><input id="a-email" className="n-input" type="email" value={a.email} onChange={(e) => setA({ ...a, email: e.target.value })} /></Field>
        </div>
        <label className="n-check"><input type="checkbox" checked={a.active} onChange={(e) => setA({ ...a, active: e.target.checked })} /> Taking new leads</label>
        <fieldset className="n-fieldset">
          <legend>Properties they cover</legend>
          <div className="n-checks">
            {properties.map((p) => (
              <label key={p.id} className="n-check"><input type="checkbox" checked={a.property_ids.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name}</label>
            ))}
          </div>
        </fieldset>
      </div>
    </Drawer>
  );
}
