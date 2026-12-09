'use server';

/**
 * What a person decides about Rowan's tubs. Each refusal says why, in words, so nobody is
 * left with a button that does nothing.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logEvent } from '@/lib/payroll-notify';
import { pullTubs, loadTubs as loadTubsWith, type TubJob } from '@/lib/appwork-tubs';
import { isHiddenText } from '@/lib/permissions/redact';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';

/* The tub orders, decisions and translations hold what people typed (his notes, why a job was
   left out), so they are readable with one's own session only by someone who sees all pay. For
   anyone else every read and write of them here goes through the reader — always after the
   checks in editor() — and each write is read back, since one the database refuses says nothing. */
const tubDb = async (sb: any) => (await tableReader(sb, 'appwork_tub_jobs')).db;

/* The tub rates are setup rate values: read for the person (after the Tubs check in editor())
   so a job can be priced and billed by someone who may not see the rates themselves. The rates
   table holds typed notes too, so it is readable with one's own session only with all pay. */
const loadTubs = async (sb: any, runId: string) =>
  loadTubsWith(await tubDb(sb), runId, { ratesDb: (await payReader(sb, 'payroll.tubs')).db });
import { SCOPE_LABEL, tubIncludedText, tubRef, TubRef, isConcern, TUB_FLAG_PLAIN, type Scope } from '@/lib/appwork-tubs-core';

type Result = { ok: true; message?: string } | { ok: false; error: string };

/**
 * Edit on Tubs and Decide tubs, on a run that is open (the decisions are logged on the run,
 * so seeing it is needed too). The pull writes with the service-role client, which
 * bypasses the database rules, so this is the gate for it.
 */
async function editor(runId: string, also: Array<[string, Need]> = []) {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  const id = u?.user?.id ?? null;
  const refused = await refusalAll(sb, [['payroll.runs', 'view'], ['payroll.tubs', 'edit'],
    ['payroll.decide_tubs', 'allow'], ...also]);
  if (refused) return { sb, id, name: null, error: refused };
  const { data: p } = await sb.from('profiles').select('full_name').eq('id', id).maybeSingle();
  const { data: run } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { sb, id, name: null, error: 'No such run.' };
  if (run.status === 'closed') return { sb, id, name: null, error: 'This run is closed: its tubs can no longer change.' };
  return { sb, id, name: (p?.full_name as string) ?? null, error: null as string | null };
}

const paths = (runId: string) => {
  revalidatePath(`/payroll/runs/${runId}`);
  revalidatePath(`/payroll/runs/${runId}/tubs`);
};

/** Read AppWork now, rather than waiting for the morning. */
export async function pullTubsNow(runId: string): Promise<Result> {
  const { sb, id, name, error } = await editor(runId);
  if (error) return { ok: false, error };
  /* The pull keeps what it read in tables a person deciding tubs may not write (the AppWork
     unit list is Payroll setup's); once the permission is checked it writes with the
     server's own client. */
  const r = await pullTubs(supabaseAdmin() ?? sb, { by: name ?? id });
  paths(runId);
  if (!r.ok) return { ok: false, error: r.error };
  await logEvent(sb, runId, id, 'tubs', 'tubs_pulled',
    `Read the tubs from AppWork: ${r.orders} completed job${r.orders === 1 ? '' : 's'} of his among ${r.scanned} orders at ${r.properties} properties`);
  return { ok: true, message: `${r.orders} job${r.orders === 1 ? '' : 's'} of his found.${r.warning ? ` ${r.warning}` : ''}` };
}

async function jobOf(sb: any, runId: string, orderId: number) {
  const view = await loadTubs(sb, runId);
  const job = view?.cards.flatMap((c) => c.jobs).find((j) => j.orderId === orderId) ?? null;
  return { view, job };
}

