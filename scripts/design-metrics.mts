/**
 * Counts how far the portal is from its design system (DESIGN.md), so the design audit
 * has numbers to beat. Read-only: it scans app/, components/ and app/styles/ and prints
 * a JSON report. `--write <file>` also saves it.
 *
 *   npm run design:metrics
 *
 * The enforcing check (`npm run check:design`) uses the same scanners.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

export function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

export const rel = (p: string) => relative(ROOT, p).split('\\').join('/');

/** Class names a stylesheet defines (any selector that names them). */
export function cssClasses(css: string): Set<string> {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const set = new Set<string>();
  // Only selector text, not declarations: take what sits before each `{`.
  for (const m of noComments.matchAll(/([^{}]+)\{/g)) {
    const sel = m[1];
    if (sel.trim().startsWith('@')) continue;
    for (const c of sel.matchAll(/\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g)) set.add(c[1]);
  }
  return set;
}

/** Every class name written in a TSX file's className strings and template literals. */
export function usedClasses(src: string): string[] {
  const out: string[] = [];
  const grab = (s: string) => { for (const t of s.split(/\s+/)) if (/^-?[_a-zA-Z][_a-zA-Z0-9-]*$/.test(t)) out.push(t); };
  for (const m of src.matchAll(/className=(?:"([^"]*)"|'([^']*)')/g)) grab(m[1] ?? m[2]);
  for (const m of src.matchAll(/className=\{([^}]*)\}/g)) {
    for (const s of m[1].matchAll(/["'`]([^"'`]*)["'`]/g)) grab(s[1].replace(/\$\{[^}]*\}/g, ' '));
  }
  // cls('a', cond && 'b') / clsx helpers
  for (const m of src.matchAll(/\bcls\(([^)]*)\)/g)) {
    for (const s of m[1].matchAll(/["'`]([^"'`]*)["'`]/g)) grab(s[1]);
  }
  return out;
}

export const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g;
export const PX_FONT_RE = /font-size:\s*\d+(?:\.\d+)?px|fontSize:\s*['"]?\d+(?:\.\d+)?(?:px)?['"]?/g;

export function metrics() {
  const tsx = [...walk(join(ROOT, 'app'), ['.tsx']), ...walk(join(ROOT, 'components'), ['.tsx'])];
  const css = walk(join(ROOT, 'app'), ['.css']).concat(walk(join(ROOT, 'components'), ['.css']));
  const legacyPath = join(ROOT, 'app/styles/legacy.css');
  const legacyCss = existsSync(legacyPath) ? readFileSync(legacyPath, 'utf8') : '';
  const systemCss = readFileSync(join(ROOT, 'app/styles/system.css'), 'utf8');
  const legacy = cssClasses(legacyCss);
  const system = cssClasses(systemCss);
  // A legacy class is one only legacy.css defines.
  const legacyOnly = new Set([...legacy].filter((c) => !system.has(c)));

  const inline: string[] = [];
  const colors: string[] = [];
  const pxFonts: string[] = [];
  const noUi: string[] = [];
  const legacyUse: Record<string, string[]> = {};
  const patterns = { button: new Set<string>(), table: new Set<string>(), dialog: new Set<string>(), badge: new Set<string>(), empty: new Set<string>() };
  const rawEls = { button: 0, table: 0, select: 0, dialog: 0 };
  const browserDialogs: string[] = [];

  for (const f of tsx) {
    const src = readFileSync(f, 'utf8');
    const r = rel(f);
    const lines = src.split('\n');
    lines.forEach((l, i) => {
      if (l.includes('style={{')) inline.push(`${r}:${i + 1}`);
      if (/\b(window\.)?(alert|confirm|prompt)\(/.test(l) && /\bwindow\.(alert|confirm|prompt)\(|(^|[^.\w])(alert|confirm|prompt)\(/.test(l) && !/\/\//.test(l.split(/(alert|confirm|prompt)\(/)[0])) {
        if (/window\.(alert|confirm|prompt)\(|(^|[\s;(])(alert|confirm)\(['"`]/.test(l)) browserDialogs.push(`${r}:${i + 1}`);
      }
    });
    for (const m of src.matchAll(COLOR_RE)) {
      const idx = m.index!; const line = src.slice(0, idx).split('\n').length;
      const lineText = lines[line - 1];
      // Skip ids and anchors like href="#main" and SVG ids; count only colour-looking values.
      if (/#[0-9a-fA-F]{3,8}\b/.test(m[0]) && !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(m[0])) continue;
      if (/href=|id=|#main|url\(#/.test(lineText) && m[0].startsWith('#')) continue;
      colors.push(`${r}:${line}`);
    }
    for (const m of src.matchAll(PX_FONT_RE)) pxFonts.push(`${r}:${src.slice(0, m.index!).split('\n').length}`);
    const isUi = r.startsWith('components/ui/');
    const rendersJsx = /<[A-Za-z]/.test(src) && /return\s*\(|=>\s*\(|<\//.test(src);
    if (!isUi && rendersJsx && !/from ['"]@\/components\/ui['"]|from ['"]\.\/?(core|index)['"]/.test(src)) noUi.push(r);
    for (const c of usedClasses(src)) if (legacyOnly.has(c)) (legacyUse[c] ??= []).includes(r) || legacyUse[c].push(r);

    if (!isUi) {
      for (const m of src.matchAll(/<button\b[^>]*?className=["'{]([^"'}]*)/g)) patterns.button.add(m[1].trim().split(/\s+/).slice(0, 2).join(' '));
      for (const m of src.matchAll(/<table\b[^>]*?className=["'{]([^"'}]*)/g)) patterns.table.add(m[1].trim().split(/\s+/)[0]);
      rawEls.button += (src.match(/<button\b/g) || []).length;
      rawEls.table += (src.match(/<table\b/g) || []).length;
      rawEls.select += (src.match(/<select\b/g) || []).length;
      rawEls.dialog += (src.match(/<dialog\b|role=["']dialog["']/g) || []).length;
      // (?<![-\w]) so a system class (n-modal, n-empty, n-badge) is not taken for a legacy one.
      if (/className=["'][^"']*(?<![-\w])(modal|dlg)(?![-\w])/.test(src)) patterns.dialog.add('legacy .modal');
      if (/role=["']dialog["']/.test(src)) patterns.dialog.add('hand-made role=dialog');
      for (const m of src.matchAll(/className=["']([^"']*(?<![-\w])(chip|pill|tag|status|badge)(?![-\w])[^"']*)["']/g)) patterns.badge.add('legacy .' + m[2]);
      for (const m of src.matchAll(/className=["']([^"']*(?<![-\w])(empty|none)(?![-\w])[^"']*)["']/g)) patterns.empty.add('legacy .' + m[2]);
    }
    if (/<DataTable\b/.test(src)) patterns.table.add('DataTable');
    if (/<ServerTable\b/.test(src)) patterns.table.add('ServerTable');
    if (/<(Drawer)\b/.test(src)) patterns.dialog.add('Drawer');
    if (/<(Dialog)\b/.test(src)) patterns.dialog.add('Dialog');
    if (/<(Confirm)\b/.test(src)) patterns.dialog.add('Confirm');
    if (/<Badge\b/.test(src)) patterns.badge.add('Badge');
    if (/<Empty\b/.test(src)) patterns.empty.add('Empty');
    if (/<Button\b/.test(src)) patterns.button.add('Button');
  }

  // Colours and px font sizes in stylesheets other than tokens.css.
  const cssColors: string[] = [];
  const cssPx: string[] = [];
  for (const f of css) {
    const r = rel(f);
    if (r === 'app/styles/tokens.css') continue;
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of src.matchAll(COLOR_RE)) cssColors.push(`${r}:${src.slice(0, m.index!).split('\n').length}`);
    for (const m of src.matchAll(/font(?:-size)?:[^;]*?\b\d+(?:\.\d+)?px/g)) cssPx.push(`${r}:${src.slice(0, m.index!).split('\n').length}`);
  }

  const legacyLines = legacyCss ? legacyCss.split('\n').length : 0;
  return {
    date: new Date().toISOString().slice(0, 10),
    legacyCssLines: legacyLines,
    legacyClassesDefined: legacyOnly.size,
    legacyClassesStillUsed: Object.keys(legacyUse).length,
    filesUsingLegacyClasses: new Set(Object.values(legacyUse).flat()).size,
    inlineStyles: inline.length,
    hardcodedColors: { tsx: colors.length, css: cssColors.length, total: colors.length + cssColors.length },
    pxFontSizes: { tsx: pxFonts.length, css: cssPx.length, total: pxFonts.length + cssPx.length },
    filesNotUsingUi: noUi.length,
    browserDialogs: browserDialogs.length,
    rawElementsOutsideUi: rawEls,
    distinctPatterns: Object.fromEntries(Object.entries(patterns).map(([k, v]) => [k, v.size])),
    patternNames: Object.fromEntries(Object.entries(patterns).map(([k, v]) => [k, [...v].sort()])),
    detail: { inline, colors, cssColors, pxFonts, cssPx, noUi, legacyUse, browserDialogs },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = metrics();
  const i = process.argv.indexOf('--write');
  if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify(m, null, 2) + '\n');
  const { detail, patternNames, ...summary } = m;
  console.log(JSON.stringify({ ...summary, patternNames }, null, 2));
}
