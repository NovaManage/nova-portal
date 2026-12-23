'use client';

/**
 * The guided payroll run: one workspace.
 *
 * The map of all thirteen steps stays beside the step in hand (the Flow template), so the
 * whole run is visible and any step is one click away. Each step says, in three lines,
 * what it is, why it exists and when it is done; what is still open on it is marked; how
 * to do it sits behind "Show me how"; and its foot carries the step's own action on the
 * right, the admin's "Skip this step" (with a reason) on the left. The work that used to
 * send you to other pages happens here: the time-card review and the tubs open under their
 * step, and the approval packet and the Rent Manager documents open in place, with a way
 * straight back to the step.
 *
 * `demo` makes it a test run: the same screens and the same buttons, writing only to a
 * sandbox. The page refreshes itself when anything it shows moves.
 */

import PanelLoading from './PanelLoading';
import GapAudit from './GapAudit';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRun } from '@/lib/useRun';
import { usePoll } from '@/lib/usePoll';
import { useCan } from '@/components/Session';
import { Hidden, WithHidden } from '@/components/Hidden';
import DownloadRefused from './DownloadRefused';
import {
  TextButton, Alert, Badge, Button, Card, CardBody, CardHead, Confirm, DataTable, Disclosure, Drawer, Field, FileDrop, Figures, Fold, Issues, Issue,
  LinkButton, Mark, Money, Page, Seg, PageHead, StepFoot, StepList, Timeline, fmtDate, fmtDateTime, fmtMoney,
  type Column, type MarkState, type StepItem,
} from '@/components/ui';
import { pullFromFingercheck, uploadPreviewRegister } from '@/lib/fingercheck-run-actions';
import { sendExceptionsForReview, setEmployeeSetting } from '@/lib/payroll-review-actions';
import { startPosting } from '@/lib/rm-post-actions';
import {
  confirmFigures, tickItem, approvalReceived, markProcessed, ackDifferences, overrideStep, clearOverride,
  continueAfterFirstBill, markBillPaid, closeGuidedRun, guideStamp, stepBills, proposeMapping, confirmMappingInStep,
  checkGlNow, setGlCode,
} from '@/lib/payroll-guide-actions';
import { acceptRegisterGap, markRegisterOnCall } from '@/lib/payroll-run-actions';
import { readPaymentsNow } from '@/lib/payroll-guide-actions';
import { sendApproverLink } from '@/lib/payroll-approval-actions';
import { addReminder } from '@/lib/payroll-reminder-actions';
import ReminderDrawer from '@/components/payroll/ReminderDrawer';
import { demoAct, startDemo } from '@/lib/payroll-demo-actions';
import { uploadCtsavingsExport, confirmCtsavingsMatches } from '@/lib/ctsavings-actions';
import { BillLines } from './rent-manager/RmPostView';
import Freshness from '@/components/payroll/Freshness';
import SchedulerLine from '@/components/payroll/SchedulerLine';
import { freshness } from '@/lib/payroll-freshness';
import type { SchedulerLook } from '@/lib/scheduler-health';

/* A figure taken out for this person (lib/permissions/redact) arrives as null: it says
   Hidden, never $0.00. */
const moneyOr = (v: number | null | undefined) => (v == null ? <Hidden /> : <Money value={v} />);
const sumOr = (xs: any[]) => (xs.some((x) => x.amount == null) ? null : xs.reduce((t: number, r: any) => t + r.amount, 0));

/**
 * Every action the guide can take — the real one, or pretended for a test run.
 *
 * The indirection is the safety: a test run holds `demo`, so every call it makes lands in
 * `demoAct`, which can only write that person's own sandbox row. There is no path from a
 * test run to Fingercheck, to Rent Manager, to the mailer or to the real run's state,
 * because the functions that do those things are not in the object it is handed.
 *
 * Reads are shared: looking at the bills or at a proposed mapping changes nothing.
 */
const nope = (what: string) =>
  Promise.resolve({ ok: false as const, error: `${what} is not part of the test run — everything else is.` });

const A = (demo: unknown) => demo ? {
  tickItem: (r: string, key: string, on: boolean, note: string | null) => demoAct(r, { kind: 'tick', key, on, note }),
  overrideStep: (r: string, step: string, reason: string) => demoAct(r, { kind: 'override', step, reason }),
  clearOverride: (r: string, step: string) => demoAct(r, { kind: 'clear_override', step }),
  pullFromFingercheck: (r: string) => demoAct(r, { kind: 'pull' }),
  sendExceptionsForReview: (r: string, _origin?: string, _test?: boolean) => demoAct(r, { kind: 'send_review' }),
  uploadCtsavingsExport: (r: string, _b?: string, _n?: string) => demoAct(r, { kind: 'upload_cts' }),
  uploadPreviewRegister: (r: string, _b?: string, _n?: string) => demoAct(r, { kind: 'upload_register' }),
  confirmFigures: (r: string) => demoAct(r, { kind: 'figures' }),
  sendApproverLink: (r: string) => demoAct(r, { kind: 'tovi_link' }),
  approvalReceived: (r: string, _at: string | null, note: string | null) => demoAct(r, { kind: 'tovi_approved', note }),
  markProcessed: (r: string) => demoAct(r, { kind: 'processed' }),
  ackDifferences: (r: string) => demoAct(r, { kind: 'ack_diffs' }),
  startPosting: (r: string, _k?: any) => demoAct(r, { kind: 'post_all' }),
  continueAfterFirstBill: (r: string, _b?: any, _n?: any) => demoAct(r, { kind: 'post_all' }),
  markBillPaid: (r: string, id: string, paid: boolean, note: string | null) =>
    demoAct(r, { kind: 'bill_paid', id, paid, note }),
  closeGuidedRun: (r: string) => demoAct(r, { kind: 'close' }),
  checkGlNow: (r: string) => demoAct(r, { kind: 'gl_check' }),
  setGlCode: (_r?: string, _c?: string) => nope('Setting Fingercheck’s ledger code'),
  confirmCtsavingsMatches: (_p?: any) => nope('Confirming a MyCTSavings match'),
  confirmMappingInStep: (_r?: string, _k?: string) => nope('Changing the Rent Manager mapping'),
  setEmployeeSetting: (_id?: string, _s?: any) => nope('Changing someone’s gas eligibility'),
} : {
  tickItem, overrideStep, clearOverride, pullFromFingercheck, sendExceptionsForReview,
  uploadCtsavingsExport, uploadPreviewRegister, confirmFigures, sendApproverLink, approvalReceived,
  markProcessed, ackDifferences, startPosting, continueAfterFirstBill, markBillPaid, closeGuidedRun,
  checkGlNow, setGlCode, confirmCtsavingsMatches, confirmMappingInStep, setEmployeeSetting,
};

const LABEL: Record<string, string> = {
  not_started: 'Not started', working: 'Portal working', needs_you: 'Needs you', waiting: 'Waiting on someone',
  done: 'Done', skipped: 'Skipped',
};
const TONE: Record<string, 'neutral' | 'info' | 'warn' | 'ok'> = {
  not_started: 'neutral', working: 'info', needs_you: 'warn', waiting: 'info', done: 'ok', skipped: 'neutral',
};
/** Where each step is done, so nobody has to ask which window to be in. */
const PLACE: Record<string, string> = {
  start: 'In the portal', review: 'In the portal', tubs: 'In the portal and Fingercheck', entry: 'In Fingercheck',
  register: 'From Fingercheck into the portal', figures: 'In the portal', tovi: 'With the approver', process: 'In Fingercheck',
  wire: 'At the bank',
  post: 'In Rent Manager', gl: 'In Rent Manager', pay: 'In Rent Manager', close: 'In the portal',
};
/** The short form for the step map: only the places outside the portal. */
const MAP_PLACE: Record<string, string> = { entry: 'Fingercheck', process: 'Fingercheck', wire: 'Bank', gl: 'Rent Manager', pay: 'Rent Manager' };
/** Each step's why, in one line. The long version stays behind "Show me how". */
const WHY: Record<string, string> = {
  start: 'The run needs this period’s time cards and a complete setup before anything can be worked out.',
  review: 'Odd punches fixed in Fingercheck now mean the checks, and the bills, come out right.',
  tubs: 'Each finished tub job and unit paint is paid in this run or left for the next, and billed to its owner.',
  entry: 'Pay entered by hand only reaches the checks if it is in Fingercheck before the register.',
  register: 'The Preview register is Fingercheck’s exact figures, before anything is processed.',
  figures: 'These are what each owner will be billed, and they have to match the register.',
  tovi: 'Nothing is processed until the approver has seen the figures and approved them.',
  process: 'Processing in Fingercheck fixes everyone’s pay; the portal then reads the final checks.',
  wire: 'Fingercheck pays the direct deposits only once Nova’s wire for them arrives, the day after processing.',
  post: 'Owners are billed, and Nova’s invoices recorded, from the final figures.',
  gl: 'The payroll itself is recorded in Rent Manager’s books from Fingercheck’s export.',
  pay: 'Each location pays its bill from its own bank account.',
  close: 'Closing locks the run and keeps everything that was read, changed and done.',
};
/** What "done" means for each step, in one line. */
const DONE_WHEN: Record<string, string> = {
  start: 'Fingercheck has been read for this period and setup has nothing missing.',
  review: 'every exception is answered and checked, and the run sign-off is in.',
  tubs: 'every finished tub job and unit paint is included, left for the next run, or marked paid already.',
  entry: 'every Payroll Entry item is ticked, the MyCTSavings upload included.',
  register: 'the Preview register is loaded and adds up to its own totals.',
  figures: 'the back-charges match the register and you have confirmed them.',
  tovi: 'the approver approves.',
  process: 'the portal finds the processed checks in Fingercheck.',
  wire: 'the wire is ticked as sent. Until then the notice list is emailed each business morning and afternoon.',
  post: 'every bill and invoice is posted to Rent Manager.',
  gl: 'the general ledger entry is recorded in Rent Manager.',
  pay: 'each location’s bill is marked paid here.',
  close: 'you close the run.',
};
/** Which steps keep a table or an audit trail behind a button, and what that button says. */
const DETAIL_LABEL: Record<string, string> = {
  start: 'Set gas eligibility',
  figures: 'See every bill line',
  process: 'The checks against the register',
  post: 'The documents to post',
  gl: 'Every check against Rent Manager',
  pay: 'Every bill, in full',
  close: 'The run in one place',
};

