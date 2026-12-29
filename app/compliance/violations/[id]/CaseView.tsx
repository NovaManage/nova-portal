'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRun } from '@/lib/useRun';
import type { CaseDetail, CaseItem, Issuer, PropertyPick, UnitPick } from '@/lib/compliance-violations-data';
import type { CallRow, ItemInput } from '@/lib/compliance-violations-actions';
import {
  addCaseNote, attachLettersAgain, calledForReinspection, callsWith, closeCase, saveAppeal, createWorkOrder, deleteCase, letterLink, linkOrder, recordReinspection, refreshCase,
  removeItem, reopenCase, saveItem, setItemStates, suggestUnit, unlinkOrder, updateCase,
} from '@/lib/compliance-violations-actions';
import {
  categoriesOf, docTypeLabel, forTechnician, isOpen, matchUnit, needsSetting, orderText, phoneDigits, stageLabel, stageNext, unitAgrees, APPEAL_RESULT_LABEL, CALL_WHY, CLOSED_HOW, KIND_LABEL,
  ORDER_WORD_LABEL, SEP, type AppealResult, type ItemState,
} from '@/lib/compliance-violations-core';
import { ItemFields, STAGE_TONE } from '@/components/compliance/ViolationParts';
import {
  Alert, Attention, Badge, Button, Card, CardBody, CardHead, Confirm, DL, Detail, Dialog, Field, Footnote, LinkButton, Money, Page, PageHead, PropertySelect,
  Seg, TextButton, Timeline, fmtDate, fmtDateTime, fmtMoney, plural,
} from '@/components/ui';

const STATE_LABEL: Record<ItemState, string> = { open: 'Open', fixed: 'Fixed', accepted: 'Accepted', not_fixed: 'Not fixed' };
const STATE_TONE = { open: 'warn', fixed: 'ok', accepted: 'ok', not_fixed: 'stop' } as const;
const STATE_HINT: Record<ItemState, string> = { open: 'Still to do', fixed: 'We fixed it', accepted: 'The inspector accepted it', not_fixed: 'The inspector found it not fixed' };
/** A quoted note without its own full stop, so the sentence around it ends once. */
const bare = (t: string) => t.replace(/[.\s]+$/, '');
const WHO_LABEL = { owner: 'Ours', tenant: 'Tenant’s', both: 'Ours and the tenant’s' } as const;

type Ask = null | 'order' | 'link' | 'close' | 'result' | 'called' | 'appeal' | { calls: 'contact' | 'issuer' } | 'date' | 'details' | 'unit' | 'delete' | { item: CaseItem | 'new' } | { remove: CaseItem }
  | { state: CaseItem }
  | { unlink: number } | { attach: number };

/**
 * One case on the detail template. The main column says where it stands and the one next step (with its
 * button), then the items and the timeline; the side holds what needs attention, the work orders, the
 * letters and the case's details. The stage is never picked by hand: it follows the dates, the items and
 * the AppWork orders (lib/compliance-violations-core.ts stageOf).
 */
