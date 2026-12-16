/**
 * Loads pages at the seven audit widths and checks the layout rules in DESIGN.md:
 *   - the page never scrolls sideways;
 *   - on a desk or wider the header spans the window, and the page never passes --content-max and sits
 *     centred right of the module menu, its narrower cards and tables centred in it;
 *   - a side column is never wider than the main column beside it;
 *   - nothing spills out of the window;
 *   - a record's own column keeps its width from 1280: 560px for a Detail or Flow record, 380px for
 *     the chosen record in a Split (a panel beside its list);
 *   - a working row is never stretched: a table row with six columns or fewer, or a list row,
 *     keeps its first and last cell within 1,400px of each other, so a link never sits a screen
 *     away from the title it belongs to;
 *   - nothing fixed (an overlay, a bar) covers more than half the window unless it is a dialog;
 *   - the page loaded: no status of 400 or more, no error or not-found page (data-page-state),
 *     and no redirect away from the address asked for, unless the page is meant to be one.
 * And, because the owner reads the portal on an Android phone with larger text (Nov 18, 2026),
 * on real phone emulation (Pixel 7, iPhone 14) at 360, 390 and 430 at text 100% and 160%:
 *   - no text is clipped: cut off by a box that hides its overflow, or ellipsised;
 *   - the page is never laid out wider than the phone (a phone then zooms out), and nothing visible
 *     sits partly outside the window, at the left or the right, or sticks out of the card it is in;
 *   - no line starts with the separator "·" (it stays at the end of the line before);
 *   - no part of the system inherits a right or centred alignment from where it is mounted;
 *   - no monospace outside a table's cells (headline figures use the body font, tabular digits);
 *   - a figure rail or a row of key figures never leaves one figure alone in half a row;
 *   - every marker carries a shape that says what it means (never a plain dot);
 *   - the phone's tab bar never covers the end of the page;
 *   - a <Menu> (a record's Actions, a row's "⋯") opens wholly on screen (rule 15: the first few on
 *     the page are opened and shut again with Escape; no item is chosen).
 * Larger text is the Android setting's effect on this portal: every type token (--text-*,
 * --fig-*, all in px) is scaled, so text grows while the window keeps its width.
 * It saves a screenshot of every page at every width for review.
 *
 *   npm run check:layout                         # /design and the signed-out pages, on a local server
 *   npm run check:layout -- --base https://…     # another server
 *   npm run check:layout -- --signed-in          # also every page behind sign-in (needs
 *                                                # PORTAL_TEST_EMAIL / PORTAL_TEST_PASSWORD)
 *   --out <dir>    where screenshots and results.json go (default .layout-shots/, ignored by git)
 *   --only <a,b>   just these paths
 *   --templates    sign in, but check only /design and its template examples
 *   --report       measure and save, but never fail (used for the audit's before/after numbers)
 *   --no-shots     measure only
 *   --widths <a,b> just these widths (default all seven)
 *   --sweep        every phone run: Pixel 7 and iPhone 14 at 360, 390 and 430, text 100/130/160%
 *   --text <a,b>   just these text sizes (percent)
 *   --part k/n     the k-th of n equal shares of the pages, to run a long check in parallel
 *   --budget-min <m>  fail before loading anything if the run is estimated to take longer than <m>
 *                  minutes (pages x widths x text sizes at SECONDS_PER_CHECK each), naming the pages
 *   --select-file <scope.json>  signed in, only the pages scripts/layout-scope.mts picked for a pull
 *                  request (its "pages", written as in SIGNED_IN_PAGES), each printed with its reason
 *
 * Read-only: it only loads pages, and opens menus without choosing anything in them. On a live server it signs in as the test account.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

export const WIDTHS = [390, 768, 1280, 1440, 1920, 2560, 2752, 3840, 5120];
/** Phones, emulated by name (touch, mobile viewport, user agent) at the widths people hold them. */
export const PHONE_WIDTHS = [360, 390, 430];
export const TEXT_SIZES = [100, 160];
export const SWEEP_TEXT_SIZES = [100, 130, 160];
type Run = { width: number; device: string | null; texts: number[] };
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const has = (k: string) => process.argv.includes(k);

const BASE = (arg('--base') ?? process.env.LAYOUT_BASE ?? 'http://localhost:3000').replace(/\/$/, '');
const OUT = arg('--out') ?? '.layout-shots';
const REPORT = has('--report');
const SHOTS = !has('--no-shots');

