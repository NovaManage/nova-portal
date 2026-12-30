/**
 * Insurance renewals (owner's changes of Nov 25 2026): the six steps (lib/renewal-flow.ts), the
 * follow-up on a sent email, the exclusions rule (lib/renewal.ts), the binder against the chosen
 * quote (lib/renewal-bind-check.ts), and renewing as one package or as separate policies
 * (lib/renewal-package.ts). Everything is pure, so it runs without a database.
 */
import { fmtMoney } from '../components/ui/format.ts';
import assert from 'node:assert/strict';
import { buildFlow, currentBrokerQuotes, followUpDue, replyTo, STEP_KEYS } from '@/lib/renewal-flow';
import { reviewPoints, toReview, reviewed, pastKey, pastLine, answeredKeys, type ReviewInput } from '@/lib/renewal-review';
import { answersFromRaw, askable, scrubMoney, learningText, suggestionsFromRaw } from '@/lib/renewal-ai-prompts';
import { pastAnswers, learnFacts, ruleSuggestions, mergeSuggestions, type LearnCycle } from '@/lib/renewal-learning';
import { comparablePremium, partsTotal, structureNote, quoteCarriers, quoteCarrierLabel, checkParts, partKind, MAX_PARTS,
  checkCombine, combineOf, takenCost, combineCandidates, MAX_COMBINE, type OtherPolicy } from '@/lib/renewal-package';
import { quoteTitle } from '@/lib/renewal-flow';
import { assess, DEFAULTS, exclusionQuestions, exclusionsWarning, type QuoteInput } from '@/lib/renewal';
import { compareBound, bindProblems, manualItems, sameCarrier, partFor, type QuotedTerms } from '@/lib/renewal-bind-check';
import { canTakeOn, sameCover, ontoPlan, ontoSources, ontoTargets, yearlyRate } from '@/lib/renewal-onto';
import { spreadCents, planLines, packagePartners, combinePartners, combinedKinds, isPackage, isPropertyOrLiability } from '@/lib/renewal-package';

import { readFileSync } from 'node:fs';
import { removedProperties, moveNote } from '@/lib/policy-removed';

let n = 0;
const t = (name: string, fn: () => void) => {
  try { fn(); n++; } catch (e) { console.error(`✗ ${name}`); throw e; }
};

/* ------------------------------------------------------------ the steps */

const TODAY = '2026-11-25';
const task = (sort: number, done = false) => ({ id: `t${sort}`, sort, done_at: done ? '2026-11-20T15:00:00Z' : null });
const tasks = (...done: number[]) => [55, 40, 60, 70, 100].map((s) => task(s, done.includes(s)));
const q = (id: string, o: any = {}) => ({ id, status: 'requested', premium: null, is_incumbent: false,
  brokerage_id: `b-${id}`, brokerages: { name: `Broker ${id}` }, quote_documents: [], ...o });
const cycle = (o: any = {}) => ({ id: 'c1', expiration_date: '2027-01-31', stage: 'not_started', closed_at: null,
  chosen_quote_id: null, renewal_quotes: [], renewal_events: [], renewal_tasks: tasks(), ...o });
const flow = (c: any, o: any = {}) => buildFlow({ cycle: c, settings: DEFAULTS, policyHasDoc: true, successor: null,
  rated: [], today: TODAY, ...o });
const status = (f: any) => Object.fromEntries(f.steps.map((s: any) => [s.key, s.status]));

t('the six steps are in the owner’s order', () => {
  assert.deepEqual(STEP_KEYS, ['ask', 'incumbent', 'others', 'match', 'choose', 'finish']);
  assert.deepEqual(flow(cycle()).steps.map((s: any) => s.key), STEP_KEYS);
});

t('a fresh renewal starts at asking the current broker, and only that step is in hand', () => {
  const f = flow(cycle({ renewal_quotes: [q('inc', { is_incumbent: true, brokerage_id: 'B1' })] }));
  assert.equal(f.currentKey, 'ask');
  assert.equal(f.steps.filter((s: any) => s.status === 'now').length, 1);
});

t('asked by email: step 1 done, step 2 waits on their quote', () => {
  const inc = q('inc', { is_incumbent: true, brokerage_id: 'B1' });
  const f = flow(cycle({ renewal_quotes: [inc], renewal_events: [{ kind: 'email_out', quote_id: 'inc', occurred_at: '2026-11-20T15:00:00Z' }] }));
  assert.equal(status(f).ask, 'done');
  assert.equal(f.currentKey, 'incumbent');
  assert.equal(f.steps[1].waiting, true);
});

t('step 2 needs their quote, the loss runs and other brokers asked', () => {
  const inc = q('inc', { is_incumbent: true, brokerage_id: 'B1', status: 'received', premium: 10000 });
  const base = { renewal_quotes: [inc], renewal_events: [{ kind: 'email_out', quote_id: 'inc', occurred_at: '2026-11-20' }] };
  assert.notEqual(status(flow(cycle(base))).incumbent, 'done');
  // Loss runs filed on the policy count without a tick.
  const withRuns = flow(cycle(base), { lossRunDocs: 1 });
  assert.equal(withRuns.ready.lossRuns, true);
  assert.equal(withRuns.ready.lossRunsFiled, true);
  assert.notEqual(status(withRuns).incumbent, 'done', 'still no other broker asked');
  // Deciding not to shop it finishes step 2 and skips step 3.
  const skipped = flow(cycle({ ...base, renewal_tasks: tasks(70) }), { lossRunDocs: 1 });
  assert.equal(status(skipped).incumbent, 'done');
  assert.equal(status(skipped).others, 'skipped');
  // A tick (loss runs on paper) counts too.
  assert.equal(flow(cycle({ ...base, renewal_tasks: tasks(55) })).ready.lossRuns, true);
});

t('a second quote from the current broker is theirs, not another broker’s', () => {
  const inc = q('inc', { is_incumbent: true, brokerage_id: 'B1' });
  const alt = q('alt', { brokerage_id: 'B1' });
  const other = q('oth', { brokerage_id: 'B2' });
  assert.deepEqual(currentBrokerQuotes([inc, alt, other]).map((x) => x.id), ['inc', 'alt']);
  const f = flow(cycle({ renewal_quotes: [inc, alt, other] }));
  assert.deepEqual(f.others.map((x: any) => x.id), ['oth']);
});

t('step 4 asks the current broker to beat a cheaper quote, and is skipped when nothing is cheaper', () => {
  const inc = q('inc', { is_incumbent: true, brokerage_id: 'B1', status: 'received', premium: 10000 });
  const o1 = q('o1', { status: 'received', premium: 9000 });
  const o2 = q('o2', { status: 'declined' });
  const ev = [{ kind: 'email_out', quote_id: 'inc', occurred_at: '2026-11-20' }];
  const cheaper = flow(cycle({ renewal_quotes: [inc, o1, o2], renewal_events: ev }), { lossRunDocs: 1 });
  assert.equal(cheaper.toBeat?.id, 'o1');
  assert.equal(cheaper.currentKey, 'match');
  const offered = flow(cycle({ renewal_quotes: [inc, o1, o2], renewal_events: ev, renewal_tasks: tasks(100) }), { lossRunDocs: 1 });
  assert.equal(status(offered).match, 'done');
  assert.equal(offered.currentKey, 'choose');
  const dearer = flow(cycle({ renewal_quotes: [inc, { ...o1, premium: 12000 }, o2], renewal_events: ev }), { lossRunDocs: 1 });
  assert.equal(dearer.toBeat, null);
  assert.equal(status(dearer).match, 'skipped');
  assert.equal(dearer.currentKey, 'choose');
  // The current broker's own second carrier counts as theirs when judging what is to beat.
  const own = q('own', { brokerage_id: 'B1', status: 'received', premium: 8500 });
  assert.equal(flow(cycle({ renewal_quotes: [inc, own, o1, o2], renewal_events: ev }), { lossRunDocs: 1 }).toBeat, null);
});

t('a closed renewal opens on its last step', () => {
  const f = flow(cycle({ stage: 'policy_received', closed_at: '2026-12-01T00:00:00Z' }));
  assert.equal(f.currentKey, 'finish');
  assert.equal(f.closed, true);
});

/* ------------------------------------------------------- following up */

t('a request unanswered for three working days needs a follow-up; a newer email or an answer clears it', () => {
  const e = { quote_id: 'q', kind: 'shop_request', sent_at: '2026-11-19T15:00:00Z' };   // Thursday
  assert.equal(followUpDue(e, { status: 'requested' }, [e], '2026-11-24'), 3);           // Fri, Mon, Tue
  assert.equal(followUpDue(e, { status: 'requested' }, [e], '2026-11-23'), null);        // two working days
  assert.equal(followUpDue(e, { status: 'received' }, [e], '2026-11-25'), null);
  const later = { quote_id: 'q', kind: 'reminder', sent_at: '2026-11-24T15:00:00Z' };
  assert.equal(followUpDue(e, { status: 'requested' }, [e, later], '2026-11-25'), null);
  assert.equal(followUpDue({ ...e, kind: 'decline_notice' }, { status: 'requested' }, [e], '2026-11-30'), null);
});

