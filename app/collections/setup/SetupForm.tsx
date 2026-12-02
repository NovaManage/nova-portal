'use client';

import { sectionOf } from '@/lib/collections-settings-sections';
import { Suspense, use, useEffect, useId, useRef, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/client';
import { useAct } from '@/components/collections/useAct';
import { saveSettings, savePmContacts, testTelebroad } from '@/lib/collections-actions';
import type { CollectionsSettings } from '@/lib/collections';
import { Badge, Button, Card, Chip, CardBody, CardHead, DataTable, DropZone, Field, Footnote, Joined, SaveBar, Skeleton, Switch, Tabs, type Column } from '@/components/ui';

type Loc = { id: number; name: string };
type RmNames = { locations: Loc[]; properties: { key: string; loc: number; name: string }[] };
type Part = 'settings' | 'testing' | 'import';

/** The settings' cards, each with an address of its own (old links to #timeline, #people… still land on it). */
const CARDS = ['timeline', 'people', 'review', 'payments', 'letters', 'rm', 'phone', 'automation', 'pms'];

/** Waits for the names read from Rent Manager; the rest of Setup does not. */
function FromRm({ p, children }: { p: Promise<RmNames>; children: (d: RmNames) => React.ReactNode }) {
  return <>{children(use(p))}</>;
}
const Pulling = () => <span className="n-sub" role="status">Reading the names from Rent Manager…</span>;

/**
 * Collections setup: the days, the people and the rules the module runs on, as one form
 * with one Save; then the testing tools and the sheet import, which act on their own.
 */
export default function SetupForm({ s, pms, contacts, edits, rm, testing, sheet }: {
  s: CollectionsSettings; pms: string[]; contacts: any[]; rm: Promise<RmNames>;
  /** The sections this person may change (Collections setup's parts; lib/collections-settings-sections). */
  edits: string[];
  /** Sections that keep their own state and save on their own. */
  testing?: React.ReactNode; sheet?: React.ReactNode;
}) {
  const { run, busy } = useAct();
  const tb = useAct();
  // Each section is its own part: a field is editable only when its section is (owner, Nov 2026).
  const may = (k: string) => { const sec = sectionOf(k); return !!sec && edits.includes(sec); };
  const canEdit = edits.length > 0;
  const id = useId();
  const [part, setPart] = useState<Part>('settings');
  useEffect(() => {
    const h = window.location.hash.slice(1);
    if (h === 'testing' || h === 'import') setPart(h);
    else if (CARDS.includes(h)) setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: 'start' }), 50);
  }, []);
  const go = (p: Part) => { setPart(p); try { history.replaceState(null, '', p === 'settings' ? window.location.pathname : `#${p}`); } catch { /* fine */ } };
  const [initial, setInitial] = useState<CollectionsSettings>({ ...s });
  const [v, setV] = useState<CollectionsSettings>({ ...s });
  const set = <K extends keyof CollectionsSettings>(k: K, val: CollectionsSettings[K]) => setV((x) => ({ ...x, [k]: val }));

  // PM contacts are part of the one form: one Save button for everything.
  const pm0 = Object.fromEntries(pms.map((n) => { const c = contacts.find((x) => x.manager_name === n);
    return [n, { email: c?.email ?? '', phone: c?.phone ?? '' }]; })) as Record<string, { email: string; phone: string }>;
  const [pmInitial, setPmInitial] = useState(pm0);
  const [pmv, setPmv] = useState(pm0);
  const pmChanged = pms.filter((n) => pmv[n]?.email !== pmInitial[n]?.email || pmv[n]?.phone !== pmInitial[n]?.phone);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial) || pmChanged.length > 0;

  /** Saves the settings (and any changed PM details); `next` saves a change at once, e.g. an added marshal. */
  const save = (next: CollectionsSettings = v) => {
    const fd = new FormData();
    for (const [k, val] of Object.entries(next)) {
      if (Array.isArray(val)) fd.set(k, val.join(','));
      else if (val && typeof val === 'object') fd.set(k, JSON.stringify(val));
      else if (typeof val === 'boolean') { if (val) fd.set(k, 'on'); }
      else fd.set(k, val == null ? '' : String(val));
    }
    const changed = pmChanged.map((n) => ({ name: n, email: pmv[n].email, phone: pmv[n].phone }));
    // Once saved, what is on screen is the saved state: the bar goes away.
    return run(async () => {
      const r = await saveSettings(fd);
      if (!r.ok || !changed.length) return r;
      return savePmContacts(changed);
    }).then((ok) => { if (ok) { setInitial({ ...next }); setV({ ...next }); setPmInitial({ ...pmv }); } return ok; });
  };

  const num = (k: keyof CollectionsSettings, label: string, unit: string, hint: string, min = 0, max = 365) => (
    <Field label={label} hint={hint} htmlFor={`${id}-${String(k)}`}>
      <span className="n-affix">
        <input id={`${id}-${String(k)}`} className="n-input" type="number" min={min} max={max} value={String(v[k] ?? '')} disabled={!may(String(k))}
          onChange={(e) => set(k, (e.target.value === '' ? '' : Number(e.target.value)) as any)} />
        <span>{unit}</span>
      </span>
    </Field>
  );
  const text = (k: keyof CollectionsSettings, label: string, hint: string, ph = '') => (
    <Field label={label} hint={hint} htmlFor={`${id}-${String(k)}`}>
      <input id={`${id}-${String(k)}`} className="n-input" value={String(v[k] ?? '')} placeholder={ph} disabled={!may(String(k))} onChange={(e) => set(k, e.target.value as any)} />
    </Field>
  );
  const lp = { ...(v.letter_profiles?.default ?? {}) } as any;
  const setP = (k: string, val: string) => set('letter_profiles', { ...(v.letter_profiles ?? {}), default: { ...lp, [k]: val } });
  const ptext = (k: string, label: string, hint: string, ph: string) => (
    <Field label={label} hint={hint} htmlFor={`${id}-lp-${k}`}>
      <input id={`${id}-lp-${k}`} className="n-input" value={lp[k] ?? ''} disabled={!may('letter_profiles')} placeholder={ph} onChange={(e) => setP(k, e.target.value)} />
    </Field>
  );

  return (
    <div className="n-stack loose">
      <Tabs label="Setup" idPrefix="setup" value={part} onChange={go}
        items={[{ key: 'settings', label: 'Settings' }, { key: 'testing', label: 'Testing and emails' }, { key: 'import', label: 'Sheet import' }]} />

      {part === 'settings' && <div className="n-form-page n-form-cols" role="tabpanel" id="setup-panel-settings" aria-labelledby="setup-settings">
        {!canEdit ? <Footnote>You can see the settings but not change them.</Footnote>
          : edits.length < 5 && <Footnote>You can change only the sections whose fields are open; the rest you can see but not change.</Footnote>}
        <SetCard id="timeline" title="Timeline" sub="The days the process runs on. A change applies to every open case from its next read.">
          <div className="n-form-grid">
            {num('review_day', 'Review day', 'of the month', 'The day Rent Manager is read for the review. On a weekend it moves to the Monday after; the Section 8 run is the weekday after the review.', 1, 28)}
            <Field label="A Friday review day" hint="On: a review day that falls on a Friday moves to the Monday after, as a weekend one does. Off: the review runs on the Friday.">
              <Switch label="Move to Monday" on={v.review_friday_to_monday !== false} disabled={!may('review_friday_to_monday')} onChange={(x) => set('review_friday_to_monday', x)} /></Field>
            {num('quit_days', 'Quit date', 'days after issue', 'From the NTQ issue date, as the NTQ template prints it.', 1, 120)}
            {num('prequit_days', 'PM calls start', 'days before quit', 'When the call list goes to the PM supervisor.', 0, 20)}
            {num('validity_days', 'NTQ good for', 'days', 'From service. After this the NTQ cannot be used.', 10, 365)}
            {num('reinstatement_wait_days', 'Wait after reinstatement', 'days', 'Before a new NTQ can go out.', 0, 90)}
          </div>
        </SetCard>

        <SetCard id="people" title="People" sub="Who gets what. Separate several addresses with commas.">
          {text('lead_email', 'Collections lead', 'The review-ready email and the daily to-do.', 'name@novamanage.com')}
          {text('supervisor_email', 'PM supervisor', 'The pre-quit call list.', 'name@novamanage.com')}
          {text('attorney_email', 'Attorney', 'Used by “Email the attorney”.', 'attorney@firm.com')}
        </SetCard>

        <SetCard id="review" title="What is reviewed" sub="Who lands on the 15th’s list.">
          <div className="n-form-grid">
            {num('min_balance', 'Smallest balance', 'dollars', 'Never list a tenant owing less than this, whatever the rent.', 0, 100000)}
            {num('paid_threshold', 'Paid this month, but owes', 'dollars', 'Over this, NTQ is suggested; this much or less, Wait.', 0, 100000)}
          </div>
          <Field label="Charge codes left out" hint="Section 8 charges, reviewed separately at month end.">
            <Chips value={v.excluded_codes} disabled={!may('excluded_codes')} upper onChange={(x) => set('excluded_codes', x)} placeholder="Add a code" label="charge code" /></Field>
          <Field label="Properties left out" hint="Never listed on the 15th, such as the management company’s own property.">
            <Suspense fallback={<Pulling />}><FromRm p={rm}>{({ locations, properties }) => <div className="n-stack tight">
              <div className="n-chips">
                {(v.excluded_properties ?? []).map((k) => {
                  const p = properties.find((x) => x.key === k);
                  const loc = locations.find((l) => String(l.id) === k.split(':')[0])?.name;
                  return <Chip key={k} removeLabel={`Stop leaving out ${p?.name ?? 'this property'}`}
                    onRemove={may('excluded_properties') ? () => set('excluded_properties', v.excluded_properties.filter((x) => x !== k)) : undefined}>{p?.name ?? `Property ${k.split(':')[1]}`}{loc ? `\u00a0· ${loc}` : ''}</Chip>;
                })}
                {!(v.excluded_properties ?? []).length && <span className="n-sub">None left out.</span>}
              </div>
              {may('excluded_properties') && <select className="n-select" value="" aria-label="Leave out a property" onChange={(e) => e.target.value && set('excluded_properties', [...(v.excluded_properties ?? []), e.target.value])}>
                <option value="">Leave out a property…</option>
                {locations.map((l) => <optgroup key={l.id} label={l.name}>
                  {properties.filter((p) => p.loc === l.id && !(v.excluded_properties ?? []).includes(p.key)).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                </optgroup>)}
              </select>}
            </div>}</FromRm></Suspense>
          </Field>
          <Field label="Locations" hint="The Rent Manager locations collections reads.">
            <Suspense fallback={<Pulling />}><FromRm p={rm}>{({ locations }) => <div className="n-grid c2">{locations.map((l) => (
              <label key={l.id} className="n-check">
                <input type="checkbox" disabled={!may('location_ids')} checked={v.location_ids.includes(l.id)}
                  onChange={(e) => set('location_ids', e.target.checked ? [...v.location_ids, l.id].sort((a, b) => a - b) : v.location_ids.filter((x) => x !== l.id))} />
                {l.name}</label>))}</div>}</FromRm></Suspense>
          </Field>
        </SetCard>

        <SetCard id="payments" title="Online payments" sub="Which payments the allocation check looks at.">
          <Field label="Online payment types" hint="A payment whose reference contains one of these is checked.">
            <Chips value={v.online_refs} disabled={!may('online_refs')} onChange={(x) => set('online_refs', x)} placeholder="Add a type" label="payment type" /></Field>
          {num('alloc_lookback_days', 'Look back', 'days', 'Also check payments made this many days before the 1st (each against its own month).', 0, 31)}
          <Field label="Fix automatically" hint="Every morning, after the check, write each fix to Rent Manager. Off: fixes wait in “To fix” for a person.">
            <Switch label="Fix automatically" on={v.alloc_auto_fix} disabled={!may('alloc_auto_fix')} onChange={(x) => set('alloc_auto_fix', x)} /></Field>
        </SetCard>

        <SetCard id="letters" title="Letters" sub="The portal makes the NTQ the way Rent Manager’s NTQ template does, with the letterhead of the last NTQ Rent Manager printed in that location. These lines are filled in on it.">
          {ptext('signer', 'Signed by', 'The line under the landlord’s signature.', 'Name | Title')}
          <Field label="State marshal, by city" hint="The marshal who serves the unit’s city is printed on the return of service. Adding or removing a city saves at once.">
            <CityMarshals value={lp.by_city ?? {}} emails={lp.marshal_emails ?? {}} disabled={!may('letter_profiles')}
              onChange={(x, emails, now) => {
                const next = { ...v, letter_profiles: { ...(v.letter_profiles ?? {}), default: { ...lp, by_city: x, marshal_emails: emails } } };
                if (now) save(next); else setV(next);
              }} /></Field>
          <div className="n-form-grid">
            {ptext('marshal', 'Any other city', 'Used when the city is not in the list above.', 'Name, State Marshal')}
            {ptext('dated_at', 'Dated at', '“Dated at ___, Connecticut”.', 'Hartford')}
          </div>
          <Field label="Right to Counsel notice" hint="A PDF added after every NTQ the portal makes (English and Spanish).">
            <RtcUpload path={v.right_to_counsel_path} disabled={!may('right_to_counsel_path')} onDone={(p) => set('right_to_counsel_path', p)} /></Field>
        </SetCard>

        <SetCard id="rm" title="Rent Manager" sub="Names as they appear in Rent Manager.">
          <div className="n-form-grid">
            {text('ntq_template_name', 'NTQ letter template', 'Its letterhead is copied onto the NTQ the portal makes.')}
            {text('reinstatement_template_name', 'Reinstatement letter template', 'Printed from the tenant in Rent Manager, emailed by the PM.')}
          </div>
          {text('rm_tenant_url', 'Link to a tenant', 'Open any tenant in Rent Manager in your browser, copy the address, and put {tenantId} where that tenant’s number is (and {locationId} for the location, if it is in the address). The portal then links every tenant to Rent Manager.', 'https://…{tenantId}…')}
          {num('ntq_fee', 'NTQ fee', 'dollars', 'Posted when the NTQ is issued from the portal.', 0, 1000)}
          <Field label="Open in the right location" hint="Every Rent Manager link from the portal carries the tenant’s location. With this Chrome helper installed, Rent Manager switches to that location first, whatever location you were in.">
            <div className="n-stack tight">
              <div><a className="n-btn" href="/nova-rm-location-links.zip" download>Download the location helper</a></div>
              <ol className="n-sub">
                <li>Unzip it.</li>
                <li>In Chrome open <code>chrome://extensions</code> and switch on <b>Developer mode</b> (top right).</li>
                <li><b>Load unpacked</b>, then choose the unzipped folder. Rent Manager links from the portal now open in the right location.</li>
              </ol>
              <Footnote>For all staff: force-install it from the Google Workspace Admin console (Devices, Chrome, Apps and extensions). Locations: <Joined items={['1 Tucker Pond', '3 Nova South', '12 Carriage – Regency', '14 Hartford Towers', '15 Marshall/Orange/Carpenter/Imlay/Maple/Laurel', '16 Garden', '17 SBM Portfolio.']} /></Footnote>
            </div>
          </Field>
        </SetCard>

        <SetCard id="phone" title="Phone calls" sub="Calls with each tenant are read from Telebroad with the API key stored in Vercel (TELEBROAD_API_KEY).">
          {num('calls_per_run', 'Calls read per morning', 'tenants', 'How many tenants’ calls are read from Telebroad in each morning run.', 0, 500)}
          <Field label="Check the connection" hint="Reads the last 3 days of calls and one AI summary. Changes nothing.">
            <div><Button busy={tb.busy} onClick={() => tb.run(() => testTelebroad())}>Test Telebroad</Button></div></Field>
        </SetCard>

        <SetCard id="automation" title="Automation">
          <Field label="Run every morning" hint="The review on the review day, rechecks, Rent Manager reads, call lists, the payment check, emails.">
            <Switch label="Run every morning" on={v.automation_on} disabled={!may('automation_on')} onChange={(x) => set('automation_on', x)} /></Field>
          <Field label="Read notes with AI" hint="Promises and tone from history notes. Off: plain rules only.">
            <Switch label="Read notes with AI" on={v.ai_on} disabled={!may('ai_on')} onChange={(x) => set('ai_on', x)} /></Field>
        </SetCard>

        <SetCard id="pms" title="Property managers" sub="Each tenant’s PM comes from Rent Manager: the unit’s “Property Manager” field where it has one (Carriage-Regency), else the manager on the property. The email is where the reinstatement letter goes for the PM to send.">
          <DataTable cards={false} compact stickyKey="coll.setup.pms" caption="Property managers" rows={pms.map((n) => ({ n }))} rowKey={(r) => r.n}
            columns={[
              { key: 'n', label: 'Name', render: (r: { n: string }) => <span className="n-strong">{r.n}</span> },
              { key: 'email', label: 'Email', sortValue: (r: { n: string }) => pmv[r.n]?.email ?? '', render: (r: { n: string }) => <input className="n-input sm" value={pmv[r.n]?.email ?? ''} disabled={!edits.includes('collections.settings.people')} aria-label={`${r.n} email`}
                onChange={(e) => setPmv({ ...pmv, [r.n]: { ...pmv[r.n], email: e.target.value } })} /> },
              { key: 'phone', label: 'Phone', sortValue: (r: { n: string }) => pmv[r.n]?.phone ?? '', render: (r: { n: string }) => <input className="n-input sm" value={pmv[r.n]?.phone ?? ''} disabled={!edits.includes('collections.settings.people')} aria-label={`${r.n} phone`}
                onChange={(e) => setPmv({ ...pmv, [r.n]: { ...pmv[r.n], phone: e.target.value } })} /> },
            ] as Column<{ n: string }>[]} />
        </SetCard>

        {canEdit && dirty && <SaveBar busy={busy} onSave={() => save()} onDiscard={() => { setV({ ...initial }); setPmv({ ...pmInitial }); }}
          note={`Unsaved changes${pmChanged.length ? `, including ${pmChanged.length} PM${pmChanged.length === 1 ? '' : 's'}` : ''}`} />}
      </div>}
      {part === 'testing' && <div className="n-form-page" role="tabpanel" id="setup-panel-testing" aria-labelledby="setup-testing">{testing}</div>}
      {part === 'import' && <div className="n-form-page" role="tabpanel" id="setup-panel-import" aria-labelledby="setup-import">{sheet}</div>}
    </div>
  );
}

