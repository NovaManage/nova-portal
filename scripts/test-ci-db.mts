/**
 * CI's own database (scripts/ci-db/): the rules that keep it apart from the live and shared projects, keep the
 * snapshot in step with scripts/sql/, and keep people out of the setup rows.
 *
 * Run with: npm run test:ci-db
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import {
  LIVE_REF, SETUP_TABLES, TEST_REF, cleanDump, copyBlock, datedChanges, isLocalSupabase, seedTargetAllowed,
  sessionPoolerUrl, setupRowFilter, snapshotFreshness, snapshotUrlRefusal,
} from './ci-db/lib.mjs';
import { scrub, standIn } from './ci-db/scrub.mts';
import { check as privateCheck } from './check-private.mts';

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
    'ALTER TABLE ONLY public.t ALTER COLUMN id SET (pg_attver=39862686168);', 'ALTER TABLE ONLY public.t ALTER COLUMN id SET (n_distinct=5);',
  ].join('\n'));
  // The hosted project's platform-only column option is dropped (the runner's Postgres refuses it); a real one stays.
  assert.ok(!/pg_attver/.test(out), out);
  assert.ok(out.includes('SET (n_distinct=5);'));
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
  // A setup table added or taken off counts too.
  assert.ok(snapshotFreshness(rec, rec, { now: ['public.a', 'public.b'], recorded: ['public.b', 'public.a'] }).ok);
  assert.ok(snapshotFreshness(rec, rec, { now: ['public.a', 'public.c'], recorded: ['public.a'] }).tablesChanged);
});

check('only setup tables are copied: never logs, tokens, invitations or records', () => {
  for (const t of ['public.change_log', 'public.perm_audit', 'public.rm_session', 'public.signup_invites', 'public.policies',
    'public.collections_cases', 'public.leasing_leads', 'public.payroll_employee_settings', 'public.payroll_run_cache'])
    assert.ok(!SETUP_TABLES.has(t), t);
  for (const t of ['public.perm_catalog', 'public.profiles', 'public.properties']) assert.ok(SETUP_TABLES.has(t), t);
  for (const t of SETUP_TABLES) assert.match(t, /^(public|private)\./, 'schema-qualified, as the snapshot names tables');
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

check('the snapshot gets stand-ins for what the private-data check refuses, and the same text the same stand-in', () => {
  // Written in pieces, so this file itself holds no name, address or policy number.
  const name = ['Quorval', 'Brinsk'].join(' ');
  const mail = ['someone.real', 'mail-provider.com'].join('@');
  const policy = ['QX', '4821937'].join('');
  const allow = { salt: 's', names: [], notPeople: [], policies: [], staff: [] };
  const files = [{ path: 'supabase/ci/setup-data.sql', text: `1\t${name}\t${mail}\n2\t${policy}\t${name}\n3\tfine row\n` }];
  assert.ok(privateCheck(files, allow, new Set()).length >= 3, 'the plants are found');
  const out = scrub(files, allow, new Set());
  assert.equal(privateCheck(out.files, allow, new Set()).length, 0, 'nothing left');
  const t = out.files[0].text;
  assert.ok(!t.includes(name) && !t.includes(mail) && !t.includes(policy));
  const lines = t.split('\n');
  assert.equal(lines[0].split('\t')[1], lines[1].split('\t')[2], 'the same name, the same stand-in');
  assert.ok(lines[2] === '3\tfine row');
  assert.match(standIn('policy', 7), /^TEST-0+7$/);
  // An accented name, and three names in a row.
  const accented = ['Zoë', 'Quorvál'].join(' ');
  const three = ['Brask', 'Quorval', 'Lindvik'].join(' ');
  const more = scrub([{ path: 'supabase/ci/setup-data.sql', text: `1\t${accented}\n2\t${three}\n` }], allow, new Set());
  assert.equal(privateCheck(more.files, allow, new Set()).length, 0, 'accented and run-on names are replaced too');
  assert.equal(privateCheck([{ path: 'x.sql', text: [standIn('name', 1), standIn('staff', 2), standIn('email', 3), standIn('policy', 4)].join('\n') }], allow, new Set()).length, 0,
    'the stand-ins pass the check themselves');
});

check('every seed loads (CI runs them all): with no database named, each refuses rather than failing to load', () => {
  // Two seeds had stopped loading unnoticed (a name declared twice, an import that had moved, Dec 16 2026).
  const bad: string[] = [];
  for (const f of fs.readdirSync('scripts/test-data').filter((x) => /^seed-.*\.mts$/.test(x))) {
    const r = spawnSync('node', ['--import', './scripts/alias.mjs', '--experimental-strip-types', '--no-warnings', `scripts/test-data/${f}`],
      { encoding: 'utf8', env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, timeout: 60_000 });
    if (!/Refusing/.test(`${r.stdout}${r.stderr}`)) bad.push(`${f}: ${(r.stderr.match(/\w*Error: .*/) ?? ['no refusal'])[0]}`);
  }
  assert.deepEqual(bad, []);
});

if (failures) { console.log(`\n${failures} failing`); process.exit(1); }
console.log('\nall ok');
