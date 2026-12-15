'use client';

import { todayNY } from '@/lib/dates';
import { useId, useMemo, useRef, useState } from 'react';
import { useRun, type Res } from '@/lib/useRun';
import { useReason } from '@/components/collections/useReason';
import { supabaseBrowser } from '@/lib/supabase/client';
import { addStipulation, caseAction, courtDocUrl } from '@/lib/collections-actions';
import { addDays, daysBetween, stipState, type Stip, type StipPayment } from '@/lib/collections';
import {
  Alert, Badge, Button, DataTable, Disclosure, Drawer, DropZone, Field, Figures, Footnote, Mark, Seg, fmtDate, fmtMoney, type Column,
} from '@/components/ui';

export type StipKind = 'uo' | 'arrearage' | 'other';
export type StipDraft = {
  obtained_on: string; final_stay: string; end_on: string;
  /** The close-out invoice (owner, Dec 1 2026): charged to the tenant's ledger on the end date. Blank: none. */
  close_out: string;
  payments: { due: string; amount?: number; kind?: StipKind }[];
  /** The court's document, once uploaded (and read). */
  docId?: string | null; docName?: string | null; doubts?: string[]; read?: boolean;
};
export const KIND_LABEL: Record<StipKind, string> = { uo: 'U&O', arrearage: 'Arrears', other: 'Other' };

const addMonths = (d: string, n: number) => {
  const [y, m, day] = d.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return x.toISOString().slice(0, 10);
};
/** A day of a month ("2026-11", 10 → 2026-11-10); 31 means the month's last day. */
const dayOf = (month: string, day: number) => {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
};
const nextMonth = (month: string, n = 1) => addMonths(`${month}-01`, n).slice(0, 7);

/** The draft from a saved stipulation (to edit it), or an empty one. */
export const draftOf = (st: Stip | null | undefined, obtained?: string | null): StipDraft => ({
  obtained_on: st?.obtained_on ?? obtained ?? '', final_stay: st?.final_stay ?? '', end_on: st?.end_on ?? '',
  close_out: st?.close_out?.amount ? String(st.close_out.amount) : '',
  payments: (st?.payments ?? []).map((p) => ({ due: p.due, amount: p.amount, kind: (p as any).kind })), docId: null,
});

/**
 * A draft is ready when it has its document (unless one is on file), its date and at least one dated
 * payment; or, for a final stay, its move-out date instead: a final stay can have no payments at all
 * (owner, Dec 2026: 34-S417, vacate by Dec 15; until then such a stipulation could not be saved).
 */
export const draftReady = (d: StipDraft, hasDoc: boolean) =>
  (hasDoc || Boolean(d.docId)) && /^\d{4}-\d{2}-\d{2}$/.test(d.obtained_on)
  && (d.payments.some((p) => p.due) || (d.final_stay === 'yes' && /^\d{4}-\d{2}-\d{2}$/.test(d.end_on)));

/**
 * Everything about a stipulation at once. Attach the court's document and the
 * portal reads it (handwriting included) and fills in the schedule; or build
 * it the usual way: U&O on or before the 10th of each month, plus a monthly
 * arrearage payment. Every line can be corrected before saving.
 */
