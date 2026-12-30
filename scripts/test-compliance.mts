/**
 * Compliance: evictions by the owner's contest rule, reasons from the office's own notes, transfers,
 * the move-out inspection found in AppWork and whether the process was followed, and the
 * technicians ranked as the PM contest ranks. Cases are shaped on real October 2026 records.
 *
 * Run with: npm run test:compliance
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { buildFoundation } from '../lib/property-foundation.ts';
import {
  classifyEviction, readReason, isTransfer, normalizeOrder, timeOf, timerMinutes, findInspection, letAgainOn, occupantOf, moveOutStatus, lastWorkedDay, techTable,
  rankBy, toInspection, compareWithAppWork, orderDifferences, checkText, isMoveOutTemplate, periodFor, shiftPeriod, tenancyMonths, tenancyText, tenancyBucket,
  moveOutPlaces, unitKey, samePlace, inspectionTone, openTone, orderState, JOB_HOURS_CAP, timerSpans, dayMinutes, typedOverCap, type Span, needsAction, actionCounts, actionDue, type Insp, type WorkOrder,
} from '../lib/compliance-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* ------------------------------------------- a unit lived in after a move-out */

check('an old lease closed late: the unit another tenant already lives in needs no inspection', () => {
  const m = { unitId: 7, tenantId: 100, moveOut: '2026-12-22' };
  const now = occupantOf({ OccupancyType: 'CurrentOccupant', TenantID: 200, StartDate: '2026-04-27T00:00:00' });
  assert.deepEqual(now, { tenantId: 200, since: '2026-04-27' });
  const on = letAgainOn(m, [{ unitId: 7, tenantId: 200, moveIn: '2026-04-27' }], now, '2026-12-30');
  assert.equal(on, '2026-04-27');
  const status = moveOutStatus({ moveOut: m.moveOut }, null, '2026-12-30');
  assert.equal(needsAction({ move_out: m.moveOut, reoccupied_on: on, status }, '2026-12-30'), false);
  assert.equal(needsAction({ move_out: m.moveOut, reoccupied_on: null, status }, '2026-12-30'), true, 'what it said before');
});
check('an empty unit, the same tenant still in it, or a move-out still to come is not let again', () => {
  const m = { unitId: 7, tenantId: 100, moveOut: '2026-12-22' };
  assert.equal(letAgainOn(m, [], null, '2026-12-30'), null);
  assert.equal(letAgainOn(m, [], { tenantId: 100, since: '2023-09-01' }, '2026-12-30'), null);
  assert.equal(letAgainOn({ ...m, moveOut: '2027-01-15' }, [], { tenantId: 200, since: '2026-04-27' }, '2026-12-30'), null);
  assert.equal(letAgainOn({ ...m, unitId: -1 }, [{ unitId: -1, tenantId: 5, moveIn: '2026-12-23' }], null, '2026-12-30'), null, 'no unit');
  assert.equal(occupantOf({ OccupancyType: 'CurrentProspectReservation', TenantID: -1, StartDate: '2026-12-01' }), null, 'held for an applicant');
  assert.equal(occupantOf({}), null);
});
check('the first new tenant after the move-out is still the day it was let again', () => {
  assert.equal(letAgainOn({ unitId: 7, tenantId: 100, moveOut: '2026-03-31' },
    [{ unitId: 7, tenantId: 201, moveIn: '2026-09-01' }, { unitId: 7, tenantId: 200, moveIn: '2026-04-15' }, { unitId: 8, tenantId: 9, moveIn: '2026-04-01' }],
    { tenantId: 201, since: '2026-09-01' }, '2026-12-30'), '2026-04-15');
});

/* ------------------------------------------------------------- evictions */

check('Carver (SBM, Oct 2026): case closed Evicted three days after the move-out is an eviction', () => {
  const r = classifyEviction('2026-10-09', [{ id: 441, start: '2026-07-15', close: '2026-10-12', closed: true, outcomeType: 'Evicted', outcome: 'Evicted' }]);
  assert.equal(r.call, 'eviction');
  assert.equal(r.caseId, 441);
});
check('a case still open at the move-out is "left during a case"', () => {
  const r = classifyEviction('2026-10-02', [{ id: 9, start: '2026-08-31', close: null, closed: false, outcomeType: null, outcome: null }]);
  assert.equal(r.call, 'during_case');
});
check('closed Not evicted the week after the move-out (Tenant Vacated) is still during a case', () => {
  const r = classifyEviction('2026-10-02', [{ id: 9, start: '2026-08-31', close: '2026-10-05', closed: true, outcomeType: 'NotEvicted', outcome: 'Tenant Vacated' }]);
  assert.equal(r.call, 'during_case');
});
check('an old case from an earlier episode does not make a later move-out an eviction', () => {
  const r = classifyEviction('2026-10-31', [{ id: 3, start: '2025-01-10', close: '2025-03-01', closed: true, outcomeType: 'NotEvicted', outcome: 'Tenant Paid in full' }]);
  assert.equal(r.call, 'no');
});
check('a case started after the move-out (chasing the balance) is not why they left', () => {
  assert.equal(classifyEviction('2026-09-30', [{ id: 4, start: '2026-11-01', close: null, closed: false, outcomeType: null, outcome: null }]).call, 'no');
});

/* --------------------------------------------------------------- reasons */

const N = (text: string, date = '2026-09-01', category = '30 Day Notice') => ({ text, date, category });
check('reasons from real notes', () => {
  assert.equal(readReason([N('Tenant came into office to give a verbal 30 day notice, They will be vacating on 8/31. Possibly looking to transfer over to Hillside')], { eviction: 'no', transfer: false }).reason, 'transfer');
  assert.equal(readReason([N('8/31/2026. care taker giving up unit', '2026-08-24', 'Move out')], { eviction: 'no', transfer: false }).reason, 'family');
  assert.equal(readReason([N('Tenant broke lease.', '2026-08-25', 'Move out')], { eviction: 'no', transfer: false }).reason, 'not_renewed');
  assert.equal(readReason([N('Tenant owes arrears on rent. NTQ', '2026-08-27', 'Move out')], { eviction: 'no', transfer: false }).reason, 'nonpayment');
  assert.equal(readReason([N('I am confirming that anything remaining inside the apartment can be considered trash. I am giving up the key and surrendering the apartment')], { eviction: 'no', transfer: false }).reason, 'skipped');
  assert.equal(readReason([N('We closed on our house and are moving at the end of the month')], { eviction: 'no', transfer: false }).reason, 'bought_home');
  assert.equal(readReason([N('Tenant says mice in the kitchen were never fixed, moving out')], { eviction: 'no', transfer: false }).reason, 'conditions');
});
check('Rent Manager facts outrank the notes; file names and deposit letters are not reasons', () => {
  assert.equal(readReason([N('bought a house')], { eviction: 'eviction', transfer: false }).reason, 'eviction');
  assert.equal(readReason([N('bought a house')], { eviction: 'no', transfer: true }).reason, 'transfer');
  assert.equal(readReason([N('100-404 move out.pdf'), N('Security Deposit Return Letter')], { eviction: 'no', transfer: false }).reason, 'unknown');
  assert.equal(readReason([], { eviction: 'during_case', transfer: false }).reason, 'eviction');
});
check('the evidence is the sentence it came from', () => {
  const r = readReason([N('Hello. We are relocating to Florida for a new job. Thanks')], { eviction: 'no', transfer: false });
  assert.equal(r.reason, 'relocating');
  assert.equal(r.evidence, 'We are relocating to Florida for a new job.');
});

/* -------------------------------------------------------------- tenancy */

check('tenancy length and buckets', () => {
  assert.equal(tenancyMonths('2023-02-15', '2026-10-09'), 43.76);
  assert.equal(tenancyMonths('2025-11-10', '2026-11-09')! < 12, true, '364 days is under a year');
  assert.equal(tenancyText(43.76), '3 yr 8 mo');
  assert.equal(tenancyText(4.2), '4 mo');
  assert.equal(tenancyBucket(4.2), 'lt6');
  assert.equal(tenancyBucket(11.9), '6to12');
  assert.equal(tenancyBucket(null), null);
});

/* ------------------------------------------------------------ transfers */

check('a transfer: a new lease in another unit within a fortnight, same tenant or same name in another location', () => {
  const m = { loc: 'sbm' as const, tenantId: 10, unitId: 5, moveOut: '2026-08-31', first: 'Alma', last: 'Reyes' };
  assert.equal(isTransfer(m, [{ loc: 'sbm', tenantId: 10, unitId: 6, moveIn: '2026-09-01', first: 'Alma', last: 'Reyes' }]), true);
  assert.equal(isTransfer(m, [{ loc: 'nova', tenantId: 77, unitId: 2, moveIn: '2026-09-05', first: 'ALMA', last: 'Reyes' }]), true);
  assert.equal(isTransfer(m, [{ loc: 'nova', tenantId: 77, unitId: 2, moveIn: '2026-10-20', first: 'Alma', last: 'Reyes' }]), false);
  assert.equal(isTransfer(m, [{ loc: 'sbm', tenantId: 10, unitId: 5, moveIn: '2026-09-01', first: 'Alma', last: 'Reyes' }]), false, 'same unit is a renewal');
});

/* -------------------------------------------------------------- AppWork */

const ev = (event_name: string, datetime: string, extra: any = {}) => ({ event_name, datetime, created_by: 'Tech', description: '', ...extra });
check('timer minutes from whatever shape AppWork sends', () => {
  assert.equal(timerMinutes({ duration: 45 }), 45);
  assert.equal(timerMinutes({ duration_seconds: 5400 }), 90);
  assert.equal(timerMinutes({ hours: 1.5 }), 90);
  assert.equal(timerMinutes({ time_spent: '01:30:00' }), 90);
  assert.equal(timerMinutes({ start_time: '2026-10-16T13:00:00Z', end_time: '2026-10-16T13:41:00Z' }), 41);
  assert.equal(timerMinutes({ timer: { minutes: 20 } }), 20);
  assert.equal(timerMinutes({ description: '' }), null);
});
check('started to done: from the first start after the last assignment, never the timer ranges added up', () => {
  const done = '2026-11-05T00:26:45Z';
  // Andres Leon Moran' order as AppWork sent it: started in July, re-assigned? no — started again in November, taps a minute at a time.
  const evs = [ev('assigned', '2026-07-21T20:00:52Z'), ev('start_timer', '2026-07-24T00:03:22Z', { from: '2026-07-24T00:03:22Z', to: null }),
    ev('stop_timer', '2026-07-24T00:03:23Z', { from: '2026-07-24T00:03:22Z', to: '2026-07-24T00:04:22Z' }),
    ev('start_timer', '2026-11-05T00:23:54Z', { from: '2026-11-05T00:23:54Z', to: null }),
    ev('stop_timer', '2026-11-05T00:23:56Z', { from: '2026-11-05T00:23:54Z', to: '2026-11-05T00:24:54Z' }), ev('completed', done)];
  const t = timeOf(evs, { completed_at: done });
  assert.deepEqual([t.from, t.startedAt], ['timer', '2026-07-24T00:03:22.000Z']);
  // Assigned again in November: the clock starts at the start after that.
  const t2 = timeOf([...evs, ev('assigned', '2026-11-04T12:00:00Z')], { completed_at: done });
  assert.deepEqual([t2.startedAt, t2.minutes], ['2026-11-05T00:23:54.000Z', 2.9]);
  const b = timeOf([ev('started', '2026-10-16T13:00:00Z')], { completed_at: '2026-10-16T15:00:00Z' });
  assert.deepEqual([b.minutes, b.from], [120, 'started']);
  const c = timeOf([ev('add_timer', '2026-10-16T15:00:00Z')], { completed_at: '2026-10-16T15:00:00Z' });
  assert.equal(c.minutes, null, 'a timer event with no start time on it says nothing');
  assert.deepEqual([timeOf([], { completed_at: '2026-10-16T15:00:00Z' }).minutes], [null]);
});
check('order states', () => {
  assert.equal(orderState('completed', null), 'completed');
  assert.equal(orderState('in_progress', null), 'open');
  assert.equal(orderState('Withdrawn', null), 'cancelled');
  assert.equal(orderState('', '2026-10-01T00:00:00Z'), 'completed');
  // Reopened: AppWork says assigned again, and the old completed_at is left on it. The status decides.
  assert.equal(orderState('assigned', '2026-10-01T00:00:00Z'), 'open');
  assert.equal(orderState('unassigned', '2026-10-01T00:00:00Z'), 'open');
  assert.equal(orderState('cancelled', '2026-10-01T00:00:00Z'), 'cancelled');
});
check('an order normalised: unassigned is no one, the last assignment is when it was assigned', () => {
  const o = normalizeOrder({ id: 1, property_name: 'Carriage-Regency Apartments', unit_number: '69-301', category: 'Move Out Inspection',
    assigned_to: 'Unassigned', status: 'open', created_at: '2026-10-03T12:00:00Z' });
  assert.equal(o.assignedTo, null);
  const p = normalizeOrder({ id: 2, assigned_to: 'Joel Dyer', assigned_to_id: 4, status: 'open', created_at: '2026-10-03T12:00:00Z' },
    { events: [ev('assigned', '2026-10-03T13:00:00Z'), ev('assignment_revoked', '2026-10-04T13:00:00Z'), ev('assigned', '2026-10-05T09:00:00Z')] });
  assert.equal(p.assignedAt, '2026-10-05T09:00:00.000Z');
  assert.equal(p.detail, true);
});

