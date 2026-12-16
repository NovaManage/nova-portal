'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import type { CaseDetail, Issuer, PropertyPick, UnitPick, VioSettings } from '@/lib/compliance-violations-data';
import { fileLetter, letterLink, setAsideLetter, tenantInUnit, type CaseInput, type ItemInput, type RmTenant } from '@/lib/compliance-violations-actions';
import {
  baseDay, categoriesOf, docTypeLabel, isOpen, itemDue, setAsideType, DOC_TYPES, KIND_LABEL, SEP, type ItemState, type Kind, type LetterDoc, type UnitMatch,
} from '@/lib/compliance-violations-core';
import { ItemFields } from '@/components/compliance/ViolationParts';
import {
  Alert, Attention, Badge, Button, Card, CardBody, CardHead, DL, Detail, Dialog, Disclosure, Field, Footnote, Page, PageHead, Seg, TextButton,
  fmtDate, fmtMoney, plural,
} from '@/components/ui';

type Row = ItemInput & { key: number; comply_days?: number | null; comply_hours?: number | null; due_set?: boolean; add?: boolean; editing?: boolean };
type OpenCase = { id: string; kind: Kind; label: string; title: string; sameRef: boolean };
type Submit = (i: Parameters<typeof fileLetter>[0]) => void;
/** What every way of filing shares: the case picker at the top, the letter's side card, and where to go after. */
type Frame = { top: React.ReactNode; x: LetterDoc | null; doc: { id: string; file_name: string; pages: number | null } | null; index: number | null;
  today: string; busy: boolean; onSubmit: Submit; onAside: (() => void) | null; onOpen: (() => void) | null };

const STATE_LABEL: Record<ItemState, string> = { open: 'Still open', fixed: 'Fixed', accepted: 'Accepted', not_fixed: 'Not fixed' };
const WHO = { owner: 'Ours', tenant: 'The tenant’s', both: 'Ours and the tenant’s' } as const;
const plain = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The letter as read, on a form to check (owner, Dec 14 2026: "easier to read … it feels like a lot").
 * The form is in short cards in the order a person reads the letter (the letter, where, the deadlines,
 * the people, the items), each item one line until it is opened to change; beside it, what the reader
 * was unsure of and the one card that files the letter or sets it aside, the same buttons on every
 * letter. Nothing is saved as the reader said it, only as the person leaves it here. After filing, the
 * next letter waiting opens, so none is left read and never filed.
 */
