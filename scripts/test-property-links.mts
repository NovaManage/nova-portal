/**
 * The one property list: the portal proposes a match only when it can't be two buildings,
 * and a refresh never undoes a decision.
 *
 * Run with: npm run test:property-links
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nameKey, byName, propose, refreshPlan, nearName, proposeTies, syncPlan, entityNameFor, detailsPlan, type Seen } from '@/lib/property-links';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

// Invented properties, not Nova's.
const props = [
  { id: 'p1', name: 'Maple Court Apartments' },
  { id: 'p2', name: '12-14 Elm Street' },
  { id: 'p3', name: 'Birch & Pine Plaza' },
  { id: 'p4', name: 'Twin House' },
  { id: 'p5', name: 'twin house' },
];
// AppWork stands in for "an outside system" in the link checks (Rent Manager is the source, tested below).
const rm = (loc: number, id: number, code: string, name: string): Seen =>
  ({ system: 'appwork', location_id: null, ext_id: `${loc}-${id}`, ext_code: code, ext_name: name });

check('names match whatever the case, spacing and punctuation', () => {
  assert.equal(nameKey('Maple Court  Apartments'), nameKey('maple court apartments'));
  assert.equal(nameKey('12 - 14 Elm Street'), nameKey('12-14 Elm Street'));
  assert.equal(nameKey('Birch and Pine Plaza'), nameKey('Birch & Pine Plaza'));
});

check('numbers still tell buildings apart', () => {
  assert.notEqual(nameKey('12 Elm Street'), nameKey('14 Elm Street'));
  assert.equal(byName(props, '12 Elm Street'), null);
});

check('a name that matches two portal properties is not proposed', () => {
  assert.equal(byName(props, 'Twin House'), null);
});

check('an empty name matches nothing', () => {
  assert.equal(byName(props, ''), null);
  assert.equal(byName(props, null), null);
});

check('outside properties are proposed by name', () => {
  const [a, b] = propose(props, [rm(3, 21, 'MC', 'Maple Court Apartments'), rm(14, 21, 'XX', 'Somewhere Else')]);
  assert.equal(a.property_id, 'p1'); assert.equal(a.proposed_how, 'name');
  assert.equal(b.property_id, null); assert.equal(b.proposed_how, null);
});

check('Payroll falls back to the Rent Manager name it keeps', () => {
  const [p] = propose(props, [{ system: 'payroll', location_id: null, ext_id: 'MC', ext_code: 'MC',
    ext_name: 'MC', rm_name: 'Maple Court Apartments' }]);
  assert.equal(p.property_id, 'p1'); assert.equal(p.proposed_how, 'code');
});

check('a refresh adds new ones as proposals and leaves decisions alone', () => {
  const proposals = propose(props, [rm(3, 1, 'MC', 'Maple Court Apartments'), rm(3, 2, 'EL', '12-14 Elm Street'),
    rm(3, 3, 'T', 'Test Property')]);
  const plan = refreshPlan(proposals, [
    { system: 'appwork', location_id: null, ext_id: '3-1', status: 'confirmed', property_id: 'p9' },
    { system: 'appwork', location_id: null, ext_id: '3-3', status: 'not_a_property', property_id: null },
  ], 'T0');
  assert.deepEqual(plan.decided.map((r) => r.ext_id).sort(), ['3-1', '3-3']);
  for (const r of plan.decided) {
    // A decided row's batch never carries the decision columns, so it can't overwrite them.
    assert.ok(!('status' in r) && !('property_id' in r) && !('proposed_how' in r));
  }
  assert.equal(plan.undecided.length, 1);
  assert.equal(plan.undecided[0].ext_id, '3-2');
  assert.equal(plan.undecided[0].status, 'proposed');
  assert.equal(plan.undecided[0].property_id, 'p2');
});

check('every row in a batch has the same columns', () => {
  const plan = refreshPlan(propose(props, [rm(3, 1, 'A', 'Maple Court Apartments'), rm(3, 2, 'B', 'Nowhere')]), [], 'T0');
  const shapes = new Set(plan.undecided.map((r) => Object.keys(r).sort().join(',')));
  assert.equal(shapes.size, 1);
});

/* ---------------------------------------------- Rent Manager is the source */
const top = (id: string, name: string, loc: number | null = null, rid: number | null = null, parent: string | null = null) =>
  ({ id, name, rm_location_id: loc, rm_property_id: rid, parent_property_id: parent });
