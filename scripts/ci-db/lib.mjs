// The pure parts of CI's own database (scripts/ci-db/*.mjs), kept here so scripts/test-ci-db.mts can check them.
//
// CI no longer uses the shared test project for pull request checks (owner, Dec 16 2026): each run starts a
// throwaway Supabase on its runner (supabase/config.toml), loads the schema snapshot and the setup rows in
// supabase/ci/ (taken read-only from the test project by snapshot.mjs), adds the test logins with a password
// made for the run, and fills it with the standard seed (scripts/test-data/).

export const TEST_REF = 'xyuivzejlpybxxnwtxic';
export const LIVE_REF = 'yxdyedbtbedeewjqigwb';

/** The snapshot is read from the test project only. Returns why a connection string is refused, or null. */
export function snapshotUrlRefusal(url) {
  if (!url) return 'TEST_DATABASE_URL is not set (the test project\'s Postgres connection string).';
  if (url.includes(LIVE_REF)) return 'TEST_DATABASE_URL points at the LIVE project. The snapshot is read from the test project only.';
  if (!url.includes(TEST_REF)) return `TEST_DATABASE_URL doesn't name the test project (${TEST_REF}).`;
  return null;
}

/**
 * pg_dump needs a whole session: through Supabase's pooler that is port 5432 (session mode), not 6543
 * (transaction mode, where a dump's statements may land on different connections).
 */
export function sessionPoolerUrl(url) {
  return url.replace(/(pooler\.supabase\.com):6543\b/, '$1:5432');
}

/** A local Supabase (CI's own, on the runner) is never the live project. */
export function isLocalSupabase(url) {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost';
  } catch { return false; }
}

/** The seeds write only to the test project or to a local Supabase. */
export function seedTargetAllowed(url) {
  return !!url && !url.includes(LIVE_REF) && (url.includes(TEST_REF) || isLocalSupabase(url));
}

/**
 * pg_dump's output made stable and loadable on a fresh local Supabase:
 *  - the \restrict / \unrestrict lines carry a new random key on every dump (they would make every refresh
 *    a change) and only guard psql against a hostile server, which a committed file doesn't need;
 *  - the version header changes with the server's minor release;
 *  - `public` already exists on a new database, so creating it must not fail.
 */
export function cleanDump(sql) {
  return sql
    .split('\n')
    .filter((l) => !/^\\(un)?restrict\b/.test(l))
    .filter((l) => !/^-- Dumped (from|by) /.test(l))
    // The hosted test project stamps a platform-only option on columns added since its last upgrade
    // (ALTER COLUMN … SET (pg_attver=…), Dec 16 2026). Plain Postgres, as on the runner, refuses it, so the whole
    // load failed; it changes nothing about the column, so it is left out.
    .filter((l) => !/^ALTER TABLE (ONLY )?\S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);$/.test(l))
    .map((l) => (l === 'CREATE SCHEMA public;' ? 'CREATE SCHEMA IF NOT EXISTS public;' : l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** The dated database changes (scripts/sql/YYYY-MM-DD-<what>.sql), sorted; checks and tests are not changes. */
export function datedChanges(files) {
  return files.filter((f) => /^\d{4}-\d{2}-\d{2}-.+\.sql$/.test(f)).sort();
}

/**
 * Whether the snapshot covers every dated change in scripts/sql/. A change added (or renamed) since the
 * snapshot was taken means the snapshot no longer matches the database the change makes.
 */
export function snapshotFreshness(files, recorded, tables = { now: [], recorded: [] }) {
  const now = datedChanges(files);
  const had = new Set(recorded ?? []);
  const has = new Set(now);
  const missing = now.filter((f) => !had.has(f));
  const gone = [...had].filter((f) => !has.has(f)).sort();
  // A setup table added to or taken off SETUP_TABLES changes what the snapshot should hold, as a dated change does.
  const tablesNow = [...tables.now].sort(), tablesHad = [...(tables.recorded ?? [])].sort();
  const tablesChanged = tablesNow.join(',') !== tablesHad.join(',');
  return { ok: missing.length === 0 && gone.length === 0 && !tablesChanged, missing, gone, tablesChanged };
}

/**
 * The only tables whose rows go into CI's setup data (Dec 16 2026: setup tables only, never records): settings, the
 * permission catalog and templates, reference lists, the properties every module is built on, and the test logins'
 * own profiles and access. Everything else (policies, cases, leads, work orders, people, logs, caches, tokens,
 * invitations) is left to the standard seed, which CI runs on every database it starts. A table is added here on
 * purpose, and the private-data check still applies to its rows (scripts/ci-db/scrub.mts).
 */
export const SETUP_TABLES = new Set([
  // The permission model and what it reads.
  'public.modules', 'public.perm_catalog', 'public.perm_templates', 'public.perm_template_grants',
  'private.perm_migrations', 'private.hidden_columns', 'private.change_log_exempt',
  // The test logins (rows naming anyone else are filtered out: setupRowFilter).
  'public.profiles', 'public.perm_overrides', 'public.perm_scope',
  // Settings, one row each.
  'public.ai_settings', 'public.collections_settings', 'public.compliance_settings', 'public.compliance_vio_settings',
  'public.compliance_mr_state', 'public.inventory_settings', 'public.leasing_settings', 'public.rec_settings',
  'public.renewal_settings', 'public.payroll_settings', 'public.payroll_options', 'public.payroll_data_stamp',
  'public.payroll_run_guide',
  // Reference lists the portal and the seed read.
  'public.policy_types', 'public.carriers', 'public.finance_companies', 'public.gl_accounts', 'public.inventory_items',
  'public.compliance_mr_crews', 'public.collections_cycles', 'public.leasing_unit_types',
  'public.payroll_run_types', 'public.payroll_rate_kinds', 'public.payroll_wc_types', 'public.payroll_commission_types',
  'public.payroll_gl_accounts', 'public.payroll_departments', 'public.payroll_bill_groups', 'public.payroll_locations',
  'public.payroll_listing_locations', 'public.payroll_reminders', 'public.payroll_rates',
  // The properties every module is built on (Rent Manager's, location 900 on the test project).
  'public.rm_properties', 'public.properties', 'public.property_groups', 'public.property_group_members',
  'public.entities', 'public.buildings', 'public.payroll_properties', 'public.payroll_units',
]);

/** Test logins live at this invented domain (CLAUDE.md, "The test project"). */
export const LOGIN_DOMAIN = 'test.novaportal.invalid';

/**
 * The WHERE clause that keeps a table's setup rows only:
 *  - a row the seed makes (uuid starting 5eed) is left out, since the seed adds it again;
 *  - a row that points at a person (auth.users or profiles) is kept only for the test logins, so no other
 *    account (a session's or a person's) is copied.
 * personCols: the table's columns that reference a person. hasUuidId: whether `id` is a uuid.
 */
export function setupRowFilter({ hasUuidId, personCols }) {
  const parts = [];
  if (hasUuidId) parts.push(`id::text not like '5eed%'`);
  for (const c of personCols) {
    parts.push(`(${quoteIdent(c)} is null or ${quoteIdent(c)} in (select u.id from auth.users u where u.email like '%@${LOGIN_DOMAIN}'))`);
  }
  return parts.length ? parts.join(' and ') : 'true';
}

export function quoteIdent(s) {
  return /^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`;
}

/** One table's rows in the COPY format psql loads. */
export function copyBlock(table, cols, data) {
  const body = data.endsWith('\n') || data === '' ? data : data + '\n';
  return `COPY ${table} (${cols.map(quoteIdent).join(', ')}) FROM stdin;\n${body}\\.\n`;
}
