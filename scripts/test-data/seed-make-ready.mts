/**
 * Seeds the TEST project's make-ready board (Compliance › Make-ready) with invented data at the live
 * board's volume and shape (counted on live Nov 19 2026, counts only):
 *   - 1,062 AppWork board cards (120 vacant, 33 on notice, 600 archived, 309 off the board);
 *   - 3,158 items on them, about 60% done, only 47 scheduled, most on archived cards;
 *   - 136 units being turned: 117 from the operations lead's sheet and 19 from a move-out inspection, 107 with a
 *     card, 22 of those with items; 33 with a crew, 12 leased, 4 with a priority, in every plan status;
 *   - the board's read state (when AppWork was read, its categories and the people tasks go to);
 *   - each card's portal property (the seed's properties, location 900), and for the board's filters five
 *     property groups like live's (four portfolios and a location group, Nov 30 2026), marked by their note;
 *   - about one done item in fifteen finished by a technician: a completed date and no status, as AppWork gives it;
 *   - the weeks planned: about thirty units last week and this week (by the real calendar), most carried on.
 * The five crews already on the test project are used as they are.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-make-ready.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-make-ready.mts --remove
 *
 * Run after seed-compliance.mts: the units that came from a move-out inspection point at its
 * completed inspections. Marker: card ids 97,000,001+, item ids 97,500,001+; units (whose ids the
 * database gives) by their AppWork property, the seed's 95,100–95,199; the read state carries sheet_result.seed = 'make-ready' and is emptied again on --remove.
 */
import { mondayOf } from '@/lib/compliance-make-ready-core';
import { LIVED_IN, PROPERTIES, TECHS, TODAY, addDays, client, insertAll, nyAt, removeWhere, removing, report, rng, unitName } from './_seed-lib.mts';

const db = client();
const r = rng(4242);
const CARD0 = 97_000_000, ITEM0 = 97_500_000;
/** The seed's AppWork properties (seed-insurance.mts gives each property one from 95,100). */
const AW_FROM = 95_100, AW_TO = 95_200;
/** The groups this seed adds carry this note; --remove takes out only these. */
const GROUP_NOTE = 'Test data: make-ready seed';
/** Invented groups in live's shape: portfolios (each a few properties) and one location group. */
const GROUPS: Array<{ name: string; kind: string; every: number; offset: number }> = [
  { name: 'Riverbend Portfolio', kind: 'portfolio', every: 4, offset: 0 }, { name: 'Elm Hill Holdings', kind: 'portfolio', every: 4, offset: 1 },
  { name: 'Northgate Portfolio', kind: 'portfolio', every: 4, offset: 2 }, { name: 'Calloway Square', kind: 'portfolio', every: 4, offset: 3 },
  // A group is a portfolio or a group (2027-01-28-shared-property-structure.sql); 'location' became 'group'.
  { name: 'Central Valley', kind: 'group', every: 2, offset: 0 },
];

