/**
 * Seeds the TEST project's Compliance › Violations and Section 8 with invented cases at the volume and
 * shape the office works (owner, Dec 9 2026: about 15 units open at a time on the old sheet, city letters
 * and Section 8 failures through the year):
 *   - the authorities that send letters: city departments, a state boiler unit, housing authorities;
 *   - about fourteen months of cases at the seed's units, most closed (complied, passed, a few withdrawn
 *     or the tenant moved out), the recent ones open in every stage: waiting for a work order, with the
 *     technician, work done, re-inspection asked for or set, a result to record; some late, some due soon;
 *   - each case's items (ours, the tenant's, both, paperwork), with the time to comply as letters give it;
 *   - AppWork work orders for most (made here or linked), with the technician and status;
 *   - city fines assessed on a few, threatened on more; Section 8 payments abated on a few, with the
 *     monthly housing payment as Rent Manager would give it;
 *   - each case's letters (rows only: the files are not stored) and timeline;
 *   - a few letters read and waiting to be checked, one not read (the reader failed), one rental license.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-violations.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-violations.mts --remove
 *
 * Run after seed-leasing.mts (it places cases on the units that seed adds). Dates are counted back from the
 * day it runs, so the open cases are late or due as they would be. Marker: uuids 5eed0f20… (issuers),
 * 5eed0f21… (cases), 5eed0f22… (items), 5eed0f23… (docs), 5eed0f24… (events); work orders 98,000,001+.
 */
import { TECHS, addDays, bySid, client, insertAll, nyAt, personName, removeChangeLog, removeWhere, removing, report, rng, sid } from './_seed-lib.mts';
import { cleanDocument } from '@/lib/compliance-violations-core';

const db = client();
const r = rng(9090);
const T = { issuer: 0x0f20, case: 0x0f21, item: 0x0f22, doc: 0x0f23, event: 0x0f24 } as const;
const ORDER0 = 98_000_000;
const HARTFORD_LOOKUP = 'https://aca-prod.accela.com/HARTFORD/Cap/GlobalSearchResults.aspx?isNewQuery=yes&QueryText={address}';
const TABLES = ['compliance_vio_issuers', 'compliance_vio_cases', 'compliance_vio_items', 'compliance_vio_docs', 'compliance_vio_orders', 'compliance_vio_events'];
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

async function remove() {
  const out: Record<string, number> = {};
  out.compliance_vio_orders = await removeWhere(db, 'compliance_vio_orders', (q) => q.gt('order_id', ORDER0).lt('order_id', ORDER0 + 1_000_000));
  out.compliance_vio_events = await removeWhere(db, 'compliance_vio_events', bySid(T.event));
  out.compliance_vio_items = await removeWhere(db, 'compliance_vio_items', bySid(T.item));
  out.compliance_vio_docs = await removeWhere(db, 'compliance_vio_docs', bySid(T.doc));
  out.compliance_vio_cases = await removeWhere(db, 'compliance_vio_cases', bySid(T.case));
  out.compliance_vio_issuers = await removeWhere(db, 'compliance_vio_issuers', bySid(T.issuer));
  out.change_log = await removeChangeLog(db, TABLES);
  return out;
}

const ISSUERS = [
  { kind: 'city', name: 'City of Hartford', department: 'Housing Code Enforcement', phone: '860-555-0141' },
  { kind: 'city', name: 'City of Hartford', department: 'Fire Marshal', phone: '860-555-0162', key: 'fire' },
  { kind: 'city', name: 'City of New Britain', department: 'Building Department', phone: '860-555-0178' },
  { kind: 'city', name: 'City of Bridgeport', department: 'Blight Enforcement', phone: '203-555-0115' },
  { kind: 'city', name: 'State Boiler Inspection Unit', department: null, phone: '860-555-0190' },
  { kind: 'section8', name: 'Hartford Housing Authority', department: 'Housing Choice Voucher Program', inspection_firm: 'Brightline Inspections', phone: '860-555-0133' },
  { kind: 'section8', name: 'Partners in Housing', department: 'Section 8 Inspections', inspection_firm: null, phone: '860-555-0127' },
  { kind: 'section8', name: 'New Britain Housing Authority', department: null, inspection_firm: 'Brightline Inspections', phone: '860-555-0156' },
] as const;

