import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { loadGuide } from '@/lib/payroll-guide';
import { audienceOf, cached } from '@/lib/payroll-cache';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';
import { guideWithoutParts, guideWithoutReview, guideWithoutTubs, hideTyped, redactAgentView, redactFull, redactGuide, stripExceptions, stripServerOnly } from '@/lib/permissions/redact';
import { holds } from '@/lib/permissions/server';
import { withRowIds } from '@/lib/permissions/row-id';
import { loadRunExceptions } from '@/lib/payroll-exceptions-load';
import { schedulerLook } from '@/lib/scheduler-calls';
import { readDemo } from '@/lib/payroll-demo-actions';
import { demoOverlay } from '@/lib/payroll-demo';
import RunView from './RunView';
import RunPartView from './RunPartView';
import { runPart } from '@/lib/payroll-part';
import RunGuide from './RunGuide';
import CommissionGuide from './CommissionGuide';
import { documentsPanel, packetPanel, reviewPanel } from './panels';
import { Page, PageHead } from '@/components/ui';
import { Suspense } from 'react';
import PanelLoading from './PanelLoading';
import { PeriodUnreadable } from '../../PeriodUnreadable';

export const dynamic = 'force-dynamic';
// A pull from Fingercheck makes a dozen calls in a row.
export const maxDuration = 300;

const TABS = new Set(['import', 'rows', 'working', 'review', 'bills']);

