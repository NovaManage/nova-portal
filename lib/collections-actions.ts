'use server';

/**
 * Every button in Collections. Each one checks who is pressing it, does one
 * thing, and writes a line to the case's history saying who did what — so an
 * override is never silent.
 */

import { portalUrl } from '@/lib/portal-url';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, refusalAny, refusalAll, isLimited, myScope, type Need } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { SETTING_SECTIONS } from '@/lib/collections-settings-sections';
import { ccFor, cleanCc } from '@/lib/collections-cc';
import { occupantsFrom, unmaskedSsn, unmaskedSsnPath, identityOpen, type Occupant } from '@/lib/collections-identity';
import { rmConfigured, rmPostingEnabled, withRm } from '@/lib/rm-client';
import { pullReview, previewReview, refreshCases, sendPrequit, event, loadSettings, syncDueCalls } from '@/lib/collections-run';
import { setCallsClient } from '@/lib/collections-calls';
import { tableReader } from '@/lib/permissions/pay-reader';
import { pullLocation } from '@/lib/collections-rm';
import { CaseWriter, type StepResult } from '@/lib/collections-rm-write';
import { escalation, rmUndoPlan, rmUndoNeeded } from '@/lib/collections-stages';
import { scanAll, fixRows, tenantLedger, tenantTransactions, type FixOutcome } from '@/lib/collections-alloc';
import type { RmLedger } from '@/lib/collections-ledger';
import { postStipulationDoc } from '@/lib/collections-stip-rm';
import { readCourtDoc, readSignedNtq, readStipulation, type StipReading } from '@/lib/collections-ai';
import { proposeBatch, cutPages, type BatchProposal } from '@/lib/collections-batch';
import { servedFileOn } from '@/lib/collections-batch-parts';
import { issueCase, issueIntake, issuePending, letterFor } from '@/lib/collections-issue';
import {
  todayNY, caseDay, nextStep, evictedAfterStip, intakeSent, type Stip, stipNeedsRm, daysBetween, quitDate, fmtDay, money, addDays, OUTCOMES, plainRmError, ntqMatches, COURT_FIELDS, ATTORNEY_FILE, LEDGER_CHANGES, RESTORE, checkState, fileChecks,
  INTAKE_FILE, intakeReady, fileReady, INTAKE_FILE_EXTRA_DAYS, stageOf, servedNtqMissing, printedPatch, closeReason, recheckOn11th, paidUpPlan, lowBalanceRmClose, lowBalance, letterRemoval, brokenSinceKept, BULK_STEPS, stageLabel, type ReviewKind, type StageKey,
} from '@/lib/collections';

import type { Result } from '@/lib/actions';

/**
 * Who is asking, and whether they may: every check listed must pass. Many of these read or
 * write Rent Manager under Nova's one login, which the database rules can't see, so the
 * check here is what stands between a click and Rent Manager.
 */
async function me(checks: Array<[string, Need]>) {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return { sb, id: null as string | null, error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  /* The phone calls are read and written for them by the server when they may not read the
     calls themselves (lib/collections-calls callsDb): only asked for when a step touches them. */
  if (!refused) {
    let calls: Promise<any> | null = null;
    setCallsClient(sb, () => (calls ??= tableReader(sb, 'collections_calls').then((r) => r.db)));
  }
  return { sb, id: refused ? null : u.user.id as string, error: refused };
}

const CASES: Array<[string, Need]> = [['collections.cases', 'edit']];

/* Work that reads or rewrites every property at once (the monthly pull, its preview, the
   payment scan, the sheet import) is not for someone limited to certain properties: it would
   report on, spend on and write over properties that aren't theirs. */
const EVERY_PROPERTY = 'This works across every property at once, so it isn’t open to people limited to certain properties.';
const everyPropertyRefusal = async (sb: any) => (await isLimited(sb) ? EVERY_PROPERTY : null);
const RM: Array<[string, Need]> = [['collections.cases', 'edit'], ['collections.write_rm', 'allow']];
const REVIEW: Array<[string, Need]> = [['collections.review', 'edit']];
const PAYMENTS: Array<[string, Need]> = [['collections.payments', 'edit'], ['collections.fix_payments', 'allow']];
const SHEET: Array<[string, Need]> = [['collections.review', 'edit'], ['collections.import_sheet', 'allow']];
/* Monthly review › Start NTQs and intakes in Rent Manager (owner, Nov 2026): the review's own action,
   so deciding NTQ or intake no longer needs Edit on Cases. The case it opens is written by the server
   (reviewWriter) after these checks, for a tenant the person's own session showed them. */
const REVIEW_RM: Array<[string, Need]> = [['collections.review', 'edit'], ['collections.review_rm', 'allow']];
/** Writes the case a review decision opens: the server's client, after REVIEW_RM passed. */
const reviewWriter = (sb: any) => supabaseAdmin() ?? sb;
/* Writes a case's balance, owed now and rent: the server's client, after the step's own checks.
   Those figures come from Rent Manager, never from the person, and the database lets a signed-in
   session write them only with Edit on Balances and ledger (2026-11-20-collections-balance-writes.sql),
   so someone who may open a case but not see its balance can still open it. */
const balanceWriter = (sb: any) => supabaseAdmin() ?? sb;
const EMAIL: Array<[string, Need]> = [['collections.cases', 'edit'], ['collections.send_email', 'allow']];

/** Case steps that write to Rent Manager through CaseWriter (or issue the NTQ there). */
const RM_ACTS = new Set(['rm_issue', 'rm_prep', 'rm_restore', 'rm_reinstatement', 'rm_sync', 'invalid',
  'reinstatement_sent', 'reissue', 'close', 'to_intake', 'make_intake']);
/** Case steps that hand the case to the attorney. */
const ATTORNEY_ACTS = new Set(['attorney_go', 'sent_attorney', 'intake_sent', 'to_intake', 'make_intake', 'attorney_filed']);

async function nameOf(sb: any, id: string) {
  const { data } = await sb.from('profiles').select('full_name').eq('id', id).maybeSingle();
  return data?.full_name ?? 'a portal user';
}

const done = (msg?: string): Result => {
  revalidatePath('/collections', 'layout');
  return { ok: true, message: msg };
};
/* The review's decisions answer without re-rendering: revalidatePath in a server action renders the page
   before it answers, so each decision waited for the whole month's list to load again (owner, Dec 16 2026:
   "the process should be easy and quick"). The review page refreshes behind it (useRun), and every
   Collections page is dynamic, so the others read fresh when opened. */
const decided = (msg?: string): Result => ({ ok: true, message: msg });
const fail = async (e: any): Promise<Result> => ({ ok: false, error: plainRmError(String(e?.message ?? e)) });
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/* -------------------------------------------------------------- review */

export async function pullReviewNow(kind: ReviewKind = 'regular'): Promise<Result> {
  const { sb, id, error } = await me(REVIEW);
  if (!id) return { ok: false, error: error! };
  { const whole = await everyPropertyRefusal(sb); if (whole) return { ok: false, error: whole }; }
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).' };
  if (kind !== 'regular' && kind !== 'section8') return { ok: false, error: 'Unknown run.' };
  try {
    // The pull writes each row's tenant, balance and flags, which no signed-in session may change
    // (security review H6): the server's client, after the checks above.
    const r = await pullReview(supabaseAdmin() ?? sb, { by: id, kind });
    const bits = [`${r.count} tenants on the list`];
    if (r.removed) bits.push(`${r.removed} no longer on it`);
    if (r.failed.length) bits.push(`could not read: ${r.failed.join('; ')}`);
    if (r.aiError) bits.push(`notes read by rules only (${r.aiError})`);
    return done(bits.join(' · '));
  } catch (e) { return fail(e); }
}

/** An override must say why. Checked here, on the server, whatever the page did. */
const why = (note: string | null | undefined, what: string) => {
  const t = String(note ?? '').trim();
  if (t.length < 5) throw new Error(`${what} is an override — write the reason first.`);
  return t;
};

async function openCase(sb: any, by: string, r: any, note?: string, dnq?: string | null, intake = false) {
  const { data: c, error } = await sb.from('collections_cases').insert({
    location_id: r.location_id, location_name: r.location_name, tenant_id: r.tenant_id,
    tenant_display_id: r.tenant_display_id, name: r.name, property_short: r.property_short,
    property_name: r.property_name, unit: r.unit, rm_unit_id: r.rm_unit_id ?? null, manager_name: r.manager_name, review_id: r.id,
    balance_at_ntq: r.owed, owed_now: r.owed, rent: r.rent, approved_on: todayNY(), created_by: by,
    dnq_override: dnq ?? null, intake,
  }).select('id').single();
  if (error) throw new Error(error.message);
  await event(sb, { case_id: c.id, review_id: r.id, by, kind: 'approved',
    text: `${intake ? 'Signed off to the attorney as an intake' : 'NTQ approved'} at ${money(r.owed)} owed${note ? ` — ${note}` : ''}` });
  return c.id as string;
}

const INTAKE: Array<[string, Need]> = [...RM, ['collections.send_attorney', 'allow']];
const LABEL: Record<string, string> = { ntq: 'NTQ', wait: 'Wait', skip: 'Skip', intake: 'Attorney intake' };

/**
 * One decision on one tenant: NTQ, attorney intake, wait until a date, or skip. A wait and a
 * skip always say why (a skipped tenant who comes back next month shows it); going against the
 * suggestion needs a reason too. `rewait` moves the date of a wait already set.
 */
export async function decide(reviewId: string, decision: 'ntq' | 'wait' | 'skip' | 'intake' | 'undo' | 'rewait',
  waitUntil?: string, note?: string): Promise<Result> {
  const { sb, id, error } = await me(decision === 'ntq' || decision === 'intake' || decision === 'undo' ? REVIEW_RM : REVIEW);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: r } = await sb.from('collections_reviews').select('*').eq('id', reviewId).single();
    if (!r) return { ok: false, error: 'Not found.' };
    // A tenant who left the list (paid, a case, evicted) is not decided on; read Rent Manager again to bring them back.
    if (r.left_on && decision !== 'undo') return { ok: false, error: `${r.name} left the list on ${fmtDay(r.left_on)} (${r.left_reason}). Read Rent Manager again if they should be back.` };
    if (decision === 'undo') {
      const reason = why(note, 'Undoing a decision');
      if (r.case_id) {
        const w = reviewWriter(sb);
        const { data: c } = await w.from('collections_cases_seen').select('issued_on, intake, rm_sync').eq('id', r.case_id).single();
        if (c?.issued_on) return { ok: false, error: 'The NTQ is already issued — close the case instead.' };
        if (c?.intake && c.rm_sync?.issued) return { ok: false, error: 'The eviction is already started in Rent Manager for the attorney — close the case instead.' };
        // A delete refused by row level security says nothing: check it took before the review row lets go of the case.
        // Only the case this review row opened (security review H6).
        const { data: gone } = await w.from('collections_cases').delete().eq('id', r.case_id).eq('review_id', r.id).select('id');
        if (!gone?.length) return { ok: false, error: 'The case could not be removed (you may not delete cases). Close it from the case instead.' };
      }
      await sb.from('collections_reviews').update({ decision: null, wait_until: null, case_id: null,
        decided_by: null, decided_at: null, decision_note: null }).eq('id', reviewId);
      await event(sb, { review_id: reviewId, by: id, kind: 'undo', text: `Decision undone — ${reason}` });
      return decided('Back to decide.');
    }
    if (decision === 'rewait') {
      if (r.decision !== 'wait') return { ok: false, error: 'Only a wait has a date to change.' };
      if (!isDate(waitUntil)) return { ok: false, error: 'Pick the new date to recheck.' };
      if (waitUntil! < todayNY()) return { ok: false, error: 'The new date cannot be in the past.' };
      const reason = why(note, 'Changing the wait date');
      await sb.from('collections_reviews').update({ wait_until: waitUntil, decision_note: reason,
        decided_by: id, decided_at: new Date().toISOString() }).eq('id', reviewId);
      await event(sb, { review_id: reviewId, by: id, kind: 'decision',
        text: `Wait moved from ${r.wait_until ? fmtDay(r.wait_until) : 'no date'} to ${fmtDay(waitUntil!)} — ${reason}` });
      return decided(`Will come back on ${fmtDay(waitUntil!)}.`);
    }
    if (decision === 'wait' && !isDate(waitUntil)) return { ok: false, error: 'Pick the date to recheck.' };
    if (decision === 'wait' && waitUntil! < todayNY()) return { ok: false, error: 'The wait date cannot be in the past.' };
    if (r.case_id && (r.decision === 'ntq' || r.decision === 'intake')) return { ok: false, error: 'Already has a case.' };
    if (r.in_case && (decision === 'ntq' || decision === 'intake')) return { ok: false, error: 'This tenant already has an open NTQ case.' };
    // Section 8 tenants are done by the attorney, never by Nova (owner, Nov 2026).
    if (decision === 'ntq' && r.s8_tenant) return { ok: false, error: 'A Section 8 tenant goes to the attorney as an intake, not a NTQ from Nova.' };

    // The safeguard: a PM's "Do NOT issue NTQ" note blocks a NTQ (or an intake) unless the reason is written.
    let reason: string | null = note?.trim() || null;
    const starts = decision === 'ntq' || decision === 'intake';
    if (starts && r.do_not_ntq) reason = why(note, 'Going ahead against a PM’s “Do NOT issue NTQ” note');
    if (decision === 'wait') reason = why(note, 'A wait');
    if (decision === 'skip') reason = why(note, 'A skip');
    const override = Boolean(r.recommendation && r.recommendation !== decision);
    if (override) reason = why(note, `Choosing ${LABEL[decision]} when the suggestion is ${LABEL[r.recommendation] ?? r.recommendation}`);

    const w = starts ? reviewWriter(sb) : sb;
    const caseId = starts ? await openCase(w, id, r, reason ?? undefined, r.do_not_ntq ? reason : null, decision === 'intake') : null;
    await sb.from('collections_reviews').update({ decision, wait_until: decision === 'wait' ? waitUntil : null,
      decided_by: id, decided_at: new Date().toISOString(), decision_note: reason, case_id: caseId }).eq('id', reviewId);
    await event(sb, { review_id: reviewId, by: id, kind: override || (starts && r.do_not_ntq) ? 'override' : 'decision',
      text: `${LABEL[decision]}${decision === 'wait' ? ` until ${fmtDay(waitUntil!)}` : ''}`
        + `${override ? ` (suggested ${LABEL[r.recommendation] ?? r.recommendation})` : ''}${reason ? ` — ${reason}` : ''}` });
    if (caseId) {
      /* The review never waits on Rent Manager or the letter (owner, Dec 16 2026: "the whole idea of the
         review" is to be quick). The decision and the case are saved now; the eviction, the fee, the note and
         the letter are done just after the answer, with the service writer (it does not need this request).
         What happens is in the case's activity; a NTQ that could not be issued says why on the case, and the
         morning run (issuePending) tries again. */
      const who = await nameOf(sb, id);
      const s = decision === 'intake' ? null : await loadSettings(sb);
      after(async () => {
        try {
          const { data: c } = await w.from('collections_cases_seen').select('*').eq('id', caseId).single();
          if (!c) return;
          if (decision === 'intake') await issueIntake(w, c, id, who);
          else await issueCase(w, c, s!, id, who);
        } catch (e) { console.error('collections: issuing after the review decision', e); }
      });
      return decided(decision === 'intake' ? 'Signed off to the attorney. The eviction is being started in Rent Manager; fill out the intake from the case.'
        : 'NTQ approved. It is being issued in Rent Manager and the letter made; the case shows when it is done.');
    }
    return decided(decision === 'wait' ? `Will come back on ${fmtDay(waitUntil!)}.` : 'Skipped.');
  } catch (e) { return fail(e); }
}

/** Runs the 15th's read now, as a preview only. */
export async function previewReviewNow(): Promise<Result> {
  const { sb, id, error } = await me(REVIEW);
  if (!id) return { ok: false, error: error! };
  { const whole = await everyPropertyRefusal(sb); if (whole) return { ok: false, error: whole }; }
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected.' };
  try {
    const r = await previewReview(sb, id);
    return done(`Preview ready: ${r.count} tenant${r.count === 1 ? '' : 's'} would be listed${r.failed.length ? ` · could not read ${r.failed.join('; ')}` : ''}.`);
  } catch (e) { return fail(e); }
}

/**
 * Apply the suggestion to every chosen row still waiting on a decision. Never an override.
 * A suggested wait or skip carries the suggestion's own reason, so it can be read next month.
 * Intakes need the attorney hand-off permission; without it they are left to decide.
 */
export async function acceptSuggestions(ids: string[]): Promise<Result> {
  const { sb, id, error } = await me(REVIEW_RM);
  if (!id) return { ok: false, error: error! };
  try {
    const canIntake = true;   // Start NTQs and intakes covers both (owner, Nov 2026)
    const { data: rows } = await sb.from('collections_reviews').select('*').in('id', ids).is('decision', null).is('left_on', null);
    let n = 0; let leftIntake = 0; const made: string[] = []; const intakes: string[] = [];
    for (const r of rows ?? []) {
      if (!r.recommendation || r.in_case || ((r.recommendation === 'ntq' || r.recommendation === 'intake') && r.do_not_ntq)) continue;
      if (r.recommendation === 'ntq' && r.s8_tenant) continue;
      if (r.recommendation === 'intake' && !canIntake) { leftIntake++; continue; }
      const starts = r.recommendation === 'ntq' || r.recommendation === 'intake';
      const caseId = starts ? await openCase(reviewWriter(sb), id, r, undefined, null, r.recommendation === 'intake') : null;
      await sb.from('collections_reviews').update({ decision: r.recommendation,
        wait_until: r.recommendation === 'wait' ? r.rec_wait_until : null,
        decision_note: starts ? null : `As suggested: ${r.rec_reason}`,
        decided_by: id, decided_at: new Date().toISOString(), case_id: caseId }).eq('id', r.id);
      await event(sb, { review_id: r.id, by: id, kind: 'decision', text: `${LABEL[r.recommendation] ?? r.recommendation} (as suggested)` });
      if (caseId) (r.recommendation === 'intake' ? intakes : made).push(caseId);
      n++;
    }
    /* Every NTQ is issued in Rent Manager just after the answer, not while the review waits (owner, Dec 16
       2026); one that fails says why on its case, and the morning run tries again. */
    const who = await nameOf(sb, id);
    if (made.length || intakes.length) {
      const s = made.length ? await loadSettings(sb) : null;
      const w = reviewWriter(sb);
      after(async () => {
        try {
          if (made.length) await issuePending(w, s!, id, who, made);
          for (const cid of intakes) {
            const { data: c } = await w.from('collections_cases_seen').select('*').eq('id', cid).single();
            if (c) await issueIntake(w, c, id, who);
          }
        } catch (e) { console.error('collections: issuing after accepting suggestions', e); }
      });
    }
    return decided(`${n} decided as suggested${made.length ? ` · ${made.length} NTQ${made.length === 1 ? '' : 's'} being issued in Rent Manager` : ''}`
      + `${intakes.length ? ` · ${intakes.length} being signed off to the attorney` : ''}`
      + `${leftIntake ? ` · ${leftIntake} intake${leftIntake === 1 ? '' : 's'} left to decide (you may not hand cases to the attorney)` : ''}.`);
  } catch (e) { return fail(e); }
}