/* --------------------------------------------------------- exclusions */

const quote = (o: Partial<QuoteInput> = {}): QuoteInput => ({
  isIncumbent: false, status: 'received', premium: 9000, coverage: 'equivalent', additionalInsured: true,
  exclusions: [], sublimits: [], standards: [], ...o,
});

t('a quote whose exclusions are not confirmed with the broker says so, none stated included', () => {
  const none = assess(quote({ exclusionsConfirmed: false }), 10000, DEFAULTS);
  assert.ok(none.warnings.includes(exclusionsWarning(0)));
  assert.match(exclusionsWarning(0), /No exclusions stated/);
  const some = assess(quote({ exclusionsConfirmed: false, exclusions: [{ name: 'Mold', stance: 'acceptable' }] }), 10000, DEFAULTS);
  assert.ok(some.warnings.includes(exclusionsWarning(1)));
  const ok = assess(quote({ exclusionsConfirmed: true }), 10000, DEFAULTS);
  assert.equal(ok.warnings.some((w) => /xclusion/.test(w)), false);
  // A warning, never a blocker: the quote can still be the best value.
  assert.equal(none.verdict, 'better');
  // Left out (the renewals list), it is not judged; a quote not yet in is not judged.
  assert.equal(assess(quote(), 10000, DEFAULTS).warnings.length, 0);
  assert.equal(assess(quote({ status: 'requested', premium: null, exclusionsConfirmed: false }), 10000, DEFAULTS).warnings.length, 0);
});

t('the broker is asked about the exclusions shown and about ours the quote is silent on', () => {
  const list = [{ name: 'Assault and battery', stance: 'never' }, { name: 'Mold', stance: 'prefer_not' }, { name: 'War', stance: 'acceptable' }];
  const none = exclusionQuestions([], list);
  assert.match(none[0], /does not state any exclusions/);
  assert.equal(none.length, 3);   // A&B and mold asked about; war is acceptable, not asked
  const shown = exclusionQuestions(['Mold'], list);
  assert.match(shown[0], /Mold/);
  assert.equal(shown.length, 2);
  assert.match(shown[1], /assault and battery/);
});

/* ------------------------------------------------- the binder vs the quote */

const terms: QuotedTerms = {
  premium: 12345.67, carrier: 'Travelers Insurance Company', effective: '2027-01-31', expiration: '2028-01-31',
  exclusions: [{ id: 'x1', name: 'Mold' }],
  sublimits: [{ id: 's1', name: 'Water backup', amount: 25000 }],
  additionalInsured: true,
  standards: [{ id: 'st1', name: 'Replacement cost', severity: 'must', status: 'met' },
    { id: 'st2', name: 'Ordinance or law', severity: 'want', status: null }],
};

t('a binder exactly as quoted has no problems', () => {
  const items = compareBound(terms, {
    carrier: 'Travelers', premium: { total: 12345.67 }, term: { effective: '2027-01-31', expiration: '2028-01-31' },
    exclusions: [{ id: 'x1', name: 'Mold' }], sublimits: [{ id: 's1', amount: 25000 }], additional_insured: true,
    standards: [{ id: 'st1', status: 'met' }],
  });
  assert.deepEqual(bindProblems(items), []);
  assert.ok(items.every((i) => i.status === 'same'));
});

t('a binder off by a cent, on another carrier, with a new exclusion, a lower limit or no AI is caught', () => {
  const items = compareBound(terms, {
    carrier: 'Hartford', premium: { total: 12345.68 }, term: { effective: '2027-02-01', expiration: '2028-01-31' },
    exclusions: [{ id: 'x1', name: 'Mold' }, { id: null, name: 'Assault and battery' }],
    sublimits: [{ id: 's1', amount: 10000 }], additional_insured: false, standards: [{ id: 'st1', status: 'not_met' }],
  });
  const bad = bindProblems(items).map((i) => i.item);
  assert.deepEqual(bad, ['Premium', 'Carrier', 'Starts', 'Exclusion: Assault and battery', 'Sub-limit: Water backup',
    'Nova Realty Management as additional insured', 'Replacement cost']);
});

t('what a short binder does not show is not shown, not a difference', () => {
  const items = compareBound(terms, { premium: { total: 12345.67 } });
  assert.deepEqual(bindProblems(items), []);
  assert.equal(items.find((i) => i.item === 'Carrier')?.status, 'not_shown');
  assert.equal(items.find((i) => i.item === 'Sub-limit: Water backup')?.status, 'not_shown');
});

t('a required standard the binder fails is missing even when the quote did not say', () => {
  const t2 = { ...terms, standards: [{ id: 'st1', name: 'Replacement cost', severity: 'must' as const, status: null }] };
  assert.equal(bindProblems(compareBound(t2, { standards: [{ id: 'st1', status: 'not_met' }] })).length, 1);
  const want = { ...terms, standards: [{ id: 'st2', name: 'Ordinance or law', severity: 'want' as const, status: null }] };
  assert.equal(bindProblems(compareBound(want, { standards: [{ id: 'st2', status: 'not_met' }] })).length, 0);
});

t('carrier names match through "Insurance Company" and the like', () => {
  assert.equal(sameCarrier('Travelers Insurance Company', 'The Travelers'), true);
  assert.equal(sameCarrier('Travelers', 'Hartford'), false);
  assert.equal(sameCarrier(null, 'Hartford'), false);
});

t('the by-hand check lists every heading, starting unchecked', () => {
  const m = manualItems(terms);
  assert.ok(m.some((i) => i.item === 'Sub-limit: Water backup'));
  assert.ok(m.every((i) => i.status === 'not_shown'));
});

/* ------------------------------------------- one package, or two policies */

t('a premium is spread in cents and ties to the penny', () => {
  const s = spreadCents(1000000, [1, 1, 1]);
  assert.equal(s.reduce((a, b) => a + b, 0), 1000000);
  assert.deepEqual(s, [333334, 333333, 333333]);
  assert.deepEqual(spreadCents(100, [0, 0]), [50, 50]);
  assert.deepEqual(spreadCents(0, [3, 1]), [0, 0]);
  const odd = spreadCents(1234567, [123, 456, 789, 1]);
  assert.equal(odd.reduce((a, b) => a + b, 0), 1234567);
});

t('two policies on one property become one package line, with every property carried', () => {
  const prop = [{ property_id: 'p1', entity_id: 'e1', premium: 6000 }, { property_id: 'p2', entity_id: 'e1', premium: 2000 }];
  const gl = [{ property_id: 'p1', entity_id: 'e1', premium: 2000 }];
  const lines = planLines([...prop, ...gl], 11000.01);
  assert.equal(lines.length, 2);
  const total = Math.round(lines.reduce((a, l) => a + (l.premium ?? 0) * 100, 0));
  assert.equal(total, 1100001);
  // p1 carried 8,000 of 10,000, so 80%.
  assert.equal(lines.find((l) => l.property_id === 'p1')?.premium, 8800.01);
  assert.equal(lines.find((l) => l.property_id === 'p2')?.premium, 2200);
});

t('an unknown old share is not guessed', () => {
  const lines = planLines([{ property_id: 'p1', entity_id: 'e1', premium: null }, { property_id: 'p2', entity_id: 'e1', premium: 100 }], 500);
  assert.ok(lines.every((l) => l.premium === null));
  assert.ok(planLines([{ property_id: 'p1', entity_id: 'e1', premium: 100 }], null).every((l) => l.premium === null));
});

t('a package partner is a live property or liability policy sharing a property', () => {
  const self = { id: 'a', propertyIds: ['p1'] };
  const got = packagePartners(self, [
    { id: 'a', propertyIds: ['p1'], code: 'GL' },
    { id: 'b', propertyIds: ['p1'], code: 'GL' },
    { id: 'c', propertyIds: ['p2'], code: 'GL' },
    { id: 'd', propertyIds: ['p1'], code: 'FLOOD' },
    { id: 'e', propertyIds: ['p1'], code: 'PROP', status: 'cancelled' },
    { id: 'f', propertyIds: ['p1'], code: 'PROP', is_draft: true },
  ]);
  assert.deepEqual(got.map((x) => x.id), ['b']);
  assert.equal(isPackage('bop'), true);
  assert.equal(isPackage('GL'), false);
  assert.equal(isPropertyOrLiability('PROP'), true);
});

