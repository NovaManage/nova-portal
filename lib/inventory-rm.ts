/**
 * Inventory: writing Rent Manager (docs/inventory-plan.md 3.5). Server-only, called after the caller's own
 * permission check, with the service-role client for the ledger (inventory_rm_postings).
 *
 * - Nothing is written unless RM_ENABLE_POSTING is "true"; the client's `inventory` list allows only new
 *   purchase orders, bills and invoices (lib/rm-client.ts).
 * - Every ID is the location's own, from Setup (inventory_rm_map, confirmed by a person) or from that
 *   location's records; nothing is carried from one location to another.
 * - Each document is claimed in the ledger before it is written. One left "posting" or "unknown" (a write
 *   whose answer was lost) stops that document until it is checked: it is looked for in Rent Manager by its
 *   tag, never written twice. Before every write, the same look-alike search runs, so a document entered by
 *   hand, or written by a lost request, is adopted instead of doubled.
 * - The first document of each kind in each location waits after it is written ("waiting_check") until a
 *   person opens it in Rent Manager and says it is right; that kind and location then post freely.
 * - A closed period is never overridden: the document is marked, and posts when the period is reopened.
 */
import { RmError, rmConfigured, rmPostingEnabled, withRm, type RmClient } from '@/lib/rm-client';
import { todayNY } from '@/lib/dates';
import { fmtMoney } from '@/components/ui/format';
import { statementPdf, type StatementLine } from '@/lib/inventory-statement';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf } from '@/lib/property-foundation';
import { documentName, linkDetails, orderSteps, planBillLines, planOrderLines, receiptLines, type OrderStep } from '@/lib/inventory-rm-setup';

type Kind = 'purchase_order' | 'vendor_bill' | 'invoice' | 'location_bill' | 'attachment';
type Posting = { id: string; doc_key: string; kind: Kind; location_id: number; state: string; rm_id: number | null; rm_ref: string | null; tries: number };
export type PostResult = { posted: number; waiting: number; stopped: string[] };

const dollars = (c: number) => Math.round(c) / 100;
const CATEGORY: Record<string, string> = { flooring: 'Flooring', door_locks: 'Door locks', smoke_detectors: 'Smoke detectors', appliances: 'Appliances' };
const tagOf = (key: string) => `NP-${key.replace(/[^a-z0-9]/gi, '').slice(-10).toUpperCase()}`;

export function postingReady(): string | null {
  if (!rmConfigured()) return 'Rent Manager isn’t set up on the server.';
  if (!rmPostingEnabled()) return 'Posting to Rent Manager is switched off (RM_ENABLE_POSTING). Nothing was posted.';
  return null;
}

/* ------------------------------------------------------------ the ledger */

/** Claims a document for writing, or says why it can't be written now. */
async function claim(db: any, row: { doc_key: string; kind: Kind; location_id: number; purchase_id?: string; run_id?: string; bill_id?: string; amount_cents: number }):
  Promise<{ go: Posting } | { done: Posting } | { stop: string }> {
  const { data: was } = await db.from('inventory_rm_postings').select('*').eq('doc_key', row.doc_key).maybeSingle();
  if (was) {
    if (was.state === 'posted' || was.state === 'waiting_check') return { done: was };
    if (was.state === 'posting' || was.state === 'unknown') return { stop: `${row.doc_key} may already be in Rent Manager: check it again before posting.` };
    const { data: again } = await db.from('inventory_rm_postings').update({ state: 'posting', tries: was.tries + 1, claimed_at: new Date().toISOString(), error: null })
      .eq('id', was.id).in('state', ['failed', 'closed_period']).select('*').maybeSingle();
    return again ? { go: again } : { stop: `${row.doc_key} is being posted by another job.` };
  }
  // The first of its kind in this location waits for a person; while it waits, nothing more of that kind goes.
  const { data: firsts } = await db.from('inventory_rm_postings').select('state, checked_at').eq('kind', row.kind).eq('location_id', row.location_id)
    .in('state', ['posted', 'waiting_check']);
  if ((firsts ?? []).some((f: any) => f.state === 'waiting_check')) {
    return { stop: `The first ${row.kind.replace('_', ' ')} in location ${row.location_id} is waiting to be checked in Rent Manager.` };
  }
  const { data: made, error } = await db.from('inventory_rm_postings').insert({ ...row, state: 'posting', tries: 1 }).select('*').single();
  if (error) return /duplicate|unique/i.test(error.message) ? { stop: `${row.doc_key} is being posted by another job.` } : { stop: error.message };
  return { go: made };
}

async function settle(db: any, p: Posting, patch: Record<string, unknown>) {
  await db.from('inventory_rm_postings').update(patch).eq('id', p.id);
}

/** Writes one document, or adopts the one already there; the posting's final state is stored either way. */
async function write(db: any, rm: RmClient, p: Posting, o: {
  path: 'PurchaseOrders' | 'Bills' | 'Invoices'; body: any; idField: string; refField?: string;
  find: () => Promise<any | null>; payload: any;
}): Promise<{ id: number; ref: string | null } | null> {
  try {
    const found = await o.find();
    const row = found ?? (await rm.request('POST', o.path, { locationId: p.location_id, body: [o.body], scope: 'inventory' })).data?.[0];
    const id = Number(row?.[o.idField]);
    if (!Number.isFinite(id) || id <= 0) throw new RmError(`Rent Manager answered without the new ${o.path} number.`);
    const ref = o.refField ? String(row[o.refField] ?? id) : String(id);
    const { data: checked } = await db.from('inventory_rm_postings').select('id').eq('kind', p.kind).eq('location_id', p.location_id)
      .not('checked_at', 'is', null).limit(1);
    await settle(db, p, { state: checked?.length ? 'posted' : 'waiting_check', rm_id: id, rm_ref: ref, payload: o.payload, posted_at: new Date().toISOString(), error: null });
    return { id, ref };
  } catch (e: any) {
    const closed = e instanceof RmError && e.closedPeriod;
    // An answer lost on the way back may mean it was written: "unknown" until it is looked for.
    const lost = !(e instanceof RmError) || !e.status || e.status >= 500;
    await settle(db, p, { state: closed ? 'closed_period' : lost && !closed ? 'unknown' : 'failed', error: String(e?.message ?? e).slice(0, 500), payload: o.payload });
    return null;
  }
}

