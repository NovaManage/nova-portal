/**
 * Repairs taken by phone and All PM voicemails (lib/phone-repairs-core, lib/phone-watch): only an exact, single
 * apartment becomes an order, nothing is ever sent to AppWork twice, and a group email goes once. Invented data.
 *
 * Run with: npm run test:phone-repairs
 */
import assert from 'node:assert/strict';
import { AppworkError } from '@/lib/appwork';
import { handleRepairs, type AppworkLink } from '@/lib/phone-watch';
import { looksEnglish } from '@/lib/translate';
import { addressOf, appworkUnit, hasMark, isTestName, matchUnit, mayEnter, orderMark, orderText, personAnswered, sameRepair, unitKey, voicemailBox, voicemailCaller, voicemailTranscript, type KnownUnit } from '@/lib/phone-repairs-core';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => { try { await fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); } };

const u = (name: string, street: string | null, city: string | null = 'Sampleton', property_name = 'Sample Property'): KnownUnit => ({ name, street, city, property_id: 'p', property_name });
const UNITS: KnownUnit[] = [
  u('36-2OFCE', '36 Forest Street'), u('36-3', '36 Forest Street Unit 3'), u('36-4', '36 Forest Street Unit 4'),
  u('34-A1', '34 Forest Street Unit A1'), u('34-A10', '34 Forest Street Unit A10'), u('34-B6', '34 Forest Street Unit B6'),
  u('186-A01', '186 Collins Street Unit A01'), u('186-A11', '186 Collins Street Unit A11'),
  u('31-1st Fl', '31 Vine Street Unit 1st Fl', 'Otherville'), u('31-2nd Fl', '31 Vine Street Unit 2nd Fl', 'Otherville'),
  u('25-2nd Fl', '25 Vine Stdeet Unit 2nd Fl', 'Otherville'), u('25-Rear', '25 Vine Street Unit Rear', 'Otherville'),
  u('11V-201', '11 Vine Street Unit 201', 'Otherville'), u('101-101', '101 Benton Street Unit 101'), u('100-101', '100 Benton Street Unit 101'),
  u('4-1N', '4 Lisbon Street Unit 1N'), u('4-1S', '4 Lisbon Street Unit 1S'), u('428-1', '428 West Main Street Unit 1\r\n1st Floor'),
  u('554-A2', '554 Silas Deane Hwy Unit A2'), u('41-2', null, null, '41-43 Shultas Place'), u('41-3', '43 Shultas Place Unit 3'), u('43-3', '43 Shultas Place Unit 3'), u('430 Store', '430 West Main Street'),
  u('9-5', '9 Twin Street Unit 5'), u('9-05', '9 Twin Street Unit 05'),
  u('97-301', '97 Wyllys Street Unit 301'), u('12-1', '12 Wyllys Street Unit 1'), u('12-2', '12 Willys Street Unit 2'),
];
const go = (street_address: string, unit: string | null, city: string | null = null) => matchUnit({ street_address, unit, city }, UNITS);
const hit = (a: string, b: string | null, c?: string | null) => go(a, b, c ?? null).unit?.name ?? null;