t('any live policy on the same property can renew together with this one (umbrella and excess too)', () => {
  const self = { id: 'umb', propertyIds: ['willard'] };
  const got = combinePartners(self, [
    { id: 'umb', propertyIds: ['willard'], code: 'UMB' },
    { id: 'xs', propertyIds: ['willard'], code: 'XS' },
    { id: 'gl', propertyIds: ['willard'], code: 'GL' },
    { id: 'far', propertyIds: ['elsewhere'], code: 'XS' },
    { id: 'gone', propertyIds: ['willard'], code: 'XS', status: 'cancelled' },
    { id: 'draft', propertyIds: ['willard'], code: 'XS', is_draft: true },
  ]);
  // A draft counts too: the choice is there while the renewal is still being worked out (owner, Nov 26 2026).
  assert.deepEqual(got.map((x) => x.id), ['xs', 'gl', 'draft']);
});

t('a property and a liability policy combine as a package; anything else as its own kind', () => {
  const types = [{ id: 't-gl', code: 'GL' }, { id: 't-prop', code: 'PROP' }, { id: 't-bop', code: 'BOP' },
    { id: 't-pkg', code: 'PKG' }, { id: 't-umb', code: 'UMB' }, { id: 't-xs', code: 'XS' }];
  const pkg = combinedKinds(types, ['PROP', 'GL']);
  assert.deepEqual(pkg.kinds.map((t) => t.id), ['t-bop', 't-pkg']);
  assert.equal(pkg.preferred, 't-bop');
  const umb = combinedKinds(types, ['UMB', 'XS']);
  assert.equal(umb.kinds.length, types.length);
  assert.equal(umb.preferred, 't-umb');
});

/* ------------------------------------------------- replies (round 2) */

t('a reply recorded after the email answers it, and clears the follow-up', () => {
  const e = { quote_id: 'q', kind: 'shop_request', sent_at: '2026-11-19T15:00:00Z' };
  const before = { kind: 'email_in', quote_id: 'q', occurred_at: '2026-11-18T15:00:00Z' };
  const after = { kind: 'email_in', quote_id: 'q', occurred_at: '2026-11-21T15:00:00Z', body: 'Working on it' };
  const other = { kind: 'email_in', quote_id: 'z', occurred_at: '2026-11-21T15:00:00Z' };
  assert.equal(replyTo(e, [before, other]), null);
  assert.equal(replyTo(e, [before, after])?.body, 'Working on it');
  assert.equal(followUpDue(e, { status: 'requested' }, [e], '2026-11-25', [after]), null);
  assert.equal(followUpDue(e, { status: 'requested' }, [e], '2026-11-25', [before]), 4);
  // The quote coming in is an answer too.
  assert.ok(replyTo(e, [{ kind: 'quote_received', quote_id: 'q', occurred_at: '2026-11-20T10:00:00Z' }]));
});

/* -------------------------------------------- the whole review (round 2) */

const rev = (o: Partial<ReviewInput> = {}): ReviewInput => ({
  received: true, exclusions: [], novaExclusions: [], confirmed: false, standards: [], sublimits: [],
  additionalInsured: true, coverage: 'equivalent', premium: 10000, taxesAndFees: 250, expiringPremium: 10000,
  validUntil: null, today: '2026-11-25', ...o,
});

t('exclusions come first, then everything else that needs a look', () => {
  const pts = reviewPoints(rev({
    exclusions: [{ name: 'Mold', stance: 'prefer_not' }], novaExclusions: [{ name: 'Assault and battery', stance: 'never' }, { name: 'Mold', stance: 'prefer_not' }],
    standards: [{ name: 'Replacement cost', severity: 'must', status: 'not_met' }, { name: 'Ordinance or law', severity: 'want', status: null }],
    sublimits: [{ name: 'Water backup', amount: 10000, minimum: 25000 }], additionalInsured: null, coverage: 'unknown',
    premium: 11000, taxesAndFees: null, validUntil: '2026-11-20',
    comparison: { differences: [{ item: 'Wind deductible', expiring: '1%', offered: '5%', direction: 'worse' }], questions: ['Is terrorism included?'] },
  }));
  assert.equal(pts[0].area, 'Exclusions');
  const areas = [...new Set(pts.map((p) => p.area))];
  assert.deepEqual(areas, ['Exclusions', 'Our standards', 'Sub-limits', 'Additional insured', 'Cover', 'Price', 'Terms', 'From Claude’s comparison']);
  assert.ok(pts.some((p) => /assault and battery/.test(p.text) && p.level === 'info'));
  assert.ok(pts.some((p) => p.text === 'Does not meet: Replacement cost' && p.level === 'stop'));
  assert.ok(pts.some((p) => /Water backup: \$10,000.00, below/.test(p.text)));
  assert.ok(pts.some((p) => /expired on 2026-11-20/.test(p.text)));
  assert.ok(pts.some((p) => /Wind deductible: today 1%, offered 5%/.test(p.text)));
  assert.ok(pts.some((p) => /\$1,000.00 more than today \(\+10.0%\)/.test(p.text)));
  assert.ok(toReview(pts).every((p) => p.level !== 'info'));
});

t('a quote with no exclusions stated is to check; once reviewed with the broker that goes', () => {
  assert.ok(reviewPoints(rev()).some((p) => /No exclusions stated/.test(p.text) && p.level === 'warn'));
  assert.deepEqual(toReview(reviewPoints(rev({ confirmed: true }))), []);
  assert.deepEqual(reviewPoints(rev({ received: false })), []);
});

/* ----------------------------------- package or separate, per quote */

t('a package quote is compared for this policy alone; separate parts by their total', () => {
  const partner = (id: string) => (id === 'gl' ? 2000 : null);
  assert.equal(comparablePremium({ premium: 9500, structure: 'package', package_with_policy_id: 'gl' }, partner), 7500);
  assert.equal(comparablePremium({ premium: 9500, structure: 'package', package_with_policy_id: 'x' }, partner), null);
  assert.equal(comparablePremium({ premium: 9500, structure: 'same' }, partner), 9500);
  assert.equal(partsTotal([{ type_code: 'PROP', premium: 2000.10 }, { type_code: 'GL', premium: 1458.28 }]), 3458.38);
  assert.equal(partsTotal([{ type_code: 'PROP', premium: 1 }, { type_code: 'GL', premium: null }]), null);
  assert.match(structureNote({ premium: 9500, structure: 'package' }, { policy_number: 'GL-1', premium: 2000 })!, /\$7,500.00 for this policy/);
  assert.equal(structureNote({ premium: 9500, structure: 'same' }, null), null);
});

/* A package split with the property at one carrier and the liability at another (owner, Dec 10 2026). */
const split = {
  premium: 9000, structure: 'separate', carriers: { name: 'Travelers' }, brokerages: { name: 'Safeside' },
  structure_parts: [
    { type_code: 'PROP', premium: 6500, carrier_id: 'c-n', carrier_name: 'Travelers' },
    { type_code: 'GL', premium: 2500, carrier_id: 'c-b', carrier_name: 'Lexington Insurance' },
  ],
};

t('a split names each carrier: title, carrier line and the review note', () => {
  assert.deepEqual(quoteCarriers(split), ['Travelers', 'Lexington Insurance']);
  assert.equal(quoteTitle(split), 'Travelers and Lexington Insurance via Safeside');
  assert.equal(quoteCarrierLabel(split), 'Travelers (property) and Lexington Insurance (liability)');
  assert.match(structureNote(split, null)!, /PROP with Travelers \$6,500\.00 and GL with Lexington Insurance \$2,500\.00/);
  // One carrier for both reads as before.
  const one = { ...split, structure_parts: split.structure_parts.map((p) => ({ ...p, carrier_name: 'Travelers' })) };
  assert.equal(quoteTitle(one), 'Travelers via Safeside');
  assert.equal(quoteCarrierLabel(one), 'Travelers');
  assert.doesNotMatch(structureNote(one, null)!, / with /);
  // A split saved before parts had carriers falls back to the quote's carrier.
  assert.deepEqual(quoteCarriers({ ...split, structure_parts: [{ type_code: 'PROP', premium: 1 }, { type_code: 'GL', premium: 1 }] }), ['Travelers']);
  assert.deepEqual(quoteCarriers({ structure: 'same', carriers: { name: 'X' } }), ['X']);
  assert.equal(comparablePremium(split, () => null), 9000);
  assert.equal(partKind('GL'), 'liability'); assert.equal(partKind('UMB'), 'UMB');
});

