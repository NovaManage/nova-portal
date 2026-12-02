/**
 * The calendar opens the next fortnight — and only the next one.
 *
 * Seventeen periods from early 2026 have no run. A rule that only asked "has this period's
 * predecessor been processed?" would walk back to January and open one of them on every
 * tick. This pins the chain: a fortnight opens when the one before it really was run.
 *
 * Run with: npm run test:next-run
 */
import assert from 'node:assert/strict';
import { openDueRun } from '../lib/payroll-next-run.ts';
import { nothingOutstanding } from '../lib/payroll-auto-close.ts';
import { daysPast, lateRuns, nextProcessing } from '../lib/next-processing.ts';
import { readFileSync } from 'node:fs';

let failures = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/** The slice of Supabase that openDueRun uses, with the rows a test hands it. Rows are
    filtered by run type, as the database would. */
function fakeDb(periods: any[], runs: any[], opened: any[], types = ['regular']) {
  return {
    from(table: string) {
      let type = '';
      const api: any = {
        select: () => api, order: () => api, limit: () => api,
        eq: (col: string, v: any) => { if (col === 'run_type') type = v; return api; },
        maybeSingle: async () => ({ data: null }),
        then: undefined,
        insert: (row: any) => ({
          select: () => ({
            single: async () => {
              const made = { id: `made-${opened.length + 1}`, ...row };
              opened.push(made);
              return { data: made, error: null };
            },
          }),
        }),
        upsert: async () => ({ error: null }),
      };
      const ofType = (rows: any[]) => rows.filter((r) => (r.run_type ?? 'regular') === type);
      if (table === 'payroll_run_types') api.order = async () => ({ data: types.map((key) => ({ key })) });
      if (table === 'payroll_periods') api.order = async () => ({ data: ofType(periods) });
      if (table === 'payroll_runs') {
        api.eq = async (col: string, v: any) => { type = v; return { data: ofType(runs) }; };
      }
      if (table === 'payroll_run_events') api.insert = async () => ({ error: null });
      return api;
    },
  };
}

const period = (id: string, starts: string, ends: string, process: string) =>
  ({ id, starts_on: starts, ends_on: ends, process_on: process, run_type: 'regular' });

/* Real shape: fortnights Sunday to Saturday, payroll run the Monday after. Dates are kept
   well clear of today, so "processed" and "not yet" do not depend on when this is run. */
const P = [
  period('p1', '2025-01-05', '2025-01-18', '2025-01-20'),   // no run: the 2026 gap, in miniature
  period('p2', '2025-01-19', '2025-02-01', '2025-02-03'),   // processed long ago
  period('p3', '2025-02-02', '2025-02-15', '2099-01-16'),   // its payroll day is far off
  period('p4', '2099-01-17', '2099-01-30', '2099-02-02'),
];

await check('a fortnight whose predecessor never had a run is left alone', async () => {
  // p1 has no run, so p2 must not be opened off the back of it.
  const opened: any[] = [];
  const out = await openDueRun(fakeDb(P, [], opened));
  assert.equal(opened.length, 0, `opened ${JSON.stringify(opened)}`);
  assert.equal(out, '');
});

await check('the fortnight after a processed one opens, and only that one', async () => {
  const opened: any[] = [];
  // p2 was run and its payroll day is long past, so p3 opens. p4 waits for p3's payroll day.
  const out = await openDueRun(fakeDb(P, [{ id: 'r2', period_id: 'p2', input_source: 'api' }], opened));
  assert.equal(opened.length, 1, `opened ${opened.length}`);
  assert.equal(opened[0].period_id, 'p3');
  assert.equal(opened[0].run_type, 'regular');
  assert.match(out, /is open/);
});

await check('nothing opens twice: a fortnight that already has a run is skipped', async () => {
  const opened: any[] = [];
  const out = await openDueRun(fakeDb(P, [
    { id: 'r2', period_id: 'p2', input_source: 'api' },
    { id: 'r3', period_id: 'p3', input_source: 'api' },
  ], opened));
  // p4's predecessor p3 has its payroll day in 2099, so nothing is due.
  assert.equal(opened.length, 0);
  assert.equal(out, '');
});

