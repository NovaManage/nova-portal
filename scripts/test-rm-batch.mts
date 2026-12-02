/**
 * Posting in bulk: the same rules as one at a time, with fewer trips.
 *
 * Run with: npm run test:rm-batch
 */
import assert from 'node:assert/strict';
import { postBatch, recheckDocument, type RmDoc } from '../lib/rm-post.ts';
import { RmError } from '../lib/rm-client.ts';

let failures = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* A ledger table with just the query shapes postBatch uses. */
function fakeDb(rows: any[] = []) {
  const table = rows;
  let nextId = 1;
  const q = (filters: ((r: any) => boolean)[] = [], op: any = null) => {
    const api: any = {
      select: () => api,
      eq: (c: string, v: any) => q([...filters, (r) => r[c] === v], op),
      in: (c: string, vs: any[]) => q([...filters, (r) => vs.includes(r[c])], op),
      not: (c: string) => q([...filters, (r) => r[c] != null], op),
      order: () => api, range: () => api,
      then: (res: any) => {
        const hit = table.filter((r) => filters.every((f) => f(r)));
        if (op?.kind === 'update') { hit.forEach((r) => Object.assign(r, op.patch)); return res({ data: hit.map((r) => ({ id: r.id })), error: null }); }
        if (op?.kind === 'insert') { const r = { id: `L${nextId++}`, ...op.row }; table.push(r); return res({ data: [{ id: r.id }], error: null }); }
        return res({ data: hit, error: null });
      },
    };
    return api;
  };
  return { table, from: () => ({
    select: () => q(), update: (patch: any) => q([], { kind: 'update', patch }),
    insert: (row: any) => q([], { kind: 'insert', row }),
  }) };
}

/* Rent Manager: what is there, what is written, how many times it was asked. */
function fakeRm(opts: { existing?: any[]; closed?: boolean } = {}) {
  const saved: any[] = [];
  const calls = { get: 0, post: 0 };
  let id = 500;
  return { saved, calls,
    async getAll(path: string, _loc: number, query: any) {
      calls.get++;
      if (String(query.filters).startsWith('ID,in')) return saved.filter((s) => s.__path === path);
      return [...(opts.existing ?? []), ...saved.filter((s) => s.__path === path)];
    },
    async request(_m: string, path: string, o: any) {
      calls.post++;
      if (opts.closed) throw new RmError('closed', { closedPeriod: true, status: 423 });
      const rec = { ...o.body[0], ID: ++id, __path: path };
      saved.push(rec);
      return { status: 200, data: [rec], total: null };
    },
  } as any;
}

const charge = (n: number, amount: number): RmDoc => ({
  key: `charge:contractor:${n}:${Math.round(amount * 100)}`, kind: 'charge', locationKey: 'Nova', locationId: 3,
  locationName: 'Nova South', label: `Contractor invoice ${n}`, amount, date: '2026-10-26', comment: '', lines: [],
  charge: { account: '770', accountId: 1191, tenant: null, chargeType: 'CNTRNG', chargeTypeId: 95, propertyId: 9, unitId: 286 },
  blockers: [], notes: [],
  body: { AccountID: 1191, AccountType: 'Customer', ChargeTypeID: 95, Amount: amount, Comment: '', TransactionDate: '2026-10-26T00:00:00' },
});

await check('all posted, read back and tied — one search, one write each, one read-back', async () => {
  const db = fakeDb(); const rm = fakeRm();
  const docs = [charge(1, 100), charge(2, 200), charge(3, 300)];
  const seen: number[] = [];
  const r = await postBatch(db, rm, 'run', docs, 'Oct', 'u', async (n) => { seen.push(n); });
  assert.equal(r.status, 'done');
  assert.equal(r.posted, 3);
  assert.equal(rm.calls.post, 3);
  assert.equal(rm.calls.get, 2);                         // 1 search + 1 read-back, not 3 per document
  assert.ok(db.table.every((x: any) => x.status === 'posted' && x.tie_ok === true && x.rm_id));
  assert.deepEqual(seen, [0, 1, 2, 3]);
});
await check('something already in Rent Manager with the same payee, date and amount stops the batch there', async () => {
  const db = fakeDb();
  const rm = fakeRm({ existing: [{ ID: 77, AccountID: 1191, ChargeTypeID: 95, Amount: 200 }] });
  const r = await postBatch(db, rm, 'run', [charge(1, 100), charge(2, 200), charge(3, 300)], 'Oct', 'u', async () => {});
  assert.equal(r.status, 'stopped');
  assert.equal(r.posted, 1);
  assert.equal(rm.calls.post, 1);
  assert.match(r.message, /already has Charge 77/);
});
await check('a closed period stops it, nothing is posted, and the ledger says so', async () => {
  const db = fakeDb(); const rm = fakeRm({ closed: true });
  const r = await postBatch(db, rm, 'run', [charge(1, 100), charge(2, 200)], 'Oct', 'u', async () => {});
  assert.equal(r.status, 'stopped');
  assert.equal(r.posted, 0);
  assert.equal(db.table[0].status, 'closed_period');
  assert.equal(db.table.length, 1);
});
await check('what is already posted is skipped, not posted again', async () => {
  const db = fakeDb([{ id: 'X', doc_key: charge(1, 100).key, run_id: 'run', status: 'posted', rm_id: '9', location_id: 3, doc_kind: 'charge' }]);
  const rm = fakeRm();
  const r = await postBatch(db, rm, 'run', [charge(1, 100), charge(2, 200)], 'Oct', 'u', async () => {});
  assert.equal(r.skipped, 1);
  assert.equal(r.posted, 1);
  assert.equal(rm.calls.post, 1);
});
await check('a document left unclear by an earlier attempt stops the batch before anything is sent', async () => {
  const db = fakeDb([{ id: 'X', doc_key: charge(1, 100).key, run_id: 'run', status: 'unknown', location_id: 3, doc_kind: 'charge' }]);
  const rm = fakeRm();
  const r = await postBatch(db, rm, 'run', [charge(1, 100), charge(2, 200)], 'Oct', 'u', async () => {});
  assert.equal(r.status, 'stopped');
  assert.equal(rm.calls.post, 0);
  assert.match(r.message, /Check Rent Manager again/);
});

