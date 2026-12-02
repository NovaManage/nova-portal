/**
 * The Fingercheck pull cleanup changes nothing a run shows or is worked out from (owner, Nov 26 2026;
 * scripts/sql/2026-11-26-fingercheck-pulls-cleanup.sql).
 *
 *  1. On thousands of made-up histories (open and closed runs, every mix of kinds, runs pulled 1 to 120
 *     times), every reader picks the same pulls before and after the cleanup, and still does as an open run
 *     gets new pulls afterwards.
 *  2. The run's own inputs (lib/payroll-run-inputs.ts loadRunInputs, the code every figure comes from) are
 *     identical, to the penny and the id, on the full and on the pruned pulls.
 *  3. The readers still read the windows the rule was written for: a change to one fails here first.
 *  4. scripts/sql/test-fingercheck-prune.sql is what scripts/fc-prune-fixtures.mts writes, so the SQL is held
 *     to these same expectations on the test project.
 *
 * Run with: npm run test:fingercheck-prune (also part of npm run test:fingercheck)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DAY, NOW, history, pullsToDrop, readerPicks, rng, type Pull, type Run } from './fc-prune-spec.mts';
import { loadRunInputs } from '../lib/payroll-run-inputs.ts';
import { classifyChecks } from '../lib/fingercheck-classify.ts';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

await check('every reader picks the same pulls after the cleanup, on 5,000 made-up runs', () => {
  let dropped = 0, total = 0;
  for (let seed = 1; seed <= 5000; seed++) {
    const { pulls, run } = history(seed);
    const drop = pullsToDrop(pulls, run, NOW);
    const kept = pulls.filter((p) => !drop.has(p.id));
    assert.deepEqual(readerPicks(kept), readerPicks(pulls), `run ${seed}`);
    dropped += drop.size; total += pulls.length;
  }
  assert.ok(dropped > total / 10, `the cleanup removes a fair share (${dropped} of ${total})`);
});

await check('an open run keeps picking the same pulls as it is pulled again after a cleanup', () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const { pulls, run } = history(seed);
    if (run.status === 'closed') continue;
    const r = rng(seed * 7);
    let full = pulls, kept = pulls.filter((p) => !pullsToDrop(pulls, run, NOW).has(p.id));
    let at = NOW;
    for (let k = 0; k < r.int(1, 50); k++) {
      at += r.int(2, 600) * 60_000;
      const mode = r.pick(['estimate', 'preview', 'actual', 'mixed']);
      const p = { id: `n${seed}-${k}`, pulled_at: at, mode, kind: mode === 'estimate' ? 'estimate' : r.pick(['preview', 'actual', 'mixed', mode]) };
      full = [...full, p]; kept = [...kept, p];
      assert.deepEqual(readerPicks(kept), readerPicks(full), `run ${seed}, new pull ${k}`);
      // And the next night's cleanup keeps it so.
      kept = kept.filter((x) => !pullsToDrop(kept, run, at).has(x.id));
      assert.deepEqual(readerPicks(kept), readerPicks(full), `run ${seed}, after the next cleanup`);
    }
  }
});

await check('what is never touched: a recent open run, a run closed under 30 days ago, a close time unknown, two pulls at one time', () => {
  const ps = (n: number, from: number): Pull[] => Array.from({ length: n }, (_, i) =>
    ({ id: `x${i}`, pulled_at: from + i * 3_600_000, mode: i < n / 2 ? 'estimate' : 'actual', kind: i < n / 2 ? 'estimate' : 'actual' }));
  assert.equal(pullsToDrop(ps(60, NOW - 5 * DAY), { status: 'open', closed_at: null }, NOW).size, 0);
  assert.equal(pullsToDrop(ps(60, NOW - 90 * DAY), { status: 'closed', closed_at: NOW - 29 * DAY }, NOW).size, 0);
  assert.equal(pullsToDrop(ps(60, NOW - 90 * DAY), { status: 'closed', closed_at: null }, NOW).size, 0);
  const twins = ps(60, NOW - 90 * DAY); twins[3] = { ...twins[3], pulled_at: twins[4].pulled_at };
  assert.equal(pullsToDrop(twins, { status: 'closed', closed_at: NOW - 60 * DAY }, NOW).size, 0);
  // A closed run of 60 such pulls (30 estimates, then 30 actuals) keeps its newest 31: down to its newest estimate.
  assert.equal(60 - pullsToDrop(ps(60, NOW - 90 * DAY), { status: 'closed', closed_at: NOW - 60 * DAY }, NOW).size, 31);
  // 99 pulls, the last 90 actual: the estimates are past the 40 any reader looks at, so only the latest stays.
  const many: Pull[] = Array.from({ length: 99 }, (_, i) => ({ id: `m${String(i).padStart(2, '0')}`, pulled_at: NOW - 90 * DAY + i * 3_600_000,
    mode: i < 9 ? 'estimate' : 'actual', kind: i < 9 ? 'estimate' : 'actual' }));
  assert.equal(pullsToDrop(many, { status: 'closed', closed_at: NOW - 40 * DAY }, NOW).size, 98);
  assert.deepEqual(readerPicks(many.filter((p) => !pullsToDrop(many, { status: 'closed', closed_at: NOW - 40 * DAY }, NOW).has(p.id))),
    readerPicks(many));
});

/* ------------------------------------------------- the run's own inputs, from the readers' code */

