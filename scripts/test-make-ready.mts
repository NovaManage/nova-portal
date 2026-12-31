/**
 * Compliance › Make-ready board: the rules (lib/compliance-make-ready-core.ts) and the AppWork
 * sign-in's pure parts (lib/appwork-board-core.ts). The card below has the shape AppWork's board
 * page answered with on Nov 18 2026 (ids and words changed).
 */
import { buildFoundation } from '@/lib/property-foundation';
import assert from 'node:assert/strict';
import { activePropertiesFrom, cookieHeader, csrfFrom, signedOut, takeCookies, techActivityFrom } from '@/lib/appwork-board-core';
import {
  addDays, currentTurn, livedIn, sheetOut, sheetUnitsInRm, unitOf, categoryOf, costOf, costFromTask, counts, expectedMoveIn, flagsFor, movedInDay, weekUnits, fromPublicMakeReady, isReady, itemState, matchCard, unitScope, mondayOf, nyDay, occupied, parseCard, priorityLabel, isSetAside, isGone, isTurnable, rmOccupancy, sheetPlan, startsBoard, unitKey, weekDays,
  compareBoard, earlierTurn, inspectedAs, makeReadyFor, moveOutsByUnit, waitsForInspection,
} from '@/lib/compliance-make-ready-core';
import { tieInspections } from '@/lib/compliance-make-ready-run';
import SHEET from '@/lib/data/vacants-sheet-2026-11-18.json' with { type: 'json' };

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; void name; };

/* ------------------------------------------------------------ sign-in */

t('cookies are taken, replaced and dropped', () => {
  let jar = takeCookies({}, ['_app_count_web_key=abc; path=/; HttpOnly', 'admin_token=t1; path=/']);
  assert.deepEqual(jar, { _app_count_web_key: 'abc', admin_token: 't1' });
  jar = takeCookies(jar, ['admin_token=t2; path=/']);
  assert.equal(jar.admin_token, 't2');
  jar = takeCookies(jar, ['admin_token=; path=/; max-age=0']);
  assert.equal(jar.admin_token, undefined);
  assert.equal(cookieHeader({ a: '1', b: '2' }), 'a=1; b=2');
});

t('the sign-in form token is found whatever the attribute order', () => {
  assert.equal(csrfFrom('<form><input type="hidden" name="_csrf_token" value="Xy&amp;z"></form>'), 'Xy&z');
  assert.equal(csrfFrom('<input value="abc" name="_csrf_token" type="hidden">'), 'abc');
  assert.equal(csrfFrom('<meta content="m3t4" name="csrf-token">'), 'm3t4');
  assert.equal(csrfFrom('<p>nothing</p>'), null);
});

t('a lapsed session is told apart from an error', () => {
  assert.equal(signedOut(401, null, 'application/json'), true);
  assert.equal(signedOut(302, '/sessions/new', null), true);
  assert.equal(signedOut(200, null, 'text/html; charset=utf-8'), true);
  assert.equal(signedOut(200, null, 'application/json; charset=utf-8'), false);
  assert.equal(signedOut(422, null, 'application/json'), false);
});

t('a technician’s last activity is read; never is never, and a missing field is trouble, not never', () => {
  const at = '2026-12-31T18:05:00Z';
  assert.deepEqual(techActivityFrom([
    { id: 7, name: ' Tech One ', active: true, last_activity_at: at, email: 'x', pass_code: '1' },
    { id: 8, name: 'Tech Two', active: false, last_activity_at: null }, { id: null, name: 'Nobody' },
    { id: 7, name: 'Tech One', active: true, last_activity_at: at },
  ]).map((r) => ({ ...r, last_activity_at: r.last_activity_at && new Date(r.last_activity_at).toISOString() })), [
    { tech_id: 7, name: 'Tech One', active: true, last_activity_at: '2026-12-31T18:05:00.000Z' },
    { tech_id: 8, name: 'Tech Two', active: false, last_activity_at: null }]);
  // AppWork's times without a zone are UTC, as everywhere else.
  assert.equal(new Date(techActivityFrom([{ id: 7, name: 'A', last_activity_at: '2026-12-31T18:05:00' }])[0].last_activity_at!).toISOString(), '2026-12-31T18:05:00.000Z');
  assert.throws(() => techActivityFrom([{ id: 7, name: 'A' }]), /no longer carry/);
  assert.throws(() => techActivityFrom([]), /no technicians/);
});

t('the active properties are read from the board page, the inactive left out', () => {
  const html = '<script>window.client_schema = "nova";\nwindow.properties = [{"id":6,"name":"Silas Deane Apartments","active":true},'
    + '{"id":9,"name":"Hartford Towers","active":false},{"id":1,"name":"Wethersfield Apartments","active":true}];\nwindow.settings = {};</script>';
  assert.deepEqual(activePropertiesFrom(html), [6, 1]);
  assert.equal(activePropertiesFrom('<p>signed out</p>'), null);
  assert.equal(activePropertiesFrom('window.properties = [oops];'), null);
});

/* ------------------------------------------------------------ a card */

const RAW = {
  id: 10, priority: null, move_out_date: '2026-11-02', move_in_date: null, completed_on: null, inserted_at: '2026-11-03T04:00:58Z',
  property: { id: 1, name: 'Wethersfield Apartments' },
  unit: { id: 8, number: '183-B3', floor_plan: '0/1', occupancy_status: 'vacant' },
  card_data: [
    { data: 'tags', id: 1, tags: [{ id: 35, name: 'Down' }], inspection_id: null, category_id: 34 },
    { data: null, id: 2, tags: [], inspection_id: 2934, inspection_status: 'completed', category_id: 35 },
    { data: 'stove ', id: 3, tags: [], inspection_id: null, category_id: 102 },
  ],
  items: [
    { id: 806, name: 'Punch List Items', status: 'Admin Completed', completed: '2026-11-05', scheduled: null,
      events: [{ event_name: 'created', datetime: '2026-11-04T02:32:50Z', created_by: 'Ivan Varga' }] },
    { id: 807, name: 'Clean', status: 'N/A', completed: null, scheduled: null, events: [] },
    { id: 6040, name: 'Trash Out', status: null, completed: null, scheduled: '2026-11-18T17:00:00.000Z', tech: 'Axel Quist', tech_id: 232, admin: null,
      events: [{ event_name: 'created', datetime: '2026-11-18T17:43:20Z', created_by: 'Avery Ostrom' },
        { event_name: 'assigned', description: 'Assigned' },
        { event_name: 'comment', description: 'Testing this feature', datetime: '2026-11-18T17:43:52Z', created_by: 'Avery Ostrom' }] },
  ],
};

