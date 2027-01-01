/**
 * The shared services every module builds on (portal consistency sweep B6, Dec 15 2026;
 * docs/portal-consistency-plan.md): email addresses, who holds a job, sending once, the email footer's
 * module names, the owner's switches, the meanings of states, one-row settings, reading every record from
 * Rent Manager, and who manages a unit. Nothing here reaches a real system: each uses a stand-in.
 *
 * Run with: npm run test:shared
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isEmail, emailList } from '@/lib/notify/address';
import { mailModuleLabel, MAIL_MODULES } from '@/lib/notify/modules';
import { recipients, sendOnce } from '@/lib/notify/send';
import { flagOn, flagOffMessage, FLAGS } from '@/lib/env-flags';
import { MEANINGS, MEANING, stateOf, oneSpelling, type StateMap } from '@/lib/states';
import { withDefaults, saveSettings, readSettings, SETTINGS_TABLES } from '@/lib/settings';
import { rmReadAllById, rmGetWithRetry } from '@/lib/rm-client';
import { readAll } from '@/lib/supabase/read-all';
import { unitPmField, pmOf, rmManagers } from '@/lib/rm-managers';
import { NAV } from '@/lib/modules';
import { troubleFrom, describeTrouble, callFailure, lookForTrouble, outageFrom } from '@/lib/notify/overseer-watch';
import { appworkDown, saysAppworkDown } from '@/lib/appwork-down';

let failures = 0;
const pending: Promise<void>[] = [];
const check = (name: string, fn: () => void | Promise<void>) => {
  pending.push((async () => {
    try { await fn(); console.log('ok  ', name); }
    catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
  })());
};

/* ------------------------------------------------------------------ email addresses */
check('an email address: one check for every module', () => {
  for (const ok of ['pat@example.com', 'a.b+c@sub.example.org']) assert.ok(isEmail(ok), ok);
  for (const bad of ['', 'pat', 'pat@', '@example.com', 'pat@example', 'pat @example.com', 'a@b.com,c@d.com', null, undefined]) assert.ok(!isEmail(bad as any), String(bad));
  assert.ok(!isEmail(`${'a'.repeat(250)}@b.com`), 'at most 254 characters');
});

check('a typed list keeps the good addresses once and says which were refused', () => {
  const r = emailList('pat@example.com, sam@example.com;\nPAT@example.com  not-an-address\n\n');
  assert.deepEqual(r.emails, ['pat@example.com', 'sam@example.com']);
  assert.deepEqual(r.invalid, ['not-an-address']);
  assert.deepEqual(emailList(null), { emails: [], invalid: [] });
});

/* ------------------------------------------------------------------ email footer */
check('every module signs its emails with its own name, Leasing and Inventory included', () => {
  // Every module with a menu has its own name in the footer.
  for (const key of Object.keys(NAV)) assert.ok(key in MAIL_MODULES, `${key} has a footer name`);
  assert.equal(mailModuleLabel('leasing'), 'Leasing');
  assert.equal(mailModuleLabel('inventory'), 'Inventory');
  assert.equal(mailModuleLabel('admin'), 'Administration');
  assert.equal(mailModuleLabel('nonsense'), 'Portal');
  const mailer = fs.readFileSync('lib/mailer.ts', 'utf8');
  assert.match(mailer, /Nova Management &middot; \$\{mailModuleLabel\(module\)\}/);
});

/* ------------------------------------------------------------------ who holds a job */
const fakeJobs = (rows: any[], error: any = null) => ({
  from: (t: string) => ({ select: () => ({ eq: (_c: string, v: string) => Promise.resolve({ data: t === 'job_assignments' ? rows.filter((r) => r.job_key === v) : [], error }) }) }),
});
check('a job\'s holders: an active person\'s own address, else the outside address; never someone switched off', async () => {
  const db = fakeJobs([
    { job_key: 'overseer', external_email: null, profiles: { email: 'lead@example.com', active: true } },
    { job_key: 'overseer', external_email: 'outside@example.com', profiles: null },
    { job_key: 'overseer', external_email: null, profiles: { email: 'gone@example.com', active: false } },
    { job_key: 'overseer', external_email: 'LEAD@example.com', profiles: null },
    { job_key: 'approver', external_email: 'other@example.com', profiles: null },
  ]);
  assert.deepEqual(await recipients(db, 'overseer'), { to: ['lead@example.com', 'outside@example.com'], error: null });
  assert.match((await recipients(db, 'no_such_job')).error!, /no job called/);
  assert.match((await recipients(fakeJobs([], { message: 'boom' }), 'overseer')).error!, /could not be read: boom/);
});

