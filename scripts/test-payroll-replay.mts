/**
 * The blocks pay runs have actually hit, played back on the test project, to see that each is said the way
 * it should be: what is wrong, what it concerns, and the one thing to do (owner, Dec 8 2026: "look at all
 * previous runs for that run's blocks that it had and replicate it in the test project to make sure it works
 * the way it should").
 *
 * The blocks, from the runs' own record (the pull requests and code that fixed them):
 *  1. Posting refused because a row on the run still needed a decision; each click started a job that
 *     stopped at once, and the page said nothing (#26).
 *  2. Tie-out checks failing (the tub man's and the painters' pay against Fingercheck), holding Step 8
 *     and blocking Step 9 as "2 tie-out check(s) fail" (#30).
 *  3. Step 8 waiting on register differences nobody had acknowledged, unseen beside the failing check.
 *  4. Unit paints not decided, holding Step 3 (#25, #29).
 *  5. A posting job that stopped, one that stopped answering, and a location's first post paused.
 *  6. The work the portal does on its own failing out of sight: a refused Fingercheck pull, an email that
 *     did not go, the ledger check, a punch change Fingercheck did not take (four on the Nov 8 – 21 run).
 *  7. From the live runs' history (read Dec 8 2026): the general ledger's ACH journal without the tax service
 *     (Oct 25 – Nov 7, looked at eight times), and Step 8 skipped with its checks still failing (Nov 22 – Dec 5),
 *     after posting was refused seven times on a row needing a decision and the two pay checks.
 *  8. A painter's pay: what was typed in for them on the run before listed to enter again, and a register that
 *     does not pay them the paints included passed at Step 5 (Dec 6 – 19, found Dec 22 2026).
 *
 * It builds its own run (a fortnight no other run uses) from a copy of the seed's time cards, with invented
 * processed checks so Steps 8 and 9 can be reached, plays each block on it, works the guide out (read only,
 * as the page does) and checks what it says. Everything it adds is removed at the end, whatever happens; the
 * seed is only read. Test project only.
 *
 * Run with: npm run test:replay            (add -- --keep to leave the run in place to look at; -- --remove to take it away)
 */
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { wellFormed, type RunIssue } from '@/lib/payroll-issues';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!url.includes('xyuivzejlpybxxnwtxic') || !key) {
  console.log('skip: the test project\'s keys are not in the environment (this never runs anywhere else)');
  process.exit(0);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const keep = process.argv.includes('--keep');
const onlyRemove = process.argv.includes('--remove');

const PERIOD = 'b10c0000-0000-4000-8000-000000000001';
const RUN = 'b10c0000-0000-4000-8000-000000000002';
const SNAP_EST = 'b10c0000-0000-4000-8000-000000000003';
const SNAP_ACT = 'b10c0000-0000-4000-8000-000000000004';
/** The two payrolls before it, for what is carried forward to Payroll Entry (block 8 only). */
const EARLIER = ['b10c0000-0000-4000-8000-000000000011', 'b10c0000-0000-4000-8000-000000000012'];
const SEED_SNAP = '5eed0000-0000-4000-8000-000000000003';
const START = '2026-09-13', END = '2026-09-26', PROCESS = '2026-09-28';
const SHIFT = 14;   // the seed's fortnight is Sep 27 – Oct 10: its days move back two weeks
const base = `/payroll/runs/${RUN}`;

let failures = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e: any) { failures++; console.log(`FAIL ${name}\n${e?.message ?? e}\n`); }
};
const must = async (p: PromiseLike<{ error: any }>, what: string) => { const { error } = await p; if (error) throw new Error(`${what}: ${error.message}`); };

async function removeEarlier() {
  for (const id of EARLIER) {
    await db.from('payroll_fc_snapshots').delete().eq('run_id', id);
    await db.from('payroll_runs').delete().eq('id', id);
    await db.from('payroll_periods').delete().eq('id', id);
  }
}

async function remove() {
  await removeEarlier();
  for (const t of ['payroll_run_events', 'payroll_rm_jobs', 'payroll_fc_pull_log', 'payroll_punch_edits', 'payroll_run_inputs', 'payroll_gl',
    'payroll_run_cache', 'payroll_run_guide', 'payroll_notifications_sent']) {
    await db.from(t).delete().eq('run_id', RUN);
  }
  await db.from('payroll_fc_snapshots').delete().eq('run_id', RUN);
  await db.from('payroll_runs').delete().eq('id', RUN);
  await db.from('payroll_periods').delete().eq('id', PERIOD);
  const { count } = await db.from('payroll_runs').select('id', { count: 'exact', head: true }).eq('id', RUN);
  assert.equal(count ?? 0, 0, 'the scenario run is gone');
}

