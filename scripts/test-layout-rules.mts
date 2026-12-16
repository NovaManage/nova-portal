/**
 * The check:layout rules proved on planted pages: each rule must fail on the case it was written for
 * and pass on its well-formed twin, so a rule that silently stops matching is caught.
 *
 * Run with: npm run test:layout-rules (needs no server: the pages are planted in the browser, styled
 * with the real tokens.css and system.css).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { measure, clickFocusProblem, menuProblem } from './check-layout.mts';

const css = readFileSync('app/styles/tokens.css', 'utf8') + readFileSync('app/styles/system.css', 'utf8');
const browser = await chromium.launch();
let failures = 0;

async function problemsOf(body: string, width = 1920) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><main class="n-main">
    <div class="n-page" data-template="list">${body}</div></main></body></html>`);
  const out: string[] = (await measure(page, true, width)).problems;
  await page.close();
  return out;
}
const card = (lines: number) => `<div class="n-card"><div class="n-card-body">${'<p>A line of the card.</p>'.repeat(lines)}</div></div>`;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const has = (ps: string[], start: string) => ps.some((p) => p.startsWith(start));

await check('ragged grid: a row of cards of very different heights fails (the old time-card review)', async () => {
  // Three across, aligned to the top as the old board was: 1 line beside 12 lines.
  const ps = await problemsOf(`<div class="n-grid c3 n-top" style="align-items:start">${card(1)}${card(12)}${card(3)}</div>`);
  assert.ok(has(ps, 'ragged card grid'), ps.join('; ') || 'no problem found');
});
await check('ragged grid: cards of about the same height pass', async () => {
  const ps = await problemsOf(`<div class="n-grid c3 n-top" style="align-items:start">${card(4)}${card(5)}${card(4)}</div>`);
  assert.ok(!has(ps, 'ragged card grid'), ps.join('; '));
});
await check('ragged grid: cards stretched to one height pass (no hole)', async () => {
  const ps = await problemsOf(`<div class="n-grid c3">${card(1)}${card(12)}${card(3)}</div>`);
  assert.ok(!has(ps, 'ragged card grid'), ps.join('; '));
});
await check('ragged grid: a two-row card beside a stack of about its height passes', async () => {
  const ps = await problemsOf(`<div class="n-grid c2" style="align-items:start"><div class="n-card" style="grid-row: span 2"><div class="n-card-body">${'<p>A line.</p>'.repeat(10)}</div></div>${card(4)}${card(4)}</div>`);
  assert.ok(!has(ps, 'ragged card grid'), ps.join('; '));
});
await check('ragged grid: a two-row card beside a much shorter stack fails', async () => {
  const ps = await problemsOf(`<div class="n-grid c2" style="align-items:start"><div class="n-card" style="grid-row: span 2"><div class="n-card-body">${'<p>A line.</p>'.repeat(30)}</div></div>${card(1)}${card(1)}</div>`);
  assert.ok(has(ps, 'ragged card grid'), ps.join('; ') || 'no problem found');
});
await check('card wall: 13 cards in one grid fails', async () => {
  const ps = await problemsOf(`<div class="n-grid c3">${Array.from({ length: 13 }, () => card(2)).join('')}</div>`);
  assert.ok(has(ps, 'more than 12 cards'), ps.join('; ') || 'no problem found');
});
await check('card wall: 12 cards in one grid pass', async () => {
  const ps = await problemsOf(`<div class="n-grid c3">${Array.from({ length: 12 }, () => card(2)).join('')}</div>`);
  assert.ok(!has(ps, 'more than 12 cards'), ps.join('; '));
});
await check('a single column of cards is not a grid row (a phone)', async () => {
  const ps = await problemsOf(`<div class="n-grid c3">${card(1)}${card(12)}</div>`, 390);
  assert.ok(!has(ps, 'ragged card grid'), ps.join('; '));
});

/* Large screens (owner, Nov 19 2026): the page in the portal's frame, header and module menu included. */
async function framed(body: string, width: number, header = '', extraCss = '') {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  await page.setContent(`<!doctype html><html><head><style>${css}${extraCss}</style></head><body><div class="n-shell">
    <header class="n-header"><div class="n-header-in">${header || '<a class="n-header-logo" href="#">Nova</a><div class="n-header-tools"><span>TA</span></div>'}</div></header>
    <div class="n-frame"><aside class="n-side"><nav><a class="n-side-link" href="#">Overview</a></nav></aside>
    <main class="n-main"><div class="n-page" data-template="list">${body}</div></main></div></div></body></html>`);
  const out: string[] = (await measure(page, true, width)).problems;
  await page.close();
  return out;
}
const fullCard = `<div class="n-card"><div class="n-card-body">${'<p>A line of the card.</p>'.repeat(3)}</div></div>`;

