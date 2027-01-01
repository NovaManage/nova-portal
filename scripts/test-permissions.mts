/**
 * Permissions: pages, parts, actions, Pay and rates, roles and the time-card reviewer switch
 * (owner, Nov 2026; docs/permissions-plan.md). Pure checks of lib/permissions, the rules the
 * database holds the same way (scripts/sql/test-permissions-access.sql checks the database itself),
 * and that the migrations are what their generators write.
 *
 * Run with: npm run test:permissions
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ACTIONS, AREAS, FIELDS } from '@/lib/permissions/catalog';
import { PAGES, PARTS, PAGE_BY_KEY, PART_BY_KEY, PAY, TABLE_OWNER, readersOf, SWITCHES, IDENTITY } from '@/lib/permissions/pages';
import { LEGACY, LEGACY_BY_KEY } from '@/lib/permissions/legacy';
import { TEMPLATES } from '@/lib/permissions/templates';
import { levelProblem, rank, resolveAll } from '@/lib/permissions/resolve';
import { draftProblem, modulesFor, partsAbovePage } from '@/lib/permissions/draft-check';
import { JOBS, JOB_KEYS, JOB_LABEL } from '@/lib/permissions/jobs';
import { TEMPLATES as BEFORE } from './fixtures/templates-before.mts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const pending: Promise<void>[] = [];
const checkAsync = (name: string, fn: () => Promise<void>) => pending.push(fn().then(
  () => console.log('ok  ', name), (e: any) => { failures++; console.log('FAIL', name, '—', e.message); }));

/** What someone on a role (plus their own settings) holds, as the database works it out. */
const role = (key: string) => TEMPLATES.find((t) => t.key === key)!;
const held = (roleKey: string, own: Record<string, string> = {}, opts: { limited?: boolean } = {}) => {
  const t = role(roleKey);
  const r = resolveAll({ all_access: !!t.allAccess }, new Map(Object.entries(t.grants)),
    new Map(Object.entries(own).map(([k, v]) => [k, { level: v }])), opts);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.level])) as Record<string, string>;
};

/* ---------------------------------------------------------------- catalog */

check('the switches on Permissions set only actions of their own module, each action under at most one switch', () => {
  const seen = new Set<string>();
  for (const g of SWITCHES) {
    assert.ok(g.actions.length > 0, g.key);
    for (const k of g.actions) {
      const x = PART_BY_KEY.get(k)!;
      assert.equal(x.kind, 'action', k);
      assert.equal(PAGE_BY_KEY.get(x.page)!.module, g.module, k);
      assert.ok(!seen.has(k), `${k} is under two switches`); seen.add(k);
    }
  }
  // Every action that says it writes to Rent Manager or emails is under its switch.
  for (const x of PARTS.filter((p) => p.kind === 'action')) {
    if (/in Rent Manager|to Rent Manager/.test(x.label) && !/Read/.test(x.label)) assert.equal(x.group, 'rm', `${x.key} writes to Rent Manager`);
  }
  assert.equal(PART_BY_KEY.get(IDENTITY)?.defaultOff, true, 'Tenant identity is off unless turned on');
  // Send to the attorney stays its own Fine-tune action, under no switch (owner, Nov 19 2026).
  assert.equal(PART_BY_KEY.get('collections.send_attorney')?.group, undefined);
  assert.deepEqual(SWITCHES.find((g) => g.key === 'collections.email')?.actions, ['collections.send_email', 'collections.setup_test_email']);
  assert.deepEqual(SWITCHES.find((g) => g.key === 'payroll.rm')?.actions, ['payroll.post_rm', 'payroll.override_rm_gl']);
});

check('every key is unique, and every part and action sits on a real page', () => {
  const keys = [PAY, ...PAGES.map((p) => p.key), ...PARTS.map((x) => x.key)];
  assert.equal(new Set(keys).size, keys.length);
  for (const x of PARTS) assert.ok(PAGE_BY_KEY.has(x.page), x.key);
});

check('each page has a reasonable number of parts (1–6; a settings page one per section), each with a plain one-line description', () => {
  for (const p of PAGES) {
    const parts = p.parts.filter((x) => x.kind === 'part');
    // "Settings: each settings section" (owner): a settings page may have a few more, and so may the
    // change log, which has one part per section of the portal.
    const max = /\.(setup|settings)$/.test(p.key) || p.key === 'admin.changelog' ? 8 : 6;
    assert.ok(parts.length >= 1 && parts.length <= max, `${p.key}: ${parts.length} parts`);
    for (const x of p.parts) {
      assert.ok(x.what && x.what.length >= 10 && x.what.length <= 140, `${x.key} says what it covers in one line`);
      assert.ok(!/\n/.test(x.what), x.key);
    }
  }
});

check('every table belongs to exactly one part, and every table the old areas covered still has one', () => {
  const owners = new Map<string, string[]>();
  for (const x of PARTS) for (const t of x.tables ?? []) owners.set(t, [...(owners.get(t) ?? []), x.key]);
  for (const [t, o] of owners) assert.equal(o.length, 1, `${t}: ${o.join(', ')}`);
  // Retired with its permission (data kept), or read by a part and written only by the database.
  const NO_OWNER = ['portal_credentials', 'change_log', 'ai_usage'];
  for (const a of AREAS) for (const t of a.tables) if (!NO_OWNER.includes(t)) assert.ok(TABLE_OWNER.has(t), t);
  for (const t of ['change_log', 'ai_usage']) assert.ok(readersOf(t).length || t === 'ai_usage', t);
});

