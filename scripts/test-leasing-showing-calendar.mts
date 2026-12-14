/**
 * Leasing: the leasing Google Calendar follows every change to a showing (lib/leasing-showing-calendar.ts), with a
 * stand-in for Google and for the database. Invented showings, leads and agents.
 * Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { retryShowingEvents, rewriteShowingEvents, writeShowingEvent, type CalendarApi } from '../lib/leasing-showing-calendar.ts';

let failures = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
type Tables = Record<string, any[]>;

/** Just enough of supabase-js: select with eq/in/gte/not/order/limit, maybeSingle, and update().eq(). */
function fakeDb(t: Tables) {
  return {
    from(table: string) {
      const rows = () => t[table] ?? [];
      const filters: ((r: any) => boolean)[] = [];
      let patch: any = null;
      const q: any = {
        select: () => q,
        update: (p: any) => { patch = p; return q; },
        eq: (k: string, v: any) => { filters.push((r) => r[k] === v); return run(); },
        in: (k: string, v: any[]) => { filters.push((r) => v.includes(r[k])); return q; },
        gte: (k: string, v: any) => { filters.push((r) => r[k] >= v); return q; },
        not: (k: string, _op: string, _v: any) => { filters.push((r) => r[k] != null); return q; },
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: rows().filter((r) => filters.every((f) => f(r)))[0] ?? null }),
        then: (res: any) => res({ data: rows().filter((r) => filters.every((f) => f(r))) }),
      };
      // An update applies when its filter is given; a select keeps chaining.
      const run = () => {
        if (patch) { for (const r of rows().filter((r) => filters.every((f) => f(r)))) Object.assign(r, patch); return Promise.resolve({ data: [], error: null }); }
        return q;
      };
      return q;
    },
  };
}

function fakeGoogle(o: { gone?: string[]; down?: boolean } = {}) {
  const log: string[] = [];
  let n = 0;
  const g: CalendarApi = {
    configured: () => true,
    create: async (_c, e) => { if (o.down) throw new Error('Google could not be reached'); log.push(`create ${e.title} ${e.start}`); return `ev${++n}`; },
    update: async (_c, eid, e, notify) => {
      if (o.down) throw new Error('Google could not be reached');
      if (o.gone?.includes(eid)) throw new Error('Google: Not Found');
      log.push(`update ${eid} ${e.title} ${e.start} ${notify ? 'notify' : 'quiet'}`);
    },
    remove: async (_c, eid) => { if (o.down) throw new Error('Google could not be reached'); log.push(`delete ${eid}`); },
  };
  return { g, log };
}

const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
const later = new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString();
function world(showing: Partial<any> = {}) {
  return {
    leasing_settings: [{ id: 1, calendar: 'leasing@example.invalid', mailbox: null }],
    leasing_leads: [{ id: id(1), name: 'Rita Renter', phone: '8605550100', email: null, property: { name: 'Sample Court' } }],
    leasing_agents: [{ id: id(2), name: 'Alma Reyes', email: 'agent@example.invalid' }],
    leasing_units: [{ id: id(3), name: '2B', street: '1 Example St', property_id: id(9), place_id: null, property: { name: 'Sample Court' }, place: null }],
    leasing_showings: [{ id: id(4), lead_id: id(1), agent_id: id(2), unit_id: id(3), unit_ids: [id(3)], starts_at: future, ends_at: later, status: 'booked',
      note: null, google_event_id: null, calendar_error: null, ...showing }],
  };
}

await check('booked: the event is created and kept on the showing', async () => {
  const t = world(); const { g, log } = fakeGoogle();
  assert.equal(await writeShowingEvent(fakeDb(t), id(4), true, g), '');
  assert.deepEqual(log, [`create Showing: Rita Renter, 2B, Sample Court ${future}`]);
  assert.equal(t.leasing_showings[0].google_event_id, 'ev1');
});

await check('moved: the same event is rewritten and the agent told', async () => {
  const t = world({ google_event_id: 'evA' }); const { g, log } = fakeGoogle();
  assert.equal(await writeShowingEvent(fakeDb(t), id(4), true, g), '');
  assert.deepEqual(log, [`update evA Showing: Rita Renter, 2B, Sample Court ${future} notify`]);
});

await check('event deleted from the calendar by hand: written again', async () => {
  const t = world({ google_event_id: 'evA' }); const { g, log } = fakeGoogle({ gone: ['evA'] });
  assert.equal(await writeShowingEvent(fakeDb(t), id(4), true, g), '');
  assert.equal(log[0].startsWith('create '), true);
  assert.equal(t.leasing_showings[0].google_event_id, 'ev1');
});

await check('cancelled: the event is deleted', async () => {
  const t = world({ google_event_id: 'evA', status: 'cancelled' }); const { g, log } = fakeGoogle();
  assert.equal(await writeShowingEvent(fakeDb(t), id(4), true, g), '');
  assert.deepEqual(log, ['delete evA']);
});

await check('shown or a no-show: the title says so, without an email', async () => {
  const t = world({ google_event_id: 'evA', status: 'no_show' }); const { g, log } = fakeGoogle();
  await writeShowingEvent(fakeDb(t), id(4), false, g);
  assert.deepEqual(log, [`update evA No-show: Rita Renter, 2B, Sample Court ${future} quiet`]);
});

await check('Google down: kept as calendar_error, the person told, and the retry writes it', async () => {
  const t = world(); const down = fakeGoogle({ down: true });
  const note = await writeShowingEvent(fakeDb(t), id(4), true, down.g);
  assert.match(note, /couldn’t be written just now; it is tried again in a few minutes/);
  assert.match(t.leasing_showings[0].calendar_error, /could not be reached/);
  const up = fakeGoogle();
  assert.deepEqual(await retryShowingEvents(fakeDb(t), up.g), { tried: 1, written: 1 });
  assert.equal(t.leasing_showings[0].calendar_error, null);
  assert.equal(t.leasing_showings[0].google_event_id, 'ev1');
});

await check('the renter renamed: their showings’ events rewritten quietly', async () => {
  const t = world({ google_event_id: 'evA' }); const { g, log } = fakeGoogle();
  t.leasing_leads[0].name = 'Iris Bramwell';
  await rewriteShowingEvents(fakeDb(t), { lead_id: id(1) }, false, g);
  assert.deepEqual(log, [`update evA Showing: Iris Bramwell, 2B, Sample Court ${future} quiet`]);
});

await check('not connected: said, nothing written', async () => {
  const t = world(); const { g, log } = fakeGoogle();
  const note = await writeShowingEvent(fakeDb(t), id(4), true, { ...g, configured: () => false });
  assert.match(note, /Google isn’t connected/);
  assert.equal(log.length, 0);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
if (failures) process.exit(1);
