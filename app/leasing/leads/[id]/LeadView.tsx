'use client';

import ReserveDialog from '@/components/leasing/ReserveDialog';
import { releaseReservation } from '@/lib/leasing-unit-actions';
import { useState } from 'react';
import type { LeadEvent, LeadRm, LeadRow, Showing, UnitChoice } from '@/lib/leasing-data';
import { ShowingActions, ShowingDrawer, ShowingLine } from '@/components/leasing/Showings';
import {
  EVENT_LABEL, NOTED, fmtPhone, fmtWait, minutesBetween, SOURCE_LABEL, STAGE_LABEL, STAGE_TONE, type EventKind, type Stage,
} from '@/lib/leasing-core';
import { askForContact, assignAgent, checkAgencyLetter, findSignedLease, logContact, markAnswered, markContactedOnZillow, markLeaseSent, saveLeadDetails, sendLeadEmail, sendLeadText, setStage } from '@/lib/leasing-actions';
import { useRun } from '@/lib/useRun';
import { contactAsk } from '@/lib/leasing-autoreply-core';
import { wholeEmail, type WholeEmail } from '@/lib/leasing-email-actions';
import { JOURNEY, emailGist, formatEmail, nextStep, nyDay, textShown } from '@/lib/leasing-contacts-core';
import { setShowingStatus } from '@/lib/leasing-showing-actions';
import type { AgentChoice, Choice } from '@/components/leasing/AddLead';
import AutoReplyCard, { type AutoReply } from '@/components/leasing/AutoReplyCard';
import {
  Alert, Attention, Badge, Button, Card, CardBody, CardHead, DL, Detail, Dialog, Disclosure, Field, Journey, LinkButton, Page, PageHead, PropertySelect, Seg, TextButton, Timeline,
  type JourneyStep,
  fmtDate, fmtDateTime, fmtMoney, plural,
} from '@/components/ui';
import { plainError } from '@/lib/plain-error';

/**
 * One lead, on the detail template: what they asked and the timeline on the left; on the right what
 * needs attention, the agent and the details. The stage is never picked by hand (owner, Dec 7 2026: "if it
 * takes you through the whole process than there shouldn't be an option to change the status"): logging a
 * contact, booking, marking a showing and Rent Manager move it; only Mark lost (with a reason from setup's
 * list) and Bring it back are asked for, on What's next.
 */