/** Whole days from today to a date, in New York. Negative is in the past. */
const daysTo = (d: string | null | undefined) => {
  if (!d) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  return Math.round((Date.parse(`${d.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
};
const day = (d: string | null | undefined) => (d ? fmtDate(d.slice(0, 10)) : null);
const locked = (s: any) => /^Locked/i.test(s.statusText ?? '');

/** The step map's mark for a step: done, the run's current step, blocked, locked, needs you, or not yet. */
function markOf(s: any, currentKey: string): MarkState {
  if (s.status === 'done' || s.status === 'skipped') return 'done';
  /* A tie-out failure is marked once, on the step where it is dealt with (Step 6), not on every step it holds up. */
  if (s.key === 'figures' && s.data?.tieFail?.length > 0) return 'blocked';
  if (s.key === currentKey) return 'now';
  if (locked(s)) return 'locked';
  if (s.status === 'needs_you') return 'attention';
  return 'todo';
}
/** The time-card step's tag: its open exceptions (lib/payroll-review-counts, the overview's number),
    or the people still to confirm once none are open. Never the two added into one number. */
const reviewTag = (s: any) => {
  if (s.key !== 'review') return undefined;
  const open = Number(s.data?.counts?.open ?? 0), rows = Number(s.data?.rowsLeft ?? 0);
  return open ? `${open} open` : rows ? `${rows} to confirm` : undefined;
};
function tagOf(s: any): string | undefined {
  if (s.status === 'skipped') return 'Skipped';
  if (s.key === 'figures' && s.data?.tieFail?.length > 0) return 'Doesn’t match';
  if (reviewTag(s)) return reviewTag(s);
  if (s.status === 'waiting') return 'Waiting';
  if (s.status === 'working') return 'Working';
  if (s.status !== 'done' && MAP_PLACE[s.key]) return MAP_PLACE[s.key];
  return undefined;
}

/** The steps whose own work the server reads and shows under them (./page panelKey). */
const PANEL_STEPS = new Set(['review', 'tubs']);

export default function RunGuide({ guide, scheduler = null, startStep = null, demo = null, panel = null, open = null }:
  { guide: any; scheduler?: SchedulerLook | null; startStep?: string | null;
    demo?: { log: any[]; startedAt: string } | null;
    /** The step's own work, read on the server: the time-card review, the tubs, the packet, the documents. */
    panel?: { key: string; open: string | null; title?: string; node: React.ReactNode } | null;
    /** A sub-view opened in place (`?open=`): the packet, the documents to post. */
    open?: string | null }) {
  const router = useRouter();
  const { run: act, busy } = useRun();
  /* A test run is editable however the real run stands: that is what there is to try. */
  const mayEdit = useCan('payroll.runs', 'edit');
  const canEdit = demo ? true : mayEdit && !guide.closed;
  /* The steps that are permissions of their own: each lever shows only to whoever holds it.
     Every hook is called on every render, so the combinations are worked out after. */
  const glCodeP = useCan('payroll.set_gl_code', 'allow');
  const settingsP = useCan('payroll.manage_settings', 'allow');
  const markPaidP = useCan('payroll.mark_bill_paid', 'allow');
  const can = {
    pull: useCan('payroll.pull_fingercheck', 'allow'),
    skip: useCan('payroll.skip_step', 'allow'),
    test: useCan('payroll.test_runs', 'allow'),
    ctsavings: useCan('payroll.confirm_ctsavings', 'allow'),
    sendReview: useCan('payroll.send_for_review', 'allow'),
    mapRm: useCan('payroll.map_rm', 'allow'),
    postRm: useCan('payroll.post_rm', 'allow'),
    // Fingercheck's ledger code is kept in payroll settings, so it takes both.
    glCode: glCodeP && settingsP,
    markPaid: mayEdit && markPaidP,
    settings: settingsP,
    approval: useCan('payroll.send_for_approval', 'allow'),
    close: useCan('payroll.close_run', 'allow'),
  };
  const base = `/payroll/runs/${guide.runId}`;
  const steps = guide.steps as any[];
  const valid = (k: string | null | undefined) => Boolean(k && steps.some((s) => s.key === k));
  /* Back from anywhere lands on the step in the address; otherwise on the first step not done. */
  const [sel, setSel] = useState<string>(valid(startStep) ? startStep! : guide.currentKey);
  useEffect(() => { if (valid(startStep)) setSel(startStep!); }, [startStep]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The address of a step (and, optionally, a sub-view opened in place), the test run kept. */
  const hrefOf = (key: string, o?: string | null) => (demo && o
    /* A test run never opens the real run's parts inside it: they have their own pages. */
    ? `${base}/${o === 'packet' ? 'packet' : 'rent-manager'}`
    : `${base}?step=${key}${o ? `&open=${o}` : ''}${demo ? '&demo=1' : ''}`);
  /* The step is in the address so its own work (read on the server) comes with it, and Back works. */
  const go = (key: string) => { setSel(key); router.replace(hrefOf(key), { scroll: false }); };

  const [override, setOverride] = useState<string | null>(null);
  const [detail, setDetail] = useState(false);
  const [how, setHow] = useState(false);
  const firstCurrent = useRef(guide.currentKey);
  useEffect(() => {
    // Follow the run forward when a step is done, but not on the first render after Back.
    if (guide.currentKey !== firstCurrent.current) { firstCurrent.current = guide.currentKey; go(guide.currentKey); }
  }, [guide.currentKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDetail(false); setHow(false); }, [sel]);

  /* Refresh from the database: quickly while the portal is working, otherwise every half minute. */
  const busyPortal = steps.some((s: any) => s.status === 'working');
  /* Asked through usePoll: one question at a time, none while the tab is hidden, slower when the
     server is slow. And no new refresh while one is still loading: the page's own version only
     moves once a refresh lands, so a slow refresh used to be asked for again every 5 seconds, each
     one working the whole run out on the server (Nov 24 2026: twenty a minute from one tab). An
     empty stamp (someone who may not read the run's history) is no change. */
  const [refreshing, startRefresh] = useTransition();
  const refreshingRef = useRef(false);
  refreshingRef.current = refreshing;
  usePoll(async () => {
    if (refreshingRef.current) return;
    const v = await guideStamp(guide.runId);
    if (v && v !== guide.version && !refreshingRef.current) startRefresh(() => router.refresh());
  }, busyPortal ? 5000 : 30000, true, [guide.runId, guide.version]);

  const i = Math.max(0, steps.findIndex((s: any) => s.key === sel));
  const step = steps[i];
  const phase = guide.phases.find((p: any) => p.steps.includes(step.key)) ?? guide.phases[0];
  const left = daysTo(guide.header.processBy);
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const current = steps.find((s) => s.key === guide.currentKey);
  const nextStep = steps[i + 1] ?? null;
  const stepOpen = !['done', 'skipped'].includes(step.status);
  const stillOpen: string[] = stepOpen && !step.gate.ok ? step.gate.reasons.filter(Boolean) : [];
  /* "Is this on me?" first: what is on the person looking, and who the run waits on, since when. */
  const lastMove = (guide.history ?? []).reduce((m: string | null, h: any) => (!m || (h.at && h.at > m) ? h.at : m), null);
  const onMe = !guide.closed && current?.status === 'needs_you' ? current : null;
  const waitingOn = !guide.closed && !onMe ? (guide.header.waitingOn as string | null) : null;

  /**
   * A link the guide gives, kept inside this workspace: the sub-pages that used to be pages of
   * their own open under (or in place of) their step, and a setup page knows its way back here.
   */
  const inRun = (href: string | null | undefined, from: string = step.key): string | null => {
    if (!href) return null;
    const [path, hash] = href.split('#');
    const h = hash ? `#${hash}` : '';
    if (demo && [`${base}/exceptions`, `${base}/tubs`, `${base}/paint`].includes(path)) return href;
    /* The time-card review is worked on its own page: Step 2 only sums it up, so a link to it opening
       Step 2 again went nowhere (owner, Nov 23 2026). It goes to the page, with the way back here. */
    if (path === `${base}/packet`) return hrefOf('tovi', 'packet');
    if (path === `${base}/rent-manager`) return hrefOf('post', 'documents');
    if (path.startsWith('/payroll/setup') || path.startsWith(`${base}/`) && !path.includes('?')) {
      const sep = path.includes('?') ? '&' : '?';
      return `${path}${sep}back=${encodeURIComponent(hrefOf(from))}${h}`;
    }
    return href;
  };

  const skip = canEdit && can.skip && !['pay', 'close'].includes(step.key) ? (step.override
    ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => act(() => A(demo).clearOverride(guide.runId, step.key))}>Undo the skip</Button>
    : stepOpen ? <Button variant="ghost" size="sm" onClick={() => setOverride(step.key)}>Skip this step</Button> : null) : null;

  const mapPhases = guide.phases.map((p: any) => ({
    title: `${p.title}\u00a0· ${p.done}/${p.of}`,
    steps: steps.filter((s) => p.steps.includes(s.key)).map((s): StepItem => ({
      key: s.key, n: s.n, label: s.title, state: markOf(s, guide.currentKey), tag: tagOf(s),
      // The step in view stays marked while its details are open beside it.
      current: s.key === sel, onClick: () => go(s.key),
    })),
  }));

  const subView = open && panel?.open === open ? panel : null;
  /* A step with work of its own read on the server (the time-card review, the tubs), clicked and
     not answered yet: its place is held and named, never a stand-in button that then vanishes. */
  const panelHere = panel?.key === step.key && !panel.open;
  const panelComing = !demo && !panelHere && !open && PANEL_STEPS.has(step.key);

  return (
    <Page template="flow">
      <PageHead
        crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: guide.header.period }]}
        title={<>Contractors &amp; payroll, {guide.header.period}</>}
        badge={<>{demo && <Badge tone="info">Test run</Badge>}<Badge tone={guide.closed ? 'neutral' : 'ok'}>{guide.closed ? 'Closed' : 'Open'}</Badge></>}
        lede={guide.closed ? 'This run is closed. Everything that was read, changed and done is kept with it.'
          : <>{doneCount} of {steps.length} steps done&nbsp;· figures: {guide.header.mode}</>}
        value={guide.closed ? undefined : left == null ? undefined : left === 0 ? 'Today' : String(Math.abs(left))}
        term={guide.closed ? undefined : left == null ? 'Process date not set'
          : left === 0 ? `Due today, ${day(guide.header.processBy)}`
          : left < 0 ? `${Math.abs(left) === 1 ? 'day' : 'days'} past the process date, ${day(guide.header.processBy)}`
          : `${left === 1 ? 'day' : 'days'} to process, by ${day(guide.header.processBy)}`}
        /* Reminders are in reach from every step (owner, Nov 23 2026: "always accessible at any step"). */
        actions={<>
          <ReminderBar guide={guide} act={act} busy={busy} demo={demo} base={base} step={sel} at={sel} />
          <LinkButton size="sm" href={`${base}?details=import&step=${sel}`}>Every figure behind the run</LinkButton>
        </>}
      />

      {demo && (
        <Alert tone="info" title="Test run">
          Every button works. Nothing here touches real data — no Fingercheck pull, no Rent Manager write, no email,
          and the real run is untouched. Started {fmtDateTime(demo.startedAt)}.
          <div className="n-row n-mt-4">
            <Button size="sm" disabled={busy} onClick={() => act(() => startDemo(guide.runId))}>Start again at Step 1</Button>
            <LinkButton size="sm" variant="ghost" href={base}>Leave the test run</LinkButton>
          </div>
        </Alert>
      )}

      {(onMe || waitingOn) && (
        <Card><CardBody>
          <ul className="n-marks">
            {onMe && (
              <li><Mark state="attention" /><span>On you: <strong>Step {onMe.n}, {onMe.title}</strong></span>
                {onMe.key !== sel || open ? <TextButton arrow onClick={() => go(onMe.key)}>Go to it</TextButton> : <span />}</li>
            )}
            {waitingOn && (
              <li><Mark state="todo" /><span>Waiting on <strong>{waitingOn}</strong>{lastMove ? ` since ${fmtDateTime(lastMove)}` : ''}</span><span /></li>
            )}
          </ul>
        </CardBody></Card>
      )}

      <DownloadRefused />

      {/* What the portal could not do on its own (a pull refused, an email that did not go, a post that stopped
          answering), on every step until it comes right. */}
      {!guide.closed && (guide.background ?? []).length > 0 && (
        <Issues title="The portal could not finish something on its own">
          {(guide.background as any[]).map((i) => (
            <Issue key={i.key} tone={i.tone} what={<WithHidden text={i.text} />} item={i.detail ? <WithHidden text={i.detail} /> : null}
              fix={i.fix ? { label: i.fix.label, href: inRun(i.fix.href, sel) ?? i.fix.href } : null}
              figures={Array.isArray(i.figures) && i.figures.length ? <ul>{i.figures.map((f: string) => <li key={f}><WithHidden text={f} /></li>)}</ul> : undefined} />
          ))}
        </Issues>
      )}

      {!guide.closed && (
        <div className="n-row">
          {guide.header.pulledAt && (
            <Freshness at={guide.header.pulledAt} runId={guide.runId} canRefresh={can.pull && !demo} waiting={guide.header.stillWaiting ?? 0} />
          )}
          {/* Beside the time cards, because it is the reason they can stop arriving. */}
          <SchedulerLine look={scheduler} />
        </div>
      )}

      {guide.closed && !demo && can.test && (
        <Alert tone="neutral" title="This fortnight is finished.">
          Walk it through as a test run: the same steps on these figures, changing nothing.{' '}
          <TextButton disabled={busy}
            onClick={async () => { const r = await act(() => startDemo(guide.runId)); if (r.ok) router.push(`${base}?demo=1`); }}>
            Start a test run</TextButton>
        </Alert>
      )}

      <div className="n-flow">
        <div className="n-flow-map n-stack">
          <StepList phases={mapPhases} label="The run’s steps" />
          {/* How many steps are done is said once, in the page head (PAY-20). */}
        </div>

        <div className="n-flow-main">
          {subView ? (
            <>
              {/* A sub-view opened in place: the step it belongs to is one click back. */}
              <div className="n-row between">
                <LinkButton size="sm" variant="ghost" href={hrefOf(step.key)}>&larr; Back to Step {step.n}: {step.title}</LinkButton>
              </div>
              <div key={`open-${open}`} className="n-stack">{subView.node}</div>
            </>
          ) : (
            <>
              {step.changed && <Alert tone="warn" title="Changed"><WithHidden text={step.changed} /></Alert>}
              {step.override && (
                <Alert tone="warn" title={`Skipped by ${step.override.by ?? 'an admin'}, ${fmtDateTime(step.override.at)}`}>
                  “<WithHidden text={step.override.reason} />”</Alert>
              )}

              <Card aria-labelledby="step-title">
                <CardBody>
                  <div className="n-stack">
                    {/* The step's name leads; where it stands and where it happens sit on the line under it. */}
                    <div className="n-stack tight">
                      <h2 id="step-title" className="n-h2">{step.title}</h2>
                      <div className="n-row">
                        <span className="n-sub">Step {step.n} of {steps.length}&nbsp;· {phase.title}&nbsp;· {PLACE[step.key] ?? 'In the portal'}</span>
                        <Badge tone={TONE[step.status] ?? 'neutral'}>{LABEL[step.status] ?? step.status}</Badge>
                        {step.key === 'figures' && step.data?.tieFail?.length > 0 && <Badge tone="stop">Doesn’t match</Badge>}
                      </div>
                      <p className="n-measure n-m0">{WHY[step.key] ?? step.purpose}</p>
                      <p className="n-sub n-measure n-m0"><strong className="n-strong">Done when</strong> {DONE_WHEN[step.key] ?? 'its check passes.'}</p>
                    </div>
                    {stepOpen && step.key !== 'pay' && (
                      <StepIssues step={step} reasons={stillOpen} inRun={inRun} openDetail={() => setDetail(true)}
                        canSkip={Boolean(skip && !step.override)} />
                    )}
                    {!stepOpen && (
                      <ul className="n-marks"><li><Mark state="done" /><span><WithHidden text={step.statusText.replace(/^Done:?\s*/, '') || 'Done'} /></span><span /></li></ul>
                    )}
                    <div className="n-row">
                      <TextButton onClick={() => setHow(true)}>Show me how</TextButton>
                      {DETAIL_LABEL[step.key] && <Button size="sm" onClick={() => setDetail(true)}>{DETAIL_LABEL[step.key]}</Button>}
                    </div>

                    {step.key === 'figures' && step.data?.rows?.length > 0 && (
                      <Figures label="The back-charges" items={[
                        { label: 'Back-charged', value: <Money value={step.data.charged} /> },
                        { label: 'Nova’s remainder', value: <Money value={step.data.remainder} /> },
                        { label: 'Total payroll', value: <Money value={step.data.total} /> },
                      ]} />
                    )}

                    <StepWork step={step} guide={guide} act={act} busy={busy} canEdit={canEdit} can={can} base={base}
                      demo={demo} inRun={inRun} hrefOf={hrefOf} left={skip} onNext={nextStep ? () => go(nextStep.key) : null}
                      openDetail={() => setDetail(true)} hasPanel={panelHere || panelComing} />
                  </div>
                </CardBody>
              </Card>

              {/* The step's own work, read on the server: the time-card review, the tubs. */}
              {panelHere && <div key={`panel-${step.key}`} className="n-stack">{panel.node}</div>}
              {panelComing && <PanelLoading step={step.key} />}

              {/* What comes after this, and what unlocks it: never a "now what?". */}
              {nextStep && (
                <Card><CardBody>
                  <div className="n-row between">
                    <div className="n-row">
                      <Mark state={markOf(nextStep, guide.currentKey)}>{['todo', 'now'].includes(markOf(nextStep, guide.currentKey)) ? nextStep.n : undefined}</Mark>
                      <div>
                        <div className="n-strong">Next: {nextStep.title}</div>
                        <div className="n-sub">{nextStep.status === 'done' ? 'Done'
                          : locked(nextStep) ? <WithHidden text={nextStep.statusText.replace(/^Locked until\s*/i, 'Unlocks when ')} />
                          : <WithHidden text={nextStep.statusText} />}</div>
                      </div>
                    </div>
                    <Button size="sm" onClick={() => go(nextStep.key)}>Go to Step {nextStep.n} &rarr;</Button>
                  </div>
                </CardBody></Card>
              )}
              {/* Said once: the "On you" line at the top already names the step the run is at. */}
              {current && current.key !== step.key && !guide.closed && !onMe && (
                <p className="n-sub n-m0">The run itself is at{' '}
                  <TextButton onClick={() => go(current.key)}>Step {current.n}: {current.title}</TextButton>.</p>
              )}

              <History items={demo ? [...(demo.log ?? [])].reverse() : guide.history} demo={Boolean(demo)} />
            </>
          )}
        </div>
      </div>

      {detail && (
        <Drawer wide title={DETAIL_LABEL[step.key] ?? step.title} context={`Step ${step.n} of ${steps.length}\u00a0· ${step.title}`}
          onClose={() => setDetail(false)}>
          <StepDetail step={step} guide={guide} act={act} busy={busy} canEdit={canEdit} can={can} base={base} demo={demo}
            hrefOf={hrefOf} />
        </Drawer>
      )}
      {how && (
        <Drawer title="How this step works" context={`Step ${step.n} of ${steps.length}\u00a0· ${step.title}`} onClose={() => setHow(false)}>
          <div className="n-stack">
            <div className="n-stack tight"><h3 className="n-h3">Why this step exists</h3><p className="n-m0">{step.why}</p></div>
            {step.purpose && <div className="n-stack tight"><h3 className="n-h3">What to do</h3><p className="n-m0">{step.purpose}</p></div>}
            {step.did.length > 0 && (
              <div className="n-stack tight">
                <h3 className="n-h3">What the portal did</h3>
                <Timeline items={step.did.map((x: any) => ({
                  when: x.at ? fmtDateTime(x.at) : '',
                  what: <><WithHidden text={x.text} />{x.more && <div className="n-sub"><WithHidden text={x.more} /></div>}</>,
                }))} />
              </div>
            )}
            <div className="n-stack tight"><h3 className="n-h3">After this</h3><p className="n-m0">{step.next}</p></div>
            {step.details.length > 0 && (
              <div className="n-stack tight">
                <h3 className="n-h3">Elsewhere</h3>
                <ul className="n-stack tight n-bullets">
                  {step.details.map((x: any) => (
                    <li key={x.href}>{x.href.startsWith('http')
                      ? <a href={x.href} target="_blank" rel="noreferrer">{x.label} ↗</a>
                      : <Link href={inRun(x.href) ?? x.href}>{x.label}</Link>}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Drawer>
      )}
      {override && (
        <OverrideDialog step={steps.find((s: any) => s.key === override)} busy={busy}
          onClose={() => setOverride(null)}
          onSave={async (reason) => { const r = await act(() => A(demo).overrideStep(guide.runId, override, reason)); if (r.ok) setOverride(null); }} />
      )}
    </Page>
  );
}

function History({ items, demo }: { items: any[]; demo: boolean }) {
  return (
    <Fold title={demo ? 'What you did in the test run' : 'What has happened on this run'}
      summary={items.length ? `${items.length} ${items.length === 1 ? 'entry' : 'entries'}` : 'Nothing yet'}>
      {items.length === 0
        ? <p className="n-sub n-m0">Nothing recorded yet.</p>
        : <Timeline items={items.map((h: any) => ({ when: fmtDateTime(h.at), what: <WithHidden text={h.text} />, who: h.who }))} />}
    </Fold>
  );
}

function OverrideDialog({ step, busy, onClose, onSave }: { step: any; busy: boolean; onClose: () => void;
  onSave: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Drawer title={`Skip “${step.title}”`} context={`Step ${step.n}`} onClose={onClose}
      note="Your reason is kept with the run, in its history and on the overview."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={reason.trim().length < 5} busy={busy} onClick={() => onSave(reason)}>Skip it, with this reason</Button>
      </>}>
      <p className="n-m0">What is not done: <WithHidden text={step.gate.reasons.join('; ') || step.statusText} />.</p>
      <Field label="Why are you skipping this?" htmlFor="skip-why" hint="If the figures change, the step asks again.">
        <textarea id="skip-why" className="n-textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Drawer>
  );
}

/**
 * The step's to-dos.
 *
 * `max` keeps the card short: a step with eleven things to do is still a short card with
 * "Show all eleven" under it. Whatever is not done comes first, so the ones hidden are the
 * ones already dealt with.
 */
function Todo({ step, guide, act, busy, canEdit, checkable, items, title, overlay, demo, max, inRun }: any) {
  const [all, setAll] = useState(false);
  const list = items ?? step.todo;
  if (!list.length) return null;
  const ordered = max ? [...list].sort((a: any, b: any) => Number(Boolean(a.done)) - Number(Boolean(b.done))) : list;
  const shown = max && !all ? ordered.slice(0, max) : ordered;
  const hidden = ordered.length - shown.length;
  return (
    <div className="n-stack tight">
      {title !== false && <h3 className="n-h3">{title ?? (checkable ? 'Checklist' : step.key === 'figures' ? 'Worth a look' : 'To do')}</h3>}
      <ul className="n-marks">
        {shown.map((t: any) => <TodoLine key={t.key} t={t} guide={guide} act={act} busy={busy} canEdit={canEdit} demo={demo}
          checkable={checkable && t.tick !== false} overlay={overlay} inRun={inRun} />)}
      </ul>
      {hidden > 0 && (
        <TextButton onClick={() => setAll(true)}>
          Show all {ordered.length}{ordered.filter((t: any) => t.done).length ? ` (${hidden} already done)` : ''}</TextButton>
      )}
      {all && max && ordered.length > max && <TextButton onClick={() => setAll(false)}>Show fewer</TextButton>}
    </div>
  );
}

/**
 * One checklist line: a tick, the words, and — kept out of the way until wanted —
 * "Skip…", which needs a note saying why.
 */
function TodoLine({ t, guide, act, busy, canEdit, checkable, overlay, demo, inRun }: any) {
  const [skipping, setSkipping] = useState(false);
  const [note, setNote] = useState('');
  /* The tick shows the moment it is clicked; the server's answer takes over once it agrees.
     Inside a group the state is the group's, so its count moves with the tick. */
  const [own, setOwn] = useState<boolean | null>(null);
  const mine: boolean | null = overlay ? (overlay.get(t.key) ?? null) : own;
  const setMine = (v: boolean | null) => (overlay ? overlay.set(t.key, v) : setOwn(v));
  useEffect(() => { if (!overlay && own !== null && Boolean(t.done) === own) setOwn(null); }, [t.done, own, overlay]);
  const done = mine ?? Boolean(t.done);
  const tick = (on: boolean, why: string | null) => act(() => A(demo).tickItem(guide.runId, t.key, on, why), true,
    { optimistic: () => { setMine(on); return () => setMine(null); } });
  const href = inRun ? inRun(t.href) : t.href;
  const text = href ? <Link href={href}><WithHidden text={t.text} /></Link> : <WithHidden text={t.text} />;
  return (
    <li className={done ? 'done' : undefined}>
      {checkable
        ? <input type="checkbox" className="n-check" checked={done} disabled={!canEdit} aria-label={done ? 'Untick' : 'Tick as done'}
            onChange={(e) => tick(e.target.checked, null)} />
        : <Mark state={done ? 'done' : t.tie ? 'blocked' : t.blocks ? 'attention' : 'todo'} />}
      <span>
        {text}
        {t.done && (t.note || t.by) && (
          <span className="n-sub"> — {t.note ? <>skipped: <WithHidden text={t.note} /></> : 'done'}{t.by ? `, ${t.by}` : ''}{t.at ? ` ${fmtDateTime(t.at)}` : ''}</span>
        )}
        {skipping && (
          <span className="n-row n-mt-4">
            <input autoFocus className="n-input" value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Why skip it (required)" aria-label="Why skip it" />
            <Button size="sm" disabled={!note.trim()} busy={busy}
              onClick={async () => { const r = await tick(true, note); if (r.ok) { setSkipping(false); setNote(''); } }}>Skip</Button>
            <TextButton onClick={() => setSkipping(false)}>Cancel</TextButton>
          </span>
        )}
      </span>
      {checkable && !done && canEdit && !skipping
        ? <TextButton onClick={() => { setSkipping(true); setNote(''); }}
            title="Not doing this one? Skip it with a note saying why">Skip…</TextButton>
        : <span />}
    </li>
  );
}

/**
 * What holds the step, each with its one fix (lib/payroll-issues; owner, Dec 8 2026: "a simple error and fix").
 * A fix on the step itself (`#…`) takes you to it: the step's own button, its details, or the part of the card
 * it is done in. Where the step can be skipped, the list ends by saying so once.
 */
function StepIssues({ step, reasons, inRun, openDetail, canSkip }: { step: any; reasons: string[];
  inRun: (h: string | null | undefined) => string | null; openDetail: () => void; canSkip: boolean }) {
  /* A step cut down for this person (a part not shared) says only why, from its gate. */
  const list: any[] = (step.issues ?? []).length ? step.issues
    : reasons.map((r, n) => ({ key: `r${n}`, tone: 'stop', text: r, fix: null }));
  if (!list.length) return null;
  const go = (href: string) => {
    if (href === '#detail') { openDetail(); return; }
    const el = document.getElementById(href.slice(1));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el instanceof HTMLDetailsElement) el.open = true;
    (el.querySelector<HTMLElement>('summary, button:not([disabled]), a, input') ?? el).focus({ preventScroll: true });
  };
  const fixOf = (f: any) => !f ? null
    : String(f.href).startsWith('#') ? { label: f.label, onClick: () => go(String(f.href)) }
    : /^https?:/.test(String(f.href)) ? { label: f.label, href: f.href, external: true }
    : { label: f.label, href: inRun(f.href) ?? f.href };
  const blocking = list.filter((i) => i.tone !== 'wait').length;
  return (
    <Issues title={blocking ? `What stops this step${blocking > 1 ? ` (${blocking})` : ''}` : 'Waiting'}
      label="What stops this step"
      foot={canSkip && blocking ? 'Can’t put it right now? Skip this step with a reason (below, on the left).' : null}>
      {list.map((i) => (
        <Issue key={i.key} tone={i.tone} what={<WithHidden text={i.text} />}
          item={i.detail ? <WithHidden text={i.detail} /> : null} fix={fixOf(i.fix)}
          skip={i.skip === 'item' ? 'Each can be ticked off as skipped, with a note saying why.' : undefined}
          figures={Array.isArray(i.figures) && i.figures.length
            ? <ul>{i.figures.map((f: string) => <li key={f}><WithHidden text={f} /></li>)}</ul> : undefined} />
      ))}
    </Issues>
  );
}

/** Step 4's to-dos, by where each is done: each group folds, counts, and is done on its own. */
function Groups({ step, guide, act, busy, canEdit, can, demo, inRun }: any) {
  const [confirming, setConfirming] = useState(false);
  /* Ticks shown before the server confirms them, so each group's count moves at once. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const serverDone = new Map<string, boolean>((step.groups ?? []).flatMap((g: any) => g.items.map((i: any) => [i.key, Boolean(i.done)])));
  useEffect(() => {
    setTicks((m) => Object.fromEntries(Object.entries(m).filter(([k, v]) => serverDone.get(k) !== v)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.groups]);
  const overlay = {
    get: (k: string) => ticks[k],
    set: (k: string, v: boolean | null) => setTicks((m) => { const n = { ...m }; if (v === null) delete n[k]; else n[k] = v; return n; }),
  };
  const leftOf = (g: any) => g.left + g.items.reduce((d: number, i: any) =>
    ticks[i.key] === undefined || ticks[i.key] === Boolean(i.done) ? d : d + (ticks[i.key] ? -1 : 1), 0);
  return (
    <div className="n-stack">
      {(step.groups ?? []).map((g: any) => { const left = leftOf(g); return (
        <div key={g.key} id={`group-${g.key}`} tabIndex={-1}><Fold flat title={g.title} open={left > 0 ? true : undefined}
          summary={left ? <Badge tone="warn">{left} to do</Badge> : <Badge tone="ok">Done</Badge>}>
          {g.hint && <p className="n-sub n-m0">{g.hint}</p>}
          <Todo step={step} items={g.items} title={false} guide={guide} act={act} busy={busy} canEdit={canEdit} demo={demo}
            checkable overlay={overlay} inRun={inRun} />
          {g.key === 'portal' && (step.data?.ctsConfirm ?? []).length > 0 && (
            <div className="n-row">
              <span className="n-sub">Faster: upload a fresh MyCTSavings export. Once its External Payroll IDs are filled in, these match by themselves.</span>
              {canEdit && can.ctsavings && <Button size="sm" onClick={() => setConfirming(true)}>Confirm all {step.data.ctsConfirm.length}…</Button>}
            </div>
          )}
        </Fold></div>
      ); })}
      {confirming && <ConfirmMatches list={step.data.ctsConfirm} busy={busy} onClose={() => setConfirming(false)}
        onSave={async (pairs: any[]) => { const r = await act(() => A(demo).confirmCtsavingsMatches(pairs)); if (r.ok) setConfirming(false); }} />}
    </div>
  );
}

/**
 * In the run's head, at every step: add a reminder — for this run only, every run, or runs chosen — without
 * leaving the run, and the way to the full list on Payroll setup (owner, Nov 23 2026).
 */
function ReminderBar({ guide, act, busy, demo, base, step, at }: any) {
  const mayAdd = useCan('payroll.setup.emails', 'edit');
  const [adding, setAdding] = useState(false);
  if (demo || guide.closed) return null;
  const manage = `/payroll/setup?back=${encodeURIComponent(`${base}?step=${at ?? step}`)}#reminders`;
  return (
    <>
      {mayAdd && <Button size="sm" onClick={() => setAdding(true)}>Add a reminder</Button>}
      <LinkButton size="sm" variant="ghost" href={manage}>Manage reminders</LinkButton>
      {adding && guide.periodId && (
        <ReminderDrawer reminder={null} busy={busy} onClose={() => setAdding(false)} defaultStep={step}
          thisRun={{ periodId: guide.periodId, runType: guide.runType === 'commission' ? 'commission' : 'regular', label: guide.title }}
          onSave={async (v) => { const r = await act(() => addReminder({ ...v, stepKey: v.stepKey ?? step })); if (r.ok) setAdding(false); }} />
      )}
    </>
  );
}

/** The name matches to confirm, each pre-ticked and each can be unticked. */
function ConfirmMatches({ list, busy, onClose, onSave }: any) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(list.map((m: any) => [m.participantId, true])));
  const chosen = list.filter((m: any) => on[m.participantId]);
  return (
    <Drawer title={`Confirm ${list.length} MyCTSavings match${list.length === 1 ? '' : 'es'}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!chosen.length} busy={busy}
          onClick={() => onSave(chosen.map((m: any) => ({ participantId: m.participantId, employeeId: m.proposal.id })))}>
          Confirm {chosen.length}</Button></>}>
      <p className="n-m0">Each is proposed because exactly one Fingercheck employee has the same last and first name.
        Untick any that are not the same person.</p>
      <ul className="n-marks">
        {list.map((m: any) => (
          <li key={m.participantId}>
            <input type="checkbox" className="n-check" id={`m-${m.participantId}`} checked={Boolean(on[m.participantId])}
              onChange={(e) => setOn({ ...on, [m.participantId]: e.target.checked })} />
            <label htmlFor={`m-${m.participantId}`}><strong>{m.name}</strong> ({m.status}) = {m.proposal.name}</label><span />
          </li>
        ))}
      </ul>
    </Drawer>
  );
}

/** Step 1: gas eligibility for each person paid gas, set right here. */
function GasInline({ people, act, busy, canEdit, demo }: any) {
  /* An answer shows at once; the row leaves the list when the page catches up. */
  const [chosen, setChosen] = useState<Record<string, 'yes' | 'no'>>({});
  if (!people?.length) return <p className="n-sub n-m0">Everyone paid gas this period has their eligibility set.</p>;
  const left = people.filter((p: any) => !chosen[p.id]).length;
  const answer = (id: string, v: 'yes' | 'no') => act(() => A(demo).setEmployeeSetting(id, { gasEligible: v }), true, {
    optimistic: () => { setChosen((c) => ({ ...c, [id]: v })); return () => setChosen((c) => { const n = { ...c }; delete n[id]; return n; }); } });
  return (
    <div className="n-stack">
      <div className="n-row"><h3 className="n-h3">Gas eligibility</h3><Badge tone={left ? 'warn' : 'ok'}>{left ? `${left} to set` : 'All set'}</Badge></div>
      <p className="n-sub n-m0">Paid gas this period, with no eligibility set. Only you can set this; the reviewer only confirms Yes/No per run.</p>
      <ul className="n-marks">
        {people.map((p: any) => (
          <li key={p.id} className={chosen[p.id] ? 'done' : undefined}>
            <Mark state={chosen[p.id] ? 'done' : 'todo'} />
            <span><strong>{p.name}</strong> — may get gas?</span>
            {canEdit ? (
              <Seg label={`Gas for ${p.name}`} disabled={busy} value={chosen[p.id] as 'yes' | 'no' | undefined}
                onChange={(k) => answer(p.id, k)}
                items={[{ key: 'yes', label: 'Yes', title: 'Eligible for gas' }, { key: 'no', label: 'No', title: 'Not eligible: the gas lines are to be removed' }]} />
            ) : <span />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* --------------------------------------------------- what each step asks of you */

/** One line of where a step stands: its mark, what it is, one line under it, and a state. */
function Row({ done, title, line, badge }: { done?: boolean; title: React.ReactNode; line?: React.ReactNode; badge?: React.ReactNode }) {
  return (
    <li className={done ? 'done' : undefined}>
      <Mark state={done ? 'done' : 'todo'} />
      <span><span className="n-strong">{title}</span>{line && <div className="n-sub">{line}</div>}</span>
      {badge ?? <span />}
    </li>
  );
}

/**
 * The step's work: the few things to do in the card, and its foot with the step's real
 * action on the right. Anything that is a table, an audit trail or a figure to pore over
 * belongs in `StepDetail`, behind the step's own button.
 */
function StepWork({ step, guide, act, busy, canEdit, can, base, demo, inRun, hrefOf, left, onNext, openDetail, hasPanel }: any) {
  const d = step.data ?? {};
  const [approve, setApprove] = useState(false);
  const [paidFor, setPaidFor] = useState<any>(null);
  const [checkNote, setCheckNote] = useState('');
  const [ask, setAsk] = useState<null | { title: string; body: React.ReactNode; label: string; run: () => Promise<any> }>(null);
  const staleSend = freshness(guide.header.pulledAt)?.blocked ?? null;
  const sendReady = Boolean(d.exact && (d.approverEmail || demo));
  const T = (p: any) => <Todo step={step} guide={guide} act={act} busy={busy} canEdit={canEdit} demo={demo} inRun={inRun} {...p} />;
  /* A link the step offers that only comes back to this very step is not an action. */
  const cta = step.cta && !String(step.cta.href).endsWith(`?step=${step.key}`) ? step.cta : null;
  const ctaLink = cta ? <LinkButton variant="primary" href={inRun(cta.href) ?? cta.href}>{cta.label}</LinkButton> : null;
  const next = onNext ? <Button onClick={onNext}>Next step &rarr;</Button> : null;

  let body: React.ReactNode = null;
  let action: React.ReactNode = null;
  let reason: React.ReactNode = null;

  switch (step.key) {
    case 'start':
      body = <>
        {/* The item the step's main button fixes is said once: the button names it and goes there, so its
            line keeps only what is wrong ("Not confirmed for …"), with no second link to the same place. */}
        {/* Each setup item missing is a problem above, with where it is set. */}
        {canEdit && can.pull && !demo && (
          <div><Button size="sm" disabled={busy} onClick={() => act(() => A(demo).pullFromFingercheck(guide.runId))}>Pull from Fingercheck now</Button></div>
        )}
      </>;
      action = ctaLink ?? ((d.gasPeople ?? []).length > 0 && stepOpenOf(step)
        ? <Button variant="primary" onClick={openDetail}>Set gas eligibility ({d.gasPeople.length})</Button> : next);
      break;

    case 'review': {
      /* What goes in the email: only what is with the reviewer (never the office's own items). */
      const toSend = Number(d.counts?.withReviewer ?? 0);
      const sendable = canEdit && can.sendReview && toSend > 0 && !d.waitingOnReviewer;
      body = <>
        {T({ items: step.todo.filter((t: any) => String(t.key).startsWith('rc:')), title: 'Changes the reviewer asked for', max: 4 })}
        {sendable && canEdit && (
          <div><Button size="sm" disabled={busy}
            onClick={() => act(() => A(demo).sendExceptionsForReview(guide.runId, window.location.origin, true))}>Send a test to me</Button></div>
        )}
        {/* In a test run the review is the real run's, on its own page: nothing here writes to it. */}
        {!hasPanel && <div><LinkButton size="sm" href={demo ? `${base}/exceptions` : inRun(`${base}/exceptions`) ?? `${base}/exceptions`}>Open the time-card review</LinkButton></div>}
      </>;
      if (sendable) {
        action = <Button variant="primary" disabled={(!d.reviewEmail && !demo) || Boolean(staleSend) || busy}
          onClick={() => setAsk({ title: 'Send to the reviewer?', label: `Send ${d.counts.withReviewer} item${d.counts.withReviewer === 1 ? '' : 's'} for review`,
            body: <p className="n-m0">An email goes{d.reviewEmail ? <> to <strong>{d.reviewEmail}</strong></> : ''} with the {toSend} open
              item{toSend === 1 ? '' : 's'} for the reviewer and a link to the review page. The reviewer sees no pay, rates or amounts.</p>,
            run: () => act(() => A(demo).sendExceptionsForReview(guide.runId, window.location.origin, false)) })}>Send the list now</Button>;
        reason = !d.reviewEmail ? 'Choose the exception reviewer on Permissions › Jobs first.' : staleSend;
      } else action = next;
      break;
    }

    case 'tubs': {
      /* Where the tubs stand; the jobs themselves, with their photos, are on the tubs page, as the
         time-card review is on its own. The step is done by itself once every job is decided. */
      if (!step.data) { action = next; break; }
      const t = d.totals;
      body = <>
        <ul className="n-marks">
          <Row done={d.readAfter} title="Read from AppWork"
            line={!d.connected ? 'AppWork is not connected.' : !d.readAt ? 'Not read yet for this run.'
              : `Last read ${fmtDateTime(d.readAt)}.${d.readAfter ? '' : ` Jobs finished up to ${day(d.endsOn)} come in on the morning reads.`}`}
            badge={<Badge tone={d.readAfter ? 'ok' : d.readAt ? 'info' : 'warn'}>{d.readAfter ? 'Whole period' : d.readAt ? 'Up to date' : 'Not read'}</Badge>} />
          <Row done={Boolean(d.readAt && !t.waiting)} title="Every job decided"
            line={`${t.included} in this run${t.waiting ? `\u00a0· ${t.waiting} to decide` : ''}${t.billedByHand ? `\u00a0· ${t.billedByHand} already billed by hand` : ''}`}
            badge={<Badge tone={t.waiting ? 'warn' : 'ok'}>{t.waiting ? `${t.waiting} to decide` : 'All decided'}</Badge>} />
          <Row done={step.status === 'done'} title="His pay and the owners’ tub bills"
            line={<>{moneyOr(t.pay)} to type in at Payroll Entry (Step 4)&nbsp;· {moneyOr(t.bill)} billed to the owners</>}
            badge={<Badge>{t.included} job{t.included === 1 ? '' : 's'}</Badge>} />
        </ul>
        {d.error && !(step.issues ?? []).length && <Alert tone="warn" title="The last read of AppWork failed">{d.error}</Alert>}
        {(() => {
          /* The unit paints have their own page and their own button (owner, Dec 8 2026), beside the tubs'. */
          const p = d.paint, tubsLeft = t.waiting > 0, paintLeft = Boolean(p?.waiting);
          const href = (x: string) => (demo ? `${base}/${x}` : inRun(`${base}/${x}`) ?? `${base}/${x}`);
          return <>
            {p && <ul className="n-marks">
              <Row done={!p.waiting} title="The unit paints"
                line={<>{p.included} in this run{p.waiting ? <>&nbsp;· {p.waiting} to decide</> : null}&nbsp;· {moneyOr(p.bill)} billed to the owners
                  {p.outside ? <>&nbsp;· {p.outside} paid outside the portal already</> : null}</>}
                badge={<Badge tone={p.waiting ? 'warn' : 'ok'}>{p.waiting ? `${p.waiting} to decide` : 'All decided'}</Badge>} />
            </ul>}
            <div className="n-row">
              <LinkButton size="sm" variant={step.status !== 'done' && (tubsLeft || !paintLeft) ? 'primary' : undefined} href={href('tubs')}>
                {tubsLeft ? 'Go through the tub jobs' : 'Open the tub jobs'} &rarr;</LinkButton>
              {p && <LinkButton size="sm" variant={step.status !== 'done' && paintLeft && !tubsLeft ? 'primary' : undefined} href={href('paint')}>
                {paintLeft ? 'Go through the unit paints' : 'Open the unit paints'} &rarr;</LinkButton>}
            </div>
          </>;
        })()}
      </>;
      action = next;
      break;
    }

    case 'entry':
      /* Three places to be in at once — Fingercheck, MyCTSavings, the portal — so the checklist is
         right here, by place, with the MyCTSavings export to upload. */
      body = <>
        <EntryUpload step={step} guide={guide} act={act} busy={busy} canEdit={canEdit} demo={demo} />
        <Groups step={step} guide={guide} act={act} busy={busy} canEdit={canEdit} can={can} demo={demo} inRun={inRun} />
      </>;
      action = canEdit
        ? <a className="n-btn primary" href="https://app.fingercheck.com" target="_blank" rel="noreferrer">Open Fingercheck: Payroll → Run Payroll ↗</a>
        : next;
      reason = canEdit && !d.ctsUpload ? 'The MyCTSavings export is still needed.' : null;
      if (cta && / first \(Step \d+\)$/.test(cta.label)) { action = ctaLink; reason = null; }
      break;

    case 'register':
      body = <>
        {/* No register, or one from before a sign-off change: said above as a problem, with the drop box as its fix. */}
        {!d.register && T({ title: false, max: 4 })}
        {(d.working ?? []).length > 0 && (
          <div id="working" className="n-stack tight">
            {/* One person opens by itself; several stay folded under their one-line totals. */}
            {(d.working ?? []).map((w: any) => <div key={w.number} id={`working-${w.number}`} tabIndex={-1}><ContractorWorking w={w} open={(d.working ?? []).length === 1}
              period={d.period} onPull={canEdit && can.pull && !demo ? () => act(() => A(demo).pullFromFingercheck(guide.runId)) : undefined}
              /* Marking is the real run's: a test run has no register of its own to mark. */
              canMark={canEdit && !demo && Boolean(d.canMark)} busy={busy}
              onMark={(mark) => act(() => markRegisterOnCall(guide.runId, w.number, mark))}
              onAccept={(accept, reason) => act(() => acceptRegisterGap(guide.runId, w.number, accept, reason))} /></div>)}
          </div>
        )}
        {canEdit && d.canUpload && (
          <div id="register-drop" tabIndex={-1}><FileDrop busy={busy} accept=".pdf,.xls,.xlsx,.csv"
            label={d.register ? 'Load a newer Payroll Preview Register (PDF)' : 'Drop the Payroll Preview Register (PDF) here'}
            hint="The PDF is the whole register: every check, and each person’s pay types for the approver’s approval page. The Check Register (.xls) still reads, without the pay types."
            onFile={async (b64, name) => { await act(() => A(demo).uploadPreviewRegister(guide.runId, b64, name)); }} /></div>
        )}
      </>;
      action = next;
      break;

    case 'figures':
      body = <>
        {/* What holds the figures (red) apart from what is only worth knowing (owner, Dec 7 2026: "It is
            showing me others that does not require me to do anything"): the second list is folded and never red. */}
        {/* A failing check is a problem above, with where to find the gap; done, it still shows here. */}
        {step.status === 'done' && T({ items: step.todo.filter((t: any) => t.tie), title: 'Needs you', max: 6 })}
        {step.todo.some((t: any) => !t.tie) && (
          <Disclosure summary={`For your information (${step.todo.filter((t: any) => !t.tie).length}): nothing to do`}>
            {T({ items: step.todo.filter((t: any) => !t.tie), title: false })}
          </Disclosure>
        )}
        {/* Each contractor the register does not match, with the guided audit right here: no trip to
            Step 5's working to know where to start (owner, Dec 7 2026). */}
        <div id="who-to-check" tabIndex={-1}><WhoToCheck guide={guide} act={act} busy={busy} canEdit={canEdit} can={can} demo={demo} /></div>
      </>;
      if (canEdit && step.status !== 'done' && step.gate.ok) {
        action = <Button variant="primary" busy={busy} onClick={() => act(() => A(demo).confirmFigures(guide.runId))}>These figures are right</Button>;
      } else {
        action = next;
        if (canEdit && step.status !== 'done') reason = 'Confirm once every bill matches the checks.';
      }
      break;

    case 'tovi':
      body = <>
        {T({ items: step.todo.filter((t: any) => !t.tie), title: false, max: 4, checkable: true })}
        {d.link && (
          <p className="n-sub n-m0">
            Link sent to {d.link.to} {fmtDateTime(d.link.sentAt)}
            {d.link.openedAt ? `, opened ${fmtDateTime(d.link.openedAt)}` : ', not opened yet'}
            {d.link.answer === 'approved' && ` — approved ${fmtDateTime(d.link.answeredAt)}`}
            {d.link.answer === 'question' && ` — a question came back ${fmtDateTime(d.link.answeredAt)}`}
            {!d.link.answeredAt && d.link.stale && ' — the figures moved since, so it has stopped working'}.
          </p>
        )}
        {canEdit && (demo || can.approval) && !d.approvedAt && step.status !== 'done' && (
          <div className="n-row">
            {/* The link is the only way it goes (owner, Nov 24 2026); an approval given some other way is recorded here. */}
            {d.sentAt && <Button size="sm" disabled={busy} onClick={() => setApprove(true)}>Record the approval by hand</Button>}
            <LinkButton size="sm" variant="ghost" href={hrefOf('tovi', 'packet')}>See the packet</LinkButton>
          </div>
        )}
      </>;
      if (canEdit && (demo || can.approval) && !d.approvedAt && step.status !== 'done') {
        /* The same two conditions the server refuses on (sendApproverLink): exact figures and an address. */
        action = <Button variant="primary" disabled={!sendReady} busy={busy}
          onClick={() => setAsk({ title: d.link && !d.link.answeredAt ? 'Send the link again?' : 'Send the approval link?',
            label: d.link && !d.link.answeredAt ? 'Send the link again' : 'Send the link',
            body: <p className="n-m0">An email goes{d.approverEmail ? <> to <strong>{d.approverEmail}</strong></> : ''} with a link to this payroll’s figures.
              Any earlier link stops working.</p>,
            run: () => act(() => A(demo).sendApproverLink(guide.runId)) })}>
          {d.link && !d.link.answeredAt ? 'Send the link again' : 'Send the approval link'}</Button>;
        reason = !d.exact ? 'Not until Step 5 is done: the approver is sent the exact figures, not an estimate.'
          : !d.approverEmail && !demo ? 'Not until someone holds the Approver job on Permissions › Jobs.' : null;
      } else action = next;
      break;

    case 'process':
      body = <>
        {/* Once processed, what is left here is the MyCTSavings contribution: the file first, since it is
            uploaded before the box is ticked (owner, Nov 24 2026), then the box. */}
        {d.actual && !demo && (
          <div className="n-row">
            {/* A file, not a page: a plain link so the browser downloads it. */}
            <a className="n-btn sm" href={`${base}/ctsavings`} download>Download the MyCTSavings contribution file (.xlsx)</a>
            <span className="n-sub">Each person’s contribution on the processed checks, ready to upload at Contributions › Start Contribution.</span>
          </div>
        )}
        {T({ title: false, max: 4, checkable: d.actual })}
        {d.tieOut && !d.diffsExist && <ul className="n-marks"><Row done title="Every bill matches the checks to the cent." /></ul>}
        {/* Until they are acknowledged the differences are a problem above, with the way to them; said once. */}
        {d.tieOut && d.diffsExist && d.tieAcked && (
          <p className="n-sub n-m0">{d.tieOut.explain.length} difference{d.tieOut.explain.length === 1 ? '' : 's'} between
            the register and the checks, each explained under “The checks against the register”.</p>
        )}
        {/* The final figures laid out as the approver's approval email lays them out, against what he approved
            (owner, Nov 24 2026). */}
        {d.finalRows && (
          <DataTable caption="Final figures against what the approver approved" compact cards={false} stickyKey="run-process-final"
            rows={d.finalRows.map((r: any, i: number) => ({ ...r, i }))} rowKey={(r: any) => String(r.i)}
            attention={(r: any) => r.diff != null && Math.round(r.diff * 100) !== 0}
            columns={[
              { key: 'label', label: 'Line', sortValue: (r: any) => r.i,
                render: (r: any) => (r.indent ? <span className="n-muted n-indent-1">{r.label}</span> : <span className="n-strong">{r.label}</span>) },
              { key: 'approved', label: 'The approver approved', kind: 'money',
                render: (r: any) => (r.approved == null ? <span className="n-muted">Not kept¹</span> : <Money value={r.approved} />) },
              { key: 'final', label: 'Final', kind: 'money' },
              { key: 'diff', label: 'Change', kind: 'money',
                render: (r: any) => (r.diff == null ? <span className="n-muted">¹</span>
                  : Math.round(r.diff * 100) === 0 ? <span className="n-muted">None</span> : <Money value={r.diff} />) },
            ]} />
        )}
        {d.finalRows?.some((r: any) => r.approved == null) && (
          <p className="n-sub n-m0">¹ Approvals before Nov 24, 2026 kept each bill as the approver approved it, not the total payroll, so
            the total and Nova’s remainder have only their final figures here.</p>
        )}
        {d.finalVsApproved?.changed && (
          <p className="n-sub n-m0">{d.toviChanges
            ? <>The approver was emailed what changed and why {fmtDateTime(d.toviChanges.at)}{d.toviChanges.to ? ` (${d.toviChanges.to})` : ''}.</>
            : <>The approver is emailed what changed and why on the portal’s next check, within a few minutes.</>}
            {' '}The reasons are under “The checks against the register”.</p>
        )}
      </>;
      if (canEdit && !d.actual && !d.polling) {
        action = <Button variant="primary" busy={busy} onClick={() => act(() => A(demo).markProcessed(guide.runId))}>I’ve processed it</Button>;
      } else if (canEdit && d.actual && d.diffsExist && !d.tieAcked) {
        action = <Button variant="primary" busy={busy} onClick={() => act(() => A(demo).ackDifferences(guide.runId))}>I’ve looked at the differences</Button>;
      } else action = next;
      break;

    case 'wire':
      /* Locked until the payroll is processed, like every step after Step 8 (owner, Nov 24 2026: "should not
         get unlocked if the payroll is not yet processed"): there is nothing to wire for until then. */
      /* Skipped (the wire is off, or the run is older than the step): the step's own line says why, once. */
      body = step.status === 'skipped'
        ? null
        : !d.processedOn && step.status !== 'done'
        ? <p className="n-sub n-m0">Opens once the payroll is processed (Step 8). The wire is sent the business day after.</p>
        : <>
          <Groups step={step} guide={guide} act={act} busy={busy} canEdit={canEdit} can={can} demo={demo} inRun={inRun} />
        </>;
      action = next;
      break;

    case 'post': {
      const docs = d.docs ?? [];
      const posted = docs.filter((x: any) => x.status === 'posted').length;
      const postRunning = d.job?.status === 'running';
      /* Every reason, by name: a row that needs a decision, a failing check with its gap and what to
         do, anything else the posting check says (Dec 8 2026: "the portal sucks on showing what failed
         and how to fix it"). */
      body = <>
        {/* What stops posting, and the last try's failure, are the step's problems above, each by name with its fix. */}
        {postRunning && (
          <Alert tone="info" title={`Posting ${d.job.done} of ${d.job.total || '…'}`} role="status">
            {d.job.total ? '' : 'Getting the documents ready. '}You can leave this page.
            <div className="n-progress n-mt-4"><span style={{ '--w': `${d.job.total ? Math.round(100 * d.job.done / d.job.total) : 5}%` } as React.CSSProperties} /></div>
          </Alert>
        )}
        {(d.locs ?? []).filter((l: any) => !l.confirmed).map((l: any) => (
          <div key={l.key} id={`rm-map-${l.key}`} tabIndex={-1}><MappingConfirm runId={guide.runId} portalKey={l.key} name={l.name} partial={l.partial}
            canEdit={canEdit && can.mapRm} act={act} busy={busy} demo={demo} /></div>
        ))}
        <ul className="n-marks">
          <Row done={docs.length > 0 && posted === docs.length} title={`${docs.length} document${docs.length === 1 ? '' : 's'} to post`}
            line={<>Bills <Money value={d.bills} />&nbsp;· invoices <Money value={d.invoices} />
              {Math.abs(d.bills - d.invoices) < 0.005 ? ' — they agree' : <> — out by <Money value={d.bills - d.invoices} /></>}</>}
            badge={<Badge tone={docs.length && posted === docs.length ? 'ok' : 'neutral'}>{posted}/{docs.length} posted</Badge>} />
        </ul>
        {d.paused && canEdit && can.postRm && (
          <Field label={`Bill #${d.paused.billId}: a note on what you checked`} htmlFor="post-note" optional>
            <input id="post-note" className="n-input" value={checkNote} onChange={(e) => setCheckNote(e.target.value)} />
          </Field>
        )}
        <div><LinkButton size="sm" href={hrefOf('post', 'documents')}>Review each document, one at a time</LinkButton></div>
      </>;
      if (canEdit && can.postRm && step.status !== 'done' && postRunning && guide.header.modeKey === 'actual') {
        /* Greyed out while a job runs, with its count, so a second click cannot start another. */
        action = <Button variant="primary" disabled busy>Posting {d.job.done} of {d.job.total || '…'}</Button>;
      } else if (canEdit && can.postRm && step.status !== 'done' && d.blocked > 0 && guide.header.modeKey === 'actual') {
        action = <Button variant="primary" disabled title="Put right what stops this step, listed above, first.">Post all to Rent Manager</Button>;
        reason = 'Put right what is listed above first.';
      } else if (canEdit && can.postRm && step.status !== 'done'
        && step.gate.ok === false && guide.header.modeKey === 'actual') {
        action = d.paused
          ? <Button variant="primary" busy={busy}
              onClick={() => act(() => A(demo).continueAfterFirstBill(guide.runId, d.paused.billId, checkNote))}>
              I’ve checked Bill #{d.paused.billId} in Rent Manager: continue</Button>
          : <Button variant="primary" disabled={busy} onClick={() => setAsk({
              title: 'Post to Rent Manager?', label: `Post ${docs.length - posted} document${docs.length - posted === 1 ? '' : 's'}`,
              body: <p className="n-m0">Bills <strong>{fmtMoney(d.bills)}</strong> and invoices <strong>{fmtMoney(d.invoices)}</strong> are
                written to Rent Manager now, each in its own location, read back and checked line by line. A document is posted once.</p>,
              run: () => act(() => A(demo).startPosting(guide.runId, 'all')) })}>Post all to Rent Manager</Button>;
      } else action = next;
      break;
    }

    case 'gl': {
      /* The file to import, and whether Rent Manager has it: two rows, the downloads and one button. */
      if (guide.header.modeKey !== 'actual' && !d.demo) {
        body = <p className="n-sub n-m0">Fingercheck makes the general ledger when the payroll is processed (Step 8).</p>;
        action = next;
        break;
      }
      const found = d.checks ? d.checks - (d.bad ?? []).filter((b: any) => !b.journalId).length : 0;
      body = <>
        <ul className="n-marks">
          <Row done={Boolean(d.fcFile || d.rebuilt)} title="The file to import"
            line={d.fcFile ? 'Fingercheck’s own general ledger, as its API handed it over.'
              : d.rebuilt ? `Rebuilt by the portal from the ${d.checks} checks, with the accounts Fingercheck used on the `
                + `${day(d.learnedFrom)} ledger${d.gaps?.length ? ` — ${d.gaps.length} line${d.gaps.length === 1 ? '' : 's'} with no account known` : ''}.`
              : 'Not ready yet.'}
            badge={<Badge tone={d.fcFile ? 'ok' : d.rebuilt ? (d.gaps?.length ? 'warn' : 'info') : 'neutral'}>{d.fcFile ? 'Fingercheck' : d.rebuilt ? 'Rebuilt' : 'Not ready'}</Badge>} />
          <Row done={step.status === 'done'} title={`In Rent Manager (Nova South, ${day(d.checkDate)})`}
            line={d.demo ? 'Found, in the test run.'
              : !d.checkedAt ? 'Not looked yet.'
              : !d.imported ? `Not imported yet. Looked ${fmtDateTime(d.checkedAt)}; the portal looks again every half hour.`
              : `${found} of ${d.checks} checks found${d.ach?.journalId ? ', and the ACH' : ', no ACH'}`
                + `${d.importedBy ? `\u00a0· imported by ${d.importedBy}` : ''}${d.importedAt ? `, ${d.importedAt}` : ''}`
                + (d.fileCheck?.ok ? `\u00a0· everything in Fingercheck’s file (${d.fileCheck.lines} lines) is there` : '')}
            badge={<Badge tone={step.status === 'done' ? 'ok' : d.imported ? 'warn' : 'neutral'}>{step.status === 'done' ? 'Matches' : d.imported ? 'Doesn’t match' : 'Not in'}</Badge>} />
        </ul>
        {(d.retirement ?? []).length > 0 && d.retirementFixed && (
          <ul className="n-marks"><Row done title={<>The {moneyOr(sumOr(d.retirement))} of 401(k) this ledger put on wages is moved to the
            401(k) liability by journal {d.retirementFixed.reference}.</>} /></ul>
        )}
        {(d.retirement ?? []).length > 0 && !d.retirementFixed && (
          <Alert tone="warn" title="401(k) on wages">
            Fingercheck’s ledger put {moneyOr(sumOr(d.retirement))} of 401(k) withheld back on wage accounts instead of the 401(k) liability:{' '}
            {d.retirement.map((r: any, n: number) => <span key={n}>{n ? ', ' : ''}{r.accountName} {moneyOr(r.amount)}</span>)}. Fingercheck’s General Ledger setup has to send
            401KRP to the liability for every department; this ledger, as imported, needs
            {d.fix401k && <> <a href={`${base}/gl?f=fix401k`}>the correcting journal</a>.</>}
          </Alert>
        )}
        {/* The files stay downloadable once the step is done: the ledger is wanted again
            for an audit, a reimport, or to compare with Fingercheck's own. */}
        {(d.fcFile || d.rebuilt) && (
          <div className="n-row" id="gl-files" tabIndex={-1}>
            {d.fcFile && <a className="n-btn sm" href={`${base}/gl?f=fingercheck`} title={d.fcFile.name ?? undefined}>Download Fingercheck’s ledger</a>}
            {d.rebuilt && <a className="n-btn sm" href={`${base}/gl?f=rebuilt`}>{d.fcFile ? 'The portal’s rebuild, to compare' : 'Download the ledger (rebuilt)'}</a>}
            {d.fcFile?.name && <span className="n-sub">{d.fcFile.name}</span>}
          </div>
        )}
        {canEdit && can.glCode && !d.codeSet && !demo && step.status !== 'done' && <div id="gl-code" tabIndex={-1}><GlCode runId={guide.runId} act={act} busy={busy} /></div>}
      </>;
      action = canEdit
        ? <Button variant={step.status === 'done' ? 'secondary' : 'primary'} busy={busy}
            onClick={() => act(() => A(demo).checkGlNow(guide.runId))}>{step.status === 'done' ? 'Look again' : 'I’ve imported it: look now'}</Button>
        : next;
      break;
    }

    case 'pay':
      body = <>
        {(d.bills ?? []).length > 0 && (
          <ul className="n-marks">
            {d.bills.map((b: any) => (
              <Row key={b.id} done={b.paid} title={<>{b.location}: Bill #{b.id}&nbsp;· <Money value={b.amount} /></>}
                line={`${b.paid ? `Paid${b.manual ? ' (ticked by hand)' : ''}` : 'Payment pending'}${b.bank ? `\u00a0· usually paid from ${b.bank}` : ''}`}
                badge={(demo ? canEdit : can.markPaid) ? (b.manual
                  ? <TextButton disabled={busy}
                      onClick={() => act(() => A(demo).markBillPaid(guide.runId, b.id, false, null))}>Untick</TextButton>
                  : !b.paid ? <Button size="sm" onClick={() => setPaidFor(b)}>Mark paid</Button> : <span />) : <span />} />
            ))}
          </ul>
        )}
        {(d.bills ?? []).some((b: any) => !b.paid) && (
          <div className="n-row">
            {/* Not waiting for the scheduled read (owner, Nov 24 2026): the same read, now. A test run has no bills of its own. */}
            {canEdit && !demo && (
              <Button size="sm" disabled={busy} onClick={() => act(() => readPaymentsNow(guide.runId))}>Read Rent Manager now</Button>
            )}
            {d.nextLook && (
              <span className="n-sub">Otherwise the portal looks again {fmtDateTime(d.nextLook)}, every{' '}
                {d.everyHours === 1 ? 'hour' : `${d.everyHours} hours`} while any is unpaid.</span>
            )}
          </div>
        )}
      </>;
      action = next;
      break;

    case 'close':
      /* The steps still in the way are the problems above, each with the way to it. */
      body = null;
      action = canEdit && (demo || can.close) && step.gate.ok
        ? <Button variant="primary" disabled={busy} onClick={() => setAsk({ title: 'Close the run?', label: 'Close the run',
            body: <p className="n-m0">Closing locks the run: everything that was read, changed and done is kept with it, and nothing on it changes after.</p>,
            run: () => act(() => A(demo).closeGuidedRun(guide.runId)) })}>Close the run</Button>
        : null;
      break;

    default:
      action = next;
  }

  /* Reminders put on this step (any step but Payroll Entry and the wire, which list theirs in their
     own checklists): ticked here, under the step's own work. */
  const remStep = useMemo(() => {
    const groups = step.key === 'entry' || step.key === 'wire' ? [] : (step.groups ?? []).filter((g: any) => g.key === 'reminders');
    return groups.length ? { ...step, groups } : null;
  }, [step]);

  return (
    <>
      {body}
      {remStep && <Groups step={remStep} guide={guide} act={act} busy={busy} canEdit={canEdit} can={can} demo={demo} inRun={inRun} />}
      <StepFoot left={left} reason={reason} action={action ?? <span />} actionId="run-action" />
      {approve && <ApproveDialog busy={busy} onClose={() => setApprove(false)}
        onSave={async (at, note) => { const r = await act(() => A(demo).approvalReceived(guide.runId, at, note)); if (r.ok) setApprove(false); }} />}
      {paidFor && <PaidDialog bill={paidFor} busy={busy} onClose={() => setPaidFor(null)}
        onSave={async (note) => { const r = await act(() => A(demo).markBillPaid(guide.runId, paidFor.id, true, note)); if (r.ok) setPaidFor(null); }} />}
      {ask && (
        <Confirm title={ask.title} confirmLabel={ask.label} busy={busy} onClose={() => { if (!busy) setAsk(null); }}
          onConfirm={async () => { await ask.run(); setAsk(null); }}>{ask.body}</Confirm>
      )}
    </>
  );
}
const stepOpenOf = (s: any) => !['done', 'skipped'].includes(s.status);

