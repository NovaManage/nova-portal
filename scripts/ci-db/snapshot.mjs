// Takes CI's database snapshot from the shared TEST project, read only (owner, Dec 16 2026), into supabase/ci/:
//   schema.sql     the portal's schemas (public, private) with every function, view, policy, grant and trigger,
//                  plus what lives outside them: the extensions they use, the default privileges of postgres
//                  (check-security rule 14), the triggers on auth.users, the storage buckets and their policies;
//   setup-data.sql the rows of the setup tables only (SETUP_TABLES in scripts/ci-db/lib.mjs: catalog, templates,
//                  settings, reference lists, properties, the test logins' profiles and access), never another
//                  account or a row the seed makes itself; every record comes from the seed;
//   snapshot.json  when it was taken, the dated scripts/sql/ changes it covers, the test logins (id and email
//                  only: CI gives them a new password every run) and how many rows each table brought.
//
// Why a snapshot and not the dated files replayed: those were applied by hand over months, some edited data the
// test project no longer has, and they aren't promised to run from an empty database. The snapshot is what the
// database is. When a pull request adds a dated file, apply it to the test project as usual, then take the
// snapshot again (CI's "Database snapshot" job does it and commits the files to the branch; or run this with the URL):
//
//   TEST_DATABASE_URL=postgresql://... node --experimental-strip-types --no-warnings scripts/ci-db/snapshot.mjs
//
// Before anything is written, whatever the private-data check (scripts/check-private.mts) would refuse is replaced
// by a neutral stand-in (scripts/ci-db/scrub.mts), and the files are checked again; nothing found is ever printed.
//
// It needs pg_dump and psql 17 (PG_BIN=/usr/lib/postgresql/17/bin), or PG_RUN="docker run --rm -i public.ecr.aws/docker/library/postgres:17.6"
// to run them in a container. It refuses any database but the test project and changes nothing there.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  LOGIN_DOMAIN, SETUP_TABLES, TEST_REF, cleanDump, copyBlock, datedChanges, sessionPoolerUrl, setupRowFilter,
  snapshotUrlRefusal,
} from './lib.mjs';
import { ALLOWLIST_PATH, check, commonWords, load as loadForCheck } from '../check-private.mts';
import { scrub } from './scrub.mts';

const OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'supabase/ci';
// The setup rows stay small: anything bigger is the seed's work, or a table that should be left out.
const SETUP_LIMIT_BYTES = 3 * 1024 * 1024;

const refusal = snapshotUrlRefusal(process.env.TEST_DATABASE_URL);
if (refusal) { console.error(refusal); process.exit(2); }
const url = sessionPoolerUrl(process.env.TEST_DATABASE_URL);

const prefix = (process.env.PG_RUN ?? '').split(' ').filter(Boolean);
const bin = (name) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name);
// The test project can be slow when its CPU is throttled (Dec 16 2026): each command may take up to 8 minutes and
// is tried twice, then the script fails saying which one, rather than hang. pg_dump turns the statement timeout
// off for its own session; the psql reads do the same below.
function run(name, args, input) {
  const cmd = prefix.length ? prefix[0] : bin(name);
  const full = prefix.length ? [...prefix.slice(1), name, ...args] : args;
  let r;
  for (let attempt = 1; attempt <= 2; attempt++) {
    r = spawnSync(cmd, full, { encoding: 'utf8', input, maxBuffer: 512 * 1024 * 1024, timeout: 8 * 60 * 1000 });
    if (r.status === 0) break;
    if (attempt === 1) console.error(`${name} failed (${r.signal ? 'took over 8 minutes' : `exit ${r.status}`}); trying once more.`);
  }
  if (r.status !== 0) {
    // Never print the arguments: they hold the connection string.
    console.error(`${name} failed (exit ${r.status}): ${(r.stderr || r.error?.message || '').replaceAll(url, '<TEST_DATABASE_URL>').slice(0, 2000)}`);
    process.exit(1);
  }
  return r.stdout;
}
const NO_TIMEOUT = ['-c', 'set statement_timeout = 0'];
const sql = (q) => run('psql', [url, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...NO_TIMEOUT, '-c', q]);
const rows = (q) => sql(q).split('\n').filter(Boolean);

// Read only, start to finish.
const RO = 'set default_transaction_read_only = on; ';

/* ------------------------------------------------------------------ schema */

const dump = cleanDump(run('pg_dump', [
  url, '--schema-only', '--schema=public', '--schema=private', '--no-subscriptions', '--no-publications',
]));

// Extensions the portal's schemas use (created in their own schemas, so not in the dump above).
const extensions = rows(`${RO}select format('create extension if not exists %I with schema %I;', e.extname, n.nspname)
  from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname <> 'plpgsql' order by e.extname`);

// Default privileges of postgres across every schema (rule 14 of check-security.sql reads them), set to exactly
// the test project's: what postgres creates later goes to nobody unless granted.
const acl = rows(`${RO}select d.defaclobjtype::text || '|' || coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC') || '|' || g.privilege_type
  from pg_default_acl d cross join lateral aclexplode(d.defaclacl) g
 where d.defaclnamespace = 0 and d.defaclrole = 'postgres'::regrole and g.grantee <> d.defaclrole
 order by 1`);
