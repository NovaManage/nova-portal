/**
 * Two gates a page must pass before it merges (owner, Nov 19 2026, after the make-ready board reached
 * main looking unfinished: it had no test data, so nobody saw it at live volume, and no visual review):
 *
 *   seed     every page in the permissions catalog (lib/permissions/pages.ts) has realistic test data:
 *            a seed script in scripts/test-data/ fills at least one table the page's parts own (or,
 *            for a page that owns none, one it reads). Pages not covered today are listed in
 *            scripts/seed-coverage-allowlist.json, which only shrinks; a new page has no way in.
 *   visual   every page route a pull request changes has an entry added to docs/design-audit/VISUAL.md
 *            in the same PR: a line naming the route in backticks (`/compliance/make-ready`) and its
 *            score (good, fair or poor), after looking at it at 1440, 2752 and a phone at 160% text.
 *
 *   npm run check:gates                 both (the visual gate needs a base: GATES_BASE_REF or origin/main)
 *   npm run check:gates -- --write      shrink the seed allowlist to what is still uncovered
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PAGES, type Page } from '../lib/permissions/pages.ts';

const SEED_DIR = 'scripts/test-data';
const ALLOW = 'scripts/seed-coverage-allowlist.json';
export const VISUAL = 'docs/design-audit/VISUAL.md';

/* -------------------------------------------------------------------- seed */

/** The tables the seed scripts write, read from their source: insertAll(db, 'x', …) and .from('x').insert/upsert/update. */
export function seededTables(dir = SEED_DIR): Set<string> {
  const out = new Set<string>();
  for (const f of readdirSync(dir).filter((x) => /^seed-.*\.mts$/.test(x))) {
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/insertAll\(\s*db,\s*'([a-z_]+)'/g)) out.add(m[1]);
    for (const m of src.matchAll(/from\('([a-z_]+)'\)\s*\.\s*(?:insert|upsert|update)\b/g)) out.add(m[1]);
  }
  return out;
}

/** The pages with no test data: none of the tables they own (or, owning none, read) is seeded. */
export function uncoveredPages(pages: Pick<Page, 'key' | 'parts'>[], seeded: Set<string>): string[] {
  return pages.filter((p) => {
    const owned = p.parts.flatMap((x) => x.tables ?? []);
    const shown = owned.length ? owned : p.parts.flatMap((x) => x.reads ?? []);
    return shown.length > 0 && !shown.some((t) => seeded.has(t));
  }).map((p) => p.key);
}

/* ------------------------------------------------------------------ visual */

/** A route as written in VISUAL.md: app/policies/[id]/x.tsx -> /policies/[id]. */
const routeOf = (dir: string) => '/' + dir.replace(/^app\/?/, '').split('/').filter((s) => s && !/^\(.*\)$/.test(s)).join('/');
/** Files under app/ that are the shell or the system, not one page: covered by the full layout sweep instead. */
const NOT_A_PAGE = /^app\/(api|styles|design)\/|^app\/(layout|loading|error|not-found|globals|page)\.|\.css$/;

/** The page routes a set of changed files belongs to: the nearest folder above each with a page.tsx. */
export function changedRoutes(files: string[], hasPage: (dir: string) => boolean = (d) => existsSync(join(d, 'page.tsx'))): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (!f.startsWith('app/') || NOT_A_PAGE.test(f) || !/\.(tsx?|mts)$/.test(f)) continue;
    for (let d = dirname(f); d !== 'app' && d !== '.'; d = dirname(d)) if (hasPage(d)) { out.add(routeOf(d)); break; }
  }
  return [...out].sort();
}

/** The changed routes with no new VISUAL.md line naming them in backticks with a score. */
export function visualGaps(routes: string[], addedLines: string[]): string[] {
  return routes.filter((r) => !addedLines.some((l) => l.includes('`' + r + '`') && /\b(good|fair|poor)\b/i.test(l)));
}

/* -------------------------------------------------------------------- git */

function baseRef(): string | null {
  const ok = (r: string) => { try { execFileSync('git', ['rev-parse', '--verify', '--quiet', `${r}^{commit}`], { stdio: 'ignore' }); return true; } catch { return false; } };
  const set = process.env.GATES_BASE_REF;
  if (set) { if (!ok(set)) { console.error(`check:gates: GATES_BASE_REF=${set} can't be read.`); process.exit(1); } return set; }
  try { return execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null; } catch { return null; }
}
const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

function main() {
  const problems: string[] = [];
  const base = baseRef();

  // Seed coverage.
  const uncovered = uncoveredPages(PAGES, seededTables());
  const allowed: string[] = existsSync(ALLOW) ? JSON.parse(readFileSync(ALLOW, 'utf8')).pages : [];
  if (process.argv.includes('--write')) {
    writeFileSync(ALLOW, JSON.stringify({ note: 'Pages with no test data yet. Only shrinks: add a seed, then remove the page here.', pages: (existsSync(ALLOW) ? allowed.filter((k) => uncovered.includes(k)) : uncovered).sort() }, null, 2) + '\n');
    console.log(`Wrote ${ALLOW}.`);
    return;
  }
  for (const k of uncovered) if (!allowed.includes(k)) problems.push(`seed: the page ${k} has no test data. Add a seed in ${SEED_DIR}/ that fills one of the tables it owns, at live volume.`);
  for (const k of allowed) if (!uncovered.includes(k)) problems.push(`seed: ${k} is seeded now; take it out of ${ALLOW} (npm run check:gates -- --write).`);
  if (base) {
    let was: string[] = [];
    try { was = JSON.parse(git(['show', `${base}:${ALLOW}`])).pages; } catch { was = allowed; }
    for (const k of allowed) if (!was.includes(k)) problems.push(`seed: ${k} was added to ${ALLOW}; it only shrinks. Seed the page instead.`);
  }
  console.log(`Seed coverage: ${PAGES.length - uncovered.length} of ${PAGES.length} pages have test data; ${uncovered.length} still to seed (${ALLOW}).`);

  // Visual review of the pages this PR changes.
  if (base) {
    const files = git(['diff', '--name-only', `${base}...HEAD`]).split('\n').filter(Boolean);
    const routes = changedRoutes(files);
    const added = git(['diff', `${base}...HEAD`, '--', VISUAL]).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
    const gaps = visualGaps(routes, added);
    console.log(`Visual review: ${routes.length ? `this PR changes ${routes.join(', ')}` : 'this PR changes no page route'}.`);
    for (const r of gaps) problems.push(`visual: ${r} changed, but ${VISUAL} has no new entry for it. Look at it at 1440, 2752 and a phone at 160% text, score it against the rubric, and add a line naming \`${r}\` with its score (good, fair or poor).`);
  } else console.log('Visual review: no base to compare with (set GATES_BASE_REF or fetch origin/main), so not checked.');

  if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join('\n')); process.exit(1); }
  console.log('check:gates passed.');
}

if (import.meta.url === `file://${process.argv[1]}`) main();
