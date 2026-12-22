'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAll } from '@/lib/permissions/server';
import { F, dropFields, inputFields, isGasRow, isHiddenText, noteTooLong, type FieldName } from '@/lib/permissions/redact';
import { rowAt, rowEditValue } from '@/lib/permissions/row-id';
import { fileEditRefusal, payReader, tableReader } from '@/lib/permissions/pay-reader';
import { parseImport, SOURCES, type ImportSource } from '@/lib/payroll-import';
import { readSheetBytes } from '@/lib/sheet-file';
import { classifyChecks, mayFinalise } from '@/lib/fingercheck-classify';
import { officeKey } from '@/lib/payroll-engine';
import { dropApplies, editApplies, pinCorrections, readRowEdit, rowIdentity } from '@/lib/payroll';

// The portal's one action answer (lib/actions.ts), passed on for the pages that import it from here.
import type { Result } from '@/lib/actions';
export type { Result };
const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });

export async function createRun(runType: string, periodId: string): Promise<Result> {
  const sb = await supabaseServer();
  // Nobody opens a real run by hand (they open by themselves): this starts a test run, its own action.
  const may = await refusalAll(sb, [['payroll.runs', 'edit'], ['payroll.test_runs', 'allow']]);
  if (may) return { ok: false, error: may };
  const { data: { user } } = await sb.auth.getUser();

  const { data: existing } = await sb.from('payroll_runs')
    .select('id').eq('run_type', runType).eq('period_id', periodId).maybeSingle();
  if (existing) return { ok: false, error: 'That period already has a run. Open it instead.' };

  const { error } = await sb.from('payroll_runs')
    .insert({ run_type: runType, period_id: periodId, created_by: user?.id ?? null });
  if (error) return fail(error);

  revalidatePath('/payroll/runs');
  return { ok: true, message: 'Run opened.' };
}

export async function importInto(
  runId: string, source: ImportSource, base64: string, fileName?: string,
): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  /* The file sets the pay figures its source carries — a contractor file the rates, a
     commission file what was paid — and is written by the server for someone who may not read
     them back, so Edit on each of those fields is checked here, as a correction's would be. */
  const locked = await fileEditRefusal(sb, source);
  if (locked) return { ok: false, error: locked };
  const { data: run } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { ok: false, error: 'No such run.' };
  if (run.status === 'closed') {
    return { ok: false, error: 'This run is closed. Re-open it before changing what it reads.' };
  }

  const bytes = Buffer.from(base64, 'base64');
  let grid: string[][];
  try {
    grid = readSheetBytes(bytes).rows;
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'That file could not be read.' };
  }
  const { rows, excluded, control, gridRows } = parseImport(source, grid);
  if (!rows.length) {
    return { ok: false,
      error: `Nothing in that file looked like ${SOURCES[source].file}. The first column `
           + `should be "${SOURCES[source].columns[0]}".` };
  }

  /* Corrections are kept by a row's place in the file. Before the file is replaced, each one is
     pinned to what the row it was made against read, so it never lands on a different row of the
     new file (a left-out renewal once took a stranger's place this way). */
  const { stale, pinError } = await pinBeforeReplace(sb, runId, source, rows);
  if (pinError) return { ok: false, error: pinError };

  const { data: { user } } = await sb.auth.getUser();
  // Run inputs carry pay, so only people who see all pay can read them back, which an upsert
  // needs. Edit on Pay runs was checked above; for anyone else the server makes the write.
  const writer = (await payReader(sb)).db;
  const { error } = await writer.from('payroll_run_inputs').upsert({
    run_id: runId, source, rows, row_count: rows.length, file_name: fileName ?? null,
    excluded, control, grid_rows: gridRows,
    file_bytes: bytes.length,
    file_sha256: createHash('sha256').update(bytes).digest('hex'),
    imported_at: new Date().toISOString(), imported_by: user?.id ?? null,
  }, { onConflict: 'run_id,source' });
  if (error) return fail(error);

  revalidatePath(`/payroll/runs/${runId}`);
  const left = excluded.length ? `, ${excluded.length} left out` : '';
  const loose = stale ? ` ${stale === 1 ? 'One correction' : `${stale} corrections`} made on the earlier file no longer `
    + `match${stale === 1 ? 'es' : ''} a row and ${stale === 1 ? 'is' : 'are'} not applied: see Source rows.` : '';
  return { ok: true, message: `${rows.length} rows read${left}.${loose}` };
}

