'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabaseBrowser } from '@/lib/supabase/client';
import { moduleForPath, moduleHref, ADMIN_SECTION, TITLES } from '@/lib/modules';
import { useMyModules, usePerms } from '@/components/Session';
import { brokerOnly, moduleLanding, reviewerOnly } from '@/lib/access';
import { clearActivity } from '@/components/IdleGuard';
import { clearSticky } from '@/components/ui/useSticky';
import FindAnything from '@/components/FindAnything';
import { useNotFound } from '@/components/NotFoundMark';

/** Where Administration opens for this person, if they can open any of it. */
export function useAdminHome() {
  const perms = usePerms();
  return Object.keys(perms).length ? moduleLanding(perms, 'admin') : null;
}

/** The module tabs this person sees: Home, each module they can open, Administration last. */
export function useModuleTabs() {
  const path = usePathname();
  const perms = usePerms();
  const mine = useMyModules();
  const adminHome = useAdminHome();
  const section = moduleForPath(path, mine);
  // Unknown addresses fall back to the first module in moduleForPath; on the not-found page
  // no tab is current, since the page belongs to none of them.
  const notFound = useNotFound();
  const here = notFound ? null
    : path === '/home' ? 'home'
    : path === '/users' || path.startsWith('/users/') || path === '/changelog' ? 'admin'
    : path === '/account' || path === '/design' || path.startsWith('/design/') ? null
    : section?.key ?? null;
  // Someone with only the reviewer switch has Payroll and its review page alone: Home would bounce them back.
  // An outside broker has their units alone: no Home either (owner, Dec 30 2026).
  const onlyReviews = Object.keys(perms).length > 0 && (reviewerOnly(perms) || brokerOnly(perms));
  const tabs = [
    ...(onlyReviews ? [] : [{ key: 'home', label: 'Home', href: '/home', icon: 'home' }]),
    // Each tab opens its module on the first page this person can see (lib/access MODULE_PAGES).
    ...mine.map((m) => ({ key: m.key, label: m.label,
      href: (Object.keys(perms).length && moduleLanding(perms, m.key)) || moduleHref(m), icon: m.key })),
    ...(adminHome ? [{ key: 'admin', label: ADMIN_SECTION.label, href: adminHome, icon: 'admin' }] : []),
  ];
  return { tabs, here, section };
}

/** The account button and its menu: who you are, My account, Administration, Sign out. */
export function AccountMenu({ name, email }: { name?: string; email?: string }) {
  const router = useRouter();
  // Administration opens where it does from its tab: People, or the change log for someone with only that.
  const adminHome = useAdminHome();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  async function signOut() {
    await supabaseBrowser().auth.signOut();
    clearActivity();
    clearSticky();
    router.push('/login');
    router.refresh();
  }
  const initials = (name ?? 'NM').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div ref={box} className="n-account">
      <button type="button" className="n-avatar" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Account: ${name ?? 'signed in'}`}>{initials}</button>
      {open && (
        <div className="n-menu n-account-menu" role="menu">
          <div className="n-account-who">
            <div className="n-strong">{name ?? 'Signed in'}</div>
            <div className="n-sub">{email}</div>
          </div>
          <hr />
          <Link role="menuitem" href="/account" onClick={() => setOpen(false)}>My account</Link>
          {adminHome && <Link role="menuitem" href={adminHome} onClick={() => setOpen(false)}>Administration</Link>}
          <hr />
          <button type="button" role="menuitem" onClick={signOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}

/** What the phone header says: the module, then the page. */
function usePhoneTitle() {
  const path = usePathname();
  const { section } = useModuleTabs();
  const title = TITLES[path]
    ?? Object.keys(TITLES).filter((k) => k !== '/' && path.startsWith(k + '/')).sort((a, b) => b.length - a.length).map((k) => TITLES[k])[0]
    ?? section?.label ?? 'Nova';
  return path === '/home' ? 'Home' : title;
}

/**
 * The header across the top (Direction A): the logo (to Home), a tab for each module, Find
 * anything, and the account. On a phone: the mark, where you are, Find and the account;
 * the modules move to the tab bar at the bottom.
 */
export default function TopBar({ name, email }: { name?: string; email?: string }) {
  const perms = usePerms();
  const { tabs, here } = useModuleTabs();
  const phoneTitle = usePhoneTitle();
  return (
    <header className="n-header">
      <div className="n-header-in">
        <Link href="/home" className="n-header-logo" aria-label="Nova Management, Home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/nova-logo.png" alt="" />
        </Link>
        <div className="n-phonebar">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/nova-mark.png" alt="" />
          <span>{phoneTitle}</span>
        </div>
        {tabs.length > 0 && (
          <nav className="n-modtabs" aria-label="Modules">
            {tabs.map((t) => (
              <Link key={t.key} href={t.href} className="n-modtab" aria-current={t.key === here ? 'page' : undefined}>{t.label}</Link>
            ))}
          </nav>
        )}
        <div className="n-header-tools">
          {Object.keys(perms).length > 0 && !reviewerOnly(perms) && <FindAnything />}
          <AccountMenu name={name} email={email} />
        </div>
      </div>
    </header>
  );
}
