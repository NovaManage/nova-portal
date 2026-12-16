'use client';

import { useState } from 'react';
import { discardReply, draftReplyNow, sendReply } from '@/lib/leasing-autoreply-actions';
import type { UnitFact } from '@/lib/leasing-autoreply-core';
import { useRun } from '@/lib/useRun';
import { Alert, Badge, Button, Card, CardBody, CardHead, Disclosure, Field, fmtDateTime, fmtMoney, type Tone } from '@/components/ui';
import { plainError } from '@/lib/plain-error';

type Channel = 'email' | 'text';
export type AutoReply = {
  id: string; status: 'draft' | 'held' | 'sending' | 'sent' | 'discarded' | 'failed'; channel?: Channel | null; subject: string; body: string; flags: string[];
  /** Where an email reply goes: their email, or their Zillow relay (then it is a Zillow message). */
  to_email?: string | null;
  facts: { asked?: { unit: UnitFact | null; status: string; street: string | null; city: string | null; bedrooms: number | null;
      listing?: { community: boolean; name: string | null; beds_min: number | null; beds_max: number | null } | null };
    alternatives?: UnitFact[]; slots?: { start: string; words: string }[]; agent_name?: string | null;
    known?: { every_building: Record<string, string>; buildings: { street: string; facts: Record<string, string> }[] };
    conversation?: { who: 'them' | 'us' }[] } | null;
  drafted_at: string; sent_at: string | null; sent_auto: boolean; error: string | null;
};

const STATUS: Record<AutoReply['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Ready to send', tone: 'info' }, held: { label: 'Check before sending', tone: 'warn' }, sending: { label: 'Sending', tone: 'info' },
  sent: { label: 'Sent', tone: 'ok' }, discarded: { label: 'Set aside', tone: 'neutral' }, failed: { label: 'Not sent', tone: 'stop' },
};
const BY: Record<Channel, string> = { email: 'email', text: 'text' };

const beds = (n: number | null) => (n === null ? 'Size not known' : n === 0 ? 'Studio' : `${n} bed`);
const unitLine = (u: UnitFact) => [beds(u.bedrooms), u.bathrooms ? `${u.bathrooms} bath` : null, [u.street, u.city].filter(Boolean).join(', ') || u.name,
  // Rents are kept in cents; fmtMoney takes dollars.
  u.rent_cents !== null ? `${fmtMoney(u.rent_cents / 100, { whole: u.rent_cents % 100 === 0 })} a month` : null, u.available, u.count && u.count > 1 ? `${u.count} like it` : null,
  u.heat_included ? 'heat included' : null, u.parking, u.where === 'asked' ? null : u.miles !== null ? `${u.where}, ${u.miles} mi` : u.where]
  .filter(Boolean).join(' · ');

/**
 * The lead's reply (owner, Dec 10 2026: "Start with drafts that a person approves before anything sends on its
 * own"; Dec 14 2026: "a reply to text via text"): what it was made from (the unit or listing asked about, the
 * alternatives, the showing times, what the team confirmed about the buildings), why it is held when it is, and
 * the draft itself to change and send by email or text, signed by the person sending it. Once sent, it shows
 * what went, and a person may draft the next message in the conversation.
 */
export default function AutoReplyCard({ leadId, reply, canEdit, canDraft, channels, signature, emailOnZillow = false }: {
  leadId: string; reply: AutoReply | null; canEdit: boolean; canDraft: boolean; channels: Channel[]; signature: { html: string; text: string };
  /** The lead is reached by email only through their Zillow conversation: "Draft a reply on Zillow". */
  emailOnZillow?: boolean;
}) {
  const { run, busy } = useRun();
  const draftBy = (c?: Channel) => run(() => draftReplyNow(leadId, c));
  const by = (word: string, c: Channel) => (c === 'email' && emailOnZillow ? `${word} on Zillow` : `${word} by ${BY[c]}`);
  const choices = canEdit && canDraft && channels.length > 0;
  const draftButtons = (word: string) => !choices ? null : channels.length === 1
    ? <Button size="sm" busy={busy} onClick={() => draftBy(channels[0])}>{by(word, channels[0])}</Button>
    : <>{channels.map((c) => <Button key={c} size="sm" busy={busy} onClick={() => draftBy(c)}>{by(word, c)}</Button>)}</>;
  if (!reply) {
    if (!choices) return null;
    return (
      <Card>
        <CardHead title="Reply" level={2} sub="A draft answers what they asked from the conversation so far, says what is free, offers others like it and the agent’s free times. Nothing is sent until you send it."
          actions={draftButtons('Draft')} />
      </Card>
    );
  }
  // Keyed by the draft, so a new draft (or one written while the page was open) shows its own words at once.
  return <ReplyBody key={`${reply.id}:${reply.drafted_at}:${reply.status}`} reply={reply} canEdit={canEdit} signature={signature}
    again={reply.status === 'discarded' || reply.status === 'sent' ? draftButtons(reply.status === 'sent' ? 'Draft the next' : 'Draft again') : null} />;
}

