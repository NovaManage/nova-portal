/**
 * A part at None hides its data everywhere (security review H2, H5, R4, M5; Nov 2026): one check
 * for each leak the review listed, on every page, export, email, AI prompt, search, menu count and
 * the change log. The database side (columns no session can read, the <table>_seen twin views, the
 * money tables) is tested on the test project by scripts/sql/test-security-review.sql.
 *
 * Run with: npm run test:column-parts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const src = (f: string) => fs.readFileSync(f, 'utf8');
const NO = { 'insurance.policies': 'view', 'insurance.policies.claims': 'view', 'insurance.claims': 'view',
  'insurance.claims.details': 'view', 'insurance.claims.amounts': 'none', 'insurance.claims.adjuster': 'none',
  'collections.performance': 'view', 'collections.performance.figures': 'none', 'collections.performance.subsidy': 'view',
  'collections.performance.issues': 'none' } as Record<string, string>;

/* ------------------------------------------------ the database is read through the twin views */

const HIDDEN_TABLES = ['policies', 'policy_allocations', 'claims', 'collections_cases', 'renewal_cycles', 'collections_events', 'policy_actions'];
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));

await check('every read of a table with hidden columns goes through its twin view (no session can read those columns)', () => {
  const bad: string[] = [];
  for (const f of [...walk('app'), ...walk('lib')]) {
    const s = src(f);
    for (const t of HIDDEN_TABLES) {
      // The server's own client reads whole rows on purpose (after its checks), e.g. a renewal's copy of the premium.
      for (const m of s.matchAll(new RegExp(`^.*\\.from\\('${t}'\\)\\s*\\.select\\(.*$`, 'gm'))) {
        if (!/supabaseAdmin\(\)|\badmin\.from/.test(m[0])) bad.push(`${f}: ${t}`);
      }
      // An embed of the table inside a select names its twin too.
      for (const m of s.matchAll(/\.select\(\s*([`'])([\s\S]*?)\1/g)) {
        if (new RegExp(`(?<![\\w:.])${t}(!\\w+)?\\(`).test(m[2])) bad.push(`${f}: embeds ${t}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

/* ------------------------------------------------------------- Money and accruals (Insurance) */

await check('/policies: no Premium column, sum or "needs breakdown" without Money and accruals', () => {
  const s = src('app/policies/PolicyTable.tsx');
  assert.match(s, /const seesMoney = useCan\('insurance\.policies\.money'\)/);
  assert.match(s, /\.\.\.\(seesMoney \? \[\{ key: 'total_premium'/);
  assert.match(s, /needsBreakdown = seesMoney &&/);
});
await check('the side list on a policy record says Hidden for the premium', () => {
  assert.match(src('app/policies/[id]/page.tsx'), /b: seesMoney \? <Money value=\{r\.total_premium\} \/> : <Hidden \/>/);
});
await check('Insurance overview: premium, cash, refunds, out-of-date journals and the expense chart only with Money and accruals', () => {
  const s = src('app/insurance/page.tsx');
  // The person's own permissions, read once for the page (cached per request), decide it.
  assert.match(s, /const perms = await myPermissions\(\);\s*const seesMoney = holds\(perms, 'insurance\.policies\.money', 'view'\)/);
  assert.match(s, /label="Active premium" value=\{seesMoney \?/);
  assert.match(s, /Cash out \$\{monthName\(nextMonth\)\}`\} value=\{seesMoney \?/);
  assert.match(s, /const refundRows = \(seesMoney \?/);
  assert.match(s, /const staleJournals = !seesMoney \? \[\] :/);
  assert.match(s, /\{!seesMoney \? \(\s*<Empty title="Hidden">/);
  assert.match(src('app/insurance/OverviewTables.tsx'), /\.\.\.\(seesMoney \? \[\{ key: 'total_premium'/);
});
await check('/worklist: no Premium column without Money and accruals', () => {
  assert.match(src('app/worklist/WorklistView.tsx'), /\.\.\.\(seesMoney \? \[\{ key: 'total_premium'/);
});
await check('Renewals: no premium today, and no difference per quote against it, without Money and accruals', () => {
  const list = src('app/renewals/RenewalsView.tsx');
  assert.match(list, /\.\.\.\(seesMoney \? \[\{ key: 'total_premium'/);
  const flow = src('app/renewals/[id]/RenewalFlow.tsx');
  assert.match(flow, /value=\{seesMoney \? <Money value=\{policy\.total_premium\} whole \/> : <Hidden \/>\} term="premium today"/);
  assert.match(flow, /!seesMoney \? null : c\.incumbent_premium/);
  // The comparison is a DataTable: the Price row's today cell and each quote's cell, before any difference is worked out.
  assert.match(flow, /key: 'price', item: 'Price', today: seesMoney \? fmtMoney\(policy\.total_premium\) : <Hidden \/>/);
  assert.match(flow, /if \(!seesMoney\) return fmtMoney\(q\.premium\);/);
});
await check('someone limited to certain properties: their part shows no premium without Money and accruals', () => {
  assert.match(src('lib/insurance-part.ts'), /const money = !\(await refusal\(sb, 'insurance\.policies\.money', 'view'\)\)/);
  const s = src('app/policies/PolicyParts.tsx');
  assert.match(s, /value=\{part\.money \? <Money value=\{Number\(policy\.total_premium\)\} \/> : <Hidden \/>\}/);
  assert.match(s, /label="Premium in force" value=\{part\.money \?/);
  assert.match(s, /if \(!part\.money\) \{/);
  assert.match(src('app/policies/PartTables.tsx'), /\.\.\.\(seesMoney \? \[\{ key: 'premium'/);
  assert.match(src('lib/home-queue.ts'), /holds\(perms, 'insurance\.overview\.cost'\) && holds\(perms, 'insurance\.policies\.money'\)/);
});
await check('a policy\'s History: amounts come through policy_actions_seen, and undoing a money action needs Money and accruals at Edit', () => {
  assert.match(src('app/policies/[id]/page.tsx'), /from\('policy_actions_seen'\)/);
  const a = src('lib/actions.ts');
  assert.match(a, /act\.kind === 'endorse_premium' \|\| act\.accrual_ids\?\.length \|\| act\.cash_ids\?\.length[\s\S]{0,120}refusal\(sb, 'insurance\.policies\.money', 'edit'\)/);
});
await check('AI quote and renewal comparisons and the renewal brief are never sent the policy\'s premium', () => {
  for (const f of ['app/api/quote-compare/route.ts', 'app/api/renewal-compare/route.ts', 'lib/brief-run.ts']) {
    assert.doesNotMatch(src(f), /money\(pol\.total_premium\)|money\(incumbent \?\? p\.total_premium\)|Expiring premium/, f);
  }
  assert.match(src('app/api/doc-read/route.ts'), /refusal\(sb, 'insurance\.policies\.money', 'view'\)/);
});
await check('Analytics: no figures without Money and accruals', () => {
  assert.match(src('app/analytics/page.tsx'), /if \(await refusal\(sb, 'insurance\.policies\.money', 'view'\)\)/);
});
await check('a broker\'s email leaves the current premium out rather than saying $0.00', () => {
  assert.match(src('lib/broker-emails.ts'), /currentPremium: string \| null/);
  assert.doesNotMatch(src('app/renewals/shared.tsx'), /policy\.total_premium \?\? 0\)/);
});

/* -------------------------------------------------------------------- Claims › Amounts, Adjuster */

await check('the Claims tab on a policy: Claims on this policy never raises the Amounts or Adjuster columns', async () => {
  const { seenThrough } = await import('../lib/permissions/redact.ts');
  const p = seenThrough(NO, ['claims'], 'insurance.policies.claims');
  for (const k of Object.keys(p).filter((k) => /\.claims\.(reserve_amount|paid_amount|deductible|adjuster_email|adjuster_phone)$/.test(k))) {
    assert.notEqual(p[k], 'view', k);
  }
});
await check('the change log\'s claims rows: reserve, paid and deductible are Hidden without Amounts', async () => {
  const { redactClaimChangeRow } = await import('../lib/permissions/redact.ts');
  const row = redactClaimChangeRow({ table_name: 'claims', detail: [{ field: 'reserve_amount', old: '100', new: '250' },
    { field: 'status', old: 'open', new: 'closed' }] }, NO as any);
  assert.notEqual(row.detail![0].new, '250');
  assert.equal(row.detail![1].new, 'closed');
});
await check('the claims register and a claim show no amounts without Amounts', () => {
  assert.match(src('app/claims/ClaimsView.tsx'), /\.\.\.\(seesAmounts \? \[/);
  assert.match(src('app/claims/[id]/page.tsx'), /const seesAmounts = holds\(reader\.perms, 'insurance\.claims\.amounts'\)/);
});

/* ------------------------------------------------ writes never touch a part's columns (H5) */

await check('saving a policy, its breakdown, a new policy, a renewal or a claim leaves the money columns alone without Edit on them', () => {
  const a = src('lib/actions.ts');
  assert.match(a, /keepWritableColumns\(sb, 'policies', patch, sentIn\(fd\)\)/);
  assert.match(a, /keepWritableColumns\(sb, 'policy_allocations', \{ premium: null \}, \(\) => true\)/);
  assert.match(a, /keepWritableColumns\(sb, 'policies', row, sentIn\(fd\)\)/);
  assert.match(a, /keepWritableColumns\(sb, 'claims', row,/);
  assert.match(a, /export async function renewPolicy[\s\S]{0,1600}refusal\(sb, 'insurance\.policies\.money', 'edit'\)/);
  assert.match(src('app/policies/[id]/PolicyRecord.tsx'), /\{editsMoney && <div className="n-form-grid">/);
  assert.match(src('app/policies/PolicyDialogs.tsx'), /\{editsMoney && <div className="n-form-grid">/);
  assert.match(src('app/claims/ClaimForm.tsx'), /\{editsAmounts && <Field label="Deductible"/);
});
/* -------------------------------------------------------- Cases › Balances, Tenant identity */

await check('Letters, Court, case activity and the menu count read cases through their twin views', () => {
  assert.match(src('app/collections/letters/page.tsx'), /from\('collections_cases_seen'\)/);
  assert.match(src('app/collections/court/page.tsx'), /from\('collections_cases_seen'\)/);
  assert.match(src('app/collections/cases/[id]/caseScreen.tsx'), /from\('collections_events_seen'\)/);
  // The menu counts the open cases with the one loader, which reads the twin view.
  assert.match(src('lib/module-status.ts'), /loadOpenCases\(supabase\)/);
  assert.match(src('lib/collections.ts'), /export async function loadOpenCases[\s\S]{0,600}from\('collections_cases_seen'\)/);
});
await check('the letters, the case emails and every Rent Manager write need Balances and ledger', () => {
  assert.match(src('app/api/collections/letters/route.ts'), /refusal\(sb, 'collections\.cases\.balances', 'view'\)/);
  const a = src('lib/collections-actions.ts');
  assert.match(a, /export async function previewCaseEmail[\s\S]{0,800}'collections\.cases\.balances', 'view'/);
  assert.match(a, /export async function sendCaseEmail[\s\S]{0,700}'collections\.cases\.balances', 'view'/);
  assert.match(a, /writesRm \|\| ATTORNEY_ACTS\.has\(act\.a\) \? await refusal\(sb, 'collections\.cases\.balances', 'view'\)/);
});
await check('the tenant search gives no live balance without Balances and ledger', () => {
  assert.match(src('lib/collections-actions.ts'), /seesBalance \? r : \{ \.\.\.r, balance: null \}/);
  assert.match(src('app/collections/cases/AddTenant.tsx'), /r\.balance == null \? <Hidden \/>/);
});

await check('Collections performance: figures cut by part on both paths (review R4)', async () => {
  const { performanceAsSeen } = await import('../lib/collections-parts.ts');
  const run = { issues: { problems: ['x'] }, data: { collections: [{ rent_charged: 5, s8_charged: 3 }], owes: [{ balance: 9 }],
    subsidy: [{ s_total: 1 }], counts: { owed: 9, owes_rows: 1, collections_rows: 1, subsidy_rows: 1, subsidy_open: 1 } } };
  const seen: any = performanceAsSeen(run, NO);
  assert.equal(seen.issues, null);
  assert.deepEqual(seen.data.owes, []);
  assert.equal(seen.data.collections[0].rent_charged, null);
  assert.equal(seen.data.collections[0].s8_charged, 3);
  assert.equal(seen.data.counts.owed, null);
  assert.equal((performanceAsSeen(run, { ...NO, 'collections.performance.subsidy': 'none' }) as any).data, null);
  // Both paths cut by part last, after the rows get their property (withPlaces) and, for a limited person, their properties.
  const perfPage = src('app/collections/performance/page.tsx');
  assert.match(perfPage, /performanceAsSeen\(withPlaces\(performancePart\(perf\.run, scope\), foundation\)/);
  assert.match(perfPage, /performanceAsSeen\(withPlaces\(perf\.run, foundation\), p\)/);
});

/* --------------------------------------------------------------- Pay runs › Billing (M5) */

await check('the bills export and the packet need Pay runs › Billing; the export\'s mismatch says no totals without all pay', () => {
  for (const f of ['app/payroll/runs/[id]/export/route.ts', 'app/payroll/runs/[id]/packet/workbook/route.ts', 'app/payroll/runs/[id]/packet/zip/route.ts']) {
    assert.match(src(f), /'payroll\.runs\.billing', 'view'/, f);
  }
  assert.match(src('app/payroll/runs/[id]/export/route.ts'), /reader\.full \? `\$\{c\.label\}: files/);
  assert.match(src('app/changelog/page.tsx'), /holds\(reader\.perms, 'payroll\.runs\.billing', 'view'\)/);
});

/* ------------------------------------------- the change log's Collections rows (owner, Nov 26 2026) */

await check('change log: a case\'s balances and Rent Manager record are Hidden without Balances and ledger; the record also needs Tenant identity', async () => {
  const { redactCaseChangeRow, CASE_LOG_TABLES } = await import('../lib/permissions/redact-cases.ts');
  const { HIDDEN } = await import('../lib/permissions/redact.ts');
  const row = { table_name: 'collections_cases', detail: [
    { field: 'balance_at_ntq', old: '1200', new: '1350' }, { field: 'docket_no', old: null, new: 'LT-1' },
    { field: null, old: null, new: JSON.stringify({ name: 'A Tenant', owed_now: 900, rent: 1100, balance_at_ntq: 1350, auto: { ssn: true }, status: 'open' }) }] };
  const all = { 'collections.cases.balances': 'view', 'collections.cases.identity': 'view' };
  assert.deepEqual(redactCaseChangeRow(row, all), row, 'both parts: nothing hidden');
  const noBal: any = redactCaseChangeRow(row, { 'collections.cases.balances': 'none', 'collections.cases.identity': 'edit' });
  assert.deepEqual([noBal.detail[0].old, noBal.detail[0].new, noBal.detail[1].new], [HIDDEN, HIDDEN, 'LT-1']);
  const whole = JSON.parse(noBal.detail[2].new);
  assert.deepEqual([whole.owed_now, whole.rent, whole.balance_at_ntq, whole.auto, whole.name, whole.status], [HIDDEN, HIDDEN, HIDDEN, HIDDEN, 'A Tenant', 'open']);
  // Balances but not Tenant identity (off by default): only the Rent Manager record goes.
  const noId: any = redactCaseChangeRow(row, { 'collections.cases.balances': 'view' });
  assert.equal(noId.detail[0].new, '1350');
  const w2 = JSON.parse(noId.detail[2].new);
  assert.deepEqual([w2.auto, w2.owed_now], [HIDDEN, 900]);
  // Other tables are untouched; only collections_cases holds these columns.
  assert.deepEqual(redactCaseChangeRow({ ...row, table_name: 'collections_reviews' }, {}).detail, row.detail);
  assert.deepEqual(CASE_LOG_TABLES, ['collections_cases']);
  const { TABLE_COLUMNS } = await import('../lib/permissions/columns.ts');
  const balanceCols = Object.entries(TABLE_COLUMNS.collections_cases).filter(([, part]) => part === 'collections.cases.balances').map(([c]) => c).sort();
  const { CASE_BALANCE_COLUMNS } = await import('../lib/permissions/redact-cases.ts');
  assert.deepEqual([...CASE_BALANCE_COLUMNS].sort(), balanceCols, 'the redaction hides exactly the Balances and ledger columns');
});

await check('change log: case rows reach anyone without both parts only through the server, stripped; the database refuses them', () => {
  const page = src('app/changelog/page.tsx');
  assert.match(page, /fieldReader\(sb, 'admin\.changelog\.collections', \['collections\.cases\.balances', 'collections\.cases\.identity'\]\)/);
  assert.match(page, /caseServed = sees\.has\('collections'\) && !caseReader\.refused && !caseReader\.full/);
  assert.match(page, /!\(caseServed && isCase\(r\)\)/);
  assert.match(page, /caseRows\.map\(\(r\) => redactCaseChangeRow\(r, caseReader\.perms\)\)/);
  // Every row the page keeps is in a section the person may see.
  assert.match(page, /own\.filter\(\(r\) => sees\.has\(changeLogSection\(r\.table_name\)\)\)/);
  const sql = src('scripts/sql/2026-11-26-change-log-sections.sql');
  assert.match(sql, /table_name <> 'collections_cases'\s+or \(\(select private\.can\('collections\.cases\.balances', 'view'\)\) and \(select private\.can\('collections\.cases\.identity', 'view'\)\)\)/);
  // The morning refresh's columns are never recorded field by field.
  for (const c of ['owed_now', 'rent', 'auto', 'refreshed_at']) assert.match(sql, new RegExp(`collections_cases_log[\\s\\S]*'${c}'[\\s\\S]*compliance_settings_log`), c);
});

/* ------------------------------------------- the wide-screen side panels (main's #93, merged Nov 19) */

await check('a list shows hidden amounts nowhere: no panel beside it, and its own columns follow the parts', () => {
  /* The panel beside a list (#93) was removed by the owner on Nov 19 2026 (#101). It was the one place these
     lists showed a record's figures outside their own columns, so none may come back. */
  const lists = ['app/policies/PolicyTable.tsx', 'app/claims/ClaimsView.tsx', 'app/collections/cases/CasesTable.tsx',
    'app/collections/court/CourtSheet.tsx', 'app/collections/letters/LettersView.tsx'];
  for (const f of lists) assert.doesNotMatch(src(f), /\bpreview=\{|<Preview\b/, `${f} shows a panel beside its list`);
  // A policy's premium column only with Money and accruals.
  assert.match(src('app/policies/PolicyTable.tsx'), /\.\.\.\(seesMoney \? \[\{ key: 'total_premium', label: 'Premium'/);
  // A claim's reserve and paid columns only with Amounts.
  assert.match(src('app/claims/ClaimsView.tsx'), /\.\.\.\(seesAmounts \? \[\n\s*\{ key: 'reserve_amount', label: 'Reserve'/);
  // A case's balance column only with Balances and ledger, on the NTQ cases and (owner, Dec 23 2026) the legal cases register.
  assert.match(src('app/collections/cases/CasesTable.tsx'), /\.\.\.\(owedHidden \? \[\] : \[\{ key: 'owed', label: 'Owes'/);
  assert.match(src('app/collections/cases/page.tsx'), /owedHidden=\{!seesBalances\(p\)\}/);
  const court = src('app/collections/court/CourtSheet.tsx');
  assert.match(court, /\.\.\.\(owedHidden \? \[\] : \[\{ key: 'owed_now', label: 'Owes'/);
  assert.equal(court.match(/owed_now/g)?.length, court.slice(court.indexOf('...(owedHidden ? [] : [{ key: \'owed_now\'')).slice(0, 400).match(/owed_now/g)?.length,
    'the court sheet reads owed_now only inside its guarded column');
  assert.match(src('app/collections/court/page.tsx'), /owedHidden=\{!seesBalances\(p\)\}/);
});

await check('a served NTQ upload never writes back a case\'s hidden flags, nor keeps them in an undo anyone can read', () => {
  const a = src('lib/collections-actions.ts');
  const fn = a.slice(a.indexOf('async function attachServed'), a.indexOf('/** A batch of served NTQs'));
  // Merged into the row's own auto, read on the server, not the copy read through the view.
  assert.match(fn, /from\('collections_cases'\)\.select\('auto'\)\.eq\('id', c\.id\)/);
  assert.match(fn, /auto: \{ \.\.\.\(row\?\.auto \?\? \{\}\), served_ntq: true/);
  assert.doesNotMatch(fn, /\.\.\.\(c\.auto/);
  // The undo leaves auto out (it would carry Tenant identity and the paid-since figure).
  assert.match(fn, /k !== 'updated_at' && k !== 'auto'/);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
