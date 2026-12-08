'use client';

import { useState } from 'react';
import type { LeadEvent, LeadRm, LeadRow, Showing, UnitChoice } from '@/lib/leasing-data';
import { ShowingActions, ShowingDrawer, ShowingLine } from '@/components/leasing/Showings';
import {
  EVENT_LABEL, NOTED, fmtPhone, fmtWait, minutesBetween, SOURCE_LABEL, STAGE_LABEL, STAGE_TONE, type EventKind, type Stage,
} from '@/lib/leasing-core';
import { assignAgent, logContact, markAnswered, saveLeadDetails, sendLeadEmail, sendLeadText, setStage } from '@/lib/leasing-actions';
import { useAct } from '@/components/leasing/useAct';
import { wholeEmail, type WholeEmail } from '@/lib/leasing-email-actions';
import { JOURNEY, emailGist, formatEmail, nextStep, nyDay, textShown } from '@/lib/leasing-contacts-core';
import { setShowingStatus } from '@/lib/leasing-showing-actions';
import type { AgentChoice, Choice } from '@/components/leasing/AddLead';
import {
  Alert, Attention, Badge, Button, Card, CardBody, CardHead, DL, Detail, Dialog, Disclosure, Field, Journey, LinkButton, Page, PageHead, Seg, TextButton, Timeline,
  type JourneyStep,
  fmtDate, fmtDateTime, plural,
} from '@/components/ui';

/**
 * One lead, on the detail template: what they asked and the timeline on the left; on the right what
 * needs attention, the agent and the details. The stage is never picked by hand (owner, Dec 7 2026: "if it
 * takes you through the whole process than there shouldn't be an option to change the status"): logging a
 * contact, booking, marking a showing and Rent Manager move it; only Mark lost (with a reason from setup's
 * list) and Bring it back are asked for, on What's next.
 */