await check('header: a header across the window, logo and account at its edges, passes', async () => {
  const ps = await framed(fullCard, 2752);
  assert.ok(!has(ps, 'the header'), ps.join('; '));
});
await check('header: a header held to a centred column fails', async () => {
  const ps = await framed(fullCard, 2752, '', '.n-header { max-width: 1600px; margin: 0 auto; }');
  assert.ok(has(ps, 'the header does not span the window'), ps.join('; ') || 'no problem found');
});
await check('header: the account pulled in from the right edge fails', async () => {
  const ps = await framed(fullCard, 2752, '', '.n-header-in { padding-right: 600px; }');
  assert.ok(has(ps, "the header's logo or account is not at the window's edge"), ps.join('; ') || 'no problem found');
});
await check('content width: a page stopped at --content-max passes at 3840', async () => {
  const ps = await framed(fullCard, 3840);
  assert.ok(!has(ps, 'the page is') && !ps.some((x) => /past the \d+px content width/.test(x)), ps.join('; '));
});
await check('content width: a page that grows with the window fails', async () => {
  const ps = await framed(fullCard, 3840, '', '.n-main > .n-page { max-width: none; }');
  assert.ok(ps.some((x) => /past the \d+px content width/.test(x)), ps.join('; ') || 'no problem found');
});
await check('centred: a page held to the left of the room fails', async () => {
  const ps = await framed(fullCard, 2752, '', '.n-main > .n-page { margin-inline: 0; }');
  assert.ok(has(ps, 'the page is not centred'), ps.join('; ') || 'no problem found');
});
await check('centred: a narrow card hugging the left of the page fails', async () => {
  const ps = await framed(`<div class="n-card" style="max-width:700px">${'<p>A line.</p>'.repeat(3)}</div>`, 2752);
  assert.ok(has(ps, 'not centred in its column'), ps.join('; ') || 'no problem found');
});
await check('centred: a short table card centred in the page passes', async () => {
  const ps = await framed(`<div class="n-card n-maxw">${'<p>A line.</p>'.repeat(3)}</div>`, 2752);
  assert.ok(!has(ps, 'not centred'), ps.join('; '));
});

/* Tables that read as work (owner, Nov 19 2026, after the make-ready board). */
const table = (rows: string[][], head: string[], rowAttr: (i: number) => string = () => '') => `<div class="n-card"><div class="n-table-wrap"><table class="n-table">
  <thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r, i) => `<tr${rowAttr(i)}>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
const names = ['Burnside 4H', 'Alden Court 13', 'Oak Ridge 2B', 'Cedar Hill 128', 'Elm Street 2B', 'Zion Street 140', 'Capitol Flats 4D', 'Bloomfield 37', 'Hillside 3G', 'Maple 141'];

await check('repeated placeholder: a week column saying None on most rows fails (the make-ready week plan)', async () => {
  const ps = await problemsOf(table(names.map((n, i) => [n, i < 7 ? 'None' : 'Paint whole unit', 'Gil']), ['Unit', 'Mon', 'Crew']));
  assert.ok(has(ps, 'a column repeats a placeholder'), ps.join('; ') || 'no problem found');
});
await check('repeated placeholder: a column of real values, or blanks, passes', async () => {
  const ps = await problemsOf(table(names.map((n, i) => [n, i < 7 ? '' : 'Paint whole unit', `${i + 3} items`]), ['Unit', 'Mon', 'Items']));
  assert.ok(!has(ps, 'a column repeats a placeholder'), ps.join('; '));
});
await check('over-tinting: most rows tinted fails (every make-ready row pink)', async () => {
  const ps = await problemsOf(table(names.map((n) => [n, 'Not started']), ['Unit', 'Status'], (i) => (i < 8 ? ' style="background: var(--stop-wash, #fbeaea)"' : '')));
  assert.ok(has(ps, 'more than a fifth of the rows are tinted'), ps.join('; ') || 'no problem found');
});
await check('over-tinting: a tint on the one exception passes', async () => {
  const ps = await problemsOf(table(names.map((n) => [n, 'Not started']), ['Unit', 'Status'], (i) => (i === 2 ? ' style="background: var(--stop-wash, #fbeaea)"' : '')));
  assert.ok(!has(ps, 'more than a fifth of the rows are tinted'), ps.join('; '));
});
await check('over-tinting: tinted summary rows (tr.total, a town over its properties) are not counted', async () => {
  const ps = await problemsOf(table(names.map((n) => [n, 'Not started']), ['Unit', 'Status'], (i) => (i % 3 === 0 ? ' class="total" style="background: var(--gold-wash, #f6eedc)"' : '')));
  assert.ok(!has(ps, 'more than a fifth of the rows are tinted'), ps.join('; '));
});
await check('over-tinting: the same tint without the summary class still fails', async () => {
  const ps = await problemsOf(table(names.map((n) => [n, 'Not started']), ['Unit', 'Status'], (i) => (i % 3 === 0 ? ' style="background: var(--gold-wash, #f6eedc)"' : '')));
  assert.ok(has(ps, 'more than a fifth of the rows are tinted'), ps.join('; ') || 'no problem found');
});
const longText = 'Snake the kitchen drain, new light fixture in the hall, replace broken window blinds, treat for roaches and follow up in two weeks';
await check('wasted column: a wide column of short words beside a wrapping one fails (the make-ready Items column)', async () => {
  const ps = await problemsOf(`<style>.wide{width:900px}.narrow{width:160px}</style>` + table(names.map((n) => [n, `<span>${longText}</span>`, 'No items']),
    ['Unit', '<span class="narrow">Open</span>', '<span class="wide">Items</span>']).replace('<th><span class="narrow">', '<th style="width:160px"><span class="narrow">').replace('<th><span class="wide">', '<th style="width:1100px"><span class="wide">'));
  assert.ok(has(ps, 'a column is far wider than its content'), ps.join('; ') || 'no problem found');
});
await check('wasted column: columns sized to their content pass', async () => {
  const ps = await problemsOf(table(names.map((n) => [n, longText, 'No items']), ['Unit', 'Open', 'Items']));
  assert.ok(!has(ps, 'a column is far wider than its content'), ps.join('; '));
});

