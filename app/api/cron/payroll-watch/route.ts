import { cronRefusal } from '@/lib/cron-auth';
import { changeGuideState } from '@/lib/payroll-guide-state';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { pullFingercheckForRun } from '@/lib/fingercheck-pull';
import { classifyChecks } from '@/lib/fingercheck-classify';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { jobOutcome, logEvent, notify, notifyWhy } from '@/lib/payroll-notify';
import { openDueRun } from '@/lib/payroll-next-run';
import { rmConfigured, withRm, RmError } from '@/lib/rm-client';
import { readBillPayments } from '@/lib/payroll-bill-payments';
import { periodLabel, PAYMENTS_EVERY_H } from '@/lib/payroll';
import { loadRunExceptions } from '@/lib/payroll-exceptions-load';
import { STEP_COUNT } from '@/lib/payroll-steps';
import { fmtMoney } from '@/components/ui/format';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const HOUR = 60 * 60 * 1000;
const PAYMENT_EVERY = PAYMENTS_EVERY_H * HOUR;

/**
 * The payroll watcher, every two minutes from the database scheduler.
 *
 *  - After "I've processed it": pull for up to an hour until the checks are in.
 *  - When the checks are in: say so, with whether they tie, once.
 *  - Every hour: re-read the posted bills from Rent Manager and tick off
 *    the ones that are paid. Reads only.
 *  - A run open for every fortnight that has begun: the calendar decides, not whether
 *    the one before it was finished.
 *
 * It never posts to Rent Manager and never writes to Fingercheck. Called with
 * CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service role key' }, { status: 500 });
  /* The scheduler calls every two minutes and waits up to five for an answer, so a slow watcher
     used to still be running when the next began, then the one after: each read Rent Manager and
     worked every open run out again, on top of the others (Nov 24 2026, ending at the 300-second
     limit). One at a time on this server; a call that finds one running says so and leaves. */
  if (watching) return NextResponse.json({ ok: true, skipped: 'The previous watch is still running.' });
  /* The same across servers: the scheduler's own log says whether its last call is still out. */
  if (await earlierWatchStillOut(db, req.nextUrl.searchParams.get('source') === 'postgres')) {
    return NextResponse.json({ ok: true, skipped: 'The previous watch is still running on another server.' });
  }
  watching = true;
  try { return await watch(db); } finally { watching = false; }
}

/**
 * Whether the scheduler's previous call to the watcher is still unanswered, wherever it runs.
 *
 * public.cron_call settles every earlier call's answer (from pg_net) just before it makes the next
 * call and logs it (scripts/sql/2026-11-03-cron-call-log.sql). So when a call from the scheduler
 * arrives here, an earlier watch that has finished is already settled, and one still unsettled
 * from the last five minutes (pg_net gives up on a call after 290 seconds) is still running: two
 * unsettled rows are that one and this call itself. Only for the scheduler's own calls
 * (?source=postgres); anyone else's call has no row of its own. If the log cannot be read, the watch
 * goes ahead, as it always did: the guard on this server still holds.
 */
async function earlierWatchStillOut(db: any, fromScheduler: boolean): Promise<boolean> {
  if (!fromScheduler) return false;
  const since = new Date(Date.now() - 295_000).toISOString();
  const { count, error } = await db.from('cron_calls').select('id', { count: 'exact', head: true })
    .eq('path', '/api/cron/payroll-watch').is('settled_at', null).gte('called_at', since);
  return !error && (count ?? 0) > 1;
}

/** Whether a watch is running on this server just now (GET). */
let watching = false;

/**
 * After this long, the parts that can wait for the next call (two minutes on) are not started:
 * the paid bills, the ledger, the banks, the fixes' re-pull, the step notices and the warm-up.
 * The checks, the wire reminders and opening the next run always go ahead.
 */
const BUDGET_MS = 100_000;