/* --------------------------------------------------------------- cases */

type CaseAct =
  | { a: 'rm_issue' } | { a: 'make_letter' } | { a: 'edit_letter'; facts: Record<string, any> } | { a: 'rm_prep' } | { a: 'rm_restore' } | { a: 'rm_reinstatement' } | { a: 'rm_sync' }
  | { a: 'issued'; on: string } | { a: 'marshal'; on: string } | { a: 'printed' } | { a: 'served'; on: string }
  | { a: 'quit'; on: string | null } | { a: 'dnq_override' }
  | { a: 'hold'; until: string } | { a: 'unhold' } | { a: 'paid_recheck' }
  | { a: 'attorney_go' } | { a: 'attorney_back' } | { a: 'sent_attorney'; on: string }
  | { a: 'check'; key: string; done: boolean | null }
  | { a: 'court'; fields: Record<string, any>; say?: string; step?: string } | { a: 'docket'; value: string } | { a: 'stip'; stip: any; say?: string; fresh?: boolean } | { a: 'stip_paid'; due: string; paid: boolean } | { a: 'stip_check' }
  | { a: 'invalid' } | { a: 'reinstatement_sent'; on: string } | { a: 'reissue' }
  | { a: 'close'; outcome: string } | { a: 'reopen' }
  | { a: 'note'; text: string } | { a: 'undo'; event: string } | { a: 'prequit_done'; on: string }
  | { a: 'to_intake' } | { a: 'intake_sent'; on: string }
  | { a: 'make_intake' } | { a: 'dates'; issued_on?: string | null; served_on?: string | null }
  | { a: 'attorney_filed'; on: string } | { a: 'letter_keep'; key: string };

/**
 * Every step can be taken back. The portal puts its own record back. Where the step closed the
 * eviction, switched late fees on or changed the recurring charge, the undo puts that back in
 * Rent Manager itself, from the step's logged writes (`rmUndoPlan`, owner Dec 2 2026); anything
 * else the step changed there is said here, for a person to reverse (the portal does not
 * delete in Rent Manager on its own).
 */
const NOT_UNDOABLE = new Set(['note', 'undo', 'reissue']);
function rmUndoFor(a: string, c: any, outcome?: string): string | null {
  switch (a) {
    case 'rm_prep': return 'On the tenant in Rent Manager: change the recurring charge back from U&O to rent, switch late fees back on, re-post any late fees the portal removed (if they were right), and delete the note “Sent to the attorney from the Nova portal…”.';
    case 'rm_restore': return 'On the tenant in Rent Manager: change the recurring rent back to U&O, switch late fees off again, and delete the note “Case finished… put back from the Nova portal”.';
    case 'rm_sync': case 'court': case 'docket': case 'sent_attorney': case 'intake_sent': case 'attorney_filed':
      return 'If the portal moved the eviction in Rent Manager (stage, dates or case number), set the eviction back to what it was before.';
    // Too low for the attorney: Rent Manager is closed later by the morning job, if at all by the undo.
    case 'close': if (outcome === 'low_balance') return 'The portal reopens the eviction if the morning job has closed it in Rent Manager by then.';
      return `The portal reopens the eviction it closed${outcome ? ` as “${OUTCOMES[outcome] ?? outcome}”` : ''}`
      + (c.sent_attorney_on ? ', and puts the ledger back to U&O with late fees off where the close changed them.' : '.');
    case 'reinstatement_sent': return 'The portal reopens the eviction it closed as Withdrawal when the reinstatement letter went out.';
    default: return null;
  }
}

const OUTCOME_RM: Record<string, string[]> = {
  paid: ['paid in full'], moved_out: ['vacated'], evicted: ['evicted'], withdrawn: ['withdraw'],
  stipulation_done: ['stipulation ended'], expired: ['ntq expired', 'withdraw'], reissued: ['withdraw'], low_balance: ['ntq expired', 'withdraw'],
  // Rent Manager needs an outcome to close: "Other" (a NTQ opened by mistake) and the sheet close as Withdrawal (owner, Dec 16 2026).
  other: ['withdraw'], sheet: ['withdraw'],
};

/** Makes the reinstatement letter for a case, keeps it, and saves it to the tenant's history in Rent Manager. */
async function makeReinstatementFor(sb: any, c: any, s: any, by: string, on: string) {
  const { makeReinstatement } = await import('@/lib/collections-reinstatement-letter');
  const { data: pm } = c.manager_name ? await sb.from('collections_pm_contacts').select('manager_name, email').eq('manager_name', c.manager_name).maybeSingle() : { data: null };
  const m = await withRm((rm) => makeReinstatement(rm, sb, c, s, on, { name: pm?.manager_name ?? c.manager_name ?? null, email: pm?.email ?? null }));
  let inRm = false; let rmError: string | null = null; let noteId: number | null = null;
  if (rmPostingEnabled()) {
    try {
      const r = await withWriter(sb, c, by, null, (w) => w.postLetter('reinstatement_letter', m.bytes,
        `${String(c.name).replace(/[^\w ,.-]/g, '')}_Recission Notice.pdf`, 'Recission Notice — made by the Nova portal'));
      inRm = true; noteId = r.noteId ?? null;
    } catch (e: any) { rmError = plainRmError(String(e?.message ?? e)).slice(0, 200); }
  } else rmError = 'writing to Rent Manager is switched off (RM_ENABLE_POSTING)';
  return { inRm, rmError, letter: { source: 'portal', path: m.path, at: new Date().toISOString(), facts: m.facts, note_id: noteId, printed_at: null } };
}

/** The stipulation's PDF into the tenant's history in Rent Manager (lib/collections-stip-rm.ts), for someone with
 *  Write to Rent Manager. Says what happened; never stops the stipulation from being saved. */
async function postStipulation(sb: any, c: any, by: string, next: Stip, earlier: any[]): Promise<string> {
  const refused = await refusal(sb, 'collections.write_rm', 'allow');
  if (refused) {
    const text = `⚠ The stipulation was not added to Rent Manager: ${refused}`;
    await event(sb, { case_id: c.id, by, kind: 'rm', text });
    return text;
  }
  return (await postStipulationDoc(sb, c, by, next, earlier)).text;
}

async function withWriter<T>(sb: any, c: any, by: string, note: string | null,
  fn: (w: CaseWriter) => Promise<T>): Promise<T> {
  if (!rmConfigured()) throw new Error('Rent Manager is not connected (RM_* settings in Vercel).');
  return withRm((rm) => fn(new CaseWriter(rm, sb, c, by, note)));
}

const said = (rs: StepResult[]) => rs.map((r) => `${r.ok ? '' : '⚠ '}${r.text}`).join(' · ');

