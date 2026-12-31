/**
 * The insurance money rules, each against a figure worked out by hand.
 *
 * Integer cents; even twelfths from the effective month; finance charges over
 * the note's term; a down payment that carries premium only; a note shared in
 * proportion to premium; and a cancellation the refund drives.
 *
 * Run with: npm run test:accrual
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import * as A from '../lib/accrual.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const c = (d: number) => Math.round(d * 100);
const sum = (xs: number[]) => xs.reduce((t, x) => t + c(x), 0);

const pol = (o: Record<string, unknown> = {}): any => ({ id: 'p1', policyNumber: 'PN', policyTypeId: 't',
  effectiveDate: '2026-01-01', expirationDate: '2027-01-01', totalPremium: 1000.01, payType: 'financed', ...o });
const al = (id: string, premium: number): any => ({ id, policyId: 'p1', entityId: 'e', propertyId: null, premium });

/* ------------------------------------------------------------ twelfths */

check('a premium that does not divide by 12: eleven even months and the last takes the odd cents', () => {
  const rows = A.generatePremiumAccrual(pol(), [al('a', 1000.01)]);
  assert.equal(rows.length, 12);
  // $1,000.01 = 11 × $83.33 + $83.38
  assert.deepEqual(rows.map((r) => c(r.amount)), [...Array(11).fill(8333), 8338]);
  assert.equal(sum(rows.map((r) => r.amount)), 100001);
});
check('two properties: each line ties on its own, and the policy ties', () => {
  const rows = A.generatePremiumAccrual(pol(), [al('a', 333.34), al('b', 666.67)]);
  const of = (id: string) => sum(rows.filter((r) => r.allocationId === id).map((r) => r.amount));
  assert.equal(of('a'), 33334);
  assert.equal(of('b'), 66667);
  assert.ok(A.scheduleTies(pol(), rows));
});
check('a mid-month or leap-day start is twelve whole months from the effective month, not prorated', () => {
  for (const [eff, first, last] of [['2028-01-31', '2028-01', '2028-12'], ['2028-02-29', '2028-02', '2029-01']]) {
    const rows = A.generatePremiumAccrual(
      pol({ effectiveDate: eff, expirationDate: `2029${eff.slice(4)}`, totalPremium: 1200 }), [al('a', 1200)]);
    assert.equal(rows.length, 12);
    assert.equal(rows[0].periodMonth.slice(0, 7), first);
    assert.equal(rows[11].periodMonth.slice(0, 7), last);
    assert.ok(rows.every((r) => c(r.amount) === 10000));     // $100 every month, the first included
  }
});

/* ------------------------------------------------------- finance charge */

check('the finance charge accrues over the note term (9 months from the first installment), to the cent', () => {
  const terms: any = { downPayment: 2000, installmentCount: 9, firstInstallmentDate: '2026-02-15', financeFee: 250.01 };
  const rows = A.generateFinanceChargeAccrual(pol({ totalPremium: 10000.01 }), [al('a', 3333.34), al('b', 6666.67)], terms);
  const months = [...new Set(rows.map((r) => r.periodMonth.slice(0, 7)))].sort();
  assert.equal(months.length, 9);
  assert.equal(months[0], '2026-02');
  assert.equal(months[8], '2026-10');
  assert.equal(sum(rows.map((r) => r.amount)), 25001);
});
check('the payment is premium + charge, and the down payment carries premium only', () => {
  const terms: any = { downPayment: 2000, installmentCount: 9, firstInstallmentDate: '2026-02-15', financeFee: 250.01 };
  const s = A.noteSchedule(terms, [{ policyId: 'p1', premium: 10000.01 }], 'p1', 10000.01);
  assert.equal(s.length, 10);
  assert.equal(s[0].premiumCents, 200000);
  assert.equal(s[0].chargeCents, 0);                          // no finance charge on the down payment
  assert.equal(s.reduce((t, x) => t + x.premiumCents, 0), 1000001);
  assert.equal(s.reduce((t, x) => t + x.chargeCents, 0), 25001);
});
check('one note over three policies: each carries its share by premium, and every payment ties across them', () => {
  const members = [{ policyId: 'a', premium: 3333.33 }, { policyId: 'b', premium: 3333.33 }, { policyId: 'c', premium: 3333.35 }];
  const terms: any = { downPayment: 1000, installmentCount: 10, firstInstallmentDate: '2026-02-15',
    financeFee: 100, coversPremium: 10000.01 };
  const per = Object.fromEntries(members.map((m) => [m.policyId, A.noteSchedule(terms, members, m.policyId, 0)]));
  const all = Object.values(per).flat() as any[];
  assert.equal(all.reduce((t, x) => t + x.premiumCents, 0), 1000001);
  assert.equal(all.reduce((t, x) => t + x.chargeCents, 0), 10000);
  // The down payment: $1,000.00 = $333.33 + $333.33 + $333.34
  assert.equal(members.reduce((t, m) => t + c(A.noteShareOf(1000, members, m.policyId)), 0), 100000);
  assert.equal(c(A.noteShareOf(1000, members, 'c')), 33334);
});

/* ---------------------------------------------------------- cancellation */

const P12 = pol({ totalPremium: 12000, effectiveDate: '2026-01-16', expirationDate: '2027-01-16', payType: 'paid_in_full' });
const schedule = A.generatePremiumAccrual(P12, [al('a', 4000.01), al('b', 7999.99)]);
const netOf = (r: any) => r.writeOffs.reduce((t: number, w: any) => t + c(w.amount), 0);

