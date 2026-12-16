'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Icon from './Icon';

/**
 * Choose any number of things from one list, in a filter bar: a small button that says what is
 * chosen ("Every stage", "Quit-day review", "3 stages"), opening a list with "Every …" at the top.
 * A chosen line is highlighted in the theme's gold wash with a small gold check beside it, not a
 * checkbox (owner, Nov 30 2026); each line is a button that says whether it is chosen (aria-pressed). Nothing ticked means every one (owner, Nov 2026: pick as many stages as wanted, or
 * all). Escape or a click elsewhere closes it; focus goes back to the button.
 *
 * The list floats over the page (fixed to the window, beside its button), not inside whatever holds
 * the button: in a filter bar on a card that clips (a table's), a short table cut the list off
 * (owner, Nov 30 2026). It opens below the button, or above it when the window has more room there.
 */
export default function MultiSelect<K extends string>({ items, value, onChange, label, all, noun, form, noAll, id: givenId, disabled, size = 'sm' }: {
  /** `depth` indents a line under the one above it (a property's parts, level by level); the list then shows `short`
   *  (the name alone), and the button keeps `label`, which says where it sits. */
  items: Array<{ key: K; label: string; count?: number; depth?: number; short?: string }>;
  /** What is ticked; empty means every one. */
  value: K[];
  onChange: (v: K[]) => void;
  /** For a screen reader: "Stage". */
  label: string;
  /** The words for nothing ticked: "Every open stage". */
  all: string;
  /** Plural noun for "3 stages". */
  noun: string;
  /** In a form (a drawer's fields) rather than a filter bar: as wide as the field, at the field's size. */
  form?: boolean;
  /** No "Every …" line at the top: where nothing ticked means none, not every one (an offer's properties). */
  noAll?: boolean;
  /** The button's id, for a Field's label. */
  id?: string;
  disabled?: boolean;
  /** In a filter bar: small (the default), or the full size of the drop-downs beside it (a bar of full-size selects). */
  size?: 'sm' | 'md';
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ x: number; y: number; w: number; h: number; up: boolean } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  // Where the list goes: beside the button, kept there as the page scrolls or the window changes.
  useEffect(() => {
    if (!open) { setAt(null); return; }
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const up = below < 240 && above > below;
      const x = Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 200) - 8));
      setAt({ x, y: up ? window.innerHeight - r.top + 4 : r.bottom + 4, w: r.width, h: Math.max(160, Math.min(352, up ? above : below)), up });
    };
    place();
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open]);
  const chosen = items.filter((x) => value.includes(x.key));
  const text = !chosen.length ? all : chosen.length === 1 ? chosen[0].label : `${chosen.length} ${noun}`;
  const flip = (k: K) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  return (
    <div className={`n-multi${form ? ' form' : ''}`} ref={wrap}>
      <button ref={button} id={givenId} disabled={disabled} type="button" className={`n-select${form || size === 'md' ? '' : ' sm'} n-multi-button${chosen.length ? ' on' : ''}`} aria-haspopup="true" aria-expanded={open}
        aria-controls={`${id}-list`} aria-label={`${label}: ${text}`} onClick={() => setOpen(!open)}>
        <span>{text}</span>
      </button>
      {open && (
        <div className={`n-multi-list${at ? (at.up ? ' float up' : ' float') : ''}`} id={`${id}-list`} role="group" aria-label={label}
          style={at ? { '--x': `${at.x}px`, '--y': `${at.y}px`, '--w': `${at.w}px`, '--h': `${at.h}px` } as React.CSSProperties : undefined}>
          {!noAll && <Item on={!chosen.length} onClick={() => onChange([])}>{all}</Item>}
          {items.map((x) => (
            <Item key={x.key} on={value.includes(x.key)} onClick={() => flip(x.key)} count={x.count} depth={x.depth}>
              {x.depth && x.short ? x.short : x.label}</Item>))}
        </div>
      )}
    </div>
  );
}

/** One line of the list: a small check and the gold wash when chosen, the count on the right. */
function Item({ on, onClick, count, depth, children }: { on: boolean; onClick: () => void; count?: number; depth?: number; children: React.ReactNode }) {
  return (
    <button type="button" className={`n-multi-item${on ? ' on' : ''}${depth ? ' deep' : ''}`} aria-pressed={on} onClick={onClick}
      style={depth ? { '--depth': Math.min(depth, 6) } as React.CSSProperties : undefined}>
      <span className="n-multi-tick" aria-hidden="true">{on && <Icon name="check" size={14} strokeWidth={2.5} />}</span>
      <span className="n-multi-text">{children}</span>
      {count != null && <span className="n-multi-count n-tabular">{count}</span>}
    </button>
  );
}