export async function caseAction(caseId: string, act: CaseAct, note?: string): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
    if (!c) return { ok: false, error: 'Not found.' };
    /* Steps that write to Rent Manager need that permission, and so do court dates once the
       case is with the attorney (they are kept in step in Rent Manager). The attorney hand-off
       is its own. Asked before anything is written, here or in Rent Manager. */
    const writesRm = RM_ACTS.has(act.a) || (['court', 'docket'].includes(act.a) && Boolean(c.sent_attorney_on));
    /* A Rent Manager write or a hand-off carries the balance (the NTQ, its fee, the attorney's file):
       Balances and ledger too, so it never runs on a figure the person may not see (review H2). */
    const stepRefused = (writesRm ? await refusal(sb, 'collections.write_rm', 'allow') : null)
      ?? (writesRm || ATTORNEY_ACTS.has(act.a) ? await refusal(sb, 'collections.cases.balances', 'view') : null)
      ?? (ATTORNEY_ACTS.has(act.a) ? await refusal(sb, 'collections.send_attorney', 'allow') : null);
    if (stepRefused) return { ok: false, error: stepRefused };
    const { data: prof } = await sb.from('profiles').select('full_name').eq('id', id).maybeSingle();
    const who = prof?.full_name ?? 'a portal user';
    const s = await loadSettings(sb);
    const today = caseDay(c, todayNY());
    const set = async (patch: Record<string, any>, text: string, kind: string = act.a) => {
      const { error: e } = await sb.from('collections_cases').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', caseId);
      if (e) throw new Error(e.message);
      // Every step can be undone: keep what it replaced, and what Rent Manager would need reversed.
      const undo = NOT_UNDOABLE.has(act.a) ? null : Object.fromEntries(Object.keys(patch).map((k) => [k, c[k] ?? null]));
      await event(sb, { case_id: caseId, by: id, kind, text, undo, undo_rm: undo ? rmUndoFor(act.a, c, (act as any).outcome) : null });
    };
    const needDate = (v: any) => { if (!isDate(v)) throw new Error('Pick a date.'); return v as string; };
    const sync = async (patch: Record<string, any>) => {
      const after = { ...c, ...patch };
      const e = escalation(after);
      const rs: StepResult[] = [];
      await withWriter(sb, after, id, note ?? null, async (w) => {
        if (e.stage) rs.push(await w.setStage(e.stage, e.date!, e.fields));
        else if (Object.keys(e.fields).length) rs.push(await w.setFields(e.fields));
      });
      return rs;
    };

    switch (act.a) {
      /* ---- Rent Manager steps the portal does itself */
      case 'rm_issue': {
        if (c.issued_on && c.rm_sync?.issued) return { ok: false, error: 'Already issued in Rent Manager.' };
        const r = await issueCase(sb, c, s, id, who);
        return r.ok ? done(r.text) : { ok: false, error: r.text };
      }
      case 'undo': {
        const { data: evs } = await sb.from('collections_events_seen').select('id, text, undo, undo_rm, undone_at, at')
          .eq('case_id', caseId).not('undo', 'is', null).is('undone_at', null).order('at', { ascending: false }).limit(1);
        const last = evs?.[0];
        if (!last || last.id !== act.event) return { ok: false, error: 'Only the latest step can be undone.' };
        /* What the step changed in Rent Manager is read from its own logged writes: those from the
           step's event up to the case's next event (owner, Dec 2 2026: undo puts Rent Manager back too). */
        const { data: nextEv } = await sb.from('collections_events_seen').select('at').eq('case_id', caseId)
          .gt('at', last.at).order('at').limit(1);
        let wq = sb.from('collections_rm_writes').select('step, ok, path, response').eq('case_id', caseId).gte('at', last.at);
        if (nextEv?.[0]?.at) wq = wq.lt('at', nextEv[0].at);
        const { data: writes } = await wq.order('at');
        const plan = rmUndoPlan(writes ?? []);
        const inRm = rmUndoNeeded(plan);
        // Putting Rent Manager back is a write there: the same permission the step itself needed.
        const undoRefused = inRm ? (await refusal(sb, 'collections.write_rm', 'allow')) ?? (await refusal(sb, 'collections.cases.balances', 'view')) : null;
        if (undoRefused) return { ok: false, error: `This step changed Rent Manager, and undoing it puts Rent Manager back too. ${undoRefused}` };
        const { error: e } = await sb.from('collections_cases').update({ ...last.undo, updated_at: new Date().toISOString() }).eq('id', caseId);
        if (e) throw new Error(e.message);
        await sb.from('collections_events').update({ undone_at: new Date().toISOString() }).eq('id', last.id);
        const rs: StepResult[] = [];
        if (inRm) {
          const after = { ...c, ...last.undo };
          await withWriter(sb, after, id, note ?? 'Undo', async (w) => {
            const u = await w.undoStep(plan, last.text, who);
            rs.push(...u.rs);
            // A reopened eviction goes back to the stage the case is at, as every court step keeps it.
            const esc = u.reopened ? escalation(after) : null;
            if (esc?.stage) rs.push(await w.setStage(esc.stage, esc.date!, esc.fields).catch((x: any) => ({ step: 'stage', ok: false, text: `Stage not set: ${plainRmError(String(x?.message ?? x))}` })));
          }).catch((x) => rs.push({ step: 'rm', ok: false, text: plainRmError(String(x?.message ?? x)) }));
        }
        const left = [...rs.filter((r) => !r.ok).map((r) => r.text), ...plan.byHand];
        // Steps the portal does not reverse there (a court date it moved, a note) keep their instruction.
        if (!inRm && last.undo_rm && !last.undo_rm.startsWith('The portal ')) left.push(last.undo_rm);
        const did = rs.filter((r) => r.ok && !r.skipped).map((r) => r.text);
        await event(sb, { case_id: caseId, by: id, kind: 'undo',
          text: `Undone: ${last.text}${note ? ` — ${note}` : ''}${did.length ? ` · In Rent Manager: ${did.join('; ')}` : ''}${left.length ? ` · Still to do in Rent Manager: ${left.join('; ')}` : ''}` });
        return done(`Undone${did.length ? `, in the portal and in Rent Manager (${did.join('; ')})` : ''}.${left.length ? ` Still to do in Rent Manager: ${left.join('; ')}.` : ''}`);
      }
      case 'edit_letter': {
        if (!c.issued_on) return { ok: false, error: 'Issue the NTQ first.' };
        const reason = why(note, 'Changing what the NTQ letter says');
        const f = act.facts ?? {};
        const txt = (k: string, max = 200) => (typeof f[k] === 'string' && f[k].trim() ? f[k].trim().slice(0, max) : undefined);
        const facts: Record<string, any> = {
          owner: txt('owner'), address: txt('address', 300), marshal: txt('marshal'), signer: txt('signer'), dated_at: txt('dated_at', 60),
          occupants: Array.isArray(f.occupants) ? f.occupants.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 12) : undefined,
          issued_on: isDate(f.issued_on) ? f.issued_on : undefined, quit_on: isDate(f.quit_on) ? f.quit_on : undefined,
        };
        await letterFor(sb, c, s, id, facts, reason);
        return done('NTQ letter updated.');
      }
      case 'make_letter': {
        if (!c.issued_on) return { ok: false, error: 'Issue the NTQ first.' };
        await letterFor(sb, c, s, id);
        return done('NTQ letter made.');
      }
      case 'rm_prep': {
        const rs = await withWriter(sb, c, id, null, (w) => w.attorneyPrep());
        await set({ rm_sync: { ...(c.rm_sync ?? {}), prep: today } }, `Attorney prep in Rent Manager: ${said(rs)}`);
        await refreshCases(sb, today, caseId).catch(() => null);
        return done(said(rs));
      }
      case 'rm_restore': {
        const rs = await withWriter(sb, c, id, null, (w) => w.restore());
        await set({ rm_sync: { ...(c.rm_sync ?? {}), restored: today } }, `Put back in Rent Manager: ${said(rs)}`);
        await refreshCases(sb, today, caseId).catch(() => null);
        return done(said(rs));
      }
      case 'rm_reinstatement': {
        // The portal makes the Recission Notice (Rent Manager's wording, the PM's signature) and saves it to RM's history.
        const r = await makeReinstatementFor(sb, c, s, id, today);
        await set({ letters: { ...(c.letters ?? {}), reinstatement: r.letter }, rm_sync: { ...(c.rm_sync ?? {}), reinstatement_letter: r.inRm ? today : null } },
          `Reinstatement letter made${r.inRm ? ' and saved to the tenant’s history in Rent Manager' : ` — ⚠ not saved to Rent Manager: ${r.rmError}`}`, 'letter');
        return done(r.inRm ? 'Reinstatement letter made and saved in Rent Manager' : `Letter made; Rent Manager: ${r.rmError}`);
      }
      case 'rm_sync': {
        const rs = await sync({});
        await set({ rm_sync: { ...(c.rm_sync ?? {}), escalated: today } }, `Rent Manager eviction brought up to date: ${said(rs)}`);
        return done(said(rs));
      }

      /* ---- steps people do; overrides need a reason */
      case 'issued': {
        const r = why(note, 'Recording the NTQ as issued by hand');
        await set({ issued_on: needDate(act.on), quit_on: quitDate({ ...c, issued_on: act.on }, s, c.quit_overridden) },
          `Issued recorded by hand ${fmtDay(act.on)} — ${r}`, 'override'); break;
      }
      case 'dnq_override': {
        const r = why(note, 'Going past a “Do NOT issue NTQ” note');
        await set({ dnq_override: r }, `“Do NOT issue NTQ” overridden — ${r}`, 'override'); break;
      }
      case 'marshal':
        await set({ signed_on: needDate(act.on), sent_marshal_on: act.on }, `Printed, signed and sent to the marshal ${fmtDay(act.on)}`); break;
      case 'printed': {
        // Opened to print from the case: printed, signed and sent to the marshal today (one step at Nova).
        const p = printedPatch(c, today);
        if (!p) return done('');
        await set(p, `NTQ printed — signed and sent to the marshal ${fmtDay(p.sent_marshal_on)}`, 'marshal'); break;
      }
      case 'served': {
        const on = needDate(act.on);
        // Served is read from the marshal's return in RM. Typing it in instead is an override.
        const fromDoc = c.signed_ntq?.served_on === on;
        const r = fromDoc ? null : why(note, 'Entering the served date by hand');
        await set({ served_on: on }, `Served ${fmtDay(on)}${r ? ` (by hand — ${r})` : ' (from the marshal’s return)'}`, r ? 'override' : 'served'); break;
      }
      case 'quit': {
        const r = why(note, act.on ? 'Changing the quit date' : 'Putting the quit date back');
        if (act.on) await set({ quit_on: needDate(act.on), quit_overridden: true }, `Quit date set by hand: ${fmtDay(act.on)} — ${r}`, 'override');
        else await set({ quit_overridden: false, quit_on: quitDate(c, s, false) }, `Quit date back to the NTQ’s — ${r}`, 'override');
        break;
      }
      case 'prequit_done': await set({ prequit_sent_on: needDate(act.on) }, `Call list given to the supervisor ${fmtDay(act.on)}`); break;
      case 'hold': { const r = why(note, 'Holding the case'); await set({ hold_until: needDate(act.until) }, `On hold until ${fmtDay(act.until)} — ${r}`, 'override'); break; }
      case 'unhold': { const r = why(note, 'Taking the case off hold early'); await set({ hold_until: null }, `Hold removed — ${r}`, 'override'); break; }
      case 'paid_recheck': {
        /* On the quit date with nothing owed (paid after the NTQ): not to the attorney; the case
           comes back on the 11th of next month to look again (owner, Nov 2026). A normal step:
           no reason needed. */
        if (stageOf(c, s, today) !== 'quit_review') return { ok: false, error: 'Only a case at its quit-day review can wait for the 11th.' };
        /* A small balance can wait for the 11th too (owner's collections lead, Dec 22 2026: "it should always give me
           that option if its under 1000/1 month rent", the attorney's own floor, lowBalance). It only waits for
           the 11th: with the NTQ running out before then there is nothing to come back for. */
        const owes = Number(c.owed_now ?? 0) > 0;
        if (owes && !lowBalance(c)) return { ok: false, error: `The balance is ${money(c.owed_now)}: send the case to the attorney, or hold it with a reason.` };
        /* When the NTQ runs out before the 11th there is nothing to come back for: the case waits a
           week after the payment, so a returned payment is seen, and then closes as paid (owner, Nov 2026). */
        const plan = paidUpPlan(c, s, today);
        if (owes && plan.kind !== 'recheck') return { ok: false, error: `The NTQ runs out ${fmtDay(plan.expires)}, before the 11th: send the case to the attorney, or close it as too low.` };
        const until = plan.until;
        const key = plan.kind === 'recheck' ? 'paid_recheck' : 'paid_close';
        await set({ hold_until: until > today ? until : null, checks: { ...(c.checks ?? {}), [key]: { until, at: new Date().toISOString(), by: id } } },
          (owes ? `Owes ${money(c.owed_now)}, under $1,000 or a month's rent — not to the attorney yet; back on ${fmtDay(until)} to check the balance again`
            : plan.kind === 'recheck' ? `Paid after the NTQ — not to the attorney; back on ${fmtDay(until)} to check the balance again`
            : `Paid after the NTQ, and the NTQ runs out ${fmtDay(plan.expires)}, before the 11th — not to the attorney; close as paid on ${fmtDay(until)}, a week after the payment, if it has not come back`)
          + (note?.trim() ? ` — ${note.trim()}` : ''), 'hold');
        break;
      }
      case 'attorney_go': {
        // No signed NTQ on file (a case brought in from Rent Manager without one): going on needs a reason.
        const noSigned = servedNtqMissing(c, stageOf(c, s, today));
        /* The PM's outreach does not hold the case back (owner's collections lead, Dec 22 2026: "I send a tenant
           to legal regardless if pm reached tenant or not"): it is said on the case, and asks for no reason. */
        const clean = Number(c.owed_now ?? 1) > 0 && !noSigned;
        const r = clean ? (note?.trim() || null) : why(note, noSigned ? 'Sending to the attorney with no signed NTQ on file'
          : 'Sending to the attorney when the balance is paid');
        const calls = c.audit_ok === false ? ' (PM outreach not complete)' : c.audit_ok == null ? ' (before the outreach audit)' : '';
        await set({ checks: { ...c.checks, attorney_go: { done: true, by: id, at: new Date().toISOString() } } },
          `Going to the attorney${calls}${r ? ` — ${r}` : ''}`, clean ? 'attorney_go' : 'override'); break;
      }
      case 'attorney_back': {
        const r = why(note, 'Taking the case back from the attorney file');
        const { attorney_go, ...rest } = c.checks ?? {};
        await set({ checks: rest }, `Back to the quit-day review — ${r}`, 'override'); break;
      }
      case 'sent_attorney': {
        const ready = fileReady(c);
        const r = ready ? null : why(note, c.intake || checkState(c, 'served_ntq').done ? 'Sending an incomplete file to the attorney'
          : 'Sending the file to the attorney with no signed NTQ on file');
        /* An intake's attorney takes four business days more to file the summons (owner, Nov 2026). */
        const patch: Record<string, any> = { sent_attorney_on: needDate(act.on),
          ...(c.intake ? { court: { ...(c.court ?? {}), file_extra_days: INTAKE_FILE_EXTRA_DAYS } } : {}) };
        await set(patch, `File sent to the attorney ${fmtDay(act.on)}${r ? ` — incomplete: ${r}` : ''}`, r ? 'override' : 'sent_attorney');
        /* Recorded now; Rent Manager's eviction moves on to the attorney just after the answer (owner's collections
           lead, Dec 22 2026: sending a month's NTQs to legal one after another, the wait on each made a huge
           difference). What Rent Manager answered is in the case's activity. */
        const rmSb = reviewWriter(sb);
        after(async () => {
          try {
            const rs = await (async () => {
              const a2 = { ...c, ...patch };
              const e = escalation(a2);
              const out: StepResult[] = [];
              await withWriter(rmSb, a2, id, note ?? null, async (w) => {
                if (e.stage) out.push(await w.setStage(e.stage, e.date!, e.fields));
                else if (Object.keys(e.fields).length) out.push(await w.setFields(e.fields));
              });
              return out;
            })();
            const bad = rs.filter((x) => !x.ok);
            if (bad.length) await event(rmSb, { case_id: caseId, by: id, kind: 'override', text: `Rent Manager was not fully moved on to the attorney: ${said(bad)}` });
          } catch (e: any) {
            await event(rmSb, { case_id: caseId, by: id, kind: 'override', text: `Rent Manager was not moved on to the attorney: ${plainRmError(String(e?.message ?? e))}` }).catch(() => {});
          }
        });
        return done('Recorded. Rent Manager is moved on to the attorney in the background; the case’s activity says when.');
      }
      case 'attorney_filed': {
        /* An intake's attorney can be ahead of the portal (owner, Dec 2026: Lorna Jessup, 50-N412, the
           summons already served while the case still waited on its NTQ's quit date). The attorney has
           the case from the intake on; this records the summons, and the case goes on to Legal at the
           return date, whatever the NTQ stages still showed. Only an intake: Nova's own NTQ goes to the
           attorney after its quit date, through the attorney file. */
        if (!c.intake) return { ok: false, error: 'Only an attorney intake can be with the attorney before the quit date. Make the case an attorney intake first.' };
        if (c.sent_attorney_on) return { ok: false, error: 'This case is already with the attorney.' };
        const on = needDate(act.on);
        if (on > today) return { ok: false, error: 'The summons date can be today or earlier.' };
        // With the attorney from the day the intake went (or the summons, if that was earlier or not recorded).
        const sentOn = [intakeSent(c), on].filter(Boolean).sort()[0] as string;
        const patch: Record<string, any> = { sent_attorney_on: sentOn, court: { ...(c.court ?? {}), filed_on: on } };
        await set(patch, `The attorney already filed the summons ${fmtDay(on)}: with the attorney from ${fmtDay(sentOn)}${note?.trim() ? ` — ${note.trim()}` : ''}`, 'sent_attorney');
        const rs = await sync(patch).catch((e) => [{ step: 'rm', ok: false, text: String(e?.message ?? e) }] as StepResult[]);
        return done(`Now on Legal cases: next, the return date. ${said(rs)}`);
      }
      case 'to_intake': {
        // An approved NTQ not yet issued can go to the attorney instead, as an intake.
        if (stageOf(c, s, today) !== 'approved' || c.rm_sync?.issued || c.issued_on) return { ok: false, error: 'Only a NTQ not yet issued can become an attorney intake.' };
        const r = why(note, 'Signing the case off to the attorney as an intake');
        await set({ intake: true }, `Signed off to the attorney as an intake — ${r}`, 'override');
        const res = await issueIntake(sb, { ...c, intake: true }, id, who);
        return done(res.ok ? `Signed off to the attorney · ${res.text}` : `Signed off to the attorney, but the eviction is not started in Rent Manager yet: ${res.text}`);
      }
      case 'make_intake': {
        /* A NTQ case that is really the attorney's from the start (owner, Nov 2026: Lorna Jessup,
           50-N412, the attorney's NTQ served in October, approved here as Nova's own): it becomes an
           intake, and the NTQ fee the portal posted comes off again; the attorney bills the NTQ. */
        if (c.intake) return { ok: false, error: 'This case is already an attorney intake.' };
        if (c.sent_attorney_on) return { ok: false, error: 'This case is already with the attorney.' };
        const r = why(note, 'Making the case an attorney intake');
        const { data: writes } = await sb.from('collections_rm_writes').select('step, ok, response').eq('case_id', caseId);
        const rs: StepResult[] = [];
        await withWriter(sb, c, id, r, async (w) => { rs.push(await w.removeNtqFee(writes ?? [])); })
          .catch((e) => rs.push({ step: 'rm', ok: false, text: String(e?.message ?? e) }));
        await set({ intake: true, rm_sync: { ...(c.rm_sync ?? {}), intake: c.rm_sync?.intake ?? c.issued_on ?? today } },
          `Made an attorney intake — ${r} · ${said(rs)}`, 'override');
        return done(`Now an attorney intake. ${said(rs)}`);
      }
      case 'dates': {
        /* The NTQ's own dates, put in by hand when they happened before the case was in the portal
           (owner, Nov 2026: Lorna Jessup, started and served in October). The quit date follows them
           unless it was set by hand. Never a date ahead of today. */
        // An intake's dates are the attorney's, entered as they come: a normal step, no reason needed.
        const r = c.intake ? (note?.trim() || 'from the attorney') : why(note, 'Changing the NTQ dates');
        const ok = (v: any) => v == null || v === '' || (isDate(v) && v <= today);
        if (!ok(act.issued_on) || !ok(act.served_on)) return { ok: false, error: 'Dates can be today or earlier.' };
        const issued = act.issued_on || c.issued_on;
        const served = act.served_on === '' ? null : (act.served_on ?? c.served_on);
        if (issued && served && served < issued) return { ok: false, error: 'The NTQ cannot be served before it was issued.' };
        const patch: Record<string, any> = { issued_on: issued ?? null, served_on: served ?? null };
        if (issued && (!c.approved_on || c.approved_on > issued)) patch.approved_on = issued;
        if (issued && !c.sent_marshal_on && !c.intake) { patch.sent_marshal_on = issued; patch.signed_on = c.signed_on ?? issued; }
        if (!c.quit_overridden) patch.quit_on = quitDate({ ...c, ...patch }, s, false);
        await set(patch, `NTQ dates set by hand: issued ${fmtDay(issued)}${served ? `, served ${fmtDay(served)}` : ''}${patch.quit_on ? `, quit ${fmtDay(patch.quit_on)}` : ''} — ${r}`, 'override');
        break;
      }
      case 'intake_sent': {
        if (!c.intake) return { ok: false, error: 'This case is not an attorney intake.' };
        const ready = intakeReady(c);
        const r = ready ? null : why(note, 'Sending an incomplete intake to the attorney');
        /* The intake goes to the attorney, who issues and serves the NTQ; the case stays on the NTQ
           stages (owner, Nov 2026), waiting for the date the attorney's NTQ went out. */
        await set({ checks: { ...(c.checks ?? {}), intake_sent: { on: needDate(act.on), by: id, at: new Date().toISOString() } } },
          `Intake sent to the attorney ${fmtDay(act.on)}${r ? ` — incomplete: ${r}` : ''}. Next: the date the attorney's NTQ goes out.`, r ? 'override' : 'intake_sent');
        return done('Recorded. Enter the date the attorney’s NTQ goes out when they tell you.');
      }
      case 'check': {
        const k = [...ATTORNEY_FILE, ...LEDGER_CHANGES, ...RESTORE, ...INTAKE_FILE].find((x) => x.key === act.key);
        const r = k?.auto ? why(note, act.done === null ? 'Handing a tick back to Rent Manager' : 'Ticking by hand what Rent Manager shows')
          : (note?.trim() || null);
        const checks = { ...(c.checks ?? {}) };
        if (act.done === null) delete checks[act.key];
        else checks[act.key] = { done: act.done, by: id, at: new Date().toISOString(), note: r };
        await set({ checks }, `${k?.label ?? act.key}: ${act.done === null ? 'back to Rent Manager' : act.done ? 'done' : 'not done'}${r ? ` — ${r}` : ''}`,
          k?.auto ? 'override' : 'check'); break;
      }
      case 'court': {
        const extra = ['motion_result', 'motion_kind', 'rounds', 'extend', 'default_denials', 'default_denied_on', 'paid_hold'];
        const allowed = new Set([...COURT_FIELDS.map((f) => f.key), ...extra]);
        const label = (k: string) => COURT_FIELDS.find((f) => f.key === k)?.label ?? k.replace(/_/g, ' ');
        const court = { ...(c.court ?? {}) };
        const changed: string[] = [];
        const replaced: string[] = [];
        for (const [k, v] of Object.entries(act.fields ?? {})) {
          if (!allowed.has(k)) continue;
          const now = court[k] ?? null; const next = (v as any) || null;
          if (JSON.stringify(now) === JSON.stringify(next)) continue;
          if (!extra.includes(k)) changed.push(label(k));
          if (now != null && !extra.includes(k)) replaced.push(label(k));
          if (next) court[k] = next; else delete court[k];
        }
        if (!changed.length && JSON.stringify(court) === JSON.stringify(c.court ?? {})) return done('Nothing changed.');
        // A stay of execution: the eviction can't be set before it has passed.
        if (court.eviction_on && court.stay_until && court.eviction_on <= court.stay_until && court.eviction_on !== c.court?.eviction_on) {
          return { ok: false, error: `A stay of execution runs through ${fmtDay(court.stay_until)}: the eviction date can be ${fmtDay(addDays(court.stay_until, 1))} or later.` };
        }
        // A step forward only fills what is empty; changing what was already recorded needs a reason.
        const extending = Boolean(act.fields?.extend) && JSON.stringify(act.fields.extend) !== JSON.stringify(c.court?.extend ?? null);
        const r = extending ? why(note, 'Extending the follow-up date')
          : !act.step && replaced.length ? why(note, `Changing ${replaced.join(', ')}, already recorded`) : null;
        const say = String(act.say ?? '').slice(0, 200) || changed.join(', ');
        await set({ court }, `Court: ${say}${r ? ` — ${r}` : ''}`, r ? 'override' : 'court');
        const rs = c.sent_attorney_on ? await sync({ court }).catch((e) => [{ step: 'rm', ok: false, text: String(e?.message ?? e) }] as StepResult[]) : [];
        return done(`Saved: ${say}. ${said(rs)}`);
      }
      case 'docket': {
        const v = String(act.value ?? '').trim().toUpperCase();
        // A docket already entered is not changed by a slip: it needs a reason.
        const r = c.docket_no && v !== c.docket_no ? why(note, 'Changing the docket number') : null;
        await set({ docket_no: v || null }, `Docket ${v || 'cleared'}${r ? ` (was ${c.docket_no}) — ${r}` : ''}`, r ? 'override' : 'docket');
        const rs = c.sent_attorney_on && v ? await sync({ docket_no: v }).catch((e) => [{ step: 'rm', ok: false, text: String(e?.message ?? e) }] as StepResult[]) : [];
        return done(v ? `Docket ${v} saved — it now links to the case on the court site. ${said(rs)}` : 'Docket cleared.');
      }
      case 'stip': {
        // The schedule and its terms, all at once. A stipulation needs its court document.
        const st = act.stip ?? {};
        const pays = ((st.payments ?? []) as any[]).filter((x) => x?.due).map((x) => ({ ...x, amount: Number(x.amount) || undefined }))
          .sort((a, b) => String(a.due).localeCompare(String(b.due)));
        /* A new stipulation (another one after a non-compliance, or on a motion): the one before is
           kept, whole, under `earlier`, so its terms and payments can still be read (owner, Nov 2026). */
        const prior = c.stip && ((c.stip.payments ?? []).length || c.stip.doc_id) ? c.stip : null;
        const fresh = Boolean(act.fresh && prior);
        if (!st.doc_id && (fresh || !c.stip?.doc_id)) return { ok: false, error: 'Add the stipulation document from the court first.' };
        const { earlier: _e, ...priorOnly } = prior ?? {};
        const earlier = [...((c.stip?.earlier ?? []) as any[]), ...(fresh ? [{ ...priorOnly, ended_on: today, ended: (c.court?.rounds ?? []).slice(-1)[0]?.ended ?? 'A new stipulation' }] : [])];
        const next: any = fresh ? { ...st, payments: pays } : { ...(c.stip ?? {}), ...st, payments: pays };
        /* The close-out invoice (owner, Dec 1 2026). What the portal knows of the charge already on the
           ledger is kept, so a new stipulation edits that charge rather than adding another (owner). */
        const had = (c.stip?.close_out ?? null) as Stip['close_out'];
        const coAmount = Math.round(Number(st.close_out?.amount ?? (fresh ? 0 : had?.amount) ?? 0) * 100) / 100;
        next.close_out = coAmount > 0 || had?.charge_id ? { ...(had ?? {}), amount: coAmount || null } : null;
        if (coAmount > 0 && !next.end_on) return { ok: false, error: 'Enter when the stipulation ends: the close-out invoice is charged on that day.' };
        await set({ stip: { ...next, earlier } }, act.say ? String(act.say).slice(0, 200)
          : `${fresh ? 'New stipulation' : 'Stipulation'}: ${pays.length} payment${pays.length === 1 ? '' : 's'}${next.end_on ? `, ends ${fmtDay(next.end_on)}` : ''}${coAmount > 0 ? `, close-out invoice ${money(coAmount)}` : ''}${fresh ? ' (the earlier one is kept on the case)' : ''}`);
        /* The stipulation itself into the tenant's history in Rent Manager, with its PDF attached, so the
           property managers can open it there (owner, Dec 14 2026). Once per document: a new stipulation's
           document is posted too, an edit of the schedule posts nothing. */
        const stipRm = stipNeedsRm(next) ? await postStipulation(sb, c, id, next, earlier) : '';
        // On the ledger when the amount or the end date is new: posted once, then edited, never added twice.
        const due = coAmount > 0 && (!had?.charge_id || Math.round(Number(had.amount ?? 0) * 100) !== Math.round(coAmount * 100) || had.on !== next.end_on);
        if (!due) { if (stipRm) { revalidatePath('/collections', 'layout'); return done(`Saved. ${stipRm}.`); } break; }
        const refusedRm = await refusal(sb, 'collections.write_rm', 'allow') ?? await refusal(sb, 'collections.cases.balances', 'view');
        if (refusedRm) return done(`Saved.${stipRm ? ` ${stipRm}.` : ''} The close-out invoice was not put on the ledger: ${refusedRm}`);
        // Looked for from the first stipulation on the case, so a charge a person entered by hand is found, not doubled.
        const since = addDays(([...earlier.map((x: any) => x.obtained_on), next.obtained_on].filter(Boolean).sort()[0] ?? today) as string, -3);
        const r = await withWriter(sb, c, id, null, (w) => w.closeOutCharge(coAmount, next.end_on, { chargeId: had?.charge_id ?? null, since }))
          .catch((e) => ({ step: 'close_out', ok: false, text: `The close-out invoice was not put on the ledger: ${plainRmError(String(e?.message ?? e))}` }) as StepResult & { chargeId?: number });
        if (r.ok || r.chargeId) {
          const close_out = { amount: coAmount, on: next.end_on, charge_id: r.chargeId ?? had?.charge_id ?? null, posted_on: today };
          await sb.from('collections_cases').update({ stip: { ...next, earlier, close_out } }).eq('id', caseId);
        }
        await event(sb, { case_id: caseId, by: id, kind: 'rm', text: `${r.ok ? '' : '⚠ '}${r.text}` });
        revalidatePath('/collections', 'layout');
        return done(`Saved.${stipRm ? ` ${stipRm}.` : ''} ${r.ok ? '' : '⚠ '}${r.text}.`);
      }
      case 'stip_paid': {
        // A payment confirmed (or un-confirmed) by a person, with a reason.
        const r = why(note, 'Marking a stipulation payment by hand');
        const pays = ((c.stip?.payments ?? []) as any[]).map((x) => x.due === act.due ? { ...x, paid: act.paid, by: act.paid ? 'hand' : null, paid_on: act.paid ? today : null, late: act.paid ? false : x.late, note: r } : x);
        await set({ stip: { ...(c.stip ?? {}), payments: pays } }, `Stipulation payment due ${fmtDay(act.due)} ${act.paid ? 'marked paid' : 'marked not paid'} by hand — ${r}`, 'override');
        break;
      }
      case 'stip_check': {
        const { checkStipPayments } = await import('@/lib/collections-stip');
        const r = await checkStipPayments(sb, { caseId, today: todayNY() });
        return done(r.checked ? `Checked ${r.checked} payment${r.checked === 1 ? '' : 's'}: ${r.paid} received, ${r.missed} missed.` : 'Nothing due yet to check.');
      }
      case 'invalid': {
        const r = why(note, 'Marking the NTQ not valid');
        await set({ invalid_on: today, invalid_reason: r }, `NTQ not valid — ${r}`, 'override');
        // The reinstatement letter is made at once, ready for the PM.
        try {
          const m = await makeReinstatementFor(sb, c, s, id, today);
          await sb.from('collections_cases').update({ letters: { ...(c.letters ?? {}), reinstatement: m.letter },
            rm_sync: { ...(c.rm_sync ?? {}), reinstatement_letter: m.inRm ? today : null } }).eq('id', caseId);
          await event(sb, { case_id: caseId, by: id, kind: 'letter', text: `Reinstatement letter made${m.inRm ? ' and saved to the tenant’s history in Rent Manager' : ` — ⚠ not saved to Rent Manager: ${m.rmError}`}` });
        } catch (e: any) {
          await event(sb, { case_id: caseId, by: id, kind: 'letter', text: `Reinstatement letter not made: ${plainRmError(String(e?.message ?? e)).slice(0, 200)}` });
        }
        break;
      }
      case 'reinstatement_sent': {
        await set({ reinstatement_sent_on: needDate(act.on) }, `Reinstatement letter emailed by the PM ${fmtDay(act.on)}`);
        const r = await withWriter(sb, c, id, null, (w) => w.closeEviction(['withdraw'],
          `Eviction withdrawn in the Nova portal on ${fmtDay(today)}: the NTQ was not valid; the reinstatement letter was emailed by the PM ${fmtDay(act.on)}.`))
          .catch((e) => ({ ok: false, text: String(e?.message ?? e) }) as StepResult);
        return done(r.text);
      }
      case 'reissue': {
        const early = c.reinstatement_sent_on && today < addDays(c.reinstatement_sent_on, s.reinstatement_wait_days);
        const r = early ? why(note, 'Reissuing before the reinstatement wait is over') : null;
        // The balance carries over from the case itself, read by the server: the person may not see it.
        const admin = balanceWriter(sb);
        const { data: owed } = await admin.from('collections_cases').select('owed_now, rent').eq('id', c.id).single();
        const { data: n, error: e } = await admin.from('collections_cases').insert({
          location_id: c.location_id, location_name: c.location_name, tenant_id: c.tenant_id,
          tenant_display_id: c.tenant_display_id, name: c.name, property_short: c.property_short,
          property_name: c.property_name, unit: c.unit, rm_unit_id: c.rm_unit_id ?? null, manager_name: c.manager_name, previous_case_id: c.id,
          balance_at_ntq: owed?.owed_now ?? null, owed_now: owed?.owed_now ?? null, rent: owed?.rent ?? null, approved_on: today, created_by: id,
          is_test: Boolean(c.is_test), test_days: c.test_days ?? 0,
        }).select('id').single();
        if (e) throw new Error(e.message);
        await set({ status: 'closed', outcome: 'reissued', closed_on: today }, `Reissued as a new NTQ${r ? ` — early: ${r}` : ''}`, r ? 'override' : 'close');
        await event(sb, { case_id: n.id, by: id, kind: 'approved', text: 'Reissued after reinstatement' });
        return done('New NTQ case opened — issue it in Rent Manager from the new case.');
      }
      case 'close': {
        if (!OUTCOMES[act.outcome]) return { ok: false, error: 'Pick how it ended.' };
        // The normal end of the process needs no note (owner, Nov 2026); anything else says why.
        const ask = closeReason(c, act.outcome);
        const r = ask ? why(note, ask) : (note?.trim() || null);
        /* Too low for the attorney: closed in the portal now; its eviction stays open in Rent Manager
           so the PMs keep calling, and the morning job closes it on the month's last weekday, before
           the next rent posts (owner, Nov 2026). */
        if (act.outcome === 'low_balance') {
          const on = lowBalanceRmClose(today);
          await set({ status: 'closed', outcome: act.outcome, closed_on: today, checks: { ...(c.checks ?? {}), rm_close_on: on } },
            `Closed: ${OUTCOMES[act.outcome]} (${money(c.owed_now ?? 0)})${r ? ` — ${r}` : ''}. The eviction stays open in Rent Manager for the PMs to keep calling; it is closed there on ${fmtDay(on)}.`, ask ? 'override' : 'close');
          return done(`Closed in the portal. The eviction stays open in Rent Manager until ${fmtDay(on)}, then the portal closes it.`);
        }
        await set({ status: 'closed', outcome: act.outcome, closed_on: today }, `Closed: ${OUTCOMES[act.outcome]}${r ? ` — ${r}` : ''}`, ask ? 'override' : 'close');
        const rs: StepResult[] = [];
        await withWriter(sb, c, id, r, async (w) => {
          rs.push(await w.closeEviction(OUTCOME_RM[act.outcome] ?? [],
            `Case closed in the Nova portal on ${fmtDay(today)}: ${OUTCOMES[act.outcome]}${r ? ` — ${r}` : ''}. Closed by ${who}.`));
          /* Evicted after a non-compliance: the stipulation was broken, so its close-out invoice is
             taken off the ledger (owner, Dec 1 2026; only when evicted, not on a move-out). */
          if (evictedAfterStip(c, act.outcome)) {
            const first = [...((c.stip?.earlier ?? []) as any[]).map((x) => x.obtained_on), c.stip?.obtained_on].filter(Boolean).sort()[0];
            rs.push(await w.removeCloseOut({ chargeId: c.stip?.close_out?.charge_id ?? null, since: first ? addDays(first, -3) : null })
              .catch((e) => ({ step: 'close_out_removed', ok: false, text: `The close-out invoice was not removed: ${plainRmError(String(e?.message ?? e))}` })));
          }
          if (c.sent_attorney_on) rs.push(...await w.restore());
        }).catch((e) => rs.push({ step: 'rm', ok: false, text: String(e?.message ?? e) }));
        /* A Rent Manager step that failed is said as a failure, not inside a "Closed." note that read as
           done (Dec 16 2026: three closes left their NTQ open in Rent Manager and nobody saw why). */
        const bad = rs.filter((x) => !x.ok);
        if (bad.length) { revalidatePath('/collections', 'layout');
          return { ok: false, error: `Closed in the portal, but Rent Manager was not fully updated: ${bad.map((x) => x.text).join(' · ')}. Close the eviction in Rent Manager by hand.` }; }
        return done(`Closed. ${said(rs)}`);
      }
      case 'letter_keep': {
        // Keeping a NTQ letter the Letters page suggests removing: this suggestion stays quiet; a new payment or promise asks again.
        const r = why(note, 'Keeping a letter suggested to remove');
        await set({ checks: { ...(c.checks ?? {}), letter_keep: { key: String(act.key).slice(0, 80), by: id, at: new Date().toISOString(), note: r } } },
          `NTQ letter kept although suggested to remove — ${r}`, 'override'); break;
      }
      case 'reopen': { const r = why(note, 'Reopening a closed case'); await set({ status: 'open', outcome: null, closed_on: null }, `Reopened — ${r}`, 'override'); break; }
      case 'note':
        if (!act.text.trim()) return { ok: false, error: 'Write the note first.' };
        await event(sb, { case_id: caseId, by: id, kind: 'note', text: act.text.trim().slice(0, 2000) }); break;
    }
    return done();
  } catch (e) { return fail(e); }
}

