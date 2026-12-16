'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAll } from '@/lib/permissions/server';
import { pullFingercheckForRun } from '@/lib/fingercheck-pull';
import { fileEditRefusal, payReader } from '@/lib/permissions/pay-reader';
import { pullSummary } from '@/lib/fingercheck-classify';
import { logEvent } from '@/lib/payroll-notify';
import { keptNote, keptNoteBy, noteTooLong } from '@/lib/permissions/redact';
import { fmtMoney } from '@/components/ui/format';

import type { Result } from '@/lib/actions'; // the portal's one action answer

async function who(sb: any) {
  const { data: me } = await sb.auth.getUser();
  return { userId: (me?.user?.id as string) ?? null };
}

/**
 * Pull the run's period from Fingercheck now. A permission of its own (Pull from
 * Fingercheck): it is the one action in the portal that reaches out to Fingercheck on
 * someone's say-so.
 * Reads only — the client underneath cannot write.
 */
export async function pullFromFingercheck(runId: string): Promise<Result> {
  const sb = await supabaseServer();
  const me = await who(sb);
  const refused = await refusalAll(sb, [['payroll.runs', 'edit'], ['payroll.pull_fingercheck', 'allow']]);
  if (refused) return { ok: false, error: refused };

  /* The pull reads the run's earlier snapshots and stores the new one; for someone who may not
     read the pay snapshots themselves, that is done for them once the checks above pass.
     Nothing it reads is handed back but counts and dates. */
  const { db } = await payReader(sb);
  const r = await pullFingercheckForRun(db, runId, { trigger: 'button', userId: me.userId });
  if (!r.ok) return { ok: false, error: r.error };

  revalidatePath(`/payroll/runs/${runId}`);
  const failed = r.errors.length ? ` ${r.errors.length} call(s) did not answer: ${r.errors.join('; ')}.` : '';
  const c = r.classification;
  if (!c.checksCount) {
    return { ok: true, message: pullSummary({ pulled_at: r.pulledAt, checks_count: 0, check_date: r.expectedDate,
      check_date_source: r.expectedDate ? 'upcoming' : null, searched_from: r.searched.from,
      searched_to: r.searched.to }, null) + failed };
  }
  return { ok: true, message:
    r.mode === 'actual'
      ? `Pulled. The checks for ${r.checkDate} are processed, so the run is on actual figures.${failed}`
    : r.mode === 'preview'
      ? `Pulled. Fingercheck returned ${c.checksCount} checks not yet processed — the run shows `
        + `exact preview figures. Process the payroll and pull again to close it.${failed}`
    : r.mode === 'mixed'
      ? `Pulled, but ${c.processedChecks} checks are processed and ${c.previewChecks} are not. `
        + `Nothing is summed until they agree — pull again once processing finishes.${failed}`
    : `Pulled. No checks yet${r.checkDate ? ` for ${r.checkDate}` : ''}, so the run is an estimate.${failed}` };
}

/** Choose where the run's figures come from. The other source is kept, not deleted. */
export async function setRunInputSource(runId: string, source: 'api' | 'upload'): Promise<Result> {
  const sb = await supabaseServer();
  const me = await who(sb);
  const refused = await refusal(sb, 'payroll.runs', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_runs').update({ input_source: source }).eq('id', runId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: source === 'api'
    ? 'The run now reads from Fingercheck. Uploaded files are kept and can be switched back to.'
    : 'The run now reads the uploaded files. Fingercheck snapshots are kept.' };
}

