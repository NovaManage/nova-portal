/**
 * What the receptionist sends residents (lib/phone-sends): only to the email on file of the one person living in
 * that exact apartment, once, and anything uncertain to a person. Invented data.
 *
 * Run with: npm run test:phone-sends
 */
import assert from 'node:assert/strict';
import { handleSends, type Sent, type SendsLink } from '@/lib/phone-sends';
import { repairLines, residentOf, senderFor, type RmResident } from '@/lib/phone-sends-core';
import { shareVoicemails } from '@/lib/phone-watch';
import { emails } from '@/lib/mailer';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => { try { await fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); } };

const tenant = (o: Partial<RmResident> = {}): RmResident => ({ TenantID: 50, TenantDisplayID: 40, Name: 'Sample Resident', Status: 'Current',
  Contacts: [{ FirstName: 'Sample', Email: 'resident@example.com', IsPrimary: true }, { FirstName: 'Other', Email: 'other@example.com', IsPrimary: false }],
  UserDefinedValues: [{ Name: 'TWA ID', Value: 'Sample Portal' }],
  Leases: [{ UnitID: 7, MoveInDate: '2026-08-01T00:00:00', MoveOutDate: null }], ...o });
const TODAY = '2027-01-04';

await check('only the one current resident, at their primary email', () => {
  assert.equal(residentOf([tenant()], 7, TODAY).resident?.email, 'resident@example.com');
  const no = (rows: RmResident[], why: RegExp) => { const r = residentOf(rows, 7, TODAY); assert.equal(r.resident, null); assert.match(r.why!, why); };
  no([], /nobody living/);
  no([tenant({ Leases: [{ UnitID: 8, MoveInDate: '2026-08-01' }] })], /nobody living/);
  no([tenant({ Leases: [{ UnitID: 7, MoveInDate: '2026-08-01', MoveOutDate: '2026-12-31' }] })], /nobody living/);
  no([tenant({ Leases: [{ UnitID: 7, MoveInDate: '2027-02-01' }] })], /nobody living/);
  no([tenant({ Status: 'Past' })], /nobody living/);
  no([tenant(), tenant({ TenantID: 51 })], /more than one/);
  no([tenant({ Contacts: [{ Email: '', IsPrimary: true }, { Email: 'other@example.com' }] })], /no working email/);
});
await check('repairs: this apartment’s open ones, without the staff’s words', () => {
  const l = repairLines([{ id: 1, unit_id: 3, status: 'assigned', created_at: '2027-01-02T10:00:00Z', description: 'difficult tenant' }, { id: 2, unit_id: 3, status: 'completed', created_at: '2027-01-02' }, { id: 4, unit_id: 9, status: 'assigned', created_at: '2027-01-02' }], 3);
  assert.deepEqual(l, [{ number: 1, opened: '2027-01-02', status: 'With maintenance' }]);
});

