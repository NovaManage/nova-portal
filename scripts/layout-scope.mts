/**
 * Which pages a pull request's layout check has to load (owner, Nov 19 2026: the full signed-in sweep
 * ran past CI's hour). Given the files a PR changes, it answers either
 *   - "full": a shared design file changed (the styles, components/ui, the shell, permissions, modules,
 *     the check itself), so every page is checked, split across parallel jobs; or
 *   - "pages": the signed-in pages that can show the change (each changed file followed through the
 *     imports up to the pages and layouts that use it), plus a fixed smoke set.
 * Every page it picks comes with the reason, and the run prints them, so a page left out is never silent.
 *
 *   node --experimental-strip-types scripts/layout-scope.mts [--base origin/main] [--files a,b] [--out scope.json]
 *
 * Without --files it reads `git diff --name-only <base>...HEAD`. The output names entries of
 * SIGNED_IN_PAGES (check-layout.mts) exactly as they are written there, so check:layout can take them
 * back with --select-file.
 */
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { execFileSync } from 'node:child_process';
import { SIGNED_IN_PAGES, TEMPLATE_PAGES, RUN_SUBPAGES } from './check-layout.mts';

/** Files every page is drawn with: a change to any of them is checked on every page (DESIGN.md, CLAUDE.md). */
export const SHARED: RegExp[] = [
  /^app\/styles\//, /^app\/globals\.css$/, /^app\/layout\.tsx$/, /^app\/loading\.tsx$/, /^app\/error\.tsx$/,
  /^components\/ui\//, /^components\/(Shell|TopBar|Rail|Session|IdleGuard|Toast|FindAnything)\.tsx$/,
  /^lib\/permissions\//, /^lib\/modules\.ts$/, /^middleware\.ts$/, /^next\.config\.(js|mjs|ts)$/,
  /^package(-lock)?\.json$/, /^scripts\/check-layout\.mts$/, /^scripts\/layout-scope\.mts$/, /^\.github\/workflows\//,
];

/** Checked on every pull request whatever it touches: a dashboard, a list, a record and Permissions. */
export const SMOKE = ['/home', '/policies', '{first:/policies:^/policies/[^/]+$}', '/users/permissions'];

const EXT = ['.tsx', '.ts', '.mts', '.js', '.mjs', '/index.tsx', '/index.ts'];
const ROOTS = ['app', 'components', 'lib'];

function walk(dir: string, out: string[] = []) {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mts|mjs|js)$/.test(f)) out.push(p.replace(/\\/g, '/'));
  }
  return out;
}

function resolveImport(from: string, spec: string, files: Set<string>): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = normalize(join(dirname(from), spec)).replace(/\\/g, '/');
  else return null;
  if (files.has(base)) return base;
  for (const e of EXT) if (files.has(base + e)) return base + e;
  return null;
}

/** Who imports whom, reversed: for each file, the files that import it. */
function importedBy(files: string[]) {
  const set = new Set(files);
  const rev = new Map<string, Set<string>>();
  const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) {
      const to = resolveImport(f, m[1] ?? m[2] ?? m[3], set);
      if (to) { if (!rev.has(to)) rev.set(to, new Set()); rev.get(to)!.add(f); }
    }
  }
  return rev;
}

/** A route as the file system writes it, every dynamic segment written [*]: app/policies/[id]/page.tsx -> /policies/[*]. */
const routeOfDir = (dir: string) => '/' + dir.replace(/^app\/?/, '').split('/').filter((s) => s && !/^\(.*\)$/.test(s))
  .map((s) => (/^\[.*\]$/.test(s) ? '[*]' : s)).join('/');