check('the list gives assigned_at; an order is an order', () => {
  const o = normalizeOrder({ id: 3, assigned_to: 'Dexter Holub', assigned_to_id: 4, assigned_to_type: 'tech', status: 'assigned', assigned_at: '2018-09-17T01:47:42Z', created_at: '2018-07-26T20:28:40Z' });
  assert.deepEqual([o.kind, o.state, o.assignedAt], ['order', 'open', '2018-09-17T01:47:42.000Z']);
  assert.equal(normalizeOrder({ id: 4, status: 'unassigned', assigned_to: null }).assignedTo, null);
});
check('an AppWork inspection as the list gives it: template, unit, assignee, items, charges', () => {
  const i = toInspection({ id: 47667, template: 'Move Out', property: 'Carriage-Regency Apartments', unit: '51-109', unit_id: 9, status: 'completed',
    assigned_to: 'Joel Dyer', tech_id: 12, creation_date: '2026-10-03T12:00:00Z', completion_date: '2026-10-05T15:00:00Z', tenant: 'Reyes, Alma',
    num_items: 40, completed_items: 38, total_cost_in_cents: 34000, has_charges: true, is_approved: true, completed_by: 'Joel Dyer' });
  assert.deepEqual([i.state, i.assignedTo, i.template, i.items, i.noAction, i.costCents, i.approved], ['completed', 'Joel Dyer', 'Move Out', 40, 38, 34000, true]);
  assert.equal(toInspection({ id: 1, status: 'open' }).state, 'open');
  // A bare day is that day in New York, not the evening before.
  assert.equal(toInspection({ id: 3, status: 'completed', completion_date: '2026-11-11' }).completedAt, '2026-11-11T12:00:00.000Z');
  assert.equal(toInspection({ id: 4, status: 'completed', completion_date: '2026-11-11T00:00:00Z' }).completedAt, '2026-11-11T12:00:00.000Z');
  // Cancelled, then brought back: AppWork keeps the old cancellation_date. Its status now decides (Dec 2026).
  assert.equal(toInspection({ id: 2, status: 'open', cancellation_date: '2026-10-05T12:00:00Z' }).state, 'open');
  assert.equal(toInspection({ id: 5, status: 'completed', cancellation_date: '2026-10-05', completion_date: '2026-10-20' }).state, 'completed');
  assert.equal(toInspection({ id: 6, status: 'cancelled', cancellation_date: '2026-10-05' }).state, 'cancelled');
  // A status we don't know: the later date decides.
  assert.equal(toInspection({ id: 7, status: '', cancellation_date: '2026-10-05', completion_date: '2026-10-20' }).state, 'completed');
  assert.equal(toInspection({ id: 8, status: '', cancellation_date: '2026-10-25', completion_date: '2026-10-20' }).state, 'cancelled');
  assert.equal(toInspection({ id: 9, status: '' }).state, 'open');
});
check('a move-out finds its inspection once a cancelled one is brought back and completed', () => {
  const insp = toInspection({ id: 9001, template: 'Move Out', property: 'Maple Court', unit: '7-B', status: 'completed',
    creation_date: '2026-11-25', cancellation_date: '2026-12-02', completion_date: '2026-12-11' });
  const got = findInspection({ property: 'Maple Court', unit: '7-B', moveOut: '2026-11-30', notice: null }, [insp]);
  assert.equal(got?.id, 9001);
});
check('move-out templates: the ones ticked on Setup, else any named Move Out', () => {
  assert.equal(isMoveOutTemplate({ id: 232, name: 'Move Out' }, []), true);
  assert.equal(isMoveOutTemplate({ id: 7, name: 'Annual Inspection' }, []), false);
  assert.equal(isMoveOutTemplate({ id: 7, name: 'Annual Inspection' }, [7]), true);
  assert.equal(isMoveOutTemplate({ id: 232, name: 'Move Out' }, [7]), false);
});

/* ----------------------------------------------------------- inspections */

const wo = (x: Partial<WorkOrder>): WorkOrder => ({
  orderId: 1, propertyId: 1, propertyName: 'Carriage-Regency Apartments', unitId: 1, unitNumber: '69-301', category: 'Plumbing',
  subcategory: 'Leak', description: '', priority: null, status: 'open', state: 'open', assignedTo: null, assignedToId: null,
  assignedToType: null, createdAt: '2026-10-03T12:00:00Z', assignedAt: null, startedAt: null, completedAt: null,
  workMinutes: null, workFrom: null, detail: false, ...x,
});

const ins = (x: Partial<Insp>): Insp => ({
  id: 1, templateId: 232, template: 'Move Out', propertyId: 1, property: 'Carriage-Regency Apartments', unitId: 1, unit: '69-301', tenant: null,
  status: 'open', state: 'open', assignedTo: null, createdAt: '2026-10-03T12:00:00Z', completedAt: null, scheduledFor: null, dueDate: null,
  items: null, noAction: null, costCents: null, hasCharges: false, approved: false, completedBy: null, ...x,
});
check('units and properties match the way the office types them', () => {
  assert.equal(unitKey('Apt 69-301'), unitKey('69-301'));
  assert.equal(samePlace(ins({}), { property: 'Carriage-Regency', unit: '69-301' }), true);
  assert.equal(samePlace(ins({}), { property: 'Hillside Gardens', unit: '69-301' }), false);
  assert.equal(samePlace(ins({}), { property: 'Hillside Gardens', unit: '69-301' }, true), true, 'only one property has the unit');
});
check('the inspection: at the unit, around the move-out, the one created nearest it; cancelled never', () => {
  const m = { property: 'Carriage-Regency', unit: '69-301', moveOut: '2026-10-02', notice: '2026-09-01' };
  const list = [
    ins({ id: 6, createdAt: '2026-10-02T12:00:00Z', state: 'cancelled' }),
    ins({ id: 7, createdAt: '2026-10-05T12:00:00Z' }),
    ins({ id: 8, createdAt: '2026-09-30T12:00:00Z' }),
    ins({ id: 9, createdAt: '2026-05-01T12:00:00Z' }),
  ];
  assert.equal(findInspection(m, list)?.id, 8);
  assert.equal(findInspection({ ...m, unit: '69-302' }, list), null);
  assert.equal(findInspection({ ...m, moveOut: '2026-04-01', notice: null }, [ins({ id: 9, createdAt: '2026-05-01T12:00:00Z' })])?.id, 9, 'up to 120 days after');
});
check('an inspection done late still counts, until the unit\u2019s next turn (11/2026: 4-2N, 73-C06)', () => {
  const m = { property: 'Lisbon Street Apartments', unit: '4-2N', moveOut: '2026-03-04', notice: null };
  const late = [ins({ id: 40910, property: 'Lisbon Street Apartments', unit: '4-2N', createdAt: '2026-10-14T12:00:00Z' })];
  assert.equal(findInspection(m, late)?.id, 40910, '224 days after, nothing in between: it is this move-out\u2019s');
  assert.equal(findInspection({ ...m, until: '2026-07-01' }, late), null, 'after the unit\u2019s next turn it belongs to the next tenant');
});
check('only technicians are ranked: vendors and admins are left out; an inspection is his work (Paulo Mercer, week of 11/9/2026: 13 orders + 1 inspection = 14, as AppWork)', () => {
  const c = (id: number, who: string, type: string | null, kind: 'order' | 'inspection' = 'order') => wo({ orderId: id, kind, assignedTo: who, assignedToType: type,
    state: 'completed', createdAt: '2026-11-03T12:00:00Z', completedAt: '2026-11-03T15:00:00Z' });
  const t = techTable([c(1, 'Tech A', 'tech'), c(2, 'ACME Plumbing', 'vendor'), c(3, 'Office', 'admin'), c(4, 'Tech A', 'tech', 'inspection'), c(5, 'Old row', null)],
    periodFor('day', '2026-11-03'), '2026-11-12');
  assert.deepEqual(t.map((r) => [r.name, r.completed]).sort(), [['Old row', 1], ['Tech A', 2]]);
  // An open inspection is open work: it counts toward his open load and the flag.
  const open = wo({ orderId: 6, kind: 'inspection', assignedTo: 'Tech A', assignedToType: 'tech', state: 'open', createdAt: '2026-11-01T12:00:00Z', completedAt: null });
  const [a] = techTable([c(1, 'Tech A', 'tech'), open], periodFor('day', '2026-11-03'), '2026-11-12');
  assert.equal(a.open, 1);
  // No timer on an inspection: it counts as done with no hours, never as hours of zero.
  const [b] = techTable([c(1, 'Tech A', 'tech', 'inspection')], periodFor('day', '2026-11-03'), '2026-11-12');
  assert.deepEqual([b.completed, b.workKnown], [1, 0]);
});

check('a quiet period points to the last day a technician completed a job before it (owner, 12/28/2026)', () => {
  const c = (id: number, who: string, type: string | null, at: string, state: 'completed' | 'open' = 'completed') => wo({ orderId: id, assignedTo: who, assignedToType: type,
    state, createdAt: '2026-11-01T12:00:00Z', completedAt: state === 'completed' ? at : null });
  const orders = [
    c(1, 'Tech A', 'tech', '2026-11-25T15:00:00Z'), c(2, 'Tech B', 'tech', '2026-11-26T03:30:00Z'), // 10:30 PM on the 25th in New York
    c(3, 'Tech A', 'tech', '2026-11-20T15:00:00Z'), c(4, 'ACME Plumbing', 'vendor', '2026-11-26T15:00:00Z'), c(5, 'Tech Out', 'tech', '2026-11-27T15:00:00Z'),
    c(6, 'Tech A', 'tech', '', 'open'), c(7, 'Tech A', 'tech', '2026-11-30T15:00:00Z'), // after the period
  ];
  const s = { openLimit: 10, staleDays: 7, minToRank: 3, exclude: ['Tech Out'] };
  assert.deepEqual(lastWorkedDay(orders, '2026-11-28', s), { day: '2026-11-25', done: 2 }, 'not the vendor’s day, nor one left out of the ranking');
  assert.deepEqual(lastWorkedDay(orders, '2026-11-25', s), { day: '2026-11-20', done: 1 }, 'the period’s own first day is not before it');
  assert.equal(lastWorkedDay(orders, '2026-11-20', s), null, 'nothing earlier');
});

check('hours worked are counted day by day from when the timers ran, on any job (owner, 12/3/2026)', () => {
  const m = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  const evs = [ev('assigned', '2026-11-30T12:00:00Z'),
    // Time on it before it came to him is someone else's.
    ev('stop_timer', '2026-11-29T15:00:00Z', { from: '2026-11-29T13:00:00Z', to: '2026-11-29T15:00:00Z' }),
    ev('start_timer', '2026-12-01T13:00:00Z', { from: '2026-12-01T13:00:00Z', to: null }),
    ev('stop_timer', '2026-12-01T16:30:00Z', { from: '2026-12-01T13:00:00Z', to: '2026-12-01T16:30:00Z' }),
    ev('stop_timer', '2026-12-01T16:30:01Z', { from: '2026-12-01T13:00:00Z', to: '2026-12-01T16:30:00Z' }),
    // Typed in by hand: AppWork sets "from" that much before it was typed, so it is kept as typed.
    ev('add_timer', '2026-12-01T19:00:00Z', { from: '2026-12-01T18:00:00Z', to: '2026-12-01T19:00:00Z' }),
    // Still running when read: counts up to the read.
    ev('start_timer', '2026-12-02T14:00:00Z', { from: '2026-12-02T14:00:00Z', to: null })];
  const spans = timerSpans(evs, '2026-12-02T16:00:00Z');
  assert.deepEqual(spans, [[m('2026-12-01T13:00:00Z'), 210], [m('2026-12-01T18:00:00Z'), 60, 1], [m('2026-12-02T14:00:00Z'), 120]], 'the same stretch twice counts once');
  assert.deepEqual(timerSpans(evs.slice(0, 6), null).length, 2, 'a timer still running with no read time is not guessed');
  assert.deepEqual(dayMinutes(spans, periodFor('day', '2026-12-01')), { byDay: { '2026-12-01': 270 }, minutes: 270, leftOut: 0 });
  assert.deepEqual(dayMinutes(spans, periodFor('week', '2026-12-01')).byDay, { '2026-12-01': 270, '2026-12-02': 120 }, 'each day its own');
  // Two jobs timed at once count once; a timer left running all night is left out, and said.
  const other: Span[] = [[m('2026-12-01T15:00:00Z'), 120], [m('2026-12-01T20:00:00Z'), (JOB_HOURS_CAP + 4) * 60]];
  assert.deepEqual(dayMinutes([...spans, ...other], periodFor('day', '2026-12-01')), { byDay: { '2026-12-01': 300 }, minutes: 300, leftOut: 1 });
  // A stretch past midnight in New York (11 PM to 1 AM) counts an hour on each day.
  const late: Span[] = [[m('2026-12-02T04:00:00Z'), 120]];
  assert.deepEqual(dayMinutes(late, periodFor('week', '2026-12-01')).byDay, { '2026-12-01': 60, '2026-12-02': 60 });
  // Time typed late at night counts on the day it was typed, even though AppWork's "from" is the day before.
  const typed: Span[] = [[m('2026-12-02T02:00:00Z'), 600, 1]];
  assert.deepEqual(dayMinutes(typed, periodFor('week', '2026-12-01')), { byDay: {}, minutes: 0, leftOut: 1 }, 'ten hours typed is over the cap');
  assert.deepEqual(dayMinutes([[m('2026-12-02T15:00:00Z'), 120, 1]], periodFor('week', '2026-12-01')).byDay, { '2026-12-02': 120 });
  // Accepted as real time by someone with Edit: the ten hours count, on the day they were typed.
  assert.deepEqual(dayMinutes([[m('2026-12-02T02:00:00Z'), 600, 2]], periodFor('week', '2026-12-01')), { byDay: { '2026-12-02': 600 }, minutes: 600, leftOut: 0 });
  assert.equal(typedOverCap([m('2026-12-02T02:00:00Z'), 600, 1]), true);
  assert.equal(typedOverCap([m('2026-12-02T02:00:00Z'), 600, 2]), false, 'accepted already');
  assert.equal(typedOverCap([m('2026-12-02T02:00:00Z'), 600]), false, 'timed, not typed: a timer left running is never accepted');

  // In the table: a technician with nothing finished that day still worked 4.5 hours.
  const open = wo({ orderId: 7, assignedTo: 'Tech B', assignedToType: 'tech', state: 'open', createdAt: '2026-11-30T12:00:00Z', completedAt: null, spans });
  const [b] = techTable([open], periodFor('day', '2026-12-01'), '2026-12-03');
  assert.deepEqual([b.completed, b.hours, b.openHours, b.open], [0, 4.5, 4.5, 1]);
  // A finished job's hours are when its timers ran, not start to done (90 minutes timed, 8 hours start to done).
  const done = wo({ orderId: 8, assignedTo: 'Tech B', assignedToType: 'tech', state: 'completed', createdAt: '2026-12-01T12:00:00Z',
    completedAt: '2026-12-01T21:00:00Z', workMinutes: 480, spans: [[m('2026-12-01T19:00:00Z'), 90]] });
  const [c] = techTable([open, done], periodFor('day', '2026-12-01'), '2026-12-03');
  assert.deepEqual([c.completed, c.hours, c.openHours, c.workMinutes], [1, 6, 4.5, 480], 'finished and unfinished added up; start to complete kept apart');
  // Worked on Monday, finished Wednesday: Monday's hours are on Monday.
  const later = wo({ orderId: 9, assignedTo: 'Tech C', assignedToType: 'tech', state: 'completed', createdAt: '2026-11-30T12:00:00Z',
    completedAt: '2026-12-03T15:00:00Z', workMinutes: 3000, spans: [[m('2026-12-01T14:00:00Z'), 300], [m('2026-12-03T14:00:00Z'), 60]] });
  const [e] = techTable([later], periodFor('day', '2026-12-01'), '2026-12-04');
  assert.deepEqual([e.completed, e.hours], [0, 5]);
  assert.deepEqual(techTable([later], periodFor('day', '2026-11-28'), '2026-12-04'), [], 'nobody listed for a day nothing was done or timed');
  const [d] = techTable([open], periodFor('day', '2026-11-28'), '2026-12-03');
  assert.deepEqual([d.hours, d.openHours], [null, 0], 'no hours on a day he did not time it');
});

