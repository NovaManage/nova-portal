/**
 * The portal holds ONE Rent Manager session: a hundred reads and a batch post
 * sign in once, two posts started together still sign in once, and "most
 * sessions" is waited out, never hammered.
 *
 * Run with: npm run test:rm-session
 */
import assert from 'node:assert/strict';
import { withRm, setRmStoreForTests, NO_FREE_SESSION, OUT_OF_TIME, rmManagementFeeOverride, isManagementFeeWarning } from '../lib/rm-client.ts';
import { postBatch, type RmDoc } from '../lib/rm-post.ts';

let failures = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

process.env.RM_BASE_URL = 'https://rm.test';
process.env.RM_USERNAME = 'portal';
process.env.RM_PASSWORD = 'secret';
process.env.RM_ENABLE_POSTING = 'true';

/* The one login, in memory, with the same lease rules as the database row. */
function memoryStore() {
  const row: any = { token: null, location_id: null, holder: null, lease_until: 0 };
  return { row, store: {
    async take(holder: string, seconds: number) {
      if (row.holder && row.holder !== holder && row.lease_until > Date.now()) return null;
      row.holder = holder; row.lease_until = Date.now() + seconds * 1000;
      return { token: row.token, location_id: row.location_id };
    },
    async save(holder: string, patch: any) { if (row.holder === holder) Object.assign(row, patch); },
  } };
}

/* Rent Manager: counts sign-ins; can refuse with "most sessions" or expire a token. */
function fakeRentManager(opts: { refuse?: number; expireAfter?: number } = {}) {
  const n = { signIns: 0, attempts: 0, gets: 0, posts: 0 };
  let live: string | null = null;
  let refuse = opts.refuse ?? 0;
  let id = 1000;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status,
    headers: { 'content-type': 'application/json', 'x-total-results': '0' } });
  globalThis.fetch = (async (url: string, init: any) => {
    const u = String(url);
    if (u.endsWith('/Authentication/AuthorizeUser')) {
      n.attempts++;
      if (refuse > 0) { refuse--; return json({ DeveloperMessage: 'User has logged in the maximum number of times.' }, 400); }
      n.signIns++; live = `token-${n.signIns}`; return json(live);
    }
    const token = init?.headers?.['X-RM12Api-ApiToken'];
    if (token !== live) return json({ Message: 'expired' }, 401);
    if (u.includes('/Authentication/ChangeLocation')) return json(true);
    if (init?.method === 'POST') {
      n.posts++;
      if (opts.expireAfter && n.posts === opts.expireAfter) live = null;   // Rent Manager lets the token go
      return json([{ ...JSON.parse(init.body)[0], ID: ++id }]);
    }
    n.gets++;
    return json([]);
  }) as any;
  return n;
}

function fakeDb() {
  const table: any[] = [];
  let next = 1;
  const q = (filters: ((r: any) => boolean)[] = [], op: any = null): any => ({
    select: () => q(filters, op), eq: (c: string, v: any) => q([...filters, (r) => r[c] === v], op),
    in: (c: string, vs: any[]) => q([...filters, (r) => vs.includes(r[c])], op), not: (c: string) => q([...filters, (r) => r[c] != null], op), order: () => q(filters, op), range: () => q(filters, op),
    then: (res: any) => {
      const hit = table.filter((r) => filters.every((f) => f(r)));
      if (op?.kind === 'update') { hit.forEach((r) => Object.assign(r, op.patch)); return res({ data: hit, error: null }); }
      if (op?.kind === 'insert') { const r = { id: `L${next++}`, ...op.row }; table.push(r); return res({ data: [r], error: null }); }
      return res({ data: hit, error: null });
    },
  });
  return { table, from: () => ({ select: () => q(), update: (patch: any) => q([], { kind: 'update', patch }),
    insert: (row: any) => q([], { kind: 'insert', row }) }) };
}