/** Why a job cannot be included as it stands, or null when it can. */
function cannotInclude(j: TubJob, scope: Scope | null, billOwner = true): string | null {
  if (j.status === 'elsewhere_run') return `${j.statusText}. Leave it out there first if it belongs here.`;
  if (!scope) return 'Say what the job was first — tub, tub and surround, or full bathroom — with Change the scope.';
  if (j.tiles == null) return `${j.count} tubs and tile repair: say whether the tile was in one bathroom or more, with Change the scope.`;
  if (!j.unit.confirmed) return `Confirm which unit ${j.unitNumber} is first: the bill has to know where to go.`;
  if (j.price.pay == null || (billOwner && j.price.bill == null)) return 'There is no rate for this scope on this run’s date. Add it under Setup → Codes & units → Rates.';
  return null;
}

async function write(sb: any, row: Record<string, unknown>) {
  const { data: took, error } = await (await tubDb(sb)).from('appwork_tub_jobs')
    .upsert(row, { onConflict: 'order_id' }).select('order_id');
  if (error) return error.message;
  return took?.length ? null : 'The decision could not be saved. Nothing was changed; refresh the page and try again.';
}

/**
 * Include a job in this run. The click is the person saying they looked: the photos show a
 * before and an after, and the scope is right. Both are kept with who and when.
 */
export async function includeTub(runId: string, orderId: number): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const { job } = await jobOf(sb, runId, orderId);
  if (!job) return { ok: false, error: 'That job is not in this run’s window, or is already paid.' };
  /* Whether the owner is billed is not a choice (owner, Nov 24 2026): a job whose unit was billed
     for a tub in Rent Manager by hand after he finished is paid only — no bill line, no TUBS charge,
     never billed twice — and any other job is paid and billed. */
  const bill = !job.flags.some((f) => f.key.startsWith('billed:'));
  // Every concern accepted first, one at a time (acceptTubFlag): the button is off until then, and so is this.
  if (job.toAccept > 0) {
    return { ok: false, error: `Accept ${job.toAccept === 1 ? 'the alert' : `each of the ${job.toAccept} alerts`} on this job first, if you want to pay it anyway.` };
  }
  const why = cannotInclude(job, job.scope, bill);
  if (why) return { ok: false, error: why };
  const fail = await write(sb, { order_id: orderId, run_id: runId, decision: 'include', photos_ok: true, bill_owner: bill,
    scope: job.scope, tile: job.tile, tub_count: job.count, tile_count: job.tiles, note: null, decided_by: id, decided_at: new Date().toISOString() });
  if (fail) return { ok: false, error: fail };
  /* The history says what it bills, never what he is paid: it is read by people who may not see
     his pay (lib/appwork-tubs-core tubIncludedText). The Tubs page shows it to whoever may. */
  await logEvent(sb, runId, id, 'tubs', 'tub_included', tubIncludedText(job, orderId, bill));
  paths(runId);
  return { ok: true, message: bill ? `${TubRef(orderId)} is in this run.` : `${TubRef(orderId)} is in this run, paid only: the owner is not billed again.` };
}

/** Include every job with nothing flagged, in one go. */
export async function includeReadyTubs(runId: string): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const view = await loadTubs(sb, runId);
  const ready = (view?.cards ?? []).flatMap((c) => c.jobs).filter((j) => j.status === 'open' && !j.flags.length);
  if (!ready.length) return { ok: false, error: 'Nothing is ready on its own: every job left has something to look at first.' };
  const skipped: string[] = [];
  let n = 0;
  for (const j of ready) {
    const why = cannotInclude(j, j.scope);
    if (why) { skipped.push(`${j.unitNumber}: ${why}`); continue; }
    // Ready means nothing flagged, so never billed by hand already: the owner is billed.
    const fail = await write(sb, { order_id: j.orderId, run_id: runId, decision: 'include', photos_ok: true, bill_owner: true,
      scope: j.scope, tile: j.tile, tub_count: j.count, tile_count: j.tiles, note: null, decided_by: id, decided_at: new Date().toISOString() });
    if (fail) skipped.push(`${j.unitNumber}: ${fail}`); else n++;
  }
  await logEvent(sb, runId, id, 'tubs', 'tub_included', `Included ${n} tub job${n === 1 ? '' : 's'} with nothing flagged`);
  paths(runId);
  return skipped.length ? { ok: false, error: `${n} included. Not included: ${skipped.join(' ')}` }
    : { ok: true, message: `${n} job${n === 1 ? '' : 's'} included.` };
}

