/**
 * Each rule of check:consistency on a planted violation, the shared foundations left alone, and the
 * scheduler's check itself.
 *
 * Run with: npm run test:check-consistency
 */
import assert from 'node:assert/strict';
import { findingsIn } from './check-consistency.mts';
import { cronAllowed } from '../lib/cron-auth.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const rules = (file: string, src: string) => findingsIn(file, src).map((f) => f.rule);

check('a read that asks for more than 1,000 rows is refused; 1,000 or fewer is fine', () => {
  assert.deepEqual(rules('app/x/page.tsx', "sb.from('policies').select('*').limit(20000)"), ['row-cap']);
  assert.deepEqual(rules('lib/x.ts', "sb.from('policies').select('*').limit(20_000)"), ['row-cap']);
  assert.deepEqual(rules('lib/x.ts', "sb.from('policies').select('*').limit(1000)"), []);
});

check("today from the server's UTC clock is refused; date arithmetic on a given day is not", () => {
  assert.deepEqual(rules('lib/x.ts', 'const today = new Date().toISOString().slice(0, 10);'), ['utc-today']);
  assert.deepEqual(rules('lib/x.ts', 'const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);'), ['utc-today']);
  assert.deepEqual(rules('lib/x.ts', "const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);"), []);
});

check("the portal's address built by hand or taken from the request is refused", () => {
  assert.deepEqual(rules('lib/x.ts', 'const o = process.env.PORTAL_URL ?? "";'), ['own-portal-url']);
  assert.deepEqual(rules('app/api/x/route.ts', 'await run({ origin: url.origin });'), ['own-portal-url']);
  assert.deepEqual(rules('lib/portal-url.ts', 'export const portalUrl = () => process.env.PORTAL_URL;'), [], 'the foundation itself');
  // Comparing addresses (is this link on the same site?) builds no link.
  assert.deepEqual(rules('app/x/View.tsx', 'if (url.origin !== window.location.origin) return;'), []);
});

check('an amount formatted by hand is refused; fmtMoney itself is not', () => {
  assert.deepEqual(rules('lib/x.ts', "n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })"), ['own-money']);
  assert.deepEqual(rules('lib/x.ts', 'const s = `$${(c / 100).toFixed(2)}`;'), ['own-money']);
  assert.deepEqual(rules('lib/x.ts', "const s = '$' + n;"), ['own-money']);
  assert.deepEqual(rules('components/ui/format.ts', "n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })"), []);
});

check("a server action's result type written again is refused", () => {
  assert.deepEqual(rules('lib/x-actions.ts', 'type Result = { ok: true } | { ok: false; error: string };'), ['own-result']);
  assert.deepEqual(rules('lib/actions.ts', 'export type Result = { ok: true; message?: string } | { ok: false; error: string };'), []);
});

check("a module's own action hook is refused; useRun is the one every module shares", () => {
  assert.deepEqual(rules('app/compliance/x/View.tsx', "import { useAct } from '@/components/collections/useAct';"), ['module-hook']);
  assert.deepEqual(rules('app/x/View.tsx', "import { useRun } from '@/lib/useRun';"), []);
});

check("the scheduler's secret compared by hand is refused", () => {
  assert.deepEqual(rules('app/api/cron/x/route.ts', 'const secret = process.env.CRON_SECRET;'), ['own-cron-check']);
  assert.deepEqual(rules('lib/cron-auth.ts', 'secret = process.env.CRON_SECRET'), []);
});

check("the scheduler's check lets in only the exact secret, and nobody when none is set", () => {
  assert.equal(cronAllowed('Bearer s3cret', 's3cret'), true);
  assert.equal(cronAllowed('Bearer s3cre', 's3cret'), false);
  assert.equal(cronAllowed('Bearer s3cretX', 's3cret'), false);
  assert.equal(cronAllowed('s3cret', 's3cret'), false);
  assert.equal(cronAllowed(null, 's3cret'), false);
  assert.equal(cronAllowed('Bearer ', ''), false);
  assert.equal(cronAllowed('Bearer undefined', undefined as any), false);
});

console.log(failures ? `\n${failures} failed` : '\nall ok');
process.exit(failures ? 1 : 0);
