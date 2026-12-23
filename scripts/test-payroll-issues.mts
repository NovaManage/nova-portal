/**
 * What stops a pay run's step (lib/payroll-issues; owner, Dec 8 2026: "every error and alert shows properly,
 * explains what the issue is, and tells you how to resolve it"):
 * - each problem is one line, names what it concerns, and has one fix that goes somewhere (or is a wait);
 * - the run's own "still needs a decision" lines are sent to the place their words name;
 * - a failing check is said by name with how far out, never as a bare count;
 * - a step whose reasons no problem names still says each, with the step's one action.
 *
 * With the test project's keys in the environment (NEXT_PUBLIC_SUPABASE_URL is Nova Portal Test, and
 * SUPABASE_SERVICE_ROLE_KEY), it also works out every open run's guide, read only, and checks that every step
 * not done says what holds it this way. Never against the live project.
 *
 * Run with: npm run test:issues
 */
import assert from 'node:assert/strict';
import { ACTION, checkIssue, fallbackIssues, groupChecks, groupSame, onlyWaitsWhenLocked, problemFix, processIssues, wellFormed, type RunIssue } from '@/lib/payroll-issues';
import { plainError, isTechnical } from '@/lib/plain-error';
import { postingGate } from '@/lib/rm-post';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e: any) { failures++; console.log(`FAIL ${name}\n${e?.message ?? e}\n`); }
};
const base = '/payroll/runs/r1';

await check('a line that needs a decision goes where its own words say it is settled', () => {
  assert.equal(problemFix('No employer tax rate is in force on Dec 12, 2026, so contractors would be billed without it. Set it on Payroll setup → Rates.', base).href, '/payroll/setup#rates');
  assert.equal(problemFix('This period (Nov 30 – Dec 12, 2026) does not run in whole work weeks … Set the period to whole weeks on Payroll setup → Calendar.', base).href, '/payroll/setup#calendar');
  assert.equal(problemFix('Pat Example is paid in the file but is not assigned to any property — set that under Setup, Managers', base).href, '/payroll/setup#managers');
  assert.equal(problemFix('The invoice Elm Ridge has no Rent Manager account number against it.', base).href, '/payroll/setup#billing');
  assert.equal(problemFix('Department 40 (Grounds) is in the file but is not the department of any property, so nothing bills it', base).href, '/payroll/setup#properties');
  // Anything else: where every row of the run is laid out.
  assert.equal(problemFix('Something new', base).href, `${base}?details=import&step=post`);
});

await check('a failing check says its name and how far out, with its gap found where its line sends it', () => {
  const i = checkIssue({ label: 'Bills against invoices', ok: false, difference: -11.73, note: 'ELM is billed but reaches no invoice' },
    { bill: true, href: `${base}?details=bills&step=figures#checks` }, 0);
  assert.equal(i.text, 'Bills against invoices: doesn’t match');
  assert.equal(i.detail, 'Out by $11.73: ELM is billed but reaches no invoice');
  assert.deepEqual(i.fix, { label: 'Find the gap', href: `${base}?details=bills&step=figures#checks` });
  assert.equal(i.bill, true);
  // Hours are said in hours; a contractor's check on Step 6 goes to "Who to check" on the same step.
  const h = checkIssue({ label: 'Hours against the payroll entry', ok: false, difference: 3.5, unit: 'hours' }, { pay: ['contractor'] }, 1);
  assert.equal(h.detail, 'Out by 3.50 hours');
  assert.deepEqual(h.fix, { label: 'Find who is out', href: '#who-to-check' });
  assert.deepEqual(h.pay, ['contractor']);
  // A check whose gap is someone's pay carries words without it.
  const t = checkIssue({ label: 'Tubs', ok: false, difference: 40 }, { pay: ['contractor', 'rateValue'], plain: 'x' }, 2);
  assert.ok(t.plainDetail && !/\d/.test(t.plainDetail));
});

await check('posting\'s refusal names each failing check, never "N tie-out check(s) fail"', () => {
  const gate = postingGate({ run: { run_type: 'regular', input_source: 'api', status: 'open' }, fc: { mode: 'actual' },
    result: { checks: [{ label: 'Bills against invoices', ok: false }, { label: 'Tubs', ok: false }, { label: 'Contractors', ok: true }],
      problems: ['a', 'b'] } });
  const checks = gate.find((g) => /tie-out check/.test(g))!;
  assert.ok(checks.includes('Bills against invoices; Tubs'), checks);
  assert.ok(!/\(s\)/.test(gate.join(' ')), gate.join(' '));
  assert.ok(gate.some((g) => /^2 rows on the run still need a decision/.test(g)), gate.join(' | '));
});