t('the parts of a split are checked: two to four, each a kind, none twice', () => {
  const p = (type_code: string | null, premium: number | null = 1) => ({ type_code, premium, carrier_id: null });
  assert.ok('error' in checkParts([p('PROP')]));
  assert.ok('error' in checkParts([p('PROP'), p(null)]));
  assert.ok('error' in checkParts([p('PROP'), p('prop')]));
  assert.ok('error' in checkParts([p('PROP'), p('GL'), p('UMB'), p('CRIME'), p('EPL')]));
  const ok = checkParts([p('PROP'), p('GL'), p('UMB'), { type_code: null, premium: null, carrier_id: null }]);
  assert.ok('parts' in ok && ok.parts.length === 3);        // a blank row is left out
  assert.equal(MAX_PARTS, 4);
  assert.equal(partsTotal([{ type_code: 'PROP', premium: 5000.01 }, { type_code: 'GL', premium: 2000.02 }, { type_code: 'UMB', premium: 999.99 }]), 8000.02);
});

/* Every shape a quote has been offered in (owner, Dec 14 2026). Invented policies: two GL policies with no
   property in common, one with two properties and one with three. */
const glA: OtherPolicy = { id: 'gl-a', policy_number: 'GL-A', premium: 3000, lines: [
  { property_id: 'p1', premium: 1800, name: '1 Elm Street' }, { property_id: 'p2', premium: 1200, name: '2 Elm Street' }] };
const glB: OtherPolicy = { id: 'gl-b', policy_number: 'GL-B', premium: 4500, lines: [
  { property_id: 'p3', premium: 1500, name: '3 Oak Street' }, { property_id: 'p4', premium: 2000, name: '4 Oak Street' },
  { property_id: 'p5', premium: null, name: '5 Oak Street' }] };
const others = (id: string) => ({ 'gl-a': glA, 'gl-b': glB } as Record<string, OtherPolicy>)[id] ?? null;

t('two policies with nothing in common combined into one are compared for this policy alone', () => {
  const whole = { premium: 6900, structure: 'package', combine_with: [{ policy_id: 'gl-b', property_ids: null }] };
  assert.equal(comparablePremium(whole, (id) => others(id)?.premium ?? null, others), 2400);   // 6,900 less GL-B's 4,500
  assert.match(structureNote(whole, null, others)!, /also covers GL-B \(\$4,500\.00 today\): compared as \$2,400\.00 for this policy/);
  // Without its lines read, a whole policy is still priced by its premium.
  assert.equal(comparablePremium(whole, (id) => others(id)?.premium ?? null), 2400);
});

t('properties brought in from another policy are priced at their shares today; an unknown share is not guessed', () => {
  const some = { premium: 5000, structure: 'package', combine_with: [{ policy_id: 'gl-b', property_ids: ['p3', 'p4'] }] };
  assert.equal(takenCost(some.combine_with[0], glB), 3500);
  assert.equal(comparablePremium(some, () => null, others), 1500);
  assert.match(structureNote(some, null, others)!, /3 Oak Street, 4 Oak Street from GL-B \(\$3,500\.00 of it today\)/);
  const unknown = { ...some, combine_with: [{ policy_id: 'gl-b', property_ids: ['p5'] }] };
  assert.equal(comparablePremium(unknown, () => null, others), null);
  assert.match(structureNote(unknown, null, others)!, /can’t be compared/);
  // Without the other policy's lines, some of its properties can't be priced at all.
  assert.equal(comparablePremium(some, (id) => others(id)?.premium ?? null), null);
  // Two others at once: each taken off.
  const two = { premium: 9000, structure: 'package', combine_with: [{ policy_id: 'gl-a', property_ids: null }, { policy_id: 'gl-b', property_ids: ['p4'] }] };
  assert.equal(comparablePremium(two, () => null, others), 4000);
});

t('an older package quote with one partner still reads as before', () => {
  const old = { premium: 9500, structure: 'package', package_with_policy_id: 'gl' };
  assert.deepEqual(combineOf(old), [{ policy_id: 'gl', property_ids: null }]);
  assert.equal(comparablePremium(old, (id) => (id === 'gl' ? 2000 : null)), 7500);
  assert.deepEqual(combineOf({ structure: 'same', package_with_policy_id: 'gl' }), []);
});

t('the policies a combined offer takes in are checked', () => {
  const props = (id: string) => (others(id)?.lines ?? []).map((l) => l.property_id!) ;
  assert.ok('error' in checkCombine([], 'me', props));
  assert.ok('error' in checkCombine([{ policy_id: 'me', property_ids: null }], 'me', props));
  assert.ok('error' in checkCombine([{ policy_id: 'gl-a', property_ids: null }, { policy_id: 'gl-a', property_ids: ['p1'] }], 'me', props));
  assert.ok('error' in checkCombine([{ policy_id: 'gl-b', property_ids: [] }], 'me', props));
  const all = checkCombine([{ policy_id: 'gl-b', property_ids: ['p3', 'p4', 'p5'] }], 'me', props);
  assert.ok('entries' in all && all.entries[0].property_ids === null);      // every property ticked is the whole policy
  const some = checkCombine([{ policy_id: 'gl-b', property_ids: ['p4', 'p4', 'zz'] }], 'me', props);
  assert.ok('entries' in some && some.entries[0].property_ids!.join() === 'p4');   // once each, only its own
  // A master policy takes in one for each location: six was refused when three was the limit (owner, Dec 29 2026).
  const many = (k: number) => checkCombine(Array.from({ length: k }, (_, i) => ({ policy_id: `o${i}`, property_ids: null })), 'me', props);
  const six = many(6);
  assert.ok('entries' in six && six.entries.length === 6);
  assert.ok('entries' in many(MAX_COMBINE));
  assert.ok('error' in many(MAX_COMBINE + 1));
});

t('a policy divided by its properties: one kind, properties apart, every property somewhere', () => {
  const own = ['p1', 'p2', 'p3'];
  const part = (props: string[] | null, type_code = 'GL') => ({ type_code, premium: 1000, property_ids: props });
  const ok = checkParts([part(['p1']), part(['p2', 'p3'])], own);
  assert.ok('parts' in ok && ok.parts[1].property_ids!.join() === 'p2,p3');
  assert.ok('error' in checkParts([part(['p1', 'p2']), part(['p2', 'p3'])], own));      // p2 twice on one kind
  assert.ok('error' in checkParts([part(['p1']), part(['p2'])], own));                  // p3 goes nowhere
  assert.ok('error' in checkParts([part([]), part(own)], own));                         // a part with nothing
  // A package as property and liability still carries every property on each.
  const pkg = checkParts([part(null, 'PROP'), part(own, 'GL')], own);
  assert.ok('parts' in pkg && pkg.parts.every((p) => p.property_ids === null));
  // Different kinds may share a property; the same kind may not, even with every property.
  assert.ok('parts' in checkParts([part(['p1'], 'PROP'), part(own, 'GL'), part(['p2', 'p3'], 'PROP')], own));
  const note = structureNote({ premium: 2000, structure: 'separate', structure_parts: [part(['p1']), part(['p2', 'p3'])] }, null, undefined,
    (id) => ({ p1: '1 Elm Street', p2: '2 Elm Street', p3: '3 Oak Street' } as any)[id]);
  assert.match(note!, /GL for 1 Elm Street \$1,000\.00 and GL for 2 Elm Street, 3 Oak Street \$1,000\.00\) in place of this one, divided by property/);
});

t('an offer onto a policy in force is its yearly added premium', () => {
  const onto = { premium: 5538.32, structure: 'onto', onto_policy_id: 'gl-a' };
  assert.equal(comparablePremium(onto, () => null), 5538.32);
  assert.match(structureNote(onto, null, others)!, /added to GL-A instead of renewing: \$5,538\.32 a year added/);
});

t('the policies to combine with: any in force when it ends, most likely first', () => {
  const self = { id: 'me', propertyIds: ['p1'], expiration_date: '2026-12-16', carrier: 'Berkley' };
  const c = (id: string, over: any) => ({ id, policy_number: id, propertyIds: [], expiration_date: '2027-03-01', carrier: 'X', ...over });
  const got = combineCandidates(self, [
    c('Z-other', {}), c('A-same-day', { expiration_date: '2026-12-16' }), c('B-carrier', { carrier: 'Berkley' }),
    c('C-shares', { propertyIds: ['p1'] }), c('D-ended', { expiration_date: '2026-11-01' }), c('E-cancelled', { status: 'cancelled' }),
    c('G-shares-ended', { propertyIds: ['p1'], expiration_date: '2026-11-01' }),
    c('me', {}), c('F-same-day-carrier', { expiration_date: '2026-12-16', carrier: 'Berkley' }),
  ]).map((x) => x.id);
  assert.deepEqual(got, ['C-shares', 'G-shares-ended', 'F-same-day-carrier', 'A-same-day', 'B-carrier', 'Z-other']);
});