/** The seed's days, two weeks earlier, everywhere they appear in a copy of its pull. */
const shifted = (data: any) => JSON.parse(JSON.stringify(data).replace(/2026-(09|10)-(\d{2})/g, (m) => {
  const d = new Date(Date.parse(`${m}T12:00:00Z`) - SHIFT * 86400000).toISOString().slice(0, 10);
  return d;
}));

/** Invented processed checks from the time cards: one check a person, each line dated as processed. */
function withChecks(data: any) {
  const by = new Map<string, any[]>();
  for (const l of data.paid_hours ?? []) by.set(String(l.EmployeeID), [...(by.get(String(l.EmployeeID)) ?? []), l]);
  const checks: any[] = [], details: any[] = [];
  let n = 900000, src = 1;
  for (const [emp, lines] of by) {
    const id = ++n;
    const gross = Math.round(lines.reduce((t, l) => t + Number(l.Amount ?? 0), 0) * 100) / 100;
    const ssec = Math.round(gross * 0.124 * 100) / 100, medi = Math.round(gross * 0.029 * 100) / 100;
    checks.push({ CheckHeaderID: id, EmployeeID: emp, CheckDate: `${PROCESS}T00:00:00`, GrossAmount: gross,
      TotalEmployerTaxes: Math.round((ssec + medi) / 2 * 100) / 100, NetAmount: Math.round(gross * 0.78 * 100) / 100 });
    for (const l of lines) {
      details.push({ CheckHeaderID: id, EmployeeID: emp, EmployeeNumber: l.EmployeeNumber, LastFirst: l.LastFirst, RecordType: 'E',
        CodeType: /^OT/.test(l.EarningCode) ? 'OT' : 'GROSS', Code: l.EarningCode, Amount: l.Amount, Hours: l.Hours,
        CC1Code: l.cc1Code, CC2Code: l.cc2Code, JobCode: l.JobPunch, ProcessedDate: `${PROCESS}T00:00:00`, SourceRecordID: src++ });
    }
    for (const [code, amt] of [['SSEC', ssec], ['MEDI', medi]] as const) {
      details.push({ CheckHeaderID: id, EmployeeID: emp, RecordType: 'T', CodeType: code, Code: code, Amount: amt,
        ProcessedDate: `${PROCESS}T00:00:00`, SourceRecordID: src++ });
    }
  }
  return { ...data, checks, check_details: details };
}

/** A Preview register from the same people, every row in each person's home department as a register has it. */
function register(data: any) {
  const emp = new Map((data.employees ?? []).map((e: any) => [String(e.EmployeeID), e]));
  const rows = (data.checks ?? []).map((c: any) => {
    const e: any = emp.get(String(c.EmployeeID)) ?? {};
    const hours = (data.check_details ?? []).filter((d: any) => d.CheckHeaderID === c.CheckHeaderID && d.RecordType === 'E')
      .reduce((t: number, d: any) => t + Number(d.Hours ?? 0), 0);
    return { name: String(e.LastFirst ?? ''), number: String(e.EmployeeNumber ?? ''), type: String(e.EETaxType ?? ''), hours,
      gross: c.GrossAmount, deductions: 0, eeTax: 0, erTax: c.TotalEmployerTaxes, directDeposit: c.NetAmount, net: c.NetAmount };
  });
  const sum = (k: string) => Math.round(rows.reduce((t: number, r: any) => t + Number(r[k] ?? 0), 0) * 100) / 100;
  return { rows, control: { checks: rows.length, hours: sum('hours'), gross: sum('gross'), deductions: 0, eeTax: 0,
    erTax: sum('erTax'), directDeposit: sum('directDeposit'), net: sum('net') } };
}