const CATEGORIES = [
  { id: 9701, name: 'Paint' }, { id: 9702, name: 'Cleaning' }, { id: 9703, name: 'Flooring' }, { id: 9704, name: 'Appliances' },
  { id: 9705, name: 'Plumbing' }, { id: 9706, name: 'Electrical' }, { id: 9707, name: 'Carpentry' }, { id: 9708, name: 'Locks and keys' },
  { id: 9709, name: 'Pest control' }, { id: 9710, name: 'Final walk' },
];
const ITEM_NAMES: Record<number, string[]> = {
  9701: ['Paint whole unit', 'Touch-up paint, living room and hall', 'Prime and paint the bathroom ceiling (water stain)', 'Paint kitchen cabinets'],
  9702: ['Deep clean', 'Clean the oven and range hood', 'Remove trash and furniture left behind', 'Final clean before the walk-through'],
  9703: ['Replace kitchen floor', 'Shampoo carpet in both bedrooms', 'Refinish hardwood in the living room', 'Replace bathroom vinyl'],
  9704: ['Replace stove burner', 'Fridge not cooling: repair or replace', 'Install new dishwasher', 'Replace range hood filter'],
  9705: ['Fix bathroom faucet drip', 'Snake the kitchen drain', 'Replace toilet wax ring and seat', 'Re-caulk the tub'],
  9706: ['Replace smoke and CO detectors', 'Replace two dead outlets in the bedroom', 'New light fixture in the hall', 'GFCI outlet by the kitchen sink'],
  9707: ['Patch and sand the bedroom walls', 'Rehang closet doors', 'Replace broken window blinds', 'Fix the kitchen cabinet hinge'],
  9708: ['Change the locks', 'Cut three sets of keys', 'Replace the mailbox lock'],
  9709: ['Treat for roaches, follow up in two weeks', 'Seal mouse holes under the sink'],
  9710: ['Final walk with the PM', 'Photos for the listing'],
};
const NOTES = ['Waiting on the new fridge from Home Depot, delivery Thursday.', 'Owner approved the full paint.', 'Keys with the super.',
  'Tenant left a lot of furniture in the basement storage; haul away first.', 'Leasing has someone lined up for the 1st: priority.',
  'Water damage under the kitchen sink; plumber to look before the floor goes in.', 'Hold: waiting on the insurance adjuster for the ceiling.'];

async function remove() {
  const out: Record<string, number> = {};
  // From 95,100 itself: the first seed property's AppWork id (a strict "greater than" left its units behind until Nov 30 2026).
  out.compliance_make_readies = await removeWhere(db, 'compliance_make_readies', (q) => q.gte('aw_property_id', AW_FROM).lt('aw_property_id', AW_TO));
  out.compliance_mr_items = await removeWhere(db, 'compliance_mr_items', (q) => q.gt('item_id', ITEM0).lt('item_id', ITEM0 + 100_000));
  out.compliance_mr_cards = await removeWhere(db, 'compliance_mr_cards', (q) => q.gt('card_id', CARD0).lt('card_id', CARD0 + 100_000));
  // The groups' members go with them (property_group_members), so their ids are found first.
  const { data: gs } = await db.from('property_groups').select('id').eq('note', GROUP_NOTE);
  const gids = (gs ?? []).map((g: any) => g.id);
  if (gids.length) out.property_group_members = await removeWhere(db, 'property_group_members', (q) => q.in('group_id', gids));
  out.property_groups = await removeWhere(db, 'property_groups', (q) => q.eq('note', GROUP_NOTE));
  // The read state goes back to how the test project had it before the seed: never read, nothing known.
  const { data: st } = await db.from('compliance_mr_state').select('sheet_result').eq('id', true).maybeSingle();
  if ((st?.sheet_result as any)?.seed === 'make-ready') {
    const { error } = await db.from('compliance_mr_state').update({ read_at: null, read_ok: null, error: null, cards: null, items: null,
      categories: [], people: [], started_on: null, sheet_imported_at: null, sheet_result: null, checked_at: null }).eq('id', true);
    if (error) throw new Error(error.message);
    out.compliance_mr_state = 1;
  }
  return out;
}