t('a card is read with its columns and items', () => {
  const { card, items } = parseCard(RAW, 'vacant');
  assert.equal(card.card_id, 10);
  assert.equal(card.aw_property_id, 1);
  assert.equal(card.unit_number, '183-B3');
  assert.equal(card.reno_type, 'Down');
  assert.equal(card.aw_note, 'stove');
  assert.equal(card.inspection_id, 2934);
  assert.equal(card.inspection_status, 'completed');
  assert.equal(items.length, 3);
  const trash = items.find((i) => i.item_id === 6040)!;
  // Noon UTC is the morning in New York: the same day.
  assert.equal(trash.scheduled, '2026-11-18');
  assert.equal(trash.created_by, 'Avery Ostrom');
  assert.equal(trash.assignee, 'Axel Quist', 'the technician it is assigned to in AppWork');
  assert.equal(items.find((i) => i.item_id === 806)!.assignee, null);
  assert.equal(trash.assignee_kind, 'tech');
  assert.equal(trash.assignee_id, 232);
  assert.equal(card.occupancy, 'vacant');
  assert.deepEqual(trash.comments, [{ at: '2026-11-18T17:43:52Z', by: 'Avery Ostrom', text: 'Testing this feature' }]);
});

t('a task keeps its Cost and description, as the unit paints are paid from them', () => {
  const raw = { ...RAW, items: [{ ...RAW.items[0], cost: '700.00', description: ' 1 bedroom ' }, { ...RAW.items[1], cost: 1100 }, { ...RAW.items[2] }] };
  const items = parseCard(raw, 'vacant').items;
  assert.equal(items[0].cost, 700);
  assert.equal(items[0].description, '1 bedroom');
  assert.equal(items[1].cost, 1100);
  assert.equal(items[2].cost, null, 'no Cost on the task is none, never 0');
  for (const v of ['', 'n/a', 0, -1, null]) assert.equal(costOf(v), null, String(v));
  assert.equal(costOf('$1,100'), 1100);
  // AppWork sends an inspection's cost in cents: a task's Cost under any such name is read too.
  assert.equal(costFromTask({ cost_in_cents: 90000 }), 900);
  assert.equal(costFromTask({ total_cost_in_cents: 110000 }), 1100);
  assert.equal(costFromTask({ estimated_cost: '700' }), 700);
  assert.equal(costFromTask({ cost: null, cost_in_cents: 0 }), null, 'a Cost of none or 0 is none');
  assert.equal(costFromTask({ name: 'Paint' }), null);
});

t('an item’s state: open, done, N/A', () => {
  assert.equal(itemState(null), 'open');
  assert.equal(itemState(''), 'open');
  assert.equal(itemState('Admin Completed'), 'done');
  assert.equal(itemState('N/A'), 'na');
  // Finished outside the admin board (a technician): AppWork gives the completed date and no status (Nov 30 2026: 232 such tasks showed open).
  assert.equal(itemState(null, '2026-11-28'), 'done');
  assert.equal(itemState('', '2026-11-28'), 'done');
  assert.equal(itemState(null, null), 'open');
  assert.equal(itemState('N/A', '2026-11-28'), 'na');
  assert.deepEqual(counts([{ status: null, completed: '2026-11-28' }, { status: null, completed: null }]), { total: 2, open: 1, done: 1, na: 0 });
  assert.deepEqual(counts(parseCard(RAW, 'vacant').items), { total: 3, open: 1, done: 1, na: 1 });
});

t('a late-evening moment is that day in New York, not the next', () => {
  assert.equal(nyDay('2026-11-19T03:30:00Z'), '2026-11-18');
  assert.equal(nyDay('2026-11-18'), '2026-11-18');
  assert.equal(nyDay(null), null);
});

t('an item’s category is found by its name when the board does not give it', () => {
  const cats = [{ id: 2, name: 'Trash Out' }, { id: 8, name: 'Drywall' }];
  assert.equal(categoryOf({ category_id: null, name: 'trash out' }, cats), 2);
  assert.equal(categoryOf({ category_id: 8, name: 'Something else' }, cats), 8);
  assert.equal(categoryOf({ category_id: null, name: 'Gutters' }, cats), null);
});

/* ------------------------------------------------------------ flags */

const TODAY = '2026-11-18';
const NOW = Date.parse('2026-11-18T15:00:00Z');
const keys = (fs: Array<{ key: string }>) => fs.map((f) => f.key);

t('moved in with items open is flagged, first and serious', () => {
  const fs = flagsFor({ onBoard: true, items: [{ item_id: 1, status: null, scheduled: '2026-11-20' }], crew: 'gil',
    fromMoveOut: true, inspectionDoneAt: '2026-11-01T15:00:00Z', movedInOn: '2026-11-15' }, TODAY, NOW);
  assert.deepEqual(keys(fs), ['moved_in']);
  assert.equal(fs[0].tone, 'stop');
  assert.match(fs[0].line, /Moved in Nov 15 \(3 days ago\) with 1 item still open/);
});

t('moved in is followed only for units that came from the move-outs', () => {
  const u = { onBoard: true, items: [{ item_id: 1, status: null, scheduled: '2026-11-20' }], crew: 'gil', inspectionDoneAt: null, movedInOn: '2026-11-15' };
  assert.deepEqual(keys(flagsFor({ ...u, fromMoveOut: true }, TODAY, NOW)), ['moved_in']);
  assert.deepEqual(keys(flagsFor({ ...u, fromMoveOut: false }, TODAY, NOW)), []);
});