const KIND = { r: 'TABLES', S: 'SEQUENCES', f: 'FUNCTIONS', T: 'TYPES', n: 'SCHEMAS' };
const kinds = rows(`${RO}select distinct defaclobjtype from pg_default_acl where defaclnamespace = 0 and defaclrole = 'postgres'::regrole order by 1`);
const defaults = [];
for (const k of kinds) {
  defaults.push(`ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON ${KIND[k]} FROM PUBLIC, anon, authenticated, service_role;`);
  for (const line of acl.filter((l) => l.startsWith(`${k}|`))) {
    const [, grantee, priv] = line.split('|');
    defaults.push(`ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT ${priv} ON ${KIND[k]} TO ${grantee === 'PUBLIC' ? 'PUBLIC' : `"${grantee}"`};`);
  }
}

// The portal's triggers on Supabase's own tables (a new sign-in makes its profile; sign-in facts are kept).
const authTriggers = rows(`${RO}select format('DROP TRIGGER IF EXISTS %I ON %s;', t.tgname, t.tgrelid::regclass) || ' ' || pg_get_triggerdef(t.oid) || ';'
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal and n.nspname = 'auth' order by 1`);

// Storage: the buckets and the policies on files (the policy-documents bucket follows a person's limit).
const buckets = rows(`${RO}select format('insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values (%L, %L, %L, %s, %L) on conflict (id) do nothing;',
  id, name, public, coalesce(file_size_limit::text, 'null'), allowed_mime_types) from storage.buckets order by id`);
const storagePolicies = rows(`${RO}select format('DROP POLICY IF EXISTS %I ON %I.%I; CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
    policyname, schemaname, tablename, policyname, schemaname, tablename, permissive, cmd,
    (select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ') from unnest(roles) r),
    case when qual is not null then ' USING (' || qual || ')' else '' end,
    case when with_check is not null then ' WITH CHECK (' || with_check || ')' else '' end)
  from pg_policies where schemaname = 'storage' order by tablename, policyname`);

const schema = [
  '-- CI\'s database schema: the test project\'s, taken read only by scripts/ci-db/snapshot.mjs. Do not edit by hand;',
  '-- take it again after a dated change in scripts/sql/ is applied to the test project (see that script).',
  '',
  ...extensions,
  '',
  dump.trim(),
  '',
  '-- Default privileges of postgres in every schema (check-security.sql rule 14).',
  ...defaults,
  '',
  '-- The portal\'s triggers on auth tables.',
  ...authTriggers,
  '',
  '-- Storage buckets and the policies on their files.',
  ...buckets,
  ...storagePolicies,
  '',
].join('\n');

/* -------------------------------------------------------------- setup rows */

// Always schema-qualified (a bare regclass drops `public.`, which the lists in lib.mjs name).
const tables = rows(`${RO}select format('%I.%I', n.nspname, c.relname) || '|' || exists (
    select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'id' and a.atttypid = 'uuid'::regtype and not a.attisdropped)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relispartition
 order by 1`).map((l) => { const [name, uuid] = l.split('|'); return { name, hasUuidId: uuid === 't' }; });

const personFks = rows(`${RO}select format('%I.%I', n.nspname, c.relname) || '|' || a.attname
  from pg_constraint f join pg_attribute a on a.attrelid = f.conrelid and a.attnum = any (f.conkey)
  join pg_class c on c.oid = f.conrelid join pg_namespace n on n.oid = c.relnamespace
 where f.contype = 'f' and f.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass) and array_length(f.conkey, 1) = 1
 order by 1`);
const personCols = new Map();
for (const l of personFks) { const [t, c] = l.split('|'); personCols.set(t, [...(personCols.get(t) ?? []), c]); }

// Every table's columns in one read, then every table's rows in one psql session: a connection per table is
// minutes on a throttled test project (Dec 16 2026: about 400 connections ran past the job's limit).
const colsOf = new Map(rows(`${RO}select format('%I.%I', n.nspname, c.relname) || '|' || string_agg(a.attname, ',' order by a.attnum)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
 where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relispartition
 group by n.nspname, c.relname order by 1`).map((l) => { const i = l.indexOf('|'); return [l.slice(0, i), l.slice(i + 1).split(',')]; }));

const MARK = '@@ci-db-snapshot-table@@';
const copied = tables.filter((t) => SETUP_TABLES.has(t.name));
const missing = [...SETUP_TABLES].filter((n) => !tables.some((t) => t.name === n));
if (missing.length) { console.error(`Setup tables not in the test project: ${missing.join(', ')} (SETUP_TABLES in scripts/ci-db/lib.mjs).`); process.exit(1); }
const script = ['set statement_timeout = 0;', 'set default_transaction_read_only = on;'];
for (const t of copied) {
  const where = setupRowFilter({ hasUuidId: t.hasUuidId, personCols: personCols.get(t.name) ?? [] });
  const colList = colsOf.get(t.name).map((c) => `"${c}"`).join(', ');
  script.push(`\\echo ${MARK} ${t.name}`, `\\copy (select ${colList} from ${t.name} x where ${where} order by x::text) to stdout`);
}
const out = run('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-'], script.join('\n') + '\n');
const dataOf = new Map();
let current = null;
for (const line of out.split('\n')) {
  if (line.startsWith(`${MARK} `)) { current = line.slice(MARK.length + 1); dataOf.set(current, []); continue; }
  if (current && line !== '') dataOf.get(current).push(line);
}