/** Step 4: the MyCTSavings export, required before the run is processed. */
function EntryUpload({ step, guide, act, busy, canEdit, demo }: any) {
  const d = step.data ?? {};
  return (
    <div className="n-stack tight" id="cts-upload" tabIndex={-1}>
      <div className="n-row"><h3 className="n-h3">The MyCTSavings export</h3>
        {d.ctsUpload ? <Badge tone="ok">Uploaded</Badge> : <Badge tone="warn">Required</Badge>}</div>
      {d.ctsUpload
        ? <p className="n-m0">Uploaded {fmtDateTime(d.ctsUpload.at)}: {d.ctsUpload.count} participants
            {d.ctsSummary ? `, ${d.ctsSummary.byPayrollId} matched by External Payroll ID, ${d.ctsSummary.notInFingercheck} not in Fingercheck` : ''}.{' '}
            <Link href={`/payroll/setup?back=${encodeURIComponent(`/payroll/runs/${guide.runId}?step=entry`)}#myctsavings`}>See the matches</Link></p>
        : <p className="n-sub n-m0">Download the participant export from the MyCTSavings employer portal and upload it here.
            Only names, status, rate, entry date, YTD and the External Payroll ID are kept: SSNs, dates of birth, addresses, emails and
            phones are never stored.</p>}
      {canEdit && d.canUpload && (
        <FileDrop compact busy={busy} accept=".csv,text/csv" label={d.ctsUpload ? 'Upload a newer export' : 'Upload the MyCTSavings export (.csv)'}
          onFile={async (b64, name) => { await act(() => A(demo).uploadCtsavingsExport(guide.runId, b64, name)); }} />
      )}
      {d.ctsInfo?.length > 0 && (
        <Fold flat title="MyCTSavings, for information" summary={`${d.ctsInfo.length}`}>
          <ul className="n-stack tight n-bullets">
            {d.ctsInfo.map((l: any) => <li key={l.key}><strong>{l.who}</strong>: <WithHidden text={l.detail} /></li>)}
          </ul>
        </Fold>
      )}
    </div>
  );
}