/**
 * Leave a job out of this run (it comes back next run), mark it paid outside the portal (it
 * never comes back), or decline it: not a tub job to pay, or the second order for the same work
 * in a unit (it never comes back either, and is never paid). Each way the reason is written down.
 */
export async function leaveOutTub(runId: string, orderId: number, how: 'exclude' | 'paid_elsewhere' | 'decline', note: string): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const why = String(note ?? '').trim();
  // The box starts empty: the "Note hidden" marker back is never saved as the reason.
  if (isHiddenText(why)) return { ok: false, error: 'Type the reason yourself: a hidden note cannot be saved as it.' };
  // Kept whole (500 characters), so the history quoting it is never cut short.
  if (why.length > 500) return { ok: false, error: 'That note is too long: keep it under 500 characters.' };
  if (!['exclude', 'paid_elsewhere', 'decline'].includes(how)) return { ok: false, error: 'Pick leave out, paid already or decline.' };
  if (!why) {
    return { ok: false, error: how === 'exclude' ? 'Say why it is left out — it comes back next run, and the note goes with it.'
      : how === 'decline' ? 'Say why it is declined — for example, the same tub as order 36963 — so nobody wonders later.'
      : 'Say how it was paid — a check from the operations lead, an earlier payroll — so nobody pays it again.' };
  }
  const { job } = await jobOf(sb, runId, orderId);
  if (!job) return { ok: false, error: 'That job is not in this run’s window, or is already paid.' };
  // Included in another run that is not processed yet: it is changed there, as Undo says.
  if (job.status === 'elsewhere_run') return { ok: false, error: `${job.statusText}. Change it there.` };
  const fail = await write(sb, { order_id: orderId, run_id: runId, decision: how, note: why.slice(0, 500),
    decided_by: id, decided_at: new Date().toISOString() });
  if (fail) return { ok: false, error: fail };
  await logEvent(sb, runId, id, 'tubs', how === 'exclude' ? 'tub_left_out' : how === 'decline' ? 'tub_declined' : 'tub_paid_elsewhere',
    `${how === 'exclude' ? 'Left out' : how === 'decline' ? 'Declined' : 'Marked paid outside the portal'}: tub ${job.unitNumber} (${tubRef(orderId)}). ${why}`, { typed: [why].filter(Boolean) });
  paths(runId);
  return { ok: true, message: how === 'exclude' ? 'Left out of this run.' : how === 'decline' ? `${TubRef(orderId)} declined: it will not be paid.`
    : 'Marked as paid outside the portal.' };
}

/**
 * The jobs the office already billed by hand — a tub charge in the unit after he finished —
 * marked paid outside the portal in one go, with one note. Only those: anything else is
 * decided a job at a time.
 */
