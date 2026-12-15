'use server';

/**
 * Adding, changing and deleting a punch in Fingercheck from the time card in the portal (owner,
 * Nov 23 2026: "if we anyway have to go into Fingercheck to make changes, what's the point").
 *
 * Who: the time-card reviewer on a run sent to her email, or someone allowed "Change punches in
 * Fingercheck" (payroll.edit_punches, which needs Edit on Pay runs). Where: only a person on the run,
 * only a day of its pay period, never on a closed run, and an existing punch only if Fingercheck
 * still has it on that person's card. How, every time:
 *   1. the change is written to payroll_punch_edits (asked),
 *   2. sent to Fingercheck (lib/fingercheck-write, switched off unless FINGERCHECK_ENABLE_WRITES),
 *   3. the answer recorded (done / failed),
 *   4. the person's punches read again from Fingercheck and the change looked for (verified).
 * The reviewer holds nothing on the payroll tables, so the log is written with the service client
 * after these checks, as her answers are.
 */

import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, REVIEWER } from '@/lib/permissions/server';
import { livePunches, runPerson, sentToReviewer } from '@/lib/payroll-timecard-load';
import { toPunch, type TcPunch } from '@/lib/payroll-timecard';
import { changeSeen, inputFromPunch, logged, punchBody, punchProblem, type PunchInput } from '@/lib/payroll-punch';
import { fingercheckWritesEnabled, writePunch, type PunchWrite } from '@/lib/fingercheck-write';

import type { Result } from '@/lib/actions';
/** The portal's one action answer, with whether Fingercheck shows the change on reading it back. */
export type PunchResult = (Extract<Result, { ok: true }> & { message: string; verified: boolean }) | Extract<Result, { ok: false }>;

/** May this person change punches on this run? null if so, else why not. */
async function editRefusal(sb: any, admin: any, runId: string): Promise<string | null> {
  const allowed = await refusal(sb, 'payroll.edit_punches', 'allow');
  if (!allowed) return null;
  if (await refusal(sb, REVIEWER, 'allow')) return allowed;
  const { data: { user } } = await sb.auth.getUser();
  return (await sentToReviewer(admin, runId, user?.email)) ? null : 'This run has not been sent to you for review.';
}

export async function savePunch(runId: string, employeeId: string, input: PunchInput, punchId: string | null): Promise<PunchResult> {
  return change(runId, employeeId, punchId ? 'edit' : 'add', input, punchId);
}

export async function deletePunch(runId: string, employeeId: string, punchId: string): Promise<PunchResult> {
  return change(runId, employeeId, 'delete', null, punchId);
}

async function change(runId: string, employeeId: string, kind: PunchWrite, input: PunchInput | null, punchId: string | null): Promise<PunchResult> {
  const sb = await supabaseServer();
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal is missing its service setting, so punches cannot be changed here. Make the change in Fingercheck, and tell whoever looks after the portal.' };
  const refused = await editRefusal(sb, admin, runId);
  if (refused) return { ok: false, error: refused };
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, error: 'Not signed in.' };
  if (!fingercheckWritesEnabled()) {
    return { ok: false, error: 'Changing punches from the portal is switched off. Make the change on the time card in Fingercheck itself.' };
  }

  const rp = await runPerson(admin, runId, employeeId);
  if (rp.ok === false) return { ok: false, error: rp.error };
  if (rp.status === 'closed') return { ok: false, error: 'This run is closed, so its punches are not changed from the portal.' };
  const { start, end, employee } = rp;
  if (!employee.number) return { ok: false, error: 'Fingercheck has no Employee Number for this person, so the punch cannot be sent. Add it to the person in Fingercheck, or make the change there.' };
  if (input) {
    const problem = punchProblem(input, { start, end });
    if (problem) return { ok: false, error: problem };
  }

  /* A punch being changed or deleted must still be on this person's card in Fingercheck, read now: the
     id comes from the page, and the page may be old or not this person's. */
  let before: TcPunch | null = null;
  if (kind !== 'add') {
    const now = (await livePunches(employee.number, start, end, 10_000));
    if (!now.rows) return { ok: false, error: `The punch could not be checked against Fingercheck: ${now.why}. Try again in a moment.` };
    before = (now.rows.map(toPunch).filter(Boolean) as TcPunch[]).find((p) => p.id && p.id === punchId) ?? null;
    if (!before) return { ok: false, error: 'That punch is no longer on Fingercheck’s card. Open the time card again.' };
  }
  const workDate = input?.date ?? before!.date;

  // 1. Written down before anything is sent.
  const { data: row, error: logError } = await admin.from('payroll_punch_edits').insert({
    run_id: runId, employee_id: employee.id, employee_number: employee.number, action: kind, punch_id: punchId,
    work_date: workDate, before: before ? logged(inputFromPunch(before)) : null, after: logged(input),
    status: 'asked', requested_by: user.id,
  }).select('id').single();
  if (logError || !row) return { ok: false, error: 'The change could not be recorded, so it was not sent to Fingercheck. Try again in a moment.' };
  const finish = (patch: Record<string, unknown>) =>
    admin.from('payroll_punch_edits').update({ ...patch, finished_at: new Date().toISOString() }).eq('id', row.id);

  // 2–3. Sent, and Fingercheck's answer kept.
  const body = kind === 'delete' ? punchBody(employee.number, inputFromPunch(before!), punchId)
    : punchBody(employee.number, input!, kind === 'edit' ? punchId : null);
  const sent = await writePunch(kind, body);
  if (!sent.ok) {
    await finish({ status: 'failed', response_status: sent.status, error: sent.text });
    const why = (sent.text || 'no reason given').replace(/[.\s]+$/, '');
    /* What Fingercheck said, then what to do: nothing changed on the card. */
    return { ok: false, error: `Fingercheck did not take the change, so nothing changed on the card: ${why.slice(0, 200)}. `
      + 'Check the time and the job, then try again, or make the change in Fingercheck.' };
  }

  // 4. Read back: is the change on Fingercheck's card?
  let after = await livePunches(employee.number, start, end, 10_000);
  const seen = () => (after.rows ? changeSeen(kind, after.rows.map(toPunch).filter(Boolean) as TcPunch[], input, punchId) : false);
  /* Fingercheck takes a few seconds to put an added punch on its time-card report (owner's test, Nov 23 2026: an
     added 8:00 AM In was not there after 2.7 s but was on the card soon after; a delete shows at once). So the
     portal looks again every 2.5 s for up to about 10 s before saying it has not shown yet. */
  for (let tries = 0; tries < 4 && !seen(); tries++) {
    await new Promise((r) => setTimeout(r, 2500));
    after = await livePunches(employee.number, start, end, 10_000);
  }
  const verified = seen();
  /* Not seen: say why, in the log and to the person: the read failed (and how), or it read but the change was not there. */
  const unseen = verified ? null : after.rows ? 'Read back for 10 s: the change was not yet among the punches Fingercheck sent' : `Read back: ${after.why}`;
  await finish({ status: 'done', response_status: sent.status, verified, punch_id: punchId ?? sent.punchId, error: unseen });
  const what = kind === 'add' ? 'added' : kind === 'edit' ? 'changed' : 'deleted';
  return { ok: true, verified,
    message: verified ? `Punch ${what} in Fingercheck.`
      : after.rows ? `Fingercheck took the change, but it has not shown on the time card yet. Fingercheck can take a minute: open the card again shortly.`
      : `Fingercheck accepted the change, but the card could not be read back to check it (${after.why}). Check it in Fingercheck.` };
}
