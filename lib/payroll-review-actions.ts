'use server';

/**
 * The time-card review with a second pair of hands: the open exceptions go to
 * a reviewer and the reviewer marks each one in the portal after fixing it in
 * Fingercheck. There is nothing for her to confirm at the
 * end: a period is a fortnight of daily rounds, and the portal says when it
 * is done — see payroll-review-notices.
 *
 * Plus the per-person and payroll settings the review reads, and the
 * MyCTSavings roster.
 *
 * Nothing here sends an email on its own: the first send of a run is an
 * admin's click, and the morning pull carries it on from there.
 */

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { logEvent, notify, portalUrl, recipientsOf } from '@/lib/payroll-notify';
import { pullFingercheckForRun } from '@/lib/fingercheck-pull';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal, refusalAll, type Need } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';
import { isReviewer, reviewsAsOffice } from '@/lib/access';
import { stripExceptions, maskPay, isHiddenText, keptNote, keptNoteBy, noteTooLong, reopenNoteToStore } from '@/lib/permissions/redact';
import { loadRunExceptions, actionable, reviewerView, NEEDS_ACTION } from '@/lib/payroll-exceptions-load';
import { periodLabel } from '@/lib/payroll';
import { RULES } from '@/lib/payroll-exceptions';
import { RULE_NAMES, markHistoryText, personName } from '@/lib/payroll-words';
import { SIGN_OFF_FIELDS, SIGN_OFF_LABEL, type SignOffField } from '@/lib/payroll-signoff';
import { exactIlike } from '@/lib/like';

import type { Result } from '@/lib/actions'; // the portal's one action answer

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SETTINGS = new Set(['review_email', 'ctsavings_code', 'notify_email', 'tovi_email', 'tovi_name',
  'notify_pull_exceptions', 'notify_for_me', 'notify_checks_tied', 'notify_posting',
  'notify_reviewer_all_marked', 'notify_step_done', 'notify_run_complete', 'notify_ctsavings_upload', 'notify_step_stalled',
  // Whether the wire to Fingercheck is a step at all (lib/payroll-wire WIRE_SETTING).
  'wire_step']);

async function me() {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (!data?.user) return { sb, id: null, email: null, name: null, perms: {} as Record<string, string> };
  const admin = supabaseAdmin();
  const [{ data: p }, perms] = await Promise.all([
    (admin ?? sb).from('profiles').select('email, full_name, active').eq('id', data.user.id).maybeSingle(),
    myPermissions(sb),
  ]);
  // An account that has been switched off holds nothing here.
  return { sb, id: data.user.id as string, perms: p?.active ? perms : {},
    email: (p?.email ?? data.user.email ?? null) as string | null, name: (p?.full_name ?? null) as string | null };
}

/**
 * The office: whoever settles the reviewer's answers (Pay runs › Hours and time cards, and Accept
 * the reviewer's answers). They may act on any run's review, several items at once, and their own
 * "OK, reviewed" is not the reviewer's to take back.
 */
const isOffice = (u: Awaited<ReturnType<typeof me>>) => reviewsAsOffice(u.perms);

/**
 * May this person act on this run's review? null if so, else why not. The office, on any run; a
 * time-card reviewer (the switch, owner Nov 2026), only on a run sent to their email — whatever else
 * they can open. These write with the service-role client (the reviewer holds nothing on the payroll
 * tables themselves), so this is the gate.
 */
async function reviewRefusal(u: Awaited<ReturnType<typeof me>>, runId: string): Promise<string | null> {
  if (isOffice(u)) return null;
  if (!isReviewer(u.perms)) return 'Only a time-card reviewer, or someone who accepts the reviewer’s answers, can do that.';
  const admin = supabaseAdmin();
  if (!admin || !u.email) return 'This run has not been sent to you for review.';
  const { data } = await admin.from('payroll_exception_sends').select('id')
    .eq('run_id', runId).eq('is_test', false).ilike('to_email', exactIlike(u.email)).limit(1);
  return data?.length ? null : 'This run has not been sent to you for review.';
}

/** The settings and roster below: the same pair of permissions the database asks for. */
/* The payroll emails and notices are Payroll setup's own section (owner, Nov 2026). */
const SETUP: Array<[string, Need]> = [['payroll.setup.emails', 'edit']];
const EMPLOYEE: Array<[string, Need]> = [['payroll.people', 'view'], ['payroll.manage_settings', 'allow']];
const ROSTER: Array<[string, Need]> = [['payroll.people', 'view'], ['payroll.confirm_ctsavings', 'allow']];

/* ----------------------------------------------------------- settings */