/**
 * A file on a bill already in Rent Manager: the vendor's document on its bill, the week's statement on a
 * location bill. Its own posting, so a refused upload never touches the bill; it is simply sent again with
 * the next Post (a second copy of a file is harmless, a bill twice is not). The first in each location waits
 * to be looked at, as the documents do.
 */
async function attach(db: any, rm: RmClient, row: { doc_key: string; location_id: number; billRmId: number; purchase_id?: string; run_id?: string; bill_id?: string },
  file: () => Promise<{ bytes: Uint8Array; name: string; type: string } | null>): Promise<'posted' | 'waiting' | string> {
  const { billRmId, ...keys } = row;
  const c = await claim(db, { ...keys, kind: 'attachment', amount_cents: 0 });
  if ('stop' in c) return c.stop;
  if ('done' in c) return c.done.state === 'waiting_check' ? 'waiting' : 'posted';
  try {
    const f = await file();
    if (!f) { await settle(db, c.go, { state: 'failed', error: 'There is no file to attach.' }); return 'There is no file to attach.'; }
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(f.bytes)], { type: f.type }), f.name.replace(/[^\w .,()-]/g, '').slice(0, 90) || 'document.pdf');
    await rm.request('POST', `Bills/${billRmId}/UploadAttachment`, { locationId: row.location_id, form, scope: 'inventory' });
    const { data: checked } = await db.from('inventory_rm_postings').select('id').eq('kind', 'attachment').eq('location_id', row.location_id)
      .not('checked_at', 'is', null).limit(1);
    await settle(db, c.go, { state: checked?.length ? 'posted' : 'waiting_check', rm_id: billRmId, rm_ref: f.name, payload: { file: f.name, bytes: f.bytes.length },
      posted_at: new Date().toISOString(), error: null });
    return checked?.length ? 'posted' : 'waiting';
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 500);
    await settle(db, c.go, { state: e instanceof RmError && e.closedPeriod ? 'closed_period' : 'failed', error: msg });
    return `The file wasn’t attached: ${msg}`;
  }
}

/* ------------------------------------------------------------ setup */

async function mapOf(db: any) {
  const [{ data: settings }, { data: maps }] = await Promise.all([
    db.from('inventory_settings').select('billing_location').maybeSingle(),
    db.from('inventory_rm_map').select('*'),
  ]);
  const billing = settings?.billing_location ?? null;
  return { billing, map: new Map<number, any>((maps ?? []).map((m: any) => [m.location_id, m])) };
}

/* ------------------------------------------------------------ a purchase */

/**
 * A purchase becomes, in the billing location, a purchase order (one line per piece price, at the landed
 * cost, as the office enters them) and the vendor's bill tied to it, paid from the bank or card chosen.
 */
