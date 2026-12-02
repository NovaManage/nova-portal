/**
 * A run's worked-out state, stored once and read cheaply.
 *
 * Working out a run reads the snapshots, the reference data and a dozen other
 * tables. The result only changes when something payroll reads changes, and
 * every write to a payroll table moves one stamp (payroll_data_stamp, by
 * trigger). So the result is stored with the stamp it was made under, and a
 * page reads it back in one query while the stamp still matches. The New York
 * day is part of the stamp: a few things a run says depend on the date. So is a
 * code version, raised by hand when a release changes what working a run out produces.
 *
 * Each stored state is made for one audience: the Administrator's payroll access ('admin',
 * which the background warm-up keeps fresh), the service client for the reviewer's page
 * ('service'), or anyone else by a stamp of every payroll level they hold ('p:<hash>').
 * What is stored is what that audience is shown — already stripped of the fields they
 * may not see (lib/permissions/redact) — so a stripped copy is never handed to someone
 * who may see more, nor a full copy to someone who may see less: two people share a
 * stored copy only when every payroll area, field and action they hold is the same.
 * The table is read and written only through the service client, here.
 */

import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { ACTIONS, ACTION_BY_KEY, AREAS, AREA_BY_KEY, FIELDS, FIELD_BY_KEY } from '@/lib/permissions/catalog';
import { TEMPLATES, type Template } from '@/lib/permissions/templates';
import { holds, isLimited, myPermissions } from '@/lib/permissions/server';
import { levelsHash, stripServerOnly, type Perms } from '@/lib/permissions/redact';
// The code version is raised there, by hand, when a release changes what a run works out to.
import { CODE, madeByThisCode } from '@/lib/payroll-cache-code';
import { dtf } from '@/lib/dates';

export type Kind = 'guide' | 'exceptions';
/** 'admin', 'service', or `p:` and a stamp of a person's payroll levels. */
export type Audience = string;

const dayNY = () => dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date());

/**
 * The stamp a stored state of this kind must carry to still stand. The exceptions
 * have their own counter: the tables they never read (the guide's own row, the run
 * history, Rent Manager bookkeeping) move only the general one.
 */
export async function dataStamp(kind: Kind = 'guide', admin = supabaseAdmin()): Promise<string> {
  const { data } = await admin!.from('payroll_data_stamp').select('n, n_ex').eq('id', 1).maybeSingle();
  return `c${CODE}|${kind === 'exceptions' ? `x${data?.n_ex ?? 0}` : (data?.n ?? 0)}|${dayNY()}`;
}

/** Every payroll area, field and action: what a person's stored copies are keyed on. */
const PAYROLL_KEYS = [...AREAS, ...FIELDS, ...ACTIONS].filter((x: any) =>
  (x.module ?? AREA_BY_KEY.get(x.area)?.module) === 'payroll').map((x) => x.key);

function templateLevels(t: Template): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of PAYROLL_KEYS) {
    if (t.allAccess) { out[k] = ACTION_BY_KEY.has(k) ? 'allow' : 'edit'; continue; }
    const f = FIELD_BY_KEY.get(k);
    out[k] = t.grants[k] ?? (f ? (t.grants[f.area] ?? 'none') : 'none');
  }
  return out;
}
/** The Administrator's payroll levels: what the 'admin' audience's stored copies are stripped for. */
export const ADMIN_LEVELS = templateLevels(TEMPLATES.find((t) => t.key === 'administrator')!);
/**
 * What may be stored for an audience: 'service' copies are read only on the server (reviewerView
 * works from them, note-names included); every other audience's copy goes to a browser as it is,
 * so the server-only parts come off (lib/permissions/redact stripServerOnly).
 */
const forAudience = <T>(audience: Audience, v: T): T => (audience === 'service' ? v : stripServerOnly(v));

/** The audience for a set of payroll levels: pure, for the tests. */
export function audienceFor(perms: Perms): Audience {
  if (PAYROLL_KEYS.every((k) => (perms[k] ?? 'none') === ADMIN_LEVELS[k])) return 'admin';
  return `p:${levelsHash(perms, PAYROLL_KEYS)}`;
}

/**
 * The audience a person's stored states are made for, or null if they get none: signed
 * out, or unable to see the area the page is about.
 */
export async function audienceOf(sb: any, area = 'payroll.runs'): Promise<Audience | null> {
  const { data: auth } = await sb.auth.getUser();
  if (!auth?.user) return null;
  /* The stored copy is read with the service client, so nothing below this line is checked
     by row level security. A page's layout is no guard either — it is not run again on
     every request. An account that is switched off holds nothing, so it matches no one. */
  const perms = await myPermissions(sb);
  if (!holds(perms, area, 'view')) return null;
  /* Stored copies are of whole runs, and the same levels can belong to someone limited to
     certain properties (Pay runs is View for them): they never share one. */
  if (await isLimited(sb)) return null;
  return audienceFor(perms);
}

/**
 * The stored state if it still stands, else worked out now (with the caller's
 * own client) and stored. The stamp is read before working it out, so a write
 * that lands meanwhile leaves the stored copy stale rather than wrong.
 */