check('cancelled with no refund: later months come off at schedule and the cancellation month takes it all back', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'pro_rata', { actualRefund: 0 });
  assert.equal(netOf(r), 0);                                  // nothing refunded, nothing written off in total
  const later = r.writeOffs.filter((w: any) => w.periodMonth > '2026-06-01' && w.source === 'refund_writeoff');
  // Jul–Dec at their scheduled amounts. December holds each line's odd cents:
  // 5 × $333.33 + $333.38, and 5 × $666.66 + $666.73 = $6,000.06.
  assert.equal(later.reduce((t: number, w: any) => t + c(w.amount), 0), -600006);
  const scheduled = schedule.filter((r: any) => r.periodMonth > '2026-06-01');
  assert.equal(sum(scheduled.map((r: any) => r.amount)), 600006);
});
check('cancelled pro rata: the write-off is the expected refund, to the cent', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'pro_rata');
  // 220 of 365 days unearned: $12,000 × 220 / 365 = $7,232.88
  assert.equal(c(r.expectedRefund), 723288);
  assert.equal(netOf(r), -723288);
});
check('the actual refund drives the write-off, whatever was expected', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'pro_rata', { actualRefund: 12000 });
  assert.equal(netOf(r), -1200000);
});
check('short rate: the write-off is premium less what the carrier earned', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'short_rate', { carrierEarnedPremium: 6000 });
  assert.equal(netOf(r), -600000);
});

check('surplus lines taxes are outside the refund: expected and written off are both net of them', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'pro_rata', { nonRefundable: 600 });
  // ($12,000 − $600) × 220 / 365 = $6,871.23 — not the $7,232.88 the gross premium would give
  assert.equal(c(r.expectedRefund), 687123);
  assert.equal(netOf(r), -687123);
});
check('flat: everything comes back, so everything is written off', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'flat');
  assert.equal(c(r.expectedRefund), 1200000);
  assert.equal(netOf(r), -1200000);
});
check('flat, but the carrier returned $9,000: the write-off is $9,000 and $3,000 stays in the cancellation month', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'flat', { actualRefund: 9000 });
  assert.equal(netOf(r), -900000);
  const kept = r.writeOffs.filter((w: any) => w.source === 'cancellation_adjustment');
  assert.equal(kept.reduce((t: number, w: any) => t + c(w.amount), 0), 300000);
  assert.ok(kept.every((w: any) => w.periodMonth === '2026-06-01'));
});
check('flat with $600 of taxes kept: $11,400 expected and written off', () => {
  const r = A.generateCancellation(P12, schedule, '2026-06-10', 'flat', { nonRefundable: 600 });
  assert.equal(c(r.expectedRefund), 1140000);
  assert.equal(netOf(r), -1140000);
});

check('one property taken off mid-term follows the same rule on its own line', () => {
  // A $1,200 line, $100 a month Jan–Dec, off on 6/10 with $450 returned.
  const line = A.generatePremiumAccrual(pol({ totalPremium: 1200 }), [al('a', 1200)]);
  const r = A.generateCancellation(pol({ totalPremium: 1200 }), line, '2026-06-10', 'pro_rata', { actualRefund: 450 });
  assert.equal(netOf(r), -45000);                             // the money returned, exactly
  const after = r.writeOffs.filter((w: any) => w.periodMonth > '2026-06-01');
  assert.equal(after.reduce((t: number, w: any) => t + c(w.amount), 0), -60000);   // Jul–Dec at $100
  const june = r.writeOffs.filter((w: any) => w.periodMonth === '2026-06-01');
  assert.equal(june.reduce((t: number, w: any) => t + c(w.amount), 0), 15000);     // June keeps $150
});

/* ------------------------------------- ending a policy after a property came off */

/* $12,000 for 2026: "kept" $4,800 ($400 a month) and "gone" $7,200 ($600 a month), off on 3/31 with
   $5,400 returned (Apr–Dec), so $1,800 of it was earned. Its schedule rows stay in the ledger. */
const PR = pol({ totalPremium: 12000, payType: 'paid_in_full' });
const withIds = (rows: any[], tag: string) => rows.map((r, i) => ({ ...r, id: `${tag}${i}` }));
const sched = withIds(A.generatePremiumAccrual(PR, [al('kept', 4800), al('gone', 7200)]), 's');
const offRows = withIds(A.generateCancellation(pol({ totalPremium: 7200 }), sched.filter((r) => r.allocationId === 'gone'),
  '2026-03-31', 'pro_rata', { actualRefund: 5400 }).writeOffs, 'w');
const removals = { ended: new Map([['gone', '2026-03-31']]), entryIds: new Set(offRows.map((r) => r.id)) };
const none = { ended: new Map<string, string>(), entryIds: new Set<string>() };
const books = [...sched, ...offRows];
const lineNet = (rows: any[], id: string) => sum(rows.filter((r) => r.allocationId === id).map((r) => r.amount));
/** The removed property is untouched: $1,800 earned Jan–Mar, nothing after, no entry of the cancellation's. */
const goneStands = (r: any) => {
  assert.ok(r.writeOffs.every((w: any) => w.allocationId === 'kept'));
  const all = [...books, ...r.writeOffs].filter((x: any) => x.allocationId === 'gone');
  assert.equal(lineNet(all, 'gone'), 180000);
  assert.equal(lineNet(all.filter((x: any) => x.periodMonth > '2026-03-01'), 'gone'), 0);
};

