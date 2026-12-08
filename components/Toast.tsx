'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import { plainError } from '@/lib/plain-error';
import Icon from '@/components/ui/Icon';

type Toast = { id: number; text: string; ok: boolean };
const Ctx = createContext<(text: string, ok?: boolean) => void>(() => {});

/** Say what just happened in a toast: `push(text)` for done, `push(text, false)` for a failure. */
export const useToast = () => useContext(Ctx);

/**
 * The portal's toasts (`.n-toasts`): a short line in the lower corner saying what just
 * happened. A failure stays twice as long and is said as an error to a screen reader. On a
 * phone they sit above the tab bar.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);

  const push = useCallback((text0: string, ok = true) => {
    /* A failure is said in words a person can act on, never the database's own (lib/plain-error). */
    const text = ok ? text0 : plainError(text0);
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, ok }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), ok ? 3500 : 7000);
  }, []);

  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="n-toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`n-toast${t.ok ? '' : ' err'}`}>
            <span className="n-toast-body">{!t.ok && <span className="n-sr">Error: </span>}{t.text}</span>
            <button type="button" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}
              aria-label="Dismiss"><Icon name="close" size={14} /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