/* ------------------------------------------- the figures and tables, one click away */

const billCols = (label: string, showEst: boolean): Column<any>[] => [
  { key: 'label', label: 'Bill' },
  { key: 'amount', label, kind: 'money', total: 'sum' },
  ...(showEst ? [
    { key: 'estimate', label: 'Estimate', kind: 'money' as const, total: 'sum' as const },
    { key: 'diff', label: 'Difference', kind: 'money' as const, sortValue: (r: any) => (r.estimate != null ? r.amount - r.estimate : null),
      render: (r: any) => (r.estimate != null ? fmtMoney(r.amount - r.estimate) : '—') },
  ] : []),
];

/** Everything the card does not show: the tables, the workings, the audit trail. */
function StepDetail({ step, guide, act, busy, canEdit, can, base, demo, hrefOf }: any) {
  const d = step.data ?? {};

  if (step.key === 'start') {
    return <GasInline people={d.gasPeople} act={act} busy={busy} canEdit={canEdit && can.settings} demo={demo} />;
  }

  if (step.key === 'figures') {
    const showEst = d.label !== 'Estimate';
    return (
      <>
        {d.rows?.length > 0 && (
          <>
            <DataTable caption="The bills" columns={billCols(d.label, showEst)} rows={d.rows} rowKey={(r: any) => r.label} cards={false}
              stickyKey="run-figures" totalsLabel={() => 'Total back-charged'} />
            <Figures items={[
              { label: 'Nova’s remainder', value: <Money value={d.remainder} />, sub: showEst && d.estRemainder != null ? <>Estimate <Money value={d.estRemainder} /></> : undefined },
              { label: 'Total payroll (gross and employer tax)', value: <Money value={d.total} /> },
            ]} />
          </>
        )}
        <StepAccounts runId={guide.runId} canEdit={canEdit} />
      </>
    );
  }

  if (step.key === 'process') {
    if (!d.tieOut) return <p className="n-sub n-m0">Nothing to compare until the checks are in.</p>;
    return (
      <>
        <DataTable caption="The checks against the register" cards={false} stickyKey="run-process" rows={d.tieOut.bills} rowKey={(b: any) => b.label}
          totalsLabel={() => 'Total'}
          columns={[
            { key: 'label', label: 'Bill' },
            { key: 'register', label: 'Register', kind: 'money', total: 'sum' },
            { key: 'actual', label: 'Checks', kind: 'money', total: 'sum' },
            { key: 'diff', label: 'Difference', kind: 'money', render: (b: any) => fmtMoney(Math.abs(b.diff) > 0.005 ? b.diff : 0) },
          ]} />
        {!d.diffsExist && <p className="n-sub n-m0">Every bill matches the checks to the cent: there is nothing to explain.</p>}
        {d.tieOut.explain.length > 0 && (
          <div className="n-stack tight"><h3 className="n-h3">Why they differ</h3>
            <ul className="n-bullets">{d.tieOut.explain.map((x: string, n: number) => <li key={n}><WithHidden text={x} /></li>)}</ul></div>
        )}
        {/* Coded differently and billed the same: said separately, or it reads as a problem. */}
        {d.tieOut.noEffect?.length > 0 && (
          <div className="n-stack tight"><h3 className="n-h3">Coded differently, with no effect on any bill</h3>
            <ul className="n-bullets">{d.tieOut.noEffect.map((x: string, n: number) => <li key={n}><WithHidden text={x} /></li>)}</ul></div>
        )}
      </>
    );
  }

  if (step.key === 'post') {
    return (
      <>
        <DataTable caption="The documents to post" stickyKey="run-post" rows={d.docs ?? []} rowKey={(x: any) => x.key}
          totalsLabel={() => (Math.abs(d.bills - d.invoices) < 0.005 ? 'Bills = invoices' : `Out by ${fmtMoney(d.bills - d.invoices)}`)}
          columns={[
            { key: 'label', label: 'Document', render: (x: any) => <>{x.kind === 'bill' ? 'Bill' : 'Invoice'}&nbsp;· {x.label}
              {x.overridden > 0 && <> <Badge tone="gold">{x.overridden} account{x.overridden === 1 ? '' : 's'} changed</Badge></>}</> },
            { key: 'location', label: 'Location' },
            { key: 'vendor', label: 'Vendor', render: (x: any) => `${x.vendor ?? ''}${x.vendorId ? ` #${x.vendorId}` : ''}` },
            { key: 'lines', label: 'Lines', kind: 'num' },
            { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
            { key: 'status', label: 'Rent Manager', render: (x: any) => (x.status === 'posted'
              ? <Badge tone={x.tie === false ? 'stop' : 'ok'}>{x.kind === 'bill' ? 'Bill' : 'Charge'} {x.rmId}{x.tie === false ? '\u00a0· doesn’t match' : '\u00a0· matches'}</Badge>
              : x.status ? <Badge tone="warn">{x.status}</Badge> : <Badge>Not posted</Badge>) },
          ]} />
        <div><LinkButton size="sm" href={hrefOf('post', 'documents')}>Review each document, with its lines</LinkButton></div>
      </>
    );
  }

  if (step.key === 'gl') {
    if (!d.checkedAt) return <p className="n-sub n-m0">Nothing read from Rent Manager yet.</p>;
    return (
      <>
        <p className="n-sub n-m0">Nova South’s journals dated {day(d.checkDate)}, against Fingercheck’s {d.checks} checks.
          Each check’s journal has to carry its gross and its net and balance; the ACH has to carry the direct deposits
          ({d.ach && d.ach.deposits == null ? <Hidden /> : fmtMoney(d.ach?.deposits ?? 0)}) and balance.</p>
        {d.fileCheck && (d.fileCheck.ok
          ? <ul className="n-marks"><Row done title={`Fingercheck’s own file (${d.fileCheck.lines} lines, ${d.fileCheck.references} journals) is in Rent Manager, every account to the cent.`} /></ul>
          : <Alert tone="warn" title="Fingercheck’s own file against Rent Manager">
              {[...d.fileCheck.diffs.map((x: any) => (x.file == null && x.rm == null ? `${x.accountName} differs (the figures are hidden)`
                : `${x.accountName}: file ${x.file == null ? 'Hidden' : fmtMoney(x.file)}, Rent Manager ${x.rm == null ? 'Hidden' : fmtMoney(x.rm)}`)),
                ...d.fileCheck.unknown.map((u: string) => `“${u}” is not an account Rent Manager has`)].join('; ')}.</Alert>)}
        {d.notInService && (
          <p className="n-sub n-m0">The tax service on the ACH is {moneyOr(d.notInService.amount)} less than the checks withheld: {d.notInService.codes.join(' and ')}
            {' '}({d.notInService.people.join(', ')}). Fingercheck does not pay these: they build up on {d.notInService.account} and come out of it when Nova pays
            the DBL/PFL premium to Standard Security Life (policy Z42605-000). It does not hold the step.</p>
        )}
        {!d.notInService && d.ach?.note && <p className="n-sub n-m0">On the ACH, {d.ach.note}. It does not hold the step.</p>}
        {(d.bad ?? []).length > 0 ? (
          <DataTable caption="Checks whose journal doesn’t match" stickyKey="run-gl-bad" rows={d.bad} rowKey={(b: any) => `${b.number}-${b.name}`}
            columns={[
              { key: 'number', label: 'Check', kind: 'num' },
              { key: 'name', label: 'Who' },
              { key: 'gross', label: 'Gross', kind: 'money', render: (b: any) => moneyOr(b.gross) },
              { key: 'why', label: 'In Rent Manager', render: (b: any) => <Badge tone="warn"><WithHidden text={b.why} /></Badge> },
            ]} />
        ) : d.imported && <ul className="n-marks"><Row done title="Every check’s journal is there and matches." /></ul>}
        {d.extra?.length > 0 && (
          <div className="n-stack tight"><h3 className="n-h3">Also in Rent Manager that day</h3>
            <ul className="n-bullets">{d.extra.map((x: any) => (
              <li key={`${x.journalId}`}>Journal {x.reference}, {moneyOr(x.amount)}: <WithHidden text={x.why} />.</li>))}</ul></div>
        )}
        {d.diffs?.length > 0 && (
          <div className="n-stack tight">
            <h3 className="n-h3">Account by account, against the rebuilt ledger</h3>
            <DataTable caption="Account by account" stickyKey="run-gl-diffs" cards={false} rows={d.diffs} rowKey={(a: any) => String(a.account)}
              columns={[
                { key: 'accountName', label: 'Account' },
                { key: 'expected', label: 'Rebuilt', kind: 'money', render: (a: any) => moneyOr(a.expected) },
                { key: 'actual', label: 'In Rent Manager', kind: 'money', render: (a: any) => moneyOr(a.actual) },
                { key: 'diff', label: 'Difference', kind: 'money', render: (a: any) => moneyOr(a.diff) },
              ]} />
            <p className="n-sub n-m0">The rebuild uses the accounts Fingercheck used on the {day(d.learnedFrom)} ledger, so a difference here is
              either a change to Fingercheck’s General Ledger setup since then, or a line the import did not bring in.</p>
          </div>
        )}
        {d.gaps?.length > 0 && (
          <div className="n-stack tight"><h3 className="n-h3">Not in the rebuilt file</h3>
            <ul className="n-bullets">{d.gaps.map((g: string) => <li key={g}>{g}</li>)}</ul></div>
        )}
        {d.otherPeriod?.length > 0 && (
          <p className="n-sub n-m0">Paid in the same Fingercheck run but for another period: {d.otherPeriod.map((o: any, n: number) => (
            <span key={n}>{n ? '; ' : ''}{o.name} (check {o.number ?? '?'}, {moneyOr(o.gross)}, {o.period}, {o.dept}/{o.position}):{' '}
              {o.billed ? 'its department is billed to owners, and no run billed this check — add it to a run as an adjustment'
                : 'its department is not billed to owners, so there is no bill missing'}</span>))}. It is in the ledger.</p>
        )}
        {d.fcError && <p className="n-sub n-m0">Fingercheck’s own file: {d.fcError}</p>}
      </>
    );
  }

  if (step.key === 'pay') {
    return (
      <DataTable caption="Every bill, in full" stickyKey="run-pay" rows={d.bills ?? []} rowKey={(b: any) => String(b.id)} totalsLabel={() => 'Total'}
        columns={[
          { key: 'location', label: 'Pay in Rent Manager', render: (b: any) => <>{b.location}: pay Bill #{b.id}{b.vendorId ? ` to vendor #${b.vendorId}` : ''}
            {b.bank && <div className="n-sub">usually paid from {b.bank}</div>}</> },
          { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
          { key: 'paid', label: 'Status', sortValue: (b: any) => (b.paid ? 1 : 0), render: (b: any) => <>
            {b.paid ? <Badge tone="ok">Paid{b.manual ? ' (ticked by hand)' : ''}</Badge>
              : <Badge tone="info">Payment pending{b.allocated ? `\u00a0· ${fmtMoney(b.allocated)} paid` : ''}</Badge>}
            {b.checkedAt && <div className="n-sub">checked {fmtDateTime(b.checkedAt)}</div>}</> },
        ]} />
    );
  }

  if (step.key === 'close') {
    const s = d.summary;
    if (!s) return <p className="n-sub n-m0">Nothing to summarise yet.</p>;
    return (
      <ul className="n-stack tight n-bullets">
        {guide.steps.filter((x: any) => x.key !== 'close').map((x: any) => (
          <li key={x.key}>{x.n}. {x.title}: <WithHidden text={x.statusText} /></li>
        ))}
        <li>Total payroll <Money value={s.figures.total} />&nbsp;· back-charged <Money value={s.figures.charged} />&nbsp;· Nova’s remainder <Money value={s.figures.remainder} /></li>
        <li>Approval: {s.tovi ? <>approved {fmtDateTime(s.tovi.at)}{s.tovi.note ? <> — “<WithHidden text={s.tovi.note} />”</> : null}</> : 'no approval recorded'}</li>
        {s.overrides.map((o: any, n: number) => <li key={n}>Skipped {o.step}: “<WithHidden text={o.reason} />” — {o.by ?? 'admin'}, {fmtDateTime(o.at)}</li>)}
        {s.rmIds.length > 0 && <li>Rent Manager bills: {s.rmIds.map((r: any) => `${r.label} #${r.id}`).join('\u00a0· ')}</li>}
      </ul>
    );
  }

  return null;
}

function StepAccounts({ runId, canEdit }: { runId: string; canEdit: boolean }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try { setData(await stepBills(runId)); } catch (e: any) { setData({ ok: false, error: e?.message ?? 'Could not load the bills.' }); }
    setLoading(false);
  };
  return (
    <Fold title="Bill lines and expense accounts" summary={loading ? 'Looking them up…' : 'Opens with each location’s accounts'}
      onToggle={(o) => { if (o && !data && !loading) load(); }}>
      {loading && <p className="n-sub n-m0">Looking up the accounts in each Rent Manager location…</p>}
      {data && !data.ok && <Alert tone="warn">{data.error}</Alert>}
      {data?.ok && (
        <>
          {data.note && <Alert tone="warn">{data.note}</Alert>}
          <p className="n-sub n-m0">Move a line, or several at once, to another account of the same location. The amount never changes,
            and the change is carried through to the post.</p>
          {data.bills.map((b: any) => (
            <div key={b.key} className="n-stack tight">
              <div className="n-row"><strong>{b.label}</strong> <Money value={b.amount} />
                <span className="n-sub">{b.locationName ?? b.locationKey}&nbsp;· {b.lines.length} lines{b.posted === 'posted' ? '\u00a0· posted' : ''}</span></div>
              <BillLines runId={runId} doc={b} choices={data.glAccounts[b.locationId] ?? []}
                canEdit={canEdit && data.canChangeGl && !['posted', 'posting', 'unknown'].includes(b.posted)} posted={b.posted === 'posted'} />
            </div>
          ))}
        </>
      )}
    </Fold>
  );
}

/** Step 9: a location whose Rent Manager mapping is not confirmed yet — seen and confirmed here. */
function MappingConfirm({ runId, portalKey, name, canEdit, act, busy, demo, partial }: any) {
  const [p, setP] = useState<any>(null);
  const [open, setOpen] = useState(false);
  return (
    <Alert tone="warn" title={`${name}: ${partial ? 'an account this run posts to is not in the confirmed Rent Manager mapping yet.'
      : 'the Rent Manager mapping is not confirmed.'}`}>
      <TextButton onClick={async () => { const o = !open; setOpen(o); if (o && !p) setP(await proposeMapping(portalKey)); }}>
        {open ? 'Hide the proposed IDs' : 'See the proposed IDs'}</TextButton>
      {open && !p && <p className="n-sub n-m0">Loading…</p>}
      {open && p && !p.ok && <p className="n-m0 n-mt-4">{p.error}</p>}
      {open && p?.ok && (
        <div className="n-stack tight n-mt-4">
          <DataTable caption={`The proposed mapping for ${p.name}`} compact cards={false} rows={p.lines} rowKey={(l: any) => `${l.kind}|${l.portal_key}`}
            columns={[
              { key: 'kind', label: 'Kind', render: (l: any) => l.kind.replace('_', ' ') },
              { key: 'portal_key', label: 'Portal', className: 'n-mono' },
              { key: 'rm_label', label: `Rent Manager, in ${p.name} (location ${p.locationId})`,
                render: (l: any) => (l.rm_id ? <>{l.rm_label} <span className="n-mono n-muted">#{l.rm_id}</span></> : <Badge tone="stop">Not found here</Badge>) },
            ]} />
          {canEdit && (
            <div><Button size="sm" variant="primary" disabled={p.missing > 0} busy={busy}
              title={p.missing ? `${p.missing} not found in Rent Manager yet` : undefined}
              onClick={() => act(() => A(demo).confirmMappingInStep(runId, portalKey))}>Confirm {p.name}’s mapping</Button></div>
          )}
        </div>
      )}
    </Alert>
  );
}

/**
 * Step 10: Fingercheck's code for its general ledger report. Its API hands the file over
 * only when asked by that code, and the API has no way to list the codes, so it is typed
 * in once, as Fingercheck shows it. Until then the portal's rebuild is the file.
 */
function GlCode({ runId, act, busy }: { runId: string; act: any; busy: boolean }) {
  const [code, setCode] = useState('');
  return (
    <Fold flat title="Get Fingercheck’s own file instead" summary="Set its ledger code once">
      <Field label="Ledger code, as Fingercheck shows it" htmlFor="gl-code"
        hint="In Fingercheck, Payroll → Previous Payroll → General Ledger: the code of the ledger you download there.">
        <input id="gl-code" className="n-input" value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
      <div><Button size="sm" busy={busy} onClick={() => act(() => setGlCode(runId, code))}>Save and ask Fingercheck</Button></div>
    </Fold>
  );
}

function ApproveDialog({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (at: string | null, note: string | null) => void }) {
  const [at, setAt] = useState('');
  const [note, setNote] = useState('');
  return (
    <Drawer title="Record the approval by hand" context="Step 7" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => onSave(at ? new Date(at).toISOString() : null, note || null)}>Record it</Button></>}>
      <Field label="When" htmlFor="ap-at" hint="Leave empty for now."><input id="ap-at" className="n-input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
      <Field label="Note" htmlFor="ap-note" optional><input id="ap-note" className="n-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. approved by email" /></Field>
    </Drawer>
  );
}

function PaidDialog({ bill, busy, onClose, onSave }: { bill: any; busy: boolean; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Drawer title={`Mark Bill #${bill.id} paid`} context={`${bill.location}\u00a0· ${fmtMoney(bill.amount)}`} onClose={onClose}
      note="The portal also re-reads it from Rent Manager every few hours."
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!note.trim()} busy={busy} onClick={() => onSave(note)}>Mark paid</Button></>}>
      <Field label="Note" htmlFor="paid-note" hint="How it was paid, e.g. check 1042, paid 11/10.">
        <input id="paid-note" className="n-input" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Drawer>
  );
}