const rmp = (loc: number, id: number, name: string, extra: any = {}) => ({ location_id: loc, property_id: id, name, short_name: null, ...extra });

check('a near name is the same property said differently, never a short accident', () => {
  assert.ok(nearName('231 Farmington', '231 Farmington Avenue'));
  assert.ok(nearName('Nova Realty Management', 'Nova Realty Management LLC'));
  assert.ok(!nearName('12 Elm', '12 Elm Court Annex'));      // too short to trust
  assert.ok(!nearName('14 Elm Street', '12 Elm Street'));
});

check('each untied property is proposed its Rent Manager property, exact before near', () => {
  const [a, b, c] = proposeTies(
    [top('p1', 'Maple Court Apartments'), top('p2', '231 Harbor'), top('p3', 'Somewhere New')],
    [rmp(3, 10, 'Maple Court Apartments'), rmp(3, 11, '231 Harbor Avenue'), rmp(14, 12, 'Tower One')], new Set());
  assert.equal(a.guess?.property_id, 10); assert.equal(a.how, 'name');
  assert.equal(b.guess?.property_id, 11); assert.equal(b.how, 'near');
  assert.equal(c.guess, null);
});

check('a Rent Manager property already tied, gone or not a building is never proposed', () => {
  const [a] = proposeTies([top('p1', 'Maple Court Apartments')], [
    rmp(3, 10, 'Maple Court Apartments'), rmp(5, 10, 'Maple Court Apartments', { gone_at: 'x' }),
    rmp(6, 10, 'Maple Court Apartments', { is_property: false })], new Set(['3|10']));
  assert.equal(a.guess, null);
});

check('two portal properties wanting the same Rent Manager property: neither is proposed', () => {
  const r = proposeTies([top('p1', 'Twin House'), top('p2', 'twin house')], [rmp(3, 10, 'Twin House')], new Set());
  assert.ok(r.every((x) => x.guess === null));
});

check('the same PropertyID in two locations is two properties', () => {
  const plan = syncPlan([rmp(3, 21, 'A'), rmp(14, 21, 'B')], [top('p1', 'A', 3, 21)]);
  assert.deepEqual(plan.add.map((r) => `${r.location_id}|${r.property_id}`), ['14|21']);
});

check('tied properties take Rent Manager\'s name', () => {
  const plan = syncPlan([rmp(3, 10, 'Maple Court Apartments LLC')], [top('p1', 'Maple Court Apartments', 3, 10)]);
  assert.deepEqual(plan.renames, [{ id: 'p1', name: 'Maple Court Apartments LLC' }]);
});

check('new Rent Manager properties wait while anything in the portal is untied', () => {
  const rmList = [rmp(3, 10, 'Maple Court'), rmp(3, 11, 'Brand New')];
  const waiting = syncPlan(rmList, [top('p1', 'Maple Court', 3, 10), top('p2', 'Old Untied')]);
  assert.equal(waiting.add.length, 0); assert.equal(waiting.waiting.length, 1); assert.equal(waiting.untied, 1);
  const done = syncPlan(rmList, [top('p1', 'Maple Court', 3, 10)]);
  assert.deepEqual(done.add.map((r) => r.name), ['Brand New']);
});

check('parts never count as untied, and entries that aren\'t buildings are never added', () => {
  const plan = syncPlan([rmp(3, 10, 'Maple Court'), rmp(3, 19, 'All Locations', { is_property: false })],
    [top('p1', 'Maple Court', 3, 10), top('p2', 'Maple Court Annex', null, null, 'p1')]);
  assert.equal(plan.untied, 0); assert.equal(plan.add.length, 0);
});