t('an occupied unit: on notice, let (archived), or AppWork says not vacant', () => {
  assert.equal(occupied({ board_status: 'vacant', occupancy: 'vacant' }), false);
  assert.equal(occupied({ board_status: 'notice', occupancy: 'vacant' }), true);
  assert.equal(occupied({ board_status: 'archived', occupancy: null }), true);
  assert.equal(occupied({ board_status: 'vacant', occupancy: 'occupied' }), true);
  assert.equal(occupied(null), false);
});

t('Rent Manager says who is in a unit (owner, Dec 10 2026), each status type read in its own location', () => {
  const makeReady = new Set([7]);
  assert.equal(rmOccupancy(null, [], makeReady), 'vacant');
  assert.equal(rmOccupancy({ OccupancyType: '' }, [], makeReady), 'vacant');
  assert.equal(rmOccupancy({ OccupancyType: 'CurrentProspectReservation' }, [], makeReady), 'reserved');
  assert.equal(rmOccupancy({ OccupancyType: 'CurrentOccupant', NoticeDate: '2026-11-01' }, [], makeReady), 'occupied', 'on notice is still lived in');
  assert.equal(rmOccupancy({ OccupancyType: 'CurrentUnitStatus', UnitStatusID: 3 }, [{ UnitStatusID: 3, UnitStatusTypeID: 7 }], makeReady), 'vacant', 'Make Ready counts as vacant');
  assert.equal(rmOccupancy({ OccupancyType: 'CurrentUnitStatus', UnitStatusID: 3 }, [{ UnitStatusID: 3, UnitStatusTypeID: 9 }], makeReady), 'off', 'an office or a model is not');
  assert.equal(rmOccupancy({ OccupancyType: 'CurrentUnitStatus', UnitStatusID: 3 }, [], makeReady), 'off');
});

t('homes and stores come from Rent Manager, not offices, garages or storage', () => {
  assert.equal(isTurnable('2 Bedroom', '45-3C'), true);
  assert.equal(isTurnable('Retail Store', '45-S1'), true, 'stores stay on the board (owner, Dec 30 2026)');
  assert.equal(isTurnable('Garage', 'G12'), false);
  assert.equal(isTurnable(null, 'Storage 4'), false);
  assert.equal(isTurnable('Studio', 'Office'), false);
});

t('Rent Manager decides vacancy over AppWork once read; before that AppWork does', () => {
  assert.equal(occupied({ board_status: 'vacant', occupancy: 'vacant', rm_status: 'occupied' }), true, 'AppWork kept a lived-in unit vacant');
  assert.equal(occupied({ board_status: 'notice', occupancy: 'notice', rm_status: 'vacant' }), false, 'moved out in Rent Manager before AppWork caught up');
  assert.equal(occupied({ board_status: 'archived', occupancy: null, rm_status: 'reserved' }), false, 'held for an applicant is still empty');
  assert.equal(occupied({ board_status: 'vacant', occupancy: 'vacant', rm_status: 'off' }), true);
  assert.equal(occupied({ board_status: 'vacant', occupancy: 'vacant', rm_status: null }), false);
  const kept = { board_status: 'vacant', occupancy: 'vacant', rm_status: 'occupied' as const };
  assert.equal(isGone({ fromMoveOut: true, card: kept, movedInOn: null }, TODAY), true, 'never emptied: off the working list');
  assert.equal(isGone({ fromMoveOut: true, card: kept, movedInOn: '2026-11-10' }, TODAY), false, 'a move-in after the move-out is followed');
  assert.equal(isGone({ fromMoveOut: true, card: null, movedInOn: null, rmStatus: 'vacant' }, TODAY), false, 'from Rent Manager, still vacant');
  assert.equal(isGone({ fromMoveOut: true, card: null, movedInOn: null, rmStatus: 'occupied' }, TODAY), true, 'from Rent Manager, lived in now');
});

t('a unit set aside stays aside until its day, or until brought back', () => {
  assert.equal(isSetAside({ set_aside_at: '2026-11-18T15:00:00Z', set_aside_until: null }, TODAY), true);
  assert.equal(isSetAside({ set_aside_at: '2026-11-18T15:00:00Z', set_aside_until: '2027-02-01' }, TODAY), true);
  assert.equal(isSetAside({ set_aside_at: '2026-10-01T15:00:00Z', set_aside_until: '2026-11-18' }, TODAY), false, 'back on its day');
  assert.equal(isSetAside({ set_aside_at: null, set_aside_until: null }, TODAY), false);
});

t('a sheet unit with no card stays on the working list; one lived in now does not', () => {
  assert.equal(isGone({ fromMoveOut: false, card: null, movedInOn: null }, TODAY), false);
  assert.equal(isGone({ fromMoveOut: false, card: { board_status: 'notice', occupancy: 'notice' }, movedInOn: null }, TODAY), true);
  assert.equal(isGone({ fromMoveOut: false, card: { board_status: 'vacant', occupancy: 'vacant' }, movedInOn: '2026-11-10' }, TODAY), true);
  assert.equal(isGone({ fromMoveOut: true, card: { board_status: 'archived', occupancy: 'occupied' }, movedInOn: '2026-11-10' }, TODAY), false, 'followed to the move-in');
});

t('a date on a vacant card is the move-in AppWork expects, not a move-in (12/3/2026: 44-B4 was off the list)', () => {
  const vacant = { board_status: 'vacant', occupancy: 'vacant', move_in_date: '2026-10-20' };
  assert.equal(movedInDay(null, vacant), null);
  assert.equal(expectedMoveIn(vacant), '2026-10-20');
  assert.equal(isGone({ fromMoveOut: false, card: vacant, movedInOn: movedInDay(null, vacant) }, TODAY), false, 'still on the working list');
  const let_ = { board_status: 'archived', occupancy: 'occupied', move_in_date: '2026-10-20' };
  assert.equal(movedInDay(null, let_), '2026-10-20', 'AppWork has it lived in: its date is the move-in');
  assert.equal(expectedMoveIn(let_), null);
  assert.equal(movedInDay('2026-11-01', vacant), '2026-11-01', 'Rent Manager’s move-in stands, whatever AppWork says');
});

