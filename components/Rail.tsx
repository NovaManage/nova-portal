'use client';

import { Suspense, use, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from '@/components/ui/Icon';
import { Mark, clearSticky, stickyScope } from '@/components/ui';
import { useMyModules, usePerms } from '@/components/Session';
import { isReviewer, pageOpen } from '@/lib/access';
import { NAV, moduleForPath, type NavItem } from '@/lib/modules';

export type RailStatus = { title: string; sub: string; /** Where the status is dealt with. */ href?: string };
export type RailAction = { href: string; label: string };
export type RailPanel = {
  status: RailStatus;
  /** Shown on whichever nav entry asked for it. */
  badge?: number;
  /** Whether the status dot is clear (nothing waiting). Defaults to no badge; a module whose
      waiting work isn't what its badge counts says so here (Collections: cases due today). */
  clear?: boolean;
  /** The one thing this module's user most often wants to start: a create (a policy, a tenant), never
      a link to one record, which belongs in the status line (SH-09). */
  action?: RailAction | null;
};

/** The pages of the module you are in that this person can open, grouped as in lib/modules NAV. */
export function useModuleNav() {
  const path = usePathname();
  const perms = usePerms();
  const mine = useMyModules();
  const current = moduleForPath(path, mine);
  // The same rule the middleware applies; "Admin" links inside a module live under Administration now.
  const opens = (href: string, l: NavItem) => (!l.reviewer || isReviewer(perms)) && pageOpen(perms, href);
  const groups = (NAV[current?.key ?? ''] ?? []).map((g) => ({
    group: g.group,
    items: g.items.map((l: NavItem) => {
      if (l.soon || (current?.key !== 'admin' && l.href.startsWith('/users'))) return null;
      if (opens(l.href, l)) return l;
      // An entry with related pages leads to the first of them the person can open.
      const alt = (l.also ?? []).find((h) => opens(h, l));
      return alt ? { ...l, href: alt, also: [l.href, ...(l.also ?? []).filter((h) => h !== alt)] } : null;
    }).filter(Boolean) as NavItem[],
  })).filter((g) => g.items.length);
  const under = (href: string) => path === href || path.startsWith(href + '/');
  const isOn = (l: NavItem) => (l.exact ? path === l.href : under(l.href) || (l.also ?? []).some(under));
  return { current, groups, isOn };
}

/**
 * The module's own pages, in a quiet list beside the page (Direction A). At the top, the
 * module's state in one line (it leads to the work when there is some); at the foot, the
 * module's one most-used action. On a phone the same list sits in the "More" sheet.
 */
/** Each module's status, as the layout hands it over: worked out while the page itself renders. */
export type RailPanels = Record<string, RailPanel> | Promise<Record<string, RailPanel>>;

/**
 * The menu is drawn at once and its status line fills in when the counts arrive. The layout used
 * to count every module before anything of the page was sent, so every page and every refresh
 * after a save waited 1–3 seconds on them (Nov 24 2026).
 */
export default function Rail(props: { panels: RailPanels; onNavigate?: () => void; inSheet?: boolean }) {
  if (!(props.panels instanceof Promise)) return <RailBody {...props} panels={props.panels} />;
  return (
    <Suspense fallback={<RailBody {...props} panels={null} />}>
      <RailFromPromise {...props} panels={props.panels} />
    </Suspense>
  );
}

function RailFromPromise(props: { panels: Promise<Record<string, RailPanel>>; onNavigate?: () => void; inSheet?: boolean }) {
  return <RailBody {...props} panels={use(props.panels)} />;
}

/** `panels` null: still being counted, so the status line holds its place. */
function RailBody({ panels, onNavigate, inSheet }: {
  panels: Record<string, RailPanel> | null; onNavigate?: () => void; inSheet?: boolean;
}) {
  const { current, groups, isOn } = useModuleNav();
  const counting = panels == null;
  const panel = panels?.[current?.key ?? ''] ?? { status: { title: '', sub: '' } };
  const { status, badge = 0, action } = panel;
  const clear = panel.clear ?? !badge;
  /* The menu's foot action (a module-wide create) shows only where the page has no main action of
     its own: a page declares one in its PageHead (data-main-action), so a page has one main action
     (SH-09, PAY-20). It used to guess from the page's links. */
  const path = usePathname();
  const [pageHasMain, setPageHasMain] = useState(false);
  useEffect(() => {
    if (!action) return;
    const check = () => setPageHasMain(!!document.querySelector('main [data-main-action]'));
    check();
    const t = setTimeout(check, 400); // after the page's own head has streamed in
    return () => clearTimeout(t);
  }, [path, action]);
  const onTarget = !!action && (path === action.href || path.startsWith(action.href + '/'));
  const showAction = !!action && !onTarget && !pageHasMain;
  // "+ New policy" is drawn with the system's plus icon, not a typed "+".
  const actionLabel = action?.label.replace(/^\+\s*/, '') ?? '';
  const adds = !!action && /^\+/.test(action.label);

  const body = (
    <>
      {counting && current && (
        <div className="n-side-status" aria-busy="true">
          <span className="n-sr">Counting what needs you</span>
          <span className="n-grow n-stack tight" aria-hidden="true"><span className="n-skel line" style={{ '--w': '70%' } as React.CSSProperties} /><span className="n-skel line" style={{ '--w': '45%' } as React.CSSProperties} /></span>
        </div>
      )}
      {status.title && (status.href
        ? <Link href={status.href} className={`n-side-status${clear ? ' clear' : ''}`} onClick={onNavigate}>
            <Mark state={clear ? 'done' : 'attention'} /><span className="n-grow"><span className="t">{status.title}</span><span className="s">{status.sub}</span></span>
          </Link>
        : <div className={`n-side-status${clear ? ' clear' : ''}`}>
            <Mark state={clear ? 'done' : 'attention'} /><span className="n-grow"><span className="t">{status.title}</span><span className="s">{status.sub}</span></span>
          </div>)}
      <nav aria-label={current?.label ?? 'Pages'}>
        {groups.map((g, gi) => (
          <div key={g.group}>
            {(groups.length > 1 || gi > 0) && <div className="n-side-group">{g.group}</div>}
            {g.items.map((l) => (
              <Link key={l.href} href={l.href} className="n-side-link" aria-current={isOn(l) ? 'page' : undefined}
                // Clicking a page in the menu starts it fresh: its filters back to the default (owner, Nov 26 2026).
                onClick={() => { clearSticky(stickyScope(l.href)); onNavigate?.(); }}>
                <span>{l.label}</span>
                {l.badge && badge > 0 && <span className="n-count" aria-label={`${badge} waiting`}>{badge}</span>}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      {showAction && action && (
        <div className="n-side-action">
          <Link href={action.href} className="n-btn block" onClick={onNavigate}>{adds && <Icon name="plus" size={16} />}{actionLabel}</Link>
        </div>
      )}
    </>
  );
  if (inSheet) return <div className="n-stack">{body}</div>;
  return <aside className="n-side" aria-label={`${current?.label ?? 'Module'} pages`}>{body}</aside>;
}
