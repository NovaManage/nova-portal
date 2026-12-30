/**
 * Which pages and modules a person can open, worked out from their permissions
 * (my_permissions(), key → none/view/edit/allow). Shared by the middleware, the module
 * layouts and the rail, so the three can't disagree.
 *
 * Opening a page is a courtesy check: row level security is what protects the data,
 * and every action checks again on the server. This spares someone a page of empty
 * panels, and keeps the time-card reviewer on her own page.
 */
import type { ModuleKey } from '@/lib/permissions/catalog';
import { PAGES as CATALOG_PAGES } from '@/lib/permissions/pages';
import { capFor, rank } from '@/lib/permissions/resolve';

export type Perms = Record<string, string>;

const can = (p: Perms, key: string, need: 'view' | 'edit' | 'allow' = 'view') =>
  rank(p[key] ?? 'none') >= rank(need);

/** The time-card reviewer switch, as my_permissions reports it. */
export const REVIEWER = 'time_card_reviewer';
export const isReviewer = (p: Perms) => can(p, REVIEWER, 'allow');
/** Limited to some properties, as my_permissions reports it (scripts/sql/2026-11-25-permissions-limited-key.sql). */
export const isLimitedPerms = (p: Perms) => can(p, 'property_limited', 'allow');

/**
 * The pages that show a person limited to certain properties only their part of what covers every
 * property (a run's bills to their properties, their share of a policy). Any other page whose page or
 * part is capped 'part' stays closed to them, as refusal() refuses its readers (lib/permissions/server).
 */
const PART_PATHS = ['/', '/insurance', '/policies', '/policies/*', '/renewals', '/analytics', '/history',
  '/payroll', '/payroll/runs', '/payroll/runs/*', '/collections/performance'];

/** A module opens to someone who can see any page in it. */
export function moduleOpen(p: Perms, m: ModuleKey | string): boolean {
  return CATALOG_PAGES.some((pg) => pg.module === m && can(p, pg.key));
}

/** The modules this person can open (not Administration, which is not a module). */
export function openModules(p: Perms): string[] {
  return [...new Set(CATALOG_PAGES.filter((pg) => pg.module !== 'admin' && can(p, pg.key)).map((pg) => pg.module))];
}

/**
 * The module tabs a person sees: the modules they can open, and Payroll for the time-card reviewer
 * (owner, Dec 16 2026: the reviewer reaches the review from the portal, not only from the emailed
 * link). The reviewer's Payroll holds the review alone: no Payroll page opens for the switch, so
 * this is the tab only, never moduleOpen; counts and Home still follow openModules.
 */
export function tabModules(p: Perms): string[] {
  const open = openModules(p);
  return isReviewer(p) && !open.includes('payroll') ? [...open, 'payroll'] : open;
}

/**
 * Who reads the pay period dates with their own session: anyone with a Payroll page
 * (scripts/sql/2026-11-25-permissions-shared-reads.sql). The periods are dates only.
 */
export function readsPayPeriods(p: Perms): boolean {
  return CATALOG_PAGES.some((pg) => pg.module === 'payroll' && can(p, pg.key));
}

/**
 * The office side of the time-card review: who may open the review pages for any run, accept or
 * deny the reviewer's answers and see the review as she does.
 */
export const reviewsAsOffice = (p: Perms) => can(p, 'payroll.runs.hours') && can(p, 'payroll.accept_answers', 'allow');

/**
 * Someone with the reviewer switch on and no page at all: held to /review and their account
 * (owner, Nov 2026). With any other page, the review is one more page they open, and the rest
 * opens from their settings as for anyone.
 */
export function reviewerOnly(p: Perms): boolean {
  return isReviewer(p) && !CATALOG_PAGES.some((pg) => can(p, pg.key));
}

/**
 * An outside broker: Units for brokers is the only page they can open (owner, Dec 30 2026: "they don't need the Home
 * page"). Held to that page and their account, as the reviewer is to hers.
 */
export function brokerOnly(p: Perms): boolean {
  return can(p, 'leasing.brokers') && !CATALOG_PAGES.some((pg) => pg.key !== 'leasing.brokers' && can(p, pg.key));
}
export const BROKER_HOME = '/leasing/brokers';

/**
 * What each page needs, by path prefix (the longest prefix wins). A string is a page, part or action
 * the person must be able to see; `module:x` is any page in that module; `reviewer` is the review
 * pages' own rule (the switch, or the office). Generated from each page's paths in the catalog
 * (lib/permissions/pages.ts), then the run's own sub-pages, which open with the part they show.
 */
