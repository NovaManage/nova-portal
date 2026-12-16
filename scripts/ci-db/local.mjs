// CI's own database on the GitHub runner (owner, Dec 16 2026: pull requests stop using the shared test project).
// `supabase start` (supabase/config.toml) gives an empty local Supabase; this fills it:
//
//   node scripts/ci-db/local.mjs load --seed              schema + setup rows + test logins, then the standard seed
//   node scripts/ci-db/local.mjs load --seed --dump F     ...and keep the filled database's rows in F (.sql.gz),
//                                                         so the layout sweep's parts load it instead of seeding again
//   node scripts/ci-db/local.mjs load --data F            schema + the rows kept in F
//   node scripts/ci-db/local.mjs load                     schema + setup rows + test logins (the database checks)
//
// Every run gives the test logins a new random password. In GitHub Actions it hands the job the local URL and
// keys, the database URL (LOCAL_DB_URL) and the admin login (PORTAL_TEST_EMAIL / PORTAL_TEST_PASSWORD, masked).
// It refuses to run against anything but the local stack.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { LOGIN_DOMAIN, isLocalSupabase } from './lib.mjs';

const CONTAINER = 'supabase_db_nova-portal-ci';
const DIR = 'supabase/ci';
// The standard seed, in the order scripts/test-data/README.md gives.
const SEEDS = ['insurance', 'collections', 'performance', 'compliance', 'payroll', 'make-ready', 'paint', 'leasing',
  'violations', 'change-log', 'inventory'];

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const value = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : null);
if (args[0] !== 'load') { console.error('Usage: node scripts/ci-db/local.mjs load [--seed] [--dump file.sql.gz] [--data file.sql.gz]'); process.exit(2); }

const t0 = Date.now();
const took = (since) => `${((Date.now() - since) / 1000).toFixed(0)} s`;
function sh(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, ...opts });
  return r;
}
function must(r, what) {
  if (r.status !== 0) {
    console.error(`${what} failed (exit ${r.status}).\n${String(r.stderr ?? r.error?.message ?? '').slice(-4000)}`);
    process.exit(1);
  }
  return r.stdout;
}

/* ---------------------------------------------------------- the local stack */

const status = JSON.parse(must(sh('supabase', ['status', '-o', 'json']), 'supabase status'));
const API_URL = status.API_URL, ANON = status.ANON_KEY, SERVICE = status.SERVICE_ROLE_KEY, DB_URL = status.DB_URL;
if (!isLocalSupabase(API_URL) || !isLocalSupabase(DB_URL)) {
  console.error(`Refusing: the stack is not local (${API_URL}).`); process.exit(2);
}

// The superuser loads the schema (objects keep the test project's owners) and the rows (triggers off).
// Inside the database container, so psql and pg_dump are the server's own version.
let ADMIN = null;
for (const how of [
  { exec: ['-e', 'PGPASSWORD=postgres', CONTAINER], conn: ['-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres'] },
  { exec: ['-u', 'postgres', CONTAINER], conn: ['-U', 'supabase_admin', '-d', 'postgres'] },
]) {
  const r = sh('docker', ['exec', '-i', ...how.exec, 'psql', ...how.conn, '-X', '-At', '-c', 'select current_setting(\'is_superuser\')']);
  if (r.status === 0 && r.stdout.trim() === 'on') { ADMIN = how; break; }
}
if (!ADMIN) { console.error('Could not connect to the local database as its superuser (supabase_admin).'); process.exit(1); }
const psql = (input, what) => must(sh('docker', ['exec', '-i', ...ADMIN.exec, 'psql', ...ADMIN.conn, '-X', '-q', '-v', 'ON_ERROR_STOP=1'],
  { input }), what);
const pgDump = (argv) => must(sh('docker', ['exec', '-i', ...ADMIN.exec, 'pg_dump', ...ADMIN.conn, '--data-only', ...argv],
  { encoding: 'buffer' }), 'pg_dump');

/* ----------------------------------------------------------------- schema */

// A new local Supabase gives anon, authenticated and service_role every table, sequence and function created in
// public; the test project took those defaults away (anon holds nothing: check-security.sql rule 3). So they go
// before the schema loads, and each object gets exactly the grants the snapshot gives it. The creating role here is
// the superuser; postgres's own defaults are set to the test project's by the snapshot itself.
const NO_LOCAL_DEFAULTS = ['supabase_admin', 'postgres'].flatMap((role) => ['TABLES', 'SEQUENCES', 'FUNCTIONS'].flatMap((kind) => [
  `ALTER DEFAULT PRIVILEGES FOR ROLE ${role} IN SCHEMA public REVOKE ALL ON ${kind} FROM anon, authenticated, service_role;`,
  `ALTER DEFAULT PRIVILEGES FOR ROLE ${role} REVOKE ALL ON ${kind} FROM anon, authenticated, service_role;`,
])).join('\n');

let t = Date.now();
psql(NO_LOCAL_DEFAULTS, 'Taking away the local stack\'s default grants');
psql(fs.readFileSync(`${DIR}/schema.sql`), 'Loading supabase/ci/schema.sql');
console.log(`Schema loaded (${took(t)}).`);

const meta = JSON.parse(fs.readFileSync(`${DIR}/snapshot.json`, 'utf8'));
const password = crypto.randomBytes(18).toString('base64url');
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

/* ------------------------------------------------------------------- rows */