const charge = (n: number, amount: number): RmDoc => ({
  key: `charge:${n}`, kind: 'charge', locationKey: 'Nova', locationId: 3, locationName: 'Nova South',
  label: `Invoice ${n}`, amount, date: '2026-11-09', comment: '', lines: [], blockers: [], notes: [],
  charge: { account: '770', accountId: 1191, tenant: null, chargeType: 'CNTRNG', chargeTypeId: 95, propertyId: 9, unitId: 286 },
  body: { AccountID: 1191, AccountType: 'Customer', ChargeTypeID: 95, Amount: amount, Comment: '', TransactionDate: '2026-11-09T00:00:00' },
});
const docs = (from: number, count: number) => Array.from({ length: count }, (_, i) => charge(from + i, 100 + from + i));

await check('100 reads and a batch post in a row use exactly one sign-in', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager();
  await withRm(async (c) => {
    for (let i = 0; i < 100; i++) await c.request('GET', 'Units', { locationId: i % 2 ? 3 : 17 });
    const r = await postBatch(fakeDb(), c, 'run', docs(1, 10), 'Nov', 'u', async () => {});
    assert.equal(r.posted, 10);
  });
  assert.equal(rm.signIns, 1);
  assert.equal(rm.gets >= 100, true);
});
await check('later actions reuse the stored login: three more actions, still one sign-in', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager();
  for (let k = 0; k < 4; k++) await withRm((c) => c.request('GET', 'Bills', { locationId: 3 }));
  assert.equal(rm.signIns, 1);
});
await check('two posts started together still use one sign-in — the second waits for the login', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager();
  const db = fakeDb();
  const [a, b] = await Promise.all([
    withRm((c) => postBatch(db, c, 'run', docs(1, 5), 'Nov', 'u', async () => {}), { waitMs: 10_000 }),
    withRm((c) => postBatch(db, c, 'run2', docs(50, 5), 'Nov', 'u', async () => {}), { waitMs: 10_000 }),
  ]);
  assert.equal(a.posted + b.posted, 10);
  assert.equal(rm.signIns, 1);
});
await check('a token Rent Manager lets expire is replaced once, not per call', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager({ expireAfter: 3 });
  await withRm((c) => postBatch(fakeDb(), c, 'run', docs(1, 8), 'Nov', 'u', async () => {}));
  assert.equal(rm.signIns, 2);
});
await check('"most sessions" in a background job: waits, tries once after each wait, then signs in', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager({ refuse: 2 });
  await withRm((c) => c.request('GET', 'Bills', { locationId: 3 }), { patient: true, backoffMs: [5, 5, 5] });
  assert.equal(rm.attempts, 3);
  assert.equal(rm.signIns, 1);
});
await check('"most sessions" that never clears: four tries in all, then the plain message', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager({ refuse: 99 });
  await assert.rejects(withRm((c) => c.request('GET', 'Bills', { locationId: 3 }), { patient: true, backoffMs: [5, 5, 5] }),
    (e: any) => e.message === NO_FREE_SESSION);
  assert.equal(rm.attempts, 4);
});
await check('a page does not wait out "most sessions": one try, then the plain message', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager({ refuse: 99 });
  await assert.rejects(withRm((c) => c.request('GET', 'Bills', { locationId: 3 })), (e: any) => e.message === NO_FREE_SESSION);
  assert.equal(rm.attempts, 1);
});

