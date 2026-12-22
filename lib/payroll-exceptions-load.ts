/**
 * One run's time-card review, worked out with everything the rules read and
 * the state of every flag.
 *
 * States: Open, Sent; Fixed (marked, waiting for the portal's own check),
 * Verified fixed (a later pull no longer finds it), Marked fixed but still
 * present (a later pull still does — back to open); Not an error (waiting for
 * an admin to accept it, then done); OK, reviewed (an admin's own). An answer the office reopened
 * (status 'reopened') is open again, and carries the office's note to the reviewer (`officeNote`).
 *
 * An admin's page reads it with their own session. The reviewer's page and the
 * emails read it with the service client, after checking who is asking, and
 * take only the reviewer's share through reviewerView(): no money anywhere.
 */

import { runExceptions, DEAD_LOCATIONS, PUNCH_WINDOW, type CtSavingsEntry } from '@/lib/payroll-exceptions';
import { buildReviewRows, title, type ReviewRow } from '@/lib/payroll-review-rows';
import { personName, teamLabel, withDeptNames } from '@/lib/payroll-words';
import { timed, perfMark } from '@/lib/perf';
import { NEEDS_ACTION, timeCardRules } from '@/lib/payroll-review-counts';
import { stripExceptions, seesAllPay, hideTyped, maskPay, isHiddenText, type Perms } from '@/lib/permissions/redact';
import { dtf } from '@/lib/dates';
import { reviewerRecipient } from '@/lib/payroll-jobs';

export type FlagState = 'open' | 'sent' | 'fixed' | 'verified' | 'still_present' | 'not_error_pending' | 'not_error' | 'ok';

export const STATE_LABEL: Record<FlagState, string> = {
  open: 'Open', sent: 'Sent', fixed: 'Fixed — being checked', verified: 'Verified fixed',
  still_present: 'Still present', not_error_pending: 'Not an error — to approve', not_error: 'Not an error', ok: 'OK, reviewed',
};

/* Which states count as what, and every count of exceptions: lib/payroll-review-counts. */
export { NEEDS_ACTION, NOT_DONE } from '@/lib/payroll-review-counts';

async function readAllRows(fn: (from: number, to: number) => any) {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await fn(from, from + 999);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** A moment's day in New York, as YYYY-MM-DD; now when none is given. */
export const dayNY = (at?: string | number | Date) =>
  dtf('en-CA', { timeZone: 'America/New_York' }).format(at ? new Date(at) : new Date());
/** Today in New York, as YYYY-MM-DD. */
export const todayNY = () => dayNY();
const prevDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);

