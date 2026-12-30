'use client';

import Brokers, { type PersonChoice } from './Brokers';
import type { BrokerView } from '@/lib/leasing-data';
import { useState } from 'react';
import type { Agent, InboxRun, JobRun, LeasingSettings, Listing } from '@/lib/leasing-data';
import { fmtPhone } from '@/lib/leasing-core';
import { WEEKDAYS, hoursSummary, type Hours, type Range, type Weekday } from '@/lib/leasing-contacts-core';
import { readEverythingNow, removeAgent, saveAgent, saveLeasingSettings, setAgentActive, tieListing } from '@/lib/leasing-actions';
import { useRun } from '@/lib/useRun';
import SheetImport from '@/components/leasing/SheetImport';
import AutoReplySetup from '@/components/leasing/AutoReplySetup';
import ResearchCard, { type ResearchRun } from '@/components/leasing/ResearchCard';
import {
  Alert, Badge, Button, Card, CardHead, Chip, Confirm, DataTable, DL, Drawer, Empty, Field, PageSection, SettingRow, Switch,
  SetupPage, SetupCard, orNotSet, PropertyPicker, PropertySelect, type PropertyChoice, fmtDateTime, plural, type Column, type SectionGroup,
} from '@/components/ui';
import { plainError } from '@/lib/plain-error';

type Choice = PropertyChoice;

const JOB_LABEL: Record<JobRun['job'], string> = { phone: 'Calls from Telebroad', email: 'Emails and voicemails', texts: 'Texts from Telebroad', outcomes: 'Outcomes from Rent Manager', calendar: 'Showings on the leasing and agents’ calendars' };
/** What a read found, in words. */
function jobFound(r: JobRun): string {
  const c = r.counts;
  if (!c) return 'Nothing yet';
  const h = (x: any, what: string) => (x?.leads ? `; earlier ${what} of ${plural(x.leads, 'lead')} looked up` : '');
  if (r.job === 'phone') return `${plural(c.calls ?? 0, 'call')}, ${c.onLeads ?? 0} on leads, ${c.newNumbers ?? 0} from new numbers on the leasing line${h(c.history, 'calls')}`;
  if (r.job === 'email') return `${plural(c.emails ?? 0, 'email')} and ${plural(c.voicemails ?? 0, 'voicemail')} on leads${h(c.history, 'emails')}`;
  if (r.job === 'texts') return `${plural(c.texts ?? 0, 'text')} from ${plural(c.conversations ?? 0, 'conversation')}${c.leads ? `; earlier texts of ${plural(c.leads, 'lead')} looked up` : ''}`;
  if (r.job === 'calendar') return `${plural(c.events ?? 0, 'event')} read${c.agentCalendars ? `, with ${plural(c.agentCalendars, 'agent’s own calendar', 'agents’ own calendars')}` : ''}${c.unreadCalendars ? ` (${c.unreadCalendars} couldn’t be read)` : ''}: ${plural(c.showings ?? 0, 'showing')} brought in (${c.units ?? 0} with their unit), ${plural(c.leads ?? 0, 'new lead')}, ${plural(c.agents ?? 0, 'new agent')}${c.moved ? `, ${c.moved} moved` : ''}${c.cancelled ? `, ${c.cancelled} cancelled` : ''}`;
  return `${plural(c.prospects ?? 0, 'prospect')}, ${c.matched ?? 0} matched to leads, ${(c.applied ?? 0) + (c.approved ?? 0) + (c.moved ?? 0)} moved forward`;
}
type V = { mailbox: string; import_label: string; first_contact_minutes: number | ''; follow_up_days: number | ''; lost_reasons: string[]; parking_types: string[];
  calendar: string; showing_minutes: number; telebroad_link: string; telebroad_text_link: string; voicemail_mailbox: string;
  text_line: string; hidden_property_ids: string[]; not_renter_senders: string[]; rm_prospect_url: string };

/*
 * Leasing setup, on the form template: the inbox the portal reads and how, the answer targets, the
 * reasons a lead is lost, each Zillow listing's property, the agents and what they cover, and the
 * inbox reads. Each card is changed only by someone with Edit on its part.
 */