export function StipForm({ caseId, value, onChange, hasDoc, rent }: { caseId: string; value: StipDraft; onChange: (d: StipDraft) => void; hasDoc?: boolean; rent?: number | null }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = (value.obtained_on || todayNY()).slice(0, 7);
  const [uo, setUo] = useState({ amount: rent ? String(rent) : '', day: '10', from: nextMonth(start), to: nextMonth(start, 3) });
  const [ar, setAr] = useState({ amount: '', day: '31', from: start, count: '4' });
  const set = (p: Partial<StipDraft>) => onChange({ ...value, ...p });
  const rows = value.payments;
  const total = rows.reduce((a, p) => a + Number(p.amount ?? 0), 0);
  const row = (i: number, p: Partial<{ due: string; amount?: number; kind?: StipKind }>) => set({ payments: rows.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const sortRows = (l: StipDraft['payments']) => [...l].sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));

  /** U&O and arrearage rows from the builder, keeping any one-off lines. */
  const build = (u = uo, a = ar) => {
    const list: StipDraft['payments'] = rows.filter((p) => (p.kind ?? 'other') === 'other' && p.due);
    if (/^\d{4}-\d{2}$/.test(u.from) && /^\d{4}-\d{2}$/.test(u.to) && Number(u.amount) > 0) {
      for (let m = u.from, n = 0; m <= u.to && n < 60; m = nextMonth(m), n++) list.push({ due: dayOf(m, Number(u.day) || 10), amount: Number(u.amount), kind: 'uo' });
    }
    if (/^\d{4}-\d{2}$/.test(a.from) && Number(a.amount) > 0) {
      const k = Math.max(1, Math.min(60, Number(a.count) || 1));
      for (let n = 0, m = a.from; n < k; n++, m = nextMonth(m)) list.push({ due: dayOf(m, Number(a.day) || 31), amount: Number(a.amount), kind: 'arrearage' });
    }
    const out = sortRows(list);
    // A date the stipulation itself gives (its stay) is kept; only without one is the last payment used.
    set({ payments: out, end_on: value.end_on || out[out.length - 1]?.due || '' });
  };

  const attach = async (file: File) => {
    setErr(null);
    if (file.type !== 'application/pdf') { setErr('The stipulation must be a PDF.'); return; }
    setReading(true);
    try {
      const path = `${caseId}/${crypto.randomUUID()}.pdf`;
      const { error } = await supabaseBrowser().storage.from('collections-docs').upload(path, file, { contentType: 'application/pdf' });
      if (error) throw new Error(error.message);
      const r: any = await addStipulation(caseId, path, file.name);
      if (!r.ok) throw new Error(r.error);
      const rd = r.reading;
      if (!rd) { set({ docId: r.docId, docName: file.name, read: false, doubts: [r.readError ? `Could not read it (${r.readError}). Enter the schedule below.` : 'Could not read it. Enter the schedule below.'] }); return; }
      const pays = sortRows(rd.payments.map((p: any) => ({ due: p.due, amount: p.amount ?? undefined, kind: p.kind })));
      onChange({ ...value, docId: r.docId, docName: file.name, read: true, doubts: rd.doubts ?? [],
        obtained_on: rd.agreed_on ?? value.obtained_on, final_stay: rd.final_stay ?? value.final_stay,
        /* The stipulation ends on its stay of execution ("NON-FINAL stay of execution through …") or its
           reinstatement date, never simply its last payment (owner, Nov 2026: Doris Chandler, 149-C1). */
        end_on: rd.stay_through ?? rd.reinstated_on ?? pays[pays.length - 1]?.due ?? value.end_on, payments: pays.length ? pays : rows });
    } catch (e: any) { setErr(String(e?.message ?? e)); } finally { setReading(false); if (input.current) input.current.value = ''; }
  };
  const has = Boolean(value.docId) || hasDoc;
  const noAmt = rows.filter((p) => !(Number(p.amount) > 0)).length;
  const num = (label: string, v: string, on: (x: string) => void, extra: Record<string, any> = {}) => (
    <Field label={label} htmlFor={`${id}-${label}`}>
      <input id={`${id}-${label}`} className="n-input" value={v} onChange={(e) => on(e.target.value)} {...extra} />
    </Field>
  );

  return (
    <div className="n-stack">
      <DropZone block what="the stipulation" disabled={reading} onFile={attach}>
      <div className="n-drop" role="group" aria-label="The stipulation from the court">
        <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && attach(e.target.files[0])} />
        <div className="n-row between">
          <span className="n-row">
            <Mark state={has ? 'done' : 'todo'}>{has ? undefined : '1'}</Mark>
            <span className="n-stack tight">
              <span className="n-drop-title">{reading ? 'Reading the stipulation…' : value.docName ? value.docName : hasDoc ? 'Stipulation on file' : 'The stipulation from the court'}</span>
              <span className="n-drop-hint">{reading ? 'Handwriting included; this takes a few seconds.' : value.read ? 'Read. The schedule below is filled in from it: check each line.'
                : has ? 'Kept under Court documents.' : 'Required. Attach it and the portal fills in the schedule for you.'}</span>
            </span>
          </span>
          <Button size="sm" busy={reading} onClick={() => input.current?.click()}>{has ? 'Replace' : 'Attach the PDF'}</Button>
        </div>
      </div>
      </DropZone>
      {err && <Alert tone="stop" title="The stipulation was not attached.">{err}</Alert>}
      {value.doubts && value.doubts.length > 0 && <Alert tone="warn" title="Check these"><ul>{value.doubts.map((d) => <li key={d}>{d}</li>)}</ul></Alert>}

      <div className="n-grid c4">
        <Field label="Date of the stipulation" htmlFor={`${id}-on`}>
          <input id={`${id}-on`} className="n-input" type="date" value={value.obtained_on} onChange={(e) => set({ obtained_on: e.target.value })} /></Field>
        <div className="n-field"><span className="n-field-label">Final stay?</span>
          <Seg label="Final stay" value={value.final_stay || ''} onChange={(v) => set({ final_stay: v })} items={[{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }]} /></div>
        <Field label="Ends" htmlFor={`${id}-end`}>
          <input id={`${id}-end`} className="n-input" type="date" value={value.end_on} onChange={(e) => set({ end_on: e.target.value })} /></Field>
        {/* Put on the tenant's ledger as a Legal Fee charge dated the end, "Stipulation - Close out invoice" (owner, Dec 1 2026). */}
        <Field label="Close-out invoice" htmlFor={`${id}-co`} hint="Charged to the ledger on the end date">
          <input id={`${id}-co`} className="n-input money" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
            value={value.close_out} onChange={(e) => set({ close_out: e.target.value })} /></Field>
      </div>

      <Disclosure open={!value.read && rows.length === 0} summary="Build the schedule: U&O each month plus a monthly arrearage payment">
        <div className="n-stack">
          <div className="n-grid c4">
            {num('U&O amount', uo.amount, (x) => setUo({ ...uo, amount: x }), { type: 'number', min: 0, step: '0.01', inputMode: 'decimal' })}
            {num('On or before day', uo.day, (x) => setUo({ ...uo, day: x }), { type: 'number', min: 1, max: 31 })}
            {num('U&O from', uo.from, (x) => setUo({ ...uo, from: x }), { type: 'month' })}
            {num('U&O through', uo.to, (x) => setUo({ ...uo, to: x }), { type: 'month' })}
          </div>
          <div className="n-grid c4">
            {num('Arrears amount', ar.amount, (x) => setAr({ ...ar, amount: x }), { type: 'number', min: 0, step: '0.01', inputMode: 'decimal' })}
            {num('Day (31 = month end)', ar.day, (x) => setAr({ ...ar, day: x }), { type: 'number', min: 1, max: 31 })}
            {num('Arrears from', ar.from, (x) => setAr({ ...ar, from: x }), { type: 'month' })}
            {num('Payments', ar.count, (x) => setAr({ ...ar, count: x }), { type: 'number', min: 1, max: 60 })}
          </div>
          <div><Button size="sm" onClick={() => build()}>{rows.length ? 'Rebuild the schedule' : 'Build the schedule'}</Button></div>
        </div>
      </Disclosure>

      {rows.length === 0 && value.final_stay === 'yes' && <p className="n-sub">A final stay with no payments: the tenant moves out by the end date. Enter that date under Ends and save; add payments only if the stipulation has any.</p>}
      {rows.length > 0 && <div className="n-stack tight" role="list" aria-label="Payments">
        {rows.map((p, i) => (
          <div key={i} role="listitem" className="n-grid c4">
            <select className="n-select" value={p.kind ?? 'other'} onChange={(e) => row(i, { kind: e.target.value as StipKind })} aria-label={`Payment ${i + 1} kind`}>
              <option value="uo">U&amp;O</option><option value="arrearage">Arrears</option><option value="other">Other</option></select>
            <input className="n-input" type="date" value={p.due} onChange={(e) => row(i, { due: e.target.value })} aria-label={`Payment ${i + 1} date`} />
            <input className="n-input money" type="number" min="0" step="0.01" placeholder="Amount" value={p.amount ?? ''}
              aria-invalid={!(Number(p.amount) > 0) || undefined}
              onChange={(e) => row(i, { amount: Number(e.target.value) || undefined })} aria-label={`Payment ${i + 1} amount`} />
            <Button variant="quiet-danger" onClick={() => set({ payments: rows.filter((_, j) => j !== i) })}>Remove</Button>
          </div>))}
      </div>}
      <div className="n-row between">
        <Button variant="ghost" onClick={() => set({ payments: [...rows, { due: '', kind: 'other' }] })}>+ Add a payment</Button>
        {rows.length > 0 && <span className="n-sub">{rows.length} payment{rows.length === 1 ? '' : 's'}&nbsp;· <span className="n-tabular n-strong">{fmtMoney(total)}</span>
          {noAmt ? `\u00a0· ${noAmt} without an amount` : ''}</span>}
      </div>
    </div>
  );
}