/**
 * Pins the run's corrections for a source to the rows they were made against, before the file is
 * replaced, and says how many of them no longer match a row of the new file.
 */
async function pinBeforeReplace(sb: any, runId: string, source: string, newRows: any[]):
  Promise<{ stale: number; pinError: string | null }> {
  const { db } = await payReader(sb);
  const [{ data: old }, { data: adj, error }] = await Promise.all([
    db.from('payroll_run_inputs').select('rows').eq('run_id', runId).eq('source', source).maybeSingle(),
    (await tableReader(sb, 'payroll_run_adjustments')).db.from('payroll_run_adjustments')
      .select('kind, key, value').eq('run_id', runId).in('kind', ['row_drop', 'row_edit']),
  ]);
  if (error) return { stale: 0, pinError: `The run's corrections could not be read (${error.message}). Nothing was loaded.` };
  const all = (adj ?? []) as { kind: string; key: string; value: string | null }[];
  const pins = pinCorrections(all, source, ((old?.rows ?? []) as any[]));
  const writer = (await tableReader(sb, 'payroll_run_adjustments')).db;
  for (const p of pins) {
    const { error: e } = await writer.from('payroll_run_adjustments').update({ value: p.value })
      .eq('run_id', runId).eq('kind', p.kind).eq('key', p.key);
    if (e) return { stale: 0, pinError: `A correction could not be pinned to its row (${e.message}). Nothing was loaded.` };
  }
  const now = new Map(all.map((a) => [`${a.kind}|${a.key}`, a.value]));
  for (const p of pins) now.set(`${p.kind}|${p.key}`, p.value);
  let stale = 0;
  for (const [k, value] of now) {
    const [kind, src, idx] = k.split('|');
    if (src !== source || !value) continue;
    const row = rowAt(newRows, idx);
    const applies = kind === 'row_drop' ? dropApplies(row, value)
      : (() => { try { return !!row && editApplies(row, readRowEdit(value).was); } catch { return false; } })();
    if (!applies) stale += 1;
  }
  return { stale, pinError: null };
}

/** A closed run is what was paid and posted: nothing about it changes until it is opened again. */
async function closedRefusal(sb: any, runId: string): Promise<string | null> {
  const { data: run, error } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (error) return error.message;
  if (!run) return 'No such run.';
  return run.status === 'closed' ? 'This run is closed. Open it again first if something really has to change.' : null;
}

/**
 * The MyCTSavings export has to be on the run before it goes on: an upload for this
 * run, or an admin's recorded override of Step 4. Returns why not, or null.
 */
async function ctsavingsMissing(sb: any, runId: string): Promise<string | null> {
  const [{ data: up, error }, { data: g }] = await Promise.all([
    sb.from('payroll_ctsavings_uploads').select('id').eq('run_id', runId).limit(1),
    sb.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle(),
  ]);
  // `sb` is the pay reader's client (setRunStatus): the guide holds typed notes, read for them.
  if (error) return `Could not check for the MyCTSavings export (${error.message}).`;
  if (up?.length || g?.state?.steps?.entry?.override) return null;
  return 'The MyCTSavings export has not been uploaded for this run (Step 4). Upload it first — '
    + 'or an admin can pass Step 4 with a reason.';
}

/* `override`: a Rent Manager flag on a commission line looked at and let stand, with the reason. */
const ADJUSTMENT_KINDS = new Set(['rent_amount', 'note', 'split', 'code_map', 'row_edit', 'row_drop', 'override']);