await check('a read given a time to stop (the leasing sync) stops there and hands the login back, though Rent Manager never answers', async () => {
  const { row, store } = memoryStore(); setRmStoreForTests(store);
  row.token = 'token-1';
  const was = globalThis.fetch;
  globalThis.fetch = ((_: string, init: any) => new Promise((_res, rej) => {
    init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  })) as any;
  const t = Date.now();
  try {
    await assert.rejects(withRm((c) => c.request('GET', 'Prospects', { locationId: 3 }), { patient: true, until: t + 150 }),
      (e: any) => e.message === OUT_OF_TIME);
  } finally { globalThis.fetch = was; }
  assert.ok(Date.now() - t < 2000, 'stopped at its time, not after Rent Manager\'s 60 seconds');
  assert.equal(row.holder, null, 'the login is free for payroll at once');
});
await check('"most sessions" with no time left to wait it out: stops at its time, login handed back', async () => {
  const { row, store } = memoryStore(); setRmStoreForTests(store);
  const rm = fakeRentManager({ refuse: 99 });
  await assert.rejects(withRm((c) => c.request('GET', 'Bills', { locationId: 3 }), { patient: true, backoffMs: [30_000, 60_000], until: Date.now() + 1000 }),
    (e: any) => e.message === NO_FREE_SESSION);
  assert.equal(rm.attempts, 1);
  assert.equal(row.holder, null);
});
await check('another action holding the login past this one’s time: it stops at its time, not after the usual wait', async () => {
  const { row, store } = memoryStore(); setRmStoreForTests(store);
  row.holder = 'payroll-post'; row.lease_until = Date.now() + 300_000;
  const t = Date.now();
  await assert.rejects(withRm((c) => c.request('GET', 'Bills', { locationId: 3 }), { until: t + 100 }), (e: any) => e.message === OUT_OF_TIME);
  assert.ok(Date.now() - t < 2500);
  assert.equal(row.holder, 'payroll-post', 'the other action keeps it');
});

/* Rent Manager down (Dec 23 2026: about two minutes, and two morning jobs gave up after 17 seconds). */
const downFor = (times: number) => {
  const up = globalThis.fetch; const hits: string[] = [];
  let left = times;
  globalThis.fetch = (async (url: string, init: any) => {
    if (!String(url).endsWith('/AuthorizeUser')) hits.push(`${init?.method ?? 'GET'} ${String(url).split('/').pop()!.split('?')[0]}`);
    if (!String(url).endsWith('/AuthorizeUser') && left > 0) { left--; if (left % 2) throw new Error('fetch failed'); return new Response('Bad gateway', { status: 502 }); }
    return up(url, init);
  }) as any;
  return hits;
};
await check('Rent Manager down for a while: a scheduled read waits it out, moving to a location included', async () => {
  const { row, store } = memoryStore(); setRmStoreForTests(store);
  fakeRentManager(); const hits = downFor(4);
  await withRm((c) => c.request('GET', 'Units', { locationId: 3 }), { outageWaits: [1, 1, 1, 1] });
  assert.equal(hits.filter((h) => /ChangeLocation/.test(h)).length, 5);
  assert.equal(row.holder, null);
});
await check('still down when the waits are spent: it fails with Rent Manager\'s answer; the waits are shared by every read', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  fakeRentManager();
  await withRm(async (c) => {
    await c.request('GET', 'Units', { locationId: 3 });
    const hits = downFor(99);
    await assert.rejects(c.request('GET', 'Units', { locationId: 3 }), /HTTP 502|Could not reach/);
    assert.equal(hits.length, 3);
    await assert.rejects(c.request('GET', 'Bills', { locationId: 3 }), /HTTP 502|Could not reach/);
    assert.equal(hits.length, 4, 'no waits left: asked once');
  }, { outageWaits: [1, 1] });
});
await check('a page does not wait out an outage, and a write is never sent twice', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  fakeRentManager();
  await withRm(async (c) => {
    await c.request('GET', 'Units', { locationId: 3 });
    const hits = downFor(99);
    await assert.rejects(c.request('POST', 'Bills', { locationId: 3, body: [{}] }));
    assert.deepEqual(hits, ['POST Bills'], 'one with no answer may have been saved');
  }, { outageWaits: [1, 1, 1] });
  fakeRentManager();
  await withRm(async (c) => {
    await c.request('GET', 'Units', { locationId: 3 });
    const hits = downFor(99);
    await assert.rejects(c.request('GET', 'Units', { locationId: 3 }));
    assert.equal(hits.length, 1);
  });
});

