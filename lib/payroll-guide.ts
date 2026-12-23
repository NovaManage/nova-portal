/**
 * The guided payroll run: thirteen steps, worked out from the run's own data.
 *
 * Nothing here is a second calculation. Each step reads what the run already
 * has — the pulls, the exceptions, the register, the bills, the ledger of
 * posts — and says where it stands, what the portal did, what is left for a
 * person, and what comes next. What a person decides (a figure confirmed,
 * The approver's approval, a checklist ticked, a gate overridden) is kept on the run,
 * with a fingerprint of the figures it was decided on: when those change, the
 * step asks again rather than standing on a decision about other numbers.
 */

import { deptPortfolio } from '@/lib/payroll-approval-breakdown';
import { changeGuideState } from '@/lib/payroll-guide-state';
import { todayNY } from '@/lib/dates';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { loadRunExceptions } from '@/lib/payroll-exceptions-load';
import { NOT_DONE, openLine, reviewCounts, timeCardRules } from '@/lib/payroll-review-counts';
import { setupChecks } from '@/lib/payroll-setup-checks';
import { painterEntries, painterNumbers } from '@/lib/payroll-work-entry';
import { figures } from '@/lib/payroll-packet';
import { buildDocuments, postingGate } from '@/lib/rm-post';
import { pullSummary, mayFinalise } from '@/lib/fingercheck-classify';
import { applyBillAs, isOnCallCode } from '@/lib/fingercheck-inputs';
import { inputsFromRegister } from '@/lib/preview-register';
import { computeRun } from '@/lib/payroll-load';
import { periodLabel, PAYMENTS_EVERY_H, PHASES, phaseOf, phaseStatus } from '@/lib/payroll';
import { personName } from '@/lib/payroll-words';
import { SIGN_OFF_LABEL, type SignOffField } from '@/lib/payroll-signoff';
import { GUIDE_STEPS, stepTitle } from '@/lib/payroll-steps';
import { ACTION, DETAIL, checkIssue, fallbackIssues, groupChecks, groupSame, issuePlural as plural, onlyWaitsWhenLocked, problemFix, processIssues, type RunIssue } from '@/lib/payroll-issues';

const stepN = (key: string) => GUIDE_STEPS.find((s) => s.key === key)!.n;
import { timed, perfMark } from '@/lib/perf';
import { entryPayOf, gasEntryTodo, isTubCheck } from '@/lib/permissions/redact';
import { regularLines } from '@/lib/payroll-special-checks';
import { finalAgainstApproved, finalBreakdown } from '@/lib/payroll-final-changes';
import { WIRE_KEY, WIRE_OFF_TEXT, WIRE_SETTING, WIRE_SLOTS, WIRE_STEP_FROM, processedOn, reminderOnRun, wireDueOn, wireStepOn } from '@/lib/payroll-wire';
import { fmtMoney } from '@/components/ui/format';

export type StepStatus = 'not_started' | 'working' | 'needs_you' | 'waiting' | 'done' | 'skipped';
export const STATUS_LABEL: Record<StepStatus, string> = {
  not_started: 'Not started', working: 'Portal working', needs_you: 'Needs you', waiting: 'Waiting on someone',
  done: 'Done', skipped: 'Skipped',
};

export type GuideStep = {
  key: string; n: number; title: string;
  status: StepStatus; statusText: string;
  purpose: string; why: string;
  /** What the portal did. `more` is the technical version, shown under "Details". */
  did: { text: string; at?: string | null; more?: string; pay?: string[]; plain?: string; bill?: boolean; total?: boolean; typed?: string[] }[];
  /** `tick: false` is a line to read, not a box to tick, on a step whose to-dos are ticked. */
  todo: { key: string; text: string; done?: boolean; note?: string | null; by?: string | null; at?: string | null;
    href?: string; tick?: boolean; tie?: boolean; pay?: string[]; plain?: string; bill?: boolean; typed?: string[] }[];
  /** The step's to-dos in labelled groups — where each is done — when it has more than one kind. */
  groups?: { key: string; title: string; hint?: string; left: number;
    items: { key: string; text: string; done?: boolean; note?: string | null; by?: string | null; at?: string | null;
      href?: string; tick: boolean; blocks?: boolean; pay?: string[]; plain?: string }[] }[];
  /** The one thing to do now, and where: for the step's main button and the overview card. */
  cta?: { label: string; href: string } | null;
  next: string;
  details: { label: string; href: string }[];
  gate: { ok: boolean; reasons: string[] };
  /** What holds the step, each with the one thing to do about it (lib/payroll-issues). Empty once done. */
  issues?: RunIssue[];
  override: { reason: string; by: string | null; at: string } | null;
  changed: string | null;
  /** Step-specific figures for the page to lay out. */
  data: any;
  /* A line that quotes what a person typed (the approver's question, the reviewer's needs-change note)
     carries `typed`: those words, which lib/permissions/redact hideTypedIn takes out whole for
     anyone who does not see every pay figure. The page never gets `typed` itself. */
  /* A line that says one person's pay carries `pay`: the fields (lib/permissions/redact's
     names) it reveals, so the amounts can be taken out for someone without them — or, when
     it has `plain`, said in those words instead. For anyone without every pay figure a line
     without `pay` is masked too, unless it carries `bill` or `total`: it says a bill or a
     run total, which is not hidden. */
};