/**
 * On Review the back-charges: the contractors whose register pay does not match their punches, one
 * line each, and a guided audit for each (GapAudit). Read from the register step's own working, which
 * is cleared for anyone without contractor pay, so nothing shows here that the register step hides.
 */
function WhoToCheck({ guide, act, busy, canEdit, can, demo }: any) {
  const reg = (guide.steps as any[]).find((x) => x.key === 'register');
  const rd = reg?.data ?? {};
  const open = ((rd.working ?? []) as any[]).filter((w) => !w.explained && Math.abs(Number(w.difference ?? 0)) > 0.05);
  const [who, setWho] = useState<string | null>(null);
  if (!open.length || !rd.period) return null;
  const w = open.find((x) => x.number === who) ?? null;
  const canMark = canEdit && !demo && Boolean(rd.canMark);
  return (
    <div className="n-stack tight">
      <h3 className="n-h3">Who to check</h3>
      <p className="n-sub n-m0">The register pays {open.length === 1 ? 'this contractor' : `these ${open.length} contractors`} differently from their punches. Start with the first; each audit takes you through it a step at a time.</p>
      <ul className="n-marks">
        {open.map((x) => {
          const diff = Number(x.difference ?? 0);
          return (
            <li key={x.number}>
              <Mark state="attention" />
              <span>{x.name}: the register pays {fmtMoney(Math.abs(diff))} {diff < 0 ? 'less' : 'more'} than the punches</span>
              <span><Button size="sm" onClick={() => setWho(x.number)}>Walk me through it</Button></span>
            </li>
          );
        })}
      </ul>
      {w && (
        <GapAudit w={w} period={rd.period} canAct={canMark} busy={busy}
          onPull={canEdit && can.pull && !demo ? () => act(() => A(demo).pullFromFingercheck(guide.runId)) : undefined}
          onAccept={(reason) => act(() => acceptRegisterGap(guide.runId, w.number, true, reason))}
          onClose={() => setWho(null)} />
      )}
    </div>
  );
}

