/**
 * Seeds the TEST project's Compliance module with invented data at live volume:
 *   compliance_move_outs (Jan–Nov 2026, every eviction call and reason, inspections in every
 *   state, some not moved out yet, some linked by hand or with a reason set by a person),
 *   compliance_inspections (AppWork move-out inspections), compliance_tech_inspections (every
 *   template, for the Technicians page), compliance_work_orders (the full live volume, 11,047,
 *   written in batches; about two in five open ones a technician has carry their timers' stretches), each order's history
 *   (compliance_order_assignments: given, handed over, completed, reopened, cancelled), compliance_tech_activity (when each last used the AppWork app) and compliance_runs (a week of morning reads and one failed refresh).
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-compliance.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-compliance.mts --remove
 *
 * Marker: move-outs at Rent Manager location 900 with lease_id 950001–959999; AppWork ids in
 * fixed ranges (work orders 95,000,001+, inspections 96,000,001+, AppWork properties 95,100+);
 * compliance_runs ids start 5eed0034. Property names are those seed-insurance.mts adds.
 */
import { REASONS, type Reason } from '@/lib/compliance-core';
import {
  LIVED_IN, MANAGERS, PROPERTIES, RM_LOCATION, TECHS, TODAY, addDays, bySid, client, insertAll, nyAt, personName, prose,
  removeChangeLog, removeWhere, removing, report, rng, sid, unitName,
} from './_seed-lib.mts';

/* The portfolio stored on each invented move-out, as the move-out read used to name it before Compliance took its
   portfolios from the property foundation (#81, which removed portfolioOf from lib/compliance-core and left this
   seed unable to load, found by CI's local database, Dec 16 2026). Only the seed's invented properties go
   through it. */
const NOVA_PORTFOLIO: [string, string][] = [
  ['acton', 'CT'], ['lisbon', 'CT'], ['wethersfield', 'CT'], ['whitmore', 'CT'],
  ['alden', 'AD'], ['silas deane', 'SD'], ['west main', 'NB'],
];
function portfolioOf(loc: string, property: string): string {
  if (loc === 'sbm') return 'SBM';
  if (loc === 'carriage') return 'CRA';
  const p = property.toLowerCase();
  for (const [k, v] of NOVA_PORTFOLIO) if (p.includes(k)) return v;
  return 'NS';
}

const db = client();
const r = rng(777);
const T = { run: 52 } as const;
const ORDER0 = 95_000_000, INSP0 = 96_000_000, TECH_INSP0 = 96_500_000, LEASE0 = 950_000;
/** Each work order's history (compliance_order_assignments): AppWork's event ids, from here. */
const EVENT0 = 9_500_000_000;
const MOVE_OUT_TEMPLATE = { id: 232, name: 'Move Out' };

async function remove() {
  const out: Record<string, number> = {};
  out.compliance_order_assignments = await removeWhere(db, 'compliance_order_assignments', (q) => q.gt('event_id', EVENT0).lt('event_id', EVENT0 + 100_000_000));
  out.compliance_work_orders = await removeWhere(db, 'compliance_work_orders', (q) => q.gt('order_id', ORDER0).lt('order_id', ORDER0 + 1_000_000));
  out.compliance_tech_inspections = await removeWhere(db, 'compliance_tech_inspections', (q) => q.gt('inspection_id', INSP0).lt('inspection_id', INSP0 + 1_000_000));
  out.compliance_inspections = await removeWhere(db, 'compliance_inspections', (q) => q.gt('inspection_id', INSP0).lt('inspection_id', INSP0 + 1_000_000));
  out.compliance_move_outs = await removeWhere(db, 'compliance_move_outs', (q) => q.eq('location_id', RM_LOCATION).gt('lease_id', LEASE0).lt('lease_id', LEASE0 + 10_000));
  out.compliance_runs = await removeWhere(db, 'compliance_runs', bySid(T.run));
  out.compliance_tech_activity = await removeWhere(db, 'compliance_tech_activity', (q) => q.gte('tech_id', 9_500).lt('tech_id', 9_800));
  await removeChangeLog(db, ['compliance_runs']);
  return out;
}

