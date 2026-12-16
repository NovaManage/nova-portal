/**
 * Keeps real people out of the repository (owner, Dec 2 2026: the code is public).
 *
 *   npm run check:private              every tracked file
 *   npm run check:private -- --staged  what is about to be committed (the git hook and the Claude hook)
 *
 * It refuses, naming the file and line:
 *   email     an address that is not invented (example.com/.org/.net, a .invalid or .test domain) or one
 *             of Nova's shared ones (office@, and the you@/name@/x@ placeholders);
 *   name      a person-like name ("First Last" or "Last, First": two capitalised words neither of which
 *             is an ordinary word in this codebase) that is not on the list of invented names
 *             (scripts/private-allowlist.json, `names`); a place or a company that looks like a name is
 *             listed there too, under `notPeople`;
 *   staff     a staff member's first name on its own, matched by fingerprint (the list holds only
 *             salted SHA-256 digests, `staff`, so it publishes nobody);
 *   policy    a policy-number-like string not on the list of invented ones (`policies`).
 *
 * Write invented people (scripts/test-data/README.md has the pool) and invented policy numbers. Put a
 * name or number on the allowlist only when it is invented, or a street, firm or product, never a real
 * person or policy. The seed generator (scripts/test-data/) invents its names by design and is not read
 * for names. Vendor documents kept as they were published (docs/appwork/) and the design skill
 * (.claude/skills/) are not read. Pure checks are exported for scripts/test-check-private.mts.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

export const ALLOWLIST_PATH = 'scripts/private-allowlist.json';
type Allow = { salt: string; names: string[]; notPeople: string[]; policies: string[]; staff: string[] };

const SKIP_ALL = /^(docs\/appwork\/|\.claude\/skills\/|node_modules\/)|^scripts\/test-check-private\.mts$|package-lock\.json$|\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|zip)$/i;
const SKIP_NAMES = /^scripts\/test-data\/|^scripts\/private-allowlist\.json$/;

export type Finding = { rule: 'email' | 'name' | 'staff' | 'policy'; file: string; line: number; text: string };

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '');

/* ---------------------------------------------------------------- emails */

const OK_DOMAIN = /(^|\.)(example\.(com|org|net)|[a-z0-9-]+\.invalid|[a-z0-9-]+\.test|anthropic\.com)$|^([a-z]|firm)\.com$/i;   // x.com, y.com, firm.com: placeholders in tests
const OK_NOVA = /^(office|you|name|x|noreply|no-reply)@novamanage(ment)?\.com$/i;
export function emailFindings(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g)) {
      const addr = m[0], domain = m[1];
      if (/\.(png|jpe?g|svg|webp|gif)$/i.test(domain)) continue;    // "logo@2x.png" and the like
      if (OK_DOMAIN.test(domain) || OK_NOVA.test(addr)) continue;
      out.push({ rule: 'email', file, line: i + 1, text: addr });
    }
  });
  return out;
}

/* ---------------------------------------------------------- policy numbers */

/** Shapes carriers use: letters then 6+ digits, maybe a suffix ("BP10000417", "NCP-8000417-00", "XL 1000417B"),
 *  or nine digits and a two-digit term ("019000417-01"). Five digits is a ZIP code, not a policy. */
const POLICY = /\b(?:[A-Z]{1,5}[- ]?\d{6,}(?:[- ]\d{2,3}|[A-Z])?|\d{9}-\d{2})\b/g;
const SEED_POLICY = /^(TEST-|[A-Z]{2,4}-7\d{6}-\d{2}$)/;   // the test project's seed and test fixtures
export function policyFindings(text: string, file: string, allow: Allow): Finding[] {
  const ok = new Set(allow.policies.map((p) => p.trim()));
  const out: Finding[] = [];
  text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(POLICY)) {
      const p = m[0].trim();
      if (ok.has(p) || SEED_POLICY.test(p) || /^\d{9}-\d{2}$/.test(p) && ok.has(p)) continue;
      // Long digit runs with no letters are ids, dates and money, not policies, unless the nine-two shape.
      if (/^\d/.test(p) && !/^\d{9}-\d{2}$/.test(p)) continue;
      // Hex digests, keys and hashes: letters then digits inside a longer run of hex.
      if (/[0-9a-f]{16,}/i.test(l.slice(Math.max(0, m.index! - 8), m.index! + p.length + 8))) continue;
      out.push({ rule: 'policy', file, line: i + 1, text: p });
    }
  });
  return out;
}

/* ------------------------------------------------------------------ names */

const CAP = "[A-Z][a-z]+(?:[-'][A-Z][a-z]+)?";
const PAIR = new RegExp(`(?<![A-Za-z])(${CAP}) (${CAP})(?![A-Za-z])`, 'g');
const REV = new RegExp(`(?<![A-Za-z])(${CAP}), (${CAP})(?![A-Za-z])`, 'g');