t('each binder of a split is checked against its own part', () => {
  const terms: QuotedTerms = { premium: 9000, carrier: 'Travelers and Lexington Insurance', effective: '2027-01-31',
    expiration: '2028-01-31', exclusions: [], sublimits: [], additionalInsured: true, standards: [],
    parts: [{ kind: 'property', carrier: 'Travelers', premium: 6500 }, { kind: 'liability', carrier: 'Lexington Insurance', premium: 2500 }] };
  const gl = compareBound(terms, { carrier: 'Lexington Insurance Company', premium: { total: 2500 } });
  assert.equal(gl.find((i) => i.item === 'Premium')!.status, 'same');
  assert.equal(gl.find((i) => i.item === 'Carrier')!.status, 'same');
  assert.equal(gl.find((i) => i.item === 'Which policy of the offer')!.bound, 'liability');
  // The property binder at the wrong price: found by its carrier, the price differs.
  const prop = compareBound(terms, { carrier: 'Travelers Insurance', premium: { total: 6600 } });
  assert.equal(prop.find((i) => i.item === 'Premium')!.status, 'differs');
  assert.equal(prop.find((i) => i.item === 'Premium')!.quoted, '$6,500.00');
  // A binder from neither carrier at neither price is checked against the whole offer, and differs.
  const odd = compareBound(terms, { carrier: 'Someone Else', premium: { total: 100 } });
  assert.equal(partFor(terms.parts!, { carrier: 'Someone Else', premium: { total: 100 } }), null);
  assert.equal(bindProblems(odd).length, 2);
  // Both parts with one carrier: the premium tells them apart.
  const same = terms.parts!.map((x) => ({ ...x, carrier: 'Travelers' }));
  assert.equal(partFor(same, { carrier: 'Travelers', premium: { total: 2500 } })!.kind, 'liability');
});

t('step 4 judges a package quote by its price for this policy', () => {
  const inc = q('inc', { is_incumbent: true, brokerage_id: 'B1', status: 'received', premium: 8000 });
  const pkg = q('pkg', { status: 'received', premium: 9500, structure: 'package', package_with_policy_id: 'gl' });
  const o2 = q('o2', { status: 'declined' });
  const ev = [{ kind: 'email_out', quote_id: 'inc', occurred_at: '2026-11-20' }];
  const priceOf = (x: any) => comparablePremium(x, (id) => (id === 'gl' ? 2000 : null));
  const f = flow(cycle({ renewal_quotes: [inc, pkg, o2], renewal_events: ev }), { lossRunDocs: 1, priceOf });
  assert.equal(f.toBeat?.id, 'pkg');   // 7,500 for this policy against 8,000
  const raw = flow(cycle({ renewal_quotes: [inc, pkg, o2], renewal_events: ev }), { lossRunDocs: 1 });
  assert.equal(raw.toBeat, null);      // without the rule the package looked dearer
});


/* ------------------------------- the broker's answers, point by point (Dec 2 2026) */

const ans = (outcome: any, note: string | null = null) => ({ outcome, note, at: '2026-12-02T15:00:00Z' });
const quoteWithPoints = (o: Partial<ReviewInput> = {}) => rev({
  exclusions: [{ id: 'x-ab', name: 'Assault and battery', stance: 'never' }],
  standards: [{ id: 's-rc', name: 'Replacement cost', severity: 'must', status: null }],
  sublimits: [{ id: 'l-wb', name: 'Water backup', amount: null, minimum: 25000 }],
  additionalInsured: null, ...o,
});

t('each point has a key that holds while the fact behind it does', () => {
  const keys = reviewPoints(quoteWithPoints()).map((p) => p.key);
  for (const k of ['excl:x-ab', 'excl:list', 'std:s-rc', 'sub:l-wb', 'ai']) assert.ok(keys.includes(k), k);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(pastKey('cmp:wind deductible'), 'cmp');
  assert.equal(pastKey('std:s-rc'), 'std:s-rc');
});

t('an answered point stops counting; still open keeps it; a quote is reviewed when none is left', () => {
  const all = toReview(reviewPoints(quoteWithPoints())).map((p) => p.key);
  assert.deepEqual(all.sort(), ['ai', 'excl:list', 'excl:x-ab', 'std:s-rc', 'sub:l-wb']);
  const some = reviewPoints(quoteWithPoints({ answers: { ai: ans('confirmed'), 'std:s-rc': ans('open', 'asking the carrier') } }));
  assert.ok(!toReview(some).some((p) => p.key === 'ai'));
  assert.ok(toReview(some).some((p) => p.key === 'std:s-rc'));
  assert.equal(some.find((p) => p.key === 'ai')?.answer?.outcome, 'confirmed');
  const done = reviewPoints(quoteWithPoints({ answers: { ai: ans('confirmed'), 'std:s-rc': ans('corrected'), 'sub:l-wb': ans('accepted', 'no carrier offers more'),
    'excl:x-ab': ans('accepted', 'only market for this building'), 'excl:list': ans('confirmed', 'Broker email, Dec 2') } }));
  assert.ok(reviewed(done));
  assert.ok(!reviewed(some));
});

t('answering whether the exclusions are the whole list confirms them, and the point keeps its answer', () => {
  const pts = reviewPoints(rev({ novaExclusions: [{ id: 'x-mold', name: 'Mold', stance: 'prefer_not' }], answers: { 'excl:list': ans('confirmed', 'none') } }));
  const list = pts.find((p) => p.key === 'excl:list');
  assert.equal(list?.answer?.outcome, 'confirmed');
  assert.ok(!pts.some((p) => p.key.startsWith('excl:silent:')), 'silent ones go once the list is confirmed');
  // An older confirmation, made before answers were kept, still clears the point.
  assert.ok(!reviewPoints(rev({ confirmed: true })).some((p) => p.key === 'excl:list'));
});

t('a quote that takes away what was agreed last year says so', () => {
  const pts = reviewPoints(rev({ confirmed: true,
    exclusions: [{ id: 'x-mold', name: 'Mold', stance: 'acceptable' }],
    sublimits: [{ id: 'l-wb', name: 'Water backup', amount: 10000, minimum: null }],
    expiring: { exclusions: [], sublimits: [{ id: 'l-wb', name: 'Water backup', amount: 25000 }], additionalInsured: true } }));
  assert.ok(pts.some((p) => p.key === 'was:excl:x-mold' && p.level === 'warn' && /which today’s policy does not/.test(p.text)));
  assert.ok(pts.some((p) => p.key === 'was:sub:l-wb' && /\$10,000.00, less than the \$25,000.00 today/.test(p.text)));
});

t('what was answered before on the same point is shown with it', () => {
  const past = pastAnswers([
    { quote_id: 'old1', point_key: 'sub:l-wb', outcome: 'accepted', note: 'carrier max', answered_at: '2026-01-01' },
    { quote_id: 'old2', point_key: 'sub:l-wb', outcome: 'accepted', note: 'still the max', answered_at: '2026-06-01' },
    { quote_id: 'old3', point_key: 'sub:l-wb', outcome: 'corrected', note: null, answered_at: '2026-03-01' },
    { quote_id: 'old4', point_key: 'sub:l-wb', outcome: 'open', note: 'asked', answered_at: '2026-07-01' },
    { quote_id: 'mine', point_key: 'sub:l-wb', outcome: 'accepted', note: 'this renewal', answered_at: '2026-12-01' },
  ], new Set(['mine']));
  assert.deepEqual(past['sub:l-wb'], { confirmed: 0, corrected: 1, accepted: 2, lastNote: 'still the max' });
  assert.equal(pastLine(past['sub:l-wb']), 'Before: accepted 2, corrected by the broker 1 of 3 times (last: “still the max”)');
  const pts = reviewPoints(quoteWithPoints({ past }));
  assert.match(pts.find((p) => p.key === 'sub:l-wb')?.past ?? '', /accepted 2/);
});

t('the quote rating follows the answers: accepted stops ruling it out, confirmed clears a warning', () => {
  const base: QuoteInput = { isIncumbent: false, status: 'received', premium: 9000, coverage: 'equivalent', additionalInsured: null,
    exclusions: [{ id: 'x-ab', name: 'Assault and battery', stance: 'never' }], sublimits: [],
    standards: [{ id: 's-rc', name: 'Replacement cost', severity: 'must', status: 'not_met' }] };
  const before = assess(base, 10000, DEFAULTS);
  assert.equal(before.blockers.length, 2);
  const after = assess({ ...base, answered: { 'excl:x-ab': 'accepted', 'std:s-rc': 'accepted', ai: 'confirmed' } }, 10000, DEFAULTS);
  assert.deepEqual(after.blockers, []);
  assert.ok(after.warnings.includes('Excludes assault and battery (accepted)'));
  assert.ok(!after.warnings.includes('Additional insured not confirmed'));
});

/* ------------------------------- follow-ups on what is asked of a quote already in */

