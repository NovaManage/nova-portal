'use client';

import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';

export type MenuItem = {
  label: string;
  onSelect: () => void;
  /** A destructive item ("Remove access…"): brick, and its confirmation carries the weight. */
  danger?: boolean;
  disabled?: boolean;
} | 'divider'
  /** A group's name above its items ("Change the cover"), as a menu of a record's actions groups them. */
  | { heading: string };

/**
 * A few rarely needed actions behind one small button, so a row of a table shows its one
 * common action and a "⋯" instead of a wall of buttons. Escape or a click elsewhere closes
 * it, focus returns to the button, and the arrow keys move between the items.
 */
export default function Menu({ items, label, text, block }: {
  items: MenuItem[];
  /** As wide as its column, like a block button (a page's Actions over a side column of cards). */
  block?: boolean;
  /** What the button opens, for a screen reader: "More for Carmen Holt". */
  label: string;
  /** Words on the button instead of the "⋯" icon. */
  text?: string;
}) {
  const [open, setOpen] = useState(false);
  // Placed against the window, not the row: a table scrolls sideways inside its card, which
  // would otherwise cut the menu off under the last rows.
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    const r = button.current?.getBoundingClientRect();
    if (r) setAt({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    const shut = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', shut, true);
    window.addEventListener('resize', shut);
    // Focus the first item so the keyboard can carry on from where the click left it.
    wrap.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not(:disabled)')?.focus();
    return () => {
      document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', shut, true); window.removeEventListener('resize', shut);
    };
  }, [open]);

  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(wrap.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
  };

  return (
    <span ref={wrap} className={block ? 'n-menu-wrap block' : 'n-menu-wrap'}>
      <button ref={button} type="button" className={text ? (block ? 'n-btn sm block' : 'n-btn sm') : 'n-btn sm icon'} aria-label={label}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {/* Words open a list of choices, so they carry the arrow a dropdown has. */}
        {text ? <>{text}<Icon name="chevronDown" size={14} /></> : <Icon name="more" size={16} />}
      </button>
      {open && (
        <span className="n-menu fixed" role="menu" aria-label={label} onKeyDown={move}
          style={at ? { top: at.top, right: at.right } : undefined}>
          {items.map((it, i) => it === 'divider' ? <hr key={i} />
            : 'heading' in it ? <span key={i} className="n-menu-heading" role="presentation">{it.heading}</span> : (
            <button key={it.label} type="button" role="menuitem" className={it.danger ? 'danger' : undefined}
              disabled={it.disabled} onClick={() => { setOpen(false); it.onSelect(); }}>{it.label}</button>
          ))}
        </span>
      )}
    </span>
  );
}
