/**
 * Inventory test data (docs/inventory-plan.md): twelve weeks of the module at the volume the office
 * expects, ending on the seeds' day (Wednesday Nov 18 2026).
 *
 *  - the units of 30 seed properties (Rent Manager location 900, units 990,001+), as the morning read keeps them;
 *  - location 900 set up for Rent Manager with invented account numbers, confirmed, and the billing location;
 *    three properties billed to their own customer accounts;
 *  - about 40 purchases from three invented vendors (flooring by the case, locks, smoke detectors, appliances),
 *    each with its document, lines, the tax and delivery spread to the penny (lib/inventory-money costDocument),
 *    lots, and appliances with serials and their cost; four documents still to check (one unreadable);
 *  - every weekday's takes from the warehouse into units and common areas, oldest stock first, with the odd
 *    bring-back, voided take and Spanish note; appliances received, installed, one moved after billing;
 *  - a weekly run for each finished week: posted ones with their Rent Manager invoices and bills (older ones
 *    paid), one stopped on a closed period, the last ready to post, a credit and a refund to do by hand;
 *  - October's count closed with its differences, November's open and half counted; open and cleared flags.
 *
 * Marker: uuids of table codes 0x1a00–0x1a0f (`5eed1a0x-…`); units at location 900 numbered 990,001+;
 * documents' sha256 start with `seed`. The 13 catalog items the migration made are used as they are.
 * The settings row's billing location goes back to none on `--remove`.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-inventory.mts [--remove]
 */
import { costDocument, priceOf, cutBills, weekOf, type BillEntry, type Category, type PriceRule } from '@/lib/inventory-money';
import {
  client, removing, sid, bySid, rng, addDays, isWeekday, nyAt, insertAll, removeWhere, removeChangeLog, report, unitName, TODAY, RM_LOCATION,
  RM_LOCATION_NAME,
} from './_seed-lib.mts';

const T = { unit: 0x1a00, doc: 0x1a01, purchase: 0x1a02, line: 0x1a03, lot: 0x1a04, piece: 0x1a05, move: 0x1a06, cost: 0x1a07,
  flag: 0x1a08, count: 0x1a09, countLine: 0x1a0a, run: 0x1a0b, bill: 0x1a0c, runLine: 0x1a0d, posting: 0x1a0e, vendorLine: 0x1a0f, excluded: 0x1a10 } as const;
const TABLES = ['inventory_units', 'inventory_documents', 'inventory_purchases', 'inventory_purchase_lines', 'inventory_lots', 'inventory_pieces',
  'inventory_piece_costs', 'inventory_moves', 'inventory_move_costs', 'inventory_flags', 'inventory_counts', 'inventory_count_lines', 'inventory_runs',
  'inventory_run_bills', 'inventory_run_lines', 'inventory_rm_postings', 'inventory_vendor_lines', 'inventory_rm_map', 'inventory_rm_customers',
  'inventory_settings', 'inventory_excluded', 'inventory_rm_plan'];
const FIRST_DAY = '2026-08-24';            // a Monday, twelve weeks before the seeds' week
const UNIT_BASE = 990_000;
const CUSTOMER = 9001;                     // the location's customer account in the billing location (invented)
const OWN_CUSTOMERS = [9002, 9003, 9004];  // three portfolios inside the location, on their own accounts
const CAP = 500_000;
const LABELS = {
  customer: 'Test Location Properties', vendor: 'Nova Realty Management', bank: 'Operating account',
  'gl:flooring': '5101 · Flooring Expense', 'gl:door_locks': '5102 · Locks and Keys', 'gl:smoke_detectors': '5103 · Smoke Detectors',
  'gl:appliances': '5104 · Appliance Replacement', 'gl:nova_property': 'Nova Office',
  'gl:stock_flooring': '1401 · Flooring Stock', 'gl:stock_door_locks': '1402 · Lock Stock', 'gl:stock_smoke_detectors': '1403 · Detector Stock',
  'gl:stock_appliances': '1404 · Appliance Stock',
  'ct:flooring': 'Flooring', 'ct:door_locks': 'Door Locks', 'ct:smoke_detectors': 'Smoke Detectors', 'ct:appliances': 'Appliances',
};

const db = client();

/** Set once (invented): Nova's vendor by name and each type's expense account by number, as LABELS show them. */
const PLAN = { vendor_name: 'Nova Realty Management', expense: { flooring: '5101', door_locks: '5102', smoke_detectors: '5103', appliances: '5104' } };

