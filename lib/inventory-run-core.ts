/**
 * Inventory: the week's entries as priced bill lines (docs/inventory-plan.md 3.4). Pure: the weekly run
 * (lib/inventory-run.ts) reads the moves and Setup, this prices them, and cutBills (lib/inventory-money.ts)
 * cuts them into bills of at most the cap. Tested in scripts/test-inventory-run.mts.
 *
 * - A take is billed at the cost of each lot it used (oldest first, chosen when it was taken), one entry per
 *   cost; a bring-back is the same with a negative quantity, so it is a credit at what it was taken at.
 * - An appliance is billed once, to the unit it ended the week in ("the charge always follows where it was
 *   installed"). Moved after it was billed, the owner who paid is refunded what they paid (D13), and the new
 *   unit is billed.
 * - An appliance billed early to its planned unit (a 'planned' entry, owner Dec 23 2026) is billed like an
 *   install. Installed later in that same unit, nothing more is billed; installed elsewhere, the owner who
 *   paid is refunded and the unit it went to is billed; written off (damaged, sent back), the owner is
 *   refunded and nobody is billed.
 * - Nothing is billed to a guess: an entry whose unit, customer account or Rent Manager item is missing is
 *   held back with the reason, and stays unbilled until Setup is fixed.
 */
import { priceOf, type BillEntry, type Category, type Cents, type PriceRule } from '@/lib/inventory-money';

export type RunMove = {
  id: string; kind: 'take' | 'return' | 'install' | 'move' | 'planned' | 'damage' | 'vendor_return'; itemId: string; pieceId: string | null;
  unitId: string | null; propertyId: string | null;
  /** take / return: the lots used, at their cost (a bring-back's quantities are negative). */
  costs: { qty: number; cents: Cents }[];
  /** install / move: the appliance's own cost. */
  pieceCents: Cents | null;
  /** an appliance's entry: what a run already billed for it, and where (its last billed line). */
  priorBilled: { unitCents: Cents; markupCents: Cents; unitId: string | null; runId: string } | null;
};
export type RunContext = {
  items: Map<string, { category: Category; rmItemId: number | null; rule: PriceRule }>;
  units: Map<string, { label: string; propertyId: string }>;
  properties: Map<string, { label: string; locationId: number | null; customerId: number | null }>;
};
export type RunEntry = BillEntry & { itemId: string; propertyId: string; unitId: string | null };
export type Refund = { moveId: string; pieceId: string; locationId: number; customerId: number; category: Category; propertyId: string;
  unitId: string | null; unitLabel: string; itemId: string; rmItemId: number; cents: Cents; unitCents: Cents; markupCents: Cents; runId: string };
export type Blocked = { moveIds: string[]; why: string };

type Where = { propertyId: string; unitId: string | null; unitLabel: string; locationId: number; customerId: number; propertyLabel: string };

function whereOf(ctx: RunContext, unitId: string | null, propertyId: string | null): Where | string {
  const unit = unitId ? ctx.units.get(unitId) : null;
  if (unitId && !unit) return 'The unit is no longer in Rent Manager’s list.';
  const pid = unit?.propertyId ?? propertyId;
  const prop = pid ? ctx.properties.get(pid) : null;
  if (!pid || !prop) return 'The property is not in the portal.';
  if (prop.locationId == null) return `${prop.label} has no Rent Manager location.`;
  if (prop.customerId == null) return `${prop.label} has no customer account in Inventory setup.`;
  return { propertyId: pid, unitId, unitLabel: unit?.label ?? 'Common area', locationId: prop.locationId, customerId: prop.customerId, propertyLabel: prop.label };
}

