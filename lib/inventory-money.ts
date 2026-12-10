/**
 * Inventory's money rules (docs/inventory-plan.md 3.1, 3.3, 3.4). Pure: no database, no clock, no Rent
 * Manager. Integer cents throughout; every split ties to the penny; inputs are never changed.
 *
 * - A vendor document's extras (tax, shipping, delivery, fees, discounts, and lines that aren't stock, like
 *   a haul-away fee) are spread over its stock lines by the largest remainder, the way the office already
 *   spreads them by hand, and each line's cost over its pieces with at most two piece prices.
 * - Counted stock is costed oldest first; a bring-back returns the newest pieces that unit took.
 * - A piece's price follows the item's rule: percent on cost (flooring 10%), an amount added (appliances
 *   + $25), a flat price (door locks $45), or cost (smoke detectors).
 * - The week's lines are cut into bills of at most the cap (one check each, owner Dec 9 2026), per
 *   location, customer and item type.
 */

export type Cents = number;

/* ------------------------------------------------------------ spreading */

export type Share = { key: string; cents: Cents; qty?: number };

/**
 * Spread `extras` over lines in proportion to their amounts, by the largest remainder: each line gets its
 * share rounded down, and the cents left go one each to the lines with the largest remainders (the earlier
 * line on a tie, so the answer never changes between runs). Lines all at zero share by quantity instead.
 */
export function spreadExtras(lines: Share[], extras: Cents): Record<string, Cents> {
  if (!lines.length) throw new Error('There is no stock line to spread the extras over.');
  const byAmount = lines.some((l) => l.cents > 0);
  const weights = lines.map((l) => (byAmount ? Math.max(0, l.cents) : Math.max(0, l.qty ?? 1)));
  return largestRemainder(lines.map((l) => l.key), weights, extras);
}

function largestRemainder(keys: string[], weights: number[], amount: Cents): Record<string, Cents> {
  const out: Record<string, Cents> = Object.fromEntries(keys.map((k) => [k, 0]));
  const whole = sumOf(weights);
  if (!amount || !whole) return out;
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const parts = weights.map((w, i) => {
    const exact = abs * w;
    return { i, floor: Math.floor(exact / whole), rem: exact % whole };
  });
  const left = abs - sumOf(parts.map((p) => p.floor));
  const order = [...parts].sort((a, b) => b.rem - a.rem || a.i - b.i);
  const bonus = new Set(order.slice(0, left).map((p) => p.i));
  parts.forEach((p) => { out[keys[p.i]] = sign * (p.floor + (bonus.has(p.i) ? 1 : 0)); });
  return out;
}

export type PieceCost = { qty: number; cents: Cents };

/** A line's cost over its pieces: the cost divided and rounded down, the odd cents one each to the first pieces. */
export function pieceCosts(totalCents: Cents, qty: number): PieceCost[] {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('The quantity must be a whole number above zero.');
  if (totalCents < 0) throw new Error('A line cannot cost a negative amount.');
  const base = Math.floor(totalCents / qty);
  const odd = totalCents - base * qty;
  const out: PieceCost[] = [];
  if (odd) out.push({ qty: odd, cents: base + 1 });
  if (qty - odd) out.push({ qty: qty - odd, cents: base });
  return out;
}

/* ------------------------------------------------------------ a whole document */

export type ExtraKind = 'tax' | 'shipping' | 'delivery' | 'fee' | 'discount' | 'other';
export type DocLine = { key: string; qty: number; cents: Cents; stock: boolean };
export type DocExtra = { kind: ExtraKind; cents: Cents };
export type CostedLine = { key: string; qty: number; cents: Cents; shareCents: Cents; totalCents: Cents; pieces: PieceCost[] };
export type CostedDocument =
  | { ok: true; lines: CostedLine[]; extrasCents: Cents; differenceCents: 0; problem: null }
  | { ok: false; lines: []; extrasCents: Cents; differenceCents: Cents; problem: string };

/**
 * Cost every stock piece of a vendor document. The lines and extras must add up to the document's total to
 * the penny, or nothing is costed and the difference is said (the review screen shows it).
 */