// Load .env.local for the test account when it is there (never committed).
if (existsSync('.env.local')) {
  for (const l of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

/** Pages anyone can reach, checked on every pull request. */
export const TEMPLATE_PAGES = ['list', 'detail', 'beside', 'dashboard', 'flow', 'form', 'setup', 'reading'].map((t) => `/design/templates/${t}`);
// /design is behind sign-in: signed out it redirects to /login, so it is checked signed in only
// (VER-05). The "not-a-real" links are meant to show their own expired or not-found page.
export const PUBLIC_PAGES = ['/login', '/reset', '/join/not-a-real-invite', '/reset/not-a-real-link', '/approve/not-a-real-link', '/welcome', '/auth/complete'];
/** Pages that are meant to end somewhere else or show "not found"; anything else that does fails. */
export const EXPECTED: Record<string, { notFound?: boolean; endsAt?: RegExp }> = {
  '/approve/not-a-real-link': { notFound: true },
  '/not-a-page': { notFound: true },
  // Signed out, these two send the visitor on: /welcome and /auth/complete finish a sign-in.
  '/welcome': { endsAt: /^\/(login|welcome)$/ },
  '/auth/complete': { endsAt: /^\/(login|auth\/complete|home)$/ },
};

/**
 * Pages behind sign-in. `{first:<list>:<pattern>}` means: open <list> and follow its first
 * link whose address matches <pattern> (a record's detail page).
 * `working` marks a page whose job is a table, queue or dashboard (the 60% rule applies).
 * Reading pages (forms, letters) may keep a measure.
 */
export const SIGNED_IN_PAGES: { path: string; working: boolean }[] = [
  ['/home', 1], ['/insurance', 1], ['/policies', 1], ['{first:/policies:^/policies/[^/]+$}', 1], ['/renewals', 1],
  ['{first:/renewals:^/renewals/[^/]+$}', 1], ['/claims', 1], ['{first:/claims:^/claims/[^/]+$}', 1], ['/recs', 1], ['/analytics?tab=history', 1],
  ['/manage', 1], ['/analytics', 1], ['/changelog', 1],
  ['/payroll', 1], ['/payroll/runs', 1], ['{first:/payroll/runs:^/payroll/runs/[^/]+$}', 1], ['/payroll/insights', 1],
  /* Payroll setup is one page in sections (Nov 23 2026); its old addresses (/codes, /employees, /myctsavings,
     /rent-manager, /diagnostics) only redirect to it, so checking them loaded this same page again five times. */
  ['/payroll/setup', 1], ['/review', 1],
  ['/collections', 1], ['/collections/performance', 1], ['/collections/cases', 1], ['{first:/collections/cases:^/collections/cases/[^/]+$}', 1],
  ['/collections/review', 1], ['/collections/review/preview', 1], ['/collections/letters', 1], ['/collections/court', 1],
  ['{first:/collections/court:^/collections/court/[^/]+$}', 1], ['/collections/payments', 1], ['/collections/setup', 0],
  ['/compliance', 1], ['/compliance/move-outs', 1], ['/compliance/violations', 1],
  ['{first:/compliance/violations:^/compliance/violations/[0-9a-f-]{36}$}', 1], ['/compliance/violations/letters', 1], ['{first:/compliance/violations/letters:^/compliance/violations/letters/[0-9a-f-]{36}$}', 1], ['/compliance/make-ready', 1], ['/compliance/technicians', 1], ['/compliance/setup', 0],
  ['/leasing', 1], ['/leasing/leads', 1], ['{first:/leasing/leads:^/leasing/leads/[^/]+$}', 1], ['/leasing/units', 1], ['/leasing/calendar', 1], ['/leasing/calendar?view=month', 1], ['/leasing/reports', 1], ['/leasing/setup', 0],
  /* Inventory (Dec 10 2026: it had no page here, so no layout check ever measured it). Setup's catalog is a
     register (a table); its billing switches, Rent Manager and Places tabs are forms. The field pages are the
     technicians' phone screens, forms one step at a time. */
  ['/inventory', 1], ['/inventory/purchases', 1], ['{first:/inventory/purchases:^/inventory/purchases/[0-9a-f-]{36}$}', 1], ['/inventory/stock', 1],
  ['/inventory/appliances', 1], ['{first:/inventory/appliances:^/inventory/appliances/[0-9a-f-]{36}$}', 1], ['/inventory/activity', 1],
  ['/inventory/billing', 1], ['{first:/inventory/billing:^/inventory/billing/[0-9a-f-]{36}$}', 1],
  ['/inventory/setup', 1], ['/inventory/setup?tab=billing', 0], ['/inventory/setup?tab=rm', 0], ['/inventory/setup?tab=places', 0],
  ['/inventory/field', 0], ['/inventory/field/take', 0], ['/inventory/field/find', 0], ['/inventory/field/count', 0], ['/inventory/field/mine', 0],
  ['/users', 1], ['/users/permissions', 1], ['/users/properties', 1], ['/account', 0], ['/not-a-page', 0],
].map(([path, w]) => ({ path: path as string, working: w === 1 }));

/** Sub-pages of a pay run, opened from the run found above. */
export const RUN_SUBPAGES = ['exceptions', 'compare', 'packet', 'position-audit', 'rent-manager', 'tubs', 'as-reviewer'];

type Result = { path: string; width: number; device?: string | null; text?: number; ok: boolean; problems: string[]; mainPct: number | null; shot?: string; status?: number };

export async function measure(page: any, working: boolean, width: number) {
  return page.evaluate(({ working, width }: { working: boolean; width: number }) => {
    const problems: string[] = [];
    const doc = document.documentElement;
    /* The interface scales up above 1920 with zoom on the root (tokens.css). Rects come back in screen
       pixels while an element's own client sizes stay in page pixels, so those are multiplied by Z where
       they meet a rect, and a row's length is judged in page pixels (what the 1,400px rule is about). */
    const Z = parseFloat(getComputedStyle(doc).zoom) || 1;
    if (doc.scrollWidth > doc.clientWidth + 1) problems.push(`scrolls sideways (${doc.scrollWidth}px in ${doc.clientWidth}px)`);
    const main = (document.querySelector('.n-main') || document.querySelector('main') || document.body) as HTMLElement;
    // The page's content: the widest direct block inside main (a page capped at a measure shows here).
    const page = (main.querySelector(':scope > .n-page, :scope > * > .n-page') as HTMLElement) || main;
    const r = page.getBoundingClientRect();
    let contentW = r.width;
    // Content that is a single narrow column inside a wide page counts at its own width.
    const kids = [...page.children].filter((k) => (k as HTMLElement).offsetParent !== null) as HTMLElement[];
    if (kids.length) contentW = Math.max(...kids.map((k) => k.getBoundingClientRect().right)) - Math.min(...kids.map((k) => k.getBoundingClientRect().left));
    const mainPct = Math.round((contentW / doc.clientWidth) * 100);
    // The page's own template decides: tables, queues, records and dashboards use the width;
    // forms and reading pages keep a measure.
    const tpl = document.querySelector('[data-template]')?.getAttribute('data-template');
    const standaloneReading = !!document.querySelector('.n-standalone.reading');
    if (tpl) working = ['list', 'detail', 'beside', 'dashboard', 'flow', 'standalone'].includes(tpl) && !standaloneReading;
    // A working page uses its full width up to --content-max (owner, Nov 19 2026): never a narrow strip.
    const cmax = parseFloat(getComputedStyle(doc).getPropertyValue('--content-max')) || 1600;
    const room = main.clientWidth - parseFloat(getComputedStyle(main).paddingLeft) - parseFloat(getComputedStyle(main).paddingRight);
    if (working && width > 1000 && page !== main && r.width < Math.min(room, cmax) - 2)
      problems.push(`main content is ${Math.round(r.width)}px wide, narrower than the ${Math.round(Math.min(room, cmax))}px it has`);
    // Side columns: compare each template's side with its main.
    const pairs: [string, string, string][] = [
      ['.n-detail', ':scope > .n-detail-main', ':scope > .n-detail-side'],
      ['.n-dash', ':scope > :first-child', ':scope > :nth-child(2)'],
      ['.n-beside', ':scope > :not(.n-reglist)', ':scope > .n-reglist'],
      ['.n-flow', ':scope > .n-flow-main', ':scope > .n-flow-map'],
      ['.n-split', ':scope > .n-split-list', ':scope > .n-split-record'],
    ];
    for (const [sel, mainSel, sideSel] of pairs) {
      document.querySelectorAll(sel).forEach((el) => {
        const m = el.querySelector(mainSel) as HTMLElement | null; const s = el.querySelector(sideSel) as HTMLElement | null;
        if (!m || !s || !m.offsetParent || !s.offsetParent) return;
        const mw = m.getBoundingClientRect().width, sw = s.getBoundingClientRect().width;
        if (sw > mw + 1 && mw > 0 && Math.abs(m.getBoundingClientRect().top - s.getBoundingClientRect().top) < 40) problems.push(`${sel}: side column (${Math.round(sw)}px) wider than main (${Math.round(mw)}px)`);
      });
    }
    // A record is never squeezed: from a laptop up, the record's own column (the main column of a
    // Detail, beside its register or not) keeps at least 560px, so a menu, a register and a side
    // column stacked beside it can't leave it a strip (the NTQ and Legal details before the audit).
    if (width >= 1280) {
      // Each record against its template's own minimum: a Detail or Flow record 560px; the chosen
      // record in a Split is a panel beside its list (the review's tenant), drawn at 380px or more.
      ([['.n-detail > .n-detail-main, .n-flow > .n-flow-main', 560], ['.n-split > .n-split-record', 380]] as [string, number][]).forEach(([sel, min]) => {
        document.querySelectorAll(sel).forEach((el) => {
          const w = (el as HTMLElement).getBoundingClientRect().width;
          if ((el as HTMLElement).offsetParent && w > 0 && w < min) problems.push(`record column is ${Math.round(w)}px wide (under ${min}px)`);
        });
      });
    }
    // A working row is read across: past ~1,400px the eye loses the line between a title and its
    // link or figure (INS-12, ADM-03, CMP-05). Wide tables of many figures may use the room.
    if (width >= 1280) {
      const long: string[] = [];
      const vis = (e: Element) => (e as HTMLElement).offsetParent !== null && e.getBoundingClientRect().width > 0;
      document.querySelectorAll('.n-table tbody tr, .n-queue-row, .n-rowbtn').forEach((row) => {
        const cells = (row.matches('tr') ? [...row.children] : [...row.children]).filter(vis);
        if (!vis(row) || cells.length < 2 || (row.matches('tr') && cells.length > 6)) return;
        if (cells.some((c) => (c as HTMLElement).colSpan > 1)) return;
        const span = Math.max(...cells.map((c) => c.getBoundingClientRect().right)) - Math.min(...cells.map((c) => c.getBoundingClientRect().left));
        if (span / Z > 1400) { const n = row.matches('tr') ? 'table row' : (row as HTMLElement).className.split(/\s+/)[0]; if (!long.includes(n)) long.push(`${n} ${Math.round(span / Z)}px`); }
      });
      if (long.length) problems.push(`row stretched past 1,400px: ${long.slice(0, 3).join(', ')}`);
    }
    // Nothing fixed covers the page unless it is a dialog the person opened (a drawer, a sheet).
    document.querySelectorAll('body *').forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' || cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) return;
      if (el.closest('[role=dialog], dialog, [aria-modal=true], .n-scrim, .n-drawer, .n-sheet')) return;
      const b = el.getBoundingClientRect();
      const area = Math.max(0, Math.min(b.right, doc.clientWidth) - Math.max(b.left, 0)) * Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0));
      const msg = `a fixed ${el.tagName.toLowerCase()} covers ${Math.round((area / (doc.clientWidth * innerHeight)) * 100)}% of the window`;
      if (area > (doc.clientWidth * innerHeight) / 2 && !problems.includes(msg)) problems.push(msg);
    });
    const state = document.querySelector('[data-page-state]')?.getAttribute('data-page-state') ?? null;
    // Anything that pokes out of the window (outside a scroll box).
    const spill: string[] = [];
    const scrollers = (el: Element | null): boolean => {
      for (let p = el?.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { if (p !== document.body && p !== doc) return true; }
      }
      return false;
    };
    document.querySelectorAll('.n-main *, .n-standalone *, .n-auth *, main *').forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) return;
      if (b.right > doc.clientWidth + 1 && !scrollers(el)) {
        const name = el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
        if (spill.length < 3 && !spill.includes(name)) spill.push(name);
      }
    });
    if (spill.length) problems.push(`spills out of the window: ${spill.join(', ')}`);

    // ---- What a phone with larger text shows up (Nov 18, 2026). These run at every width. ----
    const roots = [...document.querySelectorAll('.n-main, .n-standalone, .n-auth, main')].filter((r, i, all) => !all.some((o) => o !== r && o.contains(r)));
    // The gallery draws whole frames at half size inside a clipped specimen box: not a page.
    // Inside a closed fold (<details> not open) only the summary is shown; Chrome still gives the
    // folded content boxes, so it is left out like anything hidden.
    const folded = (el: Element) => { for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) if (!(d as HTMLDetailsElement).open && !el.closest('summary')?.parentElement?.isSameNode(d)) return true; return false; };
    const skip = (el: Element) => !!el.closest('.n-specimen, [hidden], [inert]') || folded(el);
    const shown = (el: Element) => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0; };
    const nameOf = (el: Element) => el.tagName.toLowerCase() + (typeof (el as HTMLElement).className === 'string' && (el as HTMLElement).className.trim() ? '.' + (el as HTMLElement).className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const say = (t: string) => JSON.stringify((t || '').replace(/\s+/g, ' ').trim().slice(0, 40));
    const textsIn = (rs: Element[]) => { const out: Text[] = []; for (const r of rs) { const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if ((n.nodeValue ?? '').trim() && n.parentElement && !skip(n.parentElement) && !n.parentElement.closest('script, style, noscript, template')) out.push(n as Text); } return out; };
    const texts = textsIn(roots);
    const rectsOf = (n: Text, a = 0, b = (n.nodeValue ?? '').length) => { const rg = document.createRange(); rg.setStart(n, a); rg.setEnd(n, b); return [...rg.getClientRects()].filter((x) => x.width > 0 && x.height > 0); };
    // A box that hides what overflows it, and whose own size is real (not a 1px screen-reader box).
    const clipsX = (cs: CSSStyleDeclaration) => cs.overflowX === 'hidden' || cs.overflowX === 'clip';
    const clipsY = (cs: CSSStyleDeclaration) => cs.overflowY === 'hidden' || cs.overflowY === 'clip';
    const scrolls = (cs: CSSStyleDeclaration) => ['auto', 'scroll'].includes(cs.overflowX) || ['auto', 'scroll'].includes(cs.overflowY);

    // 1. Clipped text: text cut by any box that hides its overflow (an ellipsis is a cut too). The whole
    // page, header and tab bar included ("Insurance over…" in the phone's header at larger text).
    const clipped: string[] = [];
    for (const n of textsIn([document.body])) {
      if (clipped.length >= 3) break;
      const el = n.parentElement!;
      if (!shown(el)) continue;
      const rs = rectsOf(n);
      if (!rs.length) continue;
      // Up to and including <body> and <html>: the portal clips sideways overflow there (overflow-x:
      // clip), so text past the screen's edge is cut silently rather than scrolled to.
      for (let a: Element | null = el; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const top = a === document.body || a === doc;
        if (scrolls(cs) && !top) break; // what a scroll box hides can be scrolled to
        const x = clipsX(cs) || cs.textOverflow === 'ellipsis', y = clipsY(cs);
        if (!x && !y) continue;
        const b = a.getBoundingClientRect();
        if (b.width <= 2 || b.height <= 2 || cs.clip !== 'auto' || cs.clipPath !== 'none') break; // visually hidden on purpose
        // The page itself clips to the screen (its width; the page may be taller than the window).
        const L = top ? 0 : b.left + (a as HTMLElement).clientLeft * Z, R = top ? Math.min(doc.clientWidth, width) : L + (a as HTMLElement).clientWidth * Z;
        const T = top ? -Infinity : b.top + (a as HTMLElement).clientTop * Z, B = top ? Infinity : T + (a as HTMLElement).clientHeight * Z;
        // At the page's own edge only text that crosses it counts: text wholly off the screen is hidden
        // there on purpose (the skip link waits at -9999px until it is focused).
        const crosses = (q: DOMRect) => !top || (q.right > L + 1 && q.left < R - 1);
        const cut = rs.some((q) => crosses(q) && ((x && (q.right > R + 1 || q.left < L - 1)) || (y && (q.bottom > B + 3 || q.top < T - 3))));
        if (cut) { const msg = `${nameOf(a)} ${say(el.textContent ?? '')}`; if (!clipped.includes(msg)) clipped.push(msg); break; }
      }
    }
    if (clipped.length) problems.push(`text is clipped: ${clipped.join(', ')}`);

    // 2. Partly outside the window at either side, or sticking out of its card (the select on
    // Policies ran past the card's right edge; a stray box edge showed at the left of Insurance).
    const edge: string[] = [], outCard: string[] = [];
    // The phone's own width: a page wider than it makes a phone lay it out wider and zoom out, which
    // moves the window's edge with it (so doc.clientWidth would hide the problem).
    const vw = Math.min(doc.clientWidth, width);
    if (doc.clientWidth > width + 1 || innerWidth > width + 1) problems.push(`laid out wider than the screen (${Math.max(doc.clientWidth, innerWidth)}px on a ${width}px screen), so a phone zooms out`);
    for (const r of roots) r.querySelectorAll('*').forEach((el) => {
      if (skip(el)) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1 || b.height < 1 || !shown(el)) return;
      // Inside a scroll box, being past the edge is what scrolling is for.
      if (scrollers(el)) return;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') return;
      const partly = (b.left < -1 && b.right > 1) || (b.right > vw + 1 && b.left < vw - 1);
      if (partly && edge.length < 3 && !edge.includes(nameOf(el))) edge.push(nameOf(el));
      const card = el.parentElement?.closest('.n-card');
      if (card && !el.closest('.n-menu, .n-pop, [role=tooltip]')) {
        const c = card.getBoundingClientRect();
        if ((b.right > c.right + 1 || b.left < c.left - 1) && outCard.length < 3 && !outCard.includes(nameOf(el))) outCard.push(nameOf(el));
      }
    });
    if (edge.length) problems.push(`partly outside the window: ${edge.join(', ')}`);
    if (outCard.length) problems.push(`sticks out of its card: ${outCard.join(', ')}`);

    // 3. A line that starts with the separator: the dot belongs at the end of the line before.
    const dotLines: string[] = [];
    const visibleText = texts.filter((n) => shown(n.parentElement!));
    for (let i = 0; i < visibleText.length && dotLines.length < 3; i++) {
      const n = visibleText[i], v = n.nodeValue ?? '';
      for (let k = v.indexOf('·'); k >= 0; k = v.indexOf('·', k + 1)) {
        const [dot] = rectsOf(n, k, k + 1);
        if (!dot) continue;
        // The character before it, here or in the text before (whitespace skipped).
        let prev: DOMRect | undefined;
        for (let j = k - 1; j >= 0 && !prev; j--) if (v[j].trim()) prev = rectsOf(n, j, j + 1)[0];
        for (let t = i - 1; t >= 0 && !prev; t--) {
          const pv = visibleText[t].nodeValue ?? '';
          for (let j = pv.length - 1; j >= 0 && !prev; j--) if (pv[j].trim()) prev = rectsOf(visibleText[t], j, j + 1)[0];
        }
        const starts = !prev || (dot.top >= prev.top + prev.height * 0.5 && dot.left <= prev.left);
        if (starts) { const msg = say(v.slice(k)); if (!dotLines.includes(msg)) dotLines.push(msg); }
      }
    }
    if (dotLines.length) problems.push(`a line starts with "·": ${dotLines.join(', ')}`);

    // 4. Inherited alignment: a part of the system mounted in a right-aligned or centred place
    // must not take that alignment on (INS-01 drawers; Payroll's Reference fold, Nov 18).
    const parts = '.n-card, .n-fold, .n-disclosure, .n-alert, .n-figures, .n-kpi, .n-queue-row, .n-field, .n-tabs, .n-pills, .n-seg, .n-reglist, .n-timeline, .n-dl, .n-drawer, .n-modal:not(.center), .n-menu, .n-marks, .n-steps, .n-journey, .n-barlist, .n-toolbar, .n-linklist, .n-checklist, .n-list';
    const leaned: string[] = [];
    for (const r of roots) r.querySelectorAll(parts).forEach((el) => {
      if (skip(el) || !shown(el) || !el.parentElement) return;
      const a = getComputedStyle(el).textAlign, pa = getComputedStyle(el.parentElement).textAlign;
      if (['right', 'center', 'end', '-webkit-right', '-webkit-center'].includes(a) && a === pa && leaned.length < 3) leaned.push(`${nameOf(el)} (${a})`);
    });
    if (leaned.length) problems.push(`inherits its alignment: ${leaned.join(', ')}`);

    // 5. Monospace outside a table's cells: big figures use the body font with tabular digits.
    const mono: string[] = [];
    for (const n of visibleText) {
      const el = n.parentElement!;
      if (mono.length >= 3) break;
      if (!/plex mono|monospace|menlo|sfmono/i.test(getComputedStyle(el).fontFamily.split(',')[0])) continue;
      if (el.closest('td, th, .n-json, code, pre, kbd')) continue;
      const msg = `${nameOf(el)} ${say(n.nodeValue ?? '')}`;
      if (!mono.includes(msg)) mono.push(msg);
    }
    if (mono.length) problems.push(`monospace outside a table: ${mono.join(', ')}`);

    // 6. One figure left alone in half a row of a figure rail or a row of key figures. (A label grid,
    // read left to right, may end with a gap after its last pair.)
    const orphans: string[] = [];
    for (const r of roots) r.querySelectorAll('.n-figures, .n-kpis').forEach((g) => {
      if (skip(g) || !shown(g)) return;
      const kids = [...g.children].filter((k) => k.getBoundingClientRect().width > 0 && shown(k));
      const rows = new Map<number, Element[]>();
      for (const k of kids) { const t = Math.round(k.getBoundingClientRect().top); rows.set(t, [...(rows.get(t) ?? []), k]); }
      const rs = [...rows.values()];
      if (rs.length < 2 || rs[0].length < 2) return;
      const last = rs[rs.length - 1];
      if (last.length === 1 && last[0].getBoundingClientRect().width < g.getBoundingClientRect().width * 0.6 && orphans.length < 3) orphans.push(`${nameOf(g)} (${say(last[0].textContent ?? '')})`);
    });
    if (orphans.length) problems.push(`a cell alone in its row: ${orphans.join(', ')}`);

    // 7. A marker means something: every mark carries a shape (a tick, a number, an arrow, a clock, a
    // !, a lock). A plain dot beside a row says nothing (Collections' "Due today", Nov 18 2026). A to-do
    // is an outline waiting for its tick, the unticked box of a checklist.
    const blank: string[] = [];
    for (const r of roots) r.querySelectorAll('.n-mark:not(.todo)').forEach((m) => {
      if (skip(m) || !shown(m) || m.getBoundingClientRect().width === 0) return;
      if (!m.querySelector('svg') && !(m.textContent ?? '').trim() && blank.length < 3) blank.push(nameOf(m));
    });
    if (blank.length) problems.push(`a marker with nothing in it: ${blank.join(', ')}`);

    // 9. A grid of cards is for a few things side by side. Cards of very different heights in one row
    // leave a hole under the short ones, and a wall of cards hides the work: the time-card review at real
    // volume (37 people) was both (the owner, Nov 18 2026). A row is cards whose tops line up; it fails
    // when its tallest card is more than 40% taller than its shortest. More than 12 cards in one grid fails
    // too: that many things are a list or a table.
    const grids = new Set<Element>();
    for (const r of roots) r.querySelectorAll('.n-card, .n-kpi, .n-tile').forEach((c) => {
      const g = c.parentElement;
      if (!g || skip(c) || !shown(c)) return;
      const cs = getComputedStyle(g);
      if (cs.display.includes('grid') || (cs.display.includes('flex') && cs.flexWrap === 'wrap')) grids.add(g);
    });
    const ragged: string[] = [], walls: string[] = [];
    for (const g of grids) {
      const cards = [...g.children].filter((c) => c.matches('.n-card, .n-kpi, .n-tile') && shown(c) && c.getBoundingClientRect().height > 0);
      if (cards.length > 12 && walls.length < 3) walls.push(`${nameOf(g)} (${cards.length} cards)`);
      const rows = new Map<number, number[]>();
      /* A card made to span two grid rows (.n-tall) stands beside the cards stacked next to it, not
         beside one of them: it is measured against that stack, so only a real hole fails. */
      const spans = (c: Element) => { const cs = getComputedStyle(c); return /span\s*[2-9]/.test(`${cs.gridRowStart} ${cs.gridRowEnd}`); };
      for (const c of cards) {
        if (spans(c)) continue;
        const b = c.getBoundingClientRect();
        const top = [...rows.keys()].find((t) => Math.abs(t - b.top) <= 2) ?? Math.round(b.top);
        rows.set(top, [...(rows.get(top) ?? []), b.height]);
      }
      for (const c of cards.filter(spans)) {
        const b = c.getBoundingClientRect();
        // The column beside it: the cards whose tops fall within its height, from its top to the last one's bottom.
        const beside = cards.filter((o) => o !== c && !spans(o)).map((o) => o.getBoundingClientRect())
          .filter((o) => o.top >= b.top - 2 && o.top < b.bottom && (o.left >= b.right - 1 || o.right <= b.left + 1));
        if (!beside.length) continue;
        const stack = Math.max(...beside.map((o) => o.bottom)) - b.top;
        const [lo, hi] = [Math.min(stack, b.height), Math.max(stack, b.height)];
        if (hi > lo * 1.4 && ragged.length < 3) ragged.push(`${nameOf(g)} (a two-row card ${Math.round(b.height)}px beside ${Math.round(stack)}px)`);
      }
      for (const hs of rows.values()) {
        if (hs.length < 2) continue;
        const [lo, hi] = [Math.min(...hs), Math.max(...hs)];
        if (hi > lo * 1.4 && ragged.length < 3) { ragged.push(`${nameOf(g)} (${Math.round(lo)}px beside ${Math.round(hi)}px)`); break; }
      }
    }
    if (ragged.length) problems.push(`ragged card grid, a hole under the short cards: ${ragged.join(', ')}`);
    if (walls.length) problems.push(`more than 12 cards in a grid (a list or table instead): ${walls.join(', ')}`);

    // 10. Large screens (owner, Nov 19 2026): the header spans the window with the logo at its left edge and
    // the account at its right; the page never passes --content-max and sits centred in the room right of the
    // module menu; a card or table narrower than the column it sits in is centred in it, never hugging its left.
    if (width > 1000) {
      const vw = doc.clientWidth;
      const header = document.querySelector('.n-header') as HTMLElement | null;
      if (header && shown(header)) {
        const h = header.getBoundingClientRect();
        const pad = parseFloat(getComputedStyle(doc).getPropertyValue('--frame-pad')) || 32;
        const logo = header.querySelector('.n-header-logo')?.getBoundingClientRect();
        const tools = header.querySelector('.n-header-tools')?.getBoundingClientRect();
        if (h.left > 1 || h.right < vw - 1) problems.push(`the header does not span the window (${Math.round(h.left)} to ${Math.round(h.right)} of ${vw})`);
        else if ((logo && logo.left > pad + 2) || (tools && tools.right < vw - pad - 2))
          problems.push(`the header's logo or account is not at the window's edge (logo at ${Math.round(logo?.left ?? 0)}px, account ends ${Math.round(vw - (tools?.right ?? vw))}px from the right)`);
      }
      const pg = document.querySelector('.n-main > .n-page') as HTMLElement | null;
      const mainEl = document.querySelector('.n-main') as HTMLElement | null;
      if (pg && mainEl && shown(pg)) {
        const cmax = parseFloat(getComputedStyle(doc).getPropertyValue('--content-max')) || 1600;
        const pr = pg.getBoundingClientRect();
        if (pr.width > cmax + 1) problems.push(`the page is ${Math.round(pr.width)}px wide, past the ${cmax}px content width`);
        const wide = [...pg.querySelectorAll('.n-card, .n-table')].find((e) => shown(e) && !e.closest('.n-specimen') && e.getBoundingClientRect().width > cmax + 1);
        if (wide) problems.push(`${nameOf(wide)} is ${Math.round(wide.getBoundingClientRect().width)}px wide, past the ${cmax}px content width`);
        const mr = mainEl.getBoundingClientRect(), ms = getComputedStyle(mainEl);
        const l = pr.left - (mr.left + parseFloat(ms.paddingLeft)), rr = (mr.right - parseFloat(ms.paddingRight)) - pr.right;
        if (Math.abs(l - rr) > 2) problems.push(`the page is not centred right of the module menu (${Math.round(l)}px at its left, ${Math.round(rr)}px at its right)`);
        const offc: string[] = [];
        pg.querySelectorAll('.n-card, .n-table').forEach((e) => {
          if (offc.length >= 3 || !shown(e) || e.closest('.n-specimen, .n-drawer')) return;
          const par = e.parentElement as HTMLElement | null;
          if (!par) return;
          const cs = getComputedStyle(par);
          const column = cs.display === 'block' || cs.display === 'flow-root'
            || (cs.display.includes('flex') && cs.flexDirection.startsWith('column'))
            || (cs.display.includes('grid') && cs.gridTemplateColumns.trim().split(/\s+/).length === 1);
          if (!column) return;
          const b = e.getBoundingClientRect(), q = par.getBoundingClientRect();
          const inner = q.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
          if (b.width >= inner - 4) return;
          const gl = b.left - (q.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft));
          const gr = (q.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)) - b.right;
          if (Math.abs(gl - gr) > 3) offc.push(`${nameOf(e)} (${Math.round(gl)}px left, ${Math.round(gr)}px right)`);
        });
        if (offc.length) problems.push(`not centred in its column, paper on one side: ${offc.join(', ')}`);
      }
    }

    // 11–13. Tables that read as work, not as filler (owner, Nov 19 2026, after the make-ready board): no
    // column that says the same placeholder on most rows, a tint only on the exceptions, and no column far
    // wider than anything in it while its neighbours wrap. On a desk, where a table is a table.
    if (width > 1000) {
      const PLACEHOLDER = /^(none|none planned|none yet|no items yet|nobody yet|not recorded|not set|not yet|not started|yes|no|n\/a|—|–|-|0)$/i;
      const tables = [...document.querySelectorAll('.n-table')].filter((t) => shown(t) && !t.closest('.n-specimen, [hidden]')) as HTMLTableElement[];
      const repeated: string[] = [], tinted: string[] = [], wasted: string[] = [];
      const headOf = (t: HTMLTableElement, i: number) => (t.tHead?.rows[0]?.cells[i]?.textContent ?? '').trim() || `column ${i + 1}`;
      const label = (t: HTMLTableElement) => (t.querySelector('caption')?.textContent ?? t.getAttribute('aria-label') ?? '').trim() || nameOf(t);
      for (const t of tables) {
        // Rows that are rows of the list: not a group band or a totals line spanning the table, nor a
        // summary row heading its lines (`tr.total`, a town over its properties on Leasing's At a
        // glance, Dec 16 2026): its tint is the system's, not an exception being flagged.
        const rows = [...(t.tBodies[0]?.rows ?? [])].filter((r) => shown(r) && !r.classList.contains('total') && ![...r.cells].some((c) => c.colSpan > 1));
        if (rows.length < 5) continue;
        const cols = Math.max(...rows.map((r) => r.cells.length));
        // 11. The same placeholder on most rows of a column.
        for (let i = 0; i < cols && repeated.length < 3; i++) {
          const texts = rows.map((r) => (r.cells[i]?.innerText ?? '').trim().replace(/\s+/g, ' '));
          const tally = new Map<string, number>();
          for (const x of texts) if (PLACEHOLDER.test(x)) tally.set(x.toLowerCase(), (tally.get(x.toLowerCase()) ?? 0) + 1);
          for (const [x, k] of tally) if (k >= rows.length * 0.6) { repeated.push(`“${headOf(t, i)}” says “${x}” on ${k} of ${rows.length} rows (${label(t)})`); break; }
        }
        // 12. A tint marks the exception: no more than a fifth of the rows.
        const surface = getComputedStyle(t.closest('.n-card') ?? t).backgroundColor;
        const tint = (r: HTMLTableRowElement) => [r, r.cells[0]].some((e) => { if (!e) return false; const c = getComputedStyle(e).backgroundColor;
          const a = c.match(/[\d.]+/g)?.map(Number) ?? []; return (a.length === 3 || (a.length === 4 && a[3] > 0)) && c !== surface; });
        const nTint = rows.filter(tint).length;
        if (nTint > rows.length * 0.2 && tinted.length < 3) tinted.push(`${nTint} of ${rows.length} rows (${label(t)})`);
        // 13. A column far wider than its widest content while another column wraps.
        /* Lines of text, read from the text itself: a badge's own box sits a few pixels above its
           words, and counting both read every one-word badge as a wrapped cell (Insurance setup's
           policy types and chart of accounts at 2752, Nov 26 2026). */
        const lines = (c: Element) => {
          const tops = new Set<number>();
          const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!(n.textContent ?? '').trim()) continue;
            const rg = document.createRange(); rg.selectNodeContents(n);
            for (const b of rg.getClientRects()) if (b.width > 1) tops.add(Math.round(b.top));
          }
          return tops.size;
        };
        const wraps = rows.slice(0, 40).some((r) => [...r.cells].some((c) => lines(c) > 1 && (c.textContent ?? '').trim().length > 0 && c.querySelectorAll('br, div, p, li, .n-sub').length === 0));
        if (wraps && wasted.length < 3) for (let i = 0; i < cols; i++) {
          const cells = rows.map((r) => r.cells[i]).filter(Boolean) as HTMLTableCellElement[];
          if (!cells.length) continue;
          const colW = cells[0].getBoundingClientRect().width;
          const content = Math.max(0, ...cells.map((c) => { const rg = document.createRange(); rg.selectNodeContents(c);
            const rs = [...rg.getClientRects()].filter((b) => b.width > 0); return rs.length ? Math.max(...rs.map((b) => b.right)) - Math.min(...rs.map((b) => b.left)) : 0; }));
          const pad = parseFloat(getComputedStyle(cells[0]).paddingLeft) + parseFloat(getComputedStyle(cells[0]).paddingRight);
          if (colW > (content + pad) * 2.5 && colW - content - pad > 200) { wasted.push(`“${headOf(t, i)}” is ${Math.round(colW)}px for at most ${Math.round(content)}px of content (${label(t)})`); break; }
        }
      }
      if (repeated.length) problems.push(`a column repeats a placeholder (empty should be blank or quiet, or the column should go): ${repeated.join('; ')}`);
      if (tinted.length) problems.push(`more than a fifth of the rows are tinted (a tint marks the exception): ${tinted.join('; ')}`);
      if (wasted.length) problems.push(`a column is far wider than its content while others wrap: ${wasted.join('; ')}`);
    }

    // 8. The phone's tab bar never covers the end of the page: scrolled to the bottom, the last
    // thing on the page ends above the bar.
    const bar = document.querySelector('.n-bottomnav') as HTMLElement | null;
    if (bar && shown(bar) && bar.getBoundingClientRect().height > 0) {
      const y0 = scrollY;
      scrollTo(0, doc.scrollHeight);
      const top = bar.getBoundingClientRect().top;
      let lowest = -Infinity, who = '';
      for (const r of roots) r.querySelectorAll('*').forEach((el) => {
        if (skip(el) || !shown(el) || el.closest('.n-bottomnav, .n-toasts, .n-savebar, [role=dialog]')) return;
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' || cs.position === 'sticky') return;
        if (!el.childElementCount && !(el.textContent ?? '').trim()) return;
        const b = el.getBoundingClientRect();
        if (b.height > 0 && b.width > 0 && b.bottom > lowest) { lowest = b.bottom; who = nameOf(el); }
      });
      scrollTo(0, y0);
      if (lowest > top + 1) problems.push(`the tab bar covers the end of the page (${who} ends ${Math.round(lowest - top)}px under it)`);
    }
    return { problems, mainPct, template: tpl ?? null, state };
  }, { working, width });
}