export async function postPurchase(db: any, purchaseId: string): Promise<PostResult> {
  const out: PostResult = { posted: 0, waiting: 0, stopped: [] };
  const notReady = postingReady();
  if (notReady) return { ...out, stopped: [notReady] };
  const { billing, map } = await mapOf(db);
  const home = billing != null ? map.get(billing) : null;
  if (!home?.confirmed_at) return { ...out, stopped: ['Confirm the billing location’s Rent Manager accounts in Inventory setup first.'] };
  const { data: p } = await db.from('inventory_purchases').select('*').eq('id', purchaseId).maybeSingle();
  if (!p || p.status !== 'saved') return { ...out, stopped: ['That purchase isn’t saved.'] };
  const { data: lines } = await db.from('inventory_purchase_lines').select('*, inventory_items(name, category, rm_item_id)').eq('purchase_id', purchaseId).eq('stock', true).order('sort');
  const property = Number(home.gl?.nova_property);
  if (!Number.isInteger(property)) return { ...out, stopped: ['Set Nova’s own property in the billing location (Inventory setup).'] };
  // Rent Manager refuses a purchase order that names no requester ("Unable to find the specified request
  // user", Dec 23 2026): the billing location's own user, picked in Setup.
  if (!Number.isInteger(home.po_user_id)) return { ...out, stopped: ['Pick who purchase orders are requested by (Inventory setup › the billing location).'] };
  const missing = (lines ?? []).filter((l: any) => !l.inventory_items?.rm_item_id || !Number.isInteger(home.gl?.[`stock_${l.inventory_items.category}`]));
  if (missing.length) return { ...out, stopped: [`Set the Rent Manager item and stock account for: ${missing.map((l: any) => l.inventory_items?.name).join(', ')}.`] };

  return withRm(async (rm) => {
    // An edit made after it went to Rent Manager is carried there first.
    const update = await updatePosted(db, rm, purchaseId);
    out.stopped.push(...update.stopped);
    if (update.updated) out.posted += update.updated;
    let vendor = p.rm_vendor_id as number | null;
    if (!vendor) {
      const found = (await rm.request('GET', 'Vendors', { locationId: billing, query: { filters: `Name,eq,${p.vendor_name}`, fields: 'VendorID,Name' } })).data ?? [];
      if (found.length !== 1) return { ...out, stopped: [`Pick ${p.vendor_name}’s vendor in Rent Manager on the purchase (${found.length ? 'more than one matches' : 'none matches its name'}).`] };
      vendor = found[0].VendorID;
      await db.from('inventory_purchases').update({ rm_vendor_id: vendor }).eq('id', purchaseId);
    }
    const tag = tagOf(purchaseId);
    const details = orderLinesOf(lines ?? [], property);
    const po = await claim(db, { doc_key: `purchase:${purchaseId}:po`, kind: 'purchase_order', location_id: billing, purchase_id: purchaseId, amount_cents: p.total_cents });
    if ('stop' in po) return { ...out, stopped: [po.stop] };
    let poRow: { id: number; ref: string | null } | null = 'done' in po ? { id: po.done.rm_id!, ref: po.done.rm_ref } : null;
    if ('go' in po) {
      const body = { VendorID: vendor, RequestUserID: home.po_user_id, Description: `${p.doc_number ?? ''} ${tag}`.trim(), PurchaseOrderDetails: details };
      poRow = await write(db, rm, po.go, { path: 'PurchaseOrders', body, payload: body, idField: 'PurchaseOrderID', refField: 'PurchaseOrderNumber',
        find: async () => ((await rm.request('GET', 'PurchaseOrders', { locationId: billing, query: { filters: `VendorID,eq,${vendor};Description,ct,${tag}` } })).data ?? [])[0] ?? null });
      if (!poRow) return { ...out, stopped: ['The purchase order wasn’t posted: see Purchases.'] };
      out.posted++;
    }
    if ('done' in po && po.done.state === 'waiting_check') { out.waiting++; return out; }

    const bill = await claim(db, { doc_key: `purchase:${purchaseId}:bill`, kind: 'vendor_bill', location_id: billing, purchase_id: purchaseId, amount_cents: p.total_cents });
    if ('stop' in bill) return { ...out, stopped: [bill.stop] };
    if ('go' in bill) {
      // AccountType says the account is a vendor: without it Rent Manager refuses the bill ("Can't post to this
      // account type", Dec 29 2026), as payroll's bills have always sent it (lib/rm-post.ts).
      // Reference is the bill's invoice number in Rent Manager, where the office types the vendor's number
      // (Bill 13836 holds 18798); the portal's first bill went in without it (Dec 29 2026).
      // No PurchaseOrderID: Rent Manager ignores it on a bill (Dec 29 2026); the bill is tied to its order below.
      const body = { AccountID: vendor, AccountType: 'Vendor', ...(p.doc_number ? { Reference: String(p.doc_number).slice(0, 50) } : {}),
        TransactionDate: p.doc_date, PostDate: p.doc_date, DueDate: p.doc_date,
        Comment: `PO #${poRow!.ref} - ${p.doc_number ?? ''} ${tag}`.trim(), ...(p.pay_bank_id ? { BankID: p.pay_bank_id } : {}),
        BillDetails: billLinesOf(lines ?? [], property, home.gl) };
      const made = await write(db, rm, bill.go, { path: 'Bills', body, payload: body, idField: 'ID',
        find: async () => ((await rm.request('GET', 'Bills', { locationId: billing, query: { filters: `AccountID,eq,${vendor};Comment,ct,${tag}` } })).data ?? [])[0] ?? null });
      if (made) out.posted++; else { out.stopped.push('The vendor bill wasn’t posted: see Purchases.'); return out; }
    }
    const { data: billRow } = await db.from('inventory_rm_postings').select('rm_id').eq('doc_key', `purchase:${purchaseId}:bill`).maybeSingle();
    // The bill tied to its purchase order. Read first, so it is never sent twice; a refusal says so and leaves
    // the bill as it is, and the next Post tries again.
    if (billRow?.rm_id) {
      const refused = await linkBill(rm, billing, poRow!.id, billRow.rm_id);
      if (refused) out.stopped.push(refused);
    }
    // The vendor's document on its bill, as the office attaches it.
    if (billRow?.rm_id && p.document_id) {
      const r = await attach(db, rm, { doc_key: `purchase:${purchaseId}:document`, location_id: billing, billRmId: billRow.rm_id, purchase_id: purchaseId }, async () => {
        const { data: d } = await db.from('inventory_documents').select('file_path, file_name, mime').eq('id', p.document_id).maybeSingle();
        if (!d) return null;
        const { data: blob } = await db.storage.from('inventory-files').download(d.file_path);
        return blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), name: documentName(p, d.file_name), type: d.mime } : null;
      });
      if (r === 'posted') out.posted++; else if (r === 'waiting') out.waiting++; else out.stopped.push(r);
    }
    // The order approved, received once every appliance is in, closed once received and billed.
    const refused = await advanceOrder(db, rm, purchaseId);
    if (refused) out.stopped.push(refused);
    return out;
  }, { patient: true });
}

/** The purchase's order lines: one per piece price, at the landed cost, as the office enters them. */
function orderLinesOf(lines: any[], property: number) {
  return lines.flatMap((l: any) => [[l.hi_qty, l.hi_cents], [l.lo_qty, l.lo_cents]].filter(([q]) => q > 0).map(([q, c]) => ({
    PropertyID: property, InventoryItemID: l.inventory_items.rm_item_id as number, Quantity: q as number, Cost: dollars(c), Comment: l.inventory_items.name as string,
  })));
}

/** The purchase's bill lines: one per stock line, to the stock account for its item type. */
function billLinesOf(lines: any[], property: number, gl: any) {
  return lines.map((l: any, i: number) => ({ PropertyID: property, Amount: dollars(l.total_cents),
    GLAccountID: gl[`stock_${l.inventory_items.category}`] as number, Comment: l.inventory_items.name as string, SortOrder: i + 1 }));
}

const BILL_FIELDS = 'ID,ConcurrencyID,AccountID,AccountType,Reference,Comment,Amount,TransactionDate,PostDate,DueDate,BankID,DefaultBankOption,'
  + 'AvidInvoiceURL,PayeeAddress,EcheckEmail,UpdateDate,IsFullyAllocated,AmountAllocated,ReversalDate,BillDetails';
const ORDER_LINE_FIELDS = 'PurchaseOrderDetailID,ConcurrencyID,PropertyID,UnitID,JobID,InventoryItemID,IsInventory,Quantity,BilledQuantity,'
  + 'QuantityReceived,Cost,Comment,IsTaxable,IsNote,SortOrder,UpdateDate';

/**
 * A purchase edited after it went to Rent Manager (owner, Dec 30 2026), carried there: its postings marked
 * needs_update_at by the edit's save. Each is read first and cleared only once Rent Manager took the change.
 * - The order: while it is Pending or Approved and nothing on it is received, its lines are changed in place,
 *   added or deleted (planOrderLines), and what is left to bill is linked to the bill. Once received, Rent
 *   Manager locks it: it is left as it is and the page says so.
 * - The bill: while nothing is paid on it, saved whole as read (the collection save, with its ConcurrencyID)
 *   with the new invoice number, dates, bank and lines (planBillLines). Once paid, the edit was refused already.
 */
