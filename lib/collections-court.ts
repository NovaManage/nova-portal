/**
 * The court part of a case, step by step: which question comes next, given
 * what is already recorded. The sheet could only show columns; this follows
 * a Connecticut summary process (eviction) case:
 *
 *   filed → return date → appearance?
 *     no  → default judgment filed (with the signed affidavit) → judgment
 *     yes → court date → stipulation / judgment / continued / withdrawn
 *   judgment → 5-day stay → execution → marshal sets the eviction date → close
 *   stipulation → kept (close) or broken (non-compliance) → execution …
 *   a motion (to open, for a stay …) at any point after judgment → hearing:
 *     denied → carry on; granted → back to court; stipulation → a new one.
 *
 * Each answer is saved into the same court fields the sheet had, so the
 * Status and Next follow-up columns keep their formulas.
 */
import { addDays, executionRunsOut, followUp, fmtDay, judgmentGoodUntil, todayNY, OUTCOMES, REFILE_WARN_DAYS, STAY_DAYS } from '@/lib/collections';

const yes = (v: any) => String(v ?? '').trim().toLowerCase() === 'yes';
const no = (v: any) => String(v ?? '').trim().toLowerCase() === 'no';
/** The tenant filed an appearance on this case, now or in an earlier round (an appearance is filed once, after the summons). */
const everAppeared = (ct: Record<string, any>) => yes(ct.appeared) || (ct.rounds ?? []).some((r: any) => yes(r?.appeared));
/** An objection to the affidavit of non-compliance, after a broken stipulation. */
export const OBJECTION_NC = 'Objection to the non-compliance';
/** What the tenant can file after a judgment; it goes to a hearing. */
export const MOTION_KINDS = ['Motion to open', 'Objection to execution', OBJECTION_NC, 'Motion for a stay', 'Motion to reargue', 'Other motion'];

export type CourtChoice = {
  v: string; label: string; help?: string;
  /** Asks a date with this label. */
  date?: string;
  /** Closes the case with this outcome (asks why only when it is not the normal end). */
  close?: string;
  /** Asks which of these it was (e.g. why a default was denied). */
  why?: { label: string; options: string[] };
  /** Starts a new stipulation (its document and schedule), the earlier one kept. */
  stip?: boolean;
  /** Holds the case until the date (a promise to pay): saved as a hold, not a court date. */
  hold?: boolean;
};
export type CourtStep = {
  key: string; title: string; help: string;
  /** One date to enter; `min` is the earliest the court allows (a stay of execution). */
  date?: { label: string; min?: string };
  /** A tick that goes with the date. */
  tick?: { field: string; label: string };
  choices?: CourtChoice[];
  /** "The tenant filed a motion" is offered on this step. */
  motion?: boolean;
  /** Nothing to enter. */
  end?: boolean;
};

