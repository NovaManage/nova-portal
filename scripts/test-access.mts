/**
 * Which pages and modules a person can open, from their permissions (lib/access.ts): the
 * standard templates, worked out the same way the database does, must land each person
 * where they did under the old roles — above all, the time-card reviewer stays on /review
 * and never opens a page that shows pay.
 *
 * Run with: npm run test:access
 */
import assert from 'node:assert/strict';
import { PAGES, PARTS } from '../lib/permissions/pages.ts';
import { TEMPLATES } from '../lib/permissions/templates.ts';
import { resolveAll } from '../lib/permissions/resolve.ts';
import { readFileSync } from 'node:fs';
import { MODULE_PAGES, brokerOnly, reviewsAsOffice, landingFor, moduleLanding, moduleOpen, openModules, pageNeeds, pageOpen, readsPayPeriods, reviewerOnly, tabModules } from '../lib/access.ts';
import { NAV } from '../lib/modules.ts';
import { PAYROLL_SENSITIVE, seesAllPay } from '../lib/permissions/redact.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/**
 * Everything a person on this role holds, key → level, as my_permissions() returns it: every page,
 * part, action, Pay and rates and older key, worked out as the database does (resolveAll), plus the
 * time-card reviewer switch. 'time_card_reviewer' is No access with the switch on (owner, Nov 2026).
 */
const perms = (tplKey: string, own: Record<string, string> = {}, opts: { reviewer?: boolean; limited?: boolean } = {}) => {
  const reviewer = opts.reviewer ?? tplKey === 'time_card_reviewer';
  const t = TEMPLATES.find((x) => x.key === (tplKey === 'time_card_reviewer' ? 'no_access' : tplKey))!;
  const mine = new Map(Object.entries(own).map(([k, v]) => [k, { level: v }]));
  const all = resolveAll({ all_access: Boolean(t.allAccess) }, new Map(Object.entries(t.grants)), mine, { limited: opts.limited });
  const out: Record<string, string> = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.level]));
  out.time_card_reviewer = reviewer ? 'allow' : 'none';
  out.property_limited = opts.limited ? 'allow' : 'none';
  return out;
};
const none = () => perms('no_access');

check('the time-card reviewer is held to /review', () => {
  const p = perms('time_card_reviewer');
  assert.equal(reviewerOnly(p), true);
  assert.equal(landingFor(p), '/review');
  assert.equal(pageOpen(p, '/review'), true);
  assert.equal(pageOpen(p, '/review/abc'), true);
});

check('an outside broker has Units for brokers alone: no Home, no other page (owner, Dec 30 2026)', () => {
  // The Outside broker role (a database template): View on Units for brokers and nothing else.
  const broker = { 'leasing.brokers': 'view', 'leasing.brokers.units': 'view' };
  const p = perms('no_access', broker);
  assert.equal(brokerOnly(p), true);
  assert.equal(pageOpen(p, '/leasing/brokers'), true);
  for (const path of ['/leasing', '/leasing/units', '/leasing/leads', '/leasing/setup', '/payroll', '/compliance/make-ready']) assert.equal(pageOpen(p, path), false, path);
  assert.equal(brokerOnly(perms('administrator')), false, 'Nova’s own people are not brokers');
  assert.equal(brokerOnly(none()), false, 'no page at all is not a broker');
  // A broker given one more page is no longer held to their units.
  assert.equal(brokerOnly(perms('no_access', { ...broker, 'leasing.units': 'view' })), false);
});

check('the reviewer opens no page that shows pay', () => {
  const p = perms('time_card_reviewer');
  for (const path of ['/payroll', '/payroll/runs', '/payroll/runs/x', '/payroll/runs/x/exceptions',
    '/payroll/runs/x/tubs', '/payroll/insights', '/payroll/setup', '/payroll/setup/employees']) {
    assert.equal(pageOpen(p, path), false, path);
  }
});