async function seed() {
  const counts: Record<string, number> = {};
  const { data: crews, error: ce } = await db.from('compliance_mr_crews').select('id, name').eq('active', true).order('sort');
  if (ce) throw new Error(ce.message);
  if (!crews?.length) throw new Error('No crews on the test project: the board seed uses the ones there.');
  // Completed move-out inspections from seed-compliance.mts: the 19 units that came from one.
  const { data: insps, error: ie } = await db.from('compliance_inspections').select('inspection_id, property_id, property_name, unit_id, unit_number, completed_at')
    .gt('inspection_id', 96_000_000).lt('inspection_id', 96_500_000).eq('status', 'completed').order('completed_at', { ascending: false }).limit(19);
  if (ie) throw new Error(ie.message);
  if ((insps ?? []).length < 19) throw new Error('Run seed-compliance.mts first: the board needs its completed move-out inspections.');

  // The seed's portal properties, by AppWork property: each card names the one its AppWork property is tied to.
  const { data: props, error: pe } = await db.from('properties').select('id, rm_property_id').eq('rm_location_id', 900);
  if (pe) throw new Error(pe.message);
  const portalOf = new Map<number, string>();
  for (const sp of PROPERTIES) { const hit = (props ?? []).find((x: any) => Number(x.rm_property_id) === sp.rmId); if (hit) portalOf.set(sp.aw, hit.id); }
  if (!portalOf.size) throw new Error('Run seed-insurance.mts first: the cards need the seed’s properties.');

  /* ------------------------------------------------------------------ groups */
  const seeded = PROPERTIES.filter((sp) => portalOf.has(sp.aw));
  for (const g of GROUPS) {
    const { data: row, error } = await db.from('property_groups').insert({ name: g.name, kind: g.kind, note: GROUP_NOTE, active: true }).select('id').single();
    if (error) throw new Error(`property_groups: ${error.message}`);
    const members = seeded.filter((_, k) => k % g.every === g.offset).map((sp) => ({ group_id: row.id, property_id: portalOf.get(sp.aw) }));
    counts.property_groups = (counts.property_groups ?? 0) + 1;
    counts.property_group_members = (counts.property_group_members ?? 0) + await insertAll(db, 'property_group_members', members);
  }

  /* ------------------------------------------------------------------ cards */
  const cards: any[] = [];
  const STATUS: [string, number][] = [['vacant', 120], ['notice', 33], ['archived', 600], ['off', 309]];
  let n = 0;
  for (const [status, howMany] of STATUS) {
    for (let k = 0; k < howMany; k++) {
      const p = r.pick(LIVED_IN);
      const moveOut = status === 'notice' ? addDays(TODAY, r.int(5, 40)) : status === 'vacant' ? addDays(TODAY, -r.int(2, 95)) : addDays(TODAY, -r.int(30, 400));
      n++;
      cards.push({
        card_id: CARD0 + n, aw_property_id: p.aw, property_name: p.name, unit_id: p.aw * 100 + (n % 60), unit_number: unitName(r, n % 60),
        floor_plan: r.pick(['1 BR', '2 BR', '3 BR', 'Studio']), board_status: status, move_out_date: moveOut,
        move_in_date: status === 'archived' && r.chance(0.7) ? addDays(moveOut, r.int(20, 75)) : null,
        completed_on: status === 'archived' ? addDays(moveOut, r.int(10, 60)) : null,
        reno_type: r.chance(0.15) ? r.pick(['Full reno', 'Light turn', 'Kitchen and bath']) : null,
        aw_note: r.chance(0.1) ? r.pick(NOTES) : null, inspection_id: null, inspection_status: null,
        inserted_at: nyAt(moveOut, 9), seen_at: new Date().toISOString(), occupancy: status === 'notice' ? 'occupied' : 'vacant',
        rm_location_id: null, rm_unit_id: null, rm_unit_name: null, rm_unit_type: r.pick(['1BR', '2BR', '3BR', 'STU']), rm_status: null,
      });
    }
  }
  // The units that came from a move-out inspection carry it on their card.
  const working = cards.filter((c) => c.board_status === 'vacant' || c.board_status === 'notice');
  insps!.forEach((i: any, k: number) => Object.assign(working[k], {
    inspection_id: i.inspection_id, inspection_status: 'completed', aw_property_id: i.property_id, property_name: i.property_name,
    unit_id: i.unit_id, unit_number: i.unit_number, board_status: 'vacant', occupancy: 'vacant',
  }));
  // Each card's portal property, as the board's read copies it from Administration › Properties.
  for (const c of cards) c.property_id = portalOf.get(Number(c.aw_property_id)) ?? null;

  /* ------------------------------------------------------------------ units */
  const plans: any[] = [];
  const withCard = working.slice(0, 107);
  const statuses = [...Array(5).fill('done'), ...Array(21).fill('in_process'), 'on_hold', ...Array(109).fill('not_started')];
  for (let k = 0; k < 136; k++) {
    const card = withCard[k] ?? null;
    const fromInsp = k < 19;
    const p = card ? null : r.pick(LIVED_IN);
    const added = card?.move_out_date && card.move_out_date <= TODAY ? card.move_out_date : addDays(TODAY, -r.int(3, 80));
    plans.push({
      card_id: card?.card_id ?? null, aw_property_id: card?.aw_property_id ?? p!.aw,
      unit_label: card ? `${card.property_name} ${card.unit_number}` : `${p!.name} ${unitName(r, k)}`,
      loc: r.pick(['sbm', 'carriage', 'nova']), bedrooms: r.int(0, 3), leased: k % 11 === 3 && k < 136 - 4 ? true : false,
      priority: k >= 30 && k < 34 ? k - 29 : null, plan_status: statuses[(k * 7) % statuses.length],
      crew_id: k % 4 === 0 && k < 132 ? crews[k % crews.length].id : null, note: r.chance(0.25) ? r.pick(NOTES) : null,
      source: fromInsp ? 'inspection' : 'sheet', inspection_done_at: fromInsp ? insps![k].completed_at : null,
      added_at: nyAt(added, 10), set_aside_at: null, set_aside_until: null, set_aside_note: null,
    });
  }
  /* Vacant units still waiting for their move-out inspection (owner, Dec 10 2026: every vacant unit is on
     the board, these marked so). Fixed values, no draws from the stream, so every row above comes out the same. */
  const waiting = working.slice(withCard.length).filter((c) => c.inspection_id == null && c.board_status === 'vacant').slice(0, 6);
  waiting.forEach((card, k) => {
    if (k < 2) card.inspection_status = 'open';
    plans.push({
      card_id: card.card_id, aw_property_id: card.aw_property_id, unit_label: `${card.property_name} ${card.unit_number}`,
      loc: 'nova', bedrooms: 1 + (k % 3), leased: false, priority: null, plan_status: 'not_started', crew_id: null, note: null,
      source: 'inspection', inspection_done_at: null,
      added_at: nyAt(card.move_out_date && card.move_out_date <= TODAY ? card.move_out_date : TODAY, 10), set_aside_at: null, set_aside_until: null, set_aside_note: null,
    });
  });
  // Rent Manager's word on the waiting units (owner, Dec 10 2026: Rent Manager says which units are vacant):
  // the last one AppWork kept vacant is lived in there, so it is off the working list.
  waiting.forEach((card, k) => { card.rm_status = k === waiting.length - 1 ? 'occupied' : 'vacant'; });
  /* Homes Rent Manager has vacant that AppWork's board has no card for: on the board, waiting for their
     inspection, named by their unit in Rent Manager (the seed's made-up location 900). Fixed values. */
  const RM_ONLY: Array<[string, string]> = [['4C', 'vacant'], ['7A', 'vacant'], ['12B', 'reserved'], ['2F', 'vacant']];
  RM_ONLY.forEach(([unit, status], k) => {
    const sp = PROPERTIES[k % PROPERTIES.length];
    plans.push({
      card_id: null, aw_property_id: sp.aw, unit_label: `${sp.name} ${unit}`, loc: null, bedrooms: null, leased: status === 'reserved',
      priority: null, plan_status: 'not_started', crew_id: null, note: null, source: 'rent_manager', inspection_done_at: null,
      added_at: nyAt(addDays(TODAY, -(k + 1)), 7), set_aside_at: null, set_aside_until: null, set_aside_note: null,
      rm_location_id: 900, rm_unit_id: 990_001 + k, property_id: portalOf.get(sp.aw) ?? null, rm_status: status, rm_status_at: nyAt(TODAY, 7),
    });
  });

  /* ------------------------------------------------------------------ items */
  const items: any[] = [];
  let it = 0;
  const monday = (() => { const d = new Date(`${TODAY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
  let scheduledLeft = 47;
  const addItems = (card: any, howMany: number, doneShare: number, schedule: boolean) => {
    for (let k = 0; k < howMany; k++) {
      const cat = r.pick(CATEGORIES);
      const done = r.chance(doneShare);
      const sched = !done && schedule && scheduledLeft > 0 && r.chance(0.5) ? addDays(monday, r.int(-7, 12)) : null;
      if (sched) scheduledLeft--;
      const who = sched || done ? r.pick(TECHS) : null;
      it++;
      items.push({
        item_id: ITEM0 + it, card_id: card.card_id, aw_property_id: card.aw_property_id, category_id: cat.id, name: r.pick(ITEM_NAMES[cat.id]),
        // A technician's finish comes back with its completed date and no status (live, Nov 30 2026).
        status: done ? (r.chance(1 / 15) ? null : 'Admin Completed') : (r.chance(0.03) ? 'N/A' : null), scheduled: sched,
        completed: done ? addDays(card.move_out_date ?? TODAY, r.int(3, 40)) : null,
        created_at_aw: nyAt(card.move_out_date && card.move_out_date <= TODAY ? card.move_out_date : TODAY, 14), created_by: 'Dana Marsh',
        comments: r.chance(0.12) ? [{ at: nyAt(TODAY, 9), by: r.pick(TECHS), text: r.pick(NOTES) }] : [],
        seen_at: new Date().toISOString(), assignee: who, assignee_kind: who ? 'tech' : null, assignee_id: who ? 9_500 + TECHS.indexOf(who) : null,
      });
    }
  };
  // 22 of the units on the board have their items in AppWork (9 to 12 each); the rest have none yet.
  for (const pl of plans.filter((p) => p.card_id).slice(19, 41)) addItems(cards.find((c) => c.card_id === pl.card_id), r.int(9, 12), 0.45, true);
  // The rest of the 3,158 are on archived cards, mostly done.
  const archived = cards.filter((c) => c.board_status === 'archived');
  for (let k = 0; items.length < 3158; k++) addItems(archived[k % archived.length], 1, 0.66, false);

  counts.compliance_mr_cards = await insertAll(db, 'compliance_mr_cards', cards);
  counts.compliance_mr_items = await insertAll(db, 'compliance_mr_items', items);
  counts.compliance_make_readies = await insertAll(db, 'compliance_make_readies', plans);
  const { error: se } = await db.from('compliance_mr_state').update({
    read_at: new Date(Date.now() - 12 * 60_000).toISOString(), read_ok: true, error: null, cards: cards.length, items: items.length,
    categories: CATEGORIES, people: TECHS.map((name, k) => ({ kind: 'tech', id: 9_500 + k, name, role: 'Technician' })),
    started_on: addDays(TODAY, -60), sheet_imported_at: nyAt(addDays(TODAY, -20), 15), sheet_result: { seed: 'make-ready', imported: 117 },
  }).eq('id', true);
  if (se) throw new Error(se.message);
  counts.compliance_mr_state = 1;

  /* The weeks planned (owner, Dec 3 2026): last week's and this week's units, by the real calendar, since
     the board's "this week" is today's. About thirty a week, as many as the crews turn; this week keeps most
     of last week's still open and adds new ones. Removed with the units (on delete cascade). */
  const { data: ours, error: oe } = await db.from('compliance_make_readies').select('id, card_id').gte('aw_property_id', AW_FROM).lt('aw_property_id', AW_TO).order('id');
  if (oe) throw new Error(oe.message);
  const ids = (ours ?? []).filter((u: any) => u.card_id).map((u: any) => Number(u.id));
  // The real week's Monday (not the seed's day: the board's "this week" is today's), named apart from the seed's
  // `monday` above, which made this script fail to load at all (found by CI's local database, Dec 16 2026).
  const thisMonday = mondayOf(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()));
  const last = ids.slice(0, 30), now = [...ids.slice(4, 30), ...ids.slice(30, 36)];
  counts.compliance_mr_week_units = await insertAll(db, 'compliance_mr_week_units', [
    ...last.map((id) => ({ week_of: addDays(thisMonday, -7), make_ready_id: id })), ...now.map((id) => ({ week_of: thisMonday, make_ready_id: id })),
  ]);
  return counts;
}

const before = await remove();
if (removing) report('Removed the make-ready seed', before);
else report('Seeded the make-ready board', await seed());
