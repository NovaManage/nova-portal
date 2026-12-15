'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRun, type Res } from '@/lib/useRun';
import { useReason } from '@/components/collections/useReason';
import { caseAction } from '@/lib/collections-actions';
import { StipForm, draftOf, draftReady, stipFromDraft, type StipDraft } from '@/components/collections/Stipulation';
import { followUp, todayNY, closeReason } from '@/lib/collections';
import { courtStep, applyCourtStep, fileMotion, closeLabel, holdBackOn, type CourtChoice } from '@/lib/collections-court';
import { Alert, Badge, Button, Confirm, Field, fmtDate } from '@/components/ui';

/** A Connecticut docket number, e.g. HFH-CV26-6040026-S. */
export const DOCKET_RE = /^[A-Z]{3}-CV\d{2}-\d{6,7}-[A-Z]$/;

const addDaysLocal = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** The new court record as fields to save: a field the step removed is sent empty. */
const fieldsFor = (before: Record<string, any>, after: Record<string, any>) =>
  Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].map((k) => [k, after[k] ?? null]));

/**
 * The court tools besides advancing: extend the follow-up, record a motion, add or
 * correct the docket. Used by the case's actions column and by the register's Advance.
 * The motion form and the dialogs are drawn where `ui` is put.
 */
export function useCourtTools(c: any, onDone?: () => void) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const { ask, dialog } = useReason();
  const id = useId();
  const ct = c.court ?? {};
  const fu = followUp(c.sent_attorney_on, ct, c.closed_on, c.hold_until);
  const [motion, setMotion] = useState<{ kind: string; on: string } | null>(null);
  const [odd, setOdd] = useState<{ v: string; note?: string } | null>(null);
  const step = courtStep(c);

  /** A delay (the court moved a date, the attorney is waiting on something): more days, with the reason, in the activity. */
  const extend = async () => {
    if (!fu.date) return;
    const base = fu.base ?? fu.date;
    const r = await ask('Extend the follow-up', `The next follow-up is ${fmtDate(fu.date)}. Add days when the case is delayed; the reason goes into the activity. It resets when the case moves to its next step.`,
      { date: '7', dateLabel: 'Extra days', kind: 'number', cta: 'Extend' });
    if (!r?.date) return;
    const days = Math.max(1, Math.min(180, Math.round(Number(r.date)))) + (ct.extend?.from === base ? Number(ct.extend.days ?? 0) : 0);
    const ok = await run(() => caseAction(c.id, { a: 'court', fields: { extend: { from: base, days } },
      say: `Follow-up extended to ${fmtDate(addDaysLocal(base, days))}` }, r.note));
    if (ok) onDone?.();
  };
  const saveDocket = (v: string, note?: string) => run(() => caseAction(c.id, { a: 'docket', value: v }, note || undefined));
  /** Resolves true while a number that looks odd waits on its confirm. */
  const docket = async (): Promise<boolean> => {
    const had = Boolean(c.docket_no);
    const r = await ask(had ? 'Change the docket number' : 'Add the docket number',
      had ? `The docket ${c.docket_no} is already recorded and sent to Rent Manager. Change it only to correct a mistake.`
        : 'The case number from the court site, like HFH-CV26-6040026-S. It goes to Rent Manager’s eviction too.',
      { date: c.docket_no ?? '', dateLabel: 'Docket number', kind: 'text', cta: had ? 'Change it' : 'Save', optional: !had });
    const v = r?.date?.trim().toUpperCase();
    if (!v) return false;
    // A number that doesn't look like Connecticut's asks once more, in a dialog of its own.
    if (!DOCKET_RE.test(v)) { setOdd({ v, note: r!.note }); return true; }
    await saveDocket(v, r!.note);
    return false;
  };
  const saveMotion = async () => {
    if (!motion) return;
    const { court, say } = fileMotion(ct, motion.on || null, motion.kind);
    const ok = await run(() => caseAction(c.id, { a: 'court', fields: fieldsFor(ct, court), say, step: 'motion' }));
    if (ok) { setMotion(null); onDone?.(); }
  };
  const ui = <>
    {dialog}
    {odd && <Confirm title="Save this docket number?" confirmLabel={`Save ${odd.v}`} busy={busy}
      onClose={() => { setOdd(null); onDone?.(); }} onConfirm={async () => { const v = odd; setOdd(null); await saveDocket(v.v, v.note); onDone?.(); }}>
      <p>“{odd.v}” does not look like a Connecticut docket number (like HFH-CV26-6040026-S). It goes to Rent Manager’s eviction as typed.</p>
    </Confirm>}
    {motion && (
      <div className="n-stack tight" role="group" aria-label="The tenant filed a motion">
        <h3 className="n-h3">The tenant filed a motion</h3>
        <p className="n-sub">It goes to a hearing; the case waits for the court’s order, then goes on from what the court decided.</p>
        <div className="n-grid c2">
          <Field label="Motion" htmlFor={`${id}-mk`}>
            <select id={`${id}-mk`} className="n-select" value={motion.kind} onChange={(e) => setMotion({ ...motion, kind: e.target.value })}>
              {['Motion to open', 'Objection to execution', 'Motion for a stay', 'Motion to reargue', 'Other motion'].map((x) => <option key={x}>{x}</option>)}
            </select></Field>
          <Field label="Hearing date" optional htmlFor={`${id}-mo`}>
            <input id={`${id}-mo`} className="n-input" type="date" value={motion.on} onChange={(e) => setMotion({ ...motion, on: e.target.value })} /></Field>
        </div>
        <div className="n-btn-group"><Button variant="primary" busy={busy} onClick={saveMotion}>Record the motion</Button><Button onClick={() => setMotion(null)}>Cancel</Button></div>
      </div>
    )}
  </>;
  return { extend, docket, startMotion: () => setMotion({ kind: 'Motion to open', on: '' }), canMotion: Boolean(step.motion), canExtend: Boolean(fu.date), busy, ui };
}

