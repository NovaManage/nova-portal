/**
 * Issuing a NTQ, start to finish, in one place: the case button, adding a
 * tenant, a NTQ decision in the review and the morning run all call this.
 *
 *  1. Rent Manager: eviction started at Notice To Quit, NTQ fee posted,
 *     eviction note written (CaseWriter.issueNtq — stops on a "Do NOT issue
 *     NTQ" note unless the case carries an override with its reason).
 *  2. The portal makes the NTQ letter and keeps it on the case and on the
 *     Letters page. If only the letter fails, the case is still issued and the
 *     letter can be made again from the case.
 */

import { withRm, rmConfigured, rmPostingEnabled } from '@/lib/rm-client';
import { CaseWriter, type StepResult } from '@/lib/collections-rm-write';
import { makeNtq, type NtqFacts } from '@/lib/collections-ntq-letter';
import { quitDate, todayNY, fmtDay, addDays, plainRmError, type CollectionsSettings } from '@/lib/collections';

type Db = any;
const said = (rs: StepResult[]) => rs.map((r) => `${r.ok ? '' : '⚠ '}${r.text}`).join(' · ');

async function log(db: Db, caseId: string, by: string | null, kind: string, text: string,
  undo: Record<string, any> | null = null, undo_rm: string | null = null) {
  await db.from('collections_events').insert({ case_id: caseId, by, kind, text, undo, undo_rm });
}

/** Makes (or makes again) the case's NTQ letter. The case must already carry its issue date. */
export async function letterFor(db: Db, c: any, s: CollectionsSettings & { letter_profiles?: any }, by: string | null,
  edited?: Partial<NtqFacts> | null, why?: string | null, undoable = true) {
  const issued = edited?.issued_on ?? c.letters?.ntq?.facts?.issued_on ?? c.issued_on ?? todayNY();
  const quit = edited?.quit_on ?? c.quit_on ?? quitDate({ ...c, issued_on: issued }, s, c.quit_overridden) ?? issued;
  // An edit keeps the earlier corrections and changes only what was changed now.
  const kept = edited ? { ...(c.letters?.ntq?.facts ?? {}), ...edited } : null;
  const r = await withRm((rm) => makeNtq(rm, db, c, s, issued, quit, kept));
  const letters = { ...(c.letters ?? {}), ntq: { source: 'portal', path: r.path, at: new Date().toISOString(),
    issued_on: issued, quit_on: quit, owner: r.facts.owner, occupants: r.facts.occupants, facts: r.facts,
    edited: Boolean(edited), printed_at: null } };
  const patch: Record<string, any> = { letters, updated_at: new Date().toISOString() };
  // The quit date printed on the notice is the case's quit date.
  if (edited?.quit_on && edited.quit_on !== c.quit_on) { patch.quit_on = edited.quit_on; patch.quit_overridden = true; }
  await db.from('collections_cases').update(patch).eq('id', c.id);
  await log(db, c.id, by, edited ? 'override' : 'letter', (edited ? `NTQ letter edited${why ? ` — ${why}` : ''}: ` : 'NTQ letter made: ')
    + `${r.facts.owner} · ${r.facts.occupants.join(', ')} · quit ${fmtDay(quit)} · ${r.facts.marshal}`
    + (r.letterhead ? '' : ' (no Rent Manager letterhead found — plain page)'),
    undoable ? { letters: c.letters ?? {}, quit_on: c.quit_on ?? null, quit_overridden: c.quit_overridden ?? false } : null);
  return letters.ntq;
}

// Not an action's answer (those are Result, lib/actions): one Rent Manager step's outcome, in words for the case's history.
export type IssueResult = { ok: boolean; text: string };

