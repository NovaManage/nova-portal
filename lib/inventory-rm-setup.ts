/**
 * Inventory › Setup › Rent Manager, the rules without the screen (owner, Dec 2026: "simplify the Rent
 * Manager setup"). Each location's accounts are picked by name from lists read from that location itself,
 * never typed and never carried from another location (each Rent Manager location is its own database).
 * What a location still needs is worked out here, so the page and the save say the same thing.
 */
import type { Category } from '@/lib/inventory-money';

export const CATEGORIES: Category[] = ['flooring', 'door_locks', 'smoke_detectors', 'appliances'];
export const CATEGORY_WORDS: Record<Category, string> = {
  flooring: 'Flooring', door_locks: 'Door locks', smoke_detectors: 'Smoke detectors', appliances: 'Appliances',
};

/** One choice read from Rent Manager: its number there, and how it reads. */
export type Choice = { id: number; name: string };
export type Choices = { vendors: Choice[]; banks: Choice[]; accounts: Choice[]; chargeTypes: Choice[]; properties: Choice[] };

/** A location's setup as saved: the numbers that are posted. */
export type RmSetup = { customerId: number | null; vendorId: number | null; bankId: number | null;
  gl: Record<string, number>; chargeTypes: Record<string, number> };

/**
 * What a location still needs before anything posts for it, in words. Every location: the customer account
 * its properties are invoiced to (in the billing location), Nova's vendor there, and an expense account for
 * each type. The billing location also: the stock account for each type and Nova's own property (for what
 * Nova buys), and the income charge type for each type (for the invoices). The bank is optional: left
 * empty, Rent Manager uses the location's usual one.
 */
export function stillNeeds(x: RmSetup, isBilling: boolean): string[] {
  const out: string[] = [];
  const has = (v: unknown) => Number.isInteger(v);
  if (!has(x.customerId)) out.push('the customer account');
  if (!has(x.vendorId)) out.push('Nova’s vendor');
  const noGl = CATEGORIES.filter((c) => !has(x.gl?.[c]));
  if (noGl.length) out.push(`the expense account for ${list(noGl)}`);
  if (isBilling) {
    const noStock = CATEGORIES.filter((c) => !has(x.gl?.[`stock_${c}`]));
    if (noStock.length) out.push(`the stock account for ${list(noStock)}`);
    if (!has(x.gl?.nova_property)) out.push('Nova’s own property');
    const noCharge = CATEGORIES.filter((c) => !has(x.chargeTypes?.[c]));
    if (noCharge.length) out.push(`the charge type for ${list(noCharge)}`);
  }
  return out;
}

const list = (cs: Category[]) => {
  const w = cs.map((c) => CATEGORY_WORDS[c].toLowerCase());
  return w.length <= 2 ? w.join(' and ') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
};

/** The words that point at each type in an account's or a charge type's name. */
const HINTS: Record<Category, RegExp> = {
  flooring: /\b(floor|flooring|carpet|vinyl|lvp|tile)\b/i,
  door_locks: /\b(lock|locks|lockset|rekey|key|keys)\b/i,
  smoke_detectors: /\b(smoke|detector|detectors|alarm|co2?)\b/i,
  appliances: /\b(appliance|appliances|fridge|refrigerator|range|stove)\b/i,
};

/**
 * A choice to start from when nothing is picked yet: the only one whose name points at the type. When none
 * does, or more than one, nothing is suggested; a person picks. A suggestion is only a starting point: it is
 * saved only when the person saves the card.
 */
export function suggestFor(cat: Category, choices: Choice[], also?: RegExp): number | null {
  const hits = choices.filter((c) => HINTS[cat].test(c.name) && (!also || also.test(c.name)));
  return hits.length === 1 ? hits[0].id : null;
}

/** Nova's own vendor in a location, when exactly one vendor's name says so. */
export function suggestVendor(vendors: Choice[]): number | null {
  const hits = vendors.filter((v) => /\bnova\b/i.test(v.name));
  return hits.length === 1 ? hits[0].id : null;
}

/**
 * The names kept next to the numbers (so the page reads as words), taken from the lists the numbers were
 * checked against. A number not in its list is refused before this.
 */
export function labelsFor(x: RmSetup, c: Choices, customerName: string | null): Record<string, string> {
  const name = (l: Choice[], id: number | null | undefined) => (id == null ? null : l.find((v) => v.id === id)?.name ?? null);
  const out: Record<string, string> = {};
  const put = (k: string, v: string | null) => { if (v) out[k] = v; };
  put('customer', customerName);
  put('vendor', name(c.vendors, x.vendorId));
  put('bank', name(c.banks, x.bankId));
  for (const [k, id] of Object.entries(x.gl ?? {})) put(`gl:${k}`, k === 'nova_property' ? name(c.properties, id) : name(c.accounts, id));
  for (const [k, id] of Object.entries(x.chargeTypes ?? {})) put(`ct:${k}`, name(c.chargeTypes, id));
  return out;
}

/** The numbers that are not in their location's lists: each names what it was for. */
export function notInLocation(x: RmSetup, c: Choices): string[] {
  const bad: string[] = [];
  const has = (l: Choice[], id: number | null | undefined) => id == null || l.some((v) => v.id === id);
  if (!has(c.vendors, x.vendorId)) bad.push('the vendor');
  if (!has(c.banks, x.bankId)) bad.push('the bank');
  for (const [k, id] of Object.entries(x.gl ?? {})) {
    if (!has(k === 'nova_property' ? c.properties : c.accounts, id)) bad.push(k === 'nova_property' ? 'Nova’s own property' : `the account for ${k.replace(/^stock_/, 'stock of ').replace(/_/g, ' ')}`);
  }
  for (const [k, id] of Object.entries(x.chargeTypes ?? {})) if (!has(c.chargeTypes, id)) bad.push(`the charge type for ${k.replace(/_/g, ' ')}`);
  return bad;
}

/**
 * Rent Manager inventory items as choices for the catalog: only active ones (an inactive item can't be put on
 * a purchase order or an invoice), by name. Read from the billing location only.
 */
export function itemChoices(rows: any[]): Choice[] {
  return (rows ?? [])
    .filter((r) => r && r.IsActive !== false)
    .map((r) => ({ id: Number(r.InventoryItemID), name: String(r.Name ?? '').trim() }))
    .filter((c) => Number.isInteger(c.id) && c.id > 0 && c.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}