export default async function RunPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ details?: string; step?: string; demo?: string; open?: string }>;
}) {
  const { id } = await params;
  const { details, step, demo, open } = await searchParams;
  const sb = await supabaseServer();
  /* Someone limited to certain properties sees only the bills and back-charges to their
     properties (lib/payroll-part); the rest of the run is never read for them. */
  const part = await runPart(sb, id);
  if (part === 'none') notFound();
  if (part) return <RunPartView part={JSON.parse(JSON.stringify(part))} />;
  /* Pay figures are read for whoever may see the run and stripped to what they may see:
     the person's own session reads the pay snapshots only when they hold every figure. */
  const reader = await payReader(sb);
  if (reader.refused) notFound();
  const { db, perms } = reader;

  /* A contractors & payroll run on Fingercheck is worked through step by step;
     the full view of the figures is one click away, under "See the details".
     The guide is read from its stored copy while nothing it reads has changed. */
  const { data: kind } = await db.from('payroll_runs').select('run_type, input_source, payroll_periods(starts_on)').eq('id', id).maybeSingle();
  if (!kind) notFound();
  if (!(kind as any).payroll_periods) return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: 'This run' }]}
        title="This run" />
      <PeriodUnreadable />
    </Page>
  );
  const guided = kind.run_type === 'regular' && kind.input_source === 'api';
  /* The guide is built from the time-card review as well. Someone who may see Pay runs but not
     the review (payroll.exceptions) is not shown what it says: the review step keeps only where it
     stands, and the to-dos taken from its flags are said as a count. */
  const seesReview = holds(perms, 'payroll.exceptions', 'view');
  /* The same for the Tubs step (payroll.tubs): the guide reads his orders and the decisions with a
     reader checked for Pay runs, so without Tubs the step keeps only where it stands. */
  const seesTubs = holds(perms, 'payroll.tubs', 'view');
  /* Looking writes nothing for someone who may only view: the previous run's figures are worked
     out for the page but kept only by someone with Edit on Pay runs (or the server's own jobs). */
  const keep = holds(perms, 'payroll.runs', 'edit');
  const forPerson = (g: any) => {
    const r = seesReview ? g : guideWithoutReview(g);
    // Any other step whose part of Pay runs is None keeps only where it stands (owner, Nov 2026).
    return guideWithoutParts(seesTubs ? r : guideWithoutTubs(r), perms);
  };
  const exceptionsFor = async () => stripExceptions(await loadRunExceptions(db, id), perms);

  /* A test run: the same guide, worked out against the person's own sandbox state instead
     of the run's. Never through the stored copy — a test must not be able to leave its
     state where the office would read it as the real thing. */
  if (guided && !details && demo) {
    const sandbox = await readDemo(id);
    if (!sandbox) notFound();
    const [guide, scheduler] = await Promise.all([
      // The review it reads is stripped for this person, as on the real run.
      loadGuide(db, id, null, { state: sandbox.state, asOpen: true, exceptions: exceptionsFor, keep }),
      schedulerLook(sb),
    ]);
    if (!guide) notFound();
    const shown = JSON.parse(JSON.stringify(stripServerOnly(forPerson(redactGuide(demoOverlay(guide, sandbox.state), perms)))));
    /* No step's own work is shown inside a test run: those parts act on the real run. */
    return <RunGuide guide={shown} scheduler={scheduler} startStep={step ?? null}
      demo={{ log: sandbox.log ?? [], startedAt: sandbox.created_at }} />;
  }

  if (guided && !details) {
    /* The step in the address has its own work read at once, beside the guide rather than after
       it; it streams in (panelSlot) so the guide never waits for it. */
    const early = step ? panelFor(id, step, open ?? null) : null;
    early?.catch(() => null);
    const audience = await audienceOf(sb);
    /* The scheduler's state is read beside the guide, never stored in it: the
       stored copy only changes when a payroll table does, and a refused call
       changes nothing in payroll — which is the whole trouble with it.
       What is stored is already stripped for this audience, the exceptions it reads too
       (the same stored copy the time-card review page shows them). */
    const guideFor = async () => forPerson(redactGuide(await loadGuide(db, id, null,
      { exceptions: () => audience ? cached('exceptions', id, audience, exceptionsFor) : exceptionsFor(), keep }), perms));
    const [guide, scheduler] = await Promise.all([
      audience ? cached('guide', id, audience, guideFor) : guideFor(),
      schedulerLook(sb),
    ]);
    if (!guide) notFound();
    // What never leaves the server comes off at the hand-off too, whatever the stored copy holds.
    const shown = JSON.parse(JSON.stringify(stripServerOnly(guide)));
    return <RunGuide guide={shown} scheduler={scheduler} startStep={step ?? null} open={open ?? null}
      panel={panelSlot(id, step ?? shown.currentKey, open ?? null, early)} />;
  }

  const whole = await computeRunFull(db, id);
  if (!whole) notFound();
  /* Everything below goes to the browser: stripped here, once, of what this person may not see. */
  /* Each imported row carries the server's keyed id of it, made before anything is stripped: a
     correction names the row by it, and what the row read is taken from the server's copy. */
  const redacted = redactFull({ ...whole, forView: withRowIds(whole.forView) }, perms);
  /* Billing and back-charges set to None: the bills never reach the page (owner, Nov 2026). */
  const noBills = (r: any) => (r ? { ...r, bills: [], invoices: [], backCharges: [] } : r);
  const full = holds(perms, 'payroll.runs.billing') ? redacted
    : { ...redacted, result: noBills(redacted.result), estimateResult: noBills(redacted.estimateResult) };
  const { run, period, ref, adjustments, forView, fc, result, estimateResult } = full;

  /* Once the actual figures arrive, each bill shows the estimate beside it.
     A bill is its header line: one per group, carrying the group's total. */
  const estimateBills: Record<string, number> | null = estimateResult
    ? Object.fromEntries((estimateResult.bills ?? [])
        .filter((b: any) => b.kind === 'H').map((b: any) => [b.group, Number(b.amount ?? 0)]))
    : null;

  const groups = (ref.groups as any[]).filter((g) => g.run_type === run.run_type);
  const runProps = { id: run.id, status: run.status, run_type: run.run_type, input_source: run.input_source };

  /* A commission run is worked through step by step, as the contractors & payroll run is; every
     figure behind it (the files, the source rows, the working) is one click away under ?details. */
  if (run.run_type === 'commission' && !details) {
    const after = await commissionAfter(sb, id, perms, whole);
    /* The documents to post open under their step, as on the fortnightly run (./panels). */
    const panel = step === 'post' ? (await documentsPanel(id)).node : null;
    return (
      <CommissionGuide run={runProps} period={period} inputs={forView} adjustments={adjustments}
        result={JSON.parse(JSON.stringify(result))}
        groups={groups.map((g: any) => ({ key: g.key, label: g.label, location: g.location_key }))} startStep={step ?? null}
        after={JSON.parse(JSON.stringify(after))} panel={panel} />
    );
  }

  return (
    <RunView
      /* Only the run fields the view uses: the row also carries typed notes (its own and its
         period's), which have no business in the browser. */
      run={{ id: run.id, status: run.status, run_type: run.run_type, input_source: run.input_source,
        payroll_run_types: run.payroll_run_types ? { label: run.payroll_run_types.label } : null,
        payroll_periods: run.payroll_periods ? { starts_on: run.payroll_periods.starts_on, ends_on: run.payroll_periods.ends_on,
          process_on: run.payroll_periods.process_on } : null }}
      period={period}
      inputs={forView}
      adjustments={adjustments}
      result={JSON.parse(JSON.stringify(result))}
      groups={groups}
      fc={fc ? JSON.parse(JSON.stringify({ ...fc, people: undefined, estimate: fc.estimate
        ? { snapshotId: fc.estimate.snapshotId, pulledAt: fc.estimate.pulledAt } : null })) : null}
      estimateBills={estimateBills}
      properties={ref.properties.map((p: any) => ({
        short_name: p.shortName, payroll_location: p.payrollLocation }))}
      initialTab={details && TABS.has(details) ? details : 'import'}
      guided={guided || run.run_type === 'commission'}
      backStep={step ?? null}
    />
  );
}

