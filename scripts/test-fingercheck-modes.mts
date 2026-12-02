/**
 * Preview checks must read as PREVIEW and must not close or export a run.
 *
 * Run with: npm run test:fingercheck
 */
import assert from 'node:assert/strict';
import { classifyChecks, mayFinalise, newYorkHour, morningPull } from '../lib/fingercheck-classify.ts';
import { RULES } from '../lib/payroll-exceptions.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const apiRun = { input_source: 'api', run_type: 'regular' };
const fileRun = { input_source: 'upload', run_type: 'regular' };

const checks = [{ CheckHeaderID: 1, GrossAmount: 1000 }, { CheckHeaderID: 2, GrossAmount: 500 }];
const line = (id: number, processed: string | null) =>
  ({ CheckHeaderID: id, RecordType: 'E', Code: 'RG1', Amount: 100, ProcessedDate: processed });

check('ProcessedDate null on every line: PREVIEW', () => {
  const c = classifyChecks({ checks, check_details: [line(1, null), line(1, null), line(2, null)] });
  assert.equal(c.mode, 'preview');
  assert.equal(c.previewRows, 3);
  assert.equal(c.processedRows, 0);
});

check('ProcessedDate empty string counts as unprocessed too', () => {
  const c = classifyChecks({ checks, check_details: [line(1, ''), line(2, '  ')] });
  assert.equal(c.mode, 'preview');
});

check('a PREVIEW run on the API cannot be closed or exported', () => {
  const c = classifyChecks({ checks, check_details: [line(1, null), line(2, null)] });
  const r = mayFinalise(apiRun, c.mode);
  assert.equal(r.ok, false);
  assert.match(r.reason ?? '', /preview/i);
});

check('every line dated: ACTUAL, and it may close', () => {
  const c = classifyChecks({ checks, check_details: [
    line(1, '2026-10-13T14:43:16'), line(2, '2026-10-13T14:43:16')] });
  assert.equal(c.mode, 'actual');
  assert.equal(mayFinalise(apiRun, c.mode).ok, true);
});

check('one check processed and one not: MIXED, blocked', () => {
  const c = classifyChecks({ checks, check_details: [line(1, '2026-10-13T14:43:16'), line(2, null)] });
  assert.equal(c.mode, 'mixed');
  assert.equal(mayFinalise(apiRun, c.mode).ok, false);
});

check('a check with no detail lines is treated as PREVIEW', () => {
  const c = classifyChecks({ checks, check_details: [line(1, '2026-10-13T14:43:16')] });
  assert.equal(c.processedChecks, 1);
  assert.equal(c.previewChecks, 1);
  assert.equal(c.mode, 'mixed');
  const lone = classifyChecks({ checks: [checks[1]], check_details: [] });
  assert.equal(lone.mode, 'preview');
});

check('a check whose own lines disagree is treated as PREVIEW', () => {
  const c = classifyChecks({ checks: [checks[0]],
    check_details: [line(1, '2026-10-13T14:43:16'), line(1, null)] });
  assert.equal(c.mode, 'preview');
});

check('no checks at all: ESTIMATE, which cannot close either', () => {
  const c = classifyChecks({ checks: [], check_details: [] });
  assert.equal(c.mode, 'estimate');
  assert.equal(mayFinalise(apiRun, c.mode).ok, false);
});

check('a run read from files is never held by any of this', () => {
  assert.equal(mayFinalise(fileRun, 'preview').ok, true);
  assert.equal(mayFinalise({ input_source: 'api', run_type: 'commission' }, 'preview').ok, true);
});

check('a snapshot from before ProcessedDate was kept keeps its stored mode', () => {
  const old = { CheckHeaderID: 1, RecordType: 'E', Amount: 100 };
  assert.equal(classifyChecks({ checks: [checks[0]], check_details: [old] }, 'actual').mode, 'actual');
});

check('the morning pull lands at 7:00 New York on both sides of the clock change', () => {
  // Summer: 11:00 UTC is 7:00 EDT and 12:00 UTC is 8:00.
  assert.equal(newYorkHour(new Date('2026-10-26T11:00:00Z')), 7);
  assert.equal(newYorkHour(new Date('2026-10-26T12:00:00Z')), 8);
  // Winter, after Nov 1: 11:00 UTC is 6:00 EST and 12:00 UTC is 7:00.
  assert.equal(newYorkHour(new Date('2026-11-02T11:00:00Z')), 6);
  assert.equal(newYorkHour(new Date('2026-11-02T12:00:00Z')), 7);
});

/* Monday 2 November was the first weekday on standard time, and the scheduler's
   11:00 UTC call landed at 6:00 — outside the window, as it should be. The
   12:00 one is 7:00 and does the morning's work. */
check('the morning window opens at 7:00 New York on both sides of the clock change', () => {
  const may = (iso: string) => morningPull(new Date(iso)).may;
  // Summer: 11:00 UTC is 7:00 EDT, and the hours after it are still the morning.
  assert.equal(may('2026-10-26T11:00:00Z'), true);
  assert.equal(may('2026-10-26T15:00:00Z'), true);   // 11:00 EDT, the last hour
  assert.equal(may('2026-10-26T16:00:00Z'), false);  // noon
  // Winter: 11:00 UTC is 6:00 EST and too early; 12:00 is 7:00.
  assert.equal(may('2026-11-02T11:00:00Z'), false);
  assert.equal(may('2026-11-02T12:00:00Z'), true);
  assert.equal(may('2026-11-02T15:00:00Z'), true);   // 10:00 EST
  // Nothing in the evening or the small hours.
  assert.equal(may('2026-11-02T23:00:00Z'), false);
  assert.equal(may('2026-11-03T09:00:00Z'), false);
});

check('Garden hours or pay are flagged as a dead property', () => {
  const rule = RULES.find((r) => r.key === 'dead_property')!;
  const ph = (id: number, dept: string, job: string) => ({ TimeClockPaidHourID: id, LastFirst: 'Doe, Jo',
    DateWorked: '2026-10-20', EarningCode: 'RG1', Hours: 4, cc1Code: dept, JobPunch: job });
  const flags = rule.run({ period_end: '2026-10-24', deadJobs: new Set(['69-A1']), data: {
    paid_hours: [ph(1, 'G', ''), ph(2, 'NS', '69-A1'), ph(3, 'NS', '15-B10')],
    check_details: [{ RecordType: 'E', CC1Code: 'G', JobCode: '', Code: 'RG1', Amount: 80,
      CheckHeaderID: 9, SourceRecordID: 1, LastFirst: 'Doe, Jo', ChargeDate: '2026-10-20' }],
  } });
  assert.deepEqual(flags.map((f) => f.key).sort(), ['cd:9:1', 'ph:1', 'ph:2']);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exitCode = failures ? 1 : 0;