/** "Tue 4:31 PM" */
const weekdayTime = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('en-US',
  { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(',', '') : '';

/** Step 1's one thing to do: the first setup item missing, and where it is fixed. */
function startCta(missing: { key: string; title: string; href: string; people?: any[] }[], base: string) {
  const m = missing[0];
  if (!m) return null;
  if (m.key === 'gas') return { label: `Set gas eligibility (${m.people?.length ?? 0})`, href: `${base}?step=start` };
  if (m.key === 'reviewer') return { label: 'Choose the exception reviewer', href: m.href };
  if (m.key === 'rm_mapping' || m.key === 'rm_job_accounts') return { label: 'Confirm the Rent Manager mapping', href: '/payroll/setup#rent-manager' };
  if (m.key === 'bill_as') return { label: 'Fix an “Always bill as” setting', href: '/payroll/setup#employees' };
  return { label: m.title, href: m.href };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => fmtMoney(n);
/** "Oct 27, 7:00 AM" — New York time, 12-hour clock, always. */
export const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('en-US',
  { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const usDay = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US',
  { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—';
const fromUs = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? '').trim());
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};

/** The portal locations each department's cost lands in, for saying where money moved (one reading,
    shared with the approval page's payroll breakdown). */
const deptPlace = deptPortfolio;

/** The figures a decision is made on: if any of these move, the decision is asked for again. */
const fingerprint = (result: any, mode: string) =>
  `${mode}|${((result?.bills ?? []) as any[]).filter((b) => b.kind === 'H').map((b) => `${b.group}:${Math.round(b.amount * 100)}`).sort().join(',')}`;
export const runFingerprint = (full: any) =>
  fingerprint(full.result, (full.fc?.mode ?? 'estimate') + (full.fc?.previewSource === 'register' ? '-register' : ''));

/**
 * Whether a decision still stands on the figures as they are now. Once the
 * checks are in, a decision made before processing still stands: the
 * difference between the register and the checks is Step 8's to explain.
 */
export const stillStands = (decidedOn: string | null | undefined, fp: string) =>
  !decidedOn || decidedOn === fp || (fp.startsWith('actual|') && !decidedOn.startsWith('actual|'));

/**
 * The approver's approval is of these figures, so Step 6 ("These figures are right") is taken as confirmed by it
 * when nobody confirmed it on these figures yet (owner, Nov 24 2026: "he approved it so the figures are
 * right"). Changes the state given; true when it marked the step.
 */
export function figuresConfirmedByApproval(state: any, fp: string, at: string, by: string | null): boolean {
  const f = state?.steps?.figures;
  if (f?.done_at && stillStands(f.fingerprint, fp)) return false;
  state.steps = state.steps ?? {};
  state.steps.figures = { ...(f ?? {}), done_at: at, done_by: by, fingerprint: fp, by_approval: true };
  return true;
}

/** A cheap stamp of everything the guide reads, for the page to refresh itself when it moves. */
export async function guideVersion(sb: any, runId: string) {
  const [{ data: g }, { data: e }, { data: s }, { data: j }, { count }, { data: r }, { data: run }, { data: gl }] = await Promise.all([
    sb.from('payroll_run_guide').select('updated_at').eq('run_id', runId).maybeSingle(),
    sb.from('payroll_run_events').select('at').eq('run_id', runId).order('at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_fc_snapshots').select('pulled_at').eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_rm_jobs').select('status, done').eq('run_id', runId).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_rm_postings').select('id', { count: 'exact', head: true }).eq('run_id', runId).eq('status', 'posted'),
    sb.from('payroll_run_inputs').select('imported_at').eq('run_id', runId).eq('source', 'preview_register').maybeSingle(),
    sb.from('payroll_runs').select('status').eq('id', runId).maybeSingle(),
    sb.from('payroll_gl').select('checked_at').eq('run_id', runId).maybeSingle(),
  ]);
  return [g?.updated_at ?? '', e?.at ?? '', s?.pulled_at ?? '', j?.status ?? '', j?.done ?? '', count ?? 0,
    r?.imported_at ?? '', run?.status ?? '', gl?.checked_at ?? ''].join('|');
}

/** A run's own bills and contractor hours, kept once it closes, for "more than usual" next time. */
async function runFigures(sb: any, runId: string, keep = true) {
  const { data: g } = await sb.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle();
  if (g?.state?.figures) return g.state.figures;
  const full = await computeRunFull(sb, runId);
  if (!full) return null;
  const hours: Record<string, number> = {};
  for (const l of full.result.lines ?? []) hours[l.employee] = r2((hours[l.employee] ?? 0) + Number(l.effectiveHours ?? l.hours ?? 0));
  const bills: Record<string, number> = {};
  for (const b of (full.result.bills ?? []).filter((x: any) => x.kind === 'H')) bills[b.group] = Number(b.amount);
  const fig = { bills, hours };
  /* Kept only for someone who may change the run (or the server's own jobs): `sb` is the reader's
     client, which writes past the database's own rules, so a View-only person's look writes nothing. */
  if (keep) await changeGuideState(sb, runId, (state) => { if (!state.figures) state.figures = fig; });
  return fig;
}

/* The four phases and how one stands live in lib/payroll: they are data the client reads too. */
/**
 * How many sign-off changes the office marked done after the Preview register was loaded: the
 * register is from before them, so it cannot show whether they took (owner, Nov 23 2026: "ask to
 * upload a new payroll preview because it is outdated").
 */
export function signOffFixedAfter(ex: any, registerAt: string | null | undefined): number {
  if (!registerAt) return 0;
  const at = Date.parse(registerAt);
  return ((ex?.confirmRows ?? []) as any[]).filter((r) => r.answer === 'needs_change' && r.fixedAt && Date.parse(r.fixedAt) > at).length;
}

export async function loadGuide(sb: any, runId: string, given?: Awaited<ReturnType<typeof computeRunFull>> | null,
  opts: { exceptions?: () => Promise<any>; state?: any; asOpen?: boolean; keep?: boolean } = {}) {
  const full = given ?? await timed('guide.full', computeRunFull(sb, runId));
  const t0 = Date.now();
  if (!full) return null;
  const { run, period, ref, fc, result, estimateResult } = full;
  const per = run.payroll_periods;
  const groups = (ref.groups as any[]).filter((g) => g.run_type === run.run_type);
  /* A test run is built on a finished fortnight, and a finished fortnight reads as done at
     every step — which would leave nothing to walk through. `asOpen` lets the sandbox see
     the run as it was on the morning it opened. It changes nothing about the run itself. */
  const closed = opts.asOpen ? false : run.status === 'closed';
  const base = `/payroll/runs/${runId}`;

  const [{ data: guideRow }, { data: events }, { data: postings }, { data: job }, { data: checks },
    { data: mappings }, { data: reg }, { data: overrides }, { data: profiles }, { data: snaps }, { data: lastPull }, setup,
    ex, { data: glRow }] = await Promise.all([
    sb.from('payroll_run_guide').select('state, updated_at').eq('run_id', runId).maybeSingle(),
    sb.from('payroll_run_events').select('*').eq('run_id', runId).order('at', { ascending: false }).limit(80),
    sb.from('payroll_rm_postings').select('*').eq('run_id', runId),
    sb.from('payroll_rm_jobs').select('*').eq('run_id', runId).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_rm_location_checks').select('*'),
    sb.from('payroll_rm_mappings').select('*'),
    sb.from('payroll_run_inputs').select('file_name, imported_at, row_count, control, file_b64')
      .eq('run_id', runId).eq('source', 'preview_register').maybeSingle(),
    sb.from('payroll_rm_gl_overrides').select('*').eq('run_id', runId).is('cleared_at', null),
    sb.from('profiles').select('id, full_name'),
    sb.from('payroll_fc_snapshots').select('id, pulled_at, mode, trigger').eq('run_id', runId)
      .order('pulled_at', { ascending: false }).limit(40),
    sb.from('payroll_fc_pull_log').select('*').eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    timed('guide.setupChecks', setupChecks(sb)),
    timed('guide.exceptions', opts.exceptions ? opts.exceptions() : loadRunExceptions(sb, runId)),
    sb.from('payroll_gl').select('checked_at, result, fc_file_name, fc_file_type, fc_error, fc_tried_at').eq('run_id', runId).maybeSingle(),
  ]);
  perfMark('guide.batch1', t0);
  /* A sandbox hands its own state in, so the whole status machine runs off it and the real
     run is only ever read. Nothing else about the run changes. */
  const state: any = opts.state ?? guideRow?.state ?? {};
  const st = (k: string) => state.steps?.[k] ?? {};
  const nameOf = (id: string | null | undefined) => (profiles ?? []).find((p: any) => p.id === id)?.full_name ?? null;
  const ledger = new Map<string, any>((postings ?? []).map((p: any) => [p.doc_key, p]));
  const mode = fc?.mode ?? 'estimate';
  const fp = runFingerprint(full);
  const ackFresh = (k: string) => Boolean(st(k).done_at && stillStands(st(k).fingerprint, fp));
  const ackStale = (k: string) => Boolean(st(k).done_at && !stillStands(st(k).fingerprint, fp));
  const overrideOf = (k: string) => st(k).override ?? null;
  const overrideFresh = (k: string) => overrideOf(k) && stillStands(overrideOf(k).fingerprint, fp);

  /* Header facts. */
  /* Fingercheck's upcoming payroll for this period: its Code is the date it is to be processed. */
  const { data: latestSnapUpcoming } = await timed('guide.upcoming', sb.from('payroll_fc_snapshots').select('upcoming:data->upcoming')
    .eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle()) as any;
  const up = (((latestSnapUpcoming as any)?.upcoming ?? []) as any[])
    .find((u) => String(u.StartDate).slice(0, 10) === per.starts_on && String(u.EndDate).slice(0, 10) === per.ends_on);
  const processBy = up ? fromUs(up.Code) : per.process_on;
  const checkDate = mode === 'actual' ? fc?.checkDate : null;

  const steps: GuideStep[] = [];
  const add = (s: Omit<GuideStep, 'override' | 'changed'> & { override?: GuideStep['override']; changed?: string | null }) =>
    steps.push({ override: null, changed: null, ...s });
  const withOverride = (k: string, status: StepStatus, statusText: string, gateOk: boolean) => {
    const o = overrideFresh(k) ? overrideOf(k) : null;
    if (!gateOk && o) return { status: 'done' as StepStatus, statusText: `Done (overridden: ${o.reason})`,
      override: { reason: o.reason, by: nameOf(o.by), at: o.at } };
    return { status, statusText, override: null };
  };

  /* ---------- 1 · Start the run ---------- */
  const startMissing = setup.filter((s) => !s.ok && s.key !== 'ctsavings');
  const pulled = (snaps ?? []).length > 0;
  const periodEnded = per.ends_on < todayNY();
  add({
    key: 'start', n: stepN('start'), title: stepTitle('start'),
    ...withOverride('start',
      startMissing.length ? 'needs_you' : pulled ? 'done' : 'waiting',
      startMissing.length ? `Needs you: ${startMissing.length} setup item${startMissing.length === 1 ? '' : 's'} missing`
        : pulled ? 'Done' : 'Waiting for the 7:00 AM pull',
      startMissing.length === 0),
    purpose: 'The run is opened before payroll day and filled by the 7:00 AM weekday pull from Fingercheck, so the time cards are waiting for you.',
    why: 'The run for the next period opens itself when the last one closes. Each weekday at 7:00 AM the portal reads Fingercheck: '
      + 'time cards, rates, people, and the checks once they exist. Nothing is ever written back to Fingercheck.',
    did: [
      { text: `Run opened${run.created_by ? ` by ${nameOf(run.created_by) ?? 'someone'}` : ' by the portal'}`, at: run.created_at },
      ...(lastPull && !lastPull.snapshot_id && (lastPull.errors ?? []).length ? [{ text: `The last pull from Fingercheck, ${weekdayTime(lastPull.pulled_at)}, was not kept: Fingercheck did not answer in full. The run stands on the pull before it.`,
        more: (lastPull.errors as string[]).join('; ') }]
      : lastPull ? [{ text: lastPull.checks_count
          ? `Time cards and checks up to date as of ${weekdayTime(lastPull.pulled_at)}: ${lastPull.checks_count} checks are in.`
          : `Time cards up to date as of ${weekdayTime(lastPull.pulled_at)}. The checks will show here after payroll is processed in Fingercheck.`,
        more: `${pullSummary(lastPull, per)}${fc ? ` Time cards: ${fc.counts?.paid_hours ?? 0} hour lines, ${fc.counts?.employees ?? 0} people.` : ''}` }] : []),
      /* Adjustments to an earlier period paid with this payroll (lib/fingercheck-carried): billed with the run. */
      ...(fc?.carried?.rows?.length ? [{ text: `${fc.carried.rows.length} earlier punch${fc.carried.rows.length === 1 ? '' : 'es'} paid with this payroll brought in`
          + ` (${[...new Set(fc.carried.rows.map((r: any) => personName(r.employee)))].join(', ')}), billed on the day worked.`,
        more: fc.carried.meta?.basis === 'pay_with_payroll' ? 'Marked “Pay with payroll” for this payroll in Fingercheck.'
          : 'Worked in the three months before the period and paid on no check yet (Fingercheck sent no “Pay with payroll” field).' }] : []),
      ...(fc?.carried?.meta?.basis === 'failed' ? [{ text: 'Earlier punches paid with this payroll could not be read: pull again.' }] : []),
    ],
    todo: startMissing.map((s) => ({ key: s.key, text: `${s.title}: ${s.detail}`, href: s.key === 'gas' ? undefined : s.href })),
    next: 'Review the time cards with the Payroll reviewer.',
    details: [{ label: 'Setup checklist', href: '/payroll/setup' }],
    gate: { ok: startMissing.length === 0, reasons: startMissing.map((s) => s.title) },
    cta: startCta(startMissing, base),
    /* Each setup item missing, and where it is set. Gas is set right here, in the step's details. */
    issues: startMissing.map((m) => ({ key: `setup:${m.key}`, tone: 'stop' as const,
      text: m.key === 'rm_mapping' ? 'The Rent Manager mapping is not confirmed for every location'
        : m.key === 'reviewer' ? 'The time-card reviewer is not set up'
        : m.key === 'gas' ? 'Someone paid gas has no gas eligibility set'
        : m.key === 'bill_as' ? 'An “Always bill as” setting no longer matches the person’s position'
        : `${m.title} is not set up`,
      detail: m.detail,
      fix: m.key === 'gas' ? { label: `Set gas eligibility (${m.people?.length ?? 0})`, href: DETAIL }
        : startCta([m], base) ?? { label: 'Open Payroll setup', href: m.href } })),
    data: { setup, gasPeople: setup.find((s) => s.key === 'gas')?.people ?? [] },
  });

  /* ---------- 2 · Review time cards ---------- */
  const rules = (ex?.rules ?? []) as any[];
  /* The time cards: every rule but MyCTSavings, which is Payroll Entry's (Step 4). Counted once, in
     lib/payroll-review-counts, the same as the overview, the review page and the emails. */
  const cardRules = timeCardRules(rules);
  const counts = reviewCounts(rules);
  const hers = counts.withReviewer;
  const forAdmin = counts.toAccept;
  const checking = counts.checking;
  const rowsAll = (ex?.confirmRows ?? []) as any[];
  const rowsLeft = rowsAll.filter((r) => !r.answer).length;
  const lastSend = (ex?.sends ?? []).find((s: any) => !s.is_test) ?? null;
  const lastConfirm = (ex?.confirms ?? [])[0] ?? null;
  const waitingOnReviewer = lastSend && (!lastConfirm || Date.parse(lastConfirm.confirmed_at) < Date.parse(lastSend.sent_at))
    && (hers > 0 || rowsLeft > 0);
  /* The review is a fortnight of daily rounds: an empty list on the 29th says nothing about
     the days still to come. It is done when the period is over and a pull from after it is clean. */
  const seenWholePeriod = Boolean(ex?.pull?.day && ex.pull.day > per.ends_on);
  const nothingLeft = counts.notDone === 0 && rowsLeft === 0;
  const reviewOk = nothingLeft && seenWholePeriod;
  const s2 = withOverride('review', !ex?.snap ? 'not_started' : reviewOk ? 'done'
      : nothingLeft ? 'working'
      : waitingOnReviewer ? 'waiting' : checking && !counts.open && !rowsLeft ? 'working' : 'needs_you',
    !ex?.snap ? 'Not started: nothing pulled yet'
      : reviewOk ? `Done: no open exceptions, all ${rowsAll.length} employees confirmed`
      : nothingLeft ? `Up to date: nothing open. The period runs to ${usDay(per.ends_on)}; each morning’s pull brings the new days`
      : waitingOnReviewer ? `Waiting on the reviewer (sent ${when(lastSend.sent_at)}): ${openLine(counts)}`
      : checking && !counts.open && !rowsLeft ? `Portal working: checking ${checking} fix${checking === 1 ? '' : 'es'} against Fingercheck`
      /* A fix being checked is the portal's work, never yours: it is said after the list, not in it. */
      : `Needs you: ${[counts.open ? openLine(counts) : '',
          rowsLeft ? `${rowsLeft} employees not confirmed` : ''].filter(Boolean).join('; ')}`
        + `${checking ? ` · the portal is checking ${checking} fix${checking === 1 ? '' : 'es'}` : ''}`,
    reviewOk);
  add({
    key: 'review', n: stepN('review'), title: stepTitle('review'), ...s2,
    purpose: 'Anything odd on the time cards is fixed in Fingercheck before payroll is run, so the checks — and the bills — come out right.',
    why: 'Each rule looks for one kind of problem: a job that changes between punch in and out, a missing punch, a punch well outside the '
      + 'working day, pay on the wrong department or position, heavy overtime, a contractor on a property instead of a unit, gas that '
      + 'should not be paid, and MyCTSavings deductions. The reviewer fixes them in Fingercheck and marks each one; the next pull checks the fixes.',
    did: [
      ...(ex?.snap ? [{ text: `Checked the time cards: ${counts.total} flagged, ${counts.notDone} not done (${openLine(counts)}; ${checking} being checked)`
        + `${(ex.stillOnClock ?? []).length ? `; ${(ex.stillOnClock ?? []).length} still on the clock` : ''}`, at: ex.snap.pulled_at }] : []),
      ...(lastSend ? [{ text: `Sent ${lastSend.item_count} item${Number(lastSend.item_count) === 1 ? '' : 's'} to the reviewer (${lastSend.to_email})`, at: lastSend.sent_at }] : []),
      ...(lastConfirm ? [{ text: 'The reviewer confirmed her review; pulled again to check the fixes', at: lastConfirm.confirmed_at }] : []),
    ],
    todo: [
      ...cardRules.filter((r) => r.flags.some((f: any) => NOT_DONE.has(f.state))).map((r) => {
        const c = reviewCounts([r]);
        const n = c.withReviewer + c.forOffice;
        const still = r.flags.filter((f: any) => f.state === 'still_present').length;
        return { key: r.key, text: `${String(r.title).replace(/^\d+\.\s*/, '')}: ${n} ${r.reviewer === false ? 'for the office' : 'with the reviewer'}`
          + `${still ? ` (${still} still present after a fix)` : ''}`
          + `${c.toAccept ? `, ${c.toAccept} “not an error” for you to accept` : ''}. ${r.fix}`,
          /* Opens the review showing this rule's open items only (owner, Nov 23 2026). */
          href: `${base}/exceptions?rule=${encodeURIComponent(r.key)}` };
      }),
      ...(rowsLeft ? [{ key: 'confirm_rows', text: `The defaults sign-off (gas, position, department, properties): ${rowsLeft} of ${rowsAll.length} employees not confirmed yet.`,
        href: `${base}/exceptions?signoff=todo#confirm` }] : []),
      // What she asked for, by field; one the office marked done is off the list (lib/payroll-signoff).
      ...rowsAll.filter((r) => r.answer === 'needs_change' && !r.fixedAt).map((r) => ({ key: `rc:${r.emp}`,
        text: `The reviewer: ${r.name} needs change${(r.fields ?? []).length
          ? ` (${(r.fields as string[]).map((f) => SIGN_OFF_LABEL[f as SignOffField] ?? f).join(', ')})` : ''} — “${r.note}”. Fix it from the sign-off.`,
        typed: [r.note], href: `${base}/exceptions?signoff=change#confirm` })),
    ],
    next: 'Payroll Entry in Fingercheck.',
    details: [{ label: 'The time-card review (by employee or by rule)', href: `${base}/exceptions` },
      { label: 'View as the reviewer', href: `${base}/as-reviewer` },
      { label: 'Position audit', href: `${base}/position-audit` }],
    gate: { ok: reviewOk, reasons: [counts.notDone ? `${counts.notDone} exceptions not done (${openLine(counts)}; ${checking} being checked)` : '',
      rowsLeft ? `${rowsLeft} employees not confirmed` : '',
      nothingLeft && !seenWholePeriod ? `The period runs to ${usDay(per.ends_on)}: its last days are reviewed on the morning pulls after it` : ''].filter(Boolean) },
    cta: reviewOk || nothingLeft || waitingOnReviewer ? null
      : (hers || rowsLeft) && ex?.reviewEmail && !lastSend ? { label: 'Send the list now', href: `${base}?step=review` }
      : forAdmin ? { label: `Accept or reopen “not an error” (${forAdmin})`, href: `${base}/exceptions?show=pending` }
      : { label: 'Open the time-card review', href: `${base}/exceptions` },
    issues: !ex?.snap ? [{ key: 'review:none', tone: 'wait' as const, text: 'Nothing pulled from Fingercheck yet',
        detail: 'The time cards come in on the 7:00 AM weekday pull.', fix: null }]
      : [
        /* By who has them, not rule by rule (seven lines of the same kind read as seven problems): the
           rules and their counts are under Show the figures, and the review page opens on each. */
        ...(() => {
          const open = cardRules.filter((r) => r.flags.some((f: any) => NOT_DONE.has(f.state)));
          const per = (k: 'withReviewer' | 'forOffice' | 'toAccept') => open.map((r) => ({ r, n: reviewCounts([r])[k] })).filter((x) => x.n > 0)
            .map((x) => `${String(x.r.title).replace(/^\d+\.\s*/, '')}: ${x.n}`);
          const out: RunIssue[] = [];
          if (forAdmin) out.push({ key: 'review:accept', tone: 'stop', text: `${plural(forAdmin, '“not an error” answer')} from the reviewer for you to accept or reopen`,
            figures: per('toAccept'), fix: { label: 'Accept or reopen', href: `${base}/exceptions?show=pending` } });
          if (counts.forOffice) out.push({ key: 'review:office', tone: 'stop', text: `${plural(counts.forOffice, 'time-card item')} for the office to fix`,
            detail: 'Fix each in Fingercheck, then mark it here; the next pull checks it.', figures: per('forOffice'),
            fix: { label: 'Open them', href: `${base}/exceptions` } });
          if (hers) out.push({ key: 'review:reviewer', tone: waitingOnReviewer ? 'wait' : 'stop',
            text: waitingOnReviewer ? `${plural(hers, 'time-card item')} with the reviewer` : `${plural(hers, 'time-card item')} for the reviewer, not sent yet`,
            detail: waitingOnReviewer ? `Sent ${when(lastSend.sent_at)}. The reviewer fixes them in Fingercheck and marks each one.`
              : ex?.reviewEmail ? 'Send the list: the reviewer fixes them in Fingercheck and marks each one.' : 'Nobody is the exception reviewer, so the list cannot be sent.',
            figures: per('withReviewer'),
            fix: waitingOnReviewer ? { label: 'Open the review', href: `${base}/exceptions` }
              : ex?.reviewEmail ? { label: 'Send the list', href: ACTION } : { label: 'Choose the exception reviewer', href: '/users/permissions?tab=jobs' } });
          return out;
        })(),
        ...(rowsLeft ? [{ key: 'review:signoff', tone: 'stop' as const,
          text: `${plural(rowsLeft, 'employee')} not confirmed on the defaults sign-off`,
          detail: `Gas, position, department and properties, confirmed by the reviewer: ${rowsAll.length - rowsLeft} of ${rowsAll.length} done.`,
          fix: { label: 'Open the sign-off', href: `${base}/exceptions?signoff=todo#confirm` } }] : []),
        ...(checking && !counts.open ? [{ key: 'review:checking', tone: 'wait' as const,
          text: `The portal is checking ${plural(checking, 'fix', 'fixes')} against Fingercheck`,
          detail: 'The next pull from Fingercheck settles them. Nothing to do.', fix: null }] : []),
        ...(nothingLeft && !seenWholePeriod ? [{ key: 'review:period', tone: 'wait' as const,
          text: `The period runs to ${usDay(per.ends_on)}`,
          detail: 'Its last days are reviewed on the morning pulls after it. Nothing to do until then.', fix: null }] : []),
      ],
    data: { counts, rowsLeft, waitingOnReviewer: Boolean(waitingOnReviewer), reviewEmail: ex?.reviewEmail ?? null,
      sentAt: lastSend?.sent_at ?? null, stillOnClock: (ex?.stillOnClock ?? []).length },
  });

  /* ---------- 3 · Rowan's tubs ---------- */
  /* His pay is a figure per job, decided on the run's own tubs page from AppWork's photos and
     notes. Payroll Entry types in what was decided there, so this comes before it, and the
     register is held to it after. */
  const { loadTubs, tubStep } = await import('@/lib/appwork-tubs');
  const { tubRef } = await import('@/lib/appwork-tubs-core');
  const { paintRef } = await import('@/lib/appwork-paint-core');
  const regular = run.run_type === 'regular';
  const tubs = regular ? await timed('guide.tubs', loadTubs(sb, runId).catch(() => null)) : null;
  const ts0 = tubs ? tubStep(tubs) : null;
  /* The unit paints (owner, Dec 8 2026) are decided on their own page beside the tubs and hold this
     step the same way. Read from the make-ready board's copy with the server's client: the guide's
     callers have checked the run, and only counts and words without amounts are taken from it. */
  const paintNow = regular ? await timed('guide.paint', (async () => {
    const { loadPaint, paintStep } = await import('@/lib/appwork-paint');
    const { supabaseAdmin } = await import('@/lib/supabase/admin');
    const v = await loadPaint(supabaseAdmin() ?? sb, runId);
    return v ? { step: paintStep(v), waiting: v.totals.waiting, included: v.totals.included, bill: v.totals.bill, painters: v.painters.length, entries: painterEntries(v), numbers: painterNumbers(v.painters),
      units: v.jobs.filter((j) => j.status === 'included').map((j) => `${j.unitNumber} (${paintRef(j.itemId)})`),
      outside: v.jobs.filter((j) => j.status === 'elsewhere').length } : null;
  })().catch(() => null)) : null;
  const paintReasons = paintNow && !paintNow.step.done
    ? paintNow.step.reasons.map((r) => `unit paints: ${r}`) : [];
  const ts = ts0 && paintReasons.length ? {
    ...ts0, done: false, reasons: [...ts0.reasons, ...paintReasons],
    status: ts0.status === 'needs_you' || paintNow!.step.status === 'needs_you' ? 'needs_you' as const : 'working' as const,
    text: ts0.done ? (paintNow!.waiting ? `Needs you: ${paintNow!.waiting} unit paint${paintNow!.waiting === 1 ? '' : 's'} to decide`
      : 'Up to date: the unit paints settle on the board’s next read')
      : ts0.status !== 'needs_you' && paintNow!.waiting ? `Needs you: ${paintNow!.waiting} unit paint${paintNow!.waiting === 1 ? '' : 's'} to decide`
      : ts0.status === 'needs_you' && paintNow!.waiting ? `${ts0.text}, and ${paintNow!.waiting} unit paint${paintNow!.waiting === 1 ? '' : 's'}${/to decide/.test(ts0.text) ? '' : ' to decide'}` : ts0.text,
  } : ts0 && ts0.done && paintNow?.included ? {
    ...ts0, text: `${ts0.text}; ${paintNow.included} unit paint${paintNow.included === 1 ? '' : 's'} included, ${money(paintNow.bill)} to bill`,
  } : ts0;
  const tubsOk = !regular || Boolean(ts?.done);
  /* No name is made up when the tubs cannot be read: the words go neutral instead. */
  const techFirst = tubs?.tech.name.split(' ')[0] || null;
  const tech = techFirst ?? 'the tub technician', Tech = techFirst ?? 'The tub technician';
  const tubsOf = techFirst ? `${techFirst}’s tubs` : 'the tubs', TubsOf = techFirst ? `${techFirst}’s tubs` : 'The tubs';
  /* What Step 3 still waits for, by name: the tubs, the unit paints, or both. */
  const paintOpen = paintReasons.length > 0, tubsOpen = !ts0?.done;
  const waitsOf = paintOpen && !tubsOpen ? 'the unit paints' : paintOpen ? `${tubsOf} and the unit paints` : tubsOf;
  const WaitsOf = waitsOf.replace(/^./, (c) => c.toUpperCase());
  const waitsPay = paintOpen && !tubsOpen ? 'the painters’ pay' : paintOpen ? 'their pay' : 'his pay';
  const tubsIn = tubs ? tubs.cards.flatMap((c) => c.jobs).filter((j) => j.status === 'included') : [];
  add({
    key: 'tubs', n: stepN('tubs'), title: 'Decide the tub jobs and unit paints',
    ...(!regular
      ? { status: 'skipped' as StepStatus, statusText: 'Skipped: tubs are paid on the regular payroll' }
      : withOverride('tubs', ts ? ts.status : 'needs_you', ts ? ts.text : 'Needs you: the tubs could not be read', tubsOk)),
    purpose: `${Tech} refinishes tubs and is paid by the job. Each job he finished in AppWork is looked at — a before and an after photo — and included in this run, left for the next, or marked paid already. What is included is his pay at Payroll Entry and the owners’ tub bills. The unit paints are decided the same way on their own page: each Paint task the painters finished on the make-ready board, priced by unit type and coats, paid to the painter and billed to the owner.`,
    why: 'The portal reads his completed AppWork orders every weekday morning: the unit, every photo, his notes in English with '
      + 'his Spanish beneath, and any dollar amount he wrote. It works out the pay and the bill from the approver’s rates for the scope, and '
      + 'flags what needs a person: no amount, two amounts, too few photos, a job finished before this period, a tub already billed '
      + 'in the unit. An order is decided once and kept, so it can never be paid twice. The step is done when every job he finished '
      + 'up to the last day of the period is decided and AppWork has been read after that day.',
    did: [
      ...(ts?.readAt ? [{ text: `Read AppWork: ${tubs!.lastPull?.orders ?? 0} job${tubs!.lastPull?.orders === 1 ? '' : 's'} of his among `
        + `${tubs!.lastPull?.scanned ?? 0} orders`, at: ts.readAt }] : []),
      ...(tubs && tubs.totals.included ? [{ pay: ['contractor', 'rateValue'],
        text: `Included ${tubs.totals.included}: ${money(tubs.totals.pay)} to pay, ${money(tubs.totals.bill)} to bill`,
        plain: `Included ${tubs.totals.included}: ${money(tubs.totals.bill)} to bill`,
        more: tubsIn.map((j) => `${j.unitNumber} (${tubRef(j.orderId)})`).join(', ') }] : []),
      ...(paintNow?.included ? [{ text: `Included ${paintNow.included} unit paint${paintNow.included === 1 ? '' : 's'}: ${money(paintNow.bill)} to bill`,
        more: paintNow.units.join(', ') }] : []),
    ],
    todo: [],
    next: 'Payroll Entry in Fingercheck: his pay and the painters’ go in there.',
    details: [],
    gate: { ok: tubsOk, reasons: !regular ? [] : ts ? ts.reasons : ['The tubs could not be read'] },
    cta: tubsOk ? null : ts0?.done && paintReasons.length ? { label: 'Go through the unit paints', href: `${base}/paint` }
      : { label: ts?.status === 'working' ? `See ${tubsOf}` : `Go through ${tubsOf}`, href: `${base}/tubs` },
    /* The tubs' and the paints' own reasons (lib/appwork-tubs tubStep, lib/appwork-paint paintStep), each with its page. */
    issues: !regular || tubsOk ? [] : !ts ? [{ key: 'tubs:unread', tone: 'stop' as const, text: 'The tub jobs could not be read',
        detail: 'Reading AppWork for this run failed. Open the tub jobs to read it again.', fix: { label: 'Open the tub jobs', href: `${base}/tubs` } }]
      : ts.reasons.map((r0, n) => {
        const paint = /^unit paints: /.test(r0);
        const r = r0.replace(/^unit paints: /, '');
        const where = paint ? { label: 'Open the unit paints', href: `${base}/paint` } : { label: 'Open the tub jobs', href: `${base}/tubs` };
        if (/^AppWork is not connected/.test(r)) return { key: `tubs:${n}`, tone: 'stop' as const, text: 'AppWork is not connected',
          detail: 'The tub jobs are read from AppWork. Its connection is set on the server.', fix: where };
        if (/^The last read of AppWork failed: /.test(r)) return { key: `tubs:${n}`, tone: 'stop' as const, text: 'The last read of AppWork failed',
          detail: r.replace(/^The last read of AppWork failed: /, ''), fix: { label: 'Read AppWork again', href: `${base}/tubs` } };
        if (/has not been read/.test(r)) return { key: `tubs:${n}`, tone: 'stop' as const, text: 'AppWork has not been read for this run',
          detail: 'Read it from the tub jobs page.', fix: where };
        if (/not decided$/.test(r)) return { key: `tubs:${n}`, tone: 'stop' as const,
          text: `${r.charAt(0).toUpperCase()}${r.slice(1)}`, detail: paint ? 'Include each in this run, leave it for the next, or mark it paid already.'
            : 'Include each in this run, leave it for the next, or mark it paid already.', fix: { ...where, label: paint ? 'Decide the unit paints' : 'Decide the tub jobs' } };
        if (/no matched unit or no rate/.test(r)) return { key: `tubs:${n}`, tone: 'stop' as const,
          text: `${r.charAt(0).toUpperCase()}${r.slice(1)}`, detail: 'Without a unit or a rate there is nothing to bill. Match the unit or set the rate.', fix: where };
        return { key: `tubs:${n}`, tone: 'wait' as const, text: `${r.charAt(0).toUpperCase()}${r.slice(1)}`.replace(/, so .*$/, ''),
          detail: r.includes(', so ') ? `${r.slice(r.indexOf(', so ') + 5).replace(/^./, (c) => c.toUpperCase())}. Nothing to do until then.` : undefined, fix: null };
      }),
    data: tubs ? { totals: tubs.totals, readAt: ts?.readAt ?? null, readAfter: ts?.readAfter ?? false,
      error: tubs.lastPull?.error ?? null, connected: tubs.configured.appwork, endsOn: tubs.period.endsOn,
      tech: tubs.tech.name, units: tubsIn.map((j) => j.unitNumber),
      // The unit paints, by count and what the owners are billed (no pay: that is on the paints page).
      paint: paintNow && paintNow.painters ? { included: paintNow.included, waiting: paintNow.waiting, bill: paintNow.bill, outside: paintNow.outside } : null } : null,
  });

  /* ---------- 4 · Payroll Entry checklist ---------- */
  /* Three places, three groups: Fingercheck's Payroll Entry, MyCTSavings, and the portal. */
  type Item = NonNullable<GuideStep['groups']>[number]['items'][number];
  /* The standing reminders (Payroll setup › Reminders): things to do on every run that nothing in
     Fingercheck brings up by itself, like paying Arrive Taxi. Each is on one step, ticked there. */
  const { data: remRows } = await sb.from('payroll_reminders').select('id, text, step_key, run_type, period_ids, sort_order, created_at')
    .eq('active', true).order('sort_order').order('created_at');
  const remindersOn = (stepKey: string): Item[] => ((remRows ?? []) as any[])
    .filter((r) => r.step_key === stepKey && reminderOnRun(r, run))
    .map((r) => ({ key: `rem:${r.id}`, tick: true, text: String(r.text) }));
  const remEntry = remindersOn('entry');
  const inFc: Item[] = [];
  const inCts: Item[] = [];
  const inPortal: Item[] = [];
  const gasRule = rules.find((r) => r.key === 'gas');
  for (const row of gasRule?.table?.rows ?? []) {
    if (!row.flagged) continue;      // only 1099s and people marked No: "not set" is Step 1's
    /* For someone who may not be told who is marked to get gas the review comes stripped, and
       the to-do says neither why nor whether they are a 1099 (redact gasEntryTodo). */
    inFc.push({ key: `gas:${row.cells[0]}`, tick: true, pay: ['gas'], text: gasEntryTodo(row) });
  }
  const { data: lastSnap } = await sb.from('payroll_fc_snapshots').select('employees:data->employees')
    .eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle();
  /**
   * Pay that was typed in by hand at Payroll Entry last run, and only that.
   *
   * A line that comes with hours came off the time card. Four codes never do and are not
   * typed in either: salary and flat gas stand on the person's record and Fingercheck puts
   * them in by itself, on-call comes from an expense request the employee submits and the
   * office approves, and a holiday is not an every-payroll thing to be reminded of. What is
   * left is a flat amount somebody entered — and even that is only worth a reminder if it
   * was not on the payroll before last as well, because anything standing needs no reminder.
   * (A standing amount that still has to be typed every time, like paying Arrive Taxi, is a
   * reminder of its own: Payroll setup › Reminders.)
   */
  const BY_ITSELF = new Set(['SA', 'GAS', 'OC', 'HO']);
  const byHand = (d: any) => Number(d.Hours ?? 0) === 0 && Number(d.Amount ?? 0) !== 0
    && !BY_ITSELF.has(String(d.Code).toUpperCase()) && !isOnCallCode(d.Code);
  const standingKey = (d: any) => `${d.EmployeeID}|${String(d.Code).toUpperCase()}`;
  /* "Last run" is the last payroll of this run's own kind, read from that run's own checks.
     Fingercheck's own "last check" is each person's newest check from any payroll, so after the
     commission Special Payroll it was the commission check, and a regular run asked for every
     commission to be typed in again (owner, Nov 2026). Its special checks are left out too, in
     case a pull ever caught one (lib/payroll-special-checks). */
  const { data: before } = await sb.from('payroll_runs').select('id, payroll_periods!inner(ends_on)')
    .eq('run_type', run.run_type).lt('payroll_periods.ends_on', per.starts_on);
  const earlierIds = ((before ?? []) as any[])
    .sort((a, b) => String(b.payroll_periods.ends_on).localeCompare(String(a.payroll_periods.ends_on)))
    .map((x) => x.id).slice(0, 4);
  const runLines = async (id: string) => {
    const { data: s } = await sb.from('payroll_fc_snapshots').select('details:data->check_details, headers:data->checks')
      .eq('run_id', id).order('pulled_at', { ascending: false }).limit(1).maybeSingle();
    return regularLines((((s as any)?.details ?? []) as any[]), (s as any)?.headers).filter((d) => d.RecordType === 'E');
  };
  let lastLines: any[] = [];
  let standing: Set<string> | null = null;
  for (const id of earlierIds) {
    const lines = await runLines(id);
    if (!lines.length) continue;
    if (!lastLines.length) { lastLines = lines; continue; }
    standing = new Set(lines.filter(byHand).map(standingKey));
    break;
  }
  /* Rowan's pay is worked out from the jobs included at Step 3, so last run's typed-in
     amount is not carried forward — it would be a different number, for different jobs. */
  const digits = (x: unknown) => String(x ?? '').trim().replace(/^0+/, '');
  const tubNumber = tubs?.tech.fcNumber ? digits(tubs.tech.fcNumber) : null;
  const handBy = new Map<string, { who: string; code: string; amount: number; jobs: Set<string> }>();
  for (const d of standing ? lastLines : []) {
    if (!byHand(d) || standing.has(standingKey(d))) continue;
    if (tubNumber && digits(d.EmployeeNumber) === tubNumber) continue;
    // The painters' too (owner, Dec 22 2026: their pay of the run before was listed to enter again).
    if (paintNow?.numbers.includes(digits(d.EmployeeNumber))) continue;
    const k = `${d.EmployeeID}|${d.Code}`;
    const cur = handBy.get(k) ?? { who: personName(d.LastFirst), code: String(d.Code), amount: 0, jobs: new Set<string>() };
    cur.amount += Number(d.Amount ?? 0);
    if (d.JobCode) cur.jobs.add(String(d.JobCode).trim());
    handBy.set(k, cur);
  }
  const names = new Map((((lastSnap as any)?.employees ?? []) as any[]).map((e) => [String(e.EmployeeID), personName(e.LastFirst)]));
  for (const [k, v] of handBy) {
    const who = v.who || names.get(k.split('|')[0]) || 'someone';
    const what = v.code === '1099' ? 'a flat 1099 payment'
      : ['RG1', 'RG2'].includes(v.code.toUpperCase()) ? 'flat pay' : v.code;
    const jobs = [...v.jobs].filter(Boolean);
    inFc.push({ key: `hand:${k}`, tick: true, pay: ['gross'], text: `Last run: ${what} for ${who}, ${money(v.amount)}`
      + `${jobs.length ? ` on job ${jobs.slice(0, 3).join(', ')}` : ''}. Enter it again if it applies this time.` });
  }
  /* What Step 3 decided, to type in. The key carries the amount: change what is included
     and the tick is asked for again. */
  if (tubs && tubsOk && tubs.totals.included) {
    const t = tubs.totals;
    const units = `(${tubsIn.map((j) => j.unitNumber).slice(0, 8).join(', ')}${tubsIn.length > 8 ? ', …' : ''})`;
    /* The key changes whenever what is included changes — the jobs, their scope, count and
       tile — so the tick is asked for again. It used to carry the amount itself, but the key
       goes to everyone who sees the guide, and the amount is his pay. */
    const included = tubsIn.map((j) => `${j.orderId}.${j.scope ?? ''}.${j.count}.${j.tiles ?? ''}`).sort().join(',');
    inFc.push({ key: `tubs_enter:${included}`, tick: true, pay: ['contractor', 'rateValue'],
      text: `Enter ${tubs.tech.name}’s tubs: ${money(t.pay)} as a flat 1099 payment for ${t.included} job${t.included === 1 ? '' : 's'} `
        + `${units}. Step 5 checks the register against it.`,
      plain: `Enter ${tubs.tech.name}’s tubs as a flat 1099 payment for ${t.included} job${t.included === 1 ? '' : 's'} `
        + `${units}. Step 5 checks the register against it.` });
  }
  /* Each painter's pay for the paints included, the same way. */
  if (tubsOk) inFc.push(...(paintNow?.entries ?? []));
  const pmLines = new Map<string, number>();
  for (const f of rules.find((r) => r.key === 'department_changed')?.flags ?? []) {
    if (/Billed as PM \(setting\)/.test(f.detail)) pmLines.set(f.who, (pmLines.get(f.who) ?? 0) + 1);
  }
  for (const [who, n] of pmLines) {
    inFc.push({ key: `pm:${who}`, tick: true, text: `${who} still shows CT Office on ${n} time-card line${n === 1 ? '' : 's'}: set the position to PM.` });
  }
  /* MyCTSavings deductions are fixed in Fingercheck too. */
  for (const key of ['cts_opted_out', 'cts_not_deducted', 'cts_wrong_amount']) {
    const rule = rules.find((r) => r.key === key);
    /* Each line reveals what its rule's wording does: a wrong rate is said against the gross
       ("… of gross $812.40"), so it needs gross as well as the deductions to be read whole. */
    const pay = entryPayOf(rule);
    for (const f of rule?.flags ?? []) {
      inFc.push({ key: `${key}:${f.key}`, tick: true, pay, text: `MyCTSavings deduction — ${f.who}: ${f.detail}`,
        ...(f.plain ? { plain: `MyCTSavings deduction — ${f.who}: ${f.plain}` } : {}) });
    }
  }
  const ctsUpload = ex?.ctsUpload ?? null;
  /* The MyCTSavings roster against Fingercheck: "Add" holds the step until it is in an upload. */
  const { loadCrossCheck } = await import('@/lib/ctsavings-load');
  const cross = await timed('guide.crosscheck', loadCrossCheck(sb, runId).catch(() => null));
  const adds = (cross?.lines ?? []).filter((l: any) => l.blocks);
  /* A line whose reason is the person's work state ("works in Connecticut") says the SUI code's
     state: tagged with it, with the plain words for anyone without it (redactGuide). */
  const ctsLine = (l: any) => ({ pay: ['deductions', ...(l.reveals ?? [])],
    text: `${l.action}: ${l.who}. ${l.detail}`, ...(l.plain ? { plain: `${l.action}: ${l.who}. ${l.plain}` } : {}) });
  for (const l of adds) {
    inCts.push({ key: `cts:${l.key}`, tick: false, blocks: true, ...ctsLine(l) });
  }
  for (const l of (cross?.lines ?? []).filter((x: any) => !x.blocks && !x.info && !['confirm', 'unknown_state'].includes(x.kind))) {
    inCts.push({ key: `cts:${l.key}`, tick: true, ...ctsLine(l) });
  }
  for (const l of (cross?.lines ?? []).filter((x: any) => x.kind === 'unknown_state')) {
    inPortal.push({ key: `cts:${l.key}`, tick: false, href: '/payroll/setup#employees',
      text: `${l.who}: set MyCTSavings required or not required (no check in the last six months to tell where they work).` });
  }
  const toConfirm = (cross?.proposals ?? []) as any[];
  if (toConfirm.length) {
    inPortal.push({ key: 'cts_confirm', tick: false,
      text: `${toConfirm.length} MyCTSavings name match${toConfirm.length === 1 ? '' : 'es'} to confirm.` });
  }
  const ticks = state.checklist ?? {};
  /* The contribution is worked out from the processed payroll, so it belongs after Step 8,
     not here: the amounts to submit do not exist until Fingercheck has processed. */
  const ctsSubmit: Item = { key: 'cts_submit', tick: true,
    text: 'Submit this payroll’s contribution on MyCTSavings (Contributions → Start Contribution), uploading the contribution file from Step 8.' };
  /* The wire may be off (lib/payroll-wire WIRE_SETTING): then its step is skipped and the reminders on it are off too. */
  const { data: wireSetting } = await sb.from('payroll_settings').select('value').eq('key', WIRE_SETTING).maybeSingle();
  const wireOn = wireStepOn((wireSetting as any)?.value);
  const remWire = wireOn ? remindersOn('wire') : [];
  const wireTick: Item = { key: WIRE_KEY, tick: true,
    text: 'Send Fingercheck the wire for the direct deposits.' };
  for (const it of [...remEntry, ...inFc, ...inCts, ctsSubmit, ...remWire, wireTick]) {
    const t = ticks[it.key];
    if (t && it.tick) { it.done = true; it.note = t.note ?? null; it.by = nameOf(t.by); it.at = t.at; }
  }
  const left = (xs: Item[]) => xs.filter((i) => !i.done).length;
  const entryGroups = [
    { key: 'reminders', title: 'Reminders', hint: 'Reminders on this run. Add one below; change them on Payroll setup › Reminders on pay runs.',
      items: remEntry, left: left(remEntry) },
    { key: 'fingercheck', title: 'In Fingercheck, at Payroll Entry', hint: 'Last run’s hand-entered pay to enter again, gas to remove, '
      + 'positions to correct and MyCTSavings deductions.', items: inFc, left: left(inFc) },
    { key: 'ctsavings', title: 'In MyCTSavings', hint: 'Changes to make on the MyCTSavings employer portal. An “Add” clears once the person is in an upload.',
      items: inCts, left: left(inCts) },
    { key: 'portal', title: 'In the portal', hint: 'Settings only an admin can make here.', items: inPortal, left: inPortal.length },
  ].filter((g) => g.items.length);
  const items = entryGroups.flatMap((g) => g.items);
  const leftCount = entryGroups.reduce((t, g) => t + g.left, 0);
  const processedAlready = mode === 'actual';
  const entryOk = leftCount === 0 && Boolean(ctsUpload) && tubsOk;
  add({
    key: 'entry', n: stepN('entry'), title: stepTitle('entry'),
    ...withOverride('entry', !ex?.snap ? 'not_started' : processedAlready && !entryOk ? 'skipped' : !entryOk ? 'needs_you' : 'done',
      !ex?.snap ? 'Not started: the list is built from the first pull'
        : processedAlready && !entryOk ? 'Skipped: the payroll is already processed'
        : !entryOk ? `Needs you: ${[!tubsOk ? `${waitsOf} first (Step 3)` : '', !ctsUpload ? 'the MyCTSavings export' : '',
            ...entryGroups.filter((g) => g.left).map((g) => `${g.left} ${g.key === 'fingercheck' ? 'in Fingercheck' : g.key === 'ctsavings' ? 'in MyCTSavings' : g.key === 'reminders' ? `reminder${g.left === 1 ? '' : 's'}` : 'in the portal'}`)]
            .filter(Boolean).join(', ')}`
        : 'Done',
      entryOk),
    purpose: 'A flat amount that no time card and no standing earning will bring in — a bonus, a one-off payment — is typed in at '
      + 'Payroll Entry, and MyCTSavings is brought up to date. This is the list, by where each thing is done.',
    why: 'Fingercheck builds the payroll from the time cards, and salary, flat gas and on-call come in by themselves — gas and salary '
      + 'from the person’s record, on-call from an approved expense request. What is left is typed in, so the list carries forward last '
      + 'run’s typed-in pay (only what was not on the payroll before it too), gas that should not be paid, PM positions still showing '
      + 'CT Office, MyCTSavings deductions, and the MyCTSavings roster against Fingercheck.',
    did: [
      { text: `Built the list from the latest pull: ${items.length} item${items.length === 1 ? '' : 's'}`, at: ex?.snap?.pulled_at ?? null },
      ...(standing ? [] : [{ text: 'No earlier payroll to compare with yet, so no typed-in pay is carried forward' }]),
      ...(ctsUpload ? [{ text: `MyCTSavings export uploaded ${weekdayTime(ctsUpload.at)}: ${ctsUpload.count} participants`
        + `${cross?.summary ? `, ${cross.summary.byPayrollId} matched by External Payroll ID` : ''}`,
        more: ctsUpload.fileName ? `File: ${ctsUpload.fileName}` : undefined }] : []),
    ],
    todo: items,
    groups: entryGroups,
    next: 'Go Next to Preview Payroll, and load the register here.',
    details: [{ label: 'Open Fingercheck (Payroll → Run Payroll)', href: 'https://app.fingercheck.com' },
      { label: 'MyCTSavings matches and roster', href: '/payroll/setup#myctsavings' }],
    gate: { ok: entryOk, reasons: [!tubsOk ? `${WaitsOf} are not decided yet (Step 3), so ${waitsPay} is not known` : '',
      !ctsUpload ? 'No MyCTSavings export uploaded for this run' : '',
      adds.length ? `${adds.length} employee${adds.length === 1 ? '' : 's'} to add to MyCTSavings, until they appear in an upload` : '',
      leftCount ? `${leftCount} to do` : ''].filter(Boolean) },
    issues: entryOk || processedAlready ? [] : !ex?.snap ? [{ key: 'entry:wait', tone: 'wait' as const,
        text: 'The list is built from the first pull from Fingercheck', detail: 'The time cards come in on the 7:00 AM weekday pull.', fix: null }] : [
      ...(!tubsOk ? [{ key: 'entry:tubs', tone: 'stop' as const, text: `${WaitsOf} are not decided yet`,
        detail: `${waitsPay.replace(/^./, (c) => c.toUpperCase())} is typed in here, so it waits for Step 3.`, fix: { label: `Go to Step ${stepN('tubs')}`, href: `${base}?step=tubs` } }] : []),
      ...(!ctsUpload ? [{ key: 'entry:cts', tone: 'stop' as const, text: 'No MyCTSavings export uploaded for this run',
        detail: 'Download the participants export from the MyCTSavings employer portal and drop it here.',
        fix: { label: 'Upload the export', href: '#cts-upload' } }] : []),
      ...adds.map((l: any) => ({ key: `entry:add:${l.key}`, tone: 'stop' as const, ...ctsLine(l),
        text: `${l.who} needs adding to MyCTSavings`, plain: `${l.who} needs adding to MyCTSavings`,
        detail: String(l.detail ?? ''), ...(l.plain ? { plainDetail: String(l.plain) } : {}),
        fix: { label: 'Open the MyCTSavings list', href: '#group-ctsavings' } })),
      ...entryGroups.filter((g) => g.left && g.key !== 'ctsavings').map((g) => ({ key: `entry:${g.key}`, tone: 'stop' as const,
        text: `${plural(g.left, g.key === 'reminders' ? 'reminder' : 'item')} not ticked ${g.key === 'fingercheck' ? 'in Fingercheck' : g.key === 'portal' ? 'in the portal' : 'on this step'}`,
        detail: g.key === 'fingercheck' ? 'Do each at Payroll Entry, then tick it here.' : g.key === 'portal' ? 'Settings to make in the portal.' : 'Tick each once it is done.',
        fix: { label: 'Open the list', href: `#group-${g.key}` }, ...(g.key !== 'portal' ? { skip: 'item' as const } : {}) })),
      ...(entryGroups.find((g) => g.key === 'ctsavings')?.items.some((i) => i.tick && !i.done) ? [{ key: 'entry:ctsavings', tone: 'stop' as const,
        text: `${plural(entryGroups.find((g) => g.key === 'ctsavings')!.items.filter((i) => i.tick && !i.done).length, 'change')} to make in MyCTSavings`,
        detail: 'Make each on the MyCTSavings employer portal, then tick it here.', fix: { label: 'Open the list', href: '#group-ctsavings' }, skip: 'item' as const }] : []),
    ],
    cta: !entryOk ? (!tubsOk ? { label: `${WaitsOf} first (Step 3)`, href: `${base}?step=tubs` }
      : { label: !ctsUpload ? 'Upload the MyCTSavings export' : `Go through Payroll Entry (${leftCount} left)`, href: `${base}?step=entry` }) : null,
    data: { ctsUpload, canUpload: !closed, ctsAdds: adds, ctsInfo: (cross?.lines ?? []).filter((l: any) => l.info),
      ctsSummary: cross?.summary ?? null, ctsConfirm: toConfirm },
  });

  /* ---------- 5 · Load the Preview register ---------- */
  const r = fc?.register;
  /* Every gap is shown with its working; one marked as on-call requests for its exact amount no
     longer holds the step (it is held to the processed checks instead). */
  const contractorGaps = (r?.contractorDiffs ?? []).filter((d: any) => Math.abs(d.difference) > 0.05);
  const contractorOff = contractorGaps.filter((d: any) => !d.explained);
  const contractorOnCall = contractorGaps.filter((d: any) => d.explained && !d.onCallExplains && !d.accepted);
  const contractorAccepted = contractorGaps.filter((d: any) => d.accepted && !d.onCallExplains);
  /* A gap the register PDF's own On-call lines account for: nothing to mark, nothing holding the run. */
  const contractorRegOnCall = contractorGaps.filter((d: any) => d.onCallExplains);
  /* Rowan's register gross against the tubs included at Step 3, to the cent. */
  const tubCheck = ((result.checks ?? []) as any[]).find((c) => /against the tubs included/.test(c.label)) ?? null;
  const tubsOff = Boolean(r && tubCheck && !tubCheck.ok);
  /* Each painter's register gross against the unit paints included, held the same way. */
  const paintChecks = ((result.checks ?? []) as any[]).filter((c) => /against the unit paints included/.test(c.label))
    .map((c) => ({ ...c, who: String(c.label).replace(/: Fingercheck pay against .*$/, '') }));
  const paintOff = r ? paintChecks.filter((c) => !c.ok) : [];
  /* Sign-off changes made after this register was loaded: it is from before them, so it is asked for again. */
  const fixedSince = reg && !processedAlready ? signOffFixedAfter(ex, reg.imported_at) : 0;
  const regOk = Boolean(r && r.ties.ok && !r.unmatchedNumbers.length && !contractorOff.length && !tubsOff && !paintOff.length && !fixedSince);
  add({
    key: 'register', n: stepN('register'), title: stepTitle('register'),
    ...withOverride('register', processedAlready && !reg ? 'skipped' : !reg && !periodEnded ? 'not_started' : !reg ? 'needs_you' : regOk ? 'done' : 'needs_you',
      processedAlready && !reg ? 'Skipped: the checks are in, so the register is not needed'
        : !reg && !periodEnded ? `Locked until the period ends (${usDay(per.ends_on)}) and Step 4 is done: the register comes at Preview`
        : !reg ? 'Needs you: no register loaded' : regOk ? 'Done: the register checks out'
        : fixedSince ? `Needs you: load a new register; ${fixedSince} sign-off change${fixedSince === 1 ? ' was' : 's were'} made after this one`
        : tubsOff ? `Needs you: ${tech}’s pay on the register is not the tubs included`
        : paintOff.length ? `Needs you: ${paintOff.map((c) => c.who).join(' and ')}’s pay on the register is not the unit paints included` : 'Needs you: the register does not check out',
      regOk || (processedAlready && !reg)),
    purpose: 'Fingercheck’s API only returns checks after processing, so the register is how we get exact figures before you process.',
    why: 'At the Preview step Fingercheck has worked out every check, including the pay typed in at Payroll Entry, but it only hands '
      + 'them out through its screens until you process. The register you download there is read here: departments and property '
      + 'managers come from it, contractors still come from their punches.',
    did: reg ? [
      // The register's own totals row: run totals, not anyone's pay (lib/permissions/redact keeps `total` lines).
      { total: true, text: `Read ${reg.file_name ?? 'the register'}: ${reg.row_count} checks, gross ${money(reg.control?.gross ?? 0)}, employer tax ${money(reg.control?.erTax ?? 0)}`, at: reg.imported_at },
      { text: r?.ties.ok ? 'Its rows add up to its totals row, to the cent' : 'Its rows do NOT add up to its totals row' },
      { text: r?.unmatchedNumbers.length ? `Not found in Fingercheck: ${r.unmatchedNumbers.join(', ')}` : 'Every employee on it was found in Fingercheck' },
      { pay: ['contractor'], text: !r?.used ? 'Kept for comparison: the checks are in'
          : contractorOff.length ? `Contractors not matching their punches (each one’s working is below): ${contractorOff.map((d: any) => `${d.name} (register ${money(d.register)}, punches ${money(d.punches)})`).join('; ')}`
          : `Contractors match their punch pay (${(r?.contractorDiffs ?? []).length} checked, within $0.05)` },
      ...(r?.used && contractorRegOnCall.length ? [{ pay: ['contractor'], text: `On-call or holiday pay on the register’s own lines, not on any punch: ${contractorRegOnCall.map((d: any) =>
          `${d.name} ${money(((d.onCallOnRegister ?? 0) + (d.holidayOnRegister ?? 0)) / 100)}`).join('; ')}. Neither is ever on the contractor back bill.` }] : []),
      ...(r?.used && contractorAccepted.length ? [{ pay: ['contractor'], text: `Accepted as it is, not billed: ${contractorAccepted.map((d: any) =>
          `${d.name} ${money(d.difference)} (“${d.accept?.reason ?? ''}”)`).join('; ')}`,
          typed: contractorAccepted.map((d: any) => d.accept?.reason ?? null) }] : []),
      ...(r?.used && contractorOnCall.length ? [{ pay: ['contractor'], text: `Marked as on-call requests: ${contractorOnCall.map((d: any) =>
          `${d.name} ${money(d.difference)}`).join('; ')}. Checked against the on-call on the checks once the payroll is processed.` }] : []),
      ...(tubCheck && r?.used ? [{ pay: ['contractor'], text: tubCheck.ok
        ? `${Tech}’s pay on the register is the ${money(tubCheck.expected)} of tubs included`
        : `${Tech}’s pay on the register is ${money(tubCheck.billed)}; the tubs included come to ${money(tubCheck.expected)}`,
        plain: tubCheck.ok ? `${Tech}’s pay on the register matches the tubs included`
          : `${Tech}’s pay on the register does not match the tubs included` }] : []),
      ...(r?.used ? paintChecks.map((c) => ({ pay: ['contractor'], text: c.ok
        ? `${c.who}’s pay on the register is the ${money(c.expected)} of unit paints included`
        : `${c.who}’s pay on the register is ${money(c.billed)}; the unit paints included come to ${money(c.expected)}`,
        plain: `${c.who}’s pay on the register ${c.ok ? 'matches' : 'does not match'} the unit paints included` })) : []),
    ] : [],
    todo: reg ? [] : [
      { key: 'r1', text: 'In Fingercheck, at Payroll Entry, click Next to go to Preview Payroll.' },
      { key: 'r2', text: 'Download the Payroll Preview Register (PDF).' },
      { key: 'r3', text: 'Drop the file in the box here.' },
    ],
    next: 'Review the back-charges.',
    details: [{ label: 'Compare: estimate, register and checks side by side', href: `${base}/compare` }],
    gate: { ok: regOk, reasons: !reg ? ['No register loaded'] : regOk ? []
      : [tubsOff ? `${Tech}’s pay on the register (${money(tubCheck.billed)}) is not the tubs included at Step 3 (${money(tubCheck.expected)}): `
          + 'correct it at Payroll Entry and load the register again, or change what is included' : '',
        ...paintOff.map((c) => `${c.who}’s pay on the register (${money(c.billed)}) is not the unit paints included at Step 3 (${money(c.expected)}): `
          + 'correct it at Payroll Entry and load the register again, or change what is included'),
        r && (!r.ties.ok || r.unmatchedNumbers.length || contractorOff.length) ? 'The register does not check out' : '',
        fixedSince ? `${fixedSince} sign-off change${fixedSince === 1 ? ' was' : 's were'} made after this register: load a new one` : ''].filter(Boolean) },
    /* "The register does not check out" said as what does not: its own totals, a number Fingercheck does not know,
       a contractor whose register pay is not their punches (each with their working), the tub man's pay. */
    issues: regOk || (processedAlready && !reg) ? []
      : !reg ? [!periodEnded
        ? { key: 'register:wait', tone: 'wait' as const, text: `The register comes once the period ends (${usDay(per.ends_on)})`,
          detail: `Download it at Preview Payroll in Fingercheck once Step ${stepN('entry')} is done.`, fix: null }
        : { key: 'register:none', tone: 'stop' as const, text: 'No Preview register loaded',
          detail: 'In Fingercheck, at Payroll Entry, click Next to Preview Payroll and download the Payroll Preview Register (PDF).',
          fix: { label: 'Load the register', href: '#register-drop' } }]
      : [
        ...(fixedSince ? [{ key: 'register:stale', tone: 'stop' as const,
          text: `This register is from before ${fixedSince === 1 ? 'a sign-off change' : `${fixedSince} sign-off changes`}`,
          detail: 'It cannot show whether the change took. Preview the payroll again and load the new register.',
          fix: { label: 'Load a new register', href: '#register-drop' } }] : []),
        ...(r && !r.ties.ok ? [{ key: 'register:totals', tone: 'stop' as const, text: 'The register’s rows do not add up to its totals row',
          detail: 'The file may be cut short or edited. Download it again from Preview Payroll.',
          fix: { label: 'Load the register again', href: '#register-drop' } }] : []),
        ...(r?.unmatchedNumbers?.length ? [{ key: 'register:unknown', tone: 'stop' as const,
          text: `${plural(r.unmatchedNumbers.length, 'employee number')} on the register ${r.unmatchedNumbers.length === 1 ? 'is' : 'are'} not in Fingercheck`,
          detail: `Employee ${r.unmatchedNumbers.join(', ')}. Pull from Fingercheck again, then load the register again.`,
          fix: { label: 'Load the register again', href: '#register-drop' } }] : []),
        ...contractorOff.map((d: any) => ({ key: `register:gap:${d.number}`, tone: 'stop' as const, pay: ['contractor'],
          text: `${d.name}: the register pay is not their punch pay`,
          plain: `${d.name}: the register pay is not their punch pay`,
          detail: `Differs by ${money(Math.abs(d.difference))}. Their working shows where.`,
          plainDetail: 'Their working shows where the gap is.',
          figures: [`Register ${money(d.register)}`, `Punches ${money(d.punches)}`],
          fix: { label: 'Open their working', href: `#working-${d.number}` } })),
        ...(tubsOff ? [{ key: 'register:tubs', tone: 'stop' as const, pay: ['contractor'],
          text: `${Tech}’s pay on the register is not the tubs included`,
          plain: `${Tech}’s pay on the register is not the tubs included`,
          detail: `Differs by ${money(Math.abs(Number(tubCheck.billed) - Number(tubCheck.expected)))}. Correct it at Payroll Entry and load the register again, or change what is included at Step ${stepN('tubs')}.`,
          plainDetail: `Correct it at Payroll Entry and load the register again, or change what is included at Step ${stepN('tubs')}.`,
          figures: [`On the register ${money(tubCheck.billed)}`, `Tubs included ${money(tubCheck.expected)}`],
          fix: { label: 'Load the register again', href: '#register-drop' } }] : []),
        ...paintOff.map((c, n) => ({ key: `register:paint:${n}`, tone: 'stop' as const, pay: ['contractor'],
          text: `${c.who}’s pay on the register is not the unit paints included`,
          plain: `${c.who}’s pay on the register is not the unit paints included`,
          detail: `Differs by ${money(Math.abs(Number(c.billed) - Number(c.expected)))}. Correct it at Payroll Entry and load the register again, or change what is included at Step ${stepN('tubs')}.`,
          plainDetail: `Correct it at Payroll Entry and load the register again, or change what is included at Step ${stepN('tubs')}.`,
          figures: [`On the register ${money(c.billed)}`, `Unit paints included ${money(c.expected)}`],
          fix: { label: 'Load the register again', href: '#register-drop' } })),
      ],
    data: { canUpload: !processedAlready && !closed, register: reg ? { fileName: reg.file_name, hasFile: Boolean(reg.file_b64) } : null,
      /* Each contractor who does not match, with the working behind both figures and what the gap
         looks like, so the difference can be followed like a formula (owner, Nov 23 2026). */
      working: contractorGaps.map((d: any) => ({ name: d.name, number: d.number, register: d.register, punches: d.punches,
        difference: d.difference, registerHours: d.registerHours, punchHours: d.punchHours, lines: d.lines ?? [], explain: d.explain ?? [],
        onCall: d.onCall ? { cents: d.onCall.cents, at: d.onCall.at, by: d.onCall.by ? (nameOf(d.onCall.by) ?? 'someone') : null } : null,
        explained: Boolean(d.explained), fromRegister: Boolean(d.onCallExplains),
        /* What the register's own lines pay that no punch has: for the badge and the guided audit (lib/payroll-gap-audit). */
        holiday: d.holidayOnRegister ?? 0, onCallReg: d.onCallOnRegister ?? 0, byType: d.byType ?? null,
        /* With the register PDF's lines the gap is named by pay type: nothing for the office to mark. */
        hasLines: Array.isArray(d.byType),
        accept: d.accept ? { cents: d.accept.cents, at: d.accept.at, reason: d.accept.reason,
          by: d.accept.by ? (nameOf(d.accept.by) ?? 'someone') : null } : null,
        accepted: Boolean(d.accepted) })),
      canMark: !processedAlready && !closed,
      /* The pay period, so the guided audit can tell this period's punches from earlier ones. */
      period: { start: per.starts_on, end: per.ends_on },
      /* A fix made in the sign-off after this register was loaded: the register is from before it. */
      fixedSince },
  });

  /* ---------- 6 · Review the back-charges ---------- */
  const main = figures(result, full.bySource.department ?? [], groups);
  const est = estimateResult ? figures(estimateResult, fc?.estimate?.bySource?.department ?? [], groups)
    : mode === 'estimate' ? main : null;
  const { data: earlier } = await sb.from('payroll_runs').select('id, payroll_periods!inner(ends_on)')
    .eq('run_type', run.run_type).eq('status', 'closed').lt('payroll_periods.ends_on', per.starts_on);
  const prevRun = ((earlier ?? []) as any[]).sort((a, b) => String(b.payroll_periods.ends_on)
    .localeCompare(String(a.payroll_periods.ends_on)))[0] ?? null;
  const prev = prevRun ? await timed('guide.prevFigures', runFigures(sb, prevRun.id, opts.keep !== false).catch(() => null)) : null;
  /* `bill`: the line says a bill, which everyone who sees the run may see; anything else is
     masked for whoever does not hold every pay figure (lib/permissions/redact redactGuide). */
  const highlights: { text: string; why: string; pay?: string[]; bill?: boolean }[] = [];
  for (const g of groups.filter((x) => ['payroll', 'contractor'].includes(x.kind))) {
    const now = Number((result.bills ?? []).find((b: any) => b.group === g.key && b.kind === 'H')?.amount ?? 0);
    const before = prev?.bills?.[g.key];
    if (before && now && Math.abs(now - before) / before > 0.10) {
      highlights.push({ bill: true, text: `${g.label}: ${money(now)}, ${now > before ? 'up' : 'down'} ${Math.round(Math.abs(now - before) / before * 100)}% on last run (${money(before)})`,
        why: 'More than 10% off the last run.' });
    }
  }
  const hoursNow: Record<string, number> = {};
  for (const l of result.lines ?? []) hoursNow[l.employee] = r2((hoursNow[l.employee] ?? 0) + Number(l.effectiveHours ?? l.hours ?? 0));
  for (const [who, h] of Object.entries(hoursNow)) {
    const before = prev?.hours?.[who];
    if (before && h > before * 1.5 && h - before > 16) {
      highlights.push({ text: `${who}: ${h} contractor hours, against ${before} last run`, why: 'Far more hours than usual.' });
    }
  }
  for (const s of r?.splits ?? []) {
    highlights.push({ text: `${s.name}: pay split by hours — ${s.parts.map((p: any) => `${p.dept} ${p.hours} h`).join(', ')}`,
      why: 'Hours in more than one department, so the register pay is shared between them.' });
  }
  const { data: regRows } = await sb.from('payroll_run_inputs').select('rows').eq('run_id', runId).eq('source', 'preview_register').maybeSingle();
  const emps = new Map((((lastSnap as any)?.employees ?? []) as any[]).map((e) => [String(e.EmployeeNumber), e]));
  for (const row of ((regRows?.rows ?? []) as any[])) {
    const e = emps.get(String(row.number));
    if (!e || !(row.gross > 0)) continue;
    const ten99 = String(e.EETaxType ?? '').toUpperCase().startsWith('NEC');
    const pos = String(e.CostCenter2 ?? '').trim();
    if (ten99 && pos.toLowerCase() !== 'contractor' && String(e.CostCenter1).trim() === 'NM') {
      highlights.push({ pay: ['gross'], text: `${String(e.LastFirst).trim()} (${String(e.CostCenter1).trim()}/${pos}): ${money(row.gross)} paid by 1099`,
        why: 'In Nova Management, which is not billed: this pay stays with Nova.' });
    } else if (Number(row.hours) === 0 && String(e.PayType ?? '').toLowerCase().startsWith('hour')) {
      highlights.push({ pay: ['gross'], text: `${String(e.LastFirst).trim()}: ${money(row.gross)} with no time card`, why: 'Pay entered by hand at Payroll Entry.' });
    }
  }
  const exact = mode === 'actual' || mode === 'preview';
  const s5stale = ackStale('figures');
  add({
    key: 'figures', n: stepN('figures'), title: stepTitle('figures'),
    ...withOverride('figures', !exact ? 'not_started' : ackFresh('figures') ? 'done' : 'needs_you',
      !exact ? 'Locked until Step 5 is done: the figures need the register' : ackFresh('figures')
        ? `Done: confirmed by ${nameOf(st('figures').done_by) ?? 'someone'}, ${when(st('figures').done_at)}`
        : s5stale ? 'Needs you: the figures changed since you confirmed them' : 'Needs you',
      exact),
    changed: s5stale ? `The figures changed since ${when(st('figures').done_at)} (a new pull or register).` : null,
    purpose: 'One look at what each location is billed, before it goes to the approver.',
    why: 'Contractors are billed from their punches at their rate, with employer tax, our fee and workers comp on top, and the overtime '
      + 'premium past 40 hours a week. Payroll bills carry each department’s pay, the property managers’ pay split over the properties '
      + 'they manage by units, and head maintenance per unit. Tubs and unit paints are billed job by job at the owner’s price. Whatever is not billed is Nova’s remainder.',
    did: [{ text: `Worked out the bills from ${mode === 'actual' ? 'the processed checks' : fc?.previewSource === 'register' ? 'the Preview register' : 'the time cards (estimate)'}` }],
    todo: highlights.map((h, i) => ({ key: `h${i}`, text: `${h.text} — ${h.why}`, ...(h.pay ? { pay: h.pay } : {}),
      ...(h.bill ? { bill: true } : {}) })),
    next: 'Send the packet to the approver.',
    details: [{ label: 'How was this worked out? (Working)', href: `${base}?details=working&step=figures` },
      { label: 'Summary', href: `${base}?details=review&step=figures` }, { label: 'Bills & export', href: `${base}?details=bills&step=figures` }],
    gate: { ok: exact, reasons: exact ? [] : ['Exact figures need the register or the checks'] },
    issues: exact ? [] : [{ key: 'figures:wait', tone: 'wait' as const, text: 'The exact figures need the Preview register',
      detail: `Load it at Step ${stepN('register')}; until then the figures are an estimate from the time cards.`,
      fix: { label: `Go to Step ${stepN('register')}`, href: `${base}?step=register` } }],
    data: {
      rows: [
        ...main.sections.flatMap((s, i) => s.bills.map((x, j) => ({ label: x.label, amount: x.amount,
          estimate: est?.sections[i]?.bills[j]?.amount ?? null }))),
      ],
      total: main.total, charged: main.charged, remainder: main.remainder,
      estTotal: est?.total ?? null, estCharged: est?.charged ?? null, estRemainder: est?.remainder ?? null,
      label: mode === 'actual' ? 'Checks' : fc?.previewSource === 'register' ? 'Register' : 'Estimate',
      highlights,
    },
  });

  /* ---------- 7 · the approver's approval ---------- */
  const tovi = state.tovi ?? {};
  const approvalStale = Boolean(tovi.approved_at && !stillStands(tovi.fingerprint, fp));
  const approvalOk = Boolean(tovi.approved_at && !approvalStale);
  /* His own link, when the portal sent one: it is what he answered on, and it stops
     working by itself if the figures move after it went. */
  const { latestApproval } = await import('@/lib/payroll-approval');
  const link = await latestApproval(sb, runId).catch(() => null);
  const linkLive = Boolean(link && !link.answeredAt && !link.revokedAt
    && stillStands(link.fingerprint, fp));
  // The approver on Permissions › Jobs, else the old setting (lib/payroll-jobs.ts).
  const { approverRecipient } = await import('@/lib/payroll-jobs');
  const approverEmail = (await approverRecipient(sb)).email;
  add({
    key: 'tovi', n: stepN('tovi'), title: stepTitle('tovi'),
    ...withOverride('tovi', tovi.approved_at && !approvalStale ? 'done' : tovi.sent_at && !approvalStale ? 'waiting' : exact ? 'needs_you' : 'not_started',
      tovi.approved_at && !approvalStale ? `Done: the approver approved ${tovi.approved_label ?? when(tovi.approved_at)}`
        : link?.answer === 'question' ? `Needs you: the approver sent a question back ${when(link.answeredAt)}`
        : link && !linkLive && !link.answeredAt && tovi.sent_at && !approvalStale
          ? 'Needs you: the figures moved after his link went, so it stopped — send him a fresh one'
        : tovi.sent_at && !approvalStale ? `Waiting on the approver (sent ${when(tovi.sent_at)}${link?.openedAt ? ', opened' : ''})`
        : approvalStale ? 'Needs you: the figures changed after the approver approved' : exact ? 'Needs you' : 'Locked until Step 6 is done: the approver gets the exact figures',
      Boolean(tovi.approved_at && !approvalStale)),
    changed: approvalStale ? 'The figures changed after the approver approved them: send the new packet.' : null,
    purpose: 'The approver approves the payroll before it is processed.',
    why: 'The portal sends him a link to this run — every location’s back-charge, the property-by-property '
      + 'detail, anything worth a second look and how the time cards were checked — with a button to approve '
      + 'it. His answer lands here and the office is emailed. The link is held against these figures: if they '
      + 'move before he answers, it stops and a fresh one has to go. The link carries everyone’s time card and pay '
      + 'types too, so nothing needs sending by hand (owner, Nov 24 2026); an approval given another way can still '
      + 'be recorded here by hand.',
    did: [
      ...(tovi.sent_at ? [{ text: tovi.by_link
        ? `Sent the approver his link${tovi.sent_to ? ` (${tovi.sent_to})` : ''} — by ${nameOf(tovi.sent_by) ?? 'someone'}`
        : `Sent to the approver by ${nameOf(tovi.sent_by) ?? 'someone'}`, at: tovi.sent_at }] : []),
      ...(link?.openedAt ? [{ text: 'He opened it', at: link.openedAt }] : []),
      ...(link?.answer === 'question' ? [{ text: `He sent a question back: “${link.note ?? ''}”`, typed: [link.note], at: link.answeredAt }] : []),
      ...(tovi.approved_at ? [{ text: `The approver approved${tovi.approved_label ? ` ${tovi.approved_label}` : ''}`
        + `${tovi.note ? `: “${tovi.note}”` : ''}`, typed: [tovi.note], at: tovi.approved_at }] : []),
    ],
    todo: [
      ...(link?.answer === 'question' && !tovi.approved_at ? [{ key: 'tovi_question', tick: false,
        text: `The approver asked about this payroll: “${link.note ?? ''}”. Answer it, then send him the link again.`, typed: [link.note] }] : []),
      /* No Weekly Time Card to download any more (owner, Nov 24 2026): his link shows every person's time
         card day by day and their pay type by pay type (lib/payroll-approval-paytypes). */
    ],
    next: 'Complete Payroll in Fingercheck.',
    details: [{ label: 'Approval packet', href: `${base}/packet` }],
    gate: { ok: Boolean(tovi.approved_at && !approvalStale), reasons: tovi.approved_at ? [] : ['Not approved yet'] },
    /* Why it is not approved, and the one thing to do: send, send again, answer, or wait. */
    issues: tovi.approved_at && !approvalStale ? [] : !exact ? [{ key: 'tovi:wait', tone: 'wait' as const,
        text: 'The approver gets the exact figures, not an estimate', detail: `Load the Preview register at Step ${stepN('register')} first.`,
        fix: { label: `Go to Step ${stepN('register')}`, href: `${base}?step=register` } }]
      : [
        ...(!approverEmail ? [{ key: 'tovi:address', tone: 'stop' as const, text: 'Nobody is the approver',
          detail: 'The approval link is emailed to whoever holds the Approver job.', fix: { label: 'Choose the approver', href: '/users/permissions?tab=jobs' } }] : []),
        ...(approvalStale ? [{ key: 'tovi:stale', tone: 'stop' as const, text: 'The figures changed after the approver approved them',
          detail: 'A new pull or register moved them. Send the approver a fresh link.', fix: { label: 'Send a fresh link', href: ACTION } }]
        : link?.answer === 'question' ? [{ key: 'tovi:question', tone: 'stop' as const, text: 'The approver sent a question back',
          detail: `“${link.note ?? ''}”. Answer it, then send the link again.`, typed: [link.note],
          fix: { label: 'Send the link again', href: ACTION } }]
        : link && !linkLive && !link.answeredAt && tovi.sent_at ? [{ key: 'tovi:dead', tone: 'stop' as const,
          text: 'The approver’s link stopped working', detail: 'The figures moved after it was sent. Send a fresh one.',
          fix: { label: 'Send a fresh link', href: ACTION } }]
        : tovi.sent_at ? [{ key: 'tovi:waiting', tone: 'wait' as const, text: `Waiting on the approver: sent ${when(tovi.sent_at)}`,
          detail: link?.openedAt ? `He opened it ${when(link.openedAt)}. His answer lands here.` : 'Not opened yet. His answer lands here.', fix: null }]
        : approverEmail ? [{ key: 'tovi:send', tone: 'stop' as const, text: 'Not sent to the approver yet',
          detail: 'He approves the payroll before it is processed.', fix: { label: 'Send the approval link', href: ACTION } }] : []),
      ],
    data: { sentAt: tovi.sent_at ?? null, approvedAt: tovi.approved_at ?? null,
      /* What the Send button needs to say before it is pressed, and why it would refuse. */
      approverEmail, exact,
      link: link ? { sentAt: link.sentAt, to: link.forEmail, openedAt: link.openedAt,
        answeredAt: link.answeredAt, answer: link.answer, note: link.note,
        live: linkLive, stale: Boolean(link.fingerprint && !stillStands(link.fingerprint, fp)) } : null },
  });

  /* ---------- 8 · Process, then the portal confirms ---------- */
  const processed = state.processed ?? null;
  const tieChecks = (result.checks ?? []).filter((c: any) => /against the checks/i.test(c.label));
  const tiesToChecks = mode === 'actual' && (result.checks ?? []).every((c: any) => c.ok !== false);
  let tieOut: any = null;
  if (mode === 'actual' && reg && fc?.estimate?.snapshotId) {
    tieOut = await timed('guide.tieOut', registerAgainstActual(sb, full, regRows?.rows ?? [], reg.control).catch(() => null));
  }
  const diffsExist = Boolean(tieOut?.bills?.some((b: any) => Math.abs(b.diff) > 0.005));
  const tieAcked = state.tieAck?.fingerprint === fp;
  const polling = processed && mode !== 'actual' && Date.now() - Date.parse(processed.at) < 60 * 60 * 1000;
  const s7ok = mode === 'actual' && tiesToChecks && (!diffsExist || tieAcked);
  /* Once processed: each portfolio's final figure against what the approver approved, read back from his approval's
     fingerprint (lib/payroll-final-changes). If anything moved, the watcher emails him what and why, once
     for these figures (state.toviChanges). */
  const finalVsApproved = mode === 'actual' && tovi.approved_at
    ? finalAgainstApproved({ approvedFingerprint: tovi.fingerprint, bills: (full.result?.bills ?? []) as any[],
        groups: (ref.groups as any[]).filter((g) => g.run_type === run.run_type),
        portfolioOf: (k) => { const l = ((ref as any).locations ?? []).find((x: any) => x.key === k); return String(l?.label ?? k ?? 'Other'); } })
    : null;
  /* The same figures laid out as his approval email lays them out (owner, Nov 24 2026). */
  const finalRows = mode === 'actual' && tovi.approved_at
    ? finalBreakdown({ approvedFingerprint: tovi.fingerprint, approvedTotal: tovi.figures?.total ?? null, final: main })
    : null;
  const toviChanges = state.toviChanges ?? null;
  const approverChangesSent = Boolean(toviChanges && toviChanges.fingerprint === fp);
  add({
    key: 'process', n: stepN('process'), title: stepTitle('process'),
    ...withOverride('process',
      s7ok ? 'done' : polling ? 'working' : mode === 'actual' || processed || approvalOk ? 'needs_you' : 'not_started',
      s7ok ? 'Done: the checks are in and tie'
        : polling ? `Portal working: looking for the checks every 2 minutes (since ${when(processed.at)})`
        : mode === 'actual' && !tiesToChecks ? 'Needs you: the checks do not tie'
        : mode === 'actual' ? 'Needs you: look at the differences from the register'
        : processed ? 'Needs you: no checks after an hour — is it processed?'
        : approvalOk ? 'Needs you: Complete Payroll in Fingercheck' : 'Locked until the approver approves (Step 7)',
      s7ok),
    purpose: 'Fingercheck has to process the payroll before the exact checks can be read and billed.',
    why: 'Once processed, the checks are final. The portal reads them, ties every department to them to the cent, and explains each '
      + 'difference from the register — usually pay coded to a different job or department than the register assumed.',
    did: [
      ...(processed ? [{ text: `Marked processed by ${nameOf(processed.by) ?? 'someone'}`, at: processed.at }] : []),
      ...(mode === 'actual' ? [{ text: `Read ${fc?.classification?.checksCount ?? ''} checks dated ${usDay(fc?.checkDate)}`, at: fc?.pulledAt }] : []),
      ...tieChecks.map((c: any) => ({ bill: true, text: `${c.label}: ${c.ok ? 'ties' : `out by ${money(c.difference ?? 0)}`}` })),
      ...(finalVsApproved ? [{ bill: true, text: finalVsApproved.changed
        ? `Final figures differ from what the approver approved in ${finalVsApproved.portfolios.filter((p) => Math.round(p.diff * 100) !== 0).map((p) => p.portfolio).join(', ') || 'the bills within a portfolio'}`
          + (approverChangesSent ? `; the approver was emailed what changed and why ${when(toviChanges.at)}` : '; the approver is emailed what changed and why')
        : 'Final figures match what the approver approved, portfolio by portfolio', ...(approverChangesSent ? { at: toviChanges.at } : {}) }] : []),
    ],
    /* The MyCTSavings contribution waits here: it is submitted from the processed payroll,
       and nothing else is held up by it — only closing the run is (Step 13). */
    todo: mode === 'actual' ? [ctsSubmit] : [
      { key: 'p1', tick: false, text: 'In Fingercheck, click Complete Payroll.' },
      { key: 'p2', tick: false, text: 'Then press “I’ve processed it” here: the portal finds the checks by itself.' },
    ],
    next: 'Post to Rent Manager.',
    details: [{ label: 'Compare estimate, register and checks', href: `${base}/compare` },
      { label: 'Open Fingercheck', href: 'https://app.fingercheck.com' }],
    gate: { ok: s7ok, reasons: s7ok ? [] : [mode !== 'actual' ? 'The checks are not in yet' : !tiesToChecks ? 'Does not tie to the checks' : 'Differences from the register not acknowledged'] },
    /* Step 8 stayed not done twice in Dec 2026 with nothing on the page saying why: a check that did not tie,
       and differences from the register waiting to be acknowledged. Each is said by name, with its one action. */
    issues: processIssues({ done: s7ok, mode, approvalOk, processedAt: processed?.at ?? null, polling: Boolean(polling),
      checks: (result.checks ?? []) as any[], diffBills: (tieOut?.bills ?? []) as any[], tieAcked, base,
      n: { tovi: stepN('tovi') }, when: (iso) => when(iso), checkTags: (c) => ({ bill: true,
        ...(isTubCheck(c) ? { pay: ['contractor', 'rateValue'], plain: true } : {}),
        ...(/register gross against punch pay|^On-call marked at the register/.test(c.label) ? { pay: ['contractor'] } : {}),
        ...(Array.isArray(c.swap) ? { swap: c.swap } : {}) }),
      /* A contractor's register gap, or on-call marked at the register against the checks (Nov 2026: Step 8
         held on it), is followed in each person's working, not on the Bills tab. */
      hrefOf: (c) => (/^On-call marked at the register/.test(c.label) ? `${base}?step=register#working`
        : /register gross against punch pay/.test(c.label) ? `${base}?step=figures#who-to-check` : null) }),
    data: { processedAt: processed?.at ?? null, polling: Boolean(polling), actual: mode === 'actual', tieOut, diffsExist, tieAcked,
      finalVsApproved, finalRows, toviChanges: approverChangesSent ? { at: toviChanges.at, to: toviChanges.to } : null, fingerprint: fp },
  });

  /* ---------- 9 · Post to Rent Manager ---------- */
  const docs = buildDocuments(full, mappings ?? [], overrides ?? []);
  const billDocs = docs.filter((d) => d.kind === 'bill');
  const chargeDocs = docs.filter((d) => d.kind === 'charge');
  const isPosted = (d: any) => ledger.get(d.key)?.status === 'posted';
  const allPosted = docs.length > 0 && docs.every(isPosted);
  const allTie = docs.every((d) => !isPosted(d) || ledger.get(d.key)?.tie_ok !== false);
  const sum = (xs: any[]) => r2(xs.reduce((t, d) => t + d.amount, 0));
  const locKeys = [...new Set(billDocs.map((d) => d.locationKey))];
  const locs = locKeys.map((k) => {
    const m = (mappings ?? []).find((x: any) => x.kind === 'location' && x.portal_key === k && x.confirmed_at);
    const firstChecked = m ? (checks ?? []).find((c: any) => Number(c.location_id) === Number(m.location_id)) : null;
    /* A location confirmed before an account was added — 6052 for the tub bills — is confirmed
       for everything but that account, and is offered for confirming again here. */
    const partial = Boolean(m) && billDocs.some((d) => d.locationKey === k
      && d.blockers.some((b) => /is not in the confirmed mapping/.test(b)));
    return { key: k, locationId: m ? Number(m.location_id) : null, name: m?.location_name ?? k, confirmed: Boolean(m) && !partial,
      partial, firstChecked: Boolean(firstChecked) };
  });
  /* A job that stopped answering (its heartbeat is over six minutes old; lib/rm-post-actions STALE_MS) is not
     running: the button comes back, and the next press marks it failed and starts again. It used to keep
     the page saying "Posting" for good. */
  const stalled = job?.status === 'running' && Boolean(job.heartbeat_at) && Date.now() - Date.parse(job.heartbeat_at) > 6 * 60 * 1000;
  const running = job?.status === 'running' && !stalled;
  const paused = !running && job?.message && /First post to .*check Bill #(\d+)/.exec(job.message);
  /* What stops posting, said on the step before anyone clicks (Dec 2026: four clicks in an hour each
     started a job that stopped within two seconds on "1 row(s) on the run still need a decision", and the
     page only said so in its history, so it looked as if nothing happened). The same check the posting
     job makes (postingGate), plus the rows themselves, so the step names what to fix. */
  const postBlockers = mode === 'actual' && !allPosted ? postingGate(full) : [];
  const postProblems: string[] = postBlockers.length ? ((result?.problems ?? []) as string[]) : [];
  /* The last try, when it stopped without posting everything: said on the step, not only in the history. */
  const lastStopped = !running && !paused && job?.status === 'failed' && job?.finished_at ? job : null;
  const s8ok = allPosted && allTie;
  add({
    key: 'post', n: stepN('post'), title: stepTitle('post'),
    ...withOverride('post', s8ok ? 'done' : running ? 'working' : mode !== 'actual' ? 'not_started' : 'needs_you',
      s8ok ? `Done: ${docs.length} posted and tied` : running ? `Portal working: posting ${job.done} of ${job.total || '…'}`
        : mode !== 'actual' ? 'Locked until the payroll is processed (Step 8)'
        : paused ? `Needs you: check Bill #${paused[1]} in Rent Manager, then continue` : 'Needs you',
      s8ok),
    purpose: 'The bills and the invoice charges go into Rent Manager, each in its own location, once.',
    why: 'Each document is claimed before it is sent, so nothing is posted twice; anything already there with the same payee, date and '
      + 'amount is refused; a closed period stops it with no override. After posting, each one is read back and tied line by line. '
      + 'A location’s first-ever post stops after one bill so you can look at it in Rent Manager before the rest go in.',
    did: [
      ...(job?.finished_at ? [{ text: `Last post: ${job.message}`, at: job.finished_at }] : []),
      { bill: true, text: `${docs.filter(isPosted).length} of ${docs.length} posted · bills ${money(sum(billDocs))} · invoices ${money(sum(chargeDocs))}${Math.abs(sum(billDocs) - sum(chargeDocs)) < 0.005 ? ' — they match' : ''}` },
    ],
    todo: [
      ...locs.filter((l) => !l.confirmed).map((l) => ({ key: `map:${l.key}`, tick: false,
        text: `${l.name}: Rent Manager mapping not confirmed — confirm it here.` })),
      /* A row's words can name one person's pay (a gas payment), so they are to-dos, which are
         masked for anyone without every pay figure; the page shows the count to them. */
      ...postProblems.map((t, n) => ({ key: `block:row:${n}`, tick: false, blocks: true, text: t,
        href: `${base}?step=figures` })),
      /* The rows are listed above, and each failing check is listed by name with its gap and what to
         do (the tie: to-dos added further down), so neither is said again as a bare count. */
      ...postBlockers.filter((t) => !/still need a decision|tie-out check/.test(t))
        .map((t, n) => ({ key: `block:gate:${n}`, tick: false, blocks: true, text: t, bill: true })),
    ],
    next: 'Put the general ledger into Rent Manager.',
    details: [{ label: 'Review the Rent Manager posting (every line)', href: `${base}/rent-manager` },
      { label: 'Rent Manager mapping', href: '/payroll/setup#rent-manager' }],
    gate: { ok: s8ok, reasons: s8ok ? [] : [allPosted ? 'Some do not tie' : 'Not everything is posted'] },
    /* Every reason posting would refuse, by name (the posting gate's bare counts — "2 tie-out check(s) fail" —
       are said here as the checks and rows themselves), the last try's failure until it is put right, and each
       posted document that does not read back the same. */
    issues: s8ok ? [] : mode !== 'actual' ? [{ key: 'post:locked', tone: 'wait' as const, text: 'Posting waits for the processed checks',
        detail: `The bills are posted from the final figures (Step ${stepN('process')}).`, fix: { label: `Go to Step ${stepN('process')}`, href: `${base}?step=process` } }]
      : [
        ...locs.filter((l) => !l.confirmed).map((l) => ({ key: `post:map:${l.key}`, tone: 'stop' as const,
          text: `${l.name}: the Rent Manager mapping is not confirmed`,
          detail: l.partial ? 'An account this run posts to was added after the mapping was confirmed.' : 'Its bills cannot post until the location, vendor and accounts are confirmed.',
          fix: { label: 'Confirm the mapping', href: `#rm-map-${l.key}` } })),
        ...postProblems.map((t, n) => ({ key: `post:row:${n}`, tone: 'stop' as const, text: 'A line on the run still needs a decision',
          detail: t, fix: problemFix(t, base) })),
        ...(postBlockers.some((t) => /tie-out check/.test(t)) ? ((result.checks ?? []) as any[]).filter((c) => c.ok === false).map((c, i) => checkIssue(c, {
          bill: true, ...(isTubCheck(c) ? { pay: ['contractor', 'rateValue'], plain: true } : {}),
          ...(/register gross against punch pay|^On-call marked at the register/.test(c.label) ? { pay: ['contractor'] } : {}),
          ...(Array.isArray(c.swap) ? { swap: c.swap } : {}), href: /^On-call marked at the register/.test(c.label) ? `${base}?step=register#working`
            : /register gross against punch pay/.test(c.label) ? `${base}?step=figures#who-to-check` : `${base}?details=bills&step=post#checks` }, i)) : []),
        ...postBlockers.filter((t) => !/still need a decision|tie-out check/.test(t)).map((t, n) => ({ key: `post:gate:${n}`, tone: 'stop' as const, bill: true,
          text: t.replace(/:.*$/s, '').replace(/\.$/, ''), detail: t.includes(':') ? t.slice(t.indexOf(':') + 1).trim() : undefined,
          fix: /file says/.test(t) ? { label: 'Open the commission file', href: `${base}?step=figures` } : { label: 'Pull from Fingercheck again', href: `${base}?step=start` } })),
        ...(stalled ? [{ key: 'post:stalled', tone: 'stop' as const, text: `Posting stopped answering, ${when(job.heartbeat_at)}`,
          /* Post again only when nothing else stops it: otherwise the button it points to is greyed out. */
          detail: postBlockers.length ? 'Anything it left half-done shows “Check Rent Manager again” on the documents. Put right what is listed here, then post again.'
            : 'Anything it left half-done shows “Check Rent Manager again” on the documents. Post again to carry on.',
          fix: postBlockers.length ? { label: 'Review the documents', href: `${base}?step=post&open=documents` } : { label: 'Post again', href: ACTION } }] : []),
        ...(lastStopped && !postBlockers.length ? [{ key: 'post:stopped', tone: 'stop' as const, bill: true,
          text: `The last post stopped, ${when(lastStopped.finished_at)}`, detail: String(lastStopped.message ?? ''),
          fix: /closed for|Reopen the period/i.test(String(lastStopped.message)) ? { label: 'Post again once the period is open', href: ACTION }
            : /already has bill|Was it imported/i.test(String(lastStopped.message)) ? { label: 'Review the documents', href: `${base}?step=post&open=documents` }
            : { label: 'Post again', href: ACTION } }] : []),
        ...(paused ? [{ key: 'post:paused', tone: 'stop' as const, text: `Check Bill #${paused[1]} in Rent Manager`,
          detail: 'A location’s first post stops after one bill so you can look at it before the rest go in.', fix: { label: 'I’ve checked it: continue', href: ACTION } }] : []),
        ...docs.filter((d) => isPosted(d) && ledger.get(d.key)?.tie_ok === false).map((d) => ({ key: `post:tie:${d.key}`, tone: 'stop' as const, bill: true,
          text: /could not (be )?read/.test(String(ledger.get(d.key)?.read_back?.diffs ?? ''))
            ? `${d.label} is posted but could not be read back from Rent Manager` : `${d.label} doesn’t read back the same from Rent Manager`,
          detail: String((ledger.get(d.key)?.read_back?.diffs ?? []).join('; ') || ledger.get(d.key)?.error || 'A line differs from what was posted.'),
          fix: { label: 'Review the document', href: `${base}?step=post&open=documents` } })),
      ],
    data: {
      job: job ? { ...job, ...(stalled ? { status: 'stalled' } : {}) } : null, blocked: postBlockers.length, lastStopped: lastStopped
        ? { message: lastStopped.message, at: lastStopped.finished_at } : null, paused: paused ? { billId: paused[1], locationName: /First post to (.*?):/.exec(job.message)?.[1] ?? null } : null,
      locs, overrides: (overrides ?? []).length,
      docs: [...billDocs, ...chargeDocs].map((d) => ({ key: d.key, kind: d.kind, label: d.label, location: d.locationName ?? d.locationKey,
        vendor: d.vendor?.name ?? null, vendorId: d.vendor?.id ?? null, lines: d.lines.length, amount: d.amount,
        overridden: d.lines.filter((l) => l.override).length,
        status: ledger.get(d.key)?.status ?? null, rmId: ledger.get(d.key)?.rm_id ?? null, tie: ledger.get(d.key)?.tie_ok ?? null })),
      bills: sum(billDocs), invoices: sum(chargeDocs),
    },
  });

  /* ---------- 10 · The general ledger in Rent Manager ---------- */
  /* The other half of putting the payroll into the books: the bills carry what the owners
     pay back, Fingercheck's ledger carries Nova's own cost. It once had no place on the run,
     and a fortnight was closed with it still sitting in Fingercheck; then it was a box to
     tick, which proved nothing. Now Rent Manager is read until every check is there. */
  const { data: glCodeRow } = await sb.from('payroll_settings').select('value').eq('key', 'fc_gl_code').maybeSingle();
  const glr: any = glRow?.result ?? null;
  const tie = glr?.tie ?? null;
  const glDemo = Boolean(opts.asOpen && state.demoGlAt);
  const glOk = glDemo || Boolean(tie?.ok);
  const glBad = ((tie?.checks ?? []) as any[]).filter((c) => !c.ok);
  const fcFile = Boolean(glRow?.fc_tried_at && !glRow?.fc_error);
  const glName = (id: unknown) => {
    const a = id == null ? null : glr?.accounts?.[String(id)];
    return a ? `${a.number} ${a.name}` : id == null ? 'no account' : `account #${id}`;
  };
  /* Rent Manager's times carry no zone and are New York's own. */
  const rmWhen = (s: string | null | undefined) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s ?? ''));
    if (!m) return '';
    const h = Number(m[4]);
    return `${usDay(`${m[1]}-${m[2]}-${m[3]}`)}, ${h % 12 || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
  };
  add({
    key: 'gl', n: stepN('gl'), title: stepTitle('gl'),
    ...withOverride('gl',
      glOk ? 'done' : mode !== 'actual' ? 'not_started' : !glRow ? 'working' : 'needs_you',
      glOk ? (glDemo ? 'Done (in the test run)' : `Done: all ${tie.checks.length} checks and the ACH are in Rent Manager and tie`)
        : mode !== 'actual' ? 'Locked until the payroll is processed (Step 8)'
        : !glRow ? 'Portal working: looking for it in Rent Manager'
        : !tie?.imported ? 'Needs you: import the general ledger into Rent Manager'
        : `Needs you: ${[glBad.length ? `${glBad.length} check${glBad.length === 1 ? '' : 's'} not tying` : '',
          tie.ach && !tie.ach.ok ? 'the ACH journal' : '', tie.twice?.length ? `${tie.twice.length} imported twice` : '']
          .filter(Boolean).join(', ')}`,
      glOk),
    purpose: 'Fingercheck’s general ledger goes into Nova South: Nova’s own side of the payroll, a journal for each check and one for the ACH.',
    why: 'The portal posts bills and charges only, so the ledger is still imported by hand. The portal hands you the file — '
      + 'Fingercheck’s own when its API gives it over, otherwise rebuilt from the checks with the accounts Fingercheck used on the '
      + 'last ledger — and reads Nova South every half hour until each check’s journal and the ACH are there and tie to the checks '
      + 'to the cent. A deduction or a department the last ledger did not have is flagged, never given an account by guesswork.',
    did: [
      ...(glRow ? [{ text: `Read Nova South’s journals for ${usDay(glr?.checkDate)}: `
        + (tie?.imported ? `${tie.checks.filter((c: any) => c.journalId).length} of ${tie.checks.length} checks found, `
          + `ACH ${tie.ach?.journalId ? 'found' : 'not found'}` : 'no payroll journals yet'), at: glRow.checked_at }] : []),
      ...(tie?.importedAt ? [{ text: `Imported into Rent Manager${glr?.importedByName ? ` by ${glr.importedByName}` : ''}, ${rmWhen(tie.importedAt)}` }] : []),
      ...(glr ? [{ text: glr.rebuilt?.learnedFrom
        ? `Rebuilt the ledger from the ${glr.checks} checks, with the accounts Fingercheck used on the ${usDay(glr.rebuilt.learnedFrom)} ledger`
        : 'Could not rebuild the ledger: there is no earlier one in Rent Manager to learn the accounts from',
        more: (glr.rebuilt?.gaps ?? []).length ? `Not covered: ${glr.rebuilt.gaps.join('; ')}` : undefined }] : []),
      ...(glRow?.fc_tried_at ? [{ text: fcFile ? 'Fingercheck handed over its own ledger file'
        : `Asked Fingercheck for its ledger file and it refused: ${glRow.fc_error}`, at: glRow.fc_tried_at }]
        : glRow && !glCodeRow?.value ? [{ text: 'Did not ask Fingercheck for its ledger file: its ledger code is not set' }] : []),
    ],
    todo: [],
    next: 'Pay the bills in Rent Manager.',
    details: [],
    gate: { ok: glOk, reasons: glOk ? [] : [mode !== 'actual' ? 'The payroll is not processed yet'
      : !tie?.imported ? 'The general ledger is not in Rent Manager yet' : 'Rent Manager does not tie to the checks'] },
    issues: glOk ? [] : mode !== 'actual' ? [{ key: 'gl:locked', tone: 'wait' as const, text: 'The general ledger comes once the payroll is processed',
        detail: `Fingercheck makes it at Step ${stepN('process')}.`, fix: { label: `Go to Step ${stepN('process')}`, href: `${base}?step=process` } }]
      : !glRow ? [{ key: 'gl:looking', tone: 'wait' as const, text: 'The portal has not looked in Rent Manager yet',
        detail: 'It looks every half hour once the payroll is processed.', fix: { label: 'Look now', href: ACTION } }]
      : [
        ...(!tie?.imported ? [{ key: 'gl:import', tone: 'stop' as const, text: 'The general ledger is not in Rent Manager yet',
          detail: `Import the file below into Nova South, then press “I’ve imported it”. Last looked ${when(glRow.checked_at)}.`,
          fix: { label: 'Get the file', href: '#gl-files' } }] : []),
        ...glBad.map((b: any, n: number) => ({ key: `gl:check:${n}`, tone: 'stop' as const, pay: ['gross', 'net'],
          text: `Check ${b.number ?? '?'} (${b.name ?? 'unknown'}) ${b.journalId ? 'doesn’t tie in Rent Manager' : 'is not in Rent Manager'}`,
          plain: `Check ${b.number ?? '?'} (${b.name ?? 'unknown'}) ${b.journalId ? 'doesn’t tie in Rent Manager' : 'is not in Rent Manager'}`,
          detail: b.why ? String(b.why) : undefined, plainDetail: b.journalId ? 'Its journal differs from the check. Correct the journal in Rent Manager.' : 'Import its journal.',
          fix: { label: 'See every check', href: DETAIL } })),
        ...(tie?.imported && tie.ach && !tie.ach.ok ? [{ key: 'gl:ach', tone: 'stop' as const, pay: ['net', 'erTax'],
          text: tie.ach.journalId ? 'The ACH journal doesn’t tie' : 'The ACH journal is not in Rent Manager',
          plain: tie.ach.journalId ? 'The ACH journal doesn’t tie' : 'The ACH journal is not in Rent Manager',
          detail: tie.ach.why ? String(tie.ach.why) : undefined, plainDetail: 'Correct it in Rent Manager, then look again.',
          fix: { label: 'See every check', href: DETAIL } }] : []),
        ...((tie?.twice ?? []) as any[]).map((t: any, n: number) => ({ key: `gl:twice:${n}`, tone: 'stop' as const,
          text: `Check ${t.number} (${t.name}) is imported twice`, detail: 'Delete the extra journal in Rent Manager, then look again.',
          fix: { label: 'Look again', href: ACTION } })),
        ...(!glCodeRow?.value ? [{ key: 'gl:code', tone: 'warn' as const, text: 'Fingercheck’s ledger code is not set',
          detail: 'Without it the portal cannot ask Fingercheck for its own ledger file, so it rebuilds one from the checks.',
          fix: { label: 'Set the code', href: '#gl-code' } }] : glRow?.fc_error ? [{ key: 'gl:fc', tone: 'warn' as const,
          text: 'Fingercheck refused its ledger file', detail: `${glRow.fc_error}. The portal’s rebuild below can be imported instead.`,
          fix: { label: 'Get the rebuilt file', href: '#gl-files' } }] : []),
      ],
    data: glRow || glDemo ? {
      checkedAt: glRow?.checked_at ?? null, checkDate: glr?.checkDate ?? null, demo: glDemo,
      imported: Boolean(tie?.imported), importedAt: tie?.importedAt ? rmWhen(tie.importedAt) : null, importedBy: glr?.importedByName ?? null,
      checks: (tie?.checks ?? []).length, bad: glBad, ach: tie?.ach ?? null, twice: tie?.twice ?? [],
      extra: tie?.extra ?? [], otherPeriod: glr?.otherPeriod ?? [],
      retirement: ((glr?.retirement ?? []) as any[]).map((x) => ({ ...x, accountName: glName(x.account) })),
      diffs: ((tie?.accounts ?? []) as any[]).filter((a) => Math.abs(a.diff) >= 0.01).map((a) => ({ ...a, accountName: glName(a.account) })),
      gaps: glr?.rebuilt?.gaps ?? [], learnedFrom: glr?.rebuilt?.learnedFrom ?? null, rebuilt: Boolean(glr?.rebuilt?.journals?.length),
      fix401k: Boolean((glr?.retirement ?? []).length && glr?.retirementLiability != null),
      retirementFixed: glr?.retirementFixed ?? null,
      notInService: glr?.notInService?.amount ? { ...glr.notInService, account: glName(glr.notInService.account ?? glr.withholding ?? null) } : null,
      fileCheck: glr?.fileCheck ? { ...glr.fileCheck, diffs: ((glr.fileCheck.diffs ?? []) as any[]).map((x) => ({ ...x, accountName: glName(x.account) })) } : null,
      fcFile: fcFile ? { name: glRow?.fc_file_name ?? null, type: glRow?.fc_file_type ?? null } : null,
      fcError: glRow?.fc_error ?? null, codeSet: Boolean(glCodeRow?.value),
    } : { checkedAt: null, codeSet: Boolean(glCodeRow?.value) },
  });
  /* ---------- 11 · Pay the bills ---------- */
  const pay = state.payments ?? {};
  /* Each location's usual bank, read by the watcher from the checks that paid its earlier bills. */
  const { data: bankRows } = await sb.from('payroll_settings').select('key, value').like('key', 'rm_bank:%');
  const banks = new Map<number, { name: string; bankId: number }>();
  for (const b of bankRows ?? []) {
    try { banks.set(Number(String(b.key).split(':')[1]), JSON.parse(b.value)); } catch { /* not one */ }
  }
  const postedBills = billDocs.filter(isPosted).map((d) => {
    const id = ledger.get(d.key)?.rm_id;
    const p = pay[id] ?? {};
    const bank = banks.get(Number(d.locationId)) ?? null;
    return { id, label: d.label, amount: d.amount, location: d.locationName, locationId: d.locationId, vendorId: d.vendor?.id ?? null,
      paid: Boolean(p.paid || p.manual), manual: p.manual ?? null, checkedAt: p.checked_at ?? null, allocated: p.allocated ?? null,
      bank: bank?.name ?? null };
  });
  const unpaid = postedBills.filter((b) => !b.paid);
  /* The watcher runs every two minutes but only reads the bills once an hour, so the step
     says when it last looked and when it will look again: "every few hours" read as "any
     minute now" and had someone waiting on it.
     There is no next look once they are all paid — the watcher stops reading then, and a
     time here would be a promise it is not keeping. */
  const lookedAt = state.paymentsCheckedAt ?? postedBills.find((b) => b.checkedAt)?.checkedAt ?? null;
  const nextLook = lookedAt && unpaid.length
    ? new Date(Date.parse(lookedAt) + PAYMENTS_EVERY_H * 3600 * 1000).toISOString() : null;
  add({
    key: 'pay', n: stepN('pay'), title: stepTitle('pay'),
    status: !postedBills.length ? 'not_started' : unpaid.length ? 'waiting' : 'done',
    statusText: !postedBills.length ? `Locked until the bills are posted (Step ${stepN('post')})`
      : unpaid.length ? `Payment pending: ${unpaid.length} of ${postedBills.length}`
        + `${nextLook ? ` · looking again ${when(nextLook)}` : ''}`
      : 'Done: all paid',
    purpose: 'You pay the bills in Rent Manager; the portal keeps track. This does not hold up closing the run.',
    why: `The portal re-reads each posted bill from Rent Manager ${PAYMENTS_EVERY_H === 1 ? 'every hour'
      : `every ${PAYMENTS_EVERY_H} hours`} while any is unpaid, and ticks it off once Rent Manager shows it fully `
      + 'allocated. Not every two minutes: that is how often the portal looks for the processed checks at Step 8, '
      + 'and these are reads against Rent Manager’s own rate limit that nothing is waiting on. Tick one by hand '
      + 'with a note if you would rather not wait at all.',
    did: [
      ...(lookedAt ? [{ text: `Read the bills in Rent Manager: ${postedBills.filter((b) => b.paid).length} of `
        + `${postedBills.length} paid`, at: lookedAt }] : []),
    ],
    todo: [],
    next: 'Close the run.',
    details: [],
    gate: { ok: true, reasons: [] },
    data: { bills: postedBills, lookedAt, nextLook, everyHours: PAYMENTS_EVERY_H },
  });

  /* A tie-out that fails — the bills against the invoices, a group against what it was worked
     out from — was shown only on the Bills tab, while the steps that hand the figures on read
     as if nothing were wrong. Each of them now leads with it, naming the gap and where it is.
     This says what the run's own checks say; it changes no gate and no figure. */
  const failedChecks = ((result.checks ?? []) as any[]).filter((c) => c.ok === false);
  if (failedChecks.length && !closed) {
    const gap = (c: any) => c.unit === 'hours' ? `${Math.abs(Number(c.difference ?? 0)).toFixed(2)} hours`
      : money(Math.abs(Number(c.difference ?? 0)));
    for (const s of steps.filter((x) => ['figures', 'tovi', 'post'].includes(x.key))) {
      s.data = { ...(s.data ?? {}), tieFail: failedChecks.map((c) => ({ label: c.label, gap: gap(c) })) };
      /* Rowan's tubs check is his pay against his jobs: its gap and its note ("Fingercheck pays
         812.40") are his pay, so it goes with contractor pay or setup rate values, said plainly
         without them. Every other check is bills against bills. */
      s.todo = [...failedChecks.map((c, i) => ({ key: `tie:${i}`, tick: false, tie: true, bill: true,
        ...(/register gross against punch pay|^On-call marked at the register/.test(c.label) ? { pay: ['contractor'] } : {}),
        ...(isTubCheck(c) ? { pay: ['contractor', 'rateValue'],
          plain: `${c.label}: does not tie. Find the gap before the figures go further.` } : {}),
        text: /register gross against punch pay|^On-call marked at the register/.test(c.label)
          /* The working for each person is on the register step: the link goes there, not to the
             Bills tab, which lists the check but cannot say what the gap is (owner, Nov 23 2026). */
          ? `${c.label}: out by ${gap(c)}${c.note ? ` (${c.note})` : ''}. ${!/register gross against punch pay/.test(c.label)
            ? `Open each person’s working on Step ${stepN('register')} to see what the gap is.`
            : s.key === 'figures' ? 'Walk through each person under “Who to check” below.'
            : `Walk through each person under “Who to check” on Step ${stepN('figures')}.`}`
          : `${c.label}: out by ${gap(c)}${c.note ? ` (${c.note})` : ''}. Find the gap before the figures go further.`,
        // The note's parts that say a field go with it (redactGuide says them without it).
        ...(Array.isArray(c.swap) ? { swap: c.swap } : {}),
        /* A contractor's gap, or their on-call against the checks, is followed on the register step, not the Bills tab. */
        href: /register gross against punch pay|^On-call marked at the register/.test(c.label)
          ? (!/register gross against punch pay/.test(c.label) ? `${base}?step=register#working`
            : s.key === 'figures' ? undefined : `${base}?step=figures`) : `${base}?details=bills&step=${s.key}#checks` })), ...s.todo];
      /* The same checks as problems with their fix; Step 9 names them itself, with what else stops posting. */
      if (s.key !== 'post' && s.status !== 'done') {
        const lines = s.todo.filter((t: any) => t.tie);
        s.issues = [...failedChecks.map((c, i) => checkIssue(c, lines[i], i)), ...(s.issues ?? []).filter((x) => !x.key.startsWith('tie:'))];
      }
    }
  }

  /* A run closed before the guided run kept no record of these decisions: say
     so, with what the data shows, rather than pretending they were made here. */
  if (closed) {
    for (const s of steps) {
      if (s.key === 'pay' || s.status === 'done' || s.status === 'skipped') continue;
      s.status = 'skipped';
      s.statusText = `Skipped: closed before the guided run (${s.statusText.replace(/^(Needs you|Not started|Waiting on someone|Portal working):?\s*/, '') || 'no record kept'})`;
    }
  }

  /* ---------- 12 · The wire to Fingercheck ---------- */
  /* Processing does not pay the direct deposits: Fingercheck waits for Nova's wire, usually sent the
     day after (owner, Nov 23 2026). It is the last step before closing (owner: "this should be the last
     item before close the run"), though it is due long before the bills are paid. Ticked by hand; until it is, the payroll watcher emails the notice
     list each business morning and afternoon from the day it is due (lib/payroll-wire). */
  const procDay = processedOn(state, mode === 'actual');
  const wireDue = wireDueOn(procDay);
  const wireItems = [...remWire, wireTick];
  const wireLeft = wireItems.filter((i) => !i.done).length;
  const wireOk = wireLeft === 0;
  const wireLate = Boolean(wireDue && !wireTick.done && todayNY() >= wireDue);
  const times = WIRE_SLOTS.map((x) => x.label).join(' and ');
  add({
    key: 'wire', n: stepN('wire'), title: stepTitle('wire'),
    ...(!wireOn && !wireTick.done
      ? { status: 'skipped' as StepStatus, statusText: `Skipped. ${WIRE_OFF_TEXT}` }
      : regular && procDay && procDay < WIRE_STEP_FROM && !wireOk
      ? { status: 'skipped' as StepStatus, statusText: 'Skipped: processed before this step was added' }
      : regular ? withOverride('wire',
      wireOk ? 'done' : procDay ? 'needs_you' : 'not_started',
      wireOk ? `Done: the wire was sent${wireTick.at ? ` ${when(wireTick.at)}` : ''}`
        : !procDay ? 'Locked until the payroll is processed (Step 8)'
        : wireTick.done ? `Needs you: ${wireLeft} reminder${wireLeft === 1 ? '' : 's'} left`
        : wireLate ? `Needs you: the wire was due ${usDay(wireDue)}; reminders go out at ${times} until it is ticked`
        : `Needs you: send it ${usDay(wireDue)}, the day after processing`,
      wireOk)
      : { status: 'skipped' as StepStatus, statusText: 'Skipped: the wire is followed on the regular payroll' }),
    purpose: 'Fingercheck pays the direct deposits only once Nova’s wire for them arrives. Send it the day after the payroll '
      + 'is processed, then tick it here.',
    why: `Processing the payroll in Fingercheck does not move the money. Until this is ticked, the notice list is emailed at ${times} `
      + 'every business day from the day after processing, so a wire is never forgotten and nobody is paid late.',
    did: [
      ...(procDay ? [{ text: `Processed in Fingercheck ${usDay(procDay)}; the wire is due ${usDay(wireDue)}` }] : []),
    ],
    todo: wireOn ? wireItems : [],
    groups: wireOn ? [{ key: 'wire', title: 'The wire', hint: wireDue ? `Due ${usDay(wireDue)}.` : 'Due the day after the payroll is processed.',
      items: wireItems, left: wireLeft }] : [],
    next: 'Close the run.',
    details: [],
    gate: { ok: wireOk || !wireOn, reasons: wireOk || !wireOn ? [] : [!procDay ? 'The payroll is not processed yet' : !wireTick.done ? 'The wire to Fingercheck is not ticked as sent'
      : `${wireLeft} reminder${wireLeft === 1 ? '' : 's'} not ticked`] },
    cta: wireOn && !wireOk && procDay ? { label: 'Tick the wire once it is sent', href: `${base}?step=wire` } : null,
    issues: wireOk || !wireOn || !regular ? [] : !procDay ? [{ key: 'wire:locked', tone: 'wait' as const,
        text: 'The wire is sent the day after the payroll is processed', detail: `Processing is Step ${stepN('process')}.`,
        fix: { label: `Go to Step ${stepN('process')}`, href: `${base}?step=process` } }]
      : [
        ...(!wireTick.done ? [{ key: 'wire:send', tone: wireLate ? 'stop' as const : 'warn' as const,
          text: wireLate ? `The wire to Fingercheck was due ${usDay(wireDue)}` : `Send the wire to Fingercheck by ${usDay(wireDue)}`,
          detail: `Direct deposits are paid only once it arrives. The notice list is emailed at ${times} until it is ticked.`,
          fix: { label: 'Tick it once it is sent', href: '#group-wire' } }] : []),
        ...(remWire.some((i) => !i.done) ? [{ key: 'wire:rem', tone: 'stop' as const,
          text: `${plural(remWire.filter((i) => !i.done).length, 'reminder')} not ticked`, detail: 'Tick each once it is done.',
          fix: { label: 'Open the list', href: '#group-wire' }, skip: 'item' as const }] : []),
      ],
    data: { processedOn: procDay, dueOn: wireDue, late: wireOn && wireLate, off: !wireOn },
  });

  /* Reminders set on any other step (owner, Nov 23 2026: "choose any step in the payroll process"):
     ticked there, and the step is not done until they are. Payroll Entry and the wire list theirs
     in their own checklists above. A closed run is left as it was closed. */
  const withReminders = (s: GuideStep) => {
    if (closed || s.key === 'entry' || s.key === 'wire') return;
    const its = remindersOn(s.key);
    if (!its.length) return;
    for (const it of its) {
      const t = ticks[it.key];
      if (t) { it.done = true; it.note = t.note ?? null; it.by = nameOf(t.by); it.at = t.at; }
    }
    const left = its.filter((i) => !i.done).length;
    s.groups = [...(s.groups ?? []), { key: 'reminders', title: 'Reminders', hint: 'Reminders on this step of the run. Tick each once it is done.',
      items: its, left }];
    // In their own group only: each step's to-do list already says its own work.
    if (!left) return;
    const words = `${left} reminder${left === 1 ? '' : 's'} to tick`;
    s.gate = { ok: false, reasons: [...s.gate.reasons, words] };
    s.issues = [...(s.issues ?? []), { key: 'reminders', tone: 'stop', text: `${plural(left, 'reminder')} on this step not ticked`,
      detail: its.filter((i) => !i.done).map((i) => i.text).slice(0, 3).join('; '), fix: { label: 'Open the reminders', href: '#group-reminders' }, skip: 'item' }];
    if (s.status === 'done' && !s.override) { s.status = 'needs_you'; s.statusText = `Needs you: ${words}`; }
  };
  for (const s of steps) withReminders(s);

  /* ---------- 13 · Close ---------- */
  const blocking = steps.filter((s) => s.key !== 'pay' && s.status !== 'done' && s.status !== 'skipped');
  const finalGate = mayFinalise(run, mode);
  /* The payroll is processed and the contribution still has not gone in: the run waits.
     (The general ledger is a step of its own, Step 10, so it holds closing like any step.) */
  const ctsLeft = !closed && mode === 'actual' && !ctsSubmit.done;
  add({
    key: 'close', n: stepN('close'), title: stepTitle('close'),
    status: closed ? 'done' : blocking.length ? 'not_started' : ctsLeft ? 'waiting' : 'needs_you',
    statusText: closed ? `Done: closed${state.autoClosed ? ' automatically' : ''} ${when(run.closed_at)}`
      : blocking.length ? `Locked until ${blocking.length} step${blocking.length === 1 ? ' is' : 's are'} done`
      : ctsLeft ? 'Waiting on the MyCTSavings contribution (tick it on Step 8)' : 'Needs you',
    purpose: 'Closing fixes the run’s figures. The next period’s run is already open.',
    why: 'A closed run keeps its figures however rates or settings change later. It can be re-opened from the details if needed. '
      + 'Once every step before this one is done or skipped, the bills paid included, the portal closes the run by itself and says so here.',
    did: closed ? [{ text: state.autoClosed ? 'Closed automatically: every step was done and nothing was outstanding' : 'Run closed', at: run.closed_at }] : [],
    todo: [...blocking.map((s) => ({ key: s.key, tick: false, text: `${s.n}. ${s.title}: ${s.statusText}` })),
      ...(ctsLeft ? [{ key: 'cts_submit_left', tick: false,
        text: `8. ${ctsSubmit.text} Tick it there once it is in.` }] : [])],
    next: 'The next run picks up from Step 1.',
    details: [],
    issues: closed ? [] : [
      ...blocking.map((b) => ({ key: `close:${b.key}`, tone: b.status === 'waiting' || b.status === 'working' ? 'wait' as const : 'stop' as const,
        text: `Step ${b.n}, ${b.title}, is not done`, detail: b.statusText.replace(/^(Needs you|Not started|Locked until|Waiting on|Portal working):?\s*/, (m) => (/Locked/.test(m) ? 'Waits until ' : m.startsWith('Waiting') ? 'Waiting on ' : ''))
          .replace(/^./, (c) => c.toUpperCase()),
        fix: { label: `Go to Step ${b.n}`, href: `${base}?step=${b.key}` } })),
      ...(!blocking.length && !finalGate.ok && finalGate.reason ? [{ key: 'close:final', tone: 'stop' as const, text: finalGate.reason,
        fix: { label: 'Pull from Fingercheck again', href: `${base}?step=start` } }] : []),
      ...(ctsLeft ? [{ key: 'close:cts', tone: 'stop' as const, text: 'This payroll’s MyCTSavings contribution is not submitted',
        detail: 'Submit it on MyCTSavings with the contribution file, then tick it on Step 8.',
        fix: { label: `Go to Step ${stepN('process')}`, href: `${base}?step=process` } }] : []),
    ],
    gate: { ok: !blocking.length && finalGate.ok && !ctsLeft,
      reasons: [...blocking.map((s) => `${s.title} not done`), ...(finalGate.ok ? [] : [finalGate.reason ?? '']),
        ...(ctsLeft ? ['This payroll’s MyCTSavings contribution has not been submitted'] : [])] },
    data: {
      summary: {
        figures: { total: main.total, charged: main.charged, remainder: main.remainder },
        tovi: tovi.approved_at ? { at: tovi.approved_at, label: tovi.approved_label ?? null, note: tovi.note ?? null } : null,
        overrides: steps.filter((s) => s.override).map((s) => ({ step: s.title, ...s.override })),
        rmIds: docs.filter(isPosted).filter((d) => d.kind === 'bill').map((d) => ({ label: d.label, id: ledger.get(d.key)?.rm_id })),
      },
    },
  });

  withReminders(steps[steps.length - 1]);

  /* The wire off (owner, Nov 24 2026: "make that step disappear when it is off not to clutter the payroll
     flow steps"): it leaves the list, and the steps after it move up a number. A wire already ticked on
     this run stays, so what was done is still shown. */
  const wireAt = steps.findIndex((s) => s.key === 'wire' && s.status === 'skipped');
  if (!wireOn && wireAt >= 0) {
    steps.splice(wireAt, 1);
    for (const s of steps.slice(wireAt)) s.n -= 1;
  }

  /* Every step not done says what holds it and what to do: anything a step did not name itself is said
     from its gate, with the step's one action (lib/payroll-issues fallbackIssues). A step done or skipped
     has nothing to say. */
  for (const s of steps) {
    if (s.status === 'done' || s.status === 'skipped' || closed) { s.issues = []; continue; }
    if (!(s.issues ?? []).length) s.issues = fallbackIssues(s);
    /* Less noise: the failing checks are listed one by one on Step 6, where they are put right, and named in
       one line on the steps that hand the figures on; the rows that need a decision are one line with how
       many; Close names the steps in the way in one line; a locked step says only what it waits for. */
    if (['tovi', 'process', 'post'].includes(s.key)) s.issues = groupChecks(s.issues!, `${base}?details=bills&step=figures#checks`);
    if (s.key === 'post') s.issues = groupSame(s.issues!, 'post:row:', (n) => `${n} lines on the run still need a decision`);
    if (s.key === 'close') {
      const ins = s.issues!.filter((i) => /^close:/.test(i.key) && !['close:cts', 'close:final'].includes(i.key));
      if (ins.length > 1) {
        const first = steps.find((x) => `close:${x.key}` === ins[0].key)!;
        s.issues = [{ key: 'close:steps', tone: ins.some((i) => i.tone === 'stop') ? 'stop' : 'wait',
          text: `${ins.length} steps before this one are not done`,
          detail: ins.map((i) => i.text.replace(/, is not done$/, '')).join('; '),
          fix: { label: `Go to Step ${first.n}`, href: `${base}?step=${first.key}` } }, ...s.issues!.filter((i) => !ins.includes(i))];
      }
    }
    Object.assign(s, onlyWaitsWhenLocked(s));
  }

  /* Where you are: the first step not done (paying the bills does not hold anything up). */
  const current = steps.find((s) => s.key !== 'pay' && s.status !== 'done' && s.status !== 'skipped')
    ?? steps.find((s) => s.status !== 'done' && s.status !== 'skipped') ?? steps[steps.length - 1];
  /* Every step that needs someone has one thing to do, and where. */
  for (const s of steps) {
    if (s.cta === undefined) s.cta = s.status === 'needs_you' ? { label: s.title, href: `${base}?step=${s.key}` } : null;
  }
  const missingCount = startMissing.length;
  const waitingOn = current.status === 'waiting' ? current.statusText.replace(/^Waiting on /, '')
    : current.status === 'working' ? 'the portal, which is working on it'
    : current.status === 'needs_you'
      ? (current.key === 'start' && missingCount ? `you, set up ${missingCount} thing${missingCount === 1 ? '' : 's'} (Step 1)`
        : `you, ${(current.cta?.label ?? current.title).replace(/^./, (c) => c.toLowerCase())} (Step ${current.n})`)
      : null;
  /* What the portal does on its own for this run and failed, said on every step until it comes right
     (owner, Dec 8 2026: "background work must never be silent"): a pull Fingercheck refused, the watcher's
     reads and emails (lib/payroll-notify jobOutcome), and punch changes Fingercheck did not take. */
  const background = closed ? [] : await timed('guide.background', backgroundIssues(sb, runId, base, lastPull, steps)).catch(() => []);

  /* Steps 1–3 do not wait on each other: say so when more than one of them needs you. */
  const early = steps.filter((s) => s.n <= 3 && s.status === 'needs_you');

  return {
    runId, closed, title: periodLabel(per), periodId: run.period_id ?? per.id ?? null, runType: run.run_type,
    header: { period: `${usDay(per.starts_on)} – ${usDay(per.ends_on)}`, checkDate, processBy,
      waitingOn, modeKey: mode, pulledAt: lastPull?.pulled_at ?? null,
      stillWaiting: ex?.pull?.stale ? (ex.stillOnClock ?? []).length : 0,
      parallel: early.length > 1 ? `Steps ${early.map((s) => s.n).join(', ')} can be done in any order.` : null,
      mode: mode === 'actual' ? 'final, from the processed checks'
        : fc?.previewSource === 'register' ? 'exact, from the Preview register (final once processed)'
        : fc ? 'estimate (exact after the Preview register is loaded)' : 'nothing pulled yet' },
    steps: steps.map((s) => ({ ...s, phase: phaseOf(s.key) })),
    phases: PHASES.map((p) => {
      const mine = steps.filter((s) => p.steps.includes(s.key));
      const wireGone = !mine.some((s) => s.key === 'wire');
      return { key: p.key, title: p.title, blurb: wireGone ? p.blurb.replace(', send the wire to Fingercheck,', ',') : p.blurb, status: phaseStatus(steps, p.steps),
        of: mine.length, done: mine.filter((s) => s.status === 'done' || s.status === 'skipped').length,
        first: mine[0]?.key ?? null, steps: mine.map((s) => s.key) };
    }),
    background,
    currentKey: current.key, currentPhase: phaseOf(current.key),
    history: (events ?? []).map((e: any) => ({ at: e.at, who: nameOf(e.user_id) ?? (e.user_id ? 'someone' : 'Portal'), text: e.text, step: e.step,
      // What a person typed into the entry, named by the action that wrote it (never leaves redactGuide).
      ...(Array.isArray(e.data?.typed) ? { typed: e.data.typed } : {}) })),
    version: await timed('guide.version', guideVersion(sb, runId)),
  };
}

