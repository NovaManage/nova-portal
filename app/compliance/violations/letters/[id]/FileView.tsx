'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import type { CaseDetail, Issuer, PropertyPick, UnitPick, VioSettings } from '@/lib/compliance-violations-data';
import { fileLetter, letterLink, type CaseInput, type ItemInput } from '@/lib/compliance-violations-actions';
import {
  baseDay, categoriesOf, docTypeLabel, isOpen, itemDue, DOC_TYPES, KIND_LABEL, SEP, type ItemState, type Kind, type LetterDoc, type UnitMatch,
} from '@/lib/compliance-violations-core';
import { ItemFields } from '@/components/compliance/ViolationParts';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, Field, Footnote, Page, PageHead, Seg, fmtDate, fmtMoney, plural,
} from '@/components/ui';

type Row = ItemInput & { key: number; comply_days?: number | null; comply_hours?: number | null; due_set?: boolean; add?: boolean };
type OpenCase = { id: string; kind: Kind; label: string; title: string; sameRef: boolean };

const STATE_LABEL: Record<ItemState, string> = { open: 'Still open', fixed: 'Fixed', accepted: 'Accepted', not_fixed: 'Not fixed' };
const plain = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The letter as read, on a form to check: nothing is saved as the reader said it, only as the person
 * leaves it here. A new letter opens a case; a follow-up (a citation, a re-inspection date, a fine, a
 * passed or failed re-inspection) goes on the case it follows, its proposed changes each ticked to apply.
 */