/**
 * One NTQ step for many cases at once (owner, Nov 2026): the steps that need only a date, or a
 * date and one reason that can be the same for every case (BULK_STEPS). Each case goes through
 * caseAction, with all its own checks; one that is refused is listed and the rest go on.
 */
export async function bulkCaseAction(ids: string[], stage: string, on: string, note?: string): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  const step = BULK_STEPS[stage as StageKey];
  if (!step) return { ok: false, error: 'This stage has no step that can be done for many cases at once.' };
  if (!isDate(on)) return { ok: false, error: 'Pick the date.' };
  if (on > todayNY()) return { ok: false, error: 'The date can’t be in the future.' };
  const list = [...new Set((ids ?? []).filter((x) => /^[0-9a-f-]{36}$/.test(x)))].slice(0, 200);
  if (!list.length) return { ok: false, error: 'Tick the cases first.' };
  if (step.note) { try { why(note, step.note); } catch (e) { return fail(e); } }
  try {
    const s = await loadSettings(sb);
    const { data: rows } = await sb.from('collections_cases_seen').select('*').in('id', list);
    let n = 0; const notDone: string[] = [];
    for (const c of rows ?? []) {
      // Only cases still at that stage: one that moved on since the page was opened is left alone.
      if (stageOf(c, s, caseDay(c, todayNY())) !== stage) { notDone.push(`${c.name}: no longer at ${stageLabel(stage as StageKey)}`); continue; }
      const r = await caseAction(c.id, { a: step.act, on } as CaseAct, note);
      if (r.ok) n++; else notDone.push(`${c.name}: ${(r as { error: string }).error}`);
    }
    const missing = list.length - (rows ?? []).length;
    return done(`${n} case${n === 1 ? '' : 's'} ${step.done} ${fmtDay(on)}`
      + `${notDone.length ? ` · not done: ${notDone.join('; ')}` : ''}${missing > 0 ? ` · ${missing} not found` : ''}.`);
  } catch (e) { return fail(e); }
}

/** The case, if this person can open it (their own session: row rules and property limit) and it is at the stage. */
async function identityCase(caseId: string) {
  const { sb, id, error } = await me([['collections.cases', 'view'], ['collections.cases.identity', 'view']]);
  if (!id) return { error: error! };
  const { data: c } = await sb.from('collections_cases_seen').select('id, name, location_id, tenant_id, status, sent_attorney_on, court, closed_on')
    .eq('id', caseId).maybeSingle();
  if (!c) return { error: 'That case isn’t one you can open.' };
  if (!identityOpen(c)) return { error: 'The SSN and date of birth are shown only on a legal case at its return date.' };
  return { sb, id, c };
}

/**
 * The tenant's SSN and date of birth, read from Rent Manager for the person asking, for the attorney
 * (owner, Dec 10 2026). Read as the case page opens so Show is instant (owner: "I want it to be
 * instant"); the page keeps them masked in memory and never stores them. Needs Cases › Tenant identity
 * (off unless turned on), on an open legal case at its return date, both checked here. Each Show is
 * recorded by identityShown. See lib/collections-identity.ts.
 */
export async function loadIdentity(caseId: string): Promise<Result & { people?: Occupant[] }> {
  const got = await identityCase(caseId);
  if ('error' in got) return { ok: false, error: got.error };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected, so the SSN and date of birth can’t be read.' };
  try {
    const { c } = got;
    return await withRm(async (rm) => {
      const contacts = await rm.getAll('Contacts', c.location_id, {
        fields: 'ContactID,ParentID,ParentType,IsPrimary,IsActive,FirstName,LastName,DateOfBirth,FederalTaxID', filters: `ParentID,eq,${Number(c.tenant_id)}`,
      });
      // Everyone listed on the tenant, not only the primary contact (owner, Dec 14 2026).
      const people = occupantsFrom(contacts, c.tenant_id, c.name ?? 'The tenant').slice(0, 12);
      /* FederalTaxID above is always masked to the last four, for every login. The whole number comes only
         from GET Contacts/{ContactID}/RetrieveUnmaskedSSN — not in Rent Manager's API documentation; Rent
         Manager API Support gave it (ticket 2762642, Dec 14 2026). Asked only for a contact with an SSN
         at all; if it fails, the last four still show and the card says so. Never logged or stored. */
      await Promise.all(people.map(async (p) => {
        if (!p.ssn || !p.contactId) return;
        try {
          const full = unmaskedSsn((await rm.request('GET', unmaskedSsnPath(p.contactId), { locationId: c.location_id })).data);
          if (full) p.ssn = full;
        } catch { /* keep the last four */ }
      }));
      return { ok: true, people: people.map((p) => ({ ...p, contactId: null })) };
    });
  } catch (e) { return fail(e) as any; }
}

/** Records on the case that this person showed or copied the SSN and date of birth (who and when, never the numbers). */
export async function identityShown(caseId: string, how: 'shown' | 'copied'): Promise<Result> {
  const got = await identityCase(caseId);
  if ('error' in got) return { ok: false, error: got.error };
  /* Written with the server's client once the checks above have passed: someone who may only view the
     case writes nothing else on it, but every look at these numbers is still kept. */
  const { error: logErr } = await event(supabaseAdmin() ?? got.sb, { case_id: got.c.id, by: got.id, kind: 'identity',
    text: how === 'copied' ? 'SSN and date of birth copied, read from Rent Manager (not kept in the portal)'
      : 'SSN and date of birth shown, read from Rent Manager (not kept in the portal)' });
  return logErr ? { ok: false, error: 'This look couldn’t be recorded on the case.' } : { ok: true };
}

export async function refreshNow(caseId?: string): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected.' };
  try {
    const r = await refreshCases(sb, todayNY(), caseId);
    // Every caller reads through useRmRead, which refreshes the page itself afterwards: revalidating
    // here too rendered the page twice and held the answer back (owner, Dec 16 2026: cases slow to open).
    return decided(`Read ${r.refreshed} case${r.refreshed === 1 ? '' : 's'} from Rent Manager.`);
  } catch (e) { return fail(e); }
}

export async function sendPrequitNow(ids?: string[]): Promise<Result> {
  const { sb, id, error } = await me(EMAIL);
  if (!id) return { ok: false, error: error! };
  try {
    const origin = portalUrl();
    // A test case: the call list goes to the person testing, marked as a test.
    if (ids?.length) {
      const { data: tests } = await sb.from('collections_cases_seen').select('*').in('id', ids).eq('is_test', true);
      if (tests?.length) {
        const { data: u } = await sb.auth.getUser();
        const to = u.user?.email;
        if (!to) return { ok: false, error: 'Your account has no email address.' };
        const { prequitEmail, prequitSubject } = await import('@/lib/collections-run');
        const { sendMail } = await import('@/lib/mailer');
        await sendMail(to, `[Test] ${prequitSubject(tests.length)}`, prequitEmail(tests, origin));
        for (const c of tests) {
          await sb.from('collections_cases').update({ prequit_sent_on: caseDay(c, todayNY()) }).eq('id', c.id);
          await event(sb, { case_id: c.id, by: id, kind: 'prequit', text: `Test: call list sent to ${to} (in real use: the supervisor)` });
        }
        revalidatePath('/collections', 'layout');
        return done(`Test call list sent to ${to}.`);
      }
    }
    const r = await sendPrequit(sb, todayNY(), origin, { ids });
    return r.sent ? done(`Call list sent (${r.sent}).`) : { ok: false, error: r.reason ?? 'Nothing sent.' };
  } catch (e) { return fail(e); }
}

/* --------------------------------------------------------------- setup */

/* Collections setup is broken into sections, each its own part (owner, Nov 2026): a save writes only
   the fields of the sections the person can change (lib/collections-settings-sections). */
