'use client';

import { useState } from 'react';
import type { LeadEvent, LeadRm, LeadRow, Showing, UnitChoice } from '@/lib/leasing-data';
import { ShowingActions, ShowingDrawer, ShowingLine } from '@/components/leasing/Showings';
import {
  EVENT_LABEL, fmtPhone, fmtWait, LOGGABLE, minutesBetween, SOURCE_LABEL, STAGES, STAGE_LABEL, STAGE_TONE, type EventKind, type Stage,
} from '@/lib/leasing-core';
import { assignAgent, logContact, markAnswered, saveLeadDetails, setStage } from '@/lib/leasing-actions';
import { useAct } from '@/components/leasing/useAct';
import { wholeEmail, type WholeEmail } from '@/lib/leasing-email-actions';
import type { AgentChoice, Choice } from '@/components/leasing/AddLead';
import {
  Alert, Attention, Badge, Button, Card, CardBody, CardHead, DL, Detail, Dialog, Field, Page, PageHead, Seg, TextButton, Timeline,
  fmtDate, fmtDateTime, plural,
} from '@/components/ui';

/**
 * One lead, on the detail template: what they asked and the timeline on the left; on the right what
 * needs attention, the stage, the agent and the details. Logging a call, text, email or visit moves
 * a new lead to Contacted and stamps its first answer. Lost asks for a reason from setup's list.
 */