export default function SetupView({ settings, listings, agents, properties, runs, jobs, can, google, archiving, webhook, ai, research = null, brokers = [], people = [] }: {
  research?: ResearchRun | null;
  /** Outside brokers, and the people signed up to the portal who can be tied to one (owner, Dec 29 2026). */
  brokers?: BrokerView[]; people?: PersonChoice[];
  settings: LeasingSettings; listings: Listing[]; agents: Agent[]; properties: Choice[]; runs: InboxRun[]; jobs: JobRun[];
  can: { general: boolean; listings: boolean; agents: boolean; read: boolean; leads: boolean; brokers?: boolean }; google: boolean; archiving: boolean; webhook: boolean; ai: boolean;
}) {
  const { run, busy } = useRun();
  const start: V = { mailbox: settings.mailbox ?? '', import_label: settings.import_label, first_contact_minutes: settings.first_contact_minutes,
    follow_up_days: settings.follow_up_days, lost_reasons: settings.lost_reasons, parking_types: settings.parking_types,
    calendar: settings.calendar ?? '', showing_minutes: settings.showing_minutes, telebroad_link: settings.telebroad_link ?? '', telebroad_text_link: settings.telebroad_text_link ?? '',
    voicemail_mailbox: settings.voicemail_mailbox ?? '', text_line: settings.text_line ? fmtPhone(settings.text_line) : '', hidden_property_ids: settings.hidden_property_ids, not_renter_senders: settings.not_renter_senders,
    rm_prospect_url: settings.rm_prospect_url ?? '' };
  const [initial, setInitial] = useState(start);
  const [v, setV] = useState(start);
  const [reason, setReason] = useState('');
  const [parking, setParking] = useState('');
  const [sender, setSender] = useState('');
  const [agent, setAgent] = useState<Partial<Agent> | null>(null);
  /* Every field reads as words until its card's Edit (Add, Change) is pressed, one card at a time, with
     Cancel and Save on the card (owner, Dec 7 2026: "make all editable fields need an edit button, it looks
     better and prevents mistakes"): the shared Setup card (components/ui/Setup.tsx, docs/setup-pages-plan.md).
     The settings row is saved whole; only the open card's fields can have changed. */
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = <K extends keyof V>(k: K, x: V[K]) => setV({ ...v, [k]: x });
  const save = async () => {
    const r = await saveLeasingSettings({ ...v, first_contact_minutes: Number(v.first_contact_minutes), follow_up_days: Number(v.follow_up_days) });
    if (r.ok) setInitial(v);
    return r;
  };
  const cancel = () => { setV(initial); setReason(''); setParking(''); setSender(''); };
  /** What every settings card shares: Leasing › General decides who changes them, and the one save. */
  const card = { canEdit: can.general, dirty, onSave: save, onCancel: cancel };
  const shown = (x: string | number | null | undefined, none = 'Not set') => orNotSet(x === '' || x == null ? null : String(x), none);
  const addParking = () => { const r = parking.trim(); if (r && !v.parking_types.includes(r)) set('parking_types', [...v.parking_types, r]); setParking(''); };
  const addSender = () => { const r = sender.trim().toLowerCase().replace(/^@/, ''); if (r && !v.not_renter_senders.includes(r)) set('not_renter_senders', [...v.not_renter_senders, r]); setSender(''); };
  const addReason = () => { const r = reason.trim(); if (r && !v.lost_reasons.includes(r)) set('lost_reasons', [...v.lost_reasons, r]); setReason(''); };
  const propName = new Map(properties.map((p) => [p.id, p.name]));
  const untied = listings.filter((l) => !l.property_id).length;
  /* Each listing's property, chosen while the card is open and saved together with its Save (a listing
     used to be tied the moment its select changed; nothing on a Setup page saves without Save). */
  const [tying, setTying] = useState(false);
  const [ties, setTies] = useState<Record<string, string | null>>({});
  const tieChanges = listings.filter((l) => l.id in ties && (ties[l.id] ?? null) !== (l.property_id ?? null));
  const saveTies = async () => {
    for (const l of tieChanges) {
      const r = await tieListing(l.id, ties[l.id] ?? null);
      if (!r.ok) return r;
    }
    setTying(false); setTies({});
    return { ok: true as const, message: tieChanges.length === 1 ? 'Tied.' : `${tieChanges.length} listings tied.` };
  };
  const last = runs[0] ?? null;

  const listingCols: Column<Listing>[] = [
    { key: 'name', label: 'Zillow listing', render: (l) => <span className="n-strong">{l.name}</span> },
    { key: 'property_id', label: 'Property', sortValue: (l) => (l.property_id ? propName.get(l.property_id) ?? '' : ''), render: (l) => (!tying
      ? (l.property_id ? propName.get(l.property_id) ?? 'A property' : <Badge tone="warn">Not tied yet</Badge>) :
      <PropertySelect label={`Property for ${l.name}`} choices={properties} value={(l.id in ties ? ties[l.id] : l.property_id) ?? null}
        none="Not tied yet" onChange={(v) => setTies({ ...ties, [l.id]: v })} />) },
    { key: 'leads', label: 'Leads', kind: 'num' },
    { key: 'last_seen_at', label: 'Last inquiry', kind: 'date', render: (l) => fmtDateTime(l.last_seen_at) },
  ];
  const agentCols: Column<Agent>[] = [
    { key: 'name', label: 'Agent', render: (a) => <span className="n-strong">{a.name}</span> },
    { key: 'active', label: 'Status', sortValue: (a) => (a.active ? 0 : 1), render: (a) => (a.active ? <Badge tone="ok">Taking leads</Badge> : <Badge>Paused</Badge>) },
    { key: 'contact', label: 'Reach them', sortValue: (a) => a.email ?? '', render: (a) => [a.phone && fmtPhone(a.phone), a.email].filter(Boolean).join(' · ') || 'Not given' },
    { key: 'hours', label: 'Hours', noSort: true, render: (a) => (Object.keys(a.hours).length ? hoursSummary(a.hours) : <span className="n-sub">Not set: no free times shown</span>) },
    { key: 'covers', label: 'Covers', sortValue: (a) => a.property_ids.length, render: (a) => (a.property_ids.length
      ? a.property_ids.map((id) => propName.get(id) ?? 'A property').join(', ') : 'No property yet') },
    { key: 'edit', label: '', noSort: true, render: (a) => (can.agents ? <Button size="sm" variant="ghost" onClick={() => setAgent(a)}>Edit</Button> : null) },
  ];
  const runCols: Column<InboxRun>[] = [
    { key: 'started_at', label: 'When', kind: 'date', render: (r) => fmtDateTime(r.started_at) },
    { key: 'trigger', label: 'How', render: (r) => (r.trigger === 'schedule' ? 'Every five minutes' : 'Read now') },
    { key: 'status', label: 'Result', render: (r) => <>
      <Badge tone={r.status === 'done' ? 'ok' : r.status === 'failed' ? 'stop' : 'info'}>{r.status === 'done' ? 'Worked' : r.status === 'failed' ? 'Failed' : 'Reading'}</Badge>
      {r.error && <div className="n-sub">{plainError(r.error)}</div>}</> },
    { key: 'counts', label: 'What it found', sortValue: (r) => r.counts?.read ?? 0, render: (r) => (r.counts
      ? `${plural(r.counts.read ?? 0, 'email')} · ${plural(r.counts.leads ?? 0, 'new lead')} · ${plural(r.counts.messages ?? 0, 'message')}${r.counts.unreadable ? ` · ${r.counts.unreadable} unreadable` : ''}${r.counts.other ? ` · ${r.counts.other} not from Zillow to look at` : ''}`
      : 'Nothing yet') },
  ];
  const jobCols: Column<JobRun>[] = [
    { key: 'started_at', label: 'When', kind: 'date', render: (r) => fmtDateTime(r.started_at) },
    { key: 'job', label: 'What', render: (r) => JOB_LABEL[r.job] },
    { key: 'status', label: 'Result', render: (r) => <>
      <Badge tone={r.status === 'done' ? 'ok' : r.status === 'failed' ? 'stop' : 'info'}>{r.status === 'done' ? 'Worked' : r.status === 'failed' ? 'Failed' : 'Reading'}</Badge>
      {r.error && <div className="n-sub">{plainError(r.error)}</div>}</> },
    { key: 'counts', label: 'What it found', noSort: true, render: (r) => jobFound(r) },
  ];

  const jobsOf = (k: JobRun['job'][]) => jobs.filter((j) => k.includes(j.job));
  const lastJob = (k: JobRun['job']) => jobs.find((j) => j.job === k) ?? null;
  const groups: SectionGroup[] = [
    { title: 'Leads coming in', items: [
      { id: 'inbox', label: 'The leasing inbox' },
      { id: 'listings', label: 'Zillow listings', count: untied ? `${untied} to tie` : listings.length },
      { id: 'phone', label: 'Phone, texts and voicemail' },
      { id: 'rent-manager', label: 'Rent Manager' },
      { id: 'senders', label: 'Not renters', count: v.not_renter_senders.length },
    ] },
    { title: 'Working the leads', items: [
      { id: 'targets', label: 'Targets' },
      { id: 'autoreply', label: 'Automatic replies' },
      { id: 'signature', label: 'Signature' },
      { id: 'agents', label: 'Agents and their hours', count: agents.filter((a) => a.active).length },
      { id: 'showings', label: 'Showings' },
      { id: 'lost', label: 'Why a lead is lost', count: v.lost_reasons.length },
    ] },
    { title: 'Units', items: [{ id: 'parking', label: 'Kinds of parking', count: v.parking_types.length },
      { id: 'brokers', label: 'Outside brokers', count: brokers.filter((b) => b.active).length }] },
    { title: 'Reads and history', items: [
      { id: 'reads', label: 'What the portal read' },
      { id: 'research', label: 'Learn from the inbox' },
      ...(can.general && can.leads ? [{ id: 'sheet', label: 'The old inquiries sheet' }] : []),
    ] },
  ];

  /* What Telebroad has been read for: the same on the card closed and open. */
  const phoneReads = <DL items={[
    { label: 'Calls', value: lastJob('phone') ? `Last read ${fmtDateTime(lastJob('phone')!.started_at)}` : 'Not read yet' },
    { label: 'Texts', value: webhook ? 'Telebroad sends each text to the portal as it happens.' : 'Waiting for Telebroad’s webhook to be set up (an admin sets TELEBROAD_WEBHOOK_SECRET in Vercel and the address in Telebroad).' },
    { label: 'Texts read', value: lastJob('texts') ? (lastJob('texts')!.status === 'failed' ? `Couldn’t be read: ${plainError(lastJob('texts')!.error ?? 'Telebroad refused')}` : `Read ${fmtDateTime(lastJob('texts')!.started_at)}`) : 'Not read yet' },
    { label: 'Texting a lead from the portal', value: sendWords(jobs.find((j) => j.job === 'texts' && j.counts?.send)?.counts.send ?? null) },
  ]} />;
  const listingTable = <DataTable columns={listingCols} rows={listings} rowKey={(l) => l.id} defaultSort={{ key: 'last_seen_at', dir: 'desc' }}
    stickyKey="leasing.setup.listings" attention={(l) => !l.property_id} pageSize={10}
    empty={<Empty title="No listing yet">Each Zillow listing appears here with its first inquiry.</Empty>} />;
  /** A list of words on a card: chips, each removable only while the card is open. */
  const chips = (list: string[], label: (r: string) => string, remove?: (r: string) => void) => list.map((r) => (
    <Chip key={r} removeLabel={label(r)} onRemove={remove ? () => remove(r) : undefined}>{r}</Chip>
  ));

  return (
    <SetupPage module="Leasing" href="/leasing" groups={groups} canEditAny={can.general || can.listings || can.agents || !!can.brokers}
      lede="Where leads come in from, who works them and when, and what the portal reads."
      actions={can.read ? <Button variant="primary" busy={busy} title="Zillow’s inbox, the calendar’s showings, calls, emails, texts and Rent Manager, with the leads’ earlier calls and emails. Takes up to five minutes."
        onClick={() => run(() => readEverythingNow())}>Read everything now</Button> : null}>
        <PageSection id="inbox" title="The leasing inbox" sub={last ? `Read every five minutes: Zillow’s emails become leads; the website form’s renters become leads too, and any other email that may be a renter is listed on Leasing today. Last read ${fmtDateTime(last.started_at)}.` : 'Not read yet.'}>
          {!google && <Alert tone="warn" title="The inbox isn’t connected yet">
            The portal reads the leasing inbox through Google Workspace. Until an admin adds the service account’s key in Vercel
            (GOOGLE_SERVICE_ACCOUNT_JSON), Zillow’s leads don’t arrive here: add them by hand on Leads.
          </Alert>}
          <SetupCard id="inbox" title="The address and its label" sub="Where Zillow’s inquiries arrive, and where a read one is filed." {...card}
            view={<DL items={[
              { label: 'Inbox address', value: shown(v.mailbox) },
              { label: 'Label for Zillow emails read', value: shown(v.import_label) },
              { label: 'Archiving', value: archiving ? 'On: each Zillow email read is filed under the label.' : 'Off (LEASING_ARCHIVE_EMAILS): emails stay in the inbox.' },
            ]} />}>
            <div className="n-form-grid">
              <Field label="Inbox address" htmlFor="s-mailbox" hint="Where Zillow sends inquiries. Every email with a lead in it, both ways, goes on the lead’s timeline.">
                <input id="s-mailbox" className="n-input" type="email" value={v.mailbox} onChange={(e) => set('mailbox', e.target.value)} />
              </Field>
              <Field label="Label for Zillow emails read" htmlFor="s-label"
                hint={archiving ? 'Each Zillow email read is taken out of the inbox and filed under this label. Nothing is deleted.'
                  : 'Archiving is off (LEASING_ARCHIVE_EMAILS), so emails stay in the inbox. Once on, each Zillow email read is filed under this label.'}>
                <input id="s-label" className="n-input" value={v.import_label} onChange={(e) => set('import_label', e.target.value)} />
              </Field>
            </div>
          </SetupCard>
        </PageSection>

        <PageSection id="listings" title="Zillow listings"
          sub={untied ? `${untied} not tied to a property yet: their leads have no property until it is.` : 'Each listing is tied to its property. A new one appears here with its first inquiry.'}>
          {/* Owner, Dec 8 2026: a listing's button says "Assign a property". */}
          <SetupCard id="listings" title="Each listing’s property" sub="A lead from a listing belongs to the listing’s property." clip
            canEdit={can.listings} word="Assign a property" nothingYet={!listings.length} dirty={tieChanges.length > 0}
            onOpen={() => { setTies({}); setTying(true); }} onCancel={() => { setTies({}); setTying(false); }} onSave={saveTies}
            view={listingTable}>
            {listingTable}
          </SetupCard>
        </PageSection>

        <PageSection id="phone" title="Phone, texts and voicemail"
          sub="Calls and texts are read from Telebroad every five minutes, and texts also arrive as they are sent; voicemails come from Telebroad’s emails.">
          <SetupCard id="phone" title="Telebroad" sub="The text line, where voicemails arrive, and the links into Telebroad." {...card}
            word={initial.voicemail_mailbox || initial.telebroad_link || initial.telebroad_text_link || initial.text_line ? 'Edit' : 'Add'}
            view={<div className="n-stack loose">{phoneReads}<DL items={[
              { label: 'Voicemail emails arrive at', value: shown(v.voicemail_mailbox, v.mailbox ? `The leasing inbox (${v.mailbox})` : 'The leasing inbox') },
              { label: 'Open a call in Telebroad', value: v.telebroad_link ? v.telebroad_link : shown('', 'Not set: calls show their Telebroad id') },
              { label: 'Open a text conversation in Telebroad', value: v.telebroad_text_link ? v.telebroad_text_link : shown('', 'Not set: texts show their Telebroad id') },
              { label: 'Texts from the portal go from', value: shown(v.text_line, 'Not set: a lead who never texted can’t be texted from the portal') },
            ]} /></div>}>
            <div className="n-stack loose">
              {phoneReads}
              <div className="n-form-grid">
                <Field label="Texts from the portal go from" htmlFor="s-line" optional
                  hint="The Telebroad text line a lead is texted from on their page, when they never texted on one. Otherwise their own line.">
                  <input id="s-line" className="n-input" type="tel" value={v.text_line} onChange={(e) => set('text_line', e.target.value)} />
                </Field>
                <Field label="Voicemail emails arrive at" htmlFor="s-vm" optional
                  hint="Telebroad emails each voicemail, with its transcript, to the mailbox’s owner. Left empty, the leasing inbox.">
                  <input id="s-vm" className="n-input" type="email" value={v.voicemail_mailbox} placeholder={v.mailbox || undefined}
                    onChange={(e) => set('voicemail_mailbox', e.target.value)} />
                </Field>
                <Field label="Open a call in Telebroad" htmlFor="s-tb" optional
                  hint="A call’s address in Telebroad, with {id} where the call’s id goes (or {phone} for the number). Each call on a lead’s timeline links to it.">
                  <input id="s-tb" className="n-input" type="url" value={v.telebroad_link} placeholder="https://…{id}"
                    onChange={(e) => set('telebroad_link', e.target.value)} />
                </Field>
                <Field label="Open a text conversation in Telebroad" htmlFor="s-tbx" optional
                  hint="A text conversation’s address in Telebroad, with {phone} where the renter’s number goes and {line} for ours. Each text on a lead’s timeline links to it.">
                  <input id="s-tbx" className="n-input" type="url" value={v.telebroad_text_link} placeholder="https://…{phone}"
                    onChange={(e) => set('telebroad_text_link', e.target.value)} />
                </Field>
              </div>
            </div>
          </SetupCard>
        </PageSection>

        <PageSection id="rent-manager" title="Rent Manager" sub="Where a lead’s prospect opens in Rent Manager, from the “In Rent Manager” card on the lead’s page.">
          <SetupCard id="rm-link" title="Open a prospect in Rent Manager" sub="With the Nova location helper in Chrome, Rent Manager switches to the prospect’s location first." {...card}
            word={initial.rm_prospect_url ? 'Edit' : 'Add'}
            view={<DL items={[{ label: 'A prospect’s address', value: v.rm_prospect_url ? v.rm_prospect_url : shown('', 'Not set: the card shows no link') }]} />}>
            <div className="n-form-grid">
              <Field label="A prospect’s address" htmlFor="s-rmp" optional
                hint="Open a prospect in Rent Manager and copy the address, with {prospectId} where its number is (or {displayId} for the number Rent Manager shows).">
                <input id="s-rmp" className="n-input" type="url" value={v.rm_prospect_url} placeholder="https://…/prospects/{prospectId}/details"
                  onChange={(e) => set('rm_prospect_url', e.target.value)} />
              </Field>
            </div>
          </SetupCard>
        </PageSection>

        <PageSection id="senders" title="Not renters" sub="Emails from these domains and addresses are never listed on Leasing today: the outside leasing agents, agencies, vendors. Tenants in Rent Manager are left off by themselves.">
          <SetupCard id="senders" title="The senders" sub="Never listed as a possible renter." {...card} word={initial.not_renter_senders.length ? 'Edit' : 'Add'}
            view={v.not_renter_senders.length ? <div className="n-chips">{chips(v.not_renter_senders, (r) => `Take ${r} off the list`)}</div>
              : <p className="n-sub n-m0">None yet. Add one here, or press “Never list” on an email on Leasing today.</p>}>
            <div className="n-stack">
              {v.not_renter_senders.length > 0 && <div className="n-chips">
                {chips(v.not_renter_senders, (r) => `Take ${r} off the list`, (r) => set('not_renter_senders', v.not_renter_senders.filter((x) => x !== r)))}
              </div>}
              <div className="n-inline-form">
                <input className="n-input" aria-label="A domain or an email address" placeholder="example.com or someone@example.com" value={sender} maxLength={120}
                  onChange={(e) => setSender(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSender(); } }} />
                <Button onClick={addSender} disabled={!sender.trim()}>Add the sender</Button>
              </div>
            </div>
          </SetupCard>
        </PageSection>

        <PageSection id="targets" title="Targets" sub="What Leasing today holds each lead to.">
          <SetupCard id="targets" title="How fast" sub="When a lead shows as late, and when it comes back." {...card}
            view={<DL items={[
              { label: 'Answer a new lead within', value: `${v.first_contact_minutes} minutes` },
              { label: 'Follow up a contacted lead after', value: plural(Number(v.follow_up_days), 'day') },
            ]} />}>
            <div className="n-form-grid">
              <Field label="Answer a new lead within" htmlFor="s-target" hint="Past this, a new lead shows as late.">
                <span className="n-with-unit"><input id="s-target" className="n-input" type="number" inputMode="numeric" min={5} max={1440}
                  value={String(v.first_contact_minutes)}
                  onChange={(e) => set('first_contact_minutes', e.target.value === '' ? '' : Number(e.target.value))} /><span>minutes</span></span>
              </Field>
              <Field label="Follow up a contacted lead after" htmlFor="s-follow" hint="With no showing booked and nothing done for this long, it comes back on Today.">
                <span className="n-with-unit"><input id="s-follow" className="n-input" type="number" inputMode="numeric" min={1} max={30}
                  value={String(v.follow_up_days)}
                  onChange={(e) => set('follow_up_days', e.target.value === '' ? '' : Number(e.target.value))} /><span>days</span></span>
              </Field>
            </div>
          </SetupCard>
        </PageSection>

        <AutoReplySetup settings={settings} canEdit={can.general} google={google} ai={ai} sampleAgent={agents.find((a) => a.active) ?? null} />

        <PageSection id="agents" title="Agents and their hours"
          sub="A new Zillow lead goes to the first agent taking leads who covers its property. Their hours are the free showing times on the calendar and when booking.">
          <SetupCard id="agents" title="The team" sub="Edit an agent to set their hours and properties, pause them or remove them." clip canEdit={can.agents}
            actions={<Button size="sm" onClick={() => setAgent({ name: '', email: '', phone: '', active: true, property_ids: [], hours: {} })}>Add an agent</Button>}>
            <DataTable columns={agentCols} rows={agents} rowKey={(a) => a.id} stickyKey="leasing.setup.agents"
              empty={<Empty title="No agent yet">Add the leasing agents so leads can be given to them.</Empty>} />
          </SetupCard>
        </PageSection>

        <PageSection id="showings" title="Showings" sub="Booked on the leasing Google Calendar, with the agent invited so it is on their own calendar.">
          <SetupCard id="showings" title="The calendar and a showing’s length" sub="Where showings are booked, and how long one is held for." {...card}
            view={<DL items={[
              { label: 'Leasing calendar', value: shown(v.calendar, v.mailbox ? `The inbox’s own calendar (${v.mailbox})` : 'The inbox’s own calendar') },
              { label: 'A showing usually takes', value: v.showing_minutes < 60 ? `${v.showing_minutes} minutes` : v.showing_minutes === 60 ? '1 hour' : '1½ hours' },
            ]} />}>
            <div className="n-form-grid">
              <Field label="Leasing calendar" htmlFor="s-calendar" optional hint="The calendar the agents’ calendars are synced into. Left empty, the inbox address’s own calendar.">
                <input id="s-calendar" className="n-input" type="email" value={v.calendar} placeholder={v.mailbox || undefined} onChange={(e) => set('calendar', e.target.value)} />
              </Field>
              <Field label="A showing usually takes" htmlFor="s-showing">
                <select id="s-showing" className="n-select" value={String(v.showing_minutes)} onChange={(e) => set('showing_minutes', Number(e.target.value))}>
                  {[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : '1½ hours'}</option>)}
                </select>
              </Field>
            </div>
          </SetupCard>
          <SetupCard id="hidden" title="Properties not shown" sub="Never offered for a showing: the office, or a property not rented through leasing." {...card}
            word={initial.hidden_property_ids.length ? 'Edit' : 'Add'}
            view={v.hidden_property_ids.length
              ? <p className="n-m0">{v.hidden_property_ids.map((id) => propName.get(id) ?? 'A property no longer in the portal').join(', ')}</p>
              : <p className="n-sub n-m0">None: every property can be shown.</p>}>
            <Field label="Leave these out of showings" htmlFor="s-hidden" hint="A property takes its buildings; leave the property unticked to leave out only some of them.">
              <PropertyPicker id="s-hidden" label="Leave these out of showings" choices={properties} value={v.hidden_property_ids}
                onChange={(x) => set('hidden_property_ids', x)} />
            </Field>
          </SetupCard>
        </PageSection>

        <PageSection id="lost" title="Why a lead is lost" sub="Chosen from this list when a lead is marked lost, so the reasons can be counted.">
          <SetupCard id="lost" title="The reasons" sub="At least one is kept." {...card}
            view={<div className="n-chips">{chips(v.lost_reasons, (r) => `Take “${r}” off the list`)}</div>}>
            <div className="n-stack">
              <div className="n-chips">
                {chips(v.lost_reasons, (r) => `Take “${r}” off the list`, v.lost_reasons.length > 1 ? (r) => set('lost_reasons', v.lost_reasons.filter((x) => x !== r)) : undefined)}
              </div>
              <div className="n-inline-form">
                <input className="n-input" aria-label="A new reason" placeholder="Another reason" value={reason} maxLength={80}
                  onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addReason(); } }} />
                <Button onClick={addReason} disabled={!reason.trim()}>Add the reason</Button>
              </div>
            </div>
          </SetupCard>
        </PageSection>

        <PageSection id="parking" title="Kinds of parking" sub="Chosen on a unit in Units when parking comes with it, so renters can be told what they get.">
          <SetupCard id="parking" title="The kinds" sub="Offered on a unit when parking comes with it." {...card} word={initial.parking_types.length ? 'Edit' : 'Add'}
            view={v.parking_types.length ? <div className="n-chips">{chips(v.parking_types, (r) => `Take “${r}” off the list`)}</div>
              : <p className="n-sub n-m0">None yet: units can still say parking is included.</p>}>
            <div className="n-stack">
              {v.parking_types.length > 0 && <div className="n-chips">
                {chips(v.parking_types, (r) => `Take “${r}” off the list`, (r) => set('parking_types', v.parking_types.filter((x) => x !== r)))}
              </div>}
              <div className="n-inline-form">
                <input className="n-input" aria-label="A new kind of parking" placeholder="Another kind of parking" value={parking} maxLength={60}
                  onChange={(e) => setParking(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addParking(); } }} />
                <Button onClick={addParking} disabled={!parking.trim()}>Add the kind</Button>
              </div>
            </div>
          </SetupCard>
        </PageSection>

        <Brokers brokers={brokers} people={people} canEdit={can.brokers} />

        <PageSection id="reads" title="What the portal read"
          sub="Every five minutes: Zillow’s emails, the leasing and agents’ mailboxes, the leasing calendar’s showings, and Telebroad’s calls and texts. Rent Manager’s prospects every two hours from 6 AM to 8 PM.">
          <Card clip>
            <CardHead title="Zillow emails" level={3} />
            <DataTable columns={runCols} rows={runs} rowKey={(r) => r.id} defaultSort={{ key: 'started_at', dir: 'desc' }} stickyKey="leasing.setup.runs" pageSize={8}
              empty={settings.mailbox ? 'Not read yet.' : 'Not read yet: add the inbox address above first.'} />
          </Card>
          <Card clip>
            <CardHead title="Emails, calls, texts and Rent Manager" level={3} />
            <DataTable columns={jobCols} rows={jobsOf(['phone', 'email', 'texts', 'outcomes', 'calendar'])} rowKey={(r) => r.id} defaultSort={{ key: 'started_at', dir: 'desc' }}
              stickyKey="leasing.setup.jobs" pageSize={8} empty={<Empty title="Not read yet">Each read of the inbox, calls, texts, calendar and Rent Manager is listed here.</Empty>} />
          </Card>
        </PageSection>

        <ResearchCard run={research} canRun={can.read && can.general} />

        {can.general && can.leads && <PageSection id="sheet" title="The old inquiries sheet" sub="Brings the inquiries kept in the old Google Sheet in as leads, once.">
          <SheetImport properties={properties} />
        </PageSection>}
      {/* A property left out of Leasing isn't one to cover (owner, Dec 8 2026: "Make sure the excluded properties do not show on the agent edit page"). */}
      {agent && <AgentDrawer agent={agent} properties={properties.filter((p) => !settings.hidden_property_ids.includes(p.id))} onClose={() => setAgent(null)} />}
    </SetupPage>
  );
}

