/**
 * Callers nobody has got back to (lib/phone-unreturned-core): who is listed, who is not, and the working days. Invented data.
 *
 * Run with: npm run test:phone-unreturned
 */
import assert from 'node:assert/strict';
import { businessDayBefore, callerKey, isClosed, slowQueues, waitingCallers, type OutCall, type QueueVisit } from '@/lib/phone-unreturned-core';
import { todayNY } from '@/lib/dates';

let failures = 0;
const check = (name: string, fn: () => void) => { try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); } };
let n = 0;
const v = (from: string, time: string, status: string, waitSec = 60, over: Partial<QueueVisit> = {}): QueueVisit => ({ callId: `c${++n}`, from, fromName: 'SAMPLE CALLER', time: `2027-01-${time}:00-05:00`, groupId: 1, groupType: 'queue', status, waitSec, ...over });
const o = { today: '2027-01-05', own: ['2025550199'], day: (t: string) => todayNY(new Date(t)), queues: { 1: 'North', 2: 'Everyone' } };
const A = '12025550101';
const who = (visits: QueueVisit[], out: OutCall[] = []) => waitingCallers(visits, out, o).map((w) => w.phone);

check('two unanswered, one today: listed, with both times and the queues tried', () => {
  const [w] = waitingCallers([v(A, '04T15:00', 'exit'), v(A, '05T10:00', 'abandoned', 30, { groupId: 2 })], [], o);
  assert.equal(w.phone, '2025550101'); assert.equal(w.name, 'SAMPLE CALLER'); assert.equal(w.calls.length, 2); assert.deepEqual(w.queues, ['North', 'Everyone']); assert.equal(w.reached, null);
});
check('not listed: one call, none today, quick hang-ups, our own number, no number', () => {
  assert.deepEqual(who([v(A, '05T10:00', 'exit')]), []);
  assert.deepEqual(who([v(A, '04T10:00', 'exit'), v(A, '04T11:00', 'exit')]), []);
  assert.deepEqual(who([v(A, '05T10:00', 'abandoned', 5), v(A, '05T11:00', 'abandoned', 14)]), []);
  assert.deepEqual(who([v('2025550199', '05T10:00', 'exit'), v('2025550199', '05T11:00', 'exit')]), []);
  assert.deepEqual(who([v('anonymous', '05T10:00', 'exit'), v('anonymous', '05T11:00', 'exit')]), []);
});
check('reached since: off the list; called again after that: back on', () => {
  const two = [v(A, '05T10:00', 'exit'), v(A, '05T11:00', 'exit')];
  assert.deepEqual(who([...two, v(A, '05T12:00', 'answered')]), []);
  assert.deepEqual(who(two, [{ to: A, time: '2027-01-05T12:00:00-05:00', status: 'Answered' }]), []);
  assert.deepEqual(who(two, [{ to: A, time: '2027-01-05T12:00:00-05:00', status: 'Missed' }]), ['2025550101']);
  assert.deepEqual(who([...two, v(A, '05T12:00', 'answered'), v(A, '05T13:00', 'exit')]), ['2025550101']);
});
check('one call through two queues is one call, and answered in the second is answered', () => {
  const a = v(A, '05T10:00', 'exit'), b = { ...v(A, '05T10:02', 'exit'), callId: a.callId };
  assert.deepEqual(who([a, b]), []);
  assert.deepEqual(who([v(A, '05T09:00', 'exit'), a, { ...b, status: 'answered' }]), []);
});
check('listed once for the same last call', () => {
  const two = [v(A, '05T10:00', 'exit'), v(A, '05T11:00', 'exit')];
  const k = callerKey(waitingCallers(two, [], o)[0]);
  assert.equal(callerKey(waitingCallers(two, [], o)[0]), k);
  assert.notEqual(callerKey(waitingCallers([...two, v(A, '05T12:00', 'exit')], [], o)[0]), k);
});
check('a queue is named only when it answered under half of 8 or more', () => {
  const day = (answered: number, missed: number) => [...Array(answered)].map(() => v(A, '05T10:00', 'answered')).concat([...Array(missed)].map(() => v(A, '05T11:00', 'exit')));
  const s = (x: QueueVisit[]) => slowQueues(x, { ...o, shown: ['1'] });
  assert.deepEqual(s(day(3, 5)), [{ queue: 'North', answered: 3, total: 8 }]);
  assert.deepEqual(s(day(4, 4)), []); assert.deepEqual(s(day(1, 6)), []);
});
check('the working day before skips the weekend and a holiday', () => {
  assert.equal(businessDayBefore('2027-01-05', []), '2027-01-04');
  assert.equal(businessDayBefore('2027-01-04', ['2027-01-01']), '2026-12-31');
  assert.ok(isClosed('2027-01-01', ['2027-01-01'])); assert.ok(isClosed('2027-01-02', [])); assert.ok(!isClosed('2027-01-04', []));
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