/**
 * Larger text, as Android's font-size setting gives this portal: every type token is scaled from
 * its own value (kept on first call), in every rule that sets it (phone sizes too), so the text
 * grows and the window keeps its width. `factor` 1 puts them back.
 */
function scaleText(factor: number) {
  const w = window as any;
  const seen: Array<[CSSStyleDeclaration, string, string]> = w.__nTextTokens ?? [];
  if (!w.__nTextTokens) {
    const visit = (rules: CSSRuleList) => { for (const r of [...rules] as any[]) {
      if (r.cssRules) visit(r.cssRules);
      if (!r.style) continue;
      for (const prop of [...r.style] as string[]) {
        const v = r.style.getPropertyValue(prop).trim();
        if (/^--(text|fig)-/.test(prop) && /^[\d.]+px$/.test(v)) seen.push([r.style, prop, v]);
        if (prop === 'font-size' && /^[\d.]+px$/.test(v)) seen.push([r.style, prop, v]);
      } } };
    for (const sh of [...document.styleSheets]) { try { visit(sh.cssRules); } catch { /* another origin */ } }
    w.__nTextTokens = seen;
  }
  for (const [st, prop, v] of seen) st.setProperty(prop, `${(parseFloat(v) * factor).toFixed(2)}px`, st.getPropertyPriority(prop));
}