export async function clearImport(runId: string, source: ImportSource): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  /* Taking a file off changes every pay figure it set, as much as loading one does: the same Edit
     on each of them as the upload asks (fourth leak review: this asked only Edit on Pay runs). */
  const locked = await fileEditRefusal(sb, source);
  if (locked) return { ok: false, error: locked };
  const refused = await closedRefusal(sb, runId);
  if (refused) return { ok: false, error: refused };
  // Run inputs are readable (and so deletable) with the person's own session only by people
  // who see all pay; for anyone else the server removes it, after the edit check above. A
  // delete the database refuses reports no error, so check it took before saying so.
  const db = (await payReader(sb)).db;
  const { error } = await db.from('payroll_run_inputs')
    .delete().eq('run_id', runId).eq('source', source);
  if (error) return fail(error);
  const { count } = await db.from('payroll_run_inputs').select('run_id', { count: 'exact', head: true })
    .eq('run_id', runId).eq('source', source);
  if (count) return { ok: false, error: 'The import could not be removed. Nothing was changed.' };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: 'Cleared.' };
}

/** A judgement call on one row: a rent amount, a note, a split, a property. */
/**
 * A correction may not change a figure the person may not change — a rate, someone's pay,
 * a commission — whether they can see it or not. Whatever is already corrected in such a
 * field is kept as it was, so editing the hours on a row never undoes a rate someone else
 * set; changing one of those figures is refused, naming it.
 */
async function guardRowEdit(sb: any, runId: string, key: string, value: string | null):
  Promise<{ value: string | null } | { error: string }> {
  const source = String(key).split('|')[0];
  const cols = Object.entries(inputFields(source));
  if (!cols.length) return { value };
  const read = (v: string | null | undefined) => {
    if (!v) return { set: {} as Record<string, any>, was: undefined as Record<string, any> | undefined };
    try {
      const p = JSON.parse(v);
      return p && typeof p === 'object' && p.set ? { set: { ...p.set }, was: p.was ? { ...p.was } : undefined }
        : { set: { ...(p ?? {}) }, was: undefined };
    } catch { return { set: {}, was: undefined }; }
  };
  // Corrections hold rates and pay: read for someone who may not read them back themselves.
  const { data: cur } = await (await tableReader(sb, 'payroll_run_adjustments')).db.from('payroll_run_adjustments').select('value')
    .eq('run_id', runId).eq('kind', 'row_edit').eq('key', key).maybeSingle();
  const before = read(cur?.value ?? null);
  const next = read(value);
  /* A contractor's gas punch carries the gas money in its rate (redact hides it with gas pay),
     so changing that row's rate is changing gas pay as well as a rate. Whether the row is gas
     is read from the correction itself, else from the row as the run reads it. */
  let gasRow: boolean | null = null;
  const isGas = async () => {
    if (gasRow != null) return gasRow;
    const item = next.set.item ?? before.set.item ?? before.was?.item;
    if (item !== undefined) return (gasRow = isGasRow({ item }));
    const { computeRunFull } = await import('@/lib/payroll-run-compute');
    const full = await computeRunFull((await payReader(sb)).db, runId);
    const rows = ((full?.forView ?? []) as any[]).find((x) => x.source === source)?.rows ?? [];
    const idx = String(key).split('|')[1];
    const row = rows.find((r: any) => String(r?.rowKey) === idx) ?? rows[Number(idx)] ?? null;
    // A row that cannot be found is treated as gas: the check is the stricter one.
    return (gasRow = row ? isGasRow(row) : true);
  };
  let touched = false;
  for (const [col, colFields] of cols) {
    let refused: string | null = null;
    const fields: FieldName[] = source === 'contractor' && col === 'rate'
      && (Object.prototype.hasOwnProperty.call(next.set, col) || Object.prototype.hasOwnProperty.call(before.set, col))
      && await isGas() ? [...colFields, 'gas'] : colFields;
    for (const f of fields) { refused = await refusal(sb, F[f], 'edit'); if (refused) break; }
    if (!refused) continue;
    const had = Object.prototype.hasOwnProperty.call(before.set, col);
    const has = Object.prototype.hasOwnProperty.call(next.set, col);
    if (has && (!had || String(next.set[col] ?? '') !== String(before.set[col] ?? ''))) return { error: refused };
    if (had) {
      next.set[col] = before.set[col];
      if (before.was && col in before.was) next.was = { ...(next.was ?? {}), [col]: before.was[col] };
      touched = true;
    }
  }
  if (!touched) return { value };
  return { value: JSON.stringify(next.was ? { set: next.set, was: next.was } : next.set) };
}

