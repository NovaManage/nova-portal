'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { fmtDate } from './format';

/**
 * A day picked from a calendar where only some days can be chosen (DESIGN.md, Date picker): the days
 * a record was kept, such as Collections performance's daily figures. The other days show but can't
 * be picked, and the month arrows skip months with nothing to pick. A browser's own date field can
 * only limit a range, not leave out the days in between, so this is the portal's own.
 *
 * The button shows the chosen day; the calendar opens under it, placed against the window as
 * `<Menu>` is. Arrow keys move between the days that can be picked, Enter picks, Escape or a click
 * elsewhere closes it and focus returns to the button.
 */

const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const WEEK_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Dates are YYYY-MM-DD calendar days, worked out at noon UTC so no clock or time zone moves them. */
const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthLabel = (ym: string) => at(`${ym}-15`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The weeks of a month, Sunday first; days outside the month are null. */
function weeksOf(ym: string): (string | null)[][] {
  const first = at(`${ym}-01`);
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells: (string | null)[] = Array(first.getUTCDay()).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

export default function DatePicker({ value, available, onChange, label, text, note }: {
  /** The chosen day, YYYY-MM-DD. */
  value: string;
  /** Every day that can be picked, YYYY-MM-DD, in any order. */
  available: string[];
  onChange: (day: string) => void;
  /** What is being picked, for a screen reader: "Day to show". */
  label: string;
  /** Words on the button; the chosen day with its weekday when left out. */
  text?: string;
  /** A line under the calendar saying which days can be picked ("Only days with figures kept"). */
  note?: string;
}) {
  const days = useMemo(() => [...new Set(available)].sort(), [available]);
  const can = useMemo(() => new Set(days), [days]);
  const months = useMemo(() => [...new Set(days.map((d) => d.slice(0, 7)))], [days]);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(value.slice(0, 7));
  const [focus, setFocus] = useState(value);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    // Under the button, kept inside the window: 280px wide, the screen's width (to 400px) on a phone (system.css).
    const r = button.current?.getBoundingClientRect();
    const w = window.innerWidth <= 680 ? Math.min(window.innerWidth - 16, 400) : 280;
    if (r) setPlace({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
    const shut = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', shut);
    return () => {
      document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', shut);
    };
  }, [open]);

  // The day with focus takes it, so the keyboard carries on from where it is.
  useEffect(() => {
    if (open) grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
  }, [open, focus, month]);

  const show = () => { setMonth(value.slice(0, 7)); setFocus(value); setOpen(true); };
  const pick = (d: string) => { onChange(d); setOpen(false); button.current?.focus(); };
  const goMonth = (ym: string | undefined) => {
    if (!ym) return;
    setMonth(ym);
    // Focus the chosen day if it is in that month, else the month's last day that can be picked.
    setFocus(value.startsWith(ym) ? value : [...days].reverse().find((d) => d.startsWith(ym)) ?? focus);
  };
  const mi = months.indexOf(month);
  const prevMonth = mi > 0 ? months[mi - 1] : months.filter((m) => m < month).pop();
  const nextMonth = mi >= 0 ? months[mi + 1] : months.find((m) => m > month);

  /** The next day that can be picked from `from`, stepping `step` days at a time (arrows), else the nearest one that way. */
  const step = (from: string, by: number) => {
    const t = at(from); t.setUTCDate(t.getUTCDate() + by);
    const target = iso(t);
    if (can.has(target)) return target;
    return by > 0 ? days.find((d) => d > from && d >= target) ?? days.find((d) => d > from) : [...days].reverse().find((d) => d < from && d <= target) ?? [...days].reverse().find((d) => d < from);
  };
  const keys = (e: React.KeyboardEvent) => {
    const by = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[e.key];
    let to: string | undefined;
    if (by) to = step(focus, by);
    else if (e.key === 'PageUp') to = prevMonth && ([...days].reverse().find((d) => d.startsWith(prevMonth)));
    else if (e.key === 'PageDown') to = nextMonth && days.find((d) => d.startsWith(nextMonth));
    else if (e.key === 'Home') to = days.find((d) => d.startsWith(month));
    else if (e.key === 'End') to = [...days].reverse().find((d) => d.startsWith(month));
    else return;
    e.preventDefault();
    if (to) { setFocus(to); setMonth(to.slice(0, 7)); }
  };

  return (
    <span ref={wrap} className="n-datepick-wrap">
      <button ref={button} type="button" className="n-btn sm n-datepick-btn" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${label}: ${fmtDate(value, { weekday: true })}`} onClick={() => (open ? setOpen(false) : show())}>
        <Icon name="calendar" size={15} />{text ?? fmtDate(value, { weekday: true })}<Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="n-datepick" role="dialog" aria-label={label} style={place ? { top: place.top, left: place.left } : undefined}>
          <div className="n-datepick-head">
            <button type="button" className="n-btn sm icon ghost" disabled={!prevMonth} onClick={() => goMonth(prevMonth)}
              aria-label={prevMonth ? `Earlier: ${monthLabel(prevMonth)}` : 'No earlier days'}><Icon name="chevronLeft" size={16} /></button>
            <span className="n-datepick-month" aria-live="polite">{monthLabel(month)}</span>
            <button type="button" className="n-btn sm icon ghost" disabled={!nextMonth} onClick={() => goMonth(nextMonth)}
              aria-label={nextMonth ? `Later: ${monthLabel(nextMonth)}` : 'No later days'}><Icon name="chevronRight" size={16} /></button>
          </div>
          <div ref={grid} className="n-datepick-grid" role="grid" aria-label={monthLabel(month)} onKeyDown={keys}>
            <div role="row" className="n-datepick-week">
              {WEEK.map((w, i) => <span key={w} role="columnheader" aria-label={WEEK_NAMES[i]}>{w}</span>)}
            </div>
            {weeksOf(month).map((wk, i) => (
              <div role="row" key={i} className="n-datepick-week">
                {wk.map((d, j) => d === null ? <span key={j} role="gridcell" /> : (
                  <span key={d} role="gridcell" aria-selected={d === value}>
                    <button type="button" data-day={d} disabled={!can.has(d)} tabIndex={d === focus ? 0 : -1}
                      className={d === value ? 'on' : undefined} onClick={() => pick(d)}
                      aria-label={`${fmtDate(d, { weekday: true })}${can.has(d) ? '' : ', not available'}`}>{Number(d.slice(8))}</button>
                  </span>
                ))}
              </div>
            ))}
          </div>
          {note && <p className="n-datepick-note">{note}</p>}
        </div>
      )}
    </span>
  );
}
