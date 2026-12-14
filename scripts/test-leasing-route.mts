/**
 * Leasing: a showing of several units (lib/leasing-route-core.ts), on invented buildings in Hartford and New Haven.
 * Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { agentsNear, cleanGap, cleanUnitIds, farLine, legMinutes, planLine, planShowing, shortLine, MAX_UNITS, type Stop } from '../lib/leasing-route-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Two buildings a block apart in Hartford, one across town, one in New Haven (about 35 miles away).
const hA: Stop = { id: id(1), name: '#1', property_id: 'p1', property_name: 'Sample Court', place_id: 'a', lat: 41.7637, lng: -72.6851 };
const hA2: Stop = { ...hA, id: id(2), name: '#2' };
const hNext: Stop = { id: id(3), name: '#3', property_id: 'p1', property_name: 'Sample Court', place_id: 'b', lat: 41.7645, lng: -72.6851 };
const hAcross: Stop = { id: id(4), name: '#4', property_id: 'p2', property_name: 'Example Gardens', place_id: 'c', lat: 41.7900, lng: -72.7200 };
const nh: Stop = { id: id(5), name: '#5', property_id: 'p3', property_name: 'Demo Towers', place_id: 'd', lat: 41.3083, lng: -72.9279 };
const nowhere: Stop = { id: id(6), name: '#6', property_id: 'p2', property_name: 'Example Gardens', place_id: 'e', lat: null, lng: null };

check('one unit: the time at a unit, no driving', () => {
  const p = planShowing([hA], 30);
  assert.equal(p.minutes, 30);
  assert.equal(p.travel, 0);
  assert.equal(planLine(p), '1 unit, 30 min: 30 min.');
});

check('two units in one building: twice the time, nothing between', () => {
  const p = planShowing([hA, hA2], 30);
  assert.equal(p.minutes, 60);
  assert.equal(p.far.length, 0);
  assert.equal(planLine(p), '2 units, 30 min each: 1 h.');
});

check('a building a block away is a short walk', () => {
  const p = planShowing([hA, hNext], 20);
  assert.equal(p.legs[0].minutes, 5);
  assert.equal(p.minutes, 45);
  assert.equal(planLine(p), '2 units, 20 min each and 5 min walking: 45 min.');
});

check('across the city: a drive is added, not far', () => {
  const p = planShowing([hA, hAcross, hA2], 30);
  assert.ok(p.legs[0].minutes >= 10 && p.legs[0].minutes <= 15, `drive ${p.legs[0].minutes}`);
  assert.equal(p.far.length, 0);
  assert.equal(p.minutes, 90 + p.travel);
});

check('another city is far: not recommended, and says how far', () => {
  const p = planShowing([hA, nh], 30);
  assert.equal(p.far.length, 1);
  assert.ok(p.legs[0].minutes > 60);
  assert.match(farLine(p.far[0]), /^#1 \(Sample Court\) and #5 \(Demo Towers\) are about 3\d\.\d miles apart, about 1 h/);
});

check('a building not located yet: a short drive is assumed and counted', () => {
  const p = planShowing([hA, nowhere], 30);
  assert.equal(p.legs[0].minutes, 10);
  assert.equal(p.unknown, 1);
  assert.equal(p.far.length, 0);
});

check('legs round up to 5 minutes and include parking', () => {
  assert.equal(legMinutes(0, true), 0);
  assert.equal(legMinutes(0.1, false), 5);
  assert.equal(legMinutes(1, false), 10);
  assert.equal(legMinutes(10, false), 40);
});

check('time between chosen: it replaces the drive in the length', () => {
  const p = planShowing([hA, hAcross, hA2], 30, 5);
  assert.equal(p.travel, 10);
  assert.equal(p.minutes, 100);
  assert.equal(planLine(p), '3 units, 30 min each and 5 min between units: 1 h 40 min.');
});

check('no time between: back to back', () => {
  const p = planShowing([hA, hA2, hNext], 20, 0);
  assert.equal(p.minutes, 60);
  assert.equal(planLine(p), '3 units, 20 min each, back to back: 1 h.');
});

check('time between shorter than the drive: said, not refused; far is still flagged', () => {
  const p = planShowing([hA, hAcross], 30, 5);
  assert.equal(p.short.length, 1);
  assert.match(shortLine(p)!, /^Getting from #1 to #4 takes about 1\d min\.$/);
  assert.equal(planShowing([hA, hAcross], 30, 30).short.length, 0);
  const far = planShowing([hA, nh], 30, 0);
  assert.equal(far.far.length, 1);
  assert.equal(far.short.length, 0);
  assert.equal(shortLine(planShowing([hA, hA2], 30, 0)), null);
});

check('one unit: the time between does not count', () => {
  assert.equal(planShowing([hA], 45, 30).minutes, 45);
  assert.equal(planLine(planShowing([hA], 45, 30)), '1 unit, 45 min: 45 min.');
});

check('time between as sent: 0 to 60 whole minutes', () => {
  assert.equal(cleanGap(0), 0);
  assert.equal(cleanGap('15'), 15);
  assert.equal(cleanGap(60), 60);
  assert.equal(cleanGap(61), null);
  assert.equal(cleanGap(-5), null);
  assert.equal(cleanGap(2.5), null);
  assert.equal(cleanGap(null), null);
  assert.equal(cleanGap(undefined), null);
});

check('agents near the far unit: those covering its property, not the one chosen', () => {
  const agents = [{ id: 'x', name: 'Agent X', property_ids: ['p1'] }, { id: 'y', name: 'Agent Y', property_ids: ['p3'] }, { id: 'z', name: 'Agent Z', property_ids: ['p2', 'p3'] }];
  assert.deepEqual(agentsNear(agents, 'x', [nh]).map((a) => a.id), ['y', 'z']);
  assert.deepEqual(agentsNear(agents, 'y', [nh, hAcross]).map((a) => a.id), ['z']);
});

check('unit ids: no blanks, no repeats, at most the limit', () => {
  assert.deepEqual(cleanUnitIds([id(1), '', id(1), 'nope', id(2)]), [id(1), id(2)]);
  assert.equal(cleanUnitIds(Array.from({ length: 10 }, (_, i) => id(i + 1))).length, MAX_UNITS);
  assert.deepEqual(cleanUnitIds(null), []);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