/** Mark an exception as looked at, with a note. Keyed on the Fingercheck record. */
export async function reviewException(runId: string, rule: string, recordKey: string,
  note: string | null, reviewed: boolean): Promise<Result> {
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  const sb = await supabaseServer();
  const me = await who(sb);
  /* The same rule as the database: seeing the exceptions, and either answering them or
     accepting answers. */
  const refused = await refusal(sb, 'payroll.exceptions', 'view')
    ?? (await refusal(sb, 'payroll.answer_exceptions', 'allow') && await refusal(sb, 'payroll.accept_answers', 'allow'));
  if (refused) return { ok: false, error: refused };
  /* The answers carry the flags' words, which can say pay, so the database lets someone read
     them with their own session only if they hold every pay figure — and an upsert or a delete
     that cannot read the row silently does nothing. For anyone else it is written for them,
     after the checks above, and checked to have taken. */
  const { db } = await payReader(sb, 'payroll.exceptions');
  const where = (q: any) => q.eq('run_id', runId).eq('rule', rule).eq('record_key', recordKey);
  if (!reviewed) {
    const { error } = await where(db.from('payroll_exception_reviews').delete());
    if (error) return { ok: false, error: error.message };
    const { data: left } = await where(db.from('payroll_exception_reviews').select('rule')).maybeSingle();
    if (left) return { ok: false, error: 'The review could not be taken off. Nothing was changed.' };
  } else {
    /* A note shown as "Note hidden" that comes back as the marker is the stored one: kept, with
       its author (`reviewed_by` is who wrote the note; the reviewer is shown only her own). */
    const { data: prior } = await where(db.from('payroll_exception_reviews').select('note, reviewed_by')).maybeSingle();
    const { data: took, error } = await db.from('payroll_exception_reviews').upsert({
      run_id: runId, rule, record_key: recordKey, note: keptNote(note, prior?.note), status: 'ok',
      reviewed_by: keptNoteBy(note, prior?.note, prior?.reviewed_by, me.userId), reviewed_at: new Date().toISOString(),
    }, { onConflict: 'run_id,rule,record_key' }).select('rule');
    if (error) return { ok: false, error: error.message };
    if (!took?.length) return { ok: false, error: 'The review was not saved. Nothing was changed.' };
  }
  // No re-render here: the mark is already on screen, and the page refreshes behind it.
  return { ok: true, message: reviewed ? 'Marked as reviewed.' : 'Review taken off.' };
}

/**
 * The Preview check register, downloaded from Fingercheck's Preview step. Read
 * here, checked against its own totals row, and kept with the run: until the
 * checks are processed it is where the run's exact figures come from.
 */
