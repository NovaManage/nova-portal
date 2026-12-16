/**
 * Which pages a pull request's layout check loads (scripts/layout-scope.mts), proved on real files:
 * a PR that touches one page checks that page and the smoke set, nothing else; a PR that touches a
 * shared design file checks every page, split across CI's parallel jobs.
 *
 * Run with: npm run test:layout-scope
 */
import assert from 'node:assert/strict';
import { scopeFor, SMOKE } from './layout-scope.mts';
import { overBudget, estimateMinutes, sweepPlan, SWEEP_CAP, runsFor, PR_WIDTHS, SIGNED_IN_PAGES, TEMPLATE_PAGES, plannedEntries, onlyKeeps } from './check-layout.mts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

check('one page: the make-ready board checks that page and the smoke set, nothing else', () => {
  const s = scopeFor(['app/compliance/make-ready/page.tsx']);
  assert.equal(s.mode, 'pages');
  assert.deepEqual([...s.pages].sort(), [...SMOKE, '/compliance/make-ready'].sort());
  assert.match(s.reasons['/compliance/make-ready'].join(), /make-ready\/page\.tsx changed/);
});
check('a component of one page: the court sheet reaches the court list, not unrelated pages', () => {
  const s = scopeFor(['app/collections/court/CourtSheet.tsx']);
  assert.equal(s.mode, 'pages');
  assert.ok(s.pages.includes('/collections/court'), s.pages.join(', '));
  assert.ok(!s.pages.includes('/payroll'), 'payroll was picked for a collections change');
  assert.ok(!s.pages.includes('/compliance/make-ready'), 'make-ready was picked for a collections change');
});
check('a pay run sub-page: it is checked through its run', () => {
  const s = scopeFor(['app/payroll/runs/[id]/tubs/page.tsx']);
  assert.ok(s.pages.includes('{first:/payroll/runs:^/payroll/runs/[^/]+$}'), s.pages.join(', '));
});
/* Inventory had no page in the list (Dec 10 2026), so no layout check ever measured it. */
check('Inventory: every page is in the signed-in list, its records opened from their lists', () => {
  const paths = SIGNED_IN_PAGES.map((p) => p.path);
  for (const p of ['/inventory', '/inventory/purchases', '/inventory/stock', '/inventory/appliances', '/inventory/activity', '/inventory/billing',
    '/inventory/setup', '/inventory/setup?tab=billing', '/inventory/setup?tab=rm', '/inventory/setup?tab=places',
    '/inventory/field', '/inventory/field/take', '/inventory/field/find', '/inventory/field/count', '/inventory/field/mine']) assert.ok(paths.includes(p), `${p} missing`);
  for (const list of ['purchases', 'appliances', 'billing']) assert.ok(paths.some((p) => p.startsWith(`{first:/inventory/${list}:`)), `no first ${list} record`);
});
check('Inventory setup: a change to its page checks every tab of it, not other modules', () => {
  const s = scopeFor(['app/inventory/setup/SetupView.tsx']);
  assert.equal(s.mode, 'pages');
  for (const p of ['/inventory/setup', '/inventory/setup?tab=billing', '/inventory/setup?tab=rm', '/inventory/setup?tab=places']) assert.ok(s.pages.includes(p), `${p} not picked: ${s.pages.join(', ')}`);
  assert.ok(!s.pages.includes('/collections/setup'), 'collections setup was picked for an inventory change');
});
check('a tab of a page (?tab=, ?view=) is picked when its page changes', () => {
  assert.ok(scopeFor(['app/leasing/calendar/page.tsx']).pages.includes('/leasing/calendar?view=month'));
});
check('--only: plans just the pages named, a record page by an address its pattern matches', () => {
  const plan = (only: string[]) => plannedEntries(true, false, () => true).filter((e) => onlyKeeps(e.path, only)).map((e) => e.path);
  assert.deepEqual(plan(['/inventory/setup']), ['/inventory/setup']);
  assert.deepEqual(plan(['/inventory/purchases/0b5f3a1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b']), ['{first:/inventory/purchases:^/inventory/purchases/[0-9a-f-]{36}$}']);
  assert.deepEqual(plan(['/payroll/runs/abc/tubs']), ['{first:/payroll/runs:^/payroll/runs/[^/]+$}/tubs']);
  assert.deepEqual(plan(['/no-such-page']), []);
});
check('a change no page draws (a document, a test): the smoke set only', () => {
  const s = scopeFor(['docs/design-audit/VISUAL.md', 'scripts/test-accrual.mts']);
  assert.equal(s.mode, 'pages');
  assert.deepEqual([...s.pages].sort(), [...SMOKE].sort());
});
for (const f of ['app/styles/system.css', 'app/styles/tokens.css', 'components/ui/DataTable.tsx', 'components/Shell.tsx',
  'app/layout.tsx', 'package-lock.json', 'scripts/check-layout.mts']) {
  check(`a shared design file (${f}): the full sweep`, () => {
    const s = scopeFor(['app/compliance/make-ready/page.tsx', f]);
    assert.equal(s.mode, 'full');
    assert.ok(s.pages.includes('/collections/court') && s.pages.includes('/design/templates/list'), 'not every page');
  });
}
/* Files every page runs through that draw nothing (owner, Dec 16 2026: nearly every PR touched one and ran the
   whole sweep, which used up the test project's processor): every page is opened once at 1440, and only the
   pages a drawing change reaches, with the smoke set, keep every width. */