t('questions on a quote are followed up until an answer is recorded', () => {
  const e = { id: 'e', kind: 'quote_questions', quote_id: 'q', sent_at: '2026-11-18T15:00:00Z' };
  const quote = { id: 'q', status: 'received', quote_review_answers: [] as any[] };
  assert.equal(followUpDue(e, quote, [e], TODAY), 5);
  assert.equal(followUpDue(e, { ...quote, quote_review_answers: [{ outcome: 'open', answered_at: '2026-11-19T10:00:00Z' }] }, [e], TODAY), 5);
  assert.equal(followUpDue(e, { ...quote, quote_review_answers: [{ outcome: 'confirmed', answered_at: '2026-11-19T10:00:00Z' }] }, [e], TODAY), null);
});

t('a correction asked of the binder is followed up until it is checked again', () => {
  const e = { id: 'e', kind: 'bind_correction', quote_id: 'q', sent_at: '2026-11-18T15:00:00Z' };
  const quote = { id: 'q', status: 'received', bind_checked_at: '2026-11-18T14:00:00Z' };
  assert.equal(followUpDue(e, quote, [e], TODAY), 5);
  assert.equal(followUpDue(e, { ...quote, bind_checked_at: '2026-11-21T09:00:00Z' }, [e], TODAY), null);
});

t('asked to beat a cheaper quote: the step waits on their answer and is followed up', () => {
  const inc = q('inc', { is_incumbent: true, brokerage_id: 'B1', status: 'received', premium: 9000 });
  const o1 = q('o1', { status: 'received', premium: 8000 });
  const o2 = q('o2', { status: 'declined' });
  const ev = [{ kind: 'email_out', quote_id: 'inc', occurred_at: '2026-11-10' }];
  const c = cycle({ renewal_quotes: [inc, o1, o2], renewal_events: ev });
  const before = flow(c, { lossRunDocs: 1 });
  assert.equal(before.steps.find((s) => s.key === 'match')?.waiting, false);
  const email = { id: 'm', kind: 'match_invitation', quote_id: 'inc', sent_at: '2026-11-18T15:00:00Z' };
  const after = flow(c, { lossRunDocs: 1, emails: [email] });
  const step = after.steps.find((s) => s.key === 'match')!;
  assert.equal(step.waiting, true);
  assert.match(step.summary, /waiting for their answer/);
  assert.equal(followUpDue(email, inc, [email], TODAY), 5);
  // "They can't beat it" is their reply on record: no follow-up.
  assert.equal(followUpDue(email, inc, [email], TODAY, [{ kind: 'email_in', quote_id: 'inc', occurred_at: '2026-11-20T10:00:00Z' }]), null);
});

/* ------------------------------- learning from the renewals */

const lq = (id: string, o: any = {}) => ({ id, is_incumbent: false, status: 'received', price: 10000, carrier_changed: false,
  standards: [], sublimits: [], exclusions: [], additional_insured: true, coverage: 'equivalent', answers: [], bind_problems: [], ...o });
const lc = (id: string, chosen: string, quotes: any[], o: any = {}): LearnCycle => ({ id, policy_type: 'Property', closed: true, abandoned: false,
  expiring_premium: 10000, chosen_id: chosen, decision_note: null, quotes, ...o });
const OURS = {
  standards: [{ id: 's-rc', name: 'Replacement cost', severity: 'must' }, { id: 's-ol', name: 'Ordinance or law', severity: 'want' }],
  sublimits: [{ id: 'l-wb', name: 'Water backup', minimum_amount: 25000 }],
  exclusions: [{ id: 'x-ab', name: 'Assault and battery', stance: 'never' }],
};

t('the facts: how we choose, in counts and percentages', () => {
  const f = learnFacts([
    lc('c1', 'a', [lq('a', { price: 9000 }), lq('b', { price: 9500, is_incumbent: true })], { decision_note: 'cheapest, same cover' }),
    lc('c2', 'b', [lq('a', { price: 9000 }), lq('b', { price: 11000, is_incumbent: true })]),
    lc('c3', '', [lq('a')], { chosen_id: null, closed: false }),
  ], OURS as any);
  assert.equal(f.renewals, 3); assert.equal(f.decided, 2);
  assert.equal(f.cheapestChosen, 1); assert.equal(f.incumbentKept, 1);
  assert.deepEqual(f.changes, [-10, 10]);
  assert.deepEqual(f.reasons, ['cheapest, same cover']);
});

t('a must we keep choosing quotes short of, a minimum we keep going under, a never we accepted: each suggested', () => {
  const short = (id: string) => lq(id, { standards: [{ id: 's-rc', status: 'not_met' }], sublimits: [{ id: 'l-wb', amount: id === 'a' ? 15000 : 20000 }],
    exclusions: id === 'a' ? ['x-ab'] : [], answers: [{ point_key: 'std:s-rc', outcome: 'accepted', note: 'not offered on frame buildings' }] });
  const f = learnFacts([lc('c1', 'a', [short('a')]), lc('c2', 'b', [short('b')])], OURS as any);
  const s = ruleSuggestions(f);
  const std = s.find((x) => x.target_id === 's-rc');
  assert.deepEqual(std?.proposed, { severity: 'want' });
  assert.match(std!.evidence, /not offered on frame buildings/);
  assert.deepEqual(s.find((x) => x.target_id === 'l-wb')?.proposed, { minimum_amount: 15000 });
  assert.deepEqual(s.find((x) => x.target_id === 'x-ab')?.proposed, { stance: 'prefer_not' });
  // Once is not a pattern for a must or a minimum.
  const once = ruleSuggestions(learnFacts([lc('c1', 'a', [short('b')])], OURS as any));
  assert.ok(!once.some((x) => x.target_id === 's-rc' || x.target_id === 'l-wb'));
});

t('Claude’s suggestion on the same item as a rule’s is left out; every one starts open', () => {
  const rule = { id: 'rule:std:s-rc', kind: 'standard', action: 'change', target_id: 's-rc', name: 'Replacement cost', proposed: { severity: 'want' },
    why: '', evidence: '', source: 'rules' } as any;
  const dup = { ...rule, id: 'claude:0', source: 'claude' };
  const other = { ...rule, id: 'claude:1', target_id: null, action: 'add', name: 'Equipment breakdown', source: 'claude' };
  const m = mergeSuggestions([rule], [dup, other]);
  assert.deepEqual(m.map((x) => x.id), ['rule:std:s-rc', 'claude:1']);
  // The same note on how we work, worded by the rule and by Claude, is kept once.
  const note = { id: 'rule:stdask:s-ol', kind: 'process', action: 'note', target_id: 's-ol', name: 'Ordinance or law — Coverage A', proposed: null, why: '', evidence: '', source: 'rules' } as any;
  const again = { ...note, id: 'claude:2', target_id: null, name: 'Ask brokers to state Ordinance or law Coverage A', source: 'claude' };
  assert.deepEqual(mergeSuggestions([note], [again]).map((x) => x.id), ['rule:stdask:s-ol']);
  assert.ok(m.every((x) => x.status === 'open'));
});

/* ------------------------------- from the two reviews and the real-model run (Dec 2 2026) */

t('confirming something we never accept does not settle it: only accepting it with a reason does', () => {
  const pts = reviewPoints(quoteWithPoints({ answers: { 'excl:x-ab': ans('confirmed', 'broker confirms A&B is excluded') } }));
  assert.ok(toReview(pts).some((p) => p.key === 'excl:x-ab'), 'still to review');
  const base: QuoteInput = { isIncumbent: false, status: 'received', premium: 9000, coverage: 'equivalent', additionalInsured: true,
    exclusions: [{ id: 'x-ab', name: 'Assault and battery', stance: 'never' }], sublimits: [] };
  for (const outcome of ['confirmed', 'corrected'] as const) {
    assert.deepEqual(assess({ ...base, answered: { 'excl:x-ab': outcome } }, 10000, DEFAULTS).blockers, ['Excludes assault and battery'], outcome);
  }
  assert.deepEqual(assess({ ...base, answered: { 'excl:x-ab': 'accepted' } }, 10000, DEFAULTS).blockers, []);
});

t('an answer holds only while the point reads as it did when answered', () => {
  // "Confirmed" while additional insured was unknown; the quote now says Nova is not named.
  const was = 'Nova Realty Management as additional insured is not confirmed';
  const pts = reviewPoints(quoteWithPoints({ additionalInsured: false, answers: { ai: { ...ans('confirmed'), text: was } } }));
  const ai = pts.find((p) => p.key === 'ai')!;
  assert.equal(ai.answer, null); assert.equal(ai.stale?.outcome, 'confirmed');
  assert.ok(toReview(pts).some((p) => p.key === 'ai'));
  assert.equal(answeredKeys(pts).ai, undefined, 'the rating does not count it');
  // Accepted at $50,000; a revised quote drops it to $10,000.
  const subPts = reviewPoints(quoteWithPoints({ sublimits: [{ id: 'l-wb', name: 'Water backup', amount: 10000, minimum: 25000 }],
    answers: { 'sub:l-wb': { ...ans('accepted', 'carrier max'), text: 'Water backup: $50,000.00, below the $25,000.00 we ask for' } } }));
  assert.ok(toReview(subPts).some((p) => p.key === 'sub:l-wb'));
  // The same words: it holds.
  const same = reviewPoints(quoteWithPoints({ answers: { ai: { ...ans('confirmed'), text: was } } }));
  assert.equal(same.find((p) => p.key === 'ai')?.answer?.outcome, 'confirmed');
});

