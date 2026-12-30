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
export type Choices = { vendors: Choice[]; banks: Choice[]; accounts: Choice[]; chargeTypes: Choice[]; properties: Choice[];
  /** Billing location only: its active users, for the one a purchase order names as its requester. */
  users?: Choice[] };

/** A location's setup as saved: the numbers that are posted. */
export type RmSetup = { customerId: number | null; vendorId: number | null; bankId: number | null;
  gl: Record<string, number>; chargeTypes: Record<string, number>;
  /** Billing location only: the Rent Manager user its purchase orders name as requester (owner, Dec 29 2026). */
  poUserId?: number | null };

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
  put('po_user', name(c.users ?? [], x.poUserId));
  return out;
}

/** The numbers that are not in their location's lists: each names what it was for. */
export function notInLocation(x: RmSetup, c: Choices): string[] {
  const bad: string[] = [];
  const has = (l: Choice[], id: number | null | undefined) => id == null || l.some((v) => v.id === id);
  if (!has(c.vendors, x.vendorId)) bad.push('the vendor');
  if (!has(c.banks, x.bankId)) bad.push('the bank');
  if (c.users && !has(c.users, x.poUserId)) bad.push('the user on purchase orders');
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

/* ------------------------------------------------------------------ set once, found in each location */

/**
 * The accounts that are the same in every location (owner, Dec 23 2026: "set once, found in each location"):
 * Nova's vendor by its name and each item type's expense account by its number (6055, 6051, …). Each
 * location's own vendor and account are found in that location's Rent Manager by these, never carried from
 * another location: the number is Nova's chart of accounts, the id behind it is the location's own.
 */
export type Plan = { vendorName: string | null; expense: Partial<Record<Category, string>> };
export type Account = { id: number; ref: string; name: string };
/** What one location's Rent Manager holds for the plan: its vendor and accounts, and what it lacks. */
export type Found = { vendorId: number | null; gl: Partial<Record<Category, number>>; labels: Record<string, string>; missing: string[] };

const norm = (s: string | null | undefined) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const accountLabel = (a: { ref: string; name: string }) => [a.ref, a.name].filter(Boolean).join(' · ');

/** The plan looked up in one location's own lists: exact names and numbers only, one match each. */
export function findPlan(plan: Plan, lists: { vendors: Choice[]; accounts: Account[] }): Found {
  const out: Found = { vendorId: null, gl: {}, labels: {}, missing: [] };
  if (!plan.vendorName?.trim()) out.missing.push('Nova’s vendor isn’t set');
  else {
    const hits = lists.vendors.filter((v) => norm(v.name) === norm(plan.vendorName));
    if (hits.length === 1) { out.vendorId = hits[0].id; out.labels.vendor = hits[0].name; }
    else out.missing.push(hits.length ? `more than one vendor is named “${plan.vendorName}”` : `no vendor named “${plan.vendorName}”`);
  }
  for (const c of CATEGORIES) {
    const ref = String(plan.expense?.[c] ?? '').trim();
    if (!ref) { out.missing.push(`the ${CATEGORY_WORDS[c].toLowerCase()} account isn’t set`); continue; }
    const hits = lists.accounts.filter((a) => a.ref.trim() === ref);
    if (hits.length === 1) { out.gl[c] = hits[0].id; out.labels[`gl:${c}`] = accountLabel(hits[0]); }
    else out.missing.push(hits.length ? `more than one account ${ref}` : `no account ${ref} (${CATEGORY_WORDS[c].toLowerCase()})`);
  }
  return out;
}

/** What a location has saved that differs from what its Rent Manager holds now, in words. */
export function changedSince(saved: { vendorId: number | null; gl: Record<string, number>; labels: Record<string, string> }, found: Found): string[] {
  const out: string[] = [];
  if (found.vendorId != null && found.vendorId !== saved.vendorId) out.push(saved.vendorId == null ? 'Nova’s vendor found' : 'Nova’s vendor changed');
  for (const c of CATEGORIES) {
    const id = found.gl[c];
    if (id == null) continue;
    if (id !== saved.gl?.[c]) out.push(`${CATEGORY_WORDS[c].toLowerCase()} account ${saved.gl?.[c] == null ? 'found' : 'changed'}`);
    else if (found.labels[`gl:${c}`] && found.labels[`gl:${c}`] !== saved.labels?.[`gl:${c}`]) out.push(`${CATEGORY_WORDS[c].toLowerCase()} account renamed`);
  }
  if (found.vendorId != null && found.vendorId === saved.vendorId && found.labels.vendor !== saved.labels?.vendor) out.push('Nova’s vendor renamed');
  return out;
}

/**
 * The vendor's document as it is named on the bill: what it is, its number and who sent it ("Invoice 19227 from
 * Coastal Appliance Supply.pdf"), as the office's own copies read, never the name it happened to be uploaded under
 * ("Invoice 19227 (2).pdf" went to Rent Manager on Dec 29 2026). The extension stays the file's own.
 */
export function documentName(p: { doc_kind?: string | null; doc_number?: string | null; vendor_name?: string | null }, uploaded: string): string {
  const kinds: Record<string, string> = { sales_order: 'Sales order', bill: 'Bill', invoice: 'Invoice', receipt: 'Receipt', estimate: 'Estimate' };
  const ext = /\.[a-z0-9]{2,5}$/i.exec(uploaded ?? '')?.[0]?.toLowerCase() ?? '.pdf';
  const what = [kinds[p.doc_kind ?? ''] ?? 'Invoice', p.doc_number?.trim()].filter(Boolean).join(' ');
  const name = [what, p.vendor_name?.trim() ? `from ${p.vendor_name.trim()}` : ''].filter(Boolean).join(' ');
  return `${name.replace(/[^\w .,()&-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Document'}${ext}`;
}

/**
 * The lines of a purchase order's link to its bill: each line with the units it still has to bill (Quantity
 * less BilledQuantity, units not dollars), notes and lines billed already left out.
 */
export function linkDetails(lines: { PurchaseOrderDetailID: number; Quantity?: number | null; BilledQuantity?: number | null; IsNote?: boolean | null }[]) {
  return lines.filter((l) => !l.IsNote && Number(l.PurchaseOrderDetailID) > 0)
    .map((l) => ({ PurchaseOrderDetailID: Number(l.PurchaseOrderDetailID), BillingQuantity: Number(l.Quantity ?? 0) - Number(l.BilledQuantity ?? 0) }))
    .filter((d) => d.BillingQuantity > 0);
}

export type OrderStep = 'approve' | 'receive' | 'close';

/**
 * What a purchase order in Rent Manager still needs, in order (owner, Dec 29 2026: the portal creates it
 * approved, receives it when the appliances are scanned in, and it is closed once received and billed):
 * - approve: it is still Pending;
 * - receive: every appliance of the purchase is scanned in and the order is still Pending or Approved. Each
 *   scan has already saved its line's running total (receiptLines; stock goes in then, scan by scan), so
 *   Receive is sent with IgnoreQuantityReceivedUpdate: it marks the order Fulfilled with those counts and adds
 *   no stock a second time (tried, Dec 30 2026, docs/rent-manager-api.md);
 * - close: every line received and the order tied to this purchase's own bill (o.linked, read from the
 *   order's Bills list). Rent Manager never closes an order by itself.
 * A closed order needs nothing.
 */
export function orderSteps(po: { StatusMessage?: string | null; IsClosed?: boolean | null;
  PurchaseOrderDetails?: { Quantity?: number | null; QuantityReceived?: number | null; IsNote?: boolean | null }[] | null },
  o: { linked: boolean; allIn: boolean }): OrderStep[] {
  const status = String(po.StatusMessage ?? '').trim();
  if (po.IsClosed || /closed/i.test(status)) return [];
  const steps: OrderStep[] = [];
  const pending = status === 'Pending';
  if (pending) steps.push('approve');
  const lines = (po.PurchaseOrderDetails ?? []).filter((l) => !l.IsNote && Number(l.Quantity ?? 0) > 0);
  let received = lines.length > 0 && lines.every((l) => Number(l.QuantityReceived ?? 0) >= Number(l.Quantity ?? 0));
  // Still open once every line shows received (the scans saved the counts): Receive marks it Fulfilled.
  if (o.allIn && (pending || status === 'Approved')) { steps.push('receive'); received = true; }
  // Closed only once every appliance is scanned in too: an order received in Rent Manager before they came
  // (NS69, Dec 29 2026) stays open until they do (owner, Dec 30 2026).
  if (received && o.linked && o.allIn) steps.push('close');
  return steps;
}

/**
 * Scan by scan (owner, Dec 30 2026; tried on a test order, docs/rent-manager-api.md): what each order line
 * should show as received, from what has arrived. Saving a line's running total adds stock in Rent Manager at
 * once, for the difference only, and leaves the order Approved. Each wanted group (item and cost) fills its
 * order lines in their order, each up to its quantity. Only lines whose count goes up are returned, saved whole
 * as read: a count is never lowered here, since that would take stock back out.
 */
export function receiptLines(lines: OrderLine[], want: { InventoryItemID: number; Cost: number; received: number }[]): OrderLine[] {
  const cents = (d: unknown) => Math.round(Number(d ?? 0) * 100);
  const left = new Map<string, number>();
  for (const w of want) {
    const k = `${w.InventoryItemID}:${cents(w.Cost)}`;
    left.set(k, (left.get(k) ?? 0) + Math.max(0, Math.floor(w.received)));
  }
  const out: OrderLine[] = [];
  const sorted = [...lines].filter((l) => !l.IsNote && Number(l.Quantity ?? 0) > 0)
    .sort((a, b) => Number(a.SortOrder ?? 0) - Number(b.SortOrder ?? 0) || Number(a.PurchaseOrderDetailID ?? 0) - Number(b.PurchaseOrderDetailID ?? 0));
  for (const l of sorted) {
    const k = `${l.InventoryItemID}:${cents(l.Cost)}`;
    const n = Math.min(Number(l.Quantity), left.get(k) ?? 0);
    left.set(k, (left.get(k) ?? 0) - n);
    if (n > Number(l.QuantityReceived ?? 0)) out.push({ ...l, QuantityReceived: n });
  }
  return out;
}

export type OrderLine = { PurchaseOrderDetailID?: number; InventoryItemID: number; Quantity: number; Cost: number; Comment?: string | null;
  PropertyID: number; BilledQuantity?: number | null; QuantityReceived?: number | null; IsNote?: boolean | null; SortOrder?: number | null; [k: string]: unknown };

/**
 * An edited purchase's order lines in Rent Manager (owner, Dec 30 2026): each wanted line takes an old line of
 * the same item (the same cost first), which is saved whole as read with the new quantity, cost and comment;
 * a wanted line with none is added; old lines nothing took are deleted. A line's billed quantity is only ever
 * lowered here (Rent Manager warns when it is above the quantity); what is left to bill is linked to the bill
 * afterwards, with LinkToBill. Lines already right are left alone.
 */
export type WantedLine = { InventoryItemID: number; Quantity: number; Cost: number; Comment?: string | null; PropertyID: number };
export function planOrderLines(old: OrderLine[], want: WantedLine[]) {
  const pool = old.filter((l) => !l.IsNote && Number(l.PurchaseOrderDetailID) > 0);
  const used = new Set<number>();
  const take = (pick: (l: OrderLine) => boolean) => {
    const l = pool.find((o) => !used.has(Number(o.PurchaseOrderDetailID)) && pick(o));
    if (l) used.add(Number(l.PurchaseOrderDetailID));
    return l;
  };
  const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100);
  const save: OrderLine[] = [];
  want.forEach((w, i) => {
    const o = take((l) => l.InventoryItemID === w.InventoryItemID && cents(l.Cost) === cents(w.Cost)) ?? take((l) => l.InventoryItemID === w.InventoryItemID);
    if (!o) { save.push({ ...w, SortOrder: i + 1 }); return; }
    const billed = Math.min(Number(o.BilledQuantity ?? 0), w.Quantity);
    const same = Number(o.Quantity) === w.Quantity && cents(o.Cost) === cents(w.Cost) && (o.Comment ?? '') === (w.Comment ?? '')
      && Number(o.PropertyID) === w.PropertyID && billed === Number(o.BilledQuantity ?? 0);
    if (!same) save.push({ ...o, Quantity: w.Quantity, Cost: w.Cost, Comment: w.Comment, PropertyID: w.PropertyID, BilledQuantity: billed });
  });
  const remove = pool.filter((l) => !used.has(Number(l.PurchaseOrderDetailID))).map((l) => Number(l.PurchaseOrderDetailID));
  return { save, remove };
}

export type BillLine = { BillDetailID?: number; PropertyID: number; Amount: number; GLAccountID: number; Comment?: string | null; SortOrder: number; [k: string]: unknown };

/**
 * An edited purchase's bill lines: the bill is saved whole (a collection save replaces what it leaves out), so
 * each wanted line keeps the old line in its place (same SortOrder), as read, with the new amount, account and
 * comment; a new place is a new line; an old line left over is left out, which removes it.
 */
export function planBillLines(old: BillLine[], want: BillLine[], postDate: unknown): BillLine[] {
  return want.map((w) => {
    const o = old.find((l) => Number(l.SortOrder) === w.SortOrder);
    return o ? { ...o, PropertyID: w.PropertyID, Amount: w.Amount, GLAccountID: w.GLAccountID, Comment: w.Comment, SortOrder: w.SortOrder }
      : { ...w, PostDate: postDate };
  });
}
