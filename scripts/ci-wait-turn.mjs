// Waits until this workflow run may use the shared TEST database, so CI runs from different pull requests
// take turns instead of loading it at the same time (owner, Dec 16 2026: "make sure it doesn't fail").
//
// Why not GitHub's `concurrency` groups, which this replaced: a group keeps only ONE waiting run, so a third
// pull request silently cancelled the second one's queued sweep (#84 lost its turn twice), and the database job
// and the sweep sat in different groups, so they ran against the test project together and it ran out of
// connections and timed statements out. Here every job that uses the test database waits in one queue:
//   - a "Test database turn" job (the Design workflow's, before its sweep parts), and
//   - a step named "Wait for the test database" (the Permissions database job, the design job's own signed-in
//     check, and each sweep part, which matters when failed jobs are re-run: GitHub doesn't re-run the turn job).
// A run waits while another run holds the database, and while another run has been waiting longer. Turns
// are first come, first served by when the waiting job started; nothing is ever cancelled.
//
// Reads the Actions API with the job's own GITHUB_TOKEN (permission `actions: read`).

export const STEP = 'Wait for the test database';
export const TURN = 'Test database turn';

/**
 * From the other runs' jobs, whether this run must keep waiting. Pure, so scripts/test-ci-turn.mts can check it.
 * runs: [{ id, status, jobs: [{ id, name, status, conclusion, started_at, steps: [{ name, status, conclusion }] }] }]
 * mine: { runId, since } — `since` is when this run started waiting (its waiting job's started_at).
 * Returns { wait: boolean, why: string }.
 */
export function tookThisAttempt(job, run) {
  return !run.run_started_at || !job.completed_at || job.completed_at >= run.run_started_at;
}

export function decide(runs, mine) {
  const ahead = [];
  for (const run of runs) {
    if (String(run.id) === String(mine.runId) || run.status === 'completed') continue;
    let turnTaken = false;
    for (const j of run.jobs ?? []) {
      const label = `run ${run.id} "${j.name}"`;
      if (j.name === TURN) {
        if (j.status === 'in_progress') ahead.push({ at: j.started_at, id: j.id, label, holding: false });
        // Only a turn taken in this attempt counts: "re-run failed jobs" keeps the old turn job's success.
        else if (j.status === 'completed' && j.conclusion === 'success' && tookThisAttempt(j, run)) turnTaken = true;
        continue;
      }
      const step = (j.steps ?? []).find((s) => s.name === STEP);
      if (!step || j.status !== 'in_progress') continue;
      if (step.status === 'completed') {
        // Past its wait (a skipped wait means the job doesn't use the database).
        if (step.conclusion === 'success') return { wait: true, why: `${label} is using the test database` };
      } else {
        ahead.push({ at: j.started_at, id: j.id, label, holding: false });
      }
    }
    // A run that took its turn holds it until it ends (its sweep parts are queued a moment after the turn job).
    if (turnTaken) return { wait: true, why: `run ${run.id} has its turn (its sweep is starting or running)` };
  }
  // Waiting longer than this run: first come, first served (ties by job id, which only grows).
  const first = ahead
    .filter((a) => a.at && (a.at < mine.since || (a.at === mine.since && a.id < (mine.jobId ?? Infinity))))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id - b.id))[0];
  if (first) return { wait: true, why: `${first.label} has been waiting longer` };
  return { wait: false, why: 'the test database is free' };
}

async function main() {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_JOB_STARTED } = process.env;
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) {
    console.log('Not in GitHub Actions (no token or run id): nothing to wait for.');
    return;
  }
  const get = async (path) => {
    for (let tries = 1; ; tries++) {
      const res = await fetch(`${api}/repos/${GITHUB_REPOSITORY}${path}`, {
        headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
      });
      if (res.ok) return res.json();
      // The queue must never be the thing that fails a run: after a few tries, go ahead and say so.
      if (tries >= 4) throw new Error(`GitHub answered ${res.status} for ${path}`);
      await new Promise((r) => setTimeout(r, 10000 * tries));
    }
  };
  // When this run started waiting: the job that is waiting now (its started_at), found by run id and runner.
  const own = await get(`/actions/runs/${GITHUB_RUN_ID}/jobs?filter=latest&per_page=100`);
  const ownRun = await get(`/actions/runs/${GITHUB_RUN_ID}`);
  // A sweep part whose run already took its turn goes straight on (else it would queue behind runs that
  // started waiting after its own turn job and wait for itself).
  const turn = own.jobs.find((j) => j.name === TURN);
  if (turn && turn.status === 'completed' && turn.conclusion === 'success' && tookThisAttempt(turn, ownRun)) {
    console.log('This run already has its turn (the Test database turn job).');
    return;
  }
  const runner = process.env.RUNNER_NAME;
  const me = own.jobs.find((j) => j.status === 'in_progress' && j.runner_name === runner) ?? own.jobs.find((j) => j.status === 'in_progress');
  const since = GITHUB_JOB_STARTED || me?.started_at || new Date().toISOString();
  const limitMin = Number(process.env.WAIT_LIMIT_MIN || 50);
  const started = Date.now();
  let lastWhy = '';
  for (;;) {
    let verdict;
    try {
      const runs = [];
      for (const status of ['in_progress', 'queued']) {
        const page = await get(`/actions/runs?status=${status}&per_page=100`);
        for (const r of page.workflow_runs) if (String(r.id) !== String(GITHUB_RUN_ID)) runs.push(r);
      }
      for (const r of runs) {
        r.jobs = r.status === 'in_progress' ? (await get(`/actions/runs/${r.id}/jobs?filter=latest&per_page=100`)).jobs : [];
      }
      verdict = decide(runs, { runId: GITHUB_RUN_ID, since, jobId: me?.id });
    } catch (e) {
      console.log(`::warning::Could not read the queue (${e.message}); going ahead without waiting.`);
      return;
    }
    const waited = Math.round((Date.now() - started) / 60000);
    if (!verdict.wait) {
      console.log(`Our turn after ${waited} min: ${verdict.why}.`);
      return;
    }
    if (verdict.why !== lastWhy) console.log(`Waiting (${waited} min so far): ${verdict.why}.`);
    lastWhy = verdict.why;
    if (waited >= limitMin) {
      // Better to run and maybe meet a busy database than to fail without checking anything.
      console.log(`::warning::Waited ${waited} min for the test database (${verdict.why}); going ahead.`);
      return;
    }
    await new Promise((r) => setTimeout(r, 40000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