export default function LeadView({ lead, events, canEdit, agents, properties, lostReasons, targetMin, showings, rm, units, showingMinutes, telebroadLink, telebroadTextLink, offer = null, reply = null, signature = { html: '', text: '' }, canReserve = false, today = '', locations = {}, held = [], rmLink = null }: {
  /** May reserve a unit for the lead in Rent Manager (Edit on leads and the Reserve units action; owner, Dec 29 2026). */
  canReserve?: boolean; today?: string;
  /** Rent Manager's locations by id; the units the lead's prospect holds there; the prospect's address in Rent Manager (owner, Dec 30 2026). */
  locations?: Record<number, string>; held?: Array<{ id: string; name: string; property_name: string; move_in: string | null }>; rmLink?: string | null;
  /** The lead's reply draft, and the signature an email (HTML) or a text (a line) from the portal ends with (Leasing setup). */
  reply?: AutoReply | null; signature?: { html: string; text: string };
  /** The move-in offers on their unit or property, in words ("First month $99 until Jan 31", "No prorated rent moving in from Dec 28 ..."). */
  offer?: string | null;
  telebroadLink: string | null;
  /** Where a text conversation opens in Telebroad (Leasing setup), with {phone} and {line}. */
  telebroadTextLink: string | null;
  lead: LeadRow; events: LeadEvent[]; canEdit: boolean; agents: AgentChoice[]; properties: Choice[]; lostReasons: string[]; targetMin: number;
  showings: Showing[]; rm: LeadRm | null; units: UnitChoice[]; showingMinutes: number;
}) {
  const [booking, setBooking] = useState<Showing | 'new' | null>(null);
  const [reserving, setReserving] = useState(false);
  const [releasing, setReleasing] = useState<{ id: string; name: string; property_name: string } | null>(null);
  const upcoming = showings.filter((s) => s.status === 'booked');
  const { run, busy } = useRun();
  // Calls, texts and emails come onto the timeline by themselves; only a visit or a note is written here (owner, Dec 8 2026).
  const [kind, setKind] = useState<EventKind>('note');
  const [writing, setWriting] = useState<'text' | 'email' | null>(null);
  const [body, setBody] = useState('');
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState({ name: lead.name ?? '', phone: lead.phone ? fmtPhone(lead.phone) : '', email: lead.email ?? '', property_id: lead.property_id ?? '' });

  const who = lead.name ?? (lead.phone ? fmtPhone(lead.phone) : lead.email) ?? 'No name given';
  // No answering in Zillow chats (owner, Dec 17 2026: "Zillow messaging sucks and we will not receive emails for every
  // message"): every lead is contacted by phone, text or email. A Zillow chat lead that came with neither is asked for
  // one in its chat, once, and the agent can open it in Zillow and record contacting them there.
  const zillowOnly = !!lead.zillow && !lead.phone && !lead.email;
  const asked = events.some((e) => e.detail?.ask === 'contact');
  const now = new Date();
  const waited = lead.first_contact_at ? minutesBetween(lead.received_at, lead.first_contact_at) : minutesBetween(lead.received_at, now);
  const attention = [
    lead.stage === 'new' && { title: `Waiting ${fmtWait(waited)} for a first answer`, line: zillowOnly ? 'They came with no phone or email: ask them for one on Zillow from What’s next.' : 'Call, text or email them from What’s next.', tone: waited > targetMin ? 'stop' as const : 'warn' as const },
    lead.waiting_since && { title: 'They wrote or called again', line: `Since ${fmtDateTime(lead.waiting_since)}. ${zillowOnly ? 'We have no phone or email for them: open it in Zillow, then record that you contacted them.' : 'Call, text or email them; it clears once you do.'}`, tone: 'warn' as const },
    zillowOnly && lead.stage !== 'new' && !lead.waiting_since && lead.stage !== 'lost' && lead.stage !== 'moved' && { title: 'No phone or email yet', line: asked ? 'They were asked for one on Zillow. Add it in the details when they send it.' : 'Ask them for one on Zillow from What’s next, and add it in the details when they send it.', tone: 'warn' as const },
    !lead.property_id && { title: 'No property yet', line: lead.listing_name ? 'Tie the listing to its property in Leasing setup, or choose one in the details.' : 'Choose the property in the details.', tone: 'warn' as const },
  ].filter(Boolean) as Array<{ title: string; line: string; tone: 'stop' | 'warn' }>;

  const log = () => run(() => logContact(lead.id, kind, body)).then((r) => { if (r?.ok) setBody(''); });
  const covering = lead.property_id ? agents.filter((a) => a.property_ids.some((x) => (properties.find((c) => c.id === lead.property_id)?.path ?? [lead.property_id!]).includes(x))) : [];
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
          <NextStepCard lead={lead} zillowOnly={zillowOnly} asked={asked} events={events} showings={showings} canEdit={canEdit} rm={rm}
            onBook={() => setBooking('new')} onMove={(sh) => setBooking(sh)} onWrite={setWriting}
            onLose={() => setLosing(true)} />
          <AutoReplyCard leadId={lead.id} reply={reply} canEdit={canEdit} signature={signature}
            channels={[lead.email ? 'email' as const : null, lead.phone ? 'text' as const : null].filter((c): c is 'email' | 'text' => !!c)}
            canDraft={lead.stage !== 'lost' && lead.stage !== 'moved'} />
          {writing && <WriteDialog lead={lead} how={writing} offer={offer} onClose={() => setWriting(null)} />}
          <Card aria-label="What they asked">
            <CardHead title="What they asked" sub={lead.listing_name ? `On Zillow: ${lead.listing_name}` : undefined} />
            <CardBody>
              <div className="n-stack">
                <p className="n-prewrap">{lead.message_english ?? lead.message ?? 'Nothing written.'}</p>
                {lead.message_english && <p className="n-sub n-prewrap">As written: “{lead.message}”</p>}
                {about.length > 0 && <DL items={about.map(([k, v]) => ({ label: k, value: String(v) }))} />}
              </div>
            </CardBody>
          </Card>

          <Card aria-label="Timeline">
            <CardHead title="Timeline" sub={plural(events.length, 'entry', 'entries')} />
            {canEdit && <CardBody>
              <div className="n-stack">
                <Seg<EventKind> label="What happened" value={kind} onChange={setKind} disabled={busy}
                  items={NOTED.map((k) => ({ key: k, label: k === 'visit' ? 'Visit' : EVENT_LABEL[k] }))} />
                <Field label={kind === 'note' ? 'The note' : 'How the visit went'} htmlFor="log-body" optional={kind !== 'note'}>
                  <textarea id="log-body" className="n-textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} />
                </Field>
                <div><Button busy={busy} onClick={log}>{kind === 'note' ? 'Add the note' : 'Log the visit'}</Button></div>
              </div>
            </CardBody>}
            <CardBody>
              {events.length === 0 ? <p className="n-sub">Nothing yet.</p> : <Timeline items={events.map((e) => ({
                when: fmtDateTime(e.at),
                what: <>
                  <div className="n-strong">{e.kind === 'stage' && e.detail?.to ? `Moved to ${STAGE_LABEL[e.detail.to as Stage] ?? e.detail.to}`
                    : e.kind === 'assigned' ? `Agent: ${e.body ?? 'nobody'}` : e.detail?.title ?? EVENT_LABEL[e.kind as EventKind] ?? e.kind}</div>
                  {/* An email shows its summary only; the whole of it, cleaned, opens below (owner, Dec 7 2026). */}
                  {e.kind === 'email' && e.email ? <div>{e.detail?.summary ?? emailGist(e.english ?? e.body)}</div>
                    : e.kind === 'text' && e.body ? <div className="n-prewrap">{textShown(e.english ?? e.body).text}</div>
                    : e.body && e.kind !== 'assigned' && <div className="n-prewrap">{e.english ?? e.body}</div>}
                  {/* Spanish reads in English, with what was written beneath (owner, Dec 8 2026; lib/leasing-english.ts). */}
                  {e.english && !(e.kind === 'email' && e.email) && e.kind !== 'assigned' && <div className="n-sub n-prewrap">As written: “{e.body}”</div>}
                  {e.kind === 'call' && e.detail?.summary && <div className="n-stack tight">
                    <div><Badge tone="info">Telebroad AI summary</Badge></div>
                    <div>{e.detail.summary}</div>
                    {/* The points repeat the summary at length: folded, so the timeline stays short (owner, Dec 8 2026). */}
                    {Array.isArray(e.detail.bullets) && e.detail.bullets.length > 0 && <Disclosure summary="The call point by point"><ul className="n-bullets">{e.detail.bullets.map((b: string, i: number) => <li key={i}>{b}</li>)}</ul></Disclosure>}
                  </div>}
                  {e.detail?.transcript && <div className="n-prewrap">“{e.detail.transcript}”</div>}
                  {e.tb_id && <TelebroadLine e={e} template={telebroadLink} phone={lead.phone} />}
                  {e.kind === 'text' && e.source === 'telebroad' && <TextLine e={e} template={telebroadTextLink} phone={lead.phone} />}
                  {e.email && <EmailToggle id={e.id} />}
                </>,
                who: e.source === 'inbox' ? (e.detail?.mailbox ? `From ${e.detail.mailbox}’s mailbox` : 'From the leasing inbox') : e.source === 'calendar' ? 'From the leasing calendar' : e.source === 'telebroad' ? `From Telebroad${e.detail?.agent ? `, ${e.detail.agent}` : ''}`
                  : e.source === 'rm' ? 'From Rent Manager' : e.source === 'sheet' ? 'From the old inquiries sheet' : e.by_name ?? undefined,
              }))} />}
            </CardBody>
          </Card>
        </>}
        side={<>
          <Attention items={attention} />
          {lead.waiting_since && canEdit && <Button block busy={busy} onClick={() => run(() => markAnswered(lead.id))}>Mark it answered</Button>}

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

          {held.length > 0 && <Card aria-label="Reserved for this lead">
            <CardHead title="Reserved for this lead" level={3} sub="Held in Rent Manager on the lead’s prospect. A change there shows here after the next units read." />
            <CardBody>
              <ul className="n-list">
                {held.map((u) => <li key={u.id}>
                  <span><strong>{u.property_name}, {u.name}</strong>{u.move_in ? `, moving in ${fmtDate(u.move_in)}` : ''}</span>
                  {canReserve && <Button size="sm" busy={busy} onClick={() => setReleasing(u)}>Remove the reservation</Button>}
                </li>)}
              </ul>
            </CardBody>
          </Card>}

          {canReserve && lead.stage !== 'moved' && lead.stage !== 'lost' && <Card aria-label="Reserve a unit">
            <CardHead title="Reserve a unit" level={3}
              sub={rm ? `Holds a vacant unit in ${locations[rm.rm_location_id] ?? 'the prospect’s location'}, the prospect’s location in Rent Manager, with the move-in date.` : 'Holds a vacant unit for this lead in Rent Manager, with the move-in date.'}
              actions={<Button size="sm" onClick={() => setReserving(true)}>Reserve a unit</Button>} />
          </Card>}

          {rm && <Card aria-label="In Rent Manager">
            <CardHead title="In Rent Manager" level={3}
              sub={rm.matched_by === 'portal' ? 'A prospect the portal made or moved there.' : `A prospect there, found by ${rm.matched_by === 'email' ? 'email' : 'phone'}.`}
              actions={rmLink ? <LinkButton size="sm" href={rmLink} target="_blank" rel="noreferrer">Open in Rent Manager</LinkButton> : undefined} />
            <CardBody>
              <DL items={[
                { label: 'Location', value: locations[rm.rm_location_id] ?? `Location ${rm.rm_location_id}` },
                { label: 'Prospect', value: rmLink ? <a href={rmLink} target="_blank" rel="noreferrer">Prospect {rm.rm_prospect_id}</a> : `Prospect ${rm.rm_prospect_id}` },
                { label: 'Stage there', value: rm.rm_status === 'Customer' ? 'A tenant now' : rm.rm_stage ?? 'Guest card' },
                { label: 'Applied', value: rm.applied_on ? fmtDate(rm.applied_on) : 'Not yet' },
                ...(rm.closing ? closingFacts(rm.closing) : []),
                { label: 'Checked', value: fmtDateTime(rm.closing?.read_at ?? rm.seen_at) },
              ]} />
            </CardBody>
          </Card>}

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
                ...(offer ? [{ label: 'Offer', value: offer }] : []),
                { label: 'From', value: SOURCE_LABEL[lead.source] },
              ]} /> : <div className="n-stack">
                <Field label="Name" htmlFor="d-name"><input id="d-name" className="n-input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
                <Field label="Phone" htmlFor="d-phone"><input id="d-phone" className="n-input" type="tel" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
                <Field label="Email" htmlFor="d-email"><input id="d-email" className="n-input" type="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></Field>
                <Field label="Property" htmlFor="d-property">
                  <PropertySelect id="d-property" choices={properties} value={d.property_id || null} none="Not chosen yet"
                    onChange={(v) => setD({ ...d, property_id: v ?? '' })} />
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

      {reserving && <ReserveDialog leadId={lead.id} leadName={lead.name} leadEmail={lead.email} leadPhone={lead.phone} rm={rm} units={units} locations={locations}
        today={today} onClose={() => setReserving(false)} />}
      {releasing && <Dialog title={`Remove the reservation of ${releasing.name}?`} onClose={() => setReleasing(null)}
        footer={<><Button onClick={() => setReleasing(null)}>Keep it</Button>
          <Button variant="danger" busy={busy} onClick={() => void run(() => releaseReservation(releasing.id, lead.id)).then((r) => { if (r.ok) setReleasing(null); })}>Remove in Rent Manager</Button></>}>
        <p className="n-m0">{releasing.property_name}, {releasing.name} is taken off this lead’s prospect in Rent Manager and goes back to vacant, in Rent Manager and in the portal.</p>
      </Dialog>}
      {booking && <ShowingDrawer pathOf={Object.fromEntries(properties.map((c) => [c.id, c.path ?? [c.id]]))} leadId={lead.id} showing={booking === 'new' ? null : booking} agents={agents} units={units}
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

/**
 * Under a text read from Telebroad: that it is a text, from which of our lines, whether an email signature
 * was left out, and the conversation in Telebroad (owner, Dec 8 2026: a text written like an email read as
 * one, and had no way into Telebroad).
 */
function TextLine({ e, template, phone }: { e: LeadEvent; template: string | null; phone: string | null }) {
  const line = e.detail?.line ? fmtPhone(String(e.detail.line)) : null;
  const signed = textShown(e.english ?? e.body).signed;
  const what = `A text message${line ? `, ${e.detail?.direction === 'out' ? 'sent from' : 'to'} our line ${line}` : ''}${signed ? '. It was written like an email; its signature is left out here.' : '.'}`;
  const href = template && phone ? template.replace(/\{phone\}/g, encodeURIComponent(phone)).replace(/\{line\}/g, encodeURIComponent(String(e.detail?.line ?? ''))) : null;
  return <div className="n-stack tight">
    <div className="n-sub">{what}</div>
    {href ? <a className="n-link arrow" href={href} target="_blank" rel="noreferrer">Open the conversation in Telebroad</a>
      : e.sms_id ? <div className="n-sub">Telebroad text {e.sms_id}</div> : null}
  </div>;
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
  const laidOut = (text: string) => <div className="n-stack">{formatEmail(text).map((b, i) => b.kind === 'list'
    ? <ul key={i} className="n-bullets">{b.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
    : <p key={i} className={b.kind === 'h' ? 'n-strong' : 'n-prewrap'}>{b.text}</p>)}</div>;
  return (
    <div className="n-stack">
      <div><TextButton aria-expanded={open} onClick={toggle}>{open ? 'Hide the whole email' : 'Show the whole email'}</TextButton></div>
      {open && (loading ? <p className="n-sub">Opening the email…</p>
        : mail && 'error' in mail ? <Alert tone="warn" title={plainError(mail.error)} />
        : mail ? <div className="n-stack">
          <DL items={[{ label: 'From', value: (mail as any).from }, ...((mail as any).to ? [{ label: 'To', value: (mail as any).to }] : []),
            { label: 'Subject', value: (mail as any).subject || '(no subject)' }]} />
          {/* Laid out to read: headings, paragraphs and lists, without the signature or the quoted replies. */}
          {laidOut((mail as any).english ?? (mail as any).text)}
          {/* An email in Spanish opens in English, the email as written beneath (owner, Dec 8 2026). */}
          {(mail as any).english && <>
            <p className="n-sub">As written</p>
            {laidOut((mail as any).text)}
          </>}
        </div> : null)}
    </div>
  );
}

/**
 * What's next on the lead (owner, Dec 7 2026: "the lead page details will take the user through the
 * process of what is next"): the road from Came in to Moved in, where the lead is on it, the one thing
 * to do now (lib/leasing-contacts-core.ts nextStep) and the buttons that do it. Applied, Approved and
 * Moved in come from Rent Manager.
 */
function NextStepCard({ lead, zillowOnly, asked, events, showings, canEdit, rm, onBook, onMove, onWrite, onLose }: {
  lead: LeadRow; zillowOnly: boolean; asked: boolean; events: LeadEvent[]; showings: Showing[]; canEdit: boolean; rm: LeadRm | null;
  onBook: () => void; onMove: (s: Showing) => void; onWrite: (how: 'text' | 'email') => void; onLose: () => void;
}) {
  const { run, busy } = useRun();
  const now = new Date();
  const step = nextStep(lead, showings, now);
  const days = Math.max(0, Math.floor((+now - Date.parse(lead.received_at)) / 86_400_000));
  // When each stage was reached: the stage entries on the timeline, the first answer, and when they came in.
  const reached = new Map<string, string>([['new', lead.received_at]]);
  if (lead.first_contact_at) reached.set('contacted', lead.first_contact_at);
  for (const e of [...events].reverse()) if (e.kind === 'stage' && e.detail?.to && !reached.has(e.detail.to)) reached.set(e.detail.to, e.at);
  // The stages reached are done; the one ahead is the step in hand, with what to do for it.
  const at = JOURNEY.findIndex((j) => j.key === lead.stage);
  const steps: JourneyStep[] = JOURNEY.map((j, i) => {
    const state = lead.stage === 'lost' || lead.stage === 'moved' ? (reached.has(j.key) || i <= at ? 'done' : 'ahead')
      : i <= at ? 'done' : i === at + 1 ? 'now' : 'ahead';
    const when = reached.get(j.key);
    return { key: j.key, label: j.label, state, when: when ? fmtDate(nyDay(when)) : undefined,
      about: state === 'now' ? step.line : ['applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved'].includes(j.key) && state === 'ahead' ? 'From Rent Manager.' : undefined };
  });
  const booked = showings.filter((s) => s.status === 'booked').sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const past = booked.find((s) => Date.parse(s.starts_at) <= +now + 30 * 60_000);
  const tel = lead.phone ? `+1${lead.phone}` : null;
  const open = lead.stage !== 'lost' && lead.stage !== 'moved';
  const answering = open && (step.key === 'answer' || step.key === 'reply');
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState(false);
  const [how, setHow] = useState('');
  const due = step.key === 'pay' && rm?.closing?.pay ? payLine(rm.closing.pay, rm.closing.offer_cents ?? null) : null;
  // Brought back, a lost lead returns to where it was when it was marked lost.
  const lostAt = events.find((e) => e.kind === 'stage' && e.detail?.to === 'lost');
  const before = lostAt?.detail?.from && lostAt.detail.from !== 'lost' ? String(lostAt.detail.from) : 'contacted';
  return (
    <Card aria-label="What’s next">
      <CardHead title="What’s next" sub={lead.stage === 'lost' ? `Lost: ${lead.lost_reason ?? 'no reason given'}` : undefined} />
      <CardBody>
        <div className="n-stack loose">
          <Journey label="The lead’s road" day={days + 1} dayLabel="Day" headline={step.title}
            sub={`Came in ${fmtDate(nyDay(lead.received_at))}. ${step.key === 'lost' || step.key === 'done' ? '' : 'The step in hand is marked below.'}`.trim()} steps={steps} />
          {due && <p>{due}</p>}
          {canEdit && lead.stage === 'lost' && <div className="n-row">
            <Button size="sm" busy={busy} onClick={() => run(() => setStage(lead.id, before))}>Bring it back</Button>
          </div>}
          {/* Always here, whatever the step (owner, Dec 8 2026): a call opens the phone; a text goes through
              Telebroad and an email from the leasing inbox, and each is on the timeline at once. */}
          {canEdit && <div className="n-stack tight">
            <div className="n-row">
              {tel && <LinkButton href={`tel:${tel}`} variant={answering ? 'primary' : undefined} size="sm">Call {fmtPhone(lead.phone)}</LinkButton>}
              {tel && <Button size="sm" onClick={() => onWrite('text')}>Text them</Button>}
              {lead.email && <Button size="sm" onClick={() => onWrite('email')}>Email them</Button>}
              {zillowOnly && open && !asked && <Button size="sm" variant={answering ? 'primary' : undefined} onClick={() => setAsking(true)}>Ask for a phone or email</Button>}
              {zillowOnly && lead.conversation_url && <LinkButton href={lead.conversation_url} size="sm" target="_blank" rel="noreferrer">Open in Zillow</LinkButton>}
              {zillowOnly && open && <Button size="sm" busy={busy} onClick={() => run(() => markContactedOnZillow(lead.id))}>I contacted them on Zillow</Button>}
            </div>
            {zillowOnly ? <p className="n-sub">{asked ? 'They were asked on Zillow for a phone or email. ' : ''}They came through a Zillow chat with no phone or email, and Zillow doesn’t pass every chat message on to us. Add their phone or email in the details as soon as you have it.</p>
              : (!tel || !lead.email) && <p className="n-sub">{!tel && !lead.email ? 'No phone or email yet: add them in the details to call, text or email.'
              : !tel ? 'No phone number yet: add one in the details to call or text.' : 'No email address yet: add one in the details to email.'}</p>}
          </div>}
          {canEdit && open && <div className="n-row">
            {step.key === 'book' && <Button variant="primary" size="sm" onClick={onBook}>Book a showing</Button>}
            {step.key === 'result' && past && <>
              <Button variant="primary" size="sm" busy={busy} onClick={() => run(() => setShowingStatus(past.id, 'showed'))}>They came</Button>
              <Button size="sm" busy={busy} onClick={() => run(() => setShowingStatus(past.id, 'no_show'))}>They didn’t come</Button>
            </>}
            {step.key === 'result' && !past && booked[0] && <Button size="sm" onClick={() => onMove(booked[0])}>Move the showing</Button>}
            {step.key === 'apply' && <>
              {tel && <Button variant="primary" size="sm" onClick={() => onWrite('text')}>Text them the application</Button>}
              <Button size="sm" busy={busy} onClick={() => run(() => setStage(lead.id, 'applied'))}>They applied</Button>
            </>}
            {step.key === 'lease' && <Button size="sm" onClick={() => setSending(true)}>Sent another way</Button>}
            {step.key === 'sign' && <Button size="sm" busy={busy} onClick={() => run(() => findSignedLease(lead.id))}>Signed outside Rent Manager: find it there</Button>}
            {step.key === 'pay' && <Button size="sm" busy={busy} onClick={() => run(() => checkAgencyLetter(lead.id))}>Paid by an agency: read its letter</Button>}
            <Button size="sm" variant="ghost" onClick={onLose}>Mark lost</Button>
          </div>}
        </div>
      </CardBody>
      {asking && <Dialog title="Ask for a phone or email on Zillow" onClose={() => setAsking(false)}
        footer={<><Button onClick={() => setAsking(false)}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => run(() => askForContact(lead.id)).then((r) => { if (r?.ok) setAsking(false); })}>Send it</Button></>}>
        <div className="n-stack">
          <p>This goes into their Zillow chat from the leasing inbox, signed with your name, once:</p>
          {contactAsk({ name: lead.name, listing_name: lead.listing_name ?? null }).body.split('\n\n').map((p, i) => <p key={i} className="n-prewrap">{p}</p>)}
          <p className="n-sub">It’s the only message the portal sends into a Zillow chat. When they answer with a phone or email, add it in the details.</p>
        </div>
      </Dialog>}
      {sending && <Dialog title="Lease sent another way" onClose={() => setSending(false)}
        footer={<><Button onClick={() => setSending(false)}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => run(() => markLeaseSent(lead.id, how)).then((r) => { if (r?.ok) setSending(false); })}>Mark it sent</Button></>}>
        <div className="n-stack">
          <p>A lease sent for signing from Rent Manager shows here by itself. Sent another way, say how.</p>
          <Field label="How it was sent" htmlFor="lease-how">
            <input id="lease-how" className="n-input" value={how} maxLength={500} placeholder="By email, on paper in the office…" onChange={(e) => setHow(e.target.value)} />
          </Field>
        </div>
      </Dialog>}
    </Card>
  );
}