t('the week’s units: those picked for it and last week’s not finished, unless taken off (owner, 12/3/2026)', () => {
  const picks = [{ week_of: '2026-11-23', make_ready_id: 1 }, { week_of: '2026-11-23', make_ready_id: 2 }, { week_of: '2026-11-30', make_ready_id: 3 }];
  const done = (id: number) => id === 2;
  const w = (ids: number[], carried: number[], planned: boolean) => ({ ids: new Set(ids), carried: new Set(carried), planned });
  assert.deepEqual(weekUnits(picks, '2026-11-30', done), w([3, 1], [1], true), 'planned already: last week’s unfinished one is still in it');
  assert.deepEqual(weekUnits(picks.slice(0, 2), '2026-11-30', done), w([1], [1], false), 'the ready one stays behind');
  assert.deepEqual(weekUnits(picks, '2026-11-23', done), w([1, 2], [], true), 'one finished stays on the week it was finished in');
  assert.deepEqual(weekUnits([], '2026-11-30', done), w([], [], false));
  assert.deepEqual(weekUnits(picks, '2026-12-14', done), w([3, 1], [3, 1], false), 'still not finished two weeks on: still carried');
  // Taken off a week it was carried into: off that week, and so off the next too.
  const off = [...picks, { week_of: '2026-11-30', make_ready_id: 1, left_off: true }];
  assert.deepEqual(weekUnits(off, '2026-11-30', done), w([3], [], true));
  assert.deepEqual(weekUnits(off, '2026-12-07', done), w([3], [3], false));
  // Picked again later, it is back.
  assert.deepEqual(weekUnits([...off, { week_of: '2026-12-07', make_ready_id: 1 }], '2026-12-07', done), w([1, 3], [3], true));
});

t('priority reads as a word', () => {
  assert.equal(priorityLabel(1), 'Urgent');
  assert.equal(priorityLabel(4), 'Low');
  assert.equal(priorityLabel(null), null);
});

t('moved in with everything done or N/A is not flagged', () => {
  const fs = flagsFor({ onBoard: true, items: [{ item_id: 1, status: 'Admin Completed', scheduled: null }, { item_id: 2, status: 'N/A', scheduled: null }],
    crew: null, fromMoveOut: true, inspectionDoneAt: '2026-11-01T15:00:00Z', movedInOn: '2026-11-15' }, TODAY, NOW);
  assert.deepEqual(keys(fs), []);
});

t('a move-in still to come is not a flag yet', () => {
  const fs = flagsFor({ onBoard: true, items: [{ item_id: 1, status: null, scheduled: '2026-11-19' }], crew: 'gil',
    fromMoveOut: true, inspectionDoneAt: '2026-11-01T15:00:00Z', movedInOn: '2026-11-25' }, TODAY, NOW);
  assert.deepEqual(keys(fs), []);
});

t('no items 24 hours after the inspection, and not before', () => {
  const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  const f = (h: number, items: any[] = []) => keys(flagsFor({ onBoard: true, items, crew: null, fromMoveOut: true, inspectionDoneAt: at(h), movedInOn: null }, TODAY, NOW));
  assert.deepEqual(f(23), []);
  assert.deepEqual(f(25), ['no_items']);
  // Only N/A items on the card: nothing planned, still flagged.
  assert.deepEqual(f(25, [{ item_id: 9, status: 'N/A', scheduled: null }]), ['no_items']);
  // A unit with no card (from the sheet) has nowhere to put items: not flagged for it.
  assert.deepEqual(keys(flagsFor({ onBoard: false, items: [], crew: null, fromMoveOut: true, inspectionDoneAt: at(50), movedInOn: null }, TODAY, NOW)), []);
  assert.match(flagsFor({ onBoard: true, items: [], crew: null, fromMoveOut: true, inspectionDoneAt: at(72), movedInOn: null }, TODAY, NOW)[0].line, /3 days ago/);
});

t('behind schedule, no crew for the unit, no day', () => {
  const fs = flagsFor({ onBoard: true, crew: null, fromMoveOut: true, inspectionDoneAt: null, movedInOn: null, items: [
    { item_id: 1, status: null, scheduled: '2026-11-16' },
    { item_id: 2, status: null, scheduled: null },
    { item_id: 3, status: 'Admin Completed', scheduled: '2026-11-10' },
  ] }, TODAY, NOW);
  assert.deepEqual(keys(fs), ['late', 'no_crew', 'not_scheduled']);
  assert.match(fs[0].line, /1 item past its day, the oldest due Nov 16/);
  assert.equal(fs[1].tone, 'warn');
  assert.match(fs[1].line, /2 open items and no crew has the unit yet/);
});

t('ready: marked ready in AppWork, or every item done or N/A with one done', () => {
  assert.equal(isReady({ completed_on: '2026-11-17' }, [{ status: null }]), true);
  assert.equal(isReady(null, [{ status: 'Admin Completed' }, { status: 'N/A' }]), true);
  assert.equal(isReady(null, [{ status: 'N/A' }]), false);
  assert.equal(isReady(null, []), false);
  assert.equal(isReady(null, [{ status: 'Admin Completed' }, { status: null }]), false);
  assert.equal(isReady(null, [{ status: 'Admin Completed' }, { status: null, completed: '2026-11-28' }]), true, 'a task done by a technician counts');
});

t('a task done by a technician is neither behind nor waiting for a crew', () => {
  const fs = flagsFor({ onBoard: true, fromMoveOut: true, crew: null, inspectionDoneAt: null, movedInOn: '2026-11-17', items: [
    { item_id: 1, status: null, scheduled: '2026-11-10', completed: '2026-11-12' },
  ] }, TODAY, NOW);
  assert.deepEqual(fs, []);
});