await check('the exact apartment is found however it is said', () => {
  assert.equal(hit('36 Forest Street', '4'), '36-4');
  assert.equal(hit('36 forest st.', 'Apt 4', 'Sampleton'), '36-4');
  assert.equal(hit('36 Forest Street', '36-4'), '36-4');
  assert.equal(hit('34 Forest Street, Sampleton', 'a 1'), '34-A1');
  assert.equal(hit('186 Collins', 'A1'), '186-A01');
  assert.equal(hit('31 Vine Street', 'second floor', 'Otherville'), '31-2nd Fl');
  assert.equal(hit('25 Vine Street', '2nd floor'), '25-2nd Fl');
  assert.equal(hit('11 Vine Street', '201'), '11V-201');
  assert.equal(hit('4 Lisbon Street', '1 North'), '4-1N');
  assert.equal(hit('428 W Main St', '1'), '428-1');
  assert.equal(hit('554 Silas Deane Highway', 'A2'), '554-A2');
  assert.equal(hit('41 Shultas Place', '2'), '41-2');
  assert.equal(hit('41 Shultas Place', '3'), '41-3');      // its street says 43 in Rent Manager
  assert.equal(hit('43 Shultas Place', '3'), '43-3');
});
await check('a street written the way it sounds is found', () => {
  assert.equal(hit('97 Willis Street', '301', 'Sampleton'), '97-301');
  assert.equal(hit('97 Willis', '97-301'), '97-301');
  assert.equal(hit('36 Forrest Street', '4'), '36-4');
  assert.equal(hit('186 Colins Street', 'A1'), '186-A01');
  assert.equal(hit('97 Willis Street', '302'), null);
});
await check('the same apartment number at two buildings follows the building', () => {
  assert.equal(hit('101 Benton Street', '101'), '101-101');
  assert.equal(hit('100 Benton Street', '101'), '100-101');
});
await check('anything short of exact goes to a person, with why', () => {
  const no = (a: string, b: string | null, c: string | null, why: RegExp) => { const m = go(a, b, c); assert.equal(m.unit, null, `${a} ${b}`); assert.match(m.why!, why); };
  no('36 Forest Street', '2', null, /no apartment “2”/);            // an office is not apartment 2
  no('34 Forest Street', '6B', null, /no apartment/);               // never read as B6
  no('34 Forest Street', 'A', null, /no apartment/);
  no('36 Forest Street', '', null, /gave no apartment/);
  no('36 Forest Street', null, null, /gave no apartment/);
  no('38 Forest Street', '4', null, /No Nova building/);
  no('36 Florist Street', '4', null, /No Nova building/);           // sounds different
  no('12 Willis Street', '1', null, /No Nova building/);            // two streets there sound the same
  no('Forest Street', '4', null, /not one building number/);
  no('36-38 Forest Street', '4', null, /not one building number/);
  no('31 Vine Street', '2nd floor', 'Sampleton', /is in Otherville/);
  no('428 East Main Street', '1', null, /No Nova building/);
  no('9 Twin Street', '5', null, /More than one/);
});
await check('unit names: only spelling is set aside', () => {
  assert.equal(unitKey('Apt. A-01'), 'a1');
  assert.equal(unitKey('Fl 1'), unitKey('first floor'));
  assert.notEqual(unitKey('1'), unitKey('1st floor'));
  assert.notEqual(unitKey('A1'), unitKey('A11'));
  assert.equal(addressOf('97-99 Sample Street'), null);
});
await check('AppWork’s unit must carry the same name, once', () => {
  assert.equal(appworkUnit([{ number: '36-4' }, { number: '36-40' }], '36-4')?.number, '36-4');
  assert.equal(appworkUnit([{ number: '4' }], '36-4'), null);
  assert.equal(appworkUnit([{ number: '36-4' }, { number: '36-4 ' }], '36-4'), null);
});
await check('the order says who called, lets nobody in without a yes, and can be found again', () => {
  const r = { id: 12, caller_name: 'Sample Caller', callback_number: '12025550123', street_address: '36 Forest Street', city: null, unit: '4', problem: 'Kitchen faucet drips', location_in_unit: 'Kitchen', permission_to_enter: 'no, call first', created_at: '' };
  const t = orderText(r);
  assert.match(t, /^Kitchen faucet drips/); assert.match(t, /\(202\) 555-0123/); assert.match(t, /enter: no, call first/);
  assert.ok(hasMark(t, 12)); assert.ok(!hasMark(t, 1)); assert.ok(!hasMark(orderMark(120), 12));
  for (const to of ['726', 'plugin:726', '0618892', '69402', '600', '18602568000']) {
    assert.equal(personAnswered('incoming', { statusText: 'Answered', status: 1, calledNumber: to }), false, `${to}: only she answered`);
    assert.equal(personAnswered('incoming', { statusText: 'Answered by 2 people', status: 2, calledNumber: to }), true, `${to}: passed on and answered`);
  }
  assert.equal(personAnswered('incoming', { statusText: 'Answered', status: 1, calledNumber: '8072' }), true); assert.equal(personAnswered('outgoing', { statusText: 'Answered', status: 1, calledNumber: '12025550123' }), true); assert.equal(personAnswered('incoming', { statusText: 'Missed', status: 0, calledNumber: '8072' }), false);
  for (const n of ['Test Sample', 'test', 'Testing, Sample']) assert.ok(isTestName(n), n); for (const n of ['Sample Tester', 'Testa Sample', '', null]) assert.ok(!isTestName(n as any), String(n));
  assert.ok(mayEnter('Yes, anytime')); for (const v of ['no', '', null, 'yesterday maybe', 'not sure']) assert.ok(!mayEnter(v as any), String(v));
});
await check('the same repair is a duplicate; a different one in the same apartment is not', () => {
  assert.ok(sameRepair('Kitchen faucet drips', 'The kitchen faucet drips all night'));
  assert.ok(!sameRepair('Kitchen faucet drips', 'Kitchen light is out'));
  assert.ok(!sameRepair('No heat', 'Toilet clogged'));
});
await check('Telebroad’s voicemail email', () => {
  const s = 'New voicemail from SAMPLE CALLER 12025550123 in mailbox 302.';
  assert.equal(voicemailBox(s), '302'); assert.equal(voicemailBox('New voicemail from SAMPLE CALLER 12025550123 in mailbox 102.'), '102'); assert.equal(voicemailBox('Hello'), null);
  assert.deepEqual(voicemailCaller(s), { name: 'SAMPLE CALLER', phone: '(202) 555-0123' });
  assert.equal(voicemailTranscript({ html: '<table><tr><td>Duration</td><td>0:12</td></tr><tr><td>Transcript</td><td>Hi, it&#39;s about my sink.</td></tr></table>', text: null }), "Hi, it's about my sink.");
  assert.match(voicemailTranscript({ html: '<p>Nothing here</p>', text: null }), /^No transcript/);
});

