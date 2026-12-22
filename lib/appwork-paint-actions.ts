'use server';

/**
 * What a person decides about the unit paints (owner, Dec 8 2026), as the tubs: include a paint in
 * this run, leave it for the next, mark it paid already, decline it, accept a concern, set the unit
 * type and coats by hand, match the unit, and choose the painters. Each refusal says why.
 *
 * The paints are read from the make-ready board's copy (Compliance's tables) with the server's own
 * client, only after editor() has checked the person. Decisions are written with their own session,
 * so the database's rules (Edit on Tubs and unit paints) hold too, and every write is read back.
 */

import { revalidatePath } from 'next/cache';
import type { Result } from '@/lib/actions';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { isHiddenText } from '@/lib/permissions/redact';
import { tableReader } from '@/lib/permissions/pay-reader';
import { logEvent } from '@/lib/payroll-notify';
import { loadPaint, assignList, SETTING_PAINTERS, type PaintJob } from '@/lib/appwork-paint';
import { isPaintConcern, paintIncludedText, paintRef, UNIT_TYPE_LABEL, UNIT_TYPES, type UnitType } from '@/lib/appwork-paint-core';


async function editor(runId: string, also: Array<[string, Need]> = []) {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  const id = u?.user?.id ?? null;
  const refused = await refusalAll(sb, [['payroll.runs', 'view'], ['payroll.runs.tubs', 'edit'], ...also]);
  if (refused) return { sb, db: null as any, id, error: refused };
  const { data: run } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { sb, db: null as any, id, error: 'No such run.' };
  if (run.status === 'closed') return { sb, db: null as any, id, error: 'This run is closed: its unit paints can no longer change.' };
  // Checked above: the board's copy, the settings and the rates are read with the server's client.
  return { sb, db: supabaseAdmin() ?? sb, id, error: null as string | null };
}

const paths = (runId: string) => {
  revalidatePath(`/payroll/runs/${runId}`);
  revalidatePath(`/payroll/runs/${runId}/paint`);
};

async function jobOf(db: any, runId: string, itemId: number) {
  const view = await loadPaint(db, runId);
  return { view, job: view?.jobs.find((j) => j.itemId === Number(itemId)) ?? null };
}

/** Write a decision with the person's own session and read it back: a write the database refuses says nothing. */
async function write(sb: any, row: Record<string, unknown>) {
  const { data: took, error } = await sb.from('appwork_paint_jobs').upsert(row, { onConflict: 'item_id' }).select('item_id');
  if (error) return error.message;
  return took?.length ? null : 'The decision could not be saved. Nothing was changed; refresh the page and try again.';
}

const keys = (j: PaintJob) => ({ item_id: j.itemId, card_id: j.cardId, aw_property_id: j.awPropertyId });

/** A unit the portal matched by AppWork's own property and unit is kept on the AppWork unit list once paid. */
async function keepUnitMatch(db: any, j: PaintJob) {
  if (!j.unit.byPortal || !j.unit.code || j.awUnitId == null) return;
  await db.from('appwork_rm_units').upsert({ aw_property_id: j.awPropertyId, aw_unit_id: j.awUnitId, aw_property_name: j.propertyName,
    aw_unit_number: j.unitNumber, unit_code: j.unit.code, confirmed_by: null, confirmed_at: new Date().toISOString() },
  { onConflict: 'aw_property_id,aw_unit_id' });
}

function cannotInclude(j: PaintJob): string | null {
  if (j.status === 'elsewhere_run') return `${j.statusText}. Leave it out there first if it belongs here.`;
  if (j.toAccept > 0) return `Accept ${j.toAccept === 1 ? 'the alert' : `each of the ${j.toAccept} alerts`} on this paint first, if you want to pay it anyway.`;
  return j.blocker;
}

async function include(sb: any, db: any, runId: string, id: string | null, j: PaintJob) {
  const fail = await write(sb, { ...keys(j), run_id: runId, decision: 'include', note: null, unit_type: j.type, coats: j.coats,
    decided_by: id, decided_at: new Date().toISOString() });
  if (!fail) await keepUnitMatch(db, j);
  return fail;
}