for (const f of ['lib/permissions/pages.ts', 'lib/modules.ts', 'middleware.ts', 'package.json', 'lib/actions.ts']) {
  check(`a file that draws nothing but every page runs through (${f}): every page opened once`, () => {
    const s = scopeFor(['app/compliance/make-ready/page.tsx', f]);
    assert.equal(s.mode, 'reach');
    assert.ok(s.pages.includes('/collections/court') && s.pages.includes('/design/templates/list'), 'not every page');
    assert.deepEqual([...(s.wide ?? [])].sort(), [...SMOKE, '/compliance/make-ready'].sort(), 'the drawing change keeps every width, nothing else does');
  });
}
check('a change to CI alone (a workflow, the scope itself): the smoke set only', () => {
  const s = scopeFor(['.github/workflows/design.yml', 'scripts/layout-scope.mts', 'scripts/ci-db/local.mjs', 'supabase/config.toml']);
  assert.equal(s.mode, 'pages');
  assert.deepEqual([...s.pages].sort(), [...SMOKE].sort());
});
check('a stylesheet wins over a reach file: the full sweep', () => {
  assert.equal(scopeFor(['lib/permissions/pages.ts', 'app/styles/system.css']).mode, 'full');
});
check('a reach check is a fraction of the full sweep', () => {
  const s = scopeFor(['lib/permissions/pages.ts']);
  const runs = runsFor(PR_WIDTHS);
  const once = runs.filter((r) => !r.device && r.width === 1440).map((r) => ({ ...r, texts: [r.texts[0]] }));
  const wide = new Set(s.wide);
  const reach = estimateMinutes(s.pages.filter((p) => wide.has(p)), runs).minutes + estimateMinutes(s.pages.filter((p) => !wide.has(p)), once).minutes;
  const full = estimateMinutes(s.pages, runs).minutes;
  assert.ok(once.length === 1, 'the PR widths have one 1440 desk run');
  assert.ok(reach < full * 0.35, `reach ${reach.toFixed(1)} min vs full ${full.toFixed(1)} min`);
});
check('every page picked says why', () => {
  for (const files of [['app/compliance/make-ready/page.tsx'], ['app/styles/system.css'], ['docs/x.md']]) {
    const s = scopeFor(files);
    for (const p of s.pages) assert.ok(s.reasons[p]?.length, `${p} has no reason`);
  }
});

/* The time budget (CLAUDE.md: a CI check stays under about 20 minutes), at the costs measured in CI
   (Nov 20 2026, with headroom): a page behind sign-in 8 s a check without screenshots, /design and its templates 4 s. */
