'use server';

/**
 * The MyCTSavings export, uploaded on every run at Payroll Entry.
 *
 * The file is read on the server in memory: only the kept columns are stored
 * (lib/ctsavings-export). The browser never gets anything back from the file
 * but names, participant IDs, statuses and rates — never an SSN, a date of
 * birth, an address, an email or a phone.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAll } from '@/lib/permissions/server';
import { toStored, proposeMatch, fullName, type Participant } from '@/lib/ctsavings-export';
import { logEvent } from '@/lib/payroll-notify';
import { payReader } from '@/lib/permissions/pay-reader';
import { can, F } from '@/lib/permissions/redact';

import type { Result } from '@/lib/actions'; // the portal's one action answer

async function me(sb: any) {
  const { data: u } = await sb.auth.getUser();
  return { id: (u?.user?.id as string) ?? null };
}

const STATUS: Record<string, string> = { Active: 'enrolled', Pending: 'enrolled', 'Opted Out': 'opted_out', Ineligible: 'not_eligible',
  Terminated: 'not_eligible' };

async function latestEmployees(sb: any) {
  const { data: snap } = await sb.from('payroll_fc_snapshots').select('employees:data->employees')
    .order('pulled_at', { ascending: false }).limit(1).maybeSingle();
  return (((snap as any)?.employees ?? []) as any[]).map((e) => ({ id: String(e.EmployeeID),
    number: String(e.EmployeeNumber ?? ''), lastFirst: String(e.LastFirst ?? '').trim() }));
}

/**
 * The roster, brought up to an upload: a new dated row for each matched
 * participant whose status, rate or entry date changed. History is kept.
 *
 * Changing the roster is confirming MyCTSavings and setting each person's rate, so it needs
 * both, checked here: `refused` says why nothing was written. The rows are written with the
 * client the caller read them with (the service client for someone who may not read the
 * roster back themselves), after those checks, and counted as they come back — an insert
 * that did not take is not reported as a change.
 */
async function applyToRoster(sb: any, upload: { id: string; uploaded_at: string; rows: Participant[] }, userId: string | null,
  readDb: any = sb): Promise<{ written: number; refused: string | null; error?: string }> {
  const refused = await refusalAll(sb, [['payroll.people', 'view'], ['payroll.confirm_ctsavings', 'allow'],
    [F.ctsPct, 'edit']]);
  if (refused) return { written: 0, refused };
  const [{ data: matches }, { data: roster }, employees] = await Promise.all([
    sb.from('payroll_ctsavings_matches').select('*'),
    /* The roster is readable with one's own session only with its rates; read with the client
       the caller was given for them (lib/permissions/pay-reader), or every participant would
       look new and be written again. Only compared here, never passed on. */
    readDb.from('payroll_ctsavings_roster').select('employee_id, status, contribution_pct, entry_date, raw_status, entered_at, effective_date')
      .order('entered_at', { ascending: false }),
    latestEmployees(readDb),
  ]);
  /* Matched as everywhere else: External Payroll ID first, then a confirmed name. */
  const { matchParticipants } = await import('@/lib/ctsavings-crosscheck');
  const matched = matchParticipants(upload.rows, employees.map((e) => ({ id: e.id, number: e.number, name: e.lastFirst,
    tax: '', hireDate: null, terminationDate: null, position: '' })),
    new Map((matches ?? []).map((m: any) => [String(m.participant_id), String(m.employee_id)])));
  const empOf = new Map(employees.map((e) => [e.id, e]));
  const latest = new Map<string, any>();
  for (const r of roster ?? []) if (!latest.has(String(r.employee_id))) latest.set(String(r.employee_id), r);
  const rows: any[] = [];
  for (const { participant: p, employeeId } of matched) {
    const e = employeeId ? empOf.get(employeeId) : null;
    if (!e) continue;
    const m = { employee_id: e.id, employee_number: e.number, employee_name: e.lastFirst };
    const cur = latest.get(String(m.employee_id));
    const pct = p.status === 'Active' ? p.ratePct : null;
    if (cur && cur.raw_status === p.status && Number(cur.contribution_pct ?? -1) === Number(pct ?? -1)
      && (cur.entry_date ?? null) === (p.entryDate ?? null)) continue;
    rows.push({ employee_id: m.employee_id, employee_number: m.employee_number, employee_name: m.employee_name,
      status: STATUS[p.status] ?? 'not_eligible', raw_status: p.status, contribution_pct: pct, flat_amount: null,
      effective_date: upload.uploaded_at.slice(0, 10), entry_date: p.entryDate, participant_id: p.id,
      upload_id: upload.id, source: 'upload', entered_by: userId,
      note: `From the MyCTSavings export of ${upload.uploaded_at.slice(0, 10)}` });
  }
  if (!rows.length) return { written: 0, refused: null };
  const { data: took, error } = await readDb.from('payroll_ctsavings_roster').insert(rows).select('employee_id');
  if (error) return { written: 0, refused: null, error: error.message };
  return { written: (took ?? []).length, refused: null,
    ...((took ?? []).length < rows.length ? { error: `${rows.length - (took ?? []).length} of ${rows.length} roster changes did not take.` } : {}) };
}