/* ---- a batch that dies part-way, then "Check Rent Manager again", then posting again ---- */

/* The ledger with maybeSingle as well, and a Rent Manager that can be read by ID and searched. */
function fakeDb2() {
  const table: any[] = []; let nextId = 1;
  const q = (filters: ((r: any) => boolean)[] = [], op: any = null) => {
    const run = () => {
      const hit = table.filter((r) => filters.every((f) => f(r)));
      if (op?.kind === 'update') { hit.forEach((r) => Object.assign(r, op.patch)); return { data: hit.map((r) => ({ id: r.id })), error: null }; }
      if (op?.kind === 'insert') { const r = { id: `L${nextId++}`, ...op.row }; table.push(r); return { data: [{ id: r.id }], error: null }; }
      return { data: hit, error: null };
    };
    const api: any = {
      select: () => api,
      eq: (c: string, v: any) => q([...filters, (r) => r[c] === v], op),
      in: (c: string, vs: any[]) => q([...filters, (r) => vs.includes(r[c])], op),
      not: (c: string) => q([...filters, (r) => r[c] != null], op),
      order: () => api, range: () => api,
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (res: any) => res(run()),
    };
    return api;
  };
  return { table, from: () => ({ select: () => q(), update: (patch: any) => q([], { kind: 'update', patch }),
    insert: (row: any) => q([], { kind: 'insert', row }) }) };
}
function fakeRm2() {
  const saved: any[] = []; let id = 500; let posts = 0;
  const list = (path: string) => saved.filter((s) => s.__path === path);
  return { saved, get posts() { return posts; },
    async getAll(path: string) { return list(path); },
    async request(m: string, path: string, o: any) {
      if (m === 'GET') {
        const one = path.match(/^(\w+)\/(\d+)$/);
        if (one) {
          const rec = list(one[1]).find((s) => s.ID === Number(one[2]));
          if (!rec) throw new RmError('not found', { status: 404 });
          return { status: 200, data: rec };
        }
        const amt = Number(String(o.query.filters).match(/Amount,eq,([\d.]+)/)![1]);
        return { status: 200, data: list(path).filter((s) => s.Amount === amt) };
      }
      posts++;
      const rec = { ...o.body[0], ID: ++id, __path: path }; saved.push(rec);
      return { status: 200, data: [rec], total: null };
    } } as any;
}

await check('a batch killed after writing: the recheck finds what went in, and posting again writes nothing twice', async () => {
  const db = fakeDb2(); const rm = fakeRm2();
  const docs = [charge(1, 100), charge(2, 200), charge(3, 300)];
  // The function dies after the second document is written and its Rent Manager ID kept.
  await assert.rejects(postBatch(db, rm, 'run', docs, 'Oct', 'u', async (n) => { if (n === 2) throw new Error('killed'); }));
  assert.equal(rm.posts, 2);
  assert.ok(db.table.every((x: any) => x.status === 'posting' && x.rm_id));

  for (const d of docs.slice(0, 2)) assert.match(await recheckDocument(db, rm, 'run', d), /is in Rent Manager as Charge 50[12]/);
  assert.ok(db.table.every((x: any) => x.status === 'posted' && x.tie_ok === true));

  const r = await postBatch(db, rm, 'run', docs, 'Oct', 'u', async () => {});
  assert.equal(r.status, 'done');
  assert.equal(rm.posts, 3);                               // only the third; never the first two again
  assert.deepEqual(rm.saved.map((x: any) => x.Amount), [100, 200, 300]);
});
await check('a row left "posting" with an ID Rent Manager does not have is failed with the ID cleared, and can be posted', async () => {
  const db = fakeDb2(); const rm = fakeRm2();
  const d = charge(1, 100);
  db.table.push({ id: 'X', run_id: 'run', doc_key: d.key, doc_kind: 'charge', location_id: 3, status: 'posting', rm_id: '999' });
  assert.match(await recheckDocument(db, rm, 'run', d), /not in Rent Manager/);
  assert.equal(db.table[0].status, 'failed');
  assert.equal(db.table[0].rm_id, null);
  const r = await postBatch(db, rm, 'run', [d], 'Oct', 'u', async () => {});
  assert.equal(r.posted, 1);
  assert.equal(rm.posts, 1);
});
await check('a row left unclear with no ID is found by its lookalike, once', async () => {
  const db = fakeDb2(); const rm = fakeRm2();
  const d = charge(1, 100);
  rm.saved.push({ ...d.body, ID: 77, __path: 'Charges' });
  db.table.push({ id: 'X', run_id: 'run', doc_key: d.key, doc_kind: 'charge', location_id: 3, status: 'unknown', rm_id: null });
  assert.match(await recheckDocument(db, rm, 'run', d), /Charge 77/);
  assert.equal(db.table[0].status, 'posted');
  assert.equal(db.table[0].rm_id, '77');
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