const RULES: Array<[string, string[]]> = [
  ...CATALOG_PAGES.flatMap((pg) => pg.paths.map((path) => [path, [pg.key]] as [string, string[]])),
  ['/collections', ['module:collections']],
  ['/compliance', ['module:compliance']],
  ['/leasing', ['module:leasing']],
  ['/inventory', ['module:inventory']],
  ['/payroll', ['module:payroll']],
  /* Payroll setup is one page holding Setup's sections and Employees' (owner, Nov 23 2026): either
     opens it, and each section is shown only to someone who may see it. */
  ['/payroll/setup$', ['any:payroll.setup|payroll.people']],
  /* Insurance setup holds every insurance setting (owner, Nov 26 2026): the lists, and Our standards,
     the reminders and the recommendations default moved there from their pages. Any of them opens it,
     and each section is shown only to someone who may see it. */
  ['/manage$', ['any:insurance.lists|insurance.renewals.standards|insurance.renewals.reminders|insurance.recommendations.settings']],
  ['/payroll/runs/*/tubs', ['payroll.runs.tubs']],
  ['/payroll/runs/*/paint', ['payroll.runs.tubs']],
  ['/payroll/runs/*/exceptions', ['payroll.runs.hours']],
  ['/payroll/runs/*/compare', ['payroll.runs.hours']],
  ['/payroll/runs/*/position-audit', ['payroll.runs.hours', 'payroll.accept_answers']],
  ['/payroll/runs/*/as-reviewer', ['payroll.runs.hours', 'payroll.accept_answers']],
  ['/payroll/runs/*/rent-manager', ['payroll.runs.billing']],
  ['/payroll/runs/*/packet', ['payroll.runs.approvals']],
  ['/review', ['reviewer']],
];

function matches(prefix: string, path: string): boolean {
  if (prefix === '/') return path === '/';
  // A rule ending in $ is for that page alone, not the pages under it.
  if (prefix.endsWith('$')) return path === prefix.slice(0, -1);
  const a = prefix.split('/'), b = path.split('/');
  if (b.length < a.length) return false;
  return a.every((seg, i) => seg === '*' || seg === b[i]);
}

/** What a path needs, or null for a page outside the modules (account, login, links). */
export function pageNeeds(path: string): string[] | null {
  let best: [string, string[]] | null = null;
  for (const e of RULES) {
    const exact = (x: string) => x.endsWith('$');
    if (matches(e[0], path) && (!best || e[0].split('/').length > best[0].split('/').length
      || (e[0].split('/').length === best[0].split('/').length && (exact(e[0]) || (!e[0].includes('*') && !exact(best[0])))))) best = e;
  }
  return best ? best[1] : null;
}

export function pageOpen(p: Perms, path: string): boolean {
  const needs = pageNeeds(path);
  if (!needs) return true;
  const showsPart = PART_PATHS.some((x) => matches(x, path) && x.split('/').length === path.split('/').length);
  return needs.every((n) => (n === 'reviewer' ? isReviewer(p) || reviewsAsOffice(p)
    : n.startsWith('module:') ? moduleOpen(p, n.slice(7))
    : n.startsWith('any:') ? n.slice(4).split('|').some((k) => can(p, k))
    : can(p, n) && !(isLimitedPerms(p) && capFor(n) === 'part' && !showsPart)));
}

/**
 * Each module's pages in the order a person should land on them: its overview first, then each
 * area's own page, then the pages across the module. The first one a person can open is where the
 * module opens for them, so someone with one area lands on that area, never on an overview of
 * parts they can't see (Nov 2026: someone with only Technicians landed on an empty Compliance today).
 */
export const MODULE_PAGES: Record<string, string[]> = {
  insurance: ['/insurance', '/policies', '/renewals', '/claims', '/recs', '/analytics', '/history', '/manage'],
  payroll: ['/payroll', '/payroll/runs', '/payroll/insights', '/payroll/setup', '/review'],
  collections: ['/collections', '/collections/cases', '/collections/review', '/collections/performance', '/collections/letters',
    '/collections/court', '/collections/payments', '/collections/setup'],
  compliance: ['/compliance', '/compliance/move-outs', '/compliance/make-ready', '/compliance/violations', '/compliance/technicians', '/compliance/setup'],
  leasing: ['/leasing', '/leasing/leads', '/leasing/units', '/leasing/calendar', '/leasing/reports', '/leasing/setup', '/leasing/brokers'],
  inventory: ['/inventory', '/inventory/purchases', '/inventory/stock', '/inventory/appliances', '/inventory/activity',
    '/inventory/billing', '/inventory/setup', '/inventory/field'],
  admin: ['/users', '/users/permissions', '/users/roles', '/users/properties', '/changelog'],
};

/** The first page of a module this person can open, or null when they can open none of it. */
export function moduleLanding(p: Perms, m: string): string | null {
  return (MODULE_PAGES[m] ?? []).find((href) => pageOpen(p, href)) ?? null;
}

/** The module a path belongs to, by MODULE_PAGES (the longest page that starts it wins). */
export function moduleOfPath(path: string): string | null {
  const p = path.startsWith('/review') ? '/payroll' : path;
  let best: [string, number] | null = null;
  for (const [m, pages] of Object.entries(MODULE_PAGES)) {
    for (const href of pages) {
      if ((p === href || p.startsWith(href + '/')) && (!best || href.length > best[1])) best = [m, href.length];
    }
  }
  return best?.[0] ?? null;
}

/**
 * Where to send someone who opened a page they can't: within the same module when they can see
 * some of it (the module's tab, an old link), otherwise the first page they can.
 */
export function landingFor(p: Perms, from?: string): string {
  if (reviewerOnly(p)) return '/review';
  const within = from ? moduleOfPath(from) : null;
  const here = within ? moduleLanding(p, within) : null;
  if (here) return here;
  // Someone with more than one module starts on Home, which is across all of them.
  const mods = openModules(p);
  if (mods.length > 1) return '/home';
  for (const m of [...mods, 'admin']) {
    const to = moduleLanding(p, m);
    if (to) return to;
  }
  return '/account';
}