export async function setPayrollSetting(key: string, value: string): Promise<Result> {
  const u = await me();
  const refused = await refusalAll(u.sb, SETUP);
  if (refused) return { ok: false, error: refused };
  if (!SETTINGS.has(key)) return { ok: false, error: 'Not a setting.' };
  const v = value.trim();
  if ((key.startsWith('notify_') && key !== 'notify_email' || key === 'wire_step') && !['on', 'off'].includes(v)) return { ok: false, error: 'On or off.' };
  if ((key === 'review_email' || key === 'tovi_email') && v && !EMAIL.test(v)) {
    return { ok: false, error: 'That is not an email address.' };
  }
  if (key === 'notify_email') {
    const parts = v.split(/[\s,;]+/).filter(Boolean);
    const bad = parts.filter((x) => !EMAIL.test(x));
    if (bad.length) return { ok: false, error: `Not an email address: ${bad.join(', ')}` };
    if (!parts.length) return { ok: false, error: 'Give at least one address.' };
  }
  if (key === 'ctsavings_code' && !v) return { ok: false, error: 'The deduction code cannot be empty.' };
  const { error } = await u.sb.from('payroll_settings').upsert({ key, value: v || null,
    updated_by: u.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) return { ok: false, error: error.message };
  revalidatePath('/payroll/setup');
  revalidatePath('/payroll/setup');
  return { ok: true, message: 'Saved.' };
}

/**
 * The settings are readable with one's own session only with gas eligibility, and an upsert has
 * to read the row it replaces. Edit on Employees (and on gas eligibility, for that column) is
 * checked before every write below; for anyone else the server makes it. Only the columns
 * the change names are written, so a setting the person may not see is never touched.
 */
const settingsWriter = async (sb: any) => (await tableReader(sb, 'payroll_employee_settings')).db;

/**
 * The person as the latest Fingercheck pull knows them: number, name, tax type. From a run's sign-off,
 * that run's own latest pull first: the latest pull of any run can be another run's, without them.
 */
async function employeeFromFingercheck(sb: any, employeeId: string, runId?: string | null) {
  // Read for them when they may not read the pay snapshots; only the person's record is used.
  const db = (await payReader(sb, 'payroll.people')).db;
  const latest = async (run: string | null) => {
    let q = db.from('payroll_fc_snapshots').select('data->employees');
    if (run) q = q.eq('run_id', run);
    const { data: snap } = await q.order('pulled_at', { ascending: false }).limit(1).maybeSingle();
    return ((snap as any)?.employees ?? []).find((e: any) => String(e.EmployeeID) === employeeId) ?? null;
  };
  return (runId ? await latest(runId) : null) ?? await latest(null);
}

export async function setEmployeeSetting(employeeId: string,
  patch: { billAs?: string | null; gasEligible?: 'yes' | 'no' | null }, fromRunId?: string | null): Promise<Result> {
  const u = await me();
  const refused = await refusalAll(u.sb, EMPLOYEE);
  if (refused) return { ok: false, error: refused };
  // Gas eligibility is a field of its own: seeing it is not changing it.
  if ('gasEligible' in patch) {
    const gas = await refusal(u.sb, 'payroll.people.payroll_employee_settings.gas_eligible', 'edit');
    if (gas) return { ok: false, error: gas };
  }
  const e = await employeeFromFingercheck(u.sb, employeeId, fromRunId);
  if (!e) return { ok: false, error: 'That person is not in the latest Fingercheck pull.' };
  /* Gas on a 1099 used to be refused outright. It is agreed for one person, so it is
     settable — and the exception rule flags gas on any 1099 who is not marked Yes here. */
  const tax = String(e.EETaxType ?? '');
  const row: any = { employee_id: employeeId, employee_number: e.EmployeeNumber ?? null,
    employee_name: String(e.LastFirst ?? '').trim(), tax_type: tax || null,
    updated_by: u.id, updated_at: new Date().toISOString() };
  if ('billAs' in patch) row.bill_as_position = patch.billAs?.trim() || null;
  if ('gasEligible' in patch) row.gas_eligible = patch.gasEligible ?? null;
  const { data: took, error } = await (await settingsWriter(u.sb)).from('payroll_employee_settings')
    .upsert(row, { onConflict: 'employee_id' }).select('employee_id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'The setting was not saved. Nothing was changed.' };
  revalidatePath('/payroll/setup');
  return { ok: true, message: 'Saved.' };
}

/**
 * MyCTSavings: required or not required for this person, with a reason —
 * beating the work state Fingercheck's checks show. Null puts it back to the
 * work state. Logged on every open run.
 */
export async function setCtsRequired(employeeId: string, value: 'required' | 'not_required' | null,
  reason: string | null): Promise<Result> {
  // Capped where it is accepted, so a history line quoting it is never cut off mid-note.
  { const long = noteTooLong(reason); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await refusalAll(u.sb, EMPLOYEE);
  if (refused) return { ok: false, error: refused };
  const e = await employeeFromFingercheck(u.sb, employeeId);
  if (!e) return { ok: false, error: 'That person is not in the latest Fingercheck pull.' };
  const writer = await settingsWriter(u.sb);
  /* The reason is shown as "Note hidden" to anyone without all pay; one that comes back as the
     marker is the stored reason, kept (keptNote) — or, with none stored, refused. */
  const { data: cur } = await writer.from('payroll_employee_settings').select('cts_reason').eq('employee_id', employeeId).maybeSingle();
  const why = value ? keptNote(reason, cur?.cts_reason) : null;
  if (value && !why) return { ok: false, error: 'Give the reason.' };
  const name = String(e.LastFirst ?? '').trim();
  const { data: took, error } = await writer.from('payroll_employee_settings').upsert({ employee_id: employeeId,
    employee_number: e.EmployeeNumber ?? null, employee_name: name, tax_type: String(e.EETaxType ?? '') || null,
    cts_required: value, cts_reason: why,
    updated_by: u.id, updated_at: new Date().toISOString() }, { onConflict: 'employee_id' }).select('employee_id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'The setting was not saved. Nothing was changed.' };
  const { data: open } = await u.sb.from('payroll_runs').select('id').neq('status', 'closed').eq('run_type', 'regular');
  for (const r of open ?? []) {
    await logEvent(u.sb, r.id, u.id, 'entry', 'cts_required', value
      ? `MyCTSavings set to ${value === 'required' ? 'required' : 'not required'} for ${name}: ${why}`
      : `MyCTSavings for ${name} back to their work state`, { typed: [why].filter(Boolean) });
  }
  revalidatePath('/payroll/setup');
  return { ok: true, message: 'Saved.' };
}

/**
 * Leave someone out of the early/late punch check — with a reason and the date
 * it starts — or put them back. Every other rule still applies to them. The
 * change is written to the history of every open run.
 */
export async function setOffHoursExclusion(employeeId: string, exclude: boolean, reason: string | null,
  from: string | null): Promise<Result> {
  { const long = noteTooLong(reason); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await refusalAll(u.sb, EMPLOYEE);
  if (refused) return { ok: false, error: refused };
  const e = await employeeFromFingercheck(u.sb, employeeId);
  if (!e) return { ok: false, error: 'That person is not in the latest Fingercheck pull.' };
  const writer = await settingsWriter(u.sb);
  // A reason that comes back as the marker is the stored one, kept — or, with none stored, refused.
  const { data: cur } = await writer.from('payroll_employee_settings').select('offhours_reason').eq('employee_id', employeeId).maybeSingle();
  const why = exclude ? keptNote(reason, cur?.offhours_reason) : null;
  if (exclude && !why) return { ok: false, error: 'Give the reason.' };
  if (exclude && !/^\d{4}-\d{2}-\d{2}$/.test(from ?? '')) return { ok: false, error: 'Give the date it starts.' };
  const name = String(e.LastFirst ?? '').trim();
  const { data: took, error } = await writer.from('payroll_employee_settings').upsert({ employee_id: employeeId,
    employee_number: e.EmployeeNumber ?? null, employee_name: name, tax_type: String(e.EETaxType ?? '') || null,
    offhours_excluded: exclude, offhours_reason: why, offhours_from: exclude ? from : null,
    updated_by: u.id, updated_at: new Date().toISOString() }, { onConflict: 'employee_id' }).select('employee_id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'The setting was not saved. Nothing was changed.' };
  const { data: open } = await u.sb.from('payroll_runs').select('id').neq('status', 'closed').eq('run_type', 'regular');
  for (const r of open ?? []) {
    await logEvent(u.sb, r.id, u.id, 'review', 'exclusion', exclude
      ? `Left ${name} out of the early/late punch check from ${from}: ${why}`
      : `Put ${name} back in the early/late punch check`, { typed: [why].filter(Boolean) });
  }
  revalidatePath('/payroll/setup');
  return { ok: true, message: exclude ? `${name} is left out of the early/late check. Every other rule still applies.`
    : `${name} is back in the early/late check.` };
}

/* --------------------------------------------------------- MyCTSavings */

export async function addCtSavingsEntry(entry: {
  employeeId: string; status: 'enrolled' | 'opted_out' | 'not_eligible';
  pct: string; flat: string; effective: string; note: string;
}): Promise<Result> {
  { const long = noteTooLong(entry?.note); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await refusalAll(u.sb, ROSTER);
  if (refused) return { ok: false, error: refused };
  /* The rate and the flat amount are fields of their own. An entry carries one or the other
     (or neither, for someone opting out), and only that one needs Edit. */
  if (entry.pct.trim()) {
    const r = await refusal(u.sb, 'payroll.people.payroll_ctsavings_roster.contribution_pct', 'edit');
    if (r) return { ok: false, error: r };
  }
  if (entry.flat.trim()) {
    const r = await refusal(u.sb, 'payroll.people.payroll_ctsavings_roster.flat_amount', 'edit');
    if (r) return { ok: false, error: r };
  }
  const e = await employeeFromFingercheck(u.sb, entry.employeeId);
  if (!e) return { ok: false, error: 'Pick someone from the latest Fingercheck pull.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.effective)) return { ok: false, error: 'An effective date is required.' };
  const pct = entry.pct.trim() ? Number(entry.pct) : null;
  const flat = entry.flat.trim() ? Number(entry.flat) : null;
  if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return { ok: false, error: 'The % is not a percentage.' };
  if (flat !== null && (!Number.isFinite(flat) || flat < 0)) return { ok: false, error: 'The flat amount is not an amount.' };
  if (pct !== null && flat !== null) return { ok: false, error: 'Give a % or a flat amount, not both.' };
  // A new entry has no stored note to keep: the marker is refused, never saved as a note.
  if (isHiddenText(entry.note)) return { ok: false, error: 'Type the note yourself, or leave it empty.' };
  /* Written through the reader after the checks above (the roster is readable with one's own
     session only with all pay), and read back so a refused insert says so. */
  const { data: took, error } = await (await tableReader(u.sb, 'payroll_ctsavings_roster')).db.from('payroll_ctsavings_roster').insert({
    employee_id: entry.employeeId, employee_number: e.EmployeeNumber ?? null,
    employee_name: String(e.LastFirst ?? '').trim(), status: entry.status,
    contribution_pct: entry.status === 'enrolled' ? pct : null,
    flat_amount: entry.status === 'enrolled' ? flat : null,
    effective_date: entry.effective, note: entry.note.trim() || null, entered_by: u.id }).select('employee_id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'The entry was not saved. Nothing was changed.' };
  revalidatePath('/payroll/setup');
  return { ok: true, message: `${String(e.LastFirst).trim()}: recorded. Earlier entries are kept.` };
}

/* ------------------------------------------------------------- sending */

/**
 * Email the run's open exceptions to the reviewer — or, as a test, only to the
 * person pressing the button. Only a click sends (Send exceptions for review); nothing scheduled does.
 */
export async function sendExceptionsForReview(runId: string, origin: string, test: boolean): Promise<Result> {
  const u = await me();
  const refused = await refusalAll(u.sb, [['payroll.exceptions', 'view'], ['payroll.send_for_review', 'allow']]);
  if (refused) return { ok: false, error: refused };
  const { mailerConfigured, sendMail } = await import('@/lib/mailer');
  if (!mailerConfigured) return { ok: false, error: 'Email is not set up on the portal.' };
  const { reviewerEmail } = await import('@/lib/payroll-reviewer-email');

  const reader = await payReader(u.sb, 'payroll.exceptions');
  /* The email is the reviewer's, so it says gas as her page does; a test goes to the sender,
     and says only what they may see. */
  const x = stripExceptions(await loadRunExceptions(reader.db, runId), reader.perms, { reviewerPage: !test });
  if (!x) return { ok: false, error: 'No such run.' };
  if (!x.snap) return { ok: false, error: 'Nothing has been pulled from Fingercheck for this run yet.' };
  const { freshness } = await import('@/lib/payroll-freshness');
  const old = freshness(x.snap.pulled_at)?.blocked;
  if (old && !test) return { ok: false, error: old };
  const to = test ? u.email : x.reviewEmail;
  if (!to) return { ok: false, error: test ? 'Your account has no email address.'
    : 'Set the reviewer’s email address on Payroll setup → Employees first.' };

  // The portal's own address, not the caller's: the link goes out in an email.
  const mail = await reviewerEmail(x, `${portalUrl()}/review/${runId}`, test, to);
  const { count, rowsToConfirm } = mail;
  if (!count && !rowsToConfirm) return { ok: false, error: 'Nothing open to send: every exception is reviewed and every employee confirmed.' };
  try { await sendMail(to, mail.subject, mail.html); }
  catch (e: any) { return { ok: false, error: `Could not send: ${e?.message ?? e}` }; }

  /* The email has gone: a record that could not be kept is said, or the page would go on saying "Not sent
     for review yet" and the list would be sent twice (Dec 2026). */
  const { error: kept } = await u.sb.from('payroll_exception_sends').insert({ run_id: runId, sent_by: u.id, to_email: to,
    is_test: test, item_count: count, items: mail.items });
  if (kept) {
    return { ok: false, error: `The email went to ${to}, but the portal could not record that it was sent, so this page may still say `
      + 'it was not. Don’t send it again: refresh the page in a minute.' };
  }
  if (!test) await logEvent(u.sb, runId, u.id, 'review', 'send', `Sent ${count} exception${count === 1 ? '' : 's'} to ${to}`);
  revalidatePath(`/payroll/runs/${runId}/exceptions`);
  return { ok: true, message: `${test ? 'Test sent' : 'Sent'} to ${to}: ${count} item${count === 1 ? '' : 's'} and ${rowsToConfirm} employee${rowsToConfirm === 1 ? '' : 's'} to confirm.` };
}

/* ----------------------------------------------------- the reviewer */

type MarkItem = { rule: string; key: string; who?: string | null; date?: string | null; detail?: string | null; emp?: string | null;
  /** The flag's money-free words, when its rule has them. */
  plain?: string | null };

/** A rule's title as people read it ("Gas", not "7. Gas"), for the run's history. */
const ruleTitle = (key: string) => {
  const r = RULES.find((x) => x.key === key);
  return r ? r.title.replace(/^\d+\.\s*/, '') : (RULE_NAMES[key] ?? key);
};

/**
 * The reviewer's mark — on one item or on a run of them at once. "Not an
 * error" needs a note saying why. A copy of what was marked is kept, so a fix
 * that takes still shows, as Verified fixed, once the item is gone from the pull.
 */
export async function markExceptions(runId: string, items: MarkItem[], status: 'fixed' | 'not_error' | null,
  note: string | null): Promise<Result> {
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await reviewRefusal(u, runId);
  if (refused) return { ok: false, error: refused };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal is not set up for reviewers.' };
  if (!items.length) return { ok: false, error: 'Nothing chosen.' };
  if (status === 'not_error') {
    /* A fix can cover a run of days — one correction on the time card puts them all right. A
       reason cannot: each day was its own early start, and each is left as it is for its own
       reason. So the reviewer says it day by day, and says something. */
    const { noteExplains } = await import('@/lib/payroll-words');
    // The marker back is the stored note, kept: that one is checked below, once it is read.
    const missing = isHiddenText(note) ? null : noteExplains(note);
    if (missing) return { ok: false, error: missing };
    if (items.length > 1 && !isOffice(u)) {
      return { ok: false, error: `These are ${items.length} days. Mark each on its own, with its own reason — `
        + 'or, if one correction in Fingercheck puts them all right, mark them Fixed together.' };
    }
  }
  // One key, one mark: a page in front of someone may still hold the same record twice, and a
  // write that touched one row twice would be refused outright.
  items = [...new Map(items.map((i) => [`${i.rule}|${i.key}`, i])).values()];
  const { data: run } = await admin.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (run?.status === 'closed') return { ok: false, error: 'This run is closed.' };

  const { data: prior } = await admin.from('payroll_exception_reviews').select('rule, record_key, status, note, reviewed_by, reopened_at')
    .eq('run_id', runId).in('record_key', items.map((i) => i.key));
  // The office's own "OK, reviewed" is theirs to take back, not the reviewer's.
  if (!isOffice(u) && (prior ?? []).some((p: any) => p.status === 'ok'
    && items.some((i) => i.rule === p.rule && i.key === p.record_key))) {
    return { ok: false, error: 'Already reviewed by the office.' };
  }
  const cut = (s: unknown, n: number) => (s == null ? null : String(s).slice(0, n));
  const now = new Date().toISOString();
  /* Someone without every pay figure is shown another's note as "Note hidden", and the note box
     starts empty; the page sends the marker back when nothing new was typed. A note that comes back
     holding the marker is the stored one, kept — and so is its author. Who wrote a note is what
     decides whether the reviewer sees it as her own (reviewerView, from `reviewed_by`), so a kept
     office note marked again by her stays the office's, and stays hidden from her. */
  const priorOf = (i: MarkItem) => (prior ?? []).find((p: any) => p.rule === i.rule && p.record_key === i.key);
  const noteFor = (i: MarkItem) => keptNote(note, priorOf(i)?.note);
  const noteByFor = (i: MarkItem) => keptNoteBy(note, priorOf(i)?.note, priorOf(i)?.reviewed_by, u.id);
  if (status === 'not_error' && isHiddenText(note)) {
    const { noteExplains } = await import('@/lib/payroll-words');
    if (items.some((i) => noteExplains(noteFor(i)))) return { ok: false, error: 'Say why it is not an error: type a reason.' };
  }
  if (status === null) {
    for (const i of items) {
      const where = (q: any) => q.eq('run_id', runId).eq('rule', i.rule).eq('record_key', i.key);
      /* An answer to an item the office reopened goes back to reopened: taking the answer off
         must not take the office's note with it. */
      if (priorOf(i)?.reopened_at) {
        await where(admin.from('payroll_exception_reviews').update({ status: 'reopened', accepted_by: null, accepted_at: null }));
      } else {
        await where(admin.from('payroll_exception_reviews').delete());
      }
    }
  } else {
    const { error } = await admin.from('payroll_exception_reviews').upsert(items.map((i) => ({
      run_id: runId, rule: i.rule, record_key: i.key, status, note: noteFor(i),
      reviewed_by: noteByFor(i), reviewed_at: now, accepted_by: null, accepted_at: null,
      who: cut(i.who, 120), item_date: /^\d{4}-\d{2}-\d{2}$/.test(String(i.date ?? '')) ? i.date : null,
      /* The copy kept for "Verified fixed" carries no amount: a flag's words can say someone's pay
         ("401KP $45.00 on this check"), and this row is read back by people without it. The
         rule's money-free words where it has them, the amounts taken out where not. */
      detail: cut(i.plain?.trim() || maskPay(i.detail ?? ''), 400) || null, employee_id: cut(i.emp, 40) })), { onConflict: 'run_id,rule,record_key' });
    if (error) return { ok: false, error: error.message };
  }
  const n = items.length;
  const what = status === 'fixed' ? 'Fixed' : status === 'not_error' ? 'Not an error' : 'Unmarked';
  /* The history says which rule and whose, never the flag's own words: those can carry pay
     (an earlier entry read "Fixed: Jane Doe 401KP $45.00 on this check"). The note is the
     reviewer's own, and is shown masked to anyone without every pay figure. */
  // The history never quotes the marker: a kept note is said as nothing new.
  await logEvent(admin, runId, u.id, 'review', 'mark', markHistoryText(what, items, isHiddenText(note) ? null : note, ruleTitle),
    { typed: [isHiddenText(note) ? null : note?.trim()].filter(Boolean) });
  if (!isOffice(u) && status) after(() => maybeAllMarked(runId));
  // No re-render here: the mark is already on screen, and the page refreshes behind it.
  return { ok: true, message: status === 'fixed' ? `Marked fixed${n > 1 ? ` (${n})` : ''}. The portal checks it against Fingercheck within a few minutes.`
    : status === 'not_error' ? `Marked not an error${n > 1 ? ` (${n})` : ''}. The office accepts or reopens it.` : 'Mark taken off.' };
}

/** Kept for one item at a time. */
export async function markException(runId: string, rule: string, recordKey: string,
  status: 'fixed' | 'not_error' | null, note: string | null): Promise<Result> {
  return markExceptions(runId, [{ rule, key: recordKey }], status, note);
}

/**
 * An admin settles the reviewer's "Not an error": accept it (then it is done),
 * reopen it, or — when her note says she changed it after all — take it as
 * fixed, which hands it to the portal to check against the next pull rather
 * than to him. Only something left as it was is his to approve.
 *
 * A reopen can carry a note for the reviewer saying why (owner, Dec 1 2026). The reviewer is shown
 * it, so it is the one typed note that reaches them from the office: the drawer says so, and the
 * amounts it holds are taken out before it is stored (reopenNoteToStore).
 */
export async function settleNotError(runId: string, items: { rule: string; key: string }[],
  decision: 'accept' | 'reopen' | 'fixed', reopenNote?: string | null): Promise<Result> {
  { const long = noteTooLong(reopenNote); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await refusalAll(u.sb, [['payroll.exceptions', 'view'], ['payroll.accept_answers', 'allow']]);
  if (refused) return { ok: false, error: refused };
  /* The answers are readable with one's own session only by someone who holds every pay figure
     (they carry the flags' words), and an update or delete that cannot read the row silently
     does nothing. So they are written for anyone else after the check above, and each is
     checked to have taken. */
  const { db } = await payReader(u.sb, 'payroll.exceptions');
  let took = 0;
  for (const i of items) {
    const q = db.from('payroll_exception_reviews');
    const where = (b: any) => b.eq('run_id', runId).eq('rule', i.rule).eq('record_key', i.key).eq('status', 'not_error');
    const { data, error } = decision === 'accept'
      ? await where(q.update({ accepted_by: u.id, accepted_at: new Date().toISOString() })).select('rule')
      : decision === 'fixed'
        /* Her note is kept, and so is she as its author (`reviewed_by` is who wrote the note, and
           her page shows her only her own); the clock starts now, so the next pull checks it. */
        ? await where(q.update({ status: 'fixed', reviewed_at: new Date().toISOString(),
            accepted_by: null, accepted_at: null })).select('rule')
        /* Reopened: kept as 'reopened' (open again for the reviewer), with the reviewer's answer and note as
           they were and the office's note beside them. It used to be deleted, which left no word of why. */
        : await where(q.update({ status: 'reopened', accepted_by: null, accepted_at: null,
            reopen_note: reopenNoteToStore(reopenNote), reopened_by: u.id, reopened_at: new Date().toISOString() })).select('rule');
    if (error) return { ok: false, error: error.message };
    took += (data ?? []).length;
  }
  if (!took) return { ok: false, error: 'Nothing was changed: these are no longer waiting as “not an error”. Refresh the page to see where they stand.' };
  const what = decision === 'accept' ? 'Accepted' : decision === 'fixed' ? 'Took as fixed' : 'Reopened';
  const told = decision === 'reopen' && reopenNoteToStore(reopenNote) ? reopenNoteToStore(reopenNote) : null;
  await logEvent(u.sb, runId, u.id, 'review', 'not_error', `${what} ${took} “not an error”${told ? `: ${told}` : ''}`,
    told ? { typed: [told] } : undefined);
  const short = took < items.length ? ` ${items.length - took} of them had already been settled.` : '';
  return { ok: true, message: (decision === 'accept' ? 'Accepted.'
    : decision === 'fixed' ? 'Taken as fixed. The portal checks it against the next pull.'
    : told ? 'Reopened: back to the reviewer, with your note.' : 'Reopened: back to the reviewer.') + short };
}

/**
 * The reviewer's answer on gas, position, department and properties, for
 * one employee or several: Correct, or Needs change with a note. Kept with
 * what the row showed, so a later change asks again.
 */
export async function answerReviewRows(runId: string, emps: string[], answer: 'correct' | 'needs_change' | null,
  note: string | null, bulkReason?: string | null, fieldsIn: SignOffField[] = []): Promise<Result> {
  /* Which field needs changing is said, not left to the note (owner, Nov 2026): the office fixes
     each from the sign-off. Only the four the sign-off shows. */
  const fields = [...new Set((fieldsIn ?? []).filter((f) => (SIGN_OFF_FIELDS as readonly string[]).includes(f)))];
  if (answer === 'needs_change' && !fields.length) return { ok: false, error: 'Choose what needs changing: gas, position, department or properties.' };
  { const long = noteTooLong(note, bulkReason); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await reviewRefusal(u, runId);
  if (refused) return { ok: false, error: refused };
  // Row by row is the point of the review: several at once is the office's, with a reason, and is logged as such.
  if (emps.length > 1 && (!isOffice(u) || !bulkReason?.trim())) {
    return { ok: false, error: 'Answer each employee on their own row.' };
  }
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal is not set up for reviewers.' };
  if (!emps.length) return { ok: false, error: 'Nothing chosen.' };
  if (answer === 'needs_change' && !note?.trim()) return { ok: false, error: 'Say what needs to change.' };
  // The rows as the reviewer's page shows them: the stored copy while nothing has changed.
  const { cached } = await import('@/lib/payroll-cache');
  const x: any = await cached('exceptions', runId, 'service', () => loadRunExceptions(admin, runId));
  if (!x) return { ok: false, error: 'No such run.' };
  if (x.run.status === 'closed') return { ok: false, error: 'This run is closed.' };
  const { seenOf } = await import('@/lib/payroll-review-rows');
  const rows = x.confirmRows.filter((r: any) => emps.includes(r.emp));
  if (answer === null) {
    /* A delete that takes nothing says nothing either: what is left is checked. */
    await admin.from('payroll_review_rows').delete().eq('run_id', runId).in('employee_id', emps);
    const { data: left } = await admin.from('payroll_review_rows').select('employee_id').eq('run_id', runId).in('employee_id', emps);
    if (left?.length) return { ok: false, error: 'The answer was not taken off. Nothing was changed.' };
  } else {
    /* A note shown hidden ("Note hidden") that comes back as the marker is the stored one: kept,
       with its author. `answered_by` is who wrote the note (reviewerView shows her only her own),
       so a kept note answered again by someone else stays its writer's. The stored row is read
       here, not taken from the page's copy, which may be a stale or another audience's. */
    const { data: stored } = await admin.from('payroll_review_rows').select('employee_id, note, answered_by')
      .eq('run_id', runId).in('employee_id', rows.map((r: any) => r.emp));
    const storedOf = (emp: string) => (stored ?? []).find((x: any) => String(x.employee_id) === String(emp));
    if (answer === 'needs_change' && rows.some((r: any) => !keptNote(note, storedOf(r.emp)?.note))) {
      return { ok: false, error: 'Say what needs to change.' };
    }
    const { error } = await admin.from('payroll_review_rows').upsert(rows.map((r: any) => ({ run_id: runId,
      employee_id: r.emp, answer, note: keptNote(note, storedOf(r.emp)?.note), seen: seenOf(r),
      answered_by: keptNoteBy(note, storedOf(r.emp)?.note, storedOf(r.emp)?.answered_by, u.id),
      answered_at: new Date().toISOString(),
      // A new answer is a new ask: whatever the office marked done was for the one before.
      fields: answer === 'needs_change' ? fields : [], fixed_at: null, fixed_by: null, fix_note: null })),
      { onConflict: 'run_id,employee_id' });
    if (error) return { ok: false, error: error.message };
  }
  await logEvent(admin, runId, u.id, 'review', emps.length > 1 ? 'bulk' : 'confirm_row',
    `${emps.length > 1 ? 'Bulk action: ' : ''}${answer === 'correct' ? 'Correct' : answer === 'needs_change' ? `Needs change (${fields.map((f) => SIGN_OFF_LABEL[f]).join(', ')})` : 'Unanswered'}: `
    + `${rows.length === 1 ? rows[0].name : `${rows.length} employees`}${note?.trim() && !isHiddenText(note) ? ` — “${note.trim()}”` : ''}`
    + `${bulkReason?.trim() ? ` (reason: ${bulkReason.trim()})` : ''}`,
    { typed: [isHiddenText(note) ? null : note?.trim(), bulkReason?.trim()].filter(Boolean) });
  if (!isOffice(u) && answer) after(() => maybeAllMarked(runId));
  return { ok: true, message: answer ? `Saved${rows.length > 1 ? ` for ${rows.length}` : ''}.` : 'Answer taken off.' };
}

/**
 * The office's side of a "Needs change" row: the change is done (with what was changed, typed), or
 * it is reopened. It changes nothing in Fingercheck or in the portal's settings by itself; the
 * reviewer sees it on her row. Only the office, and only on a row that says needs change.
 */
export async function markSignOffFixed(runId: string, emp: string, done: boolean, note: string | null): Promise<Result> {
  { const long = noteTooLong(note); if (long) return { ok: false, error: long }; }
  const u = await me();
  const refused = await reviewRefusal(u, runId);
  if (refused) return { ok: false, error: refused };
  if (!isOffice(u)) return { ok: false, error: 'Only the office marks a change done.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal is not set up for reviewers.' };
  const { data: run } = await admin.from('payroll_runs').select('status').eq('id', runId).maybeSingle();
  if (!run) return { ok: false, error: 'No such run.' };
  if (run.status === 'closed') return { ok: false, error: 'This run is closed.' };
  const { data: row } = await admin.from('payroll_review_rows').select('answer, fields, fix_note, fixed_by')
    .eq('run_id', runId).eq('employee_id', emp).maybeSingle();
  if (!row || row.answer !== 'needs_change') return { ok: false, error: 'The reviewer has not asked for a change on this row.' };
  const typed = keptNote(note, row.fix_note);
  if (done && !typed) return { ok: false, error: 'Say what was changed.' };
  const { data: took, error } = await admin.from('payroll_review_rows').update(done
    ? { fixed_at: new Date().toISOString(), fixed_by: keptNoteBy(note, row.fix_note, row.fixed_by, u.id), fix_note: typed }
    : { fixed_at: null, fixed_by: null, fix_note: null })
    .eq('run_id', runId).eq('employee_id', emp).eq('answer', 'needs_change').select('employee_id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'Nothing was changed: the row was answered again meanwhile.' };
  const { data: who } = await admin.from('payroll_employee_settings').select('employee_name').eq('employee_id', emp).maybeSingle();
  const name = (who as any)?.employee_name ? personName((who as any).employee_name) : `employee ${emp}`;
  await logEvent(admin, runId, u.id, 'review', done ? 'signoff_fixed' : 'signoff_reopened',
    done ? `Sign-off change done for ${name} (${(row.fields ?? []).map((f: string) => SIGN_OFF_LABEL[f as SignOffField] ?? f).join(', ')})`
      + `${typed && !isHiddenText(note) ? ` — “${typed}”` : ''}`
      : `Sign-off change reopened for ${name}`,
    { typed: [done && !isHiddenText(note) ? typed : null].filter(Boolean) });
  return { ok: true, message: done ? 'Marked done. The reviewer sees it is done on her row.' : 'Reopened.' };
}

/**
 * A setting changed from the sign-off — gas Yes/No, or "always bill as" a position — through the
 * same action Payroll setup → People uses (its permission checks), and said in the run's history
 * so the change is on record where it was asked for.
 */
export async function fixSignOffSetting(runId: string, emp: string,
  patch: { billAs?: string | null; gasEligible?: 'yes' | 'no' | null }): Promise<Result> {
  const u = await me();
  const refused = await reviewRefusal(u, runId);
  if (refused) return { ok: false, error: refused };
  if (!isOffice(u)) return { ok: false, error: 'Only the office changes these settings.' };
  const r = await setEmployeeSetting(emp, patch, runId);
  if (!r.ok) return r;
  const admin = supabaseAdmin();
  /* What was done, in words: it is the row's "done" note as well as the history line. */
  const did = 'gasEligible' in patch
    ? `Gas setting set to ${patch.gasEligible === 'yes' ? 'Yes' : patch.gasEligible === 'no' ? 'No' : 'not set'} from the sign-off`
    : patch.billAs ? `Always billed as ${patch.billAs}, from the sign-off` : 'Billed as their Fingercheck position again, from the sign-off';
  if (admin) {
    const { data: who } = await admin.from('payroll_employee_settings').select('employee_name').eq('employee_id', emp).maybeSingle();
    const name = (who as any)?.employee_name ? personName((who as any).employee_name) : `employee ${emp}`;
    await logEvent(admin, runId, u.id, 'review', 'signoff_setting', `${name}: ${did}`);
    /* The fix is the change asked for: the row is done the moment it is made (owner, Nov 23 2026:
       "it should disappear the second I mark it as fixed"). Only a row that asks for a change. */
    await admin.from('payroll_review_rows').update({ fixed_at: new Date().toISOString(), fixed_by: u.id, fix_note: `${did}.` })
      .eq('run_id', runId).eq('employee_id', emp).eq('answer', 'needs_change');
  }
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `${did}. Marked done; load a new Preview register to see it on the checks.` };
}

/**
 * Her mark may have left something for an admin — or finished the period's review.
 * Both notices are the same ones the morning pull sends, and both are quiet
 * while the period still has days to come.
 */
async function maybeAllMarked(runId: string) {
  const admin = supabaseAdmin();
  if (!admin) return;
  const x = await loadRunExceptions(admin, runId).catch(() => null);
  if (!x) return;
  const { reviewNotices } = await import('@/lib/payroll-review-notices');
  await reviewNotices(admin, runId, x);
}