export async function cached<T>(kind: Kind, runId: string, audience: Audience, compute: () => Promise<T | null>):
  Promise<T | null> {
  const admin = supabaseAdmin();
  if (!admin) return compute();
  const [stamp, { data: row }] = await Promise.all([
    dataStamp(kind, admin),
    admin.from('payroll_run_cache').select('stamp, payload').eq('run_id', runId).eq('kind', kind).eq('audience', audience).maybeSingle(),
  ]);
  if (row && row.stamp === stamp) return forAudience(audience, row.payload as T);
  /* One working-out per run, kind, audience and stamp at a time on this server: anyone else who
     asks meanwhile waits for it. Without this, every open tab, its refreshes and the watcher's
     warm-up each worked the same run out at once after any change or release, every one of them
     reading the same dozen tables; on Nov 24 2026 that took a 3-second guide to 158 seconds and
     held up every page of the portal, sign-in checks included, behind it. */
  const key = `${kind}|${runId}|${audience}|${stamp}`;
  const running = inFlight.get(key) as Promise<T | null> | undefined;
  // A copy of its own, as a stored one would be: a page that changes what it is handed changes no one else's.
  if (running) return running.then((v) => (v == null ? v : JSON.parse(JSON.stringify(v)) as T));
  const work = (async () => {
    /* And once at a time across servers: the portal runs on several, and each could work the same
       run out at once. The first to ask claims it (scripts/sql/2026-12-04-payroll-compute-lease.sql);
       the others wait for its stored copy, and work it out themselves only if none comes in time.
       If the claim cannot be asked for, this works it out, as it always did. */
    const holder = randomUUID();
    const claim = await admin.rpc('payroll_compute_claim', { k: key, who: holder, secs: LEASE_S })
      .then(({ data, error }: any) => (error ? null : data === true), () => null);
    try {
      if (claim === false) {
        const waited = await storedWhenReady<T>(admin, kind, runId, audience, stamp);
        if (waited !== undefined) return waited;
      }
      const t = Date.now();
      const value = await compute().then((v) => (v == null ? v : forAudience(audience, v)));
      if (value != null) {
        await admin.from('payroll_run_cache').upsert({ run_id: runId, kind, audience, stamp,
          payload: JSON.parse(JSON.stringify(value)), computed_at: new Date().toISOString(), compute_ms: Date.now() - t },
          { onConflict: 'run_id,kind,audience' });
      }
      return value;
    } finally {
      if (claim) await admin.rpc('payroll_compute_release', { k: key, who: holder }).then(() => null, () => null);
    }
  })();
  inFlight.set(key, work);
  try { return await work; } finally { inFlight.delete(key); }
}

/** The workings-out in progress on this server, by run, kind, audience and stamp (cached). */
const inFlight = new Map<string, Promise<unknown>>();

/** How long a claim on working a run out lasts at most, and how long another server waits for it. */
export const LEASE_S = 120;
export const LEASE_WAIT_MS = 30_000;
const LEASE_POLL_MS = 400;

/**
 * Another server is working this out: its stored copy, as soon as it is there for this stamp, or
 * undefined if none comes within LEASE_WAIT_MS (it may have stopped half way; the caller works it
 * out itself).
 */
async function storedWhenReady<T>(admin: any, kind: Kind, runId: string, audience: Audience, stamp: string): Promise<T | null | undefined> {
  const until = Date.now() + LEASE_WAIT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, LEASE_POLL_MS));
    const { data: row } = await admin.from('payroll_run_cache').select('stamp, payload')
      .eq('run_id', runId).eq('kind', kind).eq('audience', audience).maybeSingle();
    if (row && row.stamp === stamp) return forAudience(audience, row.payload as T);
  }
  return undefined;
}

/**
 * Bring a run's stored states up to date in the background: the admin's guide and
 * exceptions (an admin may read every payroll table, so the service client reads
 * what they would), and the reviewer's exceptions. Cheap when nothing changed.
 */
export async function warmRun(runId: string) {
  const admin = supabaseAdmin();
  if (!admin) return;
  const { loadGuide } = await import('@/lib/payroll-guide');
  const { loadRunExceptions } = await import('@/lib/payroll-exceptions-load');
  /* Stored exactly as the Administrator's own page stores them: redacted for the Administrator's
     levels (which keeps every figure and takes off what never leaves the server). */
  const { redactGuide, stripExceptions } = await import('@/lib/permissions/redact');
  const ex = () => cached('exceptions', runId, 'admin', async () => stripExceptions(await loadRunExceptions(admin, runId), ADMIN_LEVELS));
  await cached('guide', runId, 'admin', async () => redactGuide(await loadGuide(admin, runId, null, { exceptions: ex }), ADMIN_LEVELS));
  await cached('exceptions', runId, 'service', () => loadRunExceptions(admin, runId));
}

/** Whatever is stored, however old, and whether it still stands: for a summary that must never work a run out. */
export async function stored<T>(kind: Kind, runId: string, audience: Audience): Promise<{ value: T; fresh: boolean } | null> {
  const admin = supabaseAdmin();
  if (!admin) return null;
  const [stamp, { data: row }] = await Promise.all([
    dataStamp(kind, admin),
    admin.from('payroll_run_cache').select('stamp, payload').eq('run_id', runId).eq('kind', kind).eq('audience', audience).maybeSingle(),
  ]);
  /* A stale copy may be shown while a fresh one is made — but never one made by an older release:
     what it says was stripped by the rules of the day, and a fix to what is hidden would not
     reach it until it was worked out again. */
  if (!row || !madeByThisCode(row.stamp)) return null;
  return { value: forAudience(audience, row.payload as T), fresh: row.stamp === stamp };
}