await check('a step\'s reasons that no problem names are each said, with the step\'s one action', () => {
  const step = { key: 'gl', status: 'needs_you', gate: { ok: false, reasons: ['A', '', 'B'] }, cta: { label: 'Import it', href: `${base}/gl` } };
  const out = fallbackIssues(step);
  assert.deepEqual(out.map((i) => i.text), ['A', 'B']);
  assert.ok(out.every((i) => i.fix?.href === `${base}/gl`));
  // A step's action that only comes back to the step is its own button.
  assert.equal(fallbackIssues({ ...step, cta: { label: 'x', href: `${base}?step=gl` } })[0].fix!.href, ACTION);
  assert.deepEqual(fallbackIssues({ ...step, status: 'done' }), []);
  assert.deepEqual(fallbackIssues({ ...step, gate: { ok: true, reasons: [] } }), []);
});

await check('a problem with no fix, two lines, or said twice is caught', () => {
  const bad: RunIssue[] = [{ key: 'a', tone: 'stop', text: 'x', fix: null }, { key: 'a', tone: 'warn', text: 'one\ntwo', fix: { label: 'Go', href: '/' } },
    { key: 'w', tone: 'wait', text: 'Waiting', fix: null }];
  assert.deepEqual(wellFormed(bad), ['a: no fix', 'a: one line saying what is wrong', 'a: said twice']);
});

await check('Step 8 says why it is not done in every state, a failing check and the register differences together', () => {
  const at = { done: false, approvalOk: true, processedAt: null as string | null, polling: false, checks: [] as any[], diffBills: [] as any[],
    tieAcked: false, base, n: { tovi: 7 }, when: () => 'Dec 7, 9:40 AM', checkTags: () => ({ bill: true }) };
  assert.deepEqual(processIssues({ ...at, mode: 'estimate', approvalOk: false }).map((i) => [i.key, i.tone]), [['process:locked', 'wait']]);
  assert.equal(processIssues({ ...at, mode: 'estimate' })[0].fix!.href, ACTION);
  assert.equal(processIssues({ ...at, mode: 'estimate', processedAt: 'x', polling: true })[0].tone, 'wait');
  assert.equal(processIssues({ ...at, mode: 'estimate', processedAt: 'x' })[0].key, 'process:nochecks');
  // The Dec 2026 run: a tub man's check out by $40.00, and two bills moved from the register, unacknowledged.
  const both = processIssues({ ...at, mode: 'actual', checks: [{ label: 'Tubs', ok: false, difference: 40 }, { label: 'Contractors', ok: true }],
    diffBills: [{ label: 'Elm Ridge payroll', diff: 11.73 }, { label: 'Riverside payroll', diff: -11.73 }, { label: 'Same', diff: 0 }] });
  assert.deepEqual(both.map((i) => i.key), ['tie:0', 'process:diffs']);
  assert.equal(both[1].text, 'The checks differ from the register on 2 bills');
  assert.ok(both[1].detail!.startsWith('Elm Ridge payroll up $11.73; Riverside payroll down $11.73.'), both[1].detail);
  assert.equal(both[1].fix!.href, '#detail');
  assert.deepEqual(wellFormed(both), []);
  // Acknowledged, only the check is left; done, nothing.
  assert.deepEqual(processIssues({ ...at, mode: 'actual', checks: [{ label: 'Tubs', ok: false, difference: 40 }],
    diffBills: [{ label: 'Elm Ridge payroll', diff: 11.73 }], tieAcked: true }).map((i) => i.key), ['tie:0']);
  assert.deepEqual(processIssues({ ...at, mode: 'actual', done: true, checks: [{ label: 'x', ok: false }] }), []);
  // A unit paint's problem opens the unit paints, a tub's the tubs (Dec 22 2026: both opened the tubs).
  assert.equal(problemFix('Paint order 64001: no pay rate for 1 bedroom on this run’s date', base).href, `${base}/paint`);
  assert.equal(problemFix('Tub order 41455: no pay rate for tub on this run’s date', base).href, `${base}/tubs`);
  // Nov 2026 (live): Step 8 held by on-call marked at the register; its gap is in the working on Step 5.
  const onCall = processIssues({ ...at, mode: 'actual', checks: [{ label: 'On-call marked at the register, against the processed checks', ok: false, difference: 112.5 }],
    hrefOf: (c) => (/^On-call/.test(c.label) ? `${base}?step=register#working` : null) });
  assert.deepEqual(onCall[0].fix, { label: 'Open the working', href: `${base}?step=register#working` });
});