/** Each background job's words: what failed, and where it is put right. */
const JOB_FIX: Record<string, (base: string, text: string) => { label: string; href: string }> = {
  wire_notice: (b, t) => (/notice list/.test(t) ? { label: 'Add to the notice list', href: '/payroll/setup#notices' } : { label: 'Go to the wire', href: `${b}?step=wire` }),
  checks_poll: (b) => ({ label: 'Pull again', href: `${b}?step=start` }),
  gl_check: (b) => ({ label: 'Look now', href: `${b}?step=gl` }),
  approver_changes: (b, t) => (/no address|nobody holds the Approver job/.test(t) ? { label: 'Choose the approver', href: '/users/permissions?tab=jobs' } : { label: 'See what changed', href: `${b}?step=process` }),
  auto_close: (b) => ({ label: 'Close the run', href: `${b}?step=close` }),
  reviewer_email: (b, t) => (/no reviewer address|nobody is the exception reviewer/.test(t) ? { label: 'Choose the exception reviewer', href: '/users/permissions?tab=jobs' } : { label: 'Send the list by hand', href: `${b}?step=review` }),
  payments_read: (b) => ({ label: 'Read Rent Manager now', href: `${b}?step=pay` }),
  banks_read: (b) => ({ label: 'Open the bills', href: `${b}?step=pay` }),
  stall_notice: (b, t) => (/notice list/.test(t) ? { label: 'Choose the Overseer', href: '/users/permissions?tab=jobs' } : { label: 'See the run’s history', href: b }),
  step_notice: (b, t) => (/notice list/.test(t) ? { label: 'Add to the notice list', href: '/payroll/setup#notices' } : { label: 'See the run’s history', href: b }),
  verify_fixes: (b) => ({ label: 'Pull again', href: `${b}?step=start` }),
  review_read: (b) => ({ label: 'Open the time-card review', href: `${b}/exceptions` }),
  review_notices: (b) => ({ label: 'Open the time-card review', href: `${b}/exceptions` }),
  approval_notice: (b, t) => (/notice list/.test(t) ? { label: 'Add to the notice list', href: '/payroll/setup#notices' } : { label: 'See the answer', href: `${b}?step=tovi` }),
};

