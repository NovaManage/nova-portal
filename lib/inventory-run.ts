/**
 * Inventory: preparing the weekly run (docs/inventory-plan.md 3.4). Server-only: called by the Monday job
 * (app/api/cron/inventory-weekly) and by Billing's "Prepare it now", each after its own check, with the
 * service-role client (the run reads costs and writes bills that no field person may).
 *
 * Every take, bring-back, install and move not yet billed, up to the end of the week before, is priced
 * (lib/inventory-run-core.ts) and cut into bills of at most the cap (cutBills). What Setup is missing is held
 * back with its reason and stays unbilled, so it goes on the first run after Setup is fixed. A week is
 * prepared once (inventory_runs.week_start is unique).
 */
import { cutBills, weekOf, weekToBill, type PriceRule } from '@/lib/inventory-money';
import { entriesOf, runWindow, type RunContext, type RunMove } from '@/lib/inventory-run-core';
import { todayNY } from '@/lib/dates';

const CHUNK = 300;

async function rows(db: any, table: string, cols: string, apply: (q: any) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await apply(db.from(table).select(cols)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}
async function inChunks(db: any, table: string, cols: string, key: string, ids: string[]): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...await rows(db, table, cols, (q) => q.in(key, ids.slice(i, i + CHUNK))));
  return out;
}

const ruleOf = (i: any): PriceRule => i.price_rule === 'percent' ? { rule: 'percent', basisPoints: i.price_bp }
  : i.price_rule === 'add' ? { rule: 'add', cents: i.price_cents } : i.price_rule === 'flat' ? { rule: 'flat', cents: i.price_cents } : { rule: 'none' };

export type Prepared = { runId: string; weekStart: string; status: string; bills: number; totalCents: number; blocked: number; existed: boolean;
  /** Why entries were held back, each reason once. */
  held?: string[] };

/**
 * `now` (owner, Dec 23 2026: "run the billing now"): everything not yet billed up to today, as a run of its own,
 * instead of waiting for Monday. The week's own Monday run still comes, with whatever came after.
 */