export default function CaseView({ c, today, dueSoonDays, people, issuers, properties, units, canEdit, canOrder, ordersOn }: {
  c: CaseDetail; today: string; dueSoonDays: number; people: { id: string; name: string }[]; issuers: Issuer[]; properties: PropertyPick[]; units: UnitPick[];
  canEdit: boolean; canOrder: boolean; ordersOn: boolean;
}) {
  const r = c.row;
  const { run, busy } = useRun();
  const [ask, setAsk] = useState<Ask>(null);
  const [note, setNote] = useState('');
  const close = () => setAsk(null);
  const done = (ok: boolean) => { if (ok) close(); };
  const live = c.orders.filter((o) => o.state !== 'cancelled');
  const repairs = c.items.filter(forTechnician);
  const openItems = c.items.filter(isOpen);
  const madeHere = c.orders.some((o) => o.made_here);
  const s8 = r.kind === 'section8';
  const toSet = c.items.filter(needsSetting);
  // Who is called for the re-inspection, and at which number: the case's contact, else the sender's office.
  const callWho = s8 ? 'the agency' : 'the inspector';
  const callPhone = r.contact_phone ?? r.issuer_phone;
  const ap = r.appeal;
  const saved = units.find((u) => u.rm_unit_id === r.rm_unit_id && u.rm_location_id === r.rm_location_id) ?? null;

  const attention = [
    ap?.state === 'to_file' && { title: ap.late ? `The appeal was due ${fmtDate(ap.due)}` : `File the appeal by ${fmtDate(ap.due)}`,
      line: ap.late ? 'The days to appeal the citation have passed and the work isn’t finished. File it if they still take it, and put it in under Appeal.'
        : `Cited ${fmtDate(r.cited_on)} for the missed due date, and the work isn’t finished: appeal the fine, then put it in under Appeal.`, tone: 'stop' as const },
    r.call && { title: r.call.why === 'again' ? 'Call again for the re-inspection' : `Call ${callWho} for the re-inspection`,
      line: `${CALL_WHY[r.call.why](r.kind)}${r.call.why === 'again' ? ` Last called ${fmtDate(r.call.since)}.` : ''}${callPhone ? ` ${callPhone}.` : ''}`, tone: 'warn' as const },
    r.late && { title: `Late ${plural(r.daysLate, 'day')}`, line: `Due ${fmtDate(r.due)}; ${plural(r.lateItems, 'item')} past due.`, tone: 'stop' as const },
    !r.late && r.dueSoon && { title: `Due ${fmtDate(r.due)}`, line: 'Within the days set on Setup.', tone: 'warn' as const },
    toSet.length > 0 && !r.closed_on && { title: `${plural(toSet.length, 'repair needs', 'repairs need')} your word`,
      line: `Work order #${toSet[0].order_id} is done, and the technician’s notes did not say whether ${toSet.length === 1 ? 'it was' : 'these were'} fixed. Set ${toSet.length === 1 ? 'it' : 'each'} under Items.`, tone: 'warn' as const },
    !r.closed_on && r.stage === 'needs_order' && repairs.length > 0 && { title: 'No work order for the repairs', line: `${plural(repairs.length, 'repair')} with no technician on it.`, tone: 'warn' as const },
    s8 && r.abated_from && !r.closed_on && { title: 'Payment abated', line: `Since ${fmtDate(r.abated_from)}: ${fmtMoney(r.hap_lost_cents / 100)} not paid so far.${r.contract_ends ? ` The contract ends ${fmtDate(r.contract_ends)} if it still fails.` : ''}`, tone: 'stop' as const },
    // The unit as written and the Rent Manager unit saved are two different units: one of them is wrong.
    !r.closed_on && saved && r.unit_name && !unitAgrees({ address: r.address, unit: r.unit_name }, saved, units) && saved.name.trim() !== r.unit_name && { title: 'Check the unit',
      line: `The case says “${r.unit_name}”, but its Rent Manager unit is ${saved.name.trim()}. Choose the right one under Details.`, tone: 'warn' as const },
    !r.rm_unit_id && !r.closed_on && { title: 'No Rent Manager unit chosen', line: `${r.unit_name ? `The case says “${r.unit_name}”, which is not tied to a Rent Manager unit. ` : ''}A work order needs one.`, tone: 'warn' as const },
  ].filter(Boolean) as Array<{ title: string; line: string; tone: 'stop' | 'warn' }>;

  const openLetter = async (id: string) => {
    // A new tab opened before the wait, so the browser does not block it as a pop-up.
    const w = window.open('', '_blank');
    const res = await letterLink(id);
    if (res.ok && w) w.location.href = res.url; else { w?.close(); await run(async () => res); }
  };

  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Violations and Section 8', href: `/compliance/violations${s8 ? '?kind=section8' : ''}` }, { label: r.place }]}
        title={r.place}
        badge={<Badge tone={r.late ? 'stop' : STAGE_TONE[r.stage]}>{r.late ? `Late ${plural(r.daysLate, 'day')}` : stageLabel(r.stage)}</Badge>}
        lede={[r.title, [r.ref_no && `Their number ${r.ref_no}`, `Received ${fmtDate(r.received_on)}`, r.due && !r.closed_on && `Due by ${fmtDate(r.due)}`].filter(Boolean).join(SEP)]}
        actions={canEdit && !madeHere ? <Button variant="danger" size="sm" onClick={() => setAsk('delete')}>Delete this case</Button> : null} />

      <Detail
        main={<>
          <Card aria-label="What's next">
            <CardHead title={r.closed_on ? 'Closed' : 'What’s next'}
              sub={r.closed_on ? `${fmtDate(r.closed_on)}${SEP}${CLOSED_HOW.find((x) => x.key === r.closed_how)?.label ?? 'Closed'}` : stageNext(r.stage, r.kind)} />
            {canEdit && <CardBody>
              <div className="n-row">
                {r.closed_on ? <Button busy={busy} onClick={() => run(() => reopenCase(r.id))}>Open it again</Button> : <>
                  {/* The order is made on the Rent Manager unit, so that is chosen first (Dec 29 2026: a unit
                      typed as the letter wrote it often can’t be found in AppWork). */}
                  {r.stage === 'needs_order' && !r.rm_unit_id && <Button variant="primary" onClick={() => setAsk('unit')}>Choose the unit</Button>}
                  {r.stage === 'needs_order' && canOrder && <Button variant={r.rm_unit_id ? 'primary' : undefined} disabled={!ordersOn || !r.rm_unit_id} onClick={() => setAsk('order')}>Make the work order</Button>}
                  {r.stage === 'needs_order' && <Button onClick={() => setAsk('link')}>Link an order made in AppWork</Button>}
                  {r.stage === 'work_ordered' && <Button busy={busy} onClick={() => run(() => refreshCase(r.id))}>Check AppWork now</Button>}
                  {r.call && <Button variant="primary" onClick={() => setAsk('called')}>{r.call.why === 'again' ? 'Called again' : `Called ${callWho}`}</Button>}
                  {r.stage === 'reinspect_requested' && !r.call && <Button onClick={() => setAsk('called')}>Called again</Button>}
                  {['work_done', 'reinspect_requested', 'work_ordered'].includes(r.stage) && <Button variant={r.stage === 'reinspect_requested' && !r.call ? 'primary' : undefined} onClick={() => setAsk('date')}>Put in the re-inspection date</Button>}
                  {['reinspect_scheduled', 'result_due'].includes(r.stage) && <Button variant={r.stage === 'result_due' && !r.call ? 'primary' : undefined} onClick={() => setAsk('result')}>Record the result</Button>}
                  {r.stage === 'reinspect_scheduled' && <Button onClick={() => setAsk('date')}>Change the date</Button>}
                  <Button variant="ghost" onClick={() => setAsk('close')}>Close the case</Button>
                </>}
              </div>
              {r.call && callPhone && <p className="n-sub">{s8 ? 'The agency' : 'The inspector'}: <a className="n-link" href={`tel:${phoneDigits(callPhone) ?? callPhone}`}>{callPhone}</a>{phoneDigits(callPhone) && <>{SEP}<TextButton onClick={() => setAsk({ calls: r.contact_phone ? 'contact' : 'issuer' })}>Calls with this number</TextButton></>}</p>}
              {r.stage === 'needs_order' && canOrder && ordersOn && !r.rm_unit_id && <p className="n-sub">Choose the Rent Manager unit, and then the work order can be made.</p>}
              {r.stage === 'needs_order' && canOrder && !ordersOn && <p className="n-sub">Making work orders from the portal is switched off. Make it in AppWork, then link it here by its number.</p>}
            </CardBody>}
          </Card>

          <Card aria-label="Items">
            <CardHead title="Items" sub={`${plural(openItems.length, 'open item')}${c.items.length !== openItems.length ? ` of ${c.items.length}` : ''}. A finished work order sets them; a tenant’s item is checked on the order, never repaired.`}
              actions={canEdit && !r.closed_on ? <Button size="sm" onClick={() => setAsk({ item: 'new' })}>Add an item</Button> : null} />
            <CardBody>
              <ItemList items={c.items} today={today} edit={canEdit && !r.closed_on} busy={busy}
                onState={(i) => setAsk({ state: i })}
                onChange={(i) => setAsk({ item: i })} onRemove={(i) => setAsk({ remove: i })} />
            </CardBody>
          </Card>

          <Card aria-label="Timeline">
            <CardHead title="Timeline" sub={plural(c.events.length, 'entry', 'entries')} />
            {canEdit && <CardBody>
              <div className="n-stack">
                <Field label="A note" htmlFor="case-note" hint="A call to the inspector, what the tenant said, anything the next person should know.">
                  <textarea id="case-note" className="n-textarea" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <div><Button busy={busy} disabled={!note.trim()} onClick={() => run(() => addCaseNote(r.id, note)).then(({ ok }) => { if (ok) setNote(''); })}>Add the note</Button></div>
              </div>
            </CardBody>}
            <CardBody>
              {c.events.length === 0 ? <p className="n-sub">Nothing yet.</p>
                : <Timeline items={c.events.map((e) => ({ when: fmtDateTime(e.at), what: <div className="n-prewrap">{e.text}</div>, who: e.by_name ?? (e.kind === 'appwork' ? 'From AppWork' : undefined) }))} />}
            </CardBody>
          </Card>
        </>}
        side={<>
          <Attention items={attention} />

          {!s8 && (ap || r.cited_on) && <Card aria-label="Appeal">
            <CardHead title="Appeal" level={3} sub={!ap ? 'Cited; no appeal filed.' : ap.state === 'to_file' ? `To file by ${fmtDate(ap.due)}` : ap.state === 'filed' ? 'Filed; waiting for a hearing date.'
              : ap.state === 'hearing' ? `Hearing ${fmtDate(r.appeal_hearing_on)}` : APPEAL_RESULT_LABEL[r.appeal_result!]}
              actions={canEdit ? <Button size="sm" variant={ap?.state === 'to_file' ? 'primary' : undefined} onClick={() => setAsk('appeal')}>{r.appeal_filed_on ? 'Update' : 'Filed it'}</Button> : null} />
            <CardBody>
              <DL items={[
                { label: 'Cited', value: fmtDate(r.cited_on) },
                ap?.due && { label: 'Last day to appeal', value: fmtDate(ap.due) },
                r.appeal_filed_on && { label: 'Filed', value: fmtDate(r.appeal_filed_on) },
                r.appeal_hearing_on && { label: 'Hearing', value: fmtDate(r.appeal_hearing_on) },
                r.appeal_result && { label: 'Decided', value: `${APPEAL_RESULT_LABEL[r.appeal_result]}${r.appeal_decided_on ? `, ${fmtDate(r.appeal_decided_on)}` : ''}` },
                r.appeal_fine_cents != null && { label: 'Fine after the appeal', value: <Money value={r.appeal_fine_cents / 100} /> },
                r.appeal_note && { label: 'Notes', value: <span className="n-prewrap">{r.appeal_note}</span> },
              ]} />
            </CardBody>
          </Card>}

          <Card aria-label="Work orders">
            <CardHead title="Work orders" level={3} sub={live.length ? undefined : 'None yet.'} />
            {c.orders.length > 0 && <CardBody>
              <ul className="n-list">{c.orders.map((o) => (
                <li key={o.order_id}>
                  <div className="n-strong">{o.ticket ? `${o.ticket} (#${o.order_id})` : `#${o.order_id}`}</div>
                  <div className="n-sub">{[o.status ?? 'Status not read yet', o.assigned_to ? `Technician: ${o.assigned_to}` : o.state === 'open' ? 'No technician yet' : null,
                    o.completed_at && `Done ${fmtDate(o.completed_at.slice(0, 10))}`, o.made_here ? 'Made here' : 'Linked'].filter(Boolean).join(SEP)}</div>
                  {canEdit && <div className="n-row">
                    {o.made_here && canOrder && <Button size="sm" variant="ghost" onClick={() => setAsk({ attach: o.order_id })}>Attach the letters again</Button>}
                    {!o.made_here && <Button size="sm" variant="ghost" onClick={() => setAsk({ unlink: o.order_id })}>Take it off</Button>}
                  </div>}
                </li>))}
              </ul>
            </CardBody>}
            {canEdit && !r.closed_on && <CardBody>
              <div className="n-row">
                {live.length > 0 && <Button size="sm" busy={busy} onClick={() => run(() => refreshCase(r.id))}>Check AppWork now</Button>}
                <Button size="sm" onClick={() => setAsk('link')}>{live.length ? 'Link another order' : 'Link an order made in AppWork'}</Button>
              </div>
            </CardBody>}
          </Card>

          <Card aria-label="Letters">
            <CardHead title="Letters" level={3} sub={c.docs.length ? undefined : 'None on this case.'}
              actions={canEdit ? <LinkButton size="sm" href={`/compliance/violations/letters?case=${r.id}`}>Add a letter</LinkButton> : null} />
            {c.docs.length > 0 && <CardBody>
              <ul className="n-list">{c.docs.map((d) => {
                const kinds = (d.reading?.documents ?? []).filter((x) => x.filed_case_id === r.id).map((x) => docTypeLabel(x.doc_type));
                return <li key={d.id}>
                  <TextButton onClick={() => openLetter(d.id)}>{d.file_name}</TextButton>
                  <div className="n-sub">{[kinds.join(', ') || null, d.pages ? plural(d.pages, 'page') : null, `Uploaded ${fmtDate(d.created_at.slice(0, 10))}`].filter(Boolean).join(SEP)}</div>
                </li>;
              })}</ul>
            </CardBody>}
          </Card>

          {s8 && <Card aria-label="Housing payment">
            <CardHead title="Housing payment" level={3} sub={r.hap_read_at ? `From Rent Manager, ${fmtDateTime(r.hap_read_at)}` : 'Not read from Rent Manager yet.'} />
            <CardBody>
              <DL items={[
                { label: 'Tenant', value: r.tenant_name ?? '' },
                (r.tenant_phone || r.tenant_email) && { label: 'Tenant’s phone and email', value: [r.tenant_phone, r.tenant_email].filter(Boolean).join(SEP) },
                { label: 'Monthly housing payment', value: r.hap_cents != null ? <Money value={r.hap_cents / 100} /> : 'Not read yet' },
                { label: 'Abated from', value: r.abated_from ? fmtDate(r.abated_from) : 'Not abated' },
                r.abated_from && { label: 'Not paid so far', value: <Money value={r.hap_lost_cents / 100} /> },
                r.contract_ends && { label: 'Payment stops or contract ends if not fixed by', value: fmtDate(r.contract_ends) },
              ]} />
            </CardBody>
          </Card>}

          <Card aria-label="Details">
            <CardHead title="Details" level={3} actions={canEdit ? <Button size="sm" onClick={() => setAsk('details')}>Change</Button> : null} />
            <CardBody>
              <DL items={[
                { label: 'Kind', value: KIND_LABEL[r.kind] },
                { label: s8 ? 'Agency' : 'Sent by', value: r.issuer ?? '' },
                { label: s8 ? 'Caseworker' : 'Inspector', value: (s8 ? r.contact_name : r.inspector_name ?? r.contact_name) ?? '' },
                s8 && r.inspector_name && { label: 'Inspector', value: r.inspector_name },
                (r.contact_phone || r.contact_email) && { label: 'Contact', value: <>{r.contact_phone && <Phone phone={r.contact_phone} onCalls={() => setAsk({ calls: 'contact' })} />}{r.contact_phone && r.contact_email && SEP}{r.contact_email}</> },
                r.issuer_phone && r.issuer_phone !== r.contact_phone && { label: s8 ? 'Agency’s phone' : 'Office phone', value: <Phone phone={r.issuer_phone} onCalls={() => setAsk({ calls: 'issuer' })} /> },
                { label: 'Their number', value: r.ref_no ?? '', mono: true },
                r.lookup && { label: 'Their records', value: <a className="n-link" href={r.lookup} target="_blank" rel="noreferrer">Look this address up</a> },
                { label: 'Property', value: r.property },
                { label: 'Unit', value: r.unit_name ?? (r.rm_unit_id ? 'Chosen' : 'Not chosen') },
                r.letter_date && { label: 'Letter dated', value: fmtDate(r.letter_date) },
                r.inspection_date && { label: 'Inspected', value: fmtDate(r.inspection_date) },
                { label: 'Received', value: fmtDate(r.received_on) },
                r.reinspect_requested_on && { label: 'Called for re-inspection', value: fmtDate(r.reinspect_requested_on) },
                r.reinspect_on && { label: 'Re-inspection', value: `${fmtDate(r.reinspect_on)}${r.reinspect_window ? `, ${r.reinspect_window}` : ''}` },
                !s8 && { label: 'Fine', value: r.fine_assessed ? <><Money value={(r.fine_cents ?? 0) / 100} />{r.fine_paid_on ? ` paid ${fmtDate(r.fine_paid_on)}` : ''}</> : r.fine_threat ? `None yet; threatened: ${r.fine_threat}` : 'None assessed' },
                { label: 'Followed by', value: r.follow_name ?? 'Nobody' },
                // Notes are the history's (Add a note); this shows only what the old notes field held until the move to the history.
                r.notes && { label: 'Notes', value: <span className="n-prewrap">{r.notes}</span> },
              ]} />
            </CardBody>
          </Card>

          {c.writes.some((w) => !w.ok) && <Footnote>A write to AppWork did not go through on {fmtDateTime(c.writes.find((w) => !w.ok)!.at)}. Check AppWork before making the order again.</Footnote>}
        </>} />

      {ask === 'order' && (
        <Confirm title="Make the work order in AppWork?" confirmLabel="Make the work order" busy={busy} onClose={close}
          onConfirm={() => run(() => createWorkOrder(r.id)).then(({ ok }) => done(ok))}>
          <p>This makes one work order in AppWork for {r.place}, due {fmtDate(r.due)}. AppWork chooses the technician; the letters go on it as a note.</p>
          <pre className="n-pre">{orderText({ kind: r.kind, category: r.category, ref_no: r.ref_no, issuer: r.issuer, reinspect_on: r.reinspect_on }, c.items, (d) => fmtDate(d))}</pre>
        </Confirm>
      )}
      {ask === 'link' && <LinkDialog busy={busy} onClose={close} onSave={(n) => run(() => linkOrder(r.id, n)).then(({ ok }) => done(ok))} />}
      {ask === 'called' && <CalledDialog who={callWho} phone={callPhone} last={r.reinspect_requested_on} today={today} busy={busy} onClose={close}
        onSave={(input) => run(() => calledForReinspection(r.id, input)).then(({ ok }) => done(ok))} />}
      {ask && typeof ask === 'object' && 'calls' in ask && <CallsDialog caseId={r.id} whose={ask.calls}
        canMark={canEdit && !r.closed_on && (!!r.call || r.stage === 'reinspect_requested')}
        busy={busy} onClose={close} onMark={(on) => run(() => calledForReinspection(r.id, { on })).then(({ ok }) => done(ok))} />}
      {ask === 'appeal' && <AppealDialog r={r} today={today} busy={busy} onClose={close} onSave={(input) => run(() => saveAppeal(r.id, input)).then(({ ok }) => done(ok))} />}
      {ask === 'date' && <ReinspectDate initial={r.reinspect_on} window={r.reinspect_window} busy={busy} onClose={close}
        onSave={(d, w) => run(() => updateCase(r.id, { reinspect_on: d, reinspect_window: w })).then(({ ok }) => done(ok))} />}
      {ask === 'result' && <ResultDialog s8={s8} items={openItems} today={today} initial={r.reinspect_on} busy={busy} onClose={close}
        onSave={(input) => run(() => recordReinspection(r.id, input)).then(({ ok }) => done(ok))} />}
      {ask === 'close' && <CloseDialog s8={s8} today={today} busy={busy} onClose={close} onSave={(input) => run(() => closeCase(r.id, input)).then(({ ok }) => done(ok))} />}
      {ask === 'unit' && <UnitDialog r={r} properties={properties} units={units} busy={busy} onClose={close}
        onSave={(f) => run(() => updateCase(r.id, f)).then(({ ok }) => done(ok))} />}
      {ask === 'details' && <DetailsDialog c={c} people={people} issuers={issuers} properties={properties} units={units} busy={busy} onClose={close}
        onSave={(f) => run(() => updateCase(r.id, f)).then(({ ok }) => done(ok))} />}
      {ask === 'delete' && (
        <Confirm danger title="Delete this case?" confirmLabel="Delete the case for good" busy={busy} onClose={close}
          onConfirm={() => run(() => deleteCase(r.id)).then(({ ok }) => { if (ok) window.location.assign('/compliance/violations'); })}>
          <p>Only for a case opened by mistake: its items and timeline go, and its letters go back to Letters to check. A real case is closed instead, so its history stays.</p>
        </Confirm>
      )}
      {ask && typeof ask === 'object' && 'item' in ask && <ItemDialog item={ask.item === 'new' ? null : ask.item} busy={busy} onClose={close}
        onSave={(i) => run(() => saveItem(r.id, i)).then(({ ok }) => done(ok))} />}
      {ask && typeof ask === 'object' && 'state' in ask && <StateDialog item={ask.state} today={today} busy={busy} onClose={close}
        onSave={(st, on) => run(() => setItemStates(r.id, [{ id: ask.state.id, state: st }], on)).then(({ ok }) => done(ok))} />}
      {ask && typeof ask === 'object' && 'remove' in ask && (
        <Confirm danger title="Take this item off?" confirmLabel="Take it off" busy={busy} onClose={close}
          onConfirm={() => run(() => removeItem(r.id, ask.remove.id)).then(({ ok }) => done(ok))}>
          <p>{ask.remove.description}</p><p className="n-sub">For an item entered by mistake. An item fixed or accepted is marked so instead.</p>
        </Confirm>
      )}
      {ask && typeof ask === 'object' && 'unlink' in ask && (
        <Confirm title={`Take order #${ask.unlink} off this case?`} confirmLabel="Take it off" busy={busy} onClose={close}
          onConfirm={() => run(() => unlinkOrder(r.id, ask.unlink)).then(({ ok }) => done(ok))}>
          <p>The order stays in AppWork as it is; only this case stops following it.</p>
        </Confirm>
      )}
      {ask && typeof ask === 'object' && 'attach' in ask && (
        <Confirm title={`Attach the letters to order #${ask.attach} again?`} confirmLabel="Attach them" busy={busy} onClose={close}
          onConfirm={() => run(() => attachLettersAgain(r.id, ask.attach)).then(({ ok }) => done(ok))}>
          <p>Every letter on this case goes on the order in AppWork as a new note, for when a letter came after the order was made.</p>
        </Confirm>
      )}
    </Page>
  );
}