/** Which windows each page is checked at: the phones by name (at 100% and 160% text, or the full
 *  sweep), then the desk widths. `--widths` and `--text` narrow it. */
/* A CI check that needs longer than its budget is split or moved to the manual full run, never left to
   time out (owner, Nov 19 2026: a signed-in sweep ran past GitHub's hour and was cancelled). One page
   at one width and text size took about 3 seconds locally and somewhat more in CI. */
/* Seconds one page takes at one width and text size, without screenshots, as measured in CI. On Nov 20
   2026, with the test project healthy, the sweep's parts measured 3.7-4.1 s a check (each part mostly
   pages behind sign-in). On Nov 19, while the project's sign-in service was overloaded, they took about
   15 s. So a check behind sign-in is counted at 8 s, twice the healthy cost, which leaves room for a slow
   day without splitting the sweep for the worst one; /design, its templates and the signed-out pages draw
   from the app alone (4 s). Every run prints what it measured ("Measured:"), to check these against. */
export const SECONDS_SIGNED_IN = 8;
export const SECONDS_LOCAL = 4;
const localPage = (path: string) => path === '/design' || path.startsWith('/design/') || PUBLIC_PAGES.includes(path);
export function estimateMinutes(paths: string[], runs: { texts: number[] }[]) {
  const per = runs.reduce((a, r) => a + r.texts.length, 0);
  const seconds = paths.reduce((a, p) => a + per * (localPage(p) ? SECONDS_LOCAL : SECONDS_SIGNED_IN), 0);
  return { checks: paths.length * per, minutes: seconds / 60 };
}
/** Why a run is over its budget, or null: the pages it would load, so the PR can be narrowed. */
export function overBudget(paths: string[], runs: { texts: number[] }[], budgetMin: number): string | null {
  const { checks, minutes } = estimateMinutes(paths, runs);
  if (minutes <= budgetMin) return null;
  return `this run would take about ${Math.round(minutes)} minutes (${paths.length} pages x ${checks / Math.max(paths.length, 1)} widths and text sizes = ${checks} checks), `
    + `over its ${budgetMin}-minute budget. Narrow the pull request, or change a shared design file so the split sweep checks every page in parallel. `
    + `Pages: ${paths.join(', ')}`;
}

