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
const GAS = /\b(gas|burners?|natural\s+gas|lp|propane)\b/i;
const ELECTRIC = /\b(electric|elements?|coil|glass[-\s]?top|smooth[-\s]?top|radiant|ceramic)\b/i;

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
    const gas = GAS.test(text);
    const electric = ELECTRIC.test(text);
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
