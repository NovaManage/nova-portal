/**
 * The collections rules, checked without a database or Rent Manager:
 * dates, promises found in notes, suggestions, stages, the quit-day audit and
 * the court follow-ups the Eviction Status sheet worked out.
 */
import assert from 'node:assert/strict';
import { buildFoundation, excludedFrom } from '@/lib/property-foundation';
import { ccFor, cleanCc, CC_KEYS, CC_MAX } from '@/lib/collections-cc';
import { stipNeedsRm, stipNoteText } from '@/lib/collections';
import * as legalFiltersLib from '@/app/collections/court/legalFilters';
import { identityOpen, identityFrom, fmtSsn, fmtDob, ssnMasked, identityText, unmaskedSsn, unmaskedSsnPath, occupantsFrom, occupantsText } from '@/lib/collections-identity';
import { readFileSync } from 'node:fs';
import { caseAsSeen, eventsAsSeen } from '@/lib/collections-parts';
import * as collectionsLib from '@/lib/collections';
import * as registersLib from '@/lib/collections-registers';
import { allocate, kindOf, issuesOf, scanLocation, fixRows } from '@/lib/collections-alloc';
import { dayWords } from '@/lib/dates';
import {
  addWorkdays, addDays, findPromise, recommend, stageOf, auditOutreach, nextFollowUp, courtStatus,
  quitDate, expiresOn, qualifies, DO_NOT_NTQ, DEFAULT_SETTINGS as S, checkState, fileReady, nextStipPayment, followUp, sheetSort,
  ntqMatches, rmTenantLink, plainRmError,
  reviewDateFor, section8DateFor, checkPromise, distinctPromises, promiseLine, nextStep, intakeReady, type CaseRow,
  findPromises, filePromise, promiseCameIn, brokenSinceKept, noteDate, lifeEvent, notKept, balanceAt, fmtDay, servedNtqMissing, printedPatch, STAGES,
} from '@/lib/collections';
import { pastReview, isSection8, managersFor } from '@/lib/collections-rm';
import { marshalFor, DEFAULT_PROFILE } from '@/lib/collections-ntq-letter';
import { courtStep, applyCourtStep, fileMotion, holdBackOn } from '@/lib/collections-court';
import { escalation, keepsLateFee, NTQ_STAGE, leaseFilesFor, pickLeaseFiles, filesOfNotes, docsOf, rmUndoPlan, rmUndoNeeded } from '@/lib/collections-stages';
import { partsOf, joinParts, PART_PAGES, servedFileOn, caseMatchesSearch } from '@/lib/collections-batch-parts';
import { rmLedger, rmDate, rmAmount } from '@/lib/collections-ledger';

let n = 0;
const t = (name: string, f: () => void) => { f(); n++; console.log('ok', name); };