/* ------------------------------------------------------------------ the write path, on stand-ins */

/** Just enough of the database: rows by table, filtered by eq/in, claims refused when taken. */
function fakeDb(rows: any[], opts: { noLog?: boolean } = {}) {
  const t: Record<string, any[]> = { phone_maintenance_requests: rows, phone_repair_writes: [], notify_sent: [] };
  return { t, from: (name: string) => {
    let patch: any = null, add: any = null, del = false; const keep: Array<(r: any) => boolean> = [];
    const run = () => {
      if (add) {
        if (name === 'phone_repair_writes' && opts.noLog) return { data: null, error: { message: 'no room' } };
        if (name === 'notify_sent' && t[name].some((r) => r.key === add.key && r.address === add.address)) return { data: null, error: { code: '23505', message: 'taken' } };
        const r = { id: t[name].length + 1, ...add }; t[name].push(r); return { data: [r], error: null };
      }
      const hits = t[name].filter((r) => keep.every((k) => k(r)));
      if (del) t[name] = t[name].filter((r) => !hits.includes(r)); else if (patch) hits.forEach((r) => Object.assign(r, patch));
      return { data: hits.map((r) => ({ ...r })), error: null };
    };
    const q: any = { select: () => q, order: () => q, limit: () => q, insert: (r: any) => (add = r, q), update: (r: any) => (patch = r, q), delete: () => (del = true, q),
      eq: (k: string, v: any) => (keep.push((r) => r[k] === v), q), in: (k: string, v: any[]) => (keep.push((r) => v.includes(r[k])), q),
      single: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; }, then: (ok: any, no: any) => Promise.resolve(run()).then(ok, no) };
    return q;
  } };
}
const ask = (over: any = {}) => ({ id: 7, caller_name: 'Sample Caller', callback_number: '2025550123', street_address: '36 Forest Street', city: '', unit: '4', problem: 'Kitchen faucet drips',
  location_in_unit: '', permission_to_enter: 'yes', created_at: new Date().toISOString(), processed_at: null, aw_property: null, status: 'new', ...over });
const world = (over: Partial<AppworkLink> = {}) => {
  const made: any[] = [], told: string[] = [];
  const link: AppworkLink = { on: () => true, places: async () => ({ known: UNITS, appworkProperty: () => 8 }), units: async () => [{ id: 41, number: '36-4', street: null, external_id: null }],
    orders: async () => [], create: async (o) => { made.push(o); return { id: 900, sent: o, answer: { id: 900 }, status: 200 }; }, english: async () => null, ...over };
  const mail = { repair: async (_to: string, _r: any, why: string) => { told.push(why); }, voicemail: async () => {} };
  return { link, made, told, mail };
};
const SET = { all_pm_emails: ['one@example.com', 'two@example.com'], voicemail_mailbox: null, voicemail_box: null };