export async function updatePosted(db: any, rm: RmClient, purchaseId: string): Promise<{ updated: number; stopped: string[] }> {
  const out = { updated: 0, stopped: [] as string[] };
  const { data: rows } = await db.from('inventory_rm_postings').select('id, kind, rm_id, location_id, payload, needs_update_at')
    .eq('purchase_id', purchaseId).in('kind', ['purchase_order', 'vendor_bill']).not('rm_id', 'is', null);
  const po = (rows ?? []).find((r: any) => r.kind === 'purchase_order');
  const bill = (rows ?? []).find((r: any) => r.kind === 'vendor_bill');
  if (!po?.needs_update_at && !bill?.needs_update_at) return out;
  const { billing, map } = await mapOf(db);
  const home = billing != null ? map.get(billing) : null;
  const property = Number(home?.gl?.nova_property);
  const { data: p } = await db.from('inventory_purchases').select('*').eq('id', purchaseId).maybeSingle();
  const { data: lines } = await db.from('inventory_purchase_lines').select('*, inventory_items(name, category, rm_item_id)').eq('purchase_id', purchaseId).eq('stock', true).order('sort');
  if (!p || !home || !Number.isInteger(property)) return { ...out, stopped: ['The edit can’t go to Rent Manager: the billing location isn’t set up (Inventory setup).'] };
  const location = (po ?? bill).location_id as number;
  const done = (row: any, note: Record<string, unknown> = {}) => db.from('inventory_rm_postings')
    .update({ needs_update_at: null, error: null, payload: { ...(row.payload ?? {}), ...note, rm_updated_at: new Date().toISOString() } }).eq('id', row.id);
  const said = (e: any) => String(e?.message ?? e).slice(0, 300);

  if (po?.needs_update_at) {
    try {
      const order = ((await rm.request('GET', 'PurchaseOrders', { locationId: location, query: { filters: `PurchaseOrderID,eq,${po.rm_id}`,
        fields: 'PurchaseOrderID,PurchaseOrderNumber,StatusMessage,IsClosed,BillID' } })).data ?? [])[0];
      if (!order) throw new RmError(`purchase order ${po.rm_id} isn’t there`);
      const old = (await rm.request('GET', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: location, query: { fields: ORDER_LINE_FIELDS } })).data ?? [];
      const status = String(order.StatusMessage ?? '');
      const open = !order.IsClosed && (status === 'Pending' || status === 'Approved') && !(old as any[]).some((l) => Number(l.QuantityReceived ?? 0) > 0);
      if (!open) {
        await done(po, { rm_locked: status || 'locked' });
        out.stopped.push(status === 'Approved' && !order.IsClosed
          ? `Purchase order ${order.PurchaseOrderNumber ?? po.rm_id} has appliances received in Rent Manager already, which locks its lines: only the bill was changed.`
          : `Purchase order ${order.PurchaseOrderNumber ?? po.rm_id} is ${status.toLowerCase() || 'locked'} in Rent Manager, which locks it: only the bill was changed.`);
      } else {
        const plan = planOrderLines(old as any[], orderLinesOf(lines ?? [], property));
        if (plan.save.length) await rm.request('POST', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: location, body: plan.save, scope: 'inventory' });
        if (plan.remove.length) await rm.request('DELETE', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: location, query: { ids: plan.remove.join(',') }, scope: 'inventory' });
        // What is left to bill, linked to the purchase's own bill, when the order is tied to it.
        const now = (await rm.request('GET', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: location, query: { fields: ORDER_LINE_FIELDS } })).data ?? [];
        const linked = bill?.rm_id ? (await linkedBills(rm, location, order)).includes(bill.rm_id) : false;
        const rest = linkDetails(now as any[]);
        if (linked && rest.length) {
          await rm.request('POST', `PurchaseOrders/${po.rm_id}/LinkToBill`, { locationId: location, query: { billID: bill.rm_id }, body: { Details: rest }, scope: 'inventory' });
        }
        // Read back: the order must now hold the purchase's lines.
        const want = orderLinesOf(lines ?? [], property);
        const sum = (ls: any[]) => ls.filter((l) => !l.IsNote).reduce((t, l) => t + Math.round(Number(l.Quantity) * Number(l.Cost) * 100), 0);
        if (sum(now as any[]) !== sum(want)) throw new RmError(`it holds ${fmtCents(sum(now as any[]))} after the change, not ${fmtCents(sum(want))}`);
        await done(po);
        if (plan.save.length || plan.remove.length) out.updated++;
      }
    } catch (e: any) {
      await db.from('inventory_rm_postings').update({ error: `Not updated: ${said(e)}` }).eq('id', po.id);
      out.stopped.push(`Purchase order ${po.rm_id} wasn’t updated in Rent Manager: ${said(e)}`);
    }
  }

  if (bill?.needs_update_at) {
    try {
      const was = ((await rm.request('GET', 'Bills', { locationId: location, query: { filters: `ID,eq,${bill.rm_id}`, fields: BILL_FIELDS, embeds: 'BillDetails' } })).data ?? [])[0];
      if (!was) throw new RmError(`bill ${bill.rm_id} isn’t there`);
      if (was.ReversalDate) throw new RmError('it is reversed in Rent Manager');
      if (was.IsFullyAllocated || Number(was.AmountAllocated ?? 0) > 0) throw new RmError('something is paid on it in Rent Manager, so it can’t change from here');
      const { IsFullyAllocated, AmountAllocated, ReversalDate, ...record } = was;
      void IsFullyAllocated; void AmountAllocated; void ReversalDate;
      const body = { ...record, Reference: p.doc_number ? String(p.doc_number).slice(0, 50) : record.Reference,
        TransactionDate: p.doc_date, PostDate: p.doc_date, DueDate: p.doc_date, ...(p.pay_bank_id ? { BankID: p.pay_bank_id } : {}),
        BillDetails: planBillLines(was.BillDetails ?? [], billLinesOf(lines ?? [], property, home.gl), p.doc_date) };
      await rm.request('POST', 'Bills', { locationId: location, body: [body], scope: 'inventory' });
      const now = ((await rm.request('GET', 'Bills', { locationId: location, query: { filters: `ID,eq,${bill.rm_id}`, fields: 'ID,Amount' } })).data ?? [])[0];
      if (Math.round(Number(now?.Amount) * 100) !== p.total_cents) throw new RmError(`it comes to ${fmtCents(Math.round(Number(now?.Amount) * 100))} after the change, not ${fmtCents(p.total_cents)}`);
      await db.from('inventory_rm_postings').update({ amount_cents: p.total_cents }).eq('id', bill.id);
      await done(bill);
      out.updated++;
    } catch (e: any) {
      await db.from('inventory_rm_postings').update({ error: `Not updated: ${said(e)}` }).eq('id', bill.id);
      out.stopped.push(`Bill ${bill.rm_id} wasn’t updated in Rent Manager: ${said(e)}`);
    }
  }
  return out;
}