/**
 * The widths a pull request checks signed in (owner, Nov 19 2026: CI under 20 minutes): the iPhone at 390 at
 * plain and large text, a tablet, a desk and the owner's 2752. Every width and phone size is checked every
 * night on main. Pass `--widths` with these, or `--pr-widths`.
 */
export const PR_WIDTHS = [390, 768, 1440, 2752];
/** In a reach check (scripts/layout-scope.mts: permissions, the module list, a shared helper changed, which
 *  draw nothing) a page the change doesn't draw is opened once, signed in, at this desk width. */
export const REACH_WIDTH = 1440;
/** How many parallel parts a set of pages needs so each stays within `perPartMin` minutes (at least one). */
/** How CI splits a sweep (owner, Nov 20 2026). At most `cap` parts run at once, because the test project's
 *  sign-in service stalls when many runners ask it at the same time. Under that cap the sweep's wall time is
 *  waves x part length, so the parts fill whole waves: as few waves as keep each part within `perPartMin` of
 *  checking (with install and build, under its job's 25 minutes), then the work spread evenly over every slot
 *  in them, which shortens each part instead of leaving a last wave with one part in it. */
export const SWEEP_CAP = 4, SWEEP_PART_MIN = 16;
export function sweepPlan(minutes: number, cap = SWEEP_CAP, perPartMin = SWEEP_PART_MIN) {
  const waves = Math.max(1, Math.ceil(minutes / (cap * perPartMin)));
  const count = Math.max(1, Math.min(cap * waves, Math.ceil(minutes / 2)));
  const partMin = Math.round((minutes / count) * 10) / 10;
  return { count, waves: Math.ceil(count / cap), partMin };
}

