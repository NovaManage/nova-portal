'use client';

import { useState } from 'react';
import type { LeasingSettings } from '@/lib/leasing-data';
import { AUTOREPLY_SOURCES, emailHtml, type Signer } from '@/lib/leasing-autoreply-core';
import { saveAutoReplySettings, saveSignature } from '@/lib/leasing-autoreply-actions';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Button, Card, CardBody, CardHead, DL, Field, PageSection, SettingRow, Switch, fmtDateTime } from '@/components/ui';

/**
 * Leasing setup › Automatic replies and Signature (owner, Dec 10 2026). Off by default: drafting first, a
 * person approving each one; sending on its own only once that is turned on too. The signature's preview
 * is the one every email from the portal ends with, signed by the lead's agent (here, the first agent).
 * Locked until the section's Edit is pressed, one section at a time, like the rest of Leasing setup.
 */
export default function AutoReplySetup({ settings, canEdit, edit, setEdit, sampleAgent, google, ai }: {
  settings: LeasingSettings; canEdit: boolean; edit: string | null; setEdit: (id: string | null) => void; sampleAgent: Signer | null; google: boolean; ai: boolean;
}) {
  const { run, busy } = useAct();
  const startA = { draft: settings.autoreply_draft, send: settings.autoreply_send, sources: settings.autoreply_sources };
  const startS = { closing: settings.signature_closing, company: settings.signature_company, phone: settings.signature_phone ?? '',
    website: settings.signature_website ?? '', email: settings.signature_email ?? '', address: settings.signature_address ?? '', fax: settings.signature_fax ?? '' };
  const [a, setA] = useState(startA);
  const [aWas, setAWas] = useState(startA);
  const [s, setS] = useState(startS);
  const [sWas, setSWas] = useState(startS);
  const open = (id: string) => canEdit && edit === id;
  const actions = (id: string, dirty: boolean, save: () => void, cancel: () => void) => (!canEdit ? null : edit === id
    ? <><Button size="sm" onClick={() => { cancel(); setEdit(null); }}>Cancel</Button><Button size="sm" variant="primary" busy={busy} disabled={!dirty} onClick={save}>Save</Button></>
    : <Button size="sm" disabled={edit !== null} onClick={() => setEdit(id)}>Edit</Button>);
  const saveA = () => run(() => saveAutoReplySettings(a)).then((r) => { if (r?.ok) { setAWas(a); setEdit(null); } });
  const saveS = () => run(() => saveSignature(s)).then((r) => { if (r?.ok) { setSWas(s); setEdit(null); } });
  // The email as a renter gets it: a sample line, then the signature with its logo (sent inside each email).
  const preview = emailHtml('Hi Jordan,\n\nThanks for reaching out. Here is when we can show you the apartment.', {
    signature_closing: s.closing, signature_company: s.company, signature_phone: s.phone || null, signature_website: s.website || null,
    signature_email: s.email || null, mailbox: settings.mailbox, signature_address: s.address || null, signature_fax: s.fax || null }, sampleAgent, '/nova-mark.png');
  const sourceWords = a.sources.length ? AUTOREPLY_SOURCES.filter((x) => a.sources.includes(x.key)).map((x) => x.label).join(', ') : 'None';
  const status = !a.draft ? 'Off: new leads are answered by people only.' : a.send ? 'On: new leads are answered by themselves when a reply passes every check.' : 'Drafts only: each new lead gets a draft for a person to read and send.';

  return (
    <>
      <PageSection id="autoreply" title="Automatic replies"
        sub="A first answer to each new lead in the team’s words: whether the unit is free, other offered units like it, and the agent’s next free showing times. Every fact comes from the portal; Claude only writes the words.">
        {(!google || !ai) && <Alert tone="warn" title="Replies can’t be sent yet">
          {!google ? 'The leasing inbox isn’t connected (GOOGLE_SERVICE_ACCOUNT_JSON in Vercel), so nothing can be sent from it.' : 'No Claude key is set on the server, so no draft can be written.'}
        </Alert>}
        <Card>
          <CardHead title="When a new lead comes in" level={3} actions={actions('autoreply', JSON.stringify(a) !== JSON.stringify(aWas), saveA, () => setA(aWas))} />
          <CardBody>
            {!open('autoreply') ? <DL items={[
              { label: 'Now', value: status },
              { label: 'Answered', value: `${sourceWords}. Only leads nobody has answered yet, from the last day: by text to one who texted or called, else by email.` },
              settings.autoreply_since && a.draft ? { label: 'Since', value: fmtDateTime(settings.autoreply_since) } : null,
              { label: 'Held for a person', value: 'A question only a person can answer, a price that isn’t in the portal, or wording the Fair Housing rules forbid.' },
            ]} /> : <div className="n-stack loose">
              <SettingRow title="Draft a reply to each new lead" hint="Shown on the lead’s page for a person to read, change and send. Leads that came in before this is turned on are left to people."
                control={<Switch label="Draft a reply to each new lead" on={a.draft} onChange={(on) => setA({ ...a, draft: on, send: on ? a.send : false })} />} />
              <SettingRow title="Send without approval" hint="A draft that passes every check goes at once, any hour. One that doesn’t waits for a person. A lead is never answered twice."
                control={<Switch label="Send without approval" on={a.send} disabled={!a.draft} onChange={(on) => setA({ ...a, send: on })} />} />
              <fieldset className="n-fieldset">
                <legend>Answer leads from</legend>
                <div className="n-checks">
                  {AUTOREPLY_SOURCES.map((x) => (
                    <label key={x.key} className="n-check"><input type="checkbox" checked={a.sources.includes(x.key)}
                      onChange={() => setA({ ...a, sources: a.sources.includes(x.key) ? a.sources.filter((k) => k !== x.key) : [...a.sources, x.key] })} /> {x.label}</label>
                  ))}
                </div>
              </fieldset>
            </div>}
          </CardBody>
        </Card>
      </PageSection>

      <PageSection id="signature" title="Signature" sub="Every email sent from the portal ends with it, laid out like the team’s own: signed by the person sending it, or by the lead’s agent when a reply goes by itself. A text ends with their first name and the company.">
        <Card>
          <CardHead title="The signature" level={3} actions={actions('signature', JSON.stringify(s) !== JSON.stringify(sWas), saveS, () => setS(sWas))} />
          <CardBody>
            <div className="n-stack loose">
              {open('signature') && <div className="n-form-grid">
                <Field label="Sign-off" htmlFor="sig-closing" optional hint="The line above the name.">
                  <input id="sig-closing" className="n-input" value={s.closing} maxLength={60} onChange={(e) => setS({ ...s, closing: e.target.value })} />
                </Field>
                <Field label="Company" htmlFor="sig-company">
                  <input id="sig-company" className="n-input" value={s.company} maxLength={100} onChange={(e) => setS({ ...s, company: e.target.value })} />
                </Field>
                <Field label="Phone" htmlFor="sig-phone" optional hint="The leasing line renters call.">
                  <input id="sig-phone" className="n-input" type="tel" value={s.phone} maxLength={30} onChange={(e) => setS({ ...s, phone: e.target.value })} />
                </Field>
                <Field label="Website" htmlFor="sig-web" optional>
                  <input id="sig-web" className="n-input" value={s.website} maxLength={200} onChange={(e) => setS({ ...s, website: e.target.value })} />
                </Field>
                <Field label="Office address" htmlFor="sig-address" optional hint="Links to the map.">
                  <input id="sig-address" className="n-input" value={s.address} maxLength={200} onChange={(e) => setS({ ...s, address: e.target.value })} />
                </Field>
                <Field label="Fax" htmlFor="sig-fax" optional>
                  <input id="sig-fax" className="n-input" type="tel" value={s.fax} maxLength={30} onChange={(e) => setS({ ...s, fax: e.target.value })} />
                </Field>
                <Field label="Email" htmlFor="sig-email" optional hint="Left empty, the leasing inbox, which is where replies come back.">
                  <input id="sig-email" className="n-input" type="email" value={s.email} placeholder={settings.mailbox ?? undefined} maxLength={320}
                    onChange={(e) => setS({ ...s, email: e.target.value })} />
                </Field>
              </div>}
              <Field label="How it looks" hint={sampleAgent?.name ? `With ${sampleAgent.name}’s name, title and extension (Agents, below); each email carries its sender’s, or the lead’s agent’s when it goes by itself.` : 'With the agent’s name in place of “The leasing team” once agents are added.'}>
                <iframe className="n-docframe sig" title="The signature as a renter sees it" sandbox="" srcDoc={preview} />
              </Field>
            </div>
          </CardBody>
        </Card>
      </PageSection>
    </>
  );
}
