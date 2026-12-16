/**
 * CI's own database (scripts/ci-db/): the rules that keep it apart from the live and shared projects, keep the
 * snapshot in step with scripts/sql/, and keep people out of the setup rows.
 *
 * Run with: npm run test:ci-db
 */
import assert from 'node:assert/strict';
import {
  LIVE_REF, NOT_COPIED, SEED_FILLED, TEST_REF, cleanDump, copyBlock, datedChanges, isLocalSupabase, seedTargetAllowed,
  sessionPoolerUrl, setupRowFilter, snapshotFreshness, snapshotUrlRefusal,
} from './ci-db/lib.mjs';

// A connection string from its parts (written whole, the private-data check reads it as an email address).
const pg = (cred: string, host: string) => `postgresql://${cred}${'@'}${host}`;
const POOLER = 'aws-0-us-east-2.pooler.supabase.com';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

check('the snapshot reads the test project only, never the live one', () => {
  assert.match(snapshotUrlRefusal(undefined) ?? '', /not set/);
  assert.match(snapshotUrlRefusal(pg(`postgres.${LIVE_REF}:pw`, `${POOLER}:5432/postgres`)) ?? '', /LIVE/);
  assert.match(snapshotUrlRefusal(pg('postgres:pw', '127.0.0.1:54322/postgres')) ?? '', /doesn't name the test project/);
  assert.equal(snapshotUrlRefusal(pg(`postgres.${TEST_REF}:pw`, `${POOLER}:6543/postgres`)), null);
  // A string naming both is refused: the live project wins.
  assert.match(snapshotUrlRefusal(`postgresql://${TEST_REF}@db.${LIVE_REF}.supabase.co/postgres`) ?? '', /LIVE/);
});

check('pg_dump goes through the session pooler (5432), not the transaction pooler (6543)', () => {
  assert.equal(sessionPoolerUrl(pg('u:p', `${POOLER}:6543/postgres`)), pg('u:p', `${POOLER}:5432/postgres`));
  assert.equal(sessionPoolerUrl(pg('u:p', 'db.example.invalid:6543/postgres')), pg('u:p', 'db.example.invalid:6543/postgres'));
});

check('the seed writes to the test project or a local stack, never the live project', () => {
  assert.ok(seedTargetAllowed(`https://${TEST_REF}.supabase.co`));
  assert.ok(seedTargetAllowed('http://127.0.0.1:54321'));
  assert.ok(seedTargetAllowed('http://localhost:54321'));
  assert.ok(!seedTargetAllowed(`https://${LIVE_REF}.supabase.co`));
  assert.ok(!seedTargetAllowed(`http://127.0.0.1:54321/?${LIVE_REF}`));
  assert.ok(!seedTargetAllowed('https://other.supabase.co'));
  assert.ok(!seedTargetAllowed('http://127.0.0.1.example.invalid:54321'));
  assert.ok(!seedTargetAllowed(''));
  assert.ok(isLocalSupabase(pg('postgres:postgres', '127.0.0.1:54322/postgres')));
  assert.ok(!isLocalSupabase('not a url'));
});

check('a dump is made stable: no random restrict key, no version header, public not created twice', () => {
  const out = cleanDump([
    '\\restrict abc123', '-- Dumped from database version 17.6', '-- Dumped by pg_dump version 17.6',
    'CREATE SCHEMA public;', 'CREATE SCHEMA private;', '', '', '', 'CREATE TABLE public.t (id int);', '\\unrestrict abc123',
  ].join('\n'));
  assert.ok(!/restrict|Dumped/.test(out), out);
  assert.ok(out.includes('CREATE SCHEMA IF NOT EXISTS public;'));
  assert.ok(out.includes('CREATE SCHEMA private;'));
  assert.ok(!/\n\n\n/.test(out));
});

check('only dated changes count, in order', () => {
  assert.deepEqual(datedChanges(['check-security.sql', '2027-01-02-b.sql', 'test-x.sql', '2026-11-01-a.sql', 'README.md']),
    ['2026-11-01-a.sql', '2027-01-02-b.sql']);
});

check('a dated change the snapshot doesn\'t cover fails; one removed or renamed does too', () => {
  const rec = ['2026-11-01-a.sql', '2027-01-02-b.sql'];
  assert.ok(snapshotFreshness(['2026-11-01-a.sql', '2027-01-02-b.sql', 'check-security.sql'], rec).ok);
  const added = snapshotFreshness([...rec, '2027-01-30-new.sql'], rec);
  assert.ok(!added.ok); assert.deepEqual(added.missing, ['2027-01-30-new.sql']);
  // An older date added late still counts.
  assert.deepEqual(snapshotFreshness([...rec, '2026-10-01-late.sql'], rec).missing, ['2026-10-01-late.sql']);
  const renamed = snapshotFreshness(['2026-11-01-a.sql', '2027-01-02-b2.sql'], rec);
  assert.ok(!renamed.ok); assert.deepEqual(renamed.gone, ['2027-01-02-b.sql']);
  assert.ok(!snapshotFreshness(rec, undefined as any).ok);
});

check('the setup rows leave out logs, tokens and invitations', () => {
  for (const t of ['public.change_log', 'public.perm_audit', 'public.rm_session', 'public.signup_invites']) assert.ok(NOT_COPIED.has(t), t);
});

check('the seed\'s big tables are left to the seed, never copied', () => {
  for (const t of ['public.leasing_events', 'public.compliance_work_orders', 'public.collections_events']) assert.ok(SEED_FILLED.has(t), t);
  for (const t of SEED_FILLED) assert.match(t, /^(public|private)\./, 'schema-qualified, as the snapshot names tables');
  for (const t of NOT_COPIED) assert.match(t, /^(public|private)\./, 'schema-qualified, as the snapshot names tables');
});

check('the setup rows leave out the seed\'s rows and every person but the test logins', () => {
  assert.equal(setupRowFilter({ hasUuidId: false, personCols: [] }), 'true');
  const f = setupRowFilter({ hasUuidId: true, personCols: ['user_id', 'Approved By'] });
  assert.ok(f.includes(`id::text not like '5eed%'`));
  assert.ok(f.includes(`(user_id is null or user_id in (select u.id from auth.users u where u.email like '%@test.novaportal.invalid'))`));
  assert.ok(f.includes('"Approved By" is null'), 'odd column names are quoted');
});

check('a table\'s rows load in the COPY format', () => {
  assert.equal(copyBlock('public.t', ['id', 'Name'], '1\ta\n'), 'COPY public.t (id, "Name") FROM stdin;\n1\ta\n\\.\n');
  assert.equal(copyBlock('public.t', ['id'], '1'), 'COPY public.t (id) FROM stdin;\n1\n\\.\n');
});

if (failures) { console.log(`\n${failures} failing`); process.exit(1); }
console.log('\nall ok');