check('cancelled pro rata after a removal: the refund is on what is still covered, and the removed property stands', () => {
  const r = A.planEnding(PR, books, removals, '2026-06-30', 'pro_rata');
  // $4,800 × 185 / 365 = $2,432.88, not the $6,082.19 the whole premium would give
  assert.equal(c(r.expectedRefund), 243288);
  assert.equal(netOf(r), -243288);
  goneStands(r);
  assert.equal(lineNet([...books, ...r.writeOffs], 'kept'), 480000 - 243288);
  // Jul–Dec come off at $400, once
  for (const m of ['07', '08', '09', '10', '11', '12']) {
    assert.equal(sum(r.writeOffs.filter((w: any) => w.periodMonth === `2026-${m}-01`).map((w: any) => w.amount)), -40000);
  }
});
check('cancelled flat after a removal: only what is still covered comes back; the earned part of the other stays', () => {
  const r = A.planEnding(PR, books, removals, '2026-01-01', 'flat');
  assert.equal(c(r.expectedRefund), 480000);
  assert.equal(netOf(r), -480000);
  goneStands(r);
  assert.equal(lineNet([...books, ...r.writeOffs], 'kept'), 0);
});
check('cancelled short rate after a removal: the carrier earned it on the whole policy, less what the removal returned', () => {
  // $12,000 − $5,400 returned − $4,500 earned ($1,800 of it on the removed property) = $2,100
  const r = A.planEnding(PR, books, removals, '2026-06-30', 'short_rate', { carrierEarnedPremium: 4500 });
  assert.equal(c(r.expectedRefund), 210000);
  assert.equal(netOf(r), -210000);
  goneStands(r);
  // The removal was trued up to $5,300: $100 less came back then, so $100 more is due now
  const up = { ...offRows[0], id: 'u', amount: 100, source: 'cancellation_adjustment' };
  const trued = { ...removals, entryIds: new Set([...removals.entryIds, 'u']) };
  assert.equal(c(A.planEnding(PR, [...books, up] as any, trued, '2026-06-30', 'short_rate',
    { carrierEarnedPremium: 4500 }).expectedRefund), 220000);
});
check('rewritten after a removal: no credit, or a credit, lands only on what is still covered', () => {
  for (const credit of [0, 1000]) {
    const r = A.planEnding(PR, books, removals, '2026-06-30', 'pro_rata', { actualRefund: credit });
    assert.equal(netOf(r), 0 - c(credit));
    goneStands(r);
  }
});
check('after a removal only the covered share of the taxes is kept out of the refund', () => {
  // $600 of taxes, 40% on what is still covered: ($4,800 − $240) × 185 / 365 = $2,311.23
  assert.equal(c(A.planEnding(PR, books, removals, '2026-06-30', 'pro_rata', { nonRefundable: 600 }).expectedRefund), 231123);
});
check('a policy cannot end before a removal already on record, except flat', () => {
  assert.throws(() => A.planEnding(PR, books, removals, '2026-03-30', 'pro_rata'), /Undo that removal/);
  assert.doesNotThrow(() => A.planEnding(PR, books, removals, '2026-03-31', 'pro_rata'));
});
check('with nothing removed, ending a policy is the cancellation it always was', () => {
  for (const basis of ['pro_rata', 'flat', 'short_rate'] as const) {
    const o = { carrierEarnedPremium: 6000, nonRefundable: 600 };
    assert.deepEqual(A.planEnding(PR, sched, none, '2026-06-30', basis, o), A.generateCancellation(PR, sched, '2026-06-30', basis, o));
  }
});
check('the refund that arrives is measured against the cancellation alone and split over the covered lines', () => {
  const PT = pol({ totalPremium: 13000.01 });
  const s3 = withIds(A.generatePremiumAccrual(PT, [al('kept', 4800), al('kept2', 1000.01), al('gone', 7200)]), 's');
  const up = { ...offRows[0], id: 'u', amount: -50 };            // the removal, trued up when its check came
  const rem = { ...removals, entryIds: new Set([...removals.entryIds, 'u']) };
  const before = [...s3, ...offRows, up];
  const r = A.planEnding(PT, before, rem, '2026-06-30', 'pro_rata');
  const after = [...before, ...withIds(r.writeOffs, 'c')];
  assert.equal(A.planRefundDifference(after, rem, r.expectedRefund).diffCents, 0);
  const d = A.planRefundDifference(after, rem, r.expectedRefund - 100.01);
  assert.equal(d.diffCents, -10001);
  assert.deepEqual(d.lines.map((l) => l.row.allocationId), ['kept', 'kept2']);
  assert.equal(d.lines.reduce((t, l) => t + l.shareCents, 0), -10001);
});
check('a refund on a policy cancelled before the fix still ties for the whole policy', () => {
  // The old way: the removed line was written off again with the rest.
  const old = withIds(A.generateCancellation(PR, sched, '2026-06-30', 'pro_rata').writeOffs, 'c');
  const d = A.planRefundDifference([...books, ...old], removals, 2432.88);
  assert.equal(d.appliedCents, 608219);
  assert.equal(d.diffCents, 243288 - 608219);
  assert.deepEqual(d.lines.map((l) => l.row.allocationId), ['kept']);
});

/* ----------------------------------------------------------- endorsement */

check('an endorsement spreads over the months left, and a return premium spreads the same way', () => {
  const up = A.spreadFromMonth(1000.01, '2026-07-20', '2027-01-16');
  assert.equal(sum(up.map((x: any) => x.amount)), 100001);
  const down = A.spreadFromMonth(-500.01, '2026-07-20', '2027-01-16');
  assert.equal(sum(down.map((x: any) => x.amount)), -50001);
  assert.equal(up.length, down.length);
});

check('a charge shows on one payment only: the installment, not a down payment due the same day', () => {
  // NCP-8000417-00 (Nov 2026): down payment and first installment both due 5/1 with
  // one $77.72 charge. Matched by date it showed on both, and saving wrote it twice.
  const pays = [
    { due_date: '2026-05-01', kind: 'down_payment' },
    { due_date: '2026-05-01', kind: 'installment' },
    { due_date: '2026-06-01', kind: 'installment' },
  ];
  const charges = [{ due_date: '2026-05-01', amount: 77.72 }, { due_date: '2026-06-01', amount: 77.72 }];
  const r = A.pairCharges(pays, charges);
  assert.deepEqual(r.byPayment.map((x) => x?.amount ?? null), [null, 77.72, 77.72]);
  assert.equal(r.unmatched.length, 0);
  const shown = r.byPayment.reduce((t, x) => t + c(Number(x?.amount ?? 0)), 0);
  assert.equal(shown, sum(charges.map((x) => x.amount)), 'the charges shown add to the charges stored');
  // A carrier plan's first invoice can carry a fee on its own; it stays on that payment.
  const alone = A.pairCharges([{ due_date: '2026-02-15', kind: 'down_payment' }], [{ due_date: '2026-02-15', amount: 10 }]);
  assert.equal(alone.byPayment[0]?.amount, 10);
  // A charge with no payment on its date is handed back, never dropped.
  const orphan = A.pairCharges(pays, [{ due_date: '2026-07-01', amount: 5 }]);
  assert.deepEqual(orphan.byPayment, [null, null, null]);
  assert.equal(orphan.unmatched.length, 1);
});

