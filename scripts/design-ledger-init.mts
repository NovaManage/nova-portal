/**
 * One-off: writes the first version of docs/design-audit/LEDGER.md from the file tree,
 * one row per route file (page, layout, loading, error, not-found) and per component.
 * After this the ledger is edited by hand, row by row, as the audit goes.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { walk, rel } from './design-metrics.mts';

const ROUTE_FILES = /\/(page|layout|loading|error|not-found|global-error)\.tsx$/;
const files = [...walk('app', ['.tsx']), ...walk('components', ['.tsx'])].map(rel).sort();

function section(p: string): string {
  if (p.startsWith('components/ui/')) return 'System (components/ui)';
  if (p.startsWith('components/collections/')) return 'Collections';
  if (p.startsWith('components/compliance/')) return 'Compliance';
  if (p.startsWith('components/payroll/')) return 'Payroll';
  if (p.startsWith('components/')) return 'Shell and shared';
  if (/^app\/(login|join|reset|welcome|auth)\b/.test(p)) return 'Signed out';
  if (/^app\/(payroll|review|approve)\b/.test(p)) return 'Payroll';
  if (/^app\/(collections|shared)\b/.test(p)) return 'Collections';
  if (/^app\/compliance\b/.test(p)) return 'Compliance';
  if (/^app\/(users|account|changelog)\b/.test(p)) return 'Administration and account';
  if (/^app\/(insurance|policies|renewals|claims|recs|history|manage|worklist|analytics)\b/.test(p)) return 'Insurance';
  if (/^app\/design\b/.test(p)) return 'Shell and shared';
  if (/^app\/home\b/.test(p) || /^app\/[a-z-]+\.tsx$/.test(p) || p === 'app/page.tsx') return 'Shell and shared';
  return 'Shell and shared';
}

const WHO: Record<string, string> = {
  'Signed out': 'Anyone signing in or invited',
  'Shell and shared': 'Every signed-in person',
  Insurance: 'Insurance staff (admin/editor/viewer)',
  Payroll: 'Payroll staff; reviewer pages: time-card reviewer; approve link: the approver',
  Collections: 'Collections staff; shared pages: owners/staff by link',
  Compliance: 'Compliance staff',
  'Administration and account': 'Admins (People/Permissions/Properties); everyone (My account, Change log)',
  'System (components/ui)': 'Every page (design system part)',
};

/** The file's first comment line, if it has one, as its job. */
function job(p: string): string {
  const src = readFileSync(p, 'utf8');
  const m = src.match(/\/\*\*?\s*\n?\s*\*?\s*([^\n*][^\n]*)/) || src.match(/^\/\/\s*(.+)$/m);
  let j = m ? m[1].replace(/\*\/.*$/, '').trim() : '';
  if (/^['"]use (client|server)['"]/.test(j)) j = '';
  const kind = p.match(ROUTE_FILES)?.[1];
  const route = '/' + p.replace(/^app\/?/, '').replace(/\/?(page|layout|loading|error|not-found)\.tsx$/, '');
  if (kind && !j) j = `${kind} for ${route === '/' ? '/' : route}`;
  return (j || '—').replace(/\|/g, '/').slice(0, 140);
}

const order = ['Signed out', 'Shell and shared', 'Insurance', 'Payroll', 'Collections', 'Compliance', 'Administration and account', 'System (components/ui)'];
const by = new Map<string, string[]>();
for (const f of files) { const s = section(f); (by.get(s) ?? by.set(s, []).get(s)!).push(f); }

let out = `# Design audit ledger

The memory of the design, UI and UX audit (started Nov 16, 2026). **Read CLAUDE.md, DESIGN.md and this file
before any work, and continue from the first row that is not \`done\`.** Update the row and commit after every
page or component.

Status: \`todo\` · \`auditing\` · \`fixing\` · \`done\` · \`blocked\` (with a reason).
Widths: 390 / 768 / 1280 / 1440 / 1920 / 2560 / 3440. A width is listed once its screenshot has been checked;
\`pending\` means audited from code only.

## Phase 1 baseline (Nov 16, 2026)

See \`baseline/metrics-before.json\`, \`baseline/layout-before.json\` and \`baseline/tests-before.txt\`.

BASELINE_TABLE

## Needs logic (not done)

| Page | Problem | Why it needs logic |
|---|---|---|

## Glossary (one word for one thing, across the portal)

| Term | Means | Not |
|---|---|---|

`;

const rows: string[] = [];
for (const s of order) {
  const list = by.get(s) ?? [];
  if (!list.length) continue;
  out += `\n## ${s} (${list.length})\n\n| path | who uses it | main job | status | problems found | fixes made | skills used | widths checked | PR |\n|---|---|---|---|---|---|---|---|---|\n`;
  for (const f of list) {
    out += `| \`${f}\` | ${WHO[s]} | ${job(f)} | todo | | | | | |\n`;
    rows.push(f);
  }
}
const target = 'docs/design-audit/LEDGER.md';
if (existsSync(target) && !process.argv.includes('--force')) { console.error('ledger exists; pass --force'); process.exit(1); }
writeFileSync(target, out);
console.log(`${rows.length} rows`);
