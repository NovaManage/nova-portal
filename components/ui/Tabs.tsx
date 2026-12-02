'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

type TabItem<K extends string> = { key: K; label: React.ReactNode; count?: number | null };

/**
 * Tabs switch which section of a page shows (underlined in gold). Arrow keys move between
 * them, as a tab list should. For sections that are their own address, use TabLinks.
 */
export function Tabs<K extends string>({ items, value, onChange, label, idPrefix = 'tab' }: {
  items: TabItem<NoInfer<K>>[]; value: K; onChange: (k: NoInfer<K>) => void; label: string; idPrefix?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /* A tab names the panel it controls only when that panel is on the page (some pages show the
     chosen section without a tabpanel wrapper); pointing at a missing id is an error to a screen reader. */
  const [hasPanel, setHasPanel] = useState(false);
  useEffect(() => { setHasPanel(!!document.getElementById(`${idPrefix}-panel-${value}`)); }, [idPrefix, value]);
  const onKey = (e: React.KeyboardEvent) => {
    const i = items.findIndex((t) => t.key === value);
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % items.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = items.length - 1;
    if (n < 0) return;
    e.preventDefault();
    onChange(items[n].key);
    ref.current?.querySelector<HTMLElement>(`#${idPrefix}-${items[n].key}`)?.focus();
  };
  return (
    <div ref={ref} className="n-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      {items.map((t) => (
        <button key={t.key} id={`${idPrefix}-${t.key}`} type="button" role="tab" className="n-tab"
          aria-selected={t.key === value} aria-controls={t.key === value && hasPanel ? `${idPrefix}-panel-${t.key}` : undefined} tabIndex={t.key === value ? 0 : -1}
          onClick={() => onChange(t.key)}>
          {t.label}{t.count != null && <span className="n-tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Tabs whose sections are pages of their own (each has an address). */
export function TabLinks({ items, current, label }: {
  items: Array<{ href: string; label: React.ReactNode; count?: number | null }>; current: string; label: string;
}) {
  return (
    <nav className="n-tabs" aria-label={label}>
      {items.map((t) => (
        <Link key={t.href} href={t.href} className="n-tab" aria-current={t.href === current ? 'page' : undefined}>
          {t.label}{t.count != null && <span className="n-tab-count">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** Pills narrow a list. One chosen at a time unless `multi`. */
export function Pills<K extends string>({ items, value, onChange, label, multi }: {
  items: TabItem<NoInfer<K>>[]; value: K | K[]; onChange: (k: NoInfer<K>) => void; label: string; multi?: boolean;
}) {
  const on = (k: K) => (Array.isArray(value) ? value.includes(k) : value === k);
  return (
    <div className="n-pills" role="group" aria-label={label}>
      {items.map((t) => (
        <button key={t.key} type="button" className="n-pill" aria-pressed={on(t.key)} onClick={() => onChange(t.key)}>
          {t.label}{t.count != null && <span className="n-pill-count">{t.count}</span>}
          {multi && null}
        </button>
      ))}
    </div>
  );
}

/** Pills kept in the address (a filter you can link to). */
export function PillLinks({ items, current, label }: {
  items: Array<{ href: string; label: React.ReactNode; count?: number | null }>; current: string; label: string;
}) {
  return (
    <nav className="n-pills" aria-label={label}>
      {items.map((t) => (
        <Link key={t.href} href={t.href} className="n-pill" aria-current={t.href === current ? 'page' : undefined}>
          {t.label}{t.count != null && <span className="n-pill-count">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** A segmented switch: another view of the same thing (By bill / By property; Month / Year). */
/** `value` may be unset when nothing has been chosen yet (a Yes/No still to answer). */
export function Seg<K extends string>({ items, value, onChange, label, disabled }: {
  items: Array<{ key: NoInfer<K>; label: React.ReactNode; title?: string }>; value: K | null | undefined;
  onChange: (k: NoInfer<K>) => void; label: string; disabled?: boolean;
}) {
  return (
    <div className="n-seg" role="group" aria-label={label}>
      {items.map((t) => (
        <button key={t.key} type="button" disabled={disabled} title={t.title} aria-pressed={t.key === value} onClick={() => onChange(t.key)}>{t.label}</button>
      ))}
    </div>
  );
}