/** The stipulation as saved: the draft with the payments already confirmed kept as they were. */
export function stipFromDraft(d: StipDraft, before: Stip | null | undefined) {
  const old = new Map((before?.payments ?? []).map((p) => [p.due, p]));
  const list = d.payments.filter((p) => p.due).sort((a, b) => a.due.localeCompare(b.due));
  return {
    obtained_on: d.obtained_on || null, final_stay: d.final_stay || null, end_on: d.end_on || list[list.length - 1]?.due || null,
    doc_id: d.docId ?? before?.doc_id ?? null,
    // Only the amount: the server keeps what it knows of the charge already on the ledger.
    close_out: { amount: Number(d.close_out) > 0 ? Math.round(Number(d.close_out) * 100) / 100 : null },
    payments: list.map((p) => ({ ...(old.get(p.due) ?? {}), due: p.due, amount: Number(p.amount) || undefined, kind: p.kind ?? 'other' })),
  };
}

/**
 * The payment tracker: the next payment, whether the tenant actually paid
 * (Rent Manager is checked the day after each due date), and the schedule.
 * Only an overdue payment is flagged: one due today needs nothing yet.
 */
export function StipTracker({ c, today, canEdit: canEdit0, stip: given, ended }: { c: any; today: string; canEdit: boolean;
  /** A stipulation other than the case's current one (an earlier one), shown to read. */
  stip?: Stip;
  /** The stipulation is over (completed, broken, a newer one): its terms and payments are kept to read, nothing is checked. */
  ended?: string | null }) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const { ask, dialog } = useReason();
  const stip: Stip = given ?? c.stip ?? {};
  const canEdit = canEdit0 && !ended && !given;
  const s = useMemo(() => stipState(stip, today), [stip, today]);
  const [edit, setEdit] = useState<StipDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const next = s.next;
  const nd = next ? daysBetween(today, next.due) : null;
  const missed = s.payments.filter((p) => !p.paid && p.late);
  const noAmt = s.payments.filter((p) => !p.paid && !(Number(p.amount) > 0)).length;
  const pct = s.total ? Math.round((s.paidAmount / s.total) * 100) : 0;

  const markPaid = async (p: StipPayment, paid: boolean) => {
    const r = await ask(paid ? `Mark ${fmtDate(p.due)} paid` : `Mark ${fmtDate(p.due)} not paid`,
      paid ? `Rent Manager ${p.late ? 'did not show' : 'has not shown'} this payment${p.received ? ` (only ${fmtMoney(p.received)} found)` : ''}. Mark it paid only if you know it was, and say how.`
        : 'It will be checked against Rent Manager again tomorrow.', { cta: paid ? 'Mark paid' : 'Mark not paid' });
    if (r) await run(() => caseAction(c.id, { a: 'stip_paid', due: p.due, paid }, r.note));
  };
  const saveEdit = async () => {
    if (!edit) return;
    setSaving(true); setErr(null);
    try {
      const ok = await run(() => caseAction(c.id, { a: 'stip', stip: stipFromDraft(edit, stip) }));
      if (ok) setEdit(null);
    } catch (e: any) { setErr(String(e?.message ?? e)); } finally { setSaving(false); }
  };
  const drawer = edit && <EditDrawer c={c} edit={edit} setEdit={setEdit} hasDoc={Boolean(stip.doc_id)} saving={saving || busy} save={saveEdit} err={err} />;

  if (!s.payments.length && ended) return <p className="n-sub">{ended}. No payment schedule was recorded.</p>;
  if (!s.payments.length) return (
    <div className="n-stack">
      {dialog}
      <p className="n-sub">No payment schedule yet. Add the stipulation from the court and its payments; the portal then checks each one in Rent Manager the day after it is due.</p>
      {canEdit && <div><Button variant="primary" onClick={() => setEdit(draftOf(stip, c.court?.judgment_on))}>Add the stipulation</Button></div>}
      {drawer}
    </div>
  );

  const cols: Column<StipPayment & { i: number }>[] = [
    { key: 'due', label: 'Due', render: (p) => <span className="n-row"><Mark state={p.paid ? 'done' : p.late ? 'blocked' : p === next ? 'now' : 'todo'} />{fmtDate(p.due)}</span> },
    { key: 'kind', label: 'Kind', render: (p) => p.kind ? KIND_LABEL[p.kind] : 'Payment' },
    { key: 'amount', label: 'Amount', kind: 'money', total: 'sum', render: (p) => Number(p.amount) > 0 ? fmtMoney(p.amount) : 'No amount' },
    { key: 'state', label: 'In Rent Manager', sortValue: (p) => (p.paid ? 2 : p.late ? 0 : 1), render: (p) => p.paid
      ? <Badge tone={p.paid_late ? 'warn' : 'ok'}>{p.paid_late ? 'Paid late' : 'Paid'}{p.paid_on ? ` ${fmtDate(p.paid_on, { year: false })}` : ''}{p.by === 'hand' ? ' (by hand)' : ''}</Badge>
      : p.late ? <Badge tone="stop">{p.received && Number(p.amount) > 0 ? `Short ${fmtMoney(Number(p.amount) - Number(p.received))}: ${fmtMoney(p.received)} paid` : 'Missed'}</Badge>
      : <span className="n-sub">Checked {fmtDate(addDays(p.due, 1), { year: false })}</span> },
    { key: 'act', label: '', noSort: true, render: (p) => canEdit ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => markPaid(p, !p.paid)}>{p.paid ? 'Mark not paid…' : 'Mark paid…'}</Button> : null },
  ];

  return (
    <div className="n-stack">
      {dialog}
      {ended && <p className="n-sub">{ended}. Kept here to read; payments are no longer checked.</p>}
      {missed.length > 0 && !ended && <Alert tone="stop" title={missed.length === 1 ? 'A stipulation payment was missed.' : `${missed.length} stipulation payments were missed.`}>
        {missed.map((p) => `${fmtMoney(p.amount)} due ${fmtDate(p.due)}${p.received ? ` (only ${fmtMoney(p.received)} paid)` : ''}`).join('\u00a0· ')}: not in Rent Manager the day after. Tell the attorney (non-compliance).</Alert>}
      <Figures label="The stipulation" items={[
        ended ? { label: 'Payments missed', value: String(s.payments.filter((p) => !p.paid).length), sub: `of ${s.payments.length}` }
        : next ? { label: next.late ? 'Missed payment' : 'Next payment', value: fmtMoney(next.amount), tone: next.late ? 'stop' : undefined,
          sub: `${fmtDate(next.due)}\u00a0· ${nd! < 0 ? `${-nd!} day${nd === -1 ? '' : 's'} ago` : nd === 0 ? 'due today' : `in ${nd} day${nd === 1 ? '' : 's'}`}` }
          : stip.final_stay === 'yes' && stip.end_on
            ? { label: 'Final stay', value: s.payments.length ? 'Every payment made' : 'No payments', word: true, sub: `Moves out by ${fmtDate(stip.end_on)}.` }
          : { label: 'Schedule', value: 'Every payment made', word: true, sub: stip.end_on ? `Ends ${fmtDate(stip.end_on)}. Close the case as “Stipulation complete”.` : 'Close the case as “Stipulation complete”.' },
        { label: 'Paid', value: `${s.paid} of ${s.payments.length}`, sub: `${pct}% of the amount` },
        { label: 'Paid so far', value: fmtMoney(s.paidAmount), sub: `of ${fmtMoney(s.total)}` },
        { label: 'Still to pay', value: fmtMoney(s.left) },
      ]} />
      <DataTable columns={cols} rows={s.payments.map((p, i) => ({ ...p, i }))} rowKey={(p) => `${p.due}-${p.i}`} stickyKey={given ? `coll.case.stip.${stip.obtained_on ?? 'earlier'}` : 'coll.case.stip'}
        attention={(p) => Boolean(!p.paid && p.late)} totalsLabel={(rs) => `Total, ${rs.length} payments`} compact caption="Stipulation payments" />
      {noAmt > 0 && <Alert tone="warn" title={`${noAmt} payment${noAmt === 1 ? '' : 's'} without an amount`}
        action={canEdit ? { label: 'Add the amounts', onClick: () => setEdit(draftOf(stip)) } : undefined}>
        The Eviction Status sheet only had the dates. Attach the stipulation and the portal reads the amounts; until then a payment counts as made when anything comes in around its date.</Alert>}
      <div className="n-row between">
        <span className="n-sub">{[stip.final_stay ? `Final stay: ${stip.final_stay === 'yes' ? 'yes' : 'no'}` : '', stip.obtained_on ? `Agreed ${fmtDate(stip.obtained_on)}` : '',
          // The close-out invoice: on the ledger (posted by the portal or found there), or only entered so far.
          stip.close_out?.amount ? `Close-out invoice ${fmtMoney(stip.close_out.amount)}${stip.close_out.on ? ` on ${fmtDate(stip.close_out.on)}` : ''}${stip.close_out.posted_on ? ', on the ledger' : ', not on the ledger yet'}` : '',
        ].filter(Boolean).join('\u00a0· ')}</span>
        <span className="n-btn-group">
          {stip.doc_id && <Button size="sm" variant="ghost" onClick={async () => { const r = await courtDocUrl(stip.doc_id!); if (r.url) window.open(r.url, '_blank'); }}>The stipulation (PDF)</Button>}
          {canEdit && <Button size="sm" variant="ghost" onClick={() => setEdit(draftOf(stip))}>Edit the schedule</Button>}
          {canEdit && <Button size="sm" busy={busy} onClick={() => run(() => caseAction(c.id, { a: 'stip_check' }))}>Check Rent Manager now</Button>}
        </span>
      </div>
      {!ended && <Footnote>Each payment is checked in Rent Manager the day after it is due. Only a payment that was not there is flagged.</Footnote>}
      {drawer}
    </div>
  );
}