/**
 * The case's items as rows (owner, Dec 14 2026: the state was a cramped select in a table column and got
 * cut off). Each row says what is wrong and where, whose it is, when it is due and what the work order
 * said of it, with its state always shown in full. Changing the state takes a button, a choice and a
 * confirmation (owner, Dec 14 2026: one click was too easy to press by mistake).
 */
function ItemList({ items, today, edit, onState, onChange, onRemove }: { items: CaseItem[]; today: string; edit: boolean; busy: boolean;
  onState: (i: CaseItem) => void; onChange: (i: CaseItem) => void; onRemove: (i: CaseItem) => void }) {
  if (!items.length) return <p className="n-sub">No items yet. Add them from the letter.</p>;
  return (
    <ul className="n-list">{items.map((i) => {
      const late = isOpen(i) && !!i.due_on && i.due_on < today && i.responsible !== 'tenant';
      const ask = needsSetting(i);
      return (
        <li key={i.id}>
          <div className="n-stack tight n-grow">
            <div className="n-row tight">
              <span className="n-strong">{i.seq}. {i.location ?? 'Item'}</span>
              {i.responsible !== 'owner' && <Badge tone={i.responsible === 'tenant' ? 'slate' : 'plum'}>{WHO_LABEL[i.responsible]}</Badge>}
              {i.paperwork && <Badge tone="slate">Paperwork</Badge>}
              {late && <Badge tone="stop">Late</Badge>}
            </div>
            <div className={isOpen(i) ? 'n-prewrap' : 'n-prewrap n-sub'}>{i.description}</div>
            <div className="n-sub">{[i.code, i.action, i.due_on && `Due ${fmtDate(i.due_on)}`, i.comply_text,
              !isOpen(i) && i.fixed_on && `${STATE_LABEL[i.state]} ${fmtDate(i.fixed_on)}`].filter(Boolean).join(SEP)}</div>
            {i.order_word && !ask && <div className="n-sub">Work order #{i.order_id}: {ORDER_WORD_LABEL[i.order_word]}{i.order_note ? `: “${bare(i.order_note)}”` : ''}</div>}
            {ask && <Alert slim tone="warn" title={i.order_word === 'not_done'
              ? `Work order #${i.order_id} says it was not done${i.order_note ? `: “${bare(i.order_note)}”` : ''}. Set it once you know.`
              : `Work order #${i.order_id} is done but its notes do not say whether this was fixed${i.order_note ? ` (“${bare(i.order_note)}”)` : ''}. Set it.`} />}

            <div className="n-row between">
              <div className="n-row tight">
                <Badge tone={STATE_TONE[i.state]}>{STATE_LABEL[i.state]}</Badge>
                {edit && <Button size="sm" variant={ask ? 'primary' : 'secondary'} onClick={() => onState(i)}>Set the state</Button>}
              </div>
              {edit && <div className="n-row end">
                <TextButton onClick={() => onChange(i)}>Change</TextButton>
                <TextButton onClick={() => onRemove(i)}>Take off</TextButton>
              </div>}
            </div>
          </div>
        </li>
      );
    })}</ul>
  );
}

/** One item's state, chosen and then confirmed: nothing changes until the button that names the new state. */
function StateDialog({ item, today, busy, onClose, onSave }: { item: CaseItem; today: string; busy: boolean; onClose: () => void;
  onSave: (s: ItemState, on: string) => void }) {
  const [st, setSt] = useState<ItemState | null>(null);
  const [on, setOn] = useState(today);
  const dated = st === 'fixed' || st === 'accepted';
  return (
    <Dialog title={`The state of item ${item.seq}`} onClose={onClose}
      footer={<div className="n-row">
        <Button variant="primary" busy={busy} disabled={!st || st === item.state || (dated && !on)} onClick={() => st && onSave(st, on)}>
          {st && st !== item.state ? `Mark it ${STATE_LABEL[st].toLowerCase()}` : 'Choose the new state'}
        </Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>}>
      <div className="n-stack">
        <p>{item.location ? `${item.location}: ` : ''}{item.description}</p>
        <p className="n-sub">It is {STATE_LABEL[item.state].toLowerCase()} now.</p>
        <Field label="The new state">
          <Seg label="The new state" value={st ?? ''} onChange={(k) => setSt(k as ItemState)}
            items={(Object.keys(STATE_LABEL) as ItemState[]).filter((k) => k !== item.state).map((k) => ({ key: k, label: STATE_LABEL[k], title: STATE_HINT[k] }))} />
        </Field>
        {st && <p className="n-sub">{STATE_HINT[st]}.</p>}
        {dated && <Field label={st === 'fixed' ? 'Fixed on' : 'Accepted on'} htmlFor="state-on">
          <input id="state-on" type="date" className="n-input" value={on} max={today} onChange={(e) => setOn(e.target.value)} />
        </Field>}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ dialogs */

function Foot({ busy, label, onClose, onSave, disabled }: { busy: boolean; label: string; onClose: () => void; onSave: () => void; disabled?: boolean }) {
  return <div className="n-row"><Button variant="primary" busy={busy} disabled={disabled} onClick={onSave}>{label}</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>;
}

function LinkDialog({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (n: string) => void }) {
  const [n, setN] = useState('');
  return <Dialog title="Link an order made in AppWork" onClose={onClose} footer={<Foot busy={busy} label="Link it" disabled={!n.trim()} onClose={onClose} onSave={() => onSave(n)} />}>
    <Field label="The order’s number" htmlFor="link-no" hint="As AppWork shows it, with or without the #. The portal reads the order; it changes nothing in AppWork.">
      <input id="link-no" className="n-input" inputMode="numeric" value={n} onChange={(e) => setN(e.target.value)} />
    </Field>
  </Dialog>;
}

/** A phone number that dials on a phone, with the calls with it from Telebroad a click away. */
function Phone({ phone, onCalls }: { phone: string; onCalls: () => void }) {
  const d = phoneDigits(phone);
  if (!d) return <>{phone}</>;
  return <><a className="n-link" href={`tel:${d}`}>{phone}</a> <TextButton size="sm" onClick={onCalls}>Calls</TextButton></>;
}

/**
 * We called for the re-inspection (owner, Dec 14 2026: "add a state for called the inspector and date it").
 * The day is today unless changed; what was said goes on the timeline.
 */
function CalledDialog({ who, phone, last, today, busy, onClose, onSave }: { who: string; phone: string | null; last: string | null; today: string; busy: boolean;
  onClose: () => void; onSave: (i: { on: string; note: string | null }) => void }) {
  const [on, setOn] = useState(today);
  const [note, setNote] = useState('');
  return <Dialog title={`Called ${who} for the re-inspection`} onClose={onClose}
    footer={<Foot busy={busy} label="Save the call" disabled={!on} onClose={onClose} onSave={() => onSave({ on, note: note.trim() || null })} />}>
    <div className="n-stack">
      {phone && <p>Their number: <a className="n-link" href={`tel:${phoneDigits(phone) ?? phone}`}>{phone}</a></p>}
      {last && <p className="n-sub">Last called {fmtDate(last)}.</p>}
      <Field label="Called on" htmlFor="call-on"><input id="call-on" type="date" className="n-input" value={on} max={today} onChange={(e) => setOn(e.target.value)} /></Field>
      <Field label="What they said" htmlFor="call-note" optional hint="Left a message, will call back, coming next week. A day they set goes in with Put in the re-inspection date.">
        <textarea id="call-note" className="n-textarea" rows={2} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </div>
  </Dialog>;
}

const talk = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)} min${sec % 60 ? ` ${sec % 60} s` : ''}` : `${sec} s`);
const callTime = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const callDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const dashed = (d: string) => d.replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3');

/**
 * The calls with the inspector's or agency's number over the last year, from Telebroad (owner, Dec 14 2026:
 * "make the inspector's phone number a link to Telebroad that will show you all the call history").
 * Read when opened, never stored. An outgoing call can be saved as the call for the re-inspection.
 */
function CallsDialog({ caseId, whose, canMark, busy, onClose, onMark }: { caseId: string; whose: 'contact' | 'issuer'; canMark: boolean; busy: boolean;
  onClose: () => void; onMark: (on: string) => void }) {
  const [res, setRes] = useState<Awaited<ReturnType<typeof callsWith>> | null>(null);
  useEffect(() => { let live = true; callsWith(caseId, whose).then((x) => { if (live) setRes(x); }); return () => { live = false; }; }, [caseId, whose]);
  const ok = res && 'phone' in res ? res : null;
  return <Dialog wide title={ok ? `Calls with ${dashed(ok.phone)}` : 'Calls with this number'} onClose={onClose}
    footer={<div className="n-row">
      {ok && <a className="n-btn" href={`tel:${ok.phone}`}>Call {dashed(ok.phone)}</a>}
      {ok?.numberLink && <a className="n-btn" href={ok.numberLink} target="_blank" rel="noreferrer">Open in Telebroad</a>}
      <Button variant="ghost" onClick={onClose}>Close</Button>
    </div>}>
    {!res ? <p className="n-sub">Reading Telebroad…</p>
      : 'error' in res ? <Alert slim tone="warn" title={res.error} />
      : !ok.calls.length ? <p className="n-sub">No calls with this number in the last year.</p>
      : <div className="n-stack">
        <p className="n-sub">{plural(ok.calls.length, 'call')} in the last year, newest first, from Telebroad.</p>
        <ul className="n-list">{ok.calls.map((x: CallRow) => (
          <li key={x.id}>
            <div className="n-stack tight n-grow">
              <div className="n-row tight">
                <span className="n-strong">{callTime(x.time)}</span>
                <Badge tone={x.direction === 'out' ? 'slate' : 'plum'}>{x.direction === 'out' ? 'We called' : 'They called'}</Badge>
                {x.talkSec === 0 && <Badge tone="warn">No answer</Badge>}
              </div>
              <div className="n-sub">{[x.with && (x.direction === 'out' ? `From ${x.with}` : `To ${x.with}`), x.status, x.talkSec > 0 && `Talked ${talk(x.talkSec)}`].filter(Boolean).join(SEP)}</div>
            </div>
            <div className="n-row end">
              {x.link && <a className="n-link" href={x.link} target="_blank" rel="noreferrer">In Telebroad</a>}
              {canMark && x.direction === 'out' && <Button size="sm" busy={busy} onClick={() => onMark(callDay(x.time))}>Save as the call for the re-inspection</Button>}
            </div>
          </li>))}
        </ul>
      </div>}
  </Dialog>;
}

/**
 * A citation's appeal (owner, Dec 14 2026: "we get 10 days to appeal ... the portal should track the appeal
 * process"): filed, the hearing, and how it ended with the fine after it.
 */
function AppealDialog({ r, today, busy, onClose, onSave }: { r: CaseDetail['row']; today: string; busy: boolean; onClose: () => void;
  onSave: (i: { filed_on: string | null; hearing_on: string | null; result: AppealResult | null; decided_on: string | null; fine_cents: number | null; note: string | null }) => void }) {
  const [filed, setFiled] = useState(r.appeal_filed_on ?? today);
  const [hearing, setHearing] = useState(r.appeal_hearing_on ?? '');
  const [result, setResult] = useState<AppealResult | null>(r.appeal_result);
  const [decided, setDecided] = useState(r.appeal_decided_on ?? today);
  const [fine, setFine] = useState(r.appeal_fine_cents != null ? String(r.appeal_fine_cents / 100) : r.fine_cents != null ? String(r.fine_cents / 100) : '');
  const [note, setNote] = useState(r.appeal_note ?? '');
  const needsFine = result === 'reduced' || result === 'lost';
  const cents = fine.trim() === '' ? null : Math.round(Number(fine.replace(/[$,\s]/g, '')) * 100);
  const badFine = needsFine && (cents == null || !Number.isFinite(cents) || cents < 0);
  return <Dialog wide title="The appeal" onClose={onClose}
    footer={<Foot busy={busy} label="Save the appeal" disabled={!filed || badFine || (!!result && !decided)} onClose={onClose}
      onSave={() => onSave({ filed_on: filed, hearing_on: hearing || null, result, decided_on: result ? decided : null, fine_cents: needsFine ? cents : null, note: note.trim() || null })} />}>
    <div className="n-stack">
      {r.appeal?.due && <p className="n-sub">Cited {fmtDate(r.cited_on)}; the last day to appeal is {fmtDate(r.appeal.due)}.</p>}
      <div className="n-form-grid">
        <Field label="Filed on" htmlFor="ap-filed"><input id="ap-filed" type="date" className="n-input" value={filed} max={today} onChange={(e) => setFiled(e.target.value)} /></Field>
        <Field label="Hearing" htmlFor="ap-hear" optional hint="When they set one."><input id="ap-hear" type="date" className="n-input" value={hearing} onChange={(e) => setHearing(e.target.value)} /></Field>
      </div>
      <Field label="How it ended">
        <Seg label="How it ended" value={result ?? 'open'} onChange={(k) => setResult(k === 'open' ? null : k as AppealResult)}
          items={[{ key: 'open', label: 'Not decided yet' }, ...(Object.keys(APPEAL_RESULT_LABEL) as AppealResult[]).map((k) => ({ key: k, label: APPEAL_RESULT_LABEL[k] }))]} />
      </Field>
      {result && <div className="n-form-grid">
        <Field label="Decided on" htmlFor="ap-dec"><input id="ap-dec" type="date" className="n-input" value={decided} max={today} onChange={(e) => setDecided(e.target.value)} /></Field>
        {needsFine && <Field label="Fine after the appeal" htmlFor="ap-fine" error={badFine ? 'Give the amount.' : undefined}>
          <input id="ap-fine" className="n-input" inputMode="decimal" aria-invalid={badFine || undefined} value={fine} onChange={(e) => setFine(e.target.value)} />
        </Field>}
      </div>}
      <Field label="Notes" htmlFor="ap-note" optional><textarea id="ap-note" className="n-textarea" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </div>
  </Dialog>;
}

function ReinspectDate({ initial, window: w0, busy, onClose, onSave }: { initial: string | null; window: string | null; busy: boolean; onClose: () => void;
  onSave: (d: string, w: string | null) => void }) {
  const [d, setD] = useState(initial ?? '');
  const [w, setW] = useState(w0 ?? '');
  return <Dialog title="The re-inspection" onClose={onClose} footer={<Foot busy={busy} label="Save the date" disabled={!d} onClose={onClose} onSave={() => onSave(d, w.trim() || null)} />}>
    <div className="n-stack">
      <Field label="Day" htmlFor="ri-day"><input id="ri-day" type="date" className="n-input" value={d} onChange={(e) => setD(e.target.value)} /></Field>
      <Field label="Time" htmlFor="ri-win" optional hint="As the letter gives it, e.g. 9:00 AM to 12:00 PM."><input id="ri-win" className="n-input" value={w} maxLength={80} onChange={(e) => setW(e.target.value)} /></Field>
    </div>
  </Dialog>;
}

function ResultDialog({ s8, items, today, initial, busy, onClose, onSave }: { s8: boolean; items: CaseItem[]; today: string; initial: string | null; busy: boolean;
  onClose: () => void; onSave: (i: { on: string; result: 'passed' | 'failed'; notFixed?: string[]; abated_from?: string | null; contract_ends?: string | null }) => void }) {
  const [on, setOn] = useState(initial && initial <= today ? initial : today);
  const [result, setResult] = useState<'passed' | 'failed' | null>(null);
  const [nf, setNf] = useState<string[]>(items.map((i) => i.id));
  const [abated, setAbated] = useState('');
  const [ends, setEnds] = useState('');
  return <Dialog wide title="What the re-inspection found" onClose={onClose}
    footer={<Foot busy={busy} label={result === 'passed' ? 'Record it and close the case' : 'Record the result'} disabled={!on || !result || (result === 'failed' && !nf.length)} onClose={onClose}
      onSave={() => onSave({ on, result: result!, notFixed: nf, abated_from: abated || null, contract_ends: ends || null })} />}>
    <div className="n-stack">
      <Field label="Re-inspected on" htmlFor="res-on"><input id="res-on" type="date" className="n-input" value={on} max={today} onChange={(e) => setOn(e.target.value)} /></Field>
      <Seg label="Result" value={result} onChange={setResult} items={[{ key: 'passed', label: 'Passed' }, { key: 'failed', label: 'Failed' }]} />
      {result === 'failed' && <>
        <fieldset className="n-fieldset">
          <legend>What the inspector found, item by item</legend>
          <ul className="n-list">{items.map((i) => (
            <li key={i.id}>
              <span className="n-grow">{i.seq}. {i.location ? `${i.location}: ` : ''}{i.description}</span>
              <Seg label={`Item ${i.seq}`} value={nf.includes(i.id) ? 'nf' : 'ok'} onChange={(k) => setNf(k === 'nf' ? [...nf.filter((x) => x !== i.id), i.id] : nf.filter((x) => x !== i.id))}
                items={[{ key: 'nf', label: 'Not fixed' }, { key: 'ok', label: 'Accepted' }]} />
            </li>))}
          </ul>
        </fieldset>
        {s8 && <div className="n-form-grid">
          <Field label="Payment abated from" htmlFor="res-ab" optional><input id="res-ab" type="date" className="n-input" value={abated} onChange={(e) => setAbated(e.target.value)} /></Field>
          <Field label="Payment stops or contract ends if not fixed by" htmlFor="res-end" optional><input id="res-end" type="date" className="n-input" value={ends} onChange={(e) => setEnds(e.target.value)} /></Field>
        </div>}
        <p className="n-sub">Put in the next re-inspection date when they set it.</p>
      </>}
    </div>
  </Dialog>;
}

function CloseDialog({ s8, today, busy, onClose, onSave }: { s8: boolean; today: string; busy: boolean; onClose: () => void; onSave: (i: { on: string; how: string; note: string | null }) => void }) {
  const [on, setOn] = useState(today);
  const [how, setHow] = useState<string>(s8 ? 'passed' : 'complied');
  const [note, setNote] = useState('');
  return <Dialog title="Close the case" onClose={onClose} footer={<Foot busy={busy} label="Close the case" disabled={!on} onClose={onClose} onSave={() => onSave({ on, how, note: note.trim() || null })} />}>
    <div className="n-stack">
      <Field label="Closed on" htmlFor="cl-on"><input id="cl-on" type="date" className="n-input" value={on} max={today} onChange={(e) => setOn(e.target.value)} /></Field>
      <Field label="How it closed" htmlFor="cl-how">
        <select id="cl-how" className="n-select" value={how} onChange={(e) => setHow(e.target.value)}>
          {CLOSED_HOW.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </Field>
      <Field label="Note" htmlFor="cl-note" optional><textarea id="cl-note" className="n-textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </div>
  </Dialog>;
}

function ItemDialog({ item, busy, onClose, onSave }: { item: CaseItem | null; busy: boolean; onClose: () => void; onSave: (i: ItemInput) => void }) {
  const [i, setI] = useState<ItemInput>(item ? { id: item.id, code: item.code, description: item.description, action: item.action, location: item.location,
    responsible: item.responsible, paperwork: item.paperwork, comply_text: item.comply_text, due_on: item.due_on, state: item.state }
    : { description: '', responsible: 'owner', state: 'open' });
  const set = (p: Partial<ItemInput>) => setI({ ...i, ...p });
  return <Dialog wide title={item ? `Item ${item.seq}` : 'Add an item'} onClose={onClose}
    footer={<Foot busy={busy} label={item ? 'Save the item' : 'Add the item'} disabled={!i.description.trim()} onClose={onClose} onSave={() => onSave(i)} />}>
    <ItemFields i={i} set={set} idPrefix="it" />
  </Dialog>;
}

const unitKey = (u: { rm_location_id: number | null; rm_unit_id: number | null }) => (u.rm_unit_id != null ? `${u.rm_location_id}-${u.rm_unit_id}` : '');
const unitLine = (u: UnitPick) => `${u.name}${u.street ? `${SEP}${u.street}` : ''}`;
/** The units of a property and of every part under it (the property foundation's rule). */
const unitsAt = (units: UnitPick[], properties: PropertyPick[], propertyId: string) => {
  const within = new Set(properties.find((p) => p.id === propertyId)?.within ?? [propertyId]);
  return units.filter((u) => u.property_id && within.has(u.property_id));
};
/** What a chosen unit saves: its id and its location together, since a unit's id means nothing in another location. */
const unitFields = (u: UnitPick) => ({ rm_location_id: u.rm_location_id, rm_unit_id: u.rm_unit_id, unit_name: u.name.trim(), ...(u.property_id ? { property_id: u.property_id } : {}) });

/** Choose the case's Rent Manager unit, with the one at the case's address offered when only one fits. */
function UnitDialog({ r, properties, units, busy, onClose, onSave }: { r: CaseDetail['row']; properties: PropertyPick[]; units: UnitPick[]; busy: boolean;
  onClose: () => void; onSave: (f: Record<string, any>) => void }) {
  const here = useMemo(() => unitsAt(units, properties, r.property_id), [units, properties, r.property_id]);
  const found = useMemo(() => matchUnit(r.address, r.unit_name, units).unit as UnitPick | null, [units, r.address, r.unit_name]);
  const [key, setKey] = useState(found ? unitKey(found) : '');
  const [ai, setAi] = useState<{ looking: boolean; key: string | null; why: string }>({ looking: !found, key: null, why: '' });
  // The address alone does not say: AI looks through Rent Manager's list. The person still saves it.
  useEffect(() => {
    if (found) return;
    let live = true;
    suggestUnit(r.id).then((s) => {
      if (!live) return;
      setAi('error' in s ? { looking: false, key: null, why: '' } : { looking: false, key: s.key, why: s.why });
      if (!('error' in s) && s.key) setKey((k) => k || s.key!);
    }).catch(() => live && setAi({ looking: false, key: null, why: '' }));
    return () => { live = false; };
  }, [found, r.id]);
  const unit = units.find((u) => unitKey(u) === key) ?? null;
  // A likely unit at another property is offered too: the case may be filed under the wrong one.
  const elsewhere = units.filter((u) => (unitKey(u) === ai.key || (found && unitKey(u) === unitKey(found))) && !here.includes(u));
  const hint = found && key === unitKey(found) ? 'Found by the case’s address. Check that it is the right one.'
    : ai.looking ? 'AI is looking for it in Rent Manager…'
    : ai.key && key === ai.key ? `Suggested by AI. ${ai.why} Check that it is the right one.`
    : `${!ai.key && ai.why ? `AI found no single unit: ${ai.why} ` : ''}For a whole building, choose the unit the work is in, or make the order in AppWork and link it.`;
  return <Dialog title="Choose the unit" onClose={onClose}
    footer={<Foot busy={busy} label="Save the unit" disabled={!unit} onClose={onClose} onSave={() => unit && onSave(unitFields(unit))} />}>
    <div className="n-stack">
      <p>The case is at {r.address || r.property}{r.unit_name ? <>, and names the unit “{r.unit_name}”</> : null}.</p>
      {here.length + elsewhere.length === 0 && !ai.looking ? <p className="n-sub">Rent Manager has no units at {r.property}. Check the property in the case’s details, or make the order in AppWork and link it.</p>
        : <Field label="Unit in Rent Manager" htmlFor="cu-unit" hint={hint}>
          <select id="cu-unit" className="n-select" value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">Not chosen</option>
            {elsewhere.length > 0 && <optgroup label="At another property (the case moves there)">{elsewhere.map((u) => <option key={unitKey(u)} value={unitKey(u)}>{unitLine(u)}</option>)}</optgroup>}
            {here.map((u) => <option key={unitKey(u)} value={unitKey(u)}>{unitLine(u)}</option>)}
          </select>
        </Field>}
    </div>
  </Dialog>;
}

function DetailsDialog({ c, people, issuers, properties, units, busy, onClose, onSave }: { c: CaseDetail; people: { id: string; name: string }[]; issuers: Issuer[];
  properties: PropertyPick[]; units: UnitPick[]; busy: boolean; onClose: () => void; onSave: (f: Record<string, any>) => void }) {
  const r = c.row;
  const s8 = r.kind === 'section8';
  const [f, setF] = useState({
    category: r.category, issuer_id: r.issuer_id ?? '', ref_no: r.ref_no ?? '', address: r.address ?? '', unit_name: r.unit_name ?? '',
    property_id: r.property_id, contact_name: r.contact_name ?? '', contact_phone: r.contact_phone ?? '', contact_email: r.contact_email ?? '',
    inspector_name: r.inspector_name ?? '', letter_date: r.letter_date ?? '', inspection_date: r.inspection_date ?? '', received_on: r.received_on,
    fine_assessed: r.fine_assessed, fine: r.fine_cents != null ? String(r.fine_cents / 100) : '', fine_paid_on: r.fine_paid_on ?? '',
    tenant_name: r.tenant_name ?? '', tenant_phone: r.tenant_phone ?? '', tenant_email: r.tenant_email ?? '', abated_from: r.abated_from ?? '', contract_ends: r.contract_ends ?? '', follow_by: r.follow_by ?? '',
    summary: r.summary ?? '',
  });
  const [picked, setPicked] = useState(unitKey(r));
  const here = useMemo(() => unitsAt(units, properties, f.property_id), [units, properties, f.property_id]);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const cents = f.fine.trim() === '' ? null : Math.round(Number(f.fine.replace(/[$,\s]/g, '')) * 100);
  const save = () => {
    const { fine, ...rest } = f;
    const out: Record<string, any> = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v === '' ? null : v]));
    out.received_on = f.received_on;
    if (s8) { delete out.fine_assessed; delete out.fine_paid_on; } else out.fine_cents = f.fine_assessed ? cents : null;
    if (!s8) { delete out.abated_from; delete out.contract_ends; delete out.tenant_phone; delete out.tenant_email; }
    // Sent only when changed, so a saved unit Rent Manager no longer lists stays as it is.
    if (picked !== unitKey(r)) {
      const u = here.find((x) => unitKey(x) === picked);
      out.rm_location_id = u?.rm_location_id ?? null; out.rm_unit_id = u?.rm_unit_id ?? null;
    }
    onSave(out);
  };
  const text = (k: keyof typeof f, label: string, opts: { max?: number; type?: string } = {}) => (
    <Field label={label} htmlFor={`cd-${k}`} optional>
      <input id={`cd-${k}`} className="n-input" type={opts.type ?? 'text'} maxLength={opts.max ?? 160} value={String(f[k] ?? '')} onChange={(e) => set({ [k]: e.target.value } as any)} />
    </Field>
  );
  return <Dialog wide title="The case’s details" onClose={onClose}
    footer={<Foot busy={busy} label="Save the details" disabled={!f.received_on || (f.fine_assessed && (cents == null || !Number.isFinite(cents) || cents < 0))} onClose={onClose} onSave={save} />}>
    <div className="n-stack">
      <div className="n-form-grid">
        <Field label="Kind of letter" htmlFor="cd-cat">
          <select id="cd-cat" className="n-select" value={f.category} onChange={(e) => set({ category: e.target.value })}>
            {categoriesOf(r.kind).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
        </Field>
        <Field label={s8 ? 'Agency' : 'Sent by'} htmlFor="cd-iss" optional>
          <select id="cd-iss" className="n-select" value={f.issuer_id} onChange={(e) => set({ issuer_id: e.target.value })}>
            <option value="">Not chosen</option>
            {issuers.map((x) => <option key={x.id} value={x.id}>{x.name}{x.department ? ` (${x.department})` : ''}</option>)}
          </select>
        </Field>
        {text('ref_no', 'Their number', { max: 80 })}
        <Field label="Property" htmlFor="cd-prop">
          <PropertySelect id="cd-prop" choices={properties} value={f.property_id || null} onChange={(v) => {
            // A unit belongs to its property: another property lets go of it, unless it is there too.
            set({ property_id: v ?? '' });
            if (picked && !unitsAt(units, properties, v ?? '').some((u) => unitKey(u) === picked)) setPicked(v === r.property_id ? unitKey(r) : '');
          }} />
        </Field>
        {text('address', 'Address', { max: 240 })}
        <Field label="Unit in Rent Manager" htmlFor="cd-unit" optional hint="A work order is made on this unit.">
          <select id="cd-unit" className="n-select" value={picked} onChange={(e) => {
            const u = here.find((x) => unitKey(x) === e.target.value);
            setPicked(e.target.value); if (u) set({ unit_name: u.name.trim() });
          }}>
            <option value="">Not chosen</option>
            {picked && !here.some((u) => unitKey(u) === picked) && <option value={picked}>{r.unit_name ?? 'The unit saved now'}</option>}
            {here.map((u) => <option key={unitKey(u)} value={unitKey(u)}>{unitLine(u)}</option>)}
          </select>
        </Field>
        {!picked && text('unit_name', 'Unit on the letter', { max: 40 })}
        {s8 ? text('contact_name', 'Caseworker') : text('inspector_name', 'Inspector')}
        {s8 ? text('inspector_name', 'Inspector') : text('contact_name', 'Contact named on the letter')}
        {text('contact_phone', 'Contact phone', { max: 60 })}
        {text('contact_email', 'Contact email')}
        {text('letter_date', 'Letter dated', { type: 'date' })}
        {text('inspection_date', 'Inspected', { type: 'date' })}
        <Field label="Received" htmlFor="cd-rec"><input id="cd-rec" type="date" className="n-input" value={f.received_on} onChange={(e) => set({ received_on: e.target.value })} /></Field>
        <Field label="Followed by" htmlFor="cd-follow" optional>
          <select id="cd-follow" className="n-select" value={f.follow_by} onChange={(e) => set({ follow_by: e.target.value })}>
            <option value="">Nobody</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {s8 && text('tenant_name', 'Tenant')}
        {s8 && text('tenant_phone', 'Tenant’s phone', { max: 60 })}
        {s8 && text('tenant_email', 'Tenant’s email')}
        {s8 && text('abated_from', 'Payment abated from', { type: 'date' })}
        {s8 && text('contract_ends', 'Payment stops or contract ends if not fixed by', { type: 'date' })}
      </div>
      {!s8 && <fieldset className="n-fieldset">
        <legend>Fine</legend>
        <Seg label="Was a fine assessed?" value={f.fine_assessed ? 'yes' : 'no'} onChange={(k) => set({ fine_assessed: k === 'yes' })}
          items={[{ key: 'no', label: 'No fine assessed' }, { key: 'yes', label: 'A fine was assessed' }]} />
        {f.fine_assessed && <div className="n-form-grid">
          <Field label="Amount" htmlFor="cd-fine" error={cents != null && (!Number.isFinite(cents) || cents < 0) ? 'Not an amount.' : undefined}>
            <input id="cd-fine" className="n-input" inputMode="decimal" value={f.fine} onChange={(e) => set({ fine: e.target.value })} />
          </Field>
          {text('fine_paid_on', 'Paid on', { type: 'date' })}
        </div>}
      </fieldset>}
      <Field label="Description" htmlFor="cd-sum" optional hint="One line, as the list shows it.">
        <input id="cd-sum" className="n-input" maxLength={600} value={f.summary} onChange={(e) => set({ summary: e.target.value })} />
      </Field>
    </div>
  </Dialog>;
}