/**
 * Leaving a row out changes the pay on it as surely as editing it does (a contractor's punch,
 * its gas): it needs Edit on every pay column of the row, as a change to them would. A row
 * that cannot be found is treated as a gas punch: the check is the stricter one.
 */
async function guardRowDrop(sb: any, runId: string, key: string): Promise<string | null> {
  const [source, idx] = String(key).split('|');
  let row: any = null;
  if (source === 'contractor') {
    const { computeRunFull } = await import('@/lib/payroll-run-compute');
    const full = await computeRunFull((await payReader(sb)).db, runId);
    const rows = ((full?.forView ?? []) as any[]).find((x) => x.source === source)?.rows ?? [];
    row = rows.find((r: any) => String(r?.rowKey) === idx) ?? rows[Number(idx)] ?? null;
  }
  for (const f of dropFields(source, row ?? (source === 'contractor' ? null : {}))) {
    const why = await refusal(sb, F[f], 'edit');
    if (why) return `${why} Leaving this row out (or putting it back) changes that pay.`;
  }
  return null;
}

export async function setAdjustment(
  runId: string, kind: string, key: string, value: string | null,
): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  if (!ADJUSTMENT_KINDS.has(kind)) return { ok: false, error: 'Not a kind of correction.' };
  const refused = await closedRefusal(sb, runId);
  if (refused) return { ok: false, error: refused };

  /* A note is shown as "Note hidden" to anyone without every pay figure: one that comes back
     still holding the marker would save it over what was typed. */
  const typedKind = kind === 'note' || kind === 'override';
  if (typedKind && typeof value === 'string' && value.trim().length > 1000) {
    return { ok: false, error: 'That note is too long: keep it under 1,000 characters.' };
  }
  if (typedKind && value && isHiddenText(value)) {
    return { ok: false, error: 'This note is hidden from you, so it was not changed. Clear it and type a new one to replace it.' };
  }
  if (kind === 'row_drop') {
    const why = await guardRowDrop(sb, runId, key);
    if (why) return { ok: false, error: why };
  }
  if (kind === 'row_edit') {
    const guarded = await guardRowEdit(sb, runId, key, value);
    if ('error' in guarded) return { ok: false, error: guarded.error };
    value = guarded.value;
  }

  /* Reading one code as another only helps if the other one exists — otherwise
     it just moves the problem along one step. */
  if (kind === 'code_map' && value && value.trim()) {
    /* The units are readable with one's own session only with all pay; read as the run reads
       them (lib/permissions/pay-reader), after the Pay runs check. Only whether it exists is used. */
    const { data: unit } = await (await payReader(sb)).db.from('payroll_units')
      .select('code, rm_unit, short_name')
      .eq('code_norm', value.trim().toLowerCase()).eq('active', true).maybeSingle();
    if (!unit) {
      return { ok: false,
        error: `There is no code “${value.trim()}”. Look it up under Setup, Codes & units — `
             + 'or add it there if it is genuinely new.' };
    }
    if (!unit.short_name) {
      return { ok: false,
        error: `“${value.trim()}” exists but is not against a property, so it cannot be `
             + 'billed either.' };
    }
  }
  /* The corrections are readable only by people who see all pay, and an upsert or a delete
     has to see the row it replaces. Edit on Pay runs (and, for a row edit, on each figure it
     changes) was checked above; for anyone else the server makes the write. */
  const writer = (await tableReader(sb, 'payroll_run_adjustments')).db;
  if (value === null || value.trim() === '') {
    const { error } = await writer.from('payroll_run_adjustments')
      .delete().eq('run_id', runId).eq('kind', kind).eq('key', key);
    if (error) return fail(error);
  } else {
    const { error } = await writer.from('payroll_run_adjustments').upsert(
      { run_id: runId, kind, key, value: value.trim(), updated_at: new Date().toISOString() },
      { onConflict: 'run_id,kind,key' });
    if (error) return fail(error);
  }
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: 'Saved.' };
}

