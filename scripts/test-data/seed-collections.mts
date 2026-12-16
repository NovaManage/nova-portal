/**
 * Seeds the TEST project's Collections module with invented tenants at live volume:
 *   collections_cases in every stage (approved → closed, intakes, stipulations, holds,
 *   reinstatements, cases imported from the Eviction Status sheet), their activity
 *   (collections_events), the monthly review (collections_reviews in November's regular cycle,
 *   a November Section 8 cycle and October's cycles), the tenants' calls (collections_calls)
 *   and the payment allocation report (collections_alloc_groups).
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-collections.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-collections.mts --remove
 *
 * Marker: uuids starting 5eed (codes 40–44), call ids starting "seed-", tenant ids 950001 and up.
 * Every row is at Rent Manager location 900 and names a property seed-insurance.mts adds
 * (by its short code and name), so run that first. November's regular cycle is the test
 * project's own if it has one (the seed adds reviews to it, and takes only those away).
 */
import { issuesOf, type Summary } from '@/lib/collections-alloc';
import {
  LIVED_IN, MANAGERS, RM_LOCATION, RM_LOCATION_NAME, TODAY, addDays, bySid, client, countWhere, insertAll, nyAt, personName, prose,
  removeChangeLog, removeWhere, removing, report, rng, sid, unitName, weekdayOnOrBefore, type SeedProperty,
} from './_seed-lib.mts';

const db = client();
const r = rng(4242);
const T = { case: 40, event: 41, review: 42, cycle: 43, alloc: 44 } as const;
const TENANT0 = 950_000;

async function remove() {
  const out: Record<string, number> = {};
  out.collections_calls = await removeWhere(db, 'collections_calls', (q) => q.like('call_id', 'seed-%'));
  out.collections_alloc_groups = await removeWhere(db, 'collections_alloc_groups', bySid(T.alloc));
  out.collections_events = await removeWhere(db, 'collections_events', bySid(T.event));
  // Events people added to seed cases while trying the pages go with the cases.
  await removeWhere(db, 'collections_events', bySid(T.case, 'case_id'));
  await removeWhere(db, 'collections_court_docs', bySid(T.case, 'case_id'));
  await removeWhere(db, 'collections_rm_writes', bySid(T.case, 'case_id'));
  // Cases and reviews point at each other; unlink first.
  await db.from('collections_reviews').update({ case_id: null }).gte('id', sid(T.review, 0)).lte('id', sid(T.review, 999_999));
  await db.from('collections_cases').update({ review_id: null, previous_case_id: null }).gte('id', sid(T.case, 0)).lte('id', sid(T.case, 999_999));
  out.collections_cases = await removeWhere(db, 'collections_cases', bySid(T.case));
  out.collections_reviews = await removeWhere(db, 'collections_reviews', bySid(T.review));
  out.collections_cycles = await removeWhere(db, 'collections_cycles', bySid(T.cycle));
  out.collections_pm_contacts = await removeWhere(db, 'collections_pm_contacts', (q) => q.in('manager_name', MANAGERS));
  out.change_log = await removeChangeLog(db, ['collections_cases', 'collections_events', 'collections_reviews', 'collections_cycles', 'collections_alloc_groups']);
  return out;
}

/* ===================================================================== world */

type Tenant = { id: number; display: number; name: string; p: SeedProperty; unit: string; rent: number; s8: boolean };
// Two small properties get nobody: a property with no cases is a state the pages must show.
const withTenants = LIVED_IN.filter((p) => !['MAPLE7', 'PINE'].includes(p.short));
const tenants: Tenant[] = Array.from({ length: 900 }, (_, i) => {
  const p = withTenants[Math.floor(Math.pow(r.next(), 1.4) * withTenants.length)];
  return { id: TENANT0 + 1 + i, display: 70_000 + i, name: personName(r), p, unit: unitName(r, i % 60), rent: r.int(78, 162) * 10 + r.pick([0, 0, 5]), s8: r.chance(0.18) };
});
const place = (t: Tenant) => ({ location_id: RM_LOCATION, location_name: RM_LOCATION_NAME, tenant_id: t.id, tenant_display_id: t.display, name: t.name,
  property_short: t.p.short, property_name: t.p.name, unit: t.unit, manager_name: t.p.manager });