export async function prepareRun(db: any, day = todayNY(), opts: { now?: boolean } = {}): Promise<Prepared> {
  const kind = opts.now ? 'now' : 'weekly';
  const week = runWindow(day, !!opts.now, weekOf, weekToBill);
  if (!opts.now) {
    const { data: was } = await db.from('inventory_runs').select('id, status, summary').eq('week_start', week.start).eq('kind', 'weekly').maybeSingle();
    if (was) return { runId: was.id, weekStart: week.start, status: was.status, bills: was.summary?.bills ?? 0, totalCents: was.summary?.total_cents ?? 0,
      blocked: was.summary?.blocked?.length ?? 0, existed: true };
  }

  const [{ data: settings }, items, moves] = await Promise.all([
    db.from('inventory_settings').select('cap_cents').maybeSingle(),
    rows(db, 'inventory_items', 'id, category, rm_item_id, price_rule, price_bp, price_cents', (q) => q.order('id')),
    rows(db, 'inventory_moves', 'id, kind, item_id, piece_id, unit_id, property_id, at',
      (q) => q.in('kind', ['take', 'return', 'install', 'move', 'planned', 'damage', 'vendor_return']).is('run_id', null).is('voided_at', null)
        .lte('day', week.end).order('at').order('id')),
  ]);
  const cap = settings?.cap_cents ?? 500000;

  const counted = moves.filter((m) => m.kind === 'take' || m.kind === 'return').map((m) => m.id);
  const pieceIds = [...new Set(moves.filter((m) => m.piece_id).map((m) => m.piece_id as string))];
  const [costs, pieceCosts, priorMoves] = await Promise.all([
    inChunks(db, 'inventory_move_costs', 'move_id, qty, cents', 'move_id', counted),
    inChunks(db, 'inventory_piece_costs', 'piece_id, cents', 'piece_id', pieceIds),
    inChunks(db, 'inventory_moves', 'id, kind, piece_id, unit_id, run_id, at, voided_at', 'piece_id', pieceIds),
  ]);
  /* A write-off matters to billing only for an appliance billed early to its planned unit (its owner is
     refunded). Any other write-off is left alone, as before. */
  const early = new Set(priorMoves.filter((m) => m.kind === 'planned' && !m.voided_at).map((m) => m.piece_id));
  const billable = moves.filter((m) => !['damage', 'vendor_return'].includes(m.kind) || early.has(m.piece_id));
  // What an earlier run billed for each appliance this week touches: its last billed line (an early bill, an install or a move).
  const billedMoves = priorMoves.filter((m) => m.run_id).sort((a, b) => a.at.localeCompare(b.at));
  const billedLines = billedMoves.length
    ? await rows(db, 'inventory_run_lines', 'run_id, unit_id, unit_cents, markup_cents, qty, move_ids',
        (q) => q.overlaps('move_ids', billedMoves.map((m) => m.id)).gt('qty', 0)) : [];
  const prior = new Map<string, RunMove['priorBilled']>();
  for (const m of billedMoves) {
    const line = billedLines.find((l) => (l.move_ids as string[]).includes(m.id));
    if (line) prior.set(m.piece_id, { unitCents: line.unit_cents, markupCents: line.markup_cents, unitId: line.unit_id, runId: line.run_id });
  }

  const unitIds = [...new Set([...moves.map((m) => m.unit_id), ...[...prior.values()].map((p) => p!.unitId)].filter(Boolean) as string[])];
  const units = await inChunks(db, 'inventory_units', 'id, name, property_id', 'id', unitIds);
  const propIds = [...new Set([...units.map((u) => u.property_id), ...moves.map((m) => m.property_id)].filter(Boolean) as string[])];
  const [props, customers] = await Promise.all([
    inChunks(db, 'properties', 'id, name, rm_location_id', 'id', propIds),
    inChunks(db, 'inventory_rm_customers', 'property_id, customer_id', 'property_id', propIds),
  ]);
  const ctx: RunContext = {
    items: new Map(items.map((i) => [i.id, { category: i.category, rmItemId: i.rm_item_id, rule: ruleOf(i) }])),
    units: new Map(units.map((u) => [u.id, { label: u.name, propertyId: u.property_id }])),
    properties: new Map(props.map((p) => [p.id, { label: p.name, locationId: p.rm_location_id,
      customerId: customers.find((c) => c.property_id === p.id)?.customer_id ?? null }])),
  };
  const runMoves: RunMove[] = billable.map((m) => ({
    id: m.id, kind: m.kind, itemId: m.item_id, pieceId: m.piece_id, unitId: m.unit_id, propertyId: m.property_id,
    costs: costs.filter((c) => c.move_id === m.id).map((c) => ({ qty: c.qty, cents: c.cents })),
    pieceCents: m.piece_id ? pieceCosts.find((c) => c.piece_id === m.piece_id)?.cents ?? 0 : null,
    priorBilled: m.piece_id ? prior.get(m.piece_id) ?? null : null,
  }));
  const { entries, refunds, blocked, settled } = entriesOf(runMoves, ctx);
  const cut = cutBills(entries, cap);
  const total = cut.bills.reduce((s, b) => s + b.totalCents, 0);
  const summary = { bills: cut.bills.length, total_cents: total, credits: cut.credits.length, refunds: refunds.length, over_cap: cut.overCap.length,
    blocked: blocked.map((b) => ({ moves: b.moveIds.length, why: b.why })) };

  const held = [...new Set(blocked.map((b) => b.why))];
  const nothing = !(cut.bills.length || cut.credits.length || refunds.length || cut.overCap.length);
  /* Billing now that finds nothing to bill keeps no run (a Monday run is kept even empty: it marks its week
     done). What was held back stays unbilled and is said, so Setup can be fixed and Bill now pressed again. */
  if (opts.now && nothing) return { runId: '', weekStart: week.start, status: 'empty', bills: 0, totalCents: 0, blocked: blocked.length, existed: false, held };
  const { data: run, error } = await db.from('inventory_runs').insert({ kind, week_start: week.start, week_end: week.end,
    status: cut.bills.length || cut.credits.length || refunds.length || cut.overCap.length ? 'prepared' : 'empty', summary }).select('id, status').single();
  if (error) {
    // Two jobs at once: the other one made it.
    if (/duplicate|unique/i.test(error.message)) return prepareRun(db, day, opts);
    throw new Error(`The run couldn’t be kept: ${error.message}`);
  }

  try {
    const byKey = new Map(entries.map((e) => [`${e.propertyKey}|${e.unitKey}|${e.rmItemId}`, e]));
    const lineOf = (l: any, sort: number) => {
      const e = byKey.get(`${l.propertyKey}|${l.unitKey}|${l.rmItemId}`)!;
      return { run_id: run.id, location_id: e.locationId, property_id: e.propertyId, unit_id: e.unitId, unit_label: l.unitLabel, item_id: e.itemId,
        rm_item_id: l.rmItemId, qty: l.qty, unit_cents: l.unitCents, markup_cents: l.markupCents, move_ids: l.moveIds, sort };
    };
    const groups: { bill: any; lines: any[] }[] = [
      ...cut.bills.map((b) => ({ bill: { kind: 'bill', location_id: b.locationId, customer_id: b.customerId, category: b.category, part: b.part, parts: b.parts,
        total_cents: b.totalCents }, lines: b.lines })),
      ...cut.credits.map((c) => ({ bill: { kind: 'credit', location_id: c.locationId, customer_id: c.customerId, category: c.category, total_cents: c.totalCents }, lines: c.lines })),
      ...cut.overCap.map((e) => ({ bill: { kind: 'over_cap', location_id: e.locationId, customer_id: e.customerId, category: e.category,
        total_cents: e.qty * (e.unitCents + e.markupCents) }, lines: [e] })),
    ];
    for (const g of groups) {
      const { data: bill, error: e1 } = await db.from('inventory_run_bills').insert({ run_id: run.id, ...g.bill }).select('id').single();
      if (e1) throw new Error(e1.message);
      const { error: e2 } = await db.from('inventory_run_lines').insert(g.lines.map((l, i) => ({ ...lineOf(l, i + 1), bill_id: bill.id })));
      if (e2) throw new Error(e2.message);
    }
    for (const r of refunds) {
      const { data: bill, error: e1 } = await db.from('inventory_run_bills').insert({ run_id: run.id, kind: 'refund', location_id: r.locationId,
        customer_id: r.customerId, category: r.category, total_cents: -r.cents }).select('id').single();
      if (e1) throw new Error(e1.message);
      const { error: e2 } = await db.from('inventory_run_lines').insert({ run_id: run.id, bill_id: bill.id, location_id: r.locationId, property_id: r.propertyId,
        unit_id: r.unitId, unit_label: r.unitLabel, item_id: r.itemId, rm_item_id: r.rmItemId, qty: -1, unit_cents: r.unitCents, markup_cents: r.markupCents,
        move_ids: [r.moveId], sort: 1 });
      if (e2) throw new Error(e2.message);
    }
    // The entries this run settles; what was held back stays for the next run.
    const done = [...new Set([...entries.flatMap((e) => e.moveIds), ...cut.settled, ...settled, ...refunds.map((r) => r.moveId)])];
    for (let i = 0; i < done.length; i += CHUNK) {
      const part = done.slice(i, i + CHUNK);
      const { data: took, error: e3 } = await db.from('inventory_moves').update({ run_id: run.id }).in('id', part).is('run_id', null).select('id');
      if (e3) throw new Error(e3.message);
      // Another run took some of these meanwhile (two clicks on Bill now): this one is taken back, never billed twice.
      if ((took ?? []).length !== part.length) throw new Error('another run billed some of these at the same time. Open Weekly runs to see it.');
    }
  } catch (e: any) {
    // Half a run is worse than none: it is taken back whole, and the next try starts again.
    await db.from('inventory_moves').update({ run_id: null }).eq('run_id', run.id);
    await db.from('inventory_runs').delete().eq('id', run.id);
    throw new Error(`The run couldn’t be prepared: ${e.message}`);
  }
  return { runId: run.id, weekStart: week.start, status: run.status, bills: cut.bills.length, totalCents: total, blocked: blocked.length, existed: false, held };
}
