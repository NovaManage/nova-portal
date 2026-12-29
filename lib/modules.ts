/**
 * A module is a whole section of the portal — Insurance today, Payroll next.
 *
 * The list lives in the `modules` table rather than in this file so a third one
 * can be added, renamed or hidden without a deploy. What stays in code is the
 * navigation inside each module, because those entries point at real routes and
 * a database row cannot conjure a page that does not exist.
 */

export type PortalModule = {
  key: string;
  label: string;
  blurb: string | null;
  icon: string;
  home_path: string;
  sort_order: number;
  active: boolean;
};

export const MODULE_COLUMNS = 'key, label, blurb, icon, home_path, sort_order, active';

/**
 * Which module a path belongs to.
 *
 * The longest matching home_path wins, so adding `/payroll/commission` later
 * needs no change here. Insurance sits at `/` and is the fallback: it would
 * otherwise prefix every path in the app.
 */
/**
 * People and permissions are not a module: they cover the whole portal, so they get a
 * section of their own instead of borrowing whichever module the person came from.
 */
export const ADMIN_SECTION: PortalModule = {
  key: 'admin', label: 'Administration', blurb: 'People, what each can see and do, the property list and the change log.',
  icon: '☺', home_path: '/users', sort_order: 99, active: true,
};

export function moduleForPath(path: string, mods: PortalModule[]): PortalModule | null {
  if (path === '/users' || path.startsWith('/users/') || path === '/changelog') return ADMIN_SECTION;
  // The time-card review lives at /review for the reviewer, but it is payroll's.
  if (path === '/review' || path.startsWith('/review/')) path = '/payroll' + path;
  // So is the approver's approval page, reached from an emailed link.
  if (path.startsWith('/approve/')) path = '/payroll' + path;
  const scoped = mods
    .filter((m) => m.home_path !== '/')
    .filter((m) => path === m.home_path || path.startsWith(m.home_path + '/'))
    .sort((a, b) => b.home_path.length - a.home_path.length);

  if (scoped.length) return scoped[0];
  return mods.find((m) => m.home_path === '/') ?? mods[0] ?? null;
}

/**
 * Where a module's tab leads. Insurance's row still says `/` (it is the fallback for its
 * top-level pages such as /policies), but `/` is now Home, so its overview lives at /insurance.
 */
export function moduleHref(m: PortalModule): string {
  return m.home_path === '/' ? '/insurance' : m.home_path;
}

/** True when the path is inside a module the person has not been granted. */
export function isOutsideGrant(
  path: string, all: PortalModule[], granted: string[],
): boolean {
  const m = moduleForPath(path, all);
  return Boolean(m) && !granted.includes(m!.key);
}

/* ------------------------------------------------------------ navigation */

export type NavItem = {
  href: string;
  label: string;
  ico: string;
  /** Match only this exact path — for a module's own home. */
  exact?: boolean;
  /** Show the badge count the rail was given. */
  badge?: boolean;
  /** Only admins see it. */
  admin?: boolean;
  /** Only someone with the time-card reviewer switch sees it (the office works the review from the run). */
  reviewer?: boolean;
  /** Listed so the shape of the module is visible, but not built yet. */
  soon?: boolean;
  /**
   * Other pages that belong to this entry: it shows as current on them too, and leads to the
   * first of them the person can open when they cannot open `href` itself.
   */
  also?: string[];
};

export type NavGroup = { group: string; items: NavItem[] };