async function build() {
  const { data: seed } = await db.from('payroll_fc_snapshots').select('data').eq('id', SEED_SNAP).maybeSingle();
  if (!seed?.data) throw new Error('the seed\'s pull is not on the test project: run the seed first (scripts/test-data)');
  const est = shifted(seed.data);
  const act = withChecks(est);
  const reg = register(act);
  await must(db.from('payroll_periods').insert({ id: PERIOD, run_type: 'regular', starts_on: START, ends_on: END, process_on: PROCESS }), 'period');
  await must(db.from('payroll_runs').insert({ id: RUN, period_id: PERIOD, status: 'open', run_type: 'regular', input_source: 'api' }), 'run');
  const counts = (d: any) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]));
  await must(db.from('payroll_fc_snapshots').insert({ id: SNAP_EST, run_id: RUN, pulled_at: '2026-09-27T11:00:00Z', trigger: 'cron',
    period_start: START, period_end: END, mode: 'estimate', counts: counts(est), errors: [], data: est }), 'estimate pull');
  await must(db.from('payroll_fc_snapshots').insert({ id: SNAP_ACT, run_id: RUN, pulled_at: '2026-09-28T15:00:00Z', trigger: 'cron',
    period_start: START, period_end: END, check_date: PROCESS, mode: 'actual', counts: counts(act), errors: [], data: act }), 'processed pull');
  await must(db.from('payroll_run_inputs').insert({ run_id: RUN, source: 'preview_register', rows: reg.rows, row_count: reg.rows.length,
    control: reg.control, file_name: 'Payroll Preview Register (invented).pdf', imported_at: '2026-09-28T13:00:00Z' }), 'register');
  // Approved and processed: the approval stands on the processed figures (lib/payroll-guide stillStands).
  await must(db.from('payroll_run_guide').insert({ run_id: RUN, state: {
    tovi: { sent_at: '2026-09-28T13:30:00Z', approved_at: '2026-09-28T14:00:00Z', fingerprint: 'estimate|', approved_label: 'by his link' },
    processed: { at: '2026-09-28T14:30:00Z', by: null } } }), 'guide state');
}

const guideNow = async () => {
  const { loadGuide } = await import('@/lib/payroll-guide');
  const g: any = await loadGuide(db, RUN, null, { keep: false });
  assert.ok(g, 'the guide works out');
  for (const s of g.steps) assert.deepEqual(wellFormed(s.issues ?? []), [], `Step ${s.n} ${s.key}`);
  assert.deepEqual(wellFormed(g.background ?? []), [], 'background');
  return g;
};
const step = (g: any, k: string) => g.steps.find((s: any) => s.key === k);
const keys = (xs: RunIssue[]) => xs.map((i) => i.key);
const noBareCounts = (xs: RunIssue[]) => xs.forEach((i) => assert.ok(!/\(s\)/.test(`${i.text} ${i.detail ?? ''}`), `a bare count: ${i.text}`));
const clearJobs = async () => {
  await db.from('payroll_rm_jobs').delete().eq('run_id', RUN);
  await db.from('payroll_run_events').delete().eq('run_id', RUN);
  await db.from('payroll_fc_pull_log').delete().eq('run_id', RUN);
  await db.from('payroll_punch_edits').delete().eq('run_id', RUN);
};