await check('a database\'s or library\'s own words are said as what happened and what to do; the portal\'s own are kept', () => {
  assert.equal(plainError('duplicate key value violates unique constraint "payroll_runs_period_key"'),
    'That is already saved: there is a record like it. Refresh the page to see it.');
  assert.match(plainError('new row violates row-level security policy for table "payroll_reminders"'), /permission/);
  assert.match(plainError('JWT expired'), /sign-in has expired/);
  assert.match(plainError('TypeError: fetch failed'), /could not reach the server/);
  assert.match(plainError('JSON object requested, multiple (or no) rows returned'), /not found/);
  assert.match(plainError('invalid input syntax for type date: "13/45/2026"'), /right form/);
  assert.match(plainError('canceling statement due to statement timeout'), /busy/);
  assert.match(plainError('null value in column "period_id" violates not-null constraint'), /missing/);
  assert.match(plainError('Cannot read properties of undefined (reading \'id\')'), /went wrong on the server/);
  assert.equal(plainError('duplicate key value violates unique constraint', 'Saving the reminder').split('. ')[0], 'Saving the reminder did not work');
  for (const own of ['That period already has a run. Open it instead.', 'Code “RG1” already exists. Edit that row instead.',
    'Posting to Rent Manager is switched off (RM_ENABLE_POSTING). Nothing was posted.', 'Bills against invoices: out by $23,505.00']) {
    assert.equal(plainError(own), own); assert.equal(isTechnical(own), false);
  }
  assert.equal(plainError(''), 'That did not work. Try again.');
});

await check('less noise: failing checks in one line naming each, like rows in one line, a locked step says only its wait', () => {
  const t = (k: string, label: string, gap: string, pay?: string[]): RunIssue => ({ key: k, tone: 'stop', text: `${label}: doesn’t match`,
    detail: `Out by ${gap}`, fix: { label: 'Find the gap', href: '/x' }, bill: true, ...(pay ? { pay } : {}) });
  const g = groupChecks([{ key: 'a', tone: 'stop', text: 'First', fix: { label: 'Go', href: '/' } },
    t('tie:0', 'Bills against invoices', '$11.73'), t('tie:1', 'Tubs', '$40.00', ['contractor'])], '/checks');
  assert.deepEqual(g.map((i) => i.key), ['a', 'ties']);
  assert.equal(g[1].text, '2 checks don’t match');
  assert.equal(g[1].detail, 'Bills against invoices; Tubs. Each has to match to the penny.');
  assert.deepEqual(g[1].figures, ['Bills against invoices: Out by $11.73', 'Tubs: Out by $40.00']);
  assert.deepEqual(g[1].pay, ['contractor'], 'the strictest tag of the lines it joins');
  assert.equal(g[1].plainDetail, g[1].detail, 'the names alone for someone without the pay');
  assert.equal(groupChecks([t('tie:0', 'Tubs', '$1.00')], '/c')[0].key, 'tie:0', 'one stays as it is');
  const rows = groupSame([1, 2, 3].map((n) => ({ key: `post:row:${n}`, tone: 'stop', text: 'A line on the run still needs a decision',
    detail: `Row ${n}`, fix: { label: 'See the row', href: '/r' } } as RunIssue)), 'post:row:', (n) => `${n} lines on the run still need a decision`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].text, '3 lines on the run still need a decision');
  assert.equal(rows[0].detail, 'Row 1 — and 2 more.');
  assert.deepEqual(rows[0].fix, { label: 'See the row', href: '/r' });
  const locked = onlyWaitsWhenLocked({ status: 'not_started', issues: [t('tie:0', 'Tubs', '$1.00'),
    { key: 'w', tone: 'wait', text: 'Waits for Step 5', fix: null }] });
  assert.deepEqual(locked.issues!.map((i) => i.key), ['w']);
  assert.equal(onlyWaitsWhenLocked({ status: 'needs_you', issues: [t('tie:0', 'Tubs', '$1.00')] }).issues!.length, 1);
});

/* ---------------------------------------------------------------- the test project, read only */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!url.includes('xyuivzejlpybxxnwtxic') || !key) {
  console.log('skip the open runs: the test project\'s keys are not in the environment');
} else {
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { loadGuide } = await import('@/lib/payroll-guide');
  const { data: runs } = await db.from('payroll_runs').select('id, run_type').eq('status', 'open').limit(6);
  for (const r of (runs ?? []) as any[]) {
    await check(`the open ${r.run_type} run ${String(r.id).slice(0, 8)}: every step not done says what holds it, and how to fix it`, async () => {
      const g: any = await loadGuide(db, r.id, null, { keep: false });
      assert.ok(g, 'the guide works out');
      for (const s of g.steps) {
        const issues: RunIssue[] = s.issues ?? [];
        assert.deepEqual(wellFormed(issues), [], `Step ${s.n} ${s.key}`);
        if (['done', 'skipped'].includes(s.status)) assert.equal(issues.length, 0, `Step ${s.n} is ${s.status} and still says a problem`);
        else if (!s.gate.ok) assert.ok(issues.length > 0, `Step ${s.n} ${s.key} is held (${s.gate.reasons.join('; ')}) and says nothing`);
        for (const i of issues) if (i.fix?.href.startsWith('#') && !['#run-action', '#detail'].includes(i.fix.href)) {
          assert.match(i.fix.href, /^#(cts-upload|group-[a-z]+|register-drop|working-.+|rm-map-.+|gl-files|gl-code|who-to-check)$/, `${s.key}: ${i.fix.href}`);
        }
      }
      assert.deepEqual(wellFormed(g.background ?? []), [], 'background');
    });
  }
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
if (failures) process.exit(1);
