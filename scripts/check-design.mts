/**
 * Keeps every page on the design system (DESIGN.md). Fails on:
 *   inline-style   style={{…}} that sets anything but a CSS custom property ('--w': …), or
 *                  style={name} (a style object held in a variable can't be checked)
 *   style-tag      a <style> element in a page or component
 *   color          a hex/rgb/hsl colour outside app/styles/tokens.css (an anchor or id like
 *                  href="#add" is not a colour; a quoted "#ff0000" is)
 *   px-font        a font size that is not a token (px, rem, em or a bare number) outside
 *                  app/styles/tokens.css
 *   fixed-width    a width/max-width/min-width of 200px or more in a stylesheet, outside tokens.css
 *   css-file       a stylesheet anywhere in the repository other than tokens.css, legacy.css,
 *                  system.css and globals.css (or any CSS module)
 *   legacy-class   a class only legacy.css defines
 *   raw-button / raw-table / raw-dialog / raw-select
 *   raw-tabs       tab or segmented-control markup made by hand (role="tab" / "tablist", or the n-tab, n-tabs,
 *                  n-seg, n-pill classes) outside components/ui: only Tabs, TabLinks, Seg and Pills draw them,
 *                  so every tab row has one selected look (owner, Nov 19 2026; the shell's module tabs excepted)
 *                  <button>, <table>, <dialog>/role="dialog" or a <select> without .n-select outside components/ui
 *   browser-dialog window.alert / confirm / prompt
 *   uppercase      an uppercase, letter-spaced label (text-transform: uppercase in CSS, or uppercase class)
 *   mono-outside-cell  a monospace font class (.n-mono, .n-num, any single class system.css draws in
 *                  --font-mono) outside a table cell or column, or a --font-mono rule in a stylesheet that
 *                  is not for a table's cells: monospace is for table columns only (the owner, Nov 18 2026)
 *   arrow-space    an arrow "→" with no space before it in text ("Close it→"), or a CSS arrow that
 *                  relies on a leading space in `content` (a flex box drops it) instead of a margin
 *   jsx-escape     a \u escape in a JSX attribute string (label="a\u00a0b" shows the backslash)
 *   gallery        a component exported by components/ui that the /design gallery doesn't show
 *   template       a page.tsx not built on a page template (<Page template>, AuthLayout, Standalone, or a redirect)
 *   setup-page     a Setup page (any app/…/setup/page.tsx, and Insurance's /manage) not built on <SetupPage>
 *                  (components/ui/Setup.tsx; owner, Dec 15 2026: "Make all setup pages match"). The pages not
 *                  moved yet are listed in scripts/setup-pages-allowlist.json, which only shrinks.
 *   legacy-grew    app/styles/legacy.css longer than at the base
 *   allowlist-grew scripts/design-allowlist.json larger than at the base
 *
 * What is legitimately left over is in scripts/design-allowlist.json as counts per rule and
 * file. The allowlist may only shrink: the check fails if a count rises or a file is added
 * compared with the base: DESIGN_BASE_REF when set (the check fails if it can't be read), else
 * the point this branch left origin/main (git merge-base). Never HEAD, which would compare the
 * allowlist with itself. The base used is printed.
 *
 *   npm run check:design             check
 *   npm run check:design -- --update rewrite the allowlist to what is left (only ever smaller)
 *   npm run check:design -- --files app/policies   list every finding under a path, allowlisted or not
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { walk, rel, cssClasses, usedClasses, COLOR_RE } from './design-metrics.mts';

const ts = createRequire(import.meta.url)('typescript');

const ROOT = process.cwd();
const ALLOW = 'scripts/design-allowlist.json';
const SETUP_ALLOW = 'scripts/setup-pages-allowlist.json';
/** Setup pages that are not under a /setup folder. */
const SETUP_ALSO = ['app/manage/page.tsx'];
const STYLES = new Set(['app/styles/tokens.css', 'app/styles/legacy.css', 'app/styles/system.css', 'app/globals.css']);
type Finding = { rule: string; file: string; line: number; what: string };

const has = (k: string) => process.argv.includes(k);
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const lineOf = (src: string, idx: number) => src.slice(0, idx).split('\n').length;