await check('a clear repair becomes one order, logged, and is not made again on the next run', async () => {
  const db = fakeDb([ask()]), w = world();
  assert.equal((await handleRepairs(db, SET, w.mail, w.link)).created, 1);
  await handleRepairs(db, SET, w.mail, w.link);
  assert.equal(w.made.length, 1); assert.equal(w.made[0].unit_id, 41);
  assert.equal(db.t.phone_maintenance_requests[0].status, 'created'); assert.equal(db.t.phone_maintenance_requests[0].appwork_ref, '900');
  assert.equal(db.t.phone_repair_writes[0].ok, true); assert.equal(w.told.length, 0);
});
await check('no answer from AppWork: never sent again, found by its mark, else a person is told', async () => {
  let sends = 0; const listed: any[] = [];
  const db = fakeDb([ask()]), w = world({ create: async () => { sends++; throw new AppworkError('AppWork did not answer'); }, orders: async () => listed });
  assert.equal((await handleRepairs(db, SET, w.mail, w.link)).waiting, 1);
  assert.equal(db.t.phone_maintenance_requests[0].status, 'sending');
  await handleRepairs(db, SET, w.mail, w.link); assert.equal(sends, 1);
  listed.push({ id: 901, unit_id: 41, description: orderText(ask()) });
  assert.equal((await handleRepairs(db, SET, w.mail, w.link)).created, 1);
  assert.equal(db.t.phone_maintenance_requests[0].appwork_ref, '901'); assert.equal(sends, 1);
  const old = fakeDb([ask({ status: 'sending', aw_property: 8, processed_at: new Date(Date.now() - 11 * 60_000).toISOString() })]), w2 = world();
  assert.equal((await handleRepairs(old, SET, w2.mail, w2.link)).person, 1); assert.equal(w2.made.length, 0); assert.match(w2.told[0], /Check AppWork/);
});
await check('a refusal, an unknown apartment, the switch off: a person is told, once, and nothing is made', async () => {
  for (const [row, over, why] of [
    [ask(), { create: async () => { throw new AppworkError('AppWork answered 422', 422); } }, /422/],
    [ask({ unit: '2' }), {}, /no apartment/], [ask(), { on: () => false }, /switched off/], [ask(), { units: async () => [] }, /no single unit/],
  ] as Array<[any, Partial<AppworkLink>, RegExp]>) {
    const db = fakeDb([row]), w = world(over);
    assert.equal((await handleRepairs(db, SET, w.mail, w.link)).person, 1);
    await handleRepairs(db, SET, w.mail, w.link);
    assert.equal(w.made.length, 0); assert.equal(w.told.length, 1); assert.match(w.told[0], why);
    assert.equal(db.t.phone_maintenance_requests[0].status, 'needs_person');
  }
});
await check('the same repair already open is linked, not made again; a finished one is', async () => {
  const same = { id: 55, unit_id: 41, status: 'assigned', description: 'Kitchen faucet drips' };
  const db = fakeDb([ask()]), w = world({ orders: async () => [same] });
  assert.equal((await handleRepairs(db, SET, w.mail, w.link)).duplicate, 1); assert.equal(w.made.length, 0);
  const w2 = world({ orders: async () => [{ ...same, status: 'completed' }] });
  assert.equal((await handleRepairs(fakeDb([ask()]), SET, w2.mail, w2.link)).created, 1);
});
await check('nothing is sent that cannot be logged, and a failed email is tried again', async () => {
  const db = fakeDb([ask()], { noLog: true }), w = world();
  assert.equal((await handleRepairs(db, SET, w.mail, w.link)).failed.length, 1);
  assert.equal(w.made.length, 0); assert.equal(db.t.phone_maintenance_requests[0].status, 'new');
  const db2 = fakeDb([ask({ unit: '2' })]), w2 = world(); let tries = 0;
  const mail = { ...w2.mail, repair: async () => { if (!tries++) throw new Error('mail is down'); } };
  assert.equal((await handleRepairs(db2, SET, mail, w2.link)).failed.length, 1); assert.equal(db2.t.phone_maintenance_requests[0].status, 'new');
  assert.equal((await handleRepairs(db2, SET, mail, w2.link)).person, 1);
});

await check('a repair told in Spanish goes to AppWork in English, with the caller\'s own words kept', async () => {
  const es = 'La nevera no está enfriando.', en = 'The refrigerator is not cooling.';
  const db = fakeDb([ask({ problem: es })]), w = world({ english: async (_db, text) => text === es ? en : null });
  assert.equal((await handleRepairs(db, SET, w.mail, w.link)).created, 1);
  const lines = w.made[0].description.split('\n');
  assert.equal(lines[0], en);                                          // AppWork picks the kind of repair from it
  assert.ok(lines.includes(`In the caller's words: ${es}`)); assert.ok(hasMark(w.made[0].description, 7));
  assert.equal(db.t.phone_maintenance_requests[0].problem, es);        // what the caller said stays as it was

  // Already open in English, or in Spanish: linked either way.
  for (const description of ['Refrigerator is not cooling', es]) {
    const open = world({ english: async () => en, orders: async () => [{ id: 55, unit_id: 41, status: 'unassigned', description }] });
    assert.equal((await handleRepairs(fakeDb([ask({ problem: es })]), SET, open.mail, open.link)).duplicate, 1, description);
  }
  // The translator down never holds up a repair: it goes as it was said.
  for (const english of [async () => null, async () => { throw new Error('down'); }] as Array<AppworkLink['english']>) {
    const down = world({ english });
    assert.equal((await handleRepairs(fakeDb([ask({ problem: es })]), SET, down.mail, down.link)).created, 1);
    assert.equal(down.made[0].description.split('\n')[0], es);
  }
});
await check('everyday Spanish about a repair is not taken for English', () => {
  for (const t of ['No tengo agua caliente', 'Nevera no enfria', 'Estufa no funciona', 'El inodoro gotea']) assert.ok(!looksEnglish(t), t);
  for (const t of ['No hot water', 'Refrigerator stopped cooling', 'Toilet leaks when flushed']) assert.ok(looksEnglish(t), t);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
