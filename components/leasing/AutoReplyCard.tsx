'use client';

import { useState } from 'react';
import { discardReply, draftReplyNow, sendReply } from '@/lib/leasing-autoreply-actions';
import type { UnitFact } from '@/lib/leasing-autoreply-core';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Badge, Button, Card, CardBody, CardHead, Disclosure, Field, fmtDateTime, fmtMoney, type Tone } from '@/components/ui';

export type AutoReply = {
  id: string; status: 'draft' | 'held' | 'sending' | 'sent' | 'discarded' | 'failed'; subject: string; body: string; flags: string[];
  facts: { asked?: { unit: UnitFact | null; status: string; street: string | null; city: string | null; bedrooms: number | null };
    alternatives?: UnitFact[]; slots?: { start: string; words: string }[]; agent_name?: string | null } | null;
  drafted_at: string; sent_at: string | null; sent_auto: boolean; error: string | null;
};

const STATUS: Record<AutoReply['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Ready to send', tone: 'info' }, held: { label: 'Check before sending', tone: 'warn' }, sending: { label: 'Sending', tone: 'info' },
  sent: { label: 'Sent', tone: 'ok' }, discarded: { label: 'Set aside', tone: 'neutral' }, failed: { label: 'Not sent', tone: 'stop' },
};

const beds = (n: number | null) => (n === null ? 'Size not known' : n === 0 ? 'Studio' : `${n} bed`);
const unitLine = (u: UnitFact) => [beds(u.bedrooms), u.bathrooms ? `${u.bathrooms} bath` : null, [u.street, u.city].filter(Boolean).join(', ') || u.name,
  u.rent_cents !== null ? `${fmtMoney(u.rent_cents)} a month` : null, u.available, u.where === 'asked' ? null : u.miles !== null ? `${u.where}, ${u.miles} mi` : u.where]
  .filter(Boolean).join(' · ');

/**
 * The lead's automatic reply (owner, Dec 10 2026: "Start with drafts that a person approves before anything
 * sends on its own"): what it was made from (the unit asked about, the alternatives, the showing times),
 * why it is held when it is, and the draft itself to change and send, signed with Leasing setup's signature.
 * Sent once: after that it shows what went and when.
 */
export default function AutoReplyCard({ leadId, reply, canEdit, canDraft, signature }: { leadId: string; reply: AutoReply | null; canEdit: boolean; canDraft: boolean; signature: string }) {
  const { run, busy } = useAct();
  const [subject, setSubject] = useState(reply?.subject ?? '');
  const [body, setBody] = useState(reply?.body ?? '');
  if (!reply) {
    if (!canEdit || !canDraft) return null;
    return (
      <Card>
        <CardHead title="Automatic reply" level={2} sub="None drafted for this lead. A draft says whether the unit is free, offers others like it and the agent’s free times; nothing is sent until you send it."
          actions={<Button size="sm" busy={busy} onClick={() => run(() => draftReplyNow(leadId))}>Draft a reply</Button>} />
      </Card>
    );
  }
  const open = canEdit && (reply.status === 'draft' || reply.status === 'held' || reply.status === 'failed');
  const st = STATUS[reply.status];
  const f = reply.facts ?? {};
  return (
    <Card>
      <CardHead title={<>Automatic reply <Badge tone={st.tone}>{st.label}</Badge></>} level={2}
        actions={reply.status === 'discarded' && canEdit && canDraft ? <Button size="sm" busy={busy} onClick={() => run(() => draftReplyNow(leadId))}>Draft again</Button> : null}
        sub={reply.status === 'sent' ? `Sent ${fmtDateTime(reply.sent_at)}${reply.sent_auto ? ' by itself' : ', approved by a person'}. It is on the timeline.`
          : reply.status === 'discarded' ? 'Set aside: nothing was sent.' : reply.status === 'sending' ? 'Being sent. If this stays, check the timeline before sending anything else.'
          : `Drafted ${fmtDateTime(reply.drafted_at)}. Read it, change anything, and send it.`} />
      <CardBody>
        <div className="n-stack loose">
          {reply.status === 'failed' && reply.error && <Alert tone="stop" title="It wasn’t sent">{reply.error}</Alert>}
          {reply.flags.length > 0 && reply.status !== 'sent' && <Alert tone="warn" title="Held for a person">
            <ul className="n-bullets">{reply.flags.map((x) => <li key={x}>{x}</li>)}</ul>
          </Alert>}
          <Disclosure summary="What it was made from">
            <div className="n-stack">
              <div><span className="n-strong">They asked about: </span>{f.asked?.unit ? unitLine(f.asked.unit)
                : [f.asked?.street, f.asked?.city].filter(Boolean).join(', ') || 'No one unit'}{f.asked ? ` (${f.asked.status})` : ''}</div>
              <div className="n-strong">Offered instead</div>
              {f.alternatives?.length ? <ul className="n-bullets">{f.alternatives.map((u) => <li key={u.id}>{unitLine(u)}</li>)}</ul> : <p className="n-sub">No other offered unit matched.</p>}
              <div className="n-strong">Showing times{f.agent_name ? ` with ${f.agent_name}` : ''}</div>
              {f.slots?.length ? <ul className="n-bullets">{f.slots.map((s) => <li key={s.start}>{s.words}</li>)}</ul> : <p className="n-sub">None: the agent has no hours set, or no free time this week.</p>}
            </div>
          </Disclosure>
          {open ? <>
            <Field label="Subject" htmlFor="ar-subject"><input id="ar-subject" className="n-input" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></Field>
            <Field label="The email" htmlFor="ar-body" hint="The signature below is added when it is sent.">
              <textarea id="ar-body" className="n-textarea" rows={14} value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            <div className="n-quote"><pre className="n-pre">{signature}</pre></div>
            <div className="n-row">
              <Button variant="primary" busy={busy} disabled={!subject.trim() || !body.trim()} onClick={() => run(() => sendReply(reply.id, subject, body))}>Send it</Button>
              <Button busy={busy} onClick={() => run(() => discardReply(reply.id))}>Set it aside</Button>
            </div>
          </> : reply.status !== 'discarded' && <div className="n-quote">
            <div className="n-quote-by">{reply.subject}</div>
            <pre className="n-pre">{reply.body}</pre>
          </div>}
        </div>
      </CardBody>
    </Card>
  );
}