t('Claude’s answers: only points asked, nothing accepted, a correction only with its fact', () => {
  const asked = [{ key: 'excl:x-ab' }, { key: 'sub:l-wb' }, { key: 'std:s-rc' }, { key: 'ai' }, { key: 'structure' }];
  const raw = (o: any) => ({ note: '', amount: null, status: null, named: null, coverage: null, valid_until: null, excluded: null, ...o });
  const got = answersFromRaw([
    raw({ key: 'excl:x-ab', outcome: 'corrected', excluded: true }),     // confirms it is excluded: a confirmation
    raw({ key: 'sub:l-wb', outcome: 'corrected', amount: null }),        // no figure: no correction value
    raw({ key: 'std:s-rc', outcome: 'corrected', status: 'maybe' }),    // not a status: no value
    raw({ key: 'ai', outcome: 'accepted' }),                             // never accepted
    raw({ key: 'made-up', outcome: 'confirmed' }),                       // not asked
    raw({ key: 'structure', outcome: 'confirmed' }),                     // never asked of Claude
  ] as any, asked);
  assert.deepEqual(got.map((x) => [x.key, x.outcome, x.value]), [['excl:x-ab', 'confirmed', null], ['sub:l-wb', 'corrected', null], ['std:s-rc', 'corrected', null]]);
  assert.ok(!askable('price:more') && !askable('cmp:wind') && !askable('structure') && askable('sub:l-wb'));
});

t('no premium in dollars goes to Claude in a typed note; limits go as the office writes them', () => {
  assert.equal(scrubMoney('Chose Travelers at $48,200, $6k under the incumbent'), 'Chose Travelers at [amount], [amount] under the incumbent');
  assert.equal(scrubMoney('quoted 12,400.00 by Ironshore'), 'quoted [amount] by Ironshore');
  const f = learnFacts([lc('c1', 'a', [lq('a', { sublimits: [{ id: 'l-wb', amount: 15000 }] })], { decision_note: 'cheapest at $9,412.50' })], OURS as any);
  const text = learningText(OURS as any, f);
  assert.ok(!text.includes('9,412') && text.includes('[amount]'));
  assert.ok(text.includes('"minimum_amount":"$25,000"') && text.includes('"$15,000"'), 'limits written as dollars');
});

t('Claude’s learning suggestions: one of ours of the same kind, or new; a value it can take', () => {
  const r = (o: any) => ({ kind: 'standard', action: 'change', target_id: 's-rc', name: 'x', severity: 'want', stance: null, minimum_amount: null, requirement: null, why: '', evidence: '', ...o });
  const kept = suggestionsFromRaw([r({}), r({ target_id: 'l-wb' }), r({ kind: 'exclusion', target_id: 's-rc', stance: 'prefer_not' }),
    r({ kind: 'sublimit', target_id: 'l-wb', minimum_amount: -5 }), r({ action: 'add', target_id: 'zzz', name: 'Equipment breakdown' })] as any, OURS as any);
  assert.deepEqual(kept.map((k) => [k.kind, k.action, k.target_id]), [['standard', 'change', 's-rc'], ['sublimit', 'change', 'l-wb'], ['standard', 'add', null]]);
  assert.equal(kept[1].proposed?.minimum_amount, null, 'a negative minimum is not taken');
});

t('nothing is chased on a finished renewal, or of a quote out of the running', () => {
  const e = { id: 'e', kind: 'quote_questions', quote_id: 'q', cycle_id: 'c', sent_at: '2026-11-18T15:00:00Z' };
  const quote = { id: 'q', status: 'received', quote_review_answers: [] as any[] };
  assert.equal(followUpDue(e, quote, [e], TODAY, [], { id: 'c', closed_at: null, chosen_quote_id: null }), 5);
  assert.equal(followUpDue(e, quote, [e], TODAY, [], { id: 'c', closed_at: '2026-11-20T00:00:00Z' }), null);
  assert.equal(followUpDue(e, quote, [e], TODAY, [], { id: 'c', closed_at: null, chosen_quote_id: 'other' }), null);
  assert.equal(followUpDue(e, { ...quote, status: 'declined' }, [e], TODAY, [], null), null);
  const m = { ...e, kind: 'match_invitation' };
  assert.equal(followUpDue(m, quote, [m], TODAY, [], { id: 'c', closed_at: null, renewal_tasks: [{ sort: 100, done_at: '2026-11-20' }] }), null);
});

t('a standard counts only on quotes for the kinds of policy it applies to', () => {
  const ours = { ...OURS, standards: [{ id: 's-rc', name: 'Replacement cost', severity: 'must', policy_type_ids: ['PROP'] }] };
  const f = learnFacts([
    lc('c1', 'a', [lq('a', { standards: [] })], { policy_type_id: 'GL' }),
    lc('c2', 'b', [lq('b', { standards: [] })], { policy_type_id: 'GL' }),
    lc('c3', 'c', [lq('c', { standards: [] })], { policy_type_id: 'PROP' }),
  ], ours as any);
  assert.equal(f.standards[0].notShown, 1, 'the liability quotes are not counted');
});

/* ---------------- renewed by adding it to a policy already in force (owner, Dec 2 2026) */

// 2-8 Baldwin's Ace policy expired Nov 1 2026; Lexington 019000417-01 runs Apr 20 2026 to Apr 20 2027.
const ace = { id: 'ace', policy_number: 'FSF10000417 001', effective_date: '2025-11-01', expiration_date: '2026-11-01',
  status: 'active', pay_type: 'financed', propertyIds: ['baldwin'] };
const lex = { id: 'lex', policy_number: '019000417-01', effective_date: '2026-04-20', expiration_date: '2027-04-20',
  status: 'active', pay_type: 'financed', propertyIds: ['benton', 'laurel'] };
const baldwin = [{ propertyId: 'baldwin', name: '2-8 Baldwin Street' }];
const plan = (o: any = {}) => ontoPlan({ old: ace, target: lex, from: '2026-11-01', properties: baldwin,
  premiums: { baldwin: '4,200.00' }, financeChoice: 'existing', ...o });

t('a policy in force past the expiry can take the property on', () => {
  assert.equal(canTakeOn(ace, lex), true);
  // Not one that ends by then, not a draft, not a cancelled one, not one that starts after, not itself.
  assert.equal(canTakeOn(ace, { ...lex, expiration_date: '2026-11-01' }), false);
  assert.equal(canTakeOn(ace, { ...lex, is_draft: true }), false);
  assert.equal(canTakeOn(ace, { ...lex, status: 'cancelled' }), false);
  assert.equal(canTakeOn(ace, { ...lex, effective_date: '2026-12-01' }), false);
  assert.equal(canTakeOn(ace, ace), false);
  // Only the same kind of cover, or a package for a property or liability policy; never an umbrella.
  assert.equal(canTakeOn({ ...ace, code: 'PROP' }, { ...lex, code: 'PROP' }), true);
  assert.equal(canTakeOn({ ...ace, code: 'PROP' }, { ...lex, code: 'BOP' }), true);
  assert.equal(canTakeOn({ ...ace, code: 'PROP' }, { ...lex, code: 'UMB' }), false);
  assert.equal(canTakeOn({ ...ace, code: 'GL' }, { ...lex, code: 'PROP' }), false);
  assert.equal(sameCover('UMB', 'UMB'), true);
  assert.equal(sameCover(null, 'UMB'), true);
  assert.deepEqual(ontoTargets(ace, [lex, ace, { ...lex, id: 'old', expiration_date: '2026-06-01' }]).map((x) => x.id), ['lex']);
  // From the other side: the expiring policies this one can take on.
  assert.deepEqual(ontoSources(lex, [ace, { ...ace, id: 'draft', is_draft: true }, { ...ace, id: 'later', expiration_date: '2027-05-01' }])
    .map((x) => x.id), ['ace']);
});

t('the plan adds each property at the endorsement figure', () => {
  const r = plan();
  assert.ok('lines' in r);
  assert.deepEqual(r.lines, [{ propertyId: 'baldwin', name: '2-8 Baldwin Street', premium: 4200 }]);
  // Zero is a value: a carrier that charged nothing is entered as 0, not left blank.
  const z = plan({ premiums: { baldwin: '0' } });
  assert.ok('lines' in z && z.lines[0].premium === 0);
});