async function backgroundIssues(sb: any, runId: string, base: string, lastPull: any, steps: GuideStep[]): Promise<RunIssue[]> {
  const out: RunIssue[] = [];
  if (lastPull && !lastPull.snapshot_id && (lastPull.errors ?? []).length) {
    out.push({ key: 'bg:pull', tone: 'stop', text: `The last pull from Fingercheck was not kept (${when(lastPull.pulled_at)})`,
      detail: `Fingercheck did not answer in full: ${(lastPull.errors as string[]).slice(0, 3).join('; ')}. The run stands on the pull before it.`,
      fix: { label: 'Pull again', href: `${base}?step=start` } });
  }
  const [{ data: evs }, { data: edits }] = await Promise.all([
    sb.from('payroll_run_events').select('at, step, kind, text, data').eq('run_id', runId).in('kind', ['job_failed', 'job_ok'])
      .order('at', { ascending: false }).limit(60),
    sb.from('payroll_punch_edits').select('employee_number, work_date, punch_id, action, status, verified, error, requested_at')
      .eq('run_id', runId).order('requested_at', { ascending: false }).limit(200),
  ]);
  const seen = new Set<string>();
  for (const e of (evs ?? []) as any[]) {
    const job = String(e.data?.job ?? '');
    if (!job || seen.has(job)) continue;
    seen.add(job);
    if (e.kind !== 'job_failed') continue;
    // The office's email about the approver's answer cannot come right later: it is said for three days.
    if (job === 'approval_notice' && Date.now() - Date.parse(e.at) > 3 * 86400000) continue;
    const st = steps.find((x) => x.key === e.step);
    if (st && st.status === 'skipped') continue;
    const text = String(e.text ?? '');
    // An email or a hint that did not go is worth a look; it holds nothing up.
    out.push({ key: `bg:${job}`, tone: ['approval_notice', 'banks_read', 'step_notice'].includes(job) ? 'warn' : 'stop',
      /* "What failed: why." or "What failed. Why." — the first part is the line, the rest what it concerns. */
      text: text.split(/:\s|\.\s/)[0].replace(/\.$/, ''),
      detail: `${text.slice(text.split(/:\s|\.\s/)[0].length).replace(/^[:.]\s*/, '')} ${when(e.at)}.`.replace(/^\s+/, '').replace(/^./, (c) => c.toUpperCase()),
      fix: (JOB_FIX[job] ?? ((b: string) => ({ label: st ? `Go to Step ${st.n}` : 'Open the run', href: st ? `${b}?step=${st.key}` : b })))(base, text) });
  }
  /* A punch change is put right by a later one on the same day's card that Fingercheck took and shows. */
  const fixed = new Set<string>();
  const bad: any[] = [];
  for (const p of (edits ?? []) as any[]) {
    const k = `${p.employee_number}|${p.work_date}`;
    if (p.status === 'done' && p.verified !== false) { fixed.add(k); continue; }
    if (fixed.has(k)) continue;
    /* Refused: until a later change on that day's card goes through. Taken but not seen on the card yet: for a
       day only, since Fingercheck usually shows it within minutes and nothing records when it does. */
    if (['failed', 'refused'].includes(p.status)
      || (p.status === 'done' && p.verified === false && Date.now() - Date.parse(p.requested_at) < 86400000)) bad.push(p);
  }
  if (bad.length) {
    const words = (p: any) => `employee ${p.employee_number}, ${usDay(p.work_date)}: ${p.status === 'done'
      ? 'Fingercheck took it but it does not show on the card yet' : String(p.error ?? 'Fingercheck did not take it')}`;
    out.push({ key: 'bg:punches', tone: 'stop',
      text: `${plural(bad.length, 'punch change')} from the time card did not reach Fingercheck`,
      detail: `${words(bad[0])}${bad.length > 1 ? `; and ${bad.length - 1} more` : ''}. Open the card again and make the change, or make it in Fingercheck.`,
      figures: bad.length > 1 ? bad.slice(0, 12).map(words) : undefined,
      fix: { label: 'Open the time-card review', href: `${base}/exceptions` } });
  }
  return out;
}