/**
 * A contractor's register gap marked as on-call requests, or the mark taken off (owner, Nov 23 2026).
 * Fingercheck's API gives no expense requests, so the office says what the gap is. The amount is the
 * gap as the portal works it out now, never typed: if the register changes, the mark no longer
 * explains it. Once the payroll is processed the run holds it to the on-call on that person's checks.
 */
export async function markRegisterOnCall(runId: string, number: string, mark: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  // The mark is about a contractor's pay: it is for someone who may see it.
  const pay = await refusal(sb, F.contractor, 'view');
  if (pay) return { ok: false, error: pay };
  const refused = await closedRefusal(sb, runId);
  if (refused) return { ok: false, error: refused };
  const key = String(number ?? '').trim();
  if (!key) return { ok: false, error: 'No employee chosen.' };
  const writer = (await tableReader(sb, 'payroll_run_adjustments')).db;
  const { logEvent } = await import('@/lib/payroll-notify');
  const { data: { user } } = await sb.auth.getUser();
  if (!mark) {
    await writer.from('payroll_run_adjustments').delete().eq('run_id', runId).eq('kind', 'on_call').eq('key', key);
    const { data: left } = await writer.from('payroll_run_adjustments').select('id').eq('run_id', runId).eq('kind', 'on_call').eq('key', key);
    if (left?.length) return { ok: false, error: 'The mark was not taken off. Nothing was changed.' };
    await logEvent(sb, runId, user?.id ?? null, 'register', 'on_call', `On-call mark taken off for employee ${key}`);
    revalidatePath(`/payroll/runs/${runId}`);
    return { ok: true, message: 'Mark taken off: the gap holds the register step again.' };
  }
  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const full = await computeRunFull((await payReader(sb)).db, runId);
  const reg = full?.fc?.register;
  if (!reg?.used) return { ok: false, error: 'There is no Preview register in use on this run to mark.' };
  const num = (x: unknown) => String(x ?? '').trim().replace(/^0+(?=\d)/, '');
  const d = (reg.contractorDiffs ?? []).find((x: any) => num(x.number) === num(key));
  if (!d || Math.abs(d.difference) <= 0.05) return { ok: false, error: 'That contractor’s register pay matches their punches: there is nothing to mark.' };
  const cents = Math.round(d.difference * 100);
  if (cents < 0) return { ok: false, error: 'The register pays less than the punches: that is not on-call. Find the hours not being paid.' };
  const { error } = await writer.from('payroll_run_adjustments').upsert(
    { run_id: runId, kind: 'on_call', key, value: JSON.stringify({ cents, by: user?.id ?? null, at: new Date().toISOString() }),
      updated_at: new Date().toISOString() }, { onConflict: 'run_id,kind,key' });
  if (error) return { ok: false, error: error.message };
  await logEvent(sb, runId, user?.id ?? null, 'register', 'on_call',
    `Marked as on-call requests: ${d.name}, $${(cents / 100).toFixed(2)} (checked against the processed checks)`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Marked as on-call: $${(cents / 100).toFixed(2)}. It is checked against ${d.name}’s on-call once the payroll is processed.` };
}

/**
 * A contractor's register gap accepted as it is, with a reason (owner, Nov 24 2026: "add the accept
 * option"): pay Nova gives and does not bill, such as a bonus, or hours held for a later payroll. The gap is
 * kept as the portal worked it out, never typed; it stops holding the register step only while the gap is
 * still that amount to the cent. Taking it back puts the gap back on the step.
 */
export async function acceptRegisterGap(runId: string, number: string, accept: boolean, reason?: string | null): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  // It is about a contractor's pay: for someone who may see it.
  const pay = await refusal(sb, F.contractor, 'view');
  if (pay) return { ok: false, error: pay };
  const refused = await closedRefusal(sb, runId);
  if (refused) return { ok: false, error: refused };
  const key = String(number ?? '').trim();
  if (!key) return { ok: false, error: 'No employee chosen.' };
  const writer = (await tableReader(sb, 'payroll_run_adjustments')).db;
  const { logEvent } = await import('@/lib/payroll-notify');
  const { noteTooLong } = await import('@/lib/permissions/redact');
  const { data: { user } } = await sb.auth.getUser();
  if (!accept) {
    await writer.from('payroll_run_adjustments').delete().eq('run_id', runId).eq('kind', 'register_accept').eq('key', key);
    const { data: left } = await writer.from('payroll_run_adjustments').select('id').eq('run_id', runId).eq('kind', 'register_accept').eq('key', key);
    if (left?.length) return { ok: false, error: 'It was not taken back. Nothing was changed.' };
    await logEvent(sb, runId, user?.id ?? null, 'register', 'register_accept', `Acceptance taken back for employee ${key}`);
    revalidatePath(`/payroll/runs/${runId}`);
    return { ok: true, message: 'Taken back: the gap holds the register step again.' };
  }
  const why = String(reason ?? '').trim();
  if (!why) return { ok: false, error: 'Say why it is right as it is (for example: "a $300 bonus Nova pays, not billed").' };
  { const long = noteTooLong(why); if (long) return { ok: false, error: long }; }
  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const full = await computeRunFull((await payReader(sb)).db, runId);
  const reg = full?.fc?.register;
  if (!reg?.used) return { ok: false, error: 'There is no Preview register in use on this run.' };
  const num = (x: unknown) => String(x ?? '').trim().replace(/^0+(?=\d)/, '');
  const d = (reg.contractorDiffs ?? []).find((x: any) => num(x.number) === num(key));
  if (!d || Math.abs(d.difference) <= 0.05) return { ok: false, error: 'That contractor’s register pay matches their punches: there is nothing to accept.' };
  const cents = Math.round(d.difference * 100);
  const { error } = await writer.from('payroll_run_adjustments').upsert(
    { run_id: runId, kind: 'register_accept', key, value: JSON.stringify({ cents, by: user?.id ?? null, at: new Date().toISOString(), reason: why }),
      updated_at: new Date().toISOString() }, { onConflict: 'run_id,kind,key' });
  if (error) return { ok: false, error: error.message };
  await logEvent(sb, runId, user?.id ?? null, 'register', 'register_accept',
    `Accepted as it is, not billed: ${d.name}, $${(cents / 100).toFixed(2)} — ${why}`, { typed: [why] });
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Accepted: ${d.name}’s $${(Math.abs(cents) / 100).toFixed(2)} no longer holds the register step.` };
}