/**
 * Every stipulation on the case, to read: the current one (after it ended, e.g. completed,
 * broken or moved out on a final stay) and each earlier one a newer stipulation replaced
 * (owner, Nov 2026: a case can have more than one, and their details must stay visible).
 */
export function StipHistory({ c, today, current }: { c: any; today: string;
  /** Why the current stipulation is no longer in place; null when it is (it is shown above, not here). */
  current: string | null }) {
  const earlier: Array<Stip & { ended?: string; ended_on?: string }> = c.stip?.earlier ?? [];
  const hasCurrent = Boolean(current && c.stip && ((c.stip.payments ?? []).length || c.stip.doc_id));
  if (!hasCurrent && !earlier.length) return <p className="n-sub">No stipulation on this case.</p>;
  return (
    <div className="n-stack loose">
      {hasCurrent && <div className="n-stack">
        <h3 className="n-h3">The stipulation{c.stip.obtained_on ? ` of ${fmtDate(c.stip.obtained_on)}` : ''}</h3>
        <StipTracker c={c} today={today} canEdit={false} ended={current} />
      </div>}
      {[...earlier].reverse().map((st, i) => (
        <Disclosure key={`${st.obtained_on ?? ''}-${i}`} summary={`Earlier stipulation${st.obtained_on ? ` of ${fmtDate(st.obtained_on)}` : ''}${st.ended ? `\u00a0· ${st.ended}` : ''}`}>
          <StipTracker c={c} today={today} canEdit={false} stip={st} ended={st.ended ?? 'Replaced by a newer stipulation'} />
        </Disclosure>
      ))}
    </div>
  );
}

function EditDrawer({ c, edit, setEdit, hasDoc, saving, save, err }: { c: any; edit: StipDraft; setEdit: (d: StipDraft | null) => void; hasDoc: boolean; saving: boolean; save: () => void; err: string | null }) {
  return (
    <Drawer wide context={c.name} title="The stipulation" onClose={() => setEdit(null)}
      note="Payments already confirmed stay confirmed."
      footer={<><Button onClick={() => setEdit(null)}>Cancel</Button>
        <Button variant="primary" busy={saving} disabled={!draftReady(edit, hasDoc)} onClick={save}>Save the stipulation</Button></>}>
      {err && <Alert tone="stop" title="The stipulation was not saved.">{err}</Alert>}
      <StipForm caseId={c.id} value={edit} onChange={setEdit} hasDoc={hasDoc} rent={c.rent} />
    </Drawer>
  );
}