export default function FileView({ doc, index, x, today, me, units, properties, issuers, people, settings, issuerId, unitMatch, offered, openCases, into, chose, next }: {
  doc: { id: string; file_name: string; pages: number | null } | null; index: number | null; x: LetterDoc | null; today: string; me: string | null;
  units: UnitPick[]; properties: PropertyPick[]; issuers: Issuer[]; people: { id: string; name: string }[]; settings: VioSettings;
  issuerId: string | null; unitMatch: UnitMatch | null; offered: string[]; openCases: OpenCase[]; into: CaseDetail | null; chose: boolean;
  next: { href: string; left: number } | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [aside, setAside] = useState<string | null>(null);
  const newCaseType = !x || DOC_TYPES.find((d) => d.key === x.doc_type)?.newCase !== false;
  // A letter that follows a case (a pass, a citation, a failed re-inspection) starts on "Add to an open
  // case", with the case asked for in red until it is chosen (owner, Dec 14 2026).
  const [mode, setMode] = useState<'new' | 'add'>(into || (!newCaseType && openCases.length) ? 'add' : 'new');
  const here = `/compliance/violations/letters/${doc?.id ?? 'new'}?n=${index ?? -1}`;

  const openLetter = async () => {
    if (!doc) return;
    const w = window.open('', '_blank');
    const res = await letterLink(doc.id);
    if (!('error' in res) && w) w.location.href = res.url; else { w?.close(); toast('error' in res ? res.error : 'It could not be opened.', false); }
  };

  /** After a letter is dealt with: the next one waiting, else the case (or the letters). */
  const onward = (caseId: string | null) => router.push(next ? next.href : caseId ? `/compliance/violations/${caseId}` : '/compliance/violations/letters');

  const submit: Submit = async (input) => {
    setBusy(true);
    try {
      const r = await fileLetter(input);
      if ('error' in r) { toast(r.error, false); return; }
      toast(next ? `${r.message} The next letter is open.` : r.message);
      onward(r.caseId);
    } catch (e: any) { toast(String(e?.message ?? e), false); }
    finally { setBusy(false); }
  };

  const setItAside = async () => {
    if (!doc || aside == null) return;
    setBusy(true);
    try {
      const r = await setAsideLetter(doc.id, index, aside);
      if ('error' in r) { toast(r.error, false); return; }
      toast(next ? 'Set aside. The next letter is open.' : 'Set aside.');
      setAside(null);
      onward(null);
    } finally { setBusy(false); }
  };

  const top = (
    <Card aria-label="Which case">
      <CardHead title="Which case" sub={into ? (chose ? 'The case you chose.' : 'Found by the case number, or the unit and inspection it answers. Check it is the same case.')
        : offered.length ? 'It may follow one of the open cases; none was sure enough to choose.' : newCaseType ? 'No open case matches: it opens a new one.' : 'This kind of letter usually follows a case: choose it.'} />
      <CardBody>
        <div className="n-stack">
          <Seg label="New or existing" value={mode} onChange={(m) => setMode(m)} items={[{ key: 'new', label: 'Open a new case' }, { key: 'add', label: 'Add to an open case' }]} />
          {mode === 'add' && (
            <Field label="The case" htmlFor="into-case" error={!into ? `Required: choose the case this ${x ? docTypeLabel(x.doc_type).toLowerCase() : 'letter'} follows, or open a new case.` : undefined}>
              <select id="into-case" className="n-select" aria-invalid={!into} aria-required value={into?.row.id ?? ''} onChange={(e) => router.replace(`${here}&case=${e.target.value || 'none'}`)}>
                <option value="">Choose the case</option>
                {[...openCases].sort((a, b) => Number(offered.includes(b.id)) - Number(offered.includes(a.id)) || Number(b.sameRef) - Number(a.sameRef) || a.label.localeCompare(b.label))
                  .filter((c) => !x?.kind || c.kind === x.kind)
                  .map((c) => <option key={c.id} value={c.id}>{offered.includes(c.id) ? 'Likely: ' : ''}{c.label}{SEP}{c.title}</option>)}
              </select>
            </Field>
          )}
        </div>
      </CardBody>
    </Card>
  );
  const frame: Frame = { top, x, doc, index, today, busy, onSubmit: submit,
    onAside: doc ? () => setAside(x && setAsideType(x.doc_type) ? `${docTypeLabel(x.doc_type)}: not tracked here` : '') : null,
    onOpen: doc ? openLetter : null };

  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Violations and Section 8', href: '/compliance/violations' }, { label: 'Letters to check', href: '/compliance/violations/letters' }, { label: x ? docTypeLabel(x.doc_type) : 'By hand' }]}
        title={x ? `Check: ${docTypeLabel(x.doc_type)}` : doc ? `Fill in ${doc.file_name}` : 'Enter a case by hand'}
        lede={doc ? [[doc.file_name, x?.pages ? `pages ${x.pages}` : doc.pages ? plural(doc.pages, 'page') : null].filter(Boolean).join(SEP),
          next ? `${plural(next.left, 'more letter')} waiting after this one` : null] : 'For a letter that came another way, or a violation found on a visit.'} />

      {mode === 'new'
        ? <NewCase f0={frame} me={me} units={units} properties={properties} issuers={issuers} people={people}
            settings={settings} issuerId={issuerId} unitMatch={unitMatch} />
        : into ? <AddToCase key={into.row.id} f0={frame} into={into}
            defDays={into.row.kind === 'section8' ? settings.s8_default_days : settings.city_default_days} />
          : <Detail main={<>{top}<Alert tone="info" title="Choose the case above">The letter goes on the case you choose; what it changes is shown before anything is saved.</Alert></>}
              side={<FileCard f0={frame} label="Add to the case" disabled missing={['the case']} onFile={() => {}} />} />}

      {aside != null && (
        <Dialog title="Set this letter aside" onClose={() => setAside(null)}
          footer={<div className="n-row">
            <Button variant="primary" busy={busy} disabled={!aside.trim()} onClick={setItAside}>Set it aside</Button>
            <Button variant="ghost" onClick={() => setAside(null)}>Cancel</Button>
          </div>}>
          <Field label="Why" htmlFor="aside-why" hint="It stays in the portal with this reason, on no case.">
            <input id="aside-why" className="n-input" maxLength={300} value={aside} onChange={(e) => setAside(e.target.value)} />
          </Field>
        </Dialog>
      )}
    </Page>
  );
}

/* ------------------------------------------------------------------ the side: what to check, and file it */

/**
 * The side of the form: what the reader was unsure of (in its own words), then the letter in one line
 * and the buttons, the same on every letter: file it (gold), set it aside, open the letter.
 */