function runList(): Run[] {
  const widths = has('--pr-widths') ? PR_WIDTHS : arg('--widths')?.split(',').map(Number);
  return runsFor(widths, arg('--text')?.split(',').map(Number), has('--sweep'));
}
export function runsFor(widths?: number[], texts?: number[], sweep = false): Run[] {
  const tx = (t: number[]) => (texts ? t.filter((x) => texts.includes(x)) : t);
  const phones: Run[] = sweep
    ? ['Pixel 7', 'iPhone 14'].flatMap((device) => PHONE_WIDTHS.map((width) => ({ width, device, texts: tx(SWEEP_TEXT_SIZES) })))
    // Every pull request: each phone width once, at plain and large text; the iPhone at its own 390.
    : PHONE_WIDTHS.map((width) => ({ width, device: width === 390 ? 'iPhone 14' : 'Pixel 7', texts: tx(TEXT_SIZES) }));
  const desk: Run[] = sweep ? [] : WIDTHS.filter((w) => w > 680).map((width) => ({ width, device: null, texts: tx([100]) }));
  return [...phones, ...desk].filter((r) => r.texts.length && (!widths || widths.includes(r.width)));
}

/**
 * 14. A mouse click never leaves a focus ring (owner, Nov 19 2026): only :focus-visible may show one. The
 * first control on the page that changes nothing elsewhere (a tab, a segmented choice, a pill) is clicked
 * with the mouse and the element that took focus is read.
 */
export async function clickFocusProblem(page: any): Promise<string | null> {
  const target = await page.$('[role=tab][aria-selected="false"], .n-seg button:not([aria-pressed="true"]), button.n-pill:not([aria-pressed="true"])');
  if (!target || !(await target.isVisible())) return null;
  await target.click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body) return null;
    const cs = getComputedStyle(a);
    const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
    const name = a.tagName.toLowerCase() + (a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    return ring ? `a focus ring shows after a mouse click on ${name} (${(a.textContent ?? '').trim().slice(0, 30)}); only keyboard focus (:focus-visible) may show one` : null;
  });
}

/**
 * 15. A <Menu> opens wholly inside the window (Dec 2 2026: on a phone a Collections case's Actions
 * button wraps to the left of the head, and its menu ran off the left of the screen). The first few
 * menus on the page are opened, their panel measured against the window, and shut with Escape; nothing
 * in them is chosen. The page is put back at its top afterwards, for the checks that follow.
 */
export const MENUS_PER_PAGE = 4;
export async function menuProblem(page: any): Promise<string | null> {
  const buttons = await page.$$('.n-menu-wrap > button[aria-haspopup="menu"]');
  const out: string[] = [];
  let opened = 0;
  for (const b of buttons) {
    if (opened >= MENUS_PER_PAGE) break;
    if (!(await b.isVisible())) continue;
    // Scrolled to the middle of the window first and left to settle: the menu shuts when the page
    // scrolls, so a scroll the click itself caused (a button under the phone's tab bar) would shut it
    // before it could be measured.
    await b.evaluate((el: Element) => el.scrollIntoView({ block: 'center' })).catch(() => {});
    await page.waitForTimeout(100);
    await b.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(100);
    const r = await page.evaluate(() => {
      const m = document.querySelector('.n-menu.fixed') as HTMLElement | null;
      if (!m) return null;
      const box = m.getBoundingClientRect();
      const btn = document.querySelector('.n-menu-wrap > button[aria-expanded="true"]');
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, vw: document.documentElement.clientWidth, vh: innerHeight,
        name: (btn?.getAttribute('aria-label') ?? '').slice(0, 40) };
    });
    opened++;
    if (r) {
      const off = [r.left < -1 && `${Math.round(-r.left)}px past the left`, r.right > r.vw + 1 && `${Math.round(r.right - r.vw)}px past the right`,
        r.top < -1 && `${Math.round(-r.top)}px above`, r.bottom > r.vh + 1 && `${Math.round(r.bottom - r.vh)}px below`].filter(Boolean);
      if (off.length) out.push(`“${r.name}” (${off.join(', ')})`);
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(50);
  }
  if (opened) await page.evaluate(() => scrollTo(0, 0));
  return out.length ? `a menu opens partly off the screen: ${out.join(', ')}` : null;
}

/**
 * Sign in once for the whole run (every other page and phone shares the saved session). The test project's
 * sign-in service slows down when many CI jobs sign in at once (Nov 19 2026: about 12 runners timed it out),
 * so a stalled attempt is retried after 20, 60, 120 and 180 seconds, and each attempt says which step stalled
 * (Dec 15 2026: four attempts weren't always enough while other pull requests' checks were running).
 */