const fmtCents = (c: number) => fmtMoney(c / 100);

const STEP_SAID: Record<OrderStep, string> = { approve: 'approved', receive: 'received', close: 'closed' };

/**
 * Moves a purchase's order on in Rent Manager: approve; then, while it is Approved, each line's count of what
 * has arrived (receiptLines); then receive and close (orderSteps), each sent only when the
 * order, read first, still needs it, so nothing is sent twice. Only once a person has checked the order (and,
 * to close it, the bill) in Rent Manager. Each step is noted on the order's posting (payload.rm_steps).
 * Returns why it stopped, or null.
 */
export async function advanceOrder(db: any, rm: RmClient, purchaseId: string): Promise<string | null> {
  const { data: rows } = await db.from('inventory_rm_postings').select('id, kind, state, rm_id, location_id, payload')
    .eq('purchase_id', purchaseId).in('kind', ['purchase_order', 'vendor_bill']);
  const po = (rows ?? []).find((r: any) => r.kind === 'purchase_order');
  if (!po || po.state !== 'posted' || !po.rm_id || po.payload?.rm_closed_at) return null;
  const bill = (rows ?? []).find((r: any) => r.kind === 'vendor_bill' && r.state === 'posted' && r.rm_id);
  const { data: open } = await db.from('inventory_pieces').select('id, inventory_purchase_lines!inner(purchase_id)')
    .eq('inventory_purchase_lines.purchase_id', purchaseId).eq('status', 'ordered').limit(1);
  const allIn = !open?.length;
  let step: OrderStep | 'count' | null = null;
  try {
    const order = ((await rm.request('GET', 'PurchaseOrders', { locationId: po.location_id, query: { filters: `PurchaseOrderID,eq,${po.rm_id}`,
      fields: 'PurchaseOrderID,PurchaseOrderNumber,StatusMessage,IsClosed,BillID,PurchaseOrderDetails', embeds: 'PurchaseOrderDetails' } })).data ?? [])[0];
    if (!order) return `Purchase order ${po.rm_id} isn’t in Rent Manager.`;
    const done: Record<string, string> = {};
    let status = String(order.StatusMessage ?? '').trim();
    const closed = order.IsClosed || /closed/i.test(status);
    // Approved first: Rent Manager counts a receipt only on an Approved order.
    if (!closed && status === 'Pending') {
      step = 'approve';
      await rm.request('POST', `PurchaseOrders/${po.rm_id}/Approve`, { locationId: po.location_id, body: {}, scope: 'inventory' });
      done.approve = new Date().toISOString();
      status = 'Approved';
    }
    // Scan by scan (owner, Dec 30 2026): each line saved whole with its running total received, so Rent
    // Manager's stock grows with each appliance scanned in (for the difference only), and the order stays open.
    let details = order.PurchaseOrderDetails ?? [];
    if (!closed && status === 'Approved') {
      step = 'count';
      const old = (await rm.request('GET', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: po.location_id, query: { fields: ORDER_LINE_FIELDS } })).data ?? [];
      const save = receiptLines(old as any[], await arrived(db, purchaseId, allIn));
      if (save.length) {
        await rm.request('POST', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: po.location_id, body: save, scope: 'inventory' });
        done.counted = new Date().toISOString();
        details = (await rm.request('GET', `PurchaseOrders/${po.rm_id}/PurchaseOrderDetails`, { locationId: po.location_id, query: { fields: ORDER_LINE_FIELDS } })).data ?? [];
      } else details = old;
    }
    step = null;
    const linked = bill?.rm_id ? (await linkedBills(rm, po.location_id, order)).includes(bill.rm_id) : false;
    const steps = orderSteps({ ...order, StatusMessage: status, PurchaseOrderDetails: details }, { linked, allIn });
    for (step of steps) {
      // Receive keeps the counts the scans saved (IgnoreQuantityReceivedUpdate), so no stock goes in twice;
      // an empty body would receive every line in full. Close takes no body.
      await rm.request('POST', `PurchaseOrders/${po.rm_id}/${step === 'approve' ? 'Approve' : step === 'receive' ? 'Receive' : 'Close'}`,
        { locationId: po.location_id, ...(step === 'close' ? {} : { body: step === 'receive' ? { IgnoreQuantityReceivedUpdate: true } : {} }), scope: 'inventory' });
      done[step] = new Date().toISOString();
    }
    const nowClosed = steps.includes('close') || closed;
    if (!Object.keys(done).length && !nowClosed) return null;
    const payload = { ...(po.payload ?? {}), rm_steps: { ...(po.payload?.rm_steps ?? {}), ...done },
      ...(nowClosed ? { rm_closed_at: done.close ?? new Date().toISOString() } : {}) };
    await db.from('inventory_rm_postings').update({ payload }).eq('id', po.id);
    return null;
  } catch (e: any) {
    const what = step === 'count' ? 'didn’t take the appliances scanned in' : step ? `wasn’t ${STEP_SAID[step]}` : 'couldn’t be read';
    return `Purchase order ${po.rm_id} ${what} in Rent Manager: ${String(e?.message ?? e).slice(0, 300)}`;
  }
}

/**
 * What of the purchase has arrived, per Rent Manager item and cost (as its order lines were made, orderLinesOf):
 * appliances by their scans (status no longer 'ordered'), filling the dearer cost first; other stock in full,
 * since it is counted in stock when the purchase is saved. Once everything is in, every line in full.
 */
