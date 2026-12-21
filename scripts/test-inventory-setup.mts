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

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nInventory setup rules: all passed.');