export function costDocument(doc: { lines: DocLine[]; extras: DocExtra[]; totalCents: Cents }): CostedDocument {
  const stock = doc.lines.filter((l) => l.stock);
  const notStock = doc.lines.filter((l) => !l.stock);
  const extrasCents = sumOf(doc.extras.map((e) => e.cents)) + sumOf(notStock.map((l) => l.cents));
  const fail = (problem: string, differenceCents = 0): CostedDocument =>
    ({ ok: false, lines: [], extrasCents, differenceCents, problem });

  if (doc.lines.some((l) => !Number.isInteger(l.qty) || l.qty <= 0)) return fail('Each quantity must be a whole number above zero.');
  if (!stock.length) return fail('There is no stock line on this document.');
  const difference = doc.totalCents - (sumOf(doc.lines.map((l) => l.cents)) + sumOf(doc.extras.map((e) => e.cents)));
  if (difference) return fail(`The lines and extras come to ${difference > 0 ? 'less' : 'more'} than the document's total.`, difference);
  if (sumOf(stock.map((l) => l.cents)) + extrasCents < 0) return fail('The stock would cost less than zero.');

  const shares = spreadExtras(stock.map((l) => ({ key: l.key, cents: l.cents, qty: l.qty })), extrasCents);
  const lines = stock.map((l) => {
    const totalCents = l.cents + shares[l.key];
    if (totalCents < 0) throw new Error(`Line ${l.key} would cost less than zero after the discount.`);
    return { key: l.key, qty: l.qty, cents: l.cents, shareCents: shares[l.key], totalCents, pieces: pieceCosts(totalCents, l.qty) };
  });
  return { ok: true, lines, extrasCents, differenceCents: 0, problem: null };
}

/* ------------------------------------------------------------ counted stock */

export type Lot = { id: string; order: number; onHand: number; cents: Cents };
export type Used = { lotId: string; qty: number; cents: Cents };

/** Take from the oldest stock first. Refused, saying what is on hand, when there isn't enough. */
export function takeOldestFirst(lots: Lot[], qty: number): { used: Used[]; lots: Lot[] } {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Take a whole number above zero.');
  const have = sumOf(lots.map((l) => Math.max(0, l.onHand)));
  if (qty > have) throw new Error(`Only ${have} on hand.`);
  const sorted = [...lots].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const used: Used[] = [];
  let left = qty;
  for (const l of sorted) {
    if (!left) break;
    const n = Math.min(left, Math.max(0, l.onHand));
    if (n) { used.push({ lotId: l.id, qty: n, cents: l.cents }); left -= n; }
  }
  const take = new Map(used.map((u) => [u.lotId, u.qty]));
  return { used, lots: lots.map((l) => ({ ...l, onHand: l.onHand - (take.get(l.id) ?? 0) })) };
}

/** Bring back: the newest pieces the unit took go back first, at what they cost. `taken` is oldest first. */
export function returnNewestFirst(taken: Used[], qty: number): Used[] {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Bring back a whole number above zero.');
  const had = sumOf(taken.map((t) => t.qty));
  if (qty > had) throw new Error(`This unit took only ${had}.`);
  const out: Used[] = [];
  let left = qty;
  for (const t of [...taken].reverse()) {
    if (!left) break;
    const n = Math.min(left, t.qty);
    out.push({ lotId: t.lotId, qty: n, cents: t.cents });
    left -= n;
  }
  return out;
}

/** On hand is never typed: the sum of every signed movement (received, taken, returned, counted). */
export function onHand(moves: { kind: string; qty: number }[]): number {
  return sumOf(moves.map((m) => m.qty));
}

/* ------------------------------------------------------------ prices */

export type PriceRule =
  | { rule: 'percent'; basisPoints: number }
  | { rule: 'add'; cents: Cents }
  | { rule: 'flat'; cents: Cents }
  | { rule: 'none' };

/**
 * A piece's price as Rent Manager's invoice line takes it: unit cost and markup per piece. A percent markup
 * is worked out per piece and rounded half up, so quantity × (unit + markup) is exactly the line. A flat
 * price is the unit cost itself (the office's lock invoices: unit $45, markup 0).
 */
export function priceOf(rule: PriceRule, costCents: Cents): { unitCents: Cents; markupCents: Cents } {
  switch (rule.rule) {
    case 'percent': return { unitCents: costCents, markupCents: roundHalfUp(costCents * rule.basisPoints, 10000) };
    case 'add': return { unitCents: costCents, markupCents: rule.cents };
    case 'flat': return { unitCents: rule.cents, markupCents: 0 };
    case 'none': return { unitCents: costCents, markupCents: 0 };
  }
}

function roundHalfUp(n: number, d: number): number {
  const sign = n < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(n) + d / 2) / d);
}