async function arrived(db: any, purchaseId: string, allIn: boolean) {
  const [{ data: lines }, { data: pieces }] = await Promise.all([
    db.from('inventory_purchase_lines').select('id, hi_qty, hi_cents, lo_qty, lo_cents, inventory_items(rm_item_id, tracked)').eq('purchase_id', purchaseId).eq('stock', true),
    db.from('inventory_pieces').select('purchase_line_id, status, inventory_purchase_lines!inner(purchase_id)').eq('inventory_purchase_lines.purchase_id', purchaseId).neq('status', 'ordered'),
  ]);
  const came = new Map<string, number>();
  for (const pc of pieces ?? []) came.set(pc.purchase_line_id, (came.get(pc.purchase_line_id) ?? 0) + 1);
  return (lines ?? []).flatMap((l: any) => {
    const item = Number(l.inventory_items?.rm_item_id);
    let n = allIn || !l.inventory_items?.tracked ? Number(l.hi_qty ?? 0) + Number(l.lo_qty ?? 0) : came.get(l.id) ?? 0;
    const hi = Math.min(n, Number(l.hi_qty ?? 0)); n -= hi;
    return [{ InventoryItemID: item, Cost: dollars(l.hi_cents ?? 0), received: hi }, { InventoryItemID: item, Cost: dollars(l.lo_cents ?? 0), received: Math.min(n, Number(l.lo_qty ?? 0)) }]
      .filter((w) => w.received > 0);
  });
}

/**
 * Right after a scan, the purchase's order in Rent Manager takes it (best effort: the watch tries again every
 * two hours). Only with posting switched on, and only for a purchase whose order is in Rent Manager.
 */
export async function advanceAfterScan(db: any, pieceId: string): Promise<void> {
  if (postingReady()) return;
  const { data } = await db.from('inventory_pieces').select('inventory_purchase_lines(purchase_id)').eq('id', pieceId).maybeSingle();
  const purchaseId = data?.inventory_purchase_lines?.purchase_id;
  if (!purchaseId) return;
  const { data: po } = await db.from('inventory_rm_postings').select('id').eq('purchase_id', purchaseId).eq('kind', 'purchase_order').eq('state', 'posted').limit(1);
  if (!po?.length) return;
  await withRm((rm) => advanceOrder(db, rm, purchaseId), { patient: true }).catch(() => null);
}

/**
 * The watch's part (every two hours): each order not yet closed is moved on, so an order is received soon
 * after its last appliance is scanned in. Only with posting switched on.
 */
export async function advanceOrders(db: any, rmOpts: Parameters<typeof withRm>[1] = {}): Promise<{ moved: number; stopped: string[] }> {
  const out = { moved: 0, stopped: [] as string[] };
  if (postingReady()) return out;
  const { data: pos } = await db.from('inventory_rm_postings').select('purchase_id, payload').eq('kind', 'purchase_order').eq('state', 'posted')
    .not('purchase_id', 'is', null).order('posted_at', { ascending: false }).limit(200);
  const open = (pos ?? []).filter((p: any) => !p.payload?.rm_closed_at);
  if (!open.length) return out;
  await withRm(async (rm) => {
    for (const p of open) {
      const refused = await advanceOrder(db, rm, p.purchase_id);
      if (refused) out.stopped.push(refused); else out.moved++;
    }
  }, rmOpts);
  return out;
}

/**
 * The bills an order is linked to. `PurchaseOrders/{id}/Bills` is the list Rent Manager keeps (an order can
 * have several bills; the order's own BillID is deprecated since Sept 1 2024). It answers 500 when there is
 * none, so a refusal counts as none; the old BillID is still taken when it names one.
 */
async function linkedBills(rm: RmClient, location: number, po: { PurchaseOrderID: number; BillID?: number | null }): Promise<number[]> {
  const listed = await rm.request('GET', `PurchaseOrders/${po.PurchaseOrderID}/Bills`, { locationId: location, query: { fields: 'ID' } })
    .then((r) => ((r.data ?? []) as any[]).map((b) => Number(b.ID)).filter((n) => n > 0)).catch(() => [] as number[]);
  const old = Number(po.BillID);
  return [...new Set([...listed, ...(old > 0 ? [old] : [])])];
}

/**
 * Ties a vendor bill to its purchase order: `LinkToBill` on the order, the bill in the query string, each
 * order line with the units it still has to bill (docs/rent-manager-api.md). The order is read first: already
 * tied to this bill, nothing is sent; tied to another, it stops and says so. Returns why it didn't link, or null.
 */
async function linkBill(rm: RmClient, location: number, poId: number, billId: number): Promise<string | null> {
  try {
    const po = ((await rm.request('GET', 'PurchaseOrders', { locationId: location,
      query: { filters: `PurchaseOrderID,eq,${poId}`, fields: 'PurchaseOrderID,PurchaseOrderNumber,BillID,PurchaseOrderDetails', embeds: 'PurchaseOrderDetails' } })).data ?? [])[0];
    if (!po) return `Purchase order ${poId} isn’t in Rent Manager: tie bill ${billId} to its order there.`;
    const linked = await linkedBills(rm, location, po);
    if (linked.includes(billId)) return null;
    if (linked.length) return `Purchase order ${po.PurchaseOrderNumber ?? poId} is already tied to bill ${linked.join(', ')} in Rent Manager, not to bill ${billId}: check it there.`;
    const Details = linkDetails(po.PurchaseOrderDetails ?? []);
    if (!Details.length) return `Purchase order ${po.PurchaseOrderNumber ?? poId} has nothing left to bill: tie bill ${billId} to it in Rent Manager.`;
    await rm.request('POST', `PurchaseOrders/${poId}/LinkToBill`, { locationId: location, query: { billID: billId }, body: { Details }, scope: 'inventory' });
    return null;
  } catch (e: any) {
    return `Bill ${billId} wasn’t tied to its purchase order: ${String(e?.message ?? e).slice(0, 300)}`;
  }
}

/* ------------------------------------------------------------ the weekly run */