t('dates are written Nov 18, with the year only when it is not this year', () => {
  assert.equal(fmtDay('2026-11-18', '2026-11-17'), 'Nov 18');
  assert.equal(fmtDay('2026-01-05T00:00:00', '2026-11-17'), 'Jan 5');
  assert.equal(fmtDay('2025-11-18', '2026-11-17'), 'Nov 18, 2025');
  assert.equal(fmtDay('2027-01-02', '2026-12-30'), 'Jan 2, 2027');
  assert.equal(fmtDay(null), '—');
  assert.equal(fmtDay('not a date'), '—');
  // Never the old 11/18/26 form.
  assert.doesNotMatch(fmtDay('2026-11-18'), /\//);
  // The same words across the portal (Payroll's sentences and emails use dayWords too).
  assert.equal(dayWords('2026-10-26', { weekday: true, year: false }), 'Mon, Oct 26');
  assert.equal(dayWords('2025-12-01', { year: true }), 'Dec 1, 2025');
  assert.equal(dayWords('2026-11-17T08:44:00', { weekday: true, today: '2026-11-17' }), 'Tue, Nov 17');
  assert.equal(dayWords(''), '');
});

t('workdays skip weekends', () => {
  assert.equal(addWorkdays('2026-11-06', 2), '2026-11-10'); // Fri + 2 = Tue
  assert.equal(addWorkdays('2026-11-02', 6), '2026-11-10');
});

t('who is on the list', () => {
  assert.equal(qualifies(1300, 1210, 100), true);
  assert.equal(qualifies(1210, 1210, 100), false);
  assert.equal(qualifies(90, 0, 100), false);   // all-Section 8 rent: small balance stays off
});

t('promises in real notes', () => {
  const a = findPromise('Spoke Rowan he stated he was in a car accident and he will make a payment of $250 tomorrow', '2026-10-15');
  assert.deepEqual([a?.date, a?.amount], ['2026-10-16', 250]);
  const b = findPromise('Spoke with Kelvin he is going to clear the balance on the 29th.', '2026-10-15');
  assert.equal(b?.date, '2026-10-29');
  const c = findPromise('Paying full balance by this Friday.', '2025-10-06');
  assert.equal(c?.date, '2025-10-10');
  const d = findPromise('Will pay 11/20', '2026-11-02');
  assert.equal(d?.date, '2026-11-20');
  assert.equal(findPromise('No answer left vm', '2026-11-02'), null);
});

t('do-not-NTQ notes', () => {
  assert.ok(DO_NOT_NTQ.test('Do NOT issue NTQ — reason: paying Friday'));
  assert.ok(DO_NOT_NTQ.test("please dont send ntq, she's at the hospital"));
  assert.ok(!DO_NOT_NTQ.test('NTQ Letter (Nonpayment of Rent)'));
});

t('suggestions', () => {
  const base = { rent: 1200, owed: 3000, paidThisMonth: 0, onTime6: 0, doNotNtq: false, promise: null, inCase: false };
  assert.equal(recommend(base, '2026-11-15').action, 'ntq');
  assert.equal(recommend({ ...base, inCase: true }, '2026-11-15').action, 'skip');
  const w = recommend({ ...base, promise: { date: '2026-11-20', amount: 500, text: '' } }, '2026-11-15');
  assert.deepEqual([w.action, w.waitUntil], ['wait', '2026-11-21']);
  assert.equal(recommend({ ...base, promise: { date: '2026-11-10', amount: 500, text: '' } }, '2026-11-15').action, 'ntq');
  assert.equal(recommend({ ...base, doNotNtq: true }, '2026-11-15').action, 'wait');
  assert.equal(recommend({ ...base, owed: 900, paidThisMonth: 1200 }, '2026-11-15').action, 'wait');   // paid this month, owes $1,000 or less
  assert.equal(recommend({ ...base, owed: 2000, paidThisMonth: 1200 }, '2026-11-15').action, 'ntq');   // paid this month, owes over $1,000
  assert.equal(recommend({ ...base, owed: 5000, paidThisMonth: 1200 }, '2026-11-15').action, 'ntq');
});

const blank = { id: 'x', status: 'open' as const, approved_on: '2026-11-15', issued_on: null, signed_on: null,
  sent_marshal_on: null, served_on: null, quit_on: null, hold_until: null, prequit_sent_on: null, audit_ok: null,
  sent_attorney_on: null, docket_no: null, court: {}, invalid_on: null, reinstatement_sent_on: null,
  closed_on: null, outcome: null, checks: {}, auto: {} };

t('stages from dates', () => {
  assert.equal(stageOf(blank, S, '2026-11-15'), 'approved');
  assert.equal(stageOf({ ...blank, issued_on: '2026-11-16' }, S, '2026-11-16'), 'issued');
  const served = { ...blank, issued_on: '2026-11-16', signed_on: '2026-11-16', sent_marshal_on: '2026-11-17', served_on: '2026-11-20' };
  // The quit date is printed on the NTQ: 34 days from the day it is issued (the RM template).
  const q = quitDate(served, S)!;
  assert.equal(q, '2026-12-20');
  assert.equal(expiresOn(served.served_on, S), '2027-02-03');
  const withQ = { ...served, quit_on: q };
  assert.equal(stageOf(withQ, S, '2026-12-01'), 'served');
  assert.equal(stageOf(withQ, S, '2026-12-17'), 'pre_quit');
  assert.equal(stageOf(withQ, S, '2026-12-20'), 'quit_review');
  // A good audit does not send it on by itself.
  assert.equal(stageOf({ ...withQ, audit_ok: true }, S, '2026-12-20'), 'quit_review');
  assert.equal(stageOf({ ...withQ, checks: { attorney_go: { done: true } } }, S, '2026-12-20'), 'attorney_prep');
  assert.equal(stageOf({ ...withQ, hold_until: '2026-12-30' }, S, '2026-12-20'), 'on_hold');
  assert.equal(stageOf({ ...withQ, invalid_on: '2026-12-01' }, S, '2026-12-20'), 'reinstating');
  assert.equal(stageOf({ ...withQ, sent_attorney_on: '2026-12-23' }, S, '2026-12-23'), 'in_court');
  assert.equal(quitDate({ ...served, quit_on: '2026-12-31' }, S, true), '2026-12-31');
});

t('printing the NTQ is signing it and sending it to the marshal, the same day', () => {
  const issued = { ...blank, issued_on: '2026-11-17' };
  assert.equal(stageOf(issued, S, '2026-11-18'), 'issued');
  const p = printedPatch(issued, '2026-11-18')!;
  assert.deepEqual(p, { signed_on: '2026-11-18', sent_marshal_on: '2026-11-18' });
  assert.equal(stageOf({ ...issued, ...p }, S, '2026-11-18'), 'at_marshal');
  // A reprint, or a case past the marshal, records nothing more.
  assert.equal(printedPatch({ ...issued, ...p }, '2026-11-20'), null);
  assert.equal(printedPatch({ ...issued, served_on: '2026-11-19' }, '2026-11-20'), null);
  // Not issued yet, an intake, or closed: nothing.
  assert.equal(printedPatch(blank, '2026-11-18'), null);
  assert.equal(printedPatch({ ...issued, intake: true }, '2026-11-18'), null);
  assert.equal(printedPatch({ ...issued, status: 'closed' as const }, '2026-11-18'), null);
  // A signed date on its own (from before Nov 2026) is already with the marshal, on that day.
  assert.equal(stageOf({ ...issued, signed_on: '2026-11-18' }, S, '2026-11-20'), 'at_marshal');
  assert.deepEqual(printedPatch({ ...issued, signed_on: '2026-11-18' }, '2026-11-20'), { signed_on: '2026-11-18', sent_marshal_on: '2026-11-18' });
  assert.ok(!STAGES.some((x) => (x.key as string) === 'signed'));
});

t('a served case with no signed NTQ is flagged until one is on file', () => {
  const c = { ...blank, issued_on: '2026-10-15', signed_on: '2026-10-15', sent_marshal_on: '2026-10-15', served_on: '2026-10-16', quit_on: '2026-11-18' };
  assert.equal(servedNtqMissing(c, stageOf(c, S, '2026-11-19')), true);
  assert.equal(servedNtqMissing(c, stageOf(c, S, '2026-11-01')), true);
  // Found in Rent Manager, or uploaded in the portal: no flag.
  assert.equal(servedNtqMissing({ ...c, auto: { served_ntq: true } }, 'quit_review'), false);
  // A person's tick wins over Rent Manager either way.
  assert.equal(servedNtqMissing({ ...c, auto: { served_ntq: true }, checks: { served_ntq: { done: false } } }, 'quit_review'), true);
  // With the attorney already, or not served yet (still at the marshal): not this flag.
  assert.equal(servedNtqMissing({ ...c, sent_attorney_on: '2026-11-19' }, 'in_court'), false);
  assert.equal(servedNtqMissing({ ...c, served_on: null }, 'at_marshal'), false);
});

t('attorney file: a person overrules RM', () => {
  const c = { checks: { ledger: { done: true } }, auto: { late_removed: false, dob: true } };
  assert.deepEqual(checkState(c, 'ledger'), { done: true, by: 'person' });
  assert.deepEqual(checkState(c, 'dob'), { done: true, by: 'rm' });
  assert.deepEqual(checkState(c, 'late_removed'), { done: false, by: null });
  assert.equal(fileReady(c), false);
});

t('quit-day audit', () => {
  const at = (h: string) => `2026-12-19T${h}:00`;
  const none = auditOutreach([]);
  assert.equal(none.ok, false);
  assert.ok(none.missing.includes('No call logged'));
  const reached = auditOutreach([{ at: at('10:00'), category: 'Deliquency Call', text: 'Spoke with tenant, will pay Friday' }]);
  assert.equal(reached.ok, true);
  const close = auditOutreach([
    { at: at('10:00'), category: 'Phone Call', text: 'No answer' },
    { at: at('10:05'), category: 'Phone Call', text: 'No answer, LVM' },
    { at: at('10:06'), category: 'Note', text: 'Sent text' },
  ]);
  assert.equal(close.ok, false);
  assert.deepEqual(close.missing, ['Only one call attempt']);
  const good = auditOutreach([
    { at: at('10:00'), category: 'Phone Call', text: 'No answer' },
    { at: at('15:00'), category: 'Phone Call', text: 'No answer, left voicemail' },
    { at: at('15:02'), category: 'Communication', text: 'Emailed tenant: important matter, please call' },
  ]);
  assert.equal(good.ok, true);
});

t('court: the sheet’s Status column', () => {
  assert.equal(courtStatus('2026-12-23', {}, null), 'Sent to attorney');
  assert.equal(courtStatus('x', { filed_on: '2027-01-04' }, null), 'Filed WSC');
  assert.equal(courtStatus('x', { filed_on: 'a', return_on: '2027-01-12' }, null), 'Return date');
  assert.equal(courtStatus('x', { court_on: '2027-01-20', appeared: 'No' }, null), 'Default Judgment');
  assert.equal(courtStatus('x', { court_on: '2027-01-20', appeared: 'Yes' }, null), 'Court');
  assert.equal(courtStatus('x', { judgment_on: '2027-02-01', stipulation: 'Yes' }, null), 'Stipulation');
  assert.equal(courtStatus('x', { judgment_on: '2027-02-01', stipulation: 'No' }, null), 'Judgment');
  // Non-compliance is not a status of its own on the sheet.
  assert.equal(courtStatus('x', { judgment_on: '2027-02-01', stipulation: 'No', noncompliance_on: '2027-03-01' }, null), 'Judgment');
  assert.equal(courtStatus('x', { execution_on: '2027-03-10' }, null), 'Execution');
  assert.equal(courtStatus('x', { motion_on: '2027-03-15' }, null), 'Motion to open');
  assert.equal(courtStatus('x', { eviction_on: '2027-03-20' }, null), 'Eviction date');
  assert.equal(courtStatus('x', {}, '2027-03-01'), 'Case closed');
});

t('court: the sheet’s Next date to follow up', () => {
  const f = (sent: string | null, ct: any, closed: string | null = null) => followUp(sent, ct, closed).text;
  assert.equal(f(null, {}), 'No data to show yet');
  assert.equal(f('2026-12-23', {}), '2026-12-28');                         // +2 court days: Christmas is not counted
  assert.equal(f('x', { filed_on: '2027-01-04' }), '2027-01-06');         // +2
  assert.equal(f('x', { filed_on: 'a', return_on: '2027-01-12' }), '2027-01-15'); // +3
  assert.equal(f('x', { court_on: '2027-01-20', appeared: 'YES' }), '2027-01-20'); // same day when appeared
  assert.equal(f('x', { court_on: '2027-01-20', appeared: 'No' }), '2027-01-28'); // +6
  assert.equal(f('x', { judgment_on: '2027-02-01', stipulation: 'Yes' }), 'Stipulation');
  assert.equal(f('x', { judgment_on: '2027-02-01', stipulation: 'No' }), '2027-02-09');
  assert.equal(f('x', { judgment_on: '2027-02-01' }), 'Specify Stipulation or Judgment');
  assert.equal(f('x', { noncompliance_on: '2027-03-01' }), '2027-03-09');
  assert.equal(f('x', { execution_on: '2027-03-10' }), '2027-03-18');
  assert.equal(f('x', { execution_on: '2027-03-10', execution_wait: '5' }), '2027-03-23'); // override adds days
  assert.equal(f('x', { motion_on: '2027-03-15' }), '2027-03-16');        // +1
  assert.equal(f('x', { eviction_on: '2027-03-20' }), '2027-03-20');     // the eviction date itself
  assert.equal(f('x', { eviction_on: '2027-03-20' }, '2027-03-21'), 'Case closed!');
  assert.equal(nextFollowUp('x', { judgment_on: '2027-02-01', stipulation: 'Yes' }), null);
});

t('stipulation: the next payment is the first one not paid', () => {
  assert.equal(nextStipPayment(null).text, 'No payment schedule yet');
  const st = { end_on: '2027-06-30', payments: [{ due: '2027-03-01', paid: true }, { due: '2027-04-01', amount: 300 }] };
  assert.equal(nextStipPayment(st).due, '2027-04-01');
  assert.equal(nextStipPayment({ ...st, payments: [{ due: '2027-03-01', paid: true }] }).due, '2027-06-30'); // all paid → the end date
  const many = { payments: Array.from({ length: 14 }, (_, i) => ({ due: `2027-${String((i % 12) + 1).padStart(2, '0')}-0${1 + Math.floor(i / 12)}`, amount: 100, paid: i < 12 })) };
  assert.equal(nextStipPayment(many).due, '2027-01-02'); // beyond ten payments, in date order
});

t('sorted like the sheet’s script: property, then unit', () => {
  const r = sheetSort([{ property_short: 'WF', unit: '10' }, { property_short: 'AD', unit: '2' }, { property_short: 'WF', unit: '9' }]);
  assert.deepEqual(r.map((x) => `${x.property_short}-${x.unit}`), ['AD-2', 'WF-9', 'WF-10']);
});

t('online payments: current rent, older rent, other — never Section 8', () => {
  const S8 = new Set(['SEC8']);
  const m = '2026-11-01';
  const mk = (id: number, type: string, date: string, left: number) => ({ id, type, date, left, kind: kindOf(type, date, m, S8) });
  const pool = () => [mk(1, 'LC', '2026-10-11', 50), mk(2, 'RC', '2026-10-01', 300), mk(3, 'RC', '2026-11-01', 1210),
    mk(4, 'INS', '2026-11-02', 20), mk(5, 'SEC8', '2026-11-01', 400), mk(6, 'RC', '2026-12-01', 1210)];
  assert.deepEqual(allocate(1300, pool()).map((l) => [l.charge_id, l.amount]), [[3, 1210], [2, 90]]);
  assert.deepEqual(allocate(1600, pool()).map((l) => [l.charge_id, l.amount]), [[3, 1210], [2, 300], [1, 50], [4, 20], [6, 20]]);
  assert.ok(!allocate(5000, pool()).some((l) => l.charge_id === 5));
});

t('the report’s four problems', () => {
  const z = { to_current: 0, to_older: 0, to_future: 0, to_other: 0, to_s8: 0, unapplied: 0, open_current: 0, open_older: 0 };
  assert.equal(issuesOf({ ...z, to_older: 400, open_current: 1150, open_older: 741.78 }).length, 1);         // Rodney Marlin
  assert.equal(issuesOf({ ...z, to_other: 350, open_current: 289, open_older: 1445 }).length, 2);            // Lambert Garland
  assert.ok(issuesOf({ ...z, to_other: 774.75, to_s8: 154.45, open_current: 1000 }).includes('Tenant payment applied to Section 8.'));
  assert.ok(issuesOf({ ...z, to_current: 330, to_older: 1150, unapplied: 20, open_current: 815, open_older: 305 })
    .includes('Payment left unapplied while rent is open.'));                                                 // Arthur Ainsley
  assert.equal(issuesOf({ ...z, to_current: 1150 }).length, 0);
});

t('date helpers', () => { assert.equal(addDays('2026-12-31', 1), '2027-01-01'); });

t('a served NTQ belongs to its case', () => {
  const c = { name: 'Katrine Soto Lunden', unit: '7-C4', quit_on: '2026-11-18',
    letters: { ntq: { occupants: ['Katrine Soto Lunden', 'Jasper A Jessup'], facts: { address: '7 Alden Street Unit C4, Hartford, CT 06106' } } } };
  assert.equal(ntqMatches(c, { tenant_name: 'Katrine Soto Lunden, Jasper A Jessup, John Doe, Jane Doe', address: '7 Alden Street Unit C4, Hartford CT 06106' }).ok, true);
  assert.equal(ntqMatches(c, { tenant_name: 'Jasper Jessup', address: null }).ok, true);                        // address unreadable: names decide
  assert.equal(ntqMatches(c, { tenant_name: 'Marta Lowry', address: '7 Alden Street Unit C4, Hartford' }).ok, false);   // someone else
  assert.equal(ntqMatches(c, { tenant_name: 'Katrine Soto', address: '9 Alden Street Unit C4, Hartford' }).ok, false); // same name, other building
});

t('marshal by city', () => {
  assert.equal(marshalFor(DEFAULT_PROFILE, 'Waterbury'), 'Miles Brandt, State Marshal');
  assert.equal(marshalFor(DEFAULT_PROFILE, 'hamden'), 'Aldo Brandt, State Marshal');
  assert.equal(marshalFor(DEFAULT_PROFILE, 'New Britain'), 'Hana Lo Douglas, State Marshal');
});

t('Rent Manager in plain words and links', () => {
  assert.equal(plainRmError('Rent Manager returned HTTP 500 for POST Tenants/12/Evictions: Tenant has an open eviction'),
    'Rent Manager stopped starting the eviction: Tenant has an open eviction.');
  assert.equal(rmTenantLink(null, 3, 12), null);
  assert.equal(rmTenantLink('https://x.example/#/tenants/{tenantId}?loc={locationId}', 3, 12), 'https://x.example/#/tenants/12?loc=3&novaLoc=3');
  assert.equal(rmTenantLink('https://redev.rmx.rentmanager.com/#/tenants/{tenantId}/details', 12, 482), 'https://redev.rmx.rentmanager.com/#/tenants/482/details?novaLoc=12');
});

t('court steps: default path goes straight to judgment', () => {
  const sent = '2026-10-01';
  let ct: any = {};
  const go = (choice: string | null, date: string | null, tick?: boolean) => {
    const st = courtStep({ sent_attorney_on: sent, court: ct });
    ct = applyCourtStep(ct, st, choice, date, tick).court; return st.key;
  };
  assert.equal(go(null, '2026-10-05'), 'filed');
  assert.equal(go(null, '2026-10-15'), 'return');
  assert.equal(go('no', null), 'appeared');
  assert.equal(go(null, '2026-10-20', true), 'default_filed');
  assert.equal(ct.affidavit, 'yes');
  assert.equal(courtStatus(sent, ct, null), 'Default Judgment');
  assert.equal(go('judgment', '2026-10-24'), 'default_judgment');
  assert.equal(ct.stipulation, 'no');
  assert.equal(courtStatus(sent, ct, null), 'Judgment');
  assert.equal(courtStep({ sent_attorney_on: sent, court: ct }).key, 'execution');
});

t('court steps: a motion granted sends the case back to court; denied carries on', () => {
  const sent = '2026-10-01';
  const base = { filed_on: '2026-10-05', return_on: '2026-10-15', appeared: 'no', court_on: '2026-10-20', judgment_on: '2026-10-24', stipulation: 'no', execution_on: '2026-11-03' };
  let ct = fileMotion(base, '2026-11-10', 'Motion to open').court;
  assert.equal(courtStep({ sent_attorney_on: sent, court: ct }).key, 'motion_result');
  assert.equal(courtStatus(sent, ct, null), 'Motion to open');
  const denied = applyCourtStep(ct, courtStep({ sent_attorney_on: sent, court: ct }), 'denied', null).court;
  assert.equal(courtStep({ sent_attorney_on: sent, court: denied }).key, 'eviction_date');
  assert.equal(courtStatus(sent, denied, null), 'Execution');
  const granted = applyCourtStep(ct, courtStep({ sent_attorney_on: sent, court: ct }), 'granted', '2026-11-20').court;
  assert.equal(granted.appeared, 'yes'); assert.equal(granted.court_on, '2026-11-20');
  assert.equal(granted.judgment_on, undefined); assert.equal(granted.rounds.length, 1);
  assert.equal(courtStep({ sent_attorney_on: sent, court: granted }).key, 'court_result');
  assert.equal(courtStatus(sent, granted, null), 'Court');
});

t('follow-up: the sheet formula, and an extension that lasts only for its step', () => {
  const sent = '2026-10-01';
  // The sheet: 3 business days after the return date (Thu 10/15 -> Tue 10/20).
  const ct: any = { filed_on: '2026-10-05', return_on: '2026-10-15' };
  assert.equal(followUp(sent, ct, null).date, '2026-10-20');
  // Extended by 7 days while that is still the sheet's date.
  const ext = { ...ct, extend: { from: '2026-10-20', days: 7 } };
  assert.equal(followUp(sent, ext, null).date, '2026-10-27');
  assert.equal(followUp(sent, ext, null).extended, 7);
  // The next step resets it: the sheet's own date again (court date when the tenant appeared).
  const next = { ...ext, appeared: 'yes', court_on: '2026-11-09' };
  assert.equal(followUp(sent, next, null).date, '2026-11-09');
});

t('the review day moves off a weekend, and off a Friday when Setup says so', () => {
  const on = { review_day: 15, review_friday_to_monday: true };
  assert.equal(reviewDateFor('2026-12-01', on), '2026-12-15');   // Tuesday: as is
  assert.equal(reviewDateFor('2026-10-01', on), '2026-10-15');   // Thursday: as is
  assert.equal(reviewDateFor('2026-08-01', on), '2026-08-17');   // Saturday → Monday
  assert.equal(reviewDateFor('2026-11-01', on), '2026-11-16');   // Sunday → Monday
  assert.equal(reviewDateFor('2026-05-01', on), '2026-05-18');   // Friday → Monday
  assert.equal(reviewDateFor('2027-01-01', on), '2027-01-18');
  const off = { ...on, review_friday_to_monday: false };
  assert.equal(reviewDateFor('2026-05-01', off), '2026-05-15');  // Friday stays when switched off
  assert.equal(reviewDateFor('2026-08-01', off), '2026-08-17');  // a weekend always moves
  assert.equal(reviewDateFor('2026-11-20', on), '2026-11-16');   // any day of the month names the month
});

t('the Section 8 run is the weekday after the review', () => {
  const on = { review_day: 15, review_friday_to_monday: true };
  assert.equal(section8DateFor('2026-12-01', on), '2026-12-16');
  assert.equal(section8DateFor('2026-10-01', on), '2026-10-16');   // Thursday review → Friday
  assert.equal(section8DateFor('2026-05-01', on), '2026-05-19');   // review moved to Monday → Tuesday
  assert.equal(section8DateFor('2026-05-01', { ...on, review_friday_to_monday: false }), '2026-05-18'); // Friday review → Monday
});

t('a promise is checked against what was actually paid', () => {
  const pays = [{ on: '2026-10-20', amt: 300 }, { on: '2026-10-28', amt: 200 }, { on: '2026-11-03', amt: 500 }];
  const p = (date: string | null, amount: number | null) => ({ date, amount, text: '', noted_on: '2026-10-15' });
  assert.equal(checkPromise(p('2026-10-30', 500), pays, '2026-11-15').status, 'kept');
  assert.equal(checkPromise(p('2026-10-30', 500), pays, '2026-11-15').paid_on, '2026-10-28');
  assert.equal(checkPromise(p('2026-10-25', 500), pays, '2026-11-15').status, 'late');      // the rest came on 10/28
  assert.equal(checkPromise(p('2026-10-18', 2000), pays, '2026-11-15').status, 'partly');
  assert.equal(checkPromise(p('2026-10-18', 250), [], '2026-11-15').status, 'broken');
  assert.equal(checkPromise(p('2026-11-20', 2000), pays, '2026-11-15').status, 'open');    // not due yet
  assert.equal(checkPromise(p('2026-10-18', null), pays, '2026-11-15').status, 'late');    // no amount: any payment, after the date
  assert.equal(checkPromise(p('2026-10-22', null), pays, '2026-11-15').status, 'kept');
  assert.equal(checkPromise(p(null, 400), pays, '2026-11-15').status, 'undated');
  // Payments before the note are not counted toward it.
  assert.equal(checkPromise({ ...p('2026-10-30', 500), noted_on: '2026-11-01' }, pays, '2026-11-15').status, 'late');
  // Cents: $100.10 + $100.20 is $200.30 exactly.
  assert.equal(checkPromise(p('2026-10-30', 200.3), [{ on: '2026-10-20', amt: 100.1 }, { on: '2026-10-21', amt: 100.2 }], '2026-11-15').status, 'kept');
  assert.match(promiseLine(checkPromise(p('2026-10-18', 250), [], '2026-11-15')), /not kept/);
});

t('the same promise noted twice is one promise', () => {
  const a = { date: '2026-11-20', amount: 500, text: 'a', noted_on: '2026-11-02' };
  const b = { date: '2026-11-20', amount: 500, text: 'b', noted_on: '2026-11-05' };
  const c = { date: '2026-11-25', amount: null, text: 'c', noted_on: '2026-11-05' };
  const d = distinctPromises([b, a, c]);
  assert.equal(d.length, 2);
  assert.equal(d[0].text, 'a');   // the earliest note keeps it, so payments count from then
});

t('Section 8 tenants go to the attorney as an intake; broken promises are said', () => {
  const base = { rent: 1200, owed: 3000, paidThisMonth: 0, onTime6: 0, doNotNtq: false, promise: null, inCase: false };
  const r = recommend({ ...base, section8: true }, '2026-11-16');
  assert.equal(r.action, 'intake');
  assert.match(r.reason, /Section 8/);
  // A wait stays a wait for a Section 8 tenant.
  assert.equal(recommend({ ...base, section8: true, promise: { date: '2026-11-20', amount: 500, text: '' } }, '2026-11-16').action, 'wait');
  // Nov 2026 (554-A10, 99-306): a new promise from someone who broke an earlier one earns no wait.
  const b = recommend({ ...base, broken: 2, promise: { date: '2026-11-20', amount: 500, text: '' } }, '2026-11-16');
  assert.equal(b.action, 'ntq');
  assert.match(b.reason, /New promise by Nov 20(, 2026)?, but 2 earlier promises not kept on time/);
  assert.equal(recommend({ ...base, broken: 0, promise: { date: '2026-11-20', amount: 500, text: '' } }, '2026-11-16').action, 'wait');
  assert.match(recommend({ ...base, broken: 1 }, '2026-11-16').reason, /An earlier promise not kept on time/);
  assert.doesNotMatch(recommend(base, '2026-11-16').reason, /not kept/);
});

t('who is past the review: an open eviction, or one closed as Evicted', () => {
  const evicted = new Set([9]);
  assert.equal(pastReview([{ IsClosed: false }], evicted), 'eviction open in Rent Manager');
  // Nov 2026: both closed in Rent Manager as Evicted a week before the review, tenants still Current.
  assert.equal(pastReview([{ IsClosed: true, EvictionOutcomeID: 9 }], evicted), 'evicted in Rent Manager');
  assert.equal(pastReview([{ IsClosed: true, EvictionOutcomeID: 1 }], evicted), null);   // paid in full: back on the list
  assert.equal(pastReview([], evicted), null);
});

t('a Section 8 tenant is one billed a Section 8 recurring charge', () => {
  const codes = new Map([[1, 'RC'], [2, 'SEC8']]);
  const s8 = new Set(['SEC8', 'S8ABT']);
  assert.equal(isSection8([{ ChargeTypeID: 1, Frequency: 1 }, { ChargeTypeID: 2, Frequency: 1 }], codes, s8, '2026-11-16'), true);
  assert.equal(isSection8([{ ChargeTypeID: 1, Frequency: 1 }], codes, s8, '2026-11-16'), false);
  // An ended Section 8 charge does not count.
  assert.equal(isSection8([{ ChargeTypeID: 2, Frequency: 1, ToDate: '2026-06-30' }], codes, s8, '2026-11-16'), false);
});

t('an intake waits for its intake, then is with the attorney', () => {
  const c: CaseRow = { id: 'x', status: 'open', approved_on: '2026-11-16', issued_on: null, signed_on: null, sent_marshal_on: null,
    served_on: null, quit_on: null, hold_until: null, prequit_sent_on: null, audit_ok: null, sent_attorney_on: null, docket_no: null,
    court: {}, invalid_on: null, reinstatement_sent_on: null, closed_on: null, outcome: null, checks: {}, auto: {}, intake: true };
  assert.equal(stageOf(c, S, '2026-11-16'), 'intake');
  assert.equal(nextStep(c, S, '2026-11-16').text, 'Fill out the attorney intake');
  assert.equal(nextStep(c, S, '2026-11-19').late, true);
  const done = { ...c, checks: { intake_form: { done: true }, ledger: { done: true }, lease: { done: true } }, auto: { dob: true, ssn: true } };
  assert.equal(intakeReady(done), true);
  assert.equal(nextStep(done, S, '2026-11-16').text, 'Send the intake to the attorney');
  assert.equal(stageOf({ ...done, sent_attorney_on: '2026-11-17' }, S, '2026-11-18'), 'in_court');
  // A Nova NTQ is not an intake.
  assert.equal(stageOf({ ...c, intake: false }, S, '2026-11-16'), 'approved');
});

// ---- Carmen's first review (Nov 2026): her notes, as the rules read them when AI reading is off.
const base16 = { rent: 1000, owed: 1200, paidThisMonth: 0, onTime6: 0, doNotNtq: false, promise: null, inCase: false };

t('dates written the way the PMs write them', () => {
  assert.equal(noteDate('Will pay in 2 weeks', '2026-11-10'), '2026-11-24');
  assert.equal(noteDate('Before next month I will be able to pay all of my balance', '2026-11-09'), '2026-11-30');
  assert.equal(noteDate('the rest next week', '2026-11-13'), '2026-11-20');
  assert.equal(noteDate('a payment tonight for $700', '2026-11-13'), '2026-11-13');
  assert.equal(noteDate("I'll be out on the 31st of October 2026", '2026-10-02'), '2026-10-31');
  assert.equal(noteDate('vacating my apartment on November 30, 2026', '2026-10-30'), '2026-11-30');
  assert.equal(noteDate('balance will be cleared on the 26th', '2026-10-13'), '2026-10-26');
  assert.equal(noteDate('paying Monday', '2026-11-13'), '2026-11-16');   // Friday's note: the Monday after
  assert.equal(noteDate('No answer left vm', '2026-11-02'), null);
});

t('100-312: an assistance letter\'s "check to follow within 15-30 business days" is a promise by the far end', () => {
  // 30 business days from Wed Nov 18: weekends and the court's holidays in between counted out.
  assert.equal(noteDate('check to follow within 15-30 business days', '2026-11-18'), '2027-01-04');
  assert.equal(noteDate('You can expect to receive the check within thirty business days.', '2026-11-04'), '2026-12-18');
  assert.equal(noteDate('within 2-3 weeks', '2026-11-04'), '2026-11-25');
  assert.equal(noteDate('within 10 days', '2026-11-04'), '2026-11-14');
  // A letter's own date is not the day the money is due.
  assert.equal(noteDate('approved and forwarded on 11/4/26 in the amount of $1,150. Expect the check within thirty business days', '2026-11-04'), '2026-12-18');
  // The file read before the fix kept no date; its summary still gives one.
  const letter = filePromise({ relevant: true, promise_date: null, promise_amount: 1000, name: 'Promise to pay', at: '2026-11-18T15:24:05',
    doc_date: '2026-11-18', summary: 'Assistance program letter committing $1,000 toward back rent for tenant, check to follow within 15-30 business days.' });
  assert.deepEqual([letter?.date, letter?.amount, letter?.noted_on], ['2027-01-04', 1000, '2026-11-18']);
  assert.equal(filePromise({ relevant: false, promise_date: '2026-12-01', promise_amount: 5 }), null);
  // While the check has not come, it is a reason to wait.
  assert.equal(checkPromise(letter!, [], '2026-12-15').status, 'open');
  const w = recommend({ ...base16, rent: 1125, owed: 1530, promise: letter }, '2026-12-15');
  assert.equal(w.action, 'wait');
  assert.equal(w.waitUntil, '2027-01-05');
  // Once a payment of exactly that amount came in, that payment is the letter's, not an earlier one of the tenant's.
  const paid = checkPromise(letter!, [{ on: '2026-11-23', amt: 1150 }, { on: '2026-12-11', amt: 1000 }], '2026-12-15');
  assert.deepEqual([paid.status, paid.paid_on], ['kept', '2026-12-11']);
  // Then the letter is done: no reason to wait. A payment that only adds up to it is not the letter's check.
  assert.equal(promiseCameIn(letter, [{ on: '2026-11-23', amt: 1150 }, { on: '2026-12-11', amt: 1000 }], '2026-12-15'), true);
  assert.equal(promiseCameIn(letter, [{ on: '2026-11-23', amt: 1150 }], '2026-12-15'), false);
});

t('100-312: a program\'s email that a check is coming is a promise, with the one figure in it', () => {
  const p = findPromises('Good morning, the application for rental assistance was approved and forwarded to our Finance Department on 11/4/26 in the amount of $1,150. You can expect to receive the check within thirty business days.', '2026-11-04');
  assert.deepEqual(p.map((x) => [x.date, x.amount]), [['2026-12-18', 1150]]);
  assert.equal(findPromises('Check is on the way from the program', '2026-11-04').length, 0);   // no date, no amount: nothing to hold to
});

t('100-312: a note the portal wrote is never a promise (its close note made a "broken" promise and a NTQ)', () => {
  assert.deepEqual(findPromises('Case closed in the Nova portal on Nov 25: Paid in full — 1000 check from program on the way. Closed by the collections lead.', '2026-11-25'), []);
  assert.deepEqual(findPromises('Served NTQ — served Oct 16 (signed, marshal\'s return). Uploaded from the Nova portal.', '2026-11-19'), []);
  // The tenant's own words still are.
  assert.equal(findPromises('Tenant will pay the balance in full on Nov 25', '2026-11-20')[0]?.date, '2026-11-25');
});

t('65-305: a promise kept wipes the slate; earlier ones paid late no longer stop a wait', () => {
  // Pay in full by 10/16, then by 10/19: cleared 10/29 (late). Then $600 by 11/20: kept.
  const checks = [
    { status: 'late' as const, date: '2026-10-16', noted_on: '2026-10-08' },
    { status: 'late' as const, date: '2026-10-19', noted_on: '2026-10-13' },
    { status: 'kept' as const, date: '2026-11-20', noted_on: '2026-11-16' },
  ];
  assert.equal(brokenSinceKept(checks), 0);
  // Missed again after the kept one: that counts.
  assert.equal(brokenSinceKept([...checks, { status: 'broken' as const, date: '2026-12-01', noted_on: '2026-11-25' }]), 1);
  // Never kept one: every miss counts, as before.
  assert.equal(brokenSinceKept(checks.slice(0, 2)), 2);
  // A promise not due yet counts for nothing.
  assert.equal(brokenSinceKept([{ status: 'open' as const, date: '2026-12-23', noted_on: '2026-12-14' }]), 0);
  // The tenant's email (read from Rent Manager's History, emails included): two dated promises.
  const p = findPromises('Subject: Rent Good Afternoon, I’m reaching out in regards of my rent I’ll be making a $500 payment on Friday 12/18/2026 then I’ll make the final payment of $605 on 12/23/2026.', '2026-12-14');
  assert.deepEqual(p.map((x) => [x.date, x.amount]), [['2026-12-18', 500], ['2026-12-23', 605]]);
  const r = recommend({ ...base16, rent: 1035, owed: 1104.41, promise: p[1], broken: brokenSinceKept(checks) }, '2026-12-15');
  assert.equal(r.action, 'wait');
  assert.equal(r.waitUntil, '2026-12-24');
});

t('a kept promise says what was paid toward it, not every payment since', () => {
  const c = checkPromise({ date: '2026-12-18', amount: 1150, text: '', noted_on: '2026-11-04' }, [{ on: '2026-11-23', amt: 1150 }, { on: '2026-12-11', amt: 1000 }], '2026-12-15');
  assert.equal(promiseLine(c), '$1,150.00 by Dec 18: kept — $1,150.00 paid by Nov 23');
  // No amount promised: what was paid is all there is to say.
  assert.match(promiseLine(checkPromise({ date: '2026-12-18', amount: null, text: '', noted_on: '2026-11-04' }, [{ on: '2026-11-23', amt: 300 }], '2026-12-15')), /\$300\.00 paid by Nov 23/);
});

t('860-05: "Will pay in 2 weeks" is a promise, so Wait', () => {
  const p = findPromises('was in the hospital , had a heart attack. he is waiting on a check from social security. he has been approved. Will pay in 2 weeks', '2026-11-10');
  assert.equal(p[0]?.date, '2026-11-24');
  assert.equal(recommend({ ...base16, promise: p[0] }, '2026-11-16').action, 'wait');
});

t('87-A3: "before next month I will pay all of my balance" is a promise to clear it', () => {
  const p = findPromises('Good morning. I just wanted to let you know that i sent 175 towards the balance i owe. My rent will be paid late this month. Before next month I will be able to pay all of my balance.', '2026-11-09');
  const last = p.find((x) => x.date === '2026-11-30');
  assert.ok(last && last.full);
  assert.equal(recommend({ ...base16, promise: last! }, '2026-11-16').action, 'wait');
});

t('99-306: "$700 tonight and the rest next week" is two promises; earlier ones paid late mean no wait', () => {
  const p = findPromises('Tenant called and stated she will make a payment tonight for $700 when she gets paid and the rest next week.', '2026-11-13');
  assert.deepEqual(p.map((x) => [x.date, x.amount, Boolean(x.full)]), [['2026-11-13', 700, false], ['2026-11-20', null, true]]);
  // 9/30 promised, paid 10/1: late is not kept.
  const late = checkPromise({ date: '2026-09-30', amount: null, text: '', noted_on: '2026-09-15' }, [{ on: '2026-10-01', amt: 540 }], '2026-11-16');
  assert.equal(late.status, 'late');
  assert.equal(notKept(late), true);
  const r = recommend({ ...base16, promise: p[1], broken: 2 }, '2026-11-16');
  assert.equal(r.action, 'ntq');
  assert.match(r.reason, /but 2 earlier promises not kept on time/);
});

t('554-A10: "balance cleared on the 26th" was not kept — she still owed $793 that day', () => {
  // Her ledger in Nova South (location 3): balance today, and the charges and payments since 10/26.
  const payments = [{ on: '2026-10-28', amt: 45 }, { on: '2026-10-29', amt: 50 }, { on: '2026-11-02', amt: 50 }, { on: '2026-11-03', amt: 50 },
    { on: '2026-11-04', amt: 45 }, { on: '2026-11-05', amt: 76.25 }, { on: '2026-11-09', amt: 40 }, { on: '2026-11-10', amt: 46.75 },
    { on: '2026-11-11', amt: 140 }, { on: '2026-11-13', amt: 70 }, { on: '2026-11-14', amt: 35.25 }, { on: '2026-10-20', amt: 40 }, { on: '2026-10-22', amt: 180 }];
  const ledger = { balanceNow: 1664.75, charges: [{ on: '2026-11-01', amt: 1300 }, { on: '2026-11-01', amt: 50 }, { on: '2026-11-02', amt: 20 },
    { on: '2026-11-11', amt: 50 }, { on: '2026-11-16', amt: 100 }], floor: 0 };
  assert.equal(balanceAt('2026-10-26', ledger, payments), 793);
  const [oct] = findPromises('Spoke with Denise she stated she is going to make a payment daily and the balance will be cleared on the 26th.', '2026-10-13');
  assert.equal(oct.full, true);
  const c = checkPromise(oct, payments, '2026-11-16', ledger);
  assert.equal(c.status, 'partly');
  assert.equal(c.owed_at_date, 793);
  assert.match(promiseLine(c), /not kept .* still owed \$793\.00/);
  // Her new promise for the 23rd then earns no wait.
  const [nov] = findPromises('Spoke with Denise she going clear the balance on the 23rd.', '2026-11-13');
  assert.equal(recommend({ ...base16, promise: nov, broken: 1 }, '2026-11-16').action, 'ntq');
});

t('69-204: a tenant found deceased is moved out in Rent Manager, not given a NTQ', () => {
  const life = lifeEvent([{ at: '2026-11-12T15:09:19', category: 'Notice', text: 'Tenant found deceased in the apartment.' },
    { at: '2026-11-12T14:47:50', category: '24HR Notice', text: '24 Hr Notce to Enter' }]);
  assert.equal(life?.kind, 'deceased');
  const r = recommend({ ...base16, life }, '2026-11-16');
  assert.equal(r.action, 'skip');
  assert.match(r.reason, /record the move-out in Rent Manager/);
});

t('120-B02 and 176-204: a notice to vacate is flagged, and the NTQ suggestion stands', () => {
  const a = lifeEvent([{ at: '2026-11-16T13:24:19', category: 'Note', text: 'number not working, busy signal' },
    { at: '2026-10-26T13:39:46', category: '30 Day Notice', text: 'Tenant gave notice on 10/2/2026 she wont be renewing' }]);
  assert.equal(a?.kind, 'notice_to_vacate');
  const b = lifeEvent([{ at: '2026-11-11T12:46:38', category: 'Delinquency Call', text: 'Tenant emailed being she will be moving out, we can keep her SD she will not be paying Nov rent.' }]);
  assert.equal(b?.kind, 'notice_to_vacate');
  const c = lifeEvent([{ at: '2026-10-30T09:44:34', category: '30 Day Notice', text: 'This letter is to formally notify you that I will not be renewing my lease and will be vacating my apartment on November 30, 2026.' }]);
  assert.equal(c?.on, '2026-11-30');
  const r = recommend({ ...base16, life: c }, '2026-11-16');
  assert.equal(r.action, 'ntq');                       // a notice gives Nova no right to the unit (owner)
  assert.match(r.reason, /gave notice to vacate, out by Nov 30(, 2026)?/);
  // Only a move-out already done turns it.
  assert.equal(lifeEvent([{ at: '2026-11-14T09:00:00', category: 'Note', text: 'Tenant has moved out and returned the keys' }])?.kind, 'moved_out');
});

await (async () => {
  // A stand-in Rent Manager: Carriage's units carry their PM; other properties name one on the property.
  const rm: any = { getAll: async (path: string) => path === 'Units'
    ? [{ UnitID: 10, UserDefinedValues: [{ Name: 'Property Manager', Value: 'Paloma Bardo' }] }, { UnitID: 11, UserDefinedValues: [] }]
    : path === 'Properties' ? [{ PropertyID: 18, ManagerName: '' }, { PropertyID: 3, ManagerName: 'Jonah Medina' }] : [] };
  const pm = await managersFor(rm, 12, [10, 11]);
  assert.equal(pm(10, 18), 'Paloma Bardo');     // the unit's own field wins
  assert.equal(pm(11, 3), 'Jonah Medina');     // no unit field: the property's manager
  assert.equal(pm(11, 18), null);                 // neither in Rent Manager: no PM, never another section's setup
  n++; console.log('ok the PM comes from Rent Manager only: the unit, else the property');
})();

// One count for where open cases are (COL-16, SH-01): every open NTQ stage is its own row on Today,
// so a count opens exactly the cases it says, and a case sent to the attorney is legal everywhere.
(() => {
  const { NTQ_STAGES, STAGES, withAttorney } = collectionsLib;
  const open = STAGES.map((x) => x.key).filter((k) => k !== 'closed');
  assert.deepEqual([...NTQ_STAGES, 'in_court', 'stipulation'].sort(), [...open].sort(), 'every open stage is counted somewhere');
  for (const k of ['approved', 'intake', 'issued', 'at_marshal']) assert.ok(NTQ_STAGES.includes(k as any), k);
  assert.equal(withAttorney({ sent_attorney_on: '2026-11-01' }), true);
  assert.equal(withAttorney({ sent_attorney_on: null }), false);
  const today = readFileSync('app/collections/page.tsx', 'utf8');
  assert.ok(/const k = withAttorney\(x\.c\) \? `court:/.test(today) && /`ntq:\$\{x\.st\}`/.test(today), 'no stage is folded into another');
  assert.ok(/stageRow\([^\n]*`\/collections\/cases\?stage=\$\{k\}`\)/.test(today));
  assert.ok(/filter\(sent\)/.test(readFileSync('lib/module-status.ts', 'utf8')));
  assert.ok(/open\.filter\(\(x\) => withAttorney\(x\.c\)\)/.test(readFileSync('lib/home-queue.ts', 'utf8')));
  // What needs a person today is one sorting (casesToday): Today lists it, the menu and Home count it.
  const { casesToday } = collectionsLib;
  assert.deepEqual([casesToday([], S, '2026-11-17').needs, casesToday([], S, '2026-11-17').late], [0, 0]);
  // Today counts the same cases, cut to the parts the person holds first (lib/collections-parts, owner Nov 2026).
  assert.ok(/const seen = \(\(cases \?\? \[\]\) as any\[\]\)\.map\(\(c\) => caseAsSeen\(c, asToday\)\);/.test(today)
    && /casesToday\(seen, s, today\)/.test(today));
  const menu = readFileSync('lib/module-status.ts', 'utf8');
  assert.ok(/casesToday\(\(open \?\? \[\]\) as any\[\], await loadSettings\(supabase\), todayNY\(\)\)/.test(menu) && /clear: work === 0,/.test(menu));
  const home = readFileSync('lib/home-queue.ts', 'utf8');
  for (const g of ['overdue', 'dueToday', 'stipDue: stip', 'expiring']) assert.ok(home.includes(g), `Home lists ${g}`);
  // Not Collections' work (owner, Nov 2026): a paid case is never flagged to close; a missing SSN or DOB is Compliance's.
  for (const g of ['paid.length', 'missingId.length']) assert.ok(!home.includes(g) && !today.includes(g), `Home and Today do not list ${g}`);
  assert.ok(/casesToday\(seen, s, today\)/.test(home) && /caseAsSeen\(c, /.test(home), 'Home counts the cases as the person may see them');
  n++; console.log('ok Today, the menu and Home count open cases one way, and every NTQ stage opens what it counts');
})();

// One money format (PAY-01): the portal's fmtMoney, cents and brackets; the legacy helpers are gone.
(() => {
  const { money } = collectionsLib;
  assert.equal(money(1234.5), '$1,234.50');
  assert.equal(money(-12), '($12.00)');
  assert.equal(money(0), '$0.00');
  const fmt = readFileSync('lib/format.ts', 'utf8');
  assert.ok(!/export const (money|money0|shortDate)\b/.test(fmt), 'lib/format no longer formats money or dates');
  for (const f of ['lib/actions.ts', 'lib/collections.ts', 'app/payroll/runs/[id]/packet/zip/route.ts']) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!/import \{[^}]*\b(money|shortDate)\b[^}]*\} from '@\/lib\/format'/.test(s), f);
    assert.ok(/from '@\/components\/ui\/format'/.test(s), f);
  }
  n++; console.log('ok money is said one way: cents, and brackets below zero');
})();

// COL-01: the NTQ confirmation says the fee it posts, and nothing is written without it, against
// the suggestion too (until Nov 2026 a reason was asked and the NTQ approved with no confirmation).
(() => {
  const review = readFileSync('app/collections/review/ReviewTable.tsx', 'utf8');
  assert.ok(/confirmLabel=\{sure\.d === 'ntq' \? `Issue the NTQ and post \$\{fmtMoney\(ntqFee\)\}`/.test(review));
  assert.ok(/posts the \$\{fmtMoney\(ntqFee\)\} NTQ fee/.test(review));
  const choose = review.slice(review.indexOf('const choose = async'), review.indexOf('const undo = async'));
  const decides = [...choose.matchAll(/decide\(r\.id, d\b/g)].map((m) => m.index!);
  assert.equal(decides.length, 2, 'two ways to decide NTQ or intake');
  for (const at of decides) assert.ok(choose.lastIndexOf('confirmWrite(r, d)', at) >= 0 && choose.lastIndexOf('confirmWrite(r, d)', at) > choose.lastIndexOf('if (d === \'skip\')', at), 'each is confirmed first');
  assert.ok(/ntqFee=\{Number\(s\.ntq_fee\)\}/.test(readFileSync('app/collections/review/page.tsx', 'utf8')));
  assert.ok(/<AddTenant ntqFee=\{fee\} \/>/.test(readFileSync('app/collections/layout.tsx', 'utf8')));
  n++; console.log('ok an NTQ is confirmed with its fee before anything is written, whatever the suggestion');
})();

{
  /* A part of NTQ and legal cases set to None is hidden in the data, not only on screen (owner, Nov 2026). */
  const c = { id: 'c1', name: 'T', balance_at_ntq: 1200, owed_now: 900, rent: 1500, auto: { ssn: false, dob: true, rm_stage: 'Notice', paid_since_ntq: 300 } };
  const all = { 'collections.cases.balances': 'view', 'collections.cases.identity': 'edit', 'collections.cases.calls': 'view' };
  assert.deepEqual(caseAsSeen(c, all), c, 'everything held: unchanged');
  const noBal: any = caseAsSeen(c, { ...all, 'collections.cases.balances': 'none' });
  assert.equal(noBal.owed_now, null); assert.equal(noBal.balance_at_ntq, null); assert.equal(noBal.rent, null);
  assert.equal(noBal.auto.paid_since_ntq, null);
  assert.deepEqual(noBal.__hidden, { balances: true }, 'said as Hidden, never $0.00');
  const noId: any = caseAsSeen(c, { ...all, 'collections.cases.identity': 'none' });
  assert.ok(!('ssn' in noId.auto) && !('dob' in noId.auto), 'whether SSN and DOB are on file never reaches them');
  assert.equal(noId.auto.rm_stage, 'Notice');
  assert.equal(collectionsLib.casesToday([{ ...noId, status: 'open', approved_on: '2026-11-01' }] as any, S, '2026-11-17').missingId.length, 0,
    'nor do the "missing SSN or date of birth" items');
  // Typed notes go with Notes and calls.
  const ev = [{ kind: 'note', text: 'x' }, { kind: 'approved', text: 'y' }];
  assert.equal(eventsAsSeen(ev, all).length, 2);
  assert.deepEqual(eventsAsSeen(ev, { ...all, 'collections.cases.calls': 'none' }).map((e) => e.kind), ['approved']);
  n++; console.log('ok a case part set to None (balances, tenant identity, notes) is taken off before it reaches the page');
}
// A batch of served NTQs is read in parts: the 61 one-page notices of Oct 2026 in one call ran past
// the answer's length, came back cut off, and the whole batch failed to read.
t('a batch of served NTQs is read in parts, and a notice across two parts stays whole', () => {
  assert.equal(PART_PAGES, 15);
  assert.deepEqual(partsOf(61), [{ from: 1, to: 15 }, { from: 16, to: 30 }, { from: 31, to: 45 }, { from: 46, to: 60 }, { from: 61, to: 61 }]);
  assert.deepEqual(partsOf(15), [{ from: 1, to: 15 }]);
  assert.deepEqual(partsOf(1), [{ from: 1, to: 1 }]);
  const g = (pages: number[], over: any = {}) => ({ pages, tenant_name: 'A', address: '1 Main St', served_on: null, quit_on: null,
    is_ntq: true, signed: true, marshal_return: false, notarized: false, problems: '', continues_previous: false, ...over });
  // The notice on page 15 has its return of service on page 16, the next part's first page.
  const out = joinParts([
    { from: 1, groups: [g([1, 2]), g([3, 15], { tenant_name: 'B' })] },
    { from: 16, groups: [g([16], { continues_previous: true, is_ntq: false, tenant_name: null, served_on: '2026-10-16', marshal_return: true }), g([17], { tenant_name: 'C' })] },
  ]);
  assert.deepEqual(out.map((x) => x.pages), [[1, 2], [3, 15, 16], [17]]);
  assert.equal(out[1].tenant_name, 'B');
  assert.equal(out[1].served_on, '2026-10-16');
  assert.equal(out[1].marshal_return, true);
  assert.ok(!('continues_previous' in out[1]));
  // "Carries on" is honoured only for the group on the part's first page, and only after a notice.
  const loose = joinParts([
    { from: 1, groups: [g([1], { is_ntq: false })] },
    { from: 16, groups: [g([16], { continues_previous: true }), g([17], { continues_previous: true })] },
  ]);
  assert.deepEqual(loose.map((x) => x.pages), [[1], [16], [17]]);
});

// A batch never adds a second served NTQ to a case that has one uploaded (owner, Nov 2026).
t('a case with a served NTQ already uploaded is skipped by a batch; the search finds cases by name, property and unit', () => {
  assert.equal(servedFileOn({ signed_ntq: { path: 'c1/served-1.pdf', uploaded_on: '2026-11-03' } }), '2026-11-03');
  assert.equal(servedFileOn({ signed_ntq: { path: 'c1/served-1.pdf' } }), '');
  assert.equal(servedFileOn({ signed_ntq: null }), null);
  assert.equal(servedFileOn({}), null);
  // Read as served from Rent Manager only, with no file on the case: still open to an upload.
  assert.equal(servedFileOn({ signed_ntq: { ok: true, source: 'rm' } }), null);
  const c = { name: 'Robin Mayle', property_short: '30 Forest', unit: 'C8' };
  assert.ok(caseMatchesSearch(c, 'mayle'));
  assert.ok(caseMatchesSearch(c, 'forest c8'));
  assert.ok(caseMatchesSearch(c, '30 Forest #C8'));
  assert.ok(caseMatchesSearch(c, '  '));
  assert.ok(!caseMatchesSearch(c, 'forest b10'));
  assert.ok(!caseMatchesSearch({ name: null, property_short: null, unit: null }, 'x'));
});

/* ------------------------------------------------- owner's changes, Nov 19 2026 */

t('court days: Connecticut legal holidays are not counted, like weekends', () => {
  const h = collectionsLib.courtHolidays(2026);
  for (const d of ['2026-01-01', '2026-01-19', '2026-02-12', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19',
    '2026-07-03', '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26', '2026-12-25']) assert.ok(h.has(d), d);
  assert.ok(!h.has('2026-07-04'));                                   // a Saturday: kept the Friday before
  assert.ok(collectionsLib.courtHolidays(2027).has('2027-03-26'));   // Good Friday 2027
  assert.ok(collectionsLib.courtHolidays(2027).has('2027-12-24'));   // Christmas on a Saturday: kept Friday
  assert.ok(collectionsLib.courtHolidays(2021).has('2021-12-31'));   // New Year's 2022 on a Saturday: kept Dec 31
  assert.equal(addWorkdays('2026-11-25', 1), '2026-11-27');          // Thanksgiving is not a day waited
  assert.equal(addWorkdays('2026-11-10', 1), '2026-11-12');          // nor Veterans' Day
  assert.equal(addWorkdays('2026-11-06', 2), '2026-11-10');          // an ordinary weekend, as before
});

t('court: after the return date, 3 business days with no appearance, 6 with one', () => {
  const f = (ct: any) => followUp('x', ct, null).date;
  assert.equal(f({ filed_on: 'a', return_on: '2027-01-12' }), '2027-01-15');                   // not known yet: 3
  assert.equal(f({ filed_on: 'a', return_on: '2027-01-12', appeared: 'no' }), '2027-01-15');   // no appearance: 3
  assert.equal(f({ filed_on: 'a', return_on: '2027-01-12', appeared: 'yes' }), '2027-01-21');  // appearance: 6 (MLK Day not counted)
});

t('court: a default judgment denied goes back to filing, with a new filing date', () => {
  const sent = '2026-10-01';
  let ct: any = { filed_on: '2026-10-05', return_on: '2026-10-15', appeared: 'no', court_on: '2026-10-20', affidavit: 'yes' };
  const st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(st.key, 'default_judgment');
  const ch = st.choices!.find((x) => x.v === 'denied')!;
  assert.ok(ch.why && ch.why.options.includes('Wrong names'));
  ct = applyCourtStep(ct, st, 'denied', '2026-10-27', undefined, 'Wrong names').court;
  assert.equal(ct.court_on, undefined); assert.equal(ct.default_denied_on, '2026-10-27');
  assert.deepEqual(ct.default_denials, [{ filed_on: '2026-10-20', denied_on: '2026-10-27', why: 'Wrong names' }]);
  assert.equal(courtStatus(sent, ct, null), 'Default denied');
  assert.equal(followUp(sent, ct, null).date, '2026-10-30');          // three business days to re-file
  const again = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(again.key, 'default_filed'); assert.match(again.title, /Re-file/);
  assert.deepEqual(escalation({ sent_attorney_on: sent, court: ct }).stage, ['default', 'court']);
  ct = applyCourtStep(ct, again, null, '2026-11-02', true).court;
  assert.equal(ct.court_on, '2026-11-02'); assert.equal(ct.default_denied_on, undefined);
  assert.equal(courtStep({ sent_attorney_on: sent, court: ct }).key, 'default_judgment');
  assert.equal(ct.default_denials.length, 1);                          // the denial stays on the record
});

t('court: an objection denied with a 14-day stay — no eviction before it, not late until it passes', () => {
  const sent = '2026-10-01';
  const base = { filed_on: '2026-10-05', return_on: '2026-10-15', appeared: 'no', court_on: '2026-10-20', judgment_on: '2026-10-24', stipulation: 'no', execution_on: '2026-11-03' };
  let ct: any = fileMotion(base, '2026-11-10', 'Objection to execution').court;
  const st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.ok(st.choices!.some((x) => x.v === 'stay'));
  ct = applyCourtStep(ct, st, 'stay', '2026-11-10').court;
  assert.equal(ct.stay_until, '2026-11-24');
  const next = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(next.key, 'eviction_date'); assert.equal(next.date?.min, '2026-11-25');  // the day after the 14 days
  assert.equal(followUp(sent, ct, null).date, '2026-11-24');          // the stay's last day
  const c: CaseRow = { ...blank, sent_attorney_on: sent, court: ct };
  assert.equal(nextStep(c, S, '2026-11-20').late, false);
  assert.equal(nextStep(c, S, '2026-11-24').late, false);              // its last day: not late
  assert.equal(nextStep(c, S, '2026-11-25').late, true);               // the day after: late, to say it can go ahead
  assert.match(nextStep(c, S, '2026-11-20').text, /go ahead from Nov 25/);
});

t('court: filed for execution, then obtained; Rent Manager stages follow', () => {
  const sent = '2026-10-01';
  let ct: any = { filed_on: '2026-10-05', return_on: '2026-10-15', appeared: 'no', court_on: '2026-10-20', judgment_on: '2026-10-26', stipulation: 'no' };
  let st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(st.key, 'execution');
  ct = applyCourtStep(ct, st, 'filed', '2026-11-03').court;
  assert.equal(courtStatus(sent, ct, null), 'Filed for execution');
  assert.equal(followUp(sent, ct, null).date, '2026-11-06');
  assert.deepEqual(escalation({ sent_attorney_on: sent, court: ct }).stage, ['filed for execution', 'post court']);
  st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(st.key, 'execution'); assert.ok(!st.choices && st.date);
  ct = applyCourtStep(ct, st, null, '2026-11-09').court;
  assert.equal(ct.execution_on, '2026-11-09');
  assert.deepEqual(escalation({ sent_attorney_on: sent, court: ct }).stage, ['obtained execution', 'post court']);
  // Every step has a stage that also exists in the three-stage locations (Notice, Court, Post Court).
  for (const k of [{ filed_on: 'a' }, { court_on: 'a', appeared: 'yes' }, { judgment_on: 'a', stipulation: 'yes' }, { noncompliance_on: 'a' }])
    assert.ok(/court/.test(escalation({ court: k }).stage!.slice(-1)[0]));
  assert.deepEqual(NTQ_STAGE.slice(-1), ['notice']);
});

t('stipulation: a new one after a non-compliance only through an objection and its court date; the earlier round is kept', () => {
  const sent = '2026-10-01';
  let ct: any = { filed_on: 'a', return_on: 'b', appeared: 'yes', court_on: '2026-10-20', judgment_on: '2026-10-20', stipulation: 'yes', noncompliance_on: '2026-11-10' };
  let st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(st.key, 'execution');
  // Never a new stipulation straight at the execution (owner, Dec 7 2026).
  assert.ok(!st.choices!.some((x) => x.stip));
  const ob = st.choices!.find((x) => x.v === 'objection')!;
  assert.ok(ob.date && !ob.stip && !ob.close);
  ct = applyCourtStep(ct, st, 'objection', '2026-11-18').court;
  assert.equal(ct.motion_open, 'yes'); assert.equal(ct.motion_on, '2026-11-18'); assert.equal(ct.motion_kind, 'Objection to the non-compliance');
  st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.equal(st.key, 'motion_result');
  assert.ok(st.choices!.find((x) => x.v === 'stip')!.stip);
  ct = applyCourtStep(ct, st, 'stip', '2026-11-18').court;
  assert.equal(ct.noncompliance_on, undefined); assert.equal(ct.judgment_on, '2026-11-18'); assert.equal(ct.stipulation, 'yes');
  assert.equal(ct.rounds.length, 1); assert.equal(ct.rounds[0].noncompliance_on, '2026-11-10');
  assert.equal(stageOf({ ...blank, sent_attorney_on: sent, court: ct }, S, '2026-11-19'), 'stipulation');
  // On a judgment with no stipulation, it is an objection to execution.
  const j: any = { filed_on: 'a', return_on: 'b', appeared: 'no', court_on: 'c', judgment_on: '2026-10-26', stipulation: 'no' };
  assert.equal(applyCourtStep(j, courtStep({ sent_attorney_on: sent, court: j }), 'objection', '2026-11-20').court.motion_kind, 'Objection to execution');
});

t('judgment kept after paying in full: open six months, rent checked on the 11th', () => {
  const sent = '2026-10-01';
  let ct: any = { filed_on: 'a', return_on: 'b', appeared: 'no', court_on: 'c', judgment_on: '2026-11-02', stipulation: 'no' };
  const st = courtStep({ sent_attorney_on: sent, court: ct });
  assert.ok(st.choices!.some((x) => x.v === 'paid_keep' && !x.close));
  ct = applyCourtStep(ct, st, 'paid_keep', '2026-11-12').court;
  assert.deepEqual(ct.paid_hold, { paid_on: '2026-11-12', until: '2027-05-02', from: 'execution' });
  assert.equal(courtStatus(sent, ct, null), 'Judgment kept');
  assert.equal(followUp(sent, ct, null).date, '2026-12-11');
  assert.equal(followUp(sent, { ...ct, paid_hold: { ...ct.paid_hold, checked_on: '2027-04-11' } }, null).date, '2027-05-02'); // the end, not past it
  assert.equal(courtStep({ sent_attorney_on: sent, court: ct }).key, 'judgment_kept');
  const missed = applyCourtStep(ct, courtStep({ sent_attorney_on: sent, court: ct }), 'missed', null).court;
  assert.equal(missed.paid_hold, undefined);
  assert.equal(courtStep({ sent_attorney_on: sent, court: missed }).key, 'execution');   // straight on, same judgment
  // A stipulation paid off is kept the same way, and its payments are no longer the next step.
  const stip: any = { judgment_on: '2026-11-02', stipulation: 'yes', paid_hold: { paid_on: '2026-11-12', until: '2027-05-02' } };
  assert.equal(stageOf({ ...blank, sent_attorney_on: sent, court: stip }, S, '2026-11-19'), 'in_court');
  assert.equal(collectionsLib.judgmentGoodUntil('2026-08-31'), '2027-02-28');
});

t('on hold: not late while held, nor when it comes back', () => {
  // At the quit-day review, held a week past the quit date.
  const c: CaseRow = { ...blank, issued_on: '2026-10-15', served_on: '2026-10-16', quit_on: '2026-11-18', hold_until: '2026-12-01' };
  assert.equal(stageOf(c, S, '2026-11-25'), 'on_hold');
  const back = nextStep(c, S, '2026-12-01');
  assert.equal(back.due, '2026-12-01'); assert.equal(back.late, false);
  assert.equal(nextStep(c, S, '2026-12-03').late, false);              // the step's own two days of grace, from the day back
  assert.equal(nextStep(c, S, '2026-12-04').late, true);
  assert.equal(nextStep({ ...c, hold_until: null }, S, '2026-12-01').late, true);   // without the hold it was late
  // In court: the follow-up is the day the hold ends.
  const ct = { filed_on: '2026-11-02' };
  assert.equal(followUp('2026-10-30', ct, null, '2026-11-20').date, '2026-11-20');
  assert.equal(followUp('2026-10-30', ct, null, '2026-11-20').held, '2026-11-20');
  assert.equal(followUp('2026-10-30', ct, null, '2026-11-01').date, '2026-11-04');  // an old hold changes nothing
});

t('paid after the NTQ: back on the 11th of next month', () => {
  assert.equal(collectionsLib.recheckOn11th('2026-12-20'), '2027-01-11');
  assert.equal(collectionsLib.recheckOn11th('2026-12-01'), '2027-01-11');
  assert.equal(collectionsLib.recheckOn11th('2026-01-31'), '2026-02-11');
  const c: CaseRow = { ...blank, issued_on: '2026-11-16', served_on: '2026-11-17', quit_on: '2026-12-20', hold_until: '2027-01-11',
    checks: { paid_recheck: { until: '2027-01-11' } } };
  assert.equal(stageOf(c, S, '2026-12-21'), 'on_hold');
  const n = nextStep(c, S, '2027-01-11');
  assert.equal(n.due, '2027-01-11'); assert.equal(n.late, false); assert.match(n.text, /Recheck the balance/);
});

t('closing at the normal end needs no reason; anything else does', () => {
  const r = collectionsLib.closeReason;
  assert.equal(r({ sent_attorney_on: '2026-10-01' }, 'evicted'), null);
  assert.equal(r({ sent_attorney_on: '2026-10-01' }, 'moved_out'), null);
  assert.ok(r({ sent_attorney_on: null }, 'evicted'));
  assert.equal(r({ sent_attorney_on: null, owed_now: 0 }, 'paid'), null);
  assert.ok(r({ sent_attorney_on: null, owed_now: 120 }, 'paid'));
  assert.equal(r({ sent_attorney_on: 'x', stip: { payments: [{ due: 'a', paid: true }] } }, 'stipulation_done'), null);
  assert.ok(r({ sent_attorney_on: 'x', stip: { payments: [{ due: 'a', paid: false }] } }, 'stipulation_done'));
  assert.ok(r({ sent_attorney_on: 'x' }, 'withdrawn'));
  assert.ok(r({ sent_attorney_on: 'x' }, 'other'));
});

t('the morning email lists NTQ, legal and stipulation cases apart', () => {
  assert.equal(collectionsLib.digestGroup({ sent_attorney_on: null }, 'quit_review'), 'ntq');
  assert.equal(collectionsLib.digestGroup({ sent_attorney_on: 'x' }, 'in_court'), 'legal');
  assert.equal(collectionsLib.digestGroup({ sent_attorney_on: 'x' }, 'stipulation'), 'stip');
});

t('letters by town: the marshal serves by town', () => {
  assert.equal(collectionsLib.cityOf('7 Alden Street Unit C4, Hartford, CT 06106'), 'Hartford');
  assert.equal(collectionsLib.cityOf('12 Main St, Apt 3, Waterbury, CT 06702'), 'Waterbury');
  assert.equal(collectionsLib.cityOf('12 Main St, Hamden'), 'Hamden');
  assert.equal(collectionsLib.cityOf(''), '');
});

t('bulk: only steps that need just a date (and one shared reason)', () => {
  assert.deepEqual(Object.keys(collectionsLib.BULK_STEPS).sort(), ['at_marshal', 'intake', 'issued', 'pre_quit']);
  assert.ok(collectionsLib.BULK_STEPS.at_marshal!.note);
  assert.ok(!collectionsLib.BULK_STEPS.issued!.note);
});

t('late fees since the NTQ: credit Rent Manager applied by itself does not keep one', () => {
  // The Nov 2026 test: late fee Nov 20 after a Nov 17 NTQ, covered by credit left from a Nov 3 payment.
  assert.equal(keepsLateFee({ AmountAllocated: 50, Allocations: [{ Amount: 50, AllocationType: 'PrepayAllocation' }] }), false);
  assert.equal(keepsLateFee({ AmountAllocated: 0, Allocations: [] }), false);
  assert.equal(keepsLateFee({ AmountAllocated: 50, Allocations: [{ Amount: 50, AllocationType: 'PaymentAllocation' }] }), true);
  assert.equal(keepsLateFee({ AmountAllocated: 50 }), true);           // allocated by what, unknown: left for a person
});

t('no calls flagged for a tenant who owes nothing', () => {
  const none = auditOutreach([], 0);
  assert.equal(none.ok, true); assert.deepEqual(none.missing, []); assert.equal(none.notNeeded, true);
  assert.equal(auditOutreach([], 250).ok, false);                      // owing: still flagged
  assert.equal(auditOutreach([]).ok, false);                           // balance unknown: flagged, as before
  const c: CaseRow = { ...blank, issued_on: '2026-10-15', served_on: '2026-10-16', quit_on: '2026-11-20' } as any;
  assert.match(nextStep({ ...c, owed_now: 0 } as any, S, '2026-11-17').text, /No calls needed/);
  assert.equal(nextStep({ ...c, owed_now: 0 } as any, S, '2026-11-19').late, false);
});

t('a date turns late only after it passes', () => {
  const c: CaseRow = { ...blank, issued_on: '2026-10-15', served_on: '2026-10-16', quit_on: '2026-11-20' };
  assert.equal(nextStep(c, S, '2026-11-17').late, false);              // the call list's own day
  assert.equal(nextStep(c, S, '2026-11-18').late, true);               // the day after, still not sent
  const prep: CaseRow = { ...c, checks: { attorney_go: { done: true } } };
  const exp = expiresOn(prep.served_on, S)!;
  const n = nextStep(prep, S, addDays(exp, -14));
  assert.equal(n.due, addDays(exp, -14)); assert.equal(n.late, false);
  assert.equal(nextStep(prep, S, addDays(exp, -13)).late, true);
});

t('the attorney gets the newest signed lease and the renewals since it', () => {
  const f = (name: string, date: string) => ({ id: date.length + name.length, name, note: '', date, match: true });
  const files = [f('Lease 2022.pdf', '2022-03-01'), f('Signed lease.pdf', '2024-03-01'), f('Renewal 2023.pdf', '2023-03-01'), f('Lease renewal 2025.pdf', '2025-03-01')];
  assert.deepEqual(leaseFilesFor(files).map((x) => x.name), ['Signed lease.pdf', 'Lease renewal 2025.pdf']);
  assert.deepEqual(leaseFilesFor([]), []);
});

t('a stipulation payment caught up late counts: money goes to the oldest payment first', () => {
  const { matchStipPayments } = collectionsLib;
  // Audrey Lindell, 186-C03 (SBM): $2,290 due by Nov 10, $2,290 paid by Nov 12, from Rent Manager.
  const sched = [{ due: '2026-10-23', amount: 500 }, { due: '2026-10-30', amount: 645 }, { due: '2026-11-10', amount: 1145 },
    { due: '2026-11-30', amount: 1089 }, { due: '2026-12-10', amount: 1145 }];
  const pays = [['2026-10-21', 300], ['2026-10-22', 345], ['2026-10-30', 300], ['2026-11-04', 200], ['2026-11-07', 400], ['2026-11-12', 745]]
    .map(([date, amount]) => ({ date: date as string, amount: amount as number }));
  // On Oct 31 the Oct 30 payment is missed ($445 of $645 came in toward it).
  const oct31 = matchStipPayments(sched, pays, '2026-10-31', '2026-10-19').list;
  assert.deepEqual(oct31.slice(0, 2).map((p) => [p.paid, Boolean(p.late)]), [[true, false], [false, true]]);
  assert.equal(oct31[1].received, 445);
  // On Nov 11 she has caught up Oct 30 (paid late, Nov 4) but Nov 10 is missed: $400 of $1,145.
  const nov11 = matchStipPayments(oct31, pays, '2026-11-11', '2026-10-19').list;
  assert.deepEqual(nov11.slice(0, 3).map((p) => [p.paid, Boolean(p.late), Boolean(p.paid_late)]), [[true, false, false], [true, false, true], [false, true, false]]);
  assert.equal(nov11[1].paid_on, '2026-11-04'); assert.equal(nov11[2].received, 400);
  // Today: fully caught up. Nothing is missed; the two caught up show as paid late; Nov 30 is not yet judged.
  const now = matchStipPayments(nov11, pays, '2026-11-24', '2026-10-19');
  assert.deepEqual(now.list.slice(0, 4).map((p) => [Boolean(p.paid), Boolean(p.late), Boolean(p.paid_late)]),
    [[true, false, false], [true, false, true], [true, false, true], [false, false, false]]);
  assert.equal(now.list[2].paid_on, '2026-11-12');
  assert.deepEqual(now.changes.map((x) => [x.due, x.now]), [['2026-11-10', 'paid_late']]);
  // Run again: nothing changes, nothing is said twice.
  assert.equal(matchStipPayments(now.list, pays, '2026-11-24', '2026-10-19').changes.length, 0);
  // Kamal Bristow, 84-23: $1,100 of $1,145 on Nov 20, the $45 the morning of Nov 25. Checked on Nov 25 it is paid.
  const kb = matchStipPayments([{ due: '2026-11-20', amount: 1145, late: true, received: 1100 }, { due: '2026-11-27', amount: 1000 }],
    [{ date: '2026-11-20', amount: 1000 }, { date: '2026-11-20', amount: 100 }, { date: '2026-11-25', amount: 45 }], '2026-11-25', '2026-11-09');
  assert.equal(kb.list[0].paid, true); assert.equal(kb.list[0].paid_on, '2026-11-25'); assert.equal(kb.list[0].late, false);
  // A payment marked paid by hand stays paid and still uses its share of the money.
  const hand = matchStipPayments([{ due: '2026-10-23', amount: 500, paid: true, by: 'hand' as const }, { due: '2026-10-30', amount: 645 }],
    [{ date: '2026-10-29', amount: 645 }], '2026-11-24', '2026-10-19');
  assert.equal(hand.list[0].by, 'hand'); assert.equal(hand.list[1].paid, false); assert.equal(hand.list[1].received, 145);
  // No amount on the schedule: anything around its date counts.
  assert.equal(matchStipPayments([{ due: '2026-11-10' }], [{ date: '2026-11-09', amount: 1 }], '2026-11-24').list[0].paid, true);
});

t('a broken stipulation leaves the Stipulations tab; non-compliance and execution are filed together', () => {
  // Noelle Danforth, 212-A04: non-compliance Nov 18, no execution yet. It read "Stipulation".
  const nat = { judgment_on: '2026-09-29', stipulation: 'yes', noncompliance_on: '2026-11-18' };
  assert.equal(courtStatus('2026-08-01', nat, null), 'Non-compliance');
  const stip = { sent_attorney_on: '2026-08-01', court: { filed_on: 'a', return_on: 'b', appeared: 'yes', court_on: 'c', judgment_on: '2026-09-29', stipulation: 'yes' } };
  const step = courtStep(stip);
  assert.equal(step.key, 'stip');
  assert.ok(step.choices!.some((x) => x.v === 'promise' && x.hold));
  const broke = applyCourtStep(stip.court, step, 'broke', '2026-12-01').court;
  assert.equal(broke.noncompliance_on, '2026-12-01'); assert.equal(broke.execution_filed_on, '2026-12-01');
  assert.equal(courtStatus('x', broke, null), 'Filed for execution');
  assert.equal(escalation({ sent_attorney_on: 'x', court: broke }).stage![0], 'filed for execution');
  // The next question is when the execution was obtained, followed up like a non-compliance (6 business days).
  assert.equal(courtStep({ sent_attorney_on: 'x', court: broke }).key, 'execution');
  assert.equal(followUp('x', broke, null).date, addWorkdays('2026-12-01', 6));
});

t('the execution offers an appearance only to a tenant who never appeared (owner, Dec 7 2026)', () => {
  const offers = (ct: any) => courtStep({ sent_attorney_on: 'x', court: ct }).choices!.some((x) => x.v === 'appearance');
  const base = { filed_on: '2026-09-20', return_on: '2026-09-28', court_on: '2026-10-01', judgment_on: '2026-10-08' };
  assert.equal(offers({ ...base, appeared: 'no', stipulation: 'no' }), true);                   // defaulted: can still appear
  assert.equal(offers({ ...base, appeared: 'yes', stipulation: 'no' }), false);                 // appeared, then a judgment
  assert.equal(offers({ ...base, appeared: 'yes', stipulation: 'yes', noncompliance_on: '2026-11-10' }), false); // stipulation broken
  // Appeared in an earlier round (e.g. a late appearance, then a motion): still not asked again.
  assert.equal(offers({ ...base, appeared: 'no', stipulation: 'no', rounds: [{ appeared: 'yes', ended: 'x' }] }), false);
});

t('after a judgment the tenant can still appear; the judgment is kept in the record and the court date is asked next', () => {
  const ct = { filed_on: 'a', return_on: '2026-09-22', appeared: 'no', court_on: '2026-10-01', judgment_on: '2026-10-08', stipulation: 'no' };
  const step = courtStep({ sent_attorney_on: 'x', court: ct });
  assert.equal(step.key, 'execution');
  // The choice asks no date: what was typed there became the follow-up (owner, Dec 16 2026).
  assert.equal(step.choices!.find((x) => x.v === 'appearance')!.date, undefined);
  const r = applyCourtStep(ct, step, 'appearance', null).court;
  assert.equal(r.appeared, 'yes'); assert.equal(r.court_on, undefined); assert.equal(r.judgment_on, undefined);
  assert.equal(r.rounds.length, 1); assert.equal(r.rounds[0].judgment_on, '2026-10-08');
  assert.equal(courtStep({ sent_attorney_on: 'x', court: r }).key, 'court_date');
  // Until the court date is in, the follow-up counts from the return date.
  assert.equal(followUp('x', r, null).date, addWorkdays('2026-09-22', 6));
});

t('an appearance is always followed up from the return date, never from the day it is recorded (owner, Dec 16 2026)', () => {
  const base = { filed_on: '2026-11-23', return_on: '2026-12-05' };
  // Before the appearance is known, then with one, then with none: all counted from the return date.
  assert.equal(followUp('2026-11-23', base, null).date, addWorkdays('2026-12-05', 3));
  assert.equal(followUp('2026-11-23', { ...base, appeared: 'yes' }, null).date, addWorkdays('2026-12-05', 6));
  assert.equal(followUp('2026-11-23', { ...base, appeared: 'no' }, null).date, addWorkdays('2026-12-05', 3));
  // Recording "yes" through the step gives the same date, whatever day it is recorded.
  const step = courtStep({ sent_attorney_on: '2026-11-23', court: base });
  assert.equal(step.key, 'appeared');
  const yesCt = applyCourtStep(base, step, 'yes', '2026-12-16').court;
  assert.equal(followUp('2026-11-23', yesCt, null).date, addWorkdays('2026-12-05', 6));
  // A late appearance after the default was filed: no date asked; the default's filing date goes with the round.
  const dflt = { ...base, appeared: 'no', court_on: '2026-12-10', affidavit: 'yes' };
  const ds = courtStep({ sent_attorney_on: '2026-11-23', court: dflt });
  assert.equal(ds.key, 'default_judgment');
  assert.equal(ds.choices!.find((x) => x.v === 'late_appearance')!.date, undefined);
  const late = applyCourtStep(dflt, ds, 'late_appearance', null).court;
  assert.equal(late.appeared, 'yes'); assert.equal(late.court_on, undefined); assert.equal(late.rounds[0].court_on, '2026-12-10');
  assert.equal(courtStep({ sent_attorney_on: '2026-11-23', court: late }).key, 'court_date');
  assert.equal(followUp('2026-11-23', late, null).date, addWorkdays('2026-12-05', 6));
});

t('an execution runs out after 30 days: the case says so and it can be re-filed', () => {
  const issued = addDays(collectionsLib.todayNY(), -27);
  const ct = { filed_on: 'a', return_on: 'a', appeared: 'no', court_on: 'a', judgment_on: 'a', stipulation: 'no', execution_filed_on: 'b', execution_on: issued };
  const step = courtStep({ sent_attorney_on: 'x', court: ct });
  assert.equal(step.key, 'eviction_date');
  assert.match(step.title, /re-file/);
  const set = applyCourtStep(ct, step, 'set', addDays(issued, 29)).court;
  assert.equal(set.eviction_on, addDays(issued, 29));
  const again = applyCourtStep(ct, step, 'refile', collectionsLib.todayNY()).court;
  assert.equal(again.execution_on, undefined); assert.equal(again.execution_filed_on, collectionsLib.todayNY());
  assert.equal(again.rounds[0].execution_on, issued);
  assert.equal(courtStatus('x', again, null), 'Filed for execution');
  // The follow-up never falls after five days before it runs out.
  assert.equal(followUp('x', { ...ct, execution_on: '2026-11-01', execution_wait: 60 }, null).date, addDays('2026-12-01', -5));
});

t('the lease for the attorney: newest signed lease; an ended one with the renewals after it; else renewals; else none', () => {
  const r = (id: number, date: string, kind: 'lease' | 'renewal' | 'other', end: string | null = null, signed = true) =>
    ({ id, date, name: `file ${id}`, kind, signed, start: null, end, summary: '' });
  const today = '2026-11-24';
  // A lease still running goes alone.
  assert.deepEqual(pickLeaseFiles([r(1, '2026-01-01', 'lease', '2026-12-31'), r(2, '2025-01-01', 'renewal')], today), { ids: [1], status: 'lease', text: pickLeaseFiles([r(1, '2026-01-01', 'lease', '2026-12-31')], today).text });
  // An ended lease goes with the renewals after it (oldest first); an unsigned lease is passed over.
  const ended = pickLeaseFiles([r(5, '2026-06-01', 'lease', '2027-05-31', false), r(4, '2025-03-01', 'renewal'), r(3, '2024-03-01', 'renewal'), r(2, '2023-03-01', 'lease', '2024-02-29'), r(1, '2022-01-01', 'renewal')], today);
  assert.deepEqual(ended.ids, [2, 3, 4]); assert.equal(ended.status, 'lease_renewals');
  // No lease at all: the renewals alone.
  assert.deepEqual(pickLeaseFiles([r(2, '2025-03-01', 'renewal'), r(1, '2024-03-01', 'renewal'), r(9, '2026-01-01', 'other')], today).ids, [1, 2]);
  // Neither: nothing, and the email can say so.
  const none = pickLeaseFiles([r(9, '2026-01-01', 'other')], today);
  assert.deepEqual(none.ids, []); assert.equal(none.status, 'none');
});

t('lease: every attachment on a note is a file; a note\'s pictures are read together', () => {
  // A note with seven photographed pages: FileID names only the last, HistoryAttachments lists them all (Dec 14 2026).
  const guid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const notes = [
    { HistoryID: 50, HistoryDate: '2026-12-02T14:06:59', Note: 'Signed lease pages', FileID: 107,
      HistoryAttachments: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ FileID: 100 + i, File: { Name: guid(i), Extension: '.jpg' } })) },
    { HistoryID: 40, HistoryDate: '2026-10-15T16:04:42', Note: '', FileID: 90, Attachment: { FileID: 90, Name: 'NTQ Letter', Extension: '.pdf' } },
    { HistoryID: 30, HistoryDate: '2026-10-01T10:00:00', Note: 'Called', FileID: -1, HistoryAttachments: [] },
    { HistoryID: 20, HistoryDate: '2024-01-01T10:00:00', Note: 'Lease and rider', FileID: 81,
      HistoryAttachments: [{ FileID: 80, File: { Name: 'Lease 2024', Extension: '.pdf' } }, { FileID: 81, File: { Name: 'Rider', Extension: '.pdf' } }] },
  ];
  const files = filesOfNotes(notes, /lease|renew/i);
  assert.equal(files.length, 7 + 1 + 2);
  const pages = files.filter((f) => f.noteId === 50);
  assert.deepEqual(pages.map((f) => f.id), [101, 102, 103, 104, 105, 106, 107]);
  // A file named by a random code takes the note's words, with its place on the note.
  assert.equal(pages[1].name, 'Signed lease pages (2 of 7)');
  assert.ok(pages.every((f) => f.match));
  assert.equal(files.find((f) => f.id === 90)?.name, 'NTQ Letter');
  assert.equal(files.find((f) => f.id === 80)?.name, 'Lease 2024 (1 of 2)');
  // An older note with only its FileID still counts.
  assert.equal(filesOfNotes([{ HistoryID: 9, HistoryDate: '2023-01-01', FileID: 5, Attachment: { FileID: 5, Name: 'x', Extension: '.pdf' } }], /x/).length, 1);
  // Since: only notes on or after the day.
  assert.deepEqual(filesOfNotes(notes, /x/, '2026-10-16').map((f) => f.noteId).filter((v, i, a) => a.indexOf(v) === i), [50]);
  // The seven pictures are one document; each PDF its own. Keys are by FileID, never a HistoryID.
  const docs = docsOf(files);
  assert.equal(docs.length, 1 + 1 + 2);
  const photo = docs.find((d) => d.files.length === 7)!;
  assert.ok(photo.key.startsWith('n50:'));
  assert.ok(docs.filter((d) => d.files.length === 1).every((d) => /^f\d+$/.test(d.key)));
  // A single picture on a note is read on its own.
  assert.equal(docsOf(filesOfNotes([{ HistoryID: 1, HistoryDate: '2026-01-01', FileID: 3, Attachment: { FileID: 3, Name: 'p', Extension: '.jpg' } }], /p/))[0].key, 'f3');
});

t('review: a hope is not a promise; a move-in this month is not a NTQ; a NTQ month runs on the 15th and the last Monday', () => {
  // Tavon Fenwick, 107-05: "may pay sometime next week, hopefully" is no promise.
  assert.deepEqual(findPromises('Tenant said he may pay sometime next week, hopefully', '2026-11-19'), []);
  assert.deepEqual(findPromises('Will try to pay $500 on Friday', '2026-11-19'), []);
  // Still promises: "will pay in 2 weeks" (860-05), and a payment in May.
  assert.equal(findPromises('Will pay in 2 weeks', '2026-11-10')[0]?.date, '2026-11-24');
  assert.equal(findPromises('will pay $500 on May 1', '2026-11-10')[0]?.amount, 500);
  // 34-B8 and 217-C7: moved in this month, a move-in balance on a promissory note.
  const r = recommend({ ...base16, movedIn: '2026-11-03' }, '2026-11-16');
  assert.equal(r.action, 'skip'); assert.match(r.reason, /^Moved in Nov 3/);
  assert.equal(recommend({ ...base16, movedIn: '2025-06-01' }, '2026-11-16').action, 'ntq');
});

t('Today: a held or paid case is not due, the served NTQ is due the day before the quit date, NTQ days are the 15th and the last Monday', () => {
  const { casesToday, isDecisionDay, lastMondayOf } = collectionsLib;
  const c: CaseRow = { ...blank, issued_on: '2026-10-15', served_on: '2026-10-16', quit_on: '2026-11-18' } as any;
  // Shayla Colfax, 100-307: paid, held to Dec 14. Not on Today at all.
  const held = casesToday([{ ...c, hold_until: '2026-12-14', owed_now: 0, auto: { paid: true } } as any], S, '2026-11-25');
  assert.equal(held.needs, 0); assert.equal(held.dueToday.length, 0);
  // A missing SSN is not counted as Collections' work.
  assert.equal(casesToday([{ ...c, status: 'open', served_on: null, quit_on: '2026-12-20', sent_marshal_on: '2026-11-01', auto: { ssn: false } } as any], S, '2026-11-25').needs, 0);
  // The served NTQ: due the day before the quit date, not a week after the marshal.
  const m: CaseRow = { ...blank, issued_on: '2026-11-01', sent_marshal_on: '2026-11-01', quit_on: '2026-12-05' } as any;
  assert.equal(nextStep(m, S, '2026-11-20').due, '2026-12-04');
  // Three weeks after it went to the marshal it is not late (it was, from Nov 11, before).
  assert.equal(nextStep(m, S, '2026-11-22').late, false);
  assert.equal(stageOf(m, S, '2026-11-22'), 'at_marshal');
  // NTQ days in November 2026: Monday the 16th (the 15th is a Sunday) and Monday the 30th.
  assert.equal(lastMondayOf('2026-11-03'), '2026-11-30');
  assert.deepEqual(['2026-11-15', '2026-11-16', '2026-11-25', '2026-11-30'].map((d) => isDecisionDay(d, S)), [false, true, false, true]);
});

t('too low for the attorney: under $1,000 or a month\'s rent closes in the portal, the eviction at month end', () => {
  const { lowBalance, lowBalanceRmClose, closeReason } = collectionsLib;
  // Keira Colfax, 101-20: $686.35 owed.
  assert.equal(lowBalance({ owed_now: 686.35, rent: 1100 }), true);
  assert.equal(lowBalance({ owed_now: 1050, rent: 1300 }), true);     // over $1,000 but under a month's rent
  assert.equal(lowBalance({ owed_now: 2500, rent: 1300 }), false);
  assert.equal(closeReason({ sent_attorney_on: null, owed_now: 686.35, rent: 1100 }, 'low_balance'), null);
  assert.ok(closeReason({ sent_attorney_on: null, owed_now: 2500, rent: 1100 }, 'low_balance'));
  // The month's last weekday: Mon Nov 30 2026; Thu Dec 31 2026; Fri Jan 29 2027 (the 31st is a Sunday).
  assert.deepEqual(['2026-11-25', '2026-12-02', '2027-01-04'].map(lowBalanceRmClose), ['2026-11-30', '2026-12-31', '2027-01-29']);
});

t('an intake goes through the NTQ stages; the attorney issues and serves it, and files the summons 4 business days later', () => {
  const { fileReady, intakeSent } = collectionsLib;
  const i: CaseRow = { ...blank, intake: true, approved_on: '2026-11-02' } as any;
  // Filling out and sending the intake.
  assert.equal(stageOf(i, S, '2026-11-03'), 'intake');
  assert.match(nextStep(i, S, '2026-11-03').text, /intake/);
  // Sent: still at the intake, waiting for the date the attorney's NTQ went out.
  const sent = { ...i, checks: { intake_sent: { on: '2026-11-03' } } } as any;
  assert.equal(intakeSent(sent), '2026-11-03');
  assert.equal(stageOf(sent, S, '2026-11-05'), 'intake');
  assert.match(nextStep(sent, S, '2026-11-05').text, /attorney’s NTQ went out/);
  // The attorney's NTQ went out: with their marshal, waiting for the served date (no upload).
  const out = { ...sent, issued_on: '2026-11-06' };
  assert.equal(stageOf(out, S, '2026-11-08'), 'at_marshal');
  assert.match(nextStep(out, S, '2026-11-08').text, /served date from the attorney/);
  // Served: the same stages as a Nova NTQ, quit date from the served date, no served NTQ to upload.
  const served = { ...out, served_on: '2026-11-09', quit_on: quitDate({ ...out, served_on: '2026-11-09', quit_on: null } as any, S) };
  assert.equal(stageOf(served, S, '2026-11-10'), 'served');
  assert.equal(stageOf(served, S, served.quit_on!), 'quit_review');
  assert.equal(servedNtqMissing(served, 'quit_review'), false);
  // Its attorney file has no served-NTQ ticks.
  const ticks = Object.fromEntries(['ledger', 'lease', 'dob', 'ssn', 'late_removed', 'rent_to_uo', 'recurring_uo', 'late_off'].map((k) => [k, { done: true }]));
  assert.equal(fileReady({ ...served, checks: ticks }), true);
  assert.equal(fileReady({ ...served, intake: false, checks: ticks }), false);
  // With the attorney: the summons is followed up 6 business days on, not 2.
  assert.equal(followUp('2026-12-14', { file_extra_days: 4 }, null).date, addWorkdays('2026-12-14', 6));
  assert.equal(followUp('2026-12-14', {}, null).date, addWorkdays('2026-12-14', 2));
});

t('an intake NTQ never runs out in the portal: the attorney handles it', () => {
  const { ntqExpires, casesToday, paidUpPlan } = collectionsLib;
  const c = { ...blank, issued_on: '2026-09-01', served_on: '2026-09-02', quit_on: '2026-10-04' } as any;
  assert.ok(ntqExpires(c, S));
  assert.equal(ntqExpires({ ...c, intake: true }, S), null);
  // Not on "NTQs running out", and the attorney step has no "runs out" deadline.
  // The day the attorney file is due: a Nova NTQ shows as running out, an intake does not.
  const day = addDays(ntqExpires(c, S)!, -14);
  assert.equal(casesToday([{ ...c, checks: { attorney_go: { done: true } } }], S, day).expiring.length, 1);
  const intake = { ...c, intake: true, checks: { intake_sent: { on: '2026-08-30' } } };
  assert.equal(casesToday([intake], S, day).expiring.length, 0);
  assert.doesNotMatch(nextStep({ ...intake, checks: { ...intake.checks, attorney_go: { done: true } } }, S, day).text, /runs out/);
  // Paid after the NTQ: an intake waits for the 11th, never "close because it runs out".
  assert.equal(paidUpPlan({ ...intake }, S, day).kind, 'recheck');
});

t('paid up and back from the 11th: it can wait for the next 11th again', () => {
  const { paidUpChoices } = collectionsLib;
  // An intake never runs out, so the plan is always the next 11th.
  const c = { ...blank, intake: true, served_on: '2026-11-20', quit_on: '2026-11-29' } as any;
  // First time at the review: wait (primary), no close first.
  const first = paidUpChoices(c, S, '2026-11-30');
  assert.deepEqual(first, { wait: { kind: 'recheck', until: '2026-12-11' }, closeFirst: false });
  // Back on Dec 14 from the Dec 11 recheck, still nothing owed: close, or wait for Jan 11 (Dec 14 2026).
  const back = paidUpChoices({ ...c, checks: { paid_recheck: { until: '2026-12-11' } } }, S, '2026-12-14');
  assert.deepEqual(back, { wait: { kind: 'recheck', until: '2027-01-11' }, closeFirst: true });
  // Back from the week after the payment: only close.
  assert.deepEqual(paidUpChoices({ ...c, checks: { paid_close: { until: '2026-12-10' } } }, S, '2026-12-14'), { wait: null, closeFirst: true });
});

t('a stipulation payment marked paid but short is found short again (Christian Ambler, 34-B12)', () => {
  const { matchStipPayments } = collectionsLib;
  // As the earlier rule left it: Nov 10 "paid" with $2,365 received (October's late payment counted twice).
  const list = [{ due: '2026-09-15', amount: 2000, paid: true }, { due: '2026-10-10', amount: 1215, paid: true },
    { due: '2026-11-10', amount: 1215, paid: true, by: 'rm' as const, paid_on: '2026-11-10', received: 2365 }, { due: '2026-12-10', amount: 1215 }];
  const pays = [['2026-09-15', 1000], ['2026-09-15', 1000], ['2026-10-12', 1000], ['2026-10-12', 215], ['2026-11-10', 150], ['2026-11-10', 1000]]
    .map(([date, amount]) => ({ date: date as string, amount: amount as number }));
  const m = matchStipPayments(list, pays, '2026-11-26', '2026-09-15');
  // The sheet's ticks are judged from Rent Manager too: September paid, October paid late (the 12th);
  // November is $65 short: $1,150 of $1,215.
  assert.deepEqual([m.list[0].paid, m.list[0].paid_late, m.list[1].paid, m.list[1].paid_late, m.list[1].paid_on], [true, false, true, true, '2026-10-12']);
  assert.deepEqual([m.list[2].paid, m.list[2].late, m.list[2].received], [false, true, 1150]);
  assert.ok(m.changes.some((x) => x.due === '2026-11-10' && x.now === 'missed'));
  // The daily check reads every stipulation with a payment due, paid ones too, once a day.
  const src = readFileSync('lib/collections-stip.ts', 'utf8');
  assert.ok(/c\.stip\?\.checked_on !== today/.test(src) && !/!p\.paid && p\.due && p\.due </.test(src));
});

t('stipulation money goes to the oldest open installment, whenever it was paid (owner, Nov 26 2026)', () => {
  const { matchStipPayments, stipMoneyFrom } = collectionsLib;
  const pay = (l: Array<[string, number]>) => l.map(([date, amount]) => ({ date, amount }));
  // A sheet tick with no money behind it in Rent Manager is not kept: the money goes to it first,
  // so the next installment is the short one, not the sheet's.
  const sheet = [{ due: '2026-10-10', amount: 1000, paid: true }, { due: '2026-11-10', amount: 1000 }];
  const a = matchStipPayments(sheet, pay([['2026-11-09', 1000]]), '2026-11-20', '2026-10-01');
  assert.deepEqual([a.list[0].paid, a.list[0].paid_late, a.list[1].paid, a.list[1].received], [true, true, false, 0]);
  // A tick by hand stays, and still uses its share.
  const hand = [{ due: '2026-10-10', amount: 1000, paid: true, by: 'hand' as const }, { due: '2026-11-10', amount: 1000 }];
  const b = matchStipPayments(hand, pay([['2026-11-09', 1000]]), '2026-11-20', '2026-10-01');
  assert.deepEqual([b.list[0].by, b.list[1].paid, b.list[1].received], ['hand', false, 0]);
  // Paid early: a lump in September covers October and November in order, each paid on time.
  const c = matchStipPayments([{ due: '2026-10-10', amount: 500 }, { due: '2026-11-10', amount: 500 }], pay([['2026-09-20', 1000]]), '2026-11-20', '2026-09-18');
  assert.deepEqual(c.list.map((p) => [p.paid, p.paid_late, p.paid_on]), [[true, false, '2026-09-20'], [true, false, '2026-09-20']]);
  // An obtained date after the first installment (Owen Jarrett: 2027 typed for a 2026 schedule) counts
  // money from the first installment instead of none at all.
  assert.equal(stipMoneyFrom('2027-10-26', '2026-11-10', '2026-11-26'), '2026-11-07');
  assert.equal(stipMoneyFrom('2026-10-26', '2026-11-10', '2026-11-26'), '2026-10-23');
  assert.equal(stipMoneyFrom(null, '2026-11-10', '2026-11-26'), '2026-11-07');
});

t('an eviction date within three business days on a balance of $1,800 or less is on Today (owner, Nov 30 2026)', () => {
  const { lowBalanceEviction, workdaysBefore } = collectionsLib;
  // Eviction Friday Dec 4 2026: three business days before is Tuesday Dec 1.
  assert.equal(workdaysBefore('2026-12-04', 3), '2026-12-01');
  // Over a weekend: eviction Tuesday Dec 8 -> Thursday Dec 3.
  assert.equal(workdaysBefore('2026-12-08', 3), '2026-12-03');
  // Over Christmas (a court holiday): eviction Tuesday Dec 29 -> Wednesday Dec 23.
  assert.equal(workdaysBefore('2026-12-29', 3), '2026-12-23');
  const c = (owed: any, on = '2026-12-04') => ({ owed_now: owed, court: { eviction_on: on } });
  assert.equal(lowBalanceEviction(c(1800), '2026-11-30'), null);           // too early: Monday, four business days out
  assert.equal(lowBalanceEviction(c(1800), '2026-12-01'), '2026-12-04');   // three business days out
  assert.equal(lowBalanceEviction(c(1800), '2026-12-04'), '2026-12-04');   // the day itself
  assert.equal(lowBalanceEviction(c(1800), '2026-12-05'), null);           // after it
  assert.equal(lowBalanceEviction(c(1800.01), '2026-12-02'), null);        // over $1,800
  assert.equal(lowBalanceEviction(c(0), '2026-12-02'), '2026-12-04');      // nothing owed is low too
  assert.equal(lowBalanceEviction(c(null), '2026-12-02'), null);           // balance not known: not shown
  assert.equal(lowBalanceEviction({ owed_now: 500, court: {} }, '2026-12-02'), null); // no eviction date
  // On Today, counted in what needs a person.
  const base = { id: 'e1', name: 'Test Low', status: 'open', sent_attorney_on: '2026-09-01', owed_now: 1200, court: { eviction_on: '2026-12-04' } };
  const r = collectionsLib.casesToday([base as any], S, '2026-12-02');
  assert.equal(r.evictionLow.length, 1);
  assert.ok(r.needs >= 1);
  assert.equal(collectionsLib.casesToday([{ ...base, owed_now: 2500 } as any], S, '2026-12-02').evictionLow.length, 0);
});

t('the attorney email lists only the files to send, each with a preview (owner, Nov 30 2026)', () => {
  const src = readFileSync('components/collections/CaseExtras.tsx', 'utf8');
  assert.ok(/Other files on the tenant’s history/.test(src) && /\/api\/collections\/files\?case=/.test(src) && /'Preview'/.test(src));
  const route = readFileSync('app/api/collections/files/route.ts', 'utf8');
  // Checked before anything is read, and only a file on that case's own tenant (rmFileBytes checks ParentID).
  assert.ok(route.indexOf('refusal(') < route.indexOf('rmFileBytes(c'));
  // The check lives in the reader every module shares (Dec 15 2026): the note must be this person's.
  assert.ok(/historyFileBytes\(Number\(c\.location_id\), 'Tenant', Number\(c\.tenant_id\)/.test(readFileSync('lib/collections-emails.ts', 'utf8')));
  assert.ok(/Number\(n\.ParentID\) !== Number\(parentId\)/.test(readFileSync('lib/rm-history-files.ts', 'utf8')));
});

t('every module lists every file on a history note, not only its last (owner, Dec 14 2026; Leasing fixed Dec 15 2026)', () => {
  const shared = readFileSync('lib/rm-history-files.ts', 'utf8');
  assert.ok(/embeds: 'Attachment,HistoryAttachments\.File'/.test(shared));
  const leasing = readFileSync('lib/leasing-closing.ts', 'utf8');
  // Leasing reads the prospect's files through the shared reader, each file by its own id.
  assert.ok(/historyFiles\(location, 'Prospect', prospectId/.test(leasing) && /fileBytes\(location, prospectId, f\.note_id, f\.file_id\)/.test(leasing));
  assert.ok(!/FileID > 0|embeds: 'Attachment'[,}]/.test(leasing));
  // Two files on one note come back as two entries.
  const notes = [{ HistoryID: 7, HistoryDate: '2026-12-10T10:00:00', Note: 'signed lease', FileID: 2,
    Attachment: { FileID: 2, Name: 'page 2.pdf' },
    HistoryAttachments: [{ FileID: 1, File: { FileID: 1, Name: 'page 1.pdf' } }, { FileID: 2, File: { FileID: 2, Name: 'page 2.pdf' } }] }];
  assert.equal(filesOfNotes(notes as any, /lease/i).length, 2);
});

t('the NTQ register: lists offer only what has cases, portfolio and property filters, a refresh starts clean (owner, Nov 30 2026)', () => {
  // The table draws the filters; their logic is shared with the list beside a case (useNtqFilters, Dec 14 2026).
  const src = readFileSync('app/collections/cases/CasesTable.tsx', 'utf8') + readFileSync('app/collections/cases/useNtqFilters.ts', 'utf8');
  // Location, portfolio, group and property: the one property filter every module shares (Dec 15 2026).
  assert.ok(/<PropertyFilter foundation=\{foundation\}/.test(src) && /matchesPick\(foundation, r\.propertyId, pick\)/.test(src));
  const pf = readFileSync('components/ui/PropertyFilter.tsx', 'utf8');
  assert.ok(/label: 'Portfolio'/.test(pf) && /label: 'Property group'/.test(pf) && /label: 'Property'/.test(pf));
  // Stages with no cases are not offered (the chosen ones stay, to untick).
  assert.ok(/stages\.filter\(\(x\) => chosen\.includes\(x\.key\) \|\|/.test(src));
  // A refresh of the register takes the stage out of the address.
  assert.ok(/nav\?\.type === 'reload'/.test(src) && /router\.replace\('\/collections\/cases'\)/.test(src));
  const page = readFileSync('app/collections/cases/page.tsx', 'utf8') + readFileSync('lib/collections-registers.ts', 'utf8');
  // Every open case comes to the table (not only the chosen stage), so each stage can be counted.
  assert.ok(!/picked\.length === 1 && picked\[0\] === 'closed' \? Promise\.resolve/.test(page) && /count: 'exact', head: true/.test(page));
  // Portfolios and property groups from the portal's own groups, through the one property foundation, by
  // the case's property id (never its name: a Rent Manager rename lost a case its groups); never a hard-coded portfolio list.
  assert.ok(/loadPropertyFoundation\(sb\)/.test(page) && /c\.property_id \?\? propertyForRm/.test(page) && !/novaPortfolio/.test(page));
  const found = readFileSync('lib/property-foundation.ts', 'utf8');
  assert.ok(/g\.kind === 'portfolio'/.test(found));
  // No checkbox in the dropdown: a chosen line is highlighted with a small check.
  const msSrc = readFileSync('components/ui/MultiSelect.tsx', 'utf8');
  assert.ok(!/type="checkbox"/.test(msSrc) && /aria-pressed=\{on\}/.test(msSrc) && /name="check"/.test(msSrc));
  // The dropdown floats over the page, so a short table's clipping card cannot cut it off.
  const ms = readFileSync('components/ui/MultiSelect.tsx', 'utf8');
  assert.ok(/getBoundingClientRect/.test(ms) && /\.n-multi \.n-multi-list\.float \{ position: fixed;/.test(readFileSync('app/styles/system.css', 'utf8')));
});

t('the list beside a case is its own register, with that register\'s filters (owner, Dec 14 2026)', () => {
  const rail = readFileSync('app/collections/cases/[id]/CaseRegList.tsx', 'utf8');
  const view = readFileSync('app/collections/cases/[id]/CaseView.tsx', 'utf8');
  const screen = readFileSync('app/collections/cases/[id]/caseScreen.tsx', 'utf8');
  // No NTQ / Legal pills: an NTQ case lists NTQ cases, a legal case legal cases.
  assert.doesNotMatch(view, /label: 'NTQ' \}/);
  // Every legal case, read whole (readAll: Supabase stops at 1,000).
  assert.match(screen, /where === 'court'\s*\? readAll\(\(\) => sb\.from\('collections_cases_seen'\)\.select\(LEGAL_COLUMNS\)\.not\('sent_attorney_on', 'is', null\)/);
  assert.match(screen, /\.is\('sent_attorney_on', null\)/);
  // The same filters and the same kept keys as the list pages.
  assert.match(rail, /useNtqFilters\(rows, kept, stages, foundation\)/);
  assert.match(rail, /useSticky<LegalFilters>\('coll\.legal\.filters', LEGAL_START\)/);
  for (const l of ['Stage', 'Status']) assert.ok(rail.includes(`label="${l}"`), l);
  // Portfolio, property group and property: the shared property filter (Dec 15 2026).
  assert.ok(rail.includes('<PropertyFilter foundation={foundation} rows={f.placeRows}'));
  assert.ok(rail.includes('Closed too') && rail.includes("label: 'Overdue'") && rail.includes("label: 'Due today'"));
  // The legal list's location is the one property filter too, kept with the Legal cases page's (Dec 15 2026).
  assert.ok(rail.includes('<PropertyFilter foundation={foundation} rows={v.placeRows}') && rail.includes("usePropertyPick('coll.legal')"));
  const sheet = readFileSync('app/collections/court/CourtSheet.tsx', 'utf8');
  assert.match(sheet, /legalView\(enriched, f, \(r\) => matchesPick\(foundation, r\.property_id, place\)\)/);
  assert.ok(sheet.includes("usePropertyPick('coll.legal')") && !sheet.includes('aria-label="Location"'));
  // The filters' logic, shared: the legal view filters by tab, place, status, focus, closed and search.
  const { enrichLegal, legalView, LEGAL_START } = legalFiltersLib;
  const rows = enrichLegal([
    { id: 'a', name: 'Pat Example', status: 'open', sent_attorney_on: '2026-11-01', court: {}, location_name: 'North', property_id: 'north', unit: '1' },
    { id: 'b', name: 'Sam Example', status: 'closed', sent_attorney_on: '2026-10-01', court: {}, closed_on: '2026-11-20', location_name: 'South', property_id: 'south', unit: '2' },
  ], '2026-12-14');
  assert.deepEqual(legalView(rows, LEGAL_START).shown.map((r: any) => r.id), ['a']);
  assert.deepEqual(legalView(rows, { ...LEGAL_START, closed: true }).shown.map((r: any) => r.id).sort(), ['a', 'b']);
  const south = legalView(rows, { ...LEGAL_START, closed: true }, (r) => r.property_id === 'south');
  assert.deepEqual(south.shown.map((r: any) => r.id), ['b']);
  assert.deepEqual(south.placeRows, ['north', 'south'], 'the property filter counts what the tab leaves, before its own pick');
  assert.deepEqual(legalView(rows, { ...LEGAL_START, closed: true, q: 'pat' }).shown.map((r: any) => r.id), ['a']);
  assert.deepEqual(legalView(rows, { ...LEGAL_START, tab: 'stip' }).shown, []);
});

t('a stipulation case is never kept on its judgment; the close-out invoice is posted, edited, and removed only on an eviction (owner, Dec 1 2026)', () => {
  const base = { sent_attorney_on: '2026-09-01' };
  const stipCase = { ...base, court: { filed_on: '2026-09-05', return_on: '2026-09-20', appeared: 'yes', court_on: '2026-10-01', judgment_on: '2026-10-01', stipulation: 'yes' } };
  const kinds = (c: any) => (courtStep(c).choices ?? []).map((x: any) => x.v);
  // The stipulation step: paid in full closes the case as paid; no "keep the judgment".
  const st = courtStep(stipCase);
  assert.equal(st.key, 'stip');
  assert.ok(kinds(stipCase).includes('paid_close') && !kinds(stipCase).includes('paid_keep'));
  assert.equal((st.choices ?? []).find((x: any) => x.v === 'paid_close')?.close, 'paid');
  // After the non-compliance (execution step) and at the eviction: still closes, never kept.
  const nc = { ...base, court: { ...stipCase.court, noncompliance_on: '2026-11-01', execution_filed_on: '2026-11-01', execution_on: '2026-11-10' } };
  assert.ok(!kinds(nc).includes('paid_keep'));
  assert.ok(kinds({ ...base, court: { ...nc.court, eviction_on: '2026-12-15' } }).includes('paid_close'));
  // A judgment with no stipulation keeps its own choice (owner, Nov 2026).
  const judgment = { ...base, court: { filed_on: '2026-09-05', return_on: '2026-09-20', appeared: 'no', court_on: '2026-09-25', judgment_on: '2026-10-01', stipulation: 'no', execution_on: '2026-11-10', eviction_on: '2026-12-15' } };
  assert.ok(kinds(judgment).includes('paid_keep') && !kinds(judgment).includes('paid_close'));

  // The close-out invoice comes off the ledger only when the tenant is evicted after a non-compliance.
  const { evictedAfterStip } = collectionsLib;
  const withStip = { stip: { obtained_on: '2026-10-01' }, court: nc.court };
  assert.equal(evictedAfterStip(withStip, 'evicted'), true);
  assert.equal(evictedAfterStip(withStip, 'moved_out'), false);   // a move-out keeps the charge
  assert.equal(evictedAfterStip(withStip, 'paid'), false);        // paid in full: left as it is
  assert.equal(evictedAfterStip({ stip: null, court: judgment.court }, 'evicted'), false);   // no stipulation, no close-out
  // A non-compliance in an earlier round (then a new stipulation) still counts.
  assert.equal(evictedAfterStip({ stip: {}, court: { rounds: [{ noncompliance_on: '2026-11-01' }] } }, 'evicted'), true);
  assert.equal(evictedAfterStip({ stip: {}, court: {} }, 'evicted'), false);

  // The Rent Manager side: the location's own Legal Fee type, the office's comment, one charge edited not doubled.
  const w = readFileSync('lib/collections-rm-write.ts', 'utf8');
  assert.ok(/chargeDescs\.get\('legal fee'\)/.test(w) && /Comment: 'Stipulation - Close out invoice'/.test(w));
  assert.ok(/Comment,ct,close out/.test(w) && /close_out_edit/.test(w) && /AmountAllocated \?\? 0\) > 0/.test(w));
  const a = readFileSync('lib/collections-actions.ts', 'utf8');
  assert.ok(/evictedAfterStip\(c, act\.outcome\)/.test(a) && /w\.closeOutCharge\(coAmount, next\.end_on/.test(a));
  // Posting needs Write to Rent Manager, asked before anything is written.
  assert.ok(a.indexOf("refusal(sb, 'collections.write_rm', 'allow') ?? await refusal(sb, 'collections.cases.balances', 'view');\n        if (refusedRm)") > 0);
});

t('a final stay with no payments saves, and its step is the move-out date (owner, Dec 2026: 34-S417)', () => {
  const { nextStep, isFinalStay } = collectionsLib;
  const stipCase: any = { id: 'fs', status: 'open', sent_attorney_on: '2026-10-27', approved_on: '2026-09-24',
    court: { filed_on: '2026-10-27', return_on: '2026-11-07', appeared: 'yes', court_on: '2026-12-01', judgment_on: '2026-12-01', stipulation: 'yes' },
    stip: { obtained_on: '2026-12-01', final_stay: 'yes', end_on: '2026-12-15', payments: [] } };
  assert.equal(isFinalStay(stipCase.stip), true);
  const n = nextStep(stipCase, S, '2026-12-02');
  assert.equal(n.text, 'Final stay: moves out by Dec 15');
  assert.equal(n.due, '2026-12-15');
  assert.equal(n.late, false);
  assert.equal(nextStep(stipCase, S, '2026-12-16').late, true);
  // Not a final stay and no payments: still asks for the schedule.
  assert.equal(nextStep({ ...stipCase, stip: { ...stipCase.stip, final_stay: 'no' } }, S, '2026-12-02').text, 'Add the stipulation schedule');
  // The form: a final stay with its end date can be saved without payments; anything else still needs one.
  const form = readFileSync('components/collections/Stipulation.tsx', 'utf8');
  assert.ok(/d\.final_stay === 'yes' && \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(d\.end_on\)/.test(form));
});

t('an intake whose attorney already filed the summons goes on to Legal (owner, Dec 2026: Lorna Jessup, 50-N412)', () => {
  const a = readFileSync('lib/collections-actions.ts', 'utf8');
  const i = a.indexOf("case 'attorney_filed'");
  assert.ok(i > 0);
  const body = a.slice(i, a.indexOf("case 'to_intake'", i));
  assert.ok(/if \(!c\.intake\) return/.test(body) && /if \(c\.sent_attorney_on\) return/.test(body) && /filed_on: on/.test(body));
  // Handing to the attorney: it needs Send to the attorney, like the other hand-offs.
  assert.ok(/ATTORNEY_ACTS = new Set\(\[[^\]]*'attorney_filed'/.test(a));
  // With the summons recorded, the court card is at the return date.
  const ct = { filed_on: '2026-11-19' };
  assert.equal(courtStep({ sent_attorney_on: '2026-11-19', court: ct }).key, 'return');
});

t('undo puts back in Rent Manager what the close did there, from its own logged writes', () => {
  // A case with the attorney, closed as Evicted by mistake (Dec 2 2026): eviction closed,
  // late fees switched back on, the recurring rent put back, two notes.
  const plan = rmUndoPlan([
    { step: 'close_eviction', ok: true, response: [{ EvictionID: 3101, IsClosed: true, CloseDate: '2026-11-24T00:00:00' }] },
    { step: 'close_note', ok: true, response: [{ HistoryID: 1 }] },
    { step: 'recurring_back', ok: true, response: [{ RecurringChargeID: 7702, ChargeTypeID: 2 }] },
    { step: 'late_on', ok: true, response: [{ TenantID: 5501 }] },
    { step: 'restore_note', ok: true, response: [{ HistoryID: 2 }] },
  ]);
  assert.deepEqual(plan.reopen, { evictionId: 3101, closedOn: '2026-11-24' });
  assert.equal(plan.lateOff, true);
  assert.deepEqual(plan.recurringToUo, [7702]);
  assert.deepEqual(plan.byHand, []);
  assert.equal(rmUndoNeeded(plan), true);
});

t('undo leaves alone what the step did not change, or what failed', () => {
  // Late fees were already on and the recurring charge already rent: nothing written for them.
  const p = rmUndoPlan([{ step: 'close_eviction', ok: true, response: { EvictionID: 9, CloseDate: '2026-12-01T00:00:00' } }]);
  assert.equal(p.lateOff, false);
  assert.deepEqual(p.recurringToUo, []);
  assert.deepEqual(p.reopen, { evictionId: 9, closedOn: '2026-12-01' });
  // A close that Rent Manager refused closed nothing, so there is nothing to reopen.
  const failed = rmUndoPlan([{ step: 'close_eviction', ok: false, response: null }, { step: 'late_on', ok: false }]);
  assert.equal(rmUndoNeeded(failed), false);
  // A court step only moves the eviction: the undo writes nothing there (the step says what to set back).
  assert.equal(rmUndoNeeded(rmUndoPlan([{ step: 'stage', ok: true, response: [{ EvictionID: 9 }] }])), false);
  assert.equal(rmUndoNeeded(rmUndoPlan([])), false);
});

t('a close-out invoice the close took off is left for a person to post again', () => {
  const p = rmUndoPlan([
    { step: 'close_eviction', ok: true, response: [{ EvictionID: 5, CloseDate: '2026-12-01T00:00:00' }] },
    { step: 'close_out_removed', ok: true, path: 'Charges/88', response: null },
  ]);
  assert.equal(p.byHand.length, 1);
  assert.match(p.byHand[0], /close-out invoice/);
});

t('the ledger has every Rent Manager row, credits too, in Rent Manager’s order, and ties to its balance', () => {
  const rows = [
    // A deposit charged and credited on one day, entered together: Rent Manager's own order is kept.
    { ID: 272, TransactionType: 'Charge', TransactionDate: '2007-12-30T00:00:00', CreateDate: '2018-12-17T14:40:24', Description: 'Security Deposits', Amount: 750 },
    { ID: 108, TransactionType: 'Credit', TransactionDate: '2007-12-30T00:00:00', CreateDate: '2018-12-17T14:40:24', Description: 'Security Deposits', Comment: 'Security Deposit Credit', Amount: -750 },
    // A credit entered months later for an earlier date goes in at its date, not when it was keyed in.
    { ID: 9541, TransactionType: 'Charge', TransactionDate: '2022-06-01T00:00:00', CreateDate: '2022-06-01T01:07:13', Description: 'Rent Charge', Amount: 800 },
    { ID: 10701, TransactionType: 'Credit', TransactionDate: '2022-06-01T00:00:00', CreateDate: '2022-12-01T13:43:17', Description: 'Rent Credit', Comment: 'Due to fire', Amount: -293.33 },
    // On one day, the payment keyed in before the fee comes first.
    { ID: 47746, TransactionType: 'Charge', TransactionDate: '2026-08-26T00:00:00', CreateDate: '2026-08-26T10:50:09', Description: 'Application Fee', Amount: 50 },
    { ID: 33085, TransactionType: 'Payment', TransactionDate: '2026-08-26T00:00:00', CreateDate: '2026-08-26T10:49:52', Reference: 'EMO - 19-715486047', Description: 'Payment Received', Amount: -50 },
    // A payment can carry the same ID as a charge: both are kept.
    { ID: 9541, TransactionType: 'Payment', TransactionDate: '2022-06-06T00:00:00', CreateDate: '2022-06-06T10:33:12', Reference: 'ECK - ', Description: 'Payment Received', Comment: 'Paid By:  A  Payer', Amount: -800 },
    // The same row read twice counts once.
    { ID: 10701, TransactionType: 'Credit', TransactionDate: '2022-06-01T00:00:00', CreateDate: '2022-12-01T13:43:17', Description: 'Rent Credit', Comment: 'Due to fire', Amount: -293.33 },
  ];
  const l = rmLedger(rows, '-293.33');
  assert.deepEqual(l.lines.map((x) => x.key), ['Charge:272', 'Credit:108', 'Charge:9541', 'Credit:10701', 'Payment:9541', 'Payment:33085', 'Charge:47746']);
  assert.deepEqual(l.lines.map((x) => x.balance), [75000, 0, 80000, 50667, -29333, -34333, -29333]);
  assert.equal(l.balance, -29333);
  assert.equal(l.ties, true);
  assert.equal(l.lines[4].comment, 'Paid By: A Payer');
  assert.equal(l.lines[4].reference, 'ECK -');
  // Nothing is made to tie: a ledger that doesn't reach Rent Manager's balance says so.
  assert.equal(rmLedger(rows, 100).ties, false);
  assert.equal(rmLedger([], null).ties, true);
  // Integer cents all the way: no float drift over many small amounts.
  assert.equal(rmLedger(Array.from({ length: 30 }, (_, i) => ({ ID: i, TransactionType: 'Charge', TransactionDate: '2026-01-01', Amount: 0.1 }))).balance, 300);
});

t('the ledger prints dates and amounts as Rent Manager does', () => {
  assert.equal(rmDate('2026-12-02'), '12/02/26');
  assert.equal(rmAmount(283849), '2,838.49');
  assert.equal(rmAmount(-40000), '-400.00');
  assert.equal(rmAmount(0), '0.00');
  assert.equal(rmAmount(-66), '-0.66');
});

t('each email is copied to the people Setup lists for it, never twice and never to whom it already goes', () => {
  const cc = cleanCc({ attorney: ['ops@example.com', 'OPS@example.com', ' paralegal@example.com '], prequit: 'super@example.com; lead@example.com', bogus: ['x@example.com'] });
  assert.deepEqual(cc, { attorney: ['ops@example.com', 'paralegal@example.com'], prequit: ['super@example.com', 'lead@example.com'] });
  // The person sending a case's email is copied first; the attorney is not copied on their own email.
  assert.equal(ccFor(cc, 'attorney', 'counsel@example.com', ['me@example.com']), 'me@example.com, ops@example.com, paralegal@example.com');
  assert.equal(ccFor(cc, 'attorney', 'ops@example.com', ['OPS@example.com']), 'paralegal@example.com');
  // The call list already goes to the supervisor and the lead: nobody new to copy.
  assert.equal(ccFor(cc, 'prequit', 'super@example.com, lead@example.com'), undefined);
  assert.equal(ccFor(cc, 'digest', 'lead@example.com'), undefined);
  assert.equal(ccFor(null, 'review', 'lead@example.com', [null, '']), undefined);
  // A bad address is refused with words, not dropped; so is a list too long to be meant.
  assert.throws(() => cleanCc({ attorney: ['not an email'] }), /“not an email” is not an email address/);
  assert.throws(() => cleanCc({ attorney: ['ops@example'] }), /not an email address/);
  assert.throws(() => cleanCc({ review: Array.from({ length: CC_MAX + 1 }, (_, i) => `p${i}@example.com`) }), /at most/);
  assert.deepEqual(cleanCc(null), {});
  // Setup lists every email the portal sends, attorney and call list first.
  assert.deepEqual([...CC_KEYS].slice(0, 2), ['attorney', 'prequit']);
});

t('the SSN and date of birth show only on an open legal case at its return date, from the tenant’s own contact', () => {
  const at = (court: any, more: any = {}) => ({ status: 'open', sent_attorney_on: '2026-11-02', closed_on: null, court, ...more });
  assert.equal(identityOpen(at({ filed_on: '2026-11-10', return_on: '2026-11-24' })), true);
  assert.equal(identityOpen(at({ filed_on: '2026-11-10' })), false, 'filed, no return date yet');
  assert.equal(identityOpen(at({ return_on: '2026-11-24', court_on: '2026-12-08', appeared: 'yes' })), false, 'past the return date');
  assert.equal(identityOpen(at({ return_on: '2026-11-24' }, { status: 'closed', closed_on: '2026-12-01' })), false, 'closed');
  assert.equal(identityOpen(at({ return_on: '2026-11-24' }, { sent_attorney_on: null })), false, 'not with the attorney');
  assert.equal(identityOpen(null), false);
  // Invented numbers only.
  assert.equal(fmtSsn('000-12-3456'), '000-12-3456');
  assert.equal(fmtSsn('000123456'), '000-12-3456');
  assert.equal(fmtSsn('3456'), '3456');
  // Rent Manager masks it for a login not allowed the whole number: kept masked, and said so.
  assert.equal(fmtSsn('XXX-XX-3456'), 'XXX-XX-3456');
  assert.equal(fmtSsn('***-**-3456'), 'XXX-XX-3456');
  assert.equal(ssnMasked('XXX-XX-3456'), true);
  assert.equal(ssnMasked('3456'), true);
  assert.equal(ssnMasked('000-12-3456'), false);
  assert.equal(ssnMasked(null), false);
  // Copy both: one paste for the attorney, a missing one said plainly.
  assert.equal(identityText('Pat Example', { ssn: '000-12-3456', dob: '04/03/1980' }), 'Pat Example\nSSN: 000-12-3456\nDate of birth: 04/03/1980');
  assert.equal(identityText('Pat Example', { ssn: null, dob: '04/03/1980' }), 'Pat Example\nSSN: not in Rent Manager\nDate of birth: 04/03/1980');
  assert.equal(fmtSsn(''), null);
  assert.equal(fmtSsn(null), null);
  assert.equal(fmtDob('1980-04-03T00:00:00'), '04/03/1980');
  assert.equal(fmtDob(''), null);
  const contacts = [
    { ParentID: 77, ParentType: 'Tenant', IsPrimary: false, FederalTaxID: '000-99-9999', DateOfBirth: '1990-01-01T00:00:00' },
    { ContactID: 501, ParentID: 77, ParentType: 'Tenant', IsPrimary: true, FederalTaxID: '000-12-3456', DateOfBirth: '1980-04-03T00:00:00' },
    { ParentID: 77, ParentType: 'Prospect', IsPrimary: true, FederalTaxID: '000-11-1111' },
    { ParentID: 78, ParentType: 'Tenant', IsPrimary: true, FederalTaxID: '000-22-2222' },
  ];
  assert.deepEqual(identityFrom(contacts, 77), { ssn: '000-12-3456', dob: '04/03/1980', contactId: 501 });
  assert.deepEqual(identityFrom([], 77), { ssn: null, dob: null, contactId: null });
  // Everyone on the tenant, primary first; a contact moved out (not active), a prospect's or another tenant's is left off (Dec 14 2026).
  const many = [...contacts.map((x, i) => ({ ...x, FirstName: `Pat${i}`, LastName: 'Example' })),
    { ContactID: 502, ParentID: 77, ParentType: 'Tenant', IsPrimary: false, IsActive: false, FederalTaxID: '000-33-3333' },
    { ContactID: 503, ParentID: 77, ParentType: 'Tenant', IsPrimary: false, IsActive: true, FirstName: 'Sam', LastName: 'Example', DateOfBirth: '2020-09-08T00:00:00' }];
  const occ = occupantsFrom(many, 77);
  assert.deepEqual(occ.map((p) => [p.name, p.primary, p.ssn, p.dob]), [
    ['Pat1 Example', true, '000-12-3456', '04/03/1980'], ['Pat0 Example', false, '000-99-9999', '01/01/1990'], ['Sam Example', false, null, '09/08/2020']]);
  assert.equal(occ[0].contactId, 501);
  assert.equal(occupantsFrom([{ ContactID: 9, ParentID: 77, FederalTaxID: '' }], 77, 'Pat Example')[0].name, 'Pat Example');
  assert.equal(occupantsText([{ name: 'A', ssn: null, dob: null }, { name: 'B', ssn: '000-12-3456', dob: null }]),
    'A\nSSN: not in Rent Manager\nDate of birth: not in Rent Manager\n\nB\nSSN: 000-12-3456\nDate of birth: not in Rent Manager');
  // The whole SSN: Rent Manager's undocumented unmasked route (API Support, ticket 2762642, Dec 14 2026).
  // FederalTaxID is masked for every login, so loadIdentity must keep asking this route.
  assert.equal(unmaskedSsnPath(501), 'Contacts/501/RetrieveUnmaskedSSN');
  assert.equal(unmaskedSsn('000-12-3456'), '000-12-3456');
  assert.equal(unmaskedSsn('000123456'), '000-12-3456');
  assert.equal(unmaskedSsn({ value: '000-12-3456' }), '000-12-3456');
  assert.equal(unmaskedSsn(''), null, 'no SSN on the contact');
  assert.equal(unmaskedSsn('XXX-XX-3456'), null, 'a masked answer is never taken as the whole number');
  assert.equal(unmaskedSsn(null), null);
  assert.equal(unmaskedSsn({ Message: 'error' }), null);
  const actsSrc = readFileSync('lib/collections-actions.ts', 'utf8');
  assert.match(actsSrc, /rm\.request\('GET', unmaskedSsnPath\(p\.contactId\)/, 'loadIdentity reads the unmasked route for each person');
  assert.match(actsSrc, /contactId: null/, 'the contact IDs stay on the server');
  // The value never sits in the case row: what the morning read keeps stays a yes or no.
  const src = readFileSync('lib/collections-rm.ts', 'utf8');
  assert.match(src, /ssn: Boolean\(/);
  // Every Show and Copy is recorded on the case; reading ahead records nothing and shows nothing.
  const acts = readFileSync('lib/collections-actions.ts', 'utf8');
  assert.match(acts, /export async function identityShown\(caseId: string, how: 'shown' \| 'copied'\)/);
  const card = readFileSync('components/collections/IdentityReveal.tsx', 'utf8');
  assert.match(card, /identityShown\(caseId, 'shown'\)/);
  assert.match(card, /identityShown\(caseId, 'copied'\)/);
  // Copy both only works, and only shows, while the numbers are revealed: no copying from a hidden card.
  assert.match(card, /if \(!shown \|\| !got\) return;/);
  assert.match(card, /\{shown && <Button size="sm" variant="ghost"[\s\S]*?copyBoth/);
});

t('a promise to pay by a day holds the case through that day', () => {
  // Owner, Dec 14 2026: "promised to pay by" today was held until today, already over, so it still showed overdue.
  assert.equal(holdBackOn('promise', '2026-12-14'), '2026-12-15');
  assert.equal(holdBackOn('paid_wait', '2027-01-11'), '2027-01-11', 'any other hold comes back on the day picked');
  const flow = readFileSync('components/collections/CourtFlow.tsx', 'utf8');
  assert.match(flow, /a: 'hold', until: back \}/);
});

t('the stipulation goes into the tenant’s history in Rent Manager once per document', () => {
  // Owner, Dec 14 2026: the property managers open it in Rent Manager.
  assert.equal(stipNeedsRm({ doc_id: 'd1' }), true);
  assert.equal(stipNeedsRm({ doc_id: 'd1', rm_note: { doc_id: 'd1', note_id: 5, on: '2026-12-14' } }), false, 'posted already');
  assert.equal(stipNeedsRm({ doc_id: 'd2', rm_note: { doc_id: 'd1', note_id: 5, on: '2026-12-14' } }), true, 'a new stipulation’s document');
  assert.equal(stipNeedsRm({ payments: [] }), false, 'no document');
  assert.equal(stipNeedsRm(null), false);
  const acts = readFileSync('lib/collections-actions.ts', 'utf8');
  assert.match(acts, /stipNeedsRm\(next\) \? await postStipulation\(/);
  assert.match(acts, /refusal\(sb, 'collections\.write_rm', 'allow'\)[\s\S]{0,80}not added to Rent Manager/);
});

t('stipulations still missing from Rent Manager are posted by the morning run and the catch-up, once each', () => {
  const st: any = { obtained_on: '2025-11-24', end_on: '2027-02-28', payments: [{ due: '2026-11-30' }, { due: '2026-12-10' }], doc_id: 'd1' };
  assert.equal(stipNoteText(st, 'HFH-CV00-0000000-S'), 'Stipulation of Nov 24, 2025, docket HFH-CV00-0000000-S: 2 payments, ends Feb 28, 2027. Uploaded from the Nova portal.');
  const lib = readFileSync('lib/collections-stip-rm.ts', 'utf8');
  // Never doubled: one already in the tenant's history with its file counts as posted.
  assert.match(lib, /noteWithFile\(since, \/stipulat\/i\)/);
  assert.match(lib, /!c\.is_test && stipNeedsRm\(c\.stip\)/);
  assert.match(readFileSync('lib/collections-run.ts', 'utf8'), /postMissingStipulations\(db\)/);
  const route = readFileSync('app/api/cron/collections-stipulations/route.ts', 'utf8');
  assert.match(route, /cronRefusal\(req\)/);
  assert.match(readFileSync('scripts/sql/2027-01-19-collections-stipulations-cron.sql', 'utf8'), /'\/api\/cron\/collections-stipulations'/);
});


// One rule for "due today" (owner, Dec 15 2026): the morning email lists what casesToday counts,
// line for line: NTQs running out and evictions soon on a low balance included. Test cases are nobody's
// work (owner, Dec 15 2026): off Today, Home, the menu and the email alike.
t('the morning email counts what Collections today, Home and the menu count', () => {
  const { casesToday, digestItems, ntqExpires, lowBalanceEviction } = collectionsLib;
  const running = { ...blank, id: 'run', issued_on: '2026-09-01', served_on: '2026-09-02', quit_on: '2026-10-04',
    checks: { attorney_go: { done: true } } };
  // The day the NTQ is two weeks from running out (as the intake test above), and an eviction two days on.
  const day = addDays(ntqExpires(running as any, S)!, -14);
  const late = { ...blank, id: 'late', issued_on: addDays(day, -48), served_on: addDays(day, -47), quit_on: addDays(day, -14) };
  const evictOn = [1, 2, 3].map((d) => addDays(day, d)).find((d) => lowBalanceEviction({ owed_now: 1200, court: { eviction_on: d } }, day))!;
  const evict = { ...blank, id: 'ev', name: 'Low, Eviction', sent_attorney_on: addDays(day, -90), owed_now: 1200, court: { eviction_on: evictOn } };
  const test = { ...late, id: 'test', is_test: true };
  const cases = [late, running, evict, test] as any[];
  const t2 = casesToday(cases, S, day);
  const items = digestItems(t2, S, day);
  assert.equal(items.length, t2.needs, 'one line for each thing Today counts');
  assert.ok(t2.expiring.length >= 1 && ntqExpires(running as any, S), 'an NTQ running out is on Today');
  assert.ok(items.some((x) => x.c.id === 'run' && /runs out/.test(x.n.text)), 'and in the email');
  assert.ok(items.some((x) => x.c.id === 'ev' && /^Eviction \w{3} \d+ on a balance of \$1,200\.00: call the tenant/.test(x.n.text)), 'an eviction soon on a low balance');
  assert.ok(items.some((x) => x.c.id === 'late' && x.n.late), 'a late step');
  assert.ok(!items.some((x) => x.c.id === 'test'), 'a test case is not in the email');
  assert.ok(!t2.open.some((x) => x.c.id === 'test') && !t2.overdue.some((x) => x.c.id === 'test'), 'nor on Today, Home or the menu');
  assert.equal(casesToday([test] as any[], S, day).needs, 0, 'a test case alone needs nobody');
  assert.ok(casesToday([{ ...test, is_test: false }] as any[], S, day).needs > 0, 'the same case, not a test, does');
  assert.equal(digestItems(casesToday([], S, day), S, day).length, 0);
  // The run builds the email from them, and every reader starts from the one open-cases loader.
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  assert.match(run, /import { once } from '@\/lib\/collections-once';/);
  assert.match(run, /digestItems\(casesToday\(await loadOpenCases\(db\), s, today\), s, today\)/);
  assert.match(run, /const due = await digestDue\(db, today\);/);
  assert.doesNotMatch(run, /export async function dueToday/);
  for (const f of ['app/collections/page.tsx', 'app/collections/cases/page.tsx', 'lib/home-queue.ts', 'lib/module-status.ts', 'lib/collections-run.ts']) {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /loadOpenCases\(/, `${f} reads the open cases with the one loader`);
    assert.doesNotMatch(src, /from\('collections_cases_seen'\)\.select\('\*'\)\.eq\('status', 'open'\)/, `${f} has no copy of the open-cases read`);
  }
});

// Not managed (owner, Dec 15 2026: Hartford Towers): out of every count, run, email and filter.
t('a property that is not managed, or a part under one, is out of Collections; Hartford is not read by default', () => {
  const { isManaged, DEFAULT_SETTINGS } = collectionsLib;
  const f = buildFoundation([
    { id: 'ht', name: 'Towers', parent_property_id: null, rm_location_id: 14, rm_property_id: 1, active: false },
    { id: 'ht-a', name: 'Tower A', parent_property_id: 'ht', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'cr', name: 'Carriage', parent_property_id: null, rm_location_id: 12, rm_property_id: 18, active: true },
    { id: 'cr-w', name: '50 Willard', parent_property_id: 'cr', rm_location_id: null, rm_property_id: null, active: true },
  ], [], []);
  assert.equal(isManaged(f, 'ht'), false);
  assert.equal(isManaged(f, 'ht-a'), false, 'a part counts under its property');
  assert.equal(isManaged(f, 'cr-w'), true);
  assert.equal(isManaged(f, null), true, 'a case with no property yet is still counted');
  // A level in between marked not managed takes everything under it out (owner, Dec 15 2026: any part can carry it).
  const deep = buildFoundation([
    { id: 'cr', name: 'Carriage', parent_property_id: null, rm_location_id: 12, rm_property_id: 18, active: true },
    { id: 'condo', name: 'Carriage Condo', parent_property_id: 'cr', rm_location_id: null, rm_property_id: null, active: false },
    { id: 'fh', name: 'Forest & Hawthorne', parent_property_id: 'condo', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'bldg', name: '36 Forest St', parent_property_id: 'fh', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'ws', name: 'Willard Square', parent_property_id: 'cr', rm_location_id: null, rm_property_id: null, active: true },
  ], [], []);
  assert.equal(isManaged(deep, 'bldg'), false, 'a building three levels under a part not managed');
  assert.equal(isManaged(deep, 'ws'), true, 'its sibling under the same property is still managed');
  assert.ok(!DEFAULT_SETTINGS.location_ids.includes(14));
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  assert.match(run, /excluded_properties: \[\.\.\.\(settings\.excluded_properties \?\? \[\]\), \.\.\.await notManaged\(db, f\)\]/);
  assert.match(readFileSync('lib/collections.ts', 'utf8'), /data\.filter\(\(c: any\) => isManaged\(f, c\.property_id\)\)/);
});

// A unit left out (owner, Dec 21 2026: a condo unit the company neither owns nor manages, where it only collects
// the HOA fee and cannot issue an NTQ, came up on every review): never read for the review again.
t('a unit left out of Collections is not listed on the review; its neighbours and other modules still are', () => {
  const { unitLeftOut } = collectionsLib;
  const f = buildFoundation([
    { id: 'cr', name: 'Carriage', parent_property_id: null, rm_location_id: 12, rm_property_id: 18, active: true },
    { id: 'cr-w', name: '34 Willard', parent_property_id: 'cr', rm_location_id: null, rm_property_id: null, active: true },
  ], [], [{ location_id: 12, property_id: 18, location_name: 'Location 12', short_name: 'CR', name: 'Carriage' }],
  [{ module: 'collections', property_id: 'cr', rm_unit_id: 900216, unit_name: 'S216' }]);
  const tenant = (unit_id: number | null, loc = 12) => ({ location_id: loc, unit_id, property_short: 'CR', property_name: 'Carriage', rm_property_id: 18 });
  assert.equal(unitLeftOut(f, tenant(900216)), true, 'the unit left out');
  assert.equal(unitLeftOut(f, tenant(900217)), false, 'the next unit is still read');
  assert.equal(unitLeftOut(f, tenant(null)), false, 'a tenant with no unit is still read');
  assert.equal(unitLeftOut(f, tenant(900216, 3)), false, 'the same unit id in another location is another unit');
  assert.equal(excludedFrom(f, 'collections', 'cr-w', 900216), true, 'it is left out under the part too');
  assert.equal(excludedFrom(f, 'leasing', 'cr', 900216), false, 'only Collections leaves it out');
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  assert.match(run, /cands: cands\.filter\(\(c\) => !unitLeftOut\(f, c\)\)/, 'the review read drops it');
  assert.doesNotMatch(readFileSync('app/collections/review/ReviewTable.tsx', 'utf8'), /setModuleExclusion|Leave the unit out/, 'only Setup leaves a unit out (owner, Dec 21 2026)');
  assert.match(readFileSync('app/collections/setup/LeftOut.tsx', 'utf8'), /setModuleExclusion\('collections', propertyId, true/, 'Setup leaves it out');
  assert.match(readFileSync('app/collections/setup/LeftOut.tsx', 'utf8'), /setModuleExclusion\('collections', r\.propertyId, false/, 'Setup can bring it back');
});

// The legal cases register shows what each tenant owes (owner, Dec 23 2026), only to those who see balances.
t('the legal cases register has an Owes column from owed_now, hidden without balances', () => {
  const sheet = readFileSync('app/collections/court/CourtSheet.tsx', 'utf8');
  assert.match(sheet, /\.\.\.\(owedHidden \? \[\] : \[\{ key: 'owed_now', label: 'Owes', kind: 'money'/);
  assert.match(readFileSync('lib/collections-registers.ts', 'utf8'), /LEGAL_COLUMNS = '[^']*owed_now/);
  assert.match(readFileSync('app/collections/court/page.tsx', 'utf8'), /owedHidden=\{!seesBalances\(p\)\}/);
});

// The collections lead's notes of Dec 22 2026: the attorney file, the hand-off's speed, and the 11th for a small balance.
t('the attorney email ticks the ledger and lease; PM outreach never holds a case; a small balance can wait for the 11th', () => {
  const { fileReady, lowBalance } = collectionsLib;
  const a = readFileSync('lib/collections-actions.ts', 'utf8');
  // Every case sent on Dec 22 had all automatic lines ticked but the ledger and the lease, so every one read incomplete.
  const sent = { checks: {}, auto: { served_ntq: true, ntq_checked: true, dob: true, ssn: true, late_removed: true, rent_to_uo: true, recurring_uo: true, late_off: true } };
  assert.equal(fileReady(sent), false, 'without the email the file is not complete');
  assert.equal(fileReady({ ...sent, auto: { ...sent.auto, ledger: true, lease: true } }), true, 'the email\'s two ticks complete it');
  assert.equal(fileReady({ ...sent, auto: { ...sent.auto, served_ntq: false, ntq_checked: false, ledger: true, lease: true } }), false, 'no served NTQ: still incomplete');
  const tick = a.slice(a.indexOf('async function tickAttorneyFile'));
  assert.match(tick, /ledger: true, \.\.\.\(leaseDone \? \{ lease: true \} : \{\}\)/);
  const mail = a.slice(a.indexOf('export async function sendCaseEmail'));
  assert.match(mail, /tickAttorneyFile\(caseId, rmFiles\.length > 0 \|\| Boolean\(opts\.noLease\)\)/);
  assert.match(a, /noServed = key === 'attorney' && !c\.intake/, 'the preview says when no served NTQ goes');
  // The outreach audit is said on the case, never asks for a reason.
  const goAt = a.indexOf("case 'attorney_go': {");
  const go = a.slice(goAt, a.indexOf("case 'attorney_back'", goAt));
  assert.match(go, /const clean = Number\(c\.owed_now \?\? 1\) > 0 && !noSigned;/);
  assert.doesNotMatch(go, /PM calls were not all done/);
  assert.match(readFileSync('app/collections/cases/[id]/CaseView.tsx', 'utf8'), /const clean = Number\(c\.owed_now \?\? 1\) > 0 && !noSigned;/);
  // Sent to the attorney: Rent Manager after the answer.
  const from = a.indexOf("case 'sent_attorney': {");
  const sentStep = a.slice(from, a.indexOf("case 'attorney_filed'", from));
  assert.match(sentStep, /after\(async \(\) => \{/);
  // The 11th for a small balance: under $1,000 or a month's rent, only to the 11th.
  assert.equal(lowBalance({ owed_now: 183, rent: 1200 }), true);
  assert.equal(lowBalance({ owed_now: 1100, rent: 1200 }), true, 'under a month\'s rent');
  assert.equal(lowBalance({ owed_now: 1500, rent: 1200 }), false);
  const reAt = a.indexOf("case 'paid_recheck': {");
  const re = a.slice(reAt, a.indexOf("case 'attorney_go'", reAt));
  assert.match(re, /if \(owes && !lowBalance\(c\)\) return \{ ok: false/);
  assert.match(re, /if \(owes && plan\.kind !== 'recheck'\) return \{ ok: false/);
});

// The collections lead's note of Dec 30 2026: sending a month's NTQs to legal "still takes VERY long, even longer than in the past".
t('sending to the attorney is one press that runs on the server, and no read holds back a press', () => {
  const a = readFileSync('lib/collections-actions.ts', 'utf8');
  const view = readFileSync('app/collections/cases/[id]/CaseView.tsx', 'utf8');
  const extras = readFileSync('components/collections/CaseExtras.tsx', 'utf8');
  // The browser sends server actions one at a time: the reads a case makes by itself go through their own requests.
  assert.match(view, /fetch\(`\/api\/collections\/cases\/\$\{c\.id\}\/read`/, 'the read on opening a case is a request, not a server action');
  assert.doesNotMatch(view, /useRmRead\(\(\) => refreshNow/);
  assert.match(extras, /fetch\(`\/api\/collections\/cases\/\$\{caseId\}\/mail\?key=/, 'the email preview is read through its own request');
  assert.doesNotMatch(extras, /previewCaseEmail\(/);
  for (const r of ['app/api/collections/cases/[id]/read/route.ts', 'app/api/collections/cases/[id]/mail/route.ts']) {
    assert.match(readFileSync(r, 'utf8'), /refusal(All)?\(sb, /, `${r} checks permissions before it reads`);
  }
  // A case step re-renders in its own answer (done()); the page does not refresh again after it.
  assert.match(view, /run\(\(\) => caseAction\(c\.id, a, note\), false\)/);
  // The hand-off answers at once and does the work after the answer, in order: prep, email, record, Rent Manager's stage.
  const h = a.slice(a.indexOf('export async function handOffToAttorney'), a.indexOf('async function runHandOff'));
  assert.match(h, /after\(\(\) => runHandOff\(/);
  assert.doesNotMatch(h, /revalidatePath|done\(/, 'the answer does not wait for a re-render');
  assert.match(h, /\['collections\.write_rm', 'allow'\]|HAND_OFF\)/);
  assert.match(a, /const HAND_OFF: Array<\[string, Need\]> = \[\.\.\.EMAIL, \['collections\.send_attorney', 'allow'\], \['collections\.cases\.balances', 'view'\], \['collections\.write_rm', 'allow'\]\]/);
  assert.match(h, /if \(\(noSigned \|\| paid\) && !note\) return \{ ok: false, field: 'note'/, 'a reason only without a signed NTQ or with a paid balance');
  assert.match(h, /h\?\.state === 'running' && Date\.now\(\) - Date\.parse\(h\.at\) < HAND_OFF_STALE_MS/, 'a second press while it runs is refused');
  const run = a.slice(a.indexOf('async function runHandOff'));
  const order = ['wr.attorneyPrep()', "deliverCaseEmail(admin, c, 'attorney'", 'sent_attorney_on: today', 'wr.setStage(', "state: 'done'"].map((x) => run.indexOf(x));
  assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), 'prep, email, record, stage, done: in that order');
  // A stop is resumed, not repeated: a prepared ledger is not prepared again, an email already sent is not sent again.
  assert.match(run, /if \(!c\.rm_sync\?\.prep\)/);
  assert.match(run, /if \(!c\.checks\?\.handoff\?\.emailed_at\)/);
  assert.match(run, /state: 'failed', step, error: msg/);
  // Both the email button and the hand-off send the one same email.
  assert.equal((a.match(/await sendMail\(/g) ?? []).filter(Boolean).length >= 1, true);
  assert.match(a.slice(a.indexOf('export async function sendCaseEmail'), a.indexOf('/* ------------------------------------------------------------ the hand-off')), /deliverCaseEmail\(sb, c, key/);
  // The NTQ lists say a case is being sent, or was not.
  const { ntqRowOf } = registersLib;
  const s0 = collectionsLib.DEFAULT_SETTINGS;
  const g = () => ({ portfolio: '', group: '' });
  const base = { id: 'x', status: 'open', approved_on: '2026-11-15', checks: {} };
  assert.equal(ntqRowOf({ ...base, checks: { handoff: { state: 'running', at: new Date().toISOString() } } }, s0, '2026-12-30', g as any).sending, 'running');
  assert.equal(ntqRowOf({ ...base, checks: { handoff: { state: 'running', at: '2026-12-30T00:00:00Z' } } }, s0, '2026-12-30', g as any).sending, null, 'a stale run is not shown as sending');
  assert.equal(ntqRowOf({ ...base, checks: { handoff: { state: 'failed' } } }, s0, '2026-12-30', g as any).sending, 'failed');
  assert.equal(ntqRowOf({ ...base, sent_attorney_on: '2026-12-30', checks: { handoff: { state: 'failed' } } }, s0, '2026-12-30', g as any).sending, null);
});

// Who still owes, the 11th and the 14th (owner, Dec 15 2026): to the supervisor, the Monday after on a weekend.
t('the who-still-owes email goes on the 11th and the 14th, the Monday after a weekend, to the supervisor, once', () => {
  const { owesCheckFor } = collectionsLib;
  // Dec 2026: the 11th is a Friday, the 14th a Monday.
  assert.equal(owesCheckFor('2026-12-10'), null);
  assert.equal(owesCheckFor('2026-12-11'), '2026-12-11');
  assert.equal(owesCheckFor('2026-12-14'), '2026-12-14', 'the later check wins where the catch-up days overlap');
  assert.equal(owesCheckFor('2026-12-17'), null, 'caught up for two mornings, then not');
  // Apr 2027: the 11th is a Sunday (so Monday the 12th), the 14th a Wednesday.
  assert.equal(owesCheckFor('2027-04-11'), null, 'never on the weekend day itself');
  assert.equal(owesCheckFor('2027-04-12'), '2027-04-11');
  assert.equal(owesCheckFor('2027-04-14'), '2027-04-14');
  // Mar 2027: the 14th is a Sunday (so Monday the 15th).
  assert.equal(owesCheckFor('2027-03-14'), null);
  assert.equal(owesCheckFor('2027-03-15'), '2027-03-14');
  // Nov 2026: the 14th is a Saturday (so Monday the 16th); the 11th a Wednesday, caught up through Friday the 13th.
  assert.equal(owesCheckFor('2026-11-16'), '2026-11-14');
  assert.equal(owesCheckFor('2026-11-13'), '2026-11-11');
  // The CC list in Setup › People has its own key, and the supervisor is never copied on their own email.
  assert.ok((CC_KEYS as readonly string[]).includes('owes_check'));
  assert.equal(ccFor({ owes_check: ['super@example.com', 'ops@example.com'] }, 'owes_check', 'super@example.com'), 'ops@example.com');
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  assert.match(run, /const owesDay = owesCheckFor\(today\);\n  if \(weekday && owesDay\) \{/);
  assert.match(run, /once\(db, `owes-check:\$\{owesDay\}`, s\.supervisor_email, \(\) => sendMail\(s\.supervisor_email!,/);
  assert.match(run, /ccFor\(s\.email_cc, 'owes_check', s\.supervisor_email\)/);
  assert.match(run, /\/collections\/performance\?owes=rent/, 'the button opens the list narrowed to this month’s open rent');
  // The page reads ?owes= and narrows the list the same way.
  const view = readFileSync('app/collections/performance/DashboardView.tsx', 'utf8');
  assert.match(view, /rent: \{[^}]*o\.open_rent > 0\.004/);
  assert.match(view, /get\('owes'\)/);
});

// The case keeps Rent Manager's unit, so it can be placed in its part (2027-01-26-collections-unit-parts.sql).
t('a case keeps Rent Manager’s UnitID from the review, the morning read and every way a case is opened', () => {
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  assert.match(run, /rm_unit_id: unit_id \?\? null,/);
  assert.match(run, /\.\.\.\(!c\.rm_unit_id && f\.unit_id \? \{ rm_unit_id: f\.unit_id \} : \{\}\)/);
  const acts = readFileSync('lib/collections-actions.ts', 'utf8');
  assert.equal((acts.match(/rm_unit_id: (r|c)\.rm_unit_id \?\? null/g) ?? []).length, 2, 'from the review, and on a reissue');
  assert.equal((acts.match(/rm_unit_id: facts\.unit_id \?\? null/g) ?? []).length, 2, 'a tenant added by hand, and a test case');
  assert.match(readFileSync('lib/permissions/columns.ts', 'utf8'), /'property_id', 'rm_unit_id', 'unit'/);
  const sql = readFileSync('scripts/sql/2027-01-26-collections-unit-parts.sql', 'utf8');
  assert.match(sql, /create or replace function private\.part_for_rm_unit\(loc integer, rm_id integer, unit_id integer, unit_name text\)/);
  assert.match(sql, /grant select \(rm_unit_id\) on public\.collections_cases to authenticated;/);
});

// A letter waiting for the marshal is suggested out of the pile by the review's own rules (owner, Dec 16 2026).
t('a NTQ letter is suggested to remove when the tenant paid, paid most, or promised', () => {
  const { letterRemoval } = collectionsLib;
  const today = '2026-12-16';
  const base = { approved_on: '2026-12-01', issued_on: '2026-12-02', rent: 1200, checks: {} as any };
  // Owes nothing: close as paid, with what was paid and when.
  const paid = letterRemoval({ ...base, owed_now: 0, auto: { paid_since_ntq: 1280, last_paid_on: '2026-12-12' } }, S, today)!;
  assert.equal(paid.kind, 'paid');
  assert.match(paid.reason, /Paid \$1,280\.00 \(last on Dec 12\) since the NTQ; owes nothing now/);
  // Paid the rent since the NTQ and owes the threshold or less: a week's hold.
  const most = letterRemoval({ ...base, owed_now: 80, auto: { paid_since_ntq: 1200, last_paid_on: '2026-12-12' } }, S, today)!;
  assert.equal(most.kind, 'paid_most');
  assert.equal(most.until, '2026-12-23');
  assert.match(most.reason, /owes \$80\.00, \$1,000 or less/);
  // Owes more than the threshold, or paid less than the rent: the letter stays.
  assert.equal(letterRemoval({ ...base, owed_now: 1500, auto: { paid_since_ntq: 1200 } }, S, today), null);
  assert.equal(letterRemoval({ ...base, owed_now: 80, auto: { paid_since_ntq: 500 } }, S, today), null);
  // A dated promise in a note since the NTQ: hold until the day after it.
  const note = (at: string, text: string) => ({ at: `${at}T10:00:00`, category: 'Collections', text });
  const prom = letterRemoval({ ...base, owed_now: 2400, auto: { history_notes: [note('2026-12-10', 'Tenant will pay $2,400 on 12/20')] } }, S, today)!;
  assert.equal(prom.kind, 'promise');
  assert.equal(prom.until, '2026-12-21');
  assert.equal(prom.reason, 'Promised $2,400 by Dec 20 (noted Dec 10)');
  // A promise from before the NTQ, a date gone by, or a tenant with promises not kept: no suggestion.
  assert.equal(letterRemoval({ ...base, owed_now: 2400, auto: { history_notes: [note('2026-11-20', 'Tenant will pay $2,400 on 12/20')] } }, S, today), null);
  assert.equal(letterRemoval({ ...base, owed_now: 2400, auto: { history_notes: [note('2026-12-10', 'Tenant will pay $2,400 on 12/14')] } }, S, today), null);
  assert.equal(letterRemoval({ ...base, owed_now: 2400, auto: { history_notes: [note('2026-12-10', 'Tenant will pay $2,400 on 12/20')] } }, S, today, 1), null);
  // A note the portal wrote is never a promise.
  assert.equal(letterRemoval({ ...base, owed_now: 2400, auto: { history_notes: [note('2026-12-10', 'Held in the Nova portal: will pay $2,400 on 12/20')] } }, S, today), null);
  // Kept by a person: that suggestion stays quiet; a new payment asks again.
  const keep = { ...base, owed_now: 0, auto: { paid_since_ntq: 1280, last_paid_on: '2026-12-12' } };
  assert.equal(letterRemoval({ ...keep, checks: { letter_keep: { key: paid.key } } }, S, today), null);
  assert.equal(letterRemoval({ ...keep, auto: { ...keep.auto, last_paid_on: '2026-12-15' }, checks: { letter_keep: { key: paid.key } } }, S, today)?.kind, 'paid');
  // Without Balances and ledger nothing is suggested.
  assert.equal(letterRemoval({ ...base, owed_now: null, auto: null }, S, today), null);
});

// A lease signed electronically in Rent Manager is on its packet, not a note: it was never sent (owner, Dec 16 2026).
t('the documents of a completed e-signing packet are files to send, marked by the packet', async () => {
  const { filesOfPackets } = await import('@/lib/rm-history-files-core');
  const doc = (id: number, name: string) => ({ Name: name, CurrentFileID: id, CurrentFile: { FileID: id, Extension: '.pdf' } });
  const got = filesOfPackets([
    { SignableDocumentPacketID: 598, Name: 'Prospect Lease - Signable', Status: 'Completed', CompletedDate: '2026-09-04T14:13:23',
      SignableDocuments: [doc(84986, 'Prospect Lease - Signable'), doc(84988, 'Lead Disclosure - Signable')] },
    { SignableDocumentPacketID: 600, Name: 'Renewal', Status: 'Published', SignableDocuments: [doc(9, 'Renewal')] }, // not signed yet
  ], /lease|renew/i);
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((f) => [f.id, f.noteId, f.date]), [[84986, -598, '2026-09-04'], [84988, -598, '2026-09-04']]);
  assert.ok(got.every((f) => f.match));          // the packet's name says lease: every document of it is likely
  assert.ok(/Signed electronically/.test(got[0].note));
});

// Sending several tenants to the attorney from the NTQ list: on to the next one, never to Legal cases (owner, Dec 16 2026).
t('after a case leaves the list, the next one in the list as filtered opens', async () => {
  const { nextInList } = await import('@/lib/collections-stages');
  assert.equal(nextInList(['a', 'b', 'c'], 'a'), 'b');
  assert.equal(nextInList(['a', 'b', 'c'], 'c'), 'b');        // the last one: the one before it
  assert.equal(nextInList(['a'], 'a'), null);                   // none left: the NTQ cases page
  assert.equal(nextInList(['b', 'c'], 'x'), 'b');               // not in the list (filtered out): the first
  assert.equal(nextInList([], 'x'), null);
});

// Rent Manager refuses a close with no outcome: "Other" left three NTQs open there (owner, Dec 16 2026).
t('an eviction is always closed with an outcome, Withdrawal when none asked for is in the location', async () => {
  const { closeOutcome } = await import('@/lib/collections-stages');
  const loc3 = new Map([['tenant paid in full', 1], ['tenant vacated', 2], ['evicted', 9], ['withdrawal', 10], ['ntq expired', 11]]);
  assert.equal(closeOutcome(loc3, ['paid in full']), 1);
  assert.equal(closeOutcome(loc3, ['ntq expired', 'withdraw']), 11);
  assert.equal(closeOutcome(loc3, []), 10);                      // "Other": Withdrawal
  assert.equal(closeOutcome(loc3, ['stipulation ended']), 10);   // a location without the outcome asked
  assert.equal(closeOutcome(new Map([['evicted', 9]]), []), null); // nothing to close with: said, never sent without one
});

// Send once, really once: the log row is claimed before the email goes (owner, Dec 15 2026).
await (async () => {
  const { once } = await import('@/lib/collections-once');
  const fake = () => {
    const keys = new Set<string>(); const removed: string[] = [];
    return { keys, removed, db: { from: () => ({
      insert: async (row: any) => (keys.has(row.key) ? { error: { message: 'duplicate key' } } : (keys.add(row.key), { error: null })),
      delete: () => ({ eq: async (_c: string, k: string) => { keys.delete(k); removed.push(k); return { error: null }; } }),
    }) } };
  };
  const f = fake();
  let sent = 0;
  const go = () => once(f.db, 'digest:2026-12-02', 'lead@example.com', async () => { sent++; });
  const [a, b] = await Promise.all([go(), go()]);
  assert.deepEqual([a, b, sent], [true, false, 1], 'two runs at once: one claims and sends, the other does not');
  assert.equal(await go(), false);
  // A send that fails gives the claim back, so the next run tries again.
  const g = fake();
  await assert.rejects(once(g.db, 'k', 'x', async () => { throw new Error('SMTP down'); }));
  assert.deepEqual(g.removed, ['k']);
  assert.equal(await once(g.db, 'k', 'x', async () => {}), true);
  n++; console.log('ok an email is claimed before it is sent, so two runs can never both send it');
})();

// The morning in parts (Dec 23 2026: cut off at five minutes, the email of what is due never went).
await (async () => {
  const { runMorning, leftOver, openMorning, MORNING_CALLS, MORNING_MS } = await import('@/lib/collections-morning');
  let clock = 0; const ran: string[] = []; const errors: string[] = []; let kept: any = null;
  const slow = (key: string, takes: number, needMs = takes, more: any = {}) => ({ key, needMs, ...more,
    run: more.run ?? (async () => { ran.push(key); clock += takes; }) });
  const go = (steps: any[], state: any) => runMorning(steps, state, { endsAt: clock + 100, now: () => clock,
    save: async (s) => { kept = structuredClone(s); }, onError: (k) => errors.push(k), outOfTime: (e) => e.message === 'time' });
  const fresh = () => ({ done: [], started: [], tries: 1 });

  // Too little time for a step: it and what comes after wait, the email included, though the email alone would fit.
  const day = [slow('calls', 60), slow('cases', 30), slow('payments', 40), slow('email', 5)];
  assert.deepEqual(await go(day, fresh()), ['payments', 'email']);
  assert.deepEqual(kept.done, ['calls', 'cases']);
  // The next call does only the rest; a third does nothing.
  assert.deepEqual(await go(day, kept), []);
  assert.deepEqual(ran, ['calls', 'cases', 'payments', 'email']);
  assert.deepEqual(await go(day, kept), []);
  assert.equal(ran.length, 4, 'nothing is done twice');

  // A step that fails is told, doesn't stop the rest, and is tried again by the next call.
  let bad = true; ran.length = 0;
  const flaky = [slow('stip', 1, 1, { run: async () => { if (bad) throw new Error('down'); ran.push('stip'); } }), slow('email', 5)];
  assert.deepEqual(await go(flaky, fresh()), []);
  assert.deepEqual(errors, ['stip']); assert.deepEqual(ran, ['email']);
  bad = false; await go(flaky, kept);
  assert.deepEqual(ran, ['email', 'stip'], 'and the email not again');

  // Out of time, or stopped with more to do: left, not failed, and not marked done.
  for (const run of [async () => { throw new Error('time'); }, async () => false]) {
    assert.deepEqual(await go([slow('payments', 1, 1, { run }), slow('email', 5)], fresh()), ['payments', 'email']);
    assert.deepEqual(kept, { done: [], started: ['payments'], tries: 1 }, 'known to have begun, so a review cut off is read again');
  }
  assert.deepEqual(errors, ['stip']);

  // Only the last call says work is left, and never for a step that can wait for tomorrow.
  const s = [slow('email', 5), slow('readCalls', 5, 5, { optional: true })];
  assert.equal(leftOver(s, ['email'], MORNING_CALLS - 1), null);
  assert.match(leftOver(s, ['email', 'readCalls'], MORNING_CALLS)!, /email\.$/);
  assert.equal(leftOver(s, ['readCalls'], MORNING_CALLS), null);

  // The day's record counts the calls, and a read that fails stops the morning rather than do it all again.
  let row: any = null; let fail: any = null;
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: fail }) }) }),
    upsert: async (r: any) => { row = structuredClone(r); return { error: null }; } }) };
  await openMorning(db, '2026-12-23'); await openMorning(db, '2026-12-23');
  assert.equal(row.key, 'morning:2026-12-23'); assert.equal(row.detail.tries, 2);
  fail = { message: 'down' };
  await assert.rejects(openMorning(db, '2026-12-23'), /could not be read/);

  // It ends before the scheduler hangs up (290 s), every step fits a fresh call, and the schedule makes the calls counted.
  assert.ok(MORNING_MS < 290_000);
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  const needs = [...run.matchAll(/\bstep\([^,]+, [^,]+, ([\d_]+),/g)].map((m) => Number(m[1].replaceAll('_', '')));
  assert.ok(needs.length >= 12 && needs.every((x) => x < MORNING_MS));
  const times = /schedule := '([\d,]+) 11 \* \* \*'/.exec(readFileSync('scripts/sql/2027-02-10-collections-morning-in-parts.sql', 'utf8'))![1].split(',').map(Number);
  assert.equal(times.length, MORNING_CALLS);
  assert.ok(times.every((t, i) => !i || t - times[i - 1] > 5), 'two calls never overlap');
  n++; console.log('ok the morning carries on where its last call stopped, and nothing is done or sent twice');
})();