async function watch(db: any) {
  const started = Date.now();
  const late = () => Date.now() - started > BUDGET_MS;
  const out: Record<string, unknown> = {};
  const put: string[] = [];

  const { data: runs } = await db.from('payroll_runs')
    .select('id, status, closed_at, payroll_periods(starts_on, ends_on, process_on)').eq('run_type', 'regular').eq('input_source', 'api');
  /* Commission runs share the paid-bills and ledger watch (owner, Nov 2026); their checks are
     looked for on their own below. */
  const { data: commissionRuns } = await db.from('payroll_runs')
    .select('id, status, closed_at, payroll_periods(starts_on, ends_on)').eq('run_type', 'commission');
  const ids = [...(runs ?? []), ...(commissionRuns ?? [])].map((r: any) => r.id);
  const { data: guides } = ids.length
    ? await db.from('payroll_run_guide').select('run_id, state').in('run_id', ids) : { data: [] };
  const stateOf = (id: string) => (guides ?? []).find((g: any) => g.run_id === id)?.state ?? {};
  /* A save that changes nothing is skipped. The watcher's own bookkeeping (which
     steps it has announced) is saved without moving updated_at: it is not a change
     to the run, and moving it made the run look changed on every tick, so the whole
     guide was worked out again every two minutes and any stored copy went stale. */
  const save = async (id: string, patch: (s: any) => void, bookkeeping = false) => {
    await changeGuideState(db, id, patch, { touch: !bookkeeping });
  };

  /* 1. The checks, after "I've processed it", and the notice when they arrive. */
  const polled: any[] = [];
  for (const run of (runs ?? []).filter((r: any) => r.status !== 'closed')) {
    const st = stateOf(run.id);
    const { data: snap } = await db.from('payroll_fc_snapshots').select('mode, data').eq('run_id', run.id)
      .order('pulled_at', { ascending: false }).limit(1).maybeSingle();
    let mode = snap ? classifyChecks(snap.data ?? {}, snap.mode).mode : null;
    const since = st.processed?.at ? Date.now() - Date.parse(st.processed.at) : null;
    if (mode !== 'actual' && since != null && since < HOUR) {
      const r = await pullFingercheckForRun(db, run.id, { trigger: 'cron' });
      polled.push({ run: run.id, mode: r.ok ? r.mode : r.error });
      await jobOutcome(db, run.id, 'checks_poll', 'process', r.ok, r.ok ? 'The portal read Fingercheck again.'
        : `The portal could not read Fingercheck while looking for the checks: ${r.error}`);
      if (r.ok) mode = r.mode;
    }
    if (mode === 'actual' && !st.checksNotified) {
      const full = await computeRunFull(db, run.id);
      const off = (full?.result.checks ?? []).filter((c: any) => c.ok === false);
      const label = periodLabel((run as any).payroll_periods);
      const text = off.length
        ? `The checks for ${label} are in, but ${off.length} figure${off.length === 1 ? '' : 's'} do not tie: `
          + off.map((c: any) => c.label).join('; ') + '.'
        : `The checks for ${label} are in and every department ties to them. Look at any differences from the register, then post to Rent Manager.`;
      await logEvent(db, run.id, null, 'process', 'checks', text);
      await notify(db, 'notify_checks_tied', `Payroll ${label}: the checks are in${off.length ? ' — not tied' : ' and tied'}`,
        text, `/payroll/runs/${run.id}`, { runId: run.id, event: 'checks_tied' });
      await save(run.id, (s) => { s.checksNotified = new Date().toISOString(); });
    }
  }
  out.polled = polled;

  /* 1a. The wire to Fingercheck (Step 12; a commission run's Step 9): from the business day after processing, a reminder each
     morning and afternoon until it is ticked. Each time is sent once, ever (payroll_notifications_sent). */
  const wires: any[] = [];
  {
    const { WIRE_KEY, WIRE_SETTING, WIRE_STEP_FROM, processedOn, wireDueOn, wireReminderDue, wireStepOn } = await import('@/lib/payroll-wire');
    const { data: wireSetting } = await db.from('payroll_settings').select('value').eq('key', WIRE_SETTING).maybeSingle();
    // The wire is off (Fingercheck drafts the account): no reminder goes out for it.
    const wireOn = wireStepOn((wireSetting as any)?.value);
    /* A commission run counts as processed when the portal found its Special Payroll's checks (1b). */
    const commissionIds = new Set((commissionRuns ?? []).map((r: any) => r.id));
    for (const run of [...(runs ?? []), ...(commissionRuns ?? [])].filter((r: any) => wireOn && r.status !== 'closed')) {
      const st = stateOf(run.id);
      if (st.checklist?.[WIRE_KEY]?.done || st.steps?.wire?.override) continue;
      let day: string | null;
      if (commissionIds.has(run.id)) {
        const at = st.commission?.processed?.checks ? st.commission.processed.at : null;
        day = at ? processedOn({ processed: { at } }, true) : null;
      } else {
        const { data: snap } = await db.from('payroll_fc_snapshots').select('mode, data').eq('run_id', run.id)
          .order('pulled_at', { ascending: false }).limit(1).maybeSingle();
        const actual = snap ? classifyChecks(snap.data ?? {}, snap.mode).mode === 'actual' : false;
        day = processedOn(st, actual);
      }
      if (!day || day < WIRE_STEP_FROM) continue;
      const due = wireReminderDue(wireDueOn(day), new Date());
      if (!due) continue;
      const label = periodLabel((run as any).payroll_periods);
      const late = due.day > (wireDueOn(day) ?? due.day);
      const said = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
      const text = `The payroll for ${label} was processed in Fingercheck on ${said}. `
        + `${late ? 'The wire for the direct deposits was due' : 'The wire for the direct deposits is due today'} `
        + `and is not ticked as sent. Send it to Fingercheck, then tick it on Step ${commissionIds.has(run.id) ? 9 : 12} of the run. `
        + 'This reminder goes out each morning and afternoon until it is ticked.';
      const { sent, why } = await notifyWhy(db, 'notify_wire', `${commissionIds.has(run.id) ? 'Commission' : 'Payroll'} ${label}: send the wire to Fingercheck`, text,
        `/payroll/runs/${run.id}?step=wire`, { runId: run.id, event: due.event });
      wires.push({ run: run.id, event: due.event, sent });
      /* A reminder that could not go is said on the run's wire step until one goes (lib/payroll-guide). */
      await jobOutcome(db, run.id, 'wire_notice', 'wire', !why, why ? `The wire reminder could not be emailed. ${why}` : 'The wire reminder was emailed.');
    }
  }
  out.wires = wires;

  /* 1b. A commission run's checks: every half hour from the day after its period until three
     weeks on, until Fingercheck has them (lib/payroll-commission-fc; read only). */
  const commissionPolled: any[] = [];
  {
    const { readCommissionChecks } = await import('@/lib/payroll-commission-fc');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    for (const run of (commissionRuns ?? []).filter((r: any) => r.status !== 'closed')) {
      const st = stateOf(run.id);
      const per = (run as any).payroll_periods;
      if (!per || st.commission?.processed?.checks || today <= per.ends_on) continue;
      if (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${per.ends_on}T12:00:00Z`) > 21 * 24 * HOUR) continue;
      if (st.commission?.lookedAt && Date.now() - Date.parse(st.commission.lookedAt) < HOUR / 2) continue;
      const r = await readCommissionChecks({ startsOn: per.starts_on, endsOn: per.ends_on });
      const at = new Date().toISOString();
      if ('error' in r) { commissionPolled.push({ run: run.id, error: r.error }); continue; }
      await save(run.id, (s) => {
        s.commission = { ...(s.commission ?? {}), lookedAt: at,
          ...(r.found ? { processed: { at, by: null, checks: r.found } } : {}) };
      }, !r.found);
      commissionPolled.push({ run: run.id, found: Boolean(r.found) });
      if (r.found) {
        const label = periodLabel(per);
        const text = `Fingercheck processed the commission payroll: ${r.found.count} check${r.found.count === 1 ? '' : 's'} `
          + `dated ${r.found.checkDate ?? '—'}. The bills and invoices can go to Rent Manager once they tie to the file.`;
        await logEvent(db, run.id, null, 'process', 'checks', text);
        await notify(db, 'notify_checks_tied', `Commission ${label}: the checks are in`, text, `/payroll/runs/${run.id}`,
          { runId: run.id, event: 'commission_checks' });
      }
    }
  }
  out.commission = commissionPolled;

  /* 2. Paid bills: re-read from Rent Manager every few hours, while any is unpaid. */
  const paidChecks: any[] = [];
  if (rmConfigured() && !late()) {
    const recent = [...(runs ?? []), ...(commissionRuns ?? [])].filter((r: any) => r.status !== 'closed' || Date.now() - Date.parse(r.closed_at ?? 0) < 60 * 24 * HOUR);
    for (const run of recent) {
      if (late()) { put.push('payments'); break; }
      const st = stateOf(run.id);
      if (st.paymentsCheckedAt && Date.now() - Date.parse(st.paymentsCheckedAt) < PAYMENT_EVERY) continue;
      // The same read as "Read Rent Manager now" on the step (lib/payroll-bill-payments).
      const r = await readBillPayments(db, run.id, st);
      if (r.skipped) {
        paidChecks.push({ run: run.id, skipped: r.skipped });
        // Said on Step 11 until a read goes through (it stops the round, so the other runs wait too).
        await jobOutcome(db, run.id, 'payments_read', 'pay', false, `The portal could not read the bills’ payments in Rent Manager: ${r.skipped}`);
        break;
      }
      if (r.read) {
        paidChecks.push({ run: run.id, read: r.read, newlyPaid: r.newlyPaid });
        await jobOutcome(db, run.id, 'payments_read', 'pay', true, 'The bills’ payments were read in Rent Manager.');
      }
    }
  }
  out.payments = paidChecks;

  /* 2a. Step 10: the general ledger, looked for in Rent Manager every half hour once the
     payroll is processed, until every check's journal and the ACH are there and tie. Reads only. */
  const ledgers: any[] = [];
  if (rmConfigured() && !late()) {
    const { checkGl } = await import('@/lib/payroll-gl');
    const commissionIds = new Set((commissionRuns ?? []).map((r: any) => r.id));
    for (const run of [...(runs ?? []), ...(commissionRuns ?? [])].filter((r: any) => r.status !== 'closed')) {
      if (late()) { put.push('ledgers'); break; }
      const [{ data: snap }, { data: gl }] = await Promise.all([
        db.from('payroll_fc_snapshots').select('mode').eq('run_id', run.id).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
        db.from('payroll_gl').select('checked_at, result').eq('run_id', run.id).maybeSingle(),
      ]);
      // A commission run is processed once its checks are found (1b); a regular one once its pull is ACTUAL.
      const processed = commissionIds.has(run.id) ? Boolean(stateOf(run.id).commission?.processed?.checks) : snap?.mode === 'actual';
      if (!processed) continue;
      if ((gl?.result as any)?.tie?.ok) continue;
      if (gl?.checked_at && Date.now() - Date.parse(gl.checked_at) < HOUR / 2) continue;
      const r = await checkGl(db, run.id, null);
      if ('error' in r) {
        ledgers.push({ run: run.id, error: r.error });
        await jobOutcome(db, run.id, 'gl_check', 'gl', false, `The portal could not look for the general ledger in Rent Manager: ${r.error}`);
        continue;
      }
      await jobOutcome(db, run.id, 'gl_check', 'gl', true, 'The portal looked for the general ledger in Rent Manager again.');
      ledgers.push({ run: run.id, imported: r.result.tie.imported, ok: r.result.tie.ok });
      if (r.result.tie.ok) {
        await logEvent(db, run.id, null, 'gl', 'check', `The general ledger is in Rent Manager: all ${r.result.tie.checks.length} checks and the ACH tie`);
      }
    }
  }
  out.ledgers = ledgers;

  /* 2b. Each location's usual bank, from the checks that paid its earlier bills. Weekly; reads only. */
  if (rmConfigured() && !late()) {
    out.banks = await readBanks(db).catch((e) => ({ error: String(e?.message ?? e) }));
    /* Which bank a location's bills are usually paid from is a hint on Step 11: a read that failed is said there,
       quietly, on the runs with bills still to pay, until a read goes through. */
    const failed = (out.banks as any)?.error ?? null;
    for (const run of (runs ?? []).filter((r: any) => r.status !== 'closed')) {
      const { count } = await db.from('payroll_rm_postings').select('id', { count: 'exact', head: true }).eq('run_id', run.id).eq('status', 'posted');
      if (!count) continue;
      await jobOutcome(db, run.id, 'banks_read', 'pay', !failed, failed
        ? `The portal could not read which bank pays each location’s bills in Rent Manager: ${failed}`
        : 'The banks were read in Rent Manager.');
    }
  }

  /* 4. The reviewer's fixes, checked: pull again (at most every 2 minutes) while any is unverified. */
  const verified: any[] = [];
  for (const run of (runs ?? []).filter((r: any) => r.status !== 'closed')) {
    if (late()) { put.push('verified'); break; }
    const [{ data: fixes }, { data: last }] = await Promise.all([
      db.from('payroll_exception_reviews').select('reviewed_at').eq('run_id', run.id).eq('status', 'fixed')
        .order('reviewed_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('payroll_fc_snapshots').select('pulled_at').eq('run_id', run.id).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!fixes || (last && Date.parse(last.pulled_at) > Date.parse(fixes.reviewed_at))) continue;
    if (last && Date.now() - Date.parse(last.pulled_at) < 2 * 60 * 1000) continue;
    const r = await pullFingercheckForRun(db, run.id, { trigger: 'cron' });
    if (!r.ok) {
      verified.push({ run: run.id, error: r.error });
      await jobOutcome(db, run.id, 'verify_fixes', 'review', false, `The reviewer’s fixes could not be checked against Fingercheck: ${r.error}`);
      continue;
    }
    await jobOutcome(db, run.id, 'verify_fixes', 'review', true, 'The reviewer’s fixes were checked against Fingercheck.');
    const x = await loadRunExceptions(db, run.id);
    const flags = (x?.rules ?? []).flatMap((q: any) => q.flags);
    const since = (f: any) => f.at && Date.parse(f.at) <= Date.parse(r.pulledAt);
    const ok = flags.filter((f: any) => f.state === 'verified' && since(f)).length;
    const still = flags.filter((f: any) => f.state === 'still_present');
    await logEvent(db, run.id, null, 'review', 'verify', `Checked the fixes against Fingercheck: ${ok} verified fixed`
      + (still.length ? `, ${still.length} still present (${still.slice(0, 3).map((f: any) => f.who).join(', ')}${still.length > 3 ? '…' : ''})` : ''));
    verified.push({ run: run.id, verified: ok, still: still.length });
  }
  out.verified = verified;

  /* 5. A notice as each guided step is done, and when the whole run is complete. Once each, per run. */
  out.steps = late() ? (put.push('steps'), null)
    : await stepNotices(db, (runs ?? []) as any[], stateOf, save).catch((e) => String(e?.message ?? e));

  /* 3. A run open for every fortnight that has begun, finished or not. The calendar decides,
     not whether the last one was tidied up: a run still waiting on its general ledger or its
     MyCTSavings contribution used to hold up reading the next fortnight's time cards. */
  out.opened = await openDueRun(db);

  /* 6. Keep each open run's stored state current, so pages read it rather than work it out. */
  const { warmRun } = await import('@/lib/payroll-cache');
  for (const run of (runs ?? []).filter((r: any) => r.status !== 'closed')) {
    if (late()) { put.push('warm'); break; }
    await warmRun(run.id).catch(() => null);
  }

  // What was left for the next call, so a watcher that is always out of time shows in its answer.
  if (put.length) out.leftForNext = put;
  out.ms = Date.now() - started;
  return NextResponse.json({ ok: true, ...out });
}

/** The MyCTSavings to-dos for a run, as one list. */
async function ctsList(db: any, runId: string) {
  try {
    const { loadCrossCheck } = await import('@/lib/ctsavings-load');
    const { crossCheckText } = await import('@/lib/ctsavings-crosscheck');
    const c = await loadCrossCheck(db, runId);
    return c.upload ? crossCheckText(c.lines) : 'No export uploaded.';
  } catch { return 'Could not be worked out just now.'; }
}

/** The bank each location's payroll bills are usually paid from: the most common on its latest checks to the payee. */
async function readBanks(db: any) {
  const { data: posted } = await db.from('payroll_rm_postings').select('location_id, location_name, payload')
    .eq('doc_kind', 'bill').eq('status', 'posted');
  const vendors = new Map<number, { name: string; vendor: number }>();
  for (const p of posted ?? []) {
    const v = Number(p.payload?.AccountID ?? p.payload?.body?.AccountID);
    if (p.location_id != null && v) vendors.set(Number(p.location_id), { name: p.location_name, vendor: v });
  }
  if (!vendors.size) return 'no posted bills yet';
  const { data: known } = await db.from('payroll_settings').select('key, value').like('key', 'rm_bank:%');
  const fresh = (loc: number) => {
    const k = (known ?? []).find((x: any) => x.key === `rm_bank:${loc}`);
    try { return k && Date.now() - Date.parse(JSON.parse(k.value).checkedAt) < 7 * 24 * HOUR; } catch { return false; }
  };
  const due = [...vendors.entries()].filter(([loc]) => !fresh(loc));
  if (!due.length) return 'up to date';
  const out: Record<string, string> = {};
  await withRm(async (rm) => {
    for (const [loc, { vendor }] of due) {
      const checks = (await rm.getAll('Checks', loc, { fields: 'ID,AccountID,BankID,TransactionDate', filters: `AccountID,eq,${vendor}` }))
        .sort((a: any, b: any) => String(b.TransactionDate).localeCompare(String(a.TransactionDate))).slice(0, 10);
      if (!checks.length) { out[loc] = 'no checks to this payee yet'; continue; }
      const count = new Map<number, number>();
      for (const c of checks) count.set(Number(c.BankID), (count.get(Number(c.BankID)) ?? 0) + 1);
      const bankId = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const banks = await rm.getAll('Banks', loc, { fields: 'BankID,Name' });
      const name = String(banks.find((b: any) => Number(b.BankID) === bankId)?.Name ?? `Bank #${bankId}`);
      await db.from('payroll_settings').upsert({ key: `rm_bank:${loc}`, value: JSON.stringify({ bankId, name, vendorId: vendor,
        checks: checks.length, checkedAt: new Date().toISOString() }), updated_at: new Date().toISOString() }, { onConflict: 'key' });
      out[loc] = `${name} (#${bankId}), from ${checks.length} checks`;
    }
  }, { waitMs: 10_000 });
  return out;
}