/**
 * Each bill of the run: a Nova South invoice to the portfolio's customer account (one line per unit and price,
 * with the item, quantity, unit cost and markup, the unit in the comment), then a bill in the property's own
 * location from Nova Realty Management, one detail per unit on the unit, to that location's expense account
 * for the item type, its comment naming the invoice. A person prints the check; ePay makes the deposit.
 */
export async function postRun(db: any, runId: string): Promise<PostResult> {
  const out: PostResult = { posted: 0, waiting: 0, stopped: [] };
  const notReady = postingReady();
  if (notReady) return { ...out, stopped: [notReady] };
  const { billing, map } = await mapOf(db);
  const home = billing != null ? map.get(billing) : null;
  if (!home?.confirmed_at) return { ...out, stopped: ['Confirm the billing location’s Rent Manager accounts in Inventory setup first.'] };
  const { data: run } = await db.from('inventory_runs').select('*').eq('id', runId).maybeSingle();
  if (!run || !['prepared', 'posting', 'stopped'].includes(run.status)) return { ...out, stopped: ['That run isn’t waiting to be posted.'] };
  await db.from('inventory_runs').update({ status: 'posting' }).eq('id', runId);
  const [{ data: bills }, { data: lines }, { data: items }] = await Promise.all([
    db.from('inventory_run_bills').select('*').eq('run_id', runId).eq('kind', 'bill').order('location_id').order('category').order('part'),
    db.from('inventory_run_lines').select('*').eq('run_id', runId).order('sort'),
    db.from('inventory_items').select('id, name'),
  ]);
  const unitIds = [...new Set((lines ?? []).map((l: any) => l.unit_id).filter(Boolean))];
  const propIds = [...new Set((lines ?? []).map((l: any) => l.property_id).filter(Boolean))];
  const [{ data: units }, foundation] = await Promise.all([
    unitIds.length ? db.from('inventory_units').select('id, rm_unit_id').in('id', unitIds) : Promise.resolve({ data: [] }),
    loadPropertyFoundation(db),
  ]);
  // Who made each entry and when, for the statements.
  const moveIds = [...new Set((lines ?? []).flatMap((l: any) => l.move_ids ?? []))];
  const moves: any[] = [];
  for (let i = 0; i < moveIds.length; i += 200) {
    const { data } = await db.from('inventory_moves').select('id, kind, qty, at, by, note').in('id', moveIds.slice(i, i + 200));
    moves.push(...(data ?? []));
  }
  const { data: people } = moves.length ? await db.from('profiles').select('id, full_name').in('id', [...new Set(moves.map((m) => m.by))]) : { data: [] };
  const personName = new Map((people ?? []).map((x: any) => [x.id, x.full_name ?? 'Someone']));
  const moveById = new Map(moves.map((m) => [m.id, m]));
  const WHAT: Record<string, (q: number) => string> = { take: (q) => `Took ${Math.abs(q)}`, return: (q) => `Brought back ${Math.abs(q)}`,
    install: () => 'Installed', move: () => 'Moved here', planned: () => 'Billed to its planned unit before it is installed',
    damage: () => 'Marked damaged', vendor_return: () => 'Returned to the vendor' };
  const statementLines = (mine: any[]): StatementLine[] => mine.map((l) => ({ unit: l.unit_label, item: String(itemName.get(l.item_id) ?? ''), qty: l.qty,
    unitCents: l.unit_cents, markupCents: l.markup_cents,
    entries: (l.move_ids ?? []).map((id: string) => moveById.get(id)).filter(Boolean).map((m: any) => ({ at: m.at, who: personName.get(m.by) ?? 'Someone',
      what: (WHAT[m.kind] ?? (() => m.kind))(m.qty), note: m.note })) }));
  const rmUnit = new Map((units ?? []).map((u: any) => [u.id, u.rm_unit_id]));
  // Each line's property's Rent Manager PropertyID, from the one property foundation.
  const rmProp = new Map(propIds.map((id: any) => [id, nodeOf(foundation, id)?.rmPropertyId ?? null]));
  const itemName = new Map((items ?? []).map((i: any) => [i.id, i.name]));
  const today = todayNY();
  // A run made now names the day it billed up to; a Monday run its week.
  const week = run.kind === 'now' ? `billed ${run.week_end}` : `week of ${run.week_start}`;

  await withRm(async (rm) => {
    for (const b of bills ?? []) {
      const where = map.get(b.location_id);
      const gl = where?.gl?.[b.category];
      const charge = home.charge_types?.[b.category];
      const label = `Inventory · ${CATEGORY[b.category]} · ${week}${b.parts > 1 ? ` · ${b.part} of ${b.parts}` : ''}`;
      if (!where?.confirmed_at || !where.vendor_id || !Number.isInteger(gl) || !Number.isInteger(charge)) {
        out.stopped.push(`${label}: confirm location ${b.location_id}’s accounts (vendor, ${CATEGORY[b.category]} expense) and the income charge type in Inventory setup.`);
        continue;
      }
      const mine = (lines ?? []).filter((l: any) => l.bill_id === b.id);
      const tag = tagOf(b.id);

      const inv = await claim(db, { doc_key: `run:${runId}:invoice:${b.id}`, kind: 'invoice', location_id: billing, run_id: runId, bill_id: b.id, amount_cents: b.total_cents });
      if ('stop' in inv) { out.stopped.push(`${label}: ${inv.stop}`); continue; }
      let invoice: { id: number; ref: string | null } | null = 'done' in inv ? { id: inv.done.rm_id!, ref: inv.done.rm_ref } : null;
      if ('go' in inv) {
        const body = { AccountID: b.customer_id, AccountType: 'Customer', InvoiceDate: today, DueDate: today, Comment: `${label} ${tag}`,
          InvoiceDetails: mine.map((l: any) => ({ InventoryItemID: l.rm_item_id, Quantity: l.qty, UnitCost: dollars(l.unit_cents), Markup: dollars(l.markup_cents),
            ChargeTypeID: charge, Comment: `${itemName.get(l.item_id) ?? ''} ${l.unit_label}`.trim() })) };
        invoice = await write(db, rm, inv.go, { path: 'Invoices', body, payload: body, idField: 'InvoiceID',
          find: async () => ((await rm.request('GET', 'Invoices', { locationId: billing, query: { filters: `AccountID,eq,${b.customer_id};Comment,ct,${tag}` } })).data ?? [])[0] ?? null });
        if (!invoice) { out.stopped.push(`${label}: the invoice wasn’t posted.`); continue; }
        out.posted++;
      }
      if ('done' in inv && inv.done.state === 'waiting_check') { out.waiting++; continue; }

      const lb = await claim(db, { doc_key: `run:${runId}:bill:${b.id}`, kind: 'location_bill', location_id: b.location_id, run_id: runId, bill_id: b.id, amount_cents: b.total_cents });
      if ('stop' in lb) { out.stopped.push(`${label}: ${lb.stop}`); continue; }
      if ('go' in lb) {
        const body = { AccountID: where.vendor_id, AccountType: 'Vendor', TransactionDate: today, PostDate: today, DueDate: today, ...(where.bank_id ? { BankID: where.bank_id } : {}),
          Comment: `${label} · Nova South invoice ${invoice!.ref ?? invoice!.id} ${tag}`,
          BillDetails: mine.map((l: any, i: number) => ({ PropertyID: rmProp.get(l.property_id), ...(l.unit_id ? { UnitID: rmUnit.get(l.unit_id) } : {}),
            Amount: dollars(l.qty * (l.unit_cents + l.markup_cents)), GLAccountID: gl, Comment: `${itemName.get(l.item_id) ?? ''} ${l.unit_label} × ${l.qty}`.trim(), SortOrder: i + 1 })) };
        const made = await write(db, rm, lb.go, { path: 'Bills', body, payload: body, idField: 'ID',
          find: async () => ((await rm.request('GET', 'Bills', { locationId: b.location_id, query: { filters: `AccountID,eq,${where.vendor_id};Comment,ct,${tag}` } })).data ?? [])[0] ?? null });
        if (made) out.posted++; else { out.stopped.push(`${label}: the bill in location ${b.location_id} wasn’t posted.`); continue; }
      }
      // The week's statement on the location's bill: each unit's line and the entries behind it.
      const { data: lbRow } = await db.from('inventory_rm_postings').select('rm_id').eq('doc_key', `run:${runId}:bill:${b.id}`).maybeSingle();
      if (lbRow?.rm_id) {
        const r = await attach(db, rm, { doc_key: `run:${runId}:statement:${b.id}`, location_id: b.location_id, billRmId: lbRow.rm_id, run_id: runId, bill_id: b.id },
          async () => ({ bytes: await statementPdf({ title: label, location: where.location_name, invoiceRef: invoice?.ref ?? null, totalCents: b.total_cents,
            lines: statementLines(mine) }), name: `Inventory statement ${run.kind === 'now' ? run.week_end : run.week_start} ${CATEGORY[b.category]}${b.parts > 1 ? ` ${b.part} of ${b.parts}` : ''}.pdf`,
            type: 'application/pdf' }));
        if (r === 'posted') out.posted++; else if (r === 'waiting') out.waiting++; else out.stopped.push(`${label}: ${r}`);
      }
    }
  }, { patient: true });

  // The run is posted when its invoices and bills are; a statement still to attach is said on its own line.
  const { data: left } = await db.from('inventory_rm_postings').select('state').eq('run_id', runId).neq('kind', 'attachment');
  const allPosted = (left ?? []).length === (bills ?? []).length * 2 && (left ?? []).every((r: any) => r.state === 'posted');
  await db.from('inventory_runs').update(allPosted ? { status: 'posted', posted_at: new Date().toISOString() } : { status: 'stopped' }).eq('id', runId);
  return out;
}