check('a draft premium change moves its own one-policy plan, and nothing a person set', () => {
  // WBP1000417 (Nov 2026): premium $9,077 to $9,771, the carrier plan stayed at $9,077.
  const plan = (o: Record<string, unknown> = {}) => ({ id: 'ft', scoped: false, members: 1, premiumCents: 907700, ...o });
  assert.equal(A.planFollowingPremium([plan()], 907700, 977100), 'ft');
  assert.equal(A.planFollowingPremium([plan()], 907700, 907700), null, 'no change, nothing moves');
  assert.equal(A.planFollowingPremium([plan({ members: 2 })], 907700, 977100), null, 'a note over several policies');
  assert.equal(A.planFollowingPremium([plan({ scoped: true })], 907700, 977100), null, 'a plan for some properties');
  assert.equal(A.planFollowingPremium([plan({ premiumCents: 672281 })], 747071, 800000), null, 'a figure set apart from the premium');
  assert.equal(A.planFollowingPremium([plan(), plan({ id: 'ft2' })], 907700, 977100), null, 'two agreements: a person decides');
  assert.equal(A.planFollowingPremium([], 907700, 977100), null);
});

{
  const { readFileSync } = await import('node:fs');
  const src = (f: string) => readFileSync(f, 'utf8');
  check('the Worklist leads with the same drafts count as the menu badge, and "live" means not a draft everywhere', () => {
    // The Worklist is part of Today (owner, Nov 26 2026): app/insurance/page.tsx works it out.
    const wl = src('app/insurance/page.tsx');
    // Every draft, as the menu counts them (policies.is_draft), worked out in lib/insurance-worklist.
    assert.ok(/const \{ rows: listed, drafts: draftsN, liveWithGaps: others \} = worklist\(\(gaps\.data \?\? \[\]\) as any\[\]\);/.test(wl));
    assert.ok(/draftsN \? `\$\{plural\(draftsN, 'draft', 'drafts'\)\} to finish`/.test(wl) && !/still incomplete`\}/.test(wl));
    const menu = src('lib/module-status.ts');
    assert.ok(/filter\(\(p\) => p\.is_draft\)/.test(menu) && /badge: drafts,/.test(menu), 'the badge counts every draft');
    // Home calls the policies in force "in force", never "live" (which the Overview and the menu use for not a draft).
    assert.ok(!/live polic/.test(src('lib/home-queue.ts')));
    assert.ok(/const live = all\.filter\(\(p\) => !p\.is_draft\);/.test(src('app/insurance/page.tsx')));
  });
}

/* The Worklist said "25 drafts to finish" and "24 live policies with a field still empty" (49) over a
   table of 48 (visual sweep, Nov 2026): a draft with every field filled, waiting only to go live, had
   nothing in `missing` and fell out of the list. Every draft is on the list now, under "Ready to go live". */
{
  const W = await import('../lib/insurance-worklist.ts').catch(() => null);
  check('the Worklist lists every draft, so its title, its lede and its table add up', () => {
    assert.ok(W, 'lib/insurance-worklist.ts is the one place the Worklist is worked out');
    const rows = [
      { policy_id: 'd1', is_draft: true, missing: ['carrier', 'policy document'] },
      { policy_id: 'd2', is_draft: true, missing: [] },            // complete, only to go live
      { policy_id: 'd3', is_draft: true, missing: null },
      { policy_id: 'l1', is_draft: false, missing: ['policy document'] },
      { policy_id: 'l2', is_draft: false, missing: [] },           // live and complete: not on the list
    ];
    const w = W!.worklist(rows);
    assert.equal(w.drafts, 3);
    assert.equal(w.liveWithGaps, 1);
    assert.deepEqual(w.rows.map((r: any) => r.policy_id), ['d1', 'd2', 'd3', 'l1']);
    assert.equal(w.rows.length, w.drafts + w.liveWithGaps);
    assert.deepEqual(W!.needsOf(rows[1]), ['go live']);
    assert.deepEqual(W!.needsOf(rows[0]), ['carrier', 'policy document']);
    assert.deepEqual(W!.needsOf(rows[4]), []);
  });
  check('the Worklist page and view work from lib/insurance-worklist', () => {
    const { readFileSync } = require('node:fs');
    assert.match(readFileSync('app/insurance/page.tsx', 'utf8'), /worklist\(/);
    assert.match(readFileSync('app/worklist/WorklistView.tsx', 'utf8'), /needsOf\(/);
  });
}

/* Analytics drew 13 months of cash where the Overview drew 12 (visual sweep, Nov 2026): the expected
   renewals view looks 18 months ahead, the Overview kept its twelve and Analytics plotted every month
   it was given, under "Cash over 12 months". Both work from one window now. */
{
  const M = await import('../lib/insurance-months.ts').catch(() => null);
  check('cash is shown for twelve months from this month in New York, on the Overview and in Analytics alike', () => {
    assert.ok(M, 'lib/insurance-months.ts is the one twelve-month window');
    const months = M!.cashMonths('2026-11-18');
    assert.equal(months.length, 12);
    assert.deepEqual([months[0], months[11]], ['2026-11-01', '2027-10-01']);
    // A year boundary from the last day of a month.
    assert.deepEqual(M!.cashMonths('2026-12-31').slice(0, 2), ['2026-12-01', '2027-01-01']);
    const rows = M!.cashByMonth(months,
      [{ period_month: '2026-11-01', amount: '100.10' }, { period_month: '2026-11-01', amount: '0.20' }, { period_month: '2027-10-01', amount: '5' }],
      [{ period_month: '2027-10-01', amount: '50' }, { period_month: '2027-11-01', amount: '999' }, { period_month: '2028-04-01', amount: '999' }]);
    assert.equal(rows.length, 12, 'every month of the window, an empty one as zero; none beyond it');
    assert.deepEqual(rows[0], { period_month: '2026-11-01', scheduled: 100.3, renewal: 0, total: 100.3 });
    assert.deepEqual(rows[11], { period_month: '2027-10-01', scheduled: 5, renewal: 50, total: 55 });
    assert.equal(rows.reduce((t: number, r: any) => t + r.total, 0), 155.3, 'the 13th and later months are not in the total');
  });
  check('the Overview, Analytics and a limited person\'s overview use the same window', () => {
    const { readFileSync } = require('node:fs');
    for (const f of ['app/insurance/page.tsx', 'app/analytics/page.tsx', 'app/policies/PolicyParts.tsx']) {
      assert.match(readFileSync(f, 'utf8'), /cashMonths\(/, f);
      assert.ok(!/function monthsFromNow/.test(readFileSync(f, 'utf8')), `${f} keeps no window of its own`);
    }
    assert.match(readFileSync('app/analytics/AnalyticsView.tsx', 'utf8'), /cashByMonth\(/);
  });
}

/* A fresh renewal drew steps 1, 2 and 3 all as the one you're on (visual sweep, Nov 2026): every step
   that could be worked was marked "now", while the page opened on one of them. Exactly one step is
   current now, and only it is marked so; the others that can be worked are "to do". */
{
  const F = await import('../lib/renewal-flow.ts');
  const { DEFAULTS: settings } = await import('../lib/renewal.ts');
  const flow = (o: any = {}) => F.buildFlow({ cycle: { expiration_date: '2027-03-01', stage: 'not_started',
    renewal_quotes: [], renewal_events: [], renewal_tasks: [], ...o }, settings, policyHasDoc: false, successor: null, rated: [], today: '2026-11-18' });
  const q = (o: any) => ({ id: o.id, status: 'received', premium: 1000, is_incumbent: false, quote_documents: [], ...o });
  const cases: [string, any, string][] = [
    // The owner's six steps (Nov 25 2026): 1 ask the current broker, 2 their quotes, 3 other quotes,
    // 4 chance to beat them, 5 choose, 6 bind and finish.
    ['a fresh renewal', {}, 'ask'],
    ['the current broker asked, waiting', { renewal_quotes: [q({ id: 'i', is_incumbent: true, status: 'requested', premium: null })],
      renewal_events: [{ kind: 'email_out', quote_id: 'i', occurred_at: '2026-11-01T12:00:00Z' }] }, 'incumbent'],
    ['quotes in, ready to choose', { renewal_quotes: [q({ id: 'i', is_incumbent: true }), q({ id: 'a' }), q({ id: 'b' })],
      renewal_tasks: [{ sort: 55, done_at: '2026-11-01' }] }, 'choose'],
    ['chosen', { chosen_quote_id: 'a', renewal_quotes: [q({ id: 'i', is_incumbent: true }), q({ id: 'a' }), q({ id: 'b' })] }, 'finish'],
    ['closed', { stage: 'policy_received', closed_at: '2027-02-20' }, 'finish'],
  ];
  check('a renewal has exactly one current step, and it is the one the page opens on', () => {
    for (const [name, o, key] of cases) {
      const f = flow(o);
      const now = f.steps.filter((s: any) => s.status === 'now');
      assert.ok(now.length <= 1, `${name}: ${now.map((s: any) => s.n).join(', ')} all marked current`);
      assert.equal(f.currentKey, key, name);
      if (!f.closed) assert.deepEqual(now.map((s: any) => s.key), [f.currentKey], `${name}: the current step is the one marked`);
      // The marks the pages draw (the renewal's step map and the Renewals list) come from one place.
      assert.equal(f.steps.filter((s: any) => F.stepMark(s, f.currentKey) === 'now').length, f.closed ? 0 : 1, name);
    }
    // The others that can be worked are still there to do, numbered.
    assert.deepEqual(flow().steps.map((s: any) => F.stepMark(s, 'ask')), ['now', 'todo', 'todo', 'todo', 'todo', 'todo']);
  });
  check('the renewal page and the Renewals list draw their marks with stepMark', () => {
    const { readFileSync } = require('node:fs');
    for (const f of ['app/renewals/[id]/RenewalFlow.tsx', 'app/renewals/RenewalsView.tsx']) {
      assert.match(readFileSync(f, 'utf8'), /stepMark\(/, f);
      assert.ok(!/st === 'now' \? 'now'/.test(readFileSync(f, 'utf8')), `${f} keeps no mark rule of its own`);
    }
  });
}

/* Picking a property in Analytics dropped every scheduled payment (Nov 2026): the cash came from
   v_cash_forecast, a sum by month with no policy on it, so no row could match the property. The
   payments are read per policy now, by one rule the Overview uses too. */
{
  const M = await import('../lib/insurance-months.ts');
  check('scheduled cash is kept per policy, by the rule the Overview counts, so a property filter can match it', () => {
    assert.equal(typeof (M as any).scheduledCash, 'function', 'lib/insurance-months.ts has scheduledCash');
    const ev = (policy_id: string, due_date: string, amount: string, pay_type: string, status: string) =>
      ({ policy_id, due_date, amount, policies: { pay_type, status } });
    const rows = (M as any).scheduledCash([
      ev('a', '2026-11-15', '100.10', 'financed', 'active'),
      ev('a', '2026-11-30', '0.20', 'financed', 'active'),
      ev('b', '2026-12-01', '50', 'carrier_installment', 'expired'),
      ev('c', '2026-12-01', '999', 'escrow', 'active'),          // the servicer pays it: not Nova's cash
      ev('d', '2026-12-01', '999', 'financed', 'cancelled'),     // a cancelled policy pays nothing more
      ev('e', '2026-12-01', '999', 'financed', 'draft'),
      ev('f', '2026-12-01', '999', null as any, 'active'),       // no pay type yet: nobody knows who pays
    ]);
    // Each payment keeps its date and kind too, for the cash report's list of a month (Nov 27 2026).
    assert.deepEqual(rows.map(({ due_date, kind, ...r }: any) => r), [
      { period_month: '2026-11-01', policy_id: 'a', amount: 100.1 },
      { period_month: '2026-11-01', policy_id: 'a', amount: 0.2 },
      { period_month: '2026-12-01', policy_id: 'b', amount: 50 },
    ]);
    // A property's cash is the payments on the policies that cover it, in the same twelve months.
    const months = M.cashMonths('2026-11-18');
    const forA = M.cashByMonth(months, rows.filter((r: any) => r.policy_id === 'a'), []);
    assert.equal(forA[0].scheduled, 100.3);
    assert.equal(forA[1].scheduled, 0);
  });
  check('the Overview and Analytics read scheduled cash per policy, not from the monthly sum', () => {
    const { readFileSync } = require('node:fs');
    for (const f of ['app/insurance/page.tsx', 'app/analytics/page.tsx']) {
      assert.match(readFileSync(f, 'utf8'), /readScheduledCash\(/, f);
      assert.ok(!/v_cash_forecast/.test(readFileSync(f, 'utf8')), `${f} still reads v_cash_forecast`);
    }
  });
}

/* A carrier's installment plan can cover several policies, as a finance note can (owner, Nov 26 2026).
   The flat fee on each invoice is then shared by premium, in whole cents, adding up to the invoice's fee. */
{
  const A = await import('../lib/accrual.ts');
  check('a carrier plan over several policies shares each invoice’s fee by premium, to the cent', () => {
    const members = [{ policyId: 'a', premium: 9771 }, { policyId: 'b', premium: 3250.5 }, { policyId: 'c', premium: 1000 }];
    const parts = members.map((m) => A.noteShareOf(8, members, m.policyId));
    assert.equal(Math.round(parts.reduce((t, x) => t + x, 0) * 100), 800);
    assert.ok(parts[0] > parts[1] && parts[1] > parts[2]);
    assert.equal(A.noteShareOf(8, [members[0]], 'a'), 8, 'a one-policy plan carries the whole fee');
  });
}

/* The return premium on properties taken off mid-term, as it came back (owner, Nov 26 2026: NCP-8000552-00,
   paid in full to the end, then a refund check). The money is recorded as it moved, and drives the write-off. */
{
  const R = await import('../lib/return-premium.ts');
  const lines = [
    { allocationId: 'benton', entityId: 'e', propertyId: 'p1', policyTypeId: 't', month: '2026-04-01', writtenOffCents: 1063138 },
    { allocationId: 'laurel', entityId: 'e', propertyId: 'p2', policyTypeId: 't', month: '2026-04-01', writtenOffCents: 685771 },
  ];
  const inst = [
    { id: 'i1', dueDate: '2026-10-16', amountCents: 720615, financeTermsId: 'n' },
    { id: 'i2', dueDate: '2026-11-16', amountCents: 720615, financeTermsId: 'n' },
    { id: 'i0', dueDate: '2026-09-16', amountCents: 720615, financeTermsId: 'n' },
  ];
  const tied = (p: any) => p.accruals.reduce((t: number, a: any) => t + a.amountCents, 0);
  check('a refund check leaves the schedule (what Nova pays) alone, and trues the journals up to it in that month', () => {
    const p: any = R.planReturnPremium({ how: 'check', lines, installments: inst, amountCents: 1800000, date: '2026-11-20' });
    assert.equal(p.ok, true);
    assert.deepEqual(p.cash, []);
    assert.equal(p.returnedCents, 1800000);
    // 1,800,000 back against 1,748,909 written off: 51,091 more written off, in November, by share.
    assert.equal(tied(p), -(1800000 - 1748909));
    assert.ok(p.accruals.every((a: any) => a.month === '2026-11-01'));
    assert.ok(Math.abs(p.accruals[0].amountCents) > Math.abs(p.accruals[1].amountCents));
  });
  check('less back than written off: the difference is an expense kept, still to the cent', () => {
    const p: any = R.planReturnPremium({ how: 'check', lines, installments: inst, amountCents: 1700000, date: '2026-11-20' });
    assert.equal(tied(p), 1748909 - 1700000);
    assert.ok(p.accruals.every((a: any) => a.amountCents > 0));
  });
  check('exactly what was written off: no true-up at all', () => {
    const p: any = R.planReturnPremium({ how: 'check', lines, installments: inst, amountCents: 1748909, date: '2026-11-20' });
    assert.equal(p.accruals.length, 0);
  });
  check('a credit comes off the next installments in order until it is used up', () => {
    const p: any = R.planReturnPremium({ how: 'credited', lines, installments: inst, amountCents: 1000000, date: '2026-10-01' });
    assert.deepEqual(p.cash.map((x: any) => [x.dueDate, x.amountCents]), [['2026-10-16', -720615], ['2026-11-16', -279385]]);
    assert.ok(p.cash.every((x: any) => x.financeTermsId === 'n'));
    assert.equal(p.returnedCents, 1000000);
  });
  check('a credit larger than the installments left is refused, with what is over', () => {
    const p: any = R.planReturnPremium({ how: 'credited', lines, installments: inst, amountCents: 1500000, date: '2026-10-01' });
    assert.equal(p.ok, false);
    assert.match(p.error, /left over/);
  });
  check('installments re-set: each from the date is cut to the new amount, and the cuts are the return premium', () => {
    const p: any = R.planReturnPremium({ how: 'reset', lines, installments: inst, newInstallmentCents: 500000, date: '2026-09-01' });
    assert.equal(p.cash.length, 3);
    assert.equal(p.returnedCents, 3 * 220615);
    assert.equal(tied(p), 1748909 - 3 * 220615);
  });
  check('a re-set can only lower the installments', () => {
    const p: any = R.planReturnPremium({ how: 'reset', lines, installments: inst, newInstallmentCents: 800000, date: '2026-09-01' });
    assert.equal(p.ok, false);
  });
  check('a true-up is never posted before the month the property came off', () => {
    const late = [{ ...lines[0], month: '2026-12-01' }];
    const p: any = R.planReturnPremium({ how: 'check', lines: late, installments: inst, amountCents: 1, date: '2026-11-20' });
    assert.equal(p.accruals[0].month, '2026-12-01');
  });
  check('a cancelled policy records only the cash: its refund already drives the write-off', () => {
    const p: any = R.planReturnPremium({ how: 'check', lines: [], installments: inst, amountCents: 5000, date: '2026-11-20', cashOnly: true });
    assert.equal(p.ok, true);
    assert.equal(p.accruals.length, 0);
    assert.deepEqual(p.cash, [], 'a check changes no payment');
  });
}

/* Renewals not yet recorded: last year's premium moved by recent renewals, paid by the expiring policy's
   own terms (owner, Nov 27 2026). */
{
  const E = await import('../lib/renewal-estimate.ts');
  const pairs = [
    { code: 'GL', units: 30, beforeCents: 1000000, afterCents: 1100000 },
    { code: 'GL', units: 40, beforeCents: 2000000, afterCents: 2100000 },
    { code: 'GL', units: 25, beforeCents: 1000000, afterCents: 1000000 },
    { code: 'GL', units: 100, beforeCents: 5000000, afterCents: 4000000 },
    { code: 'PROP', units: 30, beforeCents: 3000000, afterCents: 3600000 },
  ];
  const pol = (o: any = {}) => ({ id: 'x', policy_number: 'X', code: 'GL', type: 'GL', carrier: null, pay_type: 'paid_in_full',
    effective_date: '2026-01-15', expiration_date: '2027-01-15', premiumCents: 1000000, units: 35, cash: [], ...o });
  check('the estimate uses the same kind on properties of a similar size, premium-weighted', () => {
    const b = E.rateFor({ code: 'GL', units: 35 }, pairs);
    assert.equal(b.n, 3);
    assert.equal(b.beforeCents, 4000000); assert.equal(b.afterCents, 4200000);
    assert.ok(Math.abs(b.pct - 0.05) < 1e-9);
  });
  check('too few of that size: the same kind, every size; too few of that kind: every renewal', () => {
    assert.equal(E.rateFor({ code: 'GL', units: 200 }, pairs).n, 4);
    assert.equal(E.rateFor({ code: 'UMB', units: 30 }, pairs).label, 'every renewal');
    assert.equal(E.rateFor({ code: 'GL', units: 30 }, []).pct, 0);
  });
  check('paid in full: the whole estimate on the expiry date, and the working is spelled out', () => {
    const e = E.estimateRenewal(pol(), pairs);
    assert.equal(e.estimateCents, 1050000);
    assert.deepEqual(e.payments.map((x) => [x.due_date, x.amountCents]), [['2027-01-15', 1050000]]);
    assert.match(e.how, /\$10,000\.00 × 1\.050 = \$10,500\.00/);
  });
  check('financed: last year\'s schedule a term later, scaled to the estimate, tied to the penny', () => {
    const cash = [{ due_date: '2026-01-15', kind: 'down_payment', amountCents: 200000 },
      ...Array.from({ length: 9 }, (_, i) => ({ due_date: `2026-${String(i + 2).padStart(2, '0')}-15`, kind: 'installment', amountCents: 90001 }))];
    const e = E.estimateRenewal(pol({ pay_type: 'financed', cash }), pairs);
    assert.equal(e.payments.length, 10);
    assert.equal(e.payments[0].due_date, '2027-01-15');
    const sched = 200000 + 9 * 90001;
    assert.equal(e.payments.reduce((t, x) => t + x.amountCents, 0), Math.round(sched * 1.05));
  });
  check('escrowed: no cash from Nova', () => {
    assert.equal(E.estimateRenewal(pol({ pay_type: 'escrow' }), pairs).payments.length, 0);
  });
}

/* A portfolio's cash: its share of each payment, by the premium its properties carry (owner, Nov 27 2026). */
{
  const C = await import('../lib/cash-share.ts');
  const line = (o: any) => ({ policy_id: 'p', property: null, parent: null, entity: null, groups: [], premiumCents: null, ended_date: null, ...o });
  const lines = [
    line({ property: 'Laurel', entity: 'SBM Laurel LLC', groups: ['BHNV CT'], premiumCents: 300000 }),
    line({ property: 'Benton', entity: 'SBM Benton LLC', groups: ['BHNV CT'], premiumCents: 100000, ended_date: '2026-04-20' }),
    line({ property: 'Fales', entity: 'Fales LLC', groups: [], premiumCents: 100000 }),
  ];
  check('nothing picked: the whole payment', () => {
    assert.equal(C.shareOf(lines, '2026-03-01', null).share, 1);
  });
  check('a group carries the premium its properties carry on the policy, on the payment date', () => {
    assert.equal(C.shareOf(lines, '2026-03-01', { dim: 'group', value: 'BHNV CT' }).share, 400000 / 500000);
    // Benton came off in April: after that only Laurel's part is the group's, of what is still on the policy.
    assert.equal(C.shareOf(lines, '2026-05-01', { dim: 'group', value: 'BHNV CT' }).share, 300000 / 400000);
  });
  check('a property, an entity; and equal shares while the breakdown is not entered', () => {
    assert.equal(C.shareOf(lines, '2026-05-01', { dim: 'property', value: 'Fales' }).share, 0.25);
    assert.equal(C.shareOf(lines, '2026-05-01', { dim: 'entity', value: 'SBM Laurel LLC' }).share, 0.75);
    const r = C.shareOf([line({ property: 'A' }), line({ property: 'B' })], '2026-05-01', { dim: 'property', value: 'A' });
    assert.equal(r.share, 0.5); assert.equal(r.equal, true);
  });
  check('payments with no share for the pick drop out; the rest are in whole cents', () => {
    const rows = C.shareRows([{ policy_id: 'p', due_date: '2026-05-15', amount: 1000.01 }, { policy_id: 'q', due_date: '2026-05-15', amount: 50 }],
      new Map([['p', lines]]), { dim: 'group', value: 'BHNV CT' });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].partCents, Math.round(100001 * 0.75));
  });
  check('the shared property filter picks by a test of each line (Reports, Dec 15 2026), with the same shares', () => {
    const byId = lines.map((l, i) => ({ ...l, property_id: ['laurel', 'benton', 'fales'][i] }));
    const pick = { match: (l: any) => ['laurel', 'benton'].includes(l.property_id) };
    assert.equal(C.shareOf(byId, '2026-03-01', pick).share, 400000 / 500000);
    assert.equal(C.shareOf(byId, '2026-05-01', pick).share, 300000 / 400000);
    assert.equal(C.shareOf(byId, '2026-05-01', { match: () => false }).share, 0);
  });
}

/* A renewal's estimated premium spread as the journals will spread it, by property, marked estimated. */
{
  const E = await import('../lib/renewal-estimate.ts');
  check('the estimate spreads in eleven even months and a last with the odd cents, shared by premium, to the cent', () => {
    const est: any = { policy: { id: 'p', code: 'GL', expiration_date: '2027-01-15' }, estimateCents: 1000001 };
    const months = Array.from({ length: 14 }, (_, i) => `${2027 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`);
    const rows = E.estimateAccrualRows([est], months, new Map([['p', [
      { property: 'A', parent: null, entity: 'a', premiumCents: 300, ended_date: null },
      { property: 'B', parent: null, entity: 'b', premiumCents: 100, ended_date: null },
      { property: 'C', parent: null, entity: 'c', premiumCents: 500, ended_date: '2026-06-01' },
    ]]]));
    assert.equal(Math.round(rows.reduce((t, r) => t + r.amount * 100, 0)), 1000001);
    assert.ok(rows.every((r) => r.estimated && r.property !== 'C'));
    assert.equal(new Set(rows.map((r) => r.period_month)).size, 12);
    const a = rows.filter((r) => r.property === 'A').reduce((t, r) => t + r.amount, 0);
    assert.ok(Math.abs(a - 7500.0075) <= 0.12, 'each month ties to the penny, so a line can be off by at most a cent a month');
  });
}

/* A property added at $0, then the premium corrected and split between the two: Rebuild refused it. */
{
  const months = Array.from({ length: 12 }, (_, i) => `${2026 + Math.floor(i / 12)}-${String(i + 1).padStart(2, '0')}-01`);
  const of = (id: string, ms: string[], amount: number) => ms.map((m) => ({ id: `${id}${m}`, allocationId: id, periodMonth: m, amount }));
  const after = (rows: any[], r: { changes: { id: string; amount: number }[] }) => {
    const to = new Map(r.changes.map((x) => [x.id, x.amount]));
    return rows.map((x) => ({ ...x, amount: to.get(x.id) ?? x.amount }));
  };
  check('re-laying a corrected premium ties each property, one added at $0 included, and a second run changes nothing', () => {
    const rows = [...of('a', months, 100), ...of('b', months, 0)];
    const lines = [{ id: 'a', premium: 400.01 }, { id: 'b', premium: 750.06 }];
    const r = A.relayPremium(rows, lines);
    const now = after(rows, r);
    assert.deepEqual(r.missing, []);
    assert.equal(sum(now.filter((x) => x.allocationId === 'a').map((x) => x.amount)), 40001);
    assert.equal(sum(now.filter((x) => x.allocationId === 'b').map((x) => x.amount)), 75006);
    assert.equal(A.relayPremium(now, lines).changes.length, 0);
  });
  check('a property added mid-term keeps the months it was added for, the last taking the odd cents', () => {
    const rows = [...of('b', months.slice(9), 10)].reverse();
    const now = after(rows, A.relayPremium(rows, [{ id: 'b', premium: 100 }]));
    assert.deepEqual(now.map((x) => [x.periodMonth, x.amount]).sort(), [['2026-10-01', 33.33], ['2026-11-01', 33.33], ['2026-12-01', 33.34]]);
  });
  check('a property with premium and no entries is named, not skipped; one at $0 or not entered is fine', () => {
    const r = A.relayPremium([], [{ id: 'x', premium: 5 }, { id: 'y', premium: 0 }, { id: 'z', premium: null }]);
    assert.deepEqual(r, { changes: [], missing: ['x'] });
  });
}

check('the only property follows the premium saved; several, one taken off, or a draft share set on purpose do not', () => {
  const l = (premium: number | null, ended = false) => [{ id: 'a', premium, ended }];
  assert.equal(A.soleLineToMove(l(700.5), 700.5, 650.25, false), 'a');
  assert.equal(A.soleLineToMove(l(700.5), 650.25, 650.25, false), 'a', 'already apart: put right on the next save');
  assert.equal(A.soleLineToMove(l(650.25), 700.5, 650.25, false), null);
  assert.equal(A.soleLineToMove(l(700.5, true), 700.5, 650.25, false), null);
  assert.equal(A.soleLineToMove([...l(1), ...l(2)], 3, 4, false), null);
  assert.equal(A.soleLineToMove(l(null), null, 5, true), 'a');
  assert.equal(A.soleLineToMove(l(700.5), 700.5, 650.25, true), 'a');
  assert.equal(A.soleLineToMove(l(300), 700.5, 650.25, true), null);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