await remove();
if (onlyRemove) { console.log('removed'); process.exit(0); }
try {
  await build();
  const { data: who } = await db.from('profiles').select('id').limit(1).maybeSingle();

  await check('the run reaches Steps 8 and 9 on processed checks', async () => {
    const g = await guideNow();
    assert.equal(g.header.modeKey, 'actual', 'the invented checks read as processed');
    assert.equal(step(g, 'tovi').status, 'done', 'approved');
  });

  await check('blocks 1 and 2: Step 9 names each row that needs a decision and each failing check, each with where it is put right', async () => {
    const g = await guideNow();
    const post = step(g, 'post');
    const rows = post.issues.filter((i: RunIssue) => i.key.startsWith('post:row'));
    const ties = post.issues.filter((i: RunIssue) => i.key === 'ties' || i.key.startsWith('tie:'));
    assert.ok(rows.length + ties.length > 0, `Step 9 is held by something: ${keys(post.issues).join(', ')}`);
    // Less noise: the rows are one line with how many, each one under Show the figures, with where it is settled.
    assert.ok(rows.length <= 1, 'one line for the rows');
    for (const i of rows) { assert.match(i.text, /line(s)? on the run still need/); assert.ok(i.detail && i.fix?.href, i.key); }
    if (rows[0]?.key === 'post:row') assert.ok((rows[0].figures ?? []).length > 1, 'every row is listed under the figures');
    // The failing checks named in one line, each with how far out under the figures.
    assert.ok(ties.length <= 1, 'one line for the checks');
    const failing = (step(g, 'figures').data?.tieFail ?? []).length;
    if (failing > 1) {
      assert.equal(ties[0].text, `${failing} checks don’t match`);
      assert.equal(ties[0].figures!.length, failing);
      assert.ok(ties[0].figures!.every((f) => /Out by /.test(f)));
    }
    // Step 6, where they are put right, keeps one line each.
    assert.equal(step(g, 'figures').issues.filter((i: RunIssue) => i.key.startsWith('tie:')).length, failing);
    noBareCounts(post.issues);
    // The posting gate itself names the checks (the toast and the Rent Manager page say it).
    const { postingGate } = await import('@/lib/rm-post');
    const { computeRunFull } = await import('@/lib/payroll-run-compute');
    const gate = postingGate(await computeRunFull(db, RUN));
    assert.ok(!gate.some((x) => /\d+ tie-out check\(s\)/.test(x)), gate.join(' | '));
  });

  await check('blocks 2 and 3: Step 8 says the failing checks and, beside them, the register differences to look at', async () => {
    const g = await guideNow();
    const p = step(g, 'process');
    assert.notEqual(p.status, 'done');
    assert.ok(p.issues.length > 0, 'Step 8 says why it is not done');
    const ties = p.issues.filter((i: RunIssue) => i.key === 'ties' || i.key.startsWith('tie:'));
    const failing = (g.steps.find((s: any) => s.key === 'figures')?.data?.tieFail ?? []).length;
    assert.equal(ties.length, failing ? 1 : 0, 'the failing checks, in one line');
    if (failing > 1) assert.equal(ties[0].figures!.length, failing, 'every failing check, by name');
    if (p.data.diffsExist) {
      const d = p.issues.find((i: RunIssue) => i.key === 'process:diffs');
      assert.ok(d, 'the register differences are said beside the checks');
      assert.equal(d.fix.href, '#detail');
      // Acknowledged on these figures: the differences go, the checks stay.
      const { data: gs } = await db.from('payroll_run_guide').select('state').eq('run_id', RUN).maybeSingle();
      await db.from('payroll_run_guide').update({ state: { ...gs!.state, tieAck: { fingerprint: p.data.fingerprint } } }).eq('run_id', RUN);
      const after = step(await guideNow(), 'process');
      assert.ok(!keys(after.issues).includes('process:diffs'));
      assert.deepEqual(keys(after.issues), keys(ties));
      await db.from('payroll_run_guide').update({ state: gs!.state }).eq('run_id', RUN);
    } else console.log('     (this copy of the seed moves no bill between the register and the checks; the branch is in test:issues)');
  });

  await check('a step locked behind another says only what it waits for; Close names the steps in its way in one line', async () => {
    const g = await guideNow();
    for (const s of g.steps.filter((x: any) => x.status === 'not_started' && (x.issues ?? []).some((i: RunIssue) => i.tone === 'wait'))) {
      assert.ok(s.issues.every((i: RunIssue) => i.tone === 'wait'), `Step ${s.n}`);
    }
    const close = step(g, 'close');
    assert.ok(close.issues.filter((i: RunIssue) => i.key.startsWith('close:') && !['close:cts', 'close:final', 'close:steps'].includes(i.key)).length <= 1);
  });

  await check('block 5: a post that stopped answering is not "posting"; it says so with Post again', async () => {
    await clearJobs();
    await must(db.from('payroll_rm_jobs').insert({ run_id: RUN, keys: ['all'], total: 16, done: 5, status: 'running', started_by: who?.id,
      started_at: new Date(Date.now() - 20 * 60000).toISOString(), heartbeat_at: new Date(Date.now() - 12 * 60000).toISOString(),
      message: null }), 'stalled job');
    const post = step(await guideNow(), 'post');
    assert.notEqual(post.status, 'working');
    assert.equal(post.data.job.status, 'stalled');
    const i = post.issues.find((x: RunIssue) => x.key === 'post:stalled');
    assert.ok(i, keys(post.issues).join(', '));
    // Post again only when nothing else stops it (the seed's rows do): otherwise the way to the documents.
    assert.deepEqual(i.fix, post.data.blocked ? { label: 'Review the documents', href: `${base}?step=post&open=documents` }
      : { label: 'Post again', href: '#run-action' });
  });

  await check('block 5: a location\'s first post paused for a look says which bill, with continue', async () => {
    await clearJobs();
    await must(db.from('payroll_rm_jobs').insert({ run_id: RUN, keys: ['all'], total: 16, done: 1, status: 'done', started_by: who?.id,
      started_at: new Date(Date.now() - 5 * 60000).toISOString(), heartbeat_at: new Date().toISOString(), finished_at: new Date().toISOString(),
      message: 'Posted 1 of 16. First post to Test Location: check Bill #4512 in Rent Manager, then continue.' }), 'paused job');
    const post = step(await guideNow(), 'post');
    const i = post.issues.find((x: RunIssue) => x.key === 'post:paused');
    assert.ok(i && /Bill #4512/.test(i.text), keys(post.issues).join(', '));
  });

  await check('block 6: a pull Fingercheck refused shows on every step, with Pull again', async () => {
    await clearJobs();
    await must(db.from('payroll_fc_pull_log').insert({ run_id: RUN, snapshot_id: null, trigger: 'cron', mode: null,
      errors: ['checks: HTTP 503', 'check_details: HTTP 503'], pulled_at: new Date().toISOString() }), 'refused pull');
    const g = await guideNow();
    const i = (g.background as RunIssue[]).find((x) => x.key === 'bg:pull');
    assert.ok(i && /not kept/.test(i.text) && /HTTP 503/.test(i.detail!), JSON.stringify(g.background));
    assert.equal(i.fix!.label, 'Pull again');
    assert.match(step(g, 'start').did.map((d: any) => d.text).join(' '), /was not kept/);
  });

  await check('block 6: the watcher\'s failures stay until they come right; a later success clears them', async () => {
    await clearJobs();
    const { jobOutcome } = await import('@/lib/payroll-notify');
    await jobOutcome(db, RUN, 'wire_notice', 'wire', false, 'The wire reminder could not be emailed. Nobody is on the notice list (Payroll setup › People and emails).');
    await jobOutcome(db, RUN, 'gl_check', 'gl', false, 'The portal could not look for the general ledger in Rent Manager: Rent Manager is not connected.');
    await jobOutcome(db, RUN, 'gl_check', 'gl', false, 'The portal could not look for the general ledger in Rent Manager: Rent Manager is not connected.');
    const { count } = await db.from('payroll_run_events').select('id', { count: 'exact', head: true }).eq('run_id', RUN).eq('kind', 'job_failed');
    assert.equal(count, 2, 'the same failure twice is said once');
    let bg: RunIssue[] = (await guideNow()).background;
    assert.deepEqual(keys(bg).sort(), ['bg:gl_check', 'bg:wire_notice']);
    assert.deepEqual(bg.find((x) => x.key === 'bg:wire_notice')!.fix, { label: 'Add to the notice list', href: '/payroll/setup#notices' });
    assert.equal(bg.find((x) => x.key === 'bg:gl_check')!.fix!.label, 'Look now');
    await jobOutcome(db, RUN, 'gl_check', 'gl', true, 'The portal looked for the general ledger in Rent Manager again.');
    bg = (await guideNow()).background;
    assert.deepEqual(keys(bg), ['bg:wire_notice'], 'the ledger check came right');
  });

  await check('block 6: a punch change Fingercheck refused stays until a later change to that day\'s card goes through', async () => {
    await clearJobs();
    const day = `${START.slice(0, 8)}15`;
    await must(db.from('payroll_punch_edits').insert({ run_id: RUN, employee_id: 'E-TEST', employee_number: '9001', action: 'edit',
      work_date: day, status: 'refused', error: 'The punch overlaps another punch', requested_by: who?.id,
      requested_at: new Date(Date.now() - 60000).toISOString() }), 'refused punch');
    let i = ((await guideNow()).background as RunIssue[]).find((x) => x.key === 'bg:punches');
    assert.ok(i && /overlaps/.test(i.detail!), 'said, with what Fingercheck answered');
    await must(db.from('payroll_punch_edits').insert({ run_id: RUN, employee_id: 'E-TEST', employee_number: '9001', action: 'edit',
      work_date: day, status: 'done', verified: true, requested_by: who?.id, requested_at: new Date().toISOString() }), 'later punch');
    i = ((await guideNow()).background as RunIssue[]).find((x) => x.key === 'bg:punches');
    assert.equal(i, undefined, 'put right by the later change');
  });

  await check('block 7: the ledger\'s ACH journal without the tax service is said with what is missing', async () => {
    await must(db.from('payroll_gl').insert({ run_id: RUN, checked_at: new Date().toISOString(), result: { checkDate: PROCESS,
      tie: { imported: true, ok: false, importedAt: '2026-09-29T10:00:00',
        checks: [{ number: '1001', name: 'Example, Pat', journalId: 77, ok: true }],
        ach: { journalId: 78, ok: false, why: 'the tax service (1,867.87) is not on it' }, twice: [], accounts: [] } } }), 'ledger');
    const gl = step(await guideNow(), 'gl');
    const i = gl.issues.find((x: RunIssue) => x.key === 'gl:ach');
    assert.ok(i, keys(gl.issues).join(', '));
    assert.equal(i.text, 'The ACH journal doesn’t tie');
    assert.match(i.detail!, /tax service/);
    await db.from('payroll_gl').delete().eq('run_id', RUN);
  });

  await check('block 7: Step 8 skipped with its checks still failing: Step 9 still names them', async () => {
    const { data: gs } = await db.from('payroll_run_guide').select('state').eq('run_id', RUN).maybeSingle();
    const g0 = await guideNow();
    const fp = step(g0, 'process').data.fingerprint;
    await db.from('payroll_run_guide').update({ state: { ...gs!.state, steps: { ...(gs!.state.steps ?? {}),
      process: { override: { reason: 'Checked by hand against Fingercheck', by: null, at: new Date().toISOString(), fingerprint: fp } } } } }).eq('run_id', RUN);
    const g = await guideNow();
    assert.equal(step(g, 'process').status, 'done', 'the skip stands');
    assert.deepEqual(step(g, 'process').issues, []);
    const post = step(g, 'post');
    const failing = (step(g, 'figures').data?.tieFail ?? []).length;
    if (failing) assert.ok(post.issues.some((i: RunIssue) => i.key === 'ties' || i.key.startsWith('tie:')), 'posting still says the checks');
    await db.from('payroll_run_guide').update({ state: gs!.state }).eq('run_id', RUN);
  });

  await check('block 8: a painter paid what no included paint owes holds Step 5, and last run\'s painter pay is never listed to enter again', async () => {
    const { data: set } = await db.from('payroll_settings').select('value').eq('key', 'appwork_paint_painters').maybeSingle();
    const painter = JSON.parse(String(set?.value ?? '[]'))[0];
    assert.ok(painter?.fcNumber, 'the paint seed\'s painters are on the test project (scripts/test-data/seed-paint.mts)');
    // Before processing, with this run's own register: the painter on it at a flat amount, no paints included.
    const { data: act } = await db.from('payroll_fc_snapshots').select('data, counts').eq('id', SNAP_ACT).maybeSingle();
    const { data: est } = await db.from('payroll_fc_snapshots').select('data').eq('id', SNAP_EST).maybeSingle();
    const { data: reg } = await db.from('payroll_run_inputs').select('rows, control').eq('run_id', RUN).eq('source', 'preview_register').maybeSingle();
    const person = (number: string, id: string, name: string) => ({ ...est!.data.employees[0], EmployeeID: id, EmployeeNumber: number, LastFirst: name,
      EETaxType: 'NEC1099', CostCenter2: 'Contractor' });
    const people = [person(painter.fcNumber, '990471', 'PAINTER, INVENTED'), person('9907', '990007', 'HELPER, INVENTED')];
    const flat = (p: any, amount: number) => ({ CheckHeaderID: 1, EmployeeID: p.EmployeeID, EmployeeNumber: p.EmployeeNumber, LastFirst: p.LastFirst,
      RecordType: 'E', CodeType: 'GROSS', Code: 'RG1', Amount: amount, Hours: 0, ProcessedDate: '2026-09-14T00:00:00' });
    const row = (p: any, gross: number) => ({ name: p.LastFirst, number: p.EmployeeNumber, type: 'NEC1099', hours: 0, gross, deductions: 0, eeTax: 0, erTax: 0, directDeposit: gross, net: gross });
    const c = reg!.control, add = 1400;
    try {
      await must(db.from('payroll_fc_snapshots').delete().eq('id', SNAP_ACT), 'processed pull off');
      await must(db.from('payroll_fc_snapshots').update({ data: { ...est!.data, employees: [...est!.data.employees, ...people] } }).eq('id', SNAP_EST), 'people');
      await must(db.from('payroll_run_inputs').update({ rows: [...reg!.rows, row(people[0], add)], control: { ...c, checks: c.checks + 1, gross: c.gross + add,
        directDeposit: c.directDeposit + add, net: c.net + add } }).eq('run_id', RUN).eq('source', 'preview_register'), 'register');
      // The two payrolls before: the painter and someone else each paid a flat amount on the last one only.
      for (const [n, start, end, lines] of [[1, '2026-08-30', '2026-09-12', [flat(people[0], 3500), flat(people[1], 125)]], [2, '2026-08-16', '2026-08-29', [{ ...flat(people[1], 60), Code: 'BO' }]]] as any[]) {
        const id = EARLIER[n - 1];
        await must(db.from('payroll_periods').insert({ id, run_type: 'regular', starts_on: start, ends_on: end, process_on: end }), 'earlier period');
        await must(db.from('payroll_runs').insert({ id, period_id: id, status: 'closed', run_type: 'regular', input_source: 'api' }), 'earlier run');
        await must(db.from('payroll_fc_snapshots').insert({ id, run_id: id, pulled_at: `${end}T15:00:00Z`, trigger: 'cron', period_start: start, period_end: end, mode: 'actual',
          counts: {}, errors: [], data: { checks: [{ CheckHeaderID: 1, CheckDate: `${end}T00:00:00` }], check_details: lines } }), 'earlier pull');
      }
      const g = await guideNow();
      const s5 = step(g, 'register');
      assert.notEqual(s5.status, 'done', 'Step 5 does not pass a painter paid for nothing');
      assert.match(s5.statusText, new RegExp(painter.name));
      const i = s5.issues.find((x: RunIssue) => x.key === 'register:paint:0');
      assert.ok(i, keys(s5.issues).join(', '));
      assert.ok(!/1,400/.test(`${(i as any).plain} ${(i as any).plainDetail}`), 'the words without pay do not say it');
      const todo = step(g, 'entry').todo.map((t: any) => t.text);
      assert.ok(todo.some((t: string) => /\$125\.00/.test(t)), `other hand-entered pay is still listed: ${todo.join(' | ')}`);
      assert.ok(!todo.some((t: string) => /3,500/.test(t)), 'the painter\'s is not');
    } finally {
      await removeEarlier();
      await db.from('payroll_fc_snapshots').update({ data: est!.data }).eq('id', SNAP_EST);
      await db.from('payroll_run_inputs').update({ rows: reg!.rows, control: reg!.control }).eq('run_id', RUN).eq('source', 'preview_register');
      await must(db.from('payroll_fc_snapshots').insert({ id: SNAP_ACT, run_id: RUN, pulled_at: '2026-09-28T15:00:00Z', trigger: 'cron',
        period_start: START, period_end: END, check_date: PROCESS, mode: 'actual', counts: act!.counts, errors: [], data: act!.data }), 'processed pull back');
    }
  });

  await check('block 4: unit paints not decided hold Step 3, with the way to them (the seed\'s open run, read only)', async () => {
    const { loadGuide } = await import('@/lib/payroll-guide');
    const { data: runs } = await db.from('payroll_runs').select('id').eq('status', 'open').eq('run_type', 'regular');
    let seen = false;
    for (const r of (runs ?? []) as any[]) {
      if (r.id === RUN) continue;
      const g: any = await loadGuide(db, r.id, null, { keep: false });
      const paints = (step(g, 'tubs')?.issues ?? []).find((x: RunIssue) => /unit paint/.test(x.text));
      if (!paints) continue;
      seen = true;
      assert.equal(paints.fix.label, 'Decide the unit paints');
      assert.match(paints.fix.href, /\/paint$/);
    }
    assert.ok(seen, 'a seeded run with paints to decide');
  });
} finally {
  if (keep) console.log(`kept the scenario run for a look: ${base}`);
  else { await clearJobs(); await remove(); console.log('removed everything this added'); }
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
if (failures) process.exit(1);
