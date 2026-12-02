'use client';

import { useId, useRef, useState } from 'react';
import { Button, Dialog, Field } from '@/components/ui';

type Kind = 'date' | 'text' | 'yn' | 'number';
type Spec = { title: string; what: string; cta: string; date?: string; dateLabel?: string; kind: Kind; optional?: boolean };
export type Reason = { note: string; date: string | null };

/**
 * Asks why, before an override goes through — and the date, when the override
 * needs one. The reason is required: the button stays off until something real
 * is written. It is saved with the change, so nobody later has to guess why a
 * case left its path.
 */
export function useReason() {
  const [spec, setSpec] = useState<Spec | null>(null);
  const [text, setText] = useState('');
  const [date, setDate] = useState('');
  const done = useRef<(v: Reason | null) => void>(() => {});
  const id = useId();

  /**
   * `date` asks a value too (a date unless `kind` says otherwise); it comes back as `date`.
   * `initial` starts the reason with words the person can keep or change (the suggestion's own reason).
   */
  const ask = (title: string, what: string, opts: { cta?: string; date?: string; dateLabel?: string; kind?: Kind; optional?: boolean; initial?: string } = {}) =>
    new Promise<Reason | null>((resolve) => {
      setText(opts.initial ?? ''); setDate(opts.date ?? '');
      setSpec({ title, what, cta: opts.cta ?? 'Confirm', date: opts.date, dateLabel: opts.dateLabel, kind: opts.kind ?? 'date', optional: opts.optional });
      done.current = (v) => { setSpec(null); resolve(v); };
    });

  const ok = (spec?.optional || text.trim().length >= 5) && (spec?.date === undefined || spec.kind !== 'date' || /^\d{4}-\d{2}-\d{2}$/.test(date));
  const dialog = spec && (
    <Dialog title={spec.title} onClose={() => done.current(null)}
      footer={<>
        <Button onClick={() => done.current(null)}>Cancel</Button>
        <Button variant="primary" disabled={!ok} onClick={() => done.current({ note: text.trim(), date: spec.date !== undefined ? date : null })}>{spec.cta}</Button>
      </>}>
      <p className="n-sub">{spec.what}</p>
      {spec.date !== undefined && (
        <Field label={spec.dateLabel ?? 'Date'} htmlFor={`${id}-v`}>
          {spec.kind === 'yn'
            ? <select id={`${id}-v`} className="n-select" value={date} onChange={(e) => setDate(e.target.value)}>
                <option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select>
            : <input id={`${id}-v`} className="n-input" type={spec.kind} value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
      )}
      <Field label={spec.optional ? 'Note' : 'Reason'} optional={spec.optional} htmlFor={`${id}-r`}
        hint={spec.optional ? 'Saved in the case history.' : 'Required. Saved in the case history, so nobody has to guess why later.'}>
        <textarea id={`${id}-r`} className="n-textarea" autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Why?" />
      </Field>
    </Dialog>
  );
  return { ask, dialog };
}