const every = ['/design', ...TEMPLATE_PAGES, ...SIGNED_IN_PAGES.map((p) => p.path)];
const prRuns = runsFor(PR_WIDTHS), allRuns = runsFor();
check('time budget: a one-page pull request at the PR widths fits its 12 minutes', () => {
  const s = scopeFor(['app/compliance/make-ready/page.tsx']);
  assert.equal(overBudget(s.pages, prRuns, 12), null, `estimated ${estimateMinutes(s.pages, prRuns).minutes} minutes`);
});
check('time budget: a pull request reaching two whole modules, at every width, is refused (it would run past the job)', () => {
  const wide = every.filter((p) => /^\{?(first:)?\/(payroll|collections)/.test(p));
  assert.ok(wide.length >= 10, `${wide.length} pages`);
  assert.match(overBudget(wide, allRuns, 12) ?? '', /over its 12-minute budget/);
});
check('time budget: a planted oversized run (every page in one job) is refused up front, naming its pages', () => {
  const why = overBudget(every, prRuns, 12);
  assert.ok(why, 'not refused');
  assert.match(why!, /over its 12-minute budget/);
  assert.match(why!, /\/collections\/court/);
  assert.match(why!, /Narrow the pull request/);
});
check('Inventory layout: a change to it reaches every Inventory page; over the 12 minutes, the sweep splits just those within its parts', () => {
  const s = scopeFor(['app/inventory/layout.tsx']);
  assert.equal(s.mode, 'pages');
  const inv = SIGNED_IN_PAGES.map((p) => p.path).filter((p) => /^\{?(first:)?\/inventory/.test(p));
  for (const p of inv) assert.ok(s.pages.includes(p), `${p} not picked`);
  assert.ok(!s.pages.includes('/collections'), 'collections was picked for an inventory change');
  // design.yml: over 12 minutes in its own job, the PR's pages go to the sweep (scoped), split by sweepPlan.
  const minutes = estimateMinutes(s.pages, prRuns).minutes;
  assert.ok(overBudget(s.pages, prRuns, 12), `expected over 12 minutes, estimated ${minutes}`);
  const plan = sweepPlan(Math.round(minutes * 10) / 10);
  assert.equal(plan.waves, 1, `${plan.waves} waves`);
  const chosen = plannedEntries(true, false, (p) => s.pages.includes(p)).map((e) => e.path);
  for (let k = 0; k < plan.count; k++) {
    const part = chosen.filter((_, i) => i % plan.count === k);
    assert.equal(overBudget(part, prRuns, 17), null, `part ${k + 1} of ${plan.count}: ${estimateMinutes(part, prRuns).minutes} minutes`);
  }
});
/* The sweep's split under the cap (owner, Nov 20 2026): four parts at once; a job's install and build take
   about 8 minutes, so a part's wall time is that plus its checks. */
const SETUP_MIN = 8;
for (const [name, runs, maxWaves] of [['the PR sweep (PR widths)', prRuns, 2], ['the manual full run (every width)', allRuns, 5]] as const) {
  check(`sweep split: ${name} fills whole waves of ${SWEEP_CAP}, every part within its 17-minute budget`, () => {
    const plan = sweepPlan(estimateMinutes(every, runs).minutes);
    const parts = Array.from({ length: plan.count }, (_, k) => every.filter((_, i) => i % plan.count === k));
    for (const p of parts) assert.equal(overBudget(p, runs, 17), null, `${plan.count} parts: ${estimateMinutes(p, runs).minutes} minutes`);
    assert.equal(plan.count % SWEEP_CAP, 0, `${plan.count} parts leave a wave part-empty`);
    assert.ok(plan.waves <= maxWaves, `${plan.waves} waves (about ${plan.waves * (plan.partMin + SETUP_MIN)} minutes)`);
    assert.ok(plan.count <= 20, `${plan.count} parts`);
  });
}
check('sweep split: a small sweep runs in one wave, never more parts than it has minutes for', () => {
  assert.deepEqual(sweepPlan(5), { count: 3, waves: 1, partMin: 1.7 });
  assert.equal(sweepPlan(40).waves, 1);
  assert.equal(sweepPlan(65).waves, 2);
});
check('sweep split: the PR sweep finishes in about 40 minutes of wall time under the cap', () => {
  const plan = sweepPlan(estimateMinutes(every, prRuns).minutes);
  assert.ok(plan.waves * (plan.partMin + SETUP_MIN) <= 40, `${plan.waves} waves of ${plan.partMin + SETUP_MIN} minutes`);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