/** Pay this paint in this run and bill its owner. */
export async function includePaint(runId: string, itemId: number): Promise<Result> {
  const { sb, db, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const { job } = await jobOf(db, runId, itemId);
  if (!job) return { ok: false, error: 'That paint is not in this run’s window, or is already paid.' };
  const why = cannotInclude(job);
  if (why) return { ok: false, error: why };
  const fail = await include(sb, db, runId, id, job);
  if (fail) return { ok: false, error: fail };
  // What it bills, never what the painter is paid: the history is read by people who may not see pay.
  await logEvent(sb, runId, id, 'tubs', 'paint_included', paintIncludedText({ unitNumber: job.unitNumber, type: job.type!, coats: job.coats, bill: job.price.bill! }, itemId));
  paths(runId);
  return { ok: true, message: `The paint at ${job.unitNumber} is in this run.` };
}

/** Include every paint with nothing flagged, in one go. */
export async function includeReadyPaints(runId: string): Promise<Result> {
  const { sb, db, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const view = await loadPaint(db, runId);
  const ready = (view?.jobs ?? []).filter((j) => j.status === 'open' && !j.flags.length && !j.blocker);
  if (!ready.length) return { ok: false, error: 'Nothing is ready on its own: every paint left has something to look at first.' };
  const skipped: string[] = [];
  for (const j of ready) {
    const fail = await include(sb, db, runId, id, j);
    if (fail) skipped.push(`${j.unitNumber}: ${fail}`);
  }
  const n = ready.length - skipped.length;
  await logEvent(sb, runId, id, 'tubs', 'paint_included', `Included ${n} unit paint${n === 1 ? '' : 's'} with nothing flagged`);
  paths(runId);
  return skipped.length ? { ok: false, error: `${n} included. Not included: ${skipped.join(' ')}` } : { ok: true, message: `${n} paint${n === 1 ? '' : 's'} included.` };
}

/** Leave a paint for the next run, mark it paid outside the portal, or decline it; the reason goes to the run's history. */
export async function leavePaint(runId: string, itemId: number, how: 'exclude' | 'paid_elsewhere' | 'decline', note: string): Promise<Result> {
  const { sb, db, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  if (!['exclude', 'paid_elsewhere', 'decline'].includes(how)) return { ok: false, error: 'Pick leave out, paid already or decline.' };
  let why = String(note ?? '').trim();
  if (isHiddenText(why)) return { ok: false, error: 'Type the reason yourself: a hidden note cannot be saved as it.' };
  if (why.length > 500) return { ok: false, error: 'That note is too long: keep it under 500 characters.' };
  /* "Not a unit paint" (owner, Dec 9 2026): the reason is optional; without one the history says just that. */
  if (!why && how === 'decline') why = 'Not a unit paint.';
  if (!why) return { ok: false, error: how === 'exclude' ? 'Say why it is left for the next run.' : how === 'decline'
    ? 'Say why it is declined — for example, the same paint as another task — so nobody wonders later.' : 'Say how it was paid, so nobody pays it again.' };
  const { job } = await jobOf(db, runId, itemId);
  if (!job) return { ok: false, error: 'That paint is not in this run’s window, or is already paid.' };
  if (job.status === 'elsewhere_run') return { ok: false, error: `${job.statusText}. Change it there.` };
  const fail = await write(sb, { ...keys(job), run_id: runId, decision: how, note: why, decided_by: id, decided_at: new Date().toISOString() });
  if (fail) return { ok: false, error: fail };
  await logEvent(sb, runId, id, 'tubs', how === 'exclude' ? 'paint_left_out' : how === 'decline' ? 'paint_declined' : 'paint_paid_elsewhere',
    `${how === 'exclude' ? 'Left out' : how === 'decline' ? 'Marked not a unit paint' : 'Marked paid outside the portal'}: unit paint ${job.unitNumber} (${paintRef(itemId)}). ${why}`, { typed: [why] });
  paths(runId);
  return { ok: true, message: how === 'exclude' ? 'Left for the next run.' : how === 'decline' ? 'Marked not a unit paint: it is off the list and will not be paid or billed.' : 'Marked as paid outside the portal.' };
}

/** Accept one concern and say to pay anyway, or take the acceptance back. */
export async function acceptPaintFlag(runId: string, itemId: number, key: string, accept = true): Promise<Result> {
  const { sb, db, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  if (!isPaintConcern(String(key ?? ''))) return { ok: false, error: 'That alert does not need accepting.' };
  const { job } = await jobOf(db, runId, itemId);
  if (!job) return { ok: false, error: 'That paint is not in this run’s window, or is already paid.' };
  if (job.status === 'included') return { ok: false, error: 'It is paid in this run already: undo that first to change what was accepted.' };
  if (job.status === 'elsewhere_run') return { ok: false, error: `${job.statusText}. Change it there.` };
  const flag = job.flags.find((f) => f.key === key);
  if (!flag) return { ok: false, error: 'That alert is no longer on this paint. Refresh the page.' };
  const { data: row } = await sb.from('appwork_paint_jobs').select('item_id, accepted_flags').eq('item_id', itemId).maybeSingle();
  const kept: any[] = (Array.isArray(row?.accepted_flags) ? row!.accepted_flags : []).filter((a: any) => a?.key !== key);
  const next = accept ? [...kept, { key, by: id, at: new Date().toISOString() }] : kept;
  const fail = await write(sb, { ...keys(job), accepted_flags: next, ...(row ? {} : { run_id: runId }) });
  if (fail) return { ok: false, error: fail };
  await logEvent(sb, runId, id, 'tubs', accept ? 'paint_flag_accepted' : 'paint_flag_withdrawn',
    `${accept ? 'Accepted, to pay anyway' : 'Took back the acceptance'}: unit paint ${job.unitNumber} (${paintRef(itemId)}). ${flag.plain ?? flag.text}`);
  paths(runId);
  return { ok: true, message: accept ? 'Accepted.' : 'Taken back: it has to be accepted again before paying.' };
}

/** Undo a decision: the paint is open again. */
export async function reopenPaint(runId: string, itemId: number): Promise<Result> {
  const { sb, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  const { data: j } = await sb.from('appwork_paint_jobs').select('run_id, decision').eq('item_id', itemId).maybeSingle();
  if (!j?.decision) return { ok: true, message: 'It was not decided.' };
  if (j.run_id !== runId && j.decision !== 'paid_elsewhere' && j.decision !== 'decline') return { ok: false, error: 'It was decided in another run: change it there.' };
  const { data: took, error: e } = await sb.from('appwork_paint_jobs').update({ run_id: runId, decision: null, note: null, decided_by: id, decided_at: new Date().toISOString() })
    .eq('item_id', itemId).select('item_id');
  if (e) return { ok: false, error: e.message };
  if (!took?.length) return { ok: false, error: 'It could not be opened again. Refresh the page and try again.' };
  await logEvent(sb, runId, id, 'tubs', 'paint_reopened', `Unit paint ${paintRef(itemId)} is open again`);
  paths(runId);
  return { ok: true, message: 'Open again.' };
}

/** Set the unit type and coats by hand, where the task does not say them or says them wrong. */
export async function setPaintType(runId: string, itemId: number, type: UnitType, coats: number): Promise<Result> {
  const { sb, db, id, error } = await editor(runId);
  if (error) return { ok: false, error };
  if (!UNIT_TYPES.includes(type)) return { ok: false, error: 'Pick studio, 1, 2 or 3 bedroom.' };
  const c = Number(coats);
  if (c !== 1 && c !== 2) return { ok: false, error: 'Pick one coat or two.' };
  const { job } = await jobOf(db, runId, itemId);
  if (!job) return { ok: false, error: 'That paint is not in this run’s window, or is already paid.' };
  if (job.status === 'included' || job.status === 'elsewhere_run') return { ok: false, error: 'It is included in a run: undo that first.' };
  const fail = await write(sb, { ...keys(job), unit_type: type, coats: c, ...(job.decision ? {} : { run_id: runId }), decided_by: id, decided_at: new Date().toISOString() });
  if (fail) return { ok: false, error: fail };
  await logEvent(sb, runId, id, 'tubs', 'paint_type', `Unit paint ${paintRef(itemId)}: set to ${UNIT_TYPE_LABEL[type].toLowerCase()}, ${c === 2 ? 'two coats' : 'one coat'}`);
  paths(runId);
  return { ok: true, message: 'Saved.' };
}

/** Say which of the portal's units an AppWork unit is (the AppWork unit list is Payroll setup's, shared with the tubs). */
export async function confirmPaintUnit(runId: string, itemId: number, code: string): Promise<Result> {
  const { sb, db, id, error } = await editor(runId, [['payroll.setup', 'edit']]);
  if (error) return { ok: false, error };
  const c = String(code ?? '').trim();
  if (!c) return { ok: false, error: 'Type the unit’s code as the portal has it, for example 30-C6.' };
  const { job } = await jobOf(db, runId, itemId);
  if (!job || job.awUnitId == null) return { ok: false, error: 'That paint’s AppWork unit is not known. Refresh the page.' };
  const { data: u } = await (await tableReader(sb, 'payroll_units')).db.from('payroll_units').select('code, short_name, active')
    .eq('code_norm', c.toLowerCase()).maybeSingle();
  if (!u) return { ok: false, error: `There is no unit “${c}” on the codes and units list. Look it up under Setup → Codes & units.` };
  if (!u.active) return { ok: false, error: `${u.code} is switched off on the codes and units list.` };
  if (!u.short_name) return { ok: false, error: `${u.code} is not against a property, so it cannot be billed.` };
  const { data: took, error: e } = await sb.from('appwork_rm_units').upsert({ aw_property_id: job.awPropertyId, aw_unit_id: job.awUnitId,
    aw_property_name: job.propertyName, aw_unit_number: job.unitNumber, unit_code: u.code, confirmed_by: id, confirmed_at: new Date().toISOString() },
  { onConflict: 'aw_property_id,aw_unit_id' }).select('aw_unit_id');
  if (e) return { ok: false, error: e.message };
  if (!took?.length) return { ok: false, error: 'The match could not be saved. Refresh the page and try again.' };
  await logEvent(sb, runId, id, 'tubs', 'paint_unit', `AppWork unit matched to ${u.code} (${u.short_name})`);
  paths(runId);
  return { ok: true, message: `Matched to ${u.code}.` };
}

/**
 * Choose who the painters are, from AppWork's assign list, with each one's Fingercheck number (for
 * the check of their pay against the paints included). Who is paid by the job is a setup choice, so
 * it needs Edit on Payroll setup too.
 */
export async function setPainters(runId: string, chosen: Array<{ kind: string; id: number; fcNumber?: string | null }>): Promise<Result> {
  const { sb, db, id, error } = await editor(runId, [['payroll.setup', 'edit']]);
  if (error) return { ok: false, error };
  const people = await assignList(db);
  const list: any[] = [];
  for (const c of Array.isArray(chosen) ? chosen.slice(0, 10) : []) {
    const p = people.find((x) => x.kind === c?.kind && x.id === Number(c?.id));
    if (!p) return { ok: false, error: 'One of those is no longer on AppWork’s assign list. Refresh the page.' };
    const fc = String(c.fcNumber ?? '').trim();
    if (fc && !/^\d{1,8}$/.test(fc)) return { ok: false, error: `A Fingercheck number is digits only (${p.name}).` };
    list.push({ kind: p.kind, id: p.id, name: p.name, fcNumber: fc || null });
  }
  /* A painter with paints in this run stays: taken off, their paints would leave the page while the
     run still paid and billed them. */
  const view = await loadPaint(db, runId);
  const dropped = (view?.painters ?? []).filter((p) => !list.some((x) => x.kind === p.kind && x.id === p.id));
  const still = dropped.find((p) => view!.jobs.some((j) => j.status === 'included' && j.painter === p.name));
  if (still) return { ok: false, error: `${still.name} has paints in this run. Undo those first, then take them off.` };
  /* payroll_settings is written with the server's client after the checks above, as the tubs' pull
     writes its own rows; read back so a write that did not take is said. */
  const { data: took, error: e } = await db.from('payroll_settings').upsert({ key: SETTING_PAINTERS, value: JSON.stringify(list), updated_at: new Date().toISOString() },
    { onConflict: 'key' }).select('key');
  if (e) return { ok: false, error: e.message };
  if (!took?.length) return { ok: false, error: 'The painters could not be saved. Refresh the page and try again.' };
  await logEvent(sb, runId, id, 'tubs', 'paint_painters', list.length ? `Painters set: ${list.map((p) => p.name).join(', ')}` : 'Painters cleared: no unit paints are read');
  paths(runId);
  return { ok: true, message: list.length ? `${list.length} painter${list.length === 1 ? '' : 's'} saved.` : 'No painters: no unit paints are read.' };
}