t('a card off the board read is read again from the public API, only for the same unit at the same property', () => {
  const card = { card_id: 3105, aw_property_id: 77, unit_number: '183-A9' };
  const raw = { id: 3105, status: 'open', property: { id: 77, name: 'Wethersfield Apartments' }, unit: { id: 9, number: '183-a9' },
    move_out_date: '2026-11-01', move_in_date: null, completed_on: null, updated_at: '2026-11-30T15:00:00Z',
    tasks: [
      { id: 501, category: { id: 4, name: 'Paint' }, status: null, completed_date: '2026-11-29', scheduled_date: '2026-11-28',
        assignee: { type: 'tech', id: 12, name: 'Gil' }, updated_at: '2026-11-29T14:00:00Z' },
      { id: 502, category: { id: 5, name: 'Clean' }, status: null, completed_date: null, scheduled_date: null, assignee: null, updated_at: '2026-11-29T14:00:00Z' },
    ] };
  const p = fromPublicMakeReady(raw, card)!;
  assert.deepEqual(p.card, { completed_on: null, move_in_date: null, move_out_date: '2026-11-01' });
  assert.deepEqual(p.items[0], { item_id: 501, card_id: 3105, aw_property_id: 77, category_id: 4, name: 'Paint', status: null, scheduled: '2026-11-28',
    completed: '2026-11-29', assignee: 'Gil', assignee_kind: 'tech', assignee_id: 12 });
  assert.equal(itemState(p.items[0].status, p.items[0].completed), 'done');
  // A Cost and description the public API sends are kept; none sent leaves the board's read alone.
  const priced = fromPublicMakeReady({ ...raw, tasks: [{ ...raw.tasks[0], cost: 800, description: '1 bedroom' }] }, card)!;
  assert.equal(priced.items[0].cost, 800);
  assert.equal(priced.items[0].description, '1 bedroom');
  assert.equal(p.items[1].assignee_kind, null);
  // Marked ready in AppWork: the unit is ready.
  assert.equal(fromPublicMakeReady({ ...raw, status: 'completed', completed_on: '2026-11-30T16:00:00Z' }, card)!.card.completed_on, '2026-11-30');
  // Anything that is not the same unit at the same property is left alone.
  assert.equal(fromPublicMakeReady({ ...raw, id: 3106 }, card), null);
  assert.equal(fromPublicMakeReady({ ...raw, property: { id: 78 } }, card), null);
  assert.equal(fromPublicMakeReady({ ...raw, unit: { number: '183-A10' } }, card), null);
  assert.equal(fromPublicMakeReady(null, card), null);
});

t('portfolio, property and group: a part counts as its parent, and every group holding either', () => {
  const P = (id: string, name: string, parent: string | null) => ({ id, name, parent_property_id: parent, rm_location_id: parent ? null : 900, rm_property_id: parent ? null : id.length });
  const f = buildFoundation([P('p1', 'Wethersfield Apartments', null), P('p1a', 'Wethersfield Apartments (Building A)', 'p1'),
    P('p1a1', 'Stair 1', 'p1a'), P('p2', '101 Benton Street', null)], [
    { id: 'g1', name: 'Nova Realty', kind: 'portfolio', members: ['p1'] },
    { id: 'g2', name: 'Nova South', kind: 'location', members: ['p1a', 'p2'] },
    { id: 'g3', name: 'SBM Portfolio', kind: 'portfolio', members: ['p2'] },
  ], []);
  assert.deepEqual(unitScope('p1a', f), { propertyId: 'p1', propertyName: 'Wethersfield Apartments', groupIds: ['g1', 'g2'] });
  assert.deepEqual(unitScope('p2', f), { propertyId: 'p2', propertyName: '101 Benton Street', groupIds: ['g2', 'g3'] });
  assert.deepEqual(unitScope(null, f), { propertyId: null, propertyName: null, groupIds: [] }, 'no tied property: in none');
  assert.deepEqual(unitScope('gone', f), { propertyId: null, propertyName: null, groupIds: [] });
  // Every level, not one (Dec 15 2026): a part of a part takes both groups above it.
  assert.deepEqual(unitScope('p1a1', f), { propertyId: 'p1', propertyName: 'Wethersfield Apartments', groupIds: ['g1', 'g2'] });
});

t('inspections from a week before the board started bring their unit in by themselves', () => {
  // Done after the move-out, however long ago: on the board (a 69 Gillett unit, Dec 10 2026).
  assert.equal(startsBoard('2026-09-08', '2026-09-03'), true);
  assert.equal(startsBoard('2026-08-11', '2024-11-30'), true);
  // Done a little before the move-out (the tenant left early): this turn's inspection.
  assert.equal(startsBoard('2026-10-20', '2026-10-31'), true);
  // Done months before the move-out: the last turn's; the unit waits for its move-out inspection.
  assert.equal(startsBoard('2026-02-11', '2026-11-23'), false);
  assert.equal(startsBoard('2026-11-11', null), true);
  assert.equal(startsBoard(null, '2026-11-18'), false);
});

/* ------------------------------------------------------------ the week */