const dataFile = value('--data');
if (dataFile) {
  t = Date.now();
  psql(zlib.gunzipSync(fs.readFileSync(dataFile)), `Loading ${dataFile}`);
  console.log(`Rows loaded from ${dataFile} (${took(t)}).`);
} else {
  t = Date.now();
  psql(fs.readFileSync(`${DIR}/setup-data.sql`), 'Loading supabase/ci/setup-data.sql');
  // The test logins, with the test project's ids (the setup rows and the seed point at them) and no stored password:
  // inserted with triggers off, since their profiles came with the setup rows.
  const values = meta.logins.map((l) => `(${lit(l.id)}::uuid, ${lit(l.email)})`).join(',\n  ');
  psql(`set session_replication_role = replica;
with l(id, email) as (values
  ${values})
, u as (
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change)
  select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, '', now(),
    '{"provider": "email", "providers": ["email"]}', '{}', now(), now(), '', '', '', '' from l
  returning id, email)
insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true),
  'email', now(), now(), now() from u;
set session_replication_role = default;
-- Every sequence continues after the rows loaded.
do $$ declare s record; m bigint; begin
  for s in select d.refobjid::regclass as tbl, a.attname as col, d.objid::regclass as seq
    from pg_depend d join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
    join pg_class c on c.oid = d.objid and c.relkind = 'S' join pg_namespace n on n.oid = c.relnamespace
   where d.deptype in ('a', 'i') and n.nspname in ('public', 'private') loop
    execute format('select max(%I)::bigint from %s', s.col, s.tbl) into m;
    if m is not null then perform setval(s.seq, m); end if;
  end loop; end $$;`, 'Adding the test logins');
  console.log(`Setup rows and ${meta.logins.length} test logins loaded (${took(t)}).`);
}

// A new password for every test login, this run only.
psql(`update auth.users set encrypted_password = extensions.crypt(${lit(password)}, extensions.gen_salt('bf'))
  where email like '%@${LOGIN_DOMAIN}';`, 'Setting the test logins\' password');

/* ------------------------------------------------------------------- seed */

if (flag('--seed')) {
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE };
  const seed = (s, extra = []) => {
    t = Date.now();
    const r = sh('node', ['--import', './scripts/alias.mjs', '--experimental-strip-types', '--no-warnings', `scripts/test-data/seed-${s}.mts`, ...extra],
      { env, stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status !== 0) {
      console.error(`seed-${s} ${extra.join(' ')} failed (exit ${r.status}):\n${r.stdout.slice(-3000)}\n${r.stderr.slice(-3000)}`);
      process.exit(1);
    }
    const last = r.stdout.trim().split('\n').pop() ?? '';
    console.log(`seed-${s} ${extra.join(' ')} (${took(t)}): ${last.slice(0, 200)}`);
  };
  // The setup rows can hold rows a seed made on the test project (its properties, a group of them): each seed first
  // takes away what it made, last seed first, as a re-seed of the test project would, then they all run in order.
  for (const s of [...SEEDS].reverse()) seed(s, ['--remove']);
  for (const s of SEEDS) seed(s);
}

/* ------------------------------------------------------------------- dump */

const dumpFile = value('--dump');
if (dumpFile) {
  t = Date.now();
  const parts = [
    Buffer.from('SET session_replication_role = replica;\n'),
    pgDump(['--schema=public', '--schema=private']),
    pgDump(['--table=auth.users', '--table=auth.identities']),
    Buffer.from('\nSET session_replication_role = DEFAULT;\n'),
  ];
  fs.writeFileSync(dumpFile, zlib.gzipSync(Buffer.concat(parts)));
  console.log(`Rows kept in ${dumpFile}: ${(fs.statSync(dumpFile).size / 1e6).toFixed(1)} MB (${took(t)}).`);
}

/* -------------------------------------------------------------- hand over */

const admin = meta.logins.find((l) => l.email.startsWith('admin@'))?.email;
if (!admin) { console.error('The snapshot has no admin@ test login.'); process.exit(1); }
// The build inlines the URL and key: a build made with other ones would talk to another project.
for (const [k, v] of [['NEXT_PUBLIC_SUPABASE_URL', API_URL], ['NEXT_PUBLIC_SUPABASE_ANON_KEY', ANON]]) {
  if (process.env[k] && process.env[k] !== v) {
    console.error(`${k} in this job is not the local stack's (${k === 'NEXT_PUBLIC_SUPABASE_URL' ? `${process.env[k]} vs ${v}` : 'the keys differ'}). `
      + 'Set the workflow\'s env to the local stack\'s values (supabase status).');
    process.exit(1);
  }
}
const local = DB_URL.replace(/^postgres(ql)?:\/\//, 'postgresql://');
if (process.env.GITHUB_ENV) {
  console.log(`::add-mask::${password}`);
  fs.appendFileSync(process.env.GITHUB_ENV, [
    `NEXT_PUBLIC_SUPABASE_URL=${API_URL}`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON}`, `SUPABASE_SERVICE_ROLE_KEY=${SERVICE}`,
    `LOCAL_DB_URL=${local}`, `PORTAL_TEST_EMAIL=${admin}`, `PORTAL_TEST_PASSWORD=${password}`, '',
  ].join('\n'));
}
console.log(`The local database is ready (${took(t0)}): ${API_URL}, ${meta.logins.length} test logins (a new password for this run).`);