t('the plan refuses what would not tie together', () => {
  const err = (o: any) => { const r = plan(o); assert.ok('error' in r, JSON.stringify(r)); return r.error; };
  assert.match(err({ premiums: { baldwin: '' } }), /Give the premium for 2-8 Baldwin/);
  assert.match(err({ premiums: { baldwin: 'abc' } }), /isn’t a figure/);
  assert.match(err({ premiums: { baldwin: '-5' } }), /isn’t a figure/);
  assert.match(err({ from: null }), /Give the date/);
  assert.match(err({ from: '2027-05-01' }), /inside 019000417-01’s term/);
  // Before the old policy ended it is a move, not a renewal: nothing is written off here.
  assert.match(err({ from: '2026-10-15' }), /still runs on that date/);
  assert.match(err({ target: { ...lex, propertyIds: ['baldwin'] } }), /already on 019000417-01/);
  assert.match(err({ target: { ...lex, is_draft: true } }), /still a draft/);
  assert.match(err({ old: { ...ace, code: 'PROP' }, target: { ...lex, code: 'UMB' } }), /different kind of policy/);
  assert.match(err({ target: { ...lex, expiration_date: '2026-11-01' } }), /can’t carry the cover on/);
  // A financed policy needs to know how the lender handled it; a second note is for one property.
  assert.match(err({ financeChoice: null }), /is financed/);
  assert.match(err({ financeChoice: 'new', properties: [...baldwin, { propertyId: 'x', name: '9 X St' }],
    premiums: { baldwin: '1', x: '1' } }), /one property/);
  const notFinanced = plan({ target: { ...lex, pay_type: 'direct' }, financeChoice: null });
  assert.ok('lines' in notFinanced);
});

t('the added premium is set beside a year as a quote would be', () => {
  // 4,200 for Nov 1 to Apr 20 (170 days) is about 9,017.65 a year.
  assert.equal(yearlyRate(4200, '2026-11-01', '2027-04-20'), 9017.65);
  assert.equal(yearlyRate(1000, '2026-01-01', '2027-01-01'), 1000);
  assert.equal(yearlyRate(1000, '2027-04-20', '2027-04-20'), null);
});

/* ------------------------------------------ ended, moved and removed (owner, Dec 29 2026) */
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const between = (s: string, a: string, b: string) => { const i = s.indexOf(a); assert.ok(i >= 0, a); const j = s.indexOf(b, i); return s.slice(i, j < 0 ? undefined : j); };

t('the database takes what the portal saves: a rewritten policy with its day, and as many policies as MAX_COMBINE', () => {
  const sql = src('scripts/sql/2027-02-14-insurance-rewrite-and-combine.sql');
  assert.match(sql, /status in \('cancelled', 'rewritten'\) and cancellation_date is not null/);
  assert.equal(Number(/jsonb_array_length\(combine_with\) between 1 and (\d+)/.exec(sql)?.[1]), MAX_COMBINE);
  assert.match(between(src('lib/renewal-actions.ts'), 'export async function renewAsPackage', 'export async function renewAsSeparate'), /length: MAX_COMBINE/);
});

t('a rewrite that does not take leaves nothing behind', () => {
  const fn = between(src('lib/actions.ts'), 'export async function rewritePolicy', '/* ---');
  assert.ok(fn.indexOf("removeRows(sb, 'accrual_entries', madeIds)") > 0);
  assert.ok(fn.indexOf("status: 'rewritten'") < fn.indexOf('recordAction('), 'the action is recorded only once the policy is marked');
});

t('a rewrite undone or reopened takes its link off, or puts back the property move it stood in for', () => {
  const s = src('lib/actions.ts');
  const undo = between(s, 'async function unlinkRewrite', 'export async function undoAction');
  assert.match(undo, /kind: 'property_move'/);
  assert.match(undo, /not\('effective_date', 'is', null\)/, 'a link made by hand stays');
  assert.match(between(s, 'export async function undoAction', 'export async function reopenPolicy'), /unlinkRewrite\(/);
  assert.match(between(s, 'export async function reopenPolicy', '/* ---'), /unlinkRewrite\(/);
});

t('a property move never takes the place of a renewal link', () => {
  const fn = between(src('lib/renewal-actions.ts'), 'export async function linkPropertyMove', '/* ---');
  assert.match(fn, /ignoreDuplicates: true/);
  assert.match(fn, /\.eq\('kind', 'property_move'\)/);
  assert.equal(moveNote(null, '12 Elm Street'), '12 Elm Street moved onto this policy');
  assert.equal(moveNote('12 Elm Street moved onto this policy', '9 Oak Avenue'), '12 Elm Street, 9 Oak Avenue moved onto this policy');
  assert.equal(moveNote('12 Elm Street moved onto this policy', '12 Elm Street'), null);
});

t('ending a policy: the preview and the posting share one plan, which leaves removed properties out', () => {
  const s = src('lib/actions.ts');
  const plans = between(s, 'async function planCancellation', 'export type WriteOffPreview');
  assert.equal(plans.match(/planEnding\(policy, ledger\.entries, ledger\.removals/g)?.length, 2);
  assert.doesNotMatch(plans, /generateCancellation\(/);
  const preview = between(s, 'export async function previewWriteOff', 'export async function cancelPolicy');
  assert.match(preview, /await planCancellation\(sb, policyId, fd\)/);
  assert.match(preview, /await planRewrite\(sb, policyId, fd\)/);
  assert.match(between(s, 'export async function cancelPolicy', 'export async function recordRefund'), /await planCancellation\(sb, policyId, fd\)/);
  assert.match(between(s, 'export async function recordRefund', 'export async function rewritePolicy'), /planRefundDifference\(ledger\.entries, ledger\.removals, amount\)/);
  assert.match(between(s, 'export async function rewritePolicy', '/* ---'), /await planRewrite\(sb, policyId, fd\)/);
  // A removal's true-up to its return premium is the removal's too, for a refund and for a reopening.
  assert.match(between(s, 'async function removalsOf', 'async function premiumLedger'), /'remove_property', 'return_premium'/);
  assert.match(between(s, 'export async function reopenPolicy', '/* ---'), /removals\.entryIds\.has/);
});

t('the rewrite review shows the credit typed, not the refund a cancellation would expect, and nothing written off as $0.00', () => {
  const preview = between(src('lib/actions.ts'), 'export async function previewWriteOff', 'export async function cancelPolicy');
  assert.match(preview, /expectedRefund: kind === 'rewrite' \? plan\.credit : plan\.result\.expectedRefund/);
  // -0 reads as ($0.00): the total is taken from zero, not negated.
  assert.match(src('app/policies/[id]/WriteOffReview.tsx'), /fmtMoney\(0 - preview\.writtenOff\)/);
  assert.equal(fmtMoney(0 - 0), '$0.00');
});

t('a property removed mid-term shows what its own removal wrote off, and where it went', () => {
  const allocs = [{ id: 'a', premium: '900.00', properties: { name: '9 Oak Avenue' } },
    { id: 'b', premium: '1200.00', ended_date: '2026-09-25', endorsement_note: 'Sold', properties: { name: '12 Elm Street' } }];
  const acts = [{ kind: 'remove_property', accrual_ids: ['e1', 'e2'], prior: { ended_allocation_id: 'b' } },
    { kind: 'return_premium', accrual_ids: ['e3', 'e5'], prior: { return_for: ['b', 'c'] } },
    { kind: 'cancel', accrual_ids: ['e4'], prior: {} },
    { kind: 'remove_property', undone_at: '2026-09-26', accrual_ids: ['e6'], prior: { ended_allocation_id: 'b' } }];
  const e = (id: string, amount: number, allocation_id = 'b') => ({ id, allocation_id, source: 'refund_writeoff', amount });
  const entries = [e('e1', -100.10), e('e2', -200.20), e('e3', 0.30), e('e4', -50), e('e5', -7, 'c'), e('e6', -9)];
  const next = [{ successor_id: 'z', kind: 'property_move', policy_number: 'BP-NEXT', note: '112 Elm Street, 12 Elm Street moved onto this policy' }];
  const [r, ...rest] = removedProperties(allocs, acts, entries, next, true);
  assert.equal(rest.length, 0);
  assert.deepEqual([r.name, r.on, r.premium, r.returned, r.note, r.movedTo?.id], ['12 Elm Street', '2026-09-25', 1200, 300, 'Sold', 'z']);
  assert.deepEqual([removedProperties(allocs, acts, entries, [], false)[0]].map((x) => [x.premium, x.returned, x.movedTo]), [[null, null, null]]);
  assert.equal(removedProperties(allocs, acts, entries, [{ ...next[0], note: '112 Elm Street moved onto this policy' }], true)[0].movedTo, null);
});

console.log(`renewal: ${n} checks passed`);