/**
 * Who pays for a contractor's hours at Nova's own office (owner, Dec 22 2026): never the owner of the
 * property the office is in by default. A person says what the work was, and either the unit whose owner
 * is billed or that it was work for Nova, billed to nobody. `lines` are the engine's officeKey, one per
 * person and day. `decision` null takes the decision back, and the hours hold the run again.
 */
export async function decideOfficeHours(runId: string, lines: string[],
  decision: { billAs: string | null; note: string } | null): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  const refused = await closedRefusal(sb, runId);
  if (refused) return { ok: false, error: refused };
  const keys = [...new Set((lines ?? []).map(String))];
  if (!keys.length) return { ok: false, error: 'Choose at least one day.' };

  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const reader = await payReader(sb);
  const full = await computeRunFull(reader.db, runId);
  const office = new Map<string, any>(((full?.result?.lines ?? []) as any[]).filter((l) => l.office).map((l) => [officeKey(l), l]));
  if (keys.some((k) => !office.has(k))) {
    return { ok: false, error: 'Some of those hours are no longer at Nova’s office on this run. Reload the page and look again.' };
  }
  const writer = (await tableReader(sb, 'payroll_run_adjustments')).db;
  const { logEvent } = await import('@/lib/payroll-notify');
  const { data: { user } } = await sb.auth.getUser();
  const said = [...new Set(keys.map((k) => office.get(k).employee))].join('; ') + `, ${keys.length} day${keys.length === 1 ? '' : 's'}`;

  if (!decision) {
    const mine = () => writer.from('payroll_run_adjustments');
    const { error } = await mine().delete().eq('run_id', runId).eq('kind', 'office_unit').in('key', keys);
    if (error) return fail(error);
    const { data: left } = await mine().select('id').eq('run_id', runId).eq('kind', 'office_unit').in('key', keys);
    if (left?.length) return { ok: false, error: 'The decision was not taken back. Nothing was changed.' };
    await logEvent(sb, runId, user?.id ?? null, 'review', 'office_unit', `Decision on office hours taken back: ${said}`);
    revalidatePath(`/payroll/runs/${runId}`);
    return { ok: true, message: 'Taken back: the hours hold the run until they are decided.' };
  }

  const note = String(decision.note ?? '').trim();
  if (!note) return { ok: false, error: 'Say what the work was.' };
  if (isHiddenText(note)) return { ok: false, error: 'This note is hidden from you. Clear it and type a new one.' };
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  let billAs: string | null = null;
  if (decision.billAs !== null) {
    const typed = String(decision.billAs).trim();
    if (!typed) return { ok: false, error: 'Type the code of the unit whose owner pays.' };
    const { data: unit } = await reader.db.from('payroll_units').select('code, short_name, is_office')
      .eq('code_norm', typed.toLowerCase()).eq('active', true).maybeSingle();
    if (!unit) return { ok: false, error: `There is no code “${typed}”. Look it up on Payroll setup → Properties & codes.` };
    if (unit.is_office) return { ok: false, error: `“${unit.code}” is Nova’s own office. Choose the unit the work was for.` };
    if (!unit.short_name) return { ok: false, error: `“${unit.code}” is not against a property, so there is no owner to bill.` };
    billAs = unit.code;
  }
  const at = new Date().toISOString();
  const { error } = await writer.from('payroll_run_adjustments').upsert(keys.map((key) => ({ run_id: runId, kind: 'office_unit', key,
    value: JSON.stringify({ billAs, note, by: user?.id ?? null, at }), updated_at: at })), { onConflict: 'run_id,kind,key' });
  if (error) return fail(error);
  await logEvent(sb, runId, user?.id ?? null, 'review', 'office_unit',
    `Office hours decided, ${billAs ? `billed as ${billAs}` : 'Nova’s own cost, billed to nobody'}: ${said} — ${note}`, { typed: [note] });
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: billAs ? `Billed as ${billAs}.` : 'Kept as Nova’s own cost: nobody is billed.' };
}

