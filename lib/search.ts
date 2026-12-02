/**
 * "Find anything": the parts that need no database, kept apart so they can be tested
 * (scripts/test-search.mts) and used on both sides.
 *
 * Pages are found in the browser from the navigation this person can open. Records are
 * found on the server (lib/search-actions.ts) with the person's own session, so row level
 * security and their property limit decide what comes back, never this file.
 */
import { NAV, TITLES, ADMIN_SECTION, type PortalModule } from '@/lib/modules';
import { pageOpen, type Perms } from '@/lib/access';

export type Hit = {
  /** Which group it is listed under: "Pages", "Policies", "NTQ and legal cases"... */
  group: string;
  title: string;
  /** One line under the title: where it is, its state. */
  sub?: string;
  href: string;
};

/** The shortest text worth searching records for; one letter matches half the portal. */
export const MIN_QUERY = 2;
/** Records per group: enough to pick from, few enough to read. */
export const PER_GROUP = 5;
/** Longer than anyone types into a search box; anything beyond is cut, not refused. */
export const MAX_QUERY = 80;

/** Trimmed, single-spaced, and cut to length. Empty when there is nothing worth looking for. */
export function cleanQuery(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
}

/**
 * The text as an ilike pattern that matches it anywhere. %, _ and \ are wildcards to
 * Postgres, so they are escaped: someone searching "50%" means the characters, and a
 * lone "%" must not match every row.
 */
export function likePattern(q: string): string {
  // PostgREST also reads * as %, and can't escape it; one-character _ still matches a typed *.
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`).replace(/\*/g, '_')}%`;
}

/** How well a title answers the query: starts with it, then a word starts with it, then anywhere. */
export function score(title: string, q: string): number {
  const t = title.toLowerCase(), s = q.toLowerCase();
  if (!s) return 0;
  if (t === s) return 4;
  if (t.startsWith(s)) return 3;
  if (t.split(/[\s\-/#.,()]+/).some((w) => w.startsWith(s))) return 2;
  return t.includes(s) ? 1 : 0;
}

/** Best match first; equal ones keep the order they came in. */
export function rank<T extends { title: string; sub?: string }>(items: T[], q: string): T[] {
  return items
    .map((x, i) => ({ x, i, s: Math.max(score(x.title, q), score(x.sub ?? '', q) - 1) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((r) => r.x);
}

/**
 * Every page this person can open, as hits: each module's own pages and, when they can
 * open it, Administration. The same rule as the side list (lib/access pageOpen).
 */
export function pageHits(perms: Perms, mods: PortalModule[]): Hit[] {
  const out: Hit[] = [];
  const seen = new Set<string>();
  for (const m of [...mods, ADMIN_SECTION]) {
    for (const g of NAV[m.key] ?? []) {
      for (const it of g.items) {
        if (it.soon || seen.has(it.href) || !pageOpen(perms, it.href)) continue;
        // The Admin group inside a module points at Administration's own pages.
        if (m.key !== 'admin' && it.href.startsWith('/users')) continue;
        seen.add(it.href);
        out.push({ group: 'Pages', title: it.label, sub: m.label, href: it.href });
      }
      // Pages that live under an entry (the monthly review under NTQ) are found by their own title.
      for (const it of g.items) {
        for (const h of it.also ?? []) {
          if (it.soon || seen.has(h) || !pageOpen(perms, h)) continue;
          seen.add(h);
          out.push({ group: 'Pages', title: TITLES[h] ?? it.label, sub: m.label, href: h });
        }
      }
    }
  }
  return out;
}

/** The pages whose name (or module) matches, best first. Empty text lists none. */
export function findPages(all: Hit[], raw: string, limit = 6): Hit[] {
  const q = cleanQuery(raw);
  if (!q) return [];
  return rank(all.filter((h) => score(h.title, q) > 0 || score(h.sub ?? '', q) > 0), q).slice(0, limit);
}