/**
 * The docket number is on the summons, so from the return date on it can be added where it will show
 * (the case's head, the register's Docket column) instead of only from the Actions menu (owner, Dec 2026).
 */
export const docketDue = (c: any) => !c.docket_no && Boolean(c.sent_attorney_on) && !c.closed_on && Boolean(c.court?.filed_on);

/**
 * Asks for the docket number as soon as it is drawn, then calls onDone (saved or not). The register
 * draws it outside its table: a dialog inside a table cell would sit in the row and open the case.
 */
export function DocketPrompt({ c, onDone }: { c: any; onDone: () => void }) {
  const tools = useCourtTools(c, onDone);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    // A number that doesn't look like Connecticut's waits on its own confirm, which calls onDone.
    tools.docket().then((waiting) => { if (!waiting) onDone(); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return tools.ui;
}

/**
 * The next legal step of a case, as one question: answer it and the case
 * moves on: the follow-up date, the status and Rent Manager's eviction follow.
 * `quick` is the register's Advance: the step, Extend and a motion, nothing else.
 */
export default function CourtFlow({ c, canEdit, onDone, quick }: { c: any; canEdit: boolean; onDone?: () => void; quick?: boolean }) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const { ask, dialog } = useReason();
  const tools = useCourtTools(c, onDone);
  const id = useId();
  const ct = c.court ?? {};
  const step = courtStep(c);
  const fu = followUp(c.sent_attorney_on, ct, c.closed_on, c.hold_until);
  const today = todayNY();
  const [choice, setChoice] = useState<string>('');
  const [date, setDate] = useState('');
  const [tick, setTick] = useState(true);
  const [stip, setStip] = useState<StipDraft | null>(null);
  const [why, setWhy] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ch: CourtChoice | undefined = step.choices?.find((x) => x.v === choice);
  const isStip = Boolean(ch?.stip);
  // A step with both a date and choices (set the eviction, or re-file) takes the date its choice asks.
  const needDate = !isStip && (step.choices ? Boolean(ch?.date) : Boolean(step.date));
  const dateLabel = (step.choices ? ch?.date : null) ?? step.date?.label ?? ch?.date ?? 'Date';
  const min = !step.choices || ch?.v === 'set' ? step.date?.min : undefined;
  const ready = !busy && !saving && (step.choices ? Boolean(ch) : true) && (!needDate || /^\d{4}-\d{2}-\d{2}$/.test(date))
    && (!min || !date || date >= min) && (!ch?.why || Boolean(why))
    && (!isStip || (stip != null && draftReady(stip, false)));
  const late = fu.date && fu.date < today;
  const dueToday = fu.date === today;

  const reset = () => { setChoice(''); setDate(''); setTick(true); setStip(null); setWhy(''); };
  const pick = (v: string) => { setChoice(v); setDate(''); setWhy(''); setStip(step.choices?.find((x) => x.v === v)?.stip ? draftOf(null, today) : null); };
  const save = async () => {
    setErr(null);
    if (ch?.close) {
      // The normal end of the case needs no reason; anything out of the ordinary says why (closeReason).
      const need = closeReason(c, ch.close);
      const r = await ask(`Close: ${closeLabel(ch.close)}`,
        `The case closes, the Rent Manager eviction is closed with this outcome (with a note dated today), and rent and late fees are put back.${need ? ` ${need}: say why.` : ''}`,
        { cta: 'Close the case', optional: !need });
      if (!r) return;
      const ok = await run(() => caseAction(c.id, { a: 'close', outcome: ch.close! } as any, r.note));
      if (ok) { reset(); onDone?.(); }
      return;
    }
    if (ch?.hold) {
      // A promise to pay holds the case: nothing goes to the attorney until the date.
      const promise = ch.v === 'promise';
      const back = holdBackOn(ch.v, date);
      const r = await ask(promise ? `Hold through ${fmtDate(date)}` : `Hold until ${fmtDate(date)}`, promise
        ? `What did the tenant promise (how much, how)? It goes into the activity. If it is not paid by then, the case comes back on ${fmtDate(back)} to file the non-compliance.`
        : 'The case stays open and comes back on that day. Anything to add goes into the activity.', { cta: 'Hold the case', optional: !promise });
      if (!r) return;
      const ok = await run(() => caseAction(c.id, { a: 'hold', until: back }, promise ? `Promised to pay by ${fmtDate(date)}: ${r.note}`
        : `Nothing owed at ${fmtDate(today)}; back on ${fmtDate(date)} to look at the balance${r.note?.trim() ? ` — ${r.note.trim()}` : ''}`));
      if (ok) { reset(); onDone?.(); }
      return;
    }
    if (isStip && stip) {
      // The stipulation: its document first (required), then the court step, then the schedule.
      setSaving(true);
      try {
        const { court, say } = applyCourtStep(ct, step, choice, stip.obtained_on, undefined);
        const ok = await run(() => caseAction(c.id, { a: 'court', fields: fieldsFor(ct, court), say, step: step.key }));
        // A stipulation after an earlier one: the earlier one is kept on the case, not overwritten.
        const fresh = Boolean(c.stip && ((c.stip.payments ?? []).length || c.stip.doc_id));
        if (ok) await run(() => caseAction(c.id, { a: 'stip', stip: stipFromDraft(stip, null), fresh }));
        if (ok) { reset(); onDone?.(); }
      } catch (e: any) { setErr(String(e?.message ?? e)); } finally { setSaving(false); }
      return;
    }
    const { court, say } = applyCourtStep(ct, step, choice || null, date || null, step.tick ? tick : undefined, ch?.why ? why : null);
    const ok = await run(() => caseAction(c.id, { a: 'court', fields: fieldsFor(ct, court), say, step: step.key }));
    if (ok) { reset(); onDone?.(); }
  };

  if (step.end) return <p className="n-sub">Case closed {fmtDate(c.closed_on)}.</p>;
  return (
    <div className="n-stack">
      {dialog}
      <div className="n-row between">
        <h3 className="n-h3">{step.title}</h3>
        {fu.date && <Badge tone={late ? 'stop' : dueToday ? 'warn' : 'neutral'}>
          {late ? 'Overdue since' : dueToday ? 'Follow up today' : fu.held && fu.date === fu.held ? 'On hold until' : fu.stay && fu.date === fu.stay ? 'Stayed until' : 'Follow up'} {dueToday ? '' : fmtDate(fu.date)}{fu.extended ? ` (+${fu.extended}d)` : ''}</Badge>}
      </div>
      <p className="n-sub">{step.help}</p>
      {canEdit && <>
        {step.choices && <fieldset className="n-choices">
          <legend className="n-sr">{step.title}</legend>
          {step.choices.map((x) => (
            <label key={x.v} className="n-choice">
              <span><input type="radio" name={`cf-${c.id}`} checked={choice === x.v} onChange={() => pick(x.v)} /><b>{x.label}</b></span>
              {x.help && <small>{x.help}</small>}
            </label>))}
        </fieldset>}
        {ch?.why && <Field label={ch.why.label} htmlFor={`${id}-w`}>
          <select id={`${id}-w`} className="n-select" value={why} onChange={(e) => setWhy(e.target.value)}>
            <option value="">Choose</option>{ch.why.options.map((x) => <option key={x}>{x}</option>)}
          </select></Field>}
        {isStip && stip && <StipForm caseId={c.id} value={stip} onChange={setStip} rent={c.rent} />}
        {err && <Alert tone="stop" title="That was not saved.">{err}</Alert>}
        <div className="n-row">
          {needDate && <Field label={dateLabel} htmlFor={`${id}-d`}>
            <input id={`${id}-d`} className="n-input" type="date" min={min} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
          {min && date && date < min && <span className="n-sub">The stay of execution is still running: the eviction can be {fmtDate(min)} or later.</span>}
          {step.tick && (choice || date) && <label className="n-check"><input type="checkbox" checked={tick} onChange={(e) => setTick(e.target.checked)} /> {step.tick.label}</label>}
        </div>
        <div className="n-row">
          <Button variant="primary" disabled={!ready} busy={busy || saving} onClick={save}>{ch?.close ? 'Close the case…' : ch?.hold ? 'Hold the case…' : isStip ? 'Save the stipulation' : 'Advance the case'}</Button>
          {(choice || date) && <Button variant="ghost" onClick={reset}>Clear the answers</Button>}
          {quick && tools.canExtend && <Button variant="ghost" disabled={tools.busy} onClick={tools.extend}>Extend the follow-up…</Button>}
          {quick && tools.canMotion && <Button variant="ghost" onClick={tools.startMotion}>The tenant filed a motion…</Button>}
        </div>
        {quick && tools.ui}
      </>}
    </div>
  );
}
