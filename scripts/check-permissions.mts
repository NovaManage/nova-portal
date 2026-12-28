/**
 * npm run check:permissions — keeps every route, action and table on the permissions model
 * (owner, Nov 2026; docs/permissions-plan.md), as check:design keeps every page on the design
 * system. Static: it reads the code and the migrations, never a database. It runs in CI and as a
 * Stop hook (.claude/settings.json).
 *
 * The rules (each finding is "rule  file:line  what"):
 *
 *   route-unmapped        a page.tsx or route.ts whose address no catalog page covers (paths, or
 *                         `routes` for API and file routes), and that isn't on the short list of
 *                         public or personal routes below (OPEN_ROUTES)
 *   page-no-route         a catalog page path or route with no page.tsx / route.ts behind it
 *   route-unguarded       a page or route handler that reads data (.from, .rpc, the service client)
 *                         before it calls a permission guard, or never calls one
 *   action-unguarded      an exported server action ('use server') that never checks a permission,
 *                         or reads data before it does
 *   service-role-unchecked a file that uses the service-role client (lib/supabase/admin) and never
 *                         checks the caller's permission (or the cron secret)
 *   key-unknown           a key passed to a permission check that is no page, part, action or Pay
 *                         and rates (a typo would refuse everyone, or open something up)
 *   key-old               a key from before pages and parts (an older area, field or action) in a
 *                         check: allowed while code moves over, never in new code
 *   column-unassigned     a column of a table with hidden parts that lib/permissions/columns.ts
 *                         doesn't assign to a part (added by a migration, or, with --columns, on the
 *                         database), or a hidden column that disagrees with the catalog
 *   migration-no-rls      a migration creates a public table and never turns row level security on
 *   migration-policy-key  a migration's policy doesn't check private.can / can_any with a catalog
 *                         key (or names a key the catalog doesn't have)
 *   migration-write-view  a migration's write policy (insert, update, delete, all) can be met by View
 *                         (check-security rule 11)
 *   migration-no-scope    a migration creates a table with a property-shaped column and no
 *                         restrictive <table>_scope policy (check-security rule 8)
 *   migration-definer-open a migration creates a security definer function in public and no
 *                         migration revokes EXECUTE on it from public and anon (check-security rule 6)
 *
 * A "guard" is refusal / refusalAll / refusalAny / holds / reviewAccess / requireModule / pageOpen /
 * can / useCan, the database's own checks (can_manage_permissions, i_can), the cron and report
 * secrets, or any function in the code that calls one before it returns (worked out across files,
 * through imports), such as tableReader, payReader, aiReadRefusal or a module's editor().
 *
 * What is legitimately left over is in scripts/permissions-allowlist.json as counts per rule and
 * file. It may only shrink: the check fails if a count rises or a file is added compared with the
 * base (PERMISSIONS_BASE_REF when set, else where this branch left origin/main).
 *
 *   npm run check:permissions                         check
 *   npm run check:permissions -- --update             rewrite the allowlist to what is left (only ever smaller)
 *   npm run check:permissions -- --files app/payroll  list every finding under a path, allowlisted or not
 *   npm run check:permissions -- --columns cols.txt   also compare columns.ts with the database's columns
 *                                                     ("table.column" per line; the database job in CI)
 *   npm run check:permissions -- --root <dir>         check another copy of the repo (the planted-violation proof)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { PAGES, PAGE_BY_KEY, PART_BY_KEY, PAY, COLUMN_PART, TABLE_OWNER } from '@/lib/permissions/pages';
import { LEGACY_BY_KEY } from '@/lib/permissions/legacy';
import { AREA_BY_KEY, FIELD_BY_KEY, ACTION_BY_KEY } from '@/lib/permissions/catalog';
import { pageNeeds } from '@/lib/access';
import { TABLE_COLUMNS } from '@/lib/permissions/columns';

const args = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const arg = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const ROOT = path.resolve(arg('--root') ?? '.');
const ALLOW = 'scripts/permissions-allowlist.json';

/**
 * Routes that are open to anyone signed in, or to no one signed in, with why. Kept short: anything
 * else is a catalog page. A public route checks its own token or secret.
 */
