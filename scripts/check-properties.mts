/**
 * Keeps every module on the one property foundation (owner, Dec 15 2026; docs/property-foundation-plan.md).
 * Each module used to read properties, groups and Rent Manager locations its own way, so filters,
 * groups and labels differed from page to page. It fails on, in app/, lib/ and components/:
 *
 *   properties-read     a read of the property list (.from('properties').select, or an embedded
 *                       properties(...) through another table's property_id is fine) outside
 *                       lib/property-foundation-load.ts: read it with loadPropertyFoundation
 *   groups-read         a read of group membership (property_group_members ... select, or embedded
 *                       property_group_members(...)) outside the foundation: a part takes its parent's
 *                       groups at every level there, and nowhere else did it the same way
 *   part-walk           a loop up or down the part tree by hand (parent_property_id followed in a loop):
 *                       use nodeOf(...).path, topOf, withParts or isUnder
 *   hardcoded-places    a constant list of Rent Manager locations, portfolios or excluded property names
 *                       (LOCATIONS, DASH_LOCATIONS, PORTFOLIO_LOC, PORTFOLIOS, EXCLUDE_PROPS, NOVA_PORTFOLIO),
 *                       or a { 3: 'Name', 12: 'Name' } location map: locations come from rm_properties,
 *                       portfolios from property_groups, "not a building" from rm_properties.is_property
 *   own-filter          a property, portfolio, location or group drop-down built by hand
 *                       (<option value="">Every property</option> and the like): use <PropertyFilter>
 *   own-exclusion       a module's own list of properties, units or locations it leaves out (Collections'
 *                       excluded_properties / performance_excluded_properties, Inventory's inventory_excluded,
 *                       Payroll's DEAD_LOCATIONS, excludedProperty(...)): leave a property or unit out of one
 *                       module with module_exclusions and ask excludedFrom (lib/property-foundation.ts), and a
 *                       property Nova no longer manages is switched off on Administration › Properties
 *                       (owner, Dec 15 2026). Added after the allowlist began: its first counts are the
 *                       base for it (RULES_ADDED below), and shrink from there.
 *   allowlist-grew      scripts/property-allowlist.json larger than at the base
 *
 * What is left over from before the foundation is in scripts/property-allowlist.json, as counts per
 * rule and file, each a step of the plan's phases 2–4. The allowlist only shrinks: the check fails if a
 * count rises or a file is added compared with the base (PROPERTY_BASE_REF when set, else where this
 * branch left origin/main).
 *
 *   npm run check:properties             check
 *   npm run check:properties -- --update rewrite the allowlist to what is left (only ever smaller)
 *   npm run check:properties -- --list   every finding, allowlisted or not
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const ALLOW = 'scripts/property-allowlist.json';
// The foundation itself, and what keeps it: the morning read from Rent Manager and the ties on
// Administration › Properties write the property list, so they read it as it is stored.
/** Rules added after the allowlist began, with the day: where the base has none yet, what this branch
    found is the start (each count then only shrinks). Every other rule is held to the base as always. */
const RULES_ADDED: Record<string, string> = { 'own-exclusion': '2026-12-15' };
const HOME = new Set(['lib/property-foundation.ts', 'lib/property-foundation-load.ts', 'lib/rm-properties.ts', 'lib/property-links.ts',
  'lib/property-link-actions.ts', 'app/users/properties/page.tsx',
  // The structure editor (Administration › Properties) writes groups, members and parts, so it reads them as stored.
  'lib/property-structure-actions.ts']);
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