const NOTE_LINES = [
  'Tenant called and said she can pay $500 on Friday and the rest with her next paycheck on the 30th.',
  'Left a voicemail about the balance; no answer at the second number on file.',
  'Spoke with the tenant at the door; he says the Section 8 portion was late from the housing authority and he paid his share.',
  'Tenant says she lost her job in September and has applied to UniteCT for rental assistance; application number given.',
  'PM visited the unit: lights on, car in the lot, nobody answered. Left the notice in the door.',
  'Tenant disputes the late fees from July; says the payment was made through the portal on the 3rd and the receipt shows it.',
  'Payment plan offered: $300 every two weeks on top of rent until the balance is cleared. Tenant agreed by text.',
  'Tenant promised the full balance by the 15th; this is the third promise since August and the last two were not kept.',
  'Daughter called to say her mother passed away on the 2nd; family will clear out the apartment by the end of the month.',
  'Tenant says he moved out last weekend and left the keys with the neighbor in 2B.',
];
const EVENT_TEXT: Record<string, string[]> = {
  approved: ['Approved for a NTQ from the monthly review.', 'Approved for a NTQ by the supervisor after the PM\'s last call.'],
  rm_issue: ['NTQ issued in Rent Manager: eviction started, NTQ fee charged.', 'Eviction started in Rent Manager; the NTQ fee was charged to the tenant\'s ledger.'],
  letter: ['NTQ letter made from the template and saved to the case.', 'Reinstatement letter made and emailed to the tenant.'],
  decision: ['Decided at quit-day review: send to the attorney.', 'Decided: hold until the 1st, the tenant brought a payment plan in writing.'],
  recheck: ['Rechecked: balance unchanged since the NTQ.', 'Rechecked: a payment of $640.00 came in on the 12th; still above the threshold.'],
  override: ['Quit date set by hand: the marshal served a day later than the return shows.', 'Marked the served NTQ as checked by hand: the scan was cut off at the signature.'],
  auto: ['Rent Manager shows the served NTQ uploaded.', 'Rent Manager shows the late fees switched off and rent moved to U&O.', 'Paid since the NTQ: the balance is below the threshold.'],
  stip: ['Stipulation payment of $450.00 due Nov 1 found in Rent Manager.', 'Stipulation payment due Nov 15 not found in Rent Manager the day after; flagged as missed.'],
  note: ['Attorney says the return date moved to December because the court is short a housing judge.',
    'Tenant came to the office with a money order for $1,200.00; told her the case stays open until the full balance is paid, as the stipulation says. She asked for a copy of the ledger and the attorney\'s contact details, which were given. PM to follow up after the next court date.'],
  close: ['Closed: Paid in full — the balance was cleared on the 9th.', 'Closed: Moved out — keys returned, unit inspected.', 'Closed: Evicted — the marshal executed on the 4th.'],
  rm_restore: ['Ledger restored in Rent Manager: recurring charge back to rent, late fees switched on.'],
  court: ['Court dates updated from the attorney\'s email.'],
  doc: ['Served NTQ uploaded.', 'Stipulation agreement uploaded.'],
};

/* ====================================================================== seed */