function FileCard({ f0, label, disabled, missing: missing0, onFile }: { f0: Frame; label: string; disabled?: boolean; missing: string[]; onFile: () => void }) {
  const { x } = f0;
  // Each thing the reader was unsure of is fixed on the form and then checked off here; the letter is
  // not filed while one is left (owner, Dec 14 2026: it was filed with them still open).
  const unsure = x?.unsure ?? [];
  const [done, setDone] = useState<number[]>([]);
  const left = unsure.map((u, n) => ({ u, n })).filter(({ n }) => !done.includes(n));
  const checks = left.map(({ u, n }) => ({ title: u, tone: 'warn' as const,
    line: <TextButton onClick={() => setDone([...done, n])}>Fixed or checked on the form</TextButton> }));
  const missing = [...(left.length ? [`check off ${left.length === 1 ? 'the one thing' : `the ${left.length} things`} the reader was unsure of`] : []), ...missing0];
  return <>
    {checks.length > 0 && <Attention items={checks} />}
    {done.length > 0 && <p className="n-sub">{plural(done.length, 'thing')} checked off. <TextButton onClick={() => setDone([])}>Show {done.length === 1 ? 'it' : 'them'} again</TextButton></p>}
    <Card aria-label="File the letter">
      <CardHead title={x ? docTypeLabel(x.doc_type) : 'The case'} level={3}
        sub={x ? [x.kind && KIND_LABEL[x.kind], x.items.length ? plural(x.items.length, 'item') : null].filter(Boolean).join(SEP) : undefined} />
      <CardBody>
        <div className="n-stack">
          {x?.summary && <p>{x.summary}</p>}
          <Button variant="primary" block busy={f0.busy} disabled={disabled || left.length > 0} onClick={onFile}>{label}</Button>
          {missing.length > 0 && <p className="n-sub">Still needed: {missing.join(', ')}.</p>}
          {f0.onAside && <Button block onClick={f0.onAside}>Set it aside</Button>}
          {f0.onOpen && <Button block variant="ghost" onClick={f0.onOpen}>Open the letter</Button>}
        </div>
      </CardBody>
    </Card>
  </>;
}

/* ------------------------------------------------------------------ a new case */