function fakeDb(rows: any[], cases: any[] = []) {
  const t: Record<string, any[]> = { phone_sends: rows, collections_cases: cases, notify_sent: [] };
  return { t, from: (name: string) => {
    let patch: any = null, add: any = null, del = false; const keep: Array<(r: any) => boolean> = [];
    const run = () => {
      if (add) { if (t[name].some((r) => r.key === add.key && r.address === add.address)) return { data: null, error: { code: '23505', message: 'taken' } }; t[name].push({ ...add }); return { data: [add], error: null }; }
      const hits = t[name].filter((r) => keep.every((k) => k(r)));
      if (del) t[name] = t[name].filter((r) => !hits.includes(r)); else if (patch) hits.forEach((r) => Object.assign(r, patch));
      return { data: hits.map((r) => ({ ...r })), error: null };
    };
    const q: any = { select: () => q, order: () => q, limit: () => q, insert: (r: any) => (add = r, q), update: (r: any) => (patch = r, q), delete: () => (del = true, q),
      eq: (k: string, v: any) => (keep.push((r) => r[k] === v), q), in: (k: string, v: any[]) => (keep.push((r) => v.includes(r[k])), q), then: (ok: any, no: any) => Promise.resolve(run()).then(ok, no) };
    return q;
  } };
}
const ask = (o: any = {}) => ({ id: 3, what: 'statement', caller_name: 'Sample Caller', callback_number: '2025550123', street_address: '12 Sample Street', city: '', unit: '4', status: 'new', created_at: new Date().toISOString(), ...o });
const world = (o: Partial<SendsLink> = {}) => {
  const sent: Array<{ to: string; s: Sent; files: number; from: string }> = [], told: Array<{ to: string; why: string }> = [];
  const link: SendsLink = { places: async () => ({ known: [{ name: '12-4', street: '12 Sample Street Unit 4', city: 'Sampleton', property_id: 'p', property_name: 'Sample', rm_location_id: 900, rm_unit_id: 7 }], appworkProperty: () => 8 }),
    residents: async () => [tenant({ Leases: [{ UnitID: 7, MoveInDate: '2020-01-01' }] })], statement: async () => ({ balanceCents: 12345, ties: true, file: { filename: 's.pdf', content: new Uint8Array() } }),
    lease: async () => [], repairs: async () => [], manager: async () => 'Sample Manager', ...o };
  return { link, sent, told, mail: { resident: async (to: string, s: Sent, f: any[], from: any) => { sent.push({ to, s, files: f.length, from: `${from.address} via ${from.mailbox}` }); }, person: async (to: string, _r: any, why: string) => { told.push({ to, why }); } } };
};
const SET = (sends_to: string | null) => ({ all_pm_emails: ['one@example.com', 'two@example.com'], voicemail_mailbox: null, voicemail_box: null, sends_to, manager_emails: { 'sample manager': 'manager@example.com' }, service_email: 'service@example.com', service_mailbox: 'desk@example.com', app_code: 'sample', communities: { '900': 'Sample South' } });