async function seed() {
  const counts: Record<string, number> = {};
  const { count: props } = await db.from('rm_properties').select('*', { count: 'exact', head: true }).eq('location_id', RM_LOCATION).gte('property_id', 100);
  if (!props) console.warn('Warning: the seed properties are not in rm_properties; run seed-insurance.mts first so property limits match these rows.');

  /* -------------------------------------------------------------- cycles */
  const { data: existing } = await db.from('collections_cycles').select('id, month, kind');
  const cycleFor = new Map<string, string>();
  for (const c of existing ?? []) cycleFor.set(`${c.month}|${c.kind}`, c.id);
  const cycles: any[] = [];
  for (const [month, kind, n] of [['2026-11-01', 'regular', 106], ['2026-11-01', 'section8', 38], ['2026-10-01', 'regular', 92], ['2026-10-01', 'section8', 31]] as const) {
    if (cycleFor.has(`${month}|${kind}`)) continue;
    const id = sid(T.cycle, cycles.length + 1);
    cycles.push({ id, month, kind, pulled_at: nyAt(month === '2026-11-01' ? (kind === 'regular' ? '2026-11-16' : '2026-11-17') : (kind === 'regular' ? '2026-10-15' : '2026-10-16'), 7, 5),
      tenant_count: n, note: kind === 'section8' ? 'Section 8 tenants: each goes to the attorney as an intake.' : null });
    cycleFor.set(`${month}|${kind}`, id);
  }
  counts.collections_cycles = await insertAll(db, 'collections_cycles', cycles);

  /* --------------------------------------------------------------- cases */
  const cases: any[] = []; const events: any[] = [];
  let ti = 0;
  const nextTenant = () => tenants[ti++];
  const ev = (case_id: string | null, review_id: string | null, at: string, kind: string, text: string, extra: any = {}) =>
    events.push({ id: sid(T.event, events.length + 1), at, by: null, case_id, review_id, kind, text, undo: null, undone_at: null, undo_rm: null, ...extra });
  const base = (t: Tenant, i: number) => ({
    id: sid(T.case, i), status: 'open', ...place(t), review_id: null, previous_case_id: null, rent: t.rent,
    balance_at_ntq: t.rent * r.int(2, 5) + r.pick([0, 75, 150, 213.5]), owed_now: null as number | null, approved_on: TODAY,
    issued_on: null, rm_eviction_id: null, signed_on: null, sent_marshal_on: null, served_on: null, quit_on: null, quit_overridden: false, hold_until: null,
    prequit_sent_on: null, audit: null, audit_at: null, audit_ok: null, checks: {}, auto: {}, sent_attorney_on: null, docket_no: null, court: {}, stip: null,
    invalid_on: null, invalid_reason: null, reinstatement_sent_on: null, outcome: null, closed_on: null, refreshed_at: nyAt(TODAY, 6, 30),
    created_at: nyAt(TODAY, 9), updated_at: nyAt(TODAY, 9), dnq_override: null, signed_ntq: null, rm_sync: {}, calls_synced_at: null, letters: {},
    imported_from: null, is_test: false, test_days: 0, intake: false,
  });
  // quit_from is 'issued', quit_days 32, prequit 3 (the test project's settings): stages follow the dates.
  const issuedFor = (stage: string) => {
    switch (stage) {
      case 'issued': case 'at_marshal': return addDays(TODAY, -r.int(1, 6));
      case 'served': return addDays(TODAY, -r.int(8, 26));
      case 'pre_quit': return addDays(TODAY, -r.int(29, 31));
      case 'quit_review': case 'attorney_prep': return addDays(TODAY, -r.int(33, 45));
      default: return addDays(TODAY, -r.int(40, 120));
    }
  };
  const docket = (i: number) => `HFH-CV26-${String(6_040_000 + i * 37)}-S`;
  const OPEN_MIX: [string, number][] = [['approved', 10], ['intake', 6], ['issued', 8], ['at_marshal', 10], ['served', 12], ['pre_quit', 4],
    ['quit_review', 6], ['attorney_prep', 6], ['in_court', 44], ['stipulation', 14], ['reinstating', 4], ['on_hold', 6]];
  let n = 0;
  for (const [stage, count] of OPEN_MIX) for (let k = 0; k < count; k++) {
    const t = nextTenant(); const c: any = base(t, ++n);
    c.approved_on = stage === 'approved' ? addDays(TODAY, -r.int(0, 3)) : addDays(issuedFor(stage), -r.int(1, 3));
    ev(c.id, null, nyAt(c.approved_on, 10, 15), 'approved', r.pick(EVENT_TEXT.approved));
    if (stage === 'intake') { c.intake = true; c.checks = { intake_form: { done: k % 2 === 0, at: nyAt(TODAY, 9) } }; c.auto = { dob: true, ssn: k !== 1 }; }
    if (!['approved', 'intake'].includes(stage)) {
      c.issued_on = issuedFor(stage); c.rm_eviction_id = 30_000 + n; c.rm_sync = { issued: true, ntq_note: true };
      c.quit_on = addDays(c.issued_on, 32);
      c.letters = { ntq: { path: `letters/${c.id}/ntq.pdf`, facts: {}, owner: 'Seed Owner LLC', source: 'portal', made_at: nyAt(c.issued_on, 11), quit_on: c.quit_on } };
      ev(c.id, null, nyAt(c.issued_on, 11), 'rm_issue', r.pick(EVENT_TEXT.rm_issue));
      ev(c.id, null, nyAt(c.issued_on, 11, 20), 'letter', EVENT_TEXT.letter[0]);
    }
    // Printed, signed and sent to the marshal on one day.
    if (['at_marshal', 'served', 'pre_quit', 'quit_review', 'attorney_prep', 'in_court', 'stipulation', 'reinstating', 'on_hold'].includes(stage)) { c.signed_on = addDays(c.issued_on, 1); c.sent_marshal_on = c.signed_on; }
    if (['served', 'pre_quit', 'quit_review', 'attorney_prep', 'in_court', 'stipulation', 'reinstating', 'on_hold'].includes(stage)) {
      c.served_on = addDays(c.issued_on, r.int(2, 5)); c.auto = { served_ntq: true, ntq_checked: k % 5 !== 0, served_doc_on: c.served_on, dob: true, ssn: k % 9 !== 0 };
      ev(c.id, null, nyAt(c.served_on, 15), 'auto', EVENT_TEXT.auto[0]);
    }
    if (stage === 'pre_quit') c.prequit_sent_on = addDays(c.quit_on, -3);
    if (stage === 'quit_review') { c.audit = { calls: r.int(0, 4), notes: r.int(1, 6), ok: k % 2 === 0 }; c.audit_at = nyAt(c.quit_on, 7); c.audit_ok = k % 2 === 0; }
    if (stage === 'attorney_prep') {
      c.checks = { attorney_go: { done: true, at: nyAt(addDays(c.quit_on, 1), 10) }, ledger: { done: k % 2 === 0 }, lease: { done: true } };
      c.auto = { ...c.auto, late_removed: true, rent_to_uo: k % 3 !== 0, recurring_uo: true, late_off: true };
      ev(c.id, null, nyAt(addDays(c.quit_on, 1), 10), 'decision', EVENT_TEXT.decision[0]);
    }
    if (['in_court', 'stipulation'].includes(stage)) {
      c.sent_attorney_on = addDays(c.quit_on, r.int(2, 8)); c.docket_no = k % 7 === 0 ? null : docket(n);
      const filed = addDays(c.sent_attorney_on, r.int(5, 15));
      c.court = { filed_on: filed, return_on: addDays(filed, 14), appeared: r.pick(['Yes', 'No']), attorney: r.pick(['Kessler & Abernathy LLC', 'Law Office of Ruth M. Delacroix-Hanley']) };
      if (k % 3 === 0) c.court.court_on = addDays(filed, 30);
      if (stage === 'in_court' && k % 4 === 0) { c.court.judgment_on = addDays(filed, 40); c.court.stipulation = 'No'; c.court.execution_on = k % 8 === 0 ? addDays(filed, 55) : undefined; }
      if (stage === 'in_court' && k % 11 === 0) { c.court.motion_open = 'Yes'; c.court.motion_on = addDays(TODAY, 9); }
      if (k % 6 === 0) c.imported_from = `${t.p.loc === 'sbm' ? 'SBM' : t.p.loc === 'carriage' ? 'Carriage' : 'Nova South'}, row ${10 + k}`;
      ev(c.id, null, nyAt(c.sent_attorney_on, 14), 'decision', 'Sent to the attorney with the full file.');
      ev(c.id, null, nyAt(filed, 12), 'court', EVENT_TEXT.court[0]);
    }
    if (stage === 'stipulation') {
      const obtained = addDays(c.court.filed_on, 30);
      c.court.stipulation = 'Yes'; c.court.judgment_on = obtained;
      const pays = Array.from({ length: 5 }, (_, j) => {
        const due = addDays(obtained, 14 * (j + 1));
        const past = due < TODAY;
        const missed = past && j === 2 && k % 3 === 0;
        return { due, amount: j === 4 ? 0 : 450, kind: j % 2 ? 'arrearage' : 'uo', paid: past && !missed, by: past && !missed ? 'rm' : null,
          paid_on: past && !missed ? addDays(due, -1) : null, received: missed ? 200 : past ? 450 : null, late: missed || undefined, checked_on: past ? addDays(due, 1) : null };
      });
      c.stip = { obtained_on: obtained, final_stay: addDays(obtained, 90), end_on: pays[4].due, payments: pays, doc_id: null, total: 1800 };
      for (const p of pays.filter((x) => x.checked_on)) ev(c.id, null, nyAt(p.checked_on!, 6, 30), 'stip', p.paid ? EVENT_TEXT.stip[0] : EVENT_TEXT.stip[1]);
    }
    if (stage === 'reinstating') { c.invalid_on = addDays(c.served_on, r.int(5, 20)); c.invalid_reason = 'Paid in full within the NTQ period; the NTQ cannot be used.'; c.reinstatement_sent_on = addDays(c.invalid_on, 1);
      c.letters = { ...c.letters, reinstatement: { path: `letters/${c.id}/reinstatement.pdf`, made_at: nyAt(c.reinstatement_sent_on, 10) } };
      ev(c.id, null, nyAt(c.reinstatement_sent_on, 10), 'rm_restore', EVENT_TEXT.rm_restore[0]); }
    if (stage === 'on_hold') { c.hold_until = addDays(TODAY, r.int(3, 20)); ev(c.id, null, nyAt(addDays(TODAY, -2), 16), 'decision', EVENT_TEXT.decision[1]); }
    if (k % 7 === 3 && !['approved', 'intake'].includes(stage)) c.auto = { ...c.auto, paid: true, paid_since_ntq: c.balance_at_ntq - 90 };
    c.owed_now = c.auto?.paid ? r.int(0, 99) : Number((c.balance_at_ntq + t.rent * r.int(0, 2)).toFixed(2));
    /* Letters suggested to remove (owner, Dec 16 2026): one waiting letter paid in full since the NTQ,
       one with a dated promise in a note since it. */
    if (stage === 'issued' && k === 1) { c.owed_now = 0; c.auto = { ...c.auto, paid: true, paid_since_ntq: c.balance_at_ntq, last_paid_on: addDays(TODAY, -1) }; }
    if (stage === 'issued' && k === 5) c.auto = { ...c.auto, history_notes: [{ at: nyAt(addDays(TODAY, -1), 14), category: 'Collections',
      text: `Spoke with the tenant: will pay $${Math.round(c.owed_now)} on ${addDays(TODAY, 6).slice(5).replace('-', '/')}` }] };
    for (let e = 0; e < r.int(2, 10); e++) ev(c.id, null, nyAt(addDays(TODAY, -r.int(0, 40)), 9 + e), r.pick(['note', 'recheck', 'override', 'doc', 'auto'] as const),
      r.chance(0.08) ? EVENT_TEXT.note[1] : r.pick(EVENT_TEXT[r.pick(['note', 'recheck', 'override', 'doc', 'auto'] as const)]));
    c.updated_at = nyAt(addDays(TODAY, -r.int(0, 4)), 15);
    cases.push(c);
  }

  // Closed: most came over from the Eviction Status sheet; the rest closed in the portal with each outcome.
  const CLOSED: [string, number][] = [['sheet', 318], ['evicted', 6], ['moved_out', 6], ['paid', 5], ['stipulation_done', 4], ['withdrawn', 3], ['expired', 3]];
  for (const [outcome, count] of CLOSED) for (let k = 0; k < count; k++) {
    const t = nextTenant(); const c: any = base(t, ++n);
    c.status = 'closed'; c.outcome = outcome;
    c.issued_on = addDays(TODAY, -r.int(60, 900)); c.approved_on = addDays(c.issued_on, -2); c.quit_on = addDays(c.issued_on, 32);
    c.closed_on = addDays(c.quit_on, r.int(10, 200)) > TODAY ? addDays(TODAY, -r.int(1, 30)) : addDays(c.quit_on, r.int(10, 200));
    if (outcome === 'sheet') {
      c.imported_from = `${t.p.loc === 'sbm' ? 'SBM' : t.p.loc === 'carriage' ? 'Carriage' : 'Nova South'}, row ${k + 2}`; c.rm_sync = { imported: true };
      c.sent_attorney_on = addDays(c.quit_on, r.int(2, 10)); c.docket_no = k % 10 < 9 ? docket(n) : null;
      c.court = { filed_on: addDays(c.sent_attorney_on, 9), return_on: addDays(c.sent_attorney_on, 23), judgment_on: k % 3 ? addDays(c.sent_attorney_on, 50) : undefined,
        stipulation: k % 10 === 0 ? 'Yes' : 'No', execution_on: k % 4 === 0 ? addDays(c.sent_attorney_on, 70) : undefined };
      c.created_at = nyAt('2026-11-05', 13);
      ev(c.id, null, nyAt('2026-11-05', 13), 'import', `Imported from the Eviction Status sheet (${c.imported_from})`);
      // The sheet's dates as activity: what the import writes.
      ev(c.id, null, nyAt(c.issued_on, 12), 'history', 'NTQ issued (eviction started in Rent Manager) (from the Eviction Status sheet)');
      ev(c.id, null, nyAt(c.sent_attorney_on, 12), 'history', 'Sent to the attorney (from the Eviction Status sheet)');
      for (const [key, label] of [['filed_on', 'Summons & complaint filed'], ['return_on', 'Return date'], ['judgment_on', 'Judgment'], ['execution_on', 'Execution obtained']] as const)
        if (c.court[key]) ev(c.id, null, nyAt(c.court[key], 12), 'history', `${label} (from the Eviction Status sheet)`);
      ev(c.id, null, nyAt(c.closed_on, 12), 'history', 'Case closed (from the Eviction Status sheet)');
    } else {
      c.served_on = addDays(c.issued_on, 3); c.signed_on = addDays(c.issued_on, 1); c.sent_marshal_on = c.signed_on; c.rm_eviction_id = 30_000 + n;
      if (['evicted', 'stipulation_done'].includes(outcome)) { c.sent_attorney_on = addDays(c.quit_on, 4); c.docket_no = docket(n); c.court = { filed_on: addDays(c.quit_on, 12), judgment_on: addDays(c.quit_on, 50), stipulation: outcome === 'stipulation_done' ? 'Yes' : 'No' }; }
      ev(c.id, null, nyAt(c.approved_on, 10), 'approved', EVENT_TEXT.approved[0]);
      ev(c.id, null, nyAt(c.issued_on, 11), 'rm_issue', EVENT_TEXT.rm_issue[0]);
      ev(c.id, null, nyAt(c.closed_on, 15), 'close', outcome === 'paid' ? EVENT_TEXT.close[0] : outcome === 'moved_out' ? EVENT_TEXT.close[1] : outcome === 'evicted' ? EVENT_TEXT.close[2]
        : `Closed: ${outcome === 'withdrawn' ? 'Withdrawn — the owner asked to stop the case' : outcome === 'expired' ? 'NTQ expired — not sent to the attorney in time' : 'Stipulation completed — every payment made'}`);
    }
    c.owed_now = outcome === 'paid' ? 0 : Number((c.balance_at_ntq * r.next()).toFixed(2));
    cases.push(c);
  }
  // A tenant back again: a second case pointing at the first.
  const again = cases.find((c) => c.status === 'open' && !c.intake && c.issued_on)!;
  const firstCase = cases.find((c) => c.status === 'closed' && c.outcome === 'paid')!;
  Object.assign(again, { location_id: firstCase.location_id, tenant_id: firstCase.tenant_id, tenant_display_id: firstCase.tenant_display_id, name: firstCase.name,
    property_short: firstCase.property_short, property_name: firstCase.property_name, unit: firstCase.unit, manager_name: firstCase.manager_name });
  const prevId = firstCase.id;

  /* ------------------------------------------------------------- reviews */
  const reviews: any[] = [];
  const approvedCases = cases.filter((c) => c.status === 'open' && ['approved'].includes(stageGuess(c)));
  const makeReview = (cycleKey: string, t: Tenant, i: number, decision: string | null, rec: string, opts: any = {}) => {
    const balance = Number((t.rent * (1.2 + r.next() * 3.5)).toFixed(2));
    const notes = Array.from({ length: r.int(0, 12) }, (_, j) => ({ at: nyAt(addDays(TODAY, -r.int(1, 90)), 9 + (j % 8)), category: r.pick(['Collections', 'PM Note', 'Phone Call', 'General']),
      text: prose(r, NOTE_LINES, 60, r.chance(0.15) ? 400 : 180) }));
    const promised = rec === 'wait' || r.chance(0.2);
    const promise = promised ? { amount: r.pick([300, 500, 750, null]), date: addDays(TODAY, r.int(-10, 14)), full: r.chance(0.3), noted_on: addDays(TODAY, -r.int(2, 20)), text: NOTE_LINES[0] } : null;
    return {
      id: sid(T.review, i), cycle_id: cycleFor.get(cycleKey)!, ...place(t), rent: t.rent, balance, owed: balance, section8: t.s8 ? r.int(400, 1200) : null,
      paid_this_month: r.chance(0.4) ? r.int(1, 9) * 100 : 0, payments_this_month: r.int(0, 2), on_time_6: r.int(0, 6), paid_months_6: r.int(1, 6), contacts_30: r.int(0, 7),
      last_contact_on: addDays(TODAY, -r.int(1, 30)), promise, do_not_ntq: opts.dnq ?? false,
      ai: { summary: prose(r, NOTE_LINES, 80, 260), tenant_tone: r.pick(['cooperative', 'evasive', 'upset', 'unreachable']), promise_amount: promise?.amount ?? null,
        promise_date: promise?.date ?? null, promise_full: promise?.full ?? false, promise_what: promise ? 'a payment toward the balance' : null, promise_noted_on: promise?.noted_on ?? null,
        pm_followup: r.chance(0.3), life_event: opts.life ? opts.life.kind : 'none', life_event_on: opts.life?.on ?? null, life_event_noted_on: opts.life?.noted_on ?? null },
      notes, recommendation: rec,
      rec_reason: rec === 'ntq' ? r.pick(['Owes more than two months and no payment since September.', 'Broke the last two promises; owes $2,380.00.'])
        : rec === 'wait' ? 'Promised $500 on the 21st and kept the last promise in full; wait until then.' : rec === 'intake' ? 'Section 8 tenant: goes to the attorney as an intake.' : 'Tenant reports moving out; record the move-out in Rent Manager.',
      rec_wait_until: rec === 'wait' ? addDays(TODAY, r.int(3, 14)) : null, in_case: false, decision, wait_until: decision === 'wait' ? addDays(TODAY, r.int(3, 20)) : null,
      decided_by: null, decided_at: decision ? nyAt(addDays(TODAY, -r.int(0, 2)), 11) : null,
      decision_note: decision === 'skip' ? r.pick(['Tenant moved out on the 10th; keys returned.', 'Owner asked us to hold off while he speaks with the tenant directly about selling the building and relocating the family to another of his properties in Bristol, which may take until January.'])
        : decision === 'wait' ? 'Agreed with the suggestion: wait for the promised payment.' : null,
      case_id: null, rechecks: r.int(0, 2), refreshed_at: nyAt('2026-11-17', 7), calls_synced_at: nyAt('2026-11-17', 7, 20),
      rm_eviction: opts.rmEviction ? { id: 40_000 + i, start_on: addDays(TODAY, -200), status: 'Closed', outcome: 'Paid' } : null, s8_tenant: t.s8,
      promise_checks: promise ? [{ text: NOTE_LINES[7], noted_on: addDays(TODAY, -40), date: addDays(TODAY, -30), amount: 500, full: false, status: r.pick(['kept', 'late', 'partial', 'broken']),
        paid_by_date: r.pick([0, 250, 500]), paid_after: 0, paid_on: null, owed_at_date: balance }] : [],
      attachments: [], skipped_before: opts.skipped ?? null, left_on: opts.left ? addDays(TODAY, -r.int(0, 2)) : null,
      left_reason: opts.left ? r.pick(['Paid: the balance is below the threshold.', 'A portal case is open for this tenant.', 'Evicted in Rent Manager.']) : null,
      life_event: opts.life ?? null,
    };
  };
  let rv = 0;
  // November, regular: 106 tenants, as live.
  const novReg: [string | null, string, number][] = [['ntq', 'ntq', 30], ['wait', 'wait', 22], ['skip', 'skip', 10], ['skip', 'ntq', 2], [null, 'ntq', 26], [null, 'wait', 4], [null, 'skip', 1], ['ntq', 'ntq', 11]];
  for (const [decision, rec, count] of novReg) for (let k = 0; k < count; k++) {
    const t = decision === 'ntq' && approvedCases[k] && rec === 'ntq' && count === 30 ? null : nextTenant();
    let row;
    if (!t) { // a NTQ decided this month: its case is one of the approved cases
      const c = approvedCases[k];
      const ten = tenants.find((x) => x.id === c.tenant_id)!;
      row = makeReview('2026-11-01|regular', ten, ++rv, 'ntq', 'ntq');
      row.in_case = true; row.case_id = c.id; c.review_id = row.id;
      ev(null, row.id, row.decided_at, 'decision', 'Decided: NTQ.');
    } else {
      const life = rec === 'skip' && k === 0 ? { kind: 'deceased', on: addDays(TODAY, -16), noted_on: addDays(TODAY, -14), text: NOTE_LINES[8] }
        : rec === 'skip' && k === 1 ? { kind: 'moved_out', on: addDays(TODAY, -6), noted_on: addDays(TODAY, -5), text: NOTE_LINES[9] } : null;
      row = makeReview('2026-11-01|regular', t, ++rv, decision, rec, { left: decision === null && k < 18 && rec === 'ntq', life, dnq: k === 3 && rec === 'wait',
        rmEviction: k === 5, skipped: decision === 'skip' && k === 2 ? { month: '2026-10-01', note: 'Owner asked to hold off for October.', by: null, at: nyAt('2026-10-15', 11) } : null });
      if (decision) ev(null, row.id, row.decided_at, 'decision', `Decided: ${decision === 'ntq' ? 'NTQ' : decision === 'wait' ? 'Wait' : 'Skip'}.`);
    }
    reviews.push(row);
  }
  // November, Section 8: their own run, every one an attorney intake.
  for (let k = 0; k < 38; k++) {
    const t = nextTenant(); t.s8 = true;
    const decision = k < 14 ? 'intake' : k < 18 ? 'skip' : null;
    const row = makeReview('2026-11-01|section8', t, ++rv, decision, k === 37 ? 'skip' : 'intake', { left: k > 32 });
    reviews.push(row);
  }
  // October: last month's reviews, all decided (a skip then shows on November's list).
  for (const [kind, count] of [['regular', 92], ['section8', 31]] as const) for (let k = 0; k < count; k++) {
    const t = k < 12 ? tenants[ti - 60 + k] : nextTenant();
    const decision = kind === 'section8' ? (k % 5 === 0 ? 'skip' : 'intake') : r.weighted([['ntq', 4], ['wait', 3], ['skip', 2]] as const);
    const row = makeReview(`2026-10-01|${kind}`, t, ++rv, decision, decision === 'skip' ? 'skip' : kind === 'section8' ? 'intake' : decision);
    row.refreshed_at = nyAt('2026-10-15', 7); row.decided_at = nyAt('2026-10-15', 13); row.calls_synced_at = nyAt('2026-10-15', 7);
    reviews.push(row);
  }
  counts.collections_reviews = await insertAll(db, 'collections_reviews', reviews);
  again.previous_case_id = null; // set after insert (the first case must exist)
  counts.collections_cases = await insertAll(db, 'collections_cases', cases);
  await db.from('collections_cases').update({ previous_case_id: prevId }).eq('id', again.id);
  counts.collections_events = await insertAll(db, 'collections_events', events, 1000);

  /* --------------------------------------------------------------- calls */
  const calls: any[] = [];
  const callTenants = [...new Set([...cases.filter((c) => c.status === 'open').map((c) => c.tenant_id), ...reviews.map((x) => x.tenant_id)])];
  const STAFF = [['Yesenia Moran-Pagán', '8605550101'], ['Brandon Kowalczyk', '8605550102'], ['Aaliyah Freeman', '8605550103'], ['Collections Line', '8605550100']];
  const SUMMARIES = ['The tenant called about the notice to quit and asked how much she must pay to stop the case. The agent gave the balance of $2,140.00 and explained that a payment plan must be in writing and approved by the supervisor.',
    'The agent called to remind the tenant of the promised payment due Friday. The tenant confirmed and said he would pay through the portal.',
    'Tenant called upset about a late fee and a maintenance issue (no hot water for two days). The agent opened a work order and said the late fee question would go to the PM.'];
  for (const tid of callTenants) {
    const howMany = r.weighted([[0, 1], [1, 3], [2, 3], [4, 3], [8, 1.3], [16, 0.5]] as const);
    for (let k = 0; k < howMany; k++) {
      const day = addDays(TODAY, -r.int(0, 90));
      const status = r.weighted([['Answered', 63], ['Answered by 2 people', 16], ['Answered by 3 people', 1], ['Missed', 13], ['Voicemail', 7]] as const);
      const talk = status.startsWith('Answered') ? r.int(15, 900) : 0;
      const transcript = talk >= 20 ? r.weighted([['none', 80], ['ok', 10], ['pending', 9], ['no_access', 1]] as const) : 'none';
      const st = r.pick(STAFF);
      const ok = transcript === 'ok';
      calls.push({ call_id: `seed-${tid}-${k}`, location_id: RM_LOCATION, tenant_id: tid, at: nyAt(day, r.int(8, 19), r.int(0, 59)), direction: r.chance(0.66) ? 'in' : 'out',
        tenant_number: `860555${String(tid).slice(-4)}`, staff_name: st[0], staff_number: st[1], status, talk_sec: talk, recorded: talk > 0,
        transcript, summary: ok ? r.pick(SUMMARIES) : null, bullets: ok ? ['Balance given', 'Promise to pay noted', 'Follow-up set for Friday'] : null,
        purpose: ok ? r.pick(['Billing Questions', 'Maintenance', 'Account Management', 'Complaint', 'Other']) : null,
        sentiment: ok ? r.pick(['Neutral', 'Neutral', 'Positive', 'Negative']) : null,
        scores: ok ? { customerSatisfaction: r.int(2, 5), agentPerformance: r.int(3, 5), score: r.int(55, 98) } : null, action_required: ok ? r.chance(0.4) : null,
        fetched_at: nyAt(day, 20), transcript_text: ok ? prose(r, ['Agent: Good morning, this is Nova Realty Management, collections. Am I speaking with the tenant?',
          'Tenant: Yes, this is her. I got the letter on my door yesterday.', 'Agent: I am calling about the balance on the account, which is $2,140 as of today.',
          'Tenant: I can do five hundred on Friday when I get paid, and the rest on the thirtieth.', 'Agent: I will note that. A plan has to be approved in writing by my supervisor.',
          'Tenant: Okay. Also the hot water has been out since Tuesday, nobody came.', 'Agent: I am opening a work order for that right now.'], 400, r.chance(0.2) ? 9000 : 2200) : null,
        review: ok && r.chance(0.6) ? { stage: 'ntq', ok: r.chance(0.7), flags: r.chance(0.3) ? ['Promised an outcome'] : [], covered: ['Identified the company', 'Gave the balance'],
          missed: r.chance(0.5) ? ['Did not give the date of the next step'] : [], promise: '$500 on Friday', next: 'Check the payment on Monday.', at: nyAt(day, 21) } : null });
    }
  }
  counts.collections_calls = await insertAll(db, 'collections_calls', calls, 500);

  /* ---------------------------------------------- payment allocation report */
  const groups: any[] = [];
  const STATUS_MIX: [string, number][] = [['written', 112], ['proposed', 6], ['failed', 3], ['dismissed', 3], ['stale', 2], ['resolved', 4], ['manual', 2], ['excluded', 4]];
  let g = 0;
  for (const [status, count] of STATUS_MIX) for (let k = 0; k < count; k++) {
    const t = tenants[(g * 7) % tenants.length]; g++;
    const month = g <= 6 ? '2026-10-01' : '2026-11-01';
    const amount = r.int(2, 16) * 100;
    const toOther = r.chance(0.6) ? r.int(1, 4) * 25 : 0;
    const sum: Summary = { to_current: Math.max(0, amount - toOther - (k % 4 === 0 ? 150 : 0)), to_older: k % 4 === 0 ? 150 : 0, to_future: 0, to_other: toOther,
      to_s8: k % 13 === 0 ? 75 : 0, unapplied: k % 9 === 0 ? 40 : 0, open_current: k % 3 === 0 ? 0 : t.rent - amount > 0 ? t.rent - amount : 120, open_older: k % 5 === 0 ? 300 : 0 };
    const pid = 500_000 + g;
    const line = (kind: string, amt: number, id: number) => ({ charge_id: id, amount: amt, type: kind === 'current' || kind === 'older' ? 'RC' : kind === 's8' ? 'SEC8' : 'LATE', date: kind === 'older' ? '2026-10-01' : month, kind });
    groups.push({ id: sid(T.alloc, g), month, location_id: RM_LOCATION, location_name: RM_LOCATION_NAME, tenant_id: t.id, name: t.name, property_short: t.p.short,
      property_name: t.p.name, unit: t.unit, manager_name: t.p.manager,
      payments: [{ payment_id: pid, date: addDays(month, r.int(1, 14)), amount, type: r.pick(['ePay', 'Web Pay', 'Auto Pay', 'CashPay']), unapplied: sum.unapplied,
        current: [line('other', toOther, 800_000 + g), line('current', sum.to_current, 800_100 + g)].filter((l) => l.amount > 0),
        proposed: [line('current', Math.min(amount, t.rent), 800_100 + g)], chosen: k % 10 === 0 ? 1 : undefined, free: 0 }],
      summary: sum, issues: issuesOf(sum), status,
      note: status === 'manual' ? 'Fixed by hand in Rent Manager: the tenant asked that the payment go to the September water charge.' : status === 'excluded' ? 'Tenant on a payment agreement; leave as allocated.' : null,
      decided_by: null, decided_at: ['written', 'dismissed', 'manual', 'excluded'].includes(status) ? nyAt(addDays(month, 16), 7, 30) : null, found_at: nyAt(addDays(month, 15), 7) });
  }
  counts.collections_alloc_groups = await insertAll(db, 'collections_alloc_groups', groups);

  // Collections setup's property manager contacts, for the seed's invented managers (invented addresses), so the
  // setup page and the access tests (PM contacts: read) have rows to show.
  counts.collections_pm_contacts = await insertAll(db, 'collections_pm_contacts', MANAGERS.map((m, i) => ({
    manager_name: m, email: `${m.split(' ')[0].toLowerCase()}@example.com`, phone: i % 2 ? null : `860-555-01${String(10 + i).padStart(2, '0')}` })));
  return counts;
}

/** The stage a seed case was built for, read the simple way (only "approved" matters here). */
function stageGuess(c: any) { return !c.issued_on && !c.intake ? 'approved' : 'later'; }

/* ====================================================================== main */

const removed = await remove();
if (removing) report('Collections seed removed (rows deleted):', removed);
else report('Collections seed added (rows):', await seed());
void countWhere; void weekdayOnOrBefore;
