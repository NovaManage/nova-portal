/**
 * Seeds the TEST project's change log (Administration › Change log) with a year of invented history at
 * live volume: on live it held 25,098 rows from Aug 27 to Nov 26, 2026, about 280 a working day. The
 * other seeds' inserts are logged by the database too, but all at the moment they run; this gives the page
 * what it shows on live: twelve months of edits across all five sections, by several people and the
 * portal's own jobs (Automatic), sign-in times, bulk actions, and the Collections and Compliance edits the
 * log records since Nov 26 2026.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-change-log.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-change-log.mts --remove
 *
 * Every table and field named is a real column, so each page's hiding applies to it as on live.
 *
 * Marker: every row's record_id is a seed uuid of table code 0x0c10 (5eed0c10-5eed-…). The nightly cleanup
 * keeps 12 months, so nothing here is older than 350 days before the seeds' TODAY.
 */
import { TODAY, addDays, client, insertAll, isWeekday, nyAt, removeWhere, removing, report, rng, sid, bySid, MANAGERS, PROPERTIES } from './_seed-lib.mts';

const db = client();
const r = rng(4242);
const CODE = 0x0c10;

async function remove() {
  return { change_log: await removeWhere(db, 'change_log', bySid(CODE, 'record_id')) };
}

/* ------------------------------------------------------------------ what changes */

type Edit = { table: string; fields: () => [string, string | null, string | null][] };
const money = () => (r.int(40, 900) * 100 + r.pick([0, 25, 50, 75])).toFixed(2);
const day = (back: number) => addDays(TODAY, -back);
const STATUSES = ['open', 'pending', 'closed'];
const SECTIONS: Record<string, { weight: number; edits: Edit[] }> = {
  insurance: { weight: 30, edits: [
    { table: 'policies', fields: () => [['notes', r.chance(0.5) ? null : 'Broker confirmed the endorsement.', 'Renewal quote requested from two markets; loss runs attached.']] },
    { table: 'policies', fields: () => [['expiration_date', day(r.int(-200, -20)), day(r.int(-380, -210))], ['status', 'active', 'active']] },
    // A premium changed (a mid-term endorsement): money that a part at None hides and an Insurance money page shows
    // (test-security-review.sql reads one before-and-after).
    { table: 'policies', fields: () => [['total_premium', money(), money()]] },
    { table: 'policy_allocations', fields: () => [['premium', money(), money()]] },
    { table: 'renewal_cycles', fields: () => [['stage', r.pick(['quoting', 'comparing']), r.pick(['comparing', 'bound'])]] },
    { table: 'claims', fields: () => [['status', r.pick(STATUSES), r.pick(STATUSES)], ['adjuster_email', null, 'adjuster@carrier.invalid']] },
    { table: 'recommendations', fields: () => [['status', 'open', r.pick(['in_progress', 'resolved'])]] },
    { table: 'policy_notices', fields: () => [['deadline_date', day(r.int(-40, -5)), day(r.int(-80, -41))]] },
    { table: 'properties', fields: () => [['payroll_short_name', null, r.pick(PROPERTIES).short]] },
  ] },
  payroll: { weight: 22, edits: [
    { table: 'payroll_runs', fields: () => [['status', r.pick(['open', 'review']), r.pick(['review', 'approved', 'closed'])]] },
    { table: 'payroll_employee_settings', fields: () => [['gas_eligible', String(r.chance(0.5)), String(r.chance(0.5))]] },
    { table: 'payroll_rates', fields: () => [['value', String(r.int(18, 34)), String(r.int(18, 36))]] },
    { table: 'payroll_employees', fields: () => [['hourly_rate', String(r.int(18, 34)), String(r.int(18, 36))]] },
    { table: 'payroll_period_notes', fields: () => [['note', null, 'Holiday week: Thursday and Friday paid as holiday for the office.']] },
    { table: 'payroll_rm_postings', fields: () => [['status', 'queued', r.pick(['posted', 'failed'])]] },
  ] },
  collections: { weight: 24, edits: [
    { table: 'collections_cases', fields: () => [['served_on', null, day(r.int(5, 300))]] },
    { table: 'collections_cases', fields: () => [['docket_no', null, `HFH-CV26-${r.int(600000, 699999)}`], ['court', null, 'Hartford Housing Session']] },
    { table: 'collections_cases', fields: () => [['status', r.pick(['ntq', 'quit_review']), r.pick(['attorney_prep', 'with_attorney'])], ['balance_at_ntq', null, money()]] },
    { table: 'collections_reviews', fields: () => [['decision', null, r.pick(['ntq', 'wait', 'skip', 'intake'])], ['decision_note', null, r.pick(['Promised to pay on the 15th.', 'Section 8 portion pending.', 'Payment plan signed with the PM.'])]] },
    { table: 'collections_alloc_groups', fields: () => [['status', 'proposed', r.pick(['dismissed', 'written'])], ['note', null, 'Tenant asked for it to stay on the old charge.']] },
    { table: 'collections_settings', fields: () => [['min_balance', '500', '750']] },
    { table: 'collections_pm_contacts', fields: () => [['phone', null, `(860) 555-0${r.int(100, 199)}`]] },
  ] },
  compliance: { weight: 14, edits: [
    { table: 'compliance_make_readies', fields: () => [['plan_status', r.pick(['not_started', 'in_progress']), r.pick(['in_progress', 'ready'])]] },
    { table: 'compliance_make_readies', fields: () => [['crew_id', null, String(r.int(1, 5))], ['priority', null, String(r.int(1, 3))]] },
    { table: 'compliance_move_outs', fields: () => [['reason_set', null, r.pick(['bought_home', 'rent_increase', 'relocation', 'conditions'])], ['reason_note', null, 'Told the PM at the walk-through.']] },
    { table: 'compliance_mr_crews', fields: () => [['active', 'true', 'false']] },
    { table: 'compliance_settings', fields: () => [['inspect_days', '3', r.pick(['2', '5'])]] },
  ] },
  admin: { weight: 10, edits: [
    { table: 'profiles', fields: () => [['full_name', 'Pat Okafor', 'Patricia Okafor']] },
    { table: 'signup_invites', fields: () => [['revoked_at', null, nyAt(day(r.int(1, 300)), 11)]] },
  ] },
};
const PEOPLE_EMAILS = ['admin@test.novaportal.invalid', 'editor@test.novaportal.invalid', 'viewer@test.novaportal.invalid'];