t('the week runs Monday to Saturday', () => {
  assert.equal(mondayOf('2026-11-18'), '2026-11-16'); // a Wednesday
  assert.equal(mondayOf('2026-11-22'), '2026-11-16'); // a Sunday belongs to the week before
  assert.equal(mondayOf('2026-11-16'), '2026-11-16');
  assert.deepEqual(weekDays('2026-11-16'), ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
});

/* ------------------------------------------------------------ units and the sheet */

t('unit numbers match without spaces, case or leading zeros, and only when one card has them', () => {
  assert.equal(unitKey('73-C06'), unitKey('73-c6'));
  assert.equal(unitKey('101-05'), unitKey('101-5'));
  assert.notEqual(unitKey('101-05'), unitKey('101-50'));
  const cards = [{ unit_number: '73-C06', id: 1 }, { unit_number: '99-203', id: 2 }, { unit_number: '99-203', id: 3 }];
  assert.equal(matchCard('73-c6', cards)?.id, 1);
  assert.equal(matchCard('99-203', cards), null, 'two cards with the same number: no match');
  assert.equal(matchCard('1-C01', cards), null);
});

t('the sheet: leased, the order to do it in, status, crew and the words kept', () => {
  const p = sheetPlan({ tab: 'Nova South', leased: '4', address: '183-A9', size: 2, status: '', items: 'Patch paint, kitchen, flooring', crew: 'Gil' })!;
  assert.deepEqual(p, { unit_label: '183-A9', loc: 'Nova South', bedrooms: 2, leased: false, priority: 4, plan_status: 'not_started', crew: 'Gil',
    note: "From the operations lead's sheet: Patch paint, kitchen, flooring" });
  const q = sheetPlan({ tab: 'SBM', leased: 'X', address: '166-211', size: 2, status: 'Assigned ', items: 'Paint, Replace some flooring', crew: 'Gil' })!;
  assert.equal(q.leased, true);
  assert.equal(q.plan_status, 'in_process');
  const h = sheetPlan({ tab: 'Nova South', leased: '', address: '183-B3', size: 0, status: '', items: 'Full turn, check electric, DONALD', crew: 'On hold' })!;
  assert.equal(h.plan_status, 'on_hold');
  assert.equal(h.crew, null);
  const c = sheetPlan({ tab: 'Nova South', leased: '', address: '11-A8', size: 2, status: 'Full Turn', items: '', crew: 'Gil on contract' })!;
  assert.equal(c.crew, 'Gil');
  assert.equal(c.note, "From the operations lead's sheet: Full Turn; Gil on contract");
  assert.equal(sheetPlan({ tab: 'Carriage', leased: 'X', address: '50-N215', size: 2, status: 'Replace carpet or install lvp', items: 'QT, paint', crew: 'Cobi/Jo' })!.crew, 'Cobi/JP');
  assert.equal(sheetPlan({ tab: 'SBM', leased: '', address: 'Waterbury', size: null, status: '', items: '', crew: '' }), null, 'a heading, not a unit');
  assert.equal(sheetPlan({ tab: 'SBM', leased: '', address: '8-1N', size: 2, status: 'Done', items: '', crew: '' })!.plan_status, 'done');
});

t('every unit on the sheet reads', () => {
  const plans = (SHEET as any[]).map(sheetPlan).filter(Boolean);
  assert.equal(plans.length, 134); // 137 rows less the town headings (Waterbury, Bridgeport, New Britain)
  assert.equal(new Set(plans.map((p) => p!.loc)).size, 3);
  assert.ok(plans.every((p) => p!.unit_label && (p!.note == null || p!.note.length <= 1000)));
});

t('a unit is listed once, in the turn it is in now (12/30/2026: archived cards were counted as vacant too)', () => {
  const now = { id: 1, cardId: 900, boardStatus: 'vacant', moveOut: '2026-10-01' };
  const old = { id: 2, cardId: 200, boardStatus: 'archived', moveOut: '2025-02-01' };
  const bare = { id: 3, cardId: null, boardStatus: null, moveOut: null };
  const off = { id: 4, cardId: 800, boardStatus: 'off', moveOut: '2026-09-10' };
  assert.equal(currentTurn([old, now]).id, 1);
  assert.equal(currentTurn([bare, old, now]).id, 1);
  assert.equal(currentTurn([{ ...old, moveOut: '2026-11-30' }, now]).id, 1, 'the vacant card, whatever the dates');
  assert.equal(currentTurn([old, bare]).id, 3, 'an archived turn is over; Rent Manager has it empty now');
  assert.equal(currentTurn([off, old, bare]).id, 4, 'a card off the lists is still its latest turn');
  assert.equal(currentTurn([old, { ...old, id: 5, cardId: 300, moveOut: '2026-01-01' }]).id, 5, 'else the latest move-out');
  assert.equal(currentTurn([bare]).id, 3);
});

t('a unit is known by its Rent Manager unit, in its own location', () => {
  const card = { unit_id: 77, rm_location_id: 900, rm_unit_id: 12 };
  assert.equal(unitOf(card), 'rm:900:12');
  assert.notEqual(unitOf(card), unitOf({ ...card, rm_location_id: 901 }));
  assert.equal(unitOf(null, { rm_location_id: 900, rm_unit_id: 12 }), 'rm:900:12');
  assert.equal(unitOf({ ...card, rm_unit_id: null }), 'aw:77', 'not looked up yet: its unit in AppWork');
  assert.equal(unitOf(null, { rm_location_id: null, rm_unit_id: null }), null);
});

t('a unit someone lives in is not a vacant unit; with nothing left open it is not followed', () => {
  const card = { board_status: 'archived', occupancy: 'occupied', rm_status: 'occupied' as const };
  assert.equal(livedIn({ card, movedInOn: '2026-11-10' }, TODAY), true);
  assert.equal(livedIn({ card: { ...card, rm_status: 'reserved' }, movedInOn: '2026-01-10' }, TODAY), false, 'empty in Rent Manager, whatever an earlier move-in says');
  assert.equal(livedIn({ card: null, rmStatus: 'occupied', movedInOn: null }, TODAY), true);
  assert.equal(livedIn({ card: null, movedInOn: null }, TODAY), false);
  const u = { fromMoveOut: true, card, movedInOn: '2026-11-10' };
  assert.equal(isGone({ ...u, openItems: 0, ready: false }, TODAY), true);
  assert.equal(isGone({ ...u, openItems: 2, ready: false }, TODAY), false, 'moved in, not finished');
  assert.equal(isGone({ ...u, openItems: 0, ready: true }, TODAY), false, 'finished: stays with the ready ones');
});

t('Rent Manager is the truth for the sheet\u2019s units: one it does not have, or has lived in, is off the board', () => {
  const u = { source: 'sheet' as const, card: null, rmUnitId: null, rmStatus: null };
  assert.equal(sheetOut(u, true), true, 'no such unit in Rent Manager');
  assert.equal(sheetOut(u, false), false, 'Rent Manager not read yet');
  assert.equal(sheetOut({ ...u, rmUnitId: 12, rmStatus: 'vacant' }, true), false);
  assert.equal(sheetOut({ ...u, rmUnitId: 12, rmStatus: 'reserved' }, true), false);
  assert.equal(sheetOut({ ...u, rmUnitId: 12, rmStatus: 'occupied' }, true), true);
  assert.equal(sheetOut({ ...u, card: { rm_status: 'occupied' } }, true), true, 'lived in, by its card');
  assert.equal(sheetOut({ ...u, card: { rm_status: null } }, true), false, 'its card not looked up yet');
  assert.equal(sheetOut({ ...u, source: 'added' }, true), false, 'added by hand: not the sheet\u2019s');
});

t('a sheet unit with no card is found in Rent Manager by name, in its tab\u2019s locations only', () => {
  const units = [{ loc: 900, name: '10-B04' }, { loc: 901, name: '10-B4' }, { loc: 900, name: '20-1' }, { loc: 902, name: '20-1' }];
  const tabs = new Map([['North', new Set([900])], ['South', new Set([900, 902])]]);
  const find = (label: string, tab: string | null, read = [900, 901, 902]) => sheetUnitsInRm([{ id: 1, label, tab }], tabs, units, new Set(read)).get(1) ?? null;
  assert.equal(find('10-B4', 'North')?.loc, 900);
  assert.equal(find('20-1', 'South'), null, 'two units with the name');
  assert.equal(find('20-1', 'South', [900]), null, 'a location that was not read could hold the other');
  assert.equal(find('99-9', 'North'), null);
  assert.equal(find('10-B4', 'East'), null, 'a tab whose locations are not known');
});

t('a unit\u2019s inspection is the one Move-outs has, whatever its card says (owner, Dec 30 2026)', () => {
  const row = (unit: number, move_out: string, inspection: any = null, reoccupied_on: string | null = null) => ({ location_id: 900, rm_unit_id: unit, move_out, inspection, reoccupied_on });
  const done = { id: 7, state: 'completed', completed_at: '2026-11-12T12:00:00Z' };
  const m = moveOutsByUnit([row(1, '2026-03-01', done), row(1, '2026-11-10', done), row(2, '2026-11-10', { id: 8, state: 'open' }), row(3, '2026-11-10'),
    row(4, '2026-11-10', done, '2026-11-15'), row(5, '2027-01-31')], '2026-11-18');
  assert.deepEqual([...m.keys()], ['rm:900:1', 'rm:900:2', 'rm:900:3'], 'one let again, and one not moved out yet, have none');
  assert.equal(m.get('rm:900:1')!.moveOut, '2026-11-10', 'the latest move-out');
  assert.deepEqual(inspectedAs(m.get('rm:900:1'), null), { at: '2026-11-12T12:00:00Z' }, 'done, with no card in AppWork');
  assert.deepEqual(inspectedAs(m.get('rm:900:2'), '2026-11-10'), { at: null }, 'open');
  assert.deepEqual(inspectedAs(m.get('rm:900:3'), '2026-11-10'), { at: null }, 'not made');
  assert.equal(inspectedAs(undefined, '2026-11-10'), null, 'not one Move-outs has');
  assert.equal(inspectedAs(m.get('rm:900:1'), '2027-01-05'), null, 'the card is a later turn, not read yet');
});

t('a card from the turn before is not this vacancy\u2019s', () => {
  const m = { moveOut: '2026-11-10', inspectionId: null, state: null, doneAt: null };
  assert.equal(earlierTurn({ board_status: 'archived', move_out_date: '2025-12-15' }, m), true);
  assert.equal(earlierTurn({ board_status: 'archived', move_out_date: '2026-11-01' }, m), false, 'the same move-out');
  assert.equal(earlierTurn({ board_status: 'vacant', move_out_date: '2025-12-15' }, m), false, 'the card AppWork has vacant');
  assert.equal(earlierTurn({ board_status: 'archived', move_out_date: '2025-12-15' }, null), false);
});

t('a unit emptied before the portal reads move-outs is vacant, not waiting for an inspection', () => {
  const u = { fromMoveOut: true, inspectionDoneAt: null, livedIn: false, cardMoveOut: '2026-11-10' };
  assert.equal(waitsForInspection(u), true);
  assert.equal(waitsForInspection({ ...u, cardMoveOut: null }), true);
  assert.equal(waitsForInspection({ ...u, cardMoveOut: '2024-10-31' }), false);
  assert.equal(waitsForInspection({ ...u, inspectionDoneAt: '2026-11-12T12:00:00Z' }), false);
  assert.equal(waitsForInspection({ ...u, livedIn: true }), false);
});

t('a vacant unit with no card takes AppWork\u2019s make-ready for this vacancy, never an earlier turn\u2019s', () => {
  const raw = (id: number, status: string, move_out_date: string | null, unit = '1-A', property = 70) => ({ id, status, move_out_date, unit: { number: unit }, property: { id: property } });
  const pick = (raws: any[], moveOut: string | null = '2026-11-10') => makeReadyFor({ awPropertyId: 70, unit: '1-A', moveOut }, raws)?.id ?? null;
  assert.equal(pick([raw(1, 'open', '2026-11-10')]), 1);
  assert.equal(pick([raw(1, 'open', '2026-10-20'), raw(2, 'completed', '2026-11-10')]), 2, 'the latest move-out, ready or not');
  assert.equal(pick([raw(1, 'open', '2025-11-10'), raw(2, 'archived', '2026-11-10'), raw(3, 'cancelled', '2026-11-10')]), null);
  assert.equal(pick([raw(1, 'open', null)]), 1, 'open, with no day on it');
  assert.equal(pick([raw(1, 'completed', null)]), null, 'ready, but no telling which turn');
  assert.equal(pick([raw(1, 'open', '2026-11-10', '1-B'), raw(2, 'open', '2026-11-10', '1-A', 71)]), null, 'another unit, or another property');
  assert.deepEqual([pick([raw(1, 'completed', '2026-05-01')], null), pick([raw(1, 'open', '2026-05-01')], null)], [null, 1], 'no move-out known');
});

t('every unit shown is checked against AppWork: its card, ready mark, move-out and each task', () => {
  const task = (id: number, status: string | null, completed_date: string | null = null, scheduled_date: string | null = null) => ({ id, status, completed_date, scheduled_date, category: { id: 1, name: 'Paint' } });
  const raw = (id: number, unit: string, o: any = {}) => ({ id, status: 'open', property: { id: 70 }, unit: { number: unit }, move_out_date: '2026-11-10', updated_at: '2026-11-18T10:00:00Z', tasks: [task(id * 10, null), task(id * 10 + 1, 'Admin Completed', '2026-11-15')], ...o });
  const unit = (id: number | null, name: string, o: any = {}) => ({ unit: name, property: 'Cedar Hall', awPropertyId: 70, moveOut: '2026-11-10', card: id ? { card_id: id, completed_on: null, move_out_date: '2026-11-10' } : null,
    items: id ? [{ item_id: id * 10, status: null, completed: null, scheduled: null }, { item_id: id * 10 + 1, status: 'Admin Completed', completed: '2026-11-15', scheduled: null }] : [], ...o });
  const run = (units: any[], raws: any[]) => compareBoard(units, raws, '2026-11-18T12:00:00Z', '2026-11-18T12:05:00Z');
  const ok = run([unit(1, '1-A')], [raw(1, '1-A')]);
  assert.deepEqual([ok.units, ok.tasks, ok.differences.length], [1, 2, 0]);
  const what = (u: any, ...rs: any[]) => run([u], rs).differences[0]?.what ?? null;
  assert.match(what(unit(1, '1-A'), raw(1, '1-A', { status: 'completed' }))!, /AppWork has it marked ready/);
  assert.match(what(unit(1, '1-A'), raw(1, '1-A', { move_out_date: '2026-11-12' }))!, /move-out is 2026-11-12 in AppWork/);
  assert.match(what(unit(1, '1-A'), raw(1, '1-A', { tasks: [task(10, 'N/A'), task(11, 'Admin Completed'), task(12, null)] }))!, /^1 task in AppWork not in the portal; 1 task with another status$/);
  assert.match(what(unit(1, '1-A'), raw(1, '1-A', { tasks: [task(10, null, null, '2026-11-20')] }))!, /^1 task in the portal not in AppWork; 1 task on another day$/);
  assert.match(what(unit(1, '1-A'), raw(2, '9-Z'))!, /no longer has/);
  assert.equal(what(unit(1, '1-A'), raw(1, '1-A', { status: 'completed', updated_at: '2026-11-18T12:01:00Z' })), null, 'changed since the board was read');
  assert.match(what(unit(1, '1-A'), raw(1, '1-A', { status: 'archived' }), raw(3, '1-A'))!, /newer make-ready/);
  assert.match(what(unit(null, '1-A'), raw(3, '1-A'))!, /2 tasks\) and the portal shows none/);
  const none = run([unit(null, '1-A'), unit(null, '1-B')], [raw(3, '1-A', { move_out_date: '2025-02-01' }), raw(4, '1-B', { status: 'archived' })]);
  assert.deepEqual([none.differences.length, none.noCard], [0, ['1-A', '1-B']], 'only an earlier turn\u2019s in AppWork');
});

