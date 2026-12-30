'use client';

/**
 * The commission run, step by step — the same Flow as the contractors & payroll run: the map
 * of steps beside the step in hand, each step saying what it is and when it is done, its own
 * action at its foot, and every figure one click away ("Every figure behind the run").
 *
 *   1. Load the Fingercheck file     — what was read, what was left out and why
 *   2. Check in Rent Manager         — move-ins, rents, transfers, renewals, earlier back-bills
 *   3. Review each line              — the judgement: rent, flags, overrides, the rows behind it
 *   4. Run the payroll in Fingercheck, 5. bill the owners, 6. pay the agent paid by check, from the
 *   list they send (./AgentStep), 7. tell the approver, 8. the ledger, 9. pay the bills, 10. send the
 *   wire to Fingercheck, 11. close the run
 *
 * Nothing here is a second calculation: every figure is the run's own (lib/payroll-load), and
 * where each step stands is worked out from it on the page.
 */

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { Hidden, WithHidden } from '@/components/Hidden';
import {
  TextButton, Alert, Badge, Button, Card, CardBody, DataTable, Drawer, Empty, Field, FileDrop, Figures, Fold,
  LinkButton, Mark, Money, Page, PageHead, Pills, StepFoot, StepList, fmtDate, fmtDateTime,
  type MarkState, type StepItem,
  fmtMoney,
} from '@/components/ui';
import { isHiddenText, noteSeed } from '@/lib/permissions/redact';
import { dropApplies, periodLabel } from '@/lib/payroll';
import { importInto, setAdjustment, setRunStatus, dropImportedRow } from '@/lib/payroll-run-actions';
import { checkAgentList, checkCommissionInRm, lookForCommissionChecks, sendCommissionSummary } from '@/lib/payroll-commission-actions';
import { checkGlNow, markBillPaid, readPaymentsNow, tickItem } from '@/lib/payroll-guide-actions';
import { addReminder } from '@/lib/payroll-reminder-actions';
import AgentStep from './AgentStep';
import ReminderDrawer from '@/components/payroll/ReminderDrawer';
import { commissionSummary } from '@/lib/payroll-commission-summary';

type StepKey = 'file' | 'rm' | 'review' | 'process' | 'wire' | 'post' | 'agent' | 'tovi' | 'gl' | 'pay' | 'close';
type Status = 'done' | 'needs_you' | 'waiting' | 'not_started' | 'locked';
type Step = { key: StepKey; n: number; title: string; status: Status; line: string; open: string[] };

const PHASES: { title: string; steps: StepKey[] }[] = [
  { title: 'Gather', steps: ['file', 'rm'] },
  { title: 'Decide', steps: ['review'] },
  { title: 'Pay & bill', steps: ['process', 'post', 'agent', 'tovi'] },
  { title: 'Finish', steps: ['gl', 'pay', 'wire', 'close'] },
];
const WHY: Record<StepKey, string> = {
  file: 'Fingercheck’s “Commision Expense with Notes” report for the period: one row per request, approved ones only.',
  rm: 'Every line is held against Rent Manager: the move-in and its rent, a transfer from another Nova unit, the lease term behind a renewal, and anything already back-billed on the unit.',
  review: 'One line per unit and commission type. The rent and the flags are yours to settle: a flag stands until you override it with a reason.',
  process: 'The agents are paid first: a Special Payroll in Fingercheck for the commission dates. Owners are billed only for what it actually paid, so the bills wait for its checks.',
  wire: 'Fingercheck pays the agents’ direct deposits only once Nova’s wire for them arrives, usually the business day after the payroll is processed. Until it is ticked, the notice list is emailed each business morning and afternoon.',
  post: 'The portal posts each location’s bill to the owners and Nova’s commission invoices into Rent Manager, reads every one back and checks it line by line. No files to import.',
  agent: 'The agent who is not on payroll sends a list of the move-ins they are owed for and is paid by check. Each one has to be a move-in whose owner was charged, and not paid for already.',
  tovi: 'There is nothing to approve on a commission run. The approver gets a short summary of what it came to: cost, what goes back to owners, and who was paid.',
  gl: 'Fingercheck’s general ledger for the commission payroll is imported into Nova South. The portal reads it back until every check’s journal and the ACH match.',
  pay: 'You pay the bills in Rent Manager; the portal ticks each one off once Rent Manager shows it paid. This does not hold up closing the run.',
  close: 'Closing keeps the run as it was paid and billed. It can be re-opened if something has to change.',
};
const DONE_WHEN: Record<StepKey, string> = {
  file: 'the file is loaded and every row it left out has a reason.',
  rm: 'Rent Manager has been read since the file was last loaded.',
  review: 'no line has a flag, a missing rent or a unit the run cannot place.',
  process: 'Fingercheck has the commission checks and their gross matches the file to the cent.',
  wire: 'the wire, and any reminder on this run, is ticked.',
  post: 'every bill and invoice is in Rent Manager, read back and checked.',
  agent: 'every unit on the list is settled and the check in Rent Manager pays exactly those (or there was no list this month).',
  tovi: 'the summary has been sent.',
  gl: 'the ledger is in Rent Manager and every check and the ACH match.',
  pay: 'Rent Manager shows every bill paid (or one is ticked paid by hand).',
  close: 'the run is closed.',
};
const PLACE: Record<StepKey, string> = {
  file: 'From Fingercheck', rm: 'In Rent Manager', review: 'In the portal', process: 'In Fingercheck', wire: 'At the bank', post: 'To Rent Manager', agent: 'In Rent Manager',
  tovi: 'By email', gl: 'In Rent Manager', pay: 'In Rent Manager', close: 'In the portal',
};
const TONE: Record<Status, 'ok' | 'warn' | 'neutral'> = { done: 'ok', needs_you: 'warn', waiting: 'neutral', not_started: 'neutral', locked: 'neutral' };
const LABEL: Record<Status, string> = { done: 'Done', needs_you: 'Needs you', waiting: 'Waiting', not_started: 'Not started', locked: 'Locked' };