check('a part Rent Manager keeps as its own property, once tied, is never added again', () => {
  const plan = syncPlan([rmp(3, 10, 'Carriage'), rmp(3, 11, 'Willard Square')],
    [top('p1', 'Carriage', 3, 10), top('p2', 'Willard Square', 3, 11, 'p1')]);
  assert.equal(plan.add.length, 0); assert.equal(plan.untied, 0);
});

check('Payroll adds no property from typed words: properties come only from the Rent Manager listing (PAY-02)', () => {
  const src = readFileSync('lib/payroll-actions.ts', 'utf8');
  const body = src.slice(src.indexOf('export async function saveProperty('), src.indexOf('export async function setPropertyActive'));
  // No insert at all, and a missing short name (a new property) is refused before anything is read.
  assert.ok(!/\.insert\(/.test(body), 'saveProperty inserts nothing');
  assert.ok(body.indexOf('if (!shortName)') < body.indexOf('.update('));
  // An edit never takes the property's identity from the form.
  for (const col of ['short_name:', 'rm_property:', 'portfolio:']) assert.ok(!body.includes(col), `saveProperty writes ${col}`);
  // The listing import is the one place a payroll property is added.
  const imp = src.slice(src.indexOf('export async function importPayrollListing('));
  assert.ok(/from\('payroll_properties'\)\.upsert\(/.test(imp.slice(0, imp.indexOf('\nexport async function', 10))));
  assert.equal((src.match(/from\('payroll_properties'\)\.(insert|upsert)\(/g) ?? []).length, 1, 'only the listing import adds one');
});

/* Owning entity and units from Rent Manager (owner, Nov 26 2026). */
check('the owner is Billing Name 1, unless it is empty or Nova’s own management company', () => {
  assert.equal(entityNameFor('SBM Evergreen LLC', 'Someone Else'), 'SBM Evergreen LLC');
  assert.equal(entityNameFor('Nova Realty Management LLC', 'Hart4 LLC'), 'Hart4 LLC');
  assert.equal(entityNameFor(' nova management llc ', 'Green Fairmont Williams LLC'), 'Green Fairmont Williams LLC');
  assert.equal(entityNameFor('', 'Garden Myrtle Apartments LLC'), 'Garden Myrtle Apartments LLC');
  assert.equal(entityNameFor(null, null), null);
  assert.equal(entityNameFor('Nova Realty Management LLC', ''), null, 'never Nova itself as an owner');
});
check('only real differences are listed, and a reviewed property is marked so', () => {
  const plan = detailsPlan([
    { id: 'a', name: 'A', rm_synced_at: null, entity_id: 'e1', entity_name: 'hart4  llc', unit_count: 120,
      rm: { billing_name: 'Nova Realty Management LLC', owner_name: 'Hart4 LLC', unit_count: 120 } },
    { id: 'b', name: 'B', rm_synced_at: '2026-11-26', entity_id: 'e2', entity_name: 'Old LLC', unit_count: 10,
      rm: { billing_name: 'SBM 425 LLC', owner_name: null, unit_count: 12 } },
    { id: 'c', name: 'C', rm_synced_at: null, entity_id: null, entity_name: null, unit_count: 5,
      rm: { billing_name: null, owner_name: null, unit_count: null } },
    { id: 'd', name: 'D', rm_synced_at: null, entity_id: null, entity_name: null, unit_count: 5, rm: null },
  ]);
  assert.deepEqual(plan.map((p) => p.id), ['b']);
  assert.deepEqual(plan[0], { id: 'b', name: 'B', reviewed: true, entity: { from: 'Old LLC', to: 'SBM 425 LLC' }, units: { from: 10, to: 12 } });
});

console.log(failures ? `\n${failures} failed` : '\nAll property list checks pass.');
process.exit(failures ? 1 : 0);