await check('a statement goes once, to the email on file', async () => {
  const db = fakeDb([ask()]), w = world();
  await handleSends(db, SET('resident'), w.mail, w.link); await handleSends(db, SET('resident'), w.mail, w.link);
  assert.deepEqual(w.sent.map((x) => [x.to, x.s.balanceCents, x.files]), [['resident@example.com', 12345, 1]]);
  assert.equal(db.t.phone_sends[0].status, 'sent');
});
await check('it comes from the apartment’s own manager, else the service address, never anyone else', async () => {
  const a = world(); await handleSends(fakeDb([ask()]), SET('resident'), a.mail, a.link); assert.equal(a.sent[0].from, 'manager@example.com via manager@example.com');
  for (const name of ['Somebody New', null]) { const b = world({ manager: async () => name }); await handleSends(fakeDb([ask()]), SET('resident'), b.mail, b.link); assert.equal(b.sent[0].from, 'service@example.com via desk@example.com'); }
  assert.equal(senderFor(null, {}), null);
  const c = world({ manager: async () => null }); await handleSends(fakeDb([ask()]), { ...SET('resident'), service_email: null }, c.mail, c.link); assert.equal(c.sent.length, 0); assert.match(c.told[0].why, /No address is set/);
});
await check('the ways to pay carry the resident’s own app details, and only when all are known', async () => {
  const a = world(); await handleSends(fakeDb([ask({ what: 'payment_options' })]), SET('resident'), a.mail, a.link);
  assert.deepEqual(a.sent[0].s.app, { code: 'sample', community: 'Sample South', account: '40', twaId: 'Sample Portal' });
  const html = emails.phoneSend(a.sent[0].s).html;
  for (const x of ['Sample South', '<b>40</b>', 'sample.twa.rentmanager.com', '$4.00', '$6,500', '3.09%', '$7.12', '$5.99', 'CheckFreePay']) assert.ok(html.includes(x), x);
  const b = world({ residents: async () => [tenant({ UserDefinedValues: [], Leases: [{ UnitID: 7, MoveInDate: '2020-01-01' }] })] }); await handleSends(fakeDb([ask({ what: 'payment_options' })]), SET('resident'), b.mail, b.link);
  assert.equal(b.sent[0].s.app, undefined); assert.match(emails.phoneSend(b.sent[0].s).html, /Ask us for your company code/);
});
await check('switched off sends nothing; trying it out never reaches the resident or the group', async () => {
  const off = fakeDb([ask()]), a = world(); await handleSends(off, SET(null), a.mail, a.link); assert.equal(a.sent.length + a.told.length, 0);
  const db = fakeDb([ask(), ask({ id: 4, unit: '9' })]), w = world(); await handleSends(db, SET('tester@example.com'), w.mail, w.link);
  assert.deepEqual([w.sent[0].to, w.told[0].to], ['tester@example.com', 'tester@example.com']);
});
await check('anything uncertain goes to a person and not to the resident', async () => {
  const one = async (row: any, link: Partial<SendsLink>, why: RegExp, cases: any[] = []) => {
    const db = fakeDb([ask(row)], cases), w = world(link); const r = await handleSends(db, SET('resident'), w.mail, w.link);
    assert.equal(w.sent.length, 0); assert.match(w.told[0].why, why); assert.equal(r.person, 1); assert.equal(db.t.phone_sends[0].status, 'needs_person');
  };
  await one({ unit: '9' }, {}, /no apartment/);
  await one({}, { residents: async () => [] }, /nobody living/);
  await one({}, { statement: async () => ({ balanceCents: 1, ties: false, file: { filename: '', content: new Uint8Array() } }) }, /do not add up/);
  await one({}, {}, /open collections case/, [{ id: 1, location_id: 900, tenant_id: 50, status: 'open' }]);
  await one({ what: 'lease' }, {}, /No lease/);
  await one({ what: 'repairs' }, { repairs: async () => null }, /AppWork/);
});
await check('a failure is tried again, then given to a person', async () => {
  const down = { residents: async () => { throw new Error('Rent Manager is busy'); } };
  const db = fakeDb([ask()]), w = world(down); const r = await handleSends(db, SET('resident'), w.mail, w.link);
  assert.equal(r.failed.length, 1); assert.equal(db.t.phone_sends[0].status, 'new'); assert.equal(w.told.length, 0);
  const old = fakeDb([ask({ created_at: new Date(Date.now() - 3600_000).toISOString() })]); await handleSends(old, SET('resident'), w.mail, w.link);
  assert.match(w.told[0].why, /could not send/);
});
await check('the emails say what they are and keep money right', () => {
  const resident = { tenantId: 1, displayId: '1', name: '', firstName: 'Sample', email: '', twaId: '' };
  assert.match(emails.phoneSend({ kind: 'statement', resident, place: '', balanceCents: 12345 }).html, /\$123\.45/);
  assert.match(emails.phoneSend({ kind: 'statement', resident, place: '', balanceCents: -500 }).html, /credit of <b>\$5\.00/);
  assert.match(emails.phoneSend({ kind: 'statement', resident, place: '', balanceCents: 0 }).html, /\$0\.00/);
  assert.match(emails.phoneSend({ kind: 'repairs', resident, place: '', repairs: [] }).html, /no open repairs/);
});
await check('All PM voicemails come from Telebroad itself, once, to the whole group', async () => {
  const db = fakeDb([]), got: any[] = [];
  const vm = { mailbox: '302', name: 'vm1', callerName: 'SAMPLE', callerNumber: '12025550123', at: new Date(), transcript: 'My sink\nleaks' };
  const from = { list: async () => [vm, { ...vm, name: 'vm2', transcript: '' }, { ...vm, name: 'vm3', mailbox: '102' }], audio: async () => new Uint8Array([1]) };
  const mail: any = { voicemail: async (to: string, v: any, f: any[]) => { got.push([to, emails.allPmVoicemail(v, f.length > 0).html]); } };
  const s = { ...SET(null), voicemail_box: '302' };
  await shareVoicemails(db, s, mail, from); await shareVoicemails(db, s, mail, from);
  assert.equal(got.length, 1); assert.equal(got[0][0], 'one@example.com,two@example.com'); assert.match(got[0][1], /My sink leaks/);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
