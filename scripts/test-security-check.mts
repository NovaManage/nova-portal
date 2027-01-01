/**
 * The weekly security check (owner, Nov 2026): its wording, its schedule and that its rules stay the
 * rules of scripts/sql/check-security.sql. Sends nothing. The database function itself is tried on
 * the test project (scripts/sql/test-security-check.sql, and the CI database job).
 *
 * Run with: npm run test:security-check
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describeRun, homeWarning, type RuleResult } from '@/lib/security-check';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const rules = (bad: number[] = []): RuleResult[] => Array.from({ length: 12 }, (_, i) => ({
  rule: i + 1, title: `Rule title ${i + 1}`, ok: !bad.includes(i + 1), detail: bad.includes(i + 1) ? `Found thing ${i + 1}` : null }));
const MIGRATION = fs.readFileSync('scripts/sql/2026-12-01-security-check-weekly.sql', 'utf8');
/* The rules as the newest migration defines them: rule 12 (columns hidden on purpose) replaced the
   function on Nov 25 2026. A later change to the rules is a newer file, and goes here. */
// The newest migration that redefines the function is the one the database runs (the inventory
// bucket came in 2027-01-10-inventory-security-check.sql; before it the 2026-12-05 file).
const RULES_FILE = fs.readdirSync('scripts/sql').filter((f) => /^\d{4}-\d{2}-\d{2}-.*\.sql$/.test(f)).sort()
  .filter((f) => fs.readFileSync(`scripts/sql/${f}`, 'utf8').includes('create or replace function private.security_check()')).pop();
const RULES = fs.readFileSync(`scripts/sql/${RULES_FILE}`, 'utf8');

check('a clean run says "All 12 security checks pass"', () => {
  const said = describeRun({ ok: true, ran_at: '2026-11-23T12:15:00Z', results: rules() });
  assert.equal(said.ok, true);
  assert.equal(said.subject, 'All 12 security checks pass');
  assert.match(said.lines[0], /Nov 23/);
});

check('a failing run names exactly the rules that failed and what each found', () => {
  const said = describeRun({ ok: false, ran_at: '2026-11-23T12:15:00Z', results: rules([8, 11]) });
  assert.equal(said.ok, false);
  assert.equal(said.subject, 'Security check: 2 of 12 rules failed');
  assert.deepEqual(said.lines, ['Rule 8, Rule title 8: Found thing 8', 'Rule 11, Rule title 11: Found thing 11']);
});

check('a run that checked nothing is a failure, never "all pass"', () => {
  const said = describeRun({ ok: true, ran_at: '2026-11-23T12:15:00Z', results: [] });
  assert.equal(said.ok, false);
  assert.doesNotMatch(said.subject, /pass/);
});

check('Home warns until a run passes, and says nothing after one does', () => {
  assert.equal(homeWarning(null), null);
  assert.equal(homeWarning({ ran_at: '2026-11-23T12:15:00Z', ok: true, failed: [] }), null);
  const w = homeWarning({ ran_at: '2026-11-23T12:15:00Z', ok: false, failed: rules([3]).filter((r) => !r.ok) })!;
  assert.match(w.title, /Nov 23(, 2026)? found a problem/);
  assert.deepEqual(w.lines, ['Rule 3, Rule title 3: Found thing 3']);
});

