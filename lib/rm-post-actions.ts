'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { RmClient, withRm, rmConfigured, rmPostingEnabled } from '@/lib/rm-client';
import { payReader } from '@/lib/permissions/pay-reader';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { periodLabel } from '@/lib/payroll';
import { buildDocuments, postingGate, resolveLive, recheckDocument, postBatch } from '@/lib/rm-post';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { after } from 'next/server';
import { logEvent, notify } from '@/lib/payroll-notify';

type Result = { ok: true; message?: string } | { ok: false; error: string };

/**
 * Who may, checked first. The posting job writes with the service-role client, which
 * bypasses the database rules, so this check is the gate. refusal() also refuses an
 * account that has been switched off.
 */
async function may(sb: any, checks: Array<[string, Need]>): Promise<{ userId: string } | { error: string }> {
  const refused = await refusalAll(sb, checks);
  if (refused) return { error: refused };
  const { data: me } = await sb.auth.getUser();
  return { userId: me.user.id as string };
}

/** The run's documents worked out afresh — never what the browser sent. */
async function prepare(sb: any, runId: string, rm: RmClient) {
  // Worked out in full whoever asks: what is posted never depends on what they may see.
  const full = await computeRunFull((await payReader(sb)).db, runId);
  if (!full) return { error: 'No such run.' } as const;
  const gate = postingGate(full);
  if (gate.length) return { error: gate.join(' ') } as const;
  const { mappings, overrides } = await mappingAndOverrides(sb, runId);
  const { docs } = await resolveLive(rm, buildDocuments(full, mappings, overrides));
  return { full, rm, docs } as const;
}

async function mappingAndOverrides(sb: any, runId: string) {
  const [{ data: mappings }, { data: overrides }] = await Promise.all([
    sb.from('payroll_rm_mappings').select('*'),
    sb.from('payroll_rm_gl_overrides').select('*').eq('run_id', runId).is('cleared_at', null),
  ]);
  return { mappings: mappings ?? [], overrides: overrides ?? [] };
}