const CITY_ITEMS = [
  ['Smoke detector missing or not working', 'Install a working smoke detector', 'Bedroom', 'HC 9-102', '24 HRS'],
  ['Carbon monoxide detector missing', 'Install a CO detector outside sleeping areas', 'Hallway', 'HC 9-103', '24 HRS'],
  ['Peeling paint on ceiling', 'Scrape and repaint', 'Bathroom', 'HC 9-115', '30 DAYS'],
  ['Window will not stay open', 'Repair sash cords or balances', 'Living room', 'HC 9-121', '30 DAYS'],
  ['Broken window pane', 'Replace the glass', 'Kitchen', 'HC 9-121', '14 DAYS'],
  ['Leak under kitchen sink', 'Repair the drain and trap', 'Kitchen', 'HC 9-130', '14 DAYS'],
  ['Evidence of mice', 'Exterminate and seal openings', 'Kitchen', 'HC 9-140', '14 DAYS'],
  ['Bedbugs reported', 'Treat by a licensed exterminator', 'Bedroom', 'HC 9-140', '7 DAYS'],
  ['Exterior stair handrail loose', 'Secure the handrail', 'Rear stairs', 'HC 9-150', '7 DAYS'],
  ['Trash and debris in the yard', 'Remove the debris', 'Rear yard', 'BL 4-12', '10 DAYS'],
  ['No heat in the unit', 'Restore heat to 68 degrees', 'Unit', 'HC 9-110', '24 HRS'],
  ['Fire extinguisher out of date', 'Service and tag the extinguisher', 'Common hall', 'FM 3-20', '7 DAYS'],
  ['Exit sign not lit', 'Repair the exit sign', 'Common hall', 'FM 3-31', '7 DAYS'],
  ['Self-closing door does not latch', 'Adjust the closer', 'Stairwell', 'FM 3-12', '14 DAYS'],
  ['Boiler certificate expired', 'Have the boiler inspected and send the certificate', 'Basement', 'SB 29-238', '30 DAYS'],
] as const;
const S8_ITEMS = [
  ['GFCI outlet does not trip', 'Replace the GFCI outlet', 'Kitchen'],
  ['Stove burner does not light', 'Repair or replace the burner', 'Kitchen'],
  ['Missing outlet cover plate', 'Install a cover plate', 'Bedroom 2'],
  ['Bathroom exhaust fan not working', 'Repair the fan', 'Bathroom'],
  ['Window screen torn', 'Replace the screen', 'Bedroom 1'],
  ['Water heater missing discharge pipe', 'Install the discharge line', 'Utility closet'],
  ['Floor tile cracked, trip hazard', 'Replace the tile', 'Bathroom'],
  ['Refrigerator door gasket torn', 'Replace the gasket', 'Kitchen'],
  ['Hand rail missing on stairs', 'Install a hand rail', 'Entry stairs'],
  ['Smoke detector chirping', 'Replace the battery or the detector', 'Hallway'],
] as const;
const TENANT_ITEMS = [
  ['Excessive clutter blocking the egress window', 'Tenant to clear the window'],
  ['Tenant-owned refrigerator not working', 'Tenant to repair or remove'],
  ['Hole in bedroom door (tenant damage)', 'Tenant to repair'],
  ['Battery removed from the smoke detector', 'Tenant to replace the battery'],
] as const;