function SetCard({ id, title, sub, children }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <Card id={id} aria-labelledby={`${id}-t`}>
      <CardHead id={`${id}-t`} title={title} sub={sub} />
      <CardBody><div className="n-stack loose">{children}</div></CardBody>
    </Card>
  );
}

/**
 * City → marshal, with each marshal's email. Adding or removing a city is saved
 * at once (the Add button is the save); typing in a row waits for Save.
 */
function CityMarshals({ value, emails, onChange, disabled }: {
  value: Record<string, string>; emails: Record<string, string>; disabled: boolean;
  onChange: (byCity: Record<string, string>, emails: Record<string, string>, saveNow: boolean) => void;
}) {
  const rows = Object.entries(value);
  const [city, setCity] = useState(''); const [who, setWho] = useState(''); const [mail, setMail] = useState('');
  const put = (entries: [string, string][], em = emails, now = false) => onChange(Object.fromEntries(entries), em, now);
  return <div className="n-stack tight">
    {rows.map(([c, m], i) => <div key={i} className="n-grid c4">
      <input className="n-input sm" value={c} disabled={disabled} aria-label="City" onChange={(e) => put(rows.map((r, j) => j === i ? [e.target.value, r[1]] : r))} />
      <input className="n-input sm" value={m} disabled={disabled} aria-label="Marshal" onChange={(e) => put(rows.map((r, j) => j === i ? [r[0], e.target.value] : r))} />
      <input className="n-input sm" value={emails[m] ?? ''} disabled={disabled} placeholder="Email" aria-label={`${m} email`} type="email"
        onChange={(e) => put(rows, { ...emails, [m]: e.target.value })} />
      {!disabled ? <Button size="sm" variant="quiet-danger" onClick={() => put(rows.filter((_, j) => j !== i), emails, true)}>Remove {c || 'city'}</Button> : <span />}
    </div>)}
    {!rows.length && <span className="n-sub">No cities yet.</span>}
    {!disabled && <div className="n-grid c4">
      <input className="n-input sm" value={city} placeholder="City" onChange={(e) => setCity(e.target.value)} aria-label="New city" />
      <input className="n-input sm" value={who} placeholder="Name, State Marshal" onChange={(e) => setWho(e.target.value)} aria-label="New marshal" />
      <input className="n-input sm" value={mail} placeholder="Email" type="email" onChange={(e) => setMail(e.target.value)} aria-label="New marshal email" />
      <Button size="sm" disabled={!city.trim() || !who.trim()} onClick={() => {
        put([...rows, [city.trim(), who.trim()]], mail.trim() ? { ...emails, [who.trim()]: mail.trim() } : emails, true);
        setCity(''); setWho(''); setMail('');
      }}>Add and save</Button>
    </div>}
  </div>;
}