/** Every style={{ … }} object literal, with the text inside its braces. */
function styleObjects(src: string): Array<{ idx: number; body: string }> {
  const out: Array<{ idx: number; body: string }> = [];
  let i = src.indexOf('style={{');
  while (i >= 0) {
    let depth = 0, j = i + 7;
    for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}') { depth--; if (depth === 0) break; } }
    out.push({ idx: i, body: src.slice(i + 8, j - 1) });
    i = src.indexOf('style={{', j);
  }
  return out;
}
/** True when a style object sets only custom properties: data-driven values the CSS reads. */
const onlyCustomProps = (body: string) => {
  const keys = [...body.matchAll(/(?:^|,)\s*(['"]?)([-\w]+)\1\s*:/g)].map((m) => m[2]);
  const spreads = /\.\.\./.test(body);
  return keys.length > 0 && !spreads && keys.every((k) => k.startsWith('--'));
};

/**
 * The source with every comment blanked (line numbers kept), found by the TypeScript parser so a
 * string like accept="image/*" is never taken for the start of a comment. A regex stripper hid
 * 200 lines of RecsView.tsx behind that string, raw table and all (review VER-01).
 */
export function stripComments(src: string, file = 'x.tsx'): string {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = src.split('');
  const blank = (a: number, b: number) => { for (let i = a; i < b; i++) if (out[i] !== '\n') out[i] = ' '; };
  const seen = new Set<number>();
  const comments = (pos: number) => {
    if (seen.has(pos)) return; seen.add(pos);
    for (const c of ts.getLeadingCommentRanges(src, pos) ?? []) blank(c.pos, c.end);
    for (const c of ts.getTrailingCommentRanges(src, pos) ?? []) blank(c.pos, c.end);
  };
  const visit = (n: any) => {
    // {/* a JSX comment */}: an expression container holding nothing but the comment.
    if (n.kind === ts.SyntaxKind.JsxExpression && !n.expression) { blank(n.getStart(sf) + 1, n.end - 1); return; }
    if (n.kind === ts.SyntaxKind.JsxText) return; // text on the page, never a comment
    comments(n.pos); comments(n.end);
    for (const c of n.getChildren(sf)) visit(c);
  };
  visit(sf);
  return out.join('');
}

/** A '#abc' that is an anchor, an id or a URL fragment rather than a colour. */
const notColour = (src: string, idx: number) => {
  const before = src.slice(Math.max(0, idx - 40), idx);
  // themeColor is the browser's own bar colour in the page's <meta>; it can't read a CSS token.
  return /(?<![\w-])(?:href|to|id|htmlFor|aria-[a-z]+|hash|target|themeColor)\s*[=:]\s*\{?\s*[`'"]$/.test(before) || /url\(\s*$/.test(before);
};

/**
 * Checks read from the parsed source, so a comment, a type or an import never counts:
 *   mono-outside-cell  a monospace class in a className outside a table cell (<td>/<th>), a DataTable
 *                      column ({ key, label, className }), or a cell's render/show function;
 *   arrow-space        "→" straight after a character that is not a space, in shown text;
 *   jsx-escape         a \u escape in a JSX attribute string, which JSX does not read (it shows as typed).
 */
export function textChecks(src: string, file: string, monoClasses: Set<string>): Finding[] {
  const out: Finding[] = [];
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const K = ts.SyntaxKind;
  const at = (n: any) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const inCell = (n: any) => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) { const tag = (ts.isJsxElement(p) ? p.openingElement : p).tagName.getText(sf); if (tag === 'td' || tag === 'th') return true; }
      if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && ['render', 'show'].includes(p.name?.getText(sf))) return true;
      if (ts.isObjectLiteralExpression(p) && ['key', 'label'].every((k) => p.properties.some((q: any) => q.name?.getText(sf) === k))) return true;
    }
    return false;
  };
  const visit = (n: any) => {
    const k = n.kind;
    const isStr = k === K.StringLiteral || k === K.NoSubstitutionTemplateLiteral || k === K.TemplateHead || k === K.TemplateMiddle || k === K.TemplateTail;
    if (isStr || k === K.JsxText) {
      const raw = k === K.JsxText ? src.slice(n.pos, n.end) : n.getText(sf);
      const imported = n.parent && (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent) || ts.isLiteralTypeNode?.(n.parent));
      if (!imported) {
        // A class token that draws in monospace, outside a table cell.
        if (monoClasses.size && isStr) {
          const toks = raw.replace(/[`'"${}]/g, ' ').split(/\s+/);
          const hit = toks.find((t: string) => monoClasses.has(t));
          if (hit && !inCell(n)) out.push({ rule: 'mono-outside-cell', file, line: at(n), what: `${hit} outside a table cell: use n-tabular` });
        }
        // An arrow straight after a character that is not a space (a string may start with one).
        const text = raw.replace(/\\u2192/g, '→');
        for (let i = text.indexOf('→'); i >= 0; i = text.indexOf('→', i + 1)) {
          const before = text[i - 1];
          if (before === undefined || /\s/.test(before) || (isStr && i === 1 && /[`'"}]/.test(before)) || (k === K.JsxText && i === 0)) continue;
          if (/&nbsp;$/.test(text.slice(0, i)) || /\\u00a0$/.test(text.slice(0, i))) continue;
          out.push({ rule: 'arrow-space', file, line: at(n), what: `"${text.slice(Math.max(0, i - 12), i + 1).trim()}": a space before the arrow` });
        }
      }
      // JSX does not read escapes in an attribute string.
      if (k === K.StringLiteral && n.parent && ts.isJsxAttribute(n.parent) && /\\u[0-9a-fA-F]{4}/.test(raw)) out.push({ rule: 'jsx-escape', file, line: at(n), what: `${n.parent.name.getText(sf)}=${raw.slice(0, 30)}: use &nbsp; or {'\\u00a0'}` });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

export function scan(): Finding[] {
  const f: Finding[] = [];
  const tsx = [...walk(join(ROOT, 'app'), ['.tsx', '.ts']), ...walk(join(ROOT, 'components'), ['.tsx', '.ts'])]
    .filter((p) => !p.includes('/api/'));
  // Every stylesheet in the repository, not only under app/ and components/ (walk skips
  // node_modules and dot-folders such as .next).
  const allCss = walk(ROOT, ['.css', '.scss', '.sass', '.less']);
  // legacy.css is gone once the last pre-system rule is; then nothing is a legacy class.
  const legacyCss = existsSync('app/styles/legacy.css') ? readFileSync('app/styles/legacy.css', 'utf8') : '';
  const legacy = cssClasses(legacyCss), system = cssClasses(readFileSync('app/styles/system.css', 'utf8'));
  const legacyOnly = new Set([...legacy].filter((c) => !system.has(c)));

  for (const p of allCss) {
    const r = rel(p);
    if (!STYLES.has(r) || /\.module\./.test(r)) { f.push({ rule: 'css-file', file: r, line: 1, what: 'a stylesheet outside the system' }); continue; }
    if (r === 'app/styles/tokens.css') continue;
    // Blank out comments, keeping line numbers.
    const src = readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of src.matchAll(COLOR_RE)) f.push({ rule: 'color', file: r, line: lineOf(src, m.index!), what: m[0] });
    // A font size is a token: font-size: var(--text-…). A number in px, rem, em or % is not.
    // In the font shorthand the weight and line height are bare numbers, so there only a unit counts.
    for (const m of src.matchAll(/(?<![-\w])font(-size)?\s*:\s*([^;{}]*)/g)) {
      const v = m[2].replace(/var\([^)]*\)/g, '').trim();
      const bad = m[1] ? !/^(inherit|initial|unset|revert)?$/.test(v) : /\d(?:\.\d+)?(?:px|rem|em|pt|vw|vh)\b/.test(v);
      if (bad) f.push({ rule: 'px-font', file: r, line: lineOf(src, m.index!), what: m[0].trim() });
    }
    // A breakpoint (@media / @container) is not a fixed width; only declarations are.
    const decls = src.replace(/@(media|container)[^{]*\{/g, (q) => q.replace(/[^\n{]/g, ' '));
    for (const m of decls.matchAll(/(?<![-\w])(?:min-|max-)?width\s*:\s*(\d{3,})px/g)) if (+m[1] >= 200) f.push({ rule: 'fixed-width', file: r, line: lineOf(src, m.index!), what: m[0] });
    for (const m of src.matchAll(/\{[^{}]*text-transform\s*:\s*uppercase[^{}]*\}/g)) f.push({ rule: 'uppercase', file: r, line: lineOf(src, m.index!), what: 'text-transform: uppercase' });
    // Monospace only for a table's cells. A rule that draws in --font-mono must be for table cells
    // (td, th, .n-table), the raw-record block (.n-json), or be a bare utility class whose uses in the
    // pages are checked below (.n-mono, .n-num).
    for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/var\(--font-mono\)/.test(m[2])) continue;
      const sels = m[1].replace(/@[^{]*$/, '').split(',').map((x) => x.trim()).filter(Boolean);
      const bad = sels.filter((sel) => !/(^|[\s>+~(])(td|th)\b|\.n-table\b|\.n-json\b/.test(sel) && !/^\.n-[\w-]+$/.test(sel));
      if (bad.length) f.push({ rule: 'mono-outside-cell', file: r, line: lineOf(src, m.index! + m[0].length - m[0].trimStart().length), what: `${bad[0]}: monospace outside a table's cells` });
    }
    // An arrow drawn by CSS keeps its space with a margin: a leading space in `content` is dropped
    // when the element is a flex box ("Close it→" on a phone).
    for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const c = m[2].match(/content\s*:\s*(['"])((?:\\.|(?!\1).)*)\1/);
      if (!c || !/\\2192|→/.test(c[2])) continue;
      const lead = /^(\s|\\0*20\s?|\\0*a0\s?)+(\\2192|→)/i.test(c[2]);
      const margin = /margin(-inline-start|-left)?\s*:/.test(m[2]);
      if (lead || !margin) f.push({ rule: 'arrow-space', file: r, line: lineOf(src, m.index! + m[0].length - m[0].trimStart().length), what: `${m[1].trim()}: give the arrow margin-inline-start, not a leading space` });
    }
  }
  // Classes system.css draws in monospace on their own (.n-mono, .n-num): checked where pages use them.
  const sysCss = readFileSync('app/styles/system.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const monoClasses = new Set<string>();
  for (const m of sysCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/var\(--font-mono\)/.test(m[2])) for (const sel of m[1].split(',')) { const k = sel.trim().match(/^\.(n-[\w-]+)$/); if (k && k[1] !== 'n-json') monoClasses.add(k[1]); } // .n-json: a raw record, shown as code

  for (const p of tsx) {
    const r = rel(p);
    const src = readFileSync(p, 'utf8');
    const ui = r.startsWith('components/ui/');
    // Raw elements, colours and styles are looked for in code only: a comment that names
    // <select> or #fff is not one.
    const code = stripComments(src, r);
    for (const s of styleObjects(code)) if (!onlyCustomProps(s.body)) f.push({ rule: 'inline-style', file: r, line: lineOf(src, s.idx), what: s.body.trim().slice(0, 60) });
    // style={sx}: the object is somewhere else, so nothing above can see what it sets. Only the
    // system's own parts may pass a style prop through.
    if (!ui) for (const m of code.matchAll(/\bstyle=\{(?!\{)\s*([^}]*)\}/g)) f.push({ rule: 'inline-style', file: r, line: lineOf(src, m.index!), what: `style={${m[1].trim().slice(0, 40)}}` });
    for (const m of code.matchAll(/<style\b/g)) f.push({ rule: 'style-tag', file: r, line: lineOf(src, m.index!), what: '<style>' });
    for (const m of code.matchAll(COLOR_RE)) {
      if (m[0].startsWith('#')) {
        if (!/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(m[0])) continue; // #main, #add-tenant…
        if (notColour(code, m.index!)) continue;
        // A word that happens to be hex (#add, #bed, #face) is a colour only inside a quote on its own.
        if (!/^[`'"]$/.test(code[m.index! - 1] ?? '') && /[a-f]/i.test(m[0].slice(1)) && !/[\s:(,]/.test(code[m.index! - 1] ?? '')) continue;
      }
      f.push({ rule: 'color', file: r, line: lineOf(src, m.index!), what: m[0] });
    }
    for (const m of code.matchAll(/fontSize\s*:\s*(?!['"]?var\()['"`]?[\d.]+/g)) f.push({ rule: 'px-font', file: r, line: lineOf(src, m.index!), what: m[0] });
    for (const m of src.matchAll(/\bwindow\.(alert|confirm|prompt)\s*\(|(?<![.\w])(alert|confirm|prompt)\s*\(\s*['"`]/g)) f.push({ rule: 'browser-dialog', file: r, line: lineOf(src, m.index!), what: m[0] });
    for (const c of new Set(usedClasses(src))) {
      if (legacyOnly.has(c)) f.push({ rule: 'legacy-class', file: r, line: lineOf(src, src.search(new RegExp(`["'\` ]${c.replace(/-/g, '\\-')}["'\` ]`)) ), what: c });
      if (c === 'uppercase') f.push({ rule: 'uppercase', file: r, line: 1, what: 'uppercase class' });
    }
    for (const x of textChecks(src, r, monoClasses)) f.push(x);
    if (!ui) {
      for (const m of code.matchAll(/<button\b/g)) f.push({ rule: 'raw-button', file: r, line: lineOf(src, m.index!), what: '<button>' });
      for (const m of code.matchAll(/<table\b/g)) f.push({ rule: 'raw-table', file: r, line: lineOf(src, m.index!), what: '<table>' });
      for (const m of code.matchAll(/<dialog\b|role=["']dialog["']/g)) f.push({ rule: 'raw-dialog', file: r, line: lineOf(src, m.index!), what: m[0] });
      for (const m of code.matchAll(/<select\b([^>]*)>/g)) if (!/n-select/.test(m[1])) f.push({ rule: 'raw-select', file: r, line: lineOf(src, m.index!), what: '<select> without .n-select' });
      // Tabs and segmented choices only from the system (Tabs, TabLinks, Seg, Pills): one selected look everywhere.
      // A panel (role="tabpanel") is the page's own content and is fine; the shell's module tabs are the shell's.
      if (r !== 'components/TopBar.tsx') {
        for (const m of code.matchAll(/role=["'{`]*(tab|tablist)["'}`]/g)) f.push({ rule: 'raw-tabs', file: r, line: lineOf(src, m.index!), what: `role="${m[1]}"` });
        for (const m of code.matchAll(/className=[^>]*?\b(n-(?:tabs?|seg|pills?|modtab))(?![-\w])/g)) f.push({ rule: 'raw-tabs', file: r, line: lineOf(src, m.index!), what: m[1] });
      }
    }
  }

  // Every component the system exports is shown on /design.
  const index = readFileSync('components/ui/index.ts', 'utf8');
  const gallery = ['app/design/DesignGallery.tsx', 'app/design/templates/[template]/TemplateExample.tsx'].filter(existsSync).map((p) => readFileSync(p, 'utf8')).join('\n');
  const coreSrc = readFileSync('components/ui/core.tsx', 'utf8');
  const names = new Set<string>();
  for (const m of index.matchAll(/export \{([^}]*)\}/g)) for (const n of m[1].split(',')) { const k = n.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!; if (!/^type\b/.test(n.trim())) names.add(k); }
  for (const m of coreSrc.matchAll(/export function ([A-Z]\w*)/g)) names.add(m[1]);
  for (const n of names) if (/^[A-Z]/.test(n) && !new RegExp(`<${n}\\b|\\b${n}\\b[^\\n]*\\(`).test(gallery)) f.push({ rule: 'gallery', file: 'components/ui/index.ts', line: 1, what: `${n} is not shown on /design` });

  // Every page is built on a template: its own file or a file it imports in the same folder says so.
  for (const p of walk(join(ROOT, 'app'), ['.tsx']).filter((x) => x.endsWith('/page.tsx'))) {
    const r = rel(p);
    const dir = r.replace(/\/page\.tsx$/, '');
    let text = readFileSync(p, 'utf8');
    for (const m of text.matchAll(/from ['"]\.\/([^'"]+)['"]/g)) for (const ext of ['.tsx', '.ts', '/index.tsx']) if (existsSync(`${dir}/${m[1]}${ext}`)) text += readFileSync(`${dir}/${m[1]}${ext}`, 'utf8');
    for (const m of text.matchAll(/from ['"]@\/(components\/[^'"]+)['"]/g)) for (const ext of ['.tsx', '/index.tsx']) if (existsSync(`${m[1]}${ext}`) && !m[1].startsWith('components/ui')) text += readFileSync(`${m[1]}${ext}`, 'utf8');
    const ok = /<Page\b[^>]*\btemplate=|<SetupPage\b/.test(text) || /<AuthLayout\b|<Standalone\b|<TemplateExample\b|<DesignGallery\b/.test(text) || /^\s*(return\s+)?(redirect|notFound|permanentRedirect)\(/m.test(readFileSync(p, 'utf8')) && !/<Page\b/.test(text);
    if (!ok) f.push({ rule: 'template', file: r, line: 1, what: 'no <Page template="…">' });
    // A Setup page is built on SetupPage, unless it only sends people on (Payroll's old setup tabs).
    const own = readFileSync(p, 'utf8');
    const isSetup = /\/setup\/page\.tsx$/.test(r) || SETUP_ALSO.includes(r);
    const sendsOn = /^\s*(return\s+)?(redirect|permanentRedirect)\(/m.test(own) && !/<\w/.test(own.replace(/<[A-Z]\w*\s*\/?>(?=\s*[;)])/g, ''));
    if (isSetup && !sendsOn && !/<SetupPage\b/.test(text)) f.push({ rule: 'setup-page', file: r, line: 1, what: 'a Setup page not built on <SetupPage> (components/ui/Setup.tsx)' });
  }
  return f;
}

type Allow = { legacyCssLines: number; rules: Record<string, Record<string, number>> };
const count = (fs: Finding[]): Allow['rules'] => {
  const out: Allow['rules'] = {};
  for (const x of fs) { (out[x.rule] ??= {}); out[x.rule][x.file] = (out[x.rule][x.file] ?? 0) + 1; }
  for (const k of Object.keys(out)) out[k] = Object.fromEntries(Object.entries(out[k]).sort());
  return Object.fromEntries(Object.entries(out).sort());
};
/**
 * The ref the allowlist is compared with. DESIGN_BASE_REF when set, and it must be readable: a
 * mistyped or unfetched base fails rather than quietly comparing the allowlist with itself (VER-03).
 * Without it, the commit this branch left origin/main at. Never HEAD.
 */
function baseRef(): { ref: string | null; why: string } {
  const set = process.env.DESIGN_BASE_REF;
  const ok = (r: string) => { try { execFileSync('git', ['rev-parse', '--verify', '--quiet', `${r}^{commit}`], { stdio: 'ignore' }); return true; } catch { return false; } };
  if (set) {
    if (!ok(set)) { console.error(`check:design: DESIGN_BASE_REF=${set} can't be read (fetch it, or fix the name).`); process.exit(1); }
    return { ref: set, why: `DESIGN_BASE_REF=${set}` };
  }
  try {
    const mb = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (mb) return { ref: mb, why: `where this branch left origin/main (${mb.slice(0, 7)})` };
  } catch { /* no origin/main here */ }
  return { ref: null, why: 'no base: set DESIGN_BASE_REF or fetch origin/main' };
}
function atBase<T>(ref: string | null, path: string): T | null {
  if (!ref) return null;
  try { return JSON.parse(execFileSync('git', ['show', `${ref}:${path}`], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()); } catch { return null; }
}
function legacyAt(ref: string | null): number | null {
  if (!ref) return null;
  try { return execFileSync('git', ['show', `${ref}:app/styles/legacy.css`], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n').length; } catch { return null; }
}

function main() {
  const all = scan();
  /* The Setup pages not moved yet have their own list (it started after the design allowlist, so a
     page on it is not a new finding); it only shrinks, like the design allowlist. */
  const setupAllowed: string[] = existsSync(SETUP_ALLOW) ? JSON.parse(readFileSync(SETUP_ALLOW, 'utf8')).pages : [];
  const setupLeft = all.filter((x) => x.rule === 'setup-page').map((x) => x.file);
  const findings = all.filter((x) => x.rule !== 'setup-page' || !setupAllowed.includes(x.file));
  const legacyLines = existsSync('app/styles/legacy.css') ? readFileSync('app/styles/legacy.css', 'utf8').split('\n').length : 0;
  const now: Allow = { legacyCssLines: legacyLines, rules: count(findings) };

  const only = arg('--files');
  if (only) {
    for (const x of findings.filter((x) => x.file.startsWith(only))) console.log(`${x.file}:${x.line}  ${x.rule}  ${x.what}`);
    return;
  }
  const allow: Allow = existsSync(ALLOW) ? JSON.parse(readFileSync(ALLOW, 'utf8')) : { legacyCssLines: Infinity, rules: {} };
  if (has('--update') || has('--init')) {
    // Shrink only: keep the smaller of what is allowed and what is left (init writes what is left).
    const next: Allow = { legacyCssLines: legacyLines, rules: {} };
    for (const [rule, files] of Object.entries(now.rules)) for (const [file, n] of Object.entries(files)) {
      const was = allow.rules[rule]?.[file];
      const keep = has('--init') ? n : Math.min(n, was ?? 0);
      if (keep > 0) (next.rules[rule] ??= {})[file] = keep;
    }
    writeFileSync(ALLOW, JSON.stringify(next, null, 2) + '\n');
    console.log(`wrote ${ALLOW}`);
  }

  const problems: string[] = [];
  const allowed = existsSync(ALLOW) ? (JSON.parse(readFileSync(ALLOW, 'utf8')) as Allow) : allow;
  for (const [rule, files] of Object.entries(now.rules)) for (const [file, n] of Object.entries(files)) {
    const ok = allowed.rules[rule]?.[file] ?? 0;
    if (n > ok) {
      const list = findings.filter((x) => x.rule === rule && x.file === file).slice(0, 6).map((x) => `    ${file}:${x.line}  ${x.what}`).join('\n');
      problems.push(`${rule}: ${file} has ${n}${ok ? ` (allowed ${ok})` : ''}\n${list}`);
    }
  }
  if (legacyLines > allowed.legacyCssLines) problems.push(`legacy-grew: app/styles/legacy.css has ${legacyLines} lines (allowed ${allowed.legacyCssLines})`);
  const { ref, why } = baseRef();
  const base = atBase<Allow>(ref, ALLOW);
  console.log(`Base for "only shrinks": ${why}${ref && !base ? ' (it has no allowlist yet, so growth is not checked against it)' : ''}.`);
  if (base) {
    for (const [rule, files] of Object.entries(allowed.rules)) for (const [file, n] of Object.entries(files)) {
      const was = base.rules[rule]?.[file] ?? 0;
      if (n > was) problems.push(`allowlist-grew: ${rule} ${file} ${was} → ${n}. Fix the page instead; the allowlist only shrinks.`);
    }
    if (allowed.legacyCssLines > base.legacyCssLines) problems.push(`allowlist-grew: legacyCssLines ${base.legacyCssLines} → ${allowed.legacyCssLines}`);
  }
  const setupBase = atBase<{ pages: string[] }>(ref, SETUP_ALLOW);
  if (setupBase) for (const pg of setupAllowed) if (!setupBase.pages.includes(pg)) problems.push(`allowlist-grew: ${SETUP_ALLOW} adds ${pg}. Build it on <SetupPage> instead; the list only shrinks.`);
  const setupStale = setupAllowed.filter((pg) => !setupLeft.includes(pg));
  if (setupStale.length) console.log(`Setup pages now on <SetupPage>: take them off ${SETUP_ALLOW}:\n  ${setupStale.join('\n  ')}`);
  const baseLegacy = legacyAt(ref);
  if (baseLegacy != null && legacyLines > baseLegacy) problems.push(`legacy-grew: app/styles/legacy.css ${baseLegacy} → ${legacyLines} lines. Nothing new goes in legacy.css.`);

  const stale = Object.entries(allowed.rules).flatMap(([rule, files]) => Object.entries(files)
    .filter(([file, n]) => (now.rules[rule]?.[file] ?? 0) < n).map(([file, n]) => `${rule} ${file} ${n} → ${now.rules[rule]?.[file] ?? 0}`));
  const left = Object.values(now.rules).reduce((a, fs) => a + Object.values(fs).reduce((x, y) => x + y, 0), 0);
  if (stale.length) console.log(`The allowlist can shrink (run npm run check:design -- --update):\n  ${stale.slice(0, 12).join('\n  ')}${stale.length > 12 ? `\n  … ${stale.length - 12} more` : ''}`);
  if (problems.length) {
    console.error(`\ncheck:design failed (${problems.length}):\n\n${problems.join('\n\n')}\n\nSee DESIGN.md. Build from components/ui and the n- classes; add what is missing to the system and /design first.`);
    process.exit(1);
  }
  console.log(`check:design passed. ${left} allowlisted findings left; legacy.css ${legacyLines} lines.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