/** Where the case stands in court, as the next question to answer. */
export function courtStep(c: { sent_attorney_on?: string | null; court?: Record<string, any> | null; closed_on?: string | null }): CourtStep {
  const ct = c.court ?? {};
  const fu = followUp(c.sent_attorney_on ?? null, ct, c.closed_on ?? null);
  const by = fu.date ? ` Follow up ${fmtDay(fu.date)}.` : '';
  if (c.closed_on) return { key: 'closed', title: 'Case closed', help: '', end: true };

  // A motion waiting for its hearing comes before anything else.
  if (yes(ct.motion_open) && !ct.motion_result) {
    if (!ct.motion_on) return { key: 'motion_date', title: 'Motion filed — enter the hearing date',
      help: 'The court sets a hearing on the tenant’s motion. Nothing goes ahead until it is heard.', date: { label: 'Hearing date' } };
    return { key: 'motion_result', title: `Motion hearing ${fmtDay(ct.motion_on)} — what did the court order?`,
      help: 'Check the order on the court site or ask the attorney.' + by,
      choices: [
        { v: 'denied', label: 'Denied', help: 'The judgment stands; the case carries on where it was.' },
        { v: 'stay', label: `Denied, with a ${STAY_DAYS}-day stay of execution`, help: `Often when an objection to execution is denied: no eviction for ${STAY_DAYS} days from the order. The case is not late before then.`, date: 'Date of the order' },
        { v: 'granted', label: 'Granted — back to court', help: 'The judgment is opened; the case goes back for a new court date.', date: 'New court date' },
        { v: 'stip', label: 'A stipulation instead', help: 'The parties agreed to a new payment plan.', date: 'Date of the stipulation', stip: true },
      ] };
  }

  // Paid in full after the judgment: the judgment is kept for six months and the rent watched.
  if (ct.paid_hold) {
    const until = ct.paid_hold.until ?? judgmentGoodUntil(ct.judgment_on);
    const over = Boolean(until && todayNY() >= until);
    return { key: 'judgment_kept', title: over ? `The judgment ran out ${fmtDay(until)}` : `Judgment kept until ${fmtDay(until)}`,
      help: `Paid in full ${fmtDay(ct.paid_hold.paid_on)}. The judgment stays in place for six months, so a late payment goes straight to the execution with no new case. Check each month’s rent is paid.` + by,
      motion: true,
      choices: [
        ...(over ? [] : [{ v: 'on_time', label: 'This month’s rent is paid on time', help: 'Checked again on the 11th of next month.' }]),
        ...(over ? [] : [{ v: 'missed', label: 'Not paid — go on to the execution', help: 'The case picks up at the execution, on the same judgment.' }]),
        { v: 'close', label: over ? 'Close the case: paid in full' : 'Close it now: paid in full', close: 'paid' },
      ] };
  }

  if (!ct.filed_on) return { key: 'filed', title: 'The attorney files the summons & complaint',
    help: 'Ask the attorney for the date the summons and complaint were filed.' + by, date: { label: 'Date filed' } };
  if (!ct.return_on) return { key: 'return', title: 'Enter the return date',
    help: 'The return date is on the summons. The tenant has two days after it to file an appearance.' + by, date: { label: 'Return date' } };
  if (!yes(ct.appeared) && !no(ct.appeared)) return { key: 'appeared', title: 'Did the tenant file an appearance?',
    help: 'Look the case up on the court site two days after the return date.' + by,
    choices: [
      { v: 'no', label: 'No appearance', help: 'The attorney files for default judgment for failure to appear.' },
      { v: 'yes', label: 'Yes, an appearance', help: 'The case goes to court (mediation, then trial if needed).' },
    ] };

  if (!ct.judgment_on) {
    if (no(ct.appeared)) {
      if (!ct.court_on) {
        const denied = ct.default_denied_on ? (ct.default_denials ?? []).slice(-1)[0] : null;
        return { key: 'default_filed', title: denied ? 'Re-file for default judgment' : 'File for default judgment',
          help: (denied ? `The court denied the default ${fmtDay(ct.default_denied_on)}${denied?.why ? ` (${denied.why.toLowerCase()})` : ''}. The attorney re-files it; enter the new filing date.`
            : 'The attorney files the motion for default judgment for failure to appear, with the signed affidavit.') + by,
          date: { label: denied ? 'Date re-filed' : 'Date filed' }, tick: { field: 'affidavit', label: 'The signed affidavit went to the attorney' } };
      }
      return { key: 'default_judgment', title: 'Default judgment',
        help: 'The court enters the judgment on the motion, usually within a few days.' + by,
        choices: [
          { v: 'judgment', label: 'Judgment entered', help: 'Straight to judgment — no stipulation.', date: 'Date of judgment' },
          { v: 'denied', label: 'Default denied — the attorney re-files', help: 'The court did not accept it. The case goes back to filing, with a new filing date.', date: 'Date denied',
            why: { label: 'Why was it denied?', options: DENIAL_REASONS } },
          /* No date here: the follow-up counts from the return date, as the attorney's does, never from the
             day the appearance is recorded (owner, Dec 16 2026). The court date is the next step. */
          { v: 'late_appearance', label: 'The tenant filed an appearance after all', help: 'The case goes to court instead. Enter the court date once the court sets it.' },
        ] };
    }
    if (!ct.court_on) return { key: 'court_date', title: 'Enter the court date',
      help: 'The court sends the date for mediation or trial once the tenant appears.' + by, date: { label: 'Court date' } };
    return { key: 'court_result', title: `Court ${fmtDay(ct.court_on)} — what happened?`,
      help: 'Ask the attorney for the outcome.' + by,
      choices: [
        { v: 'stip', label: 'Stipulation', help: 'The tenant agreed to pay on a schedule — attach it and enter the payments.', date: 'Date of the stipulation', stip: true },
        { v: 'judgment', label: 'Judgment for possession', help: 'The court ruled for us.', date: 'Date of judgment' },
        { v: 'continued', label: 'Continued to a new date', help: 'Nothing decided yet.', date: 'New court date' },
        { v: 'withdrawn', label: 'Withdrawn or dismissed', help: 'The case ends here.', close: 'withdrawn' },
      ] };
  }

  if (yes(ct.stipulation) && !ct.noncompliance_on && !ct.execution_on) return { key: 'stip', title: 'Stipulation in place',
    help: 'Each payment is checked in Rent Manager the day after it is due. If the tenant falls behind, the attorney files the non-compliance and the execution together.',
    motion: true,
    choices: [
      /* The attorney files for execution at the same time as the non-compliance (owner, Nov 2026):
         one step, so the case does not wait out a second follow-up before the execution. */
      { v: 'broke', label: 'The tenant broke it — non-compliance and execution filed', help: 'The attorney files both the same day.', date: 'Date filed' },
      /* The office often waits on a promise before sending a non-compliance (owner, Nov 2026). */
      { v: 'promise', label: 'Behind, but promised to pay — hold off', help: 'Nothing goes to the attorney until the date. If it is not paid by then, the case comes back to file the non-compliance.',
        date: 'Promised to pay by', hold: true },
      { v: 'kept', label: 'Kept to the end', help: 'Every payment made.', close: 'stipulation_done' },
      PAID_CLOSE,
    ] };
  if (!ct.execution_on) {
    if (ct.execution_filed_on) {
      const withNc = yes(ct.stipulation) && ct.noncompliance_on;
      return { key: 'execution', title: withNc ? `Non-compliance and execution filed ${fmtDay(ct.execution_filed_on)} — enter when the execution was obtained`
        : `Filed for execution ${fmtDay(ct.execution_filed_on)} — enter when it was obtained`,
        help: (withNc ? 'The court rules on the non-compliance, then issues the execution to the marshal.' : 'The court issues the execution to the marshal.') + by,
        date: { label: 'Date obtained' }, motion: true };
    }
    const afterNc = yes(ct.stipulation) && ct.noncompliance_on;
    return { key: 'execution', title: 'The execution',
      help: (afterNc ? 'After the non-compliance is granted, the attorney applies for the execution. If the tenant objects, the court sets a date, where a new stipulation can be agreed.'
        : 'The stay of execution runs five days after judgment (Sundays and holidays not counted); then the attorney applies for the execution.') + by,
      motion: true,
      choices: [
        { v: 'filed', label: 'The attorney filed for the execution', date: 'Date filed' },
        { v: 'obtained', label: 'Execution obtained', date: 'Date obtained' },
        /* A new stipulation never comes straight at the execution (owner, Dec 7 2026): only at a court date,
           after the tenant objects (to the non-compliance or the execution) or files a motion. So the
           objection is offered here, recorded as a motion, and its hearing offers "A stipulation instead". */
        { v: 'objection', label: 'The tenant filed an objection — court date set',
          help: 'The case waits for the court date. There a new stipulation can be agreed, or the court rules on the objection.', date: 'Court date' },
        PAID_WAIT,
        /* A tenant who defaulted can still appear after the judgment; the court then sets a date (owner, Nov 2026).
           An appearance comes once, after the summons: a tenant who already appeared is never asked again (owner, Dec 7 2026).
           It asks no date: the court date is the next step (owner, Dec 16 2026). */
        ...(everAppeared(ct) ? [] : [{ v: 'appearance', label: 'The tenant filed an appearance', help: 'The case goes back to court. What was recorded so far is kept on the case; enter the court date once the court sets it.' }]),
        paidInFull(ct),
      ] };
  }
  // The execution is good for 30 days; past that the attorney files again (owner, Nov 2026).
  const runsOut = executionRunsOut(ct.execution_on)!;
  const today = todayNY();
  const soon = today >= addDays(runsOut, -REFILE_WARN_DAYS);
  const refile: CourtChoice = { v: 'refile', label: today > runsOut ? `Re-file for execution (it ran out ${fmtDay(runsOut)})` : `Re-file for execution (it runs out ${fmtDay(runsOut)})`,
    help: 'The execution is good for 30 days from the day it was issued. To go ahead with the eviction after that, the attorney files again.', date: 'Date re-filed' };
  const expiry = ` The execution runs out ${fmtDay(runsOut)}${soon ? ': re-file if the eviction will not happen by then' : ''}.`;
  if (!ct.eviction_on) return { key: 'eviction_date', title: soon ? `Set the eviction date, or re-file: the execution ${today > runsOut ? 'ran out' : 'runs out'} ${fmtDay(runsOut)}` : 'Set the eviction date',
    help: 'The marshal serves the execution and gives the tenant at least 24 hours’ notice. Enter the date the marshal set.'
      + (ct.stay_until ? ` A stay of execution runs through ${fmtDay(ct.stay_until)}: the eviction can be set from ${fmtDay(addDays(ct.stay_until, 1))}.` : '') + expiry + by,
    date: { label: 'Eviction date', min: ct.stay_until ? addDays(ct.stay_until, 1) : undefined }, motion: true,
    choices: [{ v: 'set', label: 'The marshal set the eviction date', date: 'Eviction date' }, refile, PAID_WAIT] };
  return { key: 'evicted', title: `Eviction ${fmtDay(ct.eviction_on)}`,
    help: 'Once the marshal has carried it out, or the tenant left, close the case.' + (ct.eviction_on > runsOut ? expiry : ''), motion: true,
    choices: [
      { v: 'evicted', label: 'Evicted', close: 'evicted' },
      { v: 'moved', label: 'Moved out before', close: 'moved_out' },
      ...(soon || ct.eviction_on > runsOut ? [refile] : []),
      paidInFull(ct),
    ] };
}

