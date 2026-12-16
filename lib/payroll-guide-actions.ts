'use server';

/**
 * What a person decides on the guided run: each one kept on the run with who
 * and when, written to its history, and — where it is about figures — with the
 * figures it was decided on, so a later change asks again.
 */

import { changeGuideState } from '@/lib/payroll-guide-state';
import { todayNY } from '@/lib/dates';
import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll, holds, myPermissions, type Need } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';
/* Someone who does not see all pay is shown a typed note as "Note hidden". A note that comes back
   still holding the marker is the stored one, unseen: it is kept, never saved over with the marker
   (keptNote) — and the history quotes what was kept, never the marker. */
import { isHiddenText, keptNote, noteTooLong } from '@/lib/permissions/redact';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { packetSummary } from '@/lib/payroll-packet';
import { runFingerprint, guideVersion, loadGuide, figuresConfirmedByApproval } from '@/lib/payroll-guide';
import { logEvent } from '@/lib/payroll-notify';
import { WIRE_KEY } from '@/lib/payroll-wire';
import { pullFingercheckForRun } from '@/lib/fingercheck-pull';
import { startPosting } from '@/lib/rm-post-actions';
import { setRunStatus } from '@/lib/payroll-run-actions';

import type { Result } from '@/lib/actions'; // the portal's one action answer

async function me(sb: any) {
  const { data: u } = await sb.auth.getUser();
  return { id: (u?.user?.id as string) ?? null };
}

/**
 * The guide's row holds what people type (skip notes, override reasons, the approver's note), so it is
 * readable with one's own session only by someone who sees all pay. Everyone else's reads and
 * writes of it go through the reader, always after the action's own checks (editor() and the
 * like) — and changeGuideState reads every update back, so a write that did not take says so.
 */
const guideDb = async (sb: any) => (await tableReader(sb, 'payroll_run_guide')).db;

/** Read the run's guide state, change it, write it back. */
async function mutate(sb: any, runId: string, fn: (s: any) => void) {
  return changeGuideState(await guideDb(sb), runId, fn);
}

/**
 * Edit on Pay runs, plus any step of its own the decision needs, on a run that is open.
 * Some of these go on to use the service-role client (the Fingercheck look, the first
 * bill's check), which bypasses the database rules, so this is checked first.
 */
async function editor(runId: string, also: Array<[string, Need]> = []) {
  const sb = await supabaseServer();
  const who = await me(sb);
  const refused = await refusalAll(sb, [['payroll.runs', 'edit'], ...also]);
  if (refused) return { sb, who, error: refused };
  const { data: run } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { sb, who, error: 'No such run.' };
  if (run.status === 'closed') return { sb, who, error: 'This run is closed.' };
  return { sb, who, error: null as string | null };
}

/* The run's pay snapshots are read for anyone who may not read them whole themselves
   (lib/permissions/pay-reader). Nothing read this way is handed back: these actions keep
   only the bills' fingerprint and the steps' gates. */
const readFor = async (sb: any) => (await payReader(sb)).db;

const done = (runId: string, message: string): Result => {
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message };
};