export const OPEN_ROUTES: Array<[string, string]> = [
  ['/login', 'public: sign in'],
  ['/reset', 'public: ask for a password reset (rate limited)'],
  ['/reset/*', 'public: a single-use reset link'],
  ['/join/*', 'public: a single-use invitation'],
  ['/approve/*', 'public: the approver’s single-use approval link'],
  ['/welcome', 'public: the first screen after joining'],
  ['/auth/complete', 'public: finishes a sign-in link'],
  ['/auth/callback', 'public: Supabase’s sign-in callback'],
  ['/api/cron/*', 'the scheduler: CRON_SECRET'],
  ['/api/reports/send', 'the report sender: REPORT_SEND_SECRET'],
  ['/api/webhooks/telebroad', 'Telebroad’s webhooks: TELEBROAD_WEBHOOK_SECRET'],
  ['/api/webhooks/appwork', 'AppWork’s order webhook: APPWORK_WEBHOOK_SECRET'],
  ['/api/website/availability', 'public: unit numbers held back or pending, for the company website (no names, rents or notes)'],
  ['/account', 'personal: a person’s own account'],
  ['/home', 'personal: each module’s items from the pages the person can see'],
  ['/design', 'the design gallery: invented data only'],
  ['/design/templates/*', 'the design gallery’s page templates: invented data only'],
];

/**
 * The one kind of file that uses the service-role client and checks no one: a route public on purpose,
 * that takes nothing from the caller and answers through a function that decides what may go out, with
 * a test pinning it. Named one by one, with who approved it.
 */
export const PUBLIC_READS: Record<string, string> = {
  'app/api/website/availability/route.ts': 'the company website’s unit numbers (owner, Dec 28 2026); lib/leasing-website-core.ts decides what goes out, scripts/test-leasing-website.mts pins it',
};

type Finding = { rule: string; file: string; line: number; what: string };
const findings: Finding[] = [];
const add = (rule: string, file: string, line: number, what: string) => findings.push({ rule, file, line, what });

/* ---------------------------------------------------------------- files */

const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/');
const walk = (d: string): string[] => !fs.existsSync(d) ? [] : fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path.join(d, e.name)] : []);
const FILES = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'lib')), ...walk(path.join(ROOT, 'components')),
  ...(fs.existsSync(path.join(ROOT, 'middleware.ts')) ? [path.join(ROOT, 'middleware.ts')] : [])].map(rel).sort();
const SRC = new Map(FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
const AST = new Map(FILES.map((f) => [f, ts.createSourceFile(f, SRC.get(f)!, ts.ScriptTarget.Latest, true,
  f.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)]));
const lineOf = (f: string, pos: number) => AST.get(f)!.getLineAndCharacterOfPosition(pos).line + 1;

/** The module file an import names, or null outside the repo. */
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (SRC.has(c)) return c;
  return null;
}

/* ---------------------------------------------------- functions and calls */

type Fn = { id: string; file: string; name: string; exported: boolean; isDefault: boolean; node: ts.Node; body: ts.Node | undefined };
const FNS = new Map<string, Fn>();           // `${file}#${name}`
const IMPORTS = new Map<string, Map<string, string>>(); // file → local name → `${file}#${name}`

const isExported = (n: ts.Node) => !!(ts.getCombinedModifierFlags(n as ts.Declaration) & ts.ModifierFlags.Export);
const isDefaultExp = (n: ts.Node) => !!(ts.getCombinedModifierFlags(n as ts.Declaration) & ts.ModifierFlags.Default);

for (const f of FILES) {
  const sf = AST.get(f)!;
  const imp = new Map<string, string>();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.importClause) {
      const target = resolveImport(f, st.moduleSpecifier.text);
      if (!target) continue;
      const c = st.importClause;
      if (c.name) imp.set(c.name.text, `${target}#default`);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
        for (const e of c.namedBindings.elements) imp.set(e.name.text, `${target}#${(e.propertyName ?? e.name).text}`);
      }
    }
    if (ts.isFunctionDeclaration(st)) {
      const name = st.name?.text ?? 'default';
      const fn = { id: `${f}#${name}`, file: f, name, exported: isExported(st), isDefault: isDefaultExp(st), node: st, body: st.body };
      FNS.set(fn.id, fn);
      if (fn.isDefault && name !== 'default') FNS.set(`${f}#default`, { ...fn, id: `${f}#default` });
    }
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        let init: ts.Node = d.initializer;
        // cache(async () => …), and the like: the function inside a wrapper call.
        while (ts.isCallExpression(init) && init.arguments.length && (ts.isArrowFunction(init.arguments[0]) || ts.isFunctionExpression(init.arguments[0]) || ts.isCallExpression(init.arguments[0]))) init = init.arguments[0];
        if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue;
        FNS.set(`${f}#${d.name.text}`, { id: `${f}#${d.name.text}`, file: f, name: d.name.text, exported: isExported(st), isDefault: false, node: init, body: (init as any).body });
      }
    }
    if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
      const tgt = FNS.get(`${f}#${st.expression.text}`);
      if (tgt) FNS.set(`${f}#default`, { ...tgt, id: `${f}#default`, isDefault: true, exported: true });
    }
  }
  IMPORTS.set(f, imp);
}