check('every older key is worked out from a new key, or is one of the owner\'s retired ones', () => {
  const RETIRED = /^insurance\.(credentials|see_credentials)/;
  for (const l of LEGACY) {
    if (l.source === null) { assert.match(l.key, RETIRED, `${l.key} retired by mistake`); continue; }
    assert.ok(PAGE_BY_KEY.has(l.source) || PART_BY_KEY.has(l.source), `${l.key} → ${l.source}`);
  }
  // Every old area, field and action is either a new key itself or derived.
  for (const k of [...AREAS, ...FIELDS, ...ACTIONS].map((x) => x.key)) {
    assert.ok(PAGE_BY_KEY.has(k) || PART_BY_KEY.has(k) || LEGACY_BY_KEY.has(k), k);
  }
});

check('every action that writes to Rent Manager or changes posted money needs Edit on its page (owner)', () => {
  const MUST_EDIT = ['payroll.post_rm', 'payroll.override_rm_gl', 'payroll.accept_answers', 'payroll.test_runs', 'payroll.mark_bill_paid',
    'payroll.close_run', 'payroll.skip_step', 'collections.write_rm', 'collections.review_rm', 'collections.fix_payments',
    'collections.setup_test_case', 'insurance.go_live', 'insurance.end_policy', 'insurance.delete_policy'];
  for (const k of MUST_EDIT) assert.equal(PART_BY_KEY.get(k)?.needs, 'edit', k);
  for (const x of PARTS.filter((p) => p.kind === 'action')) assert.ok(x.needs === 'view' || x.needs === 'edit', x.key);
});

/* --------------------------------------------------------------- the rules */

check('a part follows its page unless lowered, and can never be more than its page', () => {
  assert.equal(held('no_access', { 'payroll.runs': 'view' })['payroll.runs.billing'], 'view');
  assert.equal(held('no_access', { 'payroll.runs': 'edit', 'payroll.runs.approvals': 'view' })['payroll.runs.approvals'], 'view');
  assert.equal(held('no_access', { 'payroll.runs': 'view', 'payroll.runs.billing': 'edit' })['payroll.runs.billing'], 'view', 'capped at the page');
  assert.match(String(levelProblem('payroll.runs.billing', 'allow')), /None, View or Edit/);
  assert.deepEqual(partsAbovePage({ 'payroll.runs': 'view', 'payroll.runs.billing': 'edit' }).length, 1);
});

check('a page set to None hides every part and action on it', () => {
  const p = held('administrator', { 'insurance.policies': 'none' });
  // Except Money and accruals, which anyone with another Insurance page sees (owner, Dec 10 2026).
  for (const x of PAGE_BY_KEY.get('insurance.policies')!.parts) assert.equal(p[x.key], x.withModule ? 'view' : 'none', x.key);
  // and every older key worked out from them
  assert.equal(p['insurance.notices'], 'none');
  assert.equal(p['insurance.policies.policies.total_premium'], 'view');
  // With no other page of the module, every part is None.
  const only = held('no_access', { 'insurance.policies': 'none', 'collections.cases': 'edit' });
  for (const x of PAGE_BY_KEY.get('insurance.policies')!.parts) assert.equal(only[x.key], 'none', x.key);
  assert.equal(only['insurance.policies.policies.total_premium'], 'none');
});

check('actions are off unless allowed, and need their page at the level they say', () => {
  const editor = held('no_access', { 'payroll.runs': 'edit' });
  for (const x of PAGE_BY_KEY.get('payroll.runs')!.parts.filter((y) => y.kind === 'action')) assert.equal(editor[x.key], 'none', x.key);
  assert.equal(held('no_access', { 'payroll.runs': 'view', 'payroll.post_rm': 'allow' })['payroll.post_rm'], 'none', 'posting needs Edit');
  assert.equal(held('no_access', { 'payroll.runs': 'edit', 'payroll.post_rm': 'allow' })['payroll.post_rm'], 'allow');
  assert.equal(held('no_access', { 'collections.cases': 'view', 'collections.write_rm': 'allow' })['collections.write_rm'], 'none', 'an NTQ needs Edit');
  assert.equal(held('no_access', { 'collections.cases': 'edit', 'collections.send_email': 'none' })['collections.send_email'], 'none', 'email can be turned off');
});

check('Tenant identity is off unless turned on, even on a page at Edit', () => {
  assert.equal(held('no_access', { 'collections.cases': 'edit' })['collections.cases.identity'], 'none');
  assert.equal(held('no_access', { 'collections.cases': 'edit', 'collections.cases.identity': 'edit' })['collections.cases.identity'], 'edit');
  assert.equal(held('administrator')['collections.cases.identity'], 'edit');
  assert.equal(held('collections_staff')['collections.cases.identity'], 'edit');
  assert.equal(held('read_only')['collections.cases.identity'], 'none');
});

check('Pay and rates: every pay figure and typed payroll note needs it, and it is one switch', () => {
  const PAYF = FIELDS.filter((f) => f.sensitive && f.key.startsWith('payroll.')).map((f) => f.key);
  const without = held('read_only', { [PAY]: 'none' });
  for (const k of PAYF) assert.equal(without[k], 'none', k);
  assert.equal(without['payroll.runs.pay'], 'none', 'the Pay and rates part of a run');
  assert.equal(without['payroll.runs'], 'view', 'the run itself still opens');
  const withPay = held('read_only');
  for (const k of PAYF) assert.equal(withPay[k], 'view', k);
  // Only payroll: a call transcript or a claim's adjuster doesn't need it (owner, answer 10).
  assert.equal(without['collections.cases.collections_calls.transcript'], 'view');
  assert.equal(without['insurance.claims.claims.adjuster_email'], 'view');
});