check('an administrator opens everything and is no reviewer', () => {
  const p = perms('administrator');
  assert.equal(reviewerOnly(p), false);
  for (const path of ['/', '/policies', '/payroll', '/payroll/runs/x/as-reviewer', '/collections/setup', '/compliance', '/users', '/users/permissions']) {
    assert.equal(pageOpen(p, path), true, path);
  }
  assert.deepEqual(openModules(p).sort(), ['collections', 'compliance', 'insurance', 'inventory', 'leasing', 'payroll']);
});

check('an office editor does not open People', () => {
  const p = perms('office_editor');
  assert.equal(pageOpen(p, '/users'), false);
  assert.equal(pageOpen(p, '/payroll/people'), false);
  assert.equal(pageOpen(p, '/policies'), true);
});

check('a module switched off for someone does not open', () => {
  const off = Object.fromEntries(PAGES.filter((pg) => pg.module === 'payroll').map((pg) => [pg.key, 'none']));
  const p = perms('office_editor', off);
  assert.equal(moduleOpen(p, 'payroll'), false);
  assert.equal(pageOpen(p, '/payroll/runs'), false);
  assert.equal(moduleOpen(p, 'insurance'), true);
});

check('collections staff land in Collections, not Insurance', () => {
  const p = perms('collections_staff');
  assert.equal(pageOpen(p, '/'), false);
  assert.equal(landingFor(p), '/collections');
  assert.equal(pageOpen(p, '/collections/setup'), true);
  assert.equal(pageOpen(p, '/collections/payments'), true);
});

check('insurance data entry opens Overview and Policies, and no Payroll', () => {
  const p = perms('insurance_data_entry');
  assert.equal(pageOpen(p, '/'), true);
  assert.equal(pageOpen(p, '/policies/x'), true);
  assert.equal(moduleOpen(p, 'payroll'), false);
});

check('someone with more than one module lands on Home; Home is open to them', () => {
  const p = perms('administrator');
  assert.ok(openModules(p).length > 1);
  assert.equal(landingFor(p), '/home');
  assert.equal(pageOpen(p, '/home'), true);
});

check('someone switched off (everything None) lands on their account, never in a loop', () => {
  const p = none();
  assert.equal(reviewerOnly(p), false);
  assert.equal(landingFor(p), '/account');
  assert.equal(pageOpen(p, '/account'), true);
});

check('the most specific page rule wins', () => {
  assert.deepEqual(pageNeeds('/payroll/runs/123/tubs'), ['payroll.runs.tubs']);
  assert.deepEqual(pageNeeds('/payroll/runs/123/paint'), ['payroll.runs.tubs']);
  assert.deepEqual(pageNeeds('/payroll/runs/123/exceptions'), ['payroll.runs.hours']);
  assert.deepEqual(pageNeeds('/payroll/setup/employees'), ['payroll.people']);
  assert.deepEqual(pageNeeds('/users/roles'), ['admin.permissions']);
  assert.deepEqual(pageNeeds('/review/x'), ['reviewer']);
  assert.deepEqual(pageNeeds('/payroll/setup/codes'), ['payroll.setup']);
  assert.deepEqual(pageNeeds('/users/permissions'), ['admin.permissions']);
  assert.equal(pageNeeds('/account'), null);
  assert.equal(pageNeeds('/approve/tok'), null);
});

check('every key the page rules name is in the catalog', () => {
  const known = new Set([...PAGES.map((p) => p.key), ...PARTS.map((x) => x.key), 'reviewer']);
  for (const path of ['/', '/analytics', '/history', '/changelog', '/policies', '/renewals', '/claims', '/recs', '/manage',
    '/payroll', '/payroll/runs', '/payroll/insights', '/payroll/people', '/payroll/setup', '/review',
    '/collections/cases', '/collections/review', '/collections/payments', '/collections/performance', '/collections/setup',
    '/compliance/move-outs', '/compliance/technicians', '/compliance/setup', '/users']) {
    for (const need of pageNeeds(path) ?? []) {
      if (need.startsWith('module:')) continue;
      // `any:a|b` opens with either key (Payroll setup: Setup or Employees); each must be real.
      for (const k of need.startsWith('any:') ? need.slice(4).split('|') : [need]) assert.ok(known.has(k), `${path}: ${k}`);
    }
    // Pages open from pages and parts only, never an older (derived) key (owner, Nov 2026).
  }
});