/**
 * The day a held case comes back. A promise to pay "by" a date gives the tenant that whole day, so the
 * case stays held through it and comes back the day after (owner, Dec 14 2026: a promise to pay by
 * today was held "until" today, which had already ended, and the missed payment still showed overdue).
 * Any other hold comes back on the day picked.
 */
export const holdBackOn = (choice: string, date: string) => (choice === 'promise' ? addDays(date, 1) : date);

/** Why the court denies a default judgment, as the office sees it (owner, Nov 2026). */
export const DENIAL_REASONS = ['The marshal’s affidavit was not accepted', 'Filed wrong or documents missing', 'Wrong names', 'Other'];

/**
 * Paid in full after a stipulation: the case closes (owner, Dec 1 2026). A stipulation case is never
 * kept open on its judgment: it ends in a non-compliance and eviction, a new stipulation, payment in
 * full, or the stipulation run to its end. The close-out invoice stays on the ledger as it is.
 */
const PAID_CLOSE: CourtChoice = { v: 'paid_close', label: 'Paid in full — close the case', close: 'paid',
  help: 'The tenant paid everything owed. The case closes as paid in full; the close-out invoice stays on the ledger as it is.' };
/** The paid-in-full choice for this case: a stipulation case closes; a judgment alone is kept (below). */
const paidInFull = (ct: Record<string, any>) => (yes(ct.stipulation) ? PAID_CLOSE : PAID_KEEP);

