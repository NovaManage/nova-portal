/**
 * Inventory › Setup › Rent Manager (owner, Dec 2026: "simplify the Rent Manager setup"): what a location
 * still needs before it is ready, the suggestions offered when nothing is picked, the names kept next to
 * the numbers, and that a number not in its own location's lists is caught. Also that the settings are
 * saved with an update, never an upsert (an upsert needs an insert policy the settings don't have).
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../lib/inventory-rm-setup.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const gl = { flooring: 11, door_locks: 12, smoke_detectors: 13, appliances: 14 };
const full: S.RmSetup = { customerId: 5, vendorId: 7, bankId: null, gl, chargeTypes: {} };

check('a location with a customer, the vendor and four expense accounts is ready; the bank is optional', () => {
  assert.deepEqual(S.stillNeeds(full, false), []);
});
check('what is missing is said in words', () => {
  const n = S.stillNeeds({ customerId: null, vendorId: null, bankId: null, gl: { flooring: 1 }, chargeTypes: {} }, false);
  assert.deepEqual(n, ['the customer account', 'Nova’s vendor', 'the expense account for door locks, smoke detectors and appliances']);
});
check('zero is a value, not an absence; a missing key is an absence', () => {
  assert.deepEqual(S.stillNeeds({ ...full, gl: { ...gl, flooring: 0 } }, false), []);
});
check('the billing location also needs stock accounts, Nova’s property and the charge types', () => {
  const n = S.stillNeeds(full, true);
  assert.equal(n.length, 3);
  assert.match(n[0], /stock account for flooring, door locks/);
  assert.equal(n[1], 'Nova’s own property');
  assert.match(n[2], /charge type/);
  const ready = { ...full, gl: { ...gl, stock_flooring: 1, stock_door_locks: 2, stock_smoke_detectors: 3, stock_appliances: 4, nova_property: 9 },
    chargeTypes: { flooring: 1, door_locks: 2, smoke_detectors: 3, appliances: 4 } };
  assert.deepEqual(S.stillNeeds(ready, true), []);
});

const accounts: S.Choice[] = [
  { id: 1, name: '5100 · Flooring Expense' }, { id: 2, name: '5110 · Locks & Keys' }, { id: 3, name: '5120 · Smoke Detectors' },
  { id: 4, name: '5130 · Appliance Repair' }, { id: 5, name: '5131 · Appliance Replacement' }, { id: 6, name: '1400 · Flooring Inventory' },
];
check('a suggestion only where exactly one name points at the type', () => {
  assert.equal(S.suggestFor('door_locks', accounts), 2);
  assert.equal(S.suggestFor('smoke_detectors', accounts), 3);
  assert.equal(S.suggestFor('appliances', accounts), null, 'two appliance accounts: a person picks');
  assert.equal(S.suggestFor('flooring', accounts), null, 'expense and inventory both say flooring');
  assert.equal(S.suggestFor('flooring', accounts, /expense/i), 1, 'narrowed to expense accounts it is one');
  assert.equal(S.suggestFor('flooring', []), null);
});
check('Nova’s vendor is suggested only when one vendor’s name says Nova', () => {
  assert.equal(S.suggestVendor([{ id: 1, name: 'Acme Supply' }, { id: 2, name: 'Nova Realty Management' }]), 2);
  assert.equal(S.suggestVendor([{ id: 1, name: 'Nova One' }, { id: 2, name: 'Nova Two' }]), null);
  assert.equal(S.suggestVendor([{ id: 1, name: 'Novak Plumbing' }]), null, 'a word, not a part of one');
});

const choices: S.Choices = { vendors: [{ id: 7, name: 'Nova Realty Management' }], banks: [{ id: 3, name: 'Operating' }], accounts,
  chargeTypes: [{ id: 40, name: 'Flooring' }], properties: [{ id: 9, name: 'Nova Office' }] };
check('a number not in its own location’s lists is caught, naming what it was for', () => {
  assert.deepEqual(S.notInLocation({ customerId: 5, vendorId: 7, bankId: 3, gl: { flooring: 1, nova_property: 9 }, chargeTypes: { flooring: 40 } }, choices), []);
  const bad = S.notInLocation({ customerId: 5, vendorId: 8, bankId: 4, gl: { flooring: 99, stock_appliances: 98, nova_property: 1 }, chargeTypes: { door_locks: 41 } }, choices);
  assert.deepEqual(bad, ['the vendor', 'the bank', 'the account for flooring', 'the account for stock of appliances', 'Nova’s own property', 'the charge type for door locks']);
});
check('the names kept are the ones from the lists the numbers were checked against', () => {
  const l = S.labelsFor({ customerId: 5, vendorId: 7, bankId: null, gl: { door_locks: 2, nova_property: 9 }, chargeTypes: { flooring: 40 } }, choices, 'Portfolio A');
  assert.deepEqual(l, { customer: 'Portfolio A', vendor: 'Nova Realty Management', 'gl:door_locks': '5110 · Locks & Keys', 'gl:nova_property': 'Nova Office', 'ct:flooring': 'Flooring' });
});
check('the user named on purchase orders is checked against the billing location’s own users, and its name kept (Dec 29 2026)', () => {
  const billing: S.Choices = { ...choices, users: [{ id: 92, name: 'Portal user' }] };
  assert.deepEqual(S.notInLocation({ customerId: 5, vendorId: 7, bankId: 3, gl: {}, chargeTypes: {}, poUserId: 92 }, billing), []);
  assert.deepEqual(S.notInLocation({ customerId: 5, vendorId: 7, bankId: 3, gl: {}, chargeTypes: {}, poUserId: 35 }, billing), ['the user on purchase orders']);
  assert.deepEqual(S.notInLocation({ customerId: 5, vendorId: 7, bankId: 3, gl: {}, chargeTypes: {} }, choices), [], 'another location has no users to check');
  assert.equal(S.labelsFor({ customerId: 5, vendorId: 7, bankId: 3, gl: {}, chargeTypes: {}, poUserId: 92 }, billing, 'Portfolio A').po_user, 'Portal user');
});
check('a purchase order names its requester, and posting stops in words without one (Rent Manager refused it, Dec 23 2026)', () => {
  const src = fs.readFileSync(new URL('../lib/inventory-rm.ts', import.meta.url), 'utf8');
  assert.match(src, /RequestUserID: home\.po_user_id/);
  assert.match(src, /Number\.isInteger\(home\.po_user_id\)/);
});
check('every bill names its account a vendor (Rent Manager refused one without: "Can\'t post to this account type", Dec 29 2026)', () => {
  const src = fs.readFileSync(new URL('../lib/inventory-rm.ts', import.meta.url), 'utf8');
  // Each bill's body is the last one built before its write.
  const writes = [...src.matchAll(/path: 'Bills'/g)].map((m) => src.slice(0, m.index).split('const body = {').pop()!.split('\n')[0]);
  assert.equal(writes.length, 2, 'the vendor bill and the location bill');
  for (const b of writes) assert.match(b, /AccountType: 'Vendor'/);
});
check('the vendor bill carries the document number as its Reference (the invoice number field in Rent Manager)', () => {
  const src = fs.readFileSync(new URL('../lib/inventory-rm.ts', import.meta.url), 'utf8');
  const vendor = src.slice(0, [...src.matchAll(/path: 'Bills'/g)][0].index).split('const body = {').pop()!;
  assert.match(vendor, /Reference: String\(p\.doc_number\)/);
});
check('the document on the bill is named for what it is, its number and its vendor, not its upload name', () => {
  assert.equal(S.documentName({ doc_kind: 'invoice', doc_number: '19227', vendor_name: 'Coastal Appliance Supply' }, 'Invoice 19227 (2).pdf'), 'Invoice 19227 from Coastal Appliance Supply.pdf');
  assert.equal(S.documentName({ doc_kind: 'estimate', doc_number: '4652', vendor_name: 'Acme Supply Co.' }, 'scan.PDF'), 'Estimate 4652 from Acme Supply Co..pdf');
  assert.equal(S.documentName({ doc_kind: 'receipt', doc_number: null, vendor_name: 'Hardware Barn' }, 'IMG_2201.jpg'), 'Receipt from Hardware Barn.jpg');
  assert.equal(S.documentName({ doc_kind: 'invoice', doc_number: 'A/7', vendor_name: '' }, 'x'), 'Invoice A7.pdf');
  const src = fs.readFileSync(new URL('../lib/inventory-rm.ts', import.meta.url), 'utf8');
  assert.match(src, /name: documentName\(p, d\.file_name\)/);
});
check('a purchase order is tied to its bill line by line, in units still to bill (LinkToBill)', () => {
  assert.deepEqual(S.linkDetails([
    { PurchaseOrderDetailID: 138, Quantity: 4, BilledQuantity: 0 },
    { PurchaseOrderDetailID: 139, Quantity: 1, BilledQuantity: 1 },
    { PurchaseOrderDetailID: 140, Quantity: 3, BilledQuantity: 1 },
    { PurchaseOrderDetailID: 141, Quantity: 0, BilledQuantity: 0, IsNote: true },
    { PurchaseOrderDetailID: 142, Quantity: 2 },
  ]), [{ PurchaseOrderDetailID: 138, BillingQuantity: 4 }, { PurchaseOrderDetailID: 140, BillingQuantity: 2 }, { PurchaseOrderDetailID: 142, BillingQuantity: 2 }]);
  assert.deepEqual(S.linkDetails([]), []);
  const src = fs.readFileSync(new URL('../lib/inventory-rm.ts', import.meta.url), 'utf8');
  // The bill goes in the query string (without it Rent Manager answers 404), the lines in the body.
  assert.match(src, /`PurchaseOrders\/\$\{poId\}\/LinkToBill`, \{ locationId: location, query: \{ billID: billId \}, body: \{ Details \}/);
  // Read first: never tied twice, never re-tied to another bill.
  const fn = src.slice(src.indexOf('async function linkBill'), src.indexOf('/* ------------------------------------------------------------ the weekly run */'));
  assert.ok(fn.indexOf("'GET', 'PurchaseOrders'") < fn.indexOf('LinkToBill`'));
  assert.match(fn, /if \(linked\.includes\(billId\)\) return null;/);
  assert.match(fn, /if \(linked\.length\) return/);
  // The order's bills come from its Bills list (BillID is deprecated), a refusal counting as none.
  assert.match(src, /`PurchaseOrders\/\$\{po\.PurchaseOrderID\}\/Bills`[\s\S]{0,200}\.catch\(\(\) => \[\]/);
  // The vendor bill no longer sends the PurchaseOrderID Rent Manager ignores.
  const vendor = src.slice(0, [...src.matchAll(/path: 'Bills'/g)][0].index).split('const body = {').pop()!;
  assert.doesNotMatch(vendor, /PurchaseOrderID/);
});
check('a purchase order is approved, received when every appliance is in, and closed once received and billed', () => {
  const lines = (got: number[]) => got.map((r) => ({ Quantity: 2, QuantityReceived: r }));
  // Just posted: approved, nothing more until the appliances come in.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Pending', PurchaseOrderDetails: lines([0, 0]) }, { linked: false, allIn: false }), ['approve']);
  // All in, bill tied: approved, received and closed in one pass.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Pending', PurchaseOrderDetails: lines([0, 0]) }, { linked: true, allIn: true }), ['approve', 'receive', 'close']);
  // All in, no bill yet: received, left open.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Approved', PurchaseOrderDetails: lines([0, 0]) }, { linked: false, allIn: true }), ['receive']);
  // Some still on the way: Receive takes the whole order, so it waits.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Approved', PurchaseOrderDetails: lines([0, 0]) }, { linked: true, allIn: false }), []);
  // Received already (in Rent Manager, before the scan): never received twice; closed once tied to its own bill.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Fulfilled', PurchaseOrderDetails: lines([2, 2]) }, { linked: true, allIn: false }), ['close']);
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Fulfilled', PurchaseOrderDetails: lines([2, 2]) }, { linked: false, allIn: true }), []);
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Fulfilled', PurchaseOrderDetails: lines([2, 2]) }, { linked: false, allIn: true }), []);
  // Closed: nothing.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Fulfilled - Closed', IsClosed: true, PurchaseOrderDetails: lines([2, 2]) }, { linked: true, allIn: true }), []);
  // A partly received order (by hand in Rent Manager) is not received again from the portal.
  assert.deepEqual(S.orderSteps({ StatusMessage: 'Partially Fulfilled', PurchaseOrderDetails: lines([2, 1]) }, { linked: true, allIn: true }), []);
  const src = fs.readFileSync(new URL('../lib/inventory-rm.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function advanceOrder('), src.indexOf('export async function advanceOrders'));
  // Read before any step; only after a person checked the order; close only on a checked bill; Close with no body.
  assert.ok(fn.indexOf("'GET', 'PurchaseOrders'") < fn.indexOf("'POST'"));
  assert.match(fn, /po\.state !== 'posted'/);
  assert.match(fn, /r\.kind === 'vendor_bill' && r\.state === 'posted'/);
  assert.match(fn, /step === 'close' \? \{\} : \{ body: \{\} \}/);
});
check('the settings are saved with an update of row 1, never an upsert (no insert policy: RLS refused it)', () => {
  const src = fs.readFileSync(new URL('../lib/inventory-office.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function saveSettings'), src.indexOf('async function billingLocation'));
  assert.ok(fn.length > 100, 'saveSettings found');
  assert.doesNotMatch(fn, /inventory_settings'\)\.upsert/);
  assert.match(fn, /inventory_settings'\)\.update\(/);
  assert.match(fn, /\.eq\('id', 1\)\.select\('id'\)/);
});
check('the catalog’s Rent Manager item is picked from active Rent Manager items only, by name', () => {
  const got = S.itemChoices([
    { InventoryItemID: 61, Name: '14 CF Fridge', IsActive: true },
    { InventoryItemID: 47, Name: 'Old 14.2 CF Refrigerator', IsActive: false },
    { InventoryItemID: 60, Name: ' 18 CF Fridge ', IsActive: true },
    { InventoryItemID: 0, Name: 'No number', IsActive: true },
    { InventoryItemID: 70, Name: '', IsActive: true },
    { InventoryItemID: 65, Name: '9.8 CF Fridge' },
  ]);
  assert.deepEqual(got, [{ id: 65, name: '9.8 CF Fridge' }, { id: 61, name: '14 CF Fridge' }, { id: 60, name: '18 CF Fridge' }]);
  assert.deepEqual(S.itemChoices(null as any), []);
});
check('the item’s Rent Manager number is checked in the billing location before it is saved, and its name kept', () => {
  const src = fs.readFileSync(new URL('../lib/inventory-office.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function saveItem'), src.indexOf('export async function saveSettings'));
  assert.match(fn, /rmItemIn\(billing, rmItem\)/);
  assert.match(fn, /rm_item_name: found/);
});
check('moving the billing location unlinks the catalog’s Rent Manager items (another location is another database)', () => {
  const src = fs.readFileSync(new URL('../lib/inventory-office.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function saveSettings'), src.indexOf('async function billingLocation'));
  assert.match(fn, /inventory_items'\)\.update\(\{ rm_item_id: null, rm_item_name: null \}\)/);
});

// Set once, found in each location (owner, Dec 23 2026).
const plan: S.Plan = { vendorName: 'Nova Realty Management', expense: { flooring: '6055', door_locks: '5202', smoke_detectors: '5202', appliances: '6051' } };
const chart: S.Account[] = [
  { id: 406, ref: '6055', name: 'Flooring' }, { id: 300, ref: '6051', name: 'Appliances' }, { id: 574, ref: '5202', name: 'Locks and Detectors' },
  { id: 9, ref: '1000', name: 'Cash' },
];
check('the plan is found in a location by the vendor’s name and the account numbers', () => {
  const f = S.findPlan(plan, { vendors: [{ id: 133, name: ' nova  realty management ' }], accounts: chart });
  assert.equal(f.vendorId, 133);
  assert.deepEqual(f.gl, { flooring: 406, door_locks: 574, smoke_detectors: 574, appliances: 300 });
  assert.deepEqual(f.missing, []);
  assert.equal(f.labels['gl:flooring'], '6055 · Flooring');
});
check('what a location lacks is named, and nothing is guessed', () => {
  const f = S.findPlan(plan, { vendors: [{ id: 1, name: 'Nova Realty Management' }, { id: 2, name: 'Nova Realty Management' }], accounts: chart.filter((a) => a.ref !== '6051') });
  assert.equal(f.vendorId, null);
  assert.equal(f.gl.appliances, undefined);
  assert.equal(f.missing.length, 2);
  assert.match(f.missing.join(';'), /more than one vendor/);
  assert.match(f.missing.join(';'), /no account 6051/);
});
check('an empty plan finds nothing and says so', () => {
  const f = S.findPlan({ vendorName: null, expense: {} }, { vendors: [{ id: 1, name: 'X' }], accounts: chart });
  assert.equal(f.vendorId, null);
  assert.deepEqual(f.gl, {});
  assert.equal(f.missing.length, 5);
});
check('what Rent Manager holds now is compared with what is saved', () => {
  const f = S.findPlan(plan, { vendors: [{ id: 133, name: 'Nova Realty Management' }], accounts: chart });
  assert.deepEqual(S.changedSince({ vendorId: 133, gl: { ...f.gl }, labels: { ...f.labels } }, f), []);
  assert.deepEqual(S.changedSince({ vendorId: null, gl: {}, labels: {} }, f).length, 5);
  assert.deepEqual(S.changedSince({ vendorId: 133, gl: { ...f.gl, appliances: 301 }, labels: { ...f.labels } }, f), ['appliances account changed']);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nInventory setup rules: all passed.');
