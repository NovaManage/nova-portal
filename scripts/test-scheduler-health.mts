/**
 * The line the payroll pages carry about the scheduler, including the four days
 * in October it was written for.
 *
 * Run with: npm run test:scheduler
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { schedulerHealth, callResult, SILENT_MINUTES, type CronCall } from '../lib/scheduler-health.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const call = (at: string, status: number | null, error: string | null = null): CronCall =>
  ({ path: '/api/cron/payroll-watch', called_at: at, status_code: status, error_msg: error });

// Thursday 29 October 2026, 5:15 PM in New York: the last call that got through.
const LAST_GOOD = call('2026-10-29T21:15:00Z', 200);
const NOW = new Date('2026-11-02T14:00:00Z');

check('nothing recorded yet says so, and quietly', () => {
  const h = schedulerHealth({ last: null, lastOk: null }, NOW);
  assert.equal(h.bad, false);
  assert.equal(h.label, 'No call from the scheduler has been answered yet');
  assert.equal(h.warning, null);
  assert.equal(h.fix, null);
});

check('answered a moment ago: one quiet line, nothing else', () => {
  const at = new Date(NOW.getTime() - 2 * 60000).toISOString();
  const h = schedulerHealth({ last: call(at, 200), lastOk: call(at, 200) }, NOW);
  assert.equal(h.bad, false);
  assert.equal(h.label, 'The scheduler was last answered Mon 8:58 AM');
  assert.equal(h.warning, null);
});

check('answered, but longer ago than the watcher waits: the scheduler itself stopped', () => {
  const at = new Date(NOW.getTime() - (SILENT_MINUTES + 1) * 60000).toISOString();
  const h = schedulerHealth({ last: call(at, 200), lastOk: call(at, 200) }, NOW);
  assert.equal(h.bad, true);
  assert.match(h.label, /^The scheduler was last answered /);
  assert.match(h.warning!, /asked the portal for nothing since then/);
  assert.match(h.fix!, /stopped calling/);
});

check('October: four days of 401s read as refused since the last one that got through', () => {
  const h = schedulerHealth({ last: call('2026-11-02T13:58:00Z', 401), lastOk: LAST_GOOD }, NOW);
  assert.equal(h.bad, true);
  assert.equal(h.label, 'The scheduler’s calls have been refused since Thu 5:15 PM');
  assert.match(h.warning!, /Nothing is running on its own/);
  assert.match(h.fix!, /token/);
});

check('a redirect is named for what it does, not for its number', () => {
  const h = schedulerHealth({ last: call('2026-11-02T13:58:00Z', 307), lastOk: LAST_GOOD }, NOW);
  assert.equal(h.label, 'The scheduler’s calls have been redirected since Thu 5:15 PM');
  assert.match(h.fix!, /new name/);
});

check('a path the portal does not have, and an error of the portal’s own, each have their own line', () => {
  const missing = schedulerHealth({ last: call('2026-11-02T13:58:00Z', 404), lastOk: LAST_GOOD }, NOW);
  assert.match(missing.label, /somewhere the portal does not answer/);
  const failing = schedulerHealth({ last: call('2026-11-02T13:58:00Z', 502), lastOk: LAST_GOOD }, NOW);
  assert.match(failing.label, /have been failing since/);
});

check('a call that never arrived never shows pg_net’s own words', () => {
  const raw = 'Timeout was reached: Connection timed out after 290000 milliseconds';
  const h = schedulerHealth({ last: call('2026-11-02T13:58:00Z', null, raw), lastOk: LAST_GOOD }, NOW);
  assert.equal(h.label, 'The scheduler’s calls have been going unanswered since Thu 5:15 PM');
  const said = [h.label, h.warning, h.fix].join(' ');
  assert.ok(!said.includes('Timeout was reached'), 'the raw message is shown');
  assert.ok(!/\b290000\b|\bmilliseconds\b/.test(said), 'the raw message is shown');
});

check('no status code is ever read out', () => {
  for (const s of [401, 403, 307, 404, 502]) {
    const h = schedulerHealth({ last: call('2026-11-02T13:58:00Z', s), lastOk: LAST_GOOD }, NOW);
    assert.ok(!`${h.label} ${h.warning} ${h.fix}`.includes(String(s)), `${s} is shown`);
  }
});

check('nothing has ever got through: the line does not pretend to a date', () => {
  const h = schedulerHealth({ last: call('2026-11-02T13:58:00Z', 401), lastOk: null }, NOW);
  assert.equal(h.bad, true);
  assert.equal(h.label, 'The scheduler’s calls are being refused, and none has got through');
});

check('a row in the admin’s list is settled, in flight, or past reading', () => {
  const settled = (c: CronCall, at: string | null) => ({ ...c, settled_at: at });
  assert.equal(callResult(settled(call('2026-11-02T13:58:00Z', 200), '2026-11-02T14:00:00Z')), 'answered');
  assert.equal(callResult(settled(call('2026-11-02T13:58:00Z', 401), '2026-11-02T14:00:00Z')), 'refused');
  assert.equal(callResult(settled(call('2026-11-02T13:58:00Z', null), null)), 'waiting for the answer');
  assert.equal(callResult(settled(call('2026-11-02T13:58:00Z', null), '2026-11-02T15:00:00Z')), 'answer no longer known');
});

check('scheduled emails link to the portal itself, never to the address that called the job (Dec 15 2026)', () => {
  const { readdirSync, readFileSync, statSync } = require('node:fs') as typeof import('node:fs');
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : [`${d}/${f}`]);
  const bad = [...walk('app/api'), ...walk('lib')].filter((f) => /\.tsx?$/.test(f))
    .filter((f) => /origin:\s*url\.origin|\?\?\s*url\.origin|VERCEL_PROJECT_PRODUCTION_URL \?\? ''/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
  // Payroll's "today" is New York's day, not the server's UTC clock.
  assert.ok(/todayISO = \(\) => todayNY\(\)/.test(readFileSync('lib/payroll.ts', 'utf8')));
});

console.log(failures ? `\n${failures} failed` : '\nall ok');
process.exit(failures ? 1 : 0);
