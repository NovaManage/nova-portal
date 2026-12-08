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
import { ACTION, checkIssue, fallbackIssues, problemFix, wellFormed, type RunIssue } from '@/lib/payroll-issues';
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