export async function billedByHandPaid(runId: string, orderIds: number[], note: string): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const why = String(note ?? '').trim();
  if (isHiddenText(why)) return { ok: false, error: 'Type the reason yourself: a hidden note cannot be saved as it.' };
  if (why.length > 500) return { ok: false, error: 'That note is too long: keep it under 500 characters.' };
  if (!why) return { ok: false, error: 'Say how they were paid — a check from the operations lead, an earlier payroll — so nobody pays them again.' };
  const view = await loadTubs(sb, runId);
  const want = new Set((orderIds ?? []).map(Number));
  const jobs = (view?.cards ?? []).flatMap((c) => c.jobs).filter((j) => want.has(j.orderId) && j.status === 'open'
    && j.flags.some((f) => f.key.startsWith('billed:')));
  if (!jobs.length) return { ok: false, error: 'None of those is still open with a tub billed by hand after it.' };
  const at = new Date().toISOString();
  const { data: took, error: e } = await (await tubDb(sb)).from('appwork_tub_jobs').upsert(jobs.map((j) => ({ order_id: j.orderId, run_id: runId,
    decision: 'paid_elsewhere', note: why.slice(0, 500), decided_by: id, decided_at: at })), { onConflict: 'order_id' }).select('order_id');
  if (e) return { ok: false, error: e.message };
  if ((took ?? []).length !== jobs.length) return { ok: false, error: 'Not every job could be marked. Refresh the page to see where each stands, and try again.' };
  await logEvent(sb, runId, id, 'tubs', 'tub_paid_elsewhere',
    `Marked paid outside the portal, already billed by hand: ${jobs.map((j) => `${j.unitNumber} (${tubRef(j.orderId)})`).join(', ')}. ${why}`, { typed: [why].filter(Boolean) });
  paths(runId);
  return { ok: true, message: `${jobs.length} job${jobs.length === 1 ? '' : 's'} marked as paid outside the portal.` };
}

/**
 * Accept one concern on a job and say to pay it anyway (owner, Nov 24 2026): each is accepted on
 * its own, kept on the decision with who and when, and written to the run's history. A job with a
 * concern not accepted cannot be paid. The history says the flag in its plain words — never the
 * Rent Manager comment it quotes, and never his pay.
 */
export async function acceptTubFlag(runId: string, orderId: number, key: string, accept = true): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  if (!isConcern(String(key ?? ''))) return { ok: false, error: 'That alert does not need accepting.' };
  const { job } = await jobOf(sb, runId, orderId);
  if (!job) return { ok: false, error: 'That job is not in this run’s window, or is already paid.' };
  if (job.status === 'included') return { ok: false, error: 'It is paid in this run already: undo that first to change what was accepted.' };
  if (job.status === 'elsewhere_run') return { ok: false, error: `${job.statusText}. Change it there.` };
  const flag = job.flags.find((f) => f.key === key);
  if (!flag) return { ok: false, error: 'That alert is no longer on this job. Refresh the page.' };
  const { data: row } = await (await tubDb(sb)).from('appwork_tub_jobs').select('order_id, accepted_flags').eq('order_id', orderId).maybeSingle();
  const kept: any[] = (Array.isArray(row?.accepted_flags) ? row!.accepted_flags : []).filter((a: any) => a?.key !== key);
  const next = accept ? [...kept, { key, by: id, at: new Date().toISOString() }] : kept;
  const fail = await write(sb, { order_id: orderId, accepted_flags: next, ...(row ? {} : { run_id: runId }) });
  if (fail) return { ok: false, error: fail };
  const words = TUB_FLAG_PLAIN[flag.key] ?? flag.plain ?? flag.text;
  await logEvent(sb, runId, id, 'tubs', accept ? 'tub_flag_accepted' : 'tub_flag_withdrawn',
    `${accept ? 'Accepted, to pay anyway' : 'Took back the acceptance'}: tub ${job.unitNumber} (${tubRef(orderId)}). ${words}`);
  paths(runId);
  return { ok: true, message: accept ? 'Accepted.' : 'Taken back: it has to be accepted again before paying.' };
}