/** The findings in one file's source. Exported for scripts/test-check-properties.mts. */
export function findingsIn(file: string, src: string): Finding[] {
  if (HOME.has(file)) return [];
  const out: Finding[] = [];
  const add = (rule: string, idx: number, what: string) => out.push({ rule, file, line: lineOf(src, idx), what: what.trim().slice(0, 100) });
  for (const m of src.matchAll(/\.from\(\s*['"]properties['"]\s*\)\s*\.select\(/g)) add('properties-read', m.index!, m[0]);
  for (const m of src.matchAll(/\.from\(\s*['"]property_group_members['"]\s*\)\s*\.select\(|property_group_members\s*\(/g)) add('groups-read', m.index!, m[0]);
  // A loop that follows parent_property_id (or a map of it) up or down the tree.
  for (const m of src.matchAll(/for\s*\([^)]*(parent\.get|parent_property_id|parentOf)[^)]*\)/g)) add('part-walk', m.index!, m[0]);
  for (const m of src.matchAll(/\b(?:const|let)\s+(LOCATIONS|DASH_LOCATIONS|PORTFOLIO_LOC|PORTFOLIOS|EXCLUDE_PROPS|NOVA_PORTFOLIO)\b\s*[:=]/g)) add('hardcoded-places', m.index!, m[0]);
  // Rent Manager location ids start at 1; a map from 0 is something else (a punch's kind).
  for (const m of src.matchAll(/\{\s*[1-9]\d{0,2}\s*:\s*['"][A-Z][^'"]*['"]\s*,\s*\d{1,3}\s*:\s*['"][A-Z]/g)) add('hardcoded-places', m.index!, m[0]);
  // A hand-built place picker: its "every / all / any" first choice names properties, portfolios,
  // locations or groups (the shared <PropertyFilter> draws all four, the same on every page).
  // A module's own exclusion list. The foundation's own table (module_exclusions) is not one of these.
  if (!file.startsWith('lib/permissions/')) for (const m of src.matchAll(/\b(?:performance_)?excluded_properties\b|\.from\(\s*['"]inventory_excluded['"]\s*\)|\bDEAD_LOCATIONS\b|\bexcludedProperty\s*\(/g)) add('own-exclusion', m.index!, m[0]);
  for (const m of src.matchAll(/<option value=(?:""|\{''\}|\{""\})>\s*(?:\{?['"`])?(?:Every|All|Any)\b[^<]{0,40}\b(propert|portfolio|location|group|building)/gi)) add('own-filter', m.index!, m[0]);
  return out;
}

const count = (fs: Finding[]) => {
  const c: Record<string, Record<string, number>> = {};
  for (const f of fs) (c[f.rule] ??= {})[f.file] = ((c[f.rule] ??= {})[f.file] ?? 0) + 1;
  for (const r of Object.keys(c)) c[r] = Object.fromEntries(Object.entries(c[r]).sort(([a], [b]) => a.localeCompare(b)));
  return c;
};

function baseAllow(): Allow | null {
  const ref = process.env.PROPERTY_BASE_REF || (() => {
    try { return execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim(); } catch { return ''; }
  })();
  if (!ref) return null;
  try { return JSON.parse(execFileSync('git', ['show', `${ref}:${ALLOW}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return null; }   // The allowlist is new on this branch: nothing to compare with yet.
}

function main() {
  const files = ['app', 'lib', 'components'].flatMap((d) => (existsSync(d) ? walk(d) : []));
  const all = files.flatMap((f) => findingsIn(f, readFileSync(f, 'utf8')));
  if (has('--list')) { for (const f of all) console.log(`${f.rule.padEnd(17)} ${f.file}:${f.line}  ${f.what}`); return; }
  const found = count(all);
  const allow: Allow = existsSync(ALLOW) ? JSON.parse(readFileSync(ALLOW, 'utf8')) : { rules: {} };
  if (has('--update')) {
    // Only ever smaller: a count is kept at the lower of what is found and what was allowed.
    const next: Allow = { rules: {} };
    for (const [r, byFile] of Object.entries(found)) for (const [f, n] of Object.entries(byFile)) {
      const was = allow.rules[r]?.[f];
      // A rule added after the allowlist began starts from what is found, the first time only.
      const fresh = r in RULES_ADDED && !allow.rules[r];
      const keep = !fresh && existsSync(ALLOW) && Object.keys(allow.rules).length ? Math.min(n, was ?? 0) : n;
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
    if (r in RULES_ADDED && !base.rules[r]) continue;   // a rule new on this branch: its first counts are its base
    if (n > (base.rules[r]?.[f] ?? 0)) bad.push(`allowlist-grew: ${ALLOW} allows ${r} ${f} ${n}, the base ${base.rules[r]?.[f] ?? 0}`);
  }
  const left = Object.values(allow.rules).reduce((a, x) => a + Object.values(x).reduce((b, n) => b + n, 0), 0);
  if (bad.length) {
    console.log('Properties are read, grouped and walked through the one property foundation (docs/property-foundation-plan.md, section 4):');
    console.log('loadPropertyFoundation, PropertyFilter, matchesPick, nodeOf/topOf/withParts, propertyForRm.\n');
    console.log(bad.join('\n'));
    process.exit(1);
  }
  console.log(`check:properties ok (${left} older findings left on the allowlist, each a step of the plan)`);
}

if (process.argv[1] && /check-properties\.mts$/.test(process.argv[1])) main();