await check('the management-fee override goes as Rent Manager\'s own app sends it, only for collections', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  fakeRentManager();
  const seen: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) => { seen.push(String(url)); return real(url, init); }) as any;
  // The exact name and form the owner copied from Rent Manager (Nov 24 2026); the comma unencoded.
  assert.equal(rmManagementFeeOverride(), 'IgnoreManagementFeePostDates,true');
  await withRm((c) => c.request('POST', 'Charges', { locationId: 3, body: [{ ID: 1 }], scope: 'collections', saveOptions: rmManagementFeeOverride() }));
  assert.ok(seen.some((u) => u.endsWith('/Charges?saveOptions=IgnoreManagementFeePostDates,true')), seen.join(' '));
  // Never for payroll, never a closed period, never anything not shaped like a save option.
  for (const [scope, opt] of [['payroll', 'IgnoreManagementFeePostDates,true'], ['collections', 'IgnoreHardClose'], ['collections', 'X&y=1']] as const) {
    await assert.rejects(withRm((c) => c.request('POST', 'Charges', { locationId: 3, body: [{}], scope, saveOptions: opt })), /not one the portal sends/);
  }
  assert.equal(isManagementFeeWarning({ Exception: 'ManagementFeeBackDateException' }), true);
  assert.equal(isManagementFeeWarning({ Exception: 'HardCloseException' }), false);
});

await check('inventory writes only new purchase orders, bills, invoices and inventory items, a file on a bill, a bill tied to its order, an order approved, received or closed, and an edited order’s lines; never a payment or any other edit or delete', async () => {
  const { store } = memoryStore(); setRmStoreForTests(store);
  fakeRentManager();
  for (const path of ['PurchaseOrders', 'Bills', 'Invoices', 'Bills/5/UploadAttachment', 'InventoryItems', 'PurchaseOrders/5/LinkToBill',
    'PurchaseOrders/5/Approve', 'PurchaseOrders/5/Receive', 'PurchaseOrders/5/Close', 'PurchaseOrders/5/PurchaseOrderDetails']) {
    await withRm((c) => c.request('POST', path, { locationId: 3, body: [{}], scope: 'inventory' }));
  }
  // An edited purchase's order lines that are gone, deleted from its order; nothing else is ever deleted.
  await withRm((c) => c.request('DELETE', 'PurchaseOrders/5/PurchaseOrderDetails', { locationId: 3, query: { ids: '1' }, scope: 'inventory' }));
  for (const [method, path] of [['POST', 'Payments'], ['POST', 'Charges'], ['POST', 'Tenants'], ['DELETE', 'Bills/5'], ['POST', 'Bills/5'],
    ['POST', 'Invoices/5/UploadAttachment'], ['POST', 'HistoryNotes/5/UploadAttachment'], ['POST', 'InventoryItems/5'], ['DELETE', 'InventoryItems/5'],
    // Never reopened, unlinked or edited by the portal.
    ['POST', 'PurchaseOrders/5/Reopen'], ['DELETE', 'PurchaseOrders/5/UnlinkBill'], ['POST', 'PurchaseOrders/5'], ['POST', 'PurchaseOrders/x/LinkToBill'],
    ['POST', 'PurchaseOrders/5/Unapprove'], ['DELETE', 'PurchaseOrders/5/Close'], ['POST', 'PurchaseOrders/5/ReceiveX'],
    ['DELETE', 'PurchaseOrders/5'], ['DELETE', 'PurchaseOrders'], ['DELETE', 'Bills/5/BillDetails'], ['POST', 'PurchaseOrders/5/PurchaseOrderDetails/9']] as const) {
    await assert.rejects(withRm((c) => c.request(method, path, { locationId: 3, body: [{}], scope: 'inventory' })), /does not (write|delete)/, `${method} ${path}`);
  }
});

setRmStoreForTests(null);
if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