await check('wasted column: a one-word badge is one line, not a wrap (Insurance setup’s policy types)', async () => {
  const badge = '<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#eee;font-size:12px">Package</span>';
  const ps = await problemsOf(`<style>.wide{width:900px}</style>` + table(names.map((n) => [n, badge, 'No items']),
    ['Unit', 'What it is', '<span class="wide">Items</span>']).replace('<th><span class="wide">', '<th style="width:1100px"><span class="wide">'));
  assert.ok(!has(ps, 'a column is far wider than its content'), ps.join('; '));
});

async function clickPage(extraCss: string) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent(`<!doctype html><html><head><style>${css}${extraCss}</style></head><body><main class="n-main"><div class="n-page" data-template="list">
    <div class="n-tabs" role="tablist"><button class="n-tab" role="tab" aria-selected="true">Units</button><button class="n-tab" role="tab" aria-selected="false">Week plan</button></div>
    </div></main></body></html>`);
  const out = await clickFocusProblem(page);
  await page.close();
  return out;
}
await check('focus on click: a tab that keeps a ring after a mouse click fails', async () => {
  const p = await clickPage('.n-tab:focus { outline: 2px solid #8a6a1f !important; }');
  assert.ok(p && p.startsWith('a focus ring shows after a mouse click'), p ?? 'no problem found');
});
await check('focus on click: the system tab shows no ring after a click', async () => {
  const p = await clickPage('');
  assert.equal(p, null, p ?? '');
});

/** A phone page with one menu button, whose panel opens where `place` puts it (as <Menu> would). */
async function menuPage(place: string) {
  const page = await browser.newPage({ viewport: { width: 390, height: 664 } });
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><main class="n-main"><div class="n-page" data-template="detail">
    <span class="n-menu-wrap"><button class="n-btn sm" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for an invented case">Actions</button></span>
    </div></main><script>
    const b = document.querySelector('button');
    b.addEventListener('click', () => { b.setAttribute('aria-expanded', 'true');
      const m = document.createElement('span'); m.className = 'n-menu fixed'; m.setAttribute('role', 'menu'); m.style.cssText = '${place}';
      m.innerHTML = '<button role="menuitem">Read Rent Manager now</button><button role="menuitem">Undo the last step</button>'; b.parentElement.append(m); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.querySelector('.n-menu')?.remove(); b.setAttribute('aria-expanded', 'false'); } });
    </script></body></html>`);
  const out = await menuProblem(page);
  await page.close();
  return out;
}
await check('menu off screen: a menu kept right-aligned to a button at the left of a phone fails (a Collections case, Dec 2 2026)', async () => {
  const p = await menuPage('top: 60px; left: -120px; width: 260px');
  assert.ok(p && p.startsWith('a menu opens partly off the screen') && p.includes('past the left'), p ?? 'no problem found');
});
await check('menu off screen: a menu inside the window passes', async () => {
  const p = await menuPage('top: 60px; left: 16px; width: 260px');
  assert.equal(p, null, p ?? '');
});

await browser.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