check('a limited person opens only the pages that show their part, never the rest of Payroll', () => {
  // The office editor's levels after the database's cap for someone limited (private.capped).
  const raw = perms('office_editor');
  const capped = perms('office_editor', {}, { limited: true });
  for (const path of ['/payroll', '/payroll/runs', '/payroll/runs/r1', '/policies', '/policies/p1', '/renewals', '/', '/analytics', '/history',
    '/collections/performance']) {
    if (pageOpen(raw, path)) assert.equal(pageOpen(capped, path), true, `${path} opens to their part`);
  }
  for (const path of ['/payroll/setup', '/payroll/insights', '/payroll/runs/r1/tubs', '/payroll/runs/r1/exceptions', '/compliance/technicians', '/review']) {
    assert.equal(pageOpen(capped, path), false, `${path} stays closed`);
  }
  assert.equal(reviewerOnly(capped), false);
  // Nothing they can change in an area shown as their part.
  for (const k of ['payroll.runs', 'insurance.policies', 'insurance.renewals', 'insurance.overview', 'collections.performance']) {
    assert.notEqual(capped[k], 'edit', k);
  }
  // No action on those pages: posting, emailing brokers, sharing… all refused for their part.
  for (const a of PARTS.filter((x) => x.kind === 'action' && ['payroll.runs', 'insurance.policies', 'insurance.renewals', 'collections.performance'].includes(x.page))) {
    assert.equal(capped[a.key], 'none', a.key);
  }
});

/* The viewer on the test project: Read-only with Pay and rates not allowed. */
const viewer = () => perms('read_only', { 'sensitive.pay': 'none' });

check('a viewer opens the Payroll pages, reads the pay period dates, and still sees no pay', () => {
  const p = viewer();
  for (const path of ['/payroll', '/payroll/insights', '/payroll/runs', '/payroll/runs/r1', '/payroll/runs/r1/tubs']) {
    assert.equal(pageOpen(p, path), true, path);
  }
  assert.equal(readsPayPeriods(p), true, 'the dates are readable to them (2026-11-22)');
  assert.equal(seesAllPay(p), false, 'so the period notes and the pay snapshots are not');
  for (const k of PAYROLL_SENSITIVE) assert.equal(p[k], 'none', k);
});

check('the time-card reviewer reads no pay period, and nobody opens a Payroll page without the dates', () => {
  assert.equal(readsPayPeriods(perms('time_card_reviewer')), false);
  for (const t of TEMPLATES) {
    const p = perms(t.key);
    for (const path of ['/payroll', '/payroll/insights', '/payroll/runs', '/payroll/runs/r1', '/payroll/runs/r1/tubs', '/payroll/setup']) {
      if (pageOpen(p, path)) assert.equal(readsPayPeriods(p), true, `${t.key} opens ${path}`);
    }
  }
  // Someone given only Time-card exceptions in the office reads them through the server, like the reviewer.
  const onlyExceptions = { ...none(), 'payroll.exceptions': 'view' };
  assert.equal(readsPayPeriods(onlyExceptions), false);
});

check('someone with one area lands on that area, signing in and from the module\'s tab', () => {
  const report: string[] = [];
  for (const pg of PAGES) {
    const p = perms('no_access', { [pg.key]: 'view' });
    const root = MODULE_PAGES[pg.module]?.[0];
    for (const to of [landingFor(p), landingFor(p, root)]) {
      const needs = pageNeeds(to) ?? [];
      // Lands on a page that needs this very page (not an overview of others it can't see).
      const named = needs.flatMap((n) => (n.startsWith('any:') ? n.slice(4).split('|') : [n]));
      if (!named.includes(pg.key)) report.push(`${pg.key} → ${to} (${needs.join(', ') || 'no rule'})`);
    }
  }
  assert.deepEqual(report, []);
});

