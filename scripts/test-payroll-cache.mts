/**
 * A run is worked out once at a time, however many ask for it at once.
 *
 * On Nov 24 2026 every open tab, its refreshes and the watcher's warm-up each worked the same
 * run out together after a change; a 3-second guide took 158 seconds and held up every page of
 * the portal behind it. This pins the guard in lib/payroll-cache cached(): callers that arrive
 * while one is working wait for it, and each gets a copy of its own.
 *
 * Reads the TEST project's stamp (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) and
 * removes the stored rows it makes (under a run id no real run has, or under the seed run with
 * audiences of its own). Across servers: two copies of the module share the database's claim.
 *
 * Run with: npm run test:payroll-cache
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../lib/supabase/admin.ts';

/* lib/payroll-cache reaches next/headers through lib/permissions/server; plain Node finds it only by
   its file name (as scripts/test-scope-part.mts does). Nothing here uses it. */
const { register } = await import('node:module');
register(`data:text/javascript,${encodeURIComponent(
  "export async function resolve(s, c, n) { return n(s === 'next/headers' ? 'next/headers.js' : s, c); }")}`, import.meta.url);
const { cached } = await import('../lib/payroll-cache.ts');

if (/yxdyedbtbedeewjqigwb/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')) {
  console.log('Refusing to run against the live project. Point NEXT_PUBLIC_SUPABASE_URL at Nova Portal Test.');
  process.exit(1);
}
const admin: any = supabaseAdmin();
if (!admin) { console.log('No service role key: set the TEST project’s SUPABASE_SERVICE_ROLE_KEY.'); process.exit(1); }

let failures = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const runId = randomUUID();
/* The seed's pay run (scripts/test-data), for the tests that need a stored copy to land: the stored table
   only takes a real run. Audiences of the test's own, so nothing a page reads is touched. */
const SEED_RUN = '5eed0000-0000-4000-8000-000000000002';
const tag = randomUUID().slice(0, 8);
const AUD_A = `zz-test-a-${tag}`, AUD_B = `zz-test-b-${tag}`, AUD_C = `zz-test-c-${tag}`;

try {
  await check('five callers at once: worked out once', async () => {
    let n = 0;
    const work = async () => { n++; await wait(300); return null; };
    const got = await Promise.all([1, 2, 3, 4, 5].map(() => cached('guide', runId, 'test-a', work)));
    assert.equal(n, 1);
    assert.deepEqual(got, [null, null, null, null, null]);
  });

  await check('one after another: worked out again (nothing is held once it is done)', async () => {
    let n = 0;
    const work = async () => { n++; return null; };
    await cached('guide', runId, 'test-b', work);
    await cached('guide', runId, 'test-b', work);
    assert.equal(n, 2);
  });

  await check('another audience is worked out for itself', async () => {
    let n = 0;
    const work = async () => { n++; await wait(200); return null; };
    await Promise.all([cached('guide', runId, 'test-c', work), cached('guide', runId, 'test-d', work)]);
    assert.equal(n, 2);
  });

  await check('each waiter gets a copy of its own', async () => {
    const work = async () => { await wait(200); return { figures: { total: 100 } }; };
    const [a, b] = await Promise.all([cached('guide', runId, 'test-e', work), cached('guide', runId, 'test-e', work)]);
    assert.deepEqual(a, b);
    assert.notEqual(a, b);
    (a as any).figures.total = 0;
    assert.equal((b as any).figures.total, 100);
  });

  await check('a failure reaches every waiter, and the next call tries again', async () => {
    let n = 0;
    const bad = async () => { n++; await wait(150); throw new Error('boom'); };
    const r = await Promise.allSettled([cached('guide', runId, 'test-f', bad), cached('guide', runId, 'test-f', bad)]);
    assert.deepEqual(r.map((x) => x.status), ['rejected', 'rejected']);
    await cached('guide', runId, 'test-f', bad).catch(() => null);
    assert.equal(n, 2);
  });
  /* Two servers: two copies of the module, each with its own in-server guard, sharing the database's
     claim (scripts/sql/2026-12-04-payroll-compute-lease.sql). Stored against the seed's run under an
     audience of the test's own, removed below. */
  const B = await import('../lib/payroll-cache.ts?server-b');
  await check('two servers at once: worked out once, the second waits for the first one\'s stored copy', async () => {
    let n = 0;
    const work = async () => { n++; await wait(1500); return { made: n }; };
    const [a, b] = await Promise.all([cached('guide', SEED_RUN, AUD_A, work), B.cached('guide', SEED_RUN, AUD_A, work)]);
    assert.equal(n, 1);
    assert.deepEqual(a, { made: 1 });
    assert.deepEqual(b, { made: 1 });
  });

  await check('two servers, different audiences: each worked out for itself', async () => {
    let n = 0;
    const work = async () => { n++; await wait(300); return { made: n }; };
    await Promise.all([cached('guide', SEED_RUN, AUD_B, work), B.cached('guide', SEED_RUN, AUD_C, work)]);
    assert.equal(n, 2);
  });

  await check('the claim is let go when the work is done: the next change is worked out at once', async () => {
    const { data: ok } = await admin.rpc('payroll_compute_claim', { k: 'zz-test-claim', who: 'one', secs: 30 });
    const { data: other } = await admin.rpc('payroll_compute_claim', { k: 'zz-test-claim', who: 'two', secs: 30 });
    await admin.rpc('payroll_compute_release', { k: 'zz-test-claim', who: 'one' });
    const { data: after } = await admin.rpc('payroll_compute_claim', { k: 'zz-test-claim', who: 'two', secs: 30 });
    await admin.rpc('payroll_compute_release', { k: 'zz-test-claim', who: 'two' });
    assert.equal(ok, true, 'free: claimed');
    assert.equal(other, false, 'held: refused');
    assert.equal(after, true, 'let go: claimed');
  });

  await check('signed-in people cannot touch the claims (server only)', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { error } = await anon.rpc('payroll_compute_claim', { k: 'zz-test-claim', who: 'x', secs: 30 });
    assert.ok(error, 'refused without the server key');
  });
} finally {
  await admin.from('payroll_run_cache').delete().eq('run_id', SEED_RUN).in('audience', [AUD_A, AUD_B, AUD_C]);
  await admin.from('payroll_run_cache').delete().eq('run_id', runId);
  const { count } = await admin.from('payroll_run_cache').select('run_id', { count: 'exact', head: true }).eq('run_id', runId);
  if (count) { failures++; console.log('FAIL', 'test rows left behind:', count); }
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
