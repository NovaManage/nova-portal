/**
 * Edits a row of docs/design-audit/LEDGER.md, so every agent writes it the same way.
 *
 *   npm run design:ledger -- set <path> status=done "problems=…" "fixes=…" skills=… widths=… pr=…
 *   npm run design:ledger -- add <section heading> <path> "who=…" "job=…"   (a file added during the audit)
 *   npm run design:ledger -- next      # the first row that is not done or blocked
 *   npm run design:ledger -- summary   # rows by status
 *
 * Fields: who, job, status, problems, fixes, skills, widths, pr. A value replaces the cell;
 * prefix it with + to append ("problems=+one more thing").
 */
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = 'docs/design-audit/LEDGER.md';
const COLS = ['path', 'who', 'job', 'status', 'problems', 'fixes', 'skills', 'widths', 'pr'];
const [cmd, ...args] = process.argv.slice(2);
const text = readFileSync(FILE, 'utf8');
const lines = text.split('\n');

const cells = (l: string) => l.replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const isRow = (l: string) => /^\| `[^`]+` \|/.test(l);
const clean = (v: string) => v.replace(/\|/g, '/').replace(/\n/g, ' ');

if (cmd === 'set') {
  const [path, ...kv] = args;
  const i = lines.findIndex((l) => isRow(l) && cells(l)[0] === '`' + path + '`');
  if (i < 0) { console.error(`no row for ${path}`); process.exit(1); }
  const c = cells(lines[i]);
  for (const pair of kv) {
    const eq = pair.indexOf('='); const k = pair.slice(0, eq); let v = pair.slice(eq + 1);
    const at = COLS.indexOf(k); if (at < 0) { console.error(`unknown field ${k}`); process.exit(1); }
    if (v.startsWith('+')) v = [c[at], v.slice(1)].filter(Boolean).join('; ');
    c[at] = clean(v);
  }
  lines[i] = '| ' + c.join(' | ') + ' |';
  writeFileSync(FILE, lines.join('\n'));
  console.log(lines[i]);
} else if (cmd === 'add') {
  const [section, path, ...kv] = args;
  if (lines.some((l) => isRow(l) && cells(l)[0] === '`' + path + '`')) { console.error('row exists'); process.exit(1); }
  const h = lines.findIndex((l) => l.startsWith('## ' + section));
  if (h < 0) { console.error(`no section ${section}`); process.exit(1); }
  let end = h + 1; while (end < lines.length && !lines[end].startsWith('## ')) end++;
  while (!isRow(lines[end - 1]) && end > h) end--;
  const c = ['`' + path + '`', '', '', 'todo', '', '', '', '', ''];
  for (const pair of kv) { const eq = pair.indexOf('='); c[COLS.indexOf(pair.slice(0, eq))] = clean(pair.slice(eq + 1)); }
  lines.splice(end, 0, '| ' + c.join(' | ') + ' |');
  writeFileSync(FILE, lines.join('\n'));
  console.log('added', path);
} else if (cmd === 'next') {
  const r = lines.find((l) => isRow(l) && !['done', 'blocked'].includes(cells(l)[3]));
  console.log(r ?? 'every row is done or blocked');
} else if (cmd === 'summary') {
  const n: Record<string, number> = {};
  for (const l of lines) if (isRow(l)) n[cells(l)[3]] = (n[cells(l)[3]] ?? 0) + 1;
  console.log(n);
} else {
  console.error('usage: set | add | next | summary'); process.exit(1);
}