/* ===================================================================== text */

const NOTE_TEXT = ['30 Day Notice received from the tenant; moving out at the end of the month.', 'NoticeOfTermination served by the office for non-renewal at lease end.',
  'Move out: keys returned to the office, unit inspected with the PM, photos on file.', 'Tenant says the rent went up too much and found a cheaper apartment in Newington.',
  'Tenant bought a house in Rocky Hill and closed on the 14th.', 'Tenant left without notice; neighbors say the family moved to Puerto Rico. Unit secured and locks changed.',
  'Tenant transferring to a two-bedroom at Oak Ridge Apartments, lease signed for the 1st.', 'Tenant complained about mice and the heat for months; says she will not renew because of the conditions.',
  'Housing authority approved portability; tenant porting her voucher out to Springfield, Massachusetts.', 'Family reports the tenant passed away; estate attorney contacted about the deposit.',
  'Tenant relocating for a new job in North Carolina.', 'Tenant says the upstairs neighbors are loud every night and she does not feel safe in the hallway.'];
const WO_TEXT: Record<string, string[]> = {
  Plumbing: ['Kitchen sink leaking under the cabinet', 'Toilet runs constantly', 'Bathtub drain clogged', 'No hot water', 'Water coming through the ceiling from the unit above'],
  HVAC: ['No heat in the bedrooms', 'Thermostat not working', 'Boiler making banging noise', 'AC unit leaking water onto the floor'],
  Appliance: ['Refrigerator not cooling', 'Stove burner will not light', 'Dishwasher not draining', 'Range hood fan broken'],
  'Pest Control': ['Mice in the kitchen', 'Roaches in the bathroom and kitchen', 'Bed bugs reported in the bedroom - treat and follow up in two weeks'],
  Electric: ['Outlet in the living room dead', 'Bathroom light fixture flickers', 'Breaker keeps tripping when the microwave runs'],
  General: ['Replace the smoke detector battery', 'Turn over the unit: paint, patch and clean', 'Change the locks for the new tenant', 'Remove the furniture left in the basement'],
  Property: ['Snow removal on the rear walkway', 'Hallway light out on the third floor', 'Trash room door does not close'],
  'Windows and Doors': ['Front door lock broken', 'Window will not close in the bedroom', 'Screen door off its hinges'],
  Flooring: ['Kitchen floor tiles lifting', 'Carpet stained - replace before the move-in'],
  Safety: ['Carbon monoxide detector chirping', 'Handrail loose on the back stairs'],
  Exterior: ['Gutter hanging off the front of the building'], Violation: ['City housing code violation: repair the porch railing by the 30th'],
  Other: ['See the notes'], Uncategorized: ['Tenant request'],
};
const LONG_WO = 'Tenant reports water coming through the bathroom ceiling whenever the unit above showers. Previous order closed in September after the caulking was redone, but the leak came back. Check the tub drain and overflow gasket upstairs, the wax ring on the toilet, and open the ceiling if needed; the ceiling drywall is soft and stained about two feet across. Tenant works nights; call before 2 PM. Dog in the unit, friendly.';

/* ====================================================================== seed */

