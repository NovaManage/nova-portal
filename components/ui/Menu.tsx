'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { placeMenu, type Place } from './place';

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
  const [at, setAt] = useState<Place | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);

  // Measured before the first paint, so the menu never shows in the wrong place first: on a
  // phone the Actions button wraps to the left of a record's head, and a menu that kept its
  // right edge on the button's ran off the left of the screen (a Collections case, Dec 2 2026).
  useLayoutEffect(() => {
    if (!open) { setAt(null); return; }
    const r = button.current?.getBoundingClientRect();
    const p = panel.current;
    if (r && p) setAt(placeMenu(r, { width: p.offsetWidth, height: p.scrollHeight }, { width: window.innerWidth, height: window.innerHeight }));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    // The page scrolling would leave the menu behind its button, so it closes; a long menu
    // scrolling inside itself (a phone at large text) is not the page moving.
    const scrolled = (e: Event) => { if (!(panel.current && e.target instanceof Node && panel.current.contains(e.target))) setOpen(false); };
    const shut = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', shut);
    return () => {
      document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', shut);
    };
  }, [open]);

  // Focus the first item so the keyboard can carry on from where the click left it: once the menu is
  // placed, as a menu still hidden while it is measured cannot take focus.
  useEffect(() => {
    if (at) panel.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not(:disabled)')?.focus({ preventScroll: true });
  }, [at]);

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
        <span ref={panel} className="n-menu fixed" role="menu" aria-label={label} onKeyDown={move}
          style={at ? { top: at.top, left: at.left, maxHeight: at.maxHeight } : { top: 0, left: 0, visibility: 'hidden' }}>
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