check('the property limit caps pages and parts as before, and notices stay editable for their properties', () => {
  const p = held('office_editor', {}, { limited: true });
  assert.equal(p['payroll.runs'], 'view');
  assert.equal(p['payroll.setup'], 'none');
  assert.equal(p['payroll.post_rm'], 'none');
  assert.equal(p['insurance.lists'], 'view');
  assert.equal(p['insurance.policies.notices'], 'edit');
  assert.equal(p['insurance.notices'], 'edit', 'the older key means what it meant');
  assert.equal(p['payroll.exceptions'], 'none', 'a run\'s time-card exceptions stay closed');
});

/* --------------------------------------------------------------- roles */

check('the built-in roles: No access gives nothing, Administrator everything, none sets a part above its page', () => {
  assert.deepEqual(Object.keys(role('no_access').grants), []);
  for (const v of Object.values(held('no_access'))) assert.equal(v, 'none');
  const admin = held('administrator');
  for (const k of [PAY, ...PAGES.map((p) => p.key), ...PARTS.map((x) => x.key)]) assert.ok(rank(admin[k]) === 2, k);
  for (const t of TEMPLATES) {
    const levels = Object.fromEntries([...PAGES.map((p) => [p.key, t.grants[p.key] ?? 'none']), ...Object.entries(t.grants)]);
    assert.deepEqual(t.allAccess ? [] : partsAbovePage(levels), [], t.key);
    for (const [k, v] of Object.entries(t.grants)) assert.equal(levelProblem(k, v), null, `${t.key}: ${k}`);
  }
  assert.ok(!TEMPLATES.some((t) => t.key === 'time_card_reviewer'), 'the reviewer is a switch, not a role');
});

/** The old resolver (Nov 16–24): own, all-access, grant; a field follows its area and is never above it. */
function oldLevel(k: string, t: any): string {
  const f = FIELDS.find((x) => x.key === k);
  if (f) {
    const area = oldLevel(f.area, t); const g = t.grants[k];
    return !g ? area : rank(g) <= rank(area) ? g : area;
  }
  if (t.allAccess) return ACTIONS.some((a) => a.key === k) ? 'allow' : 'edit';
  return t.grants[k] ?? 'none';
}

check('each built-in role gives what it gave before pages and parts, except the owner\'s listed changes', () => {
  /* Every difference, by role, and why it is right (docs/permissions-plan.md §5):
     - retired permissions: carrier logins (answer 5), AI settings and Properties & entities with no page;
     - the time-card reviewer is a switch now, so the role behind it (No access) gives no exceptions;
     - Tenant identity only for people who file (answer 12);
     - fields of tables whose writes always needed an action the role didn't have now read View;
     - Back-charges: Hours and time cards at Edit lets them pull Fingercheck as before; answering
       exceptions still needs the action they don't have. */
  const ALLOWED = (role: string, k: string, before: string, after: string) =>
    /^insurance\.(credentials|see_credentials)/.test(k) || /^admin\.(ai|properties)/.test(k)
    || (role === 'time_card_reviewer' && (k.startsWith('payroll.exceptions') || k === 'payroll.answer_exceptions'))
    || (k === 'collections.cases.data.tenant_ssn_dob' && after === 'none')
    || (before === 'edit' && after === 'view' && /\.(renewal_settings|payroll_ctsavings_roster|payroll_ctsavings_matches|payroll_employee_settings|payroll_settings|payroll_options)\./.test(k))
    || (role === 'back_charges' && k.startsWith('payroll.exceptions') && before === 'view' && after === 'edit')
    || (role === 'back_charges' && before === 'edit' && after === 'view' && k.startsWith('payroll.tubs'))
    || (role === 'back_charges' && before === 'edit' && after === 'none' && /^payroll\.runs\.(payroll_run_inputs|payroll_run_adjustments|payroll_ctsavings_uploads)\./.test(k))
    // The change log's payroll rows are the Change log page's now; Back-charges never opened that page (it needed Policies).
    || (role === 'back_charges' && after === 'none' && k.startsWith('payroll.runs.change_log.'))
    // An Office editor keeps Start a test case (owner, Nov 18): Collections setup at Edit, its other sections at View.
    || (role === 'office_editor' && k === 'collections.settings' && before === 'view' && after === 'edit');
  const keys = [...AREAS, ...FIELDS, ...ACTIONS].map((x) => x.key);
  const bad: string[] = [];
  for (const o of BEFORE) {
    const now = held(o.key === 'time_card_reviewer' ? 'no_access' : o.key);
    for (const k of keys) {
      const a = oldLevel(k, o), b = now[k] ?? 'none';
      if (a !== b && !ALLOWED(o.key, k, a, b)) bad.push(`${o.key} ${k} ${a}→${b}`);
    }
  }
  assert.deepEqual(bad.slice(0, 20), []);
});

check('nobody on a built-in role loses an action they had (owner, answer 1)', () => {
  for (const o of BEFORE) {
    if (o.key === 'time_card_reviewer') continue;   // the switch now: tested below
    const now = held(o.key);
    for (const a of ACTIONS) {
      if (/see_credentials/.test(a.key)) continue;
      if (oldLevel(a.key, o) === 'allow') assert.equal(now[a.key], 'allow', `${o.key}: ${a.key}`);
    }
  }
});