/** A word is ordinary when the codebase uses it in lower case: a name almost never is. */
export function commonWords(texts: string[]): Set<string> {
  const n = new Map<string, number>();
  for (const t of texts) for (const w of fold(t).match(/\b[a-z]{2,}\b/g) ?? []) n.set(w, (n.get(w) ?? 0) + 1);
  return new Set([...n].filter(([, c]) => c >= 2).map(([w]) => w));
}

export function nameFindings(text: string, file: string, allow: Allow, common: Set<string>): Finding[] {
  const ok = new Set([...allow.names, ...allow.notPeople].map((s) => fold(s).toLowerCase()));
  const out: Finding[] = [];
  const t = fold(text);
  const lines = t.split('\n');
  lines.forEach((l, i) => {
    const seen = new Set<string>();
    const consider = (whole: string, a: string, b: string) => {
      const words = [a, b].flatMap((w) => w.split(/[-']/)).map((w) => w.toLowerCase());
      if (words.some((w) => common.has(w) || w.length < 2)) return;
      const key = whole.toLowerCase();
      if (ok.has(key) || seen.has(key)) return;
      seen.add(key);
      out.push({ rule: 'name', file, line: i + 1, text: whole });
    };
    // Overlapping pairs: "Mira Lindqvist Hale" is read as both pairs.
    for (let k = 0; k < l.length;) {
      PAIR.lastIndex = k;
      const m = PAIR.exec(l);
      if (!m) break;
      consider(m[0], m[1], m[2]);
      k = m.index + m[1].length + 1;
    }
    for (const m of l.matchAll(REV)) consider(m[0], m[1], m[2]);
  });
  return out;
}

/* ------------------------------------------------------------ staff names */

export const staffDigest = (salt: string, word: string) =>
  createHash('sha256').update(`${salt}:${fold(word).toLowerCase()}`).digest('hex');

/** A staff member's first name on its own, written as a name (capitalised, not part of an identifier). */
export function staffFindings(text: string, file: string, allow: Allow): Finding[] {
  const deny = new Set(allow.staff);
  const out: Finding[] = [];
  fold(text).split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/(?<![A-Za-z0-9_])[A-Z][a-z]{1,}(?![A-Za-z0-9_])/g)) {
      if (deny.has(staffDigest(allow.salt, m[0]))) out.push({ rule: 'staff', file, line: i + 1, text: m[0] });
    }
  });
  return out;
}

/* ------------------------------------------------------------------- run */

export function check(files: { path: string; text: string }[], allow: Allow, common: Set<string>): Finding[] {
  const out: Finding[] = [];
  for (const { path, text } of files) {
    if (SKIP_ALL.test(path)) continue;
    out.push(...emailFindings(text, path), ...policyFindings(text, path, allow), ...staffFindings(text, path, allow));
    if (!SKIP_NAMES.test(path)) out.push(...nameFindings(text, path, allow, common));
  }
  return out;
}

const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** The files the check reads (exported so the CI database snapshot judges its words the same way). */
export function load(staged: boolean): { path: string; text: string }[] {
  const paths = (staged ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR']) : git(['ls-files', '--cached', '--others', '--exclude-standard'])).split('\n').filter(Boolean);
  const out: { path: string; text: string }[] = [];
  for (const path of paths) {
    if (SKIP_ALL.test(path)) continue;
    try {
      const text = staged ? git(['show', `:${path}`]) : readFileSync(path, 'utf8');
      if (text.includes('\u0000')) continue;   // binary
      out.push({ path, text });
    } catch { /* deleted or unreadable */ }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const staged = process.argv.includes('--staged');
  if (!existsSync(ALLOWLIST_PATH)) { console.error(`check:private: ${ALLOWLIST_PATH} is missing.`); process.exit(1); }
  const allow: Allow = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
  const files = load(staged);
  // Ordinary words come from the whole codebase, so a staged file is judged the same as in a full run.
  const common = commonWords((staged ? load(false) : files).map((f) => f.text));
  const found = check(files, allow, common);
  if (!found.length) {
    console.log(`check:private passed: ${files.length} file(s), no real people, personal emails or policy numbers.`);
    process.exit(0);
  }
  const what = { email: 'email address', name: 'name of a person', staff: 'staff first name', policy: 'policy number' };
  console.error(`check:private found ${found.length} thing(s) that look like real people's information:`);
  // In CI the log is public (this repository is), so it names the place and the kind, never what was found
  // (Dec 16 2026: a run's log printed names it had refused).
  const quiet = !!process.env.CI;
  for (const f of found.slice(0, process.argv.includes('--all') ? Infinity : 200)) {
    console.error(`  ${f.file}:${f.line}  ${what[f.rule]}${quiet ? '' : `: ${f.rule === 'staff' ? '(a staff first name)' : f.text}`}`);
  }
  if (quiet) console.error('(What was found is not printed in CI, whose log is public: run npm run check:private locally to see it.)');
  console.error('Use invented people, addresses and policy numbers instead (scripts/test-data/README.md). If one of these '
    + `is invented, or is a street, firm or product, add it to ${ALLOWLIST_PATH} (names, notPeople or policies). `
    + 'Never add a real person or a real policy.');
  process.exit(1);
}