function ReplyBody({ reply, canEdit, signature, again }: { reply: AutoReply; canEdit: boolean; signature: { html: string; text: string }; again: React.ReactNode }) {
  const { run, busy } = useRun();
  const [subject, setSubject] = useState(reply.subject ?? '');
  const [body, setBody] = useState(reply.body ?? '');
  const channel: Channel = reply.channel === 'text' ? 'text' : 'email';
  // An email to their Zillow relay lands in the Zillow conversation (Dec 16 2026): said as a Zillow reply.
  const zillow = channel === 'email' && /@convo\.zillow\.com$/i.test(reply.to_email ?? '');
  const open = canEdit && (reply.status === 'draft' || reply.status === 'held' || reply.status === 'failed');
  const st = STATUS[reply.status];
  const f = reply.facts ?? {};
  const l = f.asked?.listing;
  const asked = f.asked?.unit ? unitLine(f.asked.unit)
    : l?.community ? `${l.name ?? 'A listing'} (several buildings${l.beds_min !== null ? `, ${beds(l.beds_min).toLowerCase()} to ${beds(l.beds_max).toLowerCase()}` : ''})`
    : [f.asked?.street, f.asked?.city].filter(Boolean).join(', ') || 'No one unit';
  const known = f.known ? [...Object.entries(f.known.every_building).map(([k, v]) => `${k}: ${v}`),
    ...f.known.buildings.flatMap((b) => Object.entries(b.facts).map(([k, v]) => `${b.street}, ${k.toLowerCase()}: ${v}`))] : [];
  const length = channel === 'text' ? `${body.length + signature.text.length + 1} of 640 characters with the sign-off.` : undefined;
  return (
    <Card>
      <CardHead title={<>{channel === 'text' ? 'Text reply' : zillow ? 'Zillow reply' : 'Email reply'} <Badge tone={st.tone}>{st.label}</Badge></>} level={2} actions={again}
        sub={reply.status === 'sent' ? `Sent ${fmtDateTime(reply.sent_at)}${reply.sent_auto ? ' by itself' : ', approved by a person'}. It is on the timeline.`
          : reply.status === 'discarded' ? 'Set aside: nothing was sent.' : reply.status === 'sending' ? 'Being sent. If this stays, check the timeline before sending anything else.'
          : `Drafted ${fmtDateTime(reply.drafted_at)}${f.conversation?.some((c) => c.who === 'us') ? ', as the next message in the conversation' : ''}. Read it, change anything, and send it.`} />
      <CardBody>
        <div className="n-stack loose">
          {reply.status === 'failed' && reply.error && <Alert tone="stop" title="It wasn’t sent">{plainError(reply.error)}</Alert>}
          {reply.flags.length > 0 && reply.status !== 'sent' && <Alert tone="warn" title="Held for a person">
            <ul className="n-bullets">{reply.flags.map((x) => <li key={x}>{x}</li>)}</ul>
          </Alert>}
          <Disclosure summary="What it was made from">
            <div className="n-stack">
              <div><span className="n-strong">They asked about: </span>{asked}{f.asked && !l?.community && !f.asked.unit ? ` (${f.asked.status})` : ''}</div>
              <div className="n-strong">{l?.community ? 'Available now' : 'Offered instead'}</div>
              {f.alternatives?.length ? <ul className="n-bullets">{f.alternatives.map((u) => <li key={u.id}>{unitLine(u)}</li>)}</ul> : <p className="n-sub">No other offered unit matched.</p>}
              <div className="n-strong">Showing times{f.agent_name ? ` with ${f.agent_name}` : ''}</div>
              {f.slots?.length ? <ul className="n-bullets">{f.slots.map((s) => <li key={s.start}>{s.words}</li>)}</ul> : <p className="n-sub">None: the agent has no hours set, or no free time this week.</p>}
              <div className="n-strong">What the team confirmed</div>
              {known.length ? <ul className="n-bullets">{known.map((k) => <li key={k}>{k}</li>)}</ul>
                : <p className="n-sub">Nothing yet for these buildings: confirm what renters may be told on Units › What renters are told.</p>}
            </div>
          </Disclosure>
          {open ? <>
            {channel === 'email' && <Field label="Subject" htmlFor="ar-subject"><input id="ar-subject" className="n-input" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></Field>}
            <Field label={channel === 'text' ? 'The text' : 'The email'} htmlFor="ar-body"
              hint={channel === 'text' ? `Sent through Telebroad, ending “${signature.text}”. ${length}` : zillow ? 'Sent to their Zillow conversation; your signature, below, is added when it is sent.' : 'Your signature, below, is added when it is sent.'}>
              <textarea id="ar-body" className="n-textarea" rows={channel === 'text' ? 6 : 14} value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            {channel === 'email' && <iframe className="n-docframe sig" title="Your signature as the renter sees it" sandbox="" srcDoc={signature.html} />}
            <div className="n-row">
              <Button variant="primary" busy={busy} disabled={(channel === 'email' && !subject.trim()) || !body.trim()}
                onClick={() => run(() => sendReply(reply.id, subject, body))}>{channel === 'text' ? 'Send the text' : zillow ? 'Send on Zillow' : 'Send the email'}</Button>
              <Button busy={busy} onClick={() => run(() => discardReply(reply.id))}>Set it aside</Button>
            </div>
          </> : reply.status !== 'discarded' && <div className="n-quote">
            {reply.subject && <div className="n-quote-by">{reply.subject}</div>}
            <pre className="n-pre">{reply.body}</pre>
          </div>}
        </div>
      </CardBody>
    </Card>
  );
}