check('it runs every Monday morning in New York, through cron_call\'s fixed list', () => {
  assert.match(MIGRATION, /'\/api\/cron\/security-check'\n\s*\) then/, 'the path is on cron_call\'s list');
  assert.match(MIGRATION, /cron_call\('\/api\/cron\/security-check'/);
  // 12:15 UTC on Mondays: 7:15 AM New York in winter, 8:15 AM in summer.
  assert.match(MIGRATION, /cron\.schedule\('security-check', '15 12 \* \* 1'/);
  assert.ok(MIGRATION.includes("'/api/cron/rm-properties'"), 'the morning Rent Manager property read is let through (owner, Nov 19)');
  for (const p of ['/api/cron/renewal-reminders', '/api/cron/fingercheck-pull', '/api/cron/payroll-watch', '/api/cron/collections',
    '/api/cron/collections-import', '/api/cron/collections-dashboard', '/api/cron/compliance']) assert.ok(MIGRATION.includes(`'${p}'`), p);
});

check('only the server runs it; it emails the Overseer job; only people who manage permissions see it on Home; nobody is a fixed address', () => {
  assert.match(MIGRATION, /revoke all on function public\.run_security_check\(text\) from public, anon, authenticated;/);
  assert.match(MIGRATION, /grant execute on function public\.run_security_check\(text\) to service_role;/);
  assert.match(MIGRATION, /revoke all on function public\.security_check_recipients\(\) from public, anon, authenticated;/);
  assert.match(MIGRATION, /where j\.job_key = 'overseer'/, 'the Overseer job decides who is told (owner, Nov 19)');
  assert.doesNotMatch(MIGRATION.slice(MIGRATION.indexOf('function public.security_check_recipients')), /^\s+select p\.email from profiles p\n\s+where p\.active and p\.email is not null and private\.manages_permissions/m);
  assert.match(MIGRATION, /where private\.can\('admin\.permissions', 'edit'\)/);
  assert.doesNotMatch(MIGRATION, /@[a-z0-9-]+\.(com|invalid|org)/i, 'no address in the migration');
  const route = fs.readFileSync('app/api/cron/security-check/route.ts', 'utf8');
  assert.match(route, /const refused = cronRefusal\(req\);\s*if \(refused\) return refused;/);   // the scheduler's shared check (lib/cron-auth.ts)
  assert.match(route, /recipients\(db, 'overseer'\)/);   // the Overseer job, through lib/notify
  assert.match(route, /sendOnce\(db, `security-check:\$\{run.ran_at\}`/);   // once per run
  assert.doesNotMatch(route, /@[a-z0-9-]+\.(com|invalid|org)/i, 'no address in the route');
});

check('the function holds the same thirteen rules as check-security.sql (the patterns each rule matches)', () => {
  const by = fs.readFileSync('scripts/sql/check-security.sql', 'utf8');
  const fn = RULES.slice(RULES.indexOf('create or replace function private.security_check()'), RULES.indexOf('revoke all on function private.security_check()'));
  // Every quoted pattern or name a rule matches on must be in both, so the two can't drift apart.
  const quoted = (s: string) => new Set([...s.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]).filter((x) => /[a-z_]{4,}/.test(x) && !/ /.test(x)));
  const inCheck = quoted(by.slice(by.indexOf('do $$')));
  const missing = [...inCheck].filter((x) => !fn.includes(`'${x}'`));
  assert.deepEqual(missing, []);
  assert.equal((fn.match(/rule := \d+;/g) ?? []).length, 13);
});

check('rule 12 names a column the session can\'t read unless it is hidden on purpose, and the invitation token is', () => {
  const fn = RULES.slice(RULES.indexOf('-- 12.'));
  assert.match(fn, /has_any_column_privilege\('authenticated', c\.oid, 'SELECT'\)/);
  assert.match(fn, /not has_column_privilege\('authenticated', c\.oid, a\.attnum, 'SELECT'\)/);
  assert.match(fn, /private\.hidden_columns/);
  assert.match(fn, /\('signup_invites', 'token'\)/, 'the join link stays server-only');
  assert.doesNotMatch(fn, /time_card_reviewer'\)/, 'the reviewer switch is not hidden on purpose');
  const grant = fs.readFileSync('scripts/sql/2026-11-25-invite-reviewer-column-read.sql', 'utf8');
  assert.match(grant, /grant select \(time_card_reviewer\) on public\.signup_invites to authenticated;/);
  // The People page reads exactly these columns; each must be readable (only the token is not).
  const cols = fs.readFileSync('lib/invite-columns.ts', 'utf8');
  assert.match(cols, /time_card_reviewer/);
});

check('rule 13 fails a table people can write with no change-log trigger, unless it is exempt with why', () => {
  const fn = RULES.slice(RULES.indexOf('-- 13.'));
  assert.match(fn, /has_table_privilege\('authenticated', c\.oid, 'INSERT'\) or has_any_column_privilege\('authenticated', c\.oid, 'UPDATE'\)/);
  assert.match(fn, /insert\\s\+into\\s\+\(public\\\.\)\?change_log/);
  assert.match(fn, /private\.change_log_exempt e where e\.tbl = c\.relname/);
  const by = fs.readFileSync('scripts/sql/check-security.sql', 'utf8');
  assert.match(by, /-- 15\. Every table people can write keeps a change log/);
  // Every exemption says which kind it is and why; "to review" is what was there before the rule.
  const ex = fs.readFileSync('scripts/sql/2027-01-26-shared-change-log.sql', 'utf8');
  const rows = [...ex.matchAll(/^\s+\('([a-z_]+)', '([a-z_]+)', '((?:[^']|'')+)'\),?$/gm)];
  assert.ok(rows.length > 50, `${rows.length} exemptions read`);
  for (const r of rows) assert.ok(['own_record', 'permissions', 'progress', 'copy', 'secret', 'to_review'].includes(r[2]), r[1]);
  // The tables people edit that had no log before (Dec 15 2026) now have a trigger, not an exemption.
  for (const t of ['rm_properties', 'leasing_unit_types', 'leasing_lead_rm', 'compliance_vio_docs', 'inventory_documents',
    'inventory_rm_postings', 'appwork_tub_jobs', 'appwork_paint_jobs', 'property_group_members', 'payroll_settings']) {
    assert.ok(!rows.some((r) => r[1] === t), `${t} is not exempt`);
    assert.match(ex, new RegExp(`\\('${t}',\\s+'(only|except)'`), `${t} has a trigger`);
  }
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
