/**
 * Screenshots of signed-in pages at the widths the visual sweep judges, on the TEST project.
 *
 *   node scripts/test-data/shoot.mjs <outDir> <path> [<path> …] [--widths=1440,1920,2560] [--phone] [--as=reviewer]
 *
 * Signs in with the shared test login (PORTAL_TEST_EMAIL / PORTAL_TEST_PASSWORD; `--as=reviewer`
 * uses reviewer@ with the same password). Full-page PNGs named <slug>-<width>.png; `--phone`
 * adds an iPhone 14 at 390 with every type token at 160% (Android's larger text).
 */
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.PORTAL_BASE ?? 'http://localhost:3000';
const args = process.argv.slice(2);
const flag = (k) => args.find((a) => a.startsWith(`--${k}`));
const out = args[0];
const paths = args.slice(1).filter((a) => !a.startsWith('--'));
const widths = (flag('widths')?.split('=')[1] ?? '1440,1920,2560,2752,3840,5120').split(',').map(Number);
const as = flag('as')?.split('=')[1];
const email = as ? `${as}@test.novaportal.invalid` : process.env.PORTAL_TEST_EMAIL;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(BASE + '/login', { waitUntil: 'networkidle', timeout: 120000 });
await page.fill('#login-email', email);
await page.fill('input[type=password]', process.env.PORTAL_TEST_PASSWORD);
await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 120000 }), page.click('button[type=submit]')]);
const state = await ctx.storageState();
const slug = (p) => p.replace(/^\//, '').replace(/[^\w-]+/g, '_') || 'home';

for (const p of paths) {
  for (const w of widths) {
    const c = await browser.newContext({ viewport: { width: w, height: Math.round(w * 0.5625) }, storageState: state });
    const pg = await c.newPage();
    await pg.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 });
    await pg.waitForTimeout(400);
    await pg.screenshot({ path: `${out}/${slug(p)}-${w}.png`, fullPage: true });
    await c.close();
    console.log('shot', p, w);
  }
  if (flag('phone')) {
    const c = await browser.newContext({ ...devices['iPhone 14'], storageState: state });
    const pg = await c.newPage();
    await pg.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 });
    await pg.addStyleTag({ content: 'html{font-size:160%}' });
    await pg.evaluate(() => {
      // Every type token at 160%, as check:layout does it.
      const cs = getComputedStyle(document.documentElement);
      for (const name of [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } })
        .flatMap((r) => (r.selectorText === ':root' ? [...r.style] : [])).filter((n) => /^--(text|fig)-/.test(n))) {
        const v = parseFloat(cs.getPropertyValue(name));
        if (v) document.documentElement.style.setProperty(name, `${v * 1.6}px`);
      }
    });
    await pg.waitForTimeout(300);
    await pg.screenshot({ path: `${out}/${slug(p)}-phone390.png`, fullPage: true });
    await c.close();
    console.log('shot', p, 'phone');
  }
}
await browser.close();