export async function saveSettings(fd: FormData): Promise<Result> {
  const sb0 = await supabaseServer();
  const mine = (await Promise.all(Object.keys(SETTING_SECTIONS).map(async (k) => (await refusal(sb0, k, 'edit')) ? null : k)))
    .filter(Boolean) as string[];
  // No section to change is a refusal (it is not enough to see the page or hold only Testing).
  const { sb, id, error } = await me(mine.length ? [] : [['collections.settings.timeline', 'edit']]);
  if (!id) return { ok: false, error: error! };
  const writable = new Set(mine.flatMap((k) => SETTING_SECTIONS[k]));
  const num = (k: string, lo: number, hi: number) => {
    const n = Number(fd.get(k));
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${k.replace(/_/g, ' ')} must be ${lo}–${hi}.`);
    return n;
  };
  const email = (k: string) => {
    const v = String(fd.get(k) ?? '').trim();
    if (v && !v.split(',').every((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim()))) throw new Error(`${k.replace(/_/g, ' ')} is not an email.`);
    return v || null;
  };
  try {
    const patch = {
      review_day: num('review_day', 1, 28), review_friday_to_monday: fd.get('review_friday_to_monday') === 'on', min_balance: num('min_balance', 0, 100000),
      quit_days: num('quit_days', 1, 120), validity_days: num('validity_days', 10, 365),
      reinstatement_wait_days: num('reinstatement_wait_days', 0, 90), prequit_days: num('prequit_days', 0, 20),
      quit_from: fd.get('quit_from') === 'issued' ? 'issued' : 'served',
      excluded_codes: String(fd.get('excluded_codes') ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean),
      location_ids: String(fd.get('location_ids') ?? '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0),
      lead_email: email('lead_email'), supervisor_email: email('supervisor_email'),
      attorney_email: email('attorney_email'), marshal_email: email('marshal_email'),
      automation_on: fd.get('automation_on') === 'on', ai_on: fd.get('ai_on') === 'on',
      ntq_template_name: String(fd.get('ntq_template_name') ?? '').trim() || 'NTQ Letter (Nonpayment of Rent)',
      reinstatement_template_name: String(fd.get('reinstatement_template_name') ?? '').trim() || 'Recission Notice',
      ntq_fee: num('ntq_fee', 0, 1000),
      letter_merge_path: (() => { const v = String(fd.get('letter_merge_path') ?? '').trim();
        if (v && !/^LetterTemplates\/(\{id\}|\d+)\/[A-Za-z]+$/.test(v)) throw new Error('Letter merge path must look like LetterTemplates/{id}/Merge.');
        return v || null; })(),
      // An empty list would match every payment there is, and the morning run would re-allocate them all.
      online_refs: (() => { const v = String(fd.get('online_refs') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
        if (!v.length) throw new Error('Give at least one online payment reference (ePay, Web Pay…).');
        return v; })(),
      alloc_lookback_days: num('alloc_lookback_days', 0, 31),
      alloc_auto_fix: fd.get('alloc_auto_fix') === 'on',
      paid_threshold: num('paid_threshold', 0, 100000),
      rm_tenant_url: (() => { const v = String(fd.get('rm_tenant_url') ?? '').trim();
        if (v && !/^https:\/\/[^\s]+$/.test(v)) throw new Error('The Rent Manager link must start with https://');
        return v || null; })(),
      excluded_properties: String(fd.get('excluded_properties') ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d+:\d+$/.test(x)),
      performance_excluded_properties: String(fd.get('performance_excluded_properties') ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d+:\d+$/.test(x)),
      letter_profiles: (() => {
        const raw = String(fd.get('letter_profiles') ?? '');
        if (!raw) return undefined;
        const v = JSON.parse(raw);
        const out: Record<string, any> = {};
        for (const [k, p] of Object.entries(v as Record<string, any>)) {
          if (!/^(default|\d+)$/.test(k)) continue;
          out[k] = { signer: String(p?.signer ?? '').slice(0, 120), marshal: String(p?.marshal ?? '').slice(0, 120), dated_at: String(p?.dated_at ?? '').slice(0, 60),
            by_city: Object.fromEntries(Object.entries((p?.by_city ?? {}) as Record<string, any>)
              .map(([c, m]) => [String(c).trim().slice(0, 60), String(m ?? '').trim().slice(0, 120)]).filter(([c, m]) => c && m).slice(0, 30)),
            marshal_emails: Object.fromEntries(Object.entries((p?.marshal_emails ?? {}) as Record<string, any>)
              .map(([m, e]) => [String(m).trim().slice(0, 120), String(e ?? '').trim().slice(0, 160)])
              .filter(([m, e]) => m && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)).slice(0, 30)) };
        }
        return out;
      })(),
      right_to_counsel_path: (() => { const v = String(fd.get('right_to_counsel_path') ?? ''); return v.startsWith('templates/') && !v.includes('..') ? v : null; })(),
      calls_per_run: num('calls_per_run', 0, 500),
      // Each email's CC list (Setup › People). Left out of the form, it stays as it is.
      email_cc: (() => { const raw = String(fd.get('email_cc') ?? ''); return raw ? cleanCc(JSON.parse(raw)) : undefined; })(),
    };
    const mineOnly: Record<string, unknown> = Object.fromEntries(Object.entries(patch).filter(([k, x]) => writable.has(k) && x !== undefined));
    mineOnly.updated_at = new Date().toISOString();
    const { error: e } = await sb.from('collections_settings').update(mineOnly).eq('id', true);
    if (e) throw new Error(e.message);
    return done('Saved.');
  } catch (e) { return fail(e); }
}

/** The PM details changed in Setup, saved together with the rest of the form. */
export async function savePmContacts(list: { name: string; email: string; phone: string }[]): Promise<Result> {
  const { sb, id, error } = await me([['collections.settings.people', 'edit']]);
  if (!id) return { ok: false, error: error! };
  for (const x of list) {
    const v = x.email.trim();
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, error: `${x.name}: not an email.` };
  }
  const { error: e } = await sb.from('collections_pm_contacts')
    .upsert(list.map((x) => ({ manager_name: x.name, email: x.email.trim() || null, phone: x.phone.trim() || null })));
  return e ? fail(e) : done('Saved.');
}

export async function savePmContact(name: string, emailV: string, phone: string): Promise<Result> {
  const { sb, id, error } = await me([['collections.settings.people', 'edit']]);
  if (!id) return { ok: false, error: error! };
  const v = emailV.trim();
  if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, error: 'Not an email.' };
  const { error: e } = await sb.from('collections_pm_contacts')
    .upsert({ manager_name: name, email: v || null, phone: phone.trim() || null });
  return e ? fail(e) : done('Saved.');
}

/* ------------------------------------------------- online payment allocations */

async function allocOpts(sb: any) {
  const s = await loadSettings(sb);
  const names = await withRm(async (rm) => {
    const r = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
    return new Map((Array.isArray(r.data) ? r.data : []).map((l: any) => [Number(l.LocationID), String(l.FriendlyName || l.Name)]));
  });
  return { locs: s.location_ids.map((l) => ({ id: l, name: names.get(l) ?? `Location ${l}` })),
    opts: { refs: s.online_refs, s8: s.excluded_codes, lookback: s.alloc_lookback_days } };
}

export async function scanAllocationsNow(): Promise<Result> {
  const { sb, id, error } = await me(PAYMENTS);
  if (!id) return { ok: false, error: error! };
  { const whole = await everyPropertyRefusal(sb); if (whole) return { ok: false, error: whole }; }
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected.' };
  try {
    const { locs, opts } = await allocOpts(sb);
    const r = await scanAll(sb, locs, opts);
    return done(`${r.checked} online payments checked · ${r.flagged} tenant${r.flagged === 1 ? '' : 's'} to fix`
      + `${r.failed.length ? ` · could not read: ${r.failed.join('; ')}` : ''}`);
  } catch (e) { return fail(e); }
}

/** Writes the chosen tenants' proposals to Rent Manager. */
export async function fixAllocations(ids: string[]): Promise<{ ok: boolean; results: FixOutcome[]; error?: string }> {
  const { sb, id, error } = await me(PAYMENTS);
  if (!id) return { ok: false, results: [], error: error! };
  const { data: rows } = await sb.from('collections_alloc_groups').select('*').in('id', ids).eq('status', 'proposed');
  if (!rows?.length) return { ok: false, results: [], error: 'Nothing chosen is waiting to be fixed.' };
  const results = await fixRows(sb, rows, id);
  revalidatePath('/collections', 'layout');
  return { ok: results.some((r) => r.ok), results };
}

/** Reads one tenant again from Rent Manager: back to "To fix" with fresh figures, or cleared. */
export async function recheckAllocation(rowId: string): Promise<Result> {
  const { sb, id, error } = await me(PAYMENTS);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: row } = await sb.from('collections_alloc_groups').select('*').eq('id', rowId).single();
    if (!row) return { ok: false, error: 'Not found.' };
    // A fresh read decides again: let a failed or stale row be overwritten.
    await sb.from('collections_alloc_groups').update({ status: 'proposed', note: null }).eq('id', rowId);
    const { opts } = await allocOpts(sb);
    const scan = await scanAll(sb, [{ id: row.location_id, name: row.location_name }], { ...opts, only: [row.tenant_id], from: row.month });
    if (scan.failed.length) {
      await sb.from('collections_alloc_groups').update({ status: row.status, note: row.note }).eq('id', rowId);
      return { ok: false, error: `Could not read Rent Manager: ${scan.failed.join('; ')}` };
    }
    let { data: after } = await sb.from('collections_alloc_groups').select('status').eq('id', rowId).single();
    // The fresh read found nothing wrong with this month any more (no payment left with an issue).
    if (after?.status === 'proposed') {
      const { data: fresh } = await sb.from('collections_alloc_groups').select('found_at').eq('id', rowId).single();
      if (fresh && fresh.found_at === row.found_at) {
        await sb.from('collections_alloc_groups').update({ status: 'resolved', note: 'Read again: nothing left to fix.' }).eq('id', rowId);
        after = { status: 'resolved' };
      }
    }
    return done(after?.status === 'proposed' ? `${row.name}: read again — back in “To fix”.`
      : after?.status === 'resolved' ? `${row.name}: nothing to fix any more.` : `${row.name}: ${after?.status}.`);
  } catch (e) { return fail(e); }
}

/** Leaving a tenant's payments as Rent Manager put them goes against the rule: it needs a reason. */
export async function dismissAllocations(ids: string[], note: string): Promise<Result> {
  const { sb, id, error } = await me(PAYMENTS);
  if (!id) return { ok: false, error: error! };
  try {
    const r = why(note, 'Leaving payments allocated against the rule');
    await sb.from('collections_alloc_groups').update({ status: 'dismissed', note: r, decided_by: id, decided_at: new Date().toISOString() })
      .in('id', ids).in('status', ['proposed', 'failed', 'stale', 'manual', 'excluded']);
    return done(`${ids.length} left as is.`);
  } catch (e) { return fail(e); }
}

/** The tenant's ledger and each payment's allocation, read live from Rent Manager. */
/** Who may read a tenant's ledger, and which tenant: null when they may, else why not. */
async function ledgerRefusal(locationId: number, tenantId: number): Promise<string | null> {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return 'Not signed in.';
  // Read live from Rent Manager under Nova's login, so the check is made here. The ledger shows on a
  // case (Balances and ledger), a review row (Tenant details) and a payment check (owner's rule 2).
  const refused = await refusalAny(sb, [['collections.cases.balances', 'view'], ['collections.review.tenant', 'view'],
    ['collections.payments.checks', 'view']]);
  if (refused) return refused;
  // Only the locations Collections is set up for: the one Rent Manager login can open every one.
  const s = await loadSettings(sb);
  if (!s.location_ids.includes(Number(locationId))) return 'That location is not one Collections works.';
  /* Someone limited to certain properties may read only a tenant the portal already shows
     them: a case, a review row or a payment check of theirs (read with their own session,
     so the property limit decides), in that tenant's own location. */
  if (await isLimited(sb)) {
    const mine = async (t: string) => (await sb.from(t).select('location_id').eq('location_id', locationId)
      .eq('tenant_id', tenantId).limit(1)).data?.length;
    if (!(await mine('collections_cases')) && !(await mine('collections_reviews')) && !(await mine('collections_alloc_groups'))) {
      return 'That tenant isn’t at one of your properties.';
    }
  }
  return null;
}

/** Six months of the ledger with each payment's allocation: for checking how payments were applied. */
export async function ledgerFor(locationId: number, tenantId: number): Promise<{ ok: boolean; data?: any; error?: string }> {
  const refused = await ledgerRefusal(locationId, tenantId);
  if (refused) return { ok: false, error: refused };
  try { return { ok: true, data: await tenantLedger(locationId, tenantId) }; }
  catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

/** The whole ledger as Rent Manager prints it: every charge, payment and credit, with the running balance. */
export async function fullLedgerFor(locationId: number, tenantId: number): Promise<{ ok: boolean; data?: RmLedger; error?: string }> {
  const refused = await ledgerRefusal(locationId, tenantId);
  if (refused) return { ok: false, error: refused };
  try { return { ok: true, data: await tenantTransactions(locationId, tenantId) }; }
  catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

/* ------------------------------------------------------- court documents */

/**
 * A court document the browser has already put in private storage (files go
 * straight there, past the size limit on a request). Read here so the court
 * dates can be filled from it.
 */
export async function addCourtDoc(caseId: string, path: string, name: string): Promise<Result & { reading?: any; docId?: string }> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    if (!path.startsWith(`${caseId}/`) || path.includes('..')) return { ok: false, error: 'That file is not in this case.' };
    const dl = await sb.storage.from('collections-docs').download(path);
    if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'The file did not upload.');
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50)) return { ok: false, error: 'Only PDF court documents can be added.' };
    let reading: any = null;
    try { reading = await readCourtDoc(sb, bytes, caseId); } catch (e: any) { reading = { error: String(e?.message ?? e).slice(0, 200) }; }
    const { data: doc, error: e } = await sb.from('collections_court_docs').insert({
      case_id: caseId, title: reading?.title || name, filed_on: reading?.doc_date ?? null, source: 'upload',
      storage_path: path, size_bytes: bytes.length, summary: reading, added_by: id,
    }).select('id').single();
    if (e) throw new Error(e.message);
    await event(sb, { case_id: caseId, by: id, kind: 'doc', text: `Court document added: ${reading?.title || name}` });
    revalidatePath('/collections', 'layout');
    return { ok: true, message: 'Added.', reading, docId: doc.id };
  } catch (e) { return fail(e); }
}

/**
 * The stipulation from the court, uploaded on a case: kept under Court
 * documents and read (handwriting included) so its schedule fills itself in.
 * Nothing is saved to the schedule until a person checks it and saves.
 */
export async function addStipulation(caseId: string, path: string, name: string): Promise<Result & { docId?: string; reading?: StipReading | null; readError?: string }> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    if (!path.startsWith(`${caseId}/`) || path.includes('..')) return { ok: false, error: 'That file is not in this case.' };
    const dl = await sb.storage.from('collections-docs').download(path);
    if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'The file did not upload.');
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50)) return { ok: false, error: 'The stipulation must be a PDF.' };
    let reading: StipReading | null = null; let readError: string | undefined;
    try { reading = await readStipulation(sb, bytes, caseId); } catch (e: any) { readError = String(e?.message ?? e).slice(0, 200); }
    const { data: doc, error: e } = await sb.from('collections_court_docs').insert({
      case_id: caseId, title: `Stipulated Agreement${reading?.agreed_on ? ` ${reading.agreed_on}` : ''}`, filed_on: reading?.agreed_on ?? null, source: 'upload',
      storage_path: path, size_bytes: bytes.length, summary: reading ? { kind: 'stipulation', summary: `Stipulation: ${reading.payments.length} payments`, stipulation: 'yes', docket_no: reading.docket_no } : null, added_by: id,
    }).select('id').single();
    if (e) throw new Error(e.message);
    await event(sb, { case_id: caseId, by: id, kind: 'doc', text: `Stipulation added${reading ? ` and read: ${reading.payments.length} payments` : ''}` });
    return { ok: true, message: reading ? 'Read — check the schedule, then save.' : 'Added.', docId: doc.id, reading, readError };
  } catch (e) { return fail(e); }
}

/**
 * A served NTQ on its way onto a case — one uploaded on the case, or one part
 * of a batch. Checked against the case first (names, unit, quit date); kept on
 * the case; posted to the tenant's history in Rent Manager with the PDF.
 */
async function attachServed(sb: any, by: string, c: any, path: string, name: string,
  r: any | null, problem: string | null, anyway?: string): Promise<Result & { mismatch?: string }> {
  // The cross-check: the NTQ must be this tenant's before it is kept or sent to Rent Manager.
  if (r) {
    const m = ntqMatches(c, r);
    if (!m.ok && !(anyway && anyway.trim().length >= 5)) {
      await sb.storage.from('collections-docs').remove([path]).catch(() => null);
      return { ok: false, mismatch: m.why, error: `This NTQ ${m.why}. Nothing was attached or sent to Rent Manager.` };
    }
    if (!m.ok) await event(sb, { case_id: c.id, by, kind: 'override', text: `Served NTQ attached although it ${m.why} — ${anyway!.trim()}` });
  }
  const at = new Date().toISOString();
  const servedOn = r?.served_on && isDate(r.served_on) ? r.served_on as string : null;
  const ok = Boolean(r?.is_ntq && r?.signed && r?.marshal_return);
  /* The case was read through the view that leaves out Tenant identity and the paid-since figure for
     someone without those parts. Writing that copy of `auto` back would erase them from the case, so the
     three flags this sets are merged into the row's own `auto`, read here on the server and never sent
     back to the page. */
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal has no service key to save with.' };
  const { data: row } = await admin.from('collections_cases').select('auto').eq('id', c.id).maybeSingle();
  const patch: Record<string, any> = {
    signed_ntq: { ...(r ?? {}), ok, source: 'portal', path, title: name, uploaded_on: todayNY(), read_at: at,
      ...(problem ? { problems: problem } : {}) },
    auto: { ...(row?.auto ?? {}), served_ntq: true, ntq_checked: ok, served_doc_on: todayNY() },
    updated_at: at,
  };
  if (!c.sent_marshal_on) { patch.sent_marshal_on = c.issued_on ?? todayNY(); patch.signed_on = patch.sent_marshal_on; }
  if (servedOn && !c.served_on) patch.served_on = servedOn;
  const s = await loadSettings(sb);
  const q = quitDate({ ...c, ...patch }, s, c.quit_overridden);
  if (q !== c.quit_on) patch.quit_on = q;
  // Into Rent Manager too: a note on the tenant with the served NTQ attached.
  let rmText = '';
  try {
    const dl = await sb.storage.from('collections-docs').download(path);
    if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'file not found');
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    const posted = await withWriter(sb, c, by, null, (w) => w.postServedNtq(bytes, name, patch.served_on ?? servedOn));
    patch.signed_ntq.rm_note_id = posted.noteId;
    rmText = ' · posted to Rent Manager';
  } catch (e: any) { rmText = ` · not posted to Rent Manager: ${plainRmError(String(e?.message ?? e)).slice(0, 160)}`; }
  const { error: e } = await sb.from('collections_cases').update(patch).eq('id', c.id);
  if (e) throw new Error(e.message);
  /* `auto` is left out of the undo: anyone who can see the case's activity reads an undo, and the full
     `auto` holds Tenant identity and the paid-since figure. The next read of Rent Manager works those three
     flags out again from `signed_ntq`, which the undo puts back. */
  const undoServed = Object.fromEntries(Object.keys(patch).filter((k) => k !== 'updated_at' && k !== 'auto').map((k) => [k, c[k] ?? null]));
  await event(sb, { case_id: c.id, by, kind: 'served_doc', undo: undoServed,
    undo_rm: patch.signed_ntq?.rm_note_id ? 'In the tenant’s history in Rent Manager: delete the note “Served NTQ … Uploaded from the Nova portal” (with its PDF).' : null, text: problem ? `Served NTQ uploaded (${name}); it could not be read: ${problem}${rmText}`
    : ok ? `Served NTQ uploaded and checked: signed, served ${fmtDay(servedOn)}${rmText}` : `Served NTQ uploaded; not complete: ${r?.problems || 'see the case'}${rmText}` });
  return { ok: true, message: (problem ? 'Uploaded. It could not be read — enter the served date by hand.'
    : ok ? `Uploaded and checked · served ${fmtDay(servedOn)}` : `Uploaded · ${r?.problems || 'not complete'}`) + rmText };
}

/** The served NTQ back from the marshal, uploaded on the case: checked, read, kept, posted to Rent Manager. */
export async function addServedNtq(caseId: string, path: string, name: string, anyway?: string): Promise<Result & { mismatch?: string }> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    if (!path.startsWith(`${caseId}/`) || path.includes('..')) return { ok: false, error: 'That file is not in this case.' };
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
    if (!c) return { ok: false, error: 'Not found.' };
    const { data: link, error: le } = await sb.storage.from('collections-docs').createSignedUrl(path, 600);
    if (le || !link?.signedUrl) throw new Error(le?.message ?? 'The file did not upload.');
    let r: any = null; let problem: string | null = null;
    try { r = await readSignedNtq(sb, link.signedUrl, caseId); } catch (e: any) { problem = String(e?.message ?? e).slice(0, 200); }
    const res = await attachServed(sb, id, c, path, name, r, problem, anyway);
    if (res.ok) revalidatePath('/collections', 'layout');
    return res;
  } catch (e) { return fail(e); }
}

/** A batch of served NTQs in one PDF: read once, each tenant's pages matched to a case. Nothing is attached yet. */
export async function proposeServedBatch(path: string): Promise<{ ok: boolean; pages?: number; groups?: BatchProposal[];
  cases?: { id: string; name: string; unit: string | null; property_short: string | null }[]; error?: string }> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    if (!path.startsWith('batches/') || path.includes('..')) return { ok: false, error: 'Not a batch file.' };
    // A batch holds many tenants' notices, from any property.
    { const whole = await everyPropertyRefusal(sb); if (whole) return { ok: false, error: whole }; }
    const r = await proposeBatch(sb, path);
    const { data: cases } = await sb.from('collections_cases_seen').select('id, name, unit, property_short, signed_ntq')
      .eq('status', 'open').not('issued_on', 'is', null).order('name');
    // Only cases still waiting for their served NTQ can be chosen; one already on file is never added twice.
    const open = (cases ?? []).filter((c: any) => servedFileOn(c) === null)
      .map(({ id, name, unit, property_short }: any) => ({ id, name, unit, property_short }));
    return { ok: true, pages: r.pages, groups: r.groups, cases: open };
  } catch (e) { return fail(e) as any; }
}

/** One tenant's pages from a batch: cut out, checked against the case, kept and posted to Rent Manager. */
export async function attachServedPart(path: string, pages: number[], caseId: string, reading: any, anyway?: string): Promise<Result & { mismatch?: string }> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    if (!path.startsWith('batches/') || path.includes('..')) return { ok: false, error: 'Not a batch file.' };
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
    if (!c) return { ok: false, error: 'Case not found.' };
    // Checked again here: the list could be stale, or two parts of one batch chosen for the same case.
    const had = servedFileOn(c);
    if (had !== null) return { ok: false, error: `${c.name} already has a served NTQ uploaded${had ? ` (${fmtDay(had)})` : ''}. Nothing was attached; skip these pages, or replace it on the case.` };
    const part = await cutPages(sb, path, pages.map(Number).filter((n) => Number.isInteger(n) && n > 0), caseId);
    const pg = pages.length === 1 ? `page ${pages[0]}` : `pages ${pages[0]}–${pages[pages.length - 1]}`;
    const res = await attachServed(sb, id, c, part.path, `Served NTQ (batch, ${pg}).pdf`, reading, null, anyway);
    return res;
  } catch (e) { return fail(e) as any; }
}

/** Makes the NTQ letter for each issued case that has none (cases issued before the portal made letters). */
export async function makeLetters(ids: string[]): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    const s = await loadSettings(sb);
    const { data: cs } = await sb.from('collections_cases_seen').select('*').in('id', ids).not('issued_on', 'is', null);
    let n = 0; const bad: string[] = [];
    for (const c of cs ?? []) {
      try { await letterFor(sb, c, s, id); n++; } catch (e: any) { bad.push(`${c.name}: ${String(e?.message ?? e).slice(0, 120)}`); }
    }
    return bad.length && !n ? { ok: false, error: bad.join('; ') } : done(`${n} letter${n === 1 ? '' : 's'} made${bad.length ? ` · not made: ${bad.join('; ')}` : ''}.`);
  } catch (e) { return fail(e); }
}

/** The NTQ lines a bulk edit may change: every line of the single-letter correction. */
const BULK_FACTS = ['owner', 'address', 'occupants', 'marshal', 'signer', 'issued_on', 'quit_on'] as const;

/**
 * One correction to many NTQ letters at once (owner, Dec 16 2026): only the lines ticked change, each
 * letter is made again with them and the reason is kept on every case, as a single correction is.
 * Four at a time, so thirty letters take seconds, not a minute.
 */
export async function editLetters(ids: string[], facts: Record<string, any>, note: string): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    const reason = why(note, 'Changing what the NTQ letters say');
    if (!ids.length) return { ok: false, error: 'Tick the letters to change first.' };
    if (ids.length > 200) return { ok: false, error: 'Change at most 200 letters at a time.' };
    const picked = Object.fromEntries(BULK_FACTS.filter((k) => k in (facts ?? {})).map((k) => [k, facts[k]]));
    if (!Object.keys(picked).length) return { ok: false, error: 'Tick at least one line to change.' };
    const s = await loadSettings(sb);
    const { data: cs } = await sb.from('collections_cases_seen').select('*').in('id', ids);
    const txt = (v: any, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
    const clean: Record<string, any> = {
      owner: txt(picked.owner), address: txt(picked.address, 300), marshal: txt(picked.marshal), signer: txt(picked.signer),
      occupants: Array.isArray(picked.occupants) ? picked.occupants.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 12) : undefined,
      issued_on: isDate(picked.issued_on) ? picked.issued_on : undefined, quit_on: isDate(picked.quit_on) ? picked.quit_on : undefined,
    };
    for (const k of Object.keys(clean)) if (clean[k] === undefined || (Array.isArray(clean[k]) && !clean[k].length)) delete clean[k];
    if (!Object.keys(clean).length) return { ok: false, error: 'Fill in the lines you ticked.' };
    const todo = (cs ?? []).filter((c: any) => c.issued_on && c.letters?.ntq?.source === 'portal');
    const skipped = (cs ?? []).length - todo.length;
    let n = 0; const bad: string[] = [];
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map(async (c: any) => {
        try { await letterFor(sb, c, s, id, clean, reason); n++; } catch (e: any) { bad.push(`${c.name}: ${String(e?.message ?? e).slice(0, 120)}`); }
      }));
    }
    if (!n) return { ok: false, error: bad.length ? bad.join('; ') : 'None of these letters was made by the portal, so none can be changed here.' };
    return done(`${n} letter${n === 1 ? '' : 's'} changed and made again${skipped ? ` · ${skipped} not made by the portal, left as they are` : ''}${bad.length ? ` · not changed: ${bad.join('; ')}` : ''}.`);
  } catch (e) { return fail(e); }
}

/**
 * Takes NTQ letters out of the pile as the Letters page suggests (letterRemoval), worked out again
 * here so the click acts on today's figures: paid closes the case as paid; paid most or a promise
 * holds it until the day the suggestion names, with the suggestion as the reason.
 */
export async function removeSuggested(ids: string[]): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  try {
    const s = await loadSettings(sb);
    const today = todayNY();
    const { data: cs } = await sb.from('collections_cases_seen').select('*').in('id', ids).eq('status', 'open');
    const reviewIds = (cs ?? []).map((c: any) => c.review_id).filter(Boolean);
    const { data: rv } = reviewIds.length ? await sb.from('collections_reviews').select('id, promise_checks').in('id', reviewIds) : { data: [] as any[] };
    const brokenOf = new Map((rv ?? []).map((r: any) => [r.id, brokenSinceKept((r.promise_checks ?? []) as any[])]));
    let closed = 0; let held = 0; const bad: string[] = [];
    for (const c of cs ?? []) {
      const st = stageOf(c, s, today);
      const r = ['approved', 'issued'].includes(st) ? letterRemoval(c, s, today, brokenOf.get(c.review_id) ?? 0) : null;
      if (!r) { bad.push(`${c.name}: no longer suggested`); continue; }
      const res = r.kind === 'paid'
        ? await caseAction(c.id, { a: 'close', outcome: 'paid' }, `Suggested on the Letters page: ${r.reason}`)
        : await caseAction(c.id, { a: 'hold', until: r.until! }, `Suggested on the Letters page: ${r.reason}`);
      if (res.ok === false) bad.push(`${c.name}: ${res.error}`);
      else if (r.kind === 'paid') closed++; else held++;
    }
    const did = [closed ? `${closed} closed as paid` : '', held ? `${held} on hold` : ''].filter(Boolean).join(' · ');
    if (!did) return { ok: false, error: bad.join('; ') || 'Nothing to remove.' };
    return done(`${did}${bad.length ? ` · not removed: ${bad.join('; ')}` : ''}.`);
  } catch (e) { return fail(e); }
}

/** A short-lived link to the served NTQ uploaded on the case, or to the NTQ letter the portal made. */
export async function caseFileUrl(caseId: string, which: 'served' | 'ntq' | 'reinstatement'): Promise<{ ok: boolean; url?: string; error?: string }> {
  const sb = await supabaseServer();
  const { data: c } = await sb.from('collections_cases_seen').select('signed_ntq, letters').eq('id', caseId).maybeSingle();
  const path = which === 'served' ? c?.signed_ntq?.path : c?.letters?.[which]?.path;
  if (!path) return { ok: false, error: 'No file.' };
  const { data, error } = await sb.storage.from('collections-docs').createSignedUrl(path, 300);
  return error || !data ? { ok: false, error: error?.message ?? 'Not found.' } : { ok: true, url: data.signedUrl };
}

export async function courtDocUrl(docId: string): Promise<{ ok: boolean; url?: string; error?: string }> {
  const { sb, id, error } = await me(CASES);
  if (!id) {
    // Viewers may open documents too.
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return { ok: false, error: error! };
  }
  const { data: d } = await sb.from('collections_court_docs').select('storage_path, link').eq('id', docId).maybeSingle();
  if (!d) return { ok: false, error: 'Not found.' };
  if (d.link) return { ok: true, url: d.link };
  const { data, error: e } = await sb.storage.from('collections-docs').createSignedUrl(d.storage_path, 600);
  return e ? { ok: false, error: e.message } : { ok: true, url: data.signedUrl };
}

/* ------------------------------------------------------- add a tenant by hand */

/** Tenants by name, across the locations collections reads. */
export async function searchTenants(q: string, includePast = false): Promise<{ ok: boolean; rows?: any[]; error?: string }> {
  // Finding a tenant: to add a case, to set the test tenant, or to match a sheet row (rule 2: each page's own part).
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return { ok: false, error: 'Not signed in.' };
  const error = await refusalAny(sb, [['collections.cases.details', 'edit'], ['collections.settings.testing', 'edit'],
    ['collections.review.sheet', 'edit']]);
  const id = error ? null : u.user.id;
  if (!id) return { ok: false, error: error! };
  const term = q.trim().replace(/[,;()]/g, ' ').trim();
  if (term.length < 2) return { ok: true, rows: [] };
  try {
    const s = await loadSettings(sb);
    const out: any[] = [];
    /* Someone limited to certain properties finds only tenants at them: a whole Rent Manager
       location of theirs, or a property whose code is confirmed theirs in that location. */
    const scope = await myScope(sb);
    const mayFind = (loc: number, code: string) => scope.all
      || (scope.rm_locations ?? []).includes(loc)
      || (scope.rm_codes ?? []).some(([l, k]) => l === loc && k === code.toUpperCase());
    await withRm(async (rm) => {
      const locs = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
      const names = new Map((Array.isArray(locs.data) ? locs.data : []).map((l: any) => [Number(l.LocationID), String(l.FriendlyName || l.Name)]));
      for (const loc of s.location_ids) {
        // One location failing to answer does not hide the others' matches.
        const rows = await rm.getAll('Tenants', loc, { filters: includePast ? `Name,ct,${term}` : `Name,ct,${term};Status,eq,Current`,
          fields: 'TenantID,TenantDisplayID,Name,Status,PropertyID,Balance', embeds: 'Balance' }).catch(() => [] as any[]);
        if (!rows.length) continue;
        const all = await rm.getAll('Properties', loc, { fields: 'PropertyID,Name,ShortName' });
        const props = new Map(all.map((p) => [Number(p.PropertyID), String(p.ShortName || p.Name)]));
        const codes = new Map(all.map((p) => [Number(p.PropertyID), String(p.ShortName ?? '')]));
        for (const t of rows.filter((x) => mayFind(loc, codes.get(Number(x.PropertyID)) ?? '')).slice(0, 15)) out.push({ location_id: loc, location_name: names.get(loc) ?? String(loc),
          tenant_id: Number(t.TenantID), display_id: t.TenantDisplayID, name: t.Name, status: t.Status,
          property: props.get(Number(t.PropertyID)) ?? '', balance: Number(t.Balance ?? 0) });
      }
    });
    // The live balance is Cases › Balances and ledger (security review H2).
    const seesBalance = !(await refusal(sb, 'collections.cases.balances', 'view'));
    return { ok: true, rows: out.slice(0, 40).map((r) => (seesBalance ? r : { ...r, balance: null })) };
  } catch (e) { return fail(e) as any; }
}

/**
 * Starts the process for a tenant the review missed or was told to leave out:
 * a NTQ from the start, or straight to the attorney with the NTQ dates it
 * already has. Either way it is outside the normal path, so it needs a reason.
 */
export async function addCaseByHand(input: { location_id: number; tenant_id: number; start: 'ntq' | 'intake' | 'attorney';
  issued_on?: string; served_on?: string; quit_on?: string; note: string }): Promise<Result & { caseId?: string }> {
  // A NTQ or an intake carries the balance: Balances and ledger too (security review H2).
  const { sb, id, error } = await me(input.start === 'ntq' ? [...RM, ['collections.cases.balances', 'view']]
    : input.start === 'intake' ? [...INTAKE, ['collections.cases.balances', 'view']] : CASES);
  if (!id) return { ok: false, error: error! };
  try {
    const reason = why(input.note, 'Adding a tenant by hand');
    const { data: dup } = await sb.from('collections_cases_seen').select('id').eq('status', 'open')
      .eq('location_id', input.location_id).eq('tenant_id', input.tenant_id).maybeSingle();
    if (dup) return { ok: false, error: 'This tenant already has an open case.' };
    if (input.start === 'attorney' && !isDate(input.issued_on)) return { ok: false, error: 'Enter the date the NTQ was issued.' };
    const s = await loadSettings(sb);
    if (!s.location_ids.includes(Number(input.location_id))) {
      return { ok: false, error: 'That location is not one Collections works (Setup lists the locations).' };
    }
    const today = todayNY();
    const [facts] = await withRm(async (rm) => {
      const locs = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
      const name = (Array.isArray(locs.data) ? locs.data : []).find((l: any) => Number(l.LocationID) === input.location_id)?.FriendlyName ?? '';
      return pullLocation(rm, input.location_id, String(name), s, today, [input.tenant_id]);
    });
    if (!facts) return { ok: false, error: 'That tenant was not found in Rent Manager.' };
    // The PM, from Rent Manager: the unit's Property Manager field, else the property's manager.
    const pm = facts.manager;
    const row: Record<string, any> = {
      location_id: input.location_id, location_name: facts.location_name, tenant_id: input.tenant_id,
      tenant_display_id: facts.tenant_display_id, name: facts.name, property_short: facts.property_short,
      property_name: facts.property_name, unit: facts.unit, rm_unit_id: facts.unit_id ?? null, manager_name: pm,
      balance_at_ntq: facts.owed, owed_now: facts.owed, rent: facts.rent, approved_on: today, created_by: id,
      intake: input.start === 'intake',
    };
    // An intake the attorney started before today keeps its own dates (owner, Nov 2026: Lorna Jessup, 50-N412).
    if (input.start === 'intake' && isDate(input.issued_on) && input.issued_on! <= today) {
      row.approved_on = input.issued_on; row.issued_on = input.issued_on;
      row.served_on = isDate(input.served_on) && input.served_on! >= input.issued_on! && input.served_on! <= today ? input.served_on : null;
    }
    if (input.start === 'attorney') {
      row.approved_on = input.issued_on; row.issued_on = input.issued_on;
      row.served_on = isDate(input.served_on) ? input.served_on : null;
      row.sent_marshal_on = row.served_on ?? input.issued_on; row.signed_on = row.sent_marshal_on;
      row.quit_on = isDate(input.quit_on) ? input.quit_on : quitDate({ issued_on: input.issued_on!, served_on: row.served_on, quit_on: null }, s);
      row.quit_overridden = isDate(input.quit_on);
      row.checks = { attorney_go: { done: true, by: id, at: new Date().toISOString(), note: reason } };
      row.rm_sync = { issued: input.issued_on, by_hand: true };
    }
    const { data: c, error: e } = await balanceWriter(sb).from('collections_cases').insert(row).select('id').single();
    if (e) throw new Error(e.message);
    await event(sb, { case_id: c.id, by: id, kind: 'override',
      text: `Added by hand — ${input.start === 'ntq' ? 'start a NTQ' : input.start === 'intake' ? 'attorney intake' : `straight to the attorney (NTQ issued ${fmtDay(input.issued_on!)})`} — ${reason}` });
    let msg = 'Added.';
    if (input.start === 'ntq') {
      // Adding a tenant to NTQ issues it in Rent Manager at once.
      const { data: full } = await sb.from('collections_cases_seen').select('*').eq('id', c.id).single();
      const r = await issueCase(sb, full, s, id, await nameOf(sb, id));
      msg = r.ok ? 'Added and issued in Rent Manager · NTQ letter ready.' : `Added, but not issued yet: ${r.text}`;
    } else if (input.start === 'intake') {
      const { data: full } = await sb.from('collections_cases_seen').select('*').eq('id', c.id).single();
      const r = await issueIntake(sb, full, id, await nameOf(sb, id));
      msg = r.ok ? 'Added as an attorney intake · eviction started in Rent Manager.' : `Added, but the eviction is not started in Rent Manager yet: ${r.text}`;
    }
    await refreshCases(sb, today, c.id).catch(() => null);
    revalidatePath('/collections', 'layout');
    return { ok: true, message: msg, caseId: c.id };
  } catch (e) { return fail(e); }
}

/* ------------------------------------------------------------ phone calls */

/** Reads one tenant's calls from Telebroad now, for a case or a review row. */
export async function readCallsNow(kind: 'case' | 'review', rowId: string): Promise<Result> {
  // From a case: Cases › Notes and calls; from a review row: Monthly review › Tenant details (rule 2).
  const { sb, id, error } = await me([[kind === 'case' ? 'collections.cases.calls' : 'collections.review.tenant', 'edit']]);
  if (!id) return { ok: false, error: error! };
  try {
    const today = todayNY();
    // A review row's calls are written beside the pull's facts, which only the server writes: the
    // server's client, once the person's own session shows them the row (security review H6).
    let db = sb;
    if (kind === 'review') {
      const { data: seen } = await sb.from('collections_reviews').select('id').eq('id', rowId).maybeSingle();
      if (!seen) return { ok: false, error: 'Not found.' };
      db = supabaseAdmin() ?? sb;
    }
    const r: any = await syncDueCalls(db, today, 1, { kind, id: rowId });
    if (kind === 'case') await refreshCases(sb, today, rowId).catch(() => null);
    if (r.note && !r.calls) return { ok: false, error: r.note };
    return done(`${r.calls ?? 0} call${r.calls === 1 ? '' : 's'} found${r.summaries ? ` · ${r.summaries} summarised` : ''}${r.note ? ` · ${r.note}` : ''}`);
  } catch (e) { return fail(e); }
}

/** Checks the Telebroad key end to end: call records, then a transcript summary. Read only. */
export async function testTelebroad(): Promise<Result> {
  // Collections setup's own test (Send test emails covers the phone system too), not Cases'.
  const { id, error } = await me([['collections.settings', 'view'], ['collections.setup_test_email', 'allow']]);
  if (!id) return { ok: false, error: error! };
  const { tb, telebroadConfigured, transcriptOf, TelebroadError } = await import('@/lib/telebroad');
  if (!telebroadConfigured()) return { ok: false, error: 'TELEBROAD_API_KEY is not set in Vercel.' };
  const day = todayNY();
  let calls: any[] = []; let total = 0;
  try {
    const r = await tb<any>('query_calls', { start: addDays(day, -2), end: day, limit: 100, timeZone: 'America/New_York' });
    calls = r?.calls ?? []; total = Number(r?.total ?? calls.length);
  } catch (e: any) { return { ok: false, error: `Call records: ${e?.message ?? e}` }; }
  // Telebroad transcribes after the call, so the newest calls have nothing yet: test on calls from the
  // last few days that Telebroad has already analysed (they carry its AI purpose and sentiment).
  let long: any[] = []; let analysed = 0;
  try {
    const r = await tb<any>('query_calls', { start: addDays(day, -4), end: addDays(day, -1), limit: 10, timeZone: 'America/New_York',
      filters: { talkTime: { min: 45 }, callSentiment: ['negative', 'neutral', 'positive'] } });
    long = r?.calls ?? []; analysed = Number(r?.total ?? long.length);
  } catch { long = calls.filter((c) => Number(c.talkSec ?? 0) >= 30 && String(c.time ?? '') < `${day}`).slice(0, 10); }
  let summaries = 0; let noAccess = ''; let lastErr = '';
  for (const c of long) {
    try { const t = await transcriptOf(c.id); if (t?.summary) { summaries++; if (summaries >= 2) break; } }
    catch (e: any) { if (e instanceof TelebroadError && e.kind !== 'other') { noAccess = e.message; break; } lastErr = String(e?.message ?? e); }
  }
  const head = `Call records work (${total.toLocaleString('en-US')} calls in the last 3 days).`;
  if (noAccess) return { ok: false, error: `${head} Transcripts: ${noAccess}` };
  if (summaries) return done(`${head} Transcripts work: the portal read Telebroad’s summary on the calls it checked (${analysed.toLocaleString('en-US')} longer calls analysed in the past days). Each tenant’s new calls are read the next morning.`);
  if (!long.length) return done(`${head} Telebroad has not analysed any longer calls in the past days, so there is no transcript to read yet.`);
  return { ok: false, error: `${head} Telebroad analysed ${analysed} longer calls, but the portal could not read a transcript on ${long.length} of them${lastErr ? ` (${lastErr.slice(0, 120)})` : ''}.` };
}

/* ---------------------------------------------------- the sheet import */

/** Runs the sheet import now (rows still waiting are matched in Rent Manager and made into cases). */
export async function importSheetNow(): Promise<Result> {
  const { sb, id, error } = await me(SHEET);
  if (!id) return { ok: false, error: error! };
  { const whole = await everyPropertyRefusal(sb); if (whole) return { ok: false, error: whole }; }
  try {
    const { runImport } = await import('@/lib/collections-import');
    const r = await runImport(sb, { budgetMs: 240000 });
    revalidatePath('/collections', 'layout');
    return done(`${r.imported} imported · ${r.unmatched} to match by hand${r.duplicate ? ` · ${r.duplicate} duplicates` : ''}${r.left ? ` · ${r.left} still waiting — run again` : ''}`);
  } catch (e) { return fail(e); }
}

/** A sheet row the import could not match: the tenant picked by a person. */
export async function importSheetRowAs(rowId: string, locationId: number, tenantId: number): Promise<Result> {
  const { sb, id, error } = await me(SHEET);
  if (!id) return { ok: false, error: error! };
  try {
    const { importRowAs } = await import('@/lib/collections-import');
    const r = await importRowAs(sb, rowId, locationId, tenantId, id);
    revalidatePath('/collections', 'layout');
    return r.ok ? done(r.text) : { ok: false, error: r.text };
  } catch (e) { return fail(e); }
}

/** A sheet row left out on purpose (a mistake in the sheet, a duplicate). */
export async function skipSheetRow(rowId: string): Promise<Result> {
  const { sb, id, error } = await me(SHEET);
  if (!id) return { ok: false, error: error! };
  const { error: e } = await sb.from('collections_sheet_import').update({ status: 'skipped', note: 'Left out by hand.' }).eq('id', rowId);
  if (e) return fail(e);
  revalidatePath('/collections', 'layout');
  return done('Left out.');
}

/* ------------------------------------------------------ emails, tested */

// Links go to the portal's own address, with the same fallback every module uses (an empty host until Dec 15 2026).
const portalOrigin = portalUrl;

/** One collections email as it would go out today, to look at. */
export async function previewCollectionsEmail(key: string): Promise<Result & { to?: string; cc?: string; subject?: string; html?: string; sample?: boolean }> {
  // Looking at an email changes nothing: Collections setup › Testing shows it.
  const { sb, id, error } = await me([['collections.settings.testing', 'view']]);
  if (!id) return { ok: false, error: error! };
  try {
    const { buildMail } = await import('@/lib/collections-emails');
    const m = await buildMail(sb, key as any, portalOrigin());
    return { ok: true, ...m };
  } catch (e) { return fail(e) as any; }
}

/** Sends one collections email to the person testing — never to its real recipients. */
export async function sendCollectionsTestEmail(key: string): Promise<Result> {
  // Collections setup › Testing sends it, to the person testing only.
  const { sb, id, error } = await me([['collections.settings.testing', 'view'], ['collections.setup_test_email', 'allow']]);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: u } = await sb.auth.getUser();
    const to = u.user?.email;
    if (!to) return { ok: false, error: 'Your account has no email address.' };
    const { mailerConfigured, sendMail } = await import('@/lib/mailer');
    if (!mailerConfigured) return { ok: false, error: 'Email is not configured (SMTP details in Vercel).' };
    const { buildMail } = await import('@/lib/collections-emails');
    const m = await buildMail(sb, key as any, portalOrigin());
    const banner = `<div style="font-family:Arial,sans-serif;background:#fff6e0;border:1px solid #e8d29a;border-radius:8px;padding:10px 12px;margin:0 0 16px;font-size:13px;color:#5a4410">
      <b>Test.</b> In real use this goes to: ${m.to.replace(/</g, '&lt;')}${m.cc ? `, copied to ${m.cc.replace(/</g, '&lt;')}` : ''}${m.sample ? ' · filled with sample data' : ''}</div>`;
    await sendMail(to, `[Test] ${m.subject}`, banner + m.html);
    return done(`Sent to ${to}.`);
  } catch (e) { return fail(e); }
}

/* -------------------------------------------------- testing the NTQ */

/**
 * Starts a test NTQ on the test tenant (Setup → Testing): a real case, issued
 * in Rent Manager like any other, marked as a test. Its emails go only to the
 * person testing; its clock can be moved forward; Finish takes it all back out.
 */
export async function startTestCase(start: 'ntq' | 'court' | 'stipulation' = 'ntq'): Promise<Result & { caseId?: string }> {
  // Writes the test tenant's NTQ to Rent Manager: Edit on Collections setup and its own action.
  // It writes a real NTQ, fee and notes to Rent Manager, so Write to Rent Manager too (security review H7).
  const { sb, id, error } = await me([['collections.settings.testing', 'edit'], ['collections.setup_test_case', 'allow'],
    ['collections.write_rm', 'allow'], ['collections.cases.balances', 'view']]);
  if (!id) return { ok: false, error: error! };
  try {
    const s = await loadSettings(sb);
    const tt = (s as any).test_tenant as { location_id: number; tenant_id: number } | null;
    if (!tt?.tenant_id) return { ok: false, error: 'Set the test tenant in Setup → Testing first.' };
    if (!(await isMarkedTestTenant(tt.location_id, tt.tenant_id))) {
      return { ok: false, error: 'The test tenant is not marked as a test tenant. Ask someone who manages permissions to choose it again.' };
    }
    const { data: open } = await sb.from('collections_cases_seen').select('id').eq('status', 'open')
      .eq('location_id', tt.location_id).eq('tenant_id', tt.tenant_id).maybeSingle();
    if (open) return { ok: true, message: 'The test case is already open.', caseId: open.id };
    const today = todayNY();
    const [facts] = await withRm(async (rm) => pullLocation(rm, tt.location_id, '', s, today, [tt.tenant_id]));
    if (!facts) return { ok: false, error: 'The test tenant was not found in Rent Manager.' };
    const row: Record<string, any> = {
      location_id: tt.location_id, location_name: facts.location_name || 'Test', tenant_id: tt.tenant_id,
      tenant_display_id: facts.tenant_display_id, name: facts.name, property_short: facts.property_short,
      property_name: facts.property_name, unit: facts.unit, rm_unit_id: facts.unit_id ?? null, balance_at_ntq: facts.owed, owed_now: facts.owed,
      rent: facts.rent, approved_on: today, created_by: id, is_test: true,
    };
    // A court or stipulation test starts where those flows start: the NTQ already done (dates in the past),
    // the file sent to the attorney today — nothing is issued in Rent Manager for it.
    if (start !== 'ntq') {
      Object.assign(row, { approved_on: addDays(today, -60), issued_on: addDays(today, -59), sent_marshal_on: addDays(today, -58),
        signed_on: addDays(today, -58), served_on: addDays(today, -56), quit_on: addDays(today, -22), sent_attorney_on: today,
        rm_sync: { issued: addDays(today, -59), by_hand: true, test: true } });
      if (start === 'stipulation') {
        row.court = { filed_on: addDays(today, -1), return_on: addDays(today, -1), appeared: 'yes', court_on: today, stipulation: 'yes', judgment_on: today };
        row.stip = { obtained_on: today, final_stay: 'no', end_on: addDays(today, 75),
          payments: [10, 40, 70].map((d) => ({ due: addDays(today, d), amount: Math.round(Number(facts.owed ?? 900) / 3) || 300 })) };
      }
    }
    // Read back through the twin view: the table's balance columns aren't read by a signed-in session.
    const { data: made, error: e } = await balanceWriter(sb).from('collections_cases').insert(row).select('id').single();
    if (e) throw new Error(e.message);
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', made.id).single();
    await event(sb, { case_id: c.id, by: id, kind: 'test', text: `Test started on the test tenant — ${start === 'ntq' ? 'from the NTQ' : start === 'court' ? 'at court (sent to the attorney today)' : 'in a stipulation (three payments)'}` });
    if (start !== 'ntq') {
      revalidatePath('/collections', 'layout');
      return { ok: true, message: start === 'court' ? 'Test legal case ready.' : 'Test stipulation ready.', caseId: c.id };
    }
    const r = await issueCase(sb, c, s, id, await nameOf(sb, id));
    await refreshCases(sb, today, c.id).catch(() => null);
    revalidatePath('/collections', 'layout');
    return { ok: true, message: r.ok ? 'Test NTQ issued in Rent Manager · letter ready.' : `Test case started, not issued: ${r.text}`, caseId: c.id };
  } catch (e) { return fail(e) as any; }
}

/** Moves a test case's clock forward (days), or to its next due date. */
export async function testClock(caseId: string, days: number | 'next'): Promise<Result> {
  const { sb, id, error } = await me(CASES);
  if (!id) return { ok: false, error: error! };
  const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
  if (!c?.is_test) return { ok: false, error: 'Only a test case has a clock to move.' };
  const s = await loadSettings(sb);
  const now = caseDay(c, todayNY());
  let add = typeof days === 'number' ? days : 0;
  if (days === 'next') {
    const n = nextStep(c, s, now);
    add = n.due && n.due > now ? daysBetween(now, n.due) : 1;
  }
  const next = Math.max(0, Number(c.test_days ?? 0) + add);
  await sb.from('collections_cases').update({ test_days: next }).eq('id', caseId);
  await event(sb, { case_id: caseId, by: id, kind: 'test', text: `Test clock moved to ${fmtDay(addDays(todayNY(), next))}` });
  await refreshCases(sb, todayNY(), caseId).catch(() => null);
  revalidatePath('/collections', 'layout');
  return done(`The test case now lives on ${fmtDay(addDays(todayNY(), next))}.`);
}

/** Ends a test: Rent Manager put back as far as its API allows, and the case removed from the portal. */
export async function finishTest(caseId: string): Promise<Result> {
  const { sb, id, error } = await me(RM);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
    if (!c?.is_test) return { ok: false, error: 'Only a test case can be cleaned up this way.' };
    const { data: writes } = await sb.from('collections_rm_writes').select('step, ok, response, path').eq('case_id', caseId).order('at');
    let rs: StepResult[] = [];
    try { rs = await withWriter(sb, c, id, 'Test cleanup', (w) => w.undoTest(writes ?? [])); }
    catch (e: any) { rs = [{ step: 'rm', ok: false, text: plainRmError(String(e?.message ?? e)) }]; }
    const notes = (writes ?? []).filter((w: any) => w.ok && /HistoryNotes$/.test(w.path)).length;
    // Files the test made.
    for (const dir of [caseId, `letters/${caseId}`]) {
      const { data: files } = await sb.storage.from('collections-docs').list(dir, { limit: 100 });
      if (files?.length) await sb.storage.from('collections-docs').remove(files.map((f: any) => `${dir}/${f.name}`));
    }
    await sb.from('collections_events').delete().eq('case_id', caseId);
    await sb.from('collections_court_docs').delete().eq('case_id', caseId);
    await sb.from('collections_rm_writes').delete().eq('case_id', caseId);
    await sb.from('collections_reviews').update({ case_id: null }).eq('case_id', caseId);
    const { error: e } = await sb.from('collections_cases').delete().eq('id', caseId);
    if (e) throw new Error(e.message);
    revalidatePath('/collections', 'layout');
    const bad = rs.filter((r) => !r.ok);
    return done(`Test cleaned up. ${rs.filter((r) => r.ok && !r.skipped).map((r) => r.text).join(' · ')}`
      + (bad.length ? ` · Not done: ${bad.map((r) => r.text).join('; ')}` : '')
      + (notes ? ` · ${notes} history note(s) stay on the test tenant (Rent Manager's API cannot delete notes).` : ''));
  } catch (e) { return fail(e); }
}

/** The tenant test NTQs run on (Setup → Testing). */
/** Whether a tenant is marked as a test tenant (only someone who manages permissions marks one). */
async function isMarkedTestTenant(locationId: number, tenantId: number) {
  const db = supabaseAdmin();
  if (!db) return false;
  const { data } = await db.from('collections_test_tenants').select('tenant_id')
    .eq('location_id', Number(locationId)).eq('tenant_id', Number(tenantId)).maybeSingle();
  return Boolean(data);
}

export async function setTestTenant(locationId: number, tenantId: number, name: string): Promise<Result> {
  /* Collections setup › Testing (owner, Nov 2026). The test tenant sits in the settings row, which the
     Testing part can't write itself (that would let it change every setting): the server writes this
     one column after the check, and reads it back.
     Test cases write real NTQs to Rent Manager, so the test tenant must be one marked as a test tenant,
     never a real tenant: someone who manages permissions marks one by choosing it here; anyone else
     with Testing can choose only among those (security review H7, Nov 2026). */
  const { sb, id, error } = await me([['collections.settings.testing', 'edit']]);
  if (!id) return { ok: false, error: error! };
  if (await isLimited(sb)) return { ok: false, error: EVERY_PROPERTY };
  if (!Number.isInteger(Number(locationId)) || !Number.isInteger(Number(tenantId))) return { ok: false, error: 'That tenant was not understood.' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  if (!(await isMarkedTestTenant(locationId, tenantId))) {
    const { data: manages } = await sb.rpc('can_manage_permissions');
    if (!manages) {
      return { ok: false, error: `${name} is not marked as a test tenant. Test cases write real notices to Rent Manager, so only someone who manages permissions can choose a new test tenant.` };
    }
    const { error: m } = await db.from('collections_test_tenants').insert({ location_id: Number(locationId),
      tenant_id: Number(tenantId), name: String(name).slice(0, 200), marked_by: id });
    if (m) return fail(m);
  }
  const { data: took, error: e } = await db.from('collections_settings')
    .update({ test_tenant: { location_id: Number(locationId), tenant_id: Number(tenantId), name: String(name).slice(0, 200) } })
    .eq('id', true).select('id');
  if (e) return fail(e);
  if (!took?.length) return { ok: false, error: 'The test tenant was not saved.' };
  revalidatePath('/collections', 'layout');
  return done(`Test tenant: ${name}.`);
}

/* ---------------------------------------------- a case's emails, sent by the portal */

/** The marshal / attorney / PM email for one case, as it will go out, with its attachments listed. */
export async function previewCaseEmail(caseId: string, key: 'marshal' | 'attorney' | 'pm_reinstatement'):
  Promise<Result & { to?: string; cc?: string; subject?: string; html?: string; htmlNoLease?: string; attachments?: string[]; test?: boolean; me?: string; rmFiles?: any[]; rmError?: string; ticked?: number[];
    replyTo?: string; lease?: { status: string; text: string; partial?: string }; noServed?: boolean }> {
  // A case's emails say what the tenant owes: Balances and ledger too (security review H2).
  const { sb, id, error } = await me([...CASES, ['collections.cases.balances', 'view']]);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
    const { data: pm } = c.manager_name ? await sb.from('collections_pm_contacts').select('email').eq('manager_name', c.manager_name).maybeSingle() : { data: null };
    const { buildCaseMail, rmHistoryFiles, replyToFor } = await import('@/lib/collections-emails');
    const m = await buildCaseMail(sb, c, key, { pm });
    const { data: u } = await sb.auth.getUser();
    // The attorney gets the signed lease; the PM the reinstatement letter — both from the tenant's history in Rent Manager.
    let rmFiles: any[] = []; let rmError: string | undefined; let ticked: number[] = [];
    let lease: { status: string; text: string; partial?: string } | undefined;
    let htmlNoLease: string | undefined;
    if (key !== 'marshal') {
      try {
        if (key === 'attorney') {
          /* Every file on the tenant's history is read, newest first, until the signed lease is found
             (owner, Nov 2026): the lease, the renewals after an ended one, or only renewals. */
          const { findLeaseFiles } = await import('@/lib/collections-lease');
          const f = await findLeaseFiles(sb, c);
          rmFiles = f.files.map((x) => ({ ...x, match: f.ids.includes(x.id),
            note: x.read ? `${x.read.kind === 'other' ? '' : `${x.read.signed ? 'Signed' : 'Unsigned'} ${x.read.kind}${x.read.end ? ` to ${x.read.end}` : ''}: `}${x.read.summary}` : x.note }));
          ticked = f.ids; lease = { status: f.status, text: f.text, partial: f.partial };
          if (f.status === 'none') htmlNoLease = (await buildCaseMail(sb, c, key, { pm, noLease: true })).html;
        } else {
          // The PM gets the letter the portal made; only without one are RM's files offered.
          rmFiles = c.letters?.reinstatement?.source === 'portal' ? []
            : await rmHistoryFiles(c, /reinstat|reciss|rescis/i, c.invalid_on ? addDays(c.invalid_on, -2) : null);
        }
      } catch (e: any) { rmError = plainRmError(String(e?.message ?? e)); }
    }
    // Who it is copied to: the person sending and Setup › People's list for this email (as sendCaseEmail sends it).
    const cc = ccFor((await loadSettings(sb)).email_cc, key, m.to, [u.user?.email]) ?? '';
    // No served NTQ goes (owner, Dec 23 2026: three "New eviction" emails went on Dec 22 without one, and the attorney asked for each).
    const noServed = key === 'attorney' && !c.intake && !(c.signed_ntq?.path || c.signed_ntq?.note_id || c.signed_ntq?.file_id);
    return { ok: true, to: m.to, cc, subject: m.subject, html: m.html, htmlNoLease, attachments: m.attachments, test: Boolean(c.is_test), me: u.user?.email ?? '',
      rmFiles: rmFiles.slice(0, 120), rmError, ticked, lease, replyTo: replyToFor(key), noServed };
  } catch (e) { return fail(e) as any; }
}

type MailFile = { id: number; noteId?: number; name: string };
type MailKey = 'marshal' | 'attorney' | 'pm_reinstatement';

/**
 * Builds one case email with its documents and sends it from Nova's address, a copy to the person
 * sending. A test case's email goes only to the person testing. Shared by the email button and the
 * hand-off to the attorney (handOffToAttorney), so both send exactly the same email. Throws with a plain
 * reason when it cannot go; returns the line the case's activity keeps.
 */
async function deliverCaseEmail(db: any, c: any, key: MailKey, rmFiles: MailFile[], opts: { noLease?: boolean }, mine: string) {
  const { mailerConfigured, sendMail } = await import('@/lib/mailer');
  if (!mailerConfigured) throw new Error('Email is not configured (SMTP details in Vercel).');
  const { data: pm } = c.manager_name ? await db.from('collections_pm_contacts').select('email').eq('manager_name', c.manager_name).maybeSingle() : { data: null };
  const { buildCaseMail, replyToFor } = await import('@/lib/collections-emails');
  const m = await buildCaseMail(db, c, key, { pm, withFiles: true, rmFiles: rmFiles.slice(0, 20).map((f) => ({ id: Number(f.id), noteId: f.noteId ? Number(f.noteId) : undefined, name: String(f.name ?? '').slice(0, 120) })), noLease: key === 'attorney' && Boolean(opts.noLease) });
  if (!c.is_test && !m.to) throw new Error(key === 'pm_reinstatement' ? `No email for ${c.manager_name ?? 'the PM'} in Setup → Property managers.` : 'No email address for this in Setup.');
  const to = c.is_test ? mine : m.to;
  const subject = c.is_test ? `[Test] ${m.subject}` : m.subject;
  const html = c.is_test ? `<div style="font-family:Arial,sans-serif;background:#fff6e0;border:1px solid #e8d29a;border-radius:8px;padding:10px 12px;margin:0 0 16px;font-size:13px;color:#5a4410"><b>Test.</b> In real use this goes to: ${(m.to || '(not set)').replace(/</g, '&lt;')}</div>${m.html}` : m.html;
  // A copy to the person sending, and to whoever Setup › People copies on this email (owner, Dec 9 2026).
  const cc = c.is_test ? undefined : ccFor((await loadSettings(db)).email_cc, key, to, [mine]);
  await sendMail(to, subject, html, m.files, cc, replyToFor(key));
  const what = { marshal: 'NTQ emailed to the marshal', attorney: 'File emailed to the attorney', pm_reinstatement: 'Reinstatement request emailed to the PM' }[key];
  const text = `${what} (${to}${cc ? `; copied to ${cc}` : ''})${m.files.length ? ` with ${m.files.map((f) => f.filename).join(', ')}` : ''}${key === 'attorney' && opts.noLease ? ' — said we have no lease on file' : ''}${c.is_test ? ' — test' : ''}`;
  return { to, count: m.files.length, text };
}

/**
 * The attorney's email carries the full ledger, always, and the signed lease the person picked (or says there
 * is none on file): those two lines of the attorney file are ticked by the email itself (owner's collections
 * lead, Dec 22 2026: every file read "incomplete" though the ledger and the lease went; nobody ticked them).
 * Merged into the row's own auto on the server, as the served NTQ's flags are (attachServed). Answers the row
 * as it now is, or null when it could not be saved.
 */
async function tickAttorneyFile(caseId: string, leaseDone: boolean) {
  const admin = supabaseAdmin();
  if (!admin) return null;
  const { data: row } = await admin.from('collections_cases').select('auto, checks, intake').eq('id', caseId).maybeSingle();
  const auto = { ...(row?.auto ?? {}), ledger: true, ...(leaseDone ? { lease: true } : {}), attorney_mail_on: todayNY() };
  const { error } = await admin.from('collections_cases').update({ auto }).eq('id', caseId);
  if (error) { console.error('collections: the attorney email went but its files were not ticked', caseId, error.message); return null; }
  return { checks: row?.checks ?? {}, auto, intake: row?.intake };
}

/** Sends one case email (the email button on a case). */
export async function sendCaseEmail(caseId: string, key: MailKey, rmFiles: MailFile[] = [],
  opts: { noLease?: boolean } = {}): Promise<Result> {
  // The attorney's email is the hand-off to the attorney: it needs Send to the attorney too (it didn't, before Nov 2026).
  const { sb, id, error } = await me([...(key === 'attorney' ? [...EMAIL, ['collections.send_attorney', 'allow']] as Array<[string, Need]> : EMAIL),
    ['collections.cases.balances', 'view']]);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).single();
    const { data: u } = await sb.auth.getUser();
    const r = await deliverCaseEmail(sb, c, key, rmFiles, opts, u.user?.email ?? '');
    // The email went: its record on the case must not fail quietly (until Nov 2026 none was ever kept).
    const { error: logErr } = await event(sb, { case_id: caseId, by: id, kind: 'email', text: r.text });
    if (logErr) console.error('collections: the email was sent but not logged on the case', caseId, logErr.message);
    let ready = false;
    if (key === 'attorney') {
      const row = await tickAttorneyFile(caseId, rmFiles.length > 0 || Boolean(opts.noLease));
      ready = Boolean(row) && !c.sent_attorney_on && fileReady(row!);
    }
    return { ...done(`Sent to ${r.to}${r.count ? ` with ${r.count} attachment${r.count === 1 ? '' : 's'}` : ''}.`), ready } as Result & { ready?: boolean };
  } catch (e) { return fail(e); }
}