export function entriesOf(moves: RunMove[], ctx: RunContext): { entries: RunEntry[]; refunds: Refund[]; blocked: Blocked[]; settled: string[] } {
  const entries: RunEntry[] = [];
  // Entries the run settles with no line of their own: an install where it was billed already, a write-off.
  const settled: string[] = [];
  const refunds: Refund[] = [];
  const blocked: Blocked[] = [];

  const entry = (ids: string[], itemId: string, w: Where, qty: number, costCents: Cents) => {
    const item = ctx.items.get(itemId)!;
    const p = priceOf(item.rule, costCents);
    entries.push({ locationId: w.locationId, customerId: w.customerId, category: item.category, propertyKey: w.propertyLabel,
      unitKey: w.unitId ? w.unitLabel : '', unitLabel: w.unitLabel, rmItemId: item.rmItemId!, qty, unitCents: p.unitCents,
      markupCents: p.markupCents, moveIds: ids, itemId, propertyId: w.propertyId, unitId: w.unitId });
  };
  const ready = (ids: string[], itemId: string, unitId: string | null, propertyId: string | null): Where | null => {
    const item = ctx.items.get(itemId);
    if (!item) { blocked.push({ moveIds: ids, why: 'The item is no longer in the catalog.' }); return null; }
    if (item.rmItemId == null) { blocked.push({ moveIds: ids, why: 'The item has no Rent Manager item in Inventory setup.' }); return null; }
    const w = whereOf(ctx, unitId, propertyId);
    if (typeof w === 'string') { blocked.push({ moveIds: ids, why: w }); return null; }
    return w;
  };

  // Counted stock: each lot used is its own entry.
  for (const m of moves.filter((x) => x.kind === 'take' || x.kind === 'return')) {
    const w = ready([m.id], m.itemId, m.unitId, m.propertyId);
    if (!w) continue;
    for (const c of m.costs) if (c.qty) entry([m.id], m.itemId, w, c.qty, c.cents);
  }

  // Appliances: the week's entries for one appliance, in order, billed once where it ended.
  const PIECE = new Set(['install', 'move', 'planned', 'damage', 'vendor_return']);
  const byPiece = new Map<string, RunMove[]>();
  for (const m of moves.filter((x) => PIECE.has(x.kind) && x.pieceId)) {
    byPiece.set(m.pieceId!, [...(byPiece.get(m.pieceId!) ?? []), m]);
  }
  const refund = (ids: string[], moveId: string, last: RunMove, prior: NonNullable<RunMove['priorBilled']>): boolean => {
    const was = whereOf(ctx, prior.unitId, null);
    if (typeof was === 'string') { blocked.push({ moveIds: ids, why: `The refund can’t be worked out: ${was}` }); return false; }
    const item = ctx.items.get(last.itemId);
    if (!item || item.rmItemId == null) { blocked.push({ moveIds: ids, why: 'The item has no Rent Manager item in Inventory setup.' }); return false; }
    refunds.push({ moveId, pieceId: last.pieceId!, locationId: was.locationId, customerId: was.customerId,
      category: item.category, propertyId: was.propertyId, unitId: was.unitId, unitLabel: was.unitLabel, itemId: last.itemId,
      rmItemId: item.rmItemId, cents: prior.unitCents + prior.markupCents, unitCents: prior.unitCents, markupCents: prior.markupCents, runId: prior.runId });
    return true;
  };
  for (const list of byPiece.values()) {
    const last = list[list.length - 1];
    const ids = list.map((m) => m.id);
    const prior = list.find((m) => m.priorBilled)?.priorBilled ?? null;
    // Written off after it was billed early: the owner who paid gets it back, and nobody is billed. Written
    // off before any run billed it: nothing to bill or refund.
    if (last.kind === 'damage' || last.kind === 'vendor_return') {
      if (prior && !refund(ids, last.id, last, prior)) continue;
      settled.push(...ids);
      continue;
    }
    // Installed (or moved back) where a run billed it already, as when it was billed early to its planned
    // unit: nothing more is billed.
    if (prior && last.unitId != null && prior.unitId === last.unitId) { settled.push(...ids); continue; }
    const w = ready(ids, last.itemId, last.unitId, last.propertyId);
    if (!w) continue;
    if (prior && !refund(ids, list.find((m) => m.priorBilled)!.id, last, prior)) continue;
    entry(ids, last.itemId, w, 1, last.pieceCents ?? 0);
  }
  return { entries, refunds, blocked, settled };
}

/**
 * What a run covers (owner, Dec 23 2026). A Monday run bills the week before; a run made now (Bill now) bills
 * everything not yet billed up to the day it is made, and is filed under that day's week.
 */
export function runWindow(day: string, now: boolean, weekOf: (d: string) => { start: string; end: string },
  weekToBill: (d: string) => { start: string; end: string }): { start: string; end: string } {
  return now ? { start: weekOf(day).start, end: day } : weekToBill(day);
}

/**
 * Serial number first, at a purchase's save (owner, Dec 23 2026): a line's first appliances take the serials
 * typed, in order; any planned unit on an appliance past them is on one with no serial yet. True when so.
 */
export function plansBareAppliance(serialsTyped: number, unitIds: (string | null)[]): boolean {
  return unitIds.some((u, k) => !!u && k >= serialsTyped);
}

/**
 * The refunds a run's bill pays (owner, Dec 23 2026). An appliance billed to one unit and installed in another
 * gives, in the same run, a refund to the first owner and a bill line for the new unit carrying the same entry.
 * The check that pays that bill is the refund (it is swiped to the receiving owner's account), so its number is
 * the refund's reference. A write-off's refund has no bill and is never matched.
 */
export function refundsPaidBy(refunds: { id: string; moveIds: string[] }[], billMoveIds: string[]): string[] {
  const onBill = new Set(billMoveIds);
  return refunds.filter((r) => r.moveIds.length > 0 && r.moveIds.every((m) => onBill.has(m))).map((r) => r.id);
}

/** A check's reference as kept: each check once, in order ("1043", "1043, 1044"). Blank references are left out. */
export function checkRefs(checks: { Reference?: unknown }[]): string {
  return [...new Set(checks.map((c) => String(c.Reference ?? '').trim()).filter(Boolean))].join(', ');
}
