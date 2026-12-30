'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Rail, { type RailPanels } from '@/components/Rail';
import TopBar, { useAdminHome, useModuleTabs } from '@/components/TopBar';
import Icon from '@/components/ui/Icon';
import { useDialog } from '@/components/ui/Drawer';
import { useNotFound } from '@/components/NotFoundMark';
import { leaveStickyScopes } from '@/components/ui/useSticky';
import { usePerms } from '@/components/Session';
import { brokerOnly } from '@/lib/access';

/** Pages that stand on their own and bring their own frame (sign in and its family, the approval link,
 *  shared pages such as the owner's performance link, which look the same to staff as to the owner). */
const STANDALONE = ['/login', '/welcome', '/reset', '/join', '/auth', '/approve'];

/**
 * The portal's frame (Direction A). A white header across the top with a tab per module;
 * under it the module's pages in a quiet menu beside the page. Home is across every module,
 * so it has no menu. On a phone the modules move to a tab bar at the bottom, and "More"
 * opens the module's pages and the account in a sheet.
 */
export default function Shell({ panels, name, email, children }: {
  panels: RailPanels;
  name?: string; email?: string;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const [more, setMore] = useState(false);
  // An address that leads nowhere belongs to no module, so it gets no module menu.
  const notFound = useNotFound();
  const perms = usePerms();

  useEffect(() => { setMore(false); }, [path]);
  // Filters belong to the page they were set on and its records: moving to another page forgets them.
  useEffect(() => { leaveStickyScopes(path); }, [path]);

  if (STANDALONE.some((p) => path === p || path.startsWith(p + '/'))) return <>{children}</>;

  // The design system belongs to no module either. Its template examples are drawn beside a menu
  // of the real width (the seven templates), so each is checked at the width a module page gets (SH-10).
  const templates = path.startsWith('/design/templates/');
  // An outside broker has one page, so no menu beside it (owner, Dec 30 2026: "we don't need the side rail").
  const single = Object.keys(perms).length > 0 && brokerOnly(perms);
  const home = path === '/home' || path === '/account' || path === '/design' || path.startsWith('/design/') || notFound || single;
  return (
    <div className="n-shell">
      <a href="#main" className="n-skip">Skip to the page</a>
      <TopBar name={name} email={email} />
      <div className="n-frame">
        {!home && <Rail panels={panels} />}
        {templates && <TemplateRail path={path} />}
        <main className="n-main" id="main" tabIndex={-1}>{children}</main>
      </div>
      <BottomNav onMore={() => setMore(true)} moreOpen={more} />
      {more && <MoreSheet panels={panels} name={name} onClose={() => setMore(false)} />}
    </div>
  );
}

const TEMPLATES = [['list', 'List'], ['detail', 'Detail'], ['beside', 'Detail beside its register'], ['dashboard', 'Dashboard'],
  ['flow', 'Flow'], ['form', 'Form'], ['reading', 'Reading']];

/** The menu beside a template example: the module menu's own parts and width, listing the templates. */
function TemplateRail({ path }: { path: string }) {
  return (
    <aside className="n-side" aria-label="Page templates">
      <div className="n-side-status clear">
        <span className="n-grow"><span className="t">Invented data</span><span className="s">A template drawn as a module page</span></span></div>
      <nav aria-label="Templates">
        <div className="n-side-group">Templates</div>
        {TEMPLATES.map(([k, label]) => (
          <Link key={k} href={`/design/templates/${k}`} className="n-side-link" aria-current={path === `/design/templates/${k}` ? 'page' : undefined}>
            <span>{label}</span>
          </Link>
        ))}
        <div className="n-side-group">The system</div>
        <Link href="/design" className="n-side-link"><span>Every part</span></Link>
      </nav>
    </aside>
  );
}

/** The phone's tab bar: Home, the modules, and More. */
function BottomNav({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const { tabs, here } = useModuleTabs();
  // Five fit. The module the person is in always has its tab, in the last place if it isn't among the first
  // five (owner, Dec 21 2026: Inventory, the seventh, was only reachable through More on a phone).
  const all = tabs.filter((t) => t.key !== 'admin');
  const first = all.slice(0, 5);
  const current = all.find((t) => t.key === here);
  const shown = current && !first.includes(current) ? [...first.slice(0, 4), current] : first;
  return (
    <nav className="n-bottomnav" aria-label="Modules">
      {shown.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === here ? 'page' : undefined}>
          <Icon name={t.icon} size={20} /><span className="n-bottomnav-label">{t.label}</span>
        </Link>
      ))}
      <button type="button" onClick={onMore} aria-expanded={moreOpen} aria-haspopup="dialog">
        <Icon name="more" size={20} /><span className="n-bottomnav-label">More</span>
      </button>
    </nav>
  );
}

/** The phone's "More": this module's pages, Administration, the account. */
function MoreSheet({ panels, name, onClose }: { panels: RailPanels; name?: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const adminHome = useAdminHome();
  // The system's dialog behaviour: focus in and back, Tab stays inside, Escape closes, no page scroll.
  useDialog(onClose, ref);
  return (
    <>
      <div className="n-scrim" onMouseDown={onClose} aria-hidden="true" />
      <div ref={ref} className="n-sheet" role="dialog" aria-modal="true" aria-label="More" tabIndex={-1} data-n-dialog="">
        <div className="n-row between n-sheet-head">
          <span className="n-h3">More</span>
          <button type="button" className="n-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <Rail panels={panels} onNavigate={onClose} inSheet />
        <div className="n-stack tight n-sheet-foot">
          {adminHome && <Link href={adminHome} className="n-side-link" onClick={onClose}>Administration</Link>}
          <Link href="/account" className="n-side-link" onClick={onClose}>My account{name ? `\u00a0· ${name}` : ''}</Link>
        </div>
      </div>
    </>
  );
}