// Telebroad takes minutes: Rent Manager's one login is never held for it (Dec 23 2026: make-ready waited and failed).
await (async () => {
  const run = readFileSync('lib/collections-run.ts', 'utf8');
  const sync = run.slice(run.indexOf('export async function syncDueCalls'), run.indexOf('async function readNewCalls'));
  const held = /await withRm\(async \(rm\) => \{([\s\S]*?)\n  \}, /.exec(sync)![1];
  assert.match(held, /tenantPhones/); assert.doesNotMatch(held, /syncCalls/);
  assert.doesNotMatch(readFileSync('lib/collections-calls.ts', 'utf8'), /syncCalls\([^)]*rm: RmClient/);
  assert.match(sync, /order\('calls_synced_at', \{ ascending: true, nullsFirst: true \}\)/, 'the cases read longest ago first');
  n++; console.log('ok the calls are read from Telebroad with Rent Manager’s login handed back, longest unread first');
})();

// A payment Rent Manager has locked keeps what it pays: no other month is planned on its money (Nov 26 2026: a
// locked October payment held most of November's rent, and the November fix was refused, "No open charge found").
await (async () => {
  const charge = (ID: number, type: number, date: string, Amount: number) => ({ ID, ChargeTypeID: type, Amount, TransactionDate: date });
  const pay = (PaymentID: number, date: string, Amount: number, to: [number, number][]) => ({ PaymentID, AccountID: 7, AccountType: 'Customer', Amount,
    TransactionDate: date, Reference: 'Web Pay', ReversalDate: null, Allocations: to.map(([ChargeID, a]) => ({ ChargeID, Amount: a, AllocationType: 'DirectAllocation' })) });
  const tables: Record<string, any[]> = {
    ChargeTypes: [{ ChargeTypeID: 2, Name: 'RC' }, { ChargeTypeID: 10, Name: 'LC' }],
    Charges: [charge(11, 2, '2026-04-01', 1000), charge(20, 2, '2026-11-01', 1000), charge(30, 10, '2026-03-11', 100)],
    Payments: [pay(1, '2026-10-28', 600, [[20, 600]]), pay(2, '2026-11-10', 400, [[20, 400]]), pay(3, '2026-11-25', 600, [[30, 100], [11, 500]])],
    Tenants: [{ TenantID: 7, Name: 'Tenant Seven', PropertyID: 1, Leases: [], OpenReceivables: [
      { ChargeID: 10, ChargeTypeID: 2, TransactionDate: '2026-03-01', AmountDue: 600 }, { ChargeID: 11, ChargeTypeID: 2, TransactionDate: '2026-04-01', AmountDue: 500 }] }],
    Properties: [{ PropertyID: 1, Name: 'One', ShortName: 'One' }],
  };
  const rm: any = { getAll: async (path: string) => tables[path] ?? [], request: async () => ({ data: [] }) };
  const scan = async (rows: any[]) => {
    const saved: any[] = [];
    const db: any = { from: () => {
      const q: any = { select: () => q, eq: () => q, in: () => q, update: () => q, match: () => q,
        maybeSingle: async () => ({ data: null }), upsert: async (r: any) => { saved.push(r); return { error: null }; },
        then: (ok: any) => ok({ data: rows, error: null }) };
      return q;
    } };
    await scanLocation(rm, db, 17, 'L', { refs: ['web pay'], s8: [], lookback: 60 }, '2026-11-26');
    return saved;
  };
  const onNovember = (g: any) => g.payments.flatMap((p: any) => p.proposed).filter((l: any) => l.charge_id === 20).reduce((x: number, l: any) => x + l.amount, 0);
  const base = { manager_name: null, unit: null, property_short: 'One', note: 'why' };
  for (const status of ['excluded', 'dismissed', 'written', 'failed']) {
    const saved = await scan([{ ...base, month: '2026-10-01', status }]);
    const nov = saved.find((r) => r.month === '2026-11-01');
    assert.equal(onNovember(nov), 400, `${status}: November's rent has only the 400 its own payments free`);
    assert.deepEqual(nov.payments[1].proposed.map((l: any) => [l.charge_id, l.amount]), [[10, 600]], `${status}: the rest goes to the oldest rent`);
    // A failed row keeps its reason when it is read again.
    const oct = saved.find((r) => r.month === '2026-10-01');
    if (status === 'failed') assert.deepEqual([oct.status, oct.note], ['failed', 'why']); else assert.equal(oct, undefined);
  }
  // A later month that stays is not spent by an earlier one either.
  const early = (await scan([{ ...base, month: '2026-11-01', status: 'excluded' }])).find((r) => r.month === '2026-10-01');
  assert.deepEqual(early.payments[0].proposed.map((l: any) => [l.charge_id, l.amount]), [[10, 600]]);
  // October not recorded yet: it moves first, so November may use what it frees.
  assert.equal(onNovember((await scan([])).find((r) => r.month === '2026-11-01')), 1000);

  // An earlier month that fails stops that tenant's later months, and nobody else's.
  const q: any = { update: () => q, select: () => q, eq: () => q, insert: async () => ({}), single: async () => ({ data: { status: 'proposed' } }), then: (ok: any) => ok({}) };
  const was = process.env.RM_ENABLE_POSTING; delete process.env.RM_ENABLE_POSTING;   // every write is refused
  const row = (id: string, month: string, tenant_id: number) => ({ id, month, tenant_id, location_id: 17, name: id, payments: [] });
  const res = await fixRows({ from: () => q } as any, [row('late', '2026-11-01', 7), row('early', '2026-10-01', 7), row('other', '2026-11-01', 8)], null);
  if (was !== undefined) process.env.RM_ENABLE_POSTING = was;
  assert.deepEqual(res.map((r) => [r.id, Boolean(r.waits)]), [['early', false], ['late', true], ['other', false]]);
  n++; console.log('ok a payment that stays where it is keeps its charges: no other month is planned on its money');
})();

console.log(`\n${n} collections checks passed`);
