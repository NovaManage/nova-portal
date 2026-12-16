// The test database queue (scripts/ci-wait-turn.mjs): who waits, who goes, and that nothing jumps the queue.
import assert from 'node:assert/strict';
import { decide, STEP, TURN } from './ci-wait-turn.mjs';

let failed = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${(e as Error).message}`); }
};
const step = (status: string, conclusion: string | null = null) => [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: STEP, status, conclusion }];
const job = (id: number, name: string, status: string, started_at: string, extra: any = {}) => ({ id, name, status, conclusion: null, started_at, steps: [], ...extra });
const me = { runId: 100, since: '2026-12-16T01:10:00Z', jobId: 1000 };

check('nothing else running: go', () => {
  assert.equal(decide([], me).wait, false);
});
check('another run past its wait step holds the database', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [job(10, 'database', 'in_progress', '2026-12-16T01:00:00Z', { steps: step('completed', 'success') })] }];
  assert.equal(decide(runs, me).wait, true);
});
check('a job whose wait was skipped (it uses no database) does not hold it', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [job(10, 'design', 'in_progress', '2026-12-16T01:00:00Z', { steps: step('completed', 'skipped') })] }];
  assert.equal(decide(runs, me).wait, false);
});
check('a run whose turn job finished holds it until the run ends (sweep parts not listed yet)', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [{ ...job(10, TURN, 'completed', '2026-12-16T01:00:00Z'), conclusion: 'success' }] }];
  assert.equal(decide(runs, me).wait, true);
});
check('a turn kept from an earlier attempt (failed jobs re-run) does not hold; its re-run parts queue themselves', () => {
  const runs = [{ id: 1, status: 'in_progress', run_started_at: '2026-12-16T01:05:00Z', jobs: [{ ...job(10, TURN, 'completed', '2026-12-16T00:00:00Z'), conclusion: 'success', completed_at: '2026-12-16T00:01:00Z' }] }];
  assert.equal(decide(runs, me).wait, false);
});
check('a finished run holds nothing', () => {
  const runs = [{ id: 1, status: 'completed', jobs: [{ ...job(10, TURN, 'completed', '2026-12-16T01:00:00Z'), conclusion: 'success' }] }];
  assert.equal(decide(runs, me).wait, false);
});
check('someone who started waiting earlier goes first', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [job(10, TURN, 'in_progress', '2026-12-16T01:05:00Z')] }];
  assert.equal(decide(runs, me).wait, true);
});
check('someone who started waiting later waits for us', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [job(10, TURN, 'in_progress', '2026-12-16T01:15:00Z')] }];
  assert.equal(decide(runs, me).wait, false);
});
check('a database job still in its wait step queues by when it started', () => {
  const earlier = [{ id: 1, status: 'in_progress', jobs: [job(10, 'database', 'in_progress', '2026-12-16T01:01:00Z', { steps: step('in_progress') })] }];
  const later = [{ id: 1, status: 'in_progress', jobs: [job(10, 'database', 'in_progress', '2026-12-16T01:20:00Z', { steps: step('in_progress') })] }];
  assert.equal(decide(earlier, me).wait, true);
  assert.equal(decide(later, me).wait, false);
});
check('a tie on the start time goes to the lower job id, so two runs never both wait or both go', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [job(999, TURN, 'in_progress', me.since)] }];
  assert.equal(decide(runs, me).wait, true);
  const theirs = { runId: 1, since: me.since, jobId: 999 };
  const mineAsOther = [{ id: 100, status: 'in_progress', jobs: [job(1000, TURN, 'in_progress', me.since)] }];
  assert.equal(decide(mineAsOther, theirs).wait, false);
});
check('this run\'s own jobs never make it wait (its sweep parts run together)', () => {
  const runs = [{ id: 100, status: 'in_progress', jobs: [job(10, 'sweep / part (1)', 'in_progress', '2026-12-16T01:00:00Z', { steps: step('completed', 'success') })] }];
  assert.equal(decide(runs, me).wait, false);
});
check('a queued job (no runner yet) neither holds nor queues', () => {
  const runs = [{ id: 1, status: 'in_progress', jobs: [job(10, 'sweep / part (2)', 'queued', null as any, { steps: [] })] }];
  assert.equal(decide(runs, me).wait, false);
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