/* ------------------------------------------------------------ the hand-off to the attorney, in one press */

/** The hand-off writes to Rent Manager (the ledger prep, the eviction's stage) and emails the attorney the balance. */
const HAND_OFF: Array<[string, Need]> = [...EMAIL, ['collections.send_attorney', 'allow'], ['collections.cases.balances', 'view'], ['collections.write_rm', 'allow']];
/** A hand-off still marked running after this long has stopped without saying so (the server was ended): it can be started again. */
const HAND_OFF_STALE_MS = 10 * 60_000;

/**
 * Sends a case to the attorney in one press, from its quit-day review or its attorney file (owner's
 * collections lead, Dec 30 2026: sending a month's NTQs to legal "still takes VERY long", one case at a
 * time). The person checks the email and the lease once; the portal records it at once and answers, so
 * the next case opens right away, and the work runs on the server after the answer (runHandOff): the
 * ledger prepared in Rent Manager, the email with its files, the file recorded as sent, the eviction moved
 * on to the attorney in Rent Manager. Its state is on the case (`checks.handoff`: running, done or failed,
 * and where it stopped), shown on the case and in the NTQ list. A reason is asked, as before, only when there
 * is no signed NTQ or the balance is paid.
 */
export async function handOffToAttorney(caseId: string, rmFiles: MailFile[] = [], opts: { noLease?: boolean; note?: string } = {}): Promise<Result> {
  const { sb, id, error } = await me(HAND_OFF);
  if (!id) return { ok: false, error: error! };
  try {
    const { data: c } = await sb.from('collections_cases_seen').select('*').eq('id', caseId).maybeSingle();
    if (!c) return { ok: false, error: 'Not found.' };
    const s = await loadSettings(sb);
    const today = caseDay(c, todayNY());
    const st = stageOf(c, s, today);
    if (c.sent_attorney_on) return { ok: false, error: 'This case is already with the attorney.' };
    if (st !== 'quit_review' && st !== 'attorney_prep') return { ok: false, error: 'Only a case at its quit-day review or attorney file goes to the attorney from here.' };
    const h = c.checks?.handoff;
    if (h?.state === 'running' && Date.now() - Date.parse(h.at) < HAND_OFF_STALE_MS) return { ok: false, error: 'This case is already being sent to the attorney.' };
    if (!c.rm_sync?.prep && (!rmConfigured() || !rmPostingEnabled())) return { ok: false, error: 'Posting to Rent Manager is off, so the ledger cannot be prepared there. Use the steps on the case.' };
    if (!c.is_test && !s.attorney_email) return { ok: false, error: 'No attorney email is set in Setup.' };
    const { mailerConfigured } = await import('@/lib/mailer');
    if (!mailerConfigured) return { ok: false, error: 'Email is not configured (SMTP details in Vercel).' };
    // The work after the answer reads and writes the whole case: the server's own client, after the checks above.
    const admin = supabaseAdmin();
    if (!admin) return { ok: false, error: 'The portal has no service key to work with.' };
    const noSigned = servedNtqMissing(c, st);
    const paid = Number(c.owed_now ?? 1) <= 0;
    const note = String(opts.note ?? '').trim().slice(0, 500);
    if ((noSigned || paid) && !note) return { ok: false, field: 'note', error: noSigned ? 'There is no signed NTQ on file: say why it goes anyway.' : 'The balance shows as paid: say why it goes anyway.' } as Result;
    const at = new Date().toISOString();
    const checks = { ...(c.checks ?? {}), ...(c.checks?.attorney_go ? {} : { attorney_go: { done: true, by: id, at } }), handoff: { state: 'running', at, by: id } };
    const { error: e } = await sb.from('collections_cases').update({ checks, updated_at: at }).eq('id', caseId);
    if (e) throw new Error(e.message);
    const calls = c.audit_ok === false ? ' (PM outreach not complete)' : c.audit_ok == null ? ' (before the outreach audit)' : '';
    await event(sb, { case_id: caseId, by: id, kind: noSigned || paid ? 'override' : 'attorney_go',
      text: `Sending to the attorney${calls}${note ? ` — ${note}` : ''}: the ledger prepared in Rent Manager, the file emailed and recorded as sent` });
    const { data: u } = await sb.auth.getUser();
    const mine = u.user?.email ?? '';
    after(() => runHandOff(admin, caseId, id, mine, rmFiles, { noLease: Boolean(opts.noLease), note }));
    // No re-render here: the answer comes back at once and the page goes on (CaseView); the case shows the progress.
    return { ok: true, message: `Sending ${c.name}’s file to the attorney. You can go on; the case shows when it is done.` };
  } catch (e) { return fail(e); }
}