export async function setRunStatus(runId: string, status: 'open' | 'closed'): Promise<Result> {
  const sb = await supabaseServer();
  // Closing (or reopening) is its own permission; the database's trigger refuses it too.
  const may = await refusalAll(sb, [['payroll.runs', 'edit'], ['payroll.close_run', 'allow']]);
  if (may) return { ok: false, error: may };

  /* A run on Fingercheck closes only on processed checks. A preview can still
     change in Fingercheck, an estimate is an estimate, and a mix of the two is
     not a payroll at all — none of them is what was paid. */
  /* The checks are read for the person when they may not read the pay snapshots themselves:
     only the mode is taken from them. */
  const { db } = await payReader(sb);
  if (status === 'closed') {
    const { data: run } = await sb.from('payroll_runs')
      .select('input_source, run_type').eq('id', runId).maybeSingle();
    if (run?.input_source === 'api' && run.run_type === 'regular') {
      const { data: snap } = await db.from('payroll_fc_snapshots').select('mode, data')
        .eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle();
      const mode = snap ? classifyChecks(snap.data ?? {}, snap.mode).mode : null;
      const gate = mayFinalise(run, mode);
      if (!gate.ok) return { ok: false, error: gate.reason ?? 'Not ready to close.' };
      const cts = await ctsavingsMissing(db, runId);
      if (cts) return { ok: false, error: cts };
    }
  }

  const { error } = await sb.from('payroll_runs').update({
    status, closed_at: status === 'closed' ? new Date().toISOString() : null,
  }).eq('id', runId);
  if (error) return fail(error);
  let next = '';
  if (status === 'closed') {
    const { openNextRun } = await import('@/lib/payroll-next-run');
    const { data: { user } } = await sb.auth.getUser();
    /* The periods (and a run's embedded period) are readable with one's own session only with
       all pay: the next run is found and opened with the reader's client, after the checks above. */
    next = await openNextRun(db, runId, user?.id ?? null, db);
  }
  revalidatePath(`/payroll/runs/${runId}`);
  revalidatePath('/payroll/runs');
  return { ok: true,
    message: status === 'closed' ? `Run closed.${next ? ` ${next}` : ''}` : 'Run re-opened — its figures can change again.' };
}