/** Issues one case in Rent Manager and makes its letter. Safe to call again: each step checks first. */
export async function issueCase(db: Db, c: any, s: CollectionsSettings, by: string | null, who: string): Promise<IssueResult> {
  if (!rmConfigured()) return { ok: false, text: 'Rent Manager is not connected.' };
  if (c.sent_attorney_on || c.imported_from) return { ok: false, text: 'This case is past the NTQ — nothing is issued for it.' };
  if (c.intake) return { ok: false, text: 'This is an attorney intake: the attorney serves the NTQ, not Nova.' };
  if (!rmPostingEnabled()) return { ok: false, text: 'Writing to Rent Manager is switched off (RM_ENABLE_POSTING).' };
  const today = todayNY();
  let rs: StepResult[];
  try {
    rs = await withRm((rm) => new CaseWriter(rm, db, c, by, null).issueNtq(s, who));
  } catch (e: any) {
    const text = plainRmError(String(e?.message ?? e)).slice(0, 400);
    await db.from('collections_cases').update({ rm_sync: { ...(c.rm_sync ?? {}), issue_error: text } }).eq('id', c.id);
    await log(db, c.id, by, 'rm_issue', `Not issued: ${text}`);
    return { ok: false, text };
  }
  const issued = c.issued_on ?? today;
  const patch: Record<string, any> = { rm_sync: { ...(c.rm_sync ?? {}), issued: today, ntq_note: true, issue_error: null },
    issued_on: issued, quit_on: c.quit_overridden ? c.quit_on : quitDate({ ...c, issued_on: issued }, s, false),
    updated_at: new Date().toISOString() };
  await db.from('collections_cases').update(patch).eq('id', c.id);
  // Undoing an issue puts the case back to Approved; what Rent Manager got has to be removed there.
  const ev = rs.find((x) => x.step === 'eviction' && !x.skipped);
  const fee = rs.find((x) => x.step === 'ntq_fee' && !x.skipped);
  const undoRm = [ev && `delete the eviction started ${fmtDay(today)}`, fee && `delete the NTQ fee charge of ${fmtDay(today)} ($${s.ntq_fee})`,
    'delete the history note “NTQ issued from the Nova portal…”'].filter(Boolean).join('; ');
  await log(db, c.id, by, 'rm_issue', `Issued in Rent Manager: ${said(rs)}`,
    { issued_on: c.issued_on ?? null, quit_on: c.quit_on ?? null, rm_sync: c.rm_sync ?? {}, letters: c.letters ?? {}, rm_eviction_id: c.rm_eviction_id ?? null },
    `On the tenant in Rent Manager: ${undoRm}.`);
  try {
    await letterFor(db, { ...c, ...patch }, s, by, null, null, false);
    return { ok: true, text: `${said(rs)} · NTQ letter ready` };
  } catch (e: any) {
    const text = plainRmError(String(e?.message ?? e)).slice(0, 300);
    await log(db, c.id, by, 'letter', `NTQ letter not made: ${text}`);
    return { ok: true, text: `${said(rs)} · ⚠ NTQ letter not made: ${text}` };
  }
}

/**
 * Signs a case off to the attorney as an intake: the eviction is started in Rent Manager
 * and noted; nothing else. The attorney serves the NTQ, so no letter and no fee. The case
 * then waits for the intake to be filled out and sent.
 */
export async function issueIntake(db: Db, c: any, by: string | null, who: string): Promise<IssueResult> {
  if (!rmConfigured()) return { ok: false, text: 'Rent Manager is not connected.' };
  if (!rmPostingEnabled()) return { ok: false, text: 'Writing to Rent Manager is switched off (RM_ENABLE_POSTING).' };
  const today = todayNY();
  let rs: StepResult[];
  try {
    rs = await withRm((rm) => new CaseWriter(rm, db, c, by, null).startIntake(who));
  } catch (e: any) {
    const text = plainRmError(String(e?.message ?? e)).slice(0, 400);
    await db.from('collections_cases').update({ rm_sync: { ...(c.rm_sync ?? {}), issue_error: text } }).eq('id', c.id);
    await log(db, c.id, by, 'rm_issue', `Eviction not started in Rent Manager: ${text}`);
    return { ok: false, text };
  }
  await db.from('collections_cases').update({ rm_sync: { ...(c.rm_sync ?? {}), issued: today, intake: today, intake_note: true, issue_error: null },
    updated_at: new Date().toISOString() }).eq('id', c.id);
  const ev = rs.find((x) => x.step === 'eviction' && !x.skipped);
  await log(db, c.id, by, 'rm_issue', `Attorney intake — in Rent Manager: ${said(rs)}`, null,
    `On the tenant in Rent Manager: ${[ev && `delete the eviction started ${fmtDay(today)}`, 'delete the note “Signed off to the attorney as an intake…”'].filter(Boolean).join('; ')}.`);
  return { ok: true, text: said(rs) };
}