/** Undo a decision made in this run: the job is open again. */
export async function reopenTub(runId: string, orderId: number): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const { data: j } = await (await tubDb(sb)).from('appwork_tub_jobs').select('run_id, decision').eq('order_id', orderId).maybeSingle();
  if (!j?.decision) return { ok: true, message: 'It was not decided.' };
  // Paid outside the portal and declined belong to no run: either can be undone from any open one.
  if (j.run_id !== runId && j.decision !== 'paid_elsewhere' && j.decision !== 'decline') return { ok: false, error: 'It was decided in another run: change it there.' };
  const fail = await write(sb, { order_id: orderId, run_id: runId, decision: null, photos_ok: null, bill_owner: true,
    decided_by: id, decided_at: new Date().toISOString() });
  if (fail) return { ok: false, error: fail };
  await logEvent(sb, runId, id, 'tubs', 'tub_reopened', `Tub ${tubRef(orderId)} is open again`);
  paths(runId);
  return { ok: true, message: 'Open again.' };
}

/**
 * Set the scope by hand, where his notes do not say it or say it wrong — and how many tubs,
 * where one order was two bathrooms in the same unit.
 */
export async function setTubScope(runId: string, orderId: number, scope: Scope, count: number, tiles: number): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  if (!['tub', 'surround', 'full'].includes(scope)) return { ok: false, error: 'Pick tub, tub and surround, or full bathroom.' };
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > 6) return { ok: false, error: 'Say how many tubs, from 1 to 6.' };
  const t = Number(tiles);
  if (!Number.isInteger(t) || t < 0 || t > n) return { ok: false, error: `Say in how many of the ${n} bathrooms the tile was, from none to ${n}.` };
  const tile = t > 0;
  const { data: j } = await (await tubDb(sb)).from('appwork_tub_jobs').select('decision, run_id').eq('order_id', orderId).maybeSingle();
  if (j?.decision === 'include' && j.run_id !== runId) return { ok: false, error: 'It is included in another run: change it there.' };
  const fail = await write(sb, { order_id: orderId, scope, tile, tub_count: n, tile_count: t,
    ...(j ? {} : { run_id: runId }), decided_by: id, decided_at: new Date().toISOString() });
  if (fail) return { ok: false, error: fail };
  await logEvent(sb, runId, id, 'tubs', 'tub_scope', `Tub ${tubRef(orderId)}: scope set to ${n > 1 ? `${n} × ` : ''}${SCOPE_LABEL[scope]}${t ? ` plus tile${n > 1 ? ` in ${t}` : ''}` : ''}`);
  paths(runId);
  return { ok: true, message: 'Scope saved.' };
}

/** Say which of the portal's units an AppWork unit is. Asked once per unit, then kept. */
export async function confirmTubUnit(runId: string, awPropertyId: number, awUnitId: number, code: string): Promise<Result> {
  // The AppWork unit list belongs to Payroll setup.
  const { sb, id, error } = await editor(runId, [['payroll.setup', 'edit']]);
  if (error) return { ok: false, error };
  const c = String(code ?? '').trim();
  if (!c) return { ok: false, error: 'Type the unit’s code as the portal has it, for example 30-C6.' };
  // The units are readable with one's own session only with all pay: read after the Setup check above.
  const { data: u } = await (await tableReader(sb, 'payroll_units')).db.from('payroll_units').select('code, short_name, active')
    .eq('code_norm', c.toLowerCase()).maybeSingle();
  if (!u) return { ok: false, error: `There is no unit “${c}” on the codes and units list. Look it up under Setup → Codes & units.` };
  if (!u.active) return { ok: false, error: `${u.code} is switched off on the codes and units list.` };
  if (!u.short_name) return { ok: false, error: `${u.code} is not against a property, so it cannot be billed.` };
  const { error: e } = await sb.from('appwork_rm_units').update({ unit_code: u.code, confirmed_by: id, confirmed_at: new Date().toISOString() })
    .eq('aw_property_id', awPropertyId).eq('aw_unit_id', awUnitId);
  if (e) return { ok: false, error: e.message };
  await logEvent(sb, runId, id, 'tubs', 'tub_unit', `AppWork unit matched to ${u.code} (${u.short_name})`);
  paths(runId);
  return { ok: true, message: `Matched to ${u.code}.` };
}