function RtcUpload({ path, disabled, onDone }: { path: string | null; disabled: boolean; onDone: (p: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [up, setUp] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async (f: File) => {
    setUp(true); setErr(null);
    const p = `templates/right-to-counsel-${Date.now()}.pdf`;
    const { error } = await supabaseBrowser().storage.from('collections-docs').upload(p, f, { contentType: 'application/pdf' });
    setUp(false); if (input.current) input.current.value = '';
    if (error) setErr(error.message); else onDone(p);
  };
  return <div className="n-row">
    {path ? <Badge tone="ok">Uploaded</Badge> : <Badge>None yet</Badge>}
    <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && go(e.target.files[0])} />
    {!disabled && <DropZone disabled={up} onFile={go}><Button size="sm" busy={up} onClick={() => input.current?.click()}>{path ? 'Replace the PDF' : 'Upload the PDF'}</Button></DropZone>}
    {err && <span className="n-sub">The PDF was not uploaded: {err}</span>}
  </div>;
}

function Chips({ value, onChange, disabled, placeholder, upper, label }: {
  value: string[]; onChange: (v: string[]) => void; disabled?: boolean; placeholder?: string; upper?: boolean; label: string;
}) {
  const [t, setT] = useState('');
  const add = () => {
    const x = (upper ? t.toUpperCase() : t).trim();
    if (x && !value.includes(x)) onChange([...value, x]);
    setT('');
  };
  return (
    <div className="n-stack tight">
      <div className="n-chips">
        {value.map((c) => <Chip key={c} removeLabel={`Remove ${c}`} onRemove={disabled ? undefined : () => onChange(value.filter((x) => x !== c))}>{c}</Chip>)}
      </div>
      {!disabled && <input className="n-input sm auto" value={t} placeholder={placeholder} aria-label={`Add a ${label}`} onChange={(e) => setT(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} onBlur={add} />}
    </div>
  );
}

export { Skeleton };