/** Paid in full after a judgment (no stipulation): the case stays open on the judgment for six months (owner, Nov 2026). */
const PAID_KEEP: CourtChoice = { v: 'paid_keep', label: 'Paid in full — keep the judgment', date: 'Date paid',
  help: 'The judgment is good for six months: the case stays open, the rent is checked each month, and a late payment goes straight to the execution.' };

/**
 * Nothing owed at the judgment or the execution: the case is kept open, not closed (owner, Nov 2026:
 * kept to judgment and for as long as it can legally go on, for the leverage). It is held to the 11th
 * of next month, when the balance is looked at again: owing, it goes on to the next step.
 */
const PAID_WAIT: CourtChoice = { v: 'paid_wait', label: 'Nothing owed now — hold until the 11th', hold: true, date: 'Look again on',
  help: 'The case stays open on the judgment. On that day (usually the 11th of next month) it comes back: if the tenant owes again, go on to the next step.' };

/** Fields cleared when a case goes back to court. */
const AFTER_COURT = ['stipulation', 'judgment_on', 'noncompliance_on', 'execution_filed_on', 'execution_on', 'eviction_on', 'execution_wait', 'stay_until', 'paid_hold'];

/**
 * The court record after answering a step. Returns the new fields and the line
 * for the case history; a choice that closes the case is handled by the caller.
 */