/** Step 4: the participant export for this run. */
export async function uploadCtsavingsExport(runId: string, base64: string, fileName: string): Promise<Result> {
  const sb = await supabaseServer();
  const u = await me(sb);
  // The upload is kept on the run.
  const refused = await refusal(sb, 'payroll.runs', 'edit');
  if (refused) return { ok: false, error: refused };
  /* The file sets everyone's MyCTSavings rate (the roster's contribution %) and so the deduction
     each check takes: uploading it is changing them, as with any file that sets pay
     (lib/permissions/pay-reader fileEditRefusal). */
  for (const k of [F.deductions, F.ctsPct]) {
    const why = await refusal(sb, k, 'edit');
    if (why) return { ok: false, error: `${why} This file sets those figures, so someone who can change them has to upload it.` };
  }
  const { data: run } = await sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { ok: false, error: 'No such run.' };
  if (run.status === 'closed') return { ok: false, error: 'This run is closed.' };

  let stored: ReturnType<typeof toStored>;
  try {
    stored = toStored(Buffer.from(base64, 'base64').toString('utf8'));
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'That file could not be read.' };
  }
  if (!stored.row_count) return { ok: false, error: 'No participants found in that file.' };

  /* Written with their own session, as ever; read back for them, since someone who may not
     read the uploads whole (they carry everyone's rate) can still keep one on the run. */
  const reader = await payReader(sb);
  const { error } = await sb.from('payroll_ctsavings_uploads').insert({ run_id: runId, uploaded_by: u.id,
    file_name: fileName ? fileName.replace(/[^\w .()-]/g, '').slice(0, 120) : null, row_count: stored.row_count,
    rows: stored.rows, redacted_csv: stored.redacted_csv });
  const { data: up } = error ? { data: null } : await reader.db.from('payroll_ctsavings_uploads').select('id, uploaded_at, rows')
    .eq('run_id', runId).order('uploaded_at', { ascending: false }).limit(1).maybeSingle();
  if (error || !up) return { ok: false, error: error?.message ?? 'The export could not be kept.' };

  const roster = await applyToRoster(sb, up as any, u.id, reader.db);
  const changed = roster.written;
  const { loadCrossCheck } = await import('@/lib/ctsavings-load');
  const { crossCheckText } = await import('@/lib/ctsavings-crosscheck');
  const cross = await loadCrossCheck(reader.db, runId);
  const s = cross.summary;
  const counts = ['Active', 'Opted Out', 'Ineligible', 'Terminated']
    .map((st) => [st, stored.participants.filter((p) => p.status === st).length] as const).filter(([, n]) => n);
  const text = `Loaded the MyCTSavings export: ${stored.row_count} participants (${counts.map(([st, n]) => `${n} ${st.toLowerCase()}`).join(', ')}); `
    + `${s.byPayrollId} matched by External Payroll ID, ${s.byConfirmedName} by confirmed name`
    + `${s.proposals ? `, ${s.proposals} to confirm` : ''}, ${s.notInFingercheck} not in Fingercheck`
    + `${changed ? `; ${changed} roster change${changed === 1 ? '' : 's'}` : ''}`;
  await logEvent(sb, runId, u.id, 'entry', 'ctsavings', text);
  /* The to-dos go out as one list, once per upload. */
  const { notify } = await import('@/lib/payroll-notify');
  await notify(sb, 'notify_ctsavings_upload', 'MyCTSavings: what to change after this upload',
    `${text}.\n\n${crossCheckText(cross.lines)}`, `/payroll/runs/${runId}?step=entry`, { runId, event: `cts_upload:${up.id}` });
  revalidatePath(`/payroll/runs/${runId}`);
  revalidatePath('/payroll/setup');
  const adds = cross.lines.filter((l) => l.blocks).length;
  return { ok: true, message: `${text}.${adds ? ` ${adds} to add to MyCTSavings.` : ''}`
    + (roster.refused ? ` The roster was not brought up to it: ${roster.refused}` : '')
    + (roster.error ? ` The roster: ${roster.error}` : '')
    + (stored.problems.length ? ` ${stored.problems.length} row(s) to look at: ${stored.problems.slice(0, 2).join(' ')}` : '') };
}

