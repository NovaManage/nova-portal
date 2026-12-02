'use client';

import { useEffect, useSyncExternalStore } from 'react';

/*
 * The not-found page renders inside the portal's frame, but its address belongs to no module.
 * moduleForPath falls back to the first module for an unknown path, so without this the header
 * would mark Insurance as the current tab. The page drops a <NotFoundMark /> and the shell reads
 * it through useNotFound(): no tab is current and no module menu shows.
 */
let marks = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useNotFound() {
  return useSyncExternalStore(subscribe, () => marks > 0, () => false);
}

export default function NotFoundMark() {
  useEffect(() => {
    marks += 1; emit();
    return () => { marks -= 1; emit(); };
  }, []);
  // The marker check:layout looks for, so a page that renders "not here" never counts as a pass.
  return <span hidden data-page-state="not-found" />;
}