/**
 * Each step newly Done gets one notice: who, when, and the next step and who
 * it waits on; the run gets one when every step is Done, bills paid. The first
 * time a run is looked at, what is already done is recorded, not announced.
 */
async function stepNotices(db: any, runs: any[], stateOf: (id: string) => any,
  save: (id: string, f: (s: any) => void, bookkeeping?: boolean) => Promise<void>) {
  const { loadGuide, guideVersion } = await import('@/lib/payroll-guide');
  const out: any[] = [];
  const recent = runs.filter((r) => r.status !== 'closed' || Date.now() - Date.parse(r.closed_at ?? 0) < 60 * 24 * HOUR);
  for (const run of recent) {
    const st = stateOf(run.id);
    const version = await guideVersion(db, run.id);
    /* An open run is looked at every time for closing by itself; the notices only when it changed. */
    if (st.noticeVersion === version && run.status === 'closed') continue;
    const announce = st.noticeVersion !== version;
    const { cached, ADMIN_LEVELS } = await import('@/lib/payroll-cache');
    const { loadRunExceptions } = await import('@/lib/payroll-exceptions-load');
    const { redactGuide, stripExceptions } = await import('@/lib/permissions/redact');
    // Stored exactly as the Administrator's page stores them (lib/payroll-cache warmRun).
    const g: any = await cached('guide', run.id, 'admin', async () => redactGuide(await loadGuide(db, run.id, null,
      { exceptions: () => cached('exceptions', run.id, 'admin', async () => stripExceptions(await loadRunExceptions(db, run.id), ADMIN_LEVELS)) }), ADMIN_LEVELS));
    if (!g) continue;
    const done = g.steps.filter((s: any) => s.status === 'done').map((s: any) => s.key);
    if (announce) {
      const first = !Array.isArray(st.stepsAnnounced);
      const before = new Set<string>(first ? done : st.stepsAnnounced);
      const label = g.title;
      for (const s of g.steps.filter((x: any) => x.status === 'done' && !before.has(x.key))) {
        const ev = g.history.find((h: any) => h.step === s.key && h.who !== 'Portal') ?? g.history.find((h: any) => h.step === s.key);
        const next = g.steps.find((x: any) => x.n > s.n && x.status !== 'done' && x.status !== 'skipped');
        const text = `Step ${s.n} of ${STEP_COUNT}, ${s.title}: ${s.statusText}.`
          + `${ev ? ` By ${ev.who}, ${new Date(ev.at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}`
          + `${next ? `\n\nNext: Step ${next.n}, ${next.title} — ${next.statusText}.` : ''}`
          + (s.key === 'entry' ? `\n\nMyCTSavings:\n${await ctsList(db, run.id)}` : '');
        /* A step-done email that could not go is said on the run (it is retried on the next round: its "sent
           once" record is taken back), until one goes. */
        const r = await notifyWhy(db, 'notify_step_done', `Payroll ${label}: Step ${s.n} done — ${s.title}`, text, `/payroll/runs/${run.id}`,
          { runId: run.id, event: `step:${s.key}` });
        if (r.why) await jobOutcome(db, run.id, 'step_notice', null, false, `The office was not emailed that Step ${s.n} is done. ${r.why}`);
        else if (r.sent) await jobOutcome(db, run.id, 'step_notice', null, true, 'The office was emailed that a step is done.');
        out.push({ run: run.id, step: s.key });
      }
      if (g.steps.every((s: any) => s.status === 'done')) {
        const f = g.steps.find((s: any) => s.key === 'close')?.data?.summary?.figures;
        const money = (n: number) => fmtMoney(n ?? 0); // the portal's one money format: zero is $0.00
        await notify(db, 'notify_run_complete', `Payroll ${label}: complete`,
          `Every step is done and the bills are paid.\n\nTotal payroll ${money(f?.total)} · back-charged ${money(f?.charged)} · Nova’s remainder ${money(f?.remainder)}.`,
          `/payroll/runs/${run.id}`, { runId: run.id, event: 'run_complete' });
      }
      await save(run.id, (s) => { s.stepsAnnounced = done; s.noticeVersion = version; }, true);
    }
    /* A step that has waited past its due time: one notice per stall to the notice list, with whoever holds the
       Overseer job (Permissions › Jobs) copied (lib/payroll-stalls). */
    if (run.status !== 'closed') {
      const { runStalls } = await import('@/lib/payroll-stalls');
      const { todayNY } = await import('@/lib/dates');
      const stalls = runStalls(g, run, run.payroll_periods, todayNY(), new Date());
      if (stalls.length) {
        const { payrollJobHolders } = await import('@/lib/payroll-jobs');
        const overseer = (await payrollJobHolders(db)).get('overseer')?.email;
        for (const s of stalls) {
          const r = await notifyWhy(db, 'notify_step_stalled', `Payroll ${g.title}: waiting past its due time`,
            `${s.text}\n\nThis notice goes once for this; the Overseer is copied.`, `/payroll/runs/${run.id}?step=${s.step}`,
            { runId: run.id, event: s.event }, overseer ? [overseer] : []);
          if (r.why) await jobOutcome(db, run.id, 'stall_notice', null, false, `The Overseer was not told that a step is late. ${r.why}`);
          else if (r.sent) out.push({ run: run.id, stall: s.key });
        }
      }
    }
    /* The processed figures differ from what the approver approved: he is emailed what changed and why, once (lib/payroll-final-changes-send). */
    if (run.status !== 'closed') {
      const { emailApproverChanges } = await import('@/lib/payroll-final-changes-send');
      const sent = await emailApproverChanges(db, run.id, g).catch((e) => `Could not email the approver: ${String(e?.message ?? e)}`);
      if (sent) out.push({ run: run.id, toviChanges: sent });
      if (sent && !/^emailed /.test(sent)) await jobOutcome(db, run.id, 'approver_changes', 'process', false,
        `The approver could not be emailed what changed since he approved: ${sent}.`);
      else if (sent) await jobOutcome(db, run.id, 'approver_changes', 'process', true, 'The approver was emailed what changed.');
    }
    /* Nothing outstanding through Step 12: the run closes by itself, and says so (lib/payroll-auto-close). */
    const { autoCloseIfDone } = await import('@/lib/payroll-auto-close');
    const closed = await autoCloseIfDone(db, run, g).catch((e) => `Could not close: ${String(e?.message ?? e)}`);
    if (closed) out.push({ run: run.id, autoClose: closed });
    if (typeof closed === 'string' && /^Could not close/.test(closed)) await jobOutcome(db, run.id, 'auto_close', 'close', false, `${closed}. Close it by hand.`);
  }
  return out;
}