async function seed() {
  const counts: Record<string, number> = {};
  const now = new Date().toISOString();
  /** Never later than an hour ago: AppWork cannot have finished something in the future. */
  const past = (ms: number) => new Date(Math.min(ms, Date.now() - 3_600_000)).toISOString();
  const techId = (name: string) => 9_500 + TECHS.indexOf(name);
  const managers = MANAGERS.slice(0, 4);
  const moveOutProps = LIVED_IN.filter((p) => p.short !== 'ELM42'); // one property with no move-outs at all

  /* ---------------------------------------------------- move-outs + inspections */
  const MONTHS: [string, number][] = [['2026-01', 50], ['2026-02', 46], ['2026-03', 60], ['2026-04', 36], ['2026-05', 29], ['2026-06', 45], ['2026-07', 28],
    ['2026-08', 33], ['2026-09', 42], ['2026-10', 41], ['2026-11', 25]];
  const REASON_MIX: [Reason, number][] = [['eviction', 191], ['unknown', 113], ['not_renewed', 46], ['skipped', 31], ['transfer', 30], ['conditions', 7], ['affordability', 3],
    ['family', 3], ['neighbors', 3], ['relocating', 3], ['nonpayment', 2], ['subsidy', 2], ['deceased', 1], ['bought_home', 2], ['lease_violation', 1], ['other', 1]];
  const moveOuts: any[] = []; const insps: any[] = []; const techInsps: any[] = [];
  let lease = LEASE0, insp = INSP0;
  const inspRow = (p: any, unit: string, unitId: number, created: string, state: 'open' | 'completed' | 'cancelled', who: string | null) => {
    const items = r.int(18, 64);
    const costCents = state === 'completed' && r.chance(0.55) ? r.int(40, 3200) * 100 + r.pick([0, 50, 99]) : null;
    return { inspection_id: ++insp, template_id: MOVE_OUT_TEMPLATE.id, template: MOVE_OUT_TEMPLATE.name, property_id: p.aw, property_name: p.name, unit_id: unitId, unit_number: unit,
      tenant: null, status: state === 'open' ? 'open' : state, state, assigned_to: who, tech_id: who ? techId(who) : null, created_at_aw: created,
      completed_at: state === 'completed' ? past(Date.parse(created) + r.int(2, 140) * 3_600_000) : null,
      due_date: null, scheduled_for: null, seen_at: now, num_items: items, completed_items: state === 'completed' ? r.int(Math.floor(items / 2), items) : null,
      total_cost_cents: costCents, has_charges: costCents != null, is_approved: state === 'completed' && r.chance(0.7), completed_by: state === 'completed' ? who : null };
  };
  const slim = (i: any) => ({ id: i.inspection_id, template: i.template, status: i.status, state: i.state, assigned_to: i.assigned_to, created_at: i.created_at_aw,
    completed_at: i.completed_at, items: i.num_items, no_action: i.completed_items, cost_cents: i.total_cost_cents, has_charges: i.has_charges, approved: i.is_approved, completed_by: i.completed_by });
  const reasons = REASON_MIX.flatMap(([k, n]) => Array(n).fill(k)) as Reason[];
  let mi = 0;
  for (const [month, n] of MONTHS) for (let k = 0; k < n; k++) {
    const day = `${month}-${String(r.int(1, month === '2026-11' ? 30 : 28)).padStart(2, '0')}`; // a few in November are still to come
    const p = moveOutProps[Math.floor(Math.pow(r.next(), 1.3) * moveOutProps.length)];
    const reason = reasons[(mi * 37) % reasons.length]; mi++;
    const eviction = reason === 'eviction' ? (r.chance(0.47) ? 'eviction' : 'during_case') : reason === 'nonpayment' || reason === 'skipped' ? (r.chance(0.5) ? 'during_case' : 'no') : 'no';
    const unitIdx = r.int(0, Math.max(1, p.units - 1));
    const unit = unitName(r, unitIdx);
    const unitId = p.aw * 100 + unitIdx;
    const moveIn = addDays(day, -r.int(200, 3600));
    const notes = Array.from({ length: r.weighted([[0, 159], [1, 149], [2, 80], [3, 31], [4, 7], [5, 5], [6, 3], [7, 1]] as const) }, (_, j) => ({
      date: addDays(day, -r.int(0, 60) + j), category: r.pick(['Move Out', '30 Day Notice', 'NoticeOfTermination', 'General']), text: prose(r, NOTE_TEXT, 50, r.chance(0.15) ? 600 : 220) }));
    // Where its inspection stands. Recent ones carry every state the pages show.
    const recent = day >= addDays(TODAY, -45);
    const future = day > TODAY;
    const kind = future ? r.weighted([['none', 3], ['open', 1]] as const)
      : recent ? r.weighted([['completed', 10], ['open', 4], ['unassigned', 2], ['none', 3]] as const)
        : r.weighted([['completed', 383], ['open', 3], ['none', 40]] as const);
    let found: any = null;
    if (kind !== 'none') {
      const created = nyAt(addDays(day, r.int(0, recent ? 3 : 6)), r.int(8, 16));
      found = inspRow(p, unit, unitId, created > nyAt(TODAY, 18) ? nyAt(TODAY, 9) : created, kind === 'completed' ? 'completed' : 'open', kind === 'unassigned' ? null : r.pick(TECHS));
      insps.push(found);
    }
    // Earlier move-out inspections at the same unit, for linking one by hand.
    const unitInsps = r.chance(0.25) ? [inspRow(p, unit, unitId, nyAt(addDays(day, -r.int(300, 900)), 10), 'completed', r.pick(TECHS))] : [];
    insps.push(...unitInsps);
    const setByPerson = !future && mi % 61 === 0;
    moveOuts.push({
      location_id: RM_LOCATION, lease_id: ++lease, loc: p.loc, tenant_id: 960_000 + mi, tenant: personName(r), portfolio: portfolioOf(p.loc, p.name), property: p.name,
      unit, unit_type: r.pick(['1BR', '2BR', '2BR', '3BR', 'Studio', '4BR Townhouse']), manager: managers[PROPERTIES.indexOf(p) % 4], move_in: moveIn, move_out: day,
      notice_date: reason === 'not_renewed' || reason === 'relocating' || r.chance(0.3) ? addDays(day, -r.int(25, 40)) : null, eviction,
      eviction_detail: eviction === 'eviction' ? `Case started ${addDays(day, -120)}, closed ${addDays(day, 5)} as Evicted` : eviction === 'during_case' ? `Case started ${addDays(day, -90)} was still open at the move-out` : null,
      transfer: reason === 'transfer' && mi % 8 !== 0, reason_auto: reason,
      reason_evidence: reason === 'unknown' ? null : reason === 'eviction' ? 'Eviction closed as Evicted around the move-out.' : `“${prose(r, NOTE_TEXT, 40, mi % 9 === 0 ? 380 : 140)}”`,
      notes, inspection: found ? slim(found) : null, unit_inspections: [...unitInsps, ...(found ? [found] : [])].map(slim), pulled_at: nyAt(TODAY, 6, 10),
      reason_set: setByPerson ? r.pick(REASONS.filter((x) => x !== 'unknown')) : null, reason_note: setByPerson ? 'Spoke with the PM: the tenant told her directly at the walk-through.' : null,
      inspection_id: !future && !found && unitInsps.length && mi % 3 === 0 ? unitInsps[0].inspection_id : null, set_by: null, set_at: setByPerson ? nyAt(addDays(TODAY, -3), 14) : null,
      reoccupied_on: !future && day < addDays(TODAY, -30) && r.chance(0.82) ? addDays(day, r.int(14, 90)) : null,
    });
  }
  // Other move-out inspections AppWork holds (older turns, units not on the list), up to live's count.
  while (insps.length < 887) {
    const p = r.pick(moveOutProps);
    const i = r.int(0, 30);
    const st = r.weighted([['completed', 60], ['open', 39], ['cancelled', 1]] as const);
    insps.push(inspRow(p, unitName(r, i), p.aw * 100 + i, nyAt(addDays(TODAY, -r.int(1, 330)), 11), st, st === 'open' && r.chance(0.2) ? null : r.pick(TECHS)));
  }
  counts.compliance_move_outs = await insertAll(db, 'compliance_move_outs', moveOuts);
  counts.compliance_inspections = await insertAll(db, 'compliance_inspections', insps);

  /* ------------------------------------------------- technicians' inspections */
  // The completed move-out inspections with a technician, then every other template AppWork keeps.
  for (const i of insps.filter((x) => x.assigned_to && x.state === 'completed').slice(0, 420)) techInsps.push({ inspection_id: i.inspection_id, template: i.template,
    property_id: i.property_id, property_name: i.property_name, unit_number: i.unit_number, status: i.status, state: i.state, assigned_to: i.assigned_to, tech_id: i.tech_id,
    created_at_aw: i.created_at_aw, completed_at: i.completed_at, seen_at: now });
  let ti = TECH_INSP0;
  while (techInsps.length < 660) {
    const p = r.pick(LIVED_IN); const who = r.pick(TECHS);
    // As live: all but a handful completed, six open, three cancelled.
    const state = techInsps.length < 651 ? 'completed' : techInsps.length < 657 ? 'open' : 'cancelled';
    const created = nyAt(addDays(TODAY, -r.int(0, 320)), r.int(8, 15));
    techInsps.push({ inspection_id: ++ti, template: r.pick(['Annual Unit Inspection', 'HQS Pre-Inspection', 'Smoke & CO Detector Check', 'Move In', 'Quarterly Common Area Walk']),
      property_id: p.aw, property_name: p.name, unit_number: unitName(r, r.int(0, 30)), status: state, state, assigned_to: who, tech_id: techId(who), created_at_aw: created,
      completed_at: state === 'completed' ? past(Date.parse(created) + r.int(1, 30) * 3_600_000) : null, seen_at: now });
  }
  counts.compliance_tech_inspections = await insertAll(db, 'compliance_tech_inspections', techInsps);

  /* ------------------------------------------------------------- work orders */
  const CAT: [string, number][] = [['Plumbing', 2268], ['General', 2065], ['Pest Control', 1344], ['Property', 1295], ['HVAC', 1201], ['Appliance', 1104], ['Windows and Doors', 710],
    ['Electric', 530], ['Safety', 330], ['Flooring', 158], ['Other', 17], ['Exterior', 15], ['Violation', 8], ['Uncategorized', 2]];
  const OTHERS = ['Hartford Plumbing & Drain LLC', 'Office - Leasing Desk', 'Capitol Pest Solutions', 'Unassigned Queue', 'Precision HVAC Services', 'Superintendent (Oak Ridge)',
    'Allied Fire Protection', 'Elm City Electric', 'Turnover Crew B', 'Abdul-Rahman Construction & Restoration Services', 'Greenleaf Landscaping', 'Metro Glass and Door',
    'Mold Remediation Specialists of New England', 'J. Pacheco (handyman)', 'Northeast Appliance Repair', 'Tri-County Flooring', 'CleanSweep Janitorial', 'A-1 Locksmith',
    'Office - Maintenance Coordinator', 'Bristol Mill Super'];
  const orders: any[] = [];
  const total = 11_047;
  for (let i = 0; i < total; i++) {
    const cat = r.weighted(CAT);
    const p = LIVED_IN[Math.floor(Math.pow(r.next(), 1.2) * LIVED_IN.length)];
    const state = r.weighted([['completed', 9304], ['cancelled', 1208], ['open', 535]] as const);
    const created = new Date(Date.parse(nyAt(addDays(TODAY, -Math.floor(Math.pow(r.next(), 0.8) * 400)), r.int(7, 18), r.int(0, 59))));
    if (created.getTime() > Date.parse(nyAt(TODAY, 12))) created.setTime(Date.parse(nyAt(TODAY, 8)));
    const unassigned = state === 'open' && r.chance(60 / 535);
    const toTech = !unassigned && (state !== 'cancelled' || r.chance(0.4)) && r.chance(0.96);
    const who = unassigned ? null : toTech ? r.pick(TECHS) : r.pick(OTHERS);
    const assigned = who ? new Date(created.getTime() + r.int(5, 600) * 60_000) : null;
    const started = state === 'completed' && r.chance(0.55) ? new Date((assigned ?? created).getTime() + r.int(30, 5000) * 60_000) : null;
    const minutes = started ? r.int(10, 240) : null;
    const done = state === 'completed' ? new Date((started ?? assigned ?? created).getTime() + (minutes ?? r.int(60, 9000)) * 60_000) : null;
    const desc = i % 160 === 0 ? LONG_WO : `${r.pick(WO_TEXT[cat])}${r.chance(0.12) ? ` - tenant says it started ${r.pick(['last week', 'two days ago', 'after the storm'])}; call before entering.` : ''}`;
    orders.push({ order_id: ORDER0 + 1 + i, property_id: p.aw, property_name: p.name, unit_id: p.aw * 100 + (i % 30), unit_number: cat === 'Property' || cat === 'Exterior' ? null : unitName(r, i % 30),
      category: cat, subcategory: null, description: desc, priority: null, status: state === 'open' ? (unassigned ? 'unassigned' : 'assigned') : state, state,
      assigned_to: who, assigned_to_id: who ? (toTech ? techId(who) : 9_800 + OTHERS.indexOf(who)) : null, assigned_to_type: toTech ? 'tech' : null,
      created_at_aw: created.toISOString(), assigned_at: assigned?.toISOString() ?? null, started_at: started ? past(started.getTime()) : null, completed_at: done ? past(done.getTime()) : null,
      work_minutes: minutes, work_from: started ? (r.chance(0.12) ? 'timer' : 'started') : null, detail: state === 'completed' && r.chance(0.08), timing_raw: null, seen_at: now });
  }
  /* Time on jobs not finished yet (owner, Dec 3 2026): about two in five open orders a technician has were
     timed in the tech app, one to three stretches of 20 minutes to 4 hours on the days before the read, and
     now and then one left running all night (the page leaves that out). Their own random stream, so the
     orders above come out as before. */
  const rs = rng(5150);
  for (const o of orders) {
    if (o.state !== 'open' || o.assigned_to_type !== 'tech' || !rs.chance(0.4)) continue;
    const spans: Array<[number, number]> = [];
    for (let k = rs.int(1, 3); k > 0; k--) {
      const at = Date.parse(nyAt(addDays(TODAY, -rs.int(0, 6)), rs.int(7, 15), rs.int(0, 59)));
      if (at < Date.parse(o.created_at_aw)) continue;
      spans.push([Math.floor(at / 60_000), rs.chance(0.04) ? rs.int(9, 16) * 60 : rs.int(20, 240)]);
    }
    o.work_spans = spans.length ? spans.sort((a, b) => a[0] - b[0]) : null;
  }
  /* A finished work order started in the app was timed too: its hours are counted day by day from these
     (owner, Dec 3 2026). One stretch up to its completion and, on a long job, one the working day before;
     now and then time typed in by hand instead. A stream of its own, so everything above comes out as before. */
  const rc = rng(6160);
  for (const o of orders) {
    if (o.state !== 'completed' || o.assigned_to_type !== 'tech' || o.work_minutes == null || !o.completed_at) continue;
    const end = Math.floor(Date.parse(o.completed_at) / 60_000);
    const last = Math.max(5, Math.min(Number(o.work_minutes), rc.int(25, 240)));
    const spans: Array<[number, number] | [number, number, 1]> = [rc.chance(0.1) ? [end - last, last, 1] : [end - last, last]];
    if (Number(o.work_minutes) > 24 * 60 && rc.chance(0.6)) spans.unshift([end - 24 * 60 - rc.int(60, 180), rc.int(60, 240)]);
    o.work_spans = spans;
  }
  /* Each order's history, as AppWork keeps it (owner, Dec 22 2026; compliance_order_assignments): created,
     given to whoever holds it, completed by them. As live shows: about one in eight of a technician's orders
     was handed over from another technician first (taken back and given on in the same minute); a few
     completed ones were reopened (a new "assigned" after "completed") and completed again, most back to the
     same technician; a cancelled one is taken back and withdrawn together. About one in thirty has no history
     yet (not read in full), so the page shows how many it counts by who holds them now. A stream of its own. */
  const rh = rng(7170);
  const events: any[] = [];
  let ev = EVENT0;
  const at = (ms: number) => new Date(Math.min(ms, Date.now() - 60_000)).toISOString();
  // AppWork names whoever an order is given to by its own id: a technician's, or a vendor's or the office's.
  const idOf = (name: string) => (TECHS.includes(name) ? techId(name) : 9_800 + OTHERS.indexOf(name));
  const push = (o: any, ms: number, event_name: string, kind: string, tech: string | null, by: string | null, byType: string | null) =>
    events.push({ event_id: ++ev, order_id: o.order_id, event: event_name, kind, tech_id: tech ? idOf(tech) : null, tech_name: tech, at: at(ms), by_name: by, by_type: byType });
  for (const o of orders) {
    if (rh.chance(1 / 30)) continue;
    const created = Date.parse(o.created_at_aw);
    const tech = o.assigned_to;
    push(o, created, 'created', 'created', null, 'Office - Maintenance Coordinator', 'Admin');
    if (!tech) continue;
    // A vendor's or the office's order: AppWork's history names only technicians, so it keeps just its creation.
    if (o.assigned_to_type !== 'tech') continue;
    const given = Date.parse(o.assigned_at ?? o.created_at_aw);
    const end = o.completed_at ? Date.parse(o.completed_at) : Date.now();
    if (rh.chance(0.12)) {
      const first = rh.pick(TECHS.filter((t) => t !== tech));
      push(o, given, 'assigned', 'assigned', first, 'Office - Maintenance Coordinator', 'Admin');
      const mid = given + Math.max(60_000, Math.floor((end - given) * rh.int(10, 60) / 100));
      push(o, mid, 'assignment_revoked', 'revoked', first, 'Office - Maintenance Coordinator', 'Admin');
      push(o, mid + 20_000, 'assigned', 'assigned', tech, 'Office - Maintenance Coordinator', 'Admin');
    } else push(o, given, 'assigned', 'assigned', tech, 'Office - Maintenance Coordinator', 'Admin');
    if (o.state === 'completed' && o.completed_at) {
      if (rh.chance(0.015) && end - given > 3 * 86_400_000) {
        const firstDone = given + Math.floor((end - given) / 3);
        push(o, firstDone, 'completed', 'completed', tech, tech, 'Tech');
        push(o, firstDone + 86_400_000, 'assigned', 'assigned', tech, 'Office - Maintenance Coordinator', 'Admin');
      }
      push(o, end, 'completed', 'completed', tech, tech, 'Tech');
      o.completed_by = tech; o.completed_by_id = techId(tech); o.completed_by_type = 'Tech';
    } else if (o.state === 'cancelled') {
      const when = given + rh.int(1, 20) * 86_400_000;
      push(o, when, 'assignment_revoked', 'revoked', tech, 'Office - Maintenance Coordinator', 'Admin');
      push(o, when + 5_000, 'withdrawn', 'cancelled', null, 'Office - Maintenance Coordinator', 'Admin');
    }
  }
  counts.compliance_work_orders = await insertAll(db, 'compliance_work_orders', orders, 1000);
  counts.compliance_order_assignments = await insertAll(db, 'compliance_order_assignments', events, 1000);

  /* When each technician last used the AppWork app: most today or yesterday, a few not for days or weeks, one last
     year, one never, and one AppWork has nobody by the name of (left out: the page says Not known). */
  const daysAgo = [0, 0, 1, 0, 0, 3, 0, 1, 0, 12, 0, 0, 1, 0, 0, 41, 0, 2, 0, 0, 345, null] as const;
  counts.compliance_tech_activity = await insertAll(db, 'compliance_tech_activity', daysAgo.map((d, i) => ({
    tech_id: techId(TECHS[i]), name: TECHS[i], active: d == null || d < 300, last_activity_at: d == null ? null : nyAt(addDays(TODAY, -d), 7 + (i * 5) % 11, (i * 17) % 60),
    seen_at: nyAt(TODAY, 18, 0) })));

  /* -------------------------------------------------------------------- runs */
  const runs: any[] = [];
  /* The morning read's check against AppWork (Dec 2026): clean on the older reads; on the last one a
     property's orders and another's move-out inspections differ, and one property has no orders at all. */
  const [pa, pb, pc] = LIVED_IN;
  const cc = (open: number, completed: number, cancelled: number) => ({ open, completed, cancelled });
  const awCheck = (d: number) => ({ at: nyAt(addDays(TODAY, 1 - d), 5, 37), properties: LIVED_IN.length,
    mismatches: d !== 1 ? [] : [
      { propertyId: pa.aw, property: pa.name, kind: 'orders', appwork: cc(6, 214, 19), portal: cc(9, 131, 12) },
      { propertyId: pb.aw, property: pb.name, kind: 'move-out inspections', appwork: cc(2, 37, 0), portal: cc(4, 35, 0) },
    ],
    noOrders: d !== 1 ? [] : [{ propertyId: pc.aw, property: pc.name }],
    // The make-ready units, one by one: two differ on the last read, and three have no make-ready in AppWork.
    board: { at: nyAt(addDays(TODAY, 1 - d), 5, 38), units: 136, tasks: 412, noCard: d !== 1 ? [] : ['3C', '4H', '12'],
      differences: d !== 1 ? [] : [{ unit: '2B', property: pa.name, what: '2 tasks with another status; 1 task on another day' },
        { unit: '5F', property: pb.name, what: 'AppWork has it marked ready and the portal does not' }] } });
  for (let d = 7; d >= 1; d--) {
    const asOf = addDays(TODAY, -d);
    runs.push({ id: sid(T.run, runs.length + 1), as_of: asOf, trigger: 'schedule', started_by: null, started_at: nyAt(addDays(asOf, 1), 5, 30), finished_at: nyAt(addDays(asOf, 1), 5, 38),
      status: 'done', error: null,
      counts: { from_day: '2026-01-01', move_outs: moveOuts.filter((m) => m.move_out <= asOf).length, with_inspection: moveOuts.filter((m) => m.inspection && m.move_out <= asOf).length,
        skipped: 3, aw_properties: LIVED_IN.length, aw_inspections: insps.length, aw_orders: total, aw_open: 535, aw_make_readies: 41, aw_read_in_full: 742, aw_timed: 5320,
        aw_check: awCheck(d) },
      issues: d === 1 ? ['Inspections: 887 found, 887 on the move-out template.', '2 AppWork orders still to be read in full; the next runs read them.',
        'Unit "Unit 12" at Whitmore Hollow is not in AppWork; its move-out cannot be matched to an inspection.'] : ['Inspections: 887 found, 887 on the move-out template.'] });
  }
  // A refresh today that failed: the latest good read still stands, and the page says so.
  runs.push({ id: sid(T.run, runs.length + 1), as_of: TODAY, trigger: 'refresh', started_by: null, started_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    finished_at: new Date(Date.now() - 19 * 60_000).toISOString(), status: 'failed', counts: null, issues: [],
    error: 'AppWork did not answer in time (inspections for 3 properties). Nothing was changed; the last good read stands.' });
  counts.compliance_runs = await insertAll(db, 'compliance_runs', runs);
  return counts;
}

const removed = await remove();
if (removing) report('Compliance seed removed (rows deleted):', removed);
else report('Compliance seed added (rows):', await seed());
