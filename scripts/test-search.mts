/**
 * "Find anything" (lib/search.ts): the person's text never becomes a wildcard, pages are
 * offered only where the person could open them, and the best match comes first.
 * What records come back is row level security's business, tested with the policies.
 *
 * Run with: npm run test:search
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACTIONS, AREAS, FIELDS } from '../lib/permissions/catalog.ts';
import { TEMPLATES } from '../lib/permissions/templates.ts';
import { resolveAll } from '../lib/permissions/resolve.ts';
import { pageOpen } from '../lib/access.ts';
import { cleanQuery, likePattern, score, rank, pageHits, findPages, MAX_QUERY } from '../lib/search.ts';
import type { PortalModule } from '../lib/modules.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const perms = (tplKey: string): Record<string, string> => {
  // 'time_card_reviewer' is the reviewer switch on No access (owner, Nov 2026).
  const t = TEMPLATES.find((x) => x.key === (tplKey === 'time_card_reviewer' ? 'no_access' : tplKey))!;
  const r = resolveAll({ all_access: Boolean(t.allAccess) }, new Map(Object.entries(t.grants)), new Map());
  const out: Record<string, string> = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.level]));
  out.time_card_reviewer = tplKey === 'time_card_reviewer' ? 'allow' : 'none';
  return out;
};
const mod = (key: string, label: string, home_path: string): PortalModule =>
  ({ key, label, home_path, blurb: null, icon: '', sort_order: 0, active: true });
const ALL = [mod('insurance', 'Insurance', '/'), mod('payroll', 'Payroll', '/payroll'),
  mod('collections', 'Collections', '/collections'), mod('compliance', 'Compliance', '/compliance')];

check('wildcards in the text are matched as characters', () => {
  assert.equal(likePattern('50%'), '%50\\%%');
  assert.equal(likePattern('a_b'), '%a\\_b%');
  assert.equal(likePattern('c:\\x'), '%c:\\\\x%');
  assert.equal(likePattern('%'), '%\\%%');
  assert.equal(likePattern('**'), '%__%');
});

check('the text is trimmed, single-spaced and cut to length', () => {
  assert.equal(cleanQuery('  12   Main \n St '), '12 Main St');
  assert.equal(cleanQuery(null), '');
  assert.equal(cleanQuery('x'.repeat(500)).length, MAX_QUERY);
});

check('a title that starts with the text beats one that only contains it', () => {
  assert.ok(score('BOP-2201', 'bop') > score('XBOP-1', 'bop'));
  assert.ok(score('Main Street', 'str') > score('Mainstreet', 'str'));
  assert.equal(score('Policies', 'zzz'), 0);
  const r = rank([{ title: 'Old Main' }, { title: 'Main' }, { title: 'Mainland' }], 'main').map((x) => x.title);
  assert.deepEqual(r, ['Main', 'Mainland', 'Old Main']);
});

check('pages are offered only where the person can open them', () => {
  for (const t of TEMPLATES) {
    const p = perms(t.key);
    for (const h of pageHits(p, ALL)) assert.equal(pageOpen(p, h.href), true, `${t.key}: ${h.href}`);
  }
});

check('the time-card reviewer is offered no page that shows pay', () => {
  const hrefs = pageHits(perms('time_card_reviewer'), ALL).map((h) => h.href);
  for (const h of hrefs) assert.ok(!h.startsWith('/payroll'), h);
});

check('an administrator finds Administration and every module', () => {
  const hits = pageHits(perms('administrator'), ALL);
  const hrefs = hits.map((h) => h.href);
  for (const h of ['/policies', '/payroll/runs', '/collections/cases', '/compliance/move-outs', '/users/permissions'])
    assert.ok(hrefs.includes(h), h);
  // Each page once, though People is listed under two modules.
  assert.equal(new Set(hrefs).size, hrefs.length);
  assert.equal(findPages(hits, 'move')[0].href, '/compliance/move-outs');
  assert.deepEqual(findPages(hits, '   '), []);
});

check('someone with Collections only is offered no Insurance page', () => {
  const hrefs = pageHits(perms('collections_staff'), ALL).map((h) => h.href);
  assert.ok(hrefs.some((h) => h.startsWith('/collections')));
  for (const h of ['/policies', '/claims', '/renewals', '/payroll/runs']) assert.ok(!hrefs.includes(h), h);
});

check('a policy is running by its dates, not its stored status, in search and the note picker', async () => {
  // Nov 2026: the Aug import stored drafts running to 2027 as "expired", so searching a
  // property and the "Add a policy" picker both hid XS20000417 from its AFCO note.
  const search = readFileSync('lib/search-actions.ts', 'utf8');
  const picker = readFileSync('app/policies/[id]/page.tsx', 'utf8');
  assert.ok(!/eq\('status', 'active'\)/.test(search), 'search does not ask for the stored word "active"');
  assert.ok(/\.not\('status', 'in', '\(cancelled,rewritten\)'\)\.gte\('expiration_date', todayNY\(\)\)/.test(search));
  assert.ok(!/cancelled,rewritten,expired/.test(picker), 'the picker does not drop policies stored as expired');
  assert.ok(/\.gte\('expiration_date', todayNY\(\)\)/.test(picker), 'the picker drops a policy whose end date has passed');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll search checks pass.');