/** A document's accounts are fixed once it is in Rent Manager, or may be. */
async function locked(sb: any, runId: string, docKey: string) {
  const { data } = await sb.from('payroll_rm_postings').select('status')
    .eq('run_id', runId).eq('doc_key', docKey).maybeSingle();
  return Boolean(data && ['posted', 'posting', 'unknown'].includes(data.status));
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * The approver's approval, or an admin's recorded override of that step, has to stand before
 * anything goes to Rent Manager. With `full`, it must also be of the figures as they
 * are now (an approval of the preview still stands once the checks are processed —
 * the same rule Step 7 uses). Returns why not, or null.
 */
async function approvalMissing(db: any, runId: string, full?: any): Promise<string | null> {
  /* A commission run has no approval (owner, Nov 2026): the approver is sent its summary instead. Its
     bills wait for Fingercheck's checks, which postingGate asks for. */
  const { data: kind } = await db.from('payroll_runs').select('run_type').eq('id', runId).maybeSingle();
  if (kind?.run_type === 'commission') return null;
  const { data: g, error } = await db.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle();
  if (error) return `Could not read whether the approver approved this run (${error.message}).`;
  const tovi = g?.state?.tovi ?? {};
  const over = g?.state?.steps?.tovi?.override ?? null;
  if (!tovi.approved_at && !over) {
    return 'The approver has not approved this payroll yet (Step 7). Posting to Rent Manager waits for his approval.';
  }
  if (full) {
    const { runFingerprint, stillStands } = await import('@/lib/payroll-guide');
    const fp = runFingerprint(full);
    const approved = tovi.approved_at && stillStands(tovi.fingerprint, fp);
    const overridden = over && stillStands(over.fingerprint, fp);
    if (!approved && !overridden) {
      return 'The figures have changed since the approver approved them (Step 7). Send him a fresh link first.';
    }
  }
  return null;
}

/** A line key is "property|gl|unit|comment|cents#n" (see rm-overrides): its account and comment. */
const keyGl = (key: string) => String(key.split('|')[1] ?? '').trim();
const keyComment = (key: string) => String(key.split('|')[3] ?? '').trim();

/**
 * The location a bill posts to, and that location's chart of accounts — from
 * the confirmed mapping and the last read of Rent Manager, so an account
 * change is a few database reads, not a trip to Rent Manager. Posting still
 * checks every account live in its location before anything is sent.
 */
async function billLocation(sb: any, docKey: string) {
  const group = docKey.startsWith('bill:') ? docKey.slice(5) : null;
  if (!group) return { error: 'Only a bill’s lines have an expense account to change.' } as const;
  const { data: g } = await sb.from('payroll_bill_groups').select('location_key').eq('key', group).maybeSingle();
  if (!g) return { error: 'Not a bill of this run.' } as const;
  const { data: maps } = await sb.from('payroll_rm_mappings').select('location_id, location_name, kind, portal_key, rm_id')
    .not('confirmed_at', 'is', null);
  const loc = (maps ?? []).find((m: any) => m.kind === 'location' && m.portal_key === g.location_key);
  if (!loc) return { error: `${g.location_key}’s Rent Manager mapping is not confirmed.` } as const;
  const locationId = Number(loc.location_id);
  const defaults = new Map<string, number>((maps ?? [])
    .filter((m: any) => Number(m.location_id) === locationId && m.kind === 'gl_account')
    .map((m: any) => [String(m.portal_key).trim(), Number(m.rm_id)]));

  const { data: read } = await sb.from('payroll_rm_discovery').select('records')
    .eq('kind', 'lookup').eq('path', 'GLAccounts').eq('location_id', locationId)
    .order('run_at', { ascending: false }).limit(1).maybeSingle();
  let chart: any[] = (read?.records ?? []) as any[];
  if (!chart.length) {
    chart = await withRm((rm) => rm.getAll('GLAccounts', locationId, { fields: 'GLAccountID,Reference,Name' }));
  }
  return { locationId, locationName: loc.location_name as string, defaults, chart } as const;
}

/**
 * Move bill lines to another expense account of the same location. Only the
 * account changes: the amounts, the run and its totals are untouched.
 *
 * Quick on purpose: nothing is recomputed and the page is not reloaded — the
 * bill on screen updates itself from the answer, so the next line can be
 * changed straight away.
 */
export async function setGlOverride(runId: string, docKey: string, keys: string[],
  glId: number): Promise<Result & { applied?: { keys: string[]; glId: number | null; ref: string | null;
    label: string | null } }> {
  const sb = await supabaseServer();
  const who = await may(sb, [['payroll.runs', 'view'], ['payroll.override_rm_gl', 'allow']]);
  if ('error' in who) return { ok: false, error: who.error };
  const userId = who.userId;
  if (!keys.length) return { ok: false, error: 'No lines chosen.' };
  if (await locked(sb, runId, docKey)) {
    return { ok: false, error: 'This bill is already in Rent Manager: its accounts are fixed.' };
  }
  try {
    const where = await billLocation(sb, docKey);
    if ('error' in where) return { ok: false, error: where.error as string };
    // The account must be one of this location's own — never another location's ID.
    const pick = where.chart.find((g: any) => Number(g.GLAccountID) === Number(glId));
    if (!pick) return { ok: false, error: `Account #${glId} is not in ${where.locationName}.` };
    const ref = String(pick.Reference ?? '').trim();
    const label = `${ref} ${String(pick.Name ?? '').trim()}`.trim();

    const now = new Date().toISOString();
    // Whatever these lines had before is cleared in one go…
    const { error: clearErr } = await sb.from('payroll_rm_gl_overrides')
      .update({ cleared_at: now, cleared_by: userId })
      .eq('run_id', runId).eq('doc_key', docKey).in('line_key', keys).is('cleared_at', null);
    if (clearErr) return { ok: false, error: clearErr.message };
    // …and the new account recorded for each, in one insert. Back to the mapped account is no override.
    const rows = keys.filter((k) => where.defaults.get(keyGl(k)) !== Number(glId)).map((k) => ({
      run_id: runId, doc_key: docKey, line_key: k, line_label: keyComment(k),
      location_id: where.locationId, old_gl_id: where.defaults.get(keyGl(k)) ?? null, old_gl_ref: keyGl(k),
      new_gl_id: Number(glId), new_gl_ref: ref, new_gl_label: label, set_by: userId, set_at: now }));
    if (rows.length) {
      const { error } = await sb.from('payroll_rm_gl_overrides').insert(rows);
      if (error) return { ok: false, error: error.message };
    }
    const changed = rows.length, reset = keys.length - rows.length;
    const said = [
      changed ? `${changed} ${plural(changed, 'line', 'lines')} moved to ${label}.` : '',
      reset ? `${reset} back to the default account.` : '',
      'Amounts are unchanged.',
    ].filter(Boolean).join(' ');
    return { ok: true, message: said, applied: { keys, glId: Number(glId), ref, label } };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** Put bill lines back on the account the confirmed mapping gives. */
export async function resetGlOverride(runId: string, docKey: string, keys: string[]): Promise<Result> {
  const sb = await supabaseServer();
  const who = await may(sb, [['payroll.runs', 'view'], ['payroll.override_rm_gl', 'allow']]);
  if ('error' in who) return { ok: false, error: who.error };
  const userId = who.userId;
  if (await locked(sb, runId, docKey)) {
    return { ok: false, error: 'This bill is already in Rent Manager: its accounts are fixed.' };
  }
  const { data, error } = await sb.from('payroll_rm_gl_overrides')
    .update({ cleared_at: new Date().toISOString(), cleared_by: userId })
    .eq('run_id', runId).eq('doc_key', docKey).in('line_key', keys).is('cleared_at', null).select('id');
  if (error) return { ok: false, error: error.message };
  const n = data?.length ?? 0;
  return { ok: true, message: `${n} ${plural(n, 'line', 'lines')} back to the default account.` };
}

/** A job that has not been heard from in this long is taken to have died. */
const STALE_MS = 6 * 60 * 1000;

/**
 * Post documents of a run to Rent Manager — the ones named, or 'all' that are
 * ready and not yet in — in the background. The click returns at once; the
 * page follows the job's progress. Only ever from a person's click: nothing calls
 * this on a schedule. Stops at the first document that is not posted cleanly.
 */
export async function startPosting(runId: string, keys: string[] | 'all'): Promise<Result & { jobId?: string }> {
  const sb = await supabaseServer();
  const who = await may(sb, [['payroll.runs', 'view'], ['payroll.post_rm', 'allow']]);
  if ('error' in who) return { ok: false, error: who.error };
  const userId = who.userId;
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected.' };
  if (!rmPostingEnabled()) {
    return { ok: false, error: 'Posting to Rent Manager is switched off (RM_ENABLE_POSTING). Nothing was posted.' };
  }
  if (keys !== 'all' && !keys.length) return { ok: false, error: 'Nothing chosen to post.' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal cannot post in the background (no service key is set).' };

  /* A closed run has already been posted and paid: posting it again would put a second set
     of bills into Rent Manager. Every other write on a run refuses once it is closed; this
     one did not, and it is the one that costs money to undo. */
  const { data: run } = await db.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (run?.status === 'closed') {
    return { ok: false, error: 'This run is closed, so it has been posted already. Posting again would '
      + 'put a second set of bills into Rent Manager. Open the run first if something really has to be reposted.' };
  }

  const waits = await approvalMissing(db, runId);
  if (waits) return { ok: false, error: `${waits} Nothing was posted.` };

  const { data: running } = await db.from('payroll_rm_jobs').select('id, heartbeat_at')
    .eq('run_id', runId).eq('status', 'running').order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (running && Date.now() - Date.parse(running.heartbeat_at) < STALE_MS) {
    return { ok: false, error: 'This run is already posting. Its progress shows at the top of the page.' };
  }
  if (running) {
    await db.from('payroll_rm_jobs').update({ status: 'failed', finished_at: new Date().toISOString(),
      message: 'Stopped answering. Anything it left half-done shows "Check Rent Manager again".' }).eq('id', running.id);
  }

  /* What would stop the job is said to the click, before a job is started (Dec 2026: four clicks
     each started a job that stopped two seconds later on a row needing a decision, and the person
     only saw "Posting started"). The job checks again when it runs: the run can change between. */
  const full = await computeRunFull((await payReader(db)).db, runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const gate = postingGate(full);
  if (gate.length) return { ok: false, error: `${gate.join(' ')} Nothing was posted.` };
  const stale = await approvalMissing(db, runId, full);
  if (stale) return { ok: false, error: `${stale} Nothing was posted.` };

  const { data: job, error } = await db.from('payroll_rm_jobs').insert({ run_id: runId,
    keys: keys === 'all' ? ['all'] : keys, total: keys === 'all' ? 0 : keys.length, started_by: userId })
    .select('id').single();
  if (error || !job) return { ok: false, error: error?.message ?? 'Could not start posting.' };

  after(() => runPostingJob(job.id, runId, keys, userId));
  return { ok: true, jobId: job.id, message: 'Posting started. You can keep working; progress shows at the top.' };
}

/** The background half of startPosting: worked out afresh, then posted in one batch. */
async function runPostingJob(jobId: string, runId: string, keys: string[] | 'all', userId: string) {
  const db = supabaseAdmin()!;
  const save = (patch: Record<string, unknown>) => db.from('payroll_rm_jobs')
    .update({ ...patch, heartbeat_at: new Date().toISOString() }).eq('id', jobId);
  try {
    await withRm(async (rm) => {
      const p = await prepare(db, runId, rm);
      if ('error' in p) {
        await save({ status: 'failed', finished_at: new Date().toISOString(), message: `${p.error} Nothing was posted.` });
        return;
      }
      const waits = await approvalMissing(db, runId, p.full);
      if (waits) {
        await save({ status: 'failed', finished_at: new Date().toISOString(), message: `${waits} Nothing was posted.` });
        return;
      }
      const { data: ledgerRows } = await db.from('payroll_rm_postings').select('doc_key, status').eq('run_id', runId);
      const done = new Set((ledgerRows ?? []).filter((r: any) => r.status === 'posted').map((r: any) => r.doc_key));
      /* Everything: the bills, smallest first within each location, then the invoices. */
      const docs = keys === 'all'
        ? [...p.docs.filter((d) => d.kind === 'bill')
            .sort((a, b) => a.locationKey.localeCompare(b.locationKey) || a.amount - b.amount),
           // Then the invoices: charges on a fortnightly run, Rent Manager invoices on a commission run.
           ...p.docs.filter((d) => d.kind !== 'bill')].filter((d) => !done.has(d.key))
        : keys.map((k) => p.docs.find((d) => d.key === k)).filter(Boolean) as typeof p.docs;
      await save({ total: docs.length });
      // A location never posted to before pauses after its first bill, so someone can look at it in Rent Manager.
      const { data: checked } = await db.from('payroll_rm_location_checks').select('location_id');
      const firstPost = new Set<number>(docs.map((d) => d.locationId!).filter((l) =>
        l != null && !(checked ?? []).some((c: any) => Number(c.location_id) === l)));
      const r = await postBatch(db, rm, runId, docs, periodLabel(p.full.run.payroll_periods), userId,
        async (n) => { await save({ done: n }); }, { firstPostLocations: firstPost });
      await save({ status: r.status, done: r.posted + r.skipped, finished_at: new Date().toISOString(), message: r.message });
      await logEvent(db, runId, userId, 'post', 'post', `Posting ${r.status === 'done' ? 'finished' : 'stopped'}: ${r.message}`);
      await notify(db, 'notify_posting', `Payroll ${periodLabel(p.full.run.payroll_periods)}: posting ${r.status === 'done' ? 'finished' : 'stopped'}`,
        r.message, `/payroll/runs/${runId}`, { runId, event: `posting:${jobId}` });
    }, { patient: true });
  } catch (e: any) {
    const msg = `Stopped: ${String(e?.message ?? e).slice(0, 400)} Anything left half-done shows "Check Rent Manager again".`;
    await save({ status: 'failed', finished_at: new Date().toISOString(), message: msg });
    await logEvent(db, runId, userId, 'post', 'post', `Posting stopped: ${msg}`);
    await notify(db, 'notify_posting', 'Payroll posting stopped', msg, `/payroll/runs/${runId}`, { runId, event: `posting:${jobId}` });
  }
}

/** What the page polls while a job runs: the job and the ledger — no Rent Manager. */
export async function postingStatus(runId: string) {
  const sb = await supabaseServer();
  const [{ data: job }, { data: postings }] = await Promise.all([
    sb.from('payroll_rm_jobs').select('*').eq('run_id', runId).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_rm_postings').select('*').eq('run_id', runId),
  ]);
  return { job: job ?? null, postings: postings ?? [] };
}

/** After an unclear answer from Rent Manager: look again, and settle the ledger. */
export async function recheckRentManager(runId: string, key: string): Promise<Result> {
  const sb = await supabaseServer();
  const who = await may(sb, [['payroll.runs', 'view'], ['payroll.post_rm', 'allow']]);
  if ('error' in who) return { ok: false, error: who.error };
  const userId = who.userId;
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected.' };
  try {
    return await withRm(async (rm) => {
      const p = await prepare(sb, runId, rm);
      if ('error' in p) return { ok: false, error: p.error } as Result;
      const d = p.docs.find((x) => x.key === key);
      if (!d) return { ok: false, error: 'Not a document of this run.' } as Result;
      const message = await recheckDocument(sb, rm, runId, d);
      revalidatePath(`/payroll/runs/${runId}/rent-manager`);
      return { ok: true, message } as Result;
    });
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}