async function remove() {
  const out: Record<string, number> = {};
  // Children first; each delete checked.
  out.inventory_rm_postings = await removeWhere(db, 'inventory_rm_postings', bySid(T.posting));
  out.inventory_run_lines = await removeWhere(db, 'inventory_run_lines', bySid(T.runLine));
  out.inventory_run_bills = await removeWhere(db, 'inventory_run_bills', bySid(T.bill));
  out.inventory_count_lines = await removeWhere(db, 'inventory_count_lines', bySid(T.countLine));
  out.inventory_flags = await removeWhere(db, 'inventory_flags', bySid(T.flag));
  out.inventory_move_costs = await removeWhere(db, 'inventory_move_costs', bySid(T.cost));
  out.inventory_moves = await removeWhere(db, 'inventory_moves', bySid(T.move));
  out.inventory_runs = await removeWhere(db, 'inventory_runs', bySid(T.run));
  out.inventory_counts = await removeWhere(db, 'inventory_counts', bySid(T.count));
  out.inventory_piece_costs = await removeWhere(db, 'inventory_piece_costs', bySid(T.piece, 'piece_id'));
  out.inventory_pieces = await removeWhere(db, 'inventory_pieces', bySid(T.piece));
  out.inventory_lots = await removeWhere(db, 'inventory_lots', bySid(T.lot));
  out.inventory_purchase_lines = await removeWhere(db, 'inventory_purchase_lines', bySid(T.line));
  out.inventory_purchases = await removeWhere(db, 'inventory_purchases', bySid(T.purchase));
  out.inventory_documents = await removeWhere(db, 'inventory_documents', bySid(T.doc));
  out.inventory_vendor_lines = await removeWhere(db, 'inventory_vendor_lines', bySid(T.vendorLine));
  out.inventory_excluded = await removeWhere(db, 'inventory_excluded', bySid(T.excluded));
  out.inventory_units = await removeWhere(db, 'inventory_units', bySid(T.unit));
  out.inventory_rm_customers = await removeWhere(db, 'inventory_rm_customers', (q) => q.in('customer_id', OWN_CUSTOMERS));
  out.inventory_rm_map = await removeWhere(db, 'inventory_rm_map', (q) => q.eq('location_id', RM_LOCATION));
  out.inventory_rm_plan = await removeWhere(db, 'inventory_rm_plan', (q) => q.eq('id', 1).eq('vendor_name', PLAN.vendor_name));
  const { error } = await db.from('inventory_settings').update({ billing_location: null }).eq('id', 1).eq('billing_location', RM_LOCATION);
  if (error) throw new Error(`inventory_settings: ${error.message}`);
  out.change_log = await removeChangeLog(db, TABLES);
  return out;
}

const must = async <T,>(p: PromiseLike<{ data: T; error: any }>, what: string): Promise<T> => {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};