/** Enough of the database client for loadRunInputs, over rows in memory. */
function fakeDb(tables: Record<string, any[]>) {
  const q = (rows: any[]) => {
    let r = [...rows];
    const api: any = {
      select: () => api, eq: (c: string, v: any) => { r = r.filter((x) => x[c] === v); return api; },
      neq: (c: string, v: any) => { r = r.filter((x) => x[c] !== v); return api; },
      not: (c: string, op: string, v: any) => { if (op === 'is' && v === null) r = r.filter((x) => x[c] != null); return api; },
      order: (c: string, o?: { ascending?: boolean }) => { r.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (o?.ascending === false ? -1 : 1)); return api; },
      limit: (n: number) => { r = r.slice(0, n); return api; },
      maybeSingle: async () => ({ data: r[0] ?? null, error: null }),
      then: (ok: any, bad: any) => Promise.resolve({ data: r, error: null }).then(ok, bad),
    };
    return api;
  };
  return { from: (t: string) => q(tables[t] ?? []) };
}

/** A pull's data: estimates are punches only; later pulls carry checks, processed or not. Hours differ by pull. */
function pullData(i: number, mode: string) {
  const employees = [{ EmployeeID: 1, EmployeeNumber: '0101', LastFirst: 'Doe, Jo', CostCenter1: 'SP M5', CostCenter2: 'Maintenance', PayType: 'Hourly', EETaxType: 'W2' },
    { EmployeeID: 2, EmployeeNumber: '0102', LastFirst: 'Roe, Al', CostCenter1: 'NM', CostCenter2: 'Contractor', PayType: 'Hourly', EETaxType: 'NEC1099' }];
  const paid_hours = [{ TimeClockPaidHourID: i * 10 + 1, EmployeeID: 1, EarningCode: 'RG1', Hours: 30 + i, DateWorked: '2026-10-12', cc1Code: 'SP M5', cc2Code: 'Maintenance' },
    { TimeClockPaidHourID: i * 10 + 2, EmployeeID: 2, EarningCode: 'RG1', Hours: 10 + (i % 7), DateWorked: '2026-10-13', cc1Code: 'NM', cc2Code: 'Contractor' }];
  if (mode === 'estimate') return { employees, paid_hours, checks: [], check_details: [] };
  const processed = mode === 'actual' ? '2026-10-16T14:00:00' : null;
  return { employees, paid_hours,
    checks: [{ CheckHeaderID: 1, EmployeeID: 1, GrossAmount: 900 + i }, { CheckHeaderID: 2, EmployeeID: 2, GrossAmount: 300 }],
    check_details: [{ CheckHeaderID: 1, EmployeeID: 1, RecordType: 'E', Code: 'RG1', Hours: 30 + i, Amount: 900 + i, ProcessedDate: processed },
      { CheckHeaderID: 2, EmployeeID: 2, RecordType: 'E', Code: 'RG1', Hours: 10, Amount: 300, ProcessedDate: mode === 'mixed' ? null : processed }] };
}

await check('the run\'s inputs (loadRunInputs: every figure, the estimate, the checks) are identical on the full and the pruned pulls', async () => {
  let withEstimate = 0, thinned = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const { pulls, run } = history(seed);
    const rows = pulls.map((p, i) => {
      const data = pullData(i, p.mode);
      return { id: p.id, run_id: 'run-1', pulled_at: new Date(p.pulled_at).toISOString(), trigger: 'cron', mode: p.mode,
        check_date: null, period_end: '2026-10-24', counts: {}, errors: [], data, kind: classifyChecks(data, p.mode).mode };
    });
    // The kinds the cleanup sees are the readers' own reading of each pull.
    const asPulls = rows.map((x) => ({ id: x.id, pulled_at: Date.parse(x.pulled_at), mode: x.mode, kind: x.kind }));
    const drop = pullsToDrop(asPulls, run, NOW);
    const runRow = { id: 'run-1', input_source: 'api', run_type: 'regular', payroll_periods: { starts_on: '2026-10-11', ends_on: '2026-10-24' } };
    const load = (snaps: any[]) => loadRunInputs(fakeDb({ payroll_fc_snapshots: snaps }), runRow, {} as any);
    const kept = rows.filter((x) => !drop.has(x.id));
    const [a, b] = await Promise.all([load(rows), load(kept)]);
    assert.deepEqual(b, a, `run ${seed} (${drop.size} of ${rows.length} pulls removed)`);
    if (a.fc?.estimate) withEstimate++;
    if (drop.size) thinned++;
    // Pulled again afterwards (a run reopened or still open): still the same.
    const later = [0, 1, 2].map((k) => {
      const mode = ['actual', 'estimate', 'preview'][(seed + k) % 3];
      const data = pullData(500 + k, mode);
      return { ...rows[0], id: `later-${k}`, pulled_at: new Date(NOW + (k + 1) * 3_600_000).toISOString(), mode, data,
        kind: classifyChecks(data, mode).mode };
    });
    for (let k = 1; k <= later.length; k++) {
      const [c, d] = await Promise.all([load([...rows, ...later.slice(0, k)]), load([...kept, ...later.slice(0, k)])]);
      assert.deepEqual(d, c, `run ${seed}, ${k} pull(s) later`);
    }
  }
  assert.ok(withEstimate >= 20 && thinned >= 50, `real cases were tried (${withEstimate} with an estimate, ${thinned} thinned)`);
});