/**
 * One contractor the Preview register does not match, worked out like a spreadsheet: every punch
 * as hours × rate = pay, the total, the register's figure, the gap, and what the gap looks like and
 * where to look (lib/preview-register explainGap). Before this the step only said the two totals.
 */
function ContractorWorking({ w, open = false, canMark = false, busy = false, onMark, onAccept, period, onPull }: {
  w: any; open?: boolean; canMark?: boolean; busy?: boolean; onMark?: (mark: boolean) => Promise<any>;
  onAccept?: (accept: boolean, reason?: string) => Promise<any>;
  period?: { start: string; end: string } | null; onPull?: () => Promise<any>;
}) {
  const diff = Number(w.difference ?? 0);
  const [auditing, setAuditing] = useState(false);
  const [asking, setAsking] = useState<null | 'mark' | 'unmark' | 'accept' | 'unaccept'>(null);
  const [reason, setReason] = useState('');
  /* Pay Nova gives and does not bill, or pay held back: accepted as it is, with a reason (owner, Nov 24 2026). */
  const acceptWords = diff > 0 ? 'Accept: paid by Nova, not billed' : 'Accept: not paid this payroll';
  const marked = w.onCall ? fmtMoney(w.onCall.cents / 100) : null;
  return (
    <Disclosure open={open} summary={<>{`${w.name}: the register pays ${fmtMoney(w.register)}, the punches come to ${fmtMoney(w.punches)} (${diff > 0 ? '' : '−'}${fmtMoney(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'})`}
      {w.fromRegister ? <> <Badge tone="ok">{w.holiday && !w.onCallReg ? 'Holiday pay' : w.holiday ? 'On-call and holiday' : 'On-call'} on the register</Badge></>
        : w.accepted ? <> <Badge tone="ok">Accepted</Badge></>
        : w.explained ? <> <Badge tone="ok">Marked on-call</Badge></> : w.onCall ? <> <Badge tone="warn">Marked {marked}, gap changed</Badge></>
        : w.accept ? <> <Badge tone="warn">Accepted, gap changed</Badge></> : null}</>}>
      <div className="n-stack tight">
        {period && Math.abs(diff) > 0.05 && (
          <div><Button size="sm" variant={w.explained ? undefined : 'primary'} onClick={() => setAuditing(true)}>Walk me through it</Button></div>
        )}
        {auditing && period && (
          <GapAudit w={w} period={period} canAct={canMark} busy={busy} onPull={onPull}
            onAccept={onAccept ? (reason) => onAccept(true, reason) : undefined} onClose={() => setAuditing(false)} />
        )}
        {(w.explain ?? []).map((t: string, i: number) => <p key={i} className="n-m0">{t}</p>)}
        {/* What the office said the gap is, until Fingercheck's expense requests can be read (owner, Nov 23 2026).
            With the register PDF's own lines there is nothing to say: they show the on-call (owner, Nov 24 2026). */}
        {/* Accepted as it is: the reason, who and when; or the way to accept a gap that is not on-call. */}
        {!w.fromRegister && w.accept ? (
          <div className="n-row">
            <span>{w.accepted
              ? <>Accepted as it is{w.accept.by ? ` by ${w.accept.by}` : ''}{w.accept.at ? `, ${fmtDateTime(w.accept.at)}` : ''}: “{w.accept.reason}”. It does not hold this step and is not billed.</>
              : <>Accepted for {fmtMoney(w.accept.cents / 100)}, but the gap is now {fmtMoney(diff)}: the acceptance no longer covers it.</>}</span>
            {canMark && <TextButton disabled={busy} onClick={() => setAsking('unaccept')}>Take it back…</TextButton>}
          </div>
        ) : !w.fromRegister && !w.explained && canMark && Math.abs(diff) > 0.05 && (w.hasLines || diff < 0) ? (
          <div className="n-row"><Button size="sm" disabled={busy} onClick={() => { setReason(''); setAsking('accept'); }}>{acceptWords}…</Button></div>
        ) : null}
        {asking === 'accept' && (
          <Confirm title={`${acceptWords}: ${w.name}, ${fmtMoney(Math.abs(diff))}?`} confirmLabel="Accept" busy={busy}
            onClose={() => { if (!busy) setAsking(null); }}
            onConfirm={async () => { const r = await onAccept?.(true, reason); if (r?.ok) setAsking(null); }}>
            <div className="n-stack tight">
              <p className="n-m0">{diff > 0
                ? `This records that the ${fmtMoney(diff)} the register pays ${w.name} beyond their punches is right as it is: Nova pays it and the owner is not billed for it.`
                : `This records that the ${fmtMoney(Math.abs(diff))} on ${w.name}’s punches that the register does not pay is right as it is: held for a later payroll, or not owed.`}
                {' '}The gap stops holding this step while it is still {fmtMoney(diff)}. Recorded in the run’s history.</p>
              <Field label="Why it is right" htmlFor="accept-reason" hint={!reason.trim() ? 'Required: for example, a $300 bonus Nova pays.' : undefined}>
                <textarea id="accept-reason" className="n-textarea" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            </div>
          </Confirm>
        )}
        {asking === 'unaccept' && (
          <Confirm title={`Take back the acceptance for ${w.name}?`} confirmLabel="Take it back" busy={busy}
            onClose={() => { if (!busy) setAsking(null); }}
            onConfirm={async () => { const r = await onAccept?.(false); if (r?.ok) setAsking(null); }}>
            <p className="n-m0">The {fmtMoney(diff)} gap holds this step again until it is fixed or accepted again. Recorded in the run’s history.</p>
          </Confirm>
        )}
        {w.fromRegister || w.accept ? null : w.onCall ? (
          <div className="n-row">
            <span>{w.explained
              ? <>Marked as on-call requests ({marked}){w.onCall.by ? ` by ${w.onCall.by}` : ''}{w.onCall.at ? `, ${fmtDateTime(w.onCall.at)}` : ''}. It no longer holds this step; once the payroll is processed, the run holds it to the on-call on their checks.</>
              : <>Marked as on-call requests for {marked}, but the gap is now {fmtMoney(diff)}: the mark no longer explains it. Mark it again if the new gap is on-call too.</>}</span>
            {canMark && <TextButton disabled={busy} onClick={() => setAsking('unmark')}>Take the mark off…</TextButton>}
            {canMark && !w.explained && diff > 0 && <Button size="sm" disabled={busy} onClick={() => setAsking('mark')}>Mark {fmtMoney(diff)} as on-call…</Button>}
          </div>
        ) : canMark && diff > 0 && !w.hasLines ? (
          <div className="n-row"><Button size="sm" disabled={busy} onClick={() => setAsking('mark')}>Mark as on-call requests…</Button></div>
        ) : null}
        {asking === 'mark' && (
          <Confirm title={`Mark ${w.name}’s ${fmtMoney(diff)} as on-call requests?`} confirmLabel="Mark as on-call" busy={busy}
            onClose={() => { if (!busy) setAsking(null); }}
            onConfirm={async () => { const r = await onMark?.(true); if (r?.ok) setAsking(null); }}>
            <div className="n-stack tight">
              <p className="n-m0">This records that the {fmtMoney(diff)} the register pays {w.name} beyond their punches is on-call from approved
                expense requests. The portal cannot read expense requests from Fingercheck, so it takes your word for it now and checks it later.</p>
              <p className="n-m0">The gap stops holding this step. Once the payroll is processed, the run compares {fmtMoney(diff)} with the on-call
                on their checks, to the cent; if they differ, the run is held again and says by how much.</p>
              <p className="n-m0">On-call is not billed on the contractor back bill. If the register changes and the gap is no longer {fmtMoney(diff)},
                the mark stops counting. Recorded in the run’s history.</p>
            </div>
          </Confirm>
        )}
        {asking === 'unmark' && (
          <Confirm title={`Take the on-call mark off ${w.name}?`} confirmLabel="Take the mark off" busy={busy}
            onClose={() => { if (!busy) setAsking(null); }}
            onConfirm={async () => { const r = await onMark?.(false); if (r?.ok) setAsking(null); }}>
            <p className="n-m0">The {fmtMoney(diff)} gap is unexplained again and holds this step until it is found or marked again. Nothing in
              Fingercheck changes. Recorded in the run’s history.</p>
          </Confirm>
        )}
        <DataTable caption={`${w.name}: what the punches pay`} compact cards={false} stickyKey="run-register-working"
          rows={(w.lines ?? []).map((l: any, i: number) => ({ ...l, i }))} rowKey={(l: any) => String(l.i)}
          columns={[
            { key: 'date', label: 'Day', render: (l: any) => <>{fmtDate(l.date, { year: false, weekday: true })}{l.carried ? <> <Badge>Earlier period</Badge></> : null}</> },
            { key: 'code', label: 'Code' },
            { key: 'job', label: 'Job' },
            { key: 'hours', label: 'Hours', kind: 'num', total: 'sum' },
            { key: 'formula', label: 'Working', render: (l: any) => (l.code === 'Gas' ? 'gas, as paid'
              : `${Number(l.hours).toFixed(2)} h × ${fmtMoney(l.rate)}${l.times !== 1 ? ` × ${l.times}` : ''}`) },
            { key: 'amount', label: 'Pay', kind: 'money', total: 'sum' },
          ]} />
        <p className="n-sub n-m0">
          Punches: {Number(w.punchHours).toFixed(2)} h, {fmtMoney(w.punches)} · Register: {Number(w.registerHours).toFixed(2)} h, {fmtMoney(w.register)} · Gap: {fmtMoney(diff)}
        </p>
      </div>
    </Disclosure>
  );
}
