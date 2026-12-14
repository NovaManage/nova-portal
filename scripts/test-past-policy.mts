/**
 * A past policy, for the record (lib/past-policy; owner, Dec 14 2026): a policy that ended before the
 * portal tracked it, entered so its claims have a term and it can be linked as the term before a live one.
 * No portal start date: it can go back as far as needed, but it must have ended, and it must end by the
 * start of the earliest policy linked as coming after it. It never goes live and counts as no draft.
 *
 * The database holds the same link rules (scripts/sql/2027-01-18-insurance-past-policy.sql); the source
 * checks below keep the actions and screens on them.
 *
 * Run with: npm run test:past-policy
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pastPolicyDatesProblem, pastLinkProblem, latestEnd, isOpenDraft } from '../lib/past-policy.ts';
import { worklist } from '../lib/insurance-worklist.ts';
import { STATES, stateOf } from '../app/policies/states.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const today = '2026-12-14';
const past = { policy_number: 'BP-OLD-1', effective_date: '2021-03-01', expiration_date: '2022-03-01', record_only: true };
const live = { policy_number: 'BP-NOW-7', effective_date: '2022-03-01', expiration_date: '2027-03-01', record_only: false };

check('a past policy can go back as far as needed', () => {
  assert.equal(pastPolicyDatesProblem({ effective_date: '1998-01-01', expiration_date: '1999-01-01' }, today), null);
});
check('a past policy has ended: one running past today is refused', () => {
  assert.match(pastPolicyDatesProblem({ effective_date: '2026-06-01', expiration_date: '2027-06-01' }, today) ?? '', /has ended/);
  assert.equal(pastPolicyDatesProblem({ effective_date: '2025-12-14', expiration_date: today }, today), null, 'ending today is ended');
});
check('a past policy ends after it starts', () => {
  assert.match(pastPolicyDatesProblem({ effective_date: '2022-03-01', expiration_date: '2022-03-01' }, today) ?? '', /after it starts/);
  assert.match(pastPolicyDatesProblem({ effective_date: '', expiration_date: '2022-03-01' }, today) ?? '', /Both dates/);
});
check('it may end on the day the next policy starts (a term ends as the next begins)', () => {
  assert.equal(pastLinkProblem(past, live), null);
});
check('it may not end after the next policy starts', () => {
  const late = { ...past, expiration_date: '2022-03-02' };
  assert.match(pastLinkProblem(late, live) ?? '', /has to end by Mar 1, 2022, when BP-NOW-7 starts/);
});
check('a past policy never comes after a policy the portal tracks', () => {
  assert.match(pastLinkProblem(live, past) ?? '', /can't come after BP-NOW-7/);
});
check('one past policy can come before another, by the same date rule', () => {
  const older = { ...past, policy_number: 'BP-OLDER', effective_date: '2020-03-01', expiration_date: '2021-03-01' };
  assert.equal(pastLinkProblem(older, past), null);
  assert.match(pastLinkProblem({ ...older, expiration_date: '2021-06-01' }, past) ?? '', /has to end by/);
});
check('links between policies the portal tracks are not its business', () => {
  assert.equal(pastLinkProblem({ ...live, expiration_date: '2030-01-01' }, { ...live, policy_number: 'X', effective_date: '2023-01-01' }), null);
});
check('the earliest policy linked after it sets the last day it may end', () => {
  assert.equal(latestEnd([{ effective_date: '2023-05-01' }, { effective_date: '2022-03-01' }]), '2022-03-01');
  assert.equal(latestEnd([]), null);
});
check('a past policy is no draft to finish, and not on the Worklist', () => {
  assert.equal(isOpenDraft({ is_draft: true, record_only: true }), false);
  assert.equal(isOpenDraft({ is_draft: true, record_only: false }), true);
  assert.equal(isOpenDraft({ is_draft: false }), false);
  // The Worklist reads v_import_completeness, which leaves past policies out; drafts there are real ones.
  const w = worklist([{ is_draft: true, missing: [] }, { is_draft: false, missing: ['pay type'] }]);
  assert.equal(w.drafts, 1);
  assert.match(read('scripts/sql/2027-01-18-insurance-past-policy.sql'), /WHERE \(NOT pol\.record_only\)/);
});
check('the Policies list shows a past policy with the ended ones, not the drafts', () => {
  assert.equal(stateOf('past'), 'ended');
  assert.ok(!STATES.find((s) => s.key === 'draft')!.match('past'));
});

check('the database keeps it a draft for good and checks every link and date change', () => {
  const sql = read('scripts/sql/2027-01-18-insurance-past-policy.sql');
  assert.match(sql, /check \(not record_only or is_draft\)/);
  assert.match(sql, /create trigger policy_links_past_policy before insert or update on public\.policy_links/);
  assert.match(sql, /create trigger policies_past_policy_dates after update on public\.policies/);
  assert.match(sql, /WHEN pol\.record_only THEN 'past'::text\s+WHEN pol\.is_draft THEN 'draft'/);
});
check('the actions refuse what the rules refuse', () => {
  const a = read('lib/actions.ts');
  assert.match(a, /if \(pol\.record_only\) return \{ ok: false, error: 'A past policy is kept for the record only and never goes live\.' \}/);
  assert.match(a, /record_only: past,/);
  assert.match(a, /const why = pastPolicyDatesProblem\(row as any, todayNY\(\)\)/, 'createPolicy checks the dates');
  assert.match(a, /const why = pastPolicyDatesProblem\(patch as any, todayNY\(\)\)/, 'savePolicy keeps it past');
  assert.match(a, /pastLinkProblem\(byId\.get\(id\), succ\)/, 'linkPolicies checks each link');
});
check('counts of drafts to finish leave past policies out', () => {
  assert.match(read('lib/home-queue.ts'), /\.eq\('is_draft', true\)\.eq\('record_only', false\)/);
  assert.match(read('lib/module-status.ts'), /filter\(\(p\) => !p\.record_only\)/);
  assert.match(read('app/insurance/page.tsx'), /\.eq\('record_only', false\)/);
  assert.match(read('app/policies/PolicyParts.tsx'), /p\.is_draft && !p\.record_only/);
});
check('a past policy is never offered as a partner to renew with', () => {
  assert.match(read('app/renewals/[id]/page.tsx'), /\.eq\('record_only', false\)/);
  assert.match(read('app/policies/[id]/page.tsx'), /\.eq\('record_only', false\);/);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll past-policy checks pass.');
