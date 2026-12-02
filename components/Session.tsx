'use client';

import { createContext, useContext } from 'react';
import type { PortalModule } from '@/lib/modules';

export type Session = {
  id: string;
  name: string;
  email: string;
  /** Keys of the modules this person has been granted. */
  modules: string[];
  /** Every active module, so the switcher can label the ones they have. */
  allModules: PortalModule[];
  /** Every permission this person holds (key → none/view/edit/allow), from my_permissions(). */
  perms: Record<string, string>;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ value, children }: {
  value: Session | null; children: React.ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);

/**
 * May this person see (or change, or do) this? Keys come from lib/permissions/catalog.
 * Hiding a button is a courtesy; the server and the database refuse on their own. The
 * point is the interface: showing someone a button that will fail is worse than not
 * showing it, because they only find out after typing.
 */
export function useCan(key: string, need: 'view' | 'edit' | 'allow' = 'view') {
  const lvl = useSession()?.perms?.[key] ?? 'none';
  const r = (l: string) => (l === 'edit' || l === 'allow' ? 2 : l === 'view' ? 1 : 0);
  return r(lvl) >= r(need);
}

/** Every permission the person holds, for code that asks about several (the rail, the shell). */
export function usePerms(): Record<string, string> {
  return useSession()?.perms ?? {};
}

/** The modules this person can open, in the order the admin put them in. */
export function useMyModules(): PortalModule[] {
  const s = useSession();
  if (!s) return [];
  return s.allModules
    .filter((m) => m.active && s.modules.includes(m.key))
    .sort((a, b) => a.sort_order - b.sort_order);
}

export function useHasModule(key: string) {
  return Boolean(useSession()?.modules.includes(key));
}