/**
 * What a commission run has done after its review: Fingercheck's checks, what went to Rent Manager,
 * the ledger, the bills paid, and the summary sent to the approver. Read with the person's own session where
 * the table allows it and through the readers where it holds pay or typed words; a note typed when a
 * bill was ticked paid by hand is hidden whole for anyone without every pay figure.
 */
async function commissionAfter(sb: any, id: string, perms: any, whole: any) {
  const [guide, { data: postings }, { data: job }] = await Promise.all([
    tableReader(sb, 'payroll_run_guide').then((r) => r.db.from('payroll_run_guide').select('state').eq('run_id', id).maybeSingle()),
    sb.from('payroll_rm_postings').select('doc_key, doc_kind, label, amount, status, rm_id, tie_ok, location_name, finished_at').eq('run_id', id),
    sb.from('payroll_rm_jobs').select('status, done, total, message, finished_at').eq('run_id', id)
      .order('started_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const { data: gl } = await (await payReader(sb)).db.from('payroll_gl').select('checked_at, check_date, result').eq('run_id', id).maybeSingle();
  const st = (guide as any)?.data?.state ?? {};
  const tie = (gl as any)?.result?.tie ?? null;
  const payments = Object.fromEntries(Object.entries(st.payments ?? {}).map(([rmId, p]: any) => [rmId, {
    paid: Boolean(p?.paid), allocated: p?.allocated ?? null, checkedAt: p?.checked_at ?? null,
    manual: p?.manual ? { at: p.manual.at, note: hideTyped(p.manual.note ?? null, perms) } : null }]));
  return {
    processed: st.commission?.processed ?? null, lookedAt: st.commission?.lookedAt ?? null,
    tie: whole.commissionChecks?.tie ?? null,
    summary: st.commission?.summary ? { at: st.commission.summary.at, to: st.commission.summary.to, final: st.commission.summary.final } : null,
    postings: postings ?? [], job: job ?? null,
    gl: gl ? { checkedAt: (gl as any).checked_at, checkDate: (gl as any).check_date, imported: Boolean(tie?.imported),
      ok: Boolean(tie?.ok), checks: (tie?.checks ?? []).length, bad: (tie?.checks ?? []).filter((c: any) => !c.ok).length,
      achOk: tie?.ach?.ok ?? null } : null,
    payments, paymentsCheckedAt: st.paymentsCheckedAt ?? null,
    wire: await commissionWire(sb, whole, st),
    agent: await commissionAgent(sb, whole, st, perms),
  };
}

/**
 * The agent paid by check (owner, Dec 29 2026): their list judged against this run's lines and what Rent
 * Manager said (lib/payroll-commission-agent), stripped of what this person may not see.
 */
async function commissionAgent(sb: any, whole: any, st: any, perms: any) {
  const { AGENT_SETTING, codeKey, judgeAgentList, listTotalsAgree, readAgentSetting } = await import('@/lib/payroll-commission-agent');
  const { data: setting } = await sb.from('payroll_settings').select('value').eq('key', AGENT_SETTING).maybeSingle();
  const who = readAgentSetting((setting as any)?.value);
  const kept = st.commission?.agent ?? {};
  const canSet = holds(perms, 'payroll.setup.emails', 'edit') && holds(perms, 'payroll.runs', 'edit');
  // Rent Manager's location names, for choosing where the vendor is: read only for whoever may choose.
  const { data: locs } = canSet
    ? await supabaseAdmin().from('rm_properties').select('location_id, location_name').is('gone_at', null) : { data: [] };
  const list = kept.list ?? null;
  // A list changed after the check was not checked.
  const rm = kept.rm && list && String(kept.rm.at) >= String(list.at) ? kept.rm : null;
  const judged = list && who ? judgeAgentList({
    lines: list.lines, units: whole.ref.units, review: whole.result.review ?? [],
    period: { startsOn: whole.period.startsOn, endsOn: whole.period.endsOn },
    findings: rm?.findings ?? null, payments: rm?.payments ?? [], decisions: kept.decisions ?? {}, amountCents: who.amountCents,
    moveInShare: Number(whole.ref.commissionTypes.get('MI')?.percentOfRent ?? 0.45),
  }) : null;
  return redactAgentView({
    who, canSet, locations: [...new Map(((locs ?? []) as any[]).map((l) => [Number(l.location_id), String(l.location_name)])).entries()]
      .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    none: kept.none?.at ?? null, checkedAt: rm?.at ?? null,
    list: list ? { at: list.at, fileName: list.fileName ?? null, other: list.other ?? [], count: list.lines.length,
      totalsAgree: who ? listTotalsAgree({ lines: list.lines, totals: list.totals ?? [] }, who.amountCents) : null } : null,
    judged: judged && { ...judged, distinct: new Set(list.lines.map((l: any) => codeKey(l.code))).size },
  }, perms);
}

/**
 * The commission payroll's wire to Fingercheck (owner, Nov 23 2026): the same step as the regular
 * run's Step 12, due the business day after Fingercheck processed it (when the portal found its
 * checks), ticked by hand, with the reminders that are on this run. Reminder words are setup text,
 * not pay; who ticked is a name.
 */
async function commissionWire(sb: any, whole: any, st: any) {
  const { WIRE_KEY, WIRE_SETTING, processedOn, reminderOnRun, wireDueOn, wireStepOn } = await import('@/lib/payroll-wire');
  const { data: wireSetting } = await sb.from('payroll_settings').select('value').eq('key', WIRE_SETTING).maybeSingle();
  const wireOn = wireStepOn((wireSetting as any)?.value);
  const processedAt = st.commission?.processed?.at ?? null;
  const proc = processedAt ? processedOn({ processed: { at: processedAt } }, true) : null;
  const { commissionStepFor } = await import('@/lib/payroll-reminder-steps');
  const { data: rems } = await sb.from('payroll_reminders').select('id, text, step_key, run_type, period_ids, sort_order, created_at')
    .eq('active', true).order('sort_order').order('created_at');
  const run = { run_type: 'commission', period_id: whole?.run?.period_id ?? null };
  const { data: profiles } = await sb.from('profiles').select('id, full_name');
  const nameOf = (id: string | null | undefined) => ((profiles ?? []) as any[]).find((p) => p.id === id)?.full_name ?? null;
  const tickOf = (key: string) => { const t = st.checklist?.[key]; return t ? { at: t.at ?? null, by: nameOf(t.by), skipped: Boolean(t.note) } : null; };
  /* Each reminder on the commission step of its key, or with the wire (lib/payroll-reminder-steps). */
  /* With the wire off (lib/payroll-wire), a reminder set on the wire is off too; one that only falls to
     the wire because this run has no step of its kind goes to closing instead, so it is not lost. */
  const mine = ((rems ?? []) as any[]).filter((r) => reminderOnRun(r, run) && (wireOn || r.step_key !== 'wire'))
    .map((r) => { const step = commissionStepFor(String(r.step_key));
      return { step: !wireOn && step === 'wire' ? 'close' : step, key: `rem:${r.id}`, text: String(r.text), done: tickOf(`rem:${r.id}`) }; });
  const byStep: Record<string, { key: string; text: string; done: any }[]> = {};
  for (const r of mine.filter((x) => x.step !== 'wire')) (byStep[r.step] ??= []).push({ key: r.key, text: r.text, done: r.done });
  return {
    processedOn: proc, dueOn: wireDueOn(proc), periodId: run.period_id, byStep, off: !wireOn,
    items: !wireOn ? [] : [
      ...mine.filter((x) => x.step === 'wire').map((r) => ({ key: r.key, text: r.text, done: r.done })),
      { key: WIRE_KEY, text: 'Send Fingercheck the wire for the direct deposits.', done: tickOf(WIRE_KEY) },
    ],
  };
}

/**
 * The step's own work, read here so the run is one workspace: the time-card review's summary
 * under its step (the review and the tubs have pages of their own), and the approval packet and the documents to post opened in place
 * (`?open=`). Each is read with its own permission check (./panels), and only for the step on
 * screen, so a run's page costs no more than the page it replaces.
 */
/** Which step has its own work on screen, and which sub-view of it. */
function panelKey(step: string, open: string | null): { key: string; open: string | null } | null {
  if ((step === 'review' || step === 'tubs') && !open) return { key: step, open: null };
  if (step === 'tovi' && open === 'packet') return { key: step, open };
  if (step === 'post' && open === 'documents') return { key: step, open };
  return null;
}

/**
 * The step's own work, streamed: the guide is on screen at once and the work fills in under its
 * step, in place, with what is loading named (./PanelLoading). Before, the page waited for the
 * guide and then for the work, one after the other, and showed nothing until both were read.
 */
function panelSlot(id: string, step: string, open: string | null,
  early: Promise<{ node: React.ReactNode } | null> | null) {
  const k = panelKey(step, open);
  if (!k) return null;
  return { ...k, node: (
    <Suspense fallback={<PanelLoading step={k.key} />}>
      <PanelNode work={early ?? panelFor(id, step, open)} />
    </Suspense>
  ) };
}
async function PanelNode({ work }: { work: Promise<{ node: React.ReactNode } | null> }) {
  return <>{(await work)?.node ?? null}</>;
}

async function panelFor(id: string, step: string, open: string | null) {
  if (step === 'review' && !open) return { key: 'review', open: null, node: (await reviewPanel(id, { inStep: true })).node };
  /* The tubs, like the time-card review, are worked on their own page: the step sums them up and
     has the button to it. One was under its step and the other a page away (owner, Nov 23 2026). */
  if (step === 'tovi' && open === 'packet') return { key: 'tovi', open, node: (await packetPanel(id)).node };
  if (step === 'post' && open === 'documents') return { key: 'post', open, node: (await documentsPanel(id)).node };
  return null;
}