/**
 * The register against the processed checks: each bill and department, and
 * each difference explained from the check lines — pay the checks put in a
 * different department than the register's people were placed in.
 */
async function registerAgainstActual(sb: any, full: any, regRows: any[], totals: any) {
  const { ref, fc, period, adjustments, run } = full;
  const [{ data: est }, { data: latest }, { data: billRows }] = await Promise.all([
    sb.from('payroll_fc_snapshots').select('data').eq('id', fc.estimate.snapshotId).maybeSingle(),
    sb.from('payroll_fc_snapshots').select('details:data->check_details, employees:data->employees')
      .eq('run_id', run.id).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_employee_settings').select('employee_id, bill_as_position').not('bill_as_position', 'is', null),
  ]);
  if (!est) return null;
  const billAs = new Map<string, string>((billRows ?? []).map((b: any) => [String(b.employee_id), b.bill_as_position]));
  const data = applyBillAs(est.data ?? {}, billAs).data;
  const estInputs = { ...fc.estimate, mode: 'estimate', controls: {}, checks: [], unmatched: [], assumptions: [] } as any;
  const reg = inputsFromRegister(estInputs, data, { rows: regRows, totals },
    { managerNames: ((ref as any).managerAssignments ?? []).map((a: any) => a.manager), billAs });
  const regResult: any = computeRun(ref, run.run_type, period, reg.bySource, adjustments ?? []);
  const groups = (ref.groups as any[]).filter((g) => g.run_type === run.run_type && ['payroll', 'contractor'].includes(g.kind));
  const head = (res: any, k: string) => Number((res?.bills ?? []).find((b: any) => b.group === k && b.kind === 'H')?.amount ?? 0);
  const bills = groups.map((g) => ({ label: g.label, register: head(regResult, g.key), actual: head(full.result, g.key),
    diff: r2(head(full.result, g.key) - head(regResult, g.key)) }));

  /* Department by department, and the people behind each difference. */
  const regPeople = new Map<string, number>();
  for (const p of reg.people) regPeople.set(`${p.number}|${p.department}`, (regPeople.get(`${p.number}|${p.department}`) ?? 0) + p.gross + p.erTax);
  const actPeople = new Map<string, number>();
  for (const p of fc.people ?? []) actPeople.set(`${p.number}|${p.department}`, (actPeople.get(`${p.number}|${p.department}`) ?? 0) + p.gross + p.erTax);
  const empByNumber = new Map((((latest as any)?.employees ?? []) as any[]).map((e) => [String(e.EmployeeNumber), e]));
  const detailsOf = (number: string, dept: string) => {
    const e = empByNumber.get(number);
    if (!e) return '';
    const lines = (((latest as any)?.details ?? []) as any[]).filter((d) => String(d.EmployeeID) === String(e.EmployeeID)
      && d.RecordType === 'E' && String(d.CC1Code ?? '').trim() === dept);
    const by = new Map<string, { h: number; a: number; jobs: Set<string> }>();
    for (const d of lines) {
      const k = String(d.Code);
      const cur = by.get(k) ?? { h: 0, a: 0, jobs: new Set<string>() };
      cur.h += Number(d.Hours ?? 0); cur.a += Number(d.Amount ?? 0);
      if (d.JobCode) cur.jobs.add(String(d.JobCode));
      by.set(k, cur);
    }
    const name = (code: string) => isOnCallCode(code) ? 'on-call' : /^gas$/i.test(code) ? 'gas' : code === 'HO' ? 'holiday' : code;
    return [...by.entries()].map(([code, v]) => (v.h
      ? `${r2(v.h)} ${name(code)} hour${r2(v.h) === 1 ? '' : 's'}` : `flat ${name(code)} ${money(v.a)}`)
      + `${v.jobs.size ? ` on job ${[...v.jobs].slice(0, 3).join(', ')}` : ''}`).join('; ');
  };
  /**
   * Two lists, not one.
   *
   * Most of what the checks code differently from the register moves nothing: pay put on a
   * whole portfolio is spread over its properties, and pay in a place that is not billed
   * at all never reaches a bill. Those belong under their own heading — read together with
   * the differences they are not, they made a table of six zeroes look like six problems.
   */
  const explain: string[] = [];
  const noEffect: string[] = [];
  const keys = new Set([...regPeople.keys(), ...actPeople.keys()]);
  const byPerson = new Map<string, { dept: string; d: number }[]>();
  for (const k of keys) {
    const d = r2((actPeople.get(k) ?? 0) - (regPeople.get(k) ?? 0));
    if (Math.abs(d) < 0.01) continue;
    const [number, dept] = k.split('|');
    byPerson.set(number, [...(byPerson.get(number) ?? []), { dept, d }]);
  }
  /* Which location a job's unit is in, to say why the checks put the pay there. */
  /* A location's note is used as its name where it is one ("Carriage-Regency"). The note is typed,
     so the name is kept with the location's label beside it (`swap`): redactGuide says the label
     to anyone without all pay (ninth review). */
  const swap: { field: 'allPay'; text: string; without: string }[] = [];
  const unitPlace = (job: string) => {
    const u = (ref as any).units?.get?.(String(job).trim().toLowerCase());
    const loc = u ? (ref as any).propertyMap?.get?.(u.shortName)?.payrollLocation : null;
    const l = loc ? ((ref as any).locations ?? []).find((x: any) => x.key === loc) : null;
    if (!l) return loc ? String(loc) : null;
    const label = String(l.label ?? loc);
    if (!(l.note && !/^No /.test(l.note))) return label;
    const name = String(l.note);
    if (name !== label && !swap.some((x) => x.text === name)) swap.push({ field: 'allPay', text: name, without: label });
    return name;
  };
  const jobsOf = (number: string, dept: string) => {
    const e = empByNumber.get(number);
    return e ? [...new Set((((latest as any)?.details ?? []) as any[]).filter((d) => String(d.EmployeeID) === String(e.EmployeeID)
      && d.RecordType === 'E' && String(d.CC1Code ?? '').trim() === dept && d.JobCode).map((d) => String(d.JobCode)))] : [];
  };
  const billDiff = (place: string) => bills.find((b) => /payroll/i.test(b.label) && b.label.startsWith(place))?.diff ?? null;
  const across: { from: string; to: string; text: string; pay: number }[] = [];
  const within: Map<string, string[]> = new Map();
  for (const [number, moves] of byPerson) {
    const e = empByNumber.get(number);
    const who = e ? String(e.LastFirst).trim() : number;
    const gain = moves.filter((m) => m.d > 0), lose = moves.filter((m) => m.d < 0);
    if (gain.length && lose.length) {
      for (const g of gain) {
        const l = lose[0];
        const from = deptPlace(l.dept), to = deptPlace(g.dept);
        if (from === to) {
          within.set(to, [...(within.get(to) ?? []), `${who} (${detailsOf(number, g.dept) || 'pay'}; register ${l.dept})`]);
          continue;
        }
        const places = jobsOf(number, g.dept).map(unitPlace).filter(Boolean);
        across.push({ from, to, pay: g.d, text: `${who}, ${detailsOf(number, g.dept) || 'pay'}`
          + `${places.length ? ` (${places.every((p) => p === places[0]) ? `a ${places[0]} unit` : places.join(', ')})` : ''}` });
      }
    } else {
      for (const m of moves) {
        const place = deptPlace(m.dept);
        const onBill = billDiff(place);
        const text = `${who}: ${money(Math.abs(m.d))} ${m.d > 0 ? 'more' : 'less'} in ${place} on the checks `
          + `than on the register${detailsOf(number, m.dept) ? ` (${detailsOf(number, m.dept)})` : ''}`;
        // Only a place that has a bill, and whose bill actually moved, is a difference.
        if (onBill != null && Math.abs(onBill) >= 0.01) explain.push(`${text}.`);
        else noEffect.push(`${text} — nothing on ${place}’s bill changes.`);
      }
    }
  }
  /* A move between two locations is told at what it moved on the bills (pay,
     employer tax and the loads on top), when it is the only move into that bill. */
  for (const a of across) {
    const only = across.filter((x) => x.to === a.to).length === 1;
    const onBill = only ? billDiff(a.to) : null;
    explain.unshift(`${money(onBill ?? a.pay)} moved from ${a.from} to ${a.to}: ${a.text}.`
      + (onBill != null && Math.abs(onBill - a.pay) >= 0.01 ? ` (${money(a.pay)} of pay and employer tax; the rest is the fee and workers comp on it.)` : ''));
  }
  for (const [place, people] of within) {
    noEffect.push(`Within ${place}, pay coded to the whole of ${place} on the checks is spread over every ${place} property, `
      + `where the register had it in one group — ${people.join('; ')}.`);
  }
  return { bills, explain, noEffect, registerTotal: r2((totals?.gross ?? 0) + (totals?.erTax ?? 0)), swap };
}