/**
 * A posting whose answer was lost ("unknown" or stuck "posting"): looked for in Rent Manager by its tag. Found,
 * it is adopted; not found, it can be posted again.
 */
export async function checkPosting(db: any, postingId: string): Promise<{ found: boolean; error?: string }> {
  const { data: p } = await db.from('inventory_rm_postings').select('*').eq('id', postingId).maybeSingle();
  if (!p) return { found: false, error: 'That posting isn’t here.' };
  if (p.kind === 'attachment') return { found: false, error: 'A file is simply sent again: press Post on its run or purchase.' };
  const path = p.kind === 'purchase_order' ? 'PurchaseOrders' : p.kind === 'invoice' ? 'Invoices' : 'Bills';
  const field = p.kind === 'purchase_order' ? 'Description' : 'Comment';
  const tag = tagOf(p.kind === 'purchase_order' || p.kind === 'vendor_bill' ? p.purchase_id : p.bill_id);
  const rows = await withRm(async (rm) => (await rm.request('GET', path, { locationId: p.location_id, query: { filters: `${field},ct,${tag}` } })).data ?? []);
  const row = rows[0];
  if (row) {
    const id = Number(row.PurchaseOrderID ?? row.InvoiceID ?? row.ID);
    await db.from('inventory_rm_postings').update({ state: 'posted', rm_id: id, rm_ref: String(row.PurchaseOrderNumber ?? id), error: null,
      posted_at: p.posted_at ?? new Date().toISOString() }).eq('id', postingId);
    return { found: true };
  }
  await db.from('inventory_rm_postings').update({ state: 'failed', error: 'Not found in Rent Manager: it can be posted again.' }).eq('id', postingId);
  return { found: false };
}

/**
 * Before a purchase is edited or deleted: each of its postings whose answer was lost is looked for in Rent
 * Manager (read only). Found, it is adopted and the purchase stays as it is; not found, it can go. Null when
 * every one was settled, else why the purchase can't change yet.
 */
export async function settleLostPostings(db: any, purchaseId: string): Promise<string | null> {
  const { data: lost } = await db.from('inventory_rm_postings').select('id').eq('purchase_id', purchaseId).in('state', ['posting', 'unknown']);
  if (!lost?.length) return null;
  if (!rmConfigured()) return 'It may be in Rent Manager, and Rent Manager can’t be read from here to check.';
  for (const p of lost) {
    const r = await checkPosting(db, p.id);
    if (r.error) return r.error;
    if (r.found) return 'It is in Rent Manager after all (found just now). Change it there, or void it there and then here.';
  }
  return null;
}
