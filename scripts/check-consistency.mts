/**
 * Keeps every module on the portal's shared foundations (owner, Dec 15 2026; docs/portal-consistency-plan.md).
 * Each phase of the portal wrote its own way of doing the same job, so a date, an amount, a saved form or a
 * link in an email worked one way in one module and another way next door. It fails on, in app/, lib/ and
 * components/:
 *
 *   row-cap          .limit(N) above 1,000: Supabase answers at most 1,000 rows whatever is asked, so the
 *                    rest falls off silently. Read the whole list with readAll (lib/supabase/read-all.ts)
 *   utc-today        today's date taken from the server's UTC clock (new Date().toISOString().slice(0, 10)):
 *                    after 7 or 8 in the evening that is tomorrow in New York. Use todayNY (lib/dates.ts)
 *   own-portal-url   the portal's address built by hand (process.env.PORTAL_URL, VERCEL_PROJECT_PRODUCTION_URL)
 *                    or taken from the request (url.origin): use portalUrl (lib/portal-url.ts)
 *   own-money        an amount formatted by hand (style: 'currency', `$${...}`, '$' + ...): use fmtMoney / fmtCents (components/ui/format.ts)
 *   own-result       a server action's result type written again (type Result = { ok: ...): use Result from lib/actions.ts
 *   module-hook      a module's own copy of the action hook (components/collections/useAct, components/leasing/useAct):
 *                    use useRun (lib/useRun.ts), which every module shares
 *   own-cron-check   the scheduler's secret compared by hand (process.env.CRON_SECRET): use cronRefusal (lib/cron-auth.ts)
 *   allowlist-grew   scripts/consistency-allowlist.json larger than at the base
 *
 * What is left over is in scripts/consistency-allowlist.json, as counts per rule and file. The allowlist
 * only shrinks: the check fails if a count rises or a file is added compared with the base
 * (CONSISTENCY_BASE_REF when set, else where this branch left origin/main).
 *
 *   npm run check:consistency             check
 *   npm run check:consistency -- --update rewrite the allowlist to what is left (only ever smaller)
 *   npm run check:consistency -- --list   every finding, allowlisted or not
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const ALLOW = 'scripts/consistency-allowlist.json';
// The foundations themselves.
const HOME: Record<string, Set<string>> = {
  // Signing in returns to the address the person signed in at, so a preview build signs in to itself.
  'own-portal-url': new Set(['lib/portal-url.ts', 'app/auth/callback/route.ts']),
  'own-money': new Set(['components/ui/format.ts']),
  'own-result': new Set(['lib/actions.ts']),
  'own-cron-check': new Set(['lib/cron-auth.ts']),
  'module-hook': new Set(['components/collections/useAct.ts', 'components/leasing/useAct.ts']),
};
type Finding = { rule: string; file: string; line: number; what: string };
type Allow = { rules: Record<string, Record<string, number>> };

const has = (k: string) => process.argv.includes(k);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(relative(ROOT, p));
  }
  return out;
}

const lineOf = (src: string, idx: number) => src.slice(0, idx).split('\n').length;

/** The findings in one file's source. Exported for scripts/test-check-consistency.mts. */
export function findingsIn(file: string, src: string): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string, idx: number, what: string) => {
    if (HOME[rule]?.has(file)) return;
    out.push({ rule, file, line: lineOf(src, idx), what: what.replace(/\s+/g, ' ').trim().slice(0, 100) });
  };
  for (const m of src.matchAll(/\.limit\(\s*(\d[\d_]*)\s*\)/g)) if (Number(m[1].replace(/_/g, '')) > 1000) add('row-cap', m.index!, m[0]);
  for (const m of src.matchAll(/new Date\((?:Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.slice\(\s*0\s*,\s*10\s*\)/g)) add('utc-today', m.index!, m[0]);
  for (const m of src.matchAll(/process\.env\.(PORTAL_URL|VERCEL_PROJECT_PRODUCTION_URL)\b|\b(?:url|req\.nextUrl|request\.nextUrl|new URL\([^)]*\))\.origin\b(?!\s*[!=]==)/g)) add('own-portal-url', m.index!, m[0]);
  for (const m of src.matchAll(/style\s*:\s*['"]currency['"]|`-?\$\$\{|['"]-?\$['"]\s*\+/g)) add('own-money', m.index!, m[0]);
  for (const m of src.matchAll(/\btype\s+\w*Result\w*\s*=\s*\{\s*ok\s*:/g)) add('own-result', m.index!, m[0]);
  for (const m of src.matchAll(/from\s+['"]@\/components\/(collections|leasing)\/useAct['"]/g)) add('module-hook', m.index!, m[0]);
  for (const m of src.matchAll(/process\.env\.CRON_SECRET\b/g)) add('own-cron-check', m.index!, m[0]);
  return out;
}

const count = (fs: Finding[]) => {
  const c: Record<string, Record<string, number>> = {};
  for (const f of fs) (c[f.rule] ??= {})[f.file] = ((c[f.rule] ??= {})[f.file] ?? 0) + 1;
  for (const r of Object.keys(c)) c[r] = Object.fromEntries(Object.entries(c[r]).sort(([a], [b]) => a.localeCompare(b)));
  return c;
};

function baseAllow(): Allow | null {
  const ref = process.env.CONSISTENCY_BASE_REF || (() => {
    try { return execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim(); } catch { return ''; }
  })();
  if (!ref) return null;
  try { return JSON.parse(execFileSync('git', ['show', `${ref}:${ALLOW}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return null; }   // The allowlist is new on this branch: nothing to compare with yet.
}

function main() {
  const files = ['app', 'lib', 'components'].flatMap((d) => (existsSync(d) ? walk(d) : []));
  const all = files.flatMap((f) => findingsIn(f, readFileSync(f, 'utf8')));
  if (has('--list')) { for (const f of all) console.log(`${f.rule.padEnd(15)} ${f.file}:${f.line}  ${f.what}`); return; }
  const found = count(all);
  const allow: Allow = existsSync(ALLOW) ? JSON.parse(readFileSync(ALLOW, 'utf8')) : { rules: {} };
  if (has('--update')) {
    const next: Allow = { rules: {} };
    for (const [r, byFile] of Object.entries(found)) for (const [f, n] of Object.entries(byFile)) {
      const was = allow.rules[r]?.[f];
      const keep = existsSync(ALLOW) && Object.keys(allow.rules).length ? Math.min(n, was ?? 0) : n;
      if (keep > 0) (next.rules[r] ??= {})[f] = keep;
    }
    writeFileSync(ALLOW, JSON.stringify(next, null, 2) + '\n');
    console.log(`Wrote ${ALLOW}.`);
    return;
  }
  const bad: string[] = [];
  for (const [r, byFile] of Object.entries(found)) for (const [f, n] of Object.entries(byFile)) {
    const ok = allow.rules[r]?.[f] ?? 0;
    if (n > ok) {
      bad.push(`${r}: ${f} has ${n} (allowed ${ok})`);
      for (const x of all.filter((x) => x.rule === r && x.file === f)) bad.push(`    ${x.file}:${x.line}  ${x.what}`);
    }
  }
  const base = baseAllow();
  if (base) for (const [r, byFile] of Object.entries(allow.rules)) for (const [f, n] of Object.entries(byFile)) {
    if (n > (base.rules[r]?.[f] ?? 0)) bad.push(`allowlist-grew: ${ALLOW} allows ${r} ${f} ${n}, the base ${base.rules[r]?.[f] ?? 0}`);
  }
  const left = Object.values(allow.rules).reduce((a, x) => a + Object.values(x).reduce((b, n) => b + n, 0), 0);
  if (bad.length) {
    console.log('Every module uses the shared foundations (docs/portal-consistency-plan.md):');
    console.log('readAll, todayNY, portalUrl, fmtMoney, Result from lib/actions.ts, useRun, cronRefusal.\n');
    console.log(bad.join('\n'));
    process.exit(1);
  }
  console.log(`check:consistency ok (${left} older findings left on the allowlist)`);
}

if (process.argv[1] && /check-consistency\.mts$/.test(process.argv[1])) main();
