'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useMyModules, usePerms } from '@/components/Session';
import { findPages, pageHits, MIN_QUERY, type Hit } from '@/lib/search';
import { findRecords } from '@/lib/search-actions';

/** ⌘K on a Mac, Ctrl K elsewhere: what the shortcut hint says. */
function useShortcutLabel() {
  const [mac, setMac] = useState(true);
  useEffect(() => { setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)); }, []);
  return mac ? '⌘K' : 'Ctrl K';
}

/**
 * Find anything: one box across every module this person can open. Pages match as you
 * type; records (policies, claims, cases, move-outs, people) come from the server a
 * moment later, read with the person's own session so their permissions and property
 * limit decide what they can find.
 *
 * Opens from the header button, ⌘K / Ctrl K, or "/" when not typing in a field.
 */
export default function FindAnything() {
  const [open, setOpen] = useState(false);
  const key = useShortcutLabel();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable="true"]');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((v) => !v); }
      else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey
        && !document.querySelector('.n-findscrim, [data-n-dialog], [role="alertdialog"]')) { e.preventDefault(); setOpen(true); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button type="button" className="n-find" onClick={() => setOpen(true)} aria-haspopup="dialog"
        aria-label="Find anything" aria-keyshortcuts="Control+K Meta+K">
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M13 13l4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <span className="n-find-label">Find anything</span>
        <kbd className="n-kbd">{key}</kbd>
      </button>
      {/* Into the body, so the sticky header (its own layer) never holds the dialog under the phone tab bar. */}
      {open && createPortal(<FindDialog onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function FindDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const perms = usePerms();
  const mods = useMyModules();
  const allPages = useMemo(() => pageHits(perms, mods), [perms, mods]);
  const [text, setText] = useState('');
  const [records, setRecords] = useState<{ q: string; hits: Hit[] }>({ q: '', hits: [] });
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const asked = useRef(0);
  const ids = useId();

  const q = text.trim();
  const pages = useMemo(() => findPages(allPages, q), [allPages, q]);
  // Records only for the text they were found for: an older answer never shows under newer text.
  const recs = records.q === q.replace(/\s+/g, ' ') ? records.hits : [];
  const hits = useMemo(() => [...pages, ...recs], [pages, recs]);

  // Ask the server once typing pauses; a later question supersedes an earlier one.
  useEffect(() => {
    if (q.length < MIN_QUERY) { setBusy(false); return; }
    const n = ++asked.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const r = await findRecords(q);
        if (n === asked.current) setRecords(r);
      } catch {
        if (n === asked.current) setRecords({ q: q.replace(/\s+/g, ' '), hits: [] });
      } finally {
        if (n === asked.current) setBusy(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { if (active >= hits.length) setActive(Math.max(0, hits.length - 1)); }, [hits.length, active]);

  // Focus in on open, back to the opener on close; the page behind doesn't scroll.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    input.current?.focus();
    const prior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prior;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const go = useCallback((h: Hit | undefined) => {
    if (!h) return;
    onClose();
    router.push(h.href);
  }, [onClose, router]);

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (hits.length ? (i + 1) % hits.length : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (hits.length ? (i - 1 + hits.length) % hits.length : 0)); }
    else if (e.key === 'Home' && hits.length) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && hits.length) { e.preventDefault(); setActive(hits.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); go(hits[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    // The box is the only stop: Tab would otherwise leave for the page behind.
    else if (e.key === 'Tab') e.preventDefault();
  }

  // Grouped in the order hits arrive: pages first, then each kind of record.
  const groups: Array<{ name: string; items: Array<{ h: Hit; i: number }> }> = [];
  hits.forEach((h, i) => {
    const g = groups.find((x) => x.name === h.group);
    if (g) g.items.push({ h, i }); else groups.push({ name: h.group, items: [{ h, i }] });
  });

  const searching = busy && q.length >= MIN_QUERY;
  const status = !q ? 'Type a policy number, tenant, unit, carrier, person or page.'
    : q.length < MIN_QUERY && !hits.length ? 'Keep typing: records are searched from two letters.'
    : searching && !hits.length ? 'Searching…'
    : !hits.length ? `Nothing you can open matches “${q}”.`
    : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}${searching ? ', still searching records…' : ''}`;

  return (
    <div className="n-findscrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="n-findbox" role="dialog" aria-modal="true" aria-label="Find anything">
        <div className="n-findbox-field">
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M13 13l4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <input ref={input} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
            role="combobox" aria-expanded={hits.length > 0} aria-controls={`${ids}-list`} aria-autocomplete="list"
            aria-activedescendant={hits.length ? `${ids}-o${active}` : undefined}
            aria-describedby={`${ids}-status`}
            placeholder="Find a policy, tenant, unit, person or page" autoComplete="off" spellCheck={false}
            maxLength={80} />
          <button type="button" className="n-findbox-esc" onClick={onClose} aria-label="Close">
            <span className="k">Esc</span><span className="w">Close</span>
          </button>
        </div>

        <div ref={list} id={`${ids}-list`} role="listbox" aria-label="Matches" className="n-findbox-list">
          {groups.map((g) => (
            <div key={g.name} role="group" aria-labelledby={`${ids}-g-${g.name.replace(/\W+/g, '')}`}>
              <div className="n-findbox-group" id={`${ids}-g-${g.name.replace(/\W+/g, '')}`}>{g.name}</div>
              {g.items.map(({ h, i }) => (
                <div key={`${h.href}-${i}`} id={`${ids}-o${i}`} data-i={i} role="option" aria-selected={i === active}
                  className={`n-findbox-opt${i === active ? ' on' : ''}`}
                  onMouseMove={() => { if (i !== active) setActive(i); }}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)}>
                  <span className="t">{h.title}</span>
                  {h.sub && <span className="s">{h.sub}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="n-findbox-foot">
          <span id={`${ids}-status`} role="status" aria-live="polite">{status}</span>
          <span className="n-findbox-keys" aria-hidden="true"><kbd className="n-kbd">↑</kbd><kbd className="n-kbd">↓</kbd> move <kbd className="n-kbd">↵</kbd> open</span>
        </div>
      </div>
    </div>
  );
}