await check('it does not wait for the previous run to be closed', async () => {
  const opened: any[] = [];
  // r2 is wide open — still waiting on its ledger — and p3 opens regardless.
  await openDueRun(fakeDb(P, [{ id: 'r2', period_id: 'p2', input_source: 'api', status: 'open' }], opened));
  assert.equal(opened.length, 1);
  assert.equal(opened[0].period_id, 'p3');
});

await check('the input source carries over from the run before it', async () => {
  const opened: any[] = [];
  await openDueRun(fakeDb(P, [{ id: 'r2', period_id: 'p2', input_source: 'files' }], opened));
  assert.equal(opened[0].input_source, 'files');
});

await check('a calendar that has run out says so', async () => {
  const opened: any[] = [];
  const justOne = [period('only', '2025-01-19', '2025-02-01', '2025-02-03')];
  const out = await openDueRun(fakeDb(justOne, [{ id: 'r', period_id: 'only', input_source: 'api' }], opened));
  assert.equal(opened.length, 0);
  assert.match(out, /pay calendar ends/);
  assert.match(out, /Calendar/);
});

/* Commission: monthly, 15th to 14th, processed the next day. */
const month = (id: string, starts: string, ends: string, process: string) =>
  ({ id, starts_on: starts, ends_on: ends, process_on: process, run_type: 'commission' });
const C = [
  month('c9', '2025-09-15', '2025-10-14', '2025-10-15'),
  month('c10', '2025-10-15', '2025-11-14', '2025-11-15'),
  month('c11', '2025-11-15', '2025-12-14', '2099-12-15'),
];

await check('an overdue commission month opens, even with its predecessor closed long ago', async () => {
  // Sep 2026 in miniature: September closed before closing opened the next, and October never opened.
  const opened: any[] = [];
  const out = await openDueRun(fakeDb(C, [{ id: 'k9', period_id: 'c9', input_source: 'upload', run_type: 'commission' }],
    opened, ['regular', 'commission']));
  assert.equal(opened.length, 1, `opened ${JSON.stringify(opened)}`);
  assert.equal(opened[0].period_id, 'c10');
  assert.equal(opened[0].run_type, 'commission');
  assert.equal(opened[0].input_source, 'upload');
  assert.match(out, /commission run .* is open/);
});

await check('the next commission month waits for the one before it to be processed', async () => {
  const opened: any[] = [];
  await openDueRun(fakeDb(C, [
    { id: 'k9', period_id: 'c9', run_type: 'commission' },
    { id: 'k10', period_id: 'c10', run_type: 'commission' },
  ], opened, ['regular', 'commission']));
  // c11's predecessor c10 was processed, so c11 opens; nothing after it.
  assert.equal(opened.length, 1);
  assert.equal(opened[0].period_id, 'c11');
  assert.equal(opened[0].input_source, 'upload', 'a commission run with no source is a file upload');
});

await check('both run types are opened on the same tick, neither from the other\'s periods', async () => {
  const opened: any[] = [];
  await openDueRun(fakeDb([...P, ...C], [
    { id: 'r2', period_id: 'p2', input_source: 'api' },
    { id: 'k9', period_id: 'c9', input_source: 'upload', run_type: 'commission' },
  ], opened, ['regular', 'commission']));
  assert.deepEqual(opened.map((o) => `${o.run_type}:${o.period_id}`).sort(), ['commission:c10', 'regular:p3']);
});

await check('an inactive run type is left alone', async () => {
  const opened: any[] = [];
  await openDueRun(fakeDb(C, [{ id: 'k9', period_id: 'c9', run_type: 'commission' }], opened, ['regular']));
  assert.equal(opened.length, 0);
});