/** Step 6: "These figures are right". */
export async function confirmFigures(runId: string): Promise<Result> {
  const { sb, who, error } = await editor(runId);
  if (error) return { ok: false, error };
  const full = await computeRunFull(await readFor(sb), runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const fp = runFingerprint(full);
  const e = await mutate(sb, runId, (s) => {
    s.steps = s.steps ?? {};
    s.steps.figures = { ...(s.steps.figures ?? {}), done_at: new Date().toISOString(), done_by: who.id, fingerprint: fp };
  });
  if (e) return { ok: false, error: e };
  await logEvent(sb, runId, who.id, 'figures', 'confirm', 'Confirmed the back-charges: these figures are right');
  return done(runId, 'Recorded.');
}

/** Step 4: one checklist item ticked, skipped with a note, or taken off. */
export async function tickItem(runId: string, key: string, tick: boolean, note?: string | null): Promise<Result> {
  // Capped where it is accepted, so a history line quoting it is never cut off mid-note.
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  const { sb, who, error } = await editor(runId);
  if (error) return { ok: false, error };
  /* The wire is for a processed payroll only (owner, Nov 24 2026): its step stays locked until then. */
  if (key === WIRE_KEY && tick) {
    const full = await computeRunFull(await readFor(sb), runId);
    const { data: g } = await (await guideDb(sb)).from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle();
    if (!full || !(full.fc?.mode === 'actual' || g?.state?.processed || g?.state?.commission?.processed)) {
      return { ok: false, error: 'The wire opens once the payroll is processed in Fingercheck (Step 8).' };
    }
  }
  let kept: string | null = null;
  const e = await mutate(sb, runId, (s) => {
    s.checklist = s.checklist ?? {};
    if (tick) s.checklist[key] = { done: true, note: (kept = keptNote(note, s.checklist[key]?.note)), by: who.id, at: new Date().toISOString() };
    else delete s.checklist[key];
  });
  if (e) return { ok: false, error: e };
  /* A standing reminder is named by its words, on the step it is on; the wire by what it is. */
  const reminder = key.startsWith('rem:')
    ? (await sb.from('payroll_reminders').select('text, step_key').eq('id', key.slice(4)).maybeSingle()).data : null;
  const wire = key === WIRE_KEY || reminder?.step_key === 'wire';
  const what = key === WIRE_KEY ? 'the wire to Fingercheck'
    : reminder ? `reminder “${reminder.text}”` : key;
  // A reminder is logged under the step it is on; anything else ticked here is Payroll Entry's.
  const stepOf = wire ? 'wire' : reminder?.step_key ?? 'entry';
  const where = stepOf === 'entry' && !reminder ? ' at Payroll Entry' : '';
  await logEvent(sb, runId, who.id, stepOf, 'checklist',
    tick ? `${kept ? 'Skipped' : key === WIRE_KEY ? 'Sent' : 'Ticked'}${where}: ${what}${kept ? ` — ${kept}` : ''}` : `Unticked: ${what}`,
    // What was typed into the line, named beside it, so the history hides it by what it is.
    { typed: [kept].filter(Boolean) });
  // No re-render here: the box is already ticked on screen, and the page refreshes behind it.
  return { ok: true, message: tick ? (kept ? (isHiddenText(note) ? 'Skipped; the note kept as it was.' : 'Skipped, with your note.') : 'Ticked.') : 'Unticked.' };
}

/** Step 7: the approver approved, at the time given (now, if none), with an optional note. */
export async function approvalReceived(runId: string, at: string | null, note: string | null): Promise<Result> {
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  const { sb, who, error } = await editor(runId, [['payroll.send_for_approval', 'allow']]);
  if (error) return { ok: false, error };
  const full = await computeRunFull(await readFor(sb), runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const when = at ? new Date(at) : new Date();
  if (Number.isNaN(when.getTime())) return { ok: false, error: 'That date and time could not be read.' };
  let kept: string | null = null;
  let figuresMarked = false;
  const fp = runFingerprint(full);
  const e = await mutate(sb, runId, (s) => {
    s.tovi = { ...(s.tovi ?? {}), approved_at: when.toISOString(), approved_by: who.id, note: (kept = keptNote(note, s.tovi?.note)),
      fingerprint: fp,
      /* The total payroll as he saw it: the fingerprint keeps each bill, not this (Step 8 sets the final
         figures against both). */
      figures: { total: packetSummary(full as any).main.total } };
    // His approval is of these figures: Step 6 is confirmed by it if nobody confirmed it yet.
    figuresMarked = figuresConfirmedByApproval(s, fp, new Date().toISOString(), who.id);
  });
  if (e) return { ok: false, error: e };
  if (figuresMarked) await logEvent(sb, runId, who.id, 'figures', 'confirm', 'Confirmed the back-charges: the approver approved these figures');
  await logEvent(sb, runId, who.id, 'tovi', 'tovi', `The approver approved${kept ? `: “${kept}”` : ''}`, { typed: [kept].filter(Boolean) });
  return done(runId, 'Recorded: the approver approved.');
}

/**
 * Step 8: "I've processed it". The portal looks for the checks now, then every
 * two minutes for an hour (the watcher); the run moves to the checks by itself.
 */
export async function markProcessed(runId: string): Promise<Result> {
  const { sb, who, error } = await editor(runId);
  if (error) return { ok: false, error };
  /* The MyCTSavings export is not optional: the run does not go on to processing without
     it, whatever the page in front of someone allows. Someone who may skip a step can pass Step 4 with a reason. */
  const [{ data: up, error: eU }, { data: g }] = await Promise.all([
    (await readFor(sb)).from('payroll_ctsavings_uploads').select('id').eq('run_id', runId).limit(1),
    guideDb(sb).then((db) => db.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle()),
  ]);
  if (eU) return { ok: false, error: `Could not check for the MyCTSavings export (${eU.message}).` };
  if (!up?.length && !g?.state?.steps?.entry?.override) {
    return { ok: false, error: 'The MyCTSavings export has not been uploaded for this run (Step 4). '
      + 'Upload it first — or someone who may skip a step can pass Step 4 with a reason.' };
  }
  const e = await mutate(sb, runId, (s) => { s.processed = { at: new Date().toISOString(), by: who.id }; });
  if (e) return { ok: false, error: e };
  await logEvent(sb, runId, who.id, 'process', 'processed', 'Marked processed in Fingercheck; looking for the checks');
  const db = supabaseAdmin();
  if (db) after(() => pullFingercheckForRun(db, runId, { trigger: 'cron' }).then(() => undefined).catch(() => undefined));
  return done(runId, 'Looking for the checks now, then every 2 minutes for an hour.');
}

/** Step 8: the differences between the register and the checks are understood. */
export async function ackDifferences(runId: string): Promise<Result> {
  const { sb, who, error } = await editor(runId);
  if (error) return { ok: false, error };
  const full = await computeRunFull(await readFor(sb), runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const e = await mutate(sb, runId, (s) => { s.tieAck = { at: new Date().toISOString(), by: who.id, fingerprint: runFingerprint(full) }; });
  if (e) return { ok: false, error: e };
  await logEvent(sb, runId, who.id, 'process', 'ack', 'Acknowledged the differences between the register and the checks');
  return done(runId, 'Recorded.');
}

/** Any gate, passed with a reason by someone who may skip a step. Kept and shown in the history. */
export async function overrideStep(runId: string, step: string, reason: string): Promise<Result> {
  { const long = noteTooLong(reason); if (long) return { ok: false, error: long }; }
  const { sb, who, error } = await editor(runId, [['payroll.skip_step', 'allow']]);
  if (error) return { ok: false, error };
  if (!reason || reason.trim().length < 5) return { ok: false, error: 'Type the reason (a few words at least).' };
  if (isHiddenText(reason)) return { ok: false, error: 'The reason there is hidden from you, so it was not changed. Type a new reason to replace it.' };
  const full = await computeRunFull(await readFor(sb), runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const e = await mutate(sb, runId, (s) => {
    s.steps = s.steps ?? {};
    s.steps[step] = { ...(s.steps[step] ?? {}),
      override: { reason: reason.trim(), by: who.id, at: new Date().toISOString(), fingerprint: runFingerprint(full) } };
  });
  if (e) return { ok: false, error: e };
  await logEvent(sb, runId, who.id, step, 'override', `Passed “${step}” without its check: ${reason.trim()}`, { typed: [reason.trim()].filter(Boolean) });
  return done(runId, 'Overridden, with your reason kept.');
}

export async function clearOverride(runId: string, step: string): Promise<Result> {
  const { sb, who, error } = await editor(runId, [['payroll.skip_step', 'allow']]);
  if (error) return { ok: false, error };
  const e = await mutate(sb, runId, (s) => { if (s.steps?.[step]) delete s.steps[step].override; });
  if (e) return { ok: false, error: e };
  await logEvent(sb, runId, who.id, step, 'override', `Took off the override on “${step}”`);
  return done(runId, 'Override taken off.');
}

/**
 * Step 9: a location's first bill has been looked at in Rent Manager — note
 * it, so that location never pauses again, and post the rest.
 */
export async function continueAfterFirstBill(runId: string, billId: string, note: string | null): Promise<Result> {
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  // It records the location as checked with the service-role client, then posts the
  // rest: posting to Rent Manager is the permission it needs.
  const { sb, who, error } = await editor(runId, [['payroll.post_rm', 'allow']]);
  if (error) return { ok: false, error };
  const { data: p } = await sb.from('payroll_rm_postings').select('location_id, location_name')
    .eq('run_id', runId).eq('rm_id', String(billId)).eq('doc_kind', 'bill').maybeSingle();
  if (!p) return { ok: false, error: `Bill #${billId} is not one this run posted.` };
  const db = supabaseAdmin() ?? sb;
  // A note that comes back as the marker keeps what is stored (keptNote).
  const stored = isHiddenText(note)
    ? (await db.from('payroll_rm_location_checks').select('note').eq('location_id', p.location_id).maybeSingle()).data?.note ?? null
    : null;
  const { error: e } = await db.from('payroll_rm_location_checks').upsert({ location_id: p.location_id,
    location_name: p.location_name, first_bill_id: String(billId), confirmed_by: who.id,
    confirmed_at: new Date().toISOString(), note: keptNote(note, stored) }, { onConflict: 'location_id' });
  if (e) return { ok: false, error: e.message };
  await logEvent(sb, runId, who.id, 'post', 'first_post', `Checked Bill #${billId} in ${p.location_name ?? 'Rent Manager'}; posting the rest`);
  const r = await startPosting(runId, 'all');
  if (!r.ok) return r;
  return done(runId, `Bill #${billId} noted as checked. ${r.message ?? ''}`);
}

/** Step 11: a bill ticked as paid by hand (or taken off), with a note. */
/**
 * Step 11: read Rent Manager for the bills' payments now, instead of waiting for the watcher's next
 * read (owner, Nov 24 2026). The same read the watcher makes (lib/payroll-bill-payments), read only.
 */
export async function readPaymentsNow(runId: string): Promise<Result> {
  const { sb, who, error } = await editor(runId);
  if (error) return { ok: false, error };
  const { rmConfigured } = await import('@/lib/rm-client');
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected, so the bills cannot be read.' };
  // The guide holds typed notes: read and written as every step's decision is (guideDb), after the check above.
  const db = await guideDb(sb);
  const { data: g } = await db.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle();
  const { readBillPayments } = await import('@/lib/payroll-bill-payments');
  const r = await readBillPayments(db, runId, (g as any)?.state ?? {}, { userId: who.id, waitMs: 20_000 });
  if (r.skipped) return { ok: false, error: `Rent Manager did not answer: ${r.skipped}. Try again in a minute.` };
  return done(runId, r.newlyPaid.length
    ? `Rent Manager shows ${r.newlyPaid.length} more bill${r.newlyPaid.length === 1 ? '' : 's'} paid${r.unpaid ? `; ${r.unpaid} still unpaid` : ': all paid'}.`
    : r.unpaid ? `Read Rent Manager: ${r.unpaid} bill${r.unpaid === 1 ? ' is' : 's are'} still unpaid.` : 'Every bill was already paid.');
}

export async function markBillPaid(runId: string, rmId: string, paid: boolean, note: string | null): Promise<Result> {
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  const sb = await supabaseServer();
  const who = await me(sb);
  const refused = await refusalAll(sb, [['payroll.runs', 'edit'], ['payroll.mark_bill_paid', 'allow']]);
  if (refused) return { ok: false, error: refused };
  let kept: string | null = null;
  const e = await mutate(sb, runId, (s) => {
    s.payments = s.payments ?? {};
    s.payments[rmId] = { ...(s.payments[rmId] ?? {}),
      manual: paid ? { by: who.id, at: new Date().toISOString(), note: (kept = keptNote(note, s.payments[rmId]?.manual?.note)) } : null };
  });
  if (e) return { ok: false, error: e };
  // The history quotes the note kept, never the marker that came back for it.
  await logEvent(sb, runId, who.id, 'pay', 'paid', paid ? `Marked Bill #${rmId} paid${kept ? `: ${kept}` : ''}` : `Unmarked Bill #${rmId}`, { typed: [kept].filter(Boolean) });
  return done(runId, paid ? 'Marked paid.' : 'Unmarked.');
}

/** Step 13: close, once every step before it is done or skipped with a reason. */
export async function closeGuidedRun(runId: string): Promise<Result> {
  const { sb, who, error } = await editor(runId, [['payroll.close_run', 'allow']]);
  if (error) return { ok: false, error };
  const g = await loadGuide(await readFor(sb), runId);
  if (!g) return { ok: false, error: 'No such run.' };
  const close = g.steps.find((s) => s.key === 'close')!;
  if (!close.gate.ok) return { ok: false, error: `Not yet: ${close.gate.reasons.join('; ')}.` };
  const r = await setRunStatus(runId, 'closed');
  if (!r.ok) return r;
  await logEvent(sb, runId, who.id, 'close', 'close', 'Closed the run');
  return r;
}

/**
 * Step 6: the bills with their lines and the accounts each line may move to,
 * looked up in its own Rent Manager location — so accounts change inside the step.
 */
export async function stepBills(runId: string) {
  const sb = await supabaseServer();
  // The bills carry amounts, so seeing them needs View on Pay runs.
  const refused = await refusalAll(sb, [['payroll.runs', 'view']]);
  if (refused) return { ok: false as const, error: refused };
  const perms = await myPermissions(sb);
  const { buildDocuments, resolveLive } = await import('@/lib/rm-post');
  const { withRm, rmConfigured } = await import('@/lib/rm-client');
  const full = await computeRunFull(await readFor(sb), runId);
  if (!full) return { ok: false as const, error: 'No such run.' };
  const [{ data: mappings }, { data: overrides }, { data: postings }] = await Promise.all([
    sb.from('payroll_rm_mappings').select('*'),
    sb.from('payroll_rm_gl_overrides').select('*').eq('run_id', runId).is('cleared_at', null),
    sb.from('payroll_rm_postings').select('doc_key, status').eq('run_id', runId),
  ]);
  let docs = buildDocuments(full, mappings ?? [], overrides ?? []).filter((d) => d.kind === 'bill');
  let glAccounts: Record<number, any[]> = {};
  let note: string | null = null;
  if (rmConfigured()) {
    try { ({ docs, glAccounts } = await withRm((rm) => resolveLive(rm, docs), { waitMs: 15_000 }) as any); }
    catch (e: any) { note = `Rent Manager did not answer, so accounts cannot be changed just now: ${String(e?.message ?? e).slice(0, 200)}`; }
  } else note = 'Rent Manager is not connected.';
  const posted = new Map((postings ?? []).map((p: any) => [p.doc_key, p.status]));
  return { ok: true as const, note, glAccounts, canChangeGl: holds(perms, 'payroll.override_rm_gl', 'allow'),
    bills: JSON.parse(JSON.stringify(docs.map(({ body, ...d }: any) => ({ ...d, posted: posted.get(d.key) ?? null })))) };
}

/** Step 9: the mapping proposed for one portal location, from the latest read of Rent Manager. */
async function proposalFor(sb: any, portalKey: string) {
  const { loadReference } = await import('@/lib/payroll-load');
  const { guessPortal, proposeLocation } = await import('@/lib/rm-mapping-propose');
  const { data: latest } = await sb.from('payroll_rm_discovery').select('run_at').order('run_at', { ascending: false }).limit(1).maybeSingle();
  if (!latest) return null;
  const [{ data: rows }, { data: mappings }] = await Promise.all([
    sb.from('payroll_rm_discovery').select('*').eq('run_at', latest.run_at),
    sb.from('payroll_rm_mappings').select('*'),
  ]);
  /* The setup tables are readable with one's own session only with all pay: read for anyone else
     after the Setup check (the reader's own); only properties, locations and GL accounts are used. */
  // The accounts the bills post to: read as Billing and back-charges shows them (owner's rule 2).
  const ref = await loadReference(todayNY(), (await payReader(sb, 'payroll.runs.billing')).db);
  const properties = (ref.properties as any[]).map((p) => ({ shortName: p.shortName, payrollLocation: p.payrollLocation ?? null }));
  const glRoles = [...new Map(((ref as any).glAccounts ?? []).filter((g: any) => g.code)
    .map((g: any) => [String(g.code), { role: g.role, number: String(g.code) }])).values()] as any[];
  const keys = (ref.locations as any[]).map((l: any) => l.key);
  const locations: any[] = (rows ?? []).find((r: any) => r.kind === 'locations')?.records ?? [];
  for (const loc of locations) {
    const id = Number(loc.LocationID);
    const name = String(loc.FriendlyName || loc.Name || id);
    const confirmed = (mappings ?? []).find((m: any) => m.location_id === id && m.kind === 'location' && m.confirmed_at);
    const portal = confirmed?.portal_key ?? guessPortal(name, keys);
    if (portal !== portalKey) continue;
    const lines = proposeLocation({ locationId: id, name, portal, rows: (rows ?? []).filter((r: any) => r.location_id === id), properties, glRoles });
    return { locationId: id, name, lines, missing: lines.filter((l) => !l.rm_id).length, readAt: latest.run_at };
  }
  return null;
}

export async function proposeMapping(portalKey: string) {
  const sb = await supabaseServer();
  const p = await proposalFor(sb, portalKey);
  return p ? { ok: true as const, ...p } : { ok: false as const, error: 'No Rent Manager location looks like this one: read Rent Manager on the mapping page first.' };
}

/** Step 9: confirm that proposal, inside the step. Needs Map Rent Manager locations. */
export async function confirmMappingInStep(runId: string, portalKey: string): Promise<Result> {
  const sb = await supabaseServer();
  const who = await me(sb);
  const refused = await refusalAll(sb, [['payroll.setup', 'view'], ['payroll.map_rm', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const p = await proposalFor(sb, portalKey);
  if (!p) return { ok: false, error: 'No Rent Manager location looks like this one: read Rent Manager on the mapping page first.' };
  const { confirmRmMapping } = await import('@/lib/rm-actions');
  const r = await confirmRmMapping(p.locationId, p.name, p.lines as any);
  if (!r.ok) return r;
  await logEvent(sb, runId, who.id, 'post', 'mapping', `Confirmed the Rent Manager mapping for ${p.name} (location ${p.locationId})`);
  return done(runId, r.message ?? 'Confirmed.');
}

/** Step 10: read Rent Manager for the general ledger now, rather than wait for the watcher. */
export async function checkGlNow(runId: string): Promise<Result> {
  const { sb, who, error } = await editor(runId);
  if (error) return { ok: false, error };
  const { checkGl } = await import('@/lib/payroll-gl');
  const r = await checkGl(await readFor(sb), runId, who.id);
  if ('error' in r) return { ok: false, error: r.error };
  const t = r.result.tie;
  const bad = t.checks.filter((c) => !c.ok).length;
  const text = !t.imported ? `Looked for the general ledger in Rent Manager: not imported yet`
    : t.ok ? `The general ledger is in Rent Manager: all ${t.checks.length} checks and the ACH tie`
    /* The ACH's reason can carry the direct deposits ("the direct deposits (812.40) are not on
       it"), which on a one-check payroll is one person's net pay: the history keeps no amount. */
    : `Looked for the general ledger in Rent Manager: ${bad} of ${t.checks.length} checks do not tie${t.ach.ok ? '' : ', and the ACH does not either'}`;
  await logEvent(sb, runId, who.id, 'gl', 'check', text);
  return done(runId, text + '.');
}

/**
 * Step 10: Fingercheck's code for the general ledger report (Payroll → Previous Payroll →
 * General Ledger), which its API needs to hand the file over. The code is kept in payroll
 * settings, which the database lets only someone who may change payroll settings write,
 * so both are asked for here rather than reporting a save that did not happen.
 */
export async function setGlCode(runId: string, code: string): Promise<Result> {
  const { sb, who, error } = await editor(runId, [['payroll.set_gl_code', 'allow'],
    ['payroll.setup', 'view'], ['payroll.manage_settings', 'allow']]);
  if (error) return { ok: false, error };
  const v = String(code ?? '').trim();
  if (!v) return { ok: false, error: 'Type the code Fingercheck shows for the general ledger, as it is written there.' };
  if (v.length > 40 || /[^\w .&/-]/.test(v)) return { ok: false, error: 'That does not look like a Fingercheck ledger code: letters, digits, spaces and - _ . / & only.' };
  const { error: e } = await sb.from('payroll_settings').upsert({ key: 'fc_gl_code', value: v, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (e) return { ok: false, error: e.message };
  /* A new code is a new question: forget the last refusal and ask again. The ledger row holds
     everyone's pay, so it is readable (and so changeable) with one's own session only by someone
     who holds every pay figure: written through the reader, after the checks above, and checked
     to have taken — an update the database refuses reports no error. */
  const db = await readFor(sb);
  const { data: had } = await db.from('payroll_gl').select('run_id').eq('run_id', runId).maybeSingle();
  if (had) {
    const { data: took, error: ue } = await db.from('payroll_gl').update({ fc_error: null, fc_tried_at: null, fc_file: null })
      .eq('run_id', runId).select('run_id');
    if (ue) return { ok: false, error: ue.message };
    if (!took?.length) return { ok: false, error: 'The code is saved, but the last answer from Fingercheck could not be cleared. Nothing else was changed; try again.' };
  }
  await logEvent(sb, runId, who.id, 'gl', 'setting', `Set Fingercheck’s general ledger code to “${v}”`);
  return checkGlNow(runId);
}

/** For the page to refresh itself when anything it shows has moved. */
export async function guideStamp(runId: string): Promise<string> {
  const sb = await supabaseServer();
  /* The run's history and pay snapshots are readable with one's own session only by someone
     who holds every pay figure: read for anyone else after the area check, or the stamp would
     never move for them. Only times and statuses leave here. */
  const reader = await payReader(sb);
  if (reader.refused) return '';
  return guideVersion(reader.db, runId);
}
