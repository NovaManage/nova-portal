'use client';

import { sectionOf } from '@/lib/collections-settings-sections';
import { Suspense, use, useId, useRef, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/client';
import { useRun, type Res } from '@/lib/useRun';
import { saveSettings, savePmContacts, testTelebroad } from '@/lib/collections-actions';
import type { CollectionsSettings } from '@/lib/collections';
import { CC_KEYS, CC_LABELS, type CcKey } from '@/lib/collections-cc';
import {
  Badge, Button, Card, CardBody, CardHead, Chip, DataTable, DL, DropZone, Field, Footnote, Joined, PageSection, Sections, Skeleton, Switch,
  fmtMoney, type Column, type SectionGroup,
} from '@/components/ui';

type Loc = { id: number; name: string };
type RmNames = { locations: Loc[]; properties: { key: string; loc: number; name: string }[] };

/** Waits for the names read from Rent Manager; the rest of Setup does not. */
function FromRm({ p, children }: { p: Promise<RmNames>; children: (d: RmNames) => React.ReactNode }) {
  return <>{children(use(p))}</>;
}
const Pulling = () => <span className="n-sub" role="status">Reading the names from Rent Manager…</span>;

/** The settings each card shows: the card can be changed by someone who may change any of them. */
const CARD_FIELDS: Record<string, (keyof CollectionsSettings)[]> = {
  timeline: ['review_day', 'review_friday_to_monday', 'quit_days', 'prequit_days', 'validity_days', 'reinstatement_wait_days'],
  review: ['min_balance', 'paid_threshold', 'excluded_codes', 'excluded_properties', 'performance_excluded_properties', 'location_ids'],
  people: ['lead_email', 'supervisor_email', 'attorney_email'],
  cc: ['email_cc'],
  payments: ['online_refs', 'alloc_lookback_days', 'alloc_auto_fix'],
  letters: ['letter_profiles', 'right_to_counsel_path'],
  rm: ['ntq_template_name', 'reinstatement_template_name', 'rm_tenant_url', 'ntq_fee'],
  phone: ['calls_per_run'],
  automation: ['automation_on', 'ai_on'],
};

/** Who each email goes to, in words, for the CC card. */
function goesTo(k: CcKey, v: CollectionsSettings): string {
  const or = (x: string | null | undefined, none: string) => (x ? x : none);
  switch (k) {
    case 'attorney': return or(v.attorney_email, 'the attorney (no address yet)');
    case 'prequit': return [v.supervisor_email, v.lead_email].filter(Boolean).join(', ') || 'the PM supervisor (no address yet)';
    case 'review': case 'digest': return or(v.lead_email, 'the collections lead (no address yet)');
    case 'marshal': return 'the marshal for the unit’s city';
    case 'pm_reinstatement': return 'the unit’s PM';
    case 'owes_check': return or(v.supervisor_email, 'the PM supervisor (no address yet)');
  }
}

/**
 * Collections setup, on the layout every setup page uses (owner, Dec 9 2026: "make the whole setup layout
 * the same as the other setup layouts, and edit fields too should be the same with edit buttons"): the
 * sections on the left, a card per subject, and every card read as plain words until its Edit is pressed,
 * one card at a time, with Cancel and Save on the card (as Leasing setup, Dec 7 2026). Each card is
 * changed only by someone with Edit on its part (lib/collections-settings-sections). Testing and the sheet
 * import keep their own state and act on their own.
 */
export default function SetupForm({ s, pms, contacts, edits, rm, testing, sheet }: {
  s: CollectionsSettings; pms: string[]; contacts: any[]; rm: Promise<RmNames>;
  /** The sections this person may change (Collections setup's parts; lib/collections-settings-sections). */
  edits: string[];
  /** Sections that keep their own state and save on their own. */
  testing?: React.ReactNode; sheet?: React.ReactNode;
}) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const tb = useRun();
  // Each section is its own part: a field is editable only when its section is (owner, Nov 2026).
  const may = (k: string) => { const sec = sectionOf(k); return !!sec && edits.includes(sec); };
  const canPeople = edits.includes('collections.settings.people');
  const id = useId();
  const [initial, setInitial] = useState<CollectionsSettings>({ ...s, email_cc: s.email_cc ?? {} });
  const [v, setV] = useState<CollectionsSettings>({ ...s, email_cc: s.email_cc ?? {} });
  const set = <K extends keyof CollectionsSettings>(k: K, val: CollectionsSettings[K]) => setV((x) => ({ ...x, [k]: val }));
  /* Every field is read-only until its card's Edit is pressed; one card at a time. */
  const [edit, setEdit] = useState<string | null>(null);

  const pm0 = Object.fromEntries(pms.map((n) => { const c = contacts.find((x) => x.manager_name === n);
    return [n, { email: c?.email ?? '', phone: c?.phone ?? '' }]; })) as Record<string, { email: string; phone: string }>;
  const [pmInitial, setPmInitial] = useState(pm0);
  const [pmv, setPmv] = useState(pm0);
  const pmChanged = pms.filter((n) => pmv[n]?.email !== pmInitial[n]?.email || pmv[n]?.phone !== pmInitial[n]?.phone);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial) || pmChanged.length > 0;

  /** Saves the settings (the server keeps only the sections this person may change) and any changed PM details. */
  const save = () => {
    const fd = new FormData();
    for (const [k, val] of Object.entries(v)) {
      if (Array.isArray(val)) fd.set(k, val.join(','));
      else if (val && typeof val === 'object') fd.set(k, JSON.stringify(val));
      else if (typeof val === 'boolean') { if (val) fd.set(k, 'on'); }
      else fd.set(k, val == null ? '' : String(val));
    }
    const changed = pmChanged.map((n) => ({ name: n, email: pmv[n].email, phone: pmv[n].phone }));
    const settingsChanged = JSON.stringify(v) !== JSON.stringify(initial);
    return run(async () => {
      if (settingsChanged) { const r = await saveSettings(fd); if (!r.ok || !changed.length) return r; }
      return changed.length ? savePmContacts(changed) : { ok: true, message: 'Saved.' } as any;
    }).then((ok) => { if (ok) { setInitial({ ...v }); setPmInitial({ ...pmv }); setEdit(null); } return ok; });
  };
  const cancel = () => { setV({ ...initial }); setPmv({ ...pmInitial }); setEdit(null); };
  const canCard = (card: string) => (card === 'pms' ? canPeople : CARD_FIELDS[card].some((f) => may(String(f))));
  const locked = (card: string) => edit !== card;
  /** The card's button, or while it is open, Cancel and Save. Add when nothing is set yet, Edit otherwise. */
  const editActions = (card: string, word: 'Add' | 'Edit' = 'Edit') => (!canCard(card) ? null : edit === card
    ? <><Button size="sm" onClick={cancel}>Cancel</Button><Button size="sm" variant="primary" busy={busy} disabled={!dirty} onClick={save}>Save</Button></>
    : <Button size="sm" disabled={edit !== null} onClick={() => setEdit(card)}>{word}</Button>);
  const shown = (x: string | number | null | undefined, none = 'Not set') => (x === '' || x == null ? <span className="n-sub">{none}</span> : String(x));
  const plural = (n: number | '' | null | undefined, one: string, many = `${one}s`) => (n === '' || n == null ? shown(null) : `${n} ${Number(n) === 1 ? one : many}`);
  const money = (n: number | null | undefined) => (n == null || (n as any) === '' ? shown(null) : fmtMoney(Number(n)));

  /* The fields, while a card is open. A field this person may not change stays as it is. */
  const num = (k: keyof CollectionsSettings, label: string, unit: string, hint: string, min = 0, max = 365) => (
    <Field label={label} hint={hint} htmlFor={`${id}-${String(k)}`}>
      <span className="n-affix">
        <input id={`${id}-${String(k)}`} className="n-input" type="number" min={min} max={max} value={String(v[k] ?? '')} disabled={!may(String(k))}
          onChange={(e) => set(k, (e.target.value === '' ? '' : Number(e.target.value)) as any)} />
        <span>{unit}</span>
      </span>
    </Field>
  );
  const text = (k: keyof CollectionsSettings, label: string, hint: string, ph = '', type = 'text') => (
    <Field label={label} hint={hint} htmlFor={`${id}-${String(k)}`}>
      <input id={`${id}-${String(k)}`} className="n-input" type={type} value={String(v[k] ?? '')} placeholder={ph} disabled={!may(String(k))} onChange={(e) => set(k, e.target.value as any)} />
    </Field>
  );
  const lp = { ...(v.letter_profiles?.default ?? {}) } as any;
  const setP = (k: string, val: any) => set('letter_profiles', { ...(v.letter_profiles ?? {}), default: { ...lp, [k]: val } });
  const ptext = (k: string, label: string, hint: string, ph: string) => (
    <Field label={label} hint={hint} htmlFor={`${id}-lp-${k}`}>
      <input id={`${id}-lp-${k}`} className="n-input" value={lp[k] ?? ''} disabled={!may('letter_profiles')} placeholder={ph} onChange={(e) => setP(k, e.target.value)} />
    </Field>
  );
  const cc = v.email_cc ?? {};
  const ccCount = CC_KEYS.filter((k) => cc[k]?.length).length;

  const groups: SectionGroup[] = [
    { title: 'How collections runs', items: [
      { id: 'timeline', label: 'Timeline' },
      { id: 'review', label: 'What is reviewed' },
      { id: 'payments', label: 'Online payments' },
      { id: 'automation', label: 'Automation' },
    ] },
    { title: 'People and emails', items: [
      { id: 'people', label: 'Who gets what', count: ccCount ? `${ccCount} copied` : null },
      { id: 'pms', label: 'Property managers', count: pms.length },
    ] },
    { title: 'Letters and connections', items: [
      { id: 'letters', label: 'Letters' },
      { id: 'rm', label: 'Rent Manager' },
      { id: 'phone', label: 'Phone calls' },
    ] },
    { title: 'Testing and data', items: [
      ...(testing ? [{ id: 'testing', label: 'Testing and emails' }] : []),
      ...(sheet ? [{ id: 'import', label: 'Sheet import' }] : []),
    ] },
  ];

  return (
    <>
      {!edits.length ? <Footnote>You can see these settings but not change them. Ask an admin.</Footnote>
        : edits.length < 5 && <Footnote>You can change only the cards with an Edit button; the rest you can see but not change.</Footnote>}
      <Sections groups={groups} label="Collections setup sections">
        <PageSection id="timeline" title="Timeline" sub="The days the process runs on. A change applies to every open case from its next read.">
          <Card>
            <CardHead title="The days" level={3} actions={editActions('timeline')} />
            <CardBody>
              {locked('timeline') ? <DL items={[
                { label: 'Review day', value: v.review_day ? `The ${ordinal(Number(v.review_day))} of the month` : shown(null) },
                { label: 'A Friday review day', value: v.review_friday_to_monday !== false ? 'Moves to the Monday after' : 'Runs on the Friday' },
                { label: 'Quit date', value: <>{plural(v.quit_days, 'day')} after the NTQ is issued</> },
                { label: 'PM calls start', value: <>{plural(v.prequit_days, 'day')} before the quit date</> },
                { label: 'NTQ good for', value: <>{plural(v.validity_days, 'day')} from service</> },
                { label: 'Wait after reinstatement', value: plural(v.reinstatement_wait_days, 'day') },
              ]} /> : <div className="n-form-grid">
                {num('review_day', 'Review day', 'of the month', 'The day Rent Manager is read for the review. On a weekend it moves to the Monday after; the Section 8 run is the weekday after the review.', 1, 28)}
                <Field label="A Friday review day" hint="On: a review day that falls on a Friday moves to the Monday after, as a weekend one does. Off: the review runs on the Friday.">
                  <Switch label="Move to Monday" on={v.review_friday_to_monday !== false} disabled={!may('review_friday_to_monday')} onChange={(x) => set('review_friday_to_monday', x)} /></Field>
                {num('quit_days', 'Quit date', 'days after issue', 'From the NTQ issue date, as the NTQ template prints it.', 1, 120)}
                {num('prequit_days', 'PM calls start', 'days before quit', 'When the call list goes to the PM supervisor.', 0, 20)}
                {num('validity_days', 'NTQ good for', 'days', 'From service. After this the NTQ cannot be used.', 10, 365)}
                {num('reinstatement_wait_days', 'Wait after reinstatement', 'days', 'Before a new NTQ can go out.', 0, 90)}
              </div>}
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="review" title="What is reviewed" sub="Who lands on the review day’s list.">
          <Card>
            <CardHead title="Who is listed" level={3} actions={editActions('review')} />
            <CardBody>
              <div className="n-stack loose">
                {locked('review') ? <DL items={[
                  { label: 'Smallest balance', value: <>{money(v.min_balance)}: never list a tenant owing less, whatever the rent</> },
                  { label: 'Paid this month, but owes', value: <>Over {money(v.paid_threshold)}, NTQ is suggested; that much or less, Wait</> },
                  { label: 'Charge codes left out', value: v.excluded_codes?.length ? v.excluded_codes.join(', ') : shown(null, 'None') },
                ]} /> : <>
                  <div className="n-form-grid">
                    {num('min_balance', 'Smallest balance', 'dollars', 'Never list a tenant owing less than this, whatever the rent.', 0, 100000)}
                    {num('paid_threshold', 'Paid this month, but owes', 'dollars', 'Over this, NTQ is suggested; this much or less, Wait.', 0, 100000)}
                  </div>
                  <Field label="Charge codes left out" hint="Section 8 charges, reviewed separately at month end.">
                    <Chips value={v.excluded_codes} disabled={!may('excluded_codes')} upper onChange={(x) => set('excluded_codes', x)} placeholder="Add a code" label="a charge code" /></Field>
                </>}
                <Suspense fallback={<Pulling />}><FromRm p={rm}>{({ locations, properties }) => {
                  const name = (k: string) => {
                    const p = properties.find((x) => x.key === k);
                    const loc = locations.find((l) => String(l.id) === k.split(':')[0])?.name;
                    return `${p?.name ?? `Property ${k.split(':')[1]}`}${loc ? ` · ${loc}` : ''}`;
                  };
                  /** A list of Rent Manager properties as chips, with a picker to add one ("location:PropertyID" keys). */
                  const pick = (k: 'excluded_properties' | 'performance_excluded_properties', label: string, hint: string) => {
                    const list = v[k] ?? [];
                    return <Field label={label} hint={hint}>
                      <div className="n-stack tight">
                        <div className="n-chips">
                          {list.map((x) => <Chip key={x} removeLabel={`Stop leaving out ${name(x)}`}
                            onRemove={may(k) ? () => set(k, list.filter((y) => y !== x)) : undefined}>{name(x)}</Chip>)}
                          {!list.length && <span className="n-sub">None left out.</span>}
                        </div>
                        {may(k) && <select className="n-select" value="" aria-label={`${label}: add a property`} onChange={(e) => e.target.value && set(k, [...list, e.target.value])}>
                          <option value="">Leave out a property…</option>
                          {locations.map((l) => <optgroup key={l.id} label={l.name}>
                            {properties.filter((p) => p.loc === l.id && !list.includes(p.key)).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                          </optgroup>)}
                        </select>}
                      </div>
                    </Field>;
                  };
                  return locked('review') ? <DL items={[
                    { label: 'Properties left out', value: (v.excluded_properties ?? []).length ? <Joined items={v.excluded_properties.map(name)} /> : shown(null, 'None left out') },
                    { label: 'Left out of Performance', value: (v.performance_excluded_properties ?? []).length ? <Joined items={v.performance_excluded_properties.map(name)} /> : shown(null, 'None left out') },
                    { label: 'Locations read', value: locations.filter((l) => v.location_ids.includes(l.id)).map((l) => l.name).join(', ') || shown(null, 'None') },
                  ]} /> : <>
                    {pick('excluded_properties', 'Properties left out', 'Never listed on the review day, such as the management company’s own property.')}
                    {pick('performance_excluded_properties', 'Left out of Performance', 'Not on Collections › Performance and never in its morning email, such as a test property.')}
                    <Field label="Locations" hint="The Rent Manager locations collections reads.">
                      <div className="n-grid c2">{locations.map((l) => (
                        <label key={l.id} className="n-check">
                          <input type="checkbox" disabled={!may('location_ids')} checked={v.location_ids.includes(l.id)}
                            onChange={(e) => set('location_ids', e.target.checked ? [...v.location_ids, l.id].sort((a, b) => a - b) : v.location_ids.filter((x) => x !== l.id))} />
                          {l.name}</label>))}</div>
                    </Field>
                  </>;
                }}</FromRm></Suspense>
              </div>
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="payments" title="Online payments" sub="Which payments the allocation check looks at, and whether it fixes them.">
          <Card>
            <CardHead title="The allocation check" level={3} actions={editActions('payments')} />
            <CardBody>
              {locked('payments') ? <DL items={[
                { label: 'Online payment types', value: v.online_refs?.length ? v.online_refs.join(', ') : shown(null) },
                { label: 'Look back', value: <>{plural(v.alloc_lookback_days, 'day')} before the 1st</> },
                { label: 'Fix automatically', value: v.alloc_auto_fix ? 'On: every morning, after the check, each fix is written to Rent Manager' : 'Off: fixes wait in “To fix” for a person' },
              ]} /> : <div className="n-stack loose">
                <Field label="Online payment types" hint="A payment whose reference contains one of these is checked.">
                  <Chips value={v.online_refs} disabled={!may('online_refs')} onChange={(x) => set('online_refs', x)} placeholder="Add a type" label="a payment type" /></Field>
                {num('alloc_lookback_days', 'Look back', 'days', 'Also check payments made this many days before the 1st (each against its own month).', 0, 31)}
                <Field label="Fix automatically" hint="Every morning, after the check, write each fix to Rent Manager. Off: fixes wait in “To fix” for a person.">
                  <Switch label="Fix automatically" on={v.alloc_auto_fix} disabled={!may('alloc_auto_fix')} onChange={(x) => set('alloc_auto_fix', x)} /></Field>
              </div>}
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="automation" title="Automation" sub="What the portal does by itself every morning.">
          <Card>
            <CardHead title="Every morning" level={3} actions={editActions('automation')} />
            <CardBody>
              {locked('automation') ? <DL items={[
                { label: 'Run every morning', value: v.automation_on ? 'On: the review, rechecks, Rent Manager reads, call lists, the payment check and the emails' : 'Off: nothing runs by itself' },
                { label: 'Read notes with AI', value: v.ai_on ? 'On: promises and tone are read from the history notes' : 'Off: plain rules only' },
              ]} /> : <div className="n-stack loose">
                <Field label="Run every morning" hint="The review on the review day, rechecks, Rent Manager reads, call lists, the payment check, emails.">
                  <Switch label="Run every morning" on={v.automation_on} disabled={!may('automation_on')} onChange={(x) => set('automation_on', x)} /></Field>
                <Field label="Read notes with AI" hint="Promises and tone from history notes. Off: plain rules only.">
                  <Switch label="Read notes with AI" on={v.ai_on} disabled={!may('ai_on')} onChange={(x) => set('ai_on', x)} /></Field>
              </div>}
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="people" title="Who gets what" sub="Who each email goes to, and who is copied on it.">
          <Card>
            <CardHead title="The people" level={3} actions={editActions('people', initial.lead_email || initial.supervisor_email || initial.attorney_email ? 'Edit' : 'Add')}
              sub="The lead gets the review-ready email and the daily to-do, the supervisor the pre-quit call list and the who-still-owes check on the 11th and 14th, and the attorney “Email the attorney” from a case." />
            <CardBody>
              {locked('people') ? <DL items={[
                { label: 'Collections lead', value: shown(v.lead_email) },
                { label: 'PM supervisor', value: shown(v.supervisor_email) },
                { label: 'Attorney', value: shown(v.attorney_email) },
              ]} /> : <div className="n-stack loose">
                <p className="n-sub n-m0">Separate several addresses with commas.</p>
                {text('lead_email', 'Collections lead', 'The review-ready email and the daily to-do.', 'name@novamanage.com')}
                {text('supervisor_email', 'PM supervisor', 'The pre-quit call list, and who still owes on the 11th and 14th.', 'name@novamanage.com')}
                {text('attorney_email', 'Attorney', 'Used by “Email the attorney”.', 'attorney@firm.com')}
              </div>}
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Copied on each email" level={3} actions={editActions('cc', ccCount ? 'Edit' : 'Add')}
              sub="Everyone here gets a copy of that email, every time it goes. An email sent from a case is also copied to whoever sends it." />
            <CardBody>
              {locked('cc') ? <DL items={CC_KEYS.map((k) => ({
                label: CC_LABELS[k],
                value: cc[k]?.length ? cc[k]!.join(', ') : <span className="n-sub">Nobody copied</span>,
              }))} /> : <div className="n-stack loose">
                {CC_KEYS.map((k) => (
                  <Field key={k} label={CC_LABELS[k]} hint={`Goes to ${goesTo(k, v)}. Type an address and press Enter to add it.`}>
                    <Chips value={cc[k] ?? []} disabled={!may('email_cc')} lower none="Nobody copied." label={`an address to copy on “${CC_LABELS[k]}”`} placeholder="name@novamanage.com"
                      onChange={(x) => set('email_cc', { ...cc, [k]: x })} />
                  </Field>
                ))}
              </div>}
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="pms" title="Property managers" sub="Each tenant’s PM comes from Rent Manager: the unit’s “Property Manager” field where it has one (Carriage-Regency), else the manager on the property. The email is where the reinstatement letter goes for the PM to send.">
          <Card clip>
            <CardHead title="Their email and phone" level={3} actions={editActions('pms')} />
            <DataTable cards={false} compact stickyKey="coll.setup.pms" caption="Property managers" rows={pms.map((n) => ({ n }))} rowKey={(r) => r.n}
              empty="No PM yet: they appear here as Rent Manager names them on cases and reviews."
              columns={[
                { key: 'n', label: 'Name', render: (r: { n: string }) => <span className="n-strong">{r.n}</span> },
                { key: 'email', label: 'Email', sortValue: (r: { n: string }) => pmv[r.n]?.email ?? '', render: (r: { n: string }) => (locked('pms') ? (pmv[r.n]?.email || '')
                  : <input className="n-input sm" type="email" value={pmv[r.n]?.email ?? ''} aria-label={`${r.n} email`}
                    onChange={(e) => setPmv({ ...pmv, [r.n]: { ...pmv[r.n], email: e.target.value } })} />) },
                { key: 'phone', label: 'Phone', sortValue: (r: { n: string }) => pmv[r.n]?.phone ?? '', render: (r: { n: string }) => (locked('pms') ? (pmv[r.n]?.phone || '')
                  : <input className="n-input sm" type="tel" value={pmv[r.n]?.phone ?? ''} aria-label={`${r.n} phone`}
                    onChange={(e) => setPmv({ ...pmv, [r.n]: { ...pmv[r.n], phone: e.target.value } })} />) },
              ] as Column<{ n: string }>[]} />
          </Card>
        </PageSection>

        <PageSection id="letters" title="Letters" sub="The portal makes the NTQ the way Rent Manager’s NTQ template does, with the letterhead of the last NTQ Rent Manager printed in that location. These lines are filled in on it.">
          <Card>
            <CardHead title="On the NTQ" level={3} actions={editActions('letters')} />
            <CardBody>
              {locked('letters') ? <div className="n-stack loose">
                <DL items={[
                  { label: 'Signed by', value: shown(lp.signer) },
                  { label: 'Any other city’s marshal', value: shown(lp.marshal) },
                  { label: 'Dated at', value: lp.dated_at ? `${lp.dated_at}, Connecticut` : shown(null) },
                  { label: 'Right to Counsel notice', value: v.right_to_counsel_path ? <Badge tone="ok">Uploaded</Badge> : <Badge>None yet</Badge> },
                ]} />
                <Field label="State marshal, by city" hint="The marshal who serves the unit’s city is printed on the return of service, and the NTQ is emailed to them.">
                  <CityMarshals value={lp.by_city ?? {}} emails={lp.marshal_emails ?? {}} disabled onChange={() => {}} /></Field>
              </div> : <div className="n-stack loose">
                {ptext('signer', 'Signed by', 'The line under the landlord’s signature.', 'Name | Title')}
                <Field label="State marshal, by city" hint="The marshal who serves the unit’s city is printed on the return of service, and the NTQ is emailed to them.">
                  <CityMarshals value={lp.by_city ?? {}} emails={lp.marshal_emails ?? {}} disabled={!may('letter_profiles')}
                    onChange={(byCity, emails) => set('letter_profiles', { ...(v.letter_profiles ?? {}), default: { ...lp, by_city: byCity, marshal_emails: emails } })} /></Field>
                <div className="n-form-grid">
                  {ptext('marshal', 'Any other city', 'Used when the city is not in the list above.', 'Name, State Marshal')}
                  {ptext('dated_at', 'Dated at', '“Dated at ___, Connecticut”.', 'Hartford')}
                </div>
                <Field label="Right to Counsel notice" hint="A PDF added after every NTQ the portal makes (English and Spanish).">
                  <RtcUpload path={v.right_to_counsel_path} disabled={!may('right_to_counsel_path')} onDone={(p) => set('right_to_counsel_path', p)} /></Field>
              </div>}
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="rm" title="Rent Manager" sub="Names as they appear in Rent Manager, and how the portal links to it.">
          <Card>
            <CardHead title="Templates, fee and links" level={3} actions={editActions('rm')} />
            <CardBody>
              {locked('rm') ? <DL items={[
                { label: 'NTQ letter template', value: shown(v.ntq_template_name) },
                { label: 'Reinstatement letter template', value: shown(v.reinstatement_template_name) },
                { label: 'NTQ fee', value: <>{money(v.ntq_fee)}, posted when the NTQ is issued from the portal</> },
                { label: 'Link to a tenant', value: v.rm_tenant_url ? <code>{v.rm_tenant_url}</code> : shown(null, 'Not set: tenants are not linked to Rent Manager') },
              ]} /> : <div className="n-stack loose">
                <div className="n-form-grid">
                  {text('ntq_template_name', 'NTQ letter template', 'Its letterhead is copied onto the NTQ the portal makes.')}
                  {text('reinstatement_template_name', 'Reinstatement letter template', 'Printed from the tenant in Rent Manager, emailed by the PM.')}
                </div>
                {num('ntq_fee', 'NTQ fee', 'dollars', 'Posted when the NTQ is issued from the portal.', 0, 1000)}
                {text('rm_tenant_url', 'Link to a tenant', 'Open any tenant in Rent Manager in your browser, copy the address, and put {tenantId} where that tenant’s number is (and {locationId} for the location, if it is in the address). The portal then links every tenant to Rent Manager.', 'https://…{tenantId}…', 'url')}
              </div>}
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Open in the right location" level={3}
              sub="Every Rent Manager link from the portal carries the tenant’s location. With this Chrome helper installed, Rent Manager switches to that location first, whatever location you were in." />
            <CardBody>
              <div className="n-stack tight">
                <div><a className="n-btn" href="/nova-rm-location-links.zip" download>Download the location helper</a></div>
                <ol className="n-sub">
                  <li>Unzip it.</li>
                  <li>In Chrome open <code>chrome://extensions</code> and switch on <b>Developer mode</b> (top right).</li>
                  <li><b>Load unpacked</b>, then choose the unzipped folder. Rent Manager links from the portal now open in the right location.</li>
                </ol>
                <Footnote>For all staff: force-install it from the Google Workspace Admin console (Devices, Chrome, Apps and extensions). Locations: <Joined items={['1 Tucker Pond', '3 Nova South', '12 Carriage – Regency', '14 Hartford Towers', '15 Marshall/Orange/Carpenter/Imlay/Maple/Laurel', '16 Garden', '17 SBM Portfolio.']} /></Footnote>
              </div>
            </CardBody>
          </Card>
        </PageSection>

        <PageSection id="phone" title="Phone calls" sub="Calls with each tenant are read from Telebroad with the API key stored in Vercel (TELEBROAD_API_KEY).">
          <Card>
            <CardHead title="Telebroad" level={3} actions={editActions('phone')} />
            <CardBody>
              <div className="n-stack loose">
                {locked('phone') ? <DL items={[{ label: 'Calls read per morning', value: plural(v.calls_per_run, 'tenant') }]} />
                  : num('calls_per_run', 'Calls read per morning', 'tenants', 'How many tenants’ calls are read from Telebroad in each morning run.', 0, 500)}
                <Field label="Check the connection" hint="Reads the last 3 days of calls and one AI summary. Changes nothing.">
                  <div><Button busy={tb.busy} onClick={() => tb.run(() => testTelebroad())}>Test Telebroad</Button></div></Field>
              </div>
            </CardBody>
          </Card>
        </PageSection>

        {testing && <PageSection id="testing" title="Testing and emails" sub="Test cases on the test tenant, and every email collections sends, previewed or sent to you.">
          {testing}
        </PageSection>}
        {sheet && <PageSection id="import" title="Sheet import" sub="The old Eviction Status sheet, brought into the portal.">
          {sheet}
        </PageSection>}
      </Sections>
    </>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** City → marshal, with each marshal's email. Read-only as a list; while Letters is open, a row each. */
function CityMarshals({ value, emails, onChange, disabled }: {
  value: Record<string, string>; emails: Record<string, string>; disabled: boolean;
  onChange: (byCity: Record<string, string>, emails: Record<string, string>) => void;
}) {
  const rows = Object.entries(value);
  const [city, setCity] = useState(''); const [who, setWho] = useState(''); const [mail, setMail] = useState('');
  const put = (entries: [string, string][], em = emails) => onChange(Object.fromEntries(entries), em);
  if (disabled) return rows.length
    ? <ul className="n-list">{rows.map(([c, m]) => <li key={c}><span><span className="n-strong">{c}</span>: {m}{emails[m] ? <span className="n-sub"> · {emails[m]}</span> : null}</span></li>)}</ul>
    : <span className="n-sub">No cities yet.</span>;
  return <div className="n-stack tight">
    {rows.map(([c, m], i) => <div key={i} className="n-grid c4">
      <input className="n-input sm" value={c} aria-label="City" onChange={(e) => put(rows.map((r, j) => j === i ? [e.target.value, r[1]] : r))} />
      <input className="n-input sm" value={m} aria-label="Marshal" onChange={(e) => put(rows.map((r, j) => j === i ? [r[0], e.target.value] : r))} />
      <input className="n-input sm" value={emails[m] ?? ''} placeholder="Email" aria-label={`${m} email`} type="email"
        onChange={(e) => put(rows, { ...emails, [m]: e.target.value })} />
      <Button size="sm" variant="quiet-danger" onClick={() => put(rows.filter((_, j) => j !== i))}>Remove {c || 'city'}</Button>
    </div>)}
    {!rows.length && <span className="n-sub">No cities yet.</span>}
    <div className="n-grid c4">
      <input className="n-input sm" value={city} placeholder="City" onChange={(e) => setCity(e.target.value)} aria-label="New city" />
      <input className="n-input sm" value={who} placeholder="Name, State Marshal" onChange={(e) => setWho(e.target.value)} aria-label="New marshal" />
      <input className="n-input sm" value={mail} placeholder="Email" type="email" onChange={(e) => setMail(e.target.value)} aria-label="New marshal email" />
      <Button size="sm" disabled={!city.trim() || !who.trim()} onClick={() => {
        put([...rows, [city.trim(), who.trim()]], mail.trim() ? { ...emails, [who.trim()]: mail.trim() } : emails);
        setCity(''); setWho(''); setMail('');
      }}>Add the city</Button>
    </div>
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

function Chips({ value, onChange, disabled, placeholder, upper, lower, label, none = 'None yet.' }: {
  value: string[]; onChange: (v: string[]) => void; disabled?: boolean; placeholder?: string; upper?: boolean; lower?: boolean;
  /** What is added, with its article ("a charge code"). */
  label: string; none?: string;
}) {
  const [t, setT] = useState('');
  const add = () => {
    const parts = t.split(/[,;\s]+/).map((x) => (upper ? x.toUpperCase() : lower ? x.toLowerCase() : x).trim()).filter(Boolean);
    const next = [...value];
    for (const x of parts) if (!next.some((y) => y.toLowerCase() === x.toLowerCase())) next.push(x);
    if (next.length !== value.length) onChange(next);
    setT('');
  };
  return (
    <div className="n-stack tight">
      <div className="n-chips">
        {value.map((c) => <Chip key={c} removeLabel={`Remove ${c}`} onRemove={disabled ? undefined : () => onChange(value.filter((x) => x !== c))}>{c}</Chip>)}
        {!value.length && <span className="n-sub">{none}</span>}
      </div>
      {!disabled && <input className="n-input sm auto" value={t} placeholder={placeholder} aria-label={`Add ${label}`} onChange={(e) => setT(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} onBlur={add} />}
    </div>
  );
}

export { Skeleton };