check('Payroll setup is one page: Setup or Employees opens it, and neither alone opens the other’s old address', () => {
  const setupOnly = perms('no_access', { 'payroll.setup': 'view' });
  const peopleOnly = perms('no_access', { 'payroll.people': 'view' });
  assert.equal(pageOpen(setupOnly, '/payroll/setup'), true);
  assert.equal(pageOpen(peopleOnly, '/payroll/setup'), true);
  assert.equal(pageOpen(perms('no_access', { 'payroll.runs': 'view' }), '/payroll/setup'), false);
  assert.equal(pageOpen(peopleOnly, '/payroll/setup/codes'), false);
  assert.equal(pageOpen(setupOnly, '/payroll/setup/employees'), false);
});

check('Technicians only: Compliance opens on Technicians, never on an empty Today', () => {
  const p = { ...none(), 'compliance.technicians': 'view' };
  assert.equal(pageOpen(p, '/compliance'), false);
  assert.equal(pageOpen(p, '/compliance/technicians'), true);
  assert.equal(moduleLanding(p, 'compliance'), '/compliance/technicians');
  assert.equal(landingFor(p), '/compliance/technicians');
  assert.equal(landingFor(p, '/compliance'), '/compliance/technicians');
  assert.equal(landingFor(p, '/compliance/move-outs'), '/compliance/technicians');
  // Compliance today and Move-out inspections are separate pages now (owner, Nov 2026): each lands on its own.
  const m = { ...none(), 'compliance.move_outs': 'view' };
  assert.equal(moduleLanding(m, 'compliance'), '/compliance/move-outs');
  assert.equal(moduleLanding({ ...none(), 'compliance.today': 'view' }, 'compliance'), '/compliance');
  assert.equal(pageOpen(m, '/compliance/technicians'), false);
  assert.deepEqual(pageNeeds('/compliance/move-outs'), ['compliance.move_outs']);
});

check('each module\'s overview needs what it shows; the rest of the module still opens on its own area', () => {
  // Each overview is a page of its own now (owner, Nov 2026).
  assert.deepEqual(pageNeeds('/insurance'), ['insurance.overview']);
  assert.deepEqual(pageNeeds('/collections'), ['collections.today']);
  assert.deepEqual(pageNeeds('/collections/performance'), ['collections.performance']);
  assert.deepEqual(pageNeeds('/compliance'), ['compliance.today']);
  assert.deepEqual(pageNeeds('/payroll'), ['payroll.overview']);
  // Performance only: Collections opens on Performance; a case link sends them there too.
  const perf = { ...none(), 'collections.performance': 'view' };
  assert.equal(landingFor(perf, '/collections'), '/collections/performance');
  assert.equal(landingFor(perf, '/collections/cases/abc'), '/collections/performance');
  // Someone with two modules who opens a page they can't lands in that module when they can see some of it.
  const two = { ...none(), 'compliance.technicians': 'view', 'insurance.claims': 'view' };
  assert.equal(landingFor(two), '/home');
  assert.equal(landingFor(two, '/compliance'), '/compliance/technicians');
  assert.equal(landingFor(two, '/insurance'), '/claims');
  assert.equal(landingFor(two, '/payroll'), '/home');
});

