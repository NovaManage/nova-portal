'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Icon from './Icon';
import { Button, DialogSteps } from './core';

/* Focus goes into the panel when it opens and back to whatever opened it when it closes;
   Tab cycles inside it; Escape closes the top one; the page behind doesn't scroll. */
export function useDialog(onClose: () => void, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => [...(el?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((n) => n.offsetParent !== null);
    // Focus the panel itself, not its first field: a first field far down a long panel made it
    // open scrolled past its heading. Tab then moves to the first control; the title is read out.
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const isTop = () => {
      const all = [...document.querySelectorAll('[data-n-dialog]')];
      return all[all.length - 1] === el;
    };
    const key = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', key);
    const prior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', key);
      document.body.style.overflow = prior;
      if (opener && document.contains(opener)) opener.focus();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * A form or a review opens as a panel from the right, so the record stays in view behind
 * it (Direction A). Header: a context line and the title. Optional step progress (from
 * Direction B). A footer that stays put: a reassuring note on the left, the actions on the
 * right; a destructive action names its amount.
 */
export function Drawer({ title, context, steps, at = 0, onClose, children, footer, note, wide, label }: {
  title: React.ReactNode; context?: React.ReactNode; steps?: string[]; at?: number; onClose: () => void;
  children: React.ReactNode; footer?: React.ReactNode; note?: React.ReactNode;
  /** true: 880px, for a form beside the record. 'full': the page's width, for something read across, such as a time card's fortnight. */
  wide?: boolean | 'full'; label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useDialog(onClose, ref);
  return (
    <>
      <div className="n-scrim" onMouseDown={onClose} aria-hidden="true" />
      <div ref={ref} className={`n-drawer${wide === 'full' ? ' full' : wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-t`}
        tabIndex={-1} data-n-dialog="" aria-label={label}>
        <div className="n-drawer-head">
          <div className="n-grow">
            {context && <div className="n-drawer-context">{context}</div>}
            <h2 id={`${id}-t`} className="n-h2">{title}</h2>
          </div>
          <button type="button" className="n-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {steps && steps.length > 1 && <div className="n-drawer-steps"><DialogSteps steps={steps} at={at} /></div>}
        <div className="n-drawer-body">{children}</div>
        {(footer || note) && (
          <div className="n-drawer-foot">
            {note && <span className="n-drawer-note">{note}</span>}
            {footer && <div className="n-btn-group">{footer}</div>}
          </div>
        )}
      </div>
    </>
  );
}

/** A short question that needs an answer before anything else: a centred dialog. */
export function Dialog({ title, onClose, children, footer, label, wide }: {
  title: React.ReactNode; onClose: () => void; children?: React.ReactNode; footer?: React.ReactNode; label?: string;
  /** 880px instead of 480: a short table in the window (a day's paid hours on the time card). */
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useDialog(onClose, ref);
  return (
    <>
      <div className="n-scrim over" onMouseDown={onClose} aria-hidden="true" />
      <div className="n-modal-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div ref={ref} className={`n-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} tabIndex={-1} data-n-dialog="" aria-label={label}>
          <div className="n-drawer-head">
            <h2 id={`${id}-t`} className="n-h2">{title}</h2>
            <button type="button" className="n-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
          </div>
          {children && <div className="n-drawer-body">{children}</div>}
          {footer && <div className="n-drawer-foot"><div className="n-btn-group">{footer}</div></div>}
        </div>
      </div>
    </>
  );
}

/**
 * Confirming something that writes to Rent Manager or Fingercheck, sends email or can't be
 * undone. Reversible actions don't ask. The button names the action (and its amount);
 * `typeToConfirm` makes the person type a word for the gravest ones.
 */
/** A confirmation held in state until it is answered: what it asks, and what Confirm does. */
export type ConfirmSpec = {
  title: string;
  /** What is about to happen, in plain terms. */
  body: React.ReactNode;
  /** The word or phrase that must be typed. Omit for a plain confirm. */
  typeToConfirm?: string;
  confirmLabel: string;
  /** Brick button for anything destructive. */
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
};

export function Confirm({ title, children, confirmLabel, onConfirm, onClose, danger, typeToConfirm, busy }: {
  title: React.ReactNode; children?: React.ReactNode; confirmLabel: React.ReactNode; onConfirm: () => void; onClose: () => void;
  danger?: boolean; typeToConfirm?: string; busy?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const ok = !typeToConfirm || typed.trim().toUpperCase() === typeToConfirm.toUpperCase();
  const id = useId();
  return (
    <Dialog title={title} onClose={onClose}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={!ok} busy={busy}>{confirmLabel}</Button>
      </>}>
      {children}
      {typeToConfirm && (
        <div className="n-field">
          <label htmlFor={id}>Type {typeToConfirm} to confirm</label>
          <input id={id} className="n-input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
      )}
    </Dialog>
  );
}