/* --------------------------------------------------------- move-out status */

check('the process: inspected within the days allowed', () => {
  const none = moveOutStatus({ moveOut: '2026-11-11' }, null, '2026-11-12', 3);
  assert.deepEqual([none.state, none.dueBy, none.overdue, none.urgency], ['none', '2026-11-14', -2, 'act']);
  const late = moveOutStatus({ moveOut: '2026-10-01' }, ins({ assignedTo: 'Jose' }), '2026-11-12', 3);
  assert.deepEqual([late.state, late.urgency, late.overdue], ['assigned', 'late', 39]);
  const fresh = moveOutStatus({ moveOut: '2026-11-11' }, ins({ createdAt: '2026-11-11T12:00:00Z' }), '2026-11-12', 3);
  assert.deepEqual([fresh.state, fresh.urgency], ['unassigned', 'act']);
  const assigned = moveOutStatus({ moveOut: '2026-11-11' }, ins({ assignedTo: 'Jose', createdAt: '2026-11-11T12:00:00Z' }), '2026-11-12', 3);
  assert.deepEqual([assigned.state, assigned.urgency], ['assigned', 'watch']);
  const done = moveOutStatus({ moveOut: '2026-10-01' }, ins({ state: 'completed', assignedTo: 'Jose', completedAt: '2026-10-03T15:00:00Z', createdAt: '2026-10-01T15:00:00Z' }), '2026-11-12', 3);
  assert.deepEqual([done.state, done.urgency, done.onTime, done.toCreate, done.toDone], ['done', 'ok', true, 0, 2]);
  const slow = moveOutStatus({ moveOut: '2026-10-01' }, ins({ state: 'completed', completedAt: '2026-10-09T15:00:00Z' }), '2026-11-12', 3);
  assert.deepEqual([slow.onTime, slow.urgency], [false, 'ok']);
  const soon = moveOutStatus({ moveOut: '2026-11-30' }, null, '2026-11-12', 3);
  assert.deepEqual([soon.state, soon.urgency], ['scheduled', 'watch']);
});

/* ------------------------------------------------------------- technicians */

check('competition ranking: ties share, the next skips', () => {
  const rows = [{ v: 5 }, { v: 9 }, { v: 9 }, { v: 1 }];
  const r = rankBy(rows, (x) => x.v, 'high');
  assert.deepEqual(rows.map((x) => r.get(x)), [3, 1, 1, 4]);
});
check('technicians ranked by completed, open-to-done and hands-on time; few jobs listed but not ranked; too many open flagged', () => {
  const done = (id: number, who: string, created: string, completed: string, mins: number | null) =>
    wo({ orderId: id, assignedTo: who, assignedToId: who.length, state: 'completed', createdAt: created, completedAt: completed, workMinutes: mins });
  const orders: WorkOrder[] = [
    done(1, 'Ana', '2026-11-03T12:00:00Z', '2026-11-03T16:00:00Z', 60), done(2, 'Ana', '2026-11-03T12:00:00Z', '2026-11-04T12:00:00Z', 30),
    done(3, 'Ana', '2026-11-05T12:00:00Z', '2026-11-05T14:00:00Z', 40),
    done(4, 'Bobby', '2026-11-03T12:00:00Z', '2026-11-06T12:00:00Z', 90), done(5, 'Bobby', '2026-11-03T12:00:00Z', '2026-11-07T12:00:00Z', 80),
    done(6, 'Bobby', '2026-11-03T12:00:00Z', '2026-11-07T12:00:00Z', 100), done(7, 'Bobby', '2026-11-04T12:00:00Z', '2026-11-08T12:00:00Z', 70),
    done(8, 'Cy', '2026-11-03T12:00:00Z', '2026-11-03T13:00:00Z', 10),
    done(9, 'Ana', '2026-10-01T12:00:00Z', '2026-10-02T12:00:00Z', 10), // outside the week
    ...Array.from({ length: 12 }, (_, i) => wo({ orderId: 100 + i, assignedTo: 'Bobby', assignedToId: 5, createdAt: '2026-10-20T12:00:00Z' })),
  ];
  const t = techTable(orders, periodFor('week', '2026-11-05'), '2026-11-12');
  const by = Object.fromEntries(t.map((r) => [r.name, r]));
  assert.equal(by.Ana.completed, 3);
  assert.equal(by.Ana.leadHours, 4);
  assert.equal(by.Ana.workMinutes, 40);
  assert.equal(by.Bobby.completed, 4);
  // Ana: completed 2nd, lead 1st, work 1st = 4. Bobby: 1st, 2nd, 2nd = 5.
  assert.equal(by.Ana.rank, 1);
  assert.equal(by.Bobby.rank, 2);
  assert.equal(by.Cy.rank, null, 'one job is not enough to rank');
  assert.equal(by.Bobby.open, 12);
  assert.equal(by.Ana.hours, null, 'start to done is how long a job took, not hours: with no timer logs there are no hours (owner, 12/3/2026)');
  assert.equal(by.Bobby.flags.length, 2);
  assert.equal(t[0].name, 'Ana');
  assert.equal(t[t.length - 1].name, 'Cy');
});
check('hours on jobs: a timer left running past the cap is not counted', () => {
  const at = Math.floor(Date.parse('2026-11-03T14:00:00Z') / 60_000);
  const o = (id: number, mins: number, start: number) => wo({ orderId: id, assignedTo: 'A', assignedToType: 'tech', state: 'completed', createdAt: '2026-11-03T00:00:00Z',
    completedAt: '2026-11-03T20:00:00Z', workMinutes: mins, spans: [[start, mins]] });
  const [r] = techTable([o(1, 90, at), o(2, 30, at + 120), o(3, JOB_HOURS_CAP * 60 + 1, at)], periodFor('day', '2026-11-03'), '2026-11-12');
  assert.deepEqual([r.hours, r.hoursLeftOut, r.workKnown], [2, 1, 3]);
});
check('when nobody has timers the hands-on measure is left out of everyone\'s score', () => {
  const o = (id: number, who: string, h: number) => wo({ orderId: id, assignedTo: who, state: 'completed', createdAt: '2026-11-03T00:00:00Z',
    completedAt: new Date(Date.parse('2026-11-03T00:00:00Z') + h * 3_600_000).toISOString() });
  const t = techTable([o(1, 'A', 1), o(2, 'A', 2), o(3, 'B', 5), o(4, 'B', 6)], periodFor('month', '2026-11-12'), '2026-11-12', { openLimit: 10, staleDays: 7, minToRank: 2, exclude: [] });
  assert.equal(t[0].ranks.work, null);
  assert.equal(t[0].score, 2);
});

/* ---------------------------------------------------------------- periods */