export async function uploadPreviewRegister(runId: string, base64: string, fileName: string): Promise<Result> {
  const sb = await supabaseServer();
  const me = await who(sb);
  const refused = await refusal(sb, 'payroll.runs', 'edit');
  if (refused) return { ok: false, error: refused };
  // The register sets everyone's gross, net, employer tax and deductions: Edit on each of them.
  const locked = await fileEditRefusal(sb, 'preview_register');
  if (locked) return { ok: false, error: locked };
  const { data: run } = await sb.from('payroll_runs').select('status, run_type, input_source').eq('id', runId).maybeSingle();
  if (!run) return { ok: false, error: 'No such run.' };
  if (run.status === 'closed') return { ok: false, error: 'This run is closed.' };
  if (run.run_type !== 'regular' || run.input_source !== 'api') {
    return { ok: false, error: 'The Preview register is for a contractors & payroll run on the Fingercheck API.' };
  }

  const { readXlsRows } = await import('@/lib/xls-read');
  const { readSheetBytes } = await import('@/lib/sheet-file');
  const { parseRegister, registerTies } = await import('@/lib/preview-register');
  const { readRegisterLines, registerFromLines, keepLines } = await import('@/lib/register-lines');
  const { createHash } = await import('node:crypto');
  const bytes = Buffer.from(base64, 'base64');

  // The register is all pay, so its table is readable only by people who see all pay, and an
  // upsert must read the row it replaces. Edit on Pay runs and on every figure the register
  // sets was checked above; someone who may change those figures without seeing every other
  // pay figure has the write made for them by the server.
  const writer = (await payReader(sb)).db;

  let rows: any[];
  let totals: any;
  let gridRows: number;
  let lineCount = 0;
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    /* The Payroll Preview Register PDF is the whole register on its own (owner, Nov 24 2026: one report,
       not two): every check's gross, taxes, deductions and net, and each person's line items, all held to
       the report's own totals to the cent (lib/register-lines) or refused. */
    let read;
    try { read = await readRegisterLines(new Uint8Array(bytes)); }
    catch (e: any) { return { ok: false, error: `That PDF could not be read (${e?.message ?? 'unknown error'}).` }; }
    if (read.problems.length) {
      return { ok: false, error: `The register was not loaded: ${read.problems.slice(0, 3).join(' ')}`
        + `${read.problems.length > 3 ? ` (and ${read.problems.length - 3} more)` : ''}` };
    }
    ({ rows, totals } = registerFromLines(read));
    lineCount = read.people.reduce((t, p) => t + p.lines.length, 0);
    totals = { ...totals, lines: { fileName: fileName || null, at: new Date().toISOString(), by: me.userId, people: read.people.length } };
    gridRows = lineCount;
  } else {
    let sheet: (string | number | null)[][];
    try {
      // The Check Register comes as a legacy .xls; an .xlsx or .csv saved from it reads too.
      sheet = bytes.readUInt32LE(0) === 0xe011cfd0 ? readXlsRows(bytes) : readSheetBytes(bytes).rows;
    } catch (e: any) {
      return { ok: false, error: e?.message ?? 'That file could not be read.' };
    }
    const parsed = parseRegister(sheet);
    if (parsed.problems.length || !parsed.rows.length) return { ok: false, error: parsed.problems[0] ?? 'No checks found in that file.' };
    /* Line items loaded earlier from the PDF stay with each person whose gross is unchanged to the cent;
       anyone else's are dropped, as they no longer describe this register. */
    const { data: prior } = await writer.from('payroll_run_inputs').select('rows, control')
      .eq('run_id', runId).eq('source', 'preview_register').maybeSingle();
    const kept = keepLines((prior?.rows ?? []) as any[], parsed.rows);
    rows = kept.rows;
    totals = kept.count && prior?.control?.lines ? { ...parsed.totals, lines: prior.control.lines } : parsed.totals;
    gridRows = sheet.length;
  }
  const ties = registerTies(rows, totals);

  const { error } = await writer.from('payroll_run_inputs').upsert({
    run_id: runId, source: 'preview_register', rows, row_count: rows.length, file_name: fileName || null,
    excluded: [], control: totals, grid_rows: gridRows, file_bytes: bytes.length,
    file_sha256: createHash('sha256').update(bytes).digest('hex'), file_b64: base64,
    imported_at: new Date().toISOString(), imported_by: me.userId,
  }, { onConflict: 'run_id,source' });
  if (error) return { ok: false, error: error.message };
  await logEvent(sb, runId, me.userId, 'register', 'register',
    `Loaded the Preview register ${fileName || ''}: ${rows.length} checks${lineCount ? ` and ${lineCount} line items` : ''}, `
      + `${ties.ok ? 'ties to its totals' : 'does NOT tie to its totals'}`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `${rows.length} checks read${lineCount ? ` with ${lineCount} line items` : ''}: gross ${fmtMoney(ties.gross)}, employer tax `
    + `${fmtMoney(ties.er)}${ties.ok ? ' — they add up to the register’s totals.' : ' — they do NOT add up to the register’s totals.'}` };
}

export async function clearPreviewRegister(runId: string): Promise<Result> {
  const sb = await supabaseServer();
  const me = await who(sb);
  const refused = await refusal(sb, 'payroll.runs', 'edit');
  if (refused) return { ok: false, error: refused };
  /* Taking the register off changes everyone's gross, net, employer tax and deductions back to
     the estimate: Edit on each of them, as the upload asks (fourth leak review). */
  const locked = await fileEditRefusal(sb, 'preview_register');
  if (locked) return { ok: false, error: locked };
  // The register is all pay: for anyone who can't see all of it the server removes it, after
  // the edit check above, and the delete is checked because a refused one reports no error.
  const db = (await payReader(sb)).db;
  const { error } = await db.from('payroll_run_inputs').delete().eq('run_id', runId).eq('source', 'preview_register');
  if (error) return { ok: false, error: error.message };
  const { count } = await db.from('payroll_run_inputs').select('run_id', { count: 'exact', head: true })
    .eq('run_id', runId).eq('source', 'preview_register');
  if (count) return { ok: false, error: 'The Preview register could not be taken off. Nothing was changed.' };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: 'The Preview register is taken off; the run is back on the estimate.' };
}
