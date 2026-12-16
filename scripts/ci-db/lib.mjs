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
export function snapshotFreshness(files, recorded) {
  const now = datedChanges(files);
  const had = new Set(recorded ?? []);
  const has = new Set(now);
  const missing = now.filter((f) => !had.has(f));
  const gone = [...had].filter((f) => !has.has(f)).sort();
  return { ok: missing.length === 0 && gone.length === 0, missing, gone };
}

/** Tables whose rows never go into the setup data: logs, sign-in sessions with another system, invitations. */
export const NOT_COPIED = new Set([
  'public.change_log',        // the change log: the seed writes a year of invented history
  'public.perm_audit',        // who changed whose access
  'private.security_check_runs',
  'public.rm_session',        // a Rent Manager sign-in token
  'public.signup_invites',    // invitations name the people invited
  // Caches and run records: made again by the portal or the seed, and large (whole pulls kept as JSON).
  'public.payroll_run_cache', 'public.payroll_fc_snapshots', 'public.collections_dashboard_runs',
  'public.leasing_job_runs', 'public.leasing_inbox_runs', 'public.compliance_runs',
]);

/**
 * Tables the standard seed fills (scripts/test-data/): their rows are the seed's work at live volume, made again on
 * every CI run, so none of them is copied (38 MB on Dec 16 2026, against a few hundred kB of setup rows). Also the
 * tables of people and insurance records, which the seed fills too: the test project's own older rows there are
 * where real-looking names and policy numbers turned up.
 */
export const SEED_FILLED = new Set([
  'public.policies', 'public.policy_allocations', 'public.policy_actions', 'public.policy_documents',
  'public.policy_finance_terms', 'public.policy_links', 'public.policy_notices', 'public.finance_agreement_policies',
  'public.renewal_cycles', 'public.renewal_events', 'public.renewal_quotes', 'public.renewal_tasks',
  'public.claims', 'public.claim_communications', 'public.recommendations', 'public.broker_contacts',
  'public.payroll_employee_settings', 'public.payroll_employees', 'public.payroll_exception_reviews',
  'public.payroll_exception_sends', 'public.payroll_review_rows',
  'public.accrual_entries', 'public.cash_events',
  'public.collections_alloc_groups', 'public.collections_calls', 'public.collections_cases', 'public.collections_events',
  'public.collections_reviews',
  'public.compliance_inspections', 'public.compliance_make_readies', 'public.compliance_move_outs', 'public.compliance_mr_cards',
  'public.compliance_mr_items', 'public.compliance_tech_inspections', 'public.compliance_vio_cases', 'public.compliance_vio_docs',
  'public.compliance_vio_events', 'public.compliance_vio_items', 'public.compliance_vio_orders', 'public.compliance_work_orders',
  'public.leasing_calls', 'public.leasing_events', 'public.leasing_knowledge', 'public.leasing_lead_rm', 'public.leasing_leads',
  'public.leasing_research_threads', 'public.leasing_showings', 'public.leasing_units',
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