await check("Home's next processing is the next date to come; a run past its date is counted as late, not shown as next", () => {
  // Nov 16: the commission run was due Nov 15 (late), the pay run is due Nov 23.
  assert.deepEqual(nextProcessing(['2026-11-23', '2026-11-15', '2026-12-15'], '2026-11-16'), { next: '2026-11-23', past: 1 });
  // Due today is still next, not late.
  assert.deepEqual(nextProcessing(['2026-11-16'], '2026-11-16'), { next: '2026-11-16', past: 0 });
  // Every open run past its date: nothing next, all counted.
  assert.deepEqual(nextProcessing(['2026-11-10', null, '2026-11-15'], '2026-11-16'), { next: null, past: 2 });
  assert.deepEqual(nextProcessing([], '2026-11-16'), { next: null, past: 0 });
});

await check('a run past its process date is late, by one rule, wherever it is shown (SH-01, PAY-06)', () => {
  assert.equal(daysPast('2026-10-28', '2026-11-17'), 20);
  assert.equal(daysPast('2026-11-17', '2026-11-17'), 0);
  assert.equal(daysPast('2026-11-23', '2026-11-17'), -6);
  assert.equal(daysPast(null, '2026-11-17'), null);
  const p = (process_on: string | null) => ({ payroll_periods: process_on ? { process_on } : null });
  const late = lateRuns([
    { id: 'oct', status: 'open', ...p('2026-10-28') }, { id: 'nov', status: 'open', ...p('2026-11-23') },
    { id: 'old', status: 'closed', ...p('2026-09-30') }, { id: 'sep', status: 'open', ...p('2026-10-14') },
    { id: 'none', status: 'open', ...p(null) }, { id: 'today', status: 'open', ...p('2026-11-17') },
  ], '2026-11-17');
  // Open runs past their date only (not closed, not due today, not dateless), the longest late first.
  assert.deepEqual(late.map((r) => [r.id, r.late]), [['sep', 34], ['oct', 20]]);
  // Home, the module menu, the overview and the runs list all ask the same rule, on New York's day.
  const src = (f: string) => readFileSync(f, 'utf8');
  assert.ok(/const late = daysPast\(proc, today\);/.test(src('lib/home-queue.ts')));
  const menu = src('lib/module-status.ts');
  assert.ok(/const late = lateRuns\(\(open \?\? \[\]\) as any\[\], todayNY\(\)\);/.test(menu) && /badge: late\.length,/.test(menu));
  assert.ok(/process_on/.test(menu.slice(menu.indexOf("if (granted.includes('payroll'))"))), 'the menu reads the process date');
  const overview = src('app/payroll/page.tsx');
  assert.ok(/const late = lateRuns\(allRuns, todayNY\(\)\);/.test(overview) && /const offCourse = issuesOff \+ late\.length;/.test(overview));
  assert.ok(/daysPast\(r\.payroll_periods\?\.process_on, todayNY\(\)\)/.test(src('app/payroll/runs/RunList.tsx')));
});

check('a run closes by itself only when nothing is outstanding through Step 12, the bills paid included (owner, Nov 24 2026)', () => {
  const st = (over: Record<string, any> = {}) => ['start', 'review', 'tubs', 'entry', 'register', 'figures', 'tovi', 'process', 'post', 'gl', 'pay', 'wire', 'close']
    .map((key) => ({ key, status: key === 'close' ? 'needs_you' : 'done', gate: { ok: true }, ...(over[key] ?? {}) }));
  assert.equal(nothingOutstanding(st()), true);
  assert.equal(nothingOutstanding(st({ wire: { status: 'skipped' } })), true);              // the wire off
  assert.equal(nothingOutstanding(st({ pay: { status: 'waiting' } })), false);              // a bill not yet paid
  assert.equal(nothingOutstanding(st({ gl: { status: 'needs_you' } })), false);
  assert.equal(nothingOutstanding(st({ close: { status: 'waiting', gate: { ok: false } } })), false);  // MyCTSavings not submitted
  assert.equal(nothingOutstanding(st({ close: { status: 'done' } })), false);               // already closed
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