export default function LeadView({ lead, events, canEdit, agents, properties, lostReasons, targetMin, showings, rm, units, showingMinutes, telebroadLink, telebroadTextLink }: {
  telebroadLink: string | null;
  /** Where a text conversation opens in Telebroad (Leasing setup), with {phone} and {line}. */
  telebroadTextLink: string | null;
  lead: LeadRow; events: LeadEvent[]; canEdit: boolean; agents: AgentChoice[]; properties: Choice[]; lostReasons: string[]; targetMin: number;
  showings: Showing[]; rm: LeadRm | null; units: UnitChoice[]; showingMinutes: number;
}) {
  const [booking, setBooking] = useState<Showing | 'new' | null>(null);
  const upcoming = showings.filter((s) => s.status === 'booked');
  const { run, busy } = useAct();
  // Calls, texts and emails come onto the timeline by themselves; only a visit or a note is written here (owner, Dec 8 2026).
  const [kind, setKind] = useState<EventKind>('note');
  const [writing, setWriting] = useState<'text' | 'email' | null>(null);
  const [body, setBody] = useState('');
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState({ name: lead.name ?? '', phone: lead.phone ? fmtPhone(lead.phone) : '', email: lead.email ?? '', property_id: lead.property_id ?? '' });

  const who = lead.name ?? (lead.phone ? fmtPhone(lead.phone) : lead.email) ?? 'No name given';
  const now = new Date();
  const waited = lead.first_contact_at ? minutesBetween(lead.received_at, lead.first_contact_at) : minutesBetween(lead.received_at, now);
  const attention = [
    lead.stage === 'new' && { title: `Waiting ${fmtWait(waited)} for a first answer`, line: 'Call, text or email them from What’s next, or answer in Zillow.', tone: waited > targetMin ? 'stop' as const : 'warn' as const },
    lead.waiting_since && { title: 'They wrote again in Zillow', line: `Since ${fmtDateTime(lead.waiting_since)}. Answer, then mark it answered.`, tone: 'warn' as const },
    !lead.property_id && { title: 'No property yet', line: lead.listing_name ? 'Tie the listing to its property in Leasing setup, or choose one in the details.' : 'Choose the property in the details.', tone: 'warn' as const },
  ].filter(Boolean) as Array<{ title: string; line: string; tone: 'stop' | 'warn' }>;

  const log = () => run(() => logContact(lead.id, kind, body)).then((r) => { if (r?.ok) setBody(''); });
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
          <NextStepCard lead={lead} events={events} showings={showings} canEdit={canEdit}
            onBook={() => setBooking('new')} onMove={(sh) => setBooking(sh)} onWrite={setWriting}
            onLose={() => setLosing(true)} />
          {writing && <WriteDialog lead={lead} how={writing} onClose={() => setWriting(null)} />}
          <Card aria-label="What they asked">
            <CardHead title="What they asked" sub={lead.listing_name ? `On Zillow: ${lead.listing_name}` : undefined}
              actions={lead.conversation_url ? <a className="n-link arrow" href={lead.conversation_url} target="_blank" rel="noreferrer">Open in Zillow</a> : null} />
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
        : mail && 'error' in mail ? <Alert tone="warn" title={mail.error} />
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
function NextStepCard({ lead, events, showings, canEdit, onBook, onMove, onWrite, onLose }: {
  lead: LeadRow; events: LeadEvent[]; showings: Showing[]; canEdit: boolean;
  onBook: () => void; onMove: (s: Showing) => void; onWrite: (how: 'text' | 'email') => void; onLose: () => void;
}) {
  const { run, busy } = useAct();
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
      about: state === 'now' ? step.line : ['applied', 'approved', 'moved'].includes(j.key) && state === 'ahead' ? 'From Rent Manager.' : undefined };
  });
  const booked = showings.filter((s) => s.status === 'booked').sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const past = booked.find((s) => Date.parse(s.starts_at) <= +now + 30 * 60_000);
  const tel = lead.phone ? `+1${lead.phone}` : null;
  const open = lead.stage !== 'lost' && lead.stage !== 'moved';
  const answering = open && (step.key === 'answer' || step.key === 'reply');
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
              {lead.conversation_url && <LinkButton href={lead.conversation_url} size="sm" target="_blank" rel="noreferrer">Answer in Zillow</LinkButton>}
            </div>
            {(!tel || !lead.email) && <p className="n-sub">{!tel && !lead.email ? 'No phone or email yet: add them in the details to call, text or email.'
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
            <Button size="sm" variant="ghost" onClick={onLose}>Mark lost</Button>
          </div>}
        </div>
      </CardBody>
    </Card>
  );
}

/** A text through Telebroad or an email from the leasing inbox, written here and sent at once. */
function WriteDialog({ lead, how, onClose }: { lead: LeadRow; how: 'text' | 'email'; onClose: () => void }) {
  const { run, busy } = useAct();
  const [subject, setSubject] = useState(lead.listing_name || lead.property_name ? `About ${lead.listing_name ?? lead.property_name}` : '');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setError(null);
    const r = await run(() => (how === 'text' ? sendLeadText(lead.id, body) : sendLeadEmail(lead.id, subject, body)));
    if (r?.ok) onClose(); else if (r && r.ok === false) setError(r.error);
  };
  const to = how === 'text' ? fmtPhone(lead.phone) : lead.email;
  return (
    <Dialog title={how === 'text' ? `Text ${to}` : `Email ${to}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={send}>{how === 'text' ? 'Send the text' : 'Send the email'}</Button></>}>
      <div className="n-stack">
        {error && <Alert tone="stop" title={error} />}
        <p className="n-sub">{how === 'text' ? 'Sent through Telebroad from the leasing line. Their answer comes onto the timeline.'
          : 'Sent from the leasing inbox. Their answer comes back there and onto the timeline.'}</p>
        {how === 'email' && <Field label="Subject" htmlFor="w-subject"><input id="w-subject" className="n-input" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></Field>}
        <Field label={how === 'text' ? 'The text' : 'The email'} htmlFor="w-body" hint={how === 'text' ? `${body.length} of 1,000 characters` : undefined}>
          <textarea id="w-body" className="n-textarea" rows={how === 'text' ? 4 : 8} value={body} maxLength={how === 'text' ? 1000 : 10_000} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