/** The route each checked page stands for. */
export function routeOfPage(path: string): string {
  const m = path.match(/^\{first:([^:]+):/);
  if (m) return `${m[1]}/[*]`;
  if (path.startsWith('/design/templates/')) return '/design/templates/[*]';
  if (path === '/not-a-page') return '/__not-found';
  // A tab or view of a page (/inventory/setup?tab=rm) is drawn by that page's own files.
  return path.replace(/\?.*$/, '');
}

export type Scope = { mode: 'full' | 'pages'; reasons: Record<string, string[]>; pages: string[]; changed: string[] };

export function scopeFor(changed: string[], all: string[] = ROOTS.flatMap((r) => walk(r))): Scope {
  const reasons: Record<string, string[]> = {};
  const add = (page: string, why: string) => { (reasons[page] ??= []).includes(why) || reasons[page].push(why); };
  const shared = changed.filter((f) => SHARED.some((r) => r.test(f)));
  const everyPage = ['/design', ...TEMPLATE_PAGES, ...SIGNED_IN_PAGES.map((p) => p.path)];
  if (shared.length) {
    for (const p of everyPage) add(p, `shared design file: ${shared.slice(0, 3).join(', ')}${shared.length > 3 ? ` and ${shared.length - 3} more` : ''}`);
    return { mode: 'full', reasons, pages: everyPage, changed };
  }
  const rev = importedBy(all);
  // Every route file (a page, a layout, a not-found) that can show a changed file, and the file it came through.
  const hit = new Map<string, string>();
  for (const f of changed) {
    const seen = new Set<string>([f]); const queue = [f];
    while (queue.length) {
      const cur = queue.shift()!;
      if (/^app\/.*(page|layout|not-found|template)\.tsx$/.test(cur) && !hit.has(cur)) hit.set(cur, f);
      for (const by of rev.get(cur) ?? []) if (!seen.has(by)) { seen.add(by); queue.push(by); }
    }
  }
  const pageRoute = new Map<string, string>(everyPage.map((p) => [p, routeOfPage(p)]));
  for (const [file, via] of hit) {
    const dir = dirname(file);
    const r = /not-found\.tsx$/.test(file) && dir === 'app' ? '/__not-found' : routeOfDir(dir);
    const why = via === file ? `${file} changed` : `${via} changed (used by ${file})`;
    // A page shows its own route; a layout (or a not-found) shows every route under it.
    const under = /page\.tsx$/.test(file) ? (x: string) => x === r : (x: string) => x === r || x.startsWith(r === '/' ? '/' : r + '/');
    for (const [p, pr] of pageRoute) if (under(pr)) add(p, why);
    // A pay run's sub-pages are opened from the run itself (check-layout.mts), so a sub-page means the run.
    const sub = r.match(/^\/payroll\/runs\/\[\*\]\/([^/]+)$/);
    if (sub && RUN_SUBPAGES.includes(sub[1])) add('{first:/payroll/runs:^/payroll/runs/[^/]+$}', `${why} (a pay run's ${sub[1]} page)`);
  }
  for (const p of SMOKE) add(p, 'smoke set (every pull request)');
  const pages = everyPage.filter((p) => reasons[p]);
  // When most pages are touched anyway, check them all, split the same way.
  if (pages.length > everyPage.length * 0.6) {
    for (const p of everyPage) add(p, 'most pages touched: the full sweep');
    return { mode: 'full', reasons, pages: everyPage, changed };
  }
  return { mode: 'pages', reasons, pages, changed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const base = arg('--base') ?? 'origin/main';
  const changed = arg('--files')?.split(',').filter(Boolean)
    ?? execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const s = scopeFor(changed);
  console.log(`Layout check scope: ${s.mode === 'full' ? 'FULL SWEEP' : `${s.pages.length} page(s)`}, from ${changed.length} changed file(s).`);
  for (const p of s.pages) console.log(`  check ${p}\n        because ${s.reasons[p].join('; ')}`);
  const left = ['/design', ...TEMPLATE_PAGES, ...SIGNED_IN_PAGES.map((p) => p.path)].filter((p) => !s.pages.includes(p));
  if (left.length) console.log(`Not checked on this PR (nothing it changes reaches them; a manual full run checks them): ${left.join(', ')}`);
  const out = arg('--out');
  if (out) writeFileSync(out, JSON.stringify(s, null, 2));
}