export default function FileView({ doc, index, x, today, me, units, properties, issuers, people, settings, issuerId, unitMatch, offered, openCases, into, chose }: {
  doc: { id: string; file_name: string; pages: number | null } | null; index: number | null; x: LetterDoc | null; today: string; me: string | null;
  units: UnitPick[]; properties: PropertyPick[]; issuers: Issuer[]; people: { id: string; name: string }[]; settings: VioSettings;
  issuerId: string | null; unitMatch: UnitMatch | null; offered: string[]; openCases: OpenCase[]; into: CaseDetail | null; chose: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const newCaseType = !x || DOC_TYPES.find((d) => d.key === x.doc_type)?.newCase !== false;
  const [mode, setMode] = useState<'new' | 'add'>(into ? 'add' : 'new');
  const here = `/compliance/violations/letters/${doc?.id ?? 'new'}?n=${index ?? -1}`;

  const openLetter = async () => {
    if (!doc) return;
    const w = window.open('', '_blank');
    const res = await letterLink(doc.id);
    if (!('error' in res) && w) w.location.href = res.url; else { w?.close(); toast('error' in res ? res.error : 'It could not be opened.', false); }
  };

  const submit = async (input: Parameters<typeof fileLetter>[0]) => {
    setBusy(true);
    try {
      const r = await fileLetter(input);
      if ('error' in r) { toast(r.error, false); return; }
      toast(r.message);
      router.push(`/compliance/violations/${r.caseId}`);
    } catch (e: any) { toast(String(e?.message ?? e), false); }
    finally { setBusy(false); }
  };

  return (
    <Page template="form">
      <PageHead crumbs={[{ label: 'Violations and Section 8', href: '/compliance/violations' }, { label: 'Letters to check', href: '/compliance/violations/letters' }, { label: x ? docTypeLabel(x.doc_type) : 'By hand' }]}
        title={x ? `Check: ${docTypeLabel(x.doc_type)}` : doc ? `Fill in ${doc.file_name}` : 'Enter a case by hand'}
        lede={doc ? [doc.file_name, x?.pages ? `pages ${x.pages}` : doc.pages ? plural(doc.pages, 'page') : null].filter(Boolean).join(SEP) : 'For a letter that came another way, or a violation found on a visit.'}
        actions={doc ? <Button onClick={openLetter}>Open the letter</Button> : null} />

      {x && x.unsure.length > 0 && <Alert tone="warn" title="Check these: the reader was not sure">
        <ul className="n-bullets">{x.unsure.map((u, i) => <li key={i}>{u}</li>)}</ul>
      </Alert>}
      {x?.summary && <p>{x.summary}</p>}

      <Card aria-label="Which case">
        <CardHead title="Which case" sub={into ? (chose ? 'The case you chose.' : 'Found by the case number, or the unit and inspection it answers. Check it is the same case.')
          : offered.length ? 'It may follow one of the cases below; none was sure enough to choose.' : newCaseType ? 'No open case matches: it opens a new one.' : 'This kind of letter usually follows a case: choose it.'} />
        <CardBody>
          <div className="n-stack">
            <Seg label="New or existing" value={mode} onChange={(m) => setMode(m)} items={[{ key: 'new', label: 'Open a new case' }, { key: 'add', label: 'Add to an open case' }]} />
            {mode === 'add' && (
              <Field label="The case" htmlFor="into-case">
                <select id="into-case" className="n-select" value={into?.row.id ?? ''} onChange={(e) => router.replace(`${here}&case=${e.target.value || 'none'}`)}>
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

      {mode === 'new'
        ? <NewCase x={x} doc={doc} index={index} today={today} me={me} units={units} properties={properties} issuers={issuers} people={people}
            settings={settings} issuerId={issuerId} unitMatch={unitMatch} busy={busy} onSubmit={submit} />
        : into ? <AddToCase key={into.row.id} x={x} doc={doc} index={index} today={today} into={into} busy={busy} onSubmit={submit}
            defDays={into.row.kind === 'section8' ? settings.s8_default_days : settings.city_default_days} />
          : <Alert tone="info" title="Choose the case above">The letter goes on the case you choose; its proposed changes are shown before anything is saved.</Alert>}
    </Page>
  );
}

/* ------------------------------------------------------------------ a new case */

function NewCase({ x, doc, index, today, me, units, properties, issuers, people, settings, issuerId, unitMatch, busy, onSubmit }: {
  x: LetterDoc | null; doc: { id: string } | null; index: number | null; today: string; me: string | null; units: UnitPick[]; properties: PropertyPick[];
  issuers: Issuer[]; people: { id: string; name: string }[]; settings: VioSettings; issuerId: string | null; unitMatch: UnitMatch | null; busy: boolean;
  onSubmit: (i: Parameters<typeof fileLetter>[0]) => void;
}) {
  const kind0: Kind = x?.kind ?? 'city';
  const firstUnit = unitMatch?.unit ?? null;
  const [f, setF] = useState({
    kind: kind0, category: x?.category ?? (kind0 === 'city' ? 'housing' : 'annual'),
    issuer_id: issuerId ?? '', new_issuer: issuerId ? '' : x?.issuer_name ?? '', new_department: x?.issuer_department ?? '', inspection_firm: x?.inspection_firm ?? '',
    ref_no: x?.ref_no ?? '', address: x?.address ?? '', unit_name: x?.unit ?? (firstUnit ? tailOf(firstUnit.name) : ''),
    property_id: firstUnit?.property_id ?? unitMatch?.property_id ?? '', unit_key: firstUnit ? `${firstUnit.rm_location_id}-${firstUnit.rm_unit_id}` : '',
    contact_name: x?.contact_name ?? '', contact_phone: x?.contact_phone ?? '', contact_email: x?.contact_email ?? '', inspector_name: x?.inspector_name ?? '',
    letter_date: x?.letter_date ?? '', inspection_date: x?.inspection_date ?? '', received_on: today, due_from: x?.due_from ?? 'receipt',
    reinspect_on: x?.reinspect_on ?? '', reinspect_window: x?.reinspect_window ?? '',
    fine_assessed: x?.fine_cents != null, fine: x?.fine_cents != null ? String(x.fine_cents / 100) : '', fine_threat: x?.fine_threat ?? '',
    tenant_name: x?.tenant_name ?? '', abated_from: x?.abated_from ?? '', contract_ends: x?.contract_ends ?? '',
    follow_by: me ?? '', summary: x?.summary ?? '', notes: '',
  });
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const s8 = f.kind === 'section8';
  const [rows, setRows] = useState<Row[]>(() => (x?.items ?? []).map((i, n) => ({ ...i, key: n, state: 'open', due_set: !!i.due_on })));
  const base = baseDay(f.due_from as any, f);
  const defDays = s8 ? settings.s8_default_days : settings.city_default_days;
  const dueOf = (r: Row) => (r.due_set ? r.due_on ?? null : itemDue({ comply_days: r.comply_days, comply_hours: r.comply_hours }, base, defDays));

  const inProp = useMemo(() => {
    const kids = new Set([f.property_id, ...properties.filter((p) => p.parent_property_id === f.property_id).map((p) => p.id)]);
    return units.filter((u) => u.property_id && kids.has(u.property_id));
  }, [units, properties, f.property_id]);
  const candidates = unitMatch?.candidates ?? [];
  const unit = units.find((u) => `${u.rm_location_id}-${u.rm_unit_id}` === f.unit_key) ?? null;
  const cents = f.fine.trim() === '' ? null : Math.round(Number(f.fine.replace(/[$,\s]/g, '')) * 100);
  const fineBad = f.fine_assessed && (cents == null || !Number.isFinite(cents) || cents < 0);
  const missing = [!f.property_id && 'the property', !f.received_on && 'the day it was received', fineBad && 'the fine amount'].filter(Boolean) as string[];

  const submit = () => {
    const fields: Partial<CaseInput> = {
      kind: f.kind, category: f.category, issuer_id: f.issuer_id || null,
      new_issuer: !f.issuer_id && f.new_issuer.trim() ? { name: f.new_issuer, department: f.new_department || null, inspection_firm: f.inspection_firm || null } : null,
      ref_no: f.ref_no || null, property_id: f.property_id, rm_location_id: unit?.rm_location_id ?? null, rm_unit_id: unit?.rm_unit_id ?? null,
      unit_name: f.unit_name || null, address: f.address || null, contact_name: f.contact_name || null, contact_phone: f.contact_phone || null,
      contact_email: f.contact_email || null, inspector_name: s8 ? null : f.inspector_name || null, letter_date: f.letter_date || null,
      inspection_date: f.inspection_date || null, received_on: f.received_on, reinspect_on: f.reinspect_on || null, reinspect_window: f.reinspect_window || null,
      follow_by: f.follow_by || null, summary: f.summary || null, notes: f.notes || null,
      ...(s8 ? { tenant_name: f.tenant_name || null, abated_from: f.abated_from || null, contract_ends: f.contract_ends || null }
        : { fine_assessed: f.fine_assessed, fine_cents: f.fine_assessed ? cents : null, fine_threat: f.fine_threat || null }),
    };
    const items: ItemInput[] = rows.map(({ key: _k, due_set: _d, add: _a, ...r }) => ({ ...r, due_on: dueOf({ ...r, key: 0, due_set: _d }) }));
    onSubmit({ docId: doc?.id ?? null, index, caseId: null, fields, items });
  };

  const text = (k: keyof typeof f, label: string, opts: { type?: string; max?: number; hint?: string } = {}) => (
    <Field label={label} htmlFor={`nc-${k}`} optional hint={opts.hint}>
      <input id={`nc-${k}`} className="n-input" type={opts.type ?? 'text'} maxLength={opts.max ?? 160} value={String(f[k] ?? '')} onChange={(e) => set({ [k]: e.target.value } as any)} />
    </Field>
  );

  return <>
    <Card aria-label="The case">
      <CardHead title="The case" sub={x ? 'Filled in from the letter. Check each field against it.' : undefined} />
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
            <Field label={s8 ? 'Housing authority' : 'Sent by'} htmlFor="nc-iss" optional hint={!f.issuer_id && f.new_issuer ? 'Not on the list yet: it is added when you file.' : undefined}>
              <select id="nc-iss" className="n-select" value={f.issuer_id} onChange={(e) => set({ issuer_id: e.target.value })}>
                <option value="">{f.new_issuer ? `New: ${f.new_issuer}` : 'Not chosen'}</option>
                {issuers.filter((i) => i.kind === f.kind && i.active).map((i) => <option key={i.id} value={i.id}>{i.name}{i.department ? ` (${i.department})` : ''}</option>)}
              </select>
            </Field>
            {!f.issuer_id && text('new_issuer', 'New authority’s name')}
            {text('ref_no', s8 ? 'Their number' : 'Case number', { max: 80 })}
          </div>
        </div>
      </CardBody>
    </Card>

    <Card aria-label="Where">
      <CardHead title="Where" sub={unitMatch?.how === 'unit' ? 'The unit was found in Rent Manager by its address.' : unitMatch?.how === 'building' ? `The building was found; choose the unit (${plural(candidates.length, 'unit')} there).` : x ? 'No Rent Manager unit has this address: choose the property and unit.' : undefined} />
      <CardBody>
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
      </CardBody>
    </Card>

    <Card aria-label="Who and when">
      <CardHead title="Who and when" />
      <CardBody>
        <div className="n-stack loose">
        <div className="n-form-grid">
          {s8 ? text('contact_name', 'Caseworker') : text('inspector_name', 'Inspector')}
          {!s8 && text('contact_name', 'Contact named on the letter')}
          {text('contact_phone', 'Phone', { max: 60 })}
          {text('contact_email', 'Email')}
          {s8 && text('tenant_name', 'Tenant')}
          {text('letter_date', 'Letter dated', { type: 'date' })}
          {text('inspection_date', 'Inspected', { type: 'date' })}
          <Field label="Received" htmlFor="nc-rec"><input id="nc-rec" type="date" className="n-input" value={f.received_on} max={today} onChange={(e) => set({ received_on: e.target.value })} /></Field>
          <Field label="Time to comply counts from" htmlFor="nc-from" hint={`Items with no time of their own get ${plural(defDays, 'day')} (Setup).`}>
            <select id="nc-from" className="n-select" value={f.due_from} onChange={(e) => set({ due_from: e.target.value as any })}>
              <option value="receipt">The day it was received</option><option value="letter">The letter’s date</option><option value="inspection">The inspection</option>
            </select>
          </Field>
          {text('reinspect_on', 'Re-inspection', { type: 'date' })}
          {text('reinspect_window', 'Re-inspection time', { max: 80 })}
          {s8 && text('abated_from', 'Payment abated from', { type: 'date' })}
          {s8 && text('contract_ends', 'Contract ends', { type: 'date' })}
          <Field label="Followed by" htmlFor="nc-follow" optional hint="Who in the office keeps it moving.">
            <select id="nc-follow" className="n-select" value={f.follow_by} onChange={(e) => set({ follow_by: e.target.value })}>
              <option value="">Nobody yet</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>
        {!s8 && <fieldset className="n-fieldset">
          <legend>Fine</legend>
          <label className="n-check"><input type="checkbox" checked={f.fine_assessed} onChange={(e) => set({ fine_assessed: e.target.checked })} /><span>This letter assesses a fine</span></label>
          {f.fine_assessed && <Field label="Amount" htmlFor="nc-fine" error={fineBad ? 'Not an amount.' : undefined}>
            <input id="nc-fine" className="n-input" inputMode="decimal" value={f.fine} onChange={(e) => set({ fine: e.target.value })} />
          </Field>}
          {text('fine_threat', 'Fine threatened if not fixed', { max: 300 })}
        </fieldset>}
        <Field label="Description" htmlFor="nc-sum" optional hint="One line, as the list shows it.">
          <input id="nc-sum" className="n-input" maxLength={600} value={f.summary} onChange={(e) => set({ summary: e.target.value })} />
        </Field>
        </div>
      </CardBody>
    </Card>

    <ItemsCard rows={rows} setRows={setRows} dueOf={dueOf} />

    <div className="n-row">
      <Button variant="primary" busy={busy} disabled={missing.length > 0} onClick={submit}>Open the case</Button>
      {missing.length > 0 && <span className="n-sub">Still needed: {missing.join(', ')}.</span>}
    </div>
  </>;
}

function ItemsCard({ rows, setRows, dueOf, adding }: { rows: Row[]; setRows: (r: Row[]) => void; dueOf: (r: Row) => string | null; adding?: boolean }) {
  const set = (k: number, p: Partial<Row>) => setRows(rows.map((r) => (r.key === k ? { ...r, ...p, ...('due_on' in p ? { due_set: true } : {}) } : r)));
  const next = Math.max(0, ...rows.map((r) => r.key)) + 1;
  return (
    <Card aria-label="Items">
      <CardHead title={adding ? 'Items on this letter' : 'Items'} sub={adding ? 'Tick the ones to add to the case: a citation often repeats items the case has already.' : `${plural(rows.length, 'item')}. A tenant’s item goes on the work order to check, never to repair.`}
        actions={<Button size="sm" onClick={() => setRows([...rows, { key: next, description: '', responsible: 'owner', state: 'open', add: true }])}>Add an item</Button>} />
      <CardBody>
        {rows.length === 0 ? <p className="n-sub">No items read from the letter.</p> : <div className="n-stack loose">{rows.map((r, n) => (
          <fieldset key={r.key} className="n-fieldset">
            <legend>Item {n + 1}</legend>
            <div className="n-stack">
              {adding && <label className="n-check"><input type="checkbox" checked={r.add !== false} onChange={(e) => set(r.key, { add: e.target.checked })} /><span>Add this item</span></label>}
              <ItemFields idPrefix={`row${r.key}`} i={{ ...r, due_on: dueOf(r) }} set={(p) => set(r.key, p)} />
              <div className="n-row">
                {r.comply_text && <span className="n-sub">Letter says: {r.comply_text}</span>}
                <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Take it off</Button>
              </div>
            </div>
          </fieldset>))}
        </div>}
      </CardBody>
    </Card>
  );
}

/* ------------------------------------------------------------------ a follow-up */

function AddToCase({ x, doc, index, today, into, busy, onSubmit, defDays }: {
  x: LetterDoc | null; doc: { id: string } | null; index: number | null; today: string; into: CaseDetail; busy: boolean; defDays: number;
  onSubmit: (i: Parameters<typeof fileLetter>[0]) => void;
}) {
  const r = into.row;
  const s8 = r.kind === 'section8';
  const known = new Set(into.items.map((i) => plain(i.description)));
  const [rows, setRows] = useState<Row[]>(() => (x?.items ?? []).map((i, n) => ({ ...i, key: n, state: 'open', due_set: !!i.due_on,
    add: !known.has(plain(i.description)) })));
  const openItems = into.items.filter(isOpen);
  // A failed re-inspection names what is still wrong: those of the case's items whose words it repeats.
  const failing = x && ['citation', 's8_reinspect_fail'].includes(x.doc_type);
  const [states, setStates] = useState<Record<string, ItemState>>(() => Object.fromEntries(openItems.map((i) => [i.id,
    failing && (x?.items ?? []).some((n) => plain(n.description) === plain(i.description)) ? 'not_fixed' : i.state])));
  const closes = x?.doc_type === 'compliance_letter' ? 'complied' : x?.doc_type === 's8_pass' ? 'passed' : null;
  const proposals = [
    x?.reinspect_on && x.reinspect_on !== r.reinspect_on && { key: 'reinspect', label: `Re-inspection ${fmtDate(x.reinspect_on)}${x.reinspect_window ? `, ${x.reinspect_window}` : ''}`,
      fields: { reinspect_on: x.reinspect_on, reinspect_window: x.reinspect_window } },
    !s8 && x?.fine_cents != null && { key: 'fine', label: `Fine assessed: ${fmtMoney(x.fine_cents / 100)}`, fields: { fine_assessed: true, fine_cents: x.fine_cents } },
    !s8 && !x?.fine_cents && x?.fine_threat && !r.fine_threat && { key: 'threat', label: `Fine threatened: ${x.fine_threat}`, fields: { fine_threat: x.fine_threat } },
    x?.doc_type === 'citation' && !r.cited_on && { key: 'cited', label: `Cited ${fmtDate(x.letter_date ?? today)}`, fields: { cited_on: x.letter_date ?? today } },
    s8 && x?.abated_from && x.abated_from !== r.abated_from && { key: 'abated', label: `Payment abated from ${fmtDate(x.abated_from)}`, fields: { abated_from: x.abated_from } },
    s8 && x?.contract_ends && x.contract_ends !== r.contract_ends && { key: 'ends', label: `Contract ends ${fmtDate(x.contract_ends)}`, fields: { contract_ends: x.contract_ends } },
    closes && !r.closed_on && { key: 'close', label: `Close the case: ${closes === 'passed' ? 'passed' : 'the city closed it'}, ${fmtDate(x?.letter_date ?? x?.inspection_date ?? today)}`,
      fields: { closed_on: x?.letter_date ?? x?.inspection_date ?? today, closed_how: closes } },
  ].filter(Boolean) as { key: string; label: string; fields: Partial<CaseInput> }[];
  const [take, setTake] = useState<string[]>(proposals.map((p) => p.key));
  const dueOf = (row: Row) => (row.due_set ? row.due_on ?? null
    : itemDue({ comply_days: row.comply_days, comply_hours: row.comply_hours }, baseDay(x?.due_from, { received_on: today, letter_date: x?.letter_date, inspection_date: x?.inspection_date }), defDays));

  const submit = () => {
    const fields = Object.assign({}, ...proposals.filter((p) => take.includes(p.key)).map((p) => p.fields)) as Partial<CaseInput>;
    const items: ItemInput[] = rows.filter((row) => row.add !== false).map(({ key: _k, due_set: _d, add: _a, ...row }) => ({ ...row, due_on: dueOf({ ...row, key: 0, due_set: _d }) }));
    const itemStates = openItems.filter((i) => states[i.id] !== i.state).map((i) => ({ id: i.id, state: states[i.id], fixed_on: today }));
    onSubmit({ docId: doc?.id ?? null, index, caseId: r.id, fields, items, itemStates });
  };

  return <>
    <Card aria-label="The case">
      <CardHead title={r.place} sub={`${r.title}${r.ref_no ? `${SEP}${r.ref_no}` : ''}${SEP}received ${fmtDate(r.received_on)}`}
        actions={<Badge tone={r.late ? 'stop' : 'neutral'}>{r.late ? 'Late' : r.closed_on ? 'Closed' : 'Open'}</Badge>} />
      <CardBody>
        <div className="n-stack">
          {proposals.length > 0 ? <fieldset className="n-fieldset">
            <legend>What this letter changes</legend>
            <div className="n-checklist">{proposals.map((p) => (
              <label key={p.key} className="n-check"><input type="checkbox" checked={take.includes(p.key)}
                onChange={(e) => setTake(e.target.checked ? [...take, p.key] : take.filter((k) => k !== p.key))} /><span>{p.label}</span></label>))}
            </div>
          </fieldset> : <p className="n-sub">Nothing on the case changes from this letter’s dates or fine; it goes on the case and its timeline.</p>}
          {openItems.length > 0 && <fieldset className="n-fieldset">
            <legend>The case’s open items, as this letter leaves them</legend>
            <div className="n-stack">{openItems.map((i) => (
              <div key={i.id} className="n-row">
                <select className="n-select" aria-label={`Item ${i.seq}`} value={states[i.id]} onChange={(e) => setStates({ ...states, [i.id]: e.target.value as ItemState })}>
                  {(Object.keys(STATE_LABEL) as ItemState[]).map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
                </select>
                <span>{i.seq}. {i.description}</span>
              </div>))}
            </div>
          </fieldset>}
        </div>
      </CardBody>
    </Card>
    {(rows.length > 0 || x == null) && <ItemsCard rows={rows} setRows={setRows} dueOf={dueOf} adding />}
    <div className="n-row"><Button variant="primary" busy={busy} onClick={submit}>Add to the case</Button></div>
    <Footnote>The letter goes on the case with a line on its timeline; each change ticked above is said there too.</Footnote>
  </>;
}

/** A unit's number from Rent Manager's name ("100PARK-1A" is 1A). */
function tailOf(name: string) {
  const m = /-(\w+)$/.exec(name.trim());
  return m ? m[1] : name.trim();
}
