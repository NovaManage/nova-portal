/**
 * Leasing: what the company website is given (lib/leasing-website-core.ts). It is public, so these
 * cases also pin what never leaves the portal. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { websiteAvailability, type WebsiteUnit } from '../lib/leasing-website-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const unit = (o: Partial<WebsiteUnit>): WebsiteUnit => ({ rm_location_id: 900, rm_property_id: 1, name: '1A', status: 'vacant', status_since: null,
  bedrooms: 1, bathrooms: 1, kind: 'residential', offer: true, ...o });
const TODAY = '2026-12-28';

check('a vacant unit held back is listed; one that is offered is not', () => {
  const r = websiteAvailability([unit({ offer: false }), unit({ name: '1B' })], TODAY, null);
  assert.deepEqual(r.held, { '900-1': ['1A'] });
  assert.deepEqual(r.pending, {});
});
check('a reserved unit is a pending move-in with its size, offered or not', () => {
  const r = websiteAvailability([unit({ status: 'reserved', status_since: '2026-12-01', bedrooms: '0', bathrooms: null, offer: false })], TODAY, null);
  assert.deepEqual(r.pending, { '900-1': [['1A', 0, 1]] });
  assert.deepEqual(r.held, {});
});
check('a hold over 90 days old, or with no date, is not a pending move-in', () => {
  const at = (d: string | null) => Object.keys(websiteAvailability([unit({ status: 'reserved', status_since: d })], TODAY, null).pending).length;
  assert.deepEqual([at('2026-09-29'), at('2026-09-28'), at(null)], [1, 0, 0]);
});
check('a store or an office is never given', () => {
  const r = websiteAvailability([unit({ kind: 'commercial', offer: false }), unit({ kind: 'commercial', status: 'reserved', status_since: TODAY })], TODAY, null);
  assert.deepEqual([r.held, r.pending], [{}, {}]);
});
check('the same property number in two locations stays apart', () => {
  const r = websiteAvailability([unit({ offer: false }), unit({ rm_location_id: 901, name: '2A', offer: false })], TODAY, null);
  assert.deepEqual(r.held, { '900-1': ['1A'], '901-1': ['2A'] });
});
check('nothing else about a unit goes out, whatever the row carries', () => {
  const row = { ...unit({ status: 'reserved', status_since: TODAY }), held_for: 'Test Prospect', rent_cents: 100000, note: 'private' } as any;
  const s = JSON.stringify(websiteAvailability([row, { ...row, name: '1B', status: 'vacant', offer: false }], TODAY, '2026-12-28T12:00:00Z'));
  assert.ok(!/Test Prospect|100000|private/.test(s), s);
});

if (failures) { console.error(`${failures} failed`); process.exit(1); }
