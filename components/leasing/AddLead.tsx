'use client';

import { useState } from 'react';
import { addLead } from '@/lib/leasing-actions';
import { MANUAL_SOURCES, SOURCE_IS_CONTACT, type Source } from '@/lib/leasing-core';
import { useRun } from '@/lib/useRun';
import { Alert, Button, Drawer, Field } from '@/components/ui';

export type Choice = { id: string; name: string; /** From the Rent Manager property down to this one (lib/property-foundation.ts). */ path?: string[] };
export type AgentChoice = { id: string; name: string; property_ids: string[]; hours?: import('@/lib/leasing-contacts-core').Hours };

/** What each way in means for the lead, said under its choice. */
const HINT: Partial<Record<Source, string>> = {
  phone: 'They called us',
  text: 'They texted us',
  email: 'Not through Zillow',
  walk_in: 'Came to the office',
  referral: 'Sent by someone',
  other_site: 'Facebook, Apartments.com…',
  other: 'Anything else',
};

/**
 * Add a lead by hand (the leasing team's ask, Dec 4 2026): a call, a text, an email, a walk-in or
 * another site. A name, a phone or an email is enough to start. If an open lead for the same property
 * already has the phone or email, it says so and offers that lead, or adding this one anyway.
 */
export default function AddLead({ agents, properties, onClose, onAdded }: {
  agents: AgentChoice[]; properties: Choice[]; onClose: () => void; onAdded: (id: string) => void;
}) {
  const { run, busy } = useRun();
  const [source, setSource] = useState<Source>('phone');
  const [detail, setDetail] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [property, setProperty] = useState('');
  const [agent, setAgent] = useState('');
  const [message, setMessage] = useState('');
  const [when, setWhen] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [same, setSame] = useState<{ id: string; name: string | null } | null>(null);

  // The agents who cover the property, or a property it is part of, first; anyone else after them.
  const covering = property ? agents.filter((a) => a.property_ids.some((x) => (properties.find((c) => c.id === property)?.path ?? [property!]).includes(x))) : [];
  const others = agents.filter((a) => !covering.includes(a));

  const save = async (anyway = false) => {
    setError(null);
    // A lead like it already: said here, with "Add this one anyway", not in a toast (a `field` error); any other
    // refusal is the toast's, in plain words (lib/useRun).
    const r = await run(async () => {
      const a = await addLead({
        source, source_detail: detail, name, phone, email, property_id: property || null, agent_id: agent || null,
        message, received_at: when ? new Date(when).toISOString() : null, anyway,
      });
      return a.ok === false && a.same ? { ...a, field: 'same' } : a;
    }) as Awaited<ReturnType<typeof addLead>>;
    if (r.ok === false) { if (r.same) { setError(r.error); setSame(r.same); } return; }
    if (r.id) onAdded(r.id);
  };

  return (
    <Drawer title="Add a lead" context="Leasing" onClose={onClose}
      note={SOURCE_IS_CONTACT[source] ? 'It starts as Contacted: you already spoke.' : 'It starts as New, waiting for a first answer.'}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => save(false)}>Add the lead</Button>
      </>}>
      <div className="n-stack loose">
        {error && <Alert tone={same ? 'warn' : 'stop'} title={error}
          action={same ? { href: `/leasing/leads/${same.id}`, label: `Open ${same.name ?? 'that lead'}` } : undefined}>
          {same && <Button size="sm" busy={busy} onClick={() => save(true)}>Add this one anyway</Button>}
        </Alert>}
        <fieldset className="n-choices">
          <legend>How they reached us</legend>
          {MANUAL_SOURCES.map((s) => (
            <label key={s.key} className="n-choice">
              <span><input type="radio" name="lead-source" checked={source === s.key} onChange={() => setSource(s.key)} />{s.label}</span>
              <small>{HINT[s.key]}</small>
            </label>
          ))}
        </fieldset>
        {(source === 'other_site' || source === 'referral' || source === 'other') && (
          <Field label={source === 'referral' ? 'Who sent them' : source === 'other_site' ? 'Which site' : 'Where from'} htmlFor="lead-detail" optional>
            <input id="lead-detail" className="n-input" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={200} />
          </Field>
        )}
        <Field label="Name" htmlFor="lead-name" optional>
          <input id="lead-name" className="n-input" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <div className="n-form-grid">
          <Field label="Phone" htmlFor="lead-phone" optional hint="Ten digits.">
            <input id="lead-phone" className="n-input" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Email" htmlFor="lead-email" optional>
            <input id="lead-email" className="n-input" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        <div className="n-form-grid">
          <Field label="Property" htmlFor="lead-property" optional hint="Leave it empty if they haven’t said which.">
            <select id="lead-property" className="n-select" value={property} onChange={(e) => { setProperty(e.target.value); setAgent(''); }}>
              <option value="">Not chosen yet</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Agent" htmlFor="lead-agent" optional>
            <select id="lead-agent" className="n-select" value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="">Nobody yet</option>
              {covering.length > 0 && <optgroup label="Covers this property">{covering.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
              {others.length > 0 && <optgroup label={covering.length ? 'Other agents' : 'Agents'}>{others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
            </select>
          </Field>
        </div>
        <Field label="What they asked or said" htmlFor="lead-message" optional hint="Bedrooms, budget, move-in date, pets: whatever they told you.">
          <textarea id="lead-message" className="n-textarea" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} />
        </Field>
        <Field label="When it came in" htmlFor="lead-when" optional hint="Leave it empty for now.">
          <input id="lead-when" className="n-input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}