function NewCase({ f0, me, units, properties, issuers, people, settings, issuerId, unitMatch }: {
  f0: Frame; me: string | null; units: UnitPick[]; properties: PropertyPick[];
  issuers: Issuer[]; people: { id: string; name: string }[]; settings: VioSettings; issuerId: string | null; unitMatch: UnitMatch | null;
}) {
  const { x, doc, index, today } = f0;
  const kind0: Kind = x?.kind ?? 'city';
  const firstUnit = unitMatch?.unit ?? null;
  const [f, setF] = useState({
    kind: kind0, category: x?.category ?? (kind0 === 'city' ? 'housing' : 'annual'),
    issuer_id: issuerId ?? '', new_issuer: issuerId ? '' : x?.issuer_name ?? '', new_department: x?.issuer_department ?? '', inspection_firm: x?.inspection_firm ?? '',
    ref_no: x?.ref_no ?? '', address: x?.address ?? '', unit_name: x?.unit ?? (firstUnit ? tailOf(firstUnit.name) : ''),
    property_id: firstUnit?.property_id ?? unitMatch?.property_id ?? '', unit_key: firstUnit ? `${firstUnit.rm_location_id}-${firstUnit.rm_unit_id}` : '',
    contact_name: x?.contact_name ?? '', contact_phone: x?.contact_phone ?? '', contact_email: x?.contact_email ?? '', inspector_name: x?.inspector_name ?? '',
    letter_date: x?.letter_date ?? '', inspection_date: x?.inspection_date ?? '', received_on: today, due_from: x?.due_from ?? 'letter',
    reinspect_on: x?.reinspect_on ?? '', reinspect_window: x?.reinspect_window ?? '',
    fine_assessed: x?.fine_cents != null, fine: x?.fine_cents != null ? String(x.fine_cents / 100) : '', fine_threat: x?.fine_threat ?? '',
    tenant_name: x?.tenant_name ?? '', tenant_phone: '', tenant_email: '', rm_tenant_id: null as number | null,
    abated_from: x?.abated_from ?? '', contract_ends: x?.contract_ends ?? '',
    follow_by: me ?? '', summary: x?.summary ?? '',
  });
  const set = (p: Partial<typeof f>) => setF((old) => ({ ...old, ...p }));
  const s8 = f.kind === 'section8';
  const [rows, setRows] = useState<Row[]>(() => (x?.items ?? []).map((i, n) => ({ ...i, key: n, state: 'open', due_set: !!i.due_on })));
  const base = baseDay(f.due_from as any, f);
  const defDays = s8 ? settings.s8_default_days : settings.city_default_days;
  const dueOf = (r: Row) => (r.due_set ? r.due_on ?? null : itemDue({ comply_days: r.comply_days, comply_hours: r.comply_hours }, base, defDays));

  const inProp = useMemo(() => {
    // The property and every part under it, at any depth (the property foundation's rule).
    const kids = new Set(properties.find((p) => p.id === f.property_id)?.within ?? [f.property_id]);
    return units.filter((u) => u.property_id && kids.has(u.property_id));
  }, [units, properties, f.property_id]);
  const candidates = unitMatch?.candidates ?? [];
  const unit = units.find((u) => `${u.rm_location_id}-${u.rm_unit_id}` === f.unit_key) ?? null;
  const cents = f.fine.trim() === '' ? null : Math.round(Number(f.fine.replace(/[$,\s]/g, '')) * 100);
  const fineBad = f.fine_assessed && (cents == null || !Number.isFinite(cents) || cents < 0);
  const missing = [!f.property_id && 'the property', !f.received_on && 'the day it was received', fineBad && 'the fine amount',
    rows.some((r) => !r.description.trim()) && 'what is wrong, on every item'].filter(Boolean) as string[];

  /* The tenant from Rent Manager (owner, Dec 14 2026): read when a Section 8 letter's unit is chosen, and
     compared with the name on the letter. The same person fills in what the letter left out; another
     name is shown for the person to choose. */
  const [rm, setRm] = useState<{ state: 'idle' | 'reading' | 'done' | 'failed'; tenant?: RmTenant | null; note?: string }>({ state: 'idle' });
  const letterName = x?.tenant_name ?? '';
  useEffect(() => {
    if (!s8 || !unit) { setRm({ state: 'idle' }); return; }
    let live = true;
    setRm({ state: 'reading' });
    tenantInUnit(unit.rm_location_id, unit.rm_unit_id, letterName || null).then((r) => {
      if (!live) return;
      if ('error' in r) { setRm({ state: 'failed', note: r.error }); return; }
      setRm({ state: 'done', tenant: r.tenant });
      const t = r.tenant;
      if (t && (t.match === 'same' || t.match === 'no_name')) takeTenant(t);
    }).catch((e) => live && setRm({ state: 'failed', note: String(e?.message ?? e) }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s8, unit?.rm_location_id, unit?.rm_unit_id]);
  function takeTenant(t: RmTenant) {
    setF((old) => ({ ...old, tenant_name: t.name, rm_tenant_id: t.tenant_id, tenant_phone: old.tenant_phone || t.phone || '', tenant_email: old.tenant_email || t.email || '' }));
  }

  const submit = () => {
    const fields: Partial<CaseInput> = {
      kind: f.kind, category: f.category, issuer_id: f.issuer_id || null,
      new_issuer: !f.issuer_id && f.new_issuer.trim() ? { name: f.new_issuer, department: f.new_department || null, inspection_firm: f.inspection_firm || null } : null,
      ref_no: f.ref_no || null, property_id: f.property_id, rm_location_id: unit?.rm_location_id ?? null, rm_unit_id: unit?.rm_unit_id ?? null,
      unit_name: f.unit_name || null, address: f.address || null, contact_name: f.contact_name || null, contact_phone: f.contact_phone || null,
      contact_email: f.contact_email || null, inspector_name: f.inspector_name || null, letter_date: f.letter_date || null,
      inspection_date: f.inspection_date || null, received_on: f.received_on, reinspect_on: f.reinspect_on || null, reinspect_window: f.reinspect_window || null,
      follow_by: f.follow_by || null, summary: f.summary || null,
      ...(s8 ? { tenant_name: f.tenant_name || null, tenant_phone: f.tenant_phone || null, tenant_email: f.tenant_email || null, rm_tenant_id: f.rm_tenant_id,
        abated_from: f.abated_from || null, contract_ends: f.contract_ends || null }
        : { fine_assessed: f.fine_assessed, fine_cents: f.fine_assessed ? cents : null, fine_threat: f.fine_threat || null }),
    };
    const items: ItemInput[] = rows.map(({ key: _k, due_set: _d, add: _a, editing: _e, ...r }) => ({ ...r, due_on: dueOf({ ...r, key: 0, due_set: _d }) }));
    f0.onSubmit({ docId: doc?.id ?? null, index, caseId: null, fields, items });
  };

  const text = (k: keyof typeof f, label: string, opts: { type?: string; max?: number; hint?: string } = {}) => (
    <Field label={label} htmlFor={`nc-${k}`} optional hint={opts.hint}>
      <input id={`nc-${k}`} className="n-input" type={opts.type ?? 'text'} maxLength={opts.max ?? 160} value={String(f[k] ?? '')} onChange={(e) => set({ [k]: e.target.value } as any)} />
    </Field>
  );
  const t = rm.tenant;
  const tenantNote = rm.state === 'reading' ? 'Looking for the tenant in Rent Manager…'
    : rm.state === 'failed' ? `Rent Manager could not be read: ${rm.note}`
    : rm.state === 'done' && !t ? 'Rent Manager has nobody living in this unit today.'
    : rm.state === 'done' && t ? `From Rent Manager: ${[t.name, t.phone, t.email].filter(Boolean).join(SEP)}${t.hap_cents ? `${SEP}${fmtMoney(t.hap_cents / 100)} a month from the agency` : ''}.`
    : !unit ? 'Choose the unit and the tenant is found in Rent Manager.' : undefined;
  const differs = rm.state === 'done' && t && (t.match === 'differs' || t.match === 'partly') && plain(f.tenant_name) !== plain(t.name);

  return <Detail
    main={<>
      {f0.top}

      <Card aria-label="The letter">
        <CardHead title="The letter" sub={x ? 'Filled in from the letter. Check each field against it.' : undefined} />
        <CardBody>
          <div className="n-stack">
            <Seg label="Kind" value={f.kind} onChange={(k) => set({ kind: k, category: categoriesOf(k)[0].key, issuer_id: '' })}
              items={[{ key: 'city', label: KIND_LABEL.city }, { key: 'section8', label: KIND_LABEL.section8 }]} />
            <div className="n-form-grid">
              <Field label="Kind of letter" htmlFor="nc-cat">
                <select id="nc-cat" className="n-select" value={f.category} onChange={(e) => set({ category: e.target.value })}>
                  {categoriesOf(f.kind).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </Field>
              <Field label={s8 ? 'Agency' : 'Sent by'} htmlFor="nc-iss" optional
                hint={!f.issuer_id && f.new_issuer ? 'Not on the list yet: it is added when you file.' : s8 ? 'The housing authority, or the company that runs the voucher program for it.' : undefined}>
                <select id="nc-iss" className="n-select" value={f.issuer_id} onChange={(e) => set({ issuer_id: e.target.value })}>
                  <option value="">{f.new_issuer ? `New: ${f.new_issuer}` : 'Not chosen'}</option>
                  {issuers.filter((i) => i.kind === f.kind && i.active).map((i) => <option key={i.id} value={i.id}>{i.name}{i.department ? ` (${i.department})` : ''}</option>)}
                </select>
              </Field>
              {!f.issuer_id && text('new_issuer', s8 ? 'New agency’s name' : 'New sender’s name')}
              {text('ref_no', s8 ? 'Their number' : 'Case number', { max: 80 })}
              {text('letter_date', 'Letter dated', { type: 'date' })}
              <Field label="Received" htmlFor="nc-rec"><input id="nc-rec" type="date" className="n-input" value={f.received_on} max={today} onChange={(e) => set({ received_on: e.target.value })} /></Field>
            </div>
            <Field label="Description" htmlFor="nc-sum" optional hint="One line, as the list shows it.">
              <input id="nc-sum" className="n-input" maxLength={600} value={f.summary} onChange={(e) => set({ summary: e.target.value })} />
            </Field>
          </div>
        </CardBody>
      </Card>

      <Card aria-label="Where">
        <CardHead title={s8 ? 'Where, and the tenant' : 'Where'} sub={unitMatch?.how === 'unit' ? 'The unit was found in Rent Manager by its address.' : unitMatch?.how === 'building' ? `The building was found; choose the unit (${plural(candidates.length, 'unit')} there).` : x ? 'No Rent Manager unit has this address: choose the property and unit.' : undefined} />
        <CardBody>
          <div className="n-stack">
            <div className="n-form-grid">
              {text('address', 'Address on the letter', { max: 240 })}
              <Field label="Property" htmlFor="nc-prop">
                <select id="nc-prop" className="n-select" value={f.property_id} onChange={(e) => set({ property_id: e.target.value, unit_key: '' })}>
                  <option value="">Choose the property</option>
                  {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <Field label="Unit in Rent Manager" htmlFor="nc-unit" optional hint="A work order needs the unit. Leave it empty for a whole building or common area.">
                <select id="nc-unit" className="n-select" value={f.unit_key} disabled={!f.property_id && !candidates.length}
                  onChange={(e) => { const u = units.find((v) => `${v.rm_location_id}-${v.rm_unit_id}` === e.target.value); set({ unit_key: e.target.value, unit_name: u ? tailOf(u.name) : f.unit_name, property_id: u?.property_id ?? f.property_id }); }}>
                  <option value="">No unit (the building)</option>
                  {candidates.length > 0 && <optgroup label="At this address">{candidates.map((u) => <option key={`c${u.rm_unit_id}`} value={`${u.rm_location_id}-${u.rm_unit_id}`}>{u.name}{u.street ? `${SEP}${u.street}` : ''}</option>)}</optgroup>}
                  <optgroup label="Every unit of the property">{inProp.map((u) => <option key={u.rm_unit_id} value={`${u.rm_location_id}-${u.rm_unit_id}`}>{u.name}{u.street ? `${SEP}${u.street}` : ''}</option>)}</optgroup>
                </select>
              </Field>
              {text('unit_name', 'Unit as AppWork names it', { max: 40, hint: 'The unit’s number; the work order is made on it.' })}
            </div>
            {s8 && <>
              {differs && <Alert slim tone="warn" title={`The letter names ${f.tenant_name || 'nobody'}; Rent Manager has ${t!.name} in this unit.`}
                tools={<Button size="sm" onClick={() => takeTenant(t!)}>Use Rent Manager’s tenant</Button>} />}
              <div className="n-form-grid">
                {text('tenant_name', 'Tenant', { hint: tenantNote })}
                {text('tenant_phone', 'Tenant’s phone', { max: 60 })}
                {text('tenant_email', 'Tenant’s email')}
              </div>
            </>}
          </div>
        </CardBody>
      </Card>

      <Card aria-label="Deadlines">
        <CardHead title="Deadlines" sub={`Items with no time of their own get ${plural(defDays, 'day')} (Setup), counted from the day chosen here.`} />
        <CardBody>
          <div className="n-form-grid">
            {text('inspection_date', 'Inspected', { type: 'date' })}
            <Field label="Time to comply counts from" htmlFor="nc-from">
              <select id="nc-from" className="n-select" value={f.due_from} onChange={(e) => set({ due_from: e.target.value as any })}>
                <option value="letter">The letter’s date</option><option value="receipt">The day it was received</option><option value="inspection">The inspection</option>
              </select>
            </Field>
            {text('reinspect_on', 'Re-inspection', { type: 'date' })}
            {text('reinspect_window', 'Re-inspection time', { max: 80 })}
            {s8 && text('contract_ends', 'Payment stops or contract ends if not fixed by', { type: 'date', hint: 'The deadline the letter warns of, even when it says “may”.' })}
            {s8 && text('abated_from', 'Payment abated from', { type: 'date', hint: 'Only once the agency has stopped paying.' })}
          </div>
        </CardBody>
      </Card>

      <Card aria-label="People">
        <CardHead title="People" />
        <CardBody>
          <div className="n-stack">
            <div className="n-form-grid">
              {s8 ? text('contact_name', 'Caseworker') : text('inspector_name', 'Inspector')}
              {s8 ? text('inspector_name', 'Inspector') : text('contact_name', 'Contact named on the letter')}
              {text('contact_phone', s8 ? 'Caseworker’s phone' : 'Phone', { max: 60 })}
              {text('contact_email', s8 ? 'Caseworker’s email' : 'Email')}
              <Field label="Followed by" htmlFor="nc-follow" optional hint="Who in the office keeps it moving. They are asked when a work order leaves a repair unclear.">
                <select id="nc-follow" className="n-select" value={f.follow_by} onChange={(e) => set({ follow_by: e.target.value })}>
                  <option value="">Nobody yet</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
            </div>
            {!s8 && <Field label="Fine">
              <Seg label="Does this letter assess a fine?" value={f.fine_assessed ? 'yes' : 'no'} onChange={(k) => set({ fine_assessed: k === 'yes' })}
                items={[{ key: 'no', label: 'No fine assessed' }, { key: 'yes', label: 'It assesses a fine' }]} />
            </Field>}
            {!s8 && <div className="n-form-grid">
              {f.fine_assessed && <Field label="Amount" htmlFor="nc-fine" error={fineBad ? 'Not an amount.' : undefined}>
                <input id="nc-fine" className="n-input money" inputMode="decimal" value={f.fine} onChange={(e) => set({ fine: e.target.value })} />
              </Field>}
              {text('fine_threat', 'Fine threatened if not fixed', { max: 300 })}
            </div>}
          </div>
        </CardBody>
      </Card>

      <ItemsCard rows={rows} setRows={setRows} dueOf={dueOf} />
    </>}
    side={<FileCard f0={f0} label="Open the case" disabled={missing.length > 0} missing={missing} onFile={submit} />} />;
}

/**
 * The letter's items, each one line (what is wrong and where, whose, when due) until it is opened to
 * change. When adding to a case, each says whether it goes on the case (a citation repeats the case's).
 */
function ItemsCard({ rows, setRows, dueOf, adding }: { rows: Row[]; setRows: React.Dispatch<React.SetStateAction<Row[]>>; dueOf: (r: Row) => string | null; adding?: boolean }) {
  const set = (k: number, p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === k ? { ...r, ...p, ...('due_on' in p ? { due_set: true } : {}) } : r)));
  const next = Math.max(0, ...rows.map((r) => r.key)) + 1;
  const going = rows.filter((r) => r.add !== false).length;
  return (
    <Card aria-label="Items">
      <CardHead title={adding ? 'Items on this letter' : 'Items'}
        sub={adding ? `${going} of ${plural(rows.length, 'item')} go on the case. A citation often repeats items the case has already.`
          : `${plural(rows.length, 'item')}. A tenant’s item goes on the work order to check, never to repair.`}
        actions={<Button size="sm" onClick={() => setRows([...rows, { key: next, description: '', responsible: 'owner', state: 'open', add: true, editing: true }])}>Add an item</Button>} />
      <CardBody>
        {rows.length === 0 ? <p className="n-sub">No items read from the letter.</p> : <ul className="n-list">{rows.map((r, n) => {
          const due = dueOf(r);
          return (
            <li key={r.key}>
              <div className="n-stack tight n-grow">
                <div className="n-row tight">
                  <span className={r.add === false ? 'n-strong n-sub n-prewrap' : 'n-strong n-prewrap'}>{n + 1}. {r.description || 'Say what is wrong.'}</span>
                  {r.responsible !== 'owner' && <Badge tone={r.responsible === 'tenant' ? 'slate' : 'plum'}>{WHO[r.responsible]}</Badge>}
                  {r.paperwork && <Badge tone="slate">Paperwork</Badge>}
                </div>
                {/* Every detail as read, in words, so a wrong one is seen without opening the item
                    (owner, Dec 14 2026); Change opens them to edit. */}
                {r.editing
                  ? <div className="n-boxed"><ItemFields idPrefix={`row${r.key}`} i={{ ...r, due_on: due }} set={(p) => set(r.key, p)} /></div>
                  : <DL items={[
                      { label: 'Where', value: r.location || 'Not said' },
                      { label: 'Whose', value: WHO[r.responsible] },
                      { label: 'What it is', value: r.paperwork ? 'Paperwork for the office' : 'A repair' },
                      { label: 'Due', value: due ? `${fmtDate(due)}${r.comply_text ? ` (${r.comply_text})` : ''}` : 'No date' },
                      { label: 'Code', value: r.code || 'None' },
                      { label: 'What to do', value: r.action || 'Not said' },
                    ]} />}
                <div className="n-row between">
                  {adding ? <Seg label={`Item ${n + 1}`} value={r.add === false ? 'skip' : 'add'} onChange={(k) => set(r.key, { add: k === 'add' })}
                    items={[{ key: 'add', label: 'Add it' }, { key: 'skip', label: 'Skip' }]} /> : <span />}
                  <div className="n-row end">
                    <TextButton onClick={() => set(r.key, { editing: !r.editing })}>{r.editing ? 'Done' : 'Change'}</TextButton>
                    <TextButton onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Take off</TextButton>
                  </div>
                </div>
              </div>
            </li>
          );
        })}</ul>}
      </CardBody>
    </Card>
  );
}

/* ------------------------------------------------------------------ a follow-up */

function AddToCase({ f0, into, defDays }: { f0: Frame; into: CaseDetail; defDays: number }) {
  const { x, doc, index, today } = f0;
  const r = into.row;
  const s8 = r.kind === 'section8';
  const known = new Set(into.items.map((i) => plain(i.description)));
  const [rows, setRows] = useState<Row[]>(() => (x?.items ?? []).map((i, n) => ({ ...i, key: n, state: 'open', due_set: !!i.due_on,
    add: !known.has(plain(i.description)) })));
  const openItems = into.items.filter(isOpen);
  // A failed re-inspection names what is still wrong: those of the case's items whose words it repeats.
  const failing = x && ['citation', 's8_reinspect_fail'].includes(x.doc_type);
  // On a failed letter each open item must be answered: one the letter repeats starts as not fixed, the
  // rest are asked for, in red, before the letter can be filed (owner, Dec 14 2026).
  const [states, setStates] = useState<Record<string, ItemState | null>>(() => Object.fromEntries(openItems.map((i) => [i.id,
    failing ? ((x?.items ?? []).some((n) => plain(n.description) === plain(i.description)) ? 'not_fixed' : null) : i.state])));
  const unanswered = openItems.filter((i) => !states[i.id]);
  const closes = x?.doc_type === 'compliance_letter' ? 'complied' : x?.doc_type === 's8_pass' ? 'passed' : null;
  const proposals = [
    x?.reinspect_on && x.reinspect_on !== r.reinspect_on && { key: 'reinspect', label: `Re-inspection ${fmtDate(x.reinspect_on)}${x.reinspect_window ? `, ${x.reinspect_window}` : ''}`,
      fields: { reinspect_on: x.reinspect_on, reinspect_window: x.reinspect_window } },
    !s8 && x?.fine_cents != null && { key: 'fine', label: `Fine assessed: ${fmtMoney(x.fine_cents / 100)}`, fields: { fine_assessed: true, fine_cents: x.fine_cents } },
    !s8 && !x?.fine_cents && x?.fine_threat && !r.fine_threat && { key: 'threat', label: `Fine threatened: ${x.fine_threat}`, fields: { fine_threat: x.fine_threat } },
    x?.doc_type === 'citation' && !r.cited_on && { key: 'cited', label: `Cited ${fmtDate(x.letter_date ?? today)}`, fields: { cited_on: x.letter_date ?? today } },
    s8 && x?.abated_from && x.abated_from !== r.abated_from && { key: 'abated', label: `Payment abated from ${fmtDate(x.abated_from)}`, fields: { abated_from: x.abated_from } },
    s8 && x?.contract_ends && x.contract_ends !== r.contract_ends && { key: 'ends', label: `Payment stops or contract ends if not fixed by ${fmtDate(x.contract_ends)}`, fields: { contract_ends: x.contract_ends } },
    closes && !r.closed_on && { key: 'close', label: `Close the case: ${closes === 'passed' ? 'passed' : 'the city closed it'}, ${fmtDate(x?.letter_date ?? x?.inspection_date ?? today)}`,
      fields: { closed_on: x?.letter_date ?? x?.inspection_date ?? today, closed_how: closes } },
  ].filter(Boolean) as { key: string; label: string; fields: Partial<CaseInput> }[];
  const [take, setTake] = useState<string[]>(proposals.map((p) => p.key));
  const dueOf = (row: Row) => (row.due_set ? row.due_on ?? null
    : itemDue({ comply_days: row.comply_days, comply_hours: row.comply_hours }, baseDay(x?.due_from, { received_on: today, letter_date: x?.letter_date, inspection_date: x?.inspection_date }), defDays));
  const missing = [unanswered.length > 0 && `what the inspector found on ${plural(unanswered.length, 'open item')}`,
    rows.some((row) => row.add !== false && !row.description.trim()) && 'what is wrong, on every item added'].filter(Boolean) as string[];

  const submit = () => {
    const fields = Object.assign({}, ...proposals.filter((p) => take.includes(p.key)).map((p) => p.fields)) as Partial<CaseInput>;
    const items: ItemInput[] = rows.filter((row) => row.add !== false).map(({ key: _k, due_set: _d, add: _a, editing: _e, ...row }) => ({ ...row, due_on: dueOf({ ...row, key: 0, due_set: _d }) }));
    const itemStates = openItems.filter((i) => states[i.id] && states[i.id] !== i.state).map((i) => ({ id: i.id, state: states[i.id] as ItemState, fixed_on: today }));
    f0.onSubmit({ docId: doc?.id ?? null, index, caseId: r.id, fields, items, itemStates });
  };

  return <Detail
    main={<>
      {f0.top}
      <Card aria-label="The case">
        <CardHead title={r.place} sub={`${r.title}${r.ref_no ? `${SEP}${r.ref_no}` : ''}${SEP}received ${fmtDate(r.received_on)}`}
          actions={<Badge tone={r.late ? 'stop' : 'neutral'}>{r.late ? 'Late' : r.closed_on ? 'Closed' : 'Open'}</Badge>} />
        <CardBody>
          {proposals.length > 0 ? <ul className="n-list">{proposals.map((p) => (
            <li key={p.key}>
              <span className={take.includes(p.key) ? 'n-grow' : 'n-grow n-sub'}>{p.label}</span>
              <Seg label={p.label} value={take.includes(p.key) ? 'apply' : 'skip'} onChange={(k) => setTake(k === 'apply' ? [...take.filter((t) => t !== p.key), p.key] : take.filter((t) => t !== p.key))}
                items={[{ key: 'apply', label: 'Apply' }, { key: 'skip', label: 'Leave as is' }]} />
            </li>))}
          </ul> : <p className="n-sub">Nothing on the case changes from this letter’s dates or fine; it goes on the case and its timeline.</p>}
        </CardBody>
      </Card>
      {openItems.length > 0 && <Card aria-label="The case’s open items">
        <CardHead title="The case’s open items" sub={failing ? 'The inspection failed: say what the inspector found on each one.' : 'As this letter leaves them.'} />
        <CardBody>
          <ul className="n-list">{openItems.map((i) => (
            <li key={i.id}>
              <div className="n-stack tight n-grow">
                <span>{i.seq}. {i.location ? `${i.location}: ` : ''}{i.description}</span>
                <Field label={`What the inspector found on item ${i.seq}`} error={failing && !states[i.id] ? 'Required: the inspection failed, so say whether this one was fixed.' : undefined}>
                  <Seg label={`Item ${i.seq}`} value={states[i.id]} onChange={(k) => setStates({ ...states, [i.id]: k })}
                    items={(Object.keys(STATE_LABEL) as ItemState[]).map((s) => ({ key: s, label: STATE_LABEL[s] }))} />
                </Field>
              </div>
            </li>))}
          </ul>
        </CardBody>
      </Card>}
      {(rows.length > 0 || x == null) && <ItemsCard rows={rows} setRows={setRows} dueOf={dueOf} adding />}
      <Footnote>The letter goes on the case with a line on its timeline; each change applied above is said there too.</Footnote>
    </>}
    side={<FileCard f0={f0} label="Add to the case" disabled={missing.length > 0} missing={missing} onFile={submit} />} />;
}

/** A unit's number from Rent Manager's name ("100PARK-1A" is 1A). */
function tailOf(name: string) {
  const m = /-(\w+)$/.exec(name.trim());
  return m ? m[1] : name.trim();
}