check('day, week (Monday to Sunday) and month periods, and stepping through them', () => {
  assert.deepEqual(periodFor('week', '2026-11-12'), { from: '2026-11-09', to: '2026-11-15' });
  assert.deepEqual(periodFor('month', '2026-02-10'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(shiftPeriod('month', periodFor('month', '2026-01-31'), 1), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(shiftPeriod('week', periodFor('week', '2026-11-12'), -1), { from: '2026-11-02', to: '2026-11-08' });
});
check('portfolios as the collections reports group them', () => {
  // The portfolio is now the property's portfolio group: see "move-outs are read where Administration › Properties says" below.
});

check('one rule for "needs action": an inspection linked by hand counts by its own state (CMP-02)', () => {
  const today = '2026-11-17';
  const mo = (move_out: string, insp: any, extra: any = {}) => ({ move_out, reoccupied_on: null, ...extra,
    status: moveOutStatus({ moveOut: move_out }, insp, today, 3) });
  const rows = [
    mo('2026-10-18', { state: 'assigned', assignedTo: 'Tech Two', createdAt: '2026-10-19T12:00:00Z', completedAt: null }, { linked: true }), // linked by hand, 27 days overdue
    mo('2026-11-03', { state: 'assigned', assignedTo: 'Tech Two', createdAt: '2026-11-04T12:00:00Z', completedAt: null }, { linked: true }), // linked, overdue
    mo('2026-11-16', null),                                                                            // nothing in AppWork
    mo('2026-11-15', { state: 'open', assignedTo: null, createdAt: '2026-11-15T12:00:00Z', completedAt: null }), // nobody on it
    mo('2026-11-15', { state: 'assigned', assignedTo: 'Tech One', createdAt: '2026-11-15T12:00:00Z', completedAt: null }), // on time still
    mo('2026-11-01', { state: 'completed', assignedTo: 'Tech One', createdAt: '2026-11-01T12:00:00Z', completedAt: '2026-11-02T15:00:00Z' }),
    mo('2026-10-20', null, { reoccupied_on: '2026-11-10' }),                                          // let again: past the question
    mo('2026-11-25', null),                                                                            // not moved out yet
  ];
  // The menu once said 2 here (hand-linked counted as handled); the page said 4.
  assert.deepEqual(actionCounts(rows, today), { act: 4, none: 1, unassigned: 1, overdue: 2 });
  assert.equal(needsAction(rows[0], today), true);
  assert.equal(needsAction(rows[6], today), false);
  assert.equal(needsAction(rows[7], today), false);
  // Move-outs, Today, the menu and Home all use it; nobody counts a hand-linked one as handled.
  assert.ok(/const needsAction = \(m: MoveOut\) => actionDue\(m\.status\);/.test(readFileSync('app/compliance/move-outs/MoveOutsView.tsx', 'utf8')));
  assert.ok(/moved\.filter\(\(m\) => needsAction\(m, today\)\)/.test(readFileSync('app/compliance/page.tsx', 'utf8')));
  for (const f of ['lib/module-status.ts', 'lib/home-queue.ts']) {
    const s = readFileSync(f, 'utf8');
    assert.ok(/await complianceNeeds\((supabase|sb)\)/.test(s), f);
    assert.ok(!/inspection_id == null/.test(s), `${f} still counts a hand-linked inspection as handled`);
  }
  const data = readFileSync('lib/compliance-data.ts', 'utf8');
  assert.ok(/\.\.\.actionCounts\(rows, today\)/.test(data) && /r\.inspection_id != null \? \(raw\.insps\.get/.test(data));
  assert.equal(actionDue({ state: 'scheduled', urgency: 'act' }), false);
});

check('anyone with a Compliance area is told when data was last read, not only Move-outs or setup', () => {
  const data = readFileSync('lib/compliance-data.ts', 'utf8');
  const body = data.slice(data.indexOf('export async function lastRuns'), data.indexOf('const INSP_COLS'));
  // Without Compliance setup › Data reads (or when limited) the times come from the RPC, never an empty runs table.
  assert.ok(/if \(limited \|\| !holds\(perms, 'compliance\.settings\.reads', 'view'\)\) \{\s+const \{ data \} = await db\.rpc\('compliance_run_times'\)/.test(body));
  const sql = readFileSync('scripts/sql/2026-11-23-compliance-run-times-any-area.sql', 'utf8');
  assert.ok(/\) x where private\.sees_module\('compliance'\);/.test(sql), 'the RPC answers anyone with any Compliance area');
  assert.ok(/revoke execute on function public\.compliance_run_times\(\) from public, anon;/.test(sql));
  // Today shows the technicians only with its own Technicians summary part (owner's rule 2: not the Technicians page).
  const today = readFileSync('app/compliance/page.tsx', 'utf8');
  assert.ok(/const techs = !limited && holds\(p, 'compliance\.today\.technicians', 'view'\);/.test(today));
  assert.ok(/\{techs && <Card aria-label="Technicians yesterday">/.test(today) && !/\{!limited && <Card/.test(today));
});

check('a calm state is the shared neutral tone, never a module word of its own (consistency sweep)', () => {
  assert.equal(inspectionTone({ state: 'scheduled', overdue: 0 }), 'neutral');
  assert.equal(openTone({ open: 2, openOver: false }, 10), 'neutral');
  assert.equal(openTone({ open: 12, openOver: false }, 10), 'stop');
});

check('one Compliance read at a time: the database holds one running row, and a second start is "already being read"', () => {
  const run = readFileSync('lib/compliance-run.ts', 'utf8');
  const body = run.slice(run.indexOf('export async function runCompliance'), run.indexOf('const issues: string[] = [];'));
  assert.ok(/insErr\?\.code === '23505'\) return \{ ok: false, skipped: true/.test(body), 'a unique violation is a skip');
  assert.ok(!/\.eq\('status', 'running'\)\.order\('started_at'/.test(body), 'no check-then-insert');
  const sql = readFileSync('scripts/sql/2027-01-26-compliance-one-run.sql', 'utf8');
  assert.ok(/create unique index if not exists compliance_runs_one_running on public\.compliance_runs \(\(true\)\) where status = 'running';/.test(sql));
});

check('Compliance pages use the shared property filter and the shared action hook, never Collections’ or their own', () => {
  for (const f of ['app/compliance/make-ready/MakeReadyView.tsx', 'app/compliance/move-outs/MoveOutsView.tsx', 'app/compliance/violations/ViolationsView.tsx']) {
    const src = readFileSync(f, 'utf8');
    assert.ok(/<PropertyFilter /.test(src), `${f} shows <PropertyFilter>`);
    assert.ok(/matchesPick\(foundation, /.test(src), `${f} filters with matchesPick`);
    assert.ok(!/components\/collections\/useAct/.test(src), `${f} uses useRun`);
  }
});

check('move-outs are read where Administration › Properties says: managed Rent Manager properties, their locations and portfolio groups', () => {
  const f = buildFoundation([
    { id: 'p1', name: 'Wethersfield Apartments', parent_property_id: null, rm_location_id: 3, rm_property_id: 11, active: true },
    { id: 'p1a', name: 'North Wing', parent_property_id: 'p1', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'p2', name: '101 Benton Street', parent_property_id: null, rm_location_id: 17, rm_property_id: 11, active: true },
    // "No longer managed": its location has nothing else, so it is not read at all.
    { id: 'p3', name: 'Tower One', parent_property_id: null, rm_location_id: 14, rm_property_id: 5, active: false },
  ], [{ id: 'g1', name: 'Elm Hill Holdings', kind: 'portfolio', members: ['p1'] }], [
    { location_id: 3, property_id: 11, location_name: 'Nova South', short_name: 'WA', name: 'Wethersfield Apartments' },
    { location_id: 3, property_id: 99, location_name: 'Nova South', short_name: 'OFF', name: 'Office account' },
    { location_id: 17, property_id: 11, location_name: 'SBM', short_name: 'BEN', name: '101 Benton Street' },
    { location_id: 14, property_id: 5, location_name: 'Hartford', short_name: 'T1', name: 'Tower One' },
  ]);
  const places = moveOutPlaces(f);
  assert.deepEqual(places.locations.map((l) => l.id).sort((a, b) => a - b), [3, 17], 'only locations with a managed property');
  assert.deepEqual(places.property(3, 11), { id: 'p1', portfolio: 'Elm Hill Holdings' });
  // The same PropertyID in another location is another property: never carried across.
  assert.deepEqual(places.property(17, 11), { id: 'p2', portfolio: '' });
  assert.equal(places.property(3, 99), null, 'a Rent Manager property not in the portal (the office’s own) is left out');
  assert.equal(places.property(14, 5), null, 'no longer managed is left out');
  // The management company's own property is managed and tied (in its own portfolio group): Setup leaves it out.
  const setup = moveOutPlaces(f, ['17:11']);
  assert.equal(setup.property(17, 11), null, 'left out on Setup');
  assert.deepEqual(setup.property(3, 11), { id: 'p1', portfolio: 'Elm Hill Holdings' }, 'the same PropertyID in another location still counts');
  assert.deepEqual(setup.locations.map((l) => l.id), [3], 'a location whose only managed property is left out is not read');
  const run = readFileSync('lib/compliance-run.ts', 'utf8');
  assert.ok(/moveOutPlaces\(await loadPropertyFoundation\(db\), settings\.excluded_properties\)/.test(run) && !/LOCATIONS|excludedProperty|portfolioOf/.test(run), 'the read keeps no list of its own');
  assert.ok(/if \(notManaged\) issues\.push/.test(run), 'what is left out is said on the run');
});

check('a move-out sits in the part its unit is in, through the shared resolver, never across locations', () => {
  const sql = readFileSync('scripts/sql/2027-01-30-compliance-move-outs-in-parts.sql', 'utf8');
  // The one resolver Collections uses, from the move-out's Rent Manager property; no walk of its own.
  assert.ok(/coalesce\(private\.part_for_rm_unit\(loc, coalesce\(rm_id, p\.rm_property_id\), unit_id, unit_name\), top\.id\)/.test(sql));
  assert.ok(/create trigger compliance_move_outs_property before insert or update on public\.compliance_move_outs\s+for each row execute function private\.fill_property_move_out\(\);/.test(sql));
  // Placed again when its keys change or while it sits at the Rent Manager property; a property a writer set is kept.
  assert.ok(/new\.location_id, new\.rm_property_id, new\.property, new\.unit, new\.rm_unit_id/.test(sql));
  assert.ok(/if new\.property_id is distinct from old\.property_id then return new; end if;/.test(sql));
  // The shared stamp is carried whole: Collections' lines unchanged, the move-outs line placed in parts.
  assert.ok(/update collections_cases\s+set property_id = private\.collections_place\(/.test(sql));
  assert.ok(/update compliance_move_outs\s+set property_id = private\.compliance_move_out_place\(location_id, rm_property_id, rm_unit_id, unit, property\)/.test(sql));
  assert.ok(!/fill_property_rm\(\)/.test(sql.replace(/\/\*[\s\S]*?\*\//g, '')), 'the shared rm fill stays as it is for collections_alloc_groups');
});

/* ======================================================= AppWork's lists */
const { readPages } = await import('../lib/appwork.ts');
const fakeList = (n: number, size = 100) => {
  const rows = Array.from({ length: n }, (_, k) => ({ id: 5000 + k }));
  const asked: number[] = [];
  return { asked, page: async (p: number) => { asked.push(p); return { entries: rows.slice(p * size, (p + 1) * size), total: 9999 }; } };
};
await (async () => {
  try {
    // A property with fewer than 100 orders: all of them are on page 0 (Dec 2026: such properties had none in the portal).
    const small = fakeList(57);
    const got = await readPages(small.page);
    assert.equal(got.length, 57); assert.deepEqual(small.asked, [0]);
    // A bigger one: every page from 0 to the short one, the first 100 included.
    const big = fakeList(250);
    const all = await readPages(big.page);
    assert.equal(all.length, 250); assert.deepEqual(big.asked, [0, 1, 2]); assert.equal(all[0].id, 5000);
    // Exactly a page: one empty page more ends it.
    const even = fakeList(200);
    assert.equal((await readPages(even.page)).length, 200); assert.deepEqual(even.asked, [0, 1, 2]);
    // A list that answers page 0 as page 1 would repeat rows: each is kept once.
    const rows = Array.from({ length: 130 }, (_, k) => ({ id: k + 1 }));
    const oneBased = async (p: number) => ({ entries: rows.slice(Math.max(0, p - 1) * 100, Math.max(1, p) * 100) });
    assert.equal((await readPages(oneBased)).length, 130);
    console.log('ok   AppWork lists are read from page 0, to the short page, each row once');
  } catch (e) { failures++; console.log('FAIL AppWork lists are read from page 0, to the short page, each row once'); console.log(e); }
})();

/** A made-up orders table that answers as PostgREST does: 1,000 rows at most, and a bulk save that names every
    column any of its rows has and writes null where a row lacks it. `fail` answers a request with an error. */
const ordersDb = (rows: any[], fail: (ask: { after: number | null; ids: number[] | null; cols: string }) => any = () => null) => {
  const table = new Map<number, any>(rows.map((r) => [r.order_id, { ...r }]));
  const asked: { after: number | null; ids: number[] | null; cols: string }[] = [];
  const from = () => {
    const ask = { after: null as number | null, ids: null as number[] | null, cols: '' };
    let limit = 1000;
    const q: any = {
      select: (c: string) => { ask.cols = c; return q; }, gt: (_: string, v: number) => { ask.after = v; return q; },
      in: (_: string, v: number[]) => { ask.ids = v; return q; }, order: () => q, limit: (n: number) => { limit = Math.min(n, 1000); return q; },
      then: (ok: any, no: any) => Promise.resolve().then(() => {
        asked.push({ ...ask });
        const error = fail(ask);
        if (error) return { data: null, error };
        const cols = ask.cols.split(',').map((c) => c.trim());
        const data = [...table.values()].filter((r) => (ask.after == null || r.order_id > ask.after) && (!ask.ids || ask.ids.includes(r.order_id)))
          .sort((x, y) => x.order_id - y.order_id).slice(0, limit).map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
        return { data, error: null };
      }).then(ok, no),
      upsert: async (part: any[]) => {
        const all = [...new Set(part.flatMap((r) => Object.keys(r)))];
        for (const r of part) table.set(r.order_id, { ...(table.get(r.order_id) ?? {}), ...Object.fromEntries(all.map((c) => [c, r[c] ?? null])) });
        return { error: null };
      },
    };
    return q;
  };
  return { db: { from }, table, asked };
};
const timedOut = { code: '57014', message: 'canceling statement due to statement timeout' };

await (async () => {
  const name = 'the kept orders are read whole by key, past 1,000 rows, without their events (Dec 23 2026)';
  try {
    const { keptOrders } = await import('../lib/compliance-run.ts');
    // Ids with gaps, as AppWork's are.
    const rows = Array.from({ length: 2345 }, (_, k) => ({ order_id: (k + 1) * 3, detail: k % 2 === 0, timing_raw: [{ event_name: 'stop_timer' }] }));
    const t = ordersDb(rows);
    const kept = await keptOrders(t.db, 1);
    assert.equal(kept.size, 2345);
    assert.equal(kept.get(2345 * 3)?.detail, true);
    assert.deepEqual(t.asked.map((a) => a.after), [null, 3000, 6000, 7035], 'each page starts after the last id; an empty one ends it');
    assert.ok(t.asked.every((a) => !/timing_raw/.test(a.cols)), 'the events are not asked for');
    assert.ok(!('timing_raw' in kept.get(3)));
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'a page that times out is asked once more; twice, or any other error, stops the read (Dec 23 2026)';
  try {
    const { keptOrders, loadKeptEvents } = await import('../lib/compliance-run.ts');
    const rows = Array.from({ length: 2500 }, (_, k) => ({ order_id: k + 1, detail: true, timing_raw: [] }));
    let n = 0;
    const once = ordersDb(rows, (a) => (a.after === 1000 && ++n === 1 ? timedOut : null));
    assert.equal((await keptOrders(once.db, 1)).size, 2500, 'whole after one timeout');
    assert.deepEqual(once.asked.map((a) => a.after), [null, 1000, 1000, 2000, 2500]);
    const twice = ordersDb(rows, (a) => (a.after === 1000 ? timedOut : null));
    await assert.rejects(() => keptOrders(twice.db, 1), /could not be read: canceling statement/);
    assert.deepEqual(twice.asked.map((a) => a.after), [null, 1000, 1000], 'two tries, then it stops');
    const other = ordersDb(rows, () => ({ code: '42501', message: 'permission denied' }));
    await assert.rejects(() => keptOrders(other.db, 1), /permission denied/);
    assert.equal(other.asked.length, 1, 'only a timeout is asked again');
    const ev = ordersDb(rows, () => timedOut);
    await assert.rejects(() => loadKeptEvents(ev.db, new Map([[1, {}]]), [1], 1), /events could not be read/);
    assert.equal(ev.asked.length, 2);
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'nothing saved is lost because it was not loaded: events, hours, timers and who completed it (Dec 23 2026)';
  try {
    const { keptOrders, loadKeptEvents, needsKeptEvents, orderToKeep, saveOrders } = await import('../lib/compliance-run.ts');
    const events = (id: number, day: string) => [
      { id: id * 10 + 1, event_name: 'assigned', datetime: `${day}T12:00:00Z`, assigned_to: 'Sam Sample', assigned_to_id: 901, assigned_to_type: 'Technician' },
      { id: id * 10 + 2, event_name: 'start_timer', from: `${day}T13:00:00Z`, datetime: `${day}T13:00:00Z` },
      { id: id * 10 + 3, event_name: 'stop_timer', from: `${day}T13:00:00Z`, to: `${day}T15:00:00Z`, datetime: `${day}T15:00:00Z` },
      { id: id * 10 + 4, event_name: 'completed', datetime: `${day}T16:00:00Z`, completed_by: 'Sam Sample' }];
    const listed = (id: number, status = 'completed', at: string | null = '2026-06-02T16:00:00Z') => ({ id, status, property_id: 1, property_name: 'Sample House', unit_number: '1A',
      assigned_to: 'Sam Sample', assigned_to_id: 901, assigned_to_type: 'Technician', created_at: '2026-06-01T12:00:00Z', completed_at: at });
    const full = (id: number) => ({ ...listed(id), events: events(id, '2026-06-02') });
    const t = ordersDb([]);
    const seen1 = '2026-06-03T10:00:00.000Z', seen2 = '2026-06-04T10:00:00.000Z';
    // The first run reads 1, 2 and 3 in full.
    await saveOrders(t.db, [1, 2, 3].map((id) => orderToKeep(normalizeOrder(listed(id), full(id)), full(id), undefined, seen1).row));
    const before = structuredClone([1, 2, 3].map((id) => t.table.get(id)));
    assert.ok(before.every((r) => r.timing_raw.length === 4 && r.work_minutes === 180 && r.work_spans.length && r.started_at), 'saved with its events and hours');
    // The next run: 1 and 2 did not change and their events are not loaded; 3 is read again, 4 is new, in the same save.
    const kept = await keptOrders(t.db, 1);
    const rows = [orderToKeep(normalizeOrder(listed(1)), undefined, kept.get(1), seen2).row, orderToKeep(normalizeOrder(listed(3), full(3)), full(3), kept.get(3), seen2).row,
      orderToKeep(normalizeOrder(listed(2)), undefined, kept.get(2), seen2).row, orderToKeep(normalizeOrder(listed(4)), undefined, undefined, seen2).row];
    assert.ok(!('timing_raw' in rows[0]) && 'timing_raw' in rows[1]);
    await saveOrders(t.db, rows);
    for (const [i, id] of [1, 2, 3].entries()) assert.deepEqual(t.table.get(id), { ...before[i], seen_at: seen2 }, `order ${id} keeps everything saved`);
    assert.ok(t.table.has(4));
    // The made-up table does write null where a mixed save leaves a column out, so this test would catch one.
    const mixed = ordersDb([{ order_id: 1, timing_raw: [1] }, { order_id: 3, timing_raw: [1] }]);
    await mixed.db.from().upsert([{ order_id: 1 }, { order_id: 3, timing_raw: [2] }]);
    assert.equal(mixed.table.get(1).timing_raw, null);
    // Loaded or not, an unchanged order comes out the same.
    const again = await keptOrders(t.db, 1); await loadKeptEvents(t.db, again, [2], 1);
    assert.equal(again.get(2).timing_raw.length, 4); assert.ok(!('timing_raw' in again.get(1)));
    const same = (k: any) => { const { order_id, ...r } = orderToKeep(normalizeOrder(listed(k.order_id)), undefined, k, seen2).row; return r; };
    assert.deepEqual(same(again.get(2)), same(again.get(1)));
    // AppWork answers an order in full without its events: the saved ones stay.
    assert.ok(!('timing_raw' in orderToKeep(normalizeOrder(listed(1), listed(1)), listed(1), again.get(1), seen2).row));
    // Whose events a run needs: only an open order, one that moved, or all of them when the rules change.
    const k = { state: 'completed', completed_at: '2026-06-02T16:00:00+00:00' }, n = { state: 'completed', completedAt: '2026-06-02T16:00:00.000Z' };
    assert.equal(needsKeptEvents(n, k, false), false);
    assert.equal(needsKeptEvents(n, k, true), true);
    assert.equal(needsKeptEvents({ ...n, completedAt: '2026-06-05T16:00:00Z' }, k, false), true);
    assert.equal(needsKeptEvents({ state: 'open', completedAt: null }, { state: 'open', completed_at: null }, false), true);
    assert.equal(needsKeptEvents({ state: 'cancelled', completedAt: null }, k, false), true);
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

/** A made-up AppWork for the reads below: its orders, the from_date of every list asked for, and ids it won't answer for. */
const madeUpAppWork = async (all: any[], fn: (aw: { asked: { from: string; status: string | null }[]; refuse: Set<number> }) => Promise<void>) => {
  const was = { fetch: globalThis.fetch, api: process.env.APPWORK_API_TOKEN, client: process.env.APPWORK_CLIENT_TOKEN };
  const aw = { asked: [] as { from: string; status: string | null }[], refuse: new Set<number>() };
  try {
    process.env.APPWORK_API_TOKEN = 'made-up'; process.env.APPWORK_CLIENT_TOKEN = 'made-up';
    globalThis.fetch = (async (u: any) => {
      const url = new URL(String(u)); const one = url.pathname.match(/\/orders\/(\d+)$/);
      if (one) return aw.refuse.has(Number(one[1])) ? new Response('no', { status: 400 }) : Response.json(all.find((x) => x.id === Number(one[1])));
      const [m, d, y] = url.searchParams.get('from_date')!.split('-'); const from = `${y}-${m}-${d}`, status = url.searchParams.get('status');
      aw.asked.push({ from, status });
      return Response.json({ entries: Number(url.searchParams.get('page_number')) ? [] : all.filter((x) => String(x.property_id) === url.searchParams.get('property_id')
        && x.created_at.slice(0, 10) >= from && (!status || x.status === status)).map(({ events, ...x }) => x) });
    }) as any;
    await fn(aw);
  } finally {
    globalThis.fetch = was.fetch;
    for (const [k, v] of [['APPWORK_API_TOKEN', was.api], ['APPWORK_CLIENT_TOKEN', was.client]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};

await (async () => {
  const name = 'both kinds of read check the same dates on both sides, and an older order never changes or drops out because a daytime read did not list it (Dec 24 2026)';
  try {
    const { readOrders, checkAgainstAppWork } = await import('../lib/compliance-run.ts');
    const worked = (id: number, day: string) => [
      { id: id * 10 + 1, event_name: 'assigned', datetime: `${day}T12:00:00Z`, assigned_to: 'Sam Sample', assigned_to_id: 901, assigned_to_type: 'Technician' },
      { id: id * 10 + 2, event_name: 'start_timer', from: `${day}T13:00:00Z`, datetime: `${day}T13:00:00Z` },
      { id: id * 10 + 3, event_name: 'stop_timer', from: `${day}T13:00:00Z`, to: `${day}T15:00:00Z`, datetime: `${day}T15:00:00Z` },
      { id: id * 10 + 4, event_name: 'completed', datetime: `${day}T16:00:00Z`, completed_by: 'Sam Sample' }];
    const o = (id: number, status: string, day: string, property = 7) => ({ id, status, property_id: property, property_name: 'Sample House', created_at: `${day}T10:00:00Z`,
      assigned_to: 'Sam Sample', assigned_to_id: 901, assigned_to_type: 'Technician',
      completed_at: status === 'completed' ? `${day}T16:00:00Z` : null, events: status === 'completed' ? worked(id, day) : [] });
    /* 1 is open since long before the 400 days, 2 is done in them, 3 is open in them, 4 is done and 5 cancelled
       before them, and 6, done before them, is the only order at its property. */
    const all: any[] = [o(1, 'assigned', '2025-09-01'), o(2, 'completed', '2026-11-01'), o(3, 'assigned', '2026-11-05'),
      o(4, 'completed', '2025-08-18'), o(5, 'cancelled', '2025-08-20'), o(6, 'completed', '2025-08-21', 8)];
    const props = [{ id: 7, name: 'Sample House' }, { id: 8, name: 'Old House' }, { id: 9, name: 'New House' }];
    const t = ordersDb([]);
    const none: any = { select: () => none, eq: () => none, order: () => none, limit: () => none, maybeSingle: async () => ({ data: null, error: null }), range: async () => ({ data: [], error: null }), upsert: async () => ({ error: null }) };
    const db = { from: (table: string) => { if (table !== 'compliance_work_orders') return none; const q = t.db.from();
      q.range = async (a: number, b: number) => { const r = await q; return { ...r, data: r.data.slice(a, b + 1) }; };
      q.update = (patch: any) => ({ in: async (_: string, ids: number[]) => { for (const id of ids) t.table.set(id, { ...t.table.get(id), ...patch }); return { error: null }; } });
      return q; } };
    const saved = (id: number) => structuredClone(t.table.get(id));
    const tick = () => new Promise((r) => setTimeout(r, 5));
    await madeUpAppWork(all, async (aw) => {
      const read = async (trigger: 'schedule' | 'daytime') => {
        await tick(); aw.asked.length = 0;
        const since = new Date().toISOString(), issues: string[] = [];
        const r = await readOrders(db, props, '2026-12-24', issues, trigger);
        const check = await checkAgainstAppWork(db, props, r.from, '2026-12-24', r.inList, [], '2026-01-01', '2026-12-24', since);
        // Every list, the read's own and the check's four, starts on the same day.
        const from = trigger === 'schedule' ? '2025-08-17' : '2025-11-19';
        assert.deepEqual([...new Set(aw.asked.map((a) => a.from))], [from], `${trigger}: one start date everywhere`);
        assert.deepEqual([...new Set(aw.asked.map((a) => a.status))].sort(), ['assigned', 'cancelled', 'completed', 'unassigned', null].sort());
        assert.equal(check.error, undefined);
        return { ...r, check, since, issues };
      };

      const morning = await read('schedule');
      assert.deepEqual([...morning.inList].sort(), [1, 2, 3, 4, 5, 6], 'the morning lists every order');
      assert.deepEqual(morning.check.mismatches, []);
      assert.deepEqual(morning.check.noOrders.map((p) => p.property), ['New House']);
      const four = saved(4), five = saved(5), six = saved(6);
      assert.equal(four.work_minutes, 180); assert.equal(four.timing_raw.length, 4);

      const day = await read('daytime');
      assert.deepEqual([...day.inList].sort(), [2, 3]);
      assert.deepEqual(day.check.mismatches, [], 'the old open order is no difference');
      assert.deepEqual(day.check.noOrders.map((p) => p.property), ['New House'], 'a property whose orders are all old has orders');
      assert.deepEqual([saved(4), saved(5), saved(6)], [four, five, six], 'older closed orders are not touched at all');
      assert.equal(saved(1).state, 'open'); assert.ok(saved(1).seen_at >= day.since, 'the old open one was looked up, so the pages count it');

      // AppWork doesn't answer for the old open one: it stays exactly as it was, and still counts.
      const one = saved(1); aw.refuse.add(1);
      const quiet = await read('daytime');
      assert.deepEqual({ ...saved(1), seen_at: null }, { ...one, seen_at: null }); assert.ok(saved(1).seen_at >= quiet.since, 'still counted on the pages');
      assert.deepEqual(quiet.check.mismatches, []); assert.ok(quiet.issues.some((i) => /1 could not be looked up/.test(i)));
      aw.refuse.clear();

      // An old closed order reopened in AppWork: the daytime read leaves it, the morning finds it, and the next daytime read keeps it open.
      Object.assign(all[3], { status: 'assigned', completed_at: null });
      const before = await read('daytime');
      assert.deepEqual(saved(4), four); assert.deepEqual(before.check.mismatches, []);
      const found = await read('schedule');
      assert.equal(saved(4).state, 'open'); assert.equal(saved(4).completed_at, null); assert.deepEqual(found.check.mismatches, []);
      const after = await read('daytime');
      assert.equal(saved(4).state, 'open'); assert.ok(saved(4).seen_at >= after.since); assert.deepEqual(after.check.mismatches, []);

      // A real difference is still found by both: an order AppWork lists as open and the portal holds as done.
      for (const [trigger, id] of [['daytime', 3], ['schedule', 5]] as const) {
        const r = await read(trigger); t.table.get(id).state = id === 3 ? 'completed' : 'open';
        const again = await checkAgainstAppWork(db, props, r.from, '2026-12-24', r.inList, [], '2026-01-01', '2026-12-24', new Date().toISOString());
        assert.equal(again.mismatches.length, 1, trigger);
      }
    });
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'how long the whole job took is kept on its read; a read that failed or was skipped has none to keep (Dec 24 2026)';
  try {
    const { recordJobTime } = await import('../lib/compliance-run.ts');
    const wrote: any[] = [];
    const db = { from: (table: string) => ({ update: (p: any) => ({ eq: async (_: string, id: string) => { wrote.push([table, id, p]); return { error: null }; } }) }) };
    await recordJobTime(db, { ok: true, id: 'r1', asOf: '2026-12-23', counts: { aw_orders: 5, seconds: 130 }, problems: 0 }, Date.now() - 200_000);
    assert.deepEqual(wrote, [['compliance_runs', 'r1', { counts: { aw_orders: 5, seconds: 130, job_seconds: 200 } }]], 'beside what the read found');
    await recordJobTime(db, { ok: false, error: 'x' }, 0);
    assert.equal(wrote.length, 1);
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

{
  check('the AppWork daytime read starts in a minute when no other scheduled job does (Dec 23 2026)', () => {
    const minutes = (f: string) => new Set(f.split(',').flatMap((p) => { const [r, step] = p.split('/'); const [a, b] = r === '*' ? [0, 59] : r.split('-').map(Number);
      const out: number[] = []; for (let m = a; m <= (b ?? a); m += Number(step ?? 1)) out.push(m); return out; }));
    // Each job's schedule as the last dated change that sets it leaves it.
    const jobs = new Map<string, string>();
    for (const f of readdirSync('scripts/sql').filter((x) => /^\d{4}-/.test(x)).sort())
      for (const m of readFileSync(`scripts/sql/${f}`, 'utf8').matchAll(/cron\.schedule\(\s*'([^']+)',\s*'([^']+)'/g)) jobs.set(m[1], m[2]);
    const [mine] = [...minutes(jobs.get('compliance-daytime')!.split(' ')[0])];
    assert.ok(jobs.size > 10);
    for (const [job, at] of jobs) if (job !== 'compliance-daytime') assert.ok(!minutes(at.split(' ')[0]).has(mine), `${job} also starts at :${mine}`);
  });
}

await (async () => {
  const name = 'the AppWork check counts an inspection completed in its days, as AppWork lists it, though created before (Dec 22 2026)';
  try {
    const { inInspectionWindow } = await import('../lib/compliance-run.ts');
    const from = '2025-11-01', to = '2025-12-31';
    assert.ok(inInspectionWindow({ created_at_aw: '2025-10-29T12:00:00Z', completed_at: '2025-11-03T12:00:00Z' }, from, to), 'created before, completed in');
    assert.ok(inInspectionWindow({ created_at_aw: '2025-11-21T12:00:00Z', completed_at: null }, from, to), 'created in, still open');
    assert.ok(!inInspectionWindow({ created_at_aw: '2025-10-01T12:00:00Z', completed_at: '2025-10-20T12:00:00Z' }, from, to), 'both before');
    assert.ok(!inInspectionWindow({ created_at_aw: '2025-10-01T12:00:00Z', completed_at: null }, from, to), 'open, created before');
    // 11:30 PM New York on Oct 31 is Nov 1 in UTC: before the days.
    assert.ok(!inInspectionWindow({ created_at_aw: '2025-10-20T12:00:00Z', completed_at: '2025-11-01T03:30:00Z' }, from, to));
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();
await (async () => {
  const name = 'an open row AppWork no longer lists is looked up by id: as AppWork has it now, gone if AppWork has none';
  try {
    const { lookUpStale } = await import('../lib/compliance-run.ts');
    const { AppworkError } = await import('../lib/appwork.ts');
    const appwork: Record<number, any> = { 11: { id: 11, status: 'completed', completed_at: '2026-12-01T15:00:00Z' }, 12: { id: 12, status: 'cancelled' } };
    const asked: number[] = [];
    const lookup = async (id: number) => { asked.push(id);
      if (id === 14) throw new AppworkError('AppWork answered 500', 500);
      if (!appwork[id]) throw new AppworkError('AppWork answered 404', 404);
      return appwork[id]; };
    const r = await lookUpStale([11, 12, 13, 14, 15], lookup, 4);
    assert.deepEqual([...r.found.keys()].sort(), [11, 12]);
    assert.deepEqual(r.gone, [13], 'a 404 is an order AppWork no longer has');
    assert.equal(r.failed, 1, 'an error is not taken for gone: it is asked again next run');
    assert.equal(r.left, 1); assert.ok(!asked.includes(15), 'past the cap waits for the next run');
    // What it then keeps: the order as AppWork has it now.
    assert.equal(normalizeOrder(r.found.get(11)).state, 'completed');
    assert.equal(normalizeOrder(r.found.get(12)).state, 'cancelled');
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

check('the daily check against AppWork: any difference is a problem, and so is a property with no orders', () => {
  const c = (open: number, completed: number, cancelled: number) => ({ open, completed, cancelled });
  const r = compareWithAppWork([
    { propertyId: 1, property: 'Maple Court', kind: 'orders', appwork: c(3, 120, 9), portal: c(3, 120, 9) },
    // Fewer than 100 orders: the read began at page 1 and kept none (Dec 2026).
    { propertyId: 2, property: 'Birch Row', kind: 'orders', appwork: c(2, 58, 1), portal: c(0, 0, 0) },
    { propertyId: 3, property: 'Cedar Hall', kind: 'orders', appwork: c(0, 0, 0), portal: c(0, 0, 0) },
    // Kept open after AppWork cancelled it.
    { propertyId: 1, property: 'Maple Court', kind: 'move-out inspections', appwork: c(4, 30, 0), portal: c(5, 30, 0) },
  ], '2026-12-21T11:00:00Z');
  assert.equal(r.properties, 3);
  assert.deepEqual(r.mismatches.map((m) => [m.property, m.kind]), [['Birch Row', 'orders'], ['Maple Court', 'move-out inspections']]);
  assert.deepEqual(r.noOrders.map((p) => p.property), ['Cedar Hall']);
  assert.equal(checkText(r.mismatches[0]), 'open: AppWork 2, the portal 0; completed: AppWork 58, the portal 0; cancelled: AppWork 1, the portal 0');
});

await (async () => {
  const name = 'the check against AppWork: an order opened, done or cancelled since the read began is not a difference; anything older is';
  try {
    const { orderMovedSince } = await import('../lib/compliance-run.ts');
    const since = '2026-12-22T17:20:00Z';
    const old = { created_at: '2026-12-01T12:00:00Z' };
    assert.equal(orderMovedSince({ created_at: '2026-12-22T17:20:23Z' }, since), true, 'opened during the read');
    assert.equal(orderMovedSince({ ...old, completed_at: '2026-12-22T17:21:41Z' }, since), true, 'completed during the read');
    assert.equal(orderMovedSince({ ...old, events: [{ event_name: 'withdrawn', datetime: '2026-12-22T17:22:00Z' }] }, since), true, 'cancelled: only its events say when');
    assert.equal(orderMovedSince({ ...old, completed_at: '2026-12-22T09:00:00Z' }, since), false, 'done before the read: the portal should have had it');
    assert.equal(orderMovedSince({ ...old, updated_at: '2026-12-22T17:22:00Z', events: [{ event_name: 'comment', datetime: '2026-12-22T17:22:00Z' }, { event_name: 'start_timer', datetime: '2026-12-22T17:22:00Z' }] }, since), false, 'an edit, a note or a timer explains nothing');
    const m = (...x: [number, number, any][]) => new Map(x.map(([id, propertyId, state]) => [id, { propertyId, state }]));
    assert.deepEqual(orderDifferences(m([1, 7, 'open'], [2, 7, 'completed'], [3, 7, 'open'], [5, 7, 'open']), m([1, 7, 'open'], [2, 7, 'open'], [4, 7, 'open'], [5, 8, 'open'])), [2, 3, 4, 5]);
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'an order keeps its history (Dec 22 2026): status events kept, reopens and handovers as they come, notes and timers left out';
  try {
    const { orderEventsOf, completerOf, awChatter, awEventKind } = await import('../lib/appwork.ts');
    const ev = [
      { id: 7, event_name: 'completed', datetime: '2026-06-03T15:00:00Z', created_by: 'Tech Ana', created_by_id: 5, created_by_type: 'Tech' },
      { id: 1, event_name: 'created', datetime: '2026-06-01T12:00:00Z', created_by: 'Office Bo', created_by_type: 'Admin' },
      { id: 2, event_name: 'assigned', datetime: '2026-06-01T12:05:00Z', tech_id: 9, assignee_name: 'Tech Cy' },
      { id: 3, event_name: 'assignment_revoked', datetime: '2026-06-02T09:00:00Z', tech_id: 9, assignee_name: 'Tech Cy' },
      { id: 4, event_name: 'assigned', datetime: '2026-06-02T09:00:00Z', tech_id: 5, assignee_name: 'Tech Ana' },
      { id: 5, event_name: 'start_timer', datetime: '2026-06-03T13:00:00Z' },
      { id: 6, event_name: 'comment', datetime: '2026-06-03T14:00:00Z' },
      // Reopened: AppWork writes a new "assigned" after the completion, then it is completed again.
      { id: 8, event_name: 'assigned', datetime: '2026-06-10T08:00:00Z', tech_id: 5, assignee_name: 'Tech Ana' },
      { id: 9, event_name: 'completed', datetime: '2026-06-11T08:00:00Z', created_by: 'Tech Ana', created_by_id: 5, created_by_type: 'Tech' },
      { id: 10, event_name: 'withdrawn', datetime: '2026-06-12T08:00:00Z', created_by: 'Office Bo', created_by_type: 'Admin' },
      { event_name: 'assigned', datetime: '2026-06-12T09:00:00Z' },   // no id: not kept, never guessed
    ];
    const h = orderEventsOf(ev);
    assert.deepEqual(h.map((e) => `${e.eventId}:${e.kind}`), ['1:created', '2:assigned', '3:revoked', '4:assigned', '7:completed', '8:assigned', '9:completed', '10:cancelled']);
    // Taken back and given on in the same minute: kept in AppWork's own order, the taking back first.
    assert.deepEqual([h[2].techId, h[3].techId], [9, 5]);
    assert.deepEqual([h[4].techId, h[4].techName], [5, 'Tech Ana'], 'a completion names whoever completed it');
    assert.equal(h[7].event, 'withdrawn', 'a status is kept by its own name');
    assert.deepEqual(completerOf(ev), { name: 'Tech Ana', id: 5, type: 'Tech' }, 'the last completion');
    assert.equal(completerOf([{ id: 1, event_name: 'assigned', datetime: '2026-06-01T00:00:00Z' }]), null);
    for (const n of ['comment', 'photo_added', 'attachment', 'note']) assert.ok(awChatter(n), n);
    for (const n of ['assigned', 'completed', 'withdrawn', 'status_changed', 'start_timer']) assert.ok(!awChatter(n), n);
    assert.equal(awEventKind('stop_timer'), null, 'timers are not history');
    assert.equal(awEventKind('reopened'), 'reopened');
    assert.equal(awEventKind('on_hold'), 'status', 'a status not seen yet is kept, by its own name');
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'a closed order is read in full once, and again when it closed another way or its completion moved (Dec 22 2026)';
  try {
    const { wantsFullRead } = await import('../lib/compliance-run.ts');
    const done = { state: 'completed', completedAt: '2026-06-03T15:00:00.000Z' };
    assert.equal(wantsFullRead(done, undefined), true, 'never kept');
    assert.equal(wantsFullRead(done, { detail: false, state: 'completed', completed_at: done.completedAt }), true, 'kept, not read in full');
    assert.equal(wantsFullRead(done, { detail: true, state: 'completed', completed_at: '2026-06-03T15:00:00+00:00' }), false, 'the same time written another way');
    assert.equal(wantsFullRead(done, { detail: true, state: 'completed', completed_at: '2026-06-01T10:00:00+00:00' }), true, 'reopened and completed again between two reads');
    assert.equal(wantsFullRead(done, { detail: true, state: 'cancelled', completed_at: null }), true, 'cancelled before, completed now');
    assert.equal(wantsFullRead({ state: 'cancelled', completedAt: null }, undefined), true, 'a cancelled order is read in full too');
    assert.equal(wantsFullRead({ state: 'cancelled', completedAt: null }, { detail: true, state: 'cancelled', completed_at: null }), false);
    assert.equal(wantsFullRead({ state: 'open', completedAt: null }, undefined), false, 'an open one is read for its timers, not "in full"');
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'the 5:45 AM read lists back to where AppWork starts every day; the daytime reads and Refresh list 400 days (Dec 24 2026)';
  try {
    const { orderListFrom, AW_DATA_START } = await import('../lib/compliance-run.ts');
    assert.equal(AW_DATA_START, '2025-08-17');
    for (const today of ['2026-12-24', '2028-03-01']) assert.equal(orderListFrom(today, 'schedule'), AW_DATA_START);
    assert.equal(orderListFrom('2026-12-24', 'daytime'), '2025-11-19');
    assert.equal(orderListFrom('2026-12-24', 'refresh'), '2025-11-19');
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

await (async () => {
  const name = 'keeping every status event changes no hours or time to done (Dec 22 2026)';
  try {
    const { timingEvents } = await import('../lib/compliance-run.ts');
    const { timeOf, timerSpans } = await import('../lib/compliance-core.ts');
    const old = [
      { event_name: 'assigned', datetime: '2026-06-01T12:00:00Z' },
      { event_name: 'start_timer', from: '2026-06-02T13:00:00Z', datetime: '2026-06-02T13:00:00Z' },
      { event_name: 'stop_timer', from: '2026-06-02T13:00:00Z', to: '2026-06-02T15:00:00Z', datetime: '2026-06-02T15:00:00Z' },
      { event_name: 'completed', datetime: '2026-06-02T16:00:00Z' },
    ];
    // A status AppWork may write that was not kept before ("accepted" would read as a start).
    const all = [...old, { event_name: 'accepted', datetime: '2026-06-01T12:30:00Z' }, { event_name: 'created', datetime: '2026-06-01T11:00:00Z' }];
    assert.deepEqual(timingEvents(all), old);
    assert.deepEqual(timeOf(timingEvents(all), { completed_at: '2026-06-02T16:00:00Z' }), timeOf(old, { completed_at: '2026-06-02T16:00:00Z' }));
    assert.deepEqual(timerSpans(timingEvents(all), '2026-06-02T16:00:00Z'), timerSpans(old, '2026-06-02T16:00:00Z'));
    const { readFileSync } = await import('node:fs');
    const run = readFileSync('lib/compliance-run.ts', 'utf8');
    assert.doesNotMatch(run.replace(/timeOf\(timingEvents\(/g, '').replace(/timerSpans\(timingEvents\(/g, ''), /(timeOf|timerSpans)\((k\.timing_raw|timing)\b/, 'the hours are worked out from the timing events only');
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

{
  const { slowDown, SLOWED_MAX } = await import('../lib/appwork.ts');
  check('a 429 waits as long as AppWork asks, else 2, 4, 8 … up to 30 seconds, eight times before it is a refusal (Dec 22 2026)', () => {
    assert.equal(slowDown('5', 0), 5000);
    assert.equal(slowDown('120', 0), 30_000);
    assert.deepEqual([0, 1, 2, 3, 4, 7].map((n) => slowDown(null, n)), [2000, 4000, 8000, 16_000, 30_000, 30_000]);
    assert.equal(slowDown('soon', 1), 4000);
    assert.equal(SLOWED_MAX, 8);
  });
}
await (async () => {
  const name = 'assigned vs. completed (Dec 22 2026): handovers, reopens, cancels and the balance, in New York days';
  try {
    const { assignedVsCompleted, balances, completedShare, keptOf, keptShare, monthsOf, stepsOf, teamTotal, closedBefore } = await import('../lib/compliance-assigned.ts');
    let id = 1;
    const E = (at: string, kind: any, techId: number | null = null) => ({ id: id++, at, kind, techId });
    const O = (oid: number, state: string, holderId: number | null, events: any[] | null, extra: any = {}) =>
      ({ id: oid, state, holderId, createdAt: null, assignedAt: null, completedAt: null, events, ...extra });
    const A = 1, B = 2;   // two technicians
    const orders = [
      // 1. Moved A -> B inside the period, B completes: both get Assigned; A Moved away; only B the completion.
      O(1, 'completed', B, [E('2026-06-02T14:00:00Z', 'assigned', A), E('2026-06-05T14:00:00Z', 'revoked', A), E('2026-06-05T14:00:30Z', 'assigned', B), E('2026-06-06T14:00:00Z', 'completed')]),
      // 2. Moved A -> B after the period's end: A holds it open at the end; B nothing in the period.
      O(2, 'open', B, [E('2026-06-10T14:00:00Z', 'assigned', A), E('2026-07-02T14:00:00Z', 'revoked', A), E('2026-07-02T14:00:10Z', 'assigned', B)]),
      // 3. Assigned twice to the same technician while he holds it: once.
      O(3, 'completed', A, [E('2026-06-03T14:00:00Z', 'assigned', A), E('2026-06-04T14:00:00Z', 'assigned', A), E('2026-06-08T14:00:00Z', 'completed')]),
      // 4. Taken back and given back to him the same minute: not moved away, not assigned again.
      O(4, 'open', A, [E('2026-06-03T15:00:00Z', 'assigned', A), E('2026-06-09T15:00:00Z', 'revoked', A), E('2026-06-09T15:00:20Z', 'assigned', A)]),
      // 5. Cancelled while A held it; the taking back AppWork writes with it is the cancellation, not a move.
      O(5, 'cancelled', null, [E('2026-06-03T16:00:00Z', 'assigned', A), E('2026-06-12T16:00:00Z', 'revoked', A), E('2026-06-12T16:00:05Z', 'cancelled')]),
      // 6. Reopened back to A (a new "assigned" after "completed"), and completed again: two completions, one reopened later.
      O(6, 'completed', A, [E('2026-06-03T17:00:00Z', 'assigned', A), E('2026-06-04T17:00:00Z', 'completed'), E('2026-06-10T17:00:00Z', 'assigned', A), E('2026-06-11T17:00:00Z', 'completed')]),
      // 7. Assigned before the period, completed in it: open at start, completed, not Assigned.
      O(7, 'completed', A, [E('2026-05-20T14:00:00Z', 'assigned', A), E('2026-06-15T14:00:00Z', 'completed')]),
      // 8. Reopened and given to B: Assigned for B, not Moved away for A; B still has it open.
      O(8, 'open', B, [E('2026-06-03T18:00:00Z', 'assigned', A), E('2026-06-04T18:00:00Z', 'completed'), E('2026-06-20T18:00:00Z', 'assigned', B)]),
      // 9. Taken back and given to nobody: moved away.
      O(9, 'open', null, [E('2026-06-03T19:00:00Z', 'assigned', A), E('2026-06-21T19:00:00Z', 'revoked', A)]),
      // 10. Given to A, moved to B, given back to A in the period: Assigned once, no Moved away; B Assigned and Moved away.
      O(10, 'open', A, [E('2026-06-03T20:00:00Z', 'assigned', A), E('2026-06-05T20:00:00Z', 'assigned', B), E('2026-06-07T20:00:00Z', 'assigned', A)]),
      // 11. Not read in full yet: counted by who holds it now, when AppWork says it was assigned.
      O(11, 'completed', A, null, { assignedAt: '2026-06-03T21:00:00Z', completedAt: '2026-06-04T21:00:00Z' }),
      // 12. 11:30 PM New York on May 31 is June 1 in UTC: before the period.
      O(12, 'open', A, [E('2026-06-01T03:30:00Z', 'assigned', A)]),
    ];
    const r = assignedVsCompleted(orders as any, '2026-06-01', '2026-06-30', new Map([[A, 'Tech Ana'], [B, 'Tech Bo']]));
    const a = r.techs.find((f) => f.techId === A)!, b = r.techs.find((f) => f.techId === B)!;
    assert.deepEqual(a.orders.assigned.sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 8, 9, 10, 11]);
    assert.deepEqual(a.orders.openStart.sort((x, y) => x - y), [7, 12], 'held at the start, in New York days');
    assert.deepEqual([a.reopened, a.orders.reopened], [1, [6]]);
    assert.deepEqual(a.orders.completed.sort((x, y) => x - y), [3, 6, 6, 7, 8, 11], 'every completion while he held it');
    assert.equal(a.completedReopenedLater, 2, 'the first completions of 6 and 8 were reopened later');
    assert.deepEqual(a.orders.cancelled, [5]);
    assert.deepEqual(a.orders.movedAway.sort((x, y) => x - y), [1, 9], 'not 4 (same minute, same man), not 8 (reopened to B), not 10 (given back)');
    assert.deepEqual(a.orders.openEnd.sort((x, y) => x - y), [2, 4, 10, 12]);
    assert.ok(balances(a), 'A balances');
    assert.deepEqual(b.orders.assigned.sort((x, y) => x - y), [1, 8, 10]);
    assert.deepEqual([b.orders.completed, b.orders.movedAway, b.orders.openEnd, b.openStart], [[1], [10], [8], 0]);
    assert.ok(balances(b), 'B balances');
    // Of A's assigned, as of now: the four add up to Assigned.
    assert.deepEqual(a.orders.ofAssigned.completed.sort((x, y) => x - y), [3, 6, 11]);
    assert.deepEqual(a.orders.ofAssigned.open.sort((x, y) => x - y), [4, 10]);
    assert.deepEqual(a.orders.ofAssigned.cancelled, [5]);
    assert.deepEqual(a.orders.ofAssigned.movedAway.sort((x, y) => x - y), [1, 2, 8, 9]);
    const of = a.ofAssigned; assert.equal(of.completed + of.open + of.cancelled + of.movedAway, a.assigned);
    assert.equal(completedShare(a), 30);
    assert.deepEqual([a.byHolder, r.byHolder], [1, 1], 'one order counted by who holds it now');
    assert.equal(r.totalAssigned, 13);
    assert.equal(completedShare({ assigned: 0, ofAssigned: { completed: 0 } } as any), 0, '0 of 0 is 0%, never N/A');
    // Across the period's end: in July, 2 is B's (Assigned), and A's Moved away.
    const jul = assignedVsCompleted(orders as any, '2026-07-01', '2026-07-31');
    const ja = jul.techs.find((f) => f.techId === A)!, jb = jul.techs.find((f) => f.techId === B)!;
    assert.ok(ja.orders.movedAway.includes(2) && jb.orders.assigned.includes(2) && jul.techs.every(balances));
    // Every month of a longer period balances, and the months add up to the period's flows.
    const months = monthsOf('2026-05-15', '2026-07-10');
    assert.deepEqual(months.map((m) => [m.from, m.to]), [['2026-05-15', '2026-05-31'], ['2026-06-01', '2026-06-30'], ['2026-07-01', '2026-07-10']]);
    const whole = assignedVsCompleted(orders as any, '2026-05-15', '2026-07-10');
    const parts = months.map((m) => assignedVsCompleted(orders as any, m.from, m.to));
    for (const t of whole.techs) {
      assert.ok(balances(t));
      const sum = (k: 'completed' | 'cancelled') => parts.reduce((n, p) => n + (p.techs.find((x) => x.techId === t.techId)?.[k] ?? 0), 0);
      assert.equal(sum('completed'), t.completed); assert.equal(sum('cancelled'), t.cancelled);
    }
    // AppWork's own "reopen" (live, Dec 22 2026) comes before the "assigned" that says who gets it: to someone
    // else it is Assigned for them, never Reopened and then Moved away for whoever completed it.
    {
      const ro = (oid: number, to: number) => O(oid, 'open', to, [E('2026-06-03T14:00:00Z', 'assigned', A), E('2026-06-04T14:00:00Z', 'completed'),
        E('2026-06-10T14:00:00Z', 'reopened'), E('2026-06-10T14:00:07Z', 'assigned', to)]);
      assert.deepEqual(stepsOf(ro(30, B) as any).steps.map((s: any) => [s.t, s.to ?? null]), [['move', A], ['complete', null], ['reopen', B]]);
      const rr = assignedVsCompleted([ro(30, B), ro(31, A)] as any, '2026-06-01', '2026-06-30', new Map([[A, 'Tech Ana'], [B, 'Tech Bo']]));
      const a = rr.techs.find((t) => t.techId === A)!, b = rr.techs.find((t) => t.techId === B)!;
      assert.deepEqual([a.assigned, a.reopened, a.completed, a.movedAway, a.openEnd], [2, 1, 2, 0, 1], 'Ana: reopened once (31), never moved away (30)');
      assert.deepEqual([b.assigned, b.reopened, b.openEnd], [1, 0, 1], 'Bo: 30 is assigned to him');
      assert.ok(balances(a) && balances(b));
      // A "reopen" with no assignment after it reopens to whoever held it.
      assert.deepEqual(stepsOf(O(32, 'open', A, [E('2026-06-03T14:00:00Z', 'assigned', A), E('2026-06-04T14:00:00Z', 'completed'), E('2026-06-10T14:00:00Z', 'reopened')]) as any)
        .steps.map((s: any) => s.t), ['move', 'complete', 'reopen']);
    }
    // Reopened after completed and brought back after cancelled are counted apart; cancelled counts every time (owner, Dec 23 2026).
    {
      const again = O(40, 'completed', A, [E('2026-06-02T14:00:00Z', 'assigned', A), E('2026-06-03T14:00:00Z', 'cancelled'), E('2026-06-04T14:00:00Z', 'assigned', A),
        E('2026-06-05T14:00:00Z', 'cancelled'), E('2026-06-06T14:00:00Z', 'assigned', A), E('2026-06-07T14:00:00Z', 'completed'), E('2026-06-08T14:00:00Z', 'assigned', A), E('2026-06-09T14:00:00Z', 'completed')]);
      // Cancelled before the period and brought back in it: what closed it is known from before the period.
      const earlier = O(41, 'open', A, [E('2026-05-02T14:00:00Z', 'assigned', A), E('2026-05-03T14:00:00Z', 'cancelled'), E('2026-06-04T14:00:00Z', 'assigned', A)]);
      // Completed by A, reopened to B, handed back to A: A's second time, after a completion.
      const back = O(42, 'open', A, [E('2026-06-02T15:00:00Z', 'assigned', A), E('2026-06-03T15:00:00Z', 'completed'), E('2026-06-04T15:00:00Z', 'assigned', B), E('2026-06-05T15:00:00Z', 'assigned', A)]);
      const f = assignedVsCompleted([again, earlier, back] as any, '2026-06-01', '2026-06-30').techs.find((t) => t.techId === A)!;
      assert.deepEqual([f.orders.reopenedDone, f.orders.reopenedCancelled], [[40, 42], [40, 40, 41]]);
      assert.equal(f.reopenedDone + f.reopenedCancelled, f.reopened, 'the two add up to Reopened');
      assert.deepEqual([f.cancelled, new Set(f.orders.cancelled).size], [2, 1], 'cancelled twice, one order');
      assert.ok(balances(f));
    }
    // Completed of kept: out of assigned less cancelled and moved away; nothing kept is 0%, never N/A.
    assert.deepEqual([keptOf(a), keptShare(a)], [5, 60]);
    assert.equal(keptShare({ assigned: 2, ofAssigned: { completed: 0, open: 0, cancelled: 1, movedAway: 1 } } as any), 0);
    // The team's total: counts summed, the share worked out from the sums, not an average of shares (owner, Dec 23 2026).
    {
      const t = teamTotal([{ done: 1, kept: 1 }, { done: 1, kept: 99 }], ['done', 'kept']);
      assert.deepEqual(t, { done: 2, kept: 100 }, '2 of 100 is 2%; the average of 100% and 1% would be 50.5%');
      const [x, y] = r.techs.map((f) => ({ assigned: f.assigned, openEnd: f.openEnd }));
      assert.deepEqual(teamTotal([x, y], ['assigned', 'openEnd']), { assigned: a.assigned + b.assigned, openEnd: a.openEnd + b.openEnd }, 'order 1, moved from Ana to Bo, is in both');
      assert.deepEqual(teamTotal([] as any[], ['assigned']), { assigned: 0 });
    }
    // Cancelled for good before the period: not sent to the page, and leaving it out changes nothing.
    {
      const gone = O(60, 'cancelled', null, [E('2026-05-02T14:00:00Z', 'assigned', A), E('2026-05-03T14:00:00Z', 'cancelled')]);
      const from = '2026-05-31T00:00:00Z';
      assert.equal(closedBefore('cancelled', null, gone.events, from), true);
      assert.equal(closedBefore('cancelled', null, null, from), false, 'not read yet: kept');
      assert.equal(closedBefore('cancelled', null, [E('2026-05-02T14:00:00Z', 'status')], from), false, 'no cancellation in its history: kept');
      assert.equal(closedBefore('cancelled', '2026-06-04T14:00:00Z', gone.events, from), false, 'a later closing date on the order: kept');
      assert.equal(closedBefore('open', null, gone.events, from), false);
      assert.equal(closedBefore('cancelled', null, [...gone.events, E('2026-06-03T14:00:00Z', 'assigned', A)], from), false, 'brought back in the period: kept');
      assert.deepEqual(assignedVsCompleted([...orders, gone] as any, '2026-06-01', '2026-06-30').techs, assignedVsCompleted(orders as any, '2026-06-01', '2026-06-30').techs);
    }
    // A cancelled order whose history isn't read has no cancellation date: said, so a past period isn't taken as final.
    {
      const un = [O(50, 'cancelled', A, null, { createdAt: '2026-04-16T12:00:00Z', assignedAt: '2026-04-16T12:00:00Z' }), O(51, 'cancelled', null, null, { createdAt: '2026-02-18T12:00:00Z' }),
        O(52, 'cancelled', null, null, { createdAt: '2026-08-01T12:00:00Z' }), O(53, 'cancelled', A, null, { createdAt: '2026-06-05T12:00:00Z', assignedAt: '2026-06-05T12:00:00Z' })];
      const u = assignedVsCompleted(un as any, '2026-06-01', '2026-06-30');
      assert.deepEqual([u.undated, u.byHolder], [2, 1], '50 and 51 could have been cancelled in June; 52 came after it; 53 is counted by its holder');
      const read = assignedVsCompleted([{ ...un[0], events: [E('2026-04-16T12:00:00Z', 'assigned', A), E('2026-06-16T12:00:00Z', 'cancelled')] }] as any, '2026-06-01', '2026-06-30');
      assert.deepEqual([read.undated, read.techs[0].openStart, read.techs[0].cancelled], [0, 1, 1], 'once read, it was open at the start and cancelled in June');
    }
    // A cancellation AppWork wrote no event for still closes the order, at its last event.
    assert.deepEqual(stepsOf(O(20, 'cancelled', A, [E('2026-06-03T14:00:00Z', 'assigned', A)]) as any).steps.map((s) => s.t), ['move', 'cancel']);
    // Inspections: by their creation day and whoever holds them now; open at start and end; cancelled left out.
    const { inspectionCounts } = await import('../lib/compliance-assigned.ts');
    const ins = inspectionCounts([
      { id: 1, techId: A, state: 'completed', created: '2026-05-20T14:00:00Z', completed: '2026-06-02T14:00:00Z' },
      { id: 2, techId: A, state: 'open', created: '2026-06-05T14:00:00Z', completed: null },
      { id: 3, techId: A, state: 'completed', created: '2026-06-05T14:00:00Z', completed: '2026-07-02T14:00:00Z' },
      { id: 4, techId: A, state: 'cancelled', created: '2026-06-05T14:00:00Z', completed: null },
    ], '2026-06-01', '2026-06-30');
    assert.deepEqual(ins.map((x) => [x.openStart, x.created, x.completed, x.openEnd]), [[1, 2, 1, 2]]);
    assert.equal(ins[0].openStart + ins[0].created - ins[0].completed, ins[0].openEnd, 'inspections balance too');
    console.log('ok  ', name);
  } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
})();

/* ------------------------------------------------- the monthly move-out report (owner, Dec 23 2026) */
{
  const R = await import('../lib/compliance-move-out-report.ts');
  const { toMoveOuts } = await import('../lib/compliance-data.ts');
  const { classifyEviction, addDays } = await import('../lib/compliance-core.ts');
  const { emails } = await import('../lib/mailer.ts');
  const { tablePdf } = await import('../lib/table-export.ts');
  const { PDFDocument } = await import('pdf-lib');

  const insp = (id: number, state: string, created: string, done: string | null, assigned: string | null, by: string | null = null) =>
    ({ id, template: 'Move Out', status: state, state, assigned_to: assigned, created_at: `${created}T12:00:00Z`, completed_at: done && `${done}T12:00:00Z`, completed_by: by });
  const raw = (lease_id: number, portfolio: string, property: string, unit: string, move_in: string | null, move_out: string, inspection: any, more: any = {}) =>
    ({ location_id: 90, lease_id, loc: 'Test', tenant_id: lease_id, tenant: `Private Person ${lease_id}`, portfolio, property, property_id: null, unit, unit_type: '1/1', manager: null,
      move_in, move_out, notice_date: null, eviction: 'no', eviction_detail: null, transfer: false, reason_auto: 'unknown', reason_set: null, notes: [], inspection, unit_inspections: [], inspection_id: null, ...more });
  const paid = classifyEviction('2026-12-20', [{ id: 1, start: '2026-10-01', close: '2026-12-15', closed: true, outcomeType: 'Not Evicted', outcome: 'Tenant Paid in full' }]);
  const vacated = classifyEviction('2026-12-20', [{ id: 2, start: '2026-10-01', close: '2026-12-15', closed: true, outcomeType: 'Not Evicted', outcome: 'Tenant Vacated' }]);
  const paidAfter = classifyEviction('2026-12-20', [{ id: 3, start: '2026-10-01', close: '2026-12-28', closed: true, outcomeType: 'Not Evicted', outcome: 'Tenant Paid in full' }]);
  const ev = (c: any) => ({ eviction: c.call, eviction_detail: c.detail });
  const rows = [
    raw(1, 'Birch Group', 'Birch Court', '1A', '2024-12-01', '2026-12-03', insp(11, 'completed', '2026-12-04', '2026-12-08', 'Tess Tech')),
    raw(2, 'Birch Group', 'Birch Court', '2A', '2026-02-01', '2026-12-20', insp(12, 'open', '2026-12-21', null, 'Tess Tech'), ev(vacated)),
    raw(3, 'Birch Group', 'Birch Court', '3A', null, '2026-12-20', insp(13, 'completed', '2026-12-21', '2026-12-22', null, 'Moe Manager'), ev(paid)),
    raw(4, 'Cedar Group', 'Cedar Hall', '10', '2020-01-01', '2026-12-31', null, { eviction: 'eviction', eviction_detail: 'Case started 9/1/2026, closed 12/31/2026 as Evicted' }),
    raw(5, 'Cedar Group', 'Cedar Hall', '9', '2025-12-31', '2026-12-05', insp(15, 'open', '2026-12-07', null, null), { transfer: true }),
    raw(6, 'Cedar Group', 'Cedar Hall', '8', '2025-12-31', '2027-01-02', null),
  ];

  check('the report goes on the 5th, or the Monday after a weekend, and only ever on a weekday', () => {
    assert.equal(R.sendDay('2026-12'), '2027-01-05', 'a Tuesday');
    assert.equal(R.sendDay('2027-05'), '2027-06-07', 'the 5th is a Saturday');
    assert.equal(R.sendDay('2027-08'), '2027-09-06', 'the 5th is a Sunday');
    for (let i = 0, d = '2026-12-01'; i < 1200; i++, d = addDays(d, 1)) {
      const wd = new Date(`${d}T12:00:00Z`).getUTCDay(), m = R.monthDue(d);
      if (m) { assert.ok(wd >= 1 && wd <= 5, d); assert.ok(d >= R.sendDay(m) && Number(d.slice(8)) <= 11, d); assert.equal(m, R.monthBefore(d)); }
      if (Number(d.slice(8)) === 5) assert.equal(R.monthDue(R.sendDay(R.monthBefore(d))), R.monthBefore(d), `due on its day: ${d}`);
    }
    assert.equal(R.monthDue('2027-01-04'), null);
    assert.equal(R.monthDue('2027-01-05'), '2026-12');
    assert.equal(R.monthDue('2027-01-12'), null, 'not tried for ever');
  });

  const report = R.moveOutReport('2026-12', toMoveOuts({ rows, insps: new Map() }, '2027-01-05', 3), { asOf: '2027-01-05T11:47:00Z', cancelled: new Map([['90-4', '2026-12-31T12:00:00Z']]) });

  check('the report counts one month, each move-out once under evictions and once under inspections', () => {
    const c = report.counts;
    assert.deepEqual(c, { total: 5, evicted: 1, openCase: 1, no: 2, transfer: 1, done: 2, open: 1, unassigned: 1, missing: 1 });
    assert.equal(c.evicted + c.openCase + c.no + c.transfer, c.total);
    assert.equal(c.done + c.open + c.unassigned + c.missing, c.total);
    assert.equal(report.subject, 'Move-out report, December 2026: 5 move-outs');
    assert.equal(report.summary[0].text, '5 (3 Birch Group, 2 Cedar Group)');
    assert.deepEqual(report.table.bands, [{ at: 0, label: 'Birch Group: 3' }, { at: 3, label: 'Cedar Group: 2' }]);
  });

  check('a case paid in full before the tenant left is not an open case; one that ended with them leaving, or paid after, is', () => {
    const how = (c: any) => R.leftHow({ ...ev(c), transfer: false, move_out: '2026-12-20' } as any);
    assert.deepEqual(how(paid), { kind: 'no', words: 'No, case paid in full Dec 15' });
    assert.equal(how(vacated).kind, 'open_case');
    assert.equal(how(paidAfter).kind, 'open_case');
  });

  check('each row says the stay, the eviction, the inspection and who has it, with nothing left blank and no tenant', () => {
    const line = (unit: string) => report.table.rows.find((r) => r[1] === unit)!;
    assert.deepEqual(line('1A'), ['Birch Court', '1A', '1/1', 'Dec 3', '2 yr', 'No', 'Made Dec 4, done Dec 8', 'Tess Tech']);
    assert.deepEqual(line('3A').slice(4), ['No move-in date', 'No, case paid in full Dec 15', 'Made Dec 21, done Dec 22', 'No one (done by Moe Manager)']);
    assert.deepEqual(line('10').slice(5), ['Yes, evicted', 'None (one made Dec 31 was cancelled)', 'No one']);
    assert.deepEqual(line('9').slice(5), ['No, moved to another unit', 'Made Dec 7, still open', 'No one']);
    assert.ok(report.table.rows.every((r) => r.length === report.table.columns.length && r.every((c) => String(c ?? '').trim())));
    assert.deepEqual(report.needs.map((x) => x.place), ['2A, Birch Court', '9, Cedar Hall', '10, Cedar Hall']);
    assert.equal(report.needs[2].text, 'Moved out Dec 31. The inspection made Dec 31 was cancelled, and there is no other.');
    assert.equal(report.needs[1].text, 'Moved out Dec 5. Inspection made Dec 7, still open, assigned to no one.');
    const mail = emails.moveOutReport(report, 'https://portal.example/compliance/move-outs');
    assert.doesNotMatch(JSON.stringify(report) + mail.html, /Private Person/);
    assert.match(mail.html, /Inspections not done \(3\)/);
  });

  await (async () => {
    const name = 'the report goes once, to whoever holds the job; with nobody, an old read or a failed email it does not count as sent';
    try {
      const db = (o: { holder?: string | null; good?: string | null }, sent: any[]) => ({ from: (t: string) => {
        const answer = (): any => t === 'job_assignments' ? { data: o.holder ? [{ external_email: o.holder, profiles: null }] : [], error: null }
          : t === 'compliance_runs' ? { data: o.good ? { finished_at: o.good } : null, error: null }
          : t === 'compliance_settings' ? { data: null, error: null }
          : t === 'compliance_move_outs' ? { data: rows, error: null }
          : { data: [{ inspection_id: 9, property_name: 'Cedar Hall', unit_number: '10', created_at_aw: '2026-12-31T12:00:00Z' }], error: null };
        const b: any = { insert: async (r: any) => { if (sent.some((s) => s.key === r.key && s.address === r.address)) return { error: { code: '23505' } }; sent.push(r); return { error: null }; },
          delete: () => ({ eq: () => ({ eq: async () => { sent.pop(); return { error: null }; } }) }),
          maybeSingle: async () => answer(), then: (ok: any, no: any) => Promise.resolve(answer()).then(ok, no) };
        for (const k of ['select', 'eq', 'gte', 'order', 'limit', 'range', 'in']) b[k] = () => b;
        return b;
      } });
      const now = new Date('2027-01-05T13:25:00Z'), good = '2027-01-05T11:47:00Z', holder = 'owner@example.com';
      const mailed: any[] = [], sent: any[] = [];
      const mail = async (to: string, r: any, pdf: Uint8Array) => { mailed.push([to, r.subject, r.table.rows.find((x: any) => x[1] === '10')[6], pdf.length > 1000]); };
      const go = (o: any, more: any = {}) => R.sendMoveOutReport(db(o, sent), { month: '2026-12', send: true, mail, now, ...more });

      assert.match((await go({ holder: null, good })).skipped!, /Nobody holds/);
      assert.match((await go({ holder, good: '2027-01-03T11:47:00Z' })).error!, /^Held: Compliance was last read/);
      assert.match((await go({ holder, good: null })).error!, /never/);
      assert.deepEqual((await go({ holder, good }, { send: false })).to, [holder]);
      assert.equal(mailed.length + sent.length, 0, 'none of those sent or claimed anything');
      assert.equal((await go({ holder, good }, { mail: async () => { throw new Error('SMTP down'); } })).failed!.length, 1);
      assert.equal(sent.length, 0, 'a failed email is tried again');
      assert.deepEqual((await go({ holder, good })).sent, [holder]);
      assert.deepEqual((await go({ holder, good })).already, [holder]);
      assert.deepEqual(mailed, [[holder, 'Move-out report, December 2026: 5 move-outs', 'None (one made Dec 31 was cancelled)', true]]);
      assert.deepEqual(sent.map((s) => s.key), ['move-out-report:2026-12']);

      const none = R.moveOutReport('2026-12', [], { asOf: good });
      assert.equal(none.subject, 'Move-out report, December 2026: 0 move-outs');
      assert.equal((await PDFDocument.load(await tablePdf(none.table))).getPageCount(), 1);
      console.log('ok  ', name);
    } catch (e) { failures++; console.log('FAIL', name); console.log(e); }
  })();

  check('the report is on cron_call\'s list with every other job, and its job can be given to someone', () => {
    const paths = (f: string) => [...readFileSync(f, 'utf8').matchAll(/^\s+'(\/api\/cron\/[a-z-]+)',?$/gm)].map((m) => m[1]);
    const sql = 'scripts/sql/2027-02-12-compliance-move-out-report.sql';
    assert.deepEqual(paths(sql), [...paths('scripts/sql/2027-02-08-overseer-watch.sql'), '/api/cron/move-out-report']);
    const text = readFileSync(sql, 'utf8');
    assert.match(text, /'inventory_lead', 'move_out_report'\)\)/);
    assert.match(text, /cron\.schedule\('move-out-report', '25 12-15 5-11 \* \*'/);
    assert.match(readFileSync('app/api/cron/move-out-report/route.ts', 'utf8'), /cronRefusal\(req\)/);
  });
}

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
