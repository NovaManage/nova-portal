'use client';

import { useCallback, useEffect, useState } from 'react';
import { NAV } from '@/lib/modules';

/**
 * State that stays while you work through one page and its records: filters, sort order, the
 * chosen tab. The owner's rule (Nov 26 2026): a filter set on Policies is still there after
 * opening a policy and coming back, or moving to the next policy in the list beside it, but it
 * goes back to the default when you
 *   - go to another page of the menu (Renewals, say) and come back,
 *   - click the page's own entry in the menu,
 *   - refresh the page, or
 *   - sign out.
 *
 * So values live in memory, not in the browser's storage: a refresh or a sign-in starts clean.
 * Each value belongs to the menu entry it was set under (its "scope", /policies for a policy
 * record), and leaving that entry forgets it (StickyScope, mounted once in the shell). Clicking
 * a menu entry forgets its values too, and a list already on screen goes back to its default.
 *
 * A preference about the layout itself (the list beside the record folded or open) is not a
 * filter: `lasting` keeps it for the browser tab, as before.
 */

type Entry = { value: unknown; scope: string };
const store = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

/** Every menu entry's own pages: the entry itself, the pages under it, and its related pages. */
const SCOPES: string[] = Object.values(NAV).flatMap((groups) => groups.flatMap((g) => g.items
  .flatMap((l) => [l.href, ...(l.also ?? [])]))).sort((a, b) => b.length - a.length);

/** The menu entry a page belongs to: the longest one it is, or is under. A page in no menu is its own. */
export function stickyScope(path: string): string {
  return SCOPES.find((h) => path === h || path.startsWith(h + '/')) ?? path;
}

function notify(key: string) {
  for (const f of listeners.get(key) ?? []) f();
}

/** Forget every value that belongs to a scope (or, with none, every value): sign out, a menu click. */
export function clearSticky(scope?: string) {
  for (const [key, e] of [...store.entries()]) {
    if (scope == null || e.scope === scope) { store.delete(key); notify(key); }
  }
}

/** On moving to another page: forget what belongs to any other menu entry. */
export function leaveStickyScopes(path: string) {
  const here = stickyScope(path);
  for (const [key, e] of [...store.entries()]) if (e.scope !== here) store.delete(key);
}

export function useSticky<T>(key: string, initial: T, opts?: { lasting?: boolean }): [T, (v: T | ((p: T) => T)) => void] {
  const full = `nova.sticky.${key}`;
  const lasting = !!opts?.lasting;
  const [value, setValue] = useState<T>(() => (!lasting && store.has(full) ? store.get(full)!.value as T : initial));

  // A lasting preference is read after the first render, so the server's page and the browser's agree.
  useEffect(() => {
    if (!lasting) return;
    try {
      const raw = window.sessionStorage.getItem(full);
      if (raw != null) setValue(JSON.parse(raw) as T);
    } catch { /* storage unavailable: keep the initial value */ }
  }, [full, lasting]);

  // Forgotten (a menu click on this very page): back to the default.
  useEffect(() => {
    if (lasting) return;
    const reset = () => { if (!store.has(full)) setValue(initial); };
    const set = listeners.get(full) ?? new Set();
    set.add(reset); listeners.set(full, set);
    return () => { set.delete(reset); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, lasting]);

  const set = useCallback((v: T | ((p: T) => T)) => {
    setValue((prev) => {
      const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
      if (lasting) {
        try { window.sessionStorage.setItem(full, JSON.stringify(next)); } catch { /* ignore */ }
      } else {
        store.set(full, { value: next, scope: stickyScope(window.location.pathname) });
      }
      return next;
    });
  }, [full, lasting]);
  return [value, set];
}