export function applyCourtStep(ct0: Record<string, any>, step: CourtStep, choice: string | null, date: string | null, tick?: boolean, why?: string | null):
  { court: Record<string, any>; say: string } {
  const ct: Record<string, any> = { ...ct0 };
  const d = date ? fmtDay(date) : '';
  const round = (why: string) => {
    const keep = Object.fromEntries(Object.entries(ct0).filter(([k]) => k !== 'rounds'));
    ct.rounds = [...(ct0.rounds ?? []), { ...keep, ended: why }];
  };
  // Paid in full after the judgment, from any step that offers it.
  if (choice === 'paid_keep') {
    const until = judgmentGoodUntil(ct0.judgment_on);
    ct.paid_hold = { paid_on: date, until, from: step.key };
    return { court: ct, say: `Paid in full ${d} — the judgment is kept until ${fmtDay(until)}` };
  }
  switch (step.key) {
    case 'filed': ct.filed_on = date; return { court: ct, say: `Summons & complaint filed ${d}` };
    case 'return': ct.return_on = date; return { court: ct, say: `Return date ${d}` };
    case 'appeared': ct.appeared = choice; return { court: ct, say: choice === 'yes' ? 'The tenant filed an appearance' : 'No appearance — on to default judgment' };
    case 'default_filed': {
      const again = Boolean(ct0.default_denied_on);
      ct.court_on = date; if (tick) ct.affidavit = 'yes'; delete ct.default_denied_on;
      return { court: ct, say: `Default judgment ${again ? 're-filed' : 'filed'} ${d}${tick ? ' (signed affidavit sent)' : ''}` };
    }
    case 'default_judgment':
      if (choice === 'denied') {
        // Kept on the case: when it was filed, when and why it was denied. The attorney re-files.
        ct.default_denials = [...(ct0.default_denials ?? []), { filed_on: ct0.court_on ?? null, denied_on: date, why: why ?? null }];
        ct.default_denied_on = date; delete ct.court_on; delete ct.affidavit;
        return { court: ct, say: `Default judgment denied ${d}${why ? ` — ${why}` : ''}; the attorney re-files` };
      }
      /* The default's filing date (court_on) goes with the round; the court date is entered next, so the
         follow-up counts from the return date until then, never from the day this is recorded. */
      if (choice === 'late_appearance') {
        round('Late appearance'); ct.appeared = 'yes'; delete ct.court_on; delete ct.affidavit;
        return { court: ct, say: 'The tenant filed an appearance after all — the court date is next' };
      }
      ct.judgment_on = date; ct.stipulation = 'no'; return { court: ct, say: `Default judgment entered ${d}` };
    case 'court_date': ct.court_on = date; return { court: ct, say: `Court date ${d}` };
    case 'court_result':
      if (choice === 'continued') { round(`Continued from ${fmtDay(ct0.court_on)}`); ct.court_on = date; return { court: ct, say: `Court continued to ${d}` }; }
      ct.judgment_on = date; ct.stipulation = choice === 'stip' ? 'yes' : 'no';
      return { court: ct, say: choice === 'stip' ? `Stipulation ${d}` : `Judgment for possession ${d}` };
    case 'stip':
      // The non-compliance and the execution are filed together (owner, Nov 2026).
      ct.noncompliance_on = date; ct.execution_filed_on = date;
      return { court: ct, say: `Stipulation broken — non-compliance and execution filed ${d}` };
    case 'execution':
      if (choice === 'filed') { ct.execution_filed_on = date; return { court: ct, say: `Filed for execution ${d}` }; }
      if (choice === 'appearance') {
        // The judgment so far is kept in the record; the case is back in court on the new date.
        round(`The tenant filed an appearance after the ${yes(ct0.stipulation) ? 'stipulation' : 'judgment'} of ${fmtDay(ct0.judgment_on)}`);
        for (const k of AFTER_COURT) delete ct[k];
        // The old court date goes with the round: the new one is asked next.
        ct.appeared = 'yes'; delete ct.court_on; delete ct.affidavit;
        return { court: ct, say: 'The tenant filed an appearance — the court date is next' };
      }
      if (choice === 'objection') {
        // The objection waits for its court date like any motion; a new stipulation is agreed there, if at all.
        return fileMotion(ct0, date, yes(ct0.stipulation) && ct0.noncompliance_on ? OBJECTION_NC : 'Objection to execution');
      }
      ct.execution_on = date; return { court: ct, say: `Execution obtained ${d}` };
    case 'judgment_kept':
      if (choice === 'on_time') { ct.paid_hold = { ...ct0.paid_hold, checked_on: todayNY() }; return { court: ct, say: 'Judgment kept: this month’s rent paid on time' }; }
      if (choice === 'missed') {
        ct.rounds = [...(ct0.rounds ?? []), { paid_hold: ct0.paid_hold, ended: 'Paid in full, judgment kept; then a payment was missed' }];
        delete ct.paid_hold;
        return { court: ct, say: 'A payment was missed while the judgment was kept — on to the execution' };
      }
      return { court: ct, say: '' };
    case 'eviction_date': case 'evicted':
      if (choice === 'refile') {
        // The execution ran out (30 days): the attorney files again; the old one is kept in the record.
        round(`Execution of ${fmtDay(ct0.execution_on)} ran out ${fmtDay(executionRunsOut(ct0.execution_on))}`);
        delete ct.execution_on; delete ct.eviction_on; delete ct.execution_wait; ct.execution_filed_on = date;
        return { court: ct, say: `Re-filed for execution ${d} (the execution of ${fmtDay(ct0.execution_on)} ran out after 30 days)` };
      }
      if (step.key === 'evicted') return { court: ct, say: '' };
      ct.eviction_on = date; return { court: ct, say: `Eviction date ${d}` };
    case 'motion_date': ct.motion_on = date; return { court: ct, say: `Motion hearing ${d}` };
    case 'motion_result':
      if (choice === 'denied') { ct.motion_result = 'denied'; return { court: ct, say: `Motion denied (${fmtDay(ct0.motion_on)}) — the judgment stands` }; }
      if (choice === 'stay') {
        // Denied, but the court stays the execution: no eviction before the stay has passed.
        ct.motion_result = 'denied'; ct.stay_until = addDays(date!, STAY_DAYS);
        if (ct.eviction_on && ct.eviction_on <= ct.stay_until) delete ct.eviction_on;
        return { court: ct, say: `${ct0.motion_kind ?? 'Motion'} denied ${d}, with a ${STAY_DAYS}-day stay of execution through ${fmtDay(ct.stay_until)}: the eviction can go ahead from ${fmtDay(addDays(ct.stay_until, 1))}` };
      }
      round(choice === 'granted' ? 'Motion granted' : 'Stipulation on the motion');
      for (const k of [...AFTER_COURT, 'motion_open', 'motion_on', 'motion_result']) delete ct[k];
      if (choice === 'granted') { ct.appeared = 'yes'; ct.court_on = date; return { court: ct, say: `Motion granted — back to court ${d}` }; }
      ct.stipulation = 'yes'; ct.judgment_on = date; return { court: ct, say: `Stipulation on the motion ${d}` };
  }
  return { court: ct, say: '' };
}