async function seed() {
  const { data: people, error } = await db.from('profiles').select('id, email').in('email', PEOPLE_EMAILS);
  if (error) throw new Error(error.message);
  const ids = (people ?? []).map((p: any) => p.id as string);
  if (!ids.length) throw new Error('No test logins to attribute the changes to.');
  const rows: any[] = [];
  let n = 0;
  const pickSection = () => {
    const total = Object.values(SECTIONS).reduce((t, s) => t + s.weight, 0);
    let x = r.next() * total;
    for (const [k, s] of Object.entries(SECTIONS)) { x -= s.weight; if (x < 0) return k; }
    return 'insurance';
  };
  for (let back = 350; back >= 0; back--) {
    const d = day(back);
    if (!isWeekday(d)) continue;
    // Sign-in times: each login most working days (shown only when "Show sign-in times" is ticked).
    for (const id of ids) if (r.chance(0.8)) {
      rows.push({ table_name: 'profiles', record_id: sid(CODE, ++n), operation: 'UPDATE', field_name: 'last_sign_in_at',
        old_value: nyAt(addDays(d, -1), 8, r.int(0, 59)), new_value: nyAt(d, 8, r.int(0, 59)), changed_by: null, changed_at: nyAt(d, 8, r.int(0, 59)) });
    }
    // The working day's edits: about 25 changes, a few with several fields.
    for (let k = r.int(14, 32); k > 0; k--) {
      const s = SECTIONS[pickSection()];
      const e = r.pick(s.edits);
      const at = nyAt(d, r.int(9, 17), r.int(0, 59));
      const rec = sid(CODE, ++n);
      const by = r.chance(0.12) ? null : r.pick(ids);
      for (const [field, old_value, new_value] of e.fields()) {
        rows.push({ table_name: e.table, record_id: rec, operation: 'UPDATE', field_name: field, old_value, new_value, changed_by: by, changed_at: at });
      }
    }
    // A record made or removed now and then, written whole.
    if (r.chance(0.6)) {
      const kind = r.pick(['collections_court_docs', 'policies', 'compliance_mr_crews', 'collections_pm_contacts', 'signup_invites']);
      const at = nyAt(d, r.int(9, 17), r.int(0, 59));
      const snap = kind === 'collections_court_docs' ? { title: 'Summary process complaint', filed_on: d, source: 'upload' }
        : kind === 'policies' ? { policy_number: `PKG-${r.int(100000, 999999)}`, status: 'active', total_premium: Number(money()) }
        : kind === 'compliance_mr_crews' ? { name: `Crew ${r.pick(['North', 'South', 'Paint', 'Floors'])}`, active: true }
        : kind === 'collections_pm_contacts' ? { manager_name: r.pick(MANAGERS), email: 'pm@nova.invalid' }
        : { email: `new.hire.${n}@nova.invalid`, full_name: 'New Hire' };
      rows.push({ table_name: kind, record_id: sid(CODE, ++n), operation: r.chance(0.85) ? 'INSERT' : 'DELETE', row_snapshot: snap,
        changed_by: r.pick(ids), changed_at: at });
    }
    // Taking a policy live: a dozen accrual entries in one second, shown as one entry.
    if (r.chance(0.15)) {
      const at = nyAt(d, r.int(10, 16), r.int(0, 59));
      const by = r.pick(ids);
      for (let m = 0; m < 12; m++) rows.push({ table_name: 'accrual_entries', record_id: sid(CODE, ++n), operation: 'INSERT',
        row_snapshot: { month: addDays(d, 30 * m).slice(0, 7), amount: Number(money()) }, changed_by: by, changed_at: at });
    }
  }
  return { change_log: await insertAll(db, 'change_log', rows, 1000) };
}

const before = await remove();
if (removing) report('Removed the change log seed', before);
else report('Seeded the change log', await seed());