async function signIn(page: any) {
  const email = process.env.PORTAL_TEST_EMAIL, pw = process.env.PORTAL_TEST_PASSWORD;
  if (!email || !pw) throw new Error('PORTAL_TEST_EMAIL / PORTAL_TEST_PASSWORD are not set');
  const waits = [20, 60, 120, 180];
  for (let attempt = 1; ; attempt++) {
    let step = 'opening /login';
    try {
      await page.goto(BASE + '/login', { waitUntil: 'load', timeout: 60000 });
      step = 'filling in the form';
      await page.fill('#login-email', email);
      await page.fill('input[type=password]', pw);
      step = 'waiting for the sign-in to answer (the test project\'s sign-in service)';
      await Promise.all([page.waitForURL((u: URL) => !u.pathname.startsWith('/login'), { timeout: 60000 }), page.click('button[type=submit]')]);
      if (attempt > 1) console.log(`Signed in on attempt ${attempt}.`);
      return;
    } catch (e) {
      const wait = waits[attempt - 1];
      console.log(`Sign-in attempt ${attempt} stalled while ${step}: ${(e as Error).message.split('\n')[0].slice(0, 120)}`);
      if (wait == null) throw new Error(`could not sign in after ${attempt} attempts; the last stalled while ${step}`);
      console.log(`Trying again in ${wait} s.`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
}

/**
 * The pages a run will check, worked out from the lists alone, before a browser opens: so the split into
 * parts and the time budget are decided without loading anything. A record page is still written as
 * {first:…} (opened later from its list), and a pay run's sub-pages as that run plus /<sub-page>.
 */
export function plannedEntries(signedIn: boolean, templatesOnly: boolean, chosen: (p: string) => boolean): { path: string; working: boolean }[] {
  if (!signedIn) return PUBLIC_PAGES.map((path) => ({ path, working: false }));
  const design = [{ path: '/design', working: true }, ...TEMPLATE_PAGES.map((path) => ({ path, working: true }))].filter((x) => chosen(x.path));
  const rest = templatesOnly ? [] : SIGNED_IN_PAGES.filter((x) => chosen(x.path)).flatMap((x) =>
    /^\{first:\/payroll\/runs:/.test(x.path) ? [x, ...RUN_SUBPAGES.map((s) => ({ path: `${x.path}/${s}`, working: true }))] : [x]);
  return [...design, ...rest];
}

/** Whether `--only <paths>` keeps a planned page: named as written, or a record page whose pattern one of them matches. */
export function onlyKeeps(path: string, only: string[]): boolean {
  if (only.includes(path)) return true;
  const m = path.match(/^\{first:[^:]+:(.+)\}(\/[a-z-]+)?$/);
  if (!m) return false;
  const re = new RegExp(m[2] ? m[1].replace(/\$$/, '') + m[2].replace(/[/-]/g, '\\$&') + '$' : m[1]);
  return only.some((o) => re.test(o));
}

async function resolve(page: any, path: string): Promise<string | null> {
  const sub = path.match(/^(\{first:[^}]+\})\/([a-z-]+)$/);
  if (sub) { const base = await resolve(page, sub[1]); return base ? `${base}/${sub[2]}` : null; }
  const m = path.match(/^\{first:([^:]+):(.+)\}$/);
  if (!m) return path;
  await page.goto(BASE + m[1], { waitUntil: 'load', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  const re = new RegExp(m[2]);
  const hrefs: string[] = await page.$$eval('a[href]', (as: HTMLAnchorElement[]) => as.map((a) => new URL(a.href).pathname));
  return hrefs.find((h) => re.test(h)) ?? null;
}

async function main() {
  const only = arg('--only')?.split(',');
  const signedIn = has('--signed-in') || has('--templates');
  /* A pull request's own pages (scripts/layout-scope.mts): only these, each said with why. */
  const scope = arg('--select-file') ? JSON.parse(readFileSync(arg('--select-file')!, 'utf8')) as { mode: string; pages: string[]; reasons: Record<string, string[]>; wide?: string[] } : null;
  const chosen = (p: string) => !scope || scope.mode === 'full' || scope.pages.includes(p) || scope.pages.some((x) => p.startsWith(`${x}/`));
  // --plan prints its one line of JSON alone: the workflow reads it.
  if (scope && !has('--plan')) {
    console.log(`Pages chosen for this pull request (${scope.mode === 'full' ? 'full sweep' : `${scope.pages.length} pages`}):`);
    for (const p of scope.pages) console.log(`  ${p}: ${scope.reasons[p]?.join('; ')}`);
  }
  // The pages, this run's share of them and its time, all before a browser opens (CLAUDE.md: CI under 20 minutes).
  let entries = plannedEntries(signedIn, has('--templates'), chosen);
  // --only narrows the plan itself, so the count, the split and the budget are this run's: a record page
  // is kept when it is named as written ({first:…}) or by an address its pattern matches.
  if (only) entries = entries.filter((e) => onlyKeeps(e.path, only));
  const part = arg('--part')?.match(/^(\d+)\/(\d+)$/);
  if (part) { const [k, n] = [+part[1], +part[2]]; entries = entries.filter((_, i) => i % n === k - 1); }
  const runs = runList();
  // A reach check: the pages a drawing change reaches (and the smoke set) at every width of this run, the
  // rest opened once at REACH_WIDTH (or this run's first desk width, if it has no 1440).
  const wide = scope?.mode === 'reach' ? new Set(scope.wide ?? []) : null;
  const once = (() => {
    const desk = runs.filter((r) => !r.device);
    const r = desk.find((x) => x.width === REACH_WIDTH) ?? desk[0] ?? runs[0];
    return r ? [{ ...r, texts: [r.texts[0]] }] : [];
  })();
  const runsOf = (path: string) => (wide && !wide.has(path) ? once : runs);
  const est = [...new Set(entries.map((e) => runsOf(e.path)))].reduce((a, rs) => {
    const e = estimateMinutes(entries.filter((x) => runsOf(x.path) === rs).map((x) => x.path), rs);
    return { checks: a.checks + e.checks, minutes: a.minutes + e.minutes };
  }, { checks: 0, minutes: 0 });
  if (has('--plan')) { const minutes = Math.round(est.minutes * 10) / 10; console.log(JSON.stringify({ pages: entries.length, checks: est.checks, minutes, ...sweepPlan(minutes) })); return; }
  console.log(`Planned ${entries.length} page(s)${part ? ` (part ${part[1]} of ${part[2]})` : ''}: ${entries.map((e) => e.path).join(', ')}`);
  const budget = arg('--budget-min') ? Number(arg('--budget-min')) : null;
  console.log(`Estimated ${est.checks} checks, about ${Math.round(est.minutes)} minutes${budget != null ? ` (budget ${budget})` : ''}.`);
  if (budget != null) {
    const over = wide
      ? (est.minutes > budget ? `this run would take about ${Math.round(est.minutes)} minutes (${est.checks} checks), over its ${budget}-minute budget.` : null)
      : overBudget(entries.map((e) => e.path), runs, budget);
    if (over) { console.error(`::error::Layout check over budget, refused before loading anything: ${over}`); process.exit(1); }
  }
  const started = Date.now();
  let pages: { path: string; working: boolean; entry?: string }[] = entries;
  mkdirSync(OUT, { recursive: true });
  // Behind a proxy (a cloud session, some CI), the browser goes through it to reach Supabase;
  // the portal itself on localhost is reached directly (VER-05).
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1,::1' } } : {});
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  // One page per emulated phone, sharing the desk page's sign-in. Layout is in CSS pixels, so the
  // screenshots are taken at 1x to keep the run quick; the phone's touch, mobile viewport and user
  // agent are what change the page.
  // The check never follows a link, so the background prefetches of every tab and link (Next.js
  // "_rsc" requests) only load the server and slow every page down; they are refused.
  const noPrefetch = (pg: any) => pg.route(/[?&]_rsc=/, (r: any) => r.abort());
  await noPrefetch(page);
  const tabs = new Map<string, any>([['desk', page]]);
  const pageFor = async (device: string | null) => {
    const key = device ?? 'desk';
    if (!tabs.has(key)) {
      const d = devices[key];
      const c = await browser.newContext({ ...d, deviceScaleFactor: 1, storageState: await ctx.storageState() });
      const pg = await c.newPage(); pg.setDefaultTimeout(60000); await noPrefetch(pg); tabs.set(key, pg);
    }
    return tabs.get(key);
  };
  if (signedIn) {
    await signIn(page);
    // Record pages are opened from their lists now; signed in, the signed-out pages are checked signed out only.
    const list: { path: string; working: boolean; entry?: string }[] = [];
    for (const p of entries) {
      const real = await resolve(page, p.path).catch(() => null);
      if (!real) { console.log(`skip ${p.path}: no record to open`); continue; }
      if (only && !only.includes(p.path) && !only.includes(real)) continue;
      list.push({ path: real, working: p.working, entry: p.path });
    }
    pages = list;
  }
  // Say which pages this run checks, so a page left out of a split or a scoped run is never silent.
  console.log(`Checking ${pages.length} page(s)${part ? ` (part ${part[1]} of ${part[2]})` : ''}: ${pages.map((p) => p.path).join(', ')}`);

  const results: Result[] = [];
  for (const p of pages) {
    const pageRuns = runsOf(p.entry ?? p.path);
    for (const run of pageRuns) {
      const { width, device } = run;
      const page = await pageFor(device);
      const height = device ? devices[device].viewport.height : width <= 768 ? 900 : 1000;
      await page.setViewportSize({ width, height });
      let status = 0;
      // 'load', then a short wait for the network to settle: some pages keep a request open.
      const load = async () => {
        const res = await page.goto(BASE + p.path, { waitUntil: 'load', timeout: 90000 });
        status = res?.status() ?? 0;
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(250);
      };
      // A load the shared test project failed, not the page: the error page, a 5xx, or a send to /account
      // (the portal's answer when it can't read a person's permissions). Under load the test project does
      // this to one width of one page now and then (Dec 15 2026: /claims, /leasing/reports and
      // /compliance/technicians, each fine at every other width), so such a load is tried once more after a
      // pause. A page that is really broken fails the second time too; a layout problem is never retried.
      const flaky = async (): Promise<string | null> => {
        const st = await page.evaluate(() => document.querySelector('[data-page-state]')?.getAttribute('data-page-state') ?? null).catch(() => null);
        const end = new URL(page.url()).pathname.replace(/(.)\/$/, '$1');
        const expect = EXPECTED[p.path] ?? {};
        if (st === 'error') return 'showed the error page';
        if (status >= 500) return `answered ${status}`;
        if (end === '/account' && end !== p.path.replace(/\?.*$/, '') && !expect.endsAt?.test(end)) return 'ended at /account';
        return null;
      };
      let first: string | null = null;
      try { await load(); first = await flaky(); } catch (e) { first = `did not load (${(e as Error).message.slice(0, 60)})`; }
      if (first) {
        await page.waitForTimeout(5000);
        try { await load(); } catch (e) { results.push({ path: p.path, width, device, text: run.texts[0], ok: false, problems: [`did not load: ${(e as Error).message.slice(0, 80)}`], mainPct: null }); continue; }
        // Said in the log, so a page that keeps needing a second try is seen.
        console.log(`↻ ${p.path} @${width}${device ? ` ${device}` : ''}: loaded again once (the first load ${first})`);
      }
      // Each text size on the same load: the type tokens are scaled in place and the page lays out again.
      for (const text of run.texts) {
      const label = `${p.path} @${width}${device ? ` ${device}` : ''}${text !== 100 ? ` text ${text}%` : ''}`;
      await page.evaluate(scaleText, text / 100);
      await page.waitForTimeout(text === 100 ? 0 : 150);
      // A page that never settles (a redirect loop, a poll) must not stall the whole run.
      const timed = <T,>(work: Promise<T>, ms: number) => Promise.race([work, new Promise<never>((_, no) => setTimeout(() => no(new Error(`no answer in ${ms / 1000}s`)), ms))]);
      let m: { problems: string[]; mainPct: number | null; state: string | null };
      try { m = await timed(measure(page, p.working, width), 30000); }
      catch (e) { results.push({ path: p.path, width, device, text, ok: false, problems: [`could not measure: ${(e as Error).message}`], mainPct: null }); continue; }
      const { problems, mainPct, state } = m;
      // A page that failed, isn't there or sent us elsewhere is not a pass, however it is laid out (VER-06).
      const want = EXPECTED[p.path] ?? {};
      const ended = new URL(page.url()).pathname.replace(/(.)\/$/, '$1');
      if (state === 'error') problems.push('shows the error page');
      if (state === 'not-found' && !want.notFound) problems.push('shows "This page isn’t here"');
      if (want.notFound && state !== 'not-found') problems.push('should show "not found" and doesn’t');
      if (status >= 400 && !(want.notFound && status === 404)) problems.push(`answered ${status}`);
      if (ended !== p.path.replace(/\?.*$/, '') && !(want.endsAt?.test(ended))) problems.push(`ended at ${ended} instead`);
      const slug = p.path.replace(/^\//, '').replace(/[^a-zA-Z0-9-]+/g, '_') || 'root';
      let shot: string | undefined;
      if (SHOTS) {
        shot = join(OUT, `${slug}@${width}${device ? '-' + device.replace(/\s+/g, '') : ''}${text !== 100 ? `-text${text}` : ''}.png`);
        await timed(page.screenshot({ path: shot, fullPage: true, timeout: 60000 }), 70000).catch(() => { shot = undefined; });
      }
      // After the screenshot, once per page on its last desk width: a click must not leave a ring (rule 14).
      // Last, because a tab a page remembers would otherwise open in place of the default at the widths after.
      if (run === pageRuns[pageRuns.length - 1] && width > 1000 && !device && text === run.texts[0]) {
        const f = await timed(clickFocusProblem(page), 15000).catch(() => null);
        if (f) problems.push(f);
      }
      // On a phone, at every text size: each of the first few menus opens on screen (rule 15). After the
      // screenshot, so it shows the page as it loaded.
      if (device) {
        const f = await timed(menuProblem(page), 30000).catch(() => null);
        if (f) problems.push(f);
      }
      results.push({ path: p.path, width, device, text, ok: problems.length === 0, problems, mainPct, shot, status });
      process.stdout.write(problems.length ? `✗ ${label}: ${problems.join('; ')}\n` : `✓ ${label}\n`);
      }
    }
  }
  await browser.close();
  // What the run really took, to check the estimate (SECONDS_SIGNED_IN, SECONDS_LOCAL) against.
  const took = (Date.now() - started) / 1000;
  console.log(`Measured: ${results.length} checks in ${(took / 60).toFixed(1)} minutes, ${(took / Math.max(results.length, 1)).toFixed(1)} s each (estimated ${Math.round(est.minutes)} minutes).`);
  const bad = results.filter((r) => !r.ok);
  const summary = {
    base: BASE, date: new Date().toISOString(), pages: pages.length, checks: results.length, failing: bad.length,
    pagesScrollingSideways: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('scrolls sideways'))).map((r) => r.path)).size,
    pagesNarrowAt1920Plus: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('main content'))).map((r) => r.path)).size,
    pagesSideWiderThanMain: new Set(results.filter((r) => r.problems.some((x) => x.includes('side column'))).map((r) => r.path)).size,
    pagesRecordSqueezed: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('record column'))).map((r) => r.path)).size,
    pagesSpilling: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('spills'))).map((r) => r.path)).size,
    pagesClippingText: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('text is clipped'))).map((r) => r.path)).size,
    pagesPartlyOutside: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('partly outside') || x.startsWith('sticks out') || x.startsWith('laid out wider'))).map((r) => r.path)).size,
    pagesLineStartsWithDot: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a line starts'))).map((r) => r.path)).size,
    pagesInheritedAlign: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('inherits'))).map((r) => r.path)).size,
    pagesMonoOutsideTables: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('monospace'))).map((r) => r.path)).size,
    pagesOrphanCells: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a cell alone'))).map((r) => r.path)).size,
    pagesBlankMarkers: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a marker'))).map((r) => r.path)).size,
    pagesTabBarCovers: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('the tab bar'))).map((r) => r.path)).size,
    pagesRaggedGrids: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('ragged card grid'))).map((r) => r.path)).size,
    pagesRepeatedPlaceholder: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a column repeats'))).map((r) => r.path)).size,
    pagesOverTinted: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('more than a fifth'))).map((r) => r.path)).size,
    pagesWastedColumn: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a column is far wider'))).map((r) => r.path)).size,
    pagesMenuOffScreen: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a menu opens partly off'))).map((r) => r.path)).size,
    pagesFocusOnClick: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('a focus ring shows'))).map((r) => r.path)).size,
    pagesHeaderShort: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('the header'))).map((r) => r.path)).size,
    pagesPastContentWidth: new Set(results.filter((r) => r.problems.some((x) => /past the \d+px content width/.test(x))).map((r) => r.path)).size,
    pagesNotCentred: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('the page is not centred') || x.startsWith('not centred'))).map((r) => r.path)).size,
    pagesCardWalls: new Set(results.filter((r) => r.problems.some((x) => x.startsWith('more than 12 cards'))).map((r) => r.path)).size,
  };
  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ summary, results }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  if (bad.length && !REPORT) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