/* ------------------------------------------------------------ the week (New York days, as ISO dates) */

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const msOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** The Monday-to-Sunday week a New York day falls in. */
export function weekOf(day: string): { start: string; end: string } {
  const ms = msOf(day);
  const back = (new Date(ms).getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  return { start: isoDay(ms - back * DAY), end: isoDay(ms - back * DAY + 6 * DAY) };
}

/** The run on a day bills the whole week before the day's own week. */
export function weekToBill(day: string): { start: string; end: string } {
  return weekOf(isoDay(msOf(weekOf(day).start) - DAY));
}

/* ------------------------------------------------------------ the weekly bills */

export type Category = 'flooring' | 'door_locks' | 'smoke_detectors' | 'appliances';
export type BillEntry = {
  locationId: number; customerId: number; category: Category;
  propertyKey: string; unitKey: string; unitLabel: string; rmItemId: number;
  qty: number; unitCents: Cents; markupCents: Cents; moveIds: string[];
};
export type BillLine = Omit<BillEntry, 'locationId' | 'customerId' | 'category'>;
export type Bill = { locationId: number; customerId: number; category: Category; part: number; parts: number; lines: BillLine[]; totalCents: Cents };
export type Credit = { locationId: number; customerId: number; category: Category; lines: BillLine[]; totalCents: Cents };

const priceEach = (l: { unitCents: Cents; markupCents: Cents }) => l.unitCents + l.markupCents;
const lineTotal = (l: BillLine) => l.qty * priceEach(l);

/**
 * Cut the week's entries into bills of at most `capCents`, per location, customer and item type. A unit's
 * entries at the same price become one line; whole units fill a bill in order (property, then unit); a unit
 * bigger than the cap is split by quantity. A group that nets to a credit is listed for a person, as is a
 * single piece priced over the cap. Lines that net to nothing are settled without a bill.
 */
export function cutBills(entries: BillEntry[], capCents: Cents): { bills: Bill[]; credits: Credit[]; overCap: BillEntry[]; settled: string[] } {
  if (!(capCents > 0)) throw new Error('The cap per bill must be above zero.');
  const overCap = entries.filter((e) => priceEach(e) > capCents);
  const groups = groupBy(entries.filter((e) => priceEach(e) <= capCents), (e) => `${e.locationId}|${e.customerId}|${e.category}`);
  const bills: Bill[] = [];
  const credits: Credit[] = [];
  const settled: string[] = [];
  for (const group of groups.values()) {
    const head = group[0];
    const lines = mergeLines(group);
    settled.push(...lines.filter((l) => l.qty === 0).flatMap((l) => l.moveIds));
    const live = lines.filter((l) => l.qty !== 0);
    const totalCents = sumOf(live.map(lineTotal));
    const who = { locationId: head.locationId, customerId: head.customerId, category: head.category };
    if (!live.length) continue;
    if (totalCents <= 0) { credits.push({ ...who, lines: live, totalCents }); continue; }
    const cut = fill(live, capCents);
    cut.forEach((ls, i) => bills.push({ ...who, part: i + 1, parts: cut.length, lines: ls, totalCents: sumOf(ls.map(lineTotal)) }));
  }
  return { bills, credits, overCap, settled };
}

function mergeLines(group: BillEntry[]): BillLine[] {
  const merged = new Map<string, BillLine>();
  for (const e of group) {
    const key = `${e.propertyKey}|${e.unitKey}|${e.rmItemId}|${e.unitCents}|${e.markupCents}`;
    const was = merged.get(key);
    const { locationId, customerId, category, ...line } = e;
    merged.set(key, was ? { ...was, qty: was.qty + e.qty, moveIds: [...was.moveIds, ...e.moveIds] } : { ...line, moveIds: [...e.moveIds] });
  }
  return [...merged.values()];
}

/** Whole units in order, credits first (they make room on the first bill); a unit over the cap split by quantity. */
function fill(lines: BillLine[], cap: Cents): BillLine[][] {
  const units = [...groupBy(lines, (l) => `${l.propertyKey}|${l.unitKey}`).values()]
    .map((ls) => ({ ls, total: sumOf(ls.map(lineTotal)), key: `${ls[0].propertyKey}|${ls[0].unitKey}` }))
    .sort((a, b) => Number(b.total < 0) - Number(a.total < 0) || a.key.localeCompare(b.key, undefined, { numeric: true }));
  const out: BillLine[][] = [[]];
  const room = () => cap - sumOf(out[out.length - 1].map(lineTotal));
  const next = () => { if (out[out.length - 1].length) out.push([]); };
  for (const u of units) {
    if (u.total <= room()) { out[out.length - 1].push(...u.ls); continue; }
    if (u.total <= cap) { next(); out[out.length - 1].push(...u.ls); continue; }
    for (const l of u.ls) {
      let left = l.qty;
      while (left > 0) {
        const n = Math.min(left, Math.floor(room() / priceEach(l)));
        if (!n) { next(); continue; }
        out[out.length - 1].push({ ...l, qty: n });
        left -= n;
      }
    }
  }
  return out.filter((b) => b.length);
}

/* ------------------------------------------------------------ refunds */

/** An appliance moved after it was billed: the first owner gets back exactly what they paid (owner, Dec 9 2026). */
export function moveAfterBilling(billed: { billedUnitCents: Cents; billedMarkupCents: Cents }): { refundCents: Cents } {
  return { refundCents: billed.billedUnitCents + billed.billedMarkupCents };
}

/* ------------------------------------------------------------ helpers */

function sumOf(xs: number[]): number {
  return xs.reduce((t, x) => t + x, 0);
}

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}