/** A text through Telebroad or an email from the leasing inbox, written here and sent at once. */
function WriteDialog({ lead, how, offer, onClose }: { lead: LeadRow; how: 'text' | 'email'; offer: string | null; onClose: () => void }) {
  const { run, busy } = useRun();
  const [subject, setSubject] = useState(lead.listing_name || lead.property_name ? `About ${lead.listing_name ?? lead.property_name}` : '');
  const [body, setBody] = useState('');
  const send = async () => {
    const r = await run(() => (how === 'text' ? sendLeadText(lead.id, body)
      : sendLeadEmail(lead.id, subject, body)));
    if (r?.ok) onClose();
  };
  const to = how === 'text' ? fmtPhone(lead.phone) : lead.email;
  return (
    <Dialog title={how === 'text' ? `Text ${to}` : `Email ${to}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={send}>{how === 'text' ? 'Send the text' : 'Send the email'}</Button></>}>
      <div className="n-stack">
        <p className="n-sub">{how === 'text' ? 'Sent through Telebroad from the leasing line. Their answer comes onto the timeline.'
          : 'Sent from the leasing inbox, ending with your name and the signature from Leasing setup. Their answer comes back there and onto the timeline.'}</p>
        {offer && <Alert tone="info" title={`On this unit now: ${offer.replace(/\.+$/, "")}. Mention it if it helps.`} />}
        {how === 'email' && <Field label="Subject" htmlFor="w-subject"><input id="w-subject" className="n-input" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></Field>}
        <Field label={how === 'text' ? 'The text' : 'The email'} htmlFor="w-body" hint={how === 'text' ? `${body.length} of 1,000 characters` : undefined}>
          <textarea id="w-body" className="n-textarea" rows={how === 'text' ? 4 : 8} value={body} maxLength={how === 'text' ? 1000 : 10_000} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

const usd = (c: number) => fmtMoney(c / 100);

/** What Rent Manager showed after approval, for the "In Rent Manager" card. */
function closingFacts(c: NonNullable<LeadRm['closing']>): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  if (c.lease) out.push({ label: 'Lease', value: c.lease.signed_at ? `Signed ${fmtDate(c.lease.signed_at.slice(0, 10))}` : c.lease.sent_at ? `Sent ${fmtDate(c.lease.sent_at.slice(0, 10))}, not signed yet` : 'Not sent from Rent Manager' });
  if (c.pay) {
    out.push({ label: 'Security deposit', value: c.pay.deposit_cents ? `${usd(c.pay.deposit_paid_cents)} of ${usd(c.pay.deposit_cents)} paid` : 'Not charged yet' });
    out.push({ label: 'First month', value: c.pay.rent_cents ? `${usd(c.pay.rent_paid_cents)} of ${usd(c.pay.rent_expected_cents)} paid${c.pay.rent_expected_cents < c.pay.rent_cents ? ' (first-month offer)' : ''}` : 'Not charged yet' });
  }
  return out;
}

/** What is still owed before the keys, in a line. */
function payLine(p: NonNullable<NonNullable<LeadRm['closing']>['pay']>, offerCents: number | null): string {
  const owed = [
    !p.deposit_ok && (p.deposit_cents ? `${usd(p.deposit_cents - p.deposit_paid_cents)} of the deposit` : 'the deposit (not charged in Rent Manager yet)'),
    !p.rent_ok && (p.rent_cents ? `${usd(Math.max(0, p.rent_expected_cents - p.rent_paid_cents))} of the first month${offerCents !== null && p.rent_expected_cents < p.rent_cents ? ' (the first-month offer)' : ''}` : 'the first month (not charged in Rent Manager yet)'),
  ].filter(Boolean);
  return owed.length ? `Still to collect: ${owed.join(' and ')}.` : 'Paid in Rent Manager.';
}