/* --------------------------------------------- the readers still read what the rule was written for */

await check('the readers\' windows are the ones the cleanup keeps for (a change to one must change the cleanup too)', () => {
  const src = (f: string) => fs.readFileSync(f, 'utf8');
  const inputs = src('lib/payroll-run-inputs.ts');
  assert.match(inputs, /\.eq\('run_id', run\.id\)\.order\('pulled_at', \{ ascending: false \}\)\.limit\(12\);/);
  assert.match(inputs, /const estHead = \(snaps \?\? \[\]\)\.find\(\(s: any\) => s\.mode === 'estimate'\);/);
  const compare = src('app/payroll/runs/[id]/compare/page.tsx');
  assert.match(compare, /\.eq\('run_id', id\)\.order\('pulled_at', \{ ascending: false \}\)\.limit\(40\)/);
  assert.match(compare, /if \(want === 'estimate' \? s\.mode !== 'estimate' : s\.mode === 'estimate'\) continue;/);
  assert.match(compare, /classifyChecks\(full\.data \?\? \{\}, full\.mode\)\.mode === want/);
  // Every other read of the pulls is the latest one (limit(1)), by the run's estimate id, or by the latest's id.
  const reads: string[] = [];
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []));
  for (const f of [...walk('lib'), ...walk('app')]) {
    const s = src(f);
    for (const m of s.matchAll(/from\('payroll_fc_snapshots'\)([\s\S]{0,400}?)(?:\)\s*[,;]|\n\s*\]\))/g)) {
      const q = m[1];
      if (/\.insert\(/.test(q)) continue;
      if (/\.limit\(1\)/.test(q)) continue;
      if (/\.eq\('id', (fc\.estimate\.snapshotId|full\.fc\.snapshotId|snap\.id|id|sid)\)/.test(q)) continue;
      reads.push(`${f}: ${q.replace(/\s+/g, ' ').slice(0, 120)}`);
    }
  }
  /* The three that read further back, each with the window the cleanup keeps for; and one that builds its
     query in two steps and ends it with limit(1) (lib/payroll-review-actions.ts employeeFromFingercheck). */
  const ALLOWED: [string, RegExp][] = [
    ['app/payroll/runs/[id]/compare/page.tsx', /\.limit\(40$/],
    ['lib/payroll-guide.ts', /\.limit\(40$/],
    ['lib/payroll-run-inputs.ts', /^ \.select\('id, pulled_at, trigger, mode, check_date, period_end, counts, errors'\) \.eq\('run_id', run\.id\)/],
    ['lib/payroll-review-actions.ts', /^\.select\('data->employees'$/],
  ];
  const left = reads.filter((x) => !ALLOWED.some(([f, re]) => x.startsWith(`${f}: `) && re.test(x.slice(f.length + 2))));
  assert.deepEqual(left, []);
  assert.equal(reads.length, 4, reads.join('\n'));
  assert.match(src('lib/payroll-review-actions.ts'), /let q = db\.from\('payroll_fc_snapshots'\)\.select\('data->employees'\);\n\s+if \(run\) q = q\.eq\('run_id', run\);\n\s+const \{ data: snap \} = await q\.order\('pulled_at', \{ ascending: false \}\)\.limit\(1\)/);
  // Nothing reads a pull through the pull log's link to it.
  for (const f of [...walk('lib'), ...walk('app')]) assert.doesNotMatch(src(f), /pull_log[\s\S]{0,200}snapshot_id[\s\S]{0,80}payroll_fc_snapshots/, f);
});

/* -------------------------------------------------------------- the SQL is held to the same */

await check('scripts/sql/test-fingercheck-prune.sql is what scripts/fc-prune-fixtures.mts writes from these expectations', () => {
  const out = execFileSync(process.execPath, ['--import', './scripts/alias.mjs', '--experimental-strip-types', '--no-warnings',
    'scripts/fc-prune-fixtures.mts'], { encoding: 'utf8' });
  assert.equal(out.trim(), fs.readFileSync('scripts/sql/test-fingercheck-prune.sql', 'utf8').trim(),
    'regenerate: node … scripts/fc-prune-fixtures.mts > scripts/sql/test-fingercheck-prune.sql');
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
