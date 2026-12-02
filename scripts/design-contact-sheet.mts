/**
 * Builds docs/design-audit/contact-sheet.html: every page checked by check:layout side by side,
 * one row per width, so the portal can be compared as one product (headers, spacing, use of
 * width, tables, buttons, empty states, navigation).
 *
 *   npm run check:layout -- --signed-in --out .layout-shots/all
 *   npm run design:contact-sheet -- .layout-shots/all
 *   npm run design:contact-sheet -- --label before .layout-shots/before   (contact-sheet-before.html)
 *
 * The screenshots can show live tenant, payroll and owner data, so they are copied into
 * docs/design-audit/shots/, which git ignores; only the HTML page is kept in the repo.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const li = process.argv.indexOf('--label');
const LABEL = li > 0 ? process.argv[li + 1] : '';
const dirs = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--label');
if (!dirs.length) { console.error('usage: design:contact-sheet -- <check:layout --out dir> [more dirs]'); process.exit(1); }

type R = { path: string; width: number; ok: boolean; problems: string[]; shot?: string };
const results: R[] = [];
for (const d of dirs) {
  const f = join(d, 'results.json');
  if (!existsSync(f)) { console.error(`no results.json in ${d}`); process.exit(1); }
  results.push(...(JSON.parse(readFileSync(f, 'utf8')).results as R[]));
}
const OUT = 'docs/design-audit';
const SHOTS = LABEL ? join('shots', LABEL) : 'shots';
mkdirSync(join(OUT, SHOTS), { recursive: true });

// A record's own address (a policy, a case) is shown by its kind, not its id.
const label = (p: string) => p.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '/[id]');
const widths = [...new Set(results.map((r) => r.width))].sort((a, b) => a - b);
const pages = [...new Set(results.map((r) => r.path))];
const cell = new Map(results.map((r) => [`${r.path}@${r.width}`, r]));

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
let rows = '';
for (const w of widths) {
  rows += `<tr><th scope="row">${w}px</th>`;
  for (const p of pages) {
    const r = cell.get(`${p}@${w}`);
    if (!r?.shot || !existsSync(r.shot)) { rows += '<td class="none">not checked</td>'; continue; }
    const file = `${basename(r.shot)}`;
    copyFileSync(r.shot, join(OUT, SHOTS, file));
    const bad = r.problems.length ? `<span class="bad">${esc(r.problems.join('; '))}</span>` : '';
    rows += `<td${r.problems.length ? ' class="fail"' : ''}><a href="${SHOTS}/${esc(file)}"><img loading="lazy" src="${SHOTS}/${esc(file)}" alt="${esc(label(p))} at ${w}px"></a>${bad}</td>`;
  }
  rows += '</tr>\n';
}
const head = pages.map((p) => `<th scope="col">${esc(label(p))}</th>`).join('');
const failing = results.filter((r) => !r.ok).length;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contact sheet${LABEL ? ' (' + LABEL + ')' : ''} · Nova design audit</title>
<style>
  :root { --paper: #f7f5f1; --ink: #240c04; --muted: #776960; --line: #e8e3da; --stop: #a1330c; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.5 "Source Sans 3", system-ui, sans-serif; }
  header { padding: 24px 32px; }
  h1 { font: 600 28px/1.2 "Source Serif 4", Georgia, serif; margin: 0 0 6px; }
  p { margin: 0; color: var(--muted); }
  .wrap { overflow-x: auto; padding: 0 32px 32px; }
  table { border-collapse: separate; border-spacing: 12px 0; }
  th { position: sticky; top: 0; background: var(--paper); text-align: left; font-weight: 600; font-size: 12.5px; padding: 8px 0; white-space: nowrap; }
  th[scope=row] { left: 0; z-index: 1; padding-right: 12px; vertical-align: top; }
  td { vertical-align: top; padding: 0 0 16px; }
  img { display: block; width: 240px; height: 180px; object-fit: cover; object-position: top left; border: 1px solid var(--line); border-radius: 8px; background: #fff; }
  td.fail img { border: 2px solid var(--stop); }
  .bad { display: block; max-width: 240px; color: var(--stop); font-size: 12px; margin-top: 4px; }
  .none { color: var(--muted); font-size: 12px; }
</style></head><body>
<header><h1>Every page, every width${LABEL ? ' · ' + LABEL : ''}</h1>
<p>${pages.length} pages at ${widths.join(', ')}px · ${failing} layout check${failing === 1 ? '' : 's'} failing (outlined). Click a frame for the full screenshot. Built by <code>npm run design:contact-sheet</code>; the screenshots stay on this machine.</p></header>
<div class="wrap"><table><thead><tr><th></th>${head}</tr></thead><tbody>
${rows}</tbody></table></div>
</body></html>
`;
const name = LABEL ? `contact-sheet-${LABEL}.html` : 'contact-sheet.html';
writeFileSync(join(OUT, name), html);
console.log(`wrote ${OUT}/${name} (${pages.length} pages × ${widths.length} widths)`);