const blocks = [];
const counts = {};
const bytes = {};
for (const t of copied) {
  const lines = dataOf.get(t.name);
  if (!lines) { console.error(`No rows section came back for ${t.name}.`); process.exit(1); }
  if (!lines.length) continue;
  counts[t.name] = lines.length;
  const block = copyBlock(t.name, colsOf.get(t.name), lines.join('\n') + '\n');
  bytes[t.name] = Buffer.byteLength(block);
  blocks.push(block);
}

const setup = [
  '-- CI\'s setup rows: the test project\'s, taken read only by scripts/ci-db/snapshot.mjs. Do not edit by hand.',
  '-- Loaded as the superuser with triggers and foreign keys off (rows arrive in any order), before the seed.',
  'SET session_replication_role = replica;',
  '',
  ...blocks,
  'SET session_replication_role = DEFAULT;',
  '',
].join('\n');

const logins = rows(`${RO}select id || '|' || email from auth.users where email like '%@${LOGIN_DOMAIN}' order by email`)
  .map((l) => { const [id, email] = l.split('|'); return { id, email }; });

const changes = datedChanges(fs.readdirSync('scripts/sql'));
const meta = {
  note: 'Taken by scripts/ci-db/snapshot.mjs from the test project. CI fails when scripts/sql/ has a dated change not listed here.',
  project: TEST_REF,
  taken: new Date().toISOString().slice(0, 10),
  changes,
  setupTables: [...SETUP_TABLES].sort(),
  logins,
  setupRows: counts,
};

// No real people: what the private-data check would refuse is replaced, then checked again. Judged as the
// committed files are (their paths in supabase/ci/, the codebase's ordinary words), and never printed.
const allow = JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf8'));
// The codebase's ordinary words, from exactly the files the check itself reads (Dec 16 2026: counting the lockfile
// too made a name pass here that the check then refused).
const common = commonWords(loadForCheck(false).map((f) => f.text));
const named = [['supabase/ci/schema.sql', schema], ['supabase/ci/setup-data.sql', setup], ['supabase/ci/snapshot.json', JSON.stringify(meta, null, 2) + '\n']]
  .map(([p, text]) => ({ path: p, text }));
const clean = scrub(named, allow, common);
const left = check(clean.files, allow, common);
if (left.length) {
  const byRule = {};
  for (const f of left) byRule[`${f.file} ${f.rule}`] = (byRule[`${f.file} ${f.rule}`] ?? 0) + 1;
  console.error(`The snapshot still holds ${left.length} thing(s) the private-data check refuses, after the stand-ins: `
    + `${Object.entries(byRule).map(([k, n]) => `${k} ×${n}`).join(', ')}. Nothing was written.`);
  process.exit(1);
}
console.log(`Stand-ins for what the private-data check refuses: ${Object.entries(clean.replaced).map(([k, n]) => `${k} ${n}`).join(', ')}.`);
const text = (p) => clean.files.find((f) => f.path === p).text;

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'schema.sql'), text('supabase/ci/schema.sql'));
fs.writeFileSync(path.join(OUT, 'setup-data.sql'), text('supabase/ci/setup-data.sql'));
fs.writeFileSync(path.join(OUT, 'snapshot.json'), text('supabase/ci/snapshot.json'));
console.log(`Snapshot written to ${OUT}: schema ${(Buffer.byteLength(schema) / 1e3).toFixed(0)} kB, `
  + `setup rows ${(Buffer.byteLength(setup) / 1e3).toFixed(0)} kB over ${Object.keys(counts).length} tables, `
  + `${logins.length} test logins, ${changes.length} dated changes covered.`);
for (const [t, n] of Object.entries(counts)) console.log(`  ${t}: ${n} rows, ${(bytes[t] / 1e3).toFixed(0)} kB`);
// Written either way, so an oversized snapshot can be looked at; it still fails.
if (Buffer.byteLength(setup) > SETUP_LIMIT_BYTES) {
  const big = Object.entries(bytes).sort((a, b) => b[1] - a[1]).slice(0, 15)
    .map(([t, n]) => `${t} ${(n / 1e3).toFixed(0)} kB (${counts[t]} rows)`).join(', ');
  console.error(`The setup rows come to ${(Buffer.byteLength(setup) / 1e6).toFixed(1)} MB, over ${SETUP_LIMIT_BYTES / 1e6} MB. `
    + `The biggest: ${big}. Copy fewer tables (SETUP_TABLES in scripts/ci-db/lib.mjs) rather than raise the limit.`);
  process.exitCode = 1;
}