/** The latest upload's participants, each with its confirmed match or a proposal. Names only. */
export async function ctsavingsMatches() {
  const sb = await supabaseServer();
  /* The uploads and the pull are read for whoever may see the roster; each participant's
     rate is kept only for someone who may see contribution rates. */
  const reader = await payReader(sb, 'payroll.people');
  if (reader.refused) return { uploadedAt: null, employees: [], participants: [], rateHidden: true };
  const showRate = can(reader.perms, 'ctsPct');
  const [{ data: up }, { data: matches }, employees] = await Promise.all([
    reader.db.from('payroll_ctsavings_uploads').select('id, uploaded_at, rows, run_id').order('uploaded_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_ctsavings_matches').select('*'),
    latestEmployees(reader.db),
  ]);
  const { matchParticipants } = await import('@/lib/ctsavings-crosscheck');
  const matched = matchParticipants((up?.rows ?? []) as Participant[], employees.map((e) => ({ id: e.id, number: e.number,
    name: e.lastFirst, tax: '', hireDate: null, terminationDate: null, position: '' })),
    new Map((matches ?? []).map((m: any) => [String(m.participant_id), String(m.employee_id)])));
  const nameOf = new Map(employees.map((e) => [e.id, e.lastFirst]));
  return {
    rateHidden: !showRate,
    uploadedAt: up?.uploaded_at ?? null,
    employees: employees.map((e) => ({ id: e.id, name: e.lastFirst, number: e.number })).sort((a, b) => a.name.localeCompare(b.name)),
    participants: matched.map((m) => ({ id: m.participant.id, name: fullName(m.participant), status: m.participant.status,
      ratePct: showRate ? m.participant.ratePct : null, externalId: m.participant.externalId ?? null, how: m.how,
      match: m.employeeId ? { id: m.employeeId, name: nameOf.get(m.employeeId) ?? m.employeeId } : null,
      proposal: m.proposal })),
  };
}

/** An admin confirms participant → Fingercheck employee, once; it is remembered by Participant ID. */
export async function confirmCtsavingsMatches(pairs: { participantId: string; employeeId: string }[]): Promise<Result> {
  const sb = await supabaseServer();
  const u = await me(sb);
  const refused = await refusalAll(sb, [['payroll.people', 'view'], ['payroll.confirm_ctsavings', 'allow']]);
  if (refused) return { ok: false, error: refused };
  if (!pairs.length) return { ok: false, error: 'Nothing to confirm.' };
  const { db } = await payReader(sb, 'payroll.people');
  const employees = await latestEmployees(db);
  const { data: up } = await db.from('payroll_ctsavings_uploads').select('id, uploaded_at, rows, run_id')
    .order('uploaded_at', { ascending: false }).limit(1).maybeSingle();
  const parts = new Map<string, Participant>(((up?.rows ?? []) as Participant[]).map((p) => [p.id, p]));
  const rows = [];
  for (const pr of pairs) {
    const e = employees.find((x) => x.id === pr.employeeId);
    const p = parts.get(pr.participantId);
    if (!e || !p) return { ok: false, error: 'Pick a participant from the latest export and someone from the latest Fingercheck pull.' };
    rows.push({ participant_id: p.id, employee_id: e.id, employee_number: e.number, employee_name: e.lastFirst,
      participant_name: fullName(p), confirmed_by: u.id, confirmed_at: new Date().toISOString() });
  }
  const { error } = await sb.from('payroll_ctsavings_matches').upsert(rows, { onConflict: 'participant_id' });
  if (error) return { ok: false, error: error.message };
  const roster = up ? await applyToRoster(sb, up as any, u.id, db) : { written: 0, refused: null as string | null, error: undefined as string | undefined };
  const changed = roster.written;
  if (up?.run_id) await logEvent(sb, up.run_id, u.id, 'entry', 'ctsavings',
    `Confirmed ${rows.length} MyCTSavings match${rows.length === 1 ? '' : 'es'}: ${rows.map((r) => `${r.participant_name} = ${r.employee_name}`).slice(0, 6).join('; ')}${rows.length > 6 ? '…' : ''}`);
  revalidatePath('/payroll/setup');
  return { ok: true, message: `${rows.length} confirmed${changed ? `; the roster took ${changed} change${changed === 1 ? '' : 's'}` : ''}.`
    + (roster.refused ? ` The roster was not changed: ${roster.refused}` : '') + (roster.error ? ` The roster: ${roster.error}` : '') };
}