/* ------------------------------------------------------------------ sending once */
const fakeClaims = () => {
  const claimed = new Set<string>();
  return {
    claimed,
    from: () => ({
      insert: async (r: { key: string; address: string }) => {
        const k = `${r.key}|${r.address}`;
        if (claimed.has(k)) return { error: { code: '23505', message: 'duplicate key' } };
        claimed.add(k); return { error: null };
      },
      delete: () => ({ eq: (_a: string, key: string) => ({ eq: async (_b: string, address: string) => { claimed.delete(`${key}|${address}`); return { error: null }; } }) }),
    }),
  };
};
check('send once: claims first, never sends twice, and gives the claim back when a send fails', async () => {
  const db = fakeClaims();
  const sent: string[] = [];
  const first = await sendOnce(db, 'security-check:run-1', ['a@example.com', 'b@example.com'], async (to) => {
    if (to === 'b@example.com') throw new Error('mail server down');
    sent.push(to);
  });
  assert.deepEqual(first.sent, ['a@example.com']);
  assert.equal(first.failed.length, 1);
  assert.ok(!db.claimed.has('security-check:run-1|b@example.com'), 'the failed send\'s claim is given back');
  // The second call (pg_cron retrying) sends only what did not go.
  const second = await sendOnce(db, 'security-check:run-1', ['a@example.com', 'b@example.com'], async (to) => { sent.push(to); });
  assert.deepEqual(second.already, ['a@example.com']);
  assert.deepEqual(second.sent, ['b@example.com']);
  assert.deepEqual(sent, ['a@example.com', 'b@example.com']);
  // Another occasion is another key.
  assert.deepEqual((await sendOnce(db, 'security-check:run-2', ['a@example.com'], async () => {})).sent, ['a@example.com']);
});
check('the shared routes use one way: the Overseer job, sent once per run', () => {
  for (const f of ['app/api/cron/security-check/route.ts', 'app/api/cron/collections-dashboard/route.ts']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /recipients\(db, 'overseer'\)/, f);
    assert.match(src, /sendOnce\(db, `/, f);
    assert.doesNotMatch(src, /security_check_recipients/, f);
  }
  const sql = fs.readFileSync('scripts/sql/2027-01-26-shared-notify.sql', 'utf8');
  assert.match(sql, /primary key \(key, address\)/);
  assert.match(sql, /revoke all on public\.notify_sent from public, anon, authenticated;/);
});

/* ------------------------------------------------------------------ anything that goes wrong (owner, Dec 22 2026) */
{
  const call = (id: number, path: string, status_code: number | null, error_msg: string | null = null, settled = true) =>
    ({ id, path, called_at: `2026-12-22T11:${String(id).padStart(2, '0')}:00Z`, status_code, error_msg, settled_at: settled ? '2026-12-22T12:00:00Z' : null });
  const diff = { propertyId: 9, property: 'Cedar Hall', kind: 'inspections', appwork: { open: 4, completed: 4, cancelled: 0 }, portal: { open: 4, completed: 2, cancelled: 0 } };
  const run = (id: number, status: string, extra: any = {}) => ({ id, trigger: 'daytime', status, started_at: `2026-12-22T14:2${id}:00Z`, finished_at: null, error: null, counts: null, ...extra });

  check('every failed scheduled job is something that went wrong, said plainly; a call that worked or is in flight is not', () => {
    assert.equal(callFailure(call(1, '/api/cron/compliance', 200)), null);
    assert.equal(callFailure(call(2, '/api/cron/compliance', null, null, false)), null, 'no answer yet says nothing');
    assert.match(callFailure(call(3, '/api/cron/collections', null, 'Timeout of 55000 ms reached. Total time: 55007 ms'))!, /no answer within 55 seconds/);
    assert.match(callFailure(call(4, '/api/cron/compliance', 500))!, /ran and failed/);
    assert.match(callFailure(call(5, '/api/cron/compliance', 401))!, /CRON_SECRET/);
    const t = troubleFrom([call(1, '/api/cron/compliance', 200), call(4, '/api/cron/compliance', 500), call(6, '/api/cron/leasing-sync', 500)], []);
    assert.deepEqual(t.map((x) => x.key), ['call:4', 'call:6']);
    assert.deepEqual(t.map((x) => x.area), ['Compliance', 'Leasing']);
    assert.match(t[0].what, /^The Compliance morning read \(Dec 22, 6:04 AM\) ran and failed\.$/);
  });

  check('a Compliance read that failed, a check that could not run and each difference from AppWork are told; the same difference once', () => {
    const t = troubleFrom([], [
      run(1, 'failed', { error: 'AppWork answered 429 for /orders/' }),
      run(2, 'done', { counts: { aw_check: { error: 'AppWork answered 500' } } }),
      run(3, 'done', { counts: { aw_check: { mismatches: [diff] } } }),
      run(4, 'done', { counts: { aw_check: { mismatches: [diff], noOrders: [{ propertyId: 2, property: 'New One' }] } } }),
      run(5, 'running'),
    ]);
    assert.deepEqual(t.map((x) => x.key.split(':')[0]), ['compliance-run', 'aw-check-error', 'aw-diff'], 'the same difference at the next read is one thing; no orders is not something wrong');
    assert.match(t[0].what, /daytime read .* failed: AppWork answered 429/);
    assert.match(t[2].what, /^Cedar Hall: move-out inspections don't match AppWork\. AppWork has 4 open, 4 completed, 0 cancelled; the portal has 4 open, 2 completed, 0 cancelled/);
    const both = troubleFrom([{ ...call(4, '/api/cron/compliance-daytime', 500), called_at: '2026-12-22T14:20:00Z' }], [run(1, 'failed', { error: 'AppWork answered 429' })]);
    assert.deepEqual(both.map((x) => x.key), ['compliance-run:1'], 'a failed read is told once, with its reason, not again as a failed call');
    const moved = troubleFrom([], [run(6, 'done', { counts: { aw_check: { mismatches: [{ ...diff, portal: { open: 4, completed: 3, cancelled: 0 } }] } } })]);
    assert.notEqual(moved[0].key, t[2].key, 'a difference that changes is told again');
    const unit = { unit: '1-A', property: 'Cedar Hall', what: '1 task with another status' };
    const b = troubleFrom([], [run(7, 'done', { counts: { aw_check: { mismatches: [], board: { differences: [unit], noCard: ['1-B'] } } } }),
      run(8, 'done', { counts: { aw_check: { mismatches: [], board: { differences: [unit], noCard: [] } } } }), run(9, 'done', { counts: { aw_check: { mismatches: [], board: { error: 'AppWork answered 500', differences: [] } } } })]);
    assert.deepEqual(b.map((x) => x.key.split(':')[0]), ['aw-unit', 'aw-board-error'], 'a make-ready unit that differs is told once; one with no make-ready in AppWork is not something wrong');
    assert.match(b[0].what, /^Make-ready 1-A, Cedar Hall doesn't match AppWork: 1 task with another status/);
  });

  check('a Compliance read over four minutes is told once, the whole job counted; one of four minutes or less is not (owner, Dec 24 2026)', () => {
    const t = troubleFrom([], [
      run(1, 'done', { counts: { seconds: 240, job_seconds: 240 } }),
      run(2, 'done', { trigger: 'schedule', counts: { seconds: 180, job_seconds: 252 } }),
      run(3, 'done', { counts: { seconds: 241 } }),
      run(4, 'done', { counts: {} }),
    ]);
    assert.deepEqual(t.map((x) => x.key), ['slow-read:2', 'slow-read:3']);
    assert.match(t[0].what, /^The Compliance morning read \(.*\) finished, but took 4 min 12 sec\. The server stops it at 5 minutes/);
  });

  check('the email groups what went wrong by part of the portal', () => {
    const n = describeTrouble(troubleFrom([call(4, '/api/cron/compliance', 500), call(6, '/api/cron/leasing-sync', 500)], [run(1, 'failed', { error: 'x' })]));
    assert.equal(n.subject, 'Portal: 3 things went wrong (Compliance, Leasing)');
    assert.deepEqual(n.groups.map((g) => [g.title, g.lines.length]), [['Compliance', 2], ['Leasing', 1]]);
  });

  // A stand-in for the few queries the watcher makes.
  const fakeDb = (tables: Record<string, any[]>) => {
    const q = (t: string) => {
      let rows = () => tables[t] ?? []; const f: Array<(r: any) => boolean> = []; let op: 'select' | 'delete' = 'select'; let ins: any[] | null = null;
      const b: any = {
        select: () => b, gte: () => b, not: () => b,
        order: (k: string, o?: any) => { const was = rows; rows = () => [...was()].sort((x, y) => String(x[k]).localeCompare(String(y[k])) * (o?.ascending === false ? -1 : 1)); return b; },
        gt: (k: string, v: any) => { f.push((r) => r[k] > v); return b; },
        like: (k: string, v: string) => { f.push((r) => String(r[k]).startsWith(v.replace('%', ''))); return b; },
        limit: () => b, maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        eq: (k: string, v: any) => { f.push((r) => r[k] === v); return b; },
        in: (k: string, v: any[]) => { if (k !== 'status') f.push((r) => v.includes(r[k])); return b; },
        upsert: (rs: any[]) => { ins = rs.filter((r) => !tables[t].some((x) => x.key === r.key && x.address === r.address)); tables[t].push(...ins); return b; },
        delete: () => { op = 'delete'; return b; },
        then: (ok: any) => {
          if (ins) return Promise.resolve({ data: ins, error: null }).then(ok);
          if (op === 'delete') { tables[t] = tables[t].filter((r) => !f.every((g) => g(r))); return Promise.resolve({ error: null }).then(ok); }
          return Promise.resolve({ data: rows().filter((r) => f.every((g) => g(r))), error: null }).then(ok);
        },
      };
      return b;
    };
    return { from: q };
  };
  const boss = { job_key: 'overseer', external_email: null, profiles: { email: 'boss@example.com', active: true } };

  check('the watcher tells the Overseer each thing once, and gives it back when the email fails', async () => {
    const tables: Record<string, any[]> = {
      cron_calls: [call(4, '/api/cron/compliance', 500), call(1, '/api/cron/compliance', 200)],
      compliance_runs: [run(3, 'done', { counts: { aw_check: { mismatches: [diff] } } })],
      job_assignments: [boss], notify_sent: [],
    };
    const db = fakeDb(tables);
    const mailed: any[] = [];
    const looked = await lookForTrouble(db, { send: false, mail: async () => { throw new Error('send=0 sends nothing'); } });
    assert.equal(looked.found, 2); assert.deepEqual(looked.to, ['boss@example.com']); assert.equal(tables.notify_sent.length, 0, 'a look without sending claims nothing');
    const broken = await lookForTrouble(db, { send: true, mail: async () => { throw new Error('SMTP down'); } });
    assert.equal(broken.told, 0); assert.equal(tables.notify_sent.length, 0, 'a failed email gives its claims back');
    const first = await lookForTrouble(db, { send: true, mail: async (to, n) => { mailed.push([to, n.subject]); } });
    assert.equal(first.told, 1); assert.deepEqual(mailed, [['boss@example.com', 'Portal: 2 things went wrong (Compliance)']]);
    const again = await lookForTrouble(db, { send: true, mail: async (to, n) => { mailed.push([to, n.subject]); } });
    assert.equal(again.told, 0); assert.equal(mailed.length, 1, 'told once');
    tables.cron_calls.push(call(7, '/api/cron/collections', null, 'Timeout of 290000 ms reached.'));
    await lookForTrouble(db, { send: true, mail: async (to, n) => { mailed.push([to, n.subject, n.groups.flatMap((g) => g.lines).length]); } });
    assert.deepEqual(mailed[1], ['boss@example.com', 'Portal: 1 thing went wrong (Collections)', 1], 'only what is new');
  });

  check('AppWork being down is one email when it stops and one when it is back, however many reads fail (owner, Jan 1 2027)', async () => {
    const board = '/api/cron/make-ready', down = appworkDown('its servers answered 403');
    const tables: Record<string, any[]> = {
      cron_calls: [call(1, board, 200), call(5, board, 500), call(10, board, 500), call(11, '/api/cron/leasing-sync', 500)],
      compliance_runs: [run(1, 'failed', { error: down })],
      compliance_mr_state: [{ read_ok: false, read_at: '2026-12-22T11:10:00Z', error: down }],
      job_assignments: [boss], notify_sent: [],
    };
    const db = fakeDb(tables); let mailed: any[] = [];
    const look = async (send = true) => { mailed = []; const r = await lookForTrouble(db, { send, mail: async (_to, n) => { mailed.push(n); } }); return { r, subjects: mailed.map((n) => n.subject) }; };
    const failing = await lookForTrouble(db, { send: true, mail: async () => { throw new Error('SMTP down'); } });
    assert.equal(failing.told, 0); assert.equal(tables.notify_sent.length, 0, 'a failed email gives its claims back, the reads it covers too');
    assert.deepEqual((await look(false)).subjects, []); assert.equal(tables.notify_sent.length, 0);

    assert.deepEqual((await look()).subjects, ['Portal: AppWork is not answering', 'Portal: 1 thing went wrong (Leasing)'], 'anything else that failed is still told');
    assert.match(mailed[0].intro, /^Since about Dec 22, 6:05 AM,/, 'since the first read that failed');
    assert.doesNotMatch(JSON.stringify(mailed[0]), /Vercel|APPWORK_/, 'nobody is sent to change the tokens');

    tables.cron_calls.push(call(15, board, 500), call(20, board, 500));
    assert.deepEqual((await look()).subjects, [], 'still down: nothing more');

    // Back at 11:30; the read at 11:25 failed after the last look.
    tables.cron_calls.push(call(25, board, 500), call(30, board, 200));
    tables.compliance_mr_state = [{ read_ok: true, read_at: '2026-12-22T11:30:01Z', error: null }];
    assert.deepEqual((await look()).subjects, ['Portal: AppWork is answering again']);
    assert.deepEqual((await look()).subjects, [], 'back is told once');

    // A board read failing for its own reason is told as before, and a second outage is a new one.
    tables.cron_calls.push(call(35, board, 500));
    tables.compliance_mr_state = [{ read_ok: false, read_at: '2026-12-22T11:35:01Z', error: 'AppWork refused the portal’s sign-in.' }];
    assert.deepEqual((await look()).subjects, ['Portal: 1 thing went wrong (Compliance)']);
    tables.cron_calls.push(call(40, board, 200), call(45, board, 500));
    tables.compliance_mr_state = [{ read_ok: false, read_at: '2026-12-22T11:45:01Z', error: down }];
    assert.deepEqual((await look()).subjects, ['Portal: AppWork is not answering']);
    assert.equal(outageFrom({ read_ok: false, read_at: 'x', error: 'AppWork refused the portal’s sign-in.' }, null), null);
  });

  check('AppWork turning everyone away is said as AppWork being down; AppWork refusing a token is still said as that', async () => {
    const page = '<html>\n<head><title>403 Forbidden</title></head>\n<body></body>\n</html>';
    const was = { fetch: globalThis.fetch, env: { ...process.env } };
    const { awProperties } = await import('@/lib/appwork'); const { boardSession } = await import('@/lib/appwork-board');
    const said = async (run: () => Promise<any>) => { try { await run(); return ''; } catch (e: any) { return String(e.message); } };
    const noSession = { from: () => { const b: any = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: null }), upsert: async () => ({}) }; return b; } };
    const board = async () => (await boardSession(noSession)).call('GET', '/api/cards');
    Object.assign(process.env, { APPWORK_API_TOKEN: 'made-up-one', APPWORK_CLIENT_TOKEN: 'made-up-two', APPWORK_ADMIN_EMAIL: 'a@example.com', APPWORK_ADMIN_PASSWORD: 'made-up' });
    try {
      globalThis.fetch = (async () => new Response(page, { status: 403, headers: { 'content-type': 'text/html' } })) as any;
      for (const m of [await said(() => awProperties()), await said(board)]) { assert.ok(saysAppworkDown(m), m); assert.doesNotMatch(m, /Vercel|APPWORK_|<html/); }
      globalThis.fetch = (async () => { throw new Error('fetch failed'); }) as any;
      assert.ok(saysAppworkDown(await said(board)));
      globalThis.fetch = (async () => Response.json({ error: 'Invalid Token/Cipher' }, { status: 403 })) as any;
      assert.match(await said(() => awProperties()), /^AppWork refused the tokens with “Invalid Token\/Cipher”/);
      globalThis.fetch = (async () => new Response('<html><body>A new page</body></html>', { status: 200 })) as any;
      assert.match(await said(board), /sign-in page has changed/);
    } finally {
      globalThis.fetch = was.fetch;
      for (const k of ['APPWORK_API_TOKEN', 'APPWORK_CLIENT_TOKEN', 'APPWORK_ADMIN_EMAIL', 'APPWORK_ADMIN_PASSWORD']) if (was.env[k] === undefined) delete process.env[k]; else process.env[k] = was.env[k];
    }
  });

  check('the watcher is on cron_call\'s list, every half hour, and the Collections morning is waited for', () => {
    const sql = fs.readFileSync('scripts/sql/2027-02-08-overseer-watch.sql', 'utf8');
    assert.match(sql, /'\/api\/cron\/overseer-watch'\n\s*\) then/);
    assert.match(sql, /cron\.schedule\('overseer-watch', '10,40 \* \* \* \*'/);
    assert.match(sql, /cron_call\('\/api\/cron\/collections', 290000\)/);
    const route = fs.readFileSync('app/api/cron/overseer-watch/route.ts', 'utf8');
    assert.match(route, /cronRefusal\(req\)/); assert.match(route, /'send'\) !== '0'/);
  });
}

/* ------------------------------------------------------------------ the owner's switches */
check('switches: writes stay off and senders stay on unless set; only "true" and "false" count', () => {
  assert.equal(flagOn('RM_ENABLE_POSTING', {}), false);
  assert.equal(flagOn('RM_ENABLE_POSTING', { RM_ENABLE_POSTING: 'true' }), true);
  assert.equal(flagOn('RM_ENABLE_POSTING', { RM_ENABLE_POSTING: 'yes' }), false, 'a typo never turns a write on');
  assert.equal(flagOn('TELEBROAD_ENABLE_SMS', {}), true, 'sending keeps working until the owner decides');
  assert.equal(flagOn('TELEBROAD_ENABLE_SMS', { TELEBROAD_ENABLE_SMS: ' FALSE ' }), false);
  assert.equal(flagOn('GMAIL_ENABLE_SEND', { GMAIL_ENABLE_SEND: 'off' }), true, 'only "false" switches it off');
  assert.equal(flagOn('GMAIL_ENABLE_SEND', { GMAIL_ENABLE_SEND: 'false' }), false);
  assert.match(flagOffMessage('TELEBROAD_ENABLE_SMS'), /switched off.*Nothing was sent/);
  assert.equal(FLAGS.FINGERCHECK_ENABLE_WRITES.on, false);
  // Each sender checks its switch before it sends.
  assert.match(fs.readFileSync('lib/telebroad.ts', 'utf8'), /export async function sendSms[\s\S]{0,200}flagOn\('TELEBROAD_ENABLE_SMS'\)/);
  assert.match(fs.readFileSync('lib/leasing-mail-send.ts', 'utf8'), /export async function sendFromInbox[\s\S]{0,300}flagOn\('GMAIL_ENABLE_SEND'\)/);
});

/* ------------------------------------------------------------------ states */
check('states: eight meanings, each one colour; green only for done', () => {
  assert.deepEqual([...MEANINGS], ['open', 'in_progress', 'waiting', 'needs_you', 'blocked', 'done', 'cancelled', 'failed']);
  assert.deepEqual(MEANINGS.filter((m) => MEANING[m].tone === 'ok'), ['done']);
  assert.equal(MEANING.needs_you.tone, 'warn');
  assert.equal(MEANING.cancelled.label, 'Cancelled');
  type K = 'served' | 'waiting_approver';
  const map: StateMap<K> = { served: { meaning: 'done', label: 'Served' }, waiting_approver: { meaning: 'waiting' } };
  assert.deepEqual(stateOf(map, 'served'), { meaning: 'done', label: 'Served', tone: 'ok' });
  assert.deepEqual(stateOf(map, 'waiting_approver'), { meaning: 'waiting', label: 'Waiting', tone: 'gold' });
  assert.deepEqual(stateOf(map, 'new_thing'), { meaning: 'open', label: 'New thing', tone: 'neutral' }, 'an unknown state still shows');
  assert.equal(oneSpelling('Canceled by the tenant; canceling is final.'), 'Cancelled by the tenant; cancelling is final.');
  const core = fs.readFileSync('components/ui/core.tsx', 'utf8');
  assert.match(core, /tone === 'mute' \? 'neutral' : tone/, 'Badge takes mute as neutral');
  assert.match(fs.readFileSync('app/design/DesignGallery.tsx', 'utf8'), /MEANINGS\.map/, 'shown in the gallery');
});

/* ------------------------------------------------------------------ settings */
check('settings: the defaults fill what the row leaves empty; zero and false are values', () => {
  assert.deepEqual(withDefaults({ days: 7, on: true, who: 'x' }, { days: 0, on: false, who: null }), { days: 0, on: false, who: 'x' });
  assert.deepEqual(withDefaults({ days: 7 }, null), { days: 7 });
  assert.equal(SETTINGS_TABLES.inventory_settings, 1);
  assert.equal(SETTINGS_TABLES.collections_settings, true);
});
check('settings: read and save the one row by its own id; a refused save says so', async () => {
  let asked: any[] = [];
  const sb = (rows: any[]) => ({
    from: (t: string) => ({
      select: () => ({ eq: (c: string, v: any) => { asked.push([t, c, v]); return { maybeSingle: async () => ({ data: { days: 3 }, error: null }) }; } }),
      update: (p: any) => ({ eq: (c: string, v: any) => ({ select: async () => { asked.push([t, c, v, p]); return { data: rows, error: null }; } }) }),
    }),
  });
  const r = await readSettings(sb([]), 'leasing_settings', { days: 7, on: true });
  assert.deepEqual(r, { settings: { days: 3, on: true }, error: null });
  assert.deepEqual(asked[0], ['leasing_settings', 'id', 1]);
  assert.deepEqual(await saveSettings(sb([{ id: true }]), 'rec_settings', { default_assignee: 'x' }), { ok: true });
  assert.deepEqual(asked[1], ['rec_settings', 'id', true, { default_assignee: 'x' }]);
  const refused = await saveSettings(sb([]), 'rec_settings', { default_assignee: 'x' });
  assert.equal(refused.ok, false);
  assert.equal((await saveSettings(sb([{}]), 'rec_settings', { id: false })).ok, false);
});

/* ------------------------------------------------------------------ Rent Manager: every record */
const fakeRm = (rows: any[], opts: { unsorted?: boolean; failFirst?: number; total?: number } = {}) => {
  let fails = opts.failFirst ?? 0;
  const calls: any[] = [];
  return {
    calls,
    request: async (_m: string, _p: string, o: { locationId: number; query: any }) => {
      calls.push(o);
      if (fails > 0) { fails--; const e: any = new Error('Rent Manager answered 502'); e.status = 502; throw e; }
      const q = o.query;
      let list = [...rows];
      const gt = /(\w+),gt,(\d+)/.exec(q.filters ?? '');
      if (q.orderby) { if (!opts.unsorted) list.sort((a, b) => a.ID - b.ID); if (gt) list = list.filter((x) => x.ID > Number(gt[2])); }
      const size = Number(q.pagesize), page = Number(q.pagenumber);
      return { status: 200, data: list.slice((page - 1) * size, page * size), total: opts.total ?? rows.length };
    },
  };
};
check('Rent Manager: every record by ID, a thousand at a time, retried on a gateway error, never short', async () => {
  const rows = Array.from({ length: 2345 }, (_, i) => ({ ID: 5000 - i }));
  const rm = fakeRm(rows, { failFirst: 1 });
  const got = await rmReadAllById(rm, 'Charges', 900, 'ID', {}, [1]);
  assert.equal(got.length, 2345);
  assert.equal(new Set(got.map((x) => x.ID)).size, 2345);
  assert.ok(rm.calls.every((c) => c.locationId === 900), 'every read names its own location');
  // Unsorted answers fall back to page numbers, repeats dropped.
  assert.equal((await rmReadAllById(fakeRm(rows, { unsorted: true }), 'Charges', 900, 'ID', {}, [1])).length, 2345);
  // A count short of Rent Manager's total stops rather than give a number short.
  await assert.rejects(rmReadAllById(fakeRm(rows, { total: 2400 }), 'Charges', 900, 'ID', {}, [1]), /read 2345 of 2400/);
  // A refusal (4xx) is not retried.
  let n = 0;
  await assert.rejects(rmGetWithRetry({ request: async () => { n++; const e: any = new Error('no'); e.status = 400; throw e; } } as any, 'X', 900, {}, [1, 1]));
  assert.equal(n, 1);
});

/* ------------------------------------------------------------------ who manages a unit */
check('who manages a unit: the unit\'s field, else the property\'s manager; a "not a valid" placeholder is nobody', async () => {
  assert.equal(unitPmField({ UserDefinedValues: [{ Name: ' Property  Manager ', Value: ' Jordan ' }] }), 'Jordan');
  assert.equal(unitPmField({ UserDefinedValues: [{ Name: 'Property Manager', Value: 'Not a valid user' }] }), '');
  assert.equal(unitPmField({}), '');
  assert.equal(pmOf('', 'Casey'), 'Casey');
  assert.equal(pmOf('Jordan', 'Casey'), 'Jordan');
  assert.equal(pmOf(null, ''), null);
  const seen: number[] = [];
  const rm = { getAll: async (path: string, loc: number) => {
    seen.push(loc);
    return path === 'Properties' ? [{ PropertyID: 1, ManagerName: 'Casey' }, { PropertyID: 2, ManagerName: '' }]
      : [{ UnitID: 10, UserDefinedValues: [{ Name: 'Property Manager', Value: 'Jordan' }] }, { UnitID: 11, UserDefinedValues: [] }];
  } };
  const who = await rmManagers(rm as any, 900, [10, 11]);
  assert.equal(who(10, 1), 'Jordan');
  assert.equal(who(11, 1), 'Casey');
  assert.equal(who(11, 2), null);
  assert.ok(seen.every((l) => l === 900), 'one location only');
});

check('a whole table is read past 1,000 rows, in order, the pages after the first asked side by side (Dec 16 2026)', async () => {
  for (const total of [0, 999, 1000, 1001, 4000, 5000, 9999, 12345]) {
    const rows = Array.from({ length: total }, (_, i) => i);
    const asked: number[] = [];
    const build = () => ({ range: async (from: number, to: number) => { asked.push(from); await new Promise((r) => setTimeout(r, (from / 1000) % 3)); return { data: rows.slice(from, to + 1), error: null }; } });
    const { data, error } = await readAll<number>(build);
    assert.equal(error, null);
    assert.equal(data.length, total, String(total));
    assert.ok(data.every((v, i) => v === i), `in order at ${total}`);
    assert.ok(asked.length <= Math.ceil((total + 1) / 1000) + 4, `few extra asks at ${total}: ${asked.length}`);
  }
  // An error part way through: what was read, and the error.
  let n = 0;
  const failing = () => ({ range: async (from: number, to: number) => (++n > 2 ? { data: null, error: { message: 'timeout' } } : { data: Array.from({ length: to - from + 1 }, (_, i) => from + i), error: null }) });
  const r = await readAll(failing);
  assert.equal(r.error?.message, 'timeout');
});

await Promise.all(pending);
if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