export default function LeadView({ lead, events, canEdit, agents, properties, lostReasons, targetMin, showings, rm, units, showingMinutes, telebroadLink }: {
  telebroadLink: string | null;
  lead: LeadRow; events: LeadEvent[]; canEdit: boolean; agents: AgentChoice[]; properties: Choice[]; lostReasons: string[]; targetMin: number;
  showings: Showing[]; rm: LeadRm | null; units: UnitChoice[]; showingMinutes: number;
}) {
  const [booking, setBooking] = useState<Showing | 'new' | null>(null);
  const upcoming = showings.filter((s) => s.status === 'booked');
  const { run, busy } = useAct();
  const [kind, setKind] = useState<EventKind>('call');
  const [body, setBody] = useState('');
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState({ name: lead.name ?? '', phone: lead.phone ? fmtPhone(lead.phone) : '', email: lead.email ?? '', property_id: lead.property_id ?? '' });

  const who = lead.name ?? (lead.phone ? fmtPhone(lead.phone) : lead.email) ?? 'No name given';
  const now = new Date();
  const waited = lead.first_contact_at ? minutesBetween(lead.received_at, lead.first_contact_at) : minutesBetween(lead.received_at, now);
  const attention = [
    lead.stage === 'new' && { title: `Waiting ${fmtWait(waited)} for a first answer`, line: 'Call, text or answer in Zillow, then log it below.', tone: waited > targetMin ? 'stop' as const : 'warn' as const },
    lead.waiting_since && { title: 'They wrote again in Zillow', line: `Since ${fmtDateTime(lead.waiting_since)}. Answer, then mark it answered.`, tone: 'warn' as const },
    !lead.property_id && { title: 'No property yet', line: lead.listing_name ? 'Tie the listing to its property in Leasing setup, or choose one in the details.' : 'Choose the property in the details.', tone: 'warn' as const },
  ].filter(Boolean) as Array<{ title: string; line: string; tone: 'stop' | 'warn' }>;

  const log = () => run(() => logContact(lead.id, kind, body)).then((r) => { if (r?.ok) setBody(''); });
  const move = (s: Stage) => (s === 'lost' ? setLosing(true) : run(() => setStage(lead.id, s)));
  const covering = lead.property_id ? agents.filter((a) => a.property_ids.includes(lead.property_id!)) : [];
  const others = agents.filter((a) => !covering.includes(a));
  const about = lead.about ? Object.entries(lead.about) : [];

  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Leads', href: '/leasing/leads' }, { label: who }]} title={who}
        badge={<Badge tone={STAGE_TONE[lead.stage] as any}>{STAGE_LABEL[lead.stage]}</Badge>}
        lede={[
          [lead.property_name ?? lead.listing_name ?? 'No property yet', SOURCE_LABEL[lead.source] + (lead.source_detail ? ` (${lead.source_detail})` : '')].join(' · '),
          `Came in ${fmtDateTime(lead.received_at)}${lead.first_contact_at && waited > 0 ? ` · first answered after ${fmtWait(waited)}` : ''}`,
        ]} />
      <Detail
        main={<>
          <Card aria-label="What they asked">
            <CardHead title="What they asked" sub={lead.listing_name ? `On Zillow: ${lead.listing_name}` : undefined}
              actions={lead.conversation_url ? <a className="n-link arrow" href={lead.conversation_url} target="_blank" rel="noreferrer">Open in Zillow</a> : null} />
            <CardBody>
              <div className="n-stack">
                <p className="n-prewrap">{lead.message || 'Nothing written.'}</p>
                {about.length > 0 && <DL items={about.map(([k, v]) => ({ label: k, value: String(v) }))} />}
              </div>
            </CardBody>
          </Card>

          <Card aria-label="Timeline">
            <CardHead title="Timeline" sub={plural(events.length, 'entry', 'entries')} />
            {canEdit && <CardBody>
              <div className="n-stack">
                <Seg<EventKind> label="What happened" value={kind} onChange={setKind} disabled={busy}
                  items={LOGGABLE.map((k) => ({ key: k, label: k === 'visit' ? 'Visit' : EVENT_LABEL[k] }))} />
                <Field label={kind === 'note' ? 'The note' : 'What was said'} htmlFor="log-body" optional={kind !== 'note'}>
                  <textarea id="log-body" className="n-textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} />
                </Field>
                <div><Button busy={busy} onClick={log}>{kind === 'note' ? 'Add the note' : `Log the ${kind === 'visit' ? 'visit' : EVENT_LABEL[kind].toLowerCase()}`}</Button></div>
              </div>
            </CardBody>}
            <CardBody>
              {events.length === 0 ? <p className="n-sub">Nothing yet.</p> : <Timeline items={events.map((e) => ({
                when: fmtDateTime(e.at),
                what: <>
                  <div className="n-strong">{e.kind === 'stage' && e.detail?.to ? `Moved to ${STAGE_LABEL[e.detail.to as Stage] ?? e.detail.to}`
                    : e.kind === 'assigned' ? `Agent: ${e.body ?? 'nobody'}` : e.detail?.title ?? EVENT_LABEL[e.kind as EventKind] ?? e.kind}</div>
                  {e.body && e.kind !== 'assigned' && <div className="n-prewrap">{e.body}</div>}
                  {e.detail?.transcript && <div className="n-prewrap">“{e.detail.transcript}”</div>}
                  {e.tb_id && <TelebroadLine e={e} template={telebroadLink} phone={lead.phone} />}
                  {e.email && <EmailToggle id={e.id} />}
                </>,
                who: e.source === 'inbox' ? 'From the leasing inbox' : e.source === 'telebroad' ? `From Telebroad${e.detail?.agent ? `, ${e.detail.agent}` : ''}`
                  : e.source === 'rm' ? 'From Rent Manager' : e.source === 'sheet' ? 'From the old inquiries sheet' : e.by_name ?? undefined,
              }))} />}
            </CardBody>
          </Card>
        </>}
        side={<>
          <Attention items={attention} />
          {lead.waiting_since && canEdit && <Button block busy={busy} onClick={() => run(() => markAnswered(lead.id))}>Mark answered in Zillow</Button>}

          <Card aria-label="Showings">
            <CardHead title="Showings" level={3} sub={upcoming.length ? undefined : showings.length ? 'None booked now.' : 'None yet.'}
              actions={canEdit && lead.stage !== 'moved' ? <Button size="sm" onClick={() => setBooking('new')}>Book a showing</Button> : null} />
            {showings.length > 0 && <CardBody>
              <ul className="n-list">{showings.map((s) => (
                <li key={s.id}>
                  <ShowingLine s={s} />
                  <div className="n-row">
                    {canEdit && s.status === 'booked' && <Button size="sm" variant="ghost" onClick={() => setBooking(s)}>Move</Button>}
                    <ShowingActions s={s} canEdit={canEdit} />
                  </div>
                </li>))}
              </ul>
            </CardBody>}
          </Card>

          {rm && <Card aria-label="In Rent Manager">
            <CardHead title="In Rent Manager" level={3} sub={`A prospect there, found by ${rm.matched_by === 'email' ? 'email' : 'phone'}.`} />
            <CardBody>
              <DL items={[
                { label: 'Stage there', value: rm.rm_status === 'Customer' ? 'A tenant now' : rm.rm_stage ?? 'Guest card' },
                { label: 'Applied', value: rm.applied_on ? fmtDate(rm.applied_on) : 'Not yet' },
                { label: 'Checked', value: fmtDateTime(rm.seen_at) },
              ]} />
            </CardBody>
          </Card>}

          <Card aria-label="Stage">
            <CardHead title="Stage" level={3} sub={lead.lost_reason ? `Lost: ${lead.lost_reason}` : undefined} />
            <CardBody>
              <Field label="Move it to" htmlFor="lead-stage">
                <select id="lead-stage" className="n-select" value={lead.stage} disabled={!canEdit || busy} onChange={(e) => move(e.target.value as Stage)}>
                  {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </Field>
            </CardBody>
          </Card>

          <Card aria-label="Agent">
            <CardHead title="Agent" level={3} />
            <CardBody>
              <Field label="Who works it" htmlFor="lead-agent">
                <select id="lead-agent" className="n-select" value={lead.agent_id ?? ''} disabled={!canEdit || busy}
                  onChange={(e) => run(() => assignAgent(lead.id, e.target.value || null))}>
                  <option value="">Nobody yet</option>
                  {covering.length > 0 && <optgroup label="Covers this property">{covering.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
                  {others.length > 0 && <optgroup label={covering.length ? 'Other agents' : 'Agents'}>{others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
                </select>
              </Field>
            </CardBody>
          </Card>

          <Card aria-label="Details">
            <CardHead title="Details" level={3}
              actions={canEdit && !editing ? <Button size="sm" onClick={() => setEditing(true)}>Change</Button> : null} />
            <CardBody>
              {!editing ? <DL items={[
                { label: 'Phone', value: lead.phone ? fmtPhone(lead.phone) : 'None given' },
                { label: 'Email', value: lead.email ?? 'None given' },
                { label: 'Property', value: lead.property_name ?? 'Not chosen yet' },
                { label: 'From', value: SOURCE_LABEL[lead.source] },
              ]} /> : <div className="n-stack">
                <Field label="Name" htmlFor="d-name"><input id="d-name" className="n-input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
                <Field label="Phone" htmlFor="d-phone"><input id="d-phone" className="n-input" type="tel" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
                <Field label="Email" htmlFor="d-email"><input id="d-email" className="n-input" type="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></Field>
                <Field label="Property" htmlFor="d-property">
                  <select id="d-property" className="n-select" value={d.property_id} onChange={(e) => setD({ ...d, property_id: e.target.value })}>
                    <option value="">Not chosen yet</option>
                    {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </Field>
                <div className="n-row">
                  <Button variant="primary" busy={busy} onClick={() => run(() => saveLeadDetails(lead.id, { ...d, property_id: d.property_id || null })).then((r) => { if (r?.ok) setEditing(false); })}>Save the details</Button>
                  <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
                </div>
              </div>}
            </CardBody>
          </Card>
          {!canEdit && <Alert tone="info">You can see this lead but not change it.</Alert>}
        </>} />

      {booking && <ShowingDrawer leadId={lead.id} showing={booking === 'new' ? null : booking} agents={agents} units={units}
        propertyId={lead.property_id} defaultAgent={lead.agent_id} minutes={showingMinutes} onClose={() => setBooking(null)} />}

      {losing && <Dialog title="Why was this lead lost?" onClose={() => setLosing(false)}
        footer={<>
          <Button onClick={() => setLosing(false)}>Keep it open</Button>
          <Button variant="primary" busy={busy} disabled={!reason}
            onClick={() => run(() => setStage(lead.id, 'lost', reason)).then((r) => { if (r?.ok) setLosing(false); })}>Mark it lost</Button>
        </>}>
        <fieldset className="n-choices">
          <legend>The reason, so the reasons can be counted</legend>
          {lostReasons.map((r) => (
            <label key={r} className="n-choice"><span><input type="radio" name="lost-reason" checked={reason === r} onChange={() => setReason(r)} />{r}</span></label>
          ))}
        </fieldset>
      </Dialog>}
    </Page>
  );
}

/** Where a call or text read from Telebroad opens there, from the link on Leasing setup; without one, its id to search by. */
function TelebroadLine({ e, template, phone }: { e: LeadEvent; template: string | null; phone: string | null }) {
  const voicemail = e.detail?.status === 'voicemail';
  if (!template) return <div className="n-sub">Telebroad call {e.tb_id}{voicemail && !e.detail?.transcript ? '; the voicemail is in Telebroad' : ''}</div>;
  const href = template.replace(/\{id\}/g, encodeURIComponent(e.tb_id!)).replace(/\{phone\}/g, encodeURIComponent(phone ?? ''));
  return <a className="n-link arrow" href={href} target="_blank" rel="noreferrer">{voicemail ? 'Listen in Telebroad' : 'Open in Telebroad'}</a>;
}

/** "Show the whole email": read from the leasing inbox when opened, with who sent it and its subject. */
function EmailToggle({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [mail, setMail] = useState<WholeEmail | null>(null);
  const [loading, setLoading] = useState(false);
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (!mail || mail.ok === false) { setLoading(true); try { setMail(await wholeEmail(id)); } finally { setLoading(false); } }
  };
  return (
    <div className="n-stack">
      <div><TextButton aria-expanded={open} onClick={toggle}>{open ? 'Hide the whole email' : 'Show the whole email'}</TextButton></div>
      {open && (loading ? <p className="n-sub">Opening the email…</p>
        : mail && 'error' in mail ? <Alert tone="warn" title={mail.error} />
        : mail ? <div className="n-stack">
          <DL items={[{ label: 'From', value: (mail as any).from }, { label: 'Subject', value: (mail as any).subject || '(no subject)' }]} />
          <div className="n-prewrap">{(mail as any).text}</div>
        </div> : null)}
    </div>
  );
}