/**
 * The hand-off's work, after the answer, with the server's client (the person's checks passed in
 * handOffToAttorney). Each step is kept on the case as it is done, so a stop is resumed, not repeated:
 * a ledger already prepared is not prepared again, and an email already sent is not sent again.
 */
async function runHandOff(admin: any, caseId: string, by: string, mine: string, rmFiles: MailFile[], opts: { noLease: boolean; note: string }) {
  let step = 'preparing the ledger in Rent Manager';
  const mark = async (h: Record<string, any>) => {
    const { data: row } = await admin.from('collections_cases').select('checks').eq('id', caseId).single();
    await admin.from('collections_cases').update({ checks: { ...(row?.checks ?? {}), handoff: { ...(row?.checks?.handoff ?? {}), ...h } }, updated_at: new Date().toISOString() }).eq('id', caseId);
  };
  const read = async () => (await admin.from('collections_cases').select('*').eq('id', caseId).single()).data;
  try {
    let c = await read();
    const today = caseDay(c, todayNY());
    if (!c.rm_sync?.prep) {
      const rs = await withWriter(admin, c, by, null, (wr) => wr.attorneyPrep());
      await admin.from('collections_cases').update({ rm_sync: { ...(c.rm_sync ?? {}), prep: today }, updated_at: new Date().toISOString() }).eq('id', caseId);
      await event(admin, { case_id: caseId, by, kind: 'rm_prep', text: `Attorney prep in Rent Manager: ${said(rs)}` });
      // The balance after the prep (late fees removed) is the one the attorney's email says.
      await refreshCases(admin, today, caseId).catch(() => null);
      c = await read();
    }
    step = 'emailing the attorney';
    if (!c.checks?.handoff?.emailed_at) {
      const r = await deliverCaseEmail(admin, c, 'attorney', rmFiles, { noLease: opts.noLease }, mine);
      await event(admin, { case_id: caseId, by, kind: 'email', text: r.text });
      await tickAttorneyFile(caseId, rmFiles.length > 0 || opts.noLease);
      await mark({ emailed_at: new Date().toISOString() });
      c = await read();
    }
    step = 'recording it as sent';
    const missing = [...fileChecks(c), ...LEDGER_CHANGES].filter((k) => !checkState(c, k.key).done).map((k) => k.label.toLowerCase());
    // An intake's attorney takes four business days more to file the summons (owner, Nov 2026).
    const patch: Record<string, any> = { sent_attorney_on: today, ...(c.intake ? { court: { ...(c.court ?? {}), file_extra_days: INTAKE_FILE_EXTRA_DAYS } } : {}) };
    const { error: e } = await admin.from('collections_cases').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', caseId);
    if (e) throw new Error(e.message);
    // Kept as the step "Mark it as sent" keeps it, so it can be undone the same way.
    await event(admin, { case_id: caseId, by, kind: missing.length ? 'override' : 'sent_attorney',
      text: `File sent to the attorney ${fmtDay(today)}${missing.length ? ` — incomplete: not on file: ${missing.join(', ')}` : ''}${opts.note ? ` — ${opts.note}` : ''}`,
      undo: Object.fromEntries(Object.keys(patch).map((k) => [k, c[k] ?? null])), undo_rm: rmUndoFor('sent_attorney', c) });
    step = 'moving the eviction on to the attorney in Rent Manager';
    const after2 = { ...c, ...patch };
    const esc = escalation(after2);
    const rs: StepResult[] = [];
    await withWriter(admin, after2, by, null, async (wr) => {
      if (esc.stage) rs.push(await wr.setStage(esc.stage, esc.date!, esc.fields));
      else if (Object.keys(esc.fields).length) rs.push(await wr.setFields(esc.fields));
    });
    const bad = rs.filter((x) => !x.ok);
    if (bad.length) await event(admin, { case_id: caseId, by, kind: 'override', text: `Rent Manager was not fully moved on to the attorney: ${said(bad)}` });
    await mark({ state: 'done', done_at: new Date().toISOString() });
  } catch (e: any) {
    const msg = plainRmError(String(e?.message ?? e)).slice(0, 400);
    console.error('collections: the hand-off to the attorney stopped', caseId, step, msg);
    await mark({ state: 'failed', step, error: msg, failed_at: new Date().toISOString() }).catch(() => {});
    await event(admin, { case_id: caseId, by, kind: 'override', text: `Sending to the attorney stopped while ${step}: ${msg}. What was done before it is kept; open the case to try again.` }).catch(() => {});
  }
}