export async function deleteRun(runId: string): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit'], ['payroll.delete_run', 'allow']]);
  if (may) return { ok: false, error: may };
  const refused = await closedRefusal(sb, runId);
  if (refused) return { ok: false, error: refused };
  /* What went to Rent Manager stays on record: the run is the only account of it here. */
  const { data: sent, error: eS } = await sb.from('payroll_rm_postings').select('id')
    .eq('run_id', runId).in('status', ['posted', 'posting', 'unknown']).limit(1);
  if (eS) return fail(eS);
  if (sent?.length) {
    return { ok: false, error: 'This run has documents in Rent Manager, so it cannot be deleted.' };
  }
  // A delete the database refuses returns no error, so look at what came back.
  const { data: gone, error } = await sb.from('payroll_runs').delete().eq('id', runId).select('id');
  if (error) return fail(error);
  if (!gone?.length) return { ok: false, error: 'The run was not deleted. Nothing was changed.' };
  revalidatePath('/payroll/runs');
  return { ok: true, message: 'Run deleted.' };
}

/* ------------------------------------------- correcting an imported row */

/**
 * Change one field on one imported row, without touching the file it came from.
 *
 * `was` records what the row said at the time. A correction is kept with the run
 * and outlives the file, so it has to prove it is still correcting what it was
 * written against: if the row no longer reads that way — the file was loaded
 * again, the rows moved, or the correction was never meant for this row — the
 * calculation leaves it alone rather than quietly rewriting a figure nobody
 * asked it to.
 */
export async function editImportedRow(
  runId: string, source: string, index: number | string, patch: Record<string, any>,
  /** The row's `__id` as the page was sent it (lib/permissions/row-id). An older page sent the row itself. */
  shown?: string | Record<string, any> | null,
): Promise<Result> {
  const key = `${source}|${index}`;
  const clean = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined));

  if (!Object.keys(clean).length) {
    return setAdjustment(runId, 'row_edit', key, null);
  }
  // A field shown hidden (an amount, or a note hidden whole), sent back as it was shown, would save the marker.
  if (Object.values(clean).some((v) => isHiddenText(v))) {
    return { ok: false, error: 'This field holds something hidden from you, so it was not changed. Clear it and type the new value.' };
  }
  // Same 1,000-character cap as every other typed payroll note, so no note can grow without limit.
  const long = noteTooLong(typeof clean.note === 'string' ? clean.note : null);
  if (long) return { ok: false, error: long };
  /* What the row read is taken from the server's own copy, never from the page: the page may have
     been sent the row stripped (a masked note, a Hidden rate), and a correction recorded against
     that would never apply. The page's id says which row it was shown. */
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const full = await computeRunFull((await payReader(sb)).db, runId);
  const rows = ((full?.forView ?? []) as any[]).find((x) => x.source === source)?.rows ?? [];
  const id = typeof shown === 'string' ? shown : typeof shown?.__id === 'string' ? shown.__id : null;
  const built = rowEditValue(rowAt(rows, index), id, clean);
  if ('error' in built) return { ok: false, error: built.error };
  return setAdjustment(runId, 'row_edit', key, built.value);
}


/**
 * Leave a row out of the run entirely. The file keeps it; the calculation does not.
 * What the row read is recorded from the server's own copy, so loading the file again can
 * never leave a different row out in its place (lib/payroll readRowDrop).
 */
export async function dropImportedRow(
  runId: string, source: string, index: number | string, drop: boolean,
): Promise<Result> {
  if (!drop) return setAdjustment(runId, 'row_drop', `${source}|${index}`, null);
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const full = await computeRunFull((await payReader(sb)).db, runId);
  const rows = ((full?.forView ?? []) as any[]).find((x) => x.source === source)?.rows ?? [];
  const row = rowAt(rows, index);
  if (!row) return { ok: false, error: 'That row is not in the file any more. Reload the page and try again.' };
  return setAdjustment(runId, 'row_drop', `${source}|${index}`, JSON.stringify({ was: rowIdentity(row) }));
}