export const NAV: Record<string, NavGroup[]> = {
  admin: [
    { group: 'Administration', items: [
      { href: '/users',             label: 'People',      ico: '☺', exact: true },
      { href: '/users/permissions', label: 'Permissions', ico: '⚿' },
      { href: '/users/roles',       label: 'Roles',       ico: '❖' },
      { href: '/users/properties',  label: 'Properties',  ico: '▣' },
      // Every section's changes, so it lives here, not in one module (owner, Nov 26 2026).
      { href: '/changelog',         label: 'Change log',  ico: '↻' },
    ] },
  ],
  /* Rebuilt by what each page is for, as the other sections are (owner, Nov 26 2026): the work, the
     reports, and Setup. Today is the Overview and the Worklist; Reports is Analytics and History;
     Setup is every insurance setting and list. People is under Administration, as for every section. */
  insurance: [
    { group: 'Work', items: [
      { href: '/insurance', label: 'Today',      ico: '◎', exact: true, badge: true, also: ['/worklist'] },
      { href: '/policies',  label: 'Policies',   ico: '▤' },
      { href: '/renewals',  label: 'Renewals',   ico: '↻' },
      { href: '/claims',    label: 'Claims',     ico: '⚑' },
      { href: '/recs',      label: 'Recommendations', ico: '✓' },
    ] },
    { group: 'Reports', items: [
      { href: '/analytics', label: 'Reports',    ico: '◫', also: ['/history'] },
    ] },
    { group: 'Reference', items: [
      { href: '/manage',    label: 'Setup',      ico: '⚙' },
    ] },
  ],

  payroll: [
    { group: 'Run', items: [
      { href: '/payroll',            label: 'Overview',   ico: '◎', exact: true },
      { href: '/payroll/runs',       label: 'Pay runs',   ico: '▤' },
      { href: '/payroll/insights',   label: 'Insights',   ico: '◫' },
    ] },
    /* The payrolls sent to the time-card reviewer (owner, Dec 16 2026). For someone with only the
       switch it is the module's one page; the office opens the review from each run instead. */
    { group: 'Review', items: [
      { href: '/review', label: 'Time-card review', ico: '✓', reviewer: true },
    ] },
    { group: 'Reference', items: [
      { href: '/payroll/setup', label: 'Setup', ico: '⚙' },
    ] },
    /* People is under Administration for the whole portal; Payroll keeps no copy in its menu (owner, Nov 23 2026). */
  ],

  collections: [
    { group: 'Work', items: [
      { href: '/collections',        label: 'Today',     ico: '◎', exact: true },
      { href: '/collections/performance', label: 'Performance', ico: '▦' },
      // The monthly review kicks off the NTQ, so it lives under NTQ (owner, Nov 2026).
      { href: '/collections/cases',  label: 'NTQ', ico: '▤', badge: true, also: ['/collections/review'] },
      { href: '/collections/letters', label: 'Letters',  ico: '✉' },
      { href: '/collections/court',  label: 'Legal cases', ico: '⚖' },
      { href: '/collections/payments', label: 'Online payments', ico: '$' },
    ] },
    { group: 'Reference', items: [
      { href: '/collections/setup',  label: 'Setup',     ico: '⚙' },
    ] },
  ],

  compliance: [
    { group: 'Track', items: [
      { href: '/compliance',              label: 'Today',       ico: '◎', exact: true },
      { href: '/compliance/move-outs',    label: 'Move-outs',   ico: '⌂', badge: true },
      { href: '/compliance/violations',   label: 'Violations',  ico: '⚑' },
      { href: '/compliance/make-ready',   label: 'Make-ready',  ico: '✓' },
      { href: '/compliance/technicians',  label: 'Technicians', ico: '⚒' },
    ] },
    { group: 'Reference', items: [
      { href: '/compliance/setup', label: 'Setup', ico: '⚙' },
    ] },
  ],

  leasing: [
    { group: 'Work', items: [
      { href: '/leasing',       label: 'Today', ico: '◎', exact: true },
      { href: '/leasing/leads', label: 'Leads', ico: '☰' },
      { href: '/leasing/units', label: 'Units', ico: '▦' },
      { href: '/leasing/calendar', label: 'Calendar', ico: '▤' },
      // Outside brokers see this page alone (owner, Dec 29 2026); Nova's people see what is shared with them.
      { href: '/leasing/brokers', label: 'Broker units', ico: '⇄' },
    ] },
    { group: 'Results', items: [
      { href: '/leasing/reports', label: 'Reports', ico: '◫' },
    ] },
    { group: 'Reference', items: [
      { href: '/leasing/setup', label: 'Setup', ico: '⚙' },
    ] },
  ],

  inventory: [
    { group: 'Work', items: [
      { href: '/inventory',            label: 'Today',      ico: '◎', exact: true },
      { href: '/inventory/purchases',  label: 'Purchases',  ico: '⇩' },
      { href: '/inventory/stock',      label: 'Stock',      ico: '▦' },
      { href: '/inventory/appliances', label: 'Appliances', ico: '▣' },
      { href: '/inventory/activity',   label: 'Activity',   ico: '☰' },
    ] },
    { group: 'Billing', items: [
      { href: '/inventory/billing', label: 'Weekly runs', ico: '$' },
    ] },
    { group: 'Phone', items: [
      { href: '/inventory/field', label: 'Field pages', ico: '☎' },
    ] },
    { group: 'Reference', items: [
      { href: '/inventory/setup', label: 'Setup', ico: '⚙' },
    ] },
  ],
};

/** Page titles for the top bar, per module. Longest match wins. */
export const TITLES: Record<string, string> = {
  '/insurance': 'Insurance today',
  '/policies': 'Policies',
  '/worklist': 'Insurance today',
  '/analytics': 'Insurance reports',
  '/changelog': 'Change log',
  '/renewals': 'Renewals',
  '/claims': 'Claims',
  '/recs': 'Recommendations',
  '/history': 'Insurance reports',
  '/manage': 'Insurance setup',
  '/users': 'People',
  '/home': 'Home',
  '/design': 'Design system',
  '/users/permissions': 'Permissions',
  '/users/roles': 'Roles',
  '/users/properties': 'Properties',
  '/account': 'My account',
  '/payroll': 'Payroll overview',
  '/payroll/runs': 'Pay runs',
  '/payroll/commission': 'Commission',
  '/payroll/exports': 'Rent Manager exports',
  '/payroll/setup': 'Setup',
  '/payroll/insights': 'Insights',
  '/payroll/people': 'People',
  '/collections': 'Collections today',
  '/collections/performance': 'Collections performance',
  '/collections/review': 'NTQ · monthly review',
  '/collections/review/preview': 'NTQ · the next review, previewed',
  '/collections/cases': 'NTQ cases',
  '/collections/letters': 'Letters',
  '/collections/court': 'Legal cases',
  '/collections/payments': 'Online payments',
  '/collections/setup': 'Collections setup',
  '/compliance': 'Compliance today',
  '/compliance/move-outs': 'Move-out inspections',
  '/compliance/violations': 'Violations and Section 8',
  '/compliance/violations/letters': 'Letters to check',
  '/compliance/make-ready': 'Make-ready board',
  '/compliance/technicians': 'Technician work orders',
  '/compliance/setup': 'Compliance setup',
  '/leasing': 'Leasing today',
  '/leasing/leads': 'Leads',
  '/leasing/units': 'Units',
  '/leasing/calendar': 'Showings calendar',
  '/leasing/brokers': 'Units for brokers',
  '/leasing/reports': 'Leasing reports',
  '/leasing/setup': 'Leasing setup',
  '/inventory': 'Inventory today',
  '/inventory/purchases': 'Purchases',
  '/inventory/stock': 'Stock',
  '/inventory/appliances': 'Appliances',
  '/inventory/activity': 'Activity',
  '/inventory/billing': 'Weekly runs',
  '/inventory/setup': 'Inventory setup',
  '/inventory/field': 'Inventory',
};