async function seed() {
  const { data: units, error: ue } = await db.from('leasing_units').select('rm_location_id, rm_unit_id, property_id, name, street')
    .eq('rm_location_id', 900).is('gone_at', null).not('property_id', 'is', null).limit(5000);
  if (ue) throw new Error(ue.message);
  if (!units?.length) throw new Error('No seed units: run seed-leasing.mts first.');
  const { data: people } = await db.from('profiles').select('id, email').like('email', '%@test.novaportal.invalid');
  const staff = (people ?? []).filter((p) => /^(admin|editor)@/.test(p.email)).map((p) => p.id);
  if (!staff.length) throw new Error('No test logins found to follow cases.');

  const issuers = ISSUERS.map((x, i) => ({ id: sid(T.issuer, i + 1), kind: x.kind, name: x.name, department: x.department,
    inspection_firm: (x as any).inspection_firm ?? null, phone: x.phone, email: null, notes: null, active: true,
    // Hartford's public records search (Accela Citizen Access), by street address, as on live.
    lookup_link: x.name === 'City of Hartford' ? HARTFORD_LOOKUP : null }));
  // One authority per name and kind in the table: the departments of a city are told apart by department.
  const seen = new Set<string>();
  for (const i of issuers) { const k = `${i.kind}:${i.name}`; if (seen.has(k)) i.name = `${i.name} (${i.department})`; seen.add(k); }
  await insertAll(db, 'compliance_vio_issuers', issuers);
  const city = issuers.filter((i) => i.kind === 'city'), s8 = issuers.filter((i) => i.kind === 'section8');

  const cases: any[] = [], items: any[] = [], orders: any[] = [], docs: any[] = [], events: any[] = [];
  let nItem = 0, nDoc = 0, nEvent = 0, nOrder = 0;
  const N = 236;
  for (let n = 1; n <= N; n++) {
    const kind = r.chance(0.42) ? 'section8' : 'city';
    const iss = kind === 'city' ? r.weighted(city.map((c, i) => [c, i === 0 ? 6 : 2] as const)) : r.weighted(s8.map((c, i) => [c, i === 0 ? 5 : 2] as const));
    const u = r.pick(units);
    // Spread over about fourteen months; the last six weeks hold most open cases.
    const ago = n > N - 34 ? r.int(1, 45) : r.int(30, 420);
    const received = addDays(today, -ago);
    const letter = addDays(received, -r.int(2, 9));
    const inspected = addDays(letter, -r.int(0, 6));
    const open = ago <= 45 ? r.chance(0.82) : r.chance(0.03);
    const id = sid(T.case, n);
    const unitNo = /-(\w+)$/.exec(u.name)?.[1] ?? u.name;
    const category = kind === 'city'
      ? (iss.department === 'Fire Marshal' ? 'fire' : iss.department === 'Blight Enforcement' ? 'blight' : iss.department === 'Building Department' ? 'building'
        : iss.name.startsWith('State Boiler') ? 'boiler' : 'housing')
      : r.weighted([['annual', 7], ['complaint', 2], ['initial', 1], ['quality_control', 1]] as const);
    const tenant = personName(r);
    const inspector = personName(r);
    const days = kind === 'city' ? 21 : 30;

    // Items: 1–7, the tenant's now and then, paperwork for a boiler.
    const list: any[] = [];
    const k = category === 'boiler' ? 1 : r.int(1, kind === 'city' ? 5 : 7);
    for (let j = 0; j < k; j++) {
      const t = r.chance(0.12);
      if (category === 'boiler') { const b = CITY_ITEMS[14]; list.push({ d: b[0], a: b[1], l: b[2], c: b[3], ct: b[4], resp: 'owner', paper: true }); continue; }
      if (t) { const x = r.pick(TENANT_ITEMS); list.push({ d: x[0], a: x[1], l: null, c: null, ct: null, resp: 'tenant', paper: false }); continue; }
      if (kind === 'city') { const x = r.pick(CITY_ITEMS.slice(0, 14)); list.push({ d: x[0], a: x[1], l: x[2], c: x[3], ct: x[4], resp: r.chance(0.05) ? 'both' : 'owner', paper: false }); }
      else { const x = r.pick(S8_ITEMS); list.push({ d: x[0], a: x[1], l: x[2], c: null, ct: null, resp: 'owner', paper: false }); }
    }
    const due = (ct: string | null) => {
      const h = /(\d+)\s*HRS/.exec(ct ?? ''); const d = /(\d+)\s*DAYS/.exec(ct ?? '');
      return h ? addDays(received, Math.max(1, Math.ceil(Number(h[1]) / 24))) : d ? addDays(received, Number(d[1])) : addDays(kind === 'city' ? received : inspected, days);
    };

    // Where it stands. Closed cases passed or complied; open ones in every stage.
    const stage = open ? r.weighted([['needs_order', 3], ['work_ordered', 6], ['work_done', 3], ['reinspect_requested', 2], ['reinspect_scheduled', 3], ['result_due', 1]] as const) : 'closed';
    const closedOn = open ? null : addDays(received, r.int(18, 75));
    const closedHow = open ? null : kind === 'section8' ? r.weighted([['passed', 12], ['moved_out', 1], ['withdrawn', 1]] as const) : r.weighted([['complied', 14], ['withdrawn', 1], ['other', 1]] as const);
    // A Section 8 letter names its re-inspection day, so a Section 8 case waiting for its work order has one.
    const reinspectOn = stage === 'reinspect_scheduled' ? addDays(today, r.int(1, 20)) : stage === 'result_due' ? addDays(today, -r.int(1, 6))
      : stage === 'needs_order' && kind === 'section8' ? addDays(inspected, 30) : !open ? closedOn : null;
    // The call for the re-inspection: never after today (a recent case can draw one past it).
    const drawn = ['reinspect_requested', 'reinspect_scheduled', 'result_due'].includes(stage) || !open ? addDays(received, r.int(8, 16)) : null;
    const requested = drawn && drawn > today ? today : drawn;
    const fineAssessed = kind === 'city' && !open ? r.chance(0.08) : kind === 'city' && r.chance(0.1);
    const abated = kind === 'section8' && (open ? r.chance(0.25) : r.chance(0.06));
    const hap = kind === 'section8' ? r.int(55, 170) * 1000 + r.pick([0, 500]) : null;

    cases.push({
      id, kind, category, issuer_id: iss.id, ref_no: kind === 'city' ? `${iss.name.slice(8, 11).toUpperCase() || 'CT'}-${received.slice(2, 4)}-${String(1000 + n * 7).slice(-4)}` : r.chance(0.5) ? `T${r.int(100000, 999999)}` : null,
      property_id: u.property_id, rm_location_id: u.rm_location_id, rm_unit_id: u.rm_unit_id, unit_name: unitNo, address: u.street,
      contact_name: kind === 'section8' ? personName(r) : r.chance(0.3) ? inspector : null,
      contact_phone: iss.phone, contact_email: null, inspector_name: kind === 'city' || r.chance(0.6) ? inspector : null,
      letter_date: letter, inspection_date: inspected, received_on: received, reinspect_requested_on: requested, reinspect_on: reinspectOn,
      reinspect_window: reinspectOn && r.chance(0.6) ? r.pick(['9:00 AM to 12:00 PM', '12:00 PM to 3:00 PM', '10:30 AM']) : null,
      cited_on: kind === 'city' && r.chance(0.08) ? addDays(received, 25) : null,
      closed_on: closedOn, closed_how: closedHow,
      fine_assessed: fineAssessed, fine_cents: fineAssessed ? r.pick([10000, 25000, 50000, 75000, 150000]) : null,
      fine_paid_on: fineAssessed && !open && r.chance(0.7) ? addDays(closedOn!, -r.int(1, 10)) : null,
      fine_threat: kind === 'city' && !fineAssessed && r.chance(0.3) ? r.pick(['$100 a day after the due date', 'A citation of $250 per violation', '$500 per day per violation']) : null,
      rm_tenant_id: kind === 'section8' ? 960000 + n : null, tenant_name: kind === 'section8' ? tenant : null,
      tenant_phone: kind === 'section8' && r.chance(0.85) ? `(860) 555-${String(2000 + n).slice(-4)}` : null,
      tenant_email: kind === 'section8' && r.chance(0.6) ? `${tenant.toLowerCase().replace(/[^a-z]+/g, '.')}@tenant.test.novaportal.invalid` : null,
      hap_cents: hap, hap_read_at: hap ? nyAt(today, 6, 5) : null,
      abated_from: abated ? addDays(inspected, r.int(30, 45)) : null,
      contract_ends: abated && r.chance(0.5) ? addDays(inspected, 90) : null,
      follow_by: r.pick(staff), summary: `${list.length === 1 ? list[0].d : `${list[0].d} and ${list.length - 1} more`}`,
      notes: r.chance(0.15) ? r.pick(['Tenant asked for evening access only.', 'Inspector prefers email; call the office first.', 'Second notice for the same address this year.']) : null,
      created_at: nyAt(received, r.int(9, 16), r.int(0, 59)), created_by: r.pick(staff), updated_at: nyAt(received, 17),
    });

    // The work order: none yet when it waits for one; otherwise made here or linked.
    const hasOrder = stage !== 'needs_order' && list.some((x) => x.resp !== 'tenant' && !x.paper);
    const oid = hasOrder ? ORDER0 + (++nOrder) : null;
    const orderDone = hasOrder && stage !== 'work_ordered';
    // A finished order's notes set its repairs; now and then they leave one unsettled, for the person
    // following the case to set (owner, Dec 14 2026).
    const unsettled = orderDone && open && stage === 'work_done' && r.chance(0.7);
    let leftOne = false;
    list.forEach((x, j) => {
      const dueOn = due(x.ct);
      const state = !open ? (r.chance(0.9) ? 'accepted' : 'fixed')
        : stage === 'needs_order' || stage === 'work_ordered' ? (r.chance(0.15) ? 'fixed' : 'open')
          : stage === 'result_due' || stage === 'reinspect_scheduled' || stage === 'reinspect_requested' || stage === 'work_done' ? (x.resp === 'tenant' ? 'open' : 'fixed') : 'open';
      const repair = x.resp !== 'tenant' && !x.paper;
      const ask = unsettled && repair && !leftOne;
      if (ask) leftOne = true;
      const word = orderDone && repair ? (ask ? r.pick(['unclear', 'not_done'] as const) : 'fixed') : null;
      const st = ask ? 'open' : state;
      items.push({ id: sid(T.item, ++nItem), case_id: id, seq: j + 1, code: x.c, description: x.d, action: x.a, location: x.l, responsible: x.resp, paperwork: x.paper,
        comply_text: x.ct, comply_days: null, comply_hours: null, due_on: dueOn, state: st, fixed_on: st === 'fixed' || st === 'accepted' ? addDays(received, r.int(3, 20)) : null,
        order_word: word, order_id: word ? oid : null,
        order_note: word === 'not_done' ? r.pick(['No access, tenant not home.', 'Part on order, coming back next week.']) : word === 'unclear' ? r.pick(['Checked the unit.', 'Worked on the kitchen.']) : null });
    });

    if (oid) {
      const done = orderDone;
      const tech = r.chance(0.92) || done ? r.pick(TECHS) : null;
      orders.push({ case_id: id, order_id: oid, ticket: `WO-${oid - ORDER0 + 41000}`, made_here: r.chance(0.7), status: done ? 'Completed' : tech ? 'Assigned' : 'New',
        state: done ? 'completed' : 'open', assigned_to: tech, assigned_at: tech ? nyAt(addDays(received, 1), 10) : null,
        completed_at: done ? nyAt(addDays(received, r.int(4, 14)), 15) : null, seen_at: nyAt(today, 6, 10), linked_at: nyAt(received, 11), linked_by: r.pick(staff),
        items_read_at: done ? nyAt(today, 6, 10) : null });
      events.push({ id: sid(T.event, ++nEvent), case_id: id, at: nyAt(received, 11), by: r.pick(staff), kind: 'order', text: `Work order #${oid} made in AppWork` });
      if (done) events.push({ id: sid(T.event, ++nEvent), case_id: id, at: orders.at(-1).completed_at, by: null, kind: 'appwork', text: `Work order #${oid}: Completed${tech ? ` by ${tech}` : ''}` });
      if (done) events.push({ id: sid(T.event, ++nEvent), case_id: id, at: orders.at(-1).completed_at, by: null, kind: 'order',
        text: `Work order #${oid} read: ${leftOne ? 'some fixed, 1 to check' : 'all fixed'}` });
    }

    // The letter it came on (a row only; no file is stored for the seed).
    const docId = sid(T.doc, ++nDoc);
    docs.push({ id: docId, case_id: id, property_id: u.property_id, storage_path: null, file_name: `${kind === 'city' ? 'notice' : 'inspection'}-${received}-${n}.pdf`,
      mime: 'application/pdf', size_bytes: r.int(180_000, 4_800_000), pages: r.int(1, 6), status: 'filed', reading: null,
      read_at: nyAt(received, 9, 30), uploaded_by: r.pick(staff), created_at: nyAt(received, 9, 20), filed_by: r.pick(staff), filed_at: nyAt(received, 9, 45) });
    events.push({ id: sid(T.event, ++nEvent), case_id: id, at: nyAt(received, 9, 45), by: r.pick(staff), kind: 'opened', text: `Case opened from ${docs.at(-1).file_name}: ${list.length} item${list.length === 1 ? '' : 's'}` });
    // A case's notes are its history's notes: the one written when it was filed is a note event, by whoever filed it.
    const filed = cases.at(-1);
    if (filed.notes) events.push({ id: sid(T.event, ++nEvent), case_id: id, at: filed.created_at, by: filed.created_by, kind: 'note', text: filed.notes });
    filed.notes = null;
    if (requested) events.push({ id: sid(T.event, ++nEvent), case_id: id, at: nyAt(requested, 14), by: r.pick(staff), kind: 'call',
      text: `Called ${kind === 'section8' ? 'the agency' : 'the inspector'} for the re-inspection on ${requested}${n % 3 === 0 ? ': left a message' : ''}` });
    if (r.chance(0.3)) events.push({ id: sid(T.event, ++nEvent), case_id: id, at: nyAt(addDays(received, 2), 13), by: r.pick(staff), kind: 'note',
      text: r.pick(['Called the inspector to confirm the items.', 'Tenant says the detector was working last week; checking.', 'Left a message about the re-inspection date.']) });
    if (closedOn) events.push({ id: sid(T.event, ++nEvent), case_id: id, at: nyAt(closedOn, 16), by: r.pick(staff), kind: 'closed', text: `Closed ${closedOn}` });
  }

  /* Citations (owner, Dec 14 2026: 10 days to appeal a citation for a missed due date while the work isn't
     finished). A citation dated after today is dropped. Six open city cases with work left are cited, in each
     state: to appeal (in time, and late), filed, a hearing set; closed cited cases have decided appeals. Chosen
     by their place in the list, not by the random draws, so the cases above stay as they were. */
  const withWork = (c: any) => items.some((i) => i.case_id === c.id && i.state === 'open' && i.responsible !== 'tenant');
  for (const c of cases) if (c.cited_on && c.cited_on > today) c.cited_on = null;
  const cite = cases.filter((c) => c.kind === 'city' && !c.closed_on && withWork(c)).slice(0, 6);
  cite.forEach((c, i) => {
    const plan = [{ cited: -3 }, { cited: -14 }, { cited: -12, filed: -8 }, { cited: -20, filed: -15, hearing: 9 }, { cited: -6 }, { cited: -9, filed: -2 }][i];
    c.cited_on = addDays(today, plan.cited);
    c.appeal_filed_on = plan.filed != null ? addDays(today, plan.filed) : null;
    c.appeal_hearing_on = plan.hearing != null ? addDays(today, plan.hearing) : null;
    c.fine_assessed = true; c.fine_cents = c.fine_cents ?? [25000, 50000, 75000, 10000, 25000, 50000][i]; c.fine_threat = null;
    events.push({ id: sid(T.event, ++nEvent), case_id: c.id, at: nyAt(c.cited_on, 10), by: null, kind: 'change', text: `Cited ${c.cited_on} for the missed due date` });
    if (c.appeal_filed_on) events.push({ id: sid(T.event, ++nEvent), case_id: c.id, at: nyAt(c.appeal_filed_on, 15), by: staff[i % staff.length], kind: 'appeal', text: `Appeal filed ${c.appeal_filed_on}` });
    if (c.appeal_hearing_on) events.push({ id: sid(T.event, ++nEvent), case_id: c.id, at: nyAt(addDays(c.appeal_filed_on, 4), 11), by: staff[i % staff.length], kind: 'appeal', text: `Appeal hearing ${c.appeal_hearing_on}` });
  });
  cases.filter((c) => c.kind === 'city' && c.closed_on && c.cited_on).forEach((c, i) => {
    const result = (['reduced', 'won', 'lost'] as const)[i % 3];
    c.appeal_filed_on = addDays(c.cited_on, 5);
    c.appeal_decided_on = addDays(c.cited_on, 30) < today ? addDays(c.cited_on, 30) : today;
    c.appeal_result = result;
    c.fine_assessed = true; c.fine_cents = c.fine_cents ?? 50000;
    c.appeal_fine_cents = result === 'won' ? null : result === 'reduced' ? Math.round(c.fine_cents / 4) : c.fine_cents;
    events.push({ id: sid(T.event, ++nEvent), case_id: c.id, at: nyAt(c.appeal_decided_on, 14), by: null, kind: 'appeal', text: `Appeal decided: ${result}` });
  });

  // Letters waiting: read and waiting for a person, one the reader could not read, one rental license,
  // and a failed re-inspection on an open Section 8 case, with things the reader was unsure of: on it
  // each open item must be answered and each doubt checked off before it is filed.
  const s8open = cases.find((c) => c.kind === 'section8' && !c.closed_on && c.ref_no
    && items.filter((i) => i.case_id === c.id && i.state === 'open' && !i.paperwork).length >= 2);
  const s8items = s8open ? items.filter((i) => i.case_id === s8open.id && i.state === 'open' && !i.paperwork) : [];
  const failedAgain = s8open ? [{ doc_type: 's8_reinspect_fail', kind: 'section8', category: s8open.category, issuer_name: 'Hartford Housing Authority',
    ref_no: s8open.ref_no, address: s8open.address, unit: s8open.unit_name, tenant_name: s8open.tenant_name, inspector_name: personName(r),
    inspection_date: addDays(today, -3), letter_date: addDays(today, -2), reinspect_on: addDays(today, 26), contract_ends: addDays(today, 40),
    items: [{ description: s8items[0].description, action: s8items[0].action, location: s8items[0].location, responsible: s8items[0].responsible }],
    summary: 'Re-inspection failed: one item still not fixed; payment may stop if not fixed by the next one.',
    unsure: ['The second page is cut off at the bottom, so there may be more items.', 'The inspector’s signature date differs from the letter’s date.'], pages: '1-2' }] : [];
  const waiting = [
    ...failedAgain,
    { doc_type: 'notice_of_violation', kind: 'city', category: 'housing', issuer_name: 'City of Hartford', issuer_department: 'Housing Code Enforcement',
      ref_no: 'HAR-26-7741', address: units[3].street, unit: null, inspector_name: personName(r), letter_date: addDays(today, -4), inspection_date: addDays(today, -6),
      due_from: 'receipt', items: [{ description: 'Smoke detector missing', action: 'Install a working smoke detector', location: 'Bedroom', responsible: 'owner', comply_text: '24 HRS' },
        { description: 'Peeling paint on ceiling', action: 'Scrape and repaint', location: 'Bathroom', responsible: 'owner', comply_text: '30 DAYS' }],
      summary: 'Two housing code items after a complaint inspection.', unsure: ['The unit number is hand-written and hard to read.'], pages: '1-2' },
    { doc_type: 's8_fail', kind: 'section8', category: 'annual', issuer_name: 'Hartford Housing Authority', ref_no: null, address: units[9].street, unit: null,
      tenant_name: personName(r), contact_name: personName(r), inspection_date: addDays(today, -8), letter_date: addDays(today, -5),
      items: [{ description: 'GFCI outlet does not trip', action: 'Replace the GFCI outlet', location: 'Kitchen', responsible: 'owner' },
        { description: 'Tenant-owned refrigerator not working', action: 'Tenant to repair', location: 'Kitchen', responsible: 'tenant' }],
      summary: 'Annual inspection failed with two items; re-inspection in 30 days.', unsure: [], pages: '1' },
    { doc_type: 'rental_license', kind: null, issuer_name: 'City of New Britain', address: units[15].street, items: [], summary: 'Rental license renewal due for the building.', unsure: [], pages: '1' },
  ].map(cleanDocument);
  docs.push({ id: sid(T.doc, ++nDoc), case_id: null, property_id: null, storage_path: null, file_name: 'scan-mail-batch.pdf', mime: 'application/pdf', size_bytes: 3_400_000,
    pages: 4, status: 'read', reading: { documents: waiting }, read_at: nyAt(today, 8, 40), uploaded_by: staff[0], created_at: nyAt(today, 8, 35) });
  docs.push({ id: sid(T.doc, ++nDoc), case_id: null, property_id: null, storage_path: null, file_name: 'phone-photo-letter.jpg', mime: 'image/jpeg', size_bytes: 2_100_000,
    pages: 1, status: 'uploading', read_error: 'The reader found no letter in this file.', uploaded_by: staff[0], created_at: nyAt(today, 9, 5) });

  const out: Record<string, number> = { compliance_vio_issuers: issuers.length };
  out.compliance_vio_cases = await insertAll(db, 'compliance_vio_cases', cases);
  out.compliance_vio_items = await insertAll(db, 'compliance_vio_items', items);
  out.compliance_vio_orders = await insertAll(db, 'compliance_vio_orders', orders);
  out.compliance_vio_docs = await insertAll(db, 'compliance_vio_docs', docs);
  out.compliance_vio_events = await insertAll(db, 'compliance_vio_events', events);
  return out;
}

const before = await remove();
if (removing) report('Removed the violations seed', before);
else report('Seeded Compliance › Violations and Section 8', await seed());