function AgentDrawer({ agent, properties, onClose }: { agent: Partial<Agent>; properties: Choice[]; onClose: () => void }) {
  const { run, busy } = useRun();
  const [a, setA] = useState({ name: agent.name ?? '', email: agent.email ?? '', phone: agent.phone ? fmtPhone(agent.phone) : '', active: agent.active !== false,
    title: agent.title ?? '', phone_ext: agent.phone_ext ?? '', property_ids: agent.property_ids ?? [], hours: (agent.hours ?? {}) as Hours });
  // A day holds one or more times (say 10 to 12 and 2 to 5); none is a day off.
  const setDay = (k: Weekday, v: Range[] | null) => {
    const hours = { ...a.hours };
    if (v && v.length) hours[k] = v; else delete hours[k];
    setA({ ...a, hours });
  };
  const save = async () => {
    const r = await run(() => saveAgent({ id: agent.id ?? null, ...a }));
    if (r?.ok) onClose();
  };
  const [removing, setRemoving] = useState(false);
  const act = async (f: () => Promise<any>) => {
    const r = await run(f);
    if (r?.ok) onClose();
  };
  return (
    <Drawer title={agent.id ? agent.name : 'Add an agent'} context="Leasing setup" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>{agent.id ? 'Save the agent' : 'Add the agent'}</Button></>}>
      <div className="n-stack loose">
        <Field label="Name" htmlFor="a-name"><input id="a-name" className="n-input" value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} /></Field>
        <div className="n-form-grid">
          <Field label="Phone" htmlFor="a-phone" optional><input id="a-phone" className="n-input" type="tel" value={a.phone} onChange={(e) => setA({ ...a, phone: e.target.value })} /></Field>
          <Field label="Email" htmlFor="a-email" optional hint="Their sign-in email: what they send from the portal is signed with their name."><input id="a-email" className="n-input" type="email" value={a.email} onChange={(e) => setA({ ...a, email: e.target.value })} /></Field>
          <Field label="Title" htmlFor="a-title" optional hint="On their email signature, before the company."><input id="a-title" className="n-input" value={a.title} maxLength={80} placeholder="Leasing Coordinator" onChange={(e) => setA({ ...a, title: e.target.value })} /></Field>
          <Field label="Extension" htmlFor="a-ext" optional hint="After the leasing phone on their signature."><input id="a-ext" className="n-input" inputMode="numeric" value={a.phone_ext} maxLength={6} onChange={(e) => setA({ ...a, phone_ext: e.target.value })} /></Field>
        </div>
        <fieldset className="n-fieldset">
          <legend>Working hours, New York time</legend>
          <p className="n-sub">The times they can show. Free showing times are these, less their showings and the leasing calendar’s busy times.</p>
          <div className="n-stack">
            {WEEKDAYS.map((d) => {
              const h = a.hours[d.key];
              const put = (i: number, r: Range) => setDay(d.key, h!.map((x, j) => (j === i ? r : x)));
              return (
                <SettingRow key={d.key} title={d.label}
                  control={<Switch label={`Works on ${d.label}`} on={!!h}
                    onChange={(on) => setDay(d.key, on ? (a.hours.mon ?? [['10:00', '17:00']]) : null)} />}
                  more={h ? <div className="n-stack tight">
                    {h.map((r, i) => (
                      <div key={i} className="n-inline-form">
                        <input className="n-input" type="time" step={900} aria-label={`${d.label} from${h.length > 1 ? `, time ${i + 1}` : ''}`} value={r[0]} onChange={(e) => put(i, [e.target.value, r[1]])} />
                        <span className="n-sub">to</span>
                        <input className="n-input" type="time" step={900} aria-label={`${d.label} until${h.length > 1 ? `, time ${i + 1}` : ''}`} value={r[1]} onChange={(e) => put(i, [r[0], e.target.value])} />
                        {h.length > 1 && <Button size="sm" variant="ghost" onClick={() => setDay(d.key, h.filter((_, j) => j !== i))}>Remove</Button>}
                      </div>))}
                    <div><Button size="sm" variant="ghost" onClick={() => setDay(d.key, [...h, [h[h.length - 1][1], h[h.length - 1][1] < '18:00' ? '18:00' : '20:00']])}>Add another time on {d.label}</Button></div>
                  </div> : undefined} />);
            })}
          </div>
        </fieldset>
        <Field label="Properties they cover" htmlFor="a-covers"
          hint="A property takes its buildings; leave it unticked to give them only some buildings. A property group is every building in it.">
          <PropertyPicker id="a-covers" label="Properties they cover" choices={properties} value={a.property_ids}
            onChange={(ids) => setA({ ...a, property_ids: ids })} />
        </Field>
        {agent.id && <fieldset className="n-fieldset">
          <legend>Pause or remove</legend>
          <p className="n-sub">{agent.active !== false
            ? 'Paused, they get no new leads and are off the calendar; their leads and showings stay theirs. Removed, they are off the team for good.'
            : 'Paused: they get no new leads and are off the calendar. Have them take leads again, or remove them from the team.'}</p>
          <div className="n-row">
            {agent.active !== false
              ? <Button busy={busy} onClick={() => act(() => setAgentActive(agent.id!, false))}>Pause this agent</Button>
              : <Button busy={busy} onClick={() => act(() => setAgentActive(agent.id!, true))}>Take leads again</Button>}
            <Button variant="danger" onClick={() => setRemoving(true)}>Remove from the team</Button>
          </div>
        </fieldset>}
      </div>
      {removing && <Confirm danger title={`Remove ${agent.name} from the team?`} confirmLabel="Remove" busy={busy}
        onClose={() => setRemoving(false)} onConfirm={() => act(() => removeAgent(agent.id!))}>
        <p>They come off Leasing setup, the calendar and every list of agents, and their mailbox is no longer read. The leads and showings that
          name them keep their name: give their open leads to another agent on each lead.</p>
      </Confirm>}
    </Drawer>
  );
}

/** Whether the Telebroad key may send texts, from the hourly check on the texts read (nobody is texted by it). */
function sendWords(s: { allowed: boolean | null; status: number; said: string; at: string } | null): string {
  if (!s) return 'Not checked yet: it is checked once an hour, and by Read everything now.';
  const when = ` Checked ${fmtDateTime(s.at)}.`;
  if (s.allowed === true) return `Works: Telebroad accepts texts from the leasing line.${when}`;
  if (s.allowed === false) return `Doesn’t work yet: the Telebroad API key needs the sms:send permission (Telebroad Admin Center › Integrations › API Keys).${when}`;
  return `Telebroad gave an answer that doesn’t say (HTTP ${s.status}${s.said ? `: ${s.said}` : ''}).${when}`;
}