{
  const { readFileSync } = await import('node:fs');
  check('a page declares its main action, and the menu offers only a create, never guessed from the page\'s links (SH-09)', () => {
    assert.ok(/<div className="n-head-actions" data-main-action="">/.test(readFileSync('components/ui/core.tsx', 'utf8')));
    const rail = readFileSync('components/Rail.tsx', 'utf8');
    assert.ok(/document\.querySelector\('main \[data-main-action\]'\)/.test(rail));
    assert.ok(!/main a\[href=/.test(rail), 'no guessing from links');
    const status = readFileSync('lib/module-status.ts', 'utf8');
    for (const m of status.matchAll(/action: (?:holds\([^)]*\)\s*\?\s*)?\{ href: [^,]+, label: '([^']+)' \}/g)) {
      assert.ok(/^\+ /.test(m[1]), `the menu's action is a create: ${m[1]}`);
    }
    assert.ok(!/label: 'Open the run'/.test(status));
  });
}


/* ------------------------------------------- the reviewer switch (owner, Nov 2026) */

const PAY_PAGES = ['/payroll', '/payroll/runs', '/payroll/runs/r1', '/payroll/insights', '/payroll/setup', '/payroll/setup/employees'];

check('reviewer only: the review and their account, nothing else, and no pay anywhere', () => {
  const p = perms('no_access', {}, { reviewer: true });
  assert.equal(reviewerOnly(p), true);
  assert.equal(landingFor(p), '/review');
  assert.equal(pageOpen(p, '/review/r1'), true);
  for (const path of PAY_PAGES) assert.equal(pageOpen(p, path), false, path);
  assert.equal(seesAllPay(p), false);
  assert.equal(readsPayPeriods(p), false, 'holds nothing on a payroll table');
});

check('reviewer plus Payroll View without pay: opens Payroll as anyone does, and sees no pay anywhere', () => {
  const p = perms('no_access', Object.fromEntries([...PAGES.filter((pg) => pg.module === 'payroll').map((pg) => [pg.key, 'view']),
    ['sensitive.pay', 'none']]), { reviewer: true });
  assert.equal(reviewerOnly(p), false, 'not held to /review');
  for (const path of [...PAY_PAGES, '/review/r1']) assert.equal(pageOpen(p, path), true, path);
  assert.equal(seesAllPay(p), false);
  for (const k of PAYROLL_SENSITIVE) assert.equal(p[k], 'none', k);
  assert.equal(p['payroll.runs.pay'], 'none');
});