export async function loadRunExceptions(db: any, runId: string) {
  const { data: run } = await db.from('payroll_runs')
    .select('id, status, run_type, payroll_periods(starts_on, ends_on, process_on)').eq('id', runId).maybeSingle();
  if (!run) return null;
  const periodEnd = run.payroll_periods?.ends_on ?? '9999-12-31';

  const [{ data: snap }, { data: reviews }, { data: sends }, { data: confirms },
    { data: settings }, { data: people }, roster, { data: codeMap }, { data: upload }, { data: matches },
    { data: answers }, reviewer] = await timed<any>('ex.batch', Promise.all([
    db.from('payroll_fc_snapshots').select('id, pulled_at, period_end, check_date, data')
      .eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('payroll_exception_reviews').select('*').eq('run_id', runId),
    db.from('payroll_exception_sends').select('sent_at, sent_by, to_email, is_test, item_count, items')
      .eq('run_id', runId).order('sent_at', { ascending: false }),
    db.from('payroll_review_confirmations').select('confirmed_by, confirmed_at, notified')
      .eq('run_id', runId).order('confirmed_at', { ascending: false }),
    // Only the keys used here (the tub data in payroll_settings is all pay's).
    db.from('payroll_settings').select('key, value').in('key', ['ctsavings_code']),
    db.from('payroll_employee_settings').select('employee_id, employee_name, bill_as_position, gas_eligible, offhours_excluded, offhours_reason, offhours_from'),
    readAllRows((a, b) => db.from('payroll_ctsavings_roster')
      .select('employee_id, status, contribution_pct, flat_amount, effective_date, entered_at')
      .order('entered_at').range(a, b)),
    db.from('payroll_run_adjustments').select('key, value').eq('run_id', runId).eq('kind', 'code_map'),
    db.from('payroll_ctsavings_uploads').select('id, uploaded_at, rows, file_name').eq('run_id', runId)
      .order('uploaded_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('payroll_ctsavings_matches').select('participant_id, employee_id'),
    db.from('payroll_review_rows').select('*').eq('run_id', runId),
    reviewerRecipient(db),
  ]) as any);
  const { data: reg } = await db.from('payroll_run_inputs').select('rows')
    .eq('run_id', runId).eq('source', 'preview_register').maybeSingle();
  /* The working day and its grace, as they stood at the end of the period. */
  const { data: windowRates } = await db.from('payroll_rates').select('kind_key, value, effective_from')
    .in('kind_key', ['punch_day_start', 'punch_day_end', 'punch_grace_minutes'])
    .lte('effective_from', periodEnd).order('effective_from', { ascending: false });
  const rateNow = (k: string, fallback: number) =>
    Number((windowRates ?? []).find((r: any) => r.kind_key === k)?.value ?? fallback);
  const punchWindow = { start: rateNow('punch_day_start', PUNCH_WINDOW.start),
    end: rateNow('punch_day_end', PUNCH_WINDOW.end), grace: rateNow('punch_grace_minutes', PUNCH_WINDOW.grace) };

  /* What the rules read beyond the snapshot. */
  const props = await timed('ex.props', () => readAllRows((a, b) => db.from('v_payroll_properties')
    .select('short_name, payroll_location, maintenance_dept, janitor_dept, security_dept, add_maintenance_dept').range(a, b)));
  const deadProps = props.filter((p: any) => DEAD_LOCATIONS.has(p.payroll_location));
  const unitRows = await timed('ex.units', () => readAllRows((a, b) => db.from('payroll_units')
    .select('code, short_name, active, is_property, is_office').order('code').range(a, b)));
  const deadNames = new Set(deadProps.map((p: any) => p.short_name));
  const deadUnits = unitRows.filter((u: any) => deadNames.has(u.short_name));
  const activeUnits = unitRows.filter((u: any) => u.active !== false);
  const { data: locs } = await db.from('payroll_locations').select('key, label, note');
  /* Departments as the portal names them, over Fingercheck's own names. */
  const { data: depNames } = await db.from('payroll_departments').select('code, description');
  const snapData = snap ? withDeptNames(snap.data ?? {}, (depNames ?? []) as any[]) : {};
  const setting = (k: string) => (settings ?? []).find((x: any) => x.key === k)?.value ?? null;

  const billAs = new Map<string, string>();
  const gasEligible = new Map<string, string>();
  const excluded = new Map<string, { name: string; reason: string; from: string }>();
  for (const p of people ?? []) {
    if (p.bill_as_position) billAs.set(String(p.employee_id), p.bill_as_position);
    if (p.gas_eligible) gasEligible.set(String(p.employee_id), p.gas_eligible);
    if (p.offhours_excluded && (!p.offhours_from || p.offhours_from <= periodEnd)) {
      excluded.set(String(p.employee_id), { name: p.employee_name ?? '', reason: p.offhours_reason ?? '', from: p.offhours_from ?? '' });
    }
  }
  /* Participants matched as the cross-check matches them: External Payroll ID first, then a confirmed name. */
  const { matchParticipants } = await import('@/lib/ctsavings-crosscheck');
  const fcEmployees = (((snap?.data ?? {}) as any).employees ?? []).map((e: any) => ({ id: String(e.EmployeeID),
    number: String(e.EmployeeNumber ?? ''), name: String(e.LastFirst ?? '').trim(), tax: String(e.EETaxType ?? ''),
    hireDate: null, terminationDate: null, position: '' }));
  const matched = upload ? matchParticipants((upload.rows ?? []) as any[], fcEmployees,
    new Map<string, string>((matches ?? []).map((m: any) => [String(m.participant_id), String(m.employee_id)]))) : [];
  const ctsExport = upload ? { uploaded: true, participants: matched.map((m) => ({
    id: String(m.participant.id), name: [m.participant.first, m.participant.middle, m.participant.last].filter(Boolean).join(' '),
    status: m.participant.status, ratePct: m.participant.ratePct ?? null, employeeId: m.employeeId })) } : undefined;

  const today = todayNY();
  const pulledDay = snap ? dayNY(snap.pulled_at) : null;
  const tRules = Date.now();
  const allRules = snap ? runExceptions({
    data: snapData, period_end: snap.period_end, today, pulledDay: dayNY(snap.pulled_at),
    deadJobs: new Set(deadUnits.map((u: any) => String(u.code).trim())),
    unitJobs: activeUnits.length ? new Set(activeUnits.map((u: any) => String(u.code).trim().toLowerCase())) : undefined,
    propertyJobs: new Set(activeUnits.filter((u: any) => u.is_property)
      .map((u: any) => String(u.code).trim().toLowerCase())),
    officeJobs: new Set(activeUnits.filter((u: any) => u.is_office)
      .map((u: any) => String(u.code).trim().toLowerCase())),
    aliases: new Map((codeMap ?? []).filter((a: any) => a.value).map((a: any) => [String(a.key), String(a.value)])),
    billAs, gasEligible, checkDate: snap.check_date, offHoursExcluded: new Set(excluded.keys()),
    ctsavings: { code: setting('ctsavings_code') || '401KP', roster: roster as CtSavingsEntry[] },
    ctsExport,
    register: (reg?.rows ?? undefined) as any, punchWindow,
  }) : [];
  perfMark('ex.rules', tRules);
  /* During the period, only days that were over when the data was pulled: the rest wait for a later pull. */
  const inPeriod = Boolean(pulledDay && pulledDay <= periodEnd);
  let heldForLater = 0;
  const rules = inPeriod ? allRules.map((r) => {
    const keep = r.flags.filter((f) => !f.date || f.date < pulledDay!);
    heldForLater += r.flags.length - keep.length;
    return { ...r, flags: keep };
  }) : allRules;

  /* Who: names of the people behind marks. */
  const pulledAt = snap?.pulled_at ?? null;
  const ids = new Set<string>([...(reviews ?? []).flatMap((r: any) => [r.reviewed_by, r.accepted_by, r.reopened_by]),
    ...(answers ?? []).map((a: any) => a.answered_by)].filter(Boolean));
  const { data: names } = ids.size
    ? await db.from('profiles').select('id, full_name, email').in('id', [...ids])
    : { data: [] };
  const person = (id: string | null) => (names ?? []).find((n: any) => n.id === id) ?? null;
  const nameOf = (id: string | null) => {
    const p = person(id);
    return p ? (p.full_name || p.email || null) : null;
  };

  /* Each flag's state. */
  const reviewBy = new Map<string, any>((reviews ?? []).map((r: any) => [`${r.rule}|${r.record_key}`, r]));
  const sentAt = new Map<string, string>();
  for (const s of [...(sends ?? [])].reverse()) {
    if (s.is_test) continue;
    for (const k of (s.items ?? []) as string[]) sentAt.set(k, s.sent_at);
  }
  const after = (a: string | null, b: string | null) => Boolean(a && b && Date.parse(a) > Date.parse(b));
  const stateOf = (rev: any, k: string): FlagState => {
    if (rev?.status === 'ok') return 'ok';
    if (rev?.status === 'not_error') return rev.accepted_at ? 'not_error' : 'not_error_pending';
    if (rev?.status === 'fixed') return after(pulledAt, rev.reviewed_at) ? 'still_present' : 'fixed';
    return sentAt.has(k) ? 'sent' : 'open';
  };
  const present = new Set<string>();
  const withState = rules.map((r) => ({
    ...r,
    flags: [
      ...r.flags.map((f) => {
        const k = `${r.key}|${f.key}`;
        present.add(k);
        const rev = reviewBy.get(k);
        const state = stateOf(rev, k);
        /* `noteBy`: who wrote the note, from the stored row — never from a page. The reviewer is shown
           only her own notes (reviewerView); anyone else's can say pay. */
        return { ...f, state, note: rev?.note ?? null, noteBy: rev?.reviewed_by ?? null,
          by: rev ? nameOf(rev.reviewed_by) : null,
          at: rev?.reviewed_at ?? (sentAt.get(k) ?? null),
          acceptedBy: rev?.accepted_by ? nameOf(rev.accepted_by) : null, acceptedAt: rev?.accepted_at ?? null,
          /* The office's note when it reopened a "not an error" (owner, Dec 1 2026): written to the reviewer,
             stored without amounts, and kept when the reviewer answers again. A reopened row is otherwise open. */
          ...(rev?.reopened_at ? { officeNote: rev.reopen_note ?? null, officeNoteBy: rev.reopened_by ?? null,
            reopenedBy: nameOf(rev.reopened_by), reopenedAt: rev.reopened_at } : {}) };
      }),
      /* A fix that took: the flag is gone from the pull, shown from the copy kept when it was marked. */
      ...(reviews ?? []).filter((v: any) => v.rule === r.key && v.status === 'fixed' && !present.has(`${r.key}|${v.record_key}`)
        && after(pulledAt, v.reviewed_at))
        .map((v: any) => ({ key: v.record_key, who: v.who ?? '', date: v.item_date ?? null, detail: v.detail ?? '',
          emp: v.employee_id ?? undefined, state: 'verified' as FlagState, note: v.note ?? null, noteBy: v.reviewed_by ?? null,
          by: nameOf(v.reviewed_by), at: v.reviewed_at,
          acceptedBy: null, acceptedAt: null })),
    ],
  }));

  /* The reviewer's confirmation rows: every employee paid, with her answer if it still stands. */
  const unitProperty = new Map<string, string>(unitRows.map((u: any) => [String(u.code).trim().toLowerCase(), u.short_name]));
  const sbm = new Set<string>(props.filter((p: any) => p.payroll_location === 'SBM').map((p: any) => p.short_name));
  const answerOf = new Map<string, any>((answers ?? []).map((a: any) => [String(a.employee_id), a]));
  /* Each department's SBM properties: the ones it maintains, cleans, guards or helps maintain. */
  const deptProperties = new Map<string, string[]>();
  for (const p of props.filter((x: any) => x.payroll_location === 'SBM')) {
    for (const d of [p.maintenance_dept, p.janitor_dept, p.security_dept, p.add_maintenance_dept]) {
      if (!d) continue;
      const k = String(d).trim();
      const list = deptProperties.get(k) ?? [];
      if (!list.includes(p.short_name)) list.push(p.short_name);
      deptProperties.set(k, list);
    }
  }
  /* The sign-off opens on the period's last working day, the Friday before payroll Monday (owner,
     Nov 2026): it confirms nothing changed on the ground in the fortnight, so asked earlier it can go stale. */
  const signOffDay = prevDay(periodEnd);
  const confirmOpensOn = today < signOffDay ? signOffDay : null;
  const gasAgreed = new Set([...gasEligible.entries()].filter(([, v]) => v === 'yes').map(([id]) => id));
  const confirmRows = snap && !confirmOpensOn
    ? buildReviewRows(snapData, { unitProperty, sbm, deptProperties, gasAgreed }).map((row: ReviewRow) => {
    const a = answerOf.get(row.emp);
    /* Her answer is about the real world (did anyone's job, place or gas change?), not about
       Fingercheck's data, so a later change in Fingercheck does not take it back (owner, Nov 2026). */
    const stands = Boolean(a);
    /* The sign-off asks about each person's defaults, not this fortnight's time card (owner, Nov 23
       2026: "it is not supposed to detect exceptions"): gas is whether they are set to get it, not
       whether a gas line was paid. Differences on the time card are the review's rules, above it. */
    const gasDefault = row.gas === '1099' ? '1099' : (gasEligible.get(row.emp) as 'yes' | 'no' | undefined) ?? 'not_set';
    return { ...row, gas: gasDefault, answer: stands ? a.answer as 'correct' | 'needs_change' : null, note: stands ? a.note : null,
      noteBy: stands ? (a.answered_by ?? null) : null,
      answeredBy: stands ? nameOf(a.answered_by) : null, answeredAt: stands ? a.answered_at : null,
      changedSinceAnswer: Boolean(a && !stands),
      /* Which fields need changing (lib/payroll-signoff), and the office's "done" with what it changed. */
      fields: stands && a.answer === 'needs_change' ? ((a.fields ?? []) as string[]) : [],
      fixedAt: stands ? (a.fixed_at ?? null) : null, fixedBy: stands && a.fixed_by ? nameOf(a.fixed_by) : null,
      fixNote: stands ? (a.fix_note ?? null) : null, fixNoteBy: stands ? (a.fixed_by ?? null) : null,
      // The settings the office can change from the sign-off, as they stand.
      billAs: billAs.get(row.emp) ?? null, gasSetting: gasEligible.get(row.emp) ?? null };
  }) : [];

  /* Each person's card: position, department, and where they worked. */
  const data: any = snapData;
  /* The note is a short name ("Carriage-Regency") for some locations and a sentence for others.
     The note is typed, so where it is used as the name the label is kept beside it (`placeNames`):
     stripExceptions and reviewerView say the label to anyone without all pay (ninth review). */
  const placeNames: { field: 'allPay'; text: string; without: string }[] = [];
  const locName = (key: string) => {
    const l = (locs ?? []).find((x: any) => x.key === key);
    if (!l) return key;
    if (!(l.note && !/^No /.test(l.note) && l.note.length <= 24 && !l.note.includes(','))) return l.label;
    if (l.note !== l.label && !placeNames.some((x) => x.text === l.note)) placeNames.push({ field: 'allPay', text: l.note, without: l.label ?? key });
    return l.note;
  };
  const propLoc = new Map<string, string>(props.map((p: any) => [p.short_name, p.payroll_location]));
  const deptDesc = new Map<string, string>((data.cost_centers_1 ?? []).map((c: any) => [String(c.Code).trim(), String(c.Description ?? '').trim()]));
  const posName = new Map<string, string>((data.cost_centers_2 ?? []).map((c: any) => [String(c.Code).trim(), title(c.Description) || String(c.Code)]));
  const cards: Record<string, { name: string; position: string; department: string; locations: string[]; ten99: boolean }> = {};
  for (const e of data.employees ?? []) {
    const id = String(e.EmployeeID);
    const dc = String(e.CostCenter1 ?? '').trim();
    cards[id] = { name: personName(e.LastFirst), position: posName.get(String(e.CostCenter2 ?? '').trim()) ?? String(e.CostCenter2 ?? '').trim(),
      department: teamLabel(dc, deptDesc.get(dc)),
      locations: [], ten99: String(e.EETaxType ?? '').toUpperCase().startsWith('NEC') };
  }
  const jobPlace = (job: string | undefined) => {
    const prop = job ? unitProperty.get(job.trim().toLowerCase()) : undefined;
    return prop ? { property: prop, location: locName(propLoc.get(prop) ?? '') } : null;
  };
  /* Where each person actually worked this period, property by property. */
  const workedAt = new Map<string, Map<string, number>>();
  for (const p of data.paid_hours ?? []) {
    const id = String(p.EmployeeID);
    const c = cards[id];
    const where = jobPlace(String(p.JobPunch ?? ''));
    if (c && where?.location && !c.locations.includes(where.location)) c.locations.push(where.location);
    const h = Number(p.Hours ?? 0);
    if (!(h > 0)) continue;
    /* The property when the job is one of the units, else the job code as it stands — many
       jobs (RC1, RC3) are not units, and a bare code still says more than nothing. */
    const job = String(p.JobPunch ?? '').trim();
    const key = where?.property ?? (job || 'no job on the line');
    const mine = workedAt.get(id) ?? new Map<string, number>();
    mine.set(key, (mine.get(key) ?? 0) + h);
    workedAt.set(id, mine);
  }

  /**
   * Who covers what, for the reviewer to have beside her all period: each person's team,
   * the properties that team looks after, and where their hours have gone so far. It does
   * not wait for the period to end the way the confirmation rows do — it asks nothing, it
   * is only there to be read.
   */
  const reference = (data.employees ?? []).map((e: any) => {
    const id = String(e.EmployeeID);
    const c = cards[id];
    return {
      emp: id, name: c?.name ?? personName(e.LastFirst), position: c?.position ?? '', department: c?.department ?? '',
      covers: [...(deptProperties.get(String(e.CostCenter1 ?? '').trim()) ?? [])].sort(),
      worked: [...(workedAt.get(id) ?? new Map<string, number>())]
        .map(([name, h]) => ({ name, hours: Math.round(h * 100) / 100 })).sort((a, b) => b.hours - a.hours),
    };
  }).sort((a: any, b: any) => (a.department || 'zz').localeCompare(b.department || 'zz') || a.name.localeCompare(b.name));

  return {
    run, period: run.payroll_periods, snap: snap ? { pulled_at: snap.pulled_at, check_date: snap.check_date } : null,
    /** Old data: the pull was on an earlier day than today. Items from the pull day on wait for the next one. */
    pull: snap ? { at: snap.pulled_at as string, day: pulledDay!, stale: pulledDay! < today, heldForLater } : null,
    confirmOpensOn,
    rules: withState, sends: sends ?? [], confirms: confirms ?? [],
    // The exception reviewer on Permissions › Jobs, else the old setting (lib/payroll-jobs.ts).
    reviewEmail: reviewer.email,
    reviewerFrom: reviewer.from,
    excluded: [...excluded.entries()].map(([id, v]) => ({ id, ...v })),
    stillOnClock: rules.flatMap((r) => r.key === 'missing_punch' ? r.quiet : []),
    information: rules.filter((r) => r.key !== 'missing_punch' && r.quiet.length).map((r) => ({ key: r.key, title: r.title, items: r.quiet })),
    confirmRows, cards, reference,
    /* Fingercheck's positions, code and name: what the sign-off's "always bill as" offers (the codes
       Payroll setup → People sets). */
    positionList: ((snapData as any).cost_centers_2 ?? []).map((c: any) => ({ code: String(c.Code ?? '').trim(),
      label: title(c.Description) || String(c.Code ?? '').trim() })).filter((c: any) => c.code),
    jobPlaces: Object.fromEntries(rules.flatMap((r) => r.flags).filter((f) => f.job)
      .map((f) => [f.job!, jobPlace(f.job)])),
    ctsUpload: upload ? { at: upload.uploaded_at, fileName: upload.file_name, count: (upload.rows ?? []).length } : null,
    placeNames,
  };
}

/** The flags that still need the reviewer, grouped by rule, for an email or a page: reviewCounts' withReviewer. */
export function actionable(rules: any[]) {
  return timeCardRules(rules).filter((r) => r.reviewer !== false)
    .map((r) => ({ ...r, flags: r.flags.filter((f: any) => NEEDS_ACTION.has(f.state)) }))
    .filter((r) => r.flags.length);
}

/**
 * The reviewer's share of a run, and nothing more: the time-card rules, each
 * item said without money, and the confirmation rows (gas only as Yes/No).
 *
 * It is stripExceptions (lib/permissions/redact) for someone who holds no pay field at all —
 * the Time-card reviewer — and then only the parts her page uses. scripts/test-redact.mts
 * holds it to exactly what it produced before stripExceptions existed.
 */
export function reviewerView(whole: NonNullable<Awaited<ReturnType<typeof loadRunExceptions>>>,
  viewer: { id: string | null; perms: Perms }) {
  /* No pay field at all; but gas Yes/No stays, since confirming it is the reviewer's job and
     this is her page (an office user looking at it has reviewerViewFor applied on top). */
  const x = stripExceptions(whole, {}, { reviewerPage: true }) as typeof whole;
  /* A note is typed by a person and can say pay ("Not an error: rate should be 25"). Whoever opens
     this page without every pay figure — the reviewer above all — is shown only the notes they
     wrote themselves; anyone else's is "Note hidden". Who wrote it is the stored row's
     (`noteBy`, lib/payroll-exceptions-load), never the page's. */
  const officeNoteFor = (t: unknown) => (typeof t !== 'string' || !t.trim() ? null
    : isHiddenText(t) ? t : maskPay(t));
  const note = (o: any) => (typeof o?.note !== 'string' || seesAllPay(viewer.perms)
    || (viewer.id && o.noteBy === viewer.id) ? o?.note : hideTyped(o.note, viewer.perms));
  const rules = x.rules.filter((r: any) => r.reviewer !== false).map((r: any) => ({
    key: r.key, title: r.title.replace(/^\d+\.\s*/, ''), fix: r.fix,
    flags: r.flags.filter((f: any) => f.state !== 'ok').map((f: any) => ({
      key: f.key, who: f.who, emp: f.emp ?? null, date: f.date, time: f.time ?? null, job: f.job ?? null,
      detail: f.plain ?? f.detail, todo: f.todo ?? null, state: f.state, note: note(f), by: f.by, at: f.at,
      /* Why the office reopened it, when it did (owner, Dec 1 2026). Written to the reviewer, so shown to
         them; stored without amounts, and the amounts are taken out again here in case. */
      ...(f.reopenedAt ? { officeNote: officeNoteFor(f.officeNote), reopenedBy: f.reopenedBy ?? null, reopenedAt: f.reopenedAt } : {}) })),
  })).filter((r: any) => r.flags.length);
  const cards = Object.fromEntries(Object.entries(x.cards).map(([id, c]) => [id,
    { name: c.name, position: c.position, department: c.department, locations: c.locations }]));
  return { rules, cards, reference: x.reference, jobPlaces: x.jobPlaces, stillOnClock: x.stillOnClock.map((f: any) => ({ who: f.who, date: f.date, time: f.time ?? null })),
    pull: x.pull, confirmOpensOn: x.confirmOpensOn,
    confirmRows: x.confirmRows.map((r: any) => ({ emp: r.emp, name: r.name, gas: r.gas, positions: r.positions,
      departments: r.departments, properties: r.properties, deptProperties: r.deptProperties, differs: r.differs, answer: r.answer, note: note(r),
      answeredBy: r.answeredBy, answeredAt: r.answeredAt, changedSinceAnswer: r.changedSinceAnswer,
      // What she asked to change, and whether the office says it is done (its note held as hers are).
      fields: r.fields ?? [], fixedAt: r.fixedAt ?? null, fixedBy: r.fixedBy ?? null,
      fixNote: note({ note: r.fixNote ?? null, noteBy: r.fixNoteBy ?? null }) })) };
}