async function seed() {
  const r = rng(0x1a);
  const items = await must(db.from('inventory_items').select('id, category, tracked, name, price_rule, price_bp, price_cents').order('sort'), 'items') as any[];
  const people = await must(db.from('profiles').select('id, email').in('email',
    ['tech@test.novaportal.invalid', 'editor@test.novaportal.invalid', 'admin@test.novaportal.invalid']), 'people') as any[];
  const props = await must(db.from('properties').select('id, name, rm_property_id').eq('rm_location_id', RM_LOCATION).eq('active', true)
    .gte('rm_property_id', 101).lte('rm_property_id', 144).order('rm_property_id'), 'properties') as any[];
  if (items.length < 4 || !people.length || props.length < 30) throw new Error('Run seed-insurance first (it adds the properties), and keep the migration’s catalog.');
  const tech = people.find((p) => p.email.startsWith('tech'))?.id ?? people[0].id;
  const office = people.find((p) => p.email.startsWith('editor'))?.id ?? people[0].id;
  const lead = people.find((p) => p.email.startsWith('admin'))?.id ?? office;
  const fieldPeople = [tech, tech, tech, office];
  const counted = items.filter((i) => !i.tracked);
  const byCat = (c: string) => counted.find((i) => i.category === c)!;
  const appliances = items.filter((i) => i.tracked);
  const ruleOf = (i: any): PriceRule => i.price_rule === 'percent' ? { rule: 'percent', basisPoints: i.price_bp } : i.price_rule === 'add' ? { rule: 'add', cents: i.price_cents }
    : i.price_rule === 'flat' ? { rule: 'flat', cents: i.price_cents } : { rule: 'none' };

  /* ----------------------------------------------------------- Rent Manager setup and units */
  await must(db.from('inventory_rm_map').insert({ location_id: RM_LOCATION, location_name: RM_LOCATION_NAME, customer_id: CUSTOMER, vendor_id: 9101, bank_id: 9201,
    gl: { flooring: 5101, door_locks: 5102, smoke_detectors: 5103, appliances: 5104, nova_property: 9300,
      stock_flooring: 1401, stock_door_locks: 1402, stock_smoke_detectors: 1403, stock_appliances: 1404 },
    charge_types: { flooring: 7101, door_locks: 7102, smoke_detectors: 7103, appliances: 7104 },
    pay_banks: [{ id: 9201, name: 'Operating account' }, { id: 9202, name: 'Company card' }],
    // The names Setup shows next to the numbers, as if picked from the location's own lists (invented).
    labels: LABELS,
    confirmed_at: nyAt(FIRST_DAY, 9), confirmed_by: lead }), 'rm map');
  await must(db.from('inventory_settings').update({ billing_location: RM_LOCATION }).eq('id', 1), 'settings');
  // The accounts set once for every location: the vendor's name and the account numbers behind the map above.
  await must(db.from('inventory_rm_plan').upsert({ id: 1, ...PLAN, updated_by: lead }), 'rm plan');
  const homes = props.slice(0, 30);
  const own = new Map(homes.slice(0, 3).map((p, i) => [p.id, OWN_CUSTOMERS[i]]));
  await insertAll(db, 'inventory_rm_customers', [...own].map(([property_id, customer_id]) => ({ property_id, customer_id, customer_name: `Portfolio ${customer_id - 9001}`, set_by: lead })));
  const customerOf = (propertyId: string) => own.get(propertyId) ?? CUSTOMER;

  const units: any[] = [];
  homes.forEach((p) => {
    const n = r.int(3, 8);
    for (let i = 0; i < n; i++) {
      const k = units.length + 1;
      units.push({ id: sid(T.unit, k), rm_location_id: RM_LOCATION, rm_unit_id: UNIT_BASE + k, rm_property_id: p.rm_property_id, property_id: p.id,
        name: unitName(r, i), address: null, seen_at: nyAt(TODAY, 6), gone_at: k % 61 === 0 ? nyAt(addDays(TODAY, -9), 6) : null });
    }
  });
  await insertAll(db, 'inventory_units', units);
  const liveUnits = units.filter((u) => !u.gone_at);
  // Setup › Places: a property Inventory doesn't serve, and one unit of a served property (its past takes stay).
  const excluded = [
    { id: sid(T.excluded, 1), location_id: null, property_id: props[30].id, unit_id: null, by: lead },
    { id: sid(T.excluded, 2), location_id: null, property_id: liveUnits[liveUnits.length - 1].property_id, unit_id: liveUnits[liveUnits.length - 1].id, by: lead },
  ];
  await insertAll(db, 'inventory_excluded', excluded);
  const label = (u: any) => `${homes.find((p) => p.id === u.property_id)!.name} · ${u.name}`;

  /* ----------------------------------------------------------- purchases */
  const days: string[] = [];
  for (let d = FIRST_DAY; d <= TODAY; d = addDays(d, 1)) days.push(d);
  const weekdays = days.filter(isWeekday);
  const VENDORS = {
    floor: { name: 'Larkfield Floor Supply', tax: 635 },
    hardware: { name: 'Quarry Lane Hardware', tax: 635 },
    appliance: { name: 'Bramblewood Appliance Co.', tax: 0 },
  };
  type PLine = { description: string; item: any; qty: number; cents: number; stock: boolean; brand?: string; model?: string };
  const docs: any[] = []; const purchases: any[] = []; const lines: any[] = []; const lots: any[] = []; const pieces: any[] = []; const pieceCosts: any[] = [];
  const moves: any[] = []; const moveCosts: any[] = [];
  const lotState = new Map<string, { id: string; item: string; day: string; seq: number; onHand: number; cents: number }[]>();
  let n = { doc: 0, purchase: 0, line: 0, lot: 0, piece: 0, move: 0, cost: 0 };
  const move = (m: any) => { const id = sid(T.move, ++n.move); moves.push({ client_id: id, photos: [], ...m, id }); return id; };

  function buy(day: string, vendor: { name: string; tax: number }, pl: PLine[], extra: { kind: string; cents: number }[], number: string, delivered = true) {
    const subtotal = pl.reduce((s, l) => s + l.cents, 0);
    const tax = vendor.tax ? Math.round(pl.filter((l) => l.stock).reduce((s, l) => s + l.cents, 0) * vendor.tax / 10000) : 0;
    const extras = [...(tax ? [{ kind: 'tax', cents: tax }] : []), ...extra];
    const total = subtotal + extras.reduce((s, e) => s + e.cents, 0);
    const keyed = pl.map((l, i) => ({ key: String(i), qty: l.qty, cents: l.cents, stock: l.stock }));
    const costed = costDocument({ lines: keyed, extras: extras as any, totalCents: total });
    if (!costed.ok) throw new Error(`purchase ${number}: ${costed.problem}`);
    const docId = sid(T.doc, ++n.doc);
    const pid = sid(T.purchase, ++n.purchase);
    docs.push({ id: docId, file_path: `documents/${day.slice(0, 7)}/${docId}.pdf`, file_name: `${vendor.name.split(' ')[0]} ${number}.pdf`, mime: 'application/pdf',
      sha256: `seed${docId}`, status: 'saved', reading: null, problem: null, uploaded_by: office, uploaded_at: nyAt(day, 10, r.int(0, 59)) });
    purchases.push({ id: pid, document_id: docId, vendor_name: vendor.name, rm_vendor_id: null, doc_kind: r.pick(['sales_order', 'bill', 'invoice'] as const),
      doc_number: number, doc_date: day, total_cents: total, extras, pay_bank_id: r.chance(0.8) ? 9201 : 9202, status: 'saved', created_by: office,
      created_at: nyAt(day, 10, 30) });
    pl.forEach((l, i) => {
      const c = costed.lines.find((x) => x.key === String(i));
      const lid = sid(T.line, ++n.line);
      const hi = c?.pieces[0]; const lo = c?.pieces[1];
      lines.push({ id: lid, purchase_id: pid, sort: i + 1, description: l.description, model: l.model ?? null, sku: null, item_id: l.stock ? l.item.id : null,
        stock: l.stock, qty: l.qty, cents: l.cents, share_cents: c?.shareCents ?? 0, total_cents: c?.totalCents ?? l.cents,
        hi_qty: hi?.qty ?? 0, hi_cents: hi?.cents ?? null, lo_qty: lo?.qty ?? 0, lo_cents: lo?.cents ?? null });
      if (!l.stock || !c) return;
      if (!l.item.tracked) {
        for (const pc of c.pieces) {
          const id = sid(T.lot, ++n.lot);
          lots.push({ id, item_id: l.item.id, purchase_line_id: lid, source: 'purchase', received_on: day, qty: pc.qty, on_hand: pc.qty, cents: pc.cents });
          const list = lotState.get(l.item.id) ?? [];
          list.push({ id, item: l.item.id, day, seq: n.lot, onHand: pc.qty, cents: pc.cents });
          lotState.set(l.item.id, list);
        }
        move({ kind: 'receive', item_id: l.item.id, qty: l.qty, note: `From ${vendor.name} ${number}`, by: office, at: nyAt(day, 11), day });
      } else {
        let k = 0;
        for (const pc of c.pieces) for (let j = 0; j < pc.qty; j++, k++) {
          const id = sid(T.piece, ++n.piece);
          const serial = r.chance(0.85) ? `${l.brand!.slice(0, 2).toUpperCase()}${r.int(10, 99)}${String.fromCharCode(65 + r.int(0, 25))}${r.int(100000, 999999)}` : null;
          pieces.push({ id, item_id: l.item.id, purchase_line_id: lid, serial, brand: l.brand, model: l.model, color: r.pick(['white', 'white', 'black', 'stainless']),
            status: 'ordered', intended_unit_id: null, current_unit_id: null, received_at: null, installed_at: null, created_at: nyAt(day, 10, 30), day, delivered });
          pieceCosts.push({ piece_id: id, cents: pc.cents });
        }
      }
    });
    return pid;
  }

  // The rhythm: flooring every Monday, hardware every other Wednesday, appliances most Tuesdays.
  let num = 41_800;
  const BRANDS = [['Northfield', 'NF'], ['Calder', 'CR'], ['Avonmore', 'AV']] as const;
  for (const d of weekdays) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    const week = Math.floor((Date.parse(d) - Date.parse(FIRST_DAY)) / (7 * 86_400_000));
    if (dow === 1) {
      const cases = r.int(70, 110);
      buy(d, VENDORS.floor, [
        { description: 'LVP plank, Driftwood Oak 7x48, 23.6 sq ft/case', item: byCat('flooring'), qty: cases, cents: cases * r.pick([3195, 3249, 3399]), stock: true },
        ...(r.chance(0.5) ? [{ description: 'Transition strips', item: null, qty: 6, cents: 6 * 1299, stock: false }] : []),
      ], r.chance(0.4) ? [{ kind: 'delivery', cents: 7500 }] : [], `SO-${++num}`);
    }
    if (dow === 3 && week % 2 === 0) {
      const locks = r.int(24, 36); const smoke = r.int(36, 60);
      buy(d, VENDORS.hardware, [
        { description: 'Entry knob, keyed alike, satin nickel', item: byCat('door_locks'), qty: locks, cents: locks * 2289, stock: true },
        { description: '10-year sealed smoke alarm', item: byCat('smoke_detectors'), qty: smoke, cents: smoke * 1449, stock: true },
      ], [], `INV-${++num}`);
    }
    if (dow === 2 && r.chance(0.8)) {
      const picks = Array.from({ length: r.int(1, 3) }, () => r.pick(appliances));
      const recent = d >= addDays(TODAY, -9);
      buy(d, VENDORS.appliance, [...new Set(picks)].map((it) => {
        const [brand, code] = r.pick(BRANDS);
        const qty = r.int(1, 3);
        return { description: `${it.name}, ${brand}`, item: it, qty, cents: qty * r.int(38_000, 74_000), stock: true, brand, model: `${code}${r.int(1000, 9999)}W` };
      }), [{ kind: 'delivery', cents: 4900 * r.int(1, 2) }], `BW-${++num}`, !recent || r.chance(0.3));
    }
  }

  // Ordered on Monday and not here yet: the appliances page shows them on order, one already planned for a unit.
  const [brand, code] = BRANDS[1];
  buy(addDays(TODAY, -2), VENDORS.appliance, [{ description: `${appliances[8].name}, ${brand}`, item: appliances[8], qty: 3, cents: 3 * 61_900, stock: true, brand,
    model: `${code}2261W` }], [{ kind: 'delivery', cents: 4900 }], `BW-${++num}`, false);

  /* ----------------------------------------------------------- the field: takes, bring-backs, appliances */
  const REASONS = ['make_ready', 'make_ready', 'make_ready', 'repair', 'tenant_request', 'emergency'];
  const NOTES_EN = ['Kitchen and hall', 'Bedroom 2 only', 'Water damage under the sink', 'Tenant locked out, lock changed', 'Chirping in hallway', 'Living room and closet'];
  const NOTES_ES = ['Cocina y pasillo', 'Solo el cuarto 2', 'Daño de agua debajo del fregadero', 'Cambio de cerradura', 'Sala y closet'];
  const held = new Map<string, { lot: string; qty: number; cents: number }[]>(); // what a unit holds of a lot, for bring-backs

  function take(day: string, item: any, qty: number, where: { unit?: any; property?: string }) {
    const list = (lotState.get(item.id) ?? []).filter((l) => l.day <= day && l.onHand > 0).sort((a, b) => a.day.localeCompare(b.day) || a.seq - b.seq);
    if (list.reduce((s, l) => s + l.onHand, 0) < qty) return null;
    const es = r.chance(0.25);
    const id = move({ kind: 'take', item_id: item.id, qty: -qty, unit_id: where.unit?.id ?? null, property_id: where.unit?.property_id ?? where.property,
      reason: r.pick(REASONS), note: r.chance(0.5) ? (es ? r.pick(NOTES_ES) : r.pick(NOTES_EN)) : null, note_lang: es ? 'es' : 'en',
      photos: [`photos/${day.slice(0, 7)}/seed-${n.move + 1}.jpg`], by: r.pick(fieldPeople), at: nyAt(day, r.int(7, 16), r.int(0, 59)), day });
    let left = qty;
    const key = `${item.id}|${where.unit?.id ?? where.property}`;
    for (const l of list) {
      if (!left) break;
      const k = Math.min(left, l.onHand);
      l.onHand -= k; left -= k;
      moveCosts.push({ id: sid(T.cost, ++n.cost), move_id: id, lot_id: l.id, qty: k, cents: l.cents });
      held.set(key, [...(held.get(key) ?? []), { lot: l.id, qty: k, cents: l.cents }]);
    }
    return id;
  }
  function bringBack(day: string, item: any, qty: number, unit: any) {
    const key = `${item.id}|${unit.id}`;
    const h = held.get(key) ?? [];
    if (h.reduce((s, x) => s + x.qty, 0) < qty) return null;
    const id = move({ kind: 'return', item_id: item.id, qty, unit_id: unit.id, property_id: unit.property_id, reason: 'not_used', note: 'Left over',
      note_lang: 'en', by: tech, at: nyAt(day, 15, r.int(0, 59)), day });
    let left = qty;
    for (const x of [...h].reverse()) {
      if (!left) break;
      const k = Math.min(left, x.qty);
      x.qty -= k; left -= k;
      lotState.get(item.id)!.find((l) => l.id === x.lot)!.onHand += k;
      moveCosts.push({ id: sid(T.cost, ++n.cost), move_id: id, lot_id: x.lot, qty: -k, cents: x.cents });
    }
    held.set(key, h.filter((x) => x.qty > 0));
    return id;
  }

  // One week with only a bring-back for a unit: the run lists it as a credit (taken here, in date order, so the stock is there).
  const creditUnit = liveUnits.find((u) => u.property_id === homes[0].id)!;
  for (const d of weekdays) {
    if (d === '2026-09-29') take(d, byCat('flooring'), 4, { unit: creditUnit });
    if (d === '2026-10-07') bringBack(d, byCat('flooring'), 3, creditUnit);
    for (let k = r.int(2, 6); k > 0; k--) {
      const cat = r.weighted([['flooring', 5], ['door_locks', 3], ['smoke_detectors', 3]] as const);
      const item = byCat(cat);
      const qty = cat === 'flooring' ? r.int(2, 9) : cat === 'door_locks' ? 1 : r.int(1, 3);
      const common = cat !== 'flooring' && r.chance(0.12);
      // The first portfolio on its own account only brings back in the credit's week, so that week nets to a credit.
      const unit = r.pick(liveUnits.filter((u) => u.property_id !== homes[0].id || d < '2026-10-05' || d > '2026-10-11'));
      take(d, item, qty, common ? { property: unit.property_id } : { unit });
      if (cat === 'flooring' && r.chance(0.08)) bringBack(d, item, r.int(1, Math.min(2, qty)), unit);
    }
  }

  // Appliances: delivered a few days after ordering, most installed within two weeks, a few still waiting.
  for (const pc of pieces) {
    if (!pc.delivered) { if (r.chance(0.6)) pc.intended_unit_id = r.pick(liveUnits).id; continue; }
    const arrive = addDays(pc.day, r.int(2, 5));
    if (arrive > TODAY) continue;
    pc.status = 'in_stock'; pc.received_at = nyAt(arrive, 9, r.int(0, 59));
    const install = addDays(arrive, r.int(1, 18));
    if (install > TODAY || r.chance(0.12)) { if (r.chance(0.5)) pc.intended_unit_id = r.pick(liveUnits).id; continue; }
    const unit = r.pick(liveUnits);
    pc.status = 'installed'; pc.installed_at = nyAt(install, r.int(9, 15)); pc.current_unit_id = unit.id; pc.intended_unit_id = unit.id;
    move({ kind: 'install', item_id: pc.item_id, piece_id: pc.id, qty: -1, unit_id: unit.id, property_id: unit.property_id,
      reason: r.pick(['make_ready', 'replacement', 'replacement']), photos: [`photos/${install.slice(0, 7)}/seed-i${pc.id.slice(-4)}.jpg`],
      by: tech, at: pc.installed_at, day: install });
  }
  const installed = pieces.filter((p) => p.status === 'installed' && p.installed_at < nyAt('2026-10-20', 0));
  // One moved after it was billed: the first owner is refunded in the run of the move's week.
  const moved = installed[2];
  const to = liveUnits.find((u) => u.id !== moved.current_unit_id && u.property_id !== units.find((x) => x.id === moved.current_unit_id).property_id)!;
  const movedFrom = moved.current_unit_id;
  move({ kind: 'move', item_id: moved.item_id, piece_id: moved.id, qty: 0, unit_id: to.id, from_unit_id: movedFrom, property_id: to.property_id,
    reason: 'moved', note: 'Tenant in the first unit kept the old fridge', note_lang: 'en', by: tech, at: nyAt('2026-11-04', 13), day: '2026-11-04' });
  moved.current_unit_id = to.id;
  // One damaged on delivery.
  const broken = pieces.find((p) => p.status === 'in_stock');
  if (broken) { broken.status = 'damaged'; move({ kind: 'damage', item_id: broken.item_id, piece_id: broken.id, qty: -1, reason: 'Dented door on delivery',
    by: office, at: nyAt(addDays(broken.received_at.slice(0, 10), 1), 10), day: addDays(broken.received_at.slice(0, 10), 1) }); }

  // Three takes voided before billing (wrong unit, entered twice).
  const voidable = moves.filter((m) => m.kind === 'take' && m.day >= '2026-11-16');
  for (const m of voidable.slice(0, 2)) {
    m.voided_at = nyAt(m.day, 17); m.voided_by = office; m.void_reason = r.pick(['Entered twice', 'Wrong unit; entered again']);
    for (const c of moveCosts.filter((c) => c.move_id === m.id)) lotState.get(m.item_id)!.find((l) => l.id === c.lot_id)!.onHand += c.qty;
  }

  /* ----------------------------------------------------------- weekly runs */
  const unitById = new Map(units.map((u) => [u.id, u]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const costOf = new Map(pieceCosts.map((c) => [c.piece_id, c.cents]));
  const runs: any[] = []; const bills: any[] = []; const runLines: any[] = []; const postings: any[] = [];
  let nb = 0, nl = 0, np = 0, rmRef = 30_000;
  const billedAt = new Map<string, { unitCents: number; markupCents: number; unitId: string }>();
  const lastWeek = weekOf(addDays(weekOf(TODAY).start, -1));
  for (let w = FIRST_DAY; w <= lastWeek.start; w = addDays(w, 7)) {
    const end = addDays(w, 6);
    const runId = sid(T.run, runs.length + 1);
    const mine = moves.filter((m) => m.day >= w && m.day <= end && !m.voided_at && ['take', 'return', 'install', 'move'].includes(m.kind));
    const entries: BillEntry[] = [];
    const refunds: any[] = [];
    for (const m of mine) {
      const it = itemById.get(m.item_id)!;
      const unit = m.unit_id ? unitById.get(m.unit_id) : null;
      const propertyId = unit?.property_id ?? m.property_id;
      const base = { locationId: RM_LOCATION, customerId: customerOf(propertyId), category: it.category as Category, propertyKey: propertyId,
        unitKey: unit?.id ?? `common:${propertyId}`, unitLabel: unit ? label(unit) : `${homes.find((p) => p.id === propertyId)!.name} · common area`, rmItemId: 0 };
      if (it.tracked) {
        const price = priceOf(ruleOf(it), costOf.get(m.piece_id)!);
        if (m.kind === 'move') {
          const was = billedAt.get(m.piece_id);
          if (was) refunds.push({ ...base, unit: unitById.get(was.unitId), price: was });
        }
        entries.push({ ...base, qty: 1, ...price, moveIds: [m.id] });
        billedAt.set(m.piece_id, { ...price, unitId: m.unit_id });
      } else {
        for (const c of moveCosts.filter((c) => c.move_id === m.id)) entries.push({ ...base, qty: c.qty, ...priceOf(ruleOf(it), c.cents), moveIds: [m.id] });
      }
    }
    const cut = cutBills(entries, CAP);
    const isLast = w === lastWeek.start;
    const stopped = w === addDays(lastWeek.start, -7);
    const status = isLast ? 'prepared' : stopped ? 'stopped' : 'posted';
    const total = cut.bills.reduce((s, b) => s + b.totalCents, 0);
    runs.push({ id: runId, week_start: w, week_end: end, status, prepared_at: nyAt(addDays(end, 1), 7), posted_at: status === 'posted' ? nyAt(addDays(end, 1), 9, 40) : null,
      posted_by: status === 'posted' ? lead : null, summary: { bills: cut.bills.length, total_cents: total, credits: cut.credits.length, refunds: refunds.length,
        over_cap: cut.overCap.length, blocked: [] } });
    for (const m of mine) m.run_id = runId;
    const addBill = (kind: string, b: any, ls: any[], done: boolean) => {
      const id = sid(T.bill, ++nb);
      bills.push({ id, run_id: runId, kind, location_id: RM_LOCATION, customer_id: b.customerId, category: b.category, part: b.part ?? 1, parts: b.parts ?? 1,
        total_cents: b.totalCents, done_ref: done ? `CR-${++rmRef}` : null, done_by: done ? lead : null, done_at: done ? nyAt(addDays(end, 3), 11) : null });
      ls.forEach((l, i) => runLines.push({ id: sid(T.runLine, ++nl), run_id: runId, bill_id: id, location_id: RM_LOCATION, property_id: l.propertyKey,
        unit_id: l.unitKey.startsWith('common:') ? null : l.unitKey, unit_label: l.unitLabel, item_id: itemOfMove(l.moveIds[0]), rm_item_id: null, qty: l.qty, unit_cents: l.unitCents, markup_cents: l.markupCents,
        move_ids: l.moveIds, sort: i + 1 }));
      return id;
    };
    const itemOfMove = (id: string) => moves.find((m) => m.id === id)!.item_id;
    cut.bills.forEach((b, i) => {
      const id = addBill('bill', b, b.lines, false);
      if (isLast) return;
      const first = runs.length === 1 && i === 0;
      for (const kind of ['invoice', 'location_bill'] as const) {
        const fail = stopped && kind === 'location_bill' && i === cut.bills.length - 1;
        postings.push({ id: sid(T.posting, ++np), doc_key: `run:${runId}:${kind === 'invoice' ? 'invoice' : 'bill'}:${id}`, kind, run_id: runId, bill_id: id, location_id: RM_LOCATION,
          state: fail ? 'closed_period' : 'posted', rm_id: fail ? null : ++rmRef, rm_ref: fail ? null : `${kind === 'invoice' ? 'INV' : 'BL'}-${rmRef}`,
          amount_cents: b.totalCents, error: fail ? 'October 2026 is closed in Rent Manager for this location.' : null, tries: 1,
          claimed_at: nyAt(addDays(end, 1), 9, 40), posted_at: fail ? null : nyAt(addDays(end, 1), 9, 41),
          checked_by: first ? lead : null, checked_at: first ? nyAt(addDays(end, 1), 14) : null,
          paid_at: !fail && kind === 'location_bill' && end < addDays(TODAY, -21) ? nyAt(addDays(end, 10), 12) : null });
        // The week's statement on each location bill that went in.
        if (kind === 'location_bill' && !fail) postings.push({ id: sid(T.posting, ++np), doc_key: `run:${runId}:statement:${id}`, kind: 'attachment', run_id: runId,
          bill_id: id, location_id: RM_LOCATION, state: 'posted', rm_id: rmRef, rm_ref: `Inventory statement ${w}.pdf`, amount_cents: 0, tries: 1,
          claimed_at: nyAt(addDays(end, 1), 9, 41), posted_at: nyAt(addDays(end, 1), 9, 41), checked_by: first ? lead : null, checked_at: first ? nyAt(addDays(end, 1), 14) : null });
      }
    });
    cut.credits.forEach((c) => addBill('credit', c, c.lines, !isLast && !stopped));
    for (const f of refunds) {
      const line = { propertyKey: f.unit.property_id, unitKey: f.unit.id, unitLabel: label(f.unit), qty: -1, unitCents: f.price.unitCents, markupCents: f.price.markupCents,
        moveIds: mine.filter((m) => m.kind === 'move').map((m) => m.id) };
      addBill('refund', { customerId: customerOf(f.unit.property_id), category: 'appliances', totalCents: -(f.price.unitCents + f.price.markupCents) }, [line], false);
    }
  }

  // Purchases older than two weeks went to Rent Manager as a purchase order and its vendor bill.
  for (const p of purchases.filter((x) => x.doc_date < addDays(TODAY, -14))) {
    for (const kind of ['purchase_order', 'vendor_bill'] as const) postings.push({ id: sid(T.posting, ++np), doc_key: `purchase:${p.id}:${kind === 'purchase_order' ? 'po' : 'bill'}`,
      kind, purchase_id: p.id, location_id: RM_LOCATION, state: 'posted', rm_id: ++rmRef, rm_ref: `${kind === 'purchase_order' ? 'PO #NS' : 'BL-'}${rmRef}`,
      amount_cents: p.total_cents, tries: 1, claimed_at: nyAt(addDays(p.doc_date, 1), 9), posted_at: nyAt(addDays(p.doc_date, 1), 9, 1) });
    postings.push({ id: sid(T.posting, ++np), doc_key: `purchase:${p.id}:document`, kind: 'attachment', purchase_id: p.id, location_id: RM_LOCATION, state: 'posted',
      rm_id: rmRef, rm_ref: docs.find((d) => d.id === p.document_id)?.file_name ?? null, amount_cents: 0, tries: 1,
      claimed_at: nyAt(addDays(p.doc_date, 1), 9, 1), posted_at: nyAt(addDays(p.doc_date, 1), 9, 2) });
  }
  // One whose answer was lost: someone looks for it in Rent Manager.
  const lost = purchases.filter((x) => x.doc_date >= addDays(TODAY, -14))[0];
  if (lost) postings.push({ id: sid(T.posting, ++np), doc_key: `purchase:${lost.id}:po`, kind: 'purchase_order', purchase_id: lost.id,
    location_id: RM_LOCATION, state: 'unknown', amount_cents: lost.total_cents, error: 'Rent Manager didn’t answer in time.', tries: 1, claimed_at: nyAt(addDays(lost.doc_date, 1), 9) });

  /* ----------------------------------------------------------- documents still to check */
  const waiting = [
    { vendor: VENDORS.floor.name, number: `SO-${++num}`, lines: [{ description: 'LVP plank, Driftwood Oak 7x48', qty: '48', amount: '1533.60' }], total: '1631.00' },
    { vendor: VENDORS.appliance.name, number: `BW-${++num}`, lines: [{ description: 'Fridge 18 CF, Calder, white', qty: '2', amount: '1298.00' },
      { description: 'Range 30" gas, Northfield', qty: '1', amount: '559.00' }], total: '1906.00' },
    { vendor: VENDORS.hardware.name, number: `INV-${++num}`, lines: [{ description: 'Entry knob, keyed alike', qty: '24', amount: '549.36' }], total: '584.24' },
  ];
  waiting.forEach((w, i) => {
    const id = sid(T.doc, ++n.doc);
    docs.push({ id, file_path: `documents/2026-11/${id}.pdf`, file_name: `${w.vendor.split(' ')[0]} ${w.number}.pdf`, mime: 'application/pdf', sha256: `seed${id}`,
      status: 'read', problem: null, uploaded_by: office, uploaded_at: nyAt(addDays(TODAY, -i), 9, 15),
      reading: { vendor: w.vendor, doc_kind: 'sales_order', doc_number: w.number, doc_date: addDays(TODAY, -i - 1), total: w.total, paid_with: null, deliver_to: null,
        lines: w.lines.map((l) => ({ ...l, model: null, sku: null, serials: [] })), extras: [{ kind: 'tax', amount: (Number(w.total) - w.lines.reduce((s, l) => s + Number(l.amount), 0)).toFixed(2) }],
        doubts: i === 1 ? ['The delivery charge may be on a separate page.'] : [] } });
  });
  const bad = sid(T.doc, ++n.doc);
  docs.push({ id: bad, file_path: `documents/2026-11/${bad}.jpg`, file_name: 'IMG_4471.jpg', mime: 'image/jpeg', sha256: `seed${bad}`, status: 'failed', reading: null,
    problem: 'The photo is too blurry to read. Take it again in good light, or enter it by hand.', uploaded_by: tech, uploaded_at: nyAt(TODAY, 8, 2) });

  /* ----------------------------------------------------------- counts and flags */
  const oct = sid(T.count, 1), nov = sid(T.count, 2);
  const counts = [
    { id: oct, month: '2026-10-01', status: 'closed', opened_by: office, opened_at: nyAt('2026-10-01', 8), closed_by: office, closed_at: nyAt('2026-10-02', 16) },
    { id: nov, month: '2026-11-01', status: 'open', opened_by: office, opened_at: nyAt('2026-11-02', 8), closed_by: null, closed_at: null },
  ];
  const onHandAt = (item: string) => (lotState.get(item) ?? []).reduce((s, l) => s + l.onHand, 0);
  let ncl = 0;
  const countLines = [
    ...counted.map((i, k) => ({ id: sid(T.countLine, ++ncl), count_id: oct, item_id: i.id, counted: Math.max(0, onHandAt(i.id) + (k === 0 ? -2 : 0)),
      expected: onHandAt(i.id), reason: k === 0 ? 'Two cases opened for a repair and not entered' : null, by: tech, at: nyAt('2026-10-01', 10 + k) })),
    ...counted.slice(1).map((i, k) => ({ id: sid(T.countLine, ++ncl), count_id: nov, item_id: i.id, counted: onHandAt(i.id) - (k === 1 ? 1 : 0),
      expected: null, reason: null, by: tech, at: nyAt('2026-11-02', 10 + k) })),
    ...pieces.filter((p) => p.status === 'in_stock').slice(0, 4).map((p, k) => ({ id: sid(T.countLine, ++ncl), count_id: nov, item_id: p.item_id, piece_id: p.id,
      counted: 1, expected: null, by: tech, at: nyAt('2026-11-02', 14, k) })),
  ];
  const inStock = pieces.filter((p) => p.status === 'in_stock');
  const flags = [
    { kind: 'unknown_appliance', unit_id: liveUnits[3].id, serial: 'AV51K204417', brand: 'Avonmore', model: 'AV2210W', reason: 'Old fridge in the unit, not in the portal',
      by: tech, at: nyAt(addDays(TODAY, -2), 11) },
    { kind: 'unexpected_box', serial: 'NF77Q118902', brand: 'Northfield', model: 'NF4412W', reason: 'Delivered with the last order; not on the bill', by: tech, at: nyAt(addDays(TODAY, -1), 9) },
    { kind: 'other_unit', piece_id: moved.id, unit_id: to.id, reason: 'Moved: tenant in the first unit kept the old fridge', by: tech, at: nyAt('2026-11-04', 13) },
    { kind: 'unexpected_box', serial: 'CR31B550210', brand: 'Calder', model: 'CR1180W', reason: 'Second box of the same range', by: tech, at: nyAt('2026-10-14', 10),
      resolved_at: nyAt('2026-10-15', 12), resolved_by: office, resolution: 'Vendor shipped it twice; returned for credit.' },
    ...(inStock[0] ? [{ kind: 'other_unit', piece_id: inStock[0].id, unit_id: liveUnits[11].id, reason: 'Planned for another unit', by: tech, at: nyAt('2026-09-22', 15),
      resolved_at: nyAt('2026-09-23', 9), resolved_by: office, resolution: 'The plan changed; fine.' }] : []),
  ].map((f, i) => ({ id: sid(T.flag, i + 1), ...f }));

  /* ----------------------------------------------------------- what the vendors' lines taught the reader */
  const vendorLines = [
    { vendor_key: 'larkfield floor supply', line_key: 'lvp plank driftwood oak 7x48', item_id: byCat('flooring').id },
    { vendor_key: 'larkfield floor supply', line_key: 'transition strips', item_id: null, not_stock: true },
    { vendor_key: 'quarry lane hardware', line_key: 'entry knob keyed alike satin nickel', item_id: byCat('door_locks').id },
    { vendor_key: 'quarry lane hardware', line_key: '10 year sealed smoke alarm', item_id: byCat('smoke_detectors').id },
  ].map((v, i) => ({ id: sid(T.vendorLine, i + 1), not_stock: false, ...v }));

  /* ----------------------------------------------------------- write */
  for (const l of lots) l.on_hand = lotState.get(l.item_id)!.find((x) => x.id === l.id)!.onHand;
  await insertAll(db, 'inventory_documents', docs);
  await insertAll(db, 'inventory_purchases', purchases);
  await insertAll(db, 'inventory_purchase_lines', lines);
  await insertAll(db, 'inventory_lots', lots);
  await insertAll(db, 'inventory_pieces', pieces.map(({ day, delivered, ...p }) => ({ ...p,
    serial_folded: p.serial ? p.serial.replace(/[OQDILSBZ]/g, (c: string) => ({ O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' } as any)[c]) : null })));
  await insertAll(db, 'inventory_piece_costs', pieceCosts);
  await insertAll(db, 'inventory_runs', runs);
  await insertAll(db, 'inventory_moves', moves);
  await insertAll(db, 'inventory_move_costs', moveCosts);
  await insertAll(db, 'inventory_run_bills', bills);
  await insertAll(db, 'inventory_run_lines', runLines);
  await insertAll(db, 'inventory_rm_postings', postings);
  await insertAll(db, 'inventory_counts', counts);
  await insertAll(db, 'inventory_count_lines', countLines);
  await insertAll(db, 'inventory_flags', flags);
  await insertAll(db, 'inventory_vendor_lines', vendorLines);
  return { inventory_units: units.length, inventory_excluded: excluded.length, inventory_documents: docs.length, inventory_purchases: purchases.length, inventory_purchase_lines: lines.length,
    inventory_lots: lots.length, inventory_pieces: pieces.length, inventory_moves: moves.length, inventory_move_costs: moveCosts.length, inventory_runs: runs.length,
    inventory_run_bills: bills.length, inventory_run_lines: runLines.length, inventory_rm_postings: postings.length, inventory_count_lines: countLines.length,
    inventory_flags: flags.length };
}

const gone = await remove();
if (removing) report('Inventory seed removed', gone);
else report('Inventory seed', await seed());