const moneyOr = (v: number | null | undefined) => (v == null ? <Hidden /> : <Money value={v} />);
const daysTo = (d: string | null | undefined) => {
  if (!d) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  return Math.round((Date.parse(`${d.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
};
const sumCents = (xs: (number | null | undefined)[]) =>
  (xs.some((x) => x == null) ? null : xs.reduce((t: number, x) => t + Math.round(Number(x) * 100), 0) / 100);
const keyOf = (r: any) => `${r.code}|${r.typeCode}`;
/** Everything that keeps a line from going on a bill as it stands. */
const lineIssues = (r: any): string[] => [
  ...(r.mappingProblem ? [r.mappingProblem] : []),
  ...(r.chargeProblem && !r.mappingProblem ? [r.chargeProblem] : []),
  ...(r.verify && r.verify !== r.chargeProblem ? [r.verify] : []),
  ...((r.rmFlags ?? []) as any[]).map((f) => f.text),
];

export default function CommissionGuide({ run, period, inputs, adjustments, result, groups, startStep = null,
  after = {}, panel = null }: any) {
  const router = useRouter();
  const { run: act, busy } = useRun();
  const mayEdit = useCan('payroll.runs', 'edit');
  const canClose = useCan('payroll.close_run', 'allow');
  const closed = run.status === 'closed';
  const canEdit = mayEdit && !closed;
  const base = `/payroll/runs/${run.id}`;

  const file = inputs.find((i: any) => i.source === 'commission') ?? null;
  const fileRows: any[] = file?.rows ?? [];
  const review: any[] = result.review ?? [];
  const rmCheck = result.rmCheck ?? null;
  const rmStale = !!(rmCheck && file && String(rmCheck.at) < String(file.at));
  const checks: any[] = result.checks ?? [];
  const offBy = checks.filter((c) => c.ok === false);
  const needsLook = review.filter((r) => lineIssues(r).length > 0);

  /* The rows left out by hand, and corrections written against an earlier copy of the file. */
  const dropOf = (i: number) => adjustments.find((a: any) => a.kind === 'row_drop' && a.key === `commission|${i}` && a.value);
  const leftOut = fileRows.map((row, i) => ({ row, i })).filter(({ row, i }) => { const d = dropOf(i); return d && dropApplies(row, d.value); });
  const loose = adjustments.filter((a: any) => {
    if (a.kind !== 'row_drop' || !a.value || !String(a.key).startsWith('commission|')) return false;
    const i = Number(String(a.key).split('|')[1]);
    return !dropApplies(fileRows[i], a.value);
  });

  const billTotal = sumCents((result.bills ?? []).filter((b: any) => b.kind === 'H').map((b: any) => b.amount)) ?? 0;
  const invTotal = sumCents((result.invoices ?? []).map((i: any) => i.amount)) ?? 0;
  const agrees = Math.abs(billTotal - invTotal) < 0.005;
  // The run's own figures: a difference from Fingercheck is the Process step's, so it is left out here.
  const ownOff = offBy.filter((c) => c.label !== 'Fingercheck paid against the file');
  const blocked = !file || result.problems.length > 0 || ownOff.length > 0;

  /* After the review: Fingercheck, Rent Manager, the ledger, the bills paid (read on the server). */
  const processed = after.processed?.checks ?? null;
  const tie = after.tie ?? null;
  const processedOk = Boolean(processed && tie?.ok);
  const expectedDocs = (result.bills ?? []).filter((b: any) => b.kind === 'H' && b.amount).length
    + new Set((result.invoices ?? []).map((i: any) => i.account ?? i.location)).size;
  const postings: any[] = after.postings ?? [];
  const posted = postings.filter((p) => p.status === 'posted');
  const allPosted = expectedDocs > 0 && posted.length >= expectedDocs;
  const postedBills = posted.filter((p) => p.doc_kind === 'bill');
  const payments = after.payments ?? {};
  const paidBill = (b: any) => Boolean(payments[b.rm_id]?.paid || payments[b.rm_id]?.manual);
  const unpaid = postedBills.filter((b) => !paidBill(b));
  const gl = after.gl ?? null;
  const wire = after.wire ?? { items: [], dueOn: null, processedOn: null, periodId: null };
  /* The wire's own list, and the reminders on the run's other steps: closing waits for all of them. */
  const otherReminders = Object.values(wire.byStep ?? {}).flat() as any[];
  const wireOwnLeft = (wire.items as any[]).filter((i) => !i.done).length;
  const wireLeft = wireOwnLeft + otherReminders.filter((i) => !i.done).length;
  const wireSent = (wire.items as any[]).find((i) => i.key === 'wire_sent')?.done ?? null;

  const agent = after.agent ?? {};
  const agentDone = Boolean(agent.none || agent.judged?.done);
  // A portal that has nobody set as paid by check is not held up by the step.
  const agentOk = agentDone || !agent.who;
  const readyToClose = allPosted && processedOk && !wireLeft && agentOk;

  /* Where each step stands, worked out from the run. */
  const steps: Step[] = useMemo(() => {
    const s: Step[] = [];
    s.push({ key: 'file', n: 1, title: 'Load the Fingercheck file',
      status: file ? 'done' : 'needs_you',
      line: file ? `${fileRows.length} rows read, ${fmtDateTime(file.at)}` : 'Waiting for the file',
      open: file ? [] : ['The commission file is not loaded yet.'] });
    s.push({ key: 'rm', n: 2, title: 'Check in Rent Manager',
      status: !file ? 'locked' : rmCheck && !rmStale ? 'done' : 'needs_you',
      line: !file ? 'Unlocks when the file is in' : !rmCheck ? 'Not checked yet'
        : rmStale ? 'The file changed since the last check' : `Checked ${fmtDateTime(rmCheck.at)}`,
      open: !file ? [] : !rmCheck ? ['Rent Manager has not been read for this run.']
        : rmStale ? ['The file was loaded again after the last check: check again.'] : [] });
    s.push({ key: 'review', n: 3, title: 'Review each line',
      status: !file ? 'locked' : needsLook.length ? 'needs_you' : 'done',
      line: !file ? 'Unlocks when the file is in' : needsLook.length
        ? `${needsLook.length} of ${review.length} line${review.length === 1 ? '' : 's'} need a look` : `${review.length} lines, nothing open`,
      open: needsLook.length ? [`${needsLook.length} line${needsLook.length === 1 ? '' : 's'} need a look.`] : [] });
    s.push({ key: 'process', n: 4, title: 'Run the payroll in Fingercheck',
      status: blocked ? 'locked' : processedOk ? 'done' : 'needs_you',
      line: blocked ? 'Unlocks when every line is settled' : !processed ? 'Not processed yet'
        : `${processed.count} checks dated ${fmtDate(processed.checkDate)}${tie?.ok ? ', matching the file' : `, out by ${fmtMoney(Math.abs(tie?.difference ?? 0) / 100)}`}`,
      open: blocked ? [] : !processed ? ['Fingercheck has not processed the commission payroll yet.']
        : !tie?.ok ? [`Fingercheck paid ${fmtMoney((tie?.fingercheckCents ?? 0) / 100)}; the file says ${fmtMoney((tie?.fileCents ?? 0) / 100)}.`] : [] });
    s.push({ key: 'post', n: 5, title: 'Bill the owners in Rent Manager',
      status: allPosted ? 'done' : !processedOk || blocked ? 'locked' : 'needs_you',
      line: allPosted ? `${posted.length} in Rent Manager, ${fmtMoney(billTotal)} billed` : !processedOk || blocked ? 'Unlocks when Fingercheck has paid it'
        : `${posted.length} of ${expectedDocs} in Rent Manager`,
      open: !processedOk || blocked || allPosted ? [] : [`${expectedDocs - posted.length} bill${expectedDocs - posted.length === 1 ? '' : 's'} and invoices still to post.`] });
    /* The agent paid by check (owner, Dec 29 2026): after the owners are billed, since being on this payroll,
       and charged to the owner, is what proves a move-in on the list. */
    const aj = agent.judged;
    s.push({ key: 'agent', n: 6, title: 'Pay the agent paid by check',
      status: agentDone ? 'done' : !allPosted ? 'locked' : 'needs_you',
      line: agentDone ? (agent.none ? 'No list this month' : aj.payCents === 0 ? 'Nothing to pay on the list'
        : aj.payCents == null ? 'Paid, and the check matches the list' : `${fmtMoney(aj.payCents / 100)} paid, and the check matches the list`)
        : !allPosted ? 'Unlocks when the owners are billed' : !agent.who ? 'Say who is paid by check' : !agent.list ? 'Waiting for the list'
        : !agent.checkedAt ? 'The list is not checked yet' : aj.needs ? `${aj.needs} of ${aj.rows.length} on the list need a look`
        : aj.wrong.length ? 'The check does not match the list' : 'Ready for the check',
      open: agentDone || !allPosted ? [] : !agent.who ? ['Nobody is set as the agent paid by check.'] : !agent.list ? ['The agent’s list is not in yet.']
        : !agent.checkedAt ? ['The list has not been checked in Rent Manager.']
        : [...(aj.needs ? [`${aj.needs} unit${aj.needs === 1 ? '' : 's'} on the list need${aj.needs === 1 ? 's' : ''} a look.`] : []), ...aj.wrong,
          ...(!aj.needs && aj.rows.some((r: any) => r.pay && r.paidOn?.kind !== 'check') ? ['The check is not in Rent Manager yet.'] : [])] });
    s.push({ key: 'tovi', n: 7, title: 'Send the approver the summary',
      status: after.summary ? 'done' : blocked ? 'locked' : 'needs_you',
      line: after.summary ? `Sent ${fmtDateTime(after.summary.at)}` : blocked ? 'Unlocks when every line is settled' : 'Not sent yet',
      open: !after.summary && !blocked ? ['The approver has not had the summary.'] : [] });
    s.push({ key: 'gl', n: 8, title: 'General ledger in Rent Manager',
      status: !processedOk ? 'locked' : gl?.ok ? 'done' : 'waiting',
      line: !processedOk ? 'Unlocks when the payroll is processed' : !gl ? 'Not looked for yet'
        : gl.ok ? `All ${gl.checks} checks and the ACH match` : gl.imported ? `${gl.bad} of ${gl.checks} checks don’t match` : 'Not imported yet',
      open: [] });
    s.push({ key: 'pay', n: 9, title: 'Pay the bills in Rent Manager',
      status: !postedBills.length ? 'locked' : unpaid.length ? 'waiting' : 'done',
      line: !postedBills.length ? 'Unlocks when the bills are posted' : unpaid.length ? `${postedBills.length - unpaid.length} of ${postedBills.length} paid` : 'All paid',
      open: [] });
    /* The wire for the direct deposits (owner, Nov 23 2026): the last step before closing, locked
       until Fingercheck has processed the payroll (owner, Nov 24 2026: no ticking it early). */
    s.push({ key: 'wire', n: 10, title: 'Send the wire to Fingercheck',
      status: wireOwnLeft === 0 ? 'done' : !processed ? 'locked' : 'needs_you',
      line: wire.off && !wireSent ? 'Off: Fingercheck drafts the account, so no wire is sent'
        : wireOwnLeft === 0 ? `Sent${wireSent?.at ? ` ${fmtDateTime(wireSent.at)}` : ''}` : !processed ? 'Unlocks when Fingercheck has processed it'
        : `Due ${fmtDate(wire.dueOn)}`,
      open: wireOwnLeft && processed ? [`${wireOwnLeft} to tick: the wire${wireOwnLeft > 1 ? ' and reminders' : ''}.`] : [] });
    s.push({ key: 'close', n: 11, title: 'Close the run',
      status: closed ? 'done' : readyToClose ? 'needs_you' : 'locked',
      line: closed ? 'Closed' : readyToClose ? 'Ready to close'
        : allPosted && processedOk && !agentOk ? 'Unlocks when the agent paid by check is settled' : allPosted && processedOk ? 'Unlocks when the wire and every reminder are ticked' : 'Unlocks when the bills are in Rent Manager',
      open: [] });
    /* The wire off and not sent on this run: the step leaves the list and closing moves up (owner, Nov 24 2026).
       So does the agent's on a run closed before it had one. */
    return s.filter((x) => !(x.key === 'wire' && wire.off && !wireSent) && !(x.key === 'agent' && closed && !agent.list && !agent.none))
      .map((x, i) => ({ ...x, n: i + 1 }));
  }, [file, fileRows.length, rmCheck, rmStale, needsLook.length, review.length, blocked, processed, tie, processedOk,
    allPosted, posted.length, expectedDocs, after.summary, gl, postedBills.length, unpaid.length, billTotal, closed, wireLeft, wireOwnLeft, wireSent, wire.dueOn, wire.off,
    agent, agentDone, agentOk, readyToClose]);

  const currentKey = (steps.find((s) => s.status === 'needs_you') ?? steps.find((s) => s.status !== 'done') ?? steps[steps.length - 1]).key;
  const valid = (k: any): k is StepKey => steps.some((s) => s.key === k);
  const [sel, setSel] = useState<StepKey>(valid(startStep) ? startStep : currentKey);
  const go = (k: StepKey) => { setSel(k); router.replace(`${base}?step=${k}`, { scroll: false }); };
  const step = steps.find((s) => s.key === sel)!;
  const nextStep = steps[step.n] ?? null;
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const left = daysTo(period.processOn);

  const markOf = (s: Step): MarkState => (s.status === 'done' ? 'done' : s.key === currentKey ? 'now'
    : s.status === 'locked' ? 'locked' : s.status === 'needs_you' ? 'attention' : 'todo');
  const can = { markPaid: useCan('payroll.mark_bill_paid', 'allow'), send: useCan('payroll.send_for_approval', 'allow') };
  const mapPhases = PHASES.map((p) => ({
    title: `${p.title}\u00a0· ${steps.filter((s) => p.steps.includes(s.key) && s.status === 'done').length}/${p.steps.length}`,
    steps: steps.filter((s) => p.steps.includes(s.key)).map((s): StepItem => ({
      key: s.key, n: s.n, label: s.title, state: markOf(s), current: s.key === sel, onClick: () => go(s.key),
      tag: s.key === 'review' && needsLook.length && s.status !== 'locked' ? `${needsLook.length} open`
        : s.status === 'waiting' ? 'Waiting'
        : s.status !== 'done' && s.status !== 'locked' ? PLACE[s.key] : undefined,
    })),
  }));

  const period2 = periodLabel({ starts_on: period.startsOn, ends_on: period.endsOn });

  return (
    <Page template="flow">
      <PageHead
        crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: period2 }]}
        title={<>Commission, {period2}</>}
        badge={<Badge tone={closed ? 'neutral' : 'ok'}>{closed ? 'Closed' : 'Open'}</Badge>}
        lede={closed ? 'This run is closed. Everything that was read, changed and billed is kept with it.'
          : `${doneCount} of ${steps.length} steps done`}
        value={closed || left == null ? undefined : left === 0 ? 'Today' : String(Math.abs(left))}
        term={closed || left == null ? undefined : left === 0 ? `Due today, ${fmtDate(period.processOn)}`
          : left < 0 ? `${Math.abs(left) === 1 ? 'day' : 'days'} past the process date, ${fmtDate(period.processOn)}`
          : `${left === 1 ? 'day' : 'days'} to process, by ${fmtDate(period.processOn)}`}
        /* Reminders are in reach from every step (owner, Nov 23 2026). */
        actions={<>
          {!closed && <CommissionReminders run={run} periodId={wire.periodId} label={`Commission, ${period2}`} act={act} busy={busy} base={base} at={sel} />}
          <LinkButton size="sm" href={`${base}?details=rows&step=${sel}`}>Every figure behind the run</LinkButton>
        </>}
      />

      {file && (
        <Figures label="The run in figures" items={[
          { label: 'Rows in the file', value: String(fileRows.length), sub: `${review.length} lines after joining` },
          { label: 'Need a look', value: String(needsLook.length), tone: needsLook.length ? 'warn' : undefined,
            onClick: () => go('review'), pressed: sel === 'review' },
          { label: 'Paid to agents', value: moneyOr(sumCents(review.map((r) => r.paid))) },
          { label: 'Charged to owners', value: <Money value={sumCents(review.map((r) => (r.typeCode === 'INS' ? 0 : r.charge ?? 0))) ?? 0} /> },
        ]} />
      )}

      <div className="n-flow">
        <div className="n-flow-map n-stack">
          <StepList phases={mapPhases} label="The run’s steps" />
          {/* How many steps are done is said once, in the page head (PAY-20). */}
        </div>

        <div className="n-flow-main">
          {loose.length > 0 && (
            <Alert tone="warn" title={`${loose.length === 1 ? 'A row' : `${loose.length} rows`} left out of an earlier copy of the file ${loose.length === 1 ? 'is' : 'are'} no longer left out.`}>
              The file was loaded again after {loose.length === 1 ? 'it was' : 'they were'} left out, and the row now in that place is a
              different one, so it is counted. Leave a row out again if it should be.{' '}
              <a className="n-link" href={`${base}?details=rows&step=file`}>See the corrections</a>
            </Alert>
          )}

          <Card aria-labelledby="step-title">
            <CardBody>
              <div className="n-stack">
                <div className="n-row">
                  <span className="n-label">Step {step.n} of {steps.length}&nbsp;· {PLACE[step.key]}</span>
                  <Badge tone={TONE[step.status]}>{LABEL[step.status]}</Badge>
                </div>
                <div className="n-stack tight">
                  <h2 id="step-title" className="n-h2">{step.title}</h2>
                  <p className="n-measure n-m0">{WHY[step.key]}</p>
                  <p className="n-sub n-measure n-m0"><strong className="n-strong">Done when</strong> {DONE_WHEN[step.key]}</p>
                </div>
                {step.open.length > 0 && step.status !== 'done' && (
                  <ul className="n-marks" aria-label="Still open on this step">
                    {step.open.map((r) => <li key={r}><Mark state="attention" /><span>{r}</span><span /></li>)}
                  </ul>
                )}
                {/* The file and Rent Manager steps say what they read themselves, in more detail. */}
                {step.status === 'done' && step.key !== 'file' && step.key !== 'rm' && (
                  <ul className="n-marks"><li><Mark state="done" /><span>{step.line}</span><span /></li></ul>
                )}

                {step.key === 'file' && (
                  <FileStep run={run} file={file} fileRows={fileRows} review={review} leftOut={leftOut}
                    canEdit={canEdit} act={act} busy={busy} />
                )}
                {step.key === 'rm' && (
                  <RmStep run={run} file={file} rmCheck={rmCheck} rmStale={rmStale} review={review} canEdit={canEdit} act={act} busy={busy} />
                )}
                {step.key === 'review' && file && (
                  <ReviewStep run={run} review={review} fileRows={fileRows} adjustments={adjustments} rmCheck={rmCheck}
                    canEdit={canEdit} act={act} busy={busy} />
                )}
                {step.key === 'process' && !blocked && (
                  <ProcessStep processed={processed} tie={tie} lookedAt={after.lookedAt} period={period} />
                )}
                {step.key !== 'wire' && (wire.byStep?.[step.key] ?? []).length > 0 && (
                  <Ticks run={run} items={wire.byStep[step.key]} canEdit={canEdit} act={act} busy={busy} title="Reminders on this step" />
                )}
                {step.key === 'wire' && (
                  <WireStep run={run} wire={wire} processed={processed} canEdit={canEdit} act={act} busy={busy} periodLabel={period2} />
                )}
                {step.key === 'post' && (
                  <PostStep checks={checks} billTotal={billTotal} invTotal={invTotal} agrees={agrees} posted={posted}
                    expected={expectedDocs} job={after.job} />
                )}
                {step.key === 'agent' && (
                  <AgentStep waiting={!allPosted} run={run} agent={agent} period={period} canEdit={canEdit} act={act} busy={busy} />
                )}
                {step.key === 'tovi' && !blocked && (
                  <ApproverStep review={review} result={result} groups={groups} processed={processed} sent={after.summary} />
                )}
                {step.key === 'gl' && processedOk && <GlStep gl={gl} base={base} />}
                {step.key === 'pay' && (
                  <PayStep run={run} bills={postedBills} payments={payments} checkedAt={after.paymentsCheckedAt}
                    canMark={mayEdit && can.markPaid && !closed} act={act} busy={busy} />
                )}
                {step.key === 'close' && (
                  <p className="n-sub n-measure n-m0">
                    {closed ? 'Re-opening lets its figures change again; it is kept as it was until then.'
                      : allPosted && processedOk ? 'The payroll is processed and every bill and invoice is in Rent Manager. Unpaid bills and the ledger go on being watched after closing.'
                      : 'The run can be closed once Fingercheck has paid it and every bill and invoice is in Rent Manager.'}
                  </p>
                )}

                <StepFoot
                  reason={stepReason(step, blocked, needsLook.length, canClose, { readyToClose, canSend: can.send })}
                  action={stepAction(step, { nextStep, go, run, act, busy, canEdit, canClose, mayEdit, closed, blocked, file,
                    processedOk, readyToClose, agent, allPosted, canSend: can.send })} />
              </div>
            </CardBody>
          </Card>

          {/* The documents to post, read on the server: what goes into Rent Manager, and the button that posts it. */}
          {step.key === 'post' && panel && <div className="n-stack">{panel}</div>}

          {nextStep && (
            <Card><CardBody>
              <div className="n-row between">
                <div className="n-row">
                  <Mark state={markOf(nextStep)}>{['todo', 'now'].includes(markOf(nextStep)) ? nextStep.n : undefined}</Mark>
                  <div>
                    <div className="n-strong">Next: {nextStep.title}</div>
                    <div className="n-sub">{nextStep.line}</div>
                  </div>
                </div>
                <Button size="sm" onClick={() => go(nextStep.key)}>Go to Step {nextStep.n} &rarr;</Button>
              </div>
            </CardBody></Card>
          )}
          {currentKey !== step.key && !closed && (
            <p className="n-sub n-m0">The run itself is at{' '}
              <TextButton onClick={() => go(currentKey)}>
                Step {steps.find((s) => s.key === currentKey)!.n}: {steps.find((s) => s.key === currentKey)!.title}</TextButton>.</p>
          )}
        </div>
      </div>
    </Page>
  );
}

function stepReason(step: Step, blocked: boolean, open: number, canClose: boolean, x: any = {}) {
  if (step.key === 'review' && open) return `${open} line${open === 1 ? '' : 's'} still need${open === 1 ? 's' : ''} a look`;
  if (step.key === 'tovi' && !x.canSend) return 'Sending to the approver is not one of your permissions';
  if (step.key === 'close' && !x.readyToClose) return 'Not until the steps before it are done: the bills in Rent Manager, the agent paid by check, and every tick';
  if (step.key === 'close' && !canClose) return 'Closing a run is not one of your permissions';
  return undefined;
}

function stepAction(step: Step, x: any) {
  const next = x.nextStep as Step | null;
  const toNext = next ? <Button variant="primary" onClick={() => x.go(next.key)}>Go to Step {next.n}: {next.title}</Button> : null;
  if (step.key === 'file') return x.file ? toNext : <Button variant="primary" disabled>Load the file above</Button>;
  if (step.key === 'rm') {
    return x.canEdit && x.file && step.status !== 'done'
      ? <Button variant="primary" busy={x.busy} onClick={() => x.act(() => checkCommissionInRm(x.run.id))}>Check every line in Rent Manager</Button>
      : toNext;
  }
  if (step.key === 'review') return <Button variant="primary" disabled={step.status !== 'done'} onClick={() => next && x.go(next.key)}>Go to Step {next?.n ?? 4}: Run the payroll in Fingercheck</Button>;
  if (step.key === 'wire') return toNext;
  if (step.key === 'process') {
    return x.canEdit && !x.blocked && !x.processedOk
      ? <Button variant="primary" busy={x.busy} onClick={() => x.act(() => lookForCommissionChecks(x.run.id))}>Look for the checks in Fingercheck</Button>
      : toNext;
  }
  // The post's own button is in the documents below: one main action on the screen.
  if (step.key === 'post') return next ? <Button onClick={() => x.go(next.key)}>Go to Step {next.n}: {next.title}</Button> : null;
  if (step.key === 'agent') {
    const a = x.agent;
    if (!x.canEdit || !x.allPosted || step.status === 'done') return toNext;
    if (!a.who || !a.list || (a.checkedAt && a.judged?.needs)) return null;        // the step's own buttons do the next thing
    return <Button variant="primary" busy={x.busy} onClick={() => x.act(() => checkAgentList(x.run.id))}>
      {a.checkedAt ? 'Look for the check in Rent Manager' : 'Check the list in Rent Manager'}</Button>;
  }
  if (step.key === 'tovi') {
    return x.canEdit && x.canSend && !x.blocked
      ? <Button variant="primary" busy={x.busy} onClick={() => x.act(() => sendCommissionSummary(x.run.id))}>
          {step.status === 'done' ? 'Send it again' : 'Send the approver the summary'}</Button>
      : toNext;
  }
  if (step.key === 'gl') {
    return x.canEdit && x.processedOk && step.status !== 'done'
      ? <Button variant="primary" busy={x.busy} onClick={() => x.act(() => checkGlNow(x.run.id))}>Look for the ledger now</Button>
      : toNext;
  }
  if (step.key === 'pay') return toNext;
  if (step.key === 'close') {
    if (!x.mayEdit || !x.canClose) return <Button variant="primary" disabled>{x.closed ? 'Re-open' : 'Close the run'}</Button>;
    return x.closed
      ? <Button busy={x.busy} onClick={() => x.act(() => setRunStatus(x.run.id, 'open'))}>Re-open the run</Button>
      : <Button variant="primary" busy={x.busy} disabled={!x.readyToClose} onClick={() => x.act(() => setRunStatus(x.run.id, 'closed'))}>Close the run</Button>;
  }
  return null;
}

/* --------------------------------------------------------------- the wire */

/** The wire and this run's reminders, each ticked here (the same ticks as the regular run's). */
function WireStep({ run, wire, processed, canEdit, act, busy }: any) {
  /* Locked until the payroll is processed (owner, Nov 24 2026), as on the regular run. */
  if (!processed && !wire.items.some((i: any) => i.done)) {
    return <p className="n-sub n-m0">Opens once Fingercheck has processed the commission payroll. The wire is sent the business day after.</p>;
  }
  return (
    <div className="n-stack">
      <Ticks run={run} items={wire.items} canEdit={canEdit} act={act} busy={busy} title="The wire" />
    </div>
  );
}

/** Lines to tick on a commission step (the wire, reminders), each tick shown at once and kept on the run. */
function Ticks({ run, items, canEdit, act, busy, title }: any) {
  const [mine, setMine] = useState<Record<string, boolean>>({});
  return (
    <div className="n-stack tight">
      <h3 className="n-h3">{title}</h3>
      <ul className="n-marks" aria-label={title}>
        {(items as any[]).map((i) => {
          const done = mine[i.key] ?? Boolean(i.done);
          return (
            <li key={i.key} className={done ? 'done' : undefined}>
              <input type="checkbox" className="n-check" checked={done} disabled={!canEdit || busy} aria-label={done ? 'Untick' : 'Tick as done'}
                onChange={(e) => { const on = e.target.checked; act(() => tickItem(run.id, i.key, on, null), true,
                  { optimistic: () => { setMine((m) => ({ ...m, [i.key]: on })); return () => setMine((m) => { const n = { ...m }; delete n[i.key]; return n; }); } }); }} />
              <span>{i.text}{i.done?.by && <span className="n-sub"> — {i.done.by}{i.done.at ? `, ${fmtDateTime(i.done.at)}` : ''}</span>}</span>
              <span />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** In the run's head, at every step: add a reminder for this run (or others), and the way to the list. */
function CommissionReminders({ periodId, label, act, busy, base, at }: any) {
  const mayAdd = useCan('payroll.setup.emails', 'edit');
  const [adding, setAdding] = useState(false);
  return (
    <>
      {mayAdd && <Button size="sm" onClick={() => setAdding(true)}>Add a reminder</Button>}
      <LinkButton size="sm" variant="ghost" href={`/payroll/setup?back=${encodeURIComponent(`${base}?step=${at}`)}#reminders`}>Manage reminders</LinkButton>
      {adding && periodId && (
        <ReminderDrawer reminder={null} busy={busy} onClose={() => setAdding(false)}
          thisRun={{ periodId, runType: 'commission', label }}
          onSave={async (v) => { const r = await act(() => addReminder(v)); if (r.ok) setAdding(false); }} />
      )}
    </>
  );
}

/* --------------------------------------------------------------- step 1 */

function FileStep({ run, file, fileRows, review, leftOut, canEdit, act, busy }: any) {
  const total = fileRows.some((r: any) => r.amount == null) ? null
    : fileRows.reduce((t: number, r: any) => t + Math.round(Number(r.amount ?? 0) * 100), 0) / 100;
  const joined = fileRows.length - leftOut.length - review.length;
  return (
    <div className="n-stack">
      {canEdit && (
        <FileDrop label={file ? 'Replace the commission file' : 'Load the commission file'} busy={busy} compact={!!file}
          hint={file ? `${file.file_name ?? 'Commission Expense with Notes'}, loaded ${fmtDateTime(file.at)}`
            : 'Commission Expense with Notes, exported from Fingercheck for the period. CSV or Excel.'}
          onFile={async (b64, name) => { await act(() => importInto(run.id, 'commission', b64, name)); }} />
      )}
      {file && (
        <>
          <ul className="n-marks" aria-label="What the file came to">
            <li><Mark state="done" /><span><strong className="n-strong">{fileRows.length} rows read</strong>, {total == null ? <Hidden /> : <Money value={total} />} paid in all</span><span /></li>
            {joined > 0 && (
              <li><Mark state="done" /><span>{joined} row{joined === 1 ? ' was' : 's were'} joined with another on the same unit and type
                (an agent and a manager, say), so {review.length} lines are reviewed. Each line lists the rows behind it.</span><span /></li>
            )}
            {(file.excluded?.length ?? 0) > 0 && (
              <li><Mark state="attention" /><span>{file.excluded.length} row{file.excluded.length === 1 ? '' : 's'} in the file {file.excluded.length === 1 ? 'was' : 'were'} not read: listed below with why.</span><span /></li>
            )}
            {leftOut.length > 0 && (
              <li><Mark state="attention" /><span>{leftOut.length} row{leftOut.length === 1 ? ' is' : 's are'} left out by hand: listed below, each can be put back.</span><span /></li>
            )}
          </ul>

          {leftOut.length > 0 && <h3 className="n-h3 n-m0">Left out by hand</h3>}
          {leftOut.length > 0 && (
            <DataTable<any> compact stickyKey="commission.leftout" caption="Rows left out by hand"
              rows={leftOut} rowKey={(x) => String(x.i)}
              columns={[
                { key: 'row', label: 'Row', kind: 'num', sortValue: (x) => x.row.sourceRow, render: (x) => x.row.sourceRow },
                { key: 'employee', label: 'Paid to', sortValue: (x) => x.row.employee, render: (x) => x.row.employee },
                { key: 'unit', label: 'Unit\u00a0· type', sortValue: (x) => x.row.jobCode, render: (x) => <span className="n-mono">{x.row.jobCode}&nbsp;· {x.row.code1}</span> },
                { key: 'amount', label: 'Amount', kind: 'money', sortValue: (x) => x.row.amount, render: (x) => moneyOr(x.row.amount) },
                { key: 'act', label: '', noSort: true, className: 'num', render: (x) => (canEdit
                  ? <Button size="sm" busy={busy} onClick={() => act(() => dropImportedRow(run.id, 'commission', x.i, false))}>Put back</Button> : null) },
              ]} />
          )}

          {(file.excluded?.length ?? 0) > 0 && <h3 className="n-h3 n-m0">In the file but not read</h3>}
          {(file.excluded?.length ?? 0) > 0 && (
            <DataTable<any> compact stickyKey="commission.excluded" caption="Rows in the file that were not read"
              rows={file.excluded.map((e: any, i: number) => ({ ...e, i }))} rowKey={(e) => String(e.i)}
              columns={[
                { key: 'sourceRow', label: 'Row', kind: 'num' },
                { key: 'reason', label: 'Why' },
                { key: 'cells', label: 'What was on it', sortValue: (e) => e.cells.join(' '),
                  render: (e) => <span className="n-mono n-sub">{e.cells.filter((c: string) => c !== '').join('\u00a0· ')}</span> },
              ]} />
          )}

          <Fold flat title="Every row of the file" summary={`${fileRows.length} rows, as Fingercheck wrote them`}>
            <SourceTable rows={fileRows.map((row: any, i: number) => ({ row, i }))} />
          </Fold>
        </>
      )}
      {!file && <Empty title="No file yet">In Fingercheck: Reports › My Reports › Custom › “Commision Expense with Notes”, for {''}
        the period&rsquo;s dates. Load it here as it downloads.</Empty>}
    </div>
  );
}

/** Rows of the file as they were read: row number, who, unit, type, amount, note. */
function SourceTable({ rows, gone }: { rows: { row: any; i: number }[]; gone?: (i: number) => boolean }) {
  return (
    <DataTable<{ row: any; i: number }> compact stickyKey="commission.source" caption="Rows of the file" pageSize={200}
      rows={rows} rowKey={(x) => String(x.i)} rowClass={(x) => (gone?.(x.i) ? 'gone' : undefined)}
      columns={[
        { key: 'sourceRow', label: 'Row', kind: 'num', sortValue: (x) => x.row.sourceRow ?? x.i + 2, render: (x) => x.row.sourceRow ?? x.i + 2 },
        { key: 'employee', label: 'Paid to', sortValue: (x) => x.row.employee, render: (x) => x.row.employee },
        { key: 'jobCode', label: 'Job code', sortValue: (x) => x.row.jobCode, render: (x) => <span className="n-mono">{x.row.jobCode || '—'}</span> },
        { key: 'code1', label: 'Type', sortValue: (x) => x.row.code1, render: (x) => <span className="n-mono">{x.row.code1 || '—'}</span> },
        { key: 'amount', label: 'Amount', kind: 'money', sortValue: (x) => x.row.amount, render: (x) => moneyOr(x.row.amount) },
        { key: 'note', label: 'Note', sortValue: (x) => x.row.note ?? '', render: (x) => <span className="n-sub"><WithHidden text={x.row.note ?? ''} /></span> },
      ]} />
  );
}

/* --------------------------------------------------------------- step 2 */

const FLAG_LABEL: Record<string, string> = {
  not_found: 'Not found in Rent Manager', vacant: 'Unit empty', no_move_in: 'No move-in', early_move_in: 'Moved in before the period',
  looks_like_move_in: 'A move-in, not a renewal', no_renewal: 'No renewed lease', renewal_too_soon: 'Renewal too soon',
  transfer: 'Looks like a transfer', not_a_transfer: 'Not a transfer', back_billed: 'Already back-billed', no_rent: 'No rent in Rent Manager',
};

function RmStep({ run, file, rmCheck, rmStale, review, canEdit, act, busy }: any) {
  const counts = new Map<string, number>();
  for (const r of review) for (const f of (r.rm?.flags ?? []) as any[]) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
  const checkable = review.filter((r: any) => r.typeCode !== 'INS');
  const found = checkable.filter((r: any) => r.rm?.place).length;
  const rents = review.filter((r: any) => r.rentFrom === 'rm').length;
  if (!file) return <Empty title="Waiting for the file">Load the commission file first.</Empty>;
  return (
    <div className="n-stack">
      {!rmCheck && <p className="n-sub n-measure n-m0">Nothing has been read yet. The check reads Rent Manager only — it writes nothing — and
        takes about a minute.</p>}
      {rmCheck && (
        <>
          <ul className="n-marks" aria-label="What Rent Manager said">
            <li><Mark state={rmStale ? 'attention' : 'done'} /><span>Read {fmtDateTime(rmCheck.at)} from {(rmCheck.locations ?? []).join(', ')}
              {rmStale ? '. The file was loaded again since: check again.' : '.'}</span><span /></li>
            <li><Mark state={found === checkable.length ? 'done' : 'attention'} /><span>{found} of {checkable.length} lines found in Rent Manager (inspections are not checked).</span><span /></li>
            <li><Mark state="done" /><span>{rents} move-in and transfer rent{rents === 1 ? '' : 's'} filled in from Rent Manager where none was typed.</span><span /></li>
            {(rmCheck.errors ?? []).map((e: string) => <li key={e}><Mark state="attention" /><span>Not read: {e}</span><span /></li>)}
          </ul>
          {counts.size > 0 && (
            <DataTable<any> compact stickyKey="commission.rmflags" caption="What the check found"
              rows={[...counts.entries()].map(([kind, n]) => ({ kind, n }))} rowKey={(x) => x.kind}
              columns={[
                { key: 'kind', label: 'Found', sortValue: (x) => FLAG_LABEL[x.kind] ?? x.kind, render: (x) => FLAG_LABEL[x.kind] ?? x.kind },
                { key: 'n', label: 'Lines', kind: 'num' },
              ]} />
          )}
          {canEdit && !rmStale && (
            <div><Button size="sm" busy={busy} onClick={() => act(() => checkCommissionInRm(run.id))}>Check again</Button></div>
          )}
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- step 3 */

function ReviewStep({ run, review, fileRows, adjustments, rmCheck, canEdit, act, busy }: any) {
  const [filter, setFilter] = useState<string>('look');
  const [open, setOpen] = useState<string | null>(null);
  const rentOf = (r: any) => adjustments.find((a: any) => a.kind === 'rent_amount' && a.key === keyOf(r))?.value ?? '';
  const look = review.filter((r: any) => lineIssues(r).length > 0);
  const byType = (t: string) => review.filter((r: any) => r.typeCode === t);
  const shown = filter === 'look' ? look : filter === 'all' ? review : byType(filter);
  const line = review.find((r: any) => keyOf(r) === open) ?? null;

  return (
    <div className="n-stack">
      {!rmCheck && <Alert tone="info" title="Not checked in Rent Manager yet.">Rents are not filled in and nothing is flagged from Rent Manager until Step 2 is done.</Alert>}
      <Pills<string> label="Show" value={filter} onChange={setFilter} items={[
        { key: 'look', label: 'Need a look', count: look.length },
        { key: 'all', label: 'All lines', count: review.length },
        { key: 'MI', label: 'Move ins', count: byType('MI').length },
        { key: 'T', label: 'Transfers', count: byType('T').length },
        { key: 'R', label: 'Renewals', count: byType('R').length },
      ]} />
      <DataTable<any> stickyKey="commission.review" caption="Commission lines" rows={shown} rowKey={keyOf}
        onRowClick={(r) => setOpen(keyOf(r))} attention={(r) => lineIssues(r).length > 0}
        empty={filter === 'look' ? <Empty ok title="Every line is settled">Nothing here needs a look.</Empty> : <Empty title="No lines of this type" />}
        totalsLabel={(rs) => `Total, ${rs.length} line${rs.length === 1 ? '' : 's'}`}
        columns={[
          { key: 'unit', label: 'Unit', sortValue: (r) => r.unit ?? r.code, render: (r) => <>
            <div className="n-mono n-strong">{r.unit ?? r.code}</div>
            <div className="n-sub">{r.shortName ?? 'No property'}</div>
          </> },
          { key: 'type', label: 'Type' },
          { key: 'tenant', label: 'Tenant in Rent Manager', sortValue: (r) => r.rm?.tenant?.name ?? '', render: (r) => (r.rm?.tenant
            ? <><div>{r.rm.tenant.name}</div><div className="n-sub">Moved in {fmtDate(r.rm.tenant.moveIn)}</div></>
            : <span className="n-muted">{r.rm ? '—' : 'Not checked'}</span>) },
          { key: 'paid', label: 'Paid', kind: 'money', total: 'sum', render: (r) => moneyOr(r.paid) },
          { key: 'rent', label: 'Rent', kind: 'money', sortValue: (r) => (rentOf(r) === '' ? (r.rentFrom === 'rm' ? r.rentAmount : null) : Number(rentOf(r))),
            render: (r) => (!['MI', 'T'].includes(r.typeCode) && rentOf(r) === '' ? <span className="n-muted">—</span> : (
              <div onClick={(e) => e.stopPropagation()}>
                {canEdit ? (
                  <input className="n-input money narrow" defaultValue={rentOf(r)} key={`${keyOf(r)}|${rentOf(r)}`}
                    placeholder={r.rentFrom === 'rm' && r.rentAmount != null ? String(r.rentAmount) : ''}
                    aria-label={`Rent for ${r.unit ?? r.code}`}
                    onBlur={(e) => { if (e.target.value !== rentOf(r)) act(() => setAdjustment(run.id, 'rent_amount', keyOf(r), e.target.value)); }} />
                ) : <span className="n-mono">{rentOf(r) || (r.rentAmount ?? '—')}</span>}
                {r.rentFrom === 'rm' && <div className="n-footnote">From Rent Manager</div>}
              </div>
            )) },
          { key: 'charge', label: 'Owner charge', kind: 'money', total: 'sum', render: (r) => (r.charge != null ? <Money value={r.charge} /> : <Badge tone="warn">{r.chargeProblem ?? 'Not worked out'}</Badge>) },
          { key: 'flags', label: 'Needs a look', sortValue: (r) => lineIssues(r).length || null, render: (r) => {
            const issues = lineIssues(r);
            if (!issues.length) return r.override ? <Badge tone="neutral">Overridden</Badge> : <Badge tone="ok">Settled</Badge>;
            const kinds = ((r.rmFlags ?? []) as any[]).map((f) => FLAG_LABEL[f.kind] ?? f.kind);
            return <div className="n-stack tight">
              {kinds.slice(0, 2).map((k) => <Badge key={k} tone="warn">{k}</Badge>)}
              {issues.length > kinds.slice(0, 2).length && <span className="n-sub">{issues.length - kinds.slice(0, 2).length} more</span>}
            </div>;
          } },
          { key: 'open', label: '', noSort: true, className: 'num', render: (r) => <TextButton arrow onClick={() => setOpen(keyOf(r))}>Open</TextButton> },
        ]} />

      {line && (
        <LineDrawer run={run} line={line} fileRows={fileRows} adjustments={adjustments} canEdit={canEdit} act={act} busy={busy}
          onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

function LineDrawer({ run, line, fileRows, adjustments, canEdit, act, busy, onClose }: any) {
  const key = keyOf(line);
  const noteOf = adjustments.find((a: any) => a.kind === 'note' && a.key === key)?.value ?? '';
  const [reason, setReason] = useState('');
  const rm = line.rm;
  const issues = lineIssues(line);
  /* The rows behind the line: those it was built from, and any of its rows left out by hand. */
  const mine = fileRows.map((row: any, i: number) => ({ row, i }))
    .filter(({ row }: any) => line.sourceRows?.includes(row.sourceRow)
      || (String(row.jobCode).trim().toLowerCase() === String(line.code).trim().toLowerCase() && row.code1 === line.typeCode));
  const dropped = (i: number) => {
    const d = adjustments.find((a: any) => a.kind === 'row_drop' && a.key === `commission|${i}` && a.value);
    return !!d && dropApplies(fileRows[i], d.value);
  };
  const backBilled = rm?.flags?.some((f: any) => f.kind === 'back_billed');

  return (
    <Drawer wide title={`${line.unit ?? line.code}\u00a0· ${line.type}`} context={`${line.shortName ?? 'No property'}${rm?.place ? `\u00a0· ${rm.place.locationName}` : ''}`}
      onClose={onClose} note="Saved as you go.">
      <div className="n-stack">
        {issues.length > 0 ? (
          <ul className="n-marks" aria-label="Needs a look">
            {issues.map((t) => <li key={t}><Mark state="attention" /><span><WithHidden text={t} /></span><span /></li>)}
          </ul>
        ) : (
          <ul className="n-marks"><li><Mark state="done" /><span>{line.override ? 'Overridden: ' : 'Nothing to look at.'}
            {line.override && <WithHidden text={line.override} />}</span><span /></li></ul>
        )}

        <Figures label="This line" items={[
          { label: 'Paid', value: moneyOr(line.paid) },
          { label: 'Rent', value: line.rentAmount != null ? <Money value={line.rentAmount} /> : '—', sub: line.rentFrom === 'rm' ? 'From Rent Manager' : line.rentFrom === 'typed' ? 'Typed' : undefined },
          { label: 'Owner charge', value: line.charge != null ? <Money value={line.charge} /> : '—', tone: line.charge == null ? 'warn' : undefined },
        ]} />

        <section className="n-stack tight" aria-labelledby="rows-behind">
          <h3 id="rows-behind" className="n-h3">The rows behind this line</h3>
          <SourceTable rows={mine} gone={dropped} />
          {mine.some((x: any) => dropped(x.i)) && <p className="n-footnote n-m0">A struck row is left out by hand; put it back on Step 1.</p>}
        </section>

        <section className="n-stack tight" aria-labelledby="rm-says">
          <h3 id="rm-says" className="n-h3">What Rent Manager says</h3>
          {!rm ? <p className="n-sub n-m0">Not checked yet: run Step 2.</p> : rm.facts?.length ? (
            <ul className="n-bullets">{rm.facts.map((f: string) => <li key={f}>{f}</li>)}</ul>
          ) : <p className="n-sub n-m0">{rm.place ? 'Nothing more to say about this unit.' : 'The unit could not be found.'}</p>}
          {rm?.transfer && !(line.rmFlags ?? []).some((f: any) => f.kind === 'transfer') && (
            <div className="n-boxed">
              <div className="n-strong">Why it looks like a transfer</div>
              <p className="n-m0">{rm.transfer.reason}</p>
              <p className="n-sub n-m0">{rm.transfer.samePortfolio === false ? 'Between portfolios: the owner is billed as a move-in (45% of the rent); the agent is paid the transfer rate.'
                : rm.transfer.samePortfolio ? 'Within the portfolio: the owner is billed $50; the agent is paid the transfer rate.'
                : 'Whether it stayed in the portfolio could not be told: decide the charge by hand.'}</p>
            </div>
          )}
          {rm?.backBilled?.length > 0 && (
            <DataTable<any> compact stickyKey="commission.backbills" caption="Commission already billed on this unit"
              rows={rm.backBilled.map((b: any, i: number) => ({ ...b, i }))} rowKey={(b) => String(b.i)}
              columns={[
                { key: 'date', label: 'Posted', kind: 'date', render: (b) => fmtDate(b.date) },
                { key: 'type', label: 'For' },
                { key: 'bill', label: 'Bill', render: (b) => <span className="n-sub">{b.bill || '—'}</span> },
                { key: 'amount', label: 'Amount', kind: 'money' },
              ]} />
          )}
        </section>

        {canEdit && (
          <section className="n-stack tight" aria-labelledby="decide">
            <h3 id="decide" className="n-h3">Decide</h3>
            {(line.rmFlags?.length ?? 0) > 0 && (
              <Field label="Override the Rent Manager flags" htmlFor="override-reason"
                hint="Say why it is right as it stands. The line is billed as worked out above, and the reason is kept with the run.">
                <div className="n-inline-form n-top">
                  <textarea id="override-reason" className="n-textarea" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. New tenant after the old one skipped; this is a real move-in." />
                  <Button busy={busy} disabled={!reason.trim()}
                    onClick={async () => { const r = await act(() => setAdjustment(run.id, 'override', key, reason.trim())); if (r.ok) setReason(''); }}>
                    Override with this reason</Button>
                </div>
              </Field>
            )}
            {line.override && (
              <div className="n-row">
                <span className="n-sub">Overridden: <WithHidden text={line.override} /></span>
                <Button size="sm" variant="ghost" busy={busy} onClick={() => act(() => setAdjustment(run.id, 'override', key, null))}>Undo the override</Button>
              </div>
            )}
            {backBilled && line.charge !== 0 && (
              <div className="n-row">
                <Button size="sm" busy={busy} onClick={() => act(() => setAdjustment(run.id, 'rent_amount', key, '0'))}>Charge the owner $0.00</Button>
                <span className="n-sub">Pays the agent but bills the owner nothing, since the unit was billed already. Then override the flag.</span>
              </div>
            )}
            <Field label="Note" htmlFor="line-note" hint="Kept with the run. A note of k still clears every flag, as on the workbook.">
              <input id="line-note" className="n-input" defaultValue={noteSeed(noteOf)} key={noteOf}
                placeholder={isHiddenText(noteOf) ? 'Hidden' : undefined}
                onBlur={(e) => { if (e.target.value !== noteSeed(noteOf)) act(() => setAdjustment(run.id, 'note', key, e.target.value)); }} />
            </Field>
          </section>
        )}
        <div className="n-sub">Who was paid: <span className="n-prewrap"><WithHidden text={line.who ?? ''} /></span></div>
      </div>
    </Drawer>
  );
}

/* --------------------------------------------------------------- step 4 */

function ProcessStep({ processed, tie, lookedAt, period }: any) {
  if (!processed) {
    return (
      <div className="n-stack">
        <ol className="n-numbered">
          <li><span>In Fingercheck, Reports › My Reports › Custom › “Approved Commision Expense Exp” for {fmtDate(period.startsOn)} to {fmtDate(period.endsOn)}: it should match the lines here.</span></li>
          <li><span>Payroll Dashboard › Special Payroll: check date the day after processing, run 1, period {fmtDate(period.startsOn)} to {fmtDate(period.endsOn)}, pay schedule MNTHLY.</span></li>
          <li><span>Payroll Entry › Import pay entry data: Manual, Payroll Data, mapping “CO - Commissions Import”. Preview, then process.</span></li>
        </ol>
        <p className="n-sub n-measure n-m0">The portal looks for the checks by itself every half hour from the day after the period
          {lookedAt ? `, last at ${fmtDateTime(lookedAt)}` : ''}. Fingercheck is only read, never changed.</p>
      </div>
    );
  }
  return (
    <div className="n-stack">
      <Figures label="What Fingercheck paid" items={[
        { label: 'Checks', value: String(processed.count), sub: `Dated ${fmtDate(processed.checkDate)}` },
        { label: 'Gross', value: <Money value={processed.grossCents / 100} /> },
        { label: 'Employer tax', value: <Money value={processed.erTaxCents / 100} /> },
        { label: 'The file says', value: tie ? <Money value={tie.fileCents / 100} /> : '—', tone: tie && !tie.ok ? 'stop' : undefined },
      ]} />
      {tie && !tie.ok && (
        <Alert tone="stop" title={`Fingercheck paid ${fmtMoney(Math.abs(tie.difference) / 100)} ${tie.difference > 0 ? 'more' : 'less'} than the file.`}>
          Owners are billed only for what was paid. Leave out of the run any line Fingercheck did not pay (declined, or paid in an earlier
          run), or load the corrected file at Step 1; the bills wait until the two agree.
        </Alert>
      )}
      <Fold flat title="Who was paid" summary={`${processed.people.length} people`}>
        <DataTable<any> compact stickyKey="commission.fcpeople" caption="Who Fingercheck paid" rows={processed.people} rowKey={(x) => x.name}
          totalsLabel={(rs) => `Total, ${rs.length}`}
          columns={[
            { key: 'name', label: 'Paid to' },
            { key: 'gross', label: 'Gross', kind: 'money', total: 'sum', sortValue: (x) => x.grossCents, render: (x) => <Money value={x.grossCents / 100} /> },
          ]} />
      </Fold>
    </div>
  );
}

/* --------------------------------------------------------------- step 5 */

function PostStep({ checks, billTotal, invTotal, agrees, posted, expected, job }: any) {
  return (
    <div className="n-stack">
      <Alert tone={agrees ? 'ok' : 'stop'} title={agrees ? 'Bills and invoices agree.' : 'Bills and invoices do not agree.'}>
        Bills to owners {fmtMoney(billTotal)}, Nova’s invoices {fmtMoney(invTotal)}. {posted.length} of {expected} in Rent Manager.
        {job?.status === 'running' ? ' A post is running now.' : ''}
      </Alert>
      <DataTable<any> compact stickyKey="commission.checks" caption="Does it add up" rows={checks} rowKey={(c) => c.label}
        columns={[
          { key: 'label', label: 'Check', render: (c) => <><div className="n-strong">{c.label}</div>{c.note && <div className="n-sub"><WithHidden text={c.note} /></div>}</> },
          { key: 'expected', label: 'Expected', kind: 'money', render: (c) => moneyOr(c.expected) },
          { key: 'billed', label: 'Found', kind: 'money', render: (c) => moneyOr(c.billed) },
          { key: 'ok', label: '', noSort: true, render: (c) => (c.ok ? <Badge tone="ok">agrees</Badge> : <Badge tone="stop">out by {fmtMoney(Math.abs(c.difference ?? 0))}</Badge>) },
        ]} />
      <p className="n-footnote n-measure n-m0">Anything already in Rent Manager (imported by hand) is recognised: the very same bill or invoice
        is taken as this run’s and checked; one to the same payee on the same date for a different amount stops the post, so nothing goes in twice.</p>
    </div>
  );
}

/* --------------------------------------------------------------- step 7 */

function ApproverStep({ review, result, groups, processed, sent }: any) {
  const s = commissionSummary({ review, bills: result.bills ?? [], groups, checks: processed });
  const hidden = review.some((r: any) => r.paid == null);
  return (
    <div className="n-stack">
      {sent && <ul className="n-marks"><li><Mark state="done" /><span>Sent to {sent.to}, {fmtDateTime(sent.at)}
        {sent.final ? '' : ', before Fingercheck processed it'}.</span><span /></li></ul>}
      <h3 className="n-h3 n-m0">What they get</h3>
      <DataTable<any> compact cards={false} stickyKey="commission.summary" caption="The summary" rows={s.rows.map((r, i) => ({ ...r, i }))}
        rowKey={(r) => String(r.i)} rowClass={(r) => (r.indent ? undefined : 'strong')}
        columns={[
          { key: 'label', label: 'Figure', noSort: true, render: (r) => <span className={r.indent ? 'n-indent-1 n-sub' : undefined}>{r.label}</span> },
          { key: 'cents', label: 'Amount', kind: 'money', noSort: true, render: (r) => (hidden && /paid|tax|made|lost|1491/i.test(r.label) ? <Hidden /> : <Money value={(r.cents ?? 0) / 100} />) },
        ]} />
      {s.portfolios.length > 0 && (
        <DataTable<any> compact cards={false} stickyKey="commission.summary.portfolios" caption="By portfolio" rows={s.portfolios} rowKey={(x) => x.label}
          totalsLabel={(rs) => `Total, ${rs.length} portfolios`}
          columns={[
            { key: 'label', label: 'Portfolio' },
            { key: 'lines', label: 'Lines', kind: 'num', total: s.portfolios.reduce((t, x) => t + x.lines, 0) },
            { key: 'paidCents', label: 'Paid', kind: 'money', render: (x) => (hidden ? <Hidden /> : <Money value={x.paidCents / 100} />),
              total: hidden ? <Hidden /> : <Money value={s.portfolios.reduce((t, x) => t + x.paidCents, 0) / 100} /> },
            { key: 'chargedCents', label: 'Charged', kind: 'money', render: (x) => <Money value={x.chargedCents / 100} />,
              total: <Money value={s.portfolios.reduce((t, x) => t + x.chargedCents, 0) / 100} /> },
            { key: 'madeCents', label: 'Nova made', kind: 'money', render: (x) => (hidden ? <Hidden /> : <Money value={x.madeCents / 100} />),
              total: hidden ? <Hidden /> : <Money value={s.portfolios.reduce((t, x) => t + x.madeCents, 0) / 100} /> },
          ]} />
      )}
      <DataTable<any> compact cards={false} stickyKey="commission.summary.mix" caption="The leases" rows={s.mix} rowKey={(m) => m.label}
        columns={[
          { key: 'label', label: 'Leases', noSort: true },
          { key: 'count', label: 'Lines', kind: 'num', noSort: true },
          { key: 'billedCents', label: 'Billed', kind: 'money', noSort: true, render: (m) => <Money value={m.billedCents / 100} /> },
        ]} />
      {!hidden && s.agents.length > 0 && (
        <Fold flat title="Agents" summary={`${s.agents.length} people, with what each was paid`}>
          <DataTable<any> compact stickyKey="commission.summary.agents" caption="Agents" rows={s.agents} rowKey={(a) => a.name}
            columns={[{ key: 'name', label: 'Agent' }, { key: 'cents', label: 'Paid', kind: 'money', render: (a) => <Money value={a.cents / 100} /> }]} />
        </Fold>
      )}
      {s.notes.length > 0 && <p className="n-footnote n-m0">{s.notes.join(' ')}</p>}
    </div>
  );
}

/* --------------------------------------------------------------- step 8 */

function GlStep({ gl, base }: any) {
  return (
    <div className="n-stack">
      <ul className="n-marks">
        <li><Mark state={gl?.imported ? 'done' : 'todo'} /><span>{!gl ? 'Not looked for yet: the portal looks every half hour once the payroll is processed.'
          : gl.imported ? `The ledger for ${fmtDate(gl.checkDate)} is in Rent Manager.` : `No ledger for ${fmtDate(gl.checkDate)} in Nova South yet.`}</span><span /></li>
        {gl?.imported && <li><Mark state={gl.bad ? 'attention' : 'done'} /><span>{gl.bad ? `${gl.bad} of ${gl.checks} checks don’t match.` : `All ${gl.checks} checks match.`}</span><span /></li>}
        {gl?.imported && gl.achOk != null && <li><Mark state={gl.achOk ? 'done' : 'attention'} /><span>{gl.achOk ? 'The ACH matches.' : 'The ACH doesn’t match.'}</span><span /></li>}
        {gl?.checkedAt && <li><span /><span className="n-sub">Last looked {fmtDateTime(gl.checkedAt)}.</span><span /></li>}
      </ul>
      <div><LinkButton size="sm" href={`${base}/gl`}>Open the ledger, account by account</LinkButton></div>
    </div>
  );
}

/* --------------------------------------------------------------- step 9 */

function PayStep({ run, bills, payments, checkedAt, canMark, act, busy }: any) {
  if (!bills.length) return <Empty title="No bills in Rent Manager yet">They are listed here once Step 5 has posted them.</Empty>;
  return (
    <div className="n-stack">
      <DataTable<any> compact stickyKey="commission.pay" caption="Bills to pay" rows={bills} rowKey={(b) => String(b.rm_id)}
        columns={[
          { key: 'label', label: 'Bill', render: (b) => <><div className="n-strong">{b.label}</div><div className="n-sub">{b.location_name}&nbsp;· Bill #{b.rm_id}</div></> },
          { key: 'amount', label: 'Amount', kind: 'money' },
          { key: 'paid', label: 'Paid', sortValue: (b) => (payments[b.rm_id]?.paid || payments[b.rm_id]?.manual ? 1 : 0), render: (b) => {
            const p = payments[b.rm_id] ?? {};
            if (p.paid) return <Badge tone="ok">Paid in Rent Manager</Badge>;
            if (p.manual) return <span><Badge tone="ok">Ticked paid</Badge> <span className="n-sub"><WithHidden text={p.manual.note ?? ''} /></span></span>;
            return <Badge tone="warn">Not paid yet</Badge>;
          } },
          { key: 'act', label: '', noSort: true, className: 'num', render: (b) => {
            const p = payments[b.rm_id] ?? {};
            if (!canMark || p.paid) return null;
            return p.manual
              ? <Button size="sm" variant="ghost" busy={busy} onClick={() => act(() => markBillPaid(run.id, String(b.rm_id), false, null))}>Unmark</Button>
              : <Button size="sm" busy={busy} onClick={() => act(() => markBillPaid(run.id, String(b.rm_id), true, 'Paid; ticked by hand on the commission run'))}>Tick paid</Button>;
          } },
        ]} />
      <div className="n-row">
        {/* The same read as the hourly one, now (owner, Nov 24 2026), while any bill is unpaid. */}
        {canMark && bills.some((b: any) => !(payments[b.rm_id]?.paid || payments[b.rm_id]?.manual)) && (
          <Button size="sm" disabled={busy} onClick={() => act(() => readPaymentsNow(run.id))}>Read Rent Manager now</Button>
        )}
        <span className="n-footnote">The portal re-reads these bills from Rent Manager every hour while any is unpaid{checkedAt ? `; last read ${fmtDateTime(checkedAt)}` : ''}.</span>
      </div>
    </div>
  );
}
