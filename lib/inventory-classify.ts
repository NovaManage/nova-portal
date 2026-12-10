/**
 * Appliance types are simple: type and size (owner, Dec 9 2026). A vendor's wording ("Midea 14.2-cu ft
 * Top-Freezer Refrigerator", "30 in. 4-burner gas range") is classed into one of the catalog's sizes by the
 * table in docs/inventory-plan.md 3.6. A description that can't be classed with certainty returns null and
 * is left for the reviewer to pick: never guessed.
 */

export type ApplianceKind = 'fridge' | 'range_electric' | 'range_gas';
export type ApplianceClass = { kind: ApplianceKind; size: string };

/** Fridge size classes: cubic feet up to the bound (exclusive) fall into the size (plan 3.6). */
export const FRIDGE_CLASSES: { below: number; size: string }[] = [
  { below: 12, size: '9.8' },
  { below: 16, size: '14' },
  { below: 17.5, size: '16.6' },
  { below: Infinity, size: '18' },
];
export const RANGE_WIDTHS = ['20', '24', '30'];

const FRIDGE = /\b(refrigerator|fridge|top[-\s]?freezer|bottom[-\s]?freezer|refrig)\b/i;
const RANGE = /\b(range|stove|cooktop\s+range|oven\s+range)\b/i;
// The fuel a line names outright decides; the hints count only when it names none. An electric glass top is
// sold "with 4 burners" and a gas range can list "elements" (a vendor's estimate, Dec 10 2026).
const GAS = /\b(gas|lp|propane)\b/i;
const ELECTRIC = /\b(electric)\b/i;
const GAS_HINT = /\b(burners?)\b/i;
const ELECTRIC_HINT = /\b(elements?|coil|glass[-\s]?top|smooth[-\s]?top|radiant|ceramic)\b/i;

/** Cubic feet in a description: "14.2-cu ft", "18 cu. ft.", "16.6 CF", "10.1 cubic feet". */
export function cubicFeet(text: string): number | null {
  const m = text.match(/(\d{1,2}(?:\.\d{1,2})?)\s*-?\s*(?:cu\.?\s*-?\s*ft\.?|cubic\s*f(?:ee|oo)t|c\.?f\.?\b)/i);
  return m ? Number(m[1]) : null;
}

/** Width in inches: '30"', "30 in.", "30-inch", "30in". Only a width the catalog has counts. */
export function widthInches(text: string): string | null {
  const m = text.match(/\b(\d{2})\s*(?:"|''|”|-?\s*in(?:ch(?:es)?)?\b\.?)/i);
  return m && RANGE_WIDTHS.includes(m[1]) ? m[1] : null;
}

export function classify(description: string | null | undefined): ApplianceClass | null {
  const text = String(description ?? '');
  if (FRIDGE.test(text) && !RANGE.test(text)) {
    const cf = cubicFeet(text);
    if (cf == null || cf <= 0) return null;
    return { kind: 'fridge', size: FRIDGE_CLASSES.find((c) => cf < c.below)!.size };
  }
  if (RANGE.test(text) && !FRIDGE.test(text)) {
    const width = widthInches(text);
    let gas = GAS.test(text);
    let electric = ELECTRIC.test(text);
    if (!gas && !electric) { gas = GAS_HINT.test(text); electric = ELECTRIC_HINT.test(text); }
    if (!width || gas === electric) return null;
    return { kind: gas ? 'range_gas' : 'range_electric', size: width };
  }
  return null;
}

/** The learned-match key for a vendor line: its model or SKU when it has one, else its wording, normalised. */
export function lineKey(line: { model?: string | null; sku?: string | null; description?: string | null }): string {
  const id = String(line.model || line.sku || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (id.length >= 4) return `id:${id}`;
  return `text:${String(line.description ?? '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()}`;
}

/**
 * Dollars as a document prints them, to cents, by the digits rather than by floating point: 12.345 is
 * 1234.4999… as a float, and a tax line read that way would lose a penny the total still has. Half up, away
 * from zero; "(12.50)" is the accountant's minus. Null when there is no number.
 */
export function toCents(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  let s = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(6) : '') : String(v).trim();
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[$,\s]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  const m = s.match(/^(\d*)(?:\.(\d*))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const dec = (m[2] ?? '').padEnd(3, '0');
  let cents = Number(m[1] || '0') * 100 + Number(dec.slice(0, 2));
  if (Number(dec[2]) >= 5) cents += 1;
  return neg && cents ? -cents : cents;
}

/** One key per vendor however a document spells it: no "the", no store number, no punctuation or "inc". */
export function vendorKey(name: string | null | undefined): string {
  return String(name ?? '').toLowerCase()
    .replace(/#\s*\d+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|inc|llc|co|corp|company|ltd)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/* Words that mark a charge for a service, not something put on a shelf. */
const FEE = /\b(deliver(y|ed)?|haul(\s|-)?away|install(ation)?|labou?r|fee|warranty|protection plan|service plan|recycl\w*|disposal|freight|shipping)\b/i;

export type CatalogItem = { id: string; category: string; appliance_kind: string | null; size: string | null };
export type Learned = Map<string, { item_id: string | null; not_stock: boolean }>;
export type Proposal = { itemId: string | null; stock: boolean; how: 'learned' | 'class' | 'fee' | 'none' };

/**
 * What a vendor's line most likely is: what this vendor's same model or wording was matched to before,
 * else an appliance's type and size, else a fee, else nothing (the reviewer picks). Never a guess at a
 * neighbouring size: a 24" range the catalog doesn't stock is left to the person.
 */
export function proposeItem(line: { model?: string | null; sku?: string | null; description?: string | null },
  items: CatalogItem[], learned: Learned): Proposal {
  const seen = learned.get(lineKey(line));
  if (seen) return seen.not_stock ? { itemId: null, stock: false, how: 'learned' } : { itemId: seen.item_id, stock: true, how: 'learned' };
  const c = classify(line.description);
  if (c) {
    const hit = items.find((i) => i.appliance_kind === c.kind && i.size === c.size);
    return hit ? { itemId: hit.id, stock: true, how: 'class' } : { itemId: null, stock: true, how: 'none' };
  }
  if (FEE.test(String(line.description ?? ''))) return { itemId: null, stock: false, how: 'fee' };
  return { itemId: null, stock: true, how: 'none' };
}