/** Every approved case not yet issued (the morning run, and after a bulk decision). */
export async function issuePending(db: Db, s: CollectionsSettings, by: string | null, who: string, ids?: string[]) {
  // Only NTQs waiting to be issued: never a case already with the attorney, one brought in from the
  // Eviction Status sheet, or one Rent Manager already has as issued.
  let q = db.from('collections_cases_seen').select('*').eq('status', 'open').is('issued_on', null).is('invalid_on', null)
    .is('sent_attorney_on', null).is('imported_from', null).is('served_on', null).is('sent_marshal_on', null);
  if (ids?.length) q = q.in('id', ids);
  // An intake is the attorney's NTQ, never issued by Nova.
  q = q.eq('intake', false);
  const { data } = await q.order('approved_on');
  let issued = 0; const failed: string[] = [];
  for (const c of data ?? []) {
    // A case held by a "Do NOT issue NTQ" note waits for a person's override; it is not retried every morning.
    if (!ids?.length && /Do NOT issue NTQ/i.test(c.rm_sync?.issue_error ?? '') && !c.dnq_override) continue;
    if (c.rm_sync?.issued || c.rm_sync?.by_hand || c.intake) continue;
    const r = await issueCase(db, c, s, by, who);
    if (r.ok) issued++; else failed.push(`${c.name}: ${r.text}`);
  }
  return { issued, failed };
}

/**
 * A NTQ past its good-until date (75 days from service) that never went to the
 * attorney is spent: the case closes as "NTQ expired" and Rent Manager's
 * eviction is closed with the "NTQ Expired" outcome (Withdrawal where a
 * location has no such outcome). Run every morning.
 */
export async function expireCases(db: Db, s: CollectionsSettings, today: string) {
  const { data } = await db.from('collections_cases_seen').select('*').eq('status', 'open')
    .not('served_on', 'is', null).is('sent_attorney_on', null).is('invalid_on', null).eq('intake', false);
  const due = (data ?? []).filter((c: any) => addDays(c.served_on, s.validity_days) < today);
  let closed = 0; const failed: string[] = [];
  for (const c of due) {
    let rmText = '';
    try {
      const r = await withRm((rm) => new CaseWriter(rm, db, c, null, 'NTQ expired').closeEviction(['ntq expired', 'withdraw'],
        `Case closed in the Nova portal on ${fmtDay(today)}: NTQ expired (good until ${fmtDay(addDays(c.served_on, s.validity_days))}, not sent to the attorney).`));
      rmText = r.text;
    } catch (e: any) { rmText = `RM eviction not closed: ${plainRmError(String(e?.message ?? e))}`; failed.push(c.name); }
    await db.from('collections_cases').update({ status: 'closed', outcome: 'expired', closed_on: today,
      updated_at: new Date().toISOString() }).eq('id', c.id);
    await log(db, c.id, null, 'close', `Closed: NTQ expired (good until ${fmtDay(addDays(c.served_on, s.validity_days))}, not sent to the attorney) · ${rmText}`);
    closed++;
  }
  return { closed, failed };
}

/**
 * Cases closed as too low for the attorney: their eviction was left open in Rent Manager so the PMs
 * could keep calling, and is closed on its day (the month's last weekday), before the next rent posts
 * (owner, Nov 2026). Done once: the day is cleared and `rm_closed` kept when it went.
 */
export async function closeLowBalanceEvictions(db: Db, today: string) {
  const { data } = await db.from('collections_cases_seen').select('*').eq('status', 'closed').eq('outcome', 'low_balance');
  const due = (data ?? []).filter((c: any) => c.checks?.rm_close_on && c.checks.rm_close_on <= today && !c.checks?.rm_closed);
  let closed = 0; const failed: string[] = [];
  for (const c of due) {
    try {
      const r = await withRm((rm) => new CaseWriter(rm, db, c, null, 'Too low for the attorney').closeEviction(['ntq expired', 'withdraw'],
        `Eviction closed by the Nova portal on ${fmtDay(today)}: the balance was too low for the attorney, and the NTQ is no good next month. The case was closed in the portal on ${fmtDay(c.closed_on)}; the eviction was kept open for the PMs' follow-up calls.`));
      await db.from('collections_cases').update({ checks: { ...(c.checks ?? {}), rm_closed: today } }).eq('id', c.id);
      await log(db, c.id, null, 'close', `End of the month: the Rent Manager eviction closed · ${r.text}`);
      closed++;
    } catch (e: any) { failed.push(`${c.name}: ${plainRmError(String(e?.message ?? e)).slice(0, 120)}`); }
  }
  return { closed, failed };
}