check('an Office editor keeps Start a test case: Collections setup at Edit, Testing at Edit, every other section View', () => {
  const p = held('office_editor');
  assert.equal(p['collections.settings'], 'edit');
  assert.equal(p['collections.settings.testing'], 'edit');
  for (const k of ['timeline', 'people', 'letters', 'payments', 'automation']) assert.equal(p[`collections.settings.${k}`], 'view', k);
  assert.equal(p['collections.setup_test_case'], 'allow');
  assert.equal(p['collections.setup_test_email'], 'allow');
  // Testing writes nothing of the settings row: the row's writers are its five real sections (rule in the database too).
  const sections = fs.readFileSync('lib/collections-settings-sections.ts', 'utf8');
  assert.doesNotMatch(sections, /'collections\.settings\.testing':/);
  const policies = fs.readFileSync('lib/permissions/pages.ts', 'utf8');
  assert.match(policies, /x\.key !== 'collections\.settings\.testing'/);
  const sql = fs.readFileSync('scripts/sql/2026-11-25-permissions-office-editor-testing.sql', 'utf8');
  assert.match(sql, /Collections setup › Testing can still write the settings row/);
  assert.match(sql, /This would change more than the owner approved/);
  // The test tenant is saved by the server after the Testing check.
  const actions = fs.readFileSync('lib/collections-actions.ts', 'utf8');
  const fn = actions.slice(actions.indexOf('export async function setTestTenant'), actions.indexOf('export async function setTestTenant') + 1200);
  assert.match(fn, /me\(\[\['collections\.settings\.testing', 'edit'\]\]\)/);
  assert.match(fn, /supabaseAdmin\(\)/);
});

/* ----------------------------------------------------- the reviewer switch */

check('the time-card reviewer is a switch: it grants nothing on any page, and its pages never show pay', () => {
  // The switch is not in the catalog; nothing a role or setting grants turns it on.
  assert.ok(!PAGE_BY_KEY.has('time_card_reviewer') && !PART_BY_KEY.has('time_card_reviewer'));
  for (const t of TEMPLATES) assert.ok(!('time_card_reviewer' in t.grants), t.key);
  // Its pages pass on only reviewerView, whoever opens them (the office included).
  for (const f of ['app/review/[id]/page.tsx', 'app/payroll/runs/[id]/as-reviewer/page.tsx']) {
    assert.match(fs.readFileSync(f, 'utf8'), /reviewerView/, f);
  }
  const gate = fs.readFileSync('lib/access-server.ts', 'utf8');
  assert.match(gate, /isReviewer\(perms\)/);
  assert.doesNotMatch(gate.slice(gate.indexOf('export async function reviewAccess')), /sensitive\.pay|seesAllPay|PAY\b/);
});

/* ------------------------------------------------------- drafts and plans */

/** A stub client that answers the role reads draftProblem makes, from the built-in roles. */
const db = {
  from: (table: string) => {
    const rows = table === 'perm_templates' ? TEMPLATES.map((t) => ({ key: t.key, all_access: !!t.allAccess }))
      : TEMPLATES.flatMap((t) => Object.entries(t.grants).map(([perm_key, level]) => ({ template_key: t.key, perm_key, level })));
    const q: any = { _f: (r: any) => true,
      select() { return q; },
      eq(col: string, v: any) { const f = q._f; q._f = (r: any) => f(r) && r[col === 'key' ? 'key' : col] === v; return q; },
      maybeSingle() { return Promise.resolve({ data: rows.find(q._f) ?? null }); },
      then(res: any) { return Promise.resolve({ data: rows.filter(q._f) }).then(res); } };
    return q;
  },
};

checkAsync('a draft or an invitation is held to the same rules: real keys, parts within pages, no limited manager', async () => {
  const prop = '00000000-0000-4000-8000-000000000001';
  assert.equal(await draftProblem(db, 'read_only', { 'compliance.technicians': 'view', 'insurance.policies': 'none' }, []), null);
  assert.equal(await draftProblem(db, 'office_editor', {}, [{ kind: 'property', ref: prop }]), null);
  assert.match(String(await draftProblem(db, 'read_only', { 'insurance.notices': 'view' }, [])), /isn’t something you can set/);
  assert.match(String(await draftProblem(db, 'read_only', { 'payroll.runs': 'allow' }, [])), /None, View or Edit/);
  assert.match(String(await draftProblem(db, 'no_access', { 'payroll.runs': 'view', 'payroll.runs.billing': 'edit' }, [])), /can’t be more than Pay runs/);
  assert.match(String(await draftProblem(db, 'nope', {}, [])), /No such role/);
  assert.match(String(await draftProblem(db, 'administrator', {}, [{ kind: 'property', ref: prop }])), /manages permissions sees every property/);
  assert.equal(await draftProblem(db, 'administrator', { 'admin.permissions': 'none' }, [{ kind: 'rm_location', ref: '3' }]), null);
  // The invitation email's wording: someone with only the reviewer switch hears about payroll.
  assert.deepEqual(await modulesFor(db, 'no_access', {}, true), ['payroll']);
  assert.deepEqual(await modulesFor(db, 'no_access', { 'compliance.technicians': 'view' }), ['compliance']);
});

/* -------------------------------------------- the database files match the code */