type Call = { name: string; pos: number; node: ts.CallExpression | ts.JsxAttributes };
function callsIn(n: ts.Node | undefined): Call[] {
  const out: Call[] = [];
  const visit = (x: ts.Node) => {
    if (ts.isCallExpression(x)) {
      const e = x.expression;
      const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '';
      if (name) out.push({ name, pos: x.getStart(), node: x });
    }
    if ((ts.isJsxOpeningElement(x) || ts.isJsxSelfClosingElement(x)) && ts.isIdentifier(x.tagName)) {
      out.push({ name: `<${x.tagName.text}>`, pos: x.getStart(), node: x.attributes });
    }
    ts.forEachChild(x, visit);
  };
  if (n) visit(n);
  return out;
}

const BASE_GUARDS = new Set(['refusal', 'cronRefusal', 'refusalAll', 'refusalAny', 'holds', 'reviewAccess', 'requireModule', 'pageOpen', 'can', 'useCan']);
const GUARD_RPCS = new Set(['can_manage_permissions', 'i_can', 'is_perm_admin', 'my_permissions']);
const SECRETS = /cronRefusal\(|process\.env\.(CRON_SECRET|REPORT_SEND_SECRET|TELEBROAD_WEBHOOK_SECRET|APPWORK_WEBHOOK_SECRET)\b/g;
const firstArgText = (c: Call) => ts.isCallExpression(c.node) && c.node.arguments[0] && ts.isStringLiteral(c.node.arguments[0]) ? c.node.arguments[0].text : null;

/** The function a call names, as seen from a file: one of its own, or one it imports. */
const target = (file: string, name: string) => FNS.has(`${file}#${name}`) ? `${file}#${name}` : IMPORTS.get(file)?.get(name) ?? null;

/** Where in a body the first guard happens, given which functions are guards. */
function firstGuard(file: string, body: ts.Node | undefined, guards: Set<string>): number {
  if (!body) return -1;
  let best = Infinity;
  for (const c of callsIn(body)) {
    const isRpcGuard = c.name === 'rpc' && GUARD_RPCS.has(firstArgText(c) ?? '');
    const t = target(file, c.name);
    if (BASE_GUARDS.has(c.name) || isRpcGuard || (t && guards.has(t))) best = Math.min(best, c.pos);
  }
  const text = body.getText();
  for (const m of text.matchAll(SECRETS)) best = Math.min(best, body.getStart() + m.index!);
  return best === Infinity ? -1 : best;
}

// Which functions are guards: those that call one, worked out until nothing changes.
const GUARDS = new Set<string>();
for (let changed = true; changed;) {
  changed = false;
  for (const fn of FNS.values()) {
    if (GUARDS.has(fn.id)) continue;
    if (firstGuard(fn.file, fn.body, GUARDS) >= 0) { GUARDS.add(fn.id); changed = true; }
  }
}

/** Where a body first reads data: a table, a database function, or the service client. */
function firstRead(body: ts.Node | undefined): number {
  if (!body) return -1;
  let best = Infinity;
  for (const c of callsIn(body)) {
    const read = (c.name === 'from' && ts.isCallExpression(c.node) && c.node.arguments.length === 1 && ts.isStringLiteral(c.node.arguments[0]))
      || (c.name === 'rpc' && !GUARD_RPCS.has(firstArgText(c) ?? ''))
      || c.name === 'supabaseAdmin';
    if (read) best = Math.min(best, c.pos);
  }
  return best === Infinity ? -1 : best;
}

/* ------------------------------------------------------- routes and pages */

/** "app/payroll/runs/[id]/page.tsx" → "/payroll/runs/*". */
const urlOf = (f: string) => '/' + f.replace(/^app\//, '').replace(/\/?(page\.tsx|route\.ts)$/, '')
  .split('/').filter((s) => s && !/^\(.*\)$/.test(s)).map((s) => (/^\[.*\]$/.test(s) ? '*' : s)).join('/');
const segMatch = (rule: string, url: string, prefix: boolean) => {
  const a = rule.split('/'), b = url.split('/');
  if (prefix ? b.length < a.length : b.length !== a.length) return false;
  return a.every((s, i) => s === '*' || b[i] === '*' || s === b[i]);
};
const openRoute = (url: string) => OPEN_ROUTES.find(([r]) => r.endsWith('/*') ? segMatch(r.slice(0, -2), url, true) && url !== r.slice(0, -2) || segMatch(r, url, false) : segMatch(r, url, false));
const routeOwner = (url: string) => PAGES.find((p) => (p.routes ?? []).some((r) => segMatch(r, url, false)));

const ROUTE_FILES = FILES.filter((f) => /^app\/(.*\/)?(page\.tsx|route\.ts)$/.test(f));
for (const f of ROUTE_FILES) {
  const url = urlOf(f);
  const open = openRoute(url);
  // pageNeeds is what the middleware applies; it takes a concrete address.
  const needs = pageNeeds(url.replace(/\*/g, 'x0'));
  const mapped = !!routeOwner(url) || (!!needs && needs.length > 0);
  if (!open && !mapped) add('route-unmapped', f, 1, `${url} is no catalog page's path or route (lib/permissions/pages.ts), and not on the public or personal list`);

  // The handler(s): a page's default export; a route's HTTP methods.
  const handlers = [...FNS.values()].filter((fn) => fn.file === f && fn.exported &&
    (f.endsWith('page.tsx') ? fn.id === `${f}#default` : /^(GET|POST|PUT|PATCH|DELETE)$/.test(fn.name)));
  if (open) {
    // A public route checks its own secret or token: a cron route must name its secret.
    if (url.startsWith('/api/cron') && !SECRETS.test(SRC.get(f)!)) add('route-unguarded', f, 1, `${url} doesn't check CRON_SECRET`);
    SECRETS.lastIndex = 0;
    if (url.startsWith('/api/webhooks') && !SECRETS.test(SRC.get(f)!)) add('route-unguarded', f, 1, `${url} doesn't check its webhook secret`);
    SECRETS.lastIndex = 0;
    continue;
  }
  for (const h of handlers) {
    const g = firstGuard(f, h.body, GUARDS), r = firstRead(h.body);
    if (g < 0) add('route-unguarded', f, lineOf(f, h.node.getStart()), `${h.name === 'default' ? 'the page' : h.name} never checks a permission itself (the middleware is not enough for data it reads)`);
    else if (r >= 0 && r < g) add('route-unguarded', f, lineOf(f, r), `${h.name === 'default' ? 'the page' : h.name} reads data before it checks a permission`);
  }
}

// Every catalog page path and route has a file behind it.
const ROUTE_URLS = ROUTE_FILES.map(urlOf);
for (const p of PAGES) {
  for (const raw of [...p.paths, ...(p.routes ?? [])]) {
    const pth = raw.replace(/\$$/, '');
    if (!ROUTE_URLS.some((u) => segMatch(pth, u, false))) add('page-no-route', 'lib/permissions/pages.ts', 1, `${p.key}: no page or route at ${raw}`);
  }
}

/* ----------------------------------------------------------- server actions */

for (const f of FILES) {
  const sf = AST.get(f)!;
  const first = sf.statements[0];
  const useServer = first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'use server';
  if (!useServer) continue;
  for (const fn of FNS.values()) {
    if (fn.file !== f || !fn.exported || fn.id.endsWith('#default')) continue;
    const g = firstGuard(f, fn.body, GUARDS), r = firstRead(fn.body);
    if (g < 0) add('action-unguarded', f, lineOf(f, fn.node.getStart()), `${fn.name} never checks a permission`);
    else if (r >= 0 && r < g) add('action-unguarded', f, lineOf(f, r), `${fn.name} reads data before it checks a permission`);
  }
}

/* --------------------------------------------------- the service-role client */

for (const f of FILES) {
  if (f === 'lib/supabase/admin.ts' || PUBLIC_READS[f]) continue;
  const imp = IMPORTS.get(f)!;
  const usesAdmin = [...imp.values()].some((t) => t === 'lib/supabase/admin.ts#supabaseAdmin');
  if (!usesAdmin) continue;
  const checks = [...FNS.values()].some((fn) => fn.file === f && firstGuard(f, fn.body, GUARDS) >= 0)
    || firstGuard(f, AST.get(f)!, GUARDS) >= 0;
  if (!checks) add('service-role-unchecked', f, 1, 'uses the service-role client and never checks the caller’s permission (or the cron secret) in this file');
}

/* -------------------------------------------------------- catalog keys used */

const KEY = /^(insurance|payroll|collections|compliance|admin|sensitive)\.[a-z_]+(\.[a-z_]+)*$/;
const KEY_CALLS = new Set(['refusal', 'refusalAll', 'refusalAny', 'holds', 'can', 'useCan', 'fieldReader', 'payReader', 'tableReader',
  'insurancePart', '<CanEdit>']);
const isNew = (k: string) => k === PAY || PAGE_BY_KEY.has(k) || PART_BY_KEY.has(k);
const isOld = (k: string) => LEGACY_BY_KEY.has(k) || AREA_BY_KEY.has(k) || FIELD_BY_KEY.has(k) || ACTION_BY_KEY.has(k);
for (const f of FILES) {
  if (f.startsWith('lib/permissions/')) continue;
  for (const c of callsIn(AST.get(f)!)) {
    const rpcKey = c.name === 'rpc' && firstArgText(c) === 'i_can';
    if (!KEY_CALLS.has(c.name) && !rpcKey) continue;
    const lits: Array<{ text: string; pos: number }> = [];
    const visit = (x: ts.Node) => {
      if ((ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) && KEY.test(x.text)) lits.push({ text: x.text, pos: x.getStart() });
      ts.forEachChild(x, visit);
    };
    if (ts.isCallExpression(c.node)) c.node.arguments.forEach(visit); else visit(c.node);
    for (const l of lits) {
      if (isNew(l.text)) continue;
      if (isOld(l.text)) add('key-old', f, lineOf(f, l.pos), `${l.text} is a key from before pages and parts; check the page or part it became`);
      else add('key-unknown', f, lineOf(f, l.pos), `${l.text} is no page, part, action or Pay and rates in lib/permissions/pages.ts`);
    }
  }
}

/* ------------------------------------------------------------ the migrations */

const SQL_DIR = path.join(ROOT, 'scripts/sql');
const MIGRATIONS = fs.existsSync(SQL_DIR) ? fs.readdirSync(SQL_DIR).filter((f) => /^\d{4}-\d{2}-(\d{2}|xx)-.*\.sql$/.test(f)).sort() : [];
const sqlOf = (f: string) => fs.readFileSync(path.join(SQL_DIR, f), 'utf8')
  // Comments out, so a sentence about a rule is never read as the rule (check-security rule 10, Nov 2026).
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
const ALL_SQL = MIGRATIONS.map((f) => ({ f, s: sqlOf(f) }));
/* The migration rules judge files from the move to pages and parts on. Every table's rules before it were
   rewritten by the generated 2026-11-25 files (shared reads, owner writes, the property scope), and the
   database itself is checked by check-security.sql in CI; an older file is never edited (CLAUDE.md). */
const MIGRATION_RULES_FROM = '2026-11-25-permissions-pages.sql';
const sqlLine = (s: string, i: number) => s.slice(0, i).split('\n').length;
const ident = '(?:public\\.)?"?([a-z_][a-z0-9_]*)"?';
const PROPERTY_COLS = new Set(['property_id', 'location_id', 'property_short', 'aw_property_id', 'policy_id', 'case_id', 'claim_id',
  'recommendation_id', 'notice_id', 'cycle_id', 'quote_id', 'order_id', 'run_id', 'short_name', 'location_key', 'tenant_id', 'property',
  'property_name', 'building_id', 'allocation_id', 'letter_id', 'review_id', 'entity_id']);
const SCOPE_EXEMPT = new Set(['property_links', 'rm_session']); // as check-security rule 8

for (const { f, s } of ALL_SQL.filter((x) => x.f >= MIGRATION_RULES_FROM)) {
  const file = `scripts/sql/${f}`;
  for (const m of s.matchAll(new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(public\\.)?"?([a-z_][a-z0-9_]*)"?\\s*\\(`, 'gi'))) {
    if (!m[1] && /create\s+table\s+(?:if\s+not\s+exists\s+)?(private|storage|auth)\./i.test(m[0])) continue;
    const t = m[2].toLowerCase();
    if (/^(temp|tmp)/.test(t) || /create\s+temp/i.test(s.slice(Math.max(0, m.index! - 20), m.index!))) continue;
    // RLS on, in this file or any later one.
    const later = ALL_SQL.filter((x) => x.f >= f).map((x) => x.s).join('\n');
    if (!new RegExp(`alter\\s+table\\s+(?:only\\s+)?(?:if\\s+exists\\s+)?${ident.replace('([a-z_][a-z0-9_]*)', t)}\\s+enable\\s+row\\s+level\\s+security`, 'i').test(later)
      && !/enable row level security', /i.test(later)) {
      add('migration-no-rls', file, sqlLine(s, m.index!), `public.${t} never has row level security turned on`);
    }
    // Property data: a restrictive <table>_scope policy, in this file or a later one.
    // The column list: the parenthesised body, split at its own commas (not those inside a type or default).
    let depth = 0, at = m.index! + m[0].length, piece = '';
    const pieces: string[] = [];
    for (; at < s.length && depth >= 0; at++) {
      const ch = s[at];
      if (ch === '(') depth++;
      if (ch === ')') { depth--; if (depth < 0) break; }
      if (ch === ',' && depth === 0) { pieces.push(piece); piece = ''; } else piece += ch;
    }
    pieces.push(piece);
    const cols = pieces.map((x) => x.trim().match(/^"?([a-z_][a-z0-9_]*)"?\s+[a-z]/i)?.[1]?.toLowerCase())
      .filter((c): c is string => !!c && !/^(primary|unique|constraint|foreign|check|exclude)$/.test(c));
    if (!SCOPE_EXEMPT.has(t) && cols.some((c) => PROPERTY_COLS.has(c))
      && !new RegExp(`create\\s+policy\\s+"?${t}_scope"?\\s+on\\s+(?:public\\.)?${t}\\s+as\\s+restrictive`, 'i').test(later)) {
      add('migration-no-scope', file, sqlLine(s, m.index!), `public.${t} holds property data (${cols.filter((c) => PROPERTY_COLS.has(c)).join(', ')}) and has no restrictive ${t}_scope policy`);
    }
  }
  for (const m of s.matchAll(/create\s+policy\s+"?([a-z0-9_ ]+?)"?\s+on\s+(?:(public|storage)\.)?"?([a-z_][a-z0-9_]*)"?([\s\S]*?);/gi)) {
    const [, name, schema, table, rest] = m;
    if ((schema ?? 'public').toLowerCase() !== 'public' && table !== 'objects') continue;
    if (/^syd_/.test(table)) continue; // the signed-out board (check-security rule 3)
    if (/as\s+restrictive/i.test(rest)) continue; // property limits only narrow
    const line = sqlLine(s, m.index!);
    const keys = [...rest.matchAll(/private\.can(?:_any)?\(\s*(?:array\[)?([^)]*)\)/gi)].flatMap((x) => [...x[1].matchAll(/'([a-z_.]+)'/g)].map((y) => y[1]))
      .filter((k) => !['view', 'edit', 'allow', 'none'].includes(k));
    const service = /to\s+service_role/i.test(rest);
    if (!service && !keys.length && !/is_perm_admin\(|private\.(sees_all_pay|shows)\(/i.test(rest)) {
      add('migration-policy-key', `scripts/sql/${f}`, line, `policy ${name} on ${table} checks no catalog key with private.can / can_any`);
    }
    for (const k of keys) if (!isNew(k) && !isOld(k)) add('migration-policy-key', `scripts/sql/${f}`, line, `policy ${name} on ${table} names ${k}, which the catalog doesn't have`);
    const cmd = (rest.match(/\bfor\s+(all|insert|update|delete|select)\b/i)?.[1] ?? 'all').toLowerCase();
    if (cmd !== 'select' && /'view'/.test(rest)) add('migration-write-view', `scripts/sql/${f}`, line, `policy ${name} on ${table} (${cmd}) can be met with View: writes need Edit on the owning part`);
  }
}

/* A function in public that runs with the owner's rights says, in its own file (or a later one), that
   nobody signed out may run it: revoke EXECUTE (or all) from public and anon. 2026-12-08 made
   public.seed_renewal_tasks() security definer and open to everyone; #142 merged with CI unable to
   start, so only the weekly check found it, on live (Nov 30 2026). This rule needs no database, so it
   holds locally and in the Stop hook too. A function signed-out visitors need grants anon by name
   after the revoke, and goes on check-security rule 6's list. Judged from the file that added the rule. */
const DEFINER_RULES_FROM = '2026-12-17-functions-closed-to-signed-out-by-default.sql';
for (const { f, s } of ALL_SQL.filter((x) => x.f >= DEFINER_RULES_FROM)) {
  const later = ALL_SQL.filter((x) => x.f >= f).map((x) => x.s).join('\n');
  for (const m of s.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:"?([a-z_]+)"?\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi)) {
    if ((m[1] ?? 'public').toLowerCase() !== 'public') continue;
    const name = m[2].toLowerCase();
    // The whole statement: the header, the dollar-quoted body, and whatever follows it up to the ';'.
    const rest = s.slice(m.index!);
    const open = rest.match(/\$([a-z_]*)\$/i);
    let stmt = rest;
    if (open) {
      const close = rest.indexOf(open[0], open.index! + open[0].length);
      const after = close < 0 ? rest.length : close + open[0].length;
      const end = rest.indexOf(';', after);
      stmt = rest.slice(0, open.index!) + ' ' + rest.slice(after, end < 0 ? rest.length : end);
    } else stmt = rest.slice(0, rest.indexOf(';') < 0 ? rest.length : rest.indexOf(';'));
    if (!/security\s+definer/i.test(stmt)) continue;
    const revokes = [...later.matchAll(new RegExp(`revoke\\s+(?:all|execute)[^;]*?on\\s+function\\s+(?:public\\.)?"?${name}"?\\b[^;]*?from\\s+([^;]*);`, 'gi'))]
      .map((r) => r[1].toLowerCase());
    const from = (role: string) => revokes.some((r) => new RegExp(`\\b${role}\\b`).test(r));
    if (!from('public') || !from('anon')) {
      add('migration-definer-open', `scripts/sql/${f}`, sqlLine(s, m.index!),
        `public.${name} runs with the owner's rights and no migration revokes EXECUTE on it from ${[!from('public') && 'public', !from('anon') && 'anon'].filter(Boolean).join(' and ')} (check-security rule 6)`);
    }
  }
}

/* --------------------------------------------- columns of tables with hidden parts */

for (const [col, part] of COLUMN_PART) {
  const [t, c] = col.split('.');
  if (TABLE_COLUMNS[t]?.[c] !== part) add('column-unassigned', 'lib/permissions/columns.ts', 1, `${col} is ${part}'s in the catalog but ${TABLE_COLUMNS[t]?.[c] ?? 'not listed'} here`);
}
for (const [t, cols] of Object.entries(TABLE_COLUMNS)) {
  const owner = TABLE_OWNER.get(t);
  for (const [c, part] of Object.entries(cols)) {
    if (!PART_BY_KEY.has(part)) add('column-unassigned', 'lib/permissions/columns.ts', 1, `${t}.${c} is given to ${part}, which is no part`);
    // A column given to another part than the table's owner is hidden in the database too.
    if (part !== owner && !ALL_SQL.some(({ s }) => new RegExp(`\\('${t}',\\s*'${c}',\\s*'${part.replace(/\./g, '\\.')}'\\)`).test(s))) {
      add('column-unassigned', 'lib/permissions/columns.ts', 1, `${t}.${c} is ${part}'s but no migration puts it in private.hidden_columns`);
    }
  }
}
// A migration that adds a column to one of these tables must name it in columns.ts.
for (const { f, s } of ALL_SQL) {
  for (const m of s.matchAll(/alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s+([\s\S]*?);/gi)) {
    const t = m[1].toLowerCase();
    if (!TABLE_COLUMNS[t]) continue;
    for (const a of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      if (!TABLE_COLUMNS[t][a[1].toLowerCase()]) add('column-unassigned', `scripts/sql/${f}`, sqlLine(s, m.index!), `${t}.${a[1]} is added without a part in lib/permissions/columns.ts`);
    }
  }
}
const colFile = arg('--columns');
if (colFile) {
  const live = fs.readFileSync(colFile, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
  for (const tc of live) {
    const [t, c] = tc.split('.');
    if (TABLE_COLUMNS[t] && !TABLE_COLUMNS[t][c]) add('column-unassigned', 'lib/permissions/columns.ts', 1, `${tc} is on the database but has no part here`);
  }
  for (const [t, cols] of Object.entries(TABLE_COLUMNS)) for (const c of Object.keys(cols)) {
    if (!live.includes(`${t}.${c}`)) add('column-unassigned', 'lib/permissions/columns.ts', 1, `${t}.${c} is listed here but not on the database`);
  }
}

/* ---------------------------------------------------------- the allowlist */

type Allow = { rules: Record<string, Record<string, number>> };
const count = (xs: Finding[]): Allow['rules'] => {
  const out: Allow['rules'] = {};
  for (const x of xs) (out[x.rule] ??= {})[x.file] = (out[x.rule]?.[x.file] ?? 0) + 1;
  for (const k of Object.keys(out)) out[k] = Object.fromEntries(Object.entries(out[k]).sort());
  return Object.fromEntries(Object.entries(out).sort());
};
function baseRef(): { ref: string | null; why: string } {
  const set = process.env.PERMISSIONS_BASE_REF;
  const ok = (r: string) => { try { execFileSync('git', ['rev-parse', '--verify', '--quiet', `${r}^{commit}`], { stdio: 'ignore', cwd: ROOT }); return true; } catch { return false; } };
  if (set) {
    if (!ok(set)) { console.error(`check:permissions: PERMISSIONS_BASE_REF=${set} can't be read (fetch it, or fix the name).`); process.exit(1); }
    return { ref: set, why: `PERMISSIONS_BASE_REF=${set}` };
  }
  try {
    const mb = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { stdio: ['ignore', 'pipe', 'ignore'], cwd: ROOT }).toString().trim();
    if (mb) return { ref: mb, why: `where this branch left origin/main (${mb.slice(0, 7)})` };
  } catch { /* no origin/main here */ }
  return { ref: null, why: 'no base: set PERMISSIONS_BASE_REF or fetch origin/main' };
}
const atBase = (ref: string | null): Allow | null => {
  if (!ref) return null;
  try { return JSON.parse(execFileSync('git', ['show', `${ref}:${ALLOW}`], { stdio: ['ignore', 'pipe', 'ignore'], cwd: ROOT }).toString()); } catch { return null; }
};

const only = arg('--files');
if (only) {
  for (const x of findings.filter((x) => x.file.startsWith(only))) console.log(`${x.file}:${x.line}  ${x.rule}  ${x.what}`);
  process.exit(0);
}
const now = count(findings);
const allowPath = path.join(ROOT, ALLOW);
const allow: Allow = fs.existsSync(allowPath) ? JSON.parse(fs.readFileSync(allowPath, 'utf8')) : { rules: {} };
if (has('--update') || has('--init')) {
  const next: Allow = { rules: {} };
  for (const [rule, files] of Object.entries(now)) for (const [file, n] of Object.entries(files)) {
    const keep = has('--init') ? n : Math.min(n, allow.rules[rule]?.[file] ?? 0);
    if (keep > 0) (next.rules[rule] ??= {})[file] = keep;
  }
  fs.writeFileSync(allowPath, JSON.stringify(next, null, 2) + '\n');
  console.log(`wrote ${ALLOW}`);
  Object.assign(allow, next);
}
const problems: string[] = [];
for (const [rule, files] of Object.entries(now)) for (const [file, n] of Object.entries(files)) {
  const ok = allow.rules[rule]?.[file] ?? 0;
  if (n > ok) {
    const list = findings.filter((x) => x.rule === rule && x.file === file).slice(0, 6).map((x) => `    ${file}:${x.line}  ${x.what}`).join('\n');
    problems.push(`${rule}: ${file} has ${n}${ok ? ` (allowed ${ok})` : ''}\n${list}`);
  }
}
const { ref, why } = baseRef();
const base = arg('--root') ? null : atBase(ref);
console.log(`Base for "only shrinks": ${why}${ref && !base ? ' (it has no allowlist yet, so growth is not checked against it)' : ''}.`);
if (base) {
  for (const [rule, files] of Object.entries(allow.rules)) for (const [file, n] of Object.entries(files)) {
    const was = base.rules[rule]?.[file] ?? 0;
    if (n > was) problems.push(`allowlist-grew: ${rule} ${file} ${was} → ${n}. Fix the code instead; the allowlist only shrinks.`);
  }
}
const stale = Object.entries(allow.rules).flatMap(([rule, files]) => Object.entries(files)
  .filter(([file, n]) => (now[rule]?.[file] ?? 0) < n).map(([file, n]) => `${rule} ${file} ${n} → ${now[rule]?.[file] ?? 0}`));
const left = Object.values(now).reduce((a, fs2) => a + Object.values(fs2).reduce((x, y) => x + y, 0), 0);
if (stale.length) console.log(`The allowlist can shrink (run npm run check:permissions -- --update):\n  ${stale.slice(0, 12).join('\n  ')}${stale.length > 12 ? `\n  … ${stale.length - 12} more` : ''}`);
if (problems.length) {
  console.error(`\ncheck:permissions failed (${problems.length}):\n\n${problems.join('\n\n')}\n\nEvery new page, route, action and table goes into lib/permissions/pages.ts with its parts and guards (CLAUDE.md, ARCHITECTURE.md §2).`);
  process.exit(1);
}
console.log(`check:permissions passed. ${left} allowlisted findings left.`);
