/**
 * The two merge gates (scripts/check-gates.mts), proved on planted cases:
 *   seed     a page whose tables no seed fills fails; seeding one of them passes; and the real portal
 *            today, where the make-ready board is seeded;
 *   visual   a changed page with no new VISUAL.md entry fails; an entry naming it with a score passes;
 *            a change to the shared system alone asks for none.
 *
 * Run with: npm run test:gates
 */
import assert from 'node:assert/strict';
import { changedRoutes, seededTables, uncoveredPages, visualGaps } from './check-gates.mts';
import { PAGES } from '../lib/permissions/pages.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const board = { key: 'compliance.make_ready', parts: [{ key: 'b', label: '', what: '', kind: 'part' as const, tables: ['compliance_make_readies', 'compliance_mr_items'] }] };

check('seed: a planted page whose tables no seed fills is uncovered', () => {
  assert.deepEqual(uncoveredPages([board], new Set(['policies'])), ['compliance.make_ready']);
});
check('seed: seeding one table it owns covers it', () => {
  assert.deepEqual(uncoveredPages([board], new Set(['compliance_mr_items'])), []);
});
check('seed: a page that owns nothing counts what it reads', () => {
  const home = { key: 'home', parts: [{ key: 'h', label: '', what: '', kind: 'part' as const, reads: ['policies'] }] };
  assert.deepEqual(uncoveredPages([home], new Set()), ['home']);
  assert.deepEqual(uncoveredPages([home], new Set(['policies'])), []);
});
check('seed: on the real portal the make-ready board is seeded now (it was not when it reached main)', () => {
  const seeded = seededTables();
  assert.ok(seeded.has('compliance_make_readies') && seeded.has('compliance_mr_items'), [...seeded].join(', '));
  const uncovered = uncoveredPages(PAGES, seeded);
  assert.ok(!uncovered.some((k) => k.includes('make_ready')), uncovered.join(', '));
});

const pages = new Set(['app/compliance/make-ready', 'app/policies', 'app/policies/[id]', 'app/home']);
const hasPage = (d: string) => pages.has(d);
check('visual: a component of the make-ready board belongs to its route', () => {
  assert.deepEqual(changedRoutes(['app/compliance/make-ready/MakeReadyView.tsx'], hasPage), ['/compliance/make-ready']);
});
check('visual: a record page keeps its [id] route; the system and the API ask for none', () => {
  assert.deepEqual(changedRoutes(['app/policies/[id]/FinancePanel.tsx', 'app/styles/system.css', 'components/ui/DataTable.tsx', 'app/api/x/route.ts', 'lib/actions.ts'], hasPage), ['/policies/[id]']);
});
check('visual: a changed page with no new VISUAL.md entry fails', () => {
  assert.deepEqual(visualGaps(['/compliance/make-ready'], ['+ | Policies | good |']), ['/compliance/make-ready']);
});
check('visual: an entry naming the route without a score is not a review', () => {
  assert.deepEqual(visualGaps(['/compliance/make-ready'], ['+ Looked at `/compliance/make-ready`.']), ['/compliance/make-ready']);
});
check('visual: an entry naming the route in backticks with its score passes', () => {
  assert.deepEqual(visualGaps(['/compliance/make-ready'], ['+| Make-ready board `/compliance/make-ready` | poor → good | … |']), []);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