check('reviewer plus full Payroll with pay: pay on the Payroll pages; the review pages still show only reviewerView', () => {
  const p = perms('administrator', {}, { reviewer: true });
  assert.equal(seesAllPay(p), true);
  for (const path of [...PAY_PAGES, '/review/r1']) assert.equal(pageOpen(p, path), true, path);
  // Her review pages pass on reviewerView whatever she holds (scripts/test-redact checks reviewerView has no amount).
  const review = readFileSync('app/review/[id]/page.tsx', 'utf8');
  assert.match(review, /reviewerView/);
  assert.doesNotMatch(review, /stripExceptions\(|redactFull|seesAllPay/);
});

check('turning the reviewer switch off leaves everything else exactly as it was', () => {
  for (const role of ['no_access', 'read_only', 'office_editor', 'back_charges']) {
    const on = perms(role, { 'compliance.technicians': 'view' }, { reviewer: true });
    const off = perms(role, { 'compliance.technicians': 'view' }, { reviewer: false });
    const differs = Object.keys(on).filter((k) => on[k] !== off[k]);
    assert.deepEqual(differs, ['time_card_reviewer'], role);
    for (const path of ['/compliance/technicians', '/payroll', '/policies', '/collections']) {
      assert.equal(pageOpen(on, path), pageOpen(off, path), `${role} ${path}`);
    }
    assert.equal(pageOpen(off, '/review/r1'), pageOpen(off, '/review/r1') && reviewsAsOffice(off), `${role}: the review closes unless they work it as the office`);
  }
});

check('the reviewer sees a Payroll tab that opens the review, and nothing else of Payroll (owner, Dec 16 2026)', () => {
  const p = perms('no_access', {}, { reviewer: true });
  assert.deepEqual(tabModules(p), ['payroll']);
  assert.deepEqual(openModules(p), [], 'the tab opens no Payroll page and counts no run');
  assert.equal(moduleOpen(p, 'payroll'), false);
  assert.equal(moduleLanding(p, 'payroll'), '/review', 'the tab leads to the review');
  // Her menu: the pages of Payroll she can open, and the review only for the switch.
  const menu = NAV.payroll.flatMap((g) => g.items)
    .filter((l) => (!l.reviewer || p.time_card_reviewer === 'allow') && pageOpen(p, l.href)).map((l) => l.href);
  assert.deepEqual(menu, ['/review']);
  for (const path of PAY_PAGES) assert.equal(pageOpen(p, path), false, path);
});

check('the office does not get the reviewer\'s menu entry, and a reviewer with Payroll keeps one Payroll tab', () => {
  const office = perms('administrator');
  assert.equal(pageOpen(office, '/review'), true, 'the office may still open it from a run');
  assert.ok(NAV.payroll.flatMap((g) => g.items).find((l) => l.href === '/review')?.reviewer, 'marked for the switch only');
  assert.deepEqual(tabModules(office), openModules(office));
  const both = perms('administrator', {}, { reviewer: true });
  assert.equal(tabModules(both).filter((m) => m === 'payroll').length, 1);
  const tech = perms('no_access', { 'compliance.technicians': 'view' }, { reviewer: true });
  assert.deepEqual(tabModules(tech).sort(), ['compliance', 'payroll']);
  assert.deepEqual(openModules(tech), ['compliance'], 'Home and the counts still see Compliance alone');
});

check('Sofia as moved: No access, the switch, Technicians View; Technicians opens, Payroll does not', () => {
  const p = perms('no_access', { 'compliance.technicians': 'view' }, { reviewer: true });
  assert.equal(reviewerOnly(p), false);
  assert.equal(pageOpen(p, '/compliance/technicians'), true);
  assert.equal(pageOpen(p, '/review/r1'), true);
  for (const path of PAY_PAGES) assert.equal(pageOpen(p, path), false, path);
  assert.equal(p['compliance.technicians.ranking'], 'view', 'the ranking is hers without Compliance setup');
});

check('a part set to None closes the sub-page that is all that part; the page itself still opens', () => {
  const p = perms('read_only', { 'payroll.runs.tubs': 'none', 'payroll.runs.hours': 'none', 'payroll.runs.billing': 'none' });
  assert.equal(pageOpen(p, '/payroll/runs/r1'), true);
  for (const path of ['/payroll/runs/r1/tubs', '/payroll/runs/r1/paint', '/payroll/runs/r1/exceptions', '/payroll/runs/r1/compare', '/payroll/runs/r1/rent-manager']) {
    assert.equal(pageOpen(p, path), false, path);
  }
});

check('every page opens to someone who has only that page, and to no one without it', () => {
  for (const pg of PAGES) {
    const only = perms('no_access', { [pg.key]: 'view' });
    for (const path of pg.paths.map((x) => x.replace(/\$$/, ''))) {
      assert.equal(pageOpen(only, path), true, `${pg.key}: ${path}`);
      if (path !== '/') assert.equal(pageOpen(perms('no_access', { [pg.key]: 'none' }), path), false, `${pg.key}: ${path} closed`);
    }
  }
});
/* Security review, Nov 2026: the reviewer's own runs are found by an exact email match (L4), and
   an invitation's join token never reaches a page (C3). */
{
  const { exactIlike } = await import('../lib/like.ts');
  const { readFileSync } = await import('node:fs');
  check('a reviewer\'s email matches only itself: % and _ are not wildcards (L4)', () => {
    assert.equal(exactIlike('a_b@x.com'), 'a\\_b@x.com');
    assert.equal(exactIlike('%'), '\\%');
    assert.equal(exactIlike('back\\slash@x.com'), 'back\\\\slash@x.com');
    assert.equal(exactIlike(null), '');
    for (const f of ['lib/payroll-review-actions.ts', 'app/review/[id]/page.tsx', 'app/review/page.tsx']) {
      const src = readFileSync(f, 'utf8');
      assert.ok(!/ilike\('to_email', (?!exactIlike\()/.test(src), `${f} matches to_email exactly`);
    }
  });
  check('withdrawing or replacing an invitation checks a row changed, and says so when none did (N1)', () => {
    const actions = readFileSync('lib/actions.ts', 'utf8');
    const revoke = actions.slice(actions.indexOf('export async function revokeInvite'), actions.indexOf('export async function revokeInvite') + 1800);
    assert.match(revoke, /\.update\(\{ revoked_at: [^}]+\}\)\.eq\('id', inviteId\)\.is\('revoked_at', null\)\.select\('id'\)/);
    assert.match(revoke, /if \(!took\?\.length\)/);
    assert.match(revoke, /its link still works/);
    const invite = actions.slice(actions.indexOf('export async function inviteUser'), actions.indexOf('export async function revokeInvite'));
    assert.match(invite, /\(withdrawn\?\.length \?\? 0\) < earlier\.length/, 'a replaced invitation that stays open stops the new one');
    assert.doesNotMatch(invite, /await sb\.from\('signup_invites'\)\s*\.update\(\{ revoked_at[^;]*\.is\('revoked_at', null\);/, 'no unchecked withdrawal');
  });
  check('no page or action reads an invitation\'s join token with the person\'s session (C3)', () => {
    const people = readFileSync('app/users/page.tsx', 'utf8');
    assert.ok(/from\('signup_invites'\)\s*\.select\(INVITE_COLUMNS\)/.test(people), 'the People page lists invitations without the token');
    const { INVITE_COLUMNS } = { INVITE_COLUMNS: readFileSync('lib/invite-columns.ts', 'utf8') };
    assert.ok(!/\btoken\b/.test(INVITE_COLUMNS.split('export const')[1]), 'INVITE_COLUMNS leaves out the token');
    const table = readFileSync('app/users/UserTable.tsx', 'utf8');
    assert.ok(!/i\.token/.test(table), 'the table never has a listed invitation\'s token');
    const actions = readFileSync('lib/actions.ts', 'utf8');
    assert.ok(/async function inviteToHandOut[\s\S]*?admin\.from\('signup_invites'\)/.test(actions), 'links are read by the server, after its check');
    assert.ok(!/sb\.from\('signup_invites'\)\s*\.select\([^)]*token/.test(actions), 'no session read of the token');
  });
  check('an invitation is never reported "gone" because its read failed (Reid, Nov 25 2026)', () => {
    // signup_invites has two links to profiles (invited_by, access_set_by): a bare profiles(...) embed
    // is ambiguous, the read fails (PGRST201), and every email or copy-link said the invitation was gone.
    const actions = readFileSync('lib/actions.ts', 'utf8');
    const hand = actions.slice(actions.indexOf('async function inviteToHandOut'), actions.indexOf('export async function inviteLink'));
    assert.doesNotMatch(hand, /[^!]\bprofiles\(/, 'the inviter is read through a named link');
    assert.match(hand, /profiles!signup_invites_invited_by_fkey\(full_name\)/);
    assert.ok(hand.indexOf('if (error)') > 0 && hand.indexOf('if (error)') < hand.indexOf("if (!inv) return 'That invitation is gone"),
      'a failed read is said before "gone"');
    for (const f of ['lib/actions.ts', 'lib/permission-actions.ts', 'app/users/page.tsx']) {
      const src = readFileSync(f, 'utf8');
      assert.doesNotMatch(src, /from\('signup_invites'\)\s*\.select\([^)]*[^!]profiles\(/, `${f}: no ambiguous profiles embed`);
    }
    const people = readFileSync('app/users/page.tsx', 'utf8');
    assert.match(people, /error: invitesErr \} = await sb\.from\('signup_invites'\)/, 'the People page notices a refused read');
    assert.match(people, /\{invitesErr && \(/, 'and says so instead of listing no one');
  });
}

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