/* What the read writes: the day Move-outs has, a day taken back, and an earlier turn's card let go. */
{
  const tables: Record<string, any[]> = {
    compliance_move_outs: [
      { location_id: 900, lease_id: 1, rm_unit_id: 1, move_out: '2026-11-10', reoccupied_on: null, inspection: { id: 7, state: 'completed', completed_at: '2026-11-12T12:00:00Z' } },
      { location_id: 900, lease_id: 2, rm_unit_id: 2, move_out: '2026-11-10', reoccupied_on: null, inspection: { id: 8, state: 'open' } },
      { location_id: 900, lease_id: 3, rm_unit_id: 3, move_out: '2026-11-10', reoccupied_on: null, inspection: { id: 9, state: 'completed', completed_at: '2026-11-14T12:00:00Z' } },
      { location_id: 900, lease_id: 4, rm_unit_id: 4, move_out: '2026-11-10', reoccupied_on: '2026-11-15', inspection: null }],
    compliance_mr_cards: [
      { card_id: 20, unit_id: 2, board_status: 'vacant', move_out_date: '2026-11-10', rm_location_id: 900, rm_unit_id: 2, rm_status: 'vacant', property_id: 'p' },
      { card_id: 30, unit_id: 3, board_status: 'archived', move_out_date: '2025-12-15', rm_location_id: 900, rm_unit_id: 3, rm_status: 'vacant', property_id: 'p' },
      { card_id: 50, unit_id: 5, board_status: 'vacant', move_out_date: '2024-10-31', rm_location_id: 900, rm_unit_id: 5, rm_status: 'vacant', property_id: 'p' }],
    compliance_make_readies: [
      { id: 1, card_id: null, inspection_done_at: null, rm_location_id: 900, rm_unit_id: 1 },
      { id: 2, card_id: 20, inspection_done_at: '2026-10-01T12:00:00Z', rm_location_id: null, rm_unit_id: null },
      { id: 3, card_id: 30, inspection_done_at: '2025-12-20T12:00:00Z', rm_location_id: null, rm_unit_id: null },
      { id: 4, card_id: null, inspection_done_at: null, rm_location_id: 900, rm_unit_id: 4 },
      { id: 5, card_id: 50, inspection_done_at: null, rm_location_id: null, rm_unit_id: null }],
  };
  const writes: Record<number, any> = {};
  const db = { from: (table: string) => {
    let rows = tables[table], patch: any = null, from = 0, to = 999;
    const q: any = { select: () => q, gte: () => q, order: () => q, range: (a: number, b: number) => { from = a; to = b; return q; },
      in: (k: string, v: any[]) => { rows = rows.filter((r) => v.includes(r[k])); return q; }, update: (p: any) => { patch = p; return q; },
      eq: (k: string, v: any) => { if (patch) writes[v] = patch; rows = rows.filter((r) => r[k] === v); return q; },
      then: (ok: any, no: any) => Promise.resolve({ data: rows.slice(from, to + 1), error: null, count: rows.length }).then(ok, no) };
    return q;
  } };
  await tieInspections(db, '2026-11-18');
  assert.deepEqual(writes, {
    1: { inspection_done_at: '2026-11-12T12:00:00Z' },
    2: { inspection_done_at: null },
    3: { card_id: null, rm_location_id: 900, rm_unit_id: 3, property_id: 'p', rm_status: 'vacant', inspection_done_at: '2026-11-14T12:00:00Z' },
  }, 'a unit let again, or one Move-outs has no move-out for, is left as it was');
  n++;
}

console.log(`make-ready: ${n} checks passed`);