check('the migrations are exactly what their generators write from lib/permissions', () => {
  const run = (script: string) => execFileSync(process.execPath, ['--import', './scripts/alias.mjs', '--experimental-strip-types',
    '--no-warnings', script], { encoding: 'utf8' });
  assert.equal(run('scripts/permissions-pages.mts').trim(), fs.readFileSync('scripts/sql/2026-11-25-permissions-pages.sql', 'utf8').trim(),
    'regenerate 2026-11-25-permissions-pages.sql (a new dated file if it is already applied)');
  assert.equal(run('scripts/permissions-pages-policies.mts').trim().replace(/payroll\.setup\.calendar'\]/g, "x']").length > 0, true);
});

check('the migrations prove the new keys and the data too, keep switched-off people\'s settings, and exempt nothing both ways (security review M1)', async () => {
  const sql = fs.readFileSync('scripts/sql/2026-11-25-permissions-pages.sql', 'utf8');
  // Switched-off people are moved and proven like everyone, then switched off again.
  assert.match(sql, /create temp table perm_was_off on commit drop as select id from public\.profiles where not active;/);
  assert.match(sql, /update public\.profiles set active = false where id in \(select id from perm_was_off\);/);
  assert.ok(sql.indexOf('update public.profiles set active = true') < sql.indexOf('create temp table perm_before'));
  // No two-way exemptions: field settings and partial pay are refused up front; the rest only go down.
  assert.doesNotMatch(sql, /and b\.key not like 'admin\.ai%' and b\.key not like 'admin\.properties%'/);
  assert.match(sql, /Settings on single fields can''t be moved to pages and parts/);
  assert.match(sql, /private\.perm_rank\(coalesce\(a\.level, 'none'\)\) < private\.perm_rank\(b\.level\)/);
  // The second proof: everyone in §5, every new key.
  const { LIVE_PEOPLE } = await import('./fixtures/live-people-nov25.mts');
  for (const p of LIVE_PEOPLE) assert.ok(sql.includes(`('${p.name.replace(/'/g, "''")}', '{`), p.name);
  assert.match(sql, /Moving to pages and parts would not give what §5 says/);
  assert.match(sql, /People on this database who aren''t in docs\/permissions-plan\.md §5/);
  // §5 in words, as the fixture works it out.
  const row = (name: string) => JSON.parse(sql.match(new RegExp(`\\('${name}', '([^']*)'`))![1]);
  assert.equal(row('Instinct')['insurance.changelog.payroll'], undefined, 'Instinct: no Payroll changes');
  assert.equal(row('Instinct')['insurance.changelog.insurance'], 'edit');
  assert.equal(row('Sofia Penhale')['compliance.technicians'], 'view');
  assert.equal(Object.keys(row('Sofia Penhale')).filter((k) => !k.startsWith('compliance.technicians')).length, 0);
  assert.equal(row('Dana Marsh')['sensitive.pay'], 'allow', 'The approver keeps Pay and rates');
  assert.equal(row('Dana Marsh')['collections.cases.identity'], undefined, 'The approver: no Tenant identity');
  assert.equal(row('Carmen Holt')['collections.cases.identity'], 'edit');
  assert.equal(row('Bella')['collections.cases'], undefined);
  // The data-level proof in the read rules, as its generator writes it.
  const reads = fs.readFileSync('scripts/sql/2026-11-25-permissions-shared-reads.sql', 'utf8');
  const { RULE2_BLOCK, RULE2_PROOF } = await import('./permissions-pages-policies.mts');
  assert.ok(reads.includes(RULE2_BLOCK), 'step 3 has the counts and rule 2 list the generator writes');
  assert.ok(reads.includes(RULE2_PROOF.trim()), 'and its proof');
  assert.ok(reads.indexOf("count_as_everyone('before')") < reads.indexOf('for r in select * from perm_rls loop'));
  assert.ok(reads.indexOf("count_as_everyone('after')") > reads.indexOf('for r in select * from perm_rls loop'));
});

check('the make-ready board is its own page, its AppWork writes its own action needing Edit, and nobody\'s access moves (PR #96)', async () => {
  const pg = PAGE_BY_KEY.get('compliance.make_ready')!;
  assert.ok(pg && pg.module === 'compliance' && pg.paths.includes('/compliance/make-ready'));
  const board = PART_BY_KEY.get('compliance.make_ready.board')!;
  for (const t of ['compliance_make_readies', 'compliance_mr_cards', 'compliance_mr_items', 'compliance_mr_crews', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_mr_state']) {
    assert.equal(TABLE_OWNER.get(t), board.key, t);
  }
  assert.equal(PART_BY_KEY.get('compliance.change_tasks')?.needs, 'edit');
  // Each built-in role holds the board as it holds Move-out inspections, and the action where that is Edit.
  for (const t of TEMPLATES) {
    if (t.allAccess) continue;
    const p = held(t.key);
    assert.equal(p['compliance.make_ready'], p['compliance.move_outs'], t.key);
    assert.equal(p['compliance.change_tasks'] === 'allow', p['compliance.move_outs'] === 'edit', t.key);
  }
  // Moving to pages and parts carries each person's own level on the board, and the database rules check the part.
  const sql = fs.readFileSync('scripts/sql/2026-11-25-permissions-pages.sql', 'utf8');
  assert.match(sql, /'compliance\.make_ready', coalesce\(o->>'compliance\.make_ready', 'none'\)/);
  assert.match(sql, /'compliance\.change_tasks', coalesce\(o->>'compliance\.change_tasks', 'none'\)/);
  const step14 = fs.readFileSync('scripts/sql/2026-11-25-permissions-make-ready.sql', 'utf8');
  assert.match(step14, /A make-ready rule still checks the page instead of its part/);
  const acts = fs.readFileSync('lib/compliance-make-ready-actions.ts', 'utf8');
  assert.match(acts, /const TASKS: Array<\[string, Need\]> = \[\['compliance\.make_ready\.board', 'edit'\], \['compliance\.change_tasks', 'allow'\]\]/);
});

check('a role made from any name gets a key the database takes (security review R6)', async () => {
  const { roleKeyOf } = await import('../lib/permissions/role-key.ts');
  for (const name of ['2nd shift', 'A', '', '   ', 'Office editor', 'Ünïcode crew', '9', '__x__', 'x'.repeat(80)]) {
    assert.match(roleKeyOf(name), /^[a-z][a-z0-9_]{1,40}$/, JSON.stringify(name));
  }
  assert.equal(roleKeyOf('Office editor'), 'office_editor');
});

check('each settings section is enforced in the database with the same columns the screens use (security review M2)', async () => {
  const { SETTING_SECTIONS } = await import('../lib/collections-settings-sections.ts');
  const { COMPLIANCE_SECTIONS } = await import('../lib/compliance-settings-sections.ts');
  // The newest migration that defines the guard is the one in force (email_cc joined People on 2027-01-01's).
  const guardFile = fs.readdirSync('scripts/sql').filter((f) => /^\d{4}-\d{2}-\d{2}-/.test(f)).sort()
    .filter((f) => fs.readFileSync(`scripts/sql/${f}`, 'utf8').includes('function private.guard_settings_sections()')).pop()!;
  const sql = fs.readFileSync(`scripts/sql/${guardFile}`, 'utf8');
  const inDb: Record<string, string[]> = {};
  for (const m of sql.matchAll(/\('(?:collections|compliance)_settings', '([a-z_.]+)', '[^']+', array\[([^\]]*)\]\)/g)) {
    inDb[m[1]] = [...m[2].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
  }
  for (const [part, cols] of Object.entries({ ...SETTING_SECTIONS, ...COMPLIANCE_SECTIONS })) {
    assert.deepEqual(inDb[part], [...cols], part);
  }
  assert.equal(Object.keys(inDb).length, Object.keys(SETTING_SECTIONS).length + Object.keys(COMPLIANCE_SECTIONS).length);
  const save = fs.readFileSync('lib/compliance-actions.ts', 'utf8');
  for (const cols of Object.values(COMPLIANCE_SECTIONS)) for (const c of cols) assert.match(save, new RegExp(`\\b${c}\\b`), c);
});

check('every write needs Edit on the part that owns the table, and check-security rule 11 catches one that doesn\'t (security review C1)', () => {
  const run = (script: string) => execFileSync(process.execPath, ['--import', './scripts/alias.mjs', '--experimental-strip-types',
    '--no-warnings', script], { encoding: 'utf8' });
  assert.equal(run('scripts/permissions-owner-writes.mts').trim(),
    fs.readFileSync('scripts/sql/2026-11-25-permissions-owner-writes.sql', 'utf8').trim(),
    'regenerate 2026-11-25-permissions-owner-writes.sql (a new dated file if it is already applied)');
  const sql = fs.readFileSync('scripts/sql/2026-11-25-permissions-owner-writes.sql', 'utf8');
  // The payroll settings: Edit on Payroll setup › Emails, never "true".
  assert.match(sql, /\('payroll_settings', 'private\.can\(''payroll\.setup\.emails'', ''edit''\)'\)/);
  // The exact rule the review found (as Postgres prints it back), matched by rule 11 and by the rewrite.
  const c1 = "(( SELECT (private.can_any(ARRAY['payroll.runs.hours'::text, 'payroll.setup.emails'::text], 'view'::text) OR private.sees_module('payroll'::text)) AS can) AND true)";
  const check = fs.readFileSync('scripts/sql/check-security.sql', 'utf8');
  const rule11 = check.match(/-- 11\.[\s\S]*?~ '(.*?)';/)![1].replace(/''/g, "'").replace(/\\\\/g, '\\');
  assert.ok(new RegExp(rule11).test(c1), 'rule 11 flags the C1 rule');
  assert.ok(!new RegExp(rule11).test("( SELECT private.can('payroll.setup.emails'::text, 'edit'::text) AS can)"), 'and not an Edit rule');
  const piece = sql.match(/read_piece constant text := '([\s\S]*?)';\n/)![1]
    .replace(/'\s*\|\|\s*'/g, '').replace(/''/g, "'");
  // Postgres reads [^]] as "anything but ]"; JavaScript needs [^\]].
  const fixed = c1.replace(new RegExp(piece.replace(/\[\^\]\]/g, '[^\\]]'), 'g'), "( SELECT private.can('payroll.setup.emails', 'edit') AS can)");
  assert.equal(fixed, "(( SELECT private.can('payroll.setup.emails', 'edit') AS can) AND true)");
  // Every migration refuses to run out of order.
  for (const f of fs.readdirSync('scripts/sql').filter((x) => /^2026-11-25-permissions-/.test(x))) {
    const body = fs.readFileSync(`scripts/sql/${f}`, 'utf8');
    assert.match(body, /private\.perm_migrations/, `${f} checks the step before it`);
  }
});

check('moving people over proves nobody changes but as the owner approved, and refuses otherwise', () => {
  const sql = fs.readFileSync('scripts/sql/2026-11-25-permissions-pages.sql', 'utf8');
  assert.match(sql, /create temp table perm_before/);
  assert.match(sql, /raise exception 'Moving to pages and parts would change access: %'/);
  assert.match(sql, /update public\.profiles set time_card_reviewer = true, perm_template = 'no_access' where perm_template = 'time_card_reviewer'/);
  assert.match(sql, /private\.guard_reviewer_switch/);
  const roles = fs.readFileSync('scripts/sql/2026-11-25-permissions-no-roles.sql', 'utf8');
  assert.match(roles, /Still reading the old role/);
  assert.match(roles, /drop trigger if exists profiles_protect_admin/);
});

check('check-security rule 7 names the reviewer switch too', () => {
  const sql = fs.readFileSync('scripts/sql/check-security.sql', 'utf8');
  assert.match(sql, /time_card_reviewer/);
});

check('one list of jobs: the screen names every job the action accepts, and no other', () => {
  assert.deepEqual([...JOB_KEYS], ['exception_reviewer', 'run_preparer', 'approver', 'overseer', 'inventory_lead', 'move_out_report', 'unreturned_callers']);
  for (const k of JOB_KEYS) assert.ok(JOB_LABEL[k], `${k} has a label`);
  assert.equal(JOBS.length, JOB_KEYS.length);
  const actions = fs.readFileSync('lib/permission-actions.ts', 'utf8');
  assert.doesNotMatch(actions, /\['exception_reviewer'/);
  assert.match(actions, /from '@\/lib\/permissions\/jobs'/);
});

check('the old role and module switch decide nothing in the app', () => {
  for (const f of ['middleware.ts', 'app/layout.tsx', 'lib/access-server.ts', 'components/Shell.tsx', 'components/Rail.tsx',
    'lib/collections-run.ts', 'lib/actions.ts', 'app/payroll/setup/employees/page.tsx']) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /module_access|\.role\s*===\s*'reviewer'|eq\('role', 'admin'\)|ROLE_TO_TEMPLATE|roleFor\(/, f);
  }
});

/* ------------------------------------------ the change log, in Administration (owner, Nov 26 2026) */

check('the change log is an Administration page with a part per section; the old keys are worked out from the new ones', () => {
  const pg = PAGE_BY_KEY.get('admin.changelog')!;
  assert.equal(pg.module, 'admin');
  assert.deepEqual(pg.paths, ['/changelog']);
  assert.deepEqual(pg.parts.map((x) => x.key), ['admin.changelog.insurance', 'admin.changelog.payroll', 'admin.changelog.collections',
    'admin.changelog.compliance', 'admin.changelog.leasing', 'admin.changelog.inventory', 'admin.changelog.admin']);
  assert.ok(!PAGE_BY_KEY.has('insurance.changelog'), 'no Insurance change log page any more');
  for (const [old, now] of Object.entries({ 'insurance.changelog': 'admin.changelog', 'insurance.changelog.insurance': 'admin.changelog.insurance',
    'insurance.changelog.payroll': 'admin.changelog.payroll' })) {
    assert.equal(LEGACY_BY_KEY.get(old)?.source, now, old);
    assert.equal(LEGACY_BY_KEY.get(old)?.kind, 'area', `${old} is an area, so it counts as nobody's Insurance page`);
  }
  // A role or person who had it keeps it at the same level, on the new key.
  const r = resolveAll({ all_access: false }, new Map([['admin.changelog', 'view'], ['admin.changelog.payroll', 'none']]), new Map());
  assert.deepEqual([r['insurance.changelog'].level, r['insurance.changelog.insurance'].level, r['insurance.changelog.payroll'].level], ['view', 'view', 'none']);
  // The built-in roles that had it in Insurance have it here, at the same level.
  const t = (k: string) => TEMPLATES.find((x) => x.key === k)!.grants;
  assert.equal(t('office_editor')['admin.changelog'], 'edit');
  assert.equal(t('read_only')['admin.changelog'], 'view');
  assert.deepEqual([t('insurance_data_entry')['admin.changelog'], t('insurance_data_entry')['admin.changelog.payroll']], ['view', 'none']);
  for (const tp of TEMPLATES) assert.ok(!Object.keys(tp.grants).some((k) => k.startsWith('insurance.changelog')), tp.key);
});

checkAsync('a change\'s section is the module of the part that owns its table, in the app and in the database', async () => {
  const { changeLogSection, changeLogSectionSql, CHANGE_SECTIONS, ADMIN_LOG_TABLES, PROPERTY_LOG_TABLES } = await import('../lib/change-log.ts');
  for (const [t, owner] of TABLE_OWNER) {
    // The property foundation and Administration's own tables are Administration's whoever edits them.
    if ([...ADMIN_LOG_TABLES, ...PROPERTY_LOG_TABLES].includes(t)) { assert.equal(changeLogSection(t), 'admin', t); continue; }
    assert.equal(changeLogSection(t), PART_BY_KEY.get(owner)!.module, t);
  }
  // By owner, never by name (Dec 15 2026): tub and paint pay are Payroll's, the property list Administration's.
  assert.equal(changeLogSection('appwork_tub_jobs'), 'payroll');
  assert.equal(changeLogSection('appwork_paint_jobs'), 'payroll');
  for (const t of ['properties', 'rm_properties', 'buildings', 'property_groups', 'property_group_members']) assert.equal(changeLogSection(t), 'admin', t);
  // A table no part owns: by prefix, else Insurance (the retired carrier logins).
  assert.equal(changeLogSection('portal_credentials'), 'insurance');
  assert.equal(changeLogSection('payroll_something_new'), 'payroll');
  assert.equal(changeLogSection('perm_catalog'), 'admin');
  assert.deepEqual(CHANGE_SECTIONS.map((x) => x.part), PAGE_BY_KEY.get('admin.changelog')!.parts.map((x) => x.key));
  // The newest migration that defines the database's function holds exactly the generated one, so a table
  // given to another part moves section in both places at once (a new migration carries the new list).
  const file = fs.readdirSync('scripts/sql').filter((f) => /^\d{4}-\d\d-\d\d-.*\.sql$/.test(f)).sort()
    .filter((f) => fs.readFileSync(`scripts/sql/${f}`, 'utf8').includes('create or replace function private.change_log_section')).pop()!;
  const sql = fs.readFileSync(`scripts/sql/${file}`, 'utf8');
  assert.ok(sql.includes(changeLogSectionSql()), `${file} must hold changeLogSectionSql() word for word (lib/change-log.ts); write a new migration with it`);
});

check('the change log move renames an open invitation\'s plan with its guard set aside for that statement only, keeping who planned it', () => {
  const sql = fs.readFileSync('scripts/sql/2026-11-26-change-log-administration.sql', 'utf8');
  const off = sql.indexOf('alter table public.signup_invites disable trigger signup_invites_guard_access;');
  const on = sql.indexOf('alter table public.signup_invites enable trigger signup_invites_guard_access;');
  const upd = sql.indexOf('update public.signup_invites i', off);
  assert.ok(off > 0 && off < upd && upd < on, 'disable, the one update, enable');
  assert.equal(sql.slice(off, on).match(/;\s*\n/g)!.length, 2, 'nothing else runs while the guard is off');
  assert.match(sql, /i\.access_set_by is distinct from b\.access_set_by or i\.access_set_at is distinct from b\.access_set_at/);
  assert.match(sql, /tgname = 'signup_invites_guard_access' and tgenabled = 'D'/);
  // The test project's test runs the migration's own block, word for word.
  const test = fs.readFileSync('scripts/sql/test-change-log-invite-move.sql', 'utf8');
  const start = '-- >>> the migration\'s block\n';
  const block = test.slice(test.indexOf(start) + start.length, test.indexOf('\n-- <<< the migration\'s block'));
  assert.ok(block.length > 200 && sql.includes(block), 'the test runs the migration\'s block');
});

check('the change log keeps its rows a number of months set in one place, and the nightly job deletes only what is older', () => {
  const sql = fs.readFileSync('scripts/sql/2026-11-26-change-log-retention.sql', 'utf8');
  assert.match(sql, /function public\.change_log_kept_months\(\) returns int\s+language sql immutable set search_path = public as \$\$ select 12 \$\$/);
  assert.match(sql, /cutoff timestamptz := now\(\) - make_interval\(months => public\.change_log_kept_months\(\)\)/);
  assert.match(sql, /revoke all on function private\.prune_logs\(\) from public, anon, authenticated, service_role/);
  assert.match(sql, /cron\.schedule\('prune-logs', '20 7 \* \* \*', 'select private\.prune_logs\(\)'\)/);
  // Not the Fingercheck pulls: they are each run's record.
  assert.doesNotMatch(sql, /delete from public\.payroll_fc_snapshots/);
  const page = fs.readFileSync('app/changelog/page.tsx', 'utf8');
  assert.match(page, /sb\.rpc\('change_log_kept_months'\)/);
  assert.doesNotMatch(page, /never deleted|Nobody can edit or delete these rows\./);
});

check('Money and accruals: anyone with an Insurance page sees it, whatever its setting; Edit still follows the rules (owner, Dec 10 2026)', () => {
  const lv = (grants: Record<string, string>, own: Record<string, string> = {}, opts: { active?: boolean; limited?: boolean } = {}) =>
    resolveAll({ all_access: false }, new Map(Object.entries(grants)), new Map(Object.entries(own).map(([k, v]) => [k, { level: v }])), opts);
  assert.equal(PART_BY_KEY.get('insurance.policies.money')?.withModule, true);
  // Only Renewals: Money follows the module, not the Policies page.
  const ren = lv({ 'insurance.renewals': 'view' });
  assert.deepEqual([ren['insurance.policies.money'].level, ren['insurance.policies.money'].from], ['view', 'module']);
  assert.equal(ren['insurance.policies'].level, 'none', 'the Policies page itself stays None');
  // Set to None on its own, or by the role: still View; set to Edit with Policies at Edit: Edit.
  assert.equal(lv({ 'insurance.policies': 'edit' }, { 'insurance.policies.money': 'none' })['insurance.policies.money'].level, 'view');
  assert.equal(lv({ 'insurance.policies': 'edit', 'insurance.policies.money': 'none' })['insurance.policies.money'].level, 'view');
  assert.equal(lv({ 'insurance.policies': 'edit' })['insurance.policies.money'].level, 'edit');
  // Never Edit through the rule: Renewals at Edit gives View.
  assert.equal(lv({ 'insurance.renewals': 'edit' })['insurance.policies.money'].level, 'view');
  // No Insurance page, or switched off: None.
  assert.equal(lv({ 'collections.cases': 'edit' })['insurance.policies.money'].level, 'none');
  assert.equal(lv({ 'insurance.renewals': 'view' }, {}, { active: false })['insurance.policies.money'].level, 'none');
  // The older keys worked out from it follow it.
  assert.equal(ren['insurance.policies.policies.total_premium']?.level ?? 'view', 'view');
  // A claim's Amounts too (owner, Dec 10 2026); its Adjuster contact stays its own part.
  assert.equal(ren['insurance.claims.amounts'].level, 'view');
  assert.equal(lv({ 'insurance.claims': 'edit' }, { 'insurance.claims.amounts': 'none' })['insurance.claims.amounts'].level, 'view');
  assert.equal(lv({ 'insurance.claims': 'edit' }, { 'insurance.claims.adjuster': 'none' })['insurance.claims.adjuster'].level, 'none');
  assert.equal(lv({ 'collections.cases': 'edit' })['insurance.claims.amounts'].level, 'none');
  // No other part is seen with its module.
  assert.deepEqual(PARTS.filter((x) => x.withModule).map((x) => x.key).sort(), ['insurance.claims.amounts', 'insurance.policies.money']);
  // The database holds the same rule, in both places it works out a level.
  const sql = fs.readFileSync('scripts/sql/2027-01-14-insurance-money-with-insurance.sql', 'utf8');
  assert.match(sql, /set with_module = true\s+where key in \('insurance\.policies\.money', 'insurance\.claims\.amounts'\)/);
  assert.match(sql, /ptl\.with_module and private\.perm_rank\(ptl\.lvl0\) < 1\s+and ptl\.module in \(select module from seen_modules\) then 'view'/);
  assert.match(sql, /if c\.with_module and private\.perm_rank\(lvl\) < 1/);
});

await Promise.all(pending);
if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