/** The tenant filed a motion: recorded with its hearing date (an earlier one is kept in the record). */
export function fileMotion(ct0: Record<string, any>, hearing: string | null, kind: string): { court: Record<string, any>; say: string } {
  const ct: Record<string, any> = { ...ct0 };
  if (ct0.motion_on || ct0.motion_result) {
    ct.rounds = [...(ct0.rounds ?? []), { motion_on: ct0.motion_on, motion_result: ct0.motion_result, ended: 'Earlier motion' }];
  }
  ct.motion_open = 'yes'; ct.motion_kind = kind || 'Motion to open'; delete ct.motion_result;
  if (hearing) ct.motion_on = hearing; else delete ct.motion_on;
  return { court: ct, say: `The tenant filed a ${(kind || 'motion to open').toLowerCase()}${hearing ? ` — hearing ${fmtDay(hearing)}` : ''}` };
}

/** The court stepper: the milestones of this case, done or ahead. */
export function courtMilestones(c: { sent_attorney_on?: string | null; court?: Record<string, any> | null; closed_on?: string | null }) {
  const ct = c.court ?? {};
  const def = no(ct.appeared);
  const stip = yes(ct.stipulation);
  const list: { label: string; done: boolean }[] = [
    { label: 'To attorney', done: Boolean(c.sent_attorney_on) },
    { label: 'Filed', done: Boolean(ct.filed_on) },
    { label: 'Return date', done: Boolean(ct.return_on) },
    { label: def ? 'No appearance' : 'Appearance', done: Boolean(ct.appeared) },
    { label: def ? 'Default filed' : 'Court', done: Boolean(ct.court_on) },
    { label: stip ? 'Stipulation' : 'Judgment', done: Boolean(ct.judgment_on) },
    ...(ct.paid_hold ? [{ label: 'Paid, judgment kept', done: false }] : []),
    ...(stip && ct.noncompliance_on ? [{ label: 'Non-compliance', done: true }] : []),
    { label: 'Execution', done: Boolean(ct.execution_on) },
    { label: 'Eviction', done: Boolean(ct.eviction_on) },
    { label: 'Closed', done: Boolean(c.closed_on) },
  ];
  // A motion waiting for its hearing is where the case is now.
  if (yes(ct.motion_open) && !ct.motion_result && !c.closed_on) {
    const i = list.findIndex((x) => !x.done);
    list.splice(i, 0, { label: 'Motion', done: false });
  }
  const on = list.findIndex((x) => !x.done);
  return { list, on };
}

export const closeLabel = (o: string) => OUTCOMES[o] ?? o;
