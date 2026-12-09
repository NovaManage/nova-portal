import { supabaseServer } from '@/lib/supabase/server';
import { loadRunExceptions } from '@/lib/payroll-exceptions-load';
import { audienceOf, cached } from '@/lib/payroll-cache';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadTubs, tubStep } from '@/lib/appwork-tubs';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';
import { redactTubs, redactTubStep, seesAllPay, stripExceptions, stripServerOnly } from '@/lib/permissions/redact';
import { addNoteEnglish } from '@/lib/payroll-note-english';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { packetSummary } from '@/lib/payroll-packet';
import { withRm, rmConfigured, rmPostingEnabled, rmEnvironment } from '@/lib/rm-client';
import { buildDocuments, postingGate, resolveLive, type GlChoice } from '@/lib/rm-post';
import { PHASES } from '@/lib/payroll';
import { Alert, Card, CardBody, CardHead, Empty, Figures, LinkButton, fmtDate, fmtDateTime, Issues, Issue } from '@/components/ui';
import ExceptionsView from './exceptions/ExceptionsView';
import TubsView from './tubs/TubsView';
import RmPostView from './rent-manager/RmPostView';
import PacketSummary from './packet/PacketSummary';
import { PeriodUnreadable } from '../../PeriodUnreadable';

/**
 * The run's sub-pages, as parts the run's own workspace shows under (or in place of) their
 * step: the time-card review, the tubs, the approval packet and the documents to post. Each
 * reads what its page always read, with the same permission check, and answers null when
 * this person may not see it. The pages of their own (for a run that is not guided, and for
 * old links) show the same parts.
 */

const noAccess = (what: string) => (
  <Card><Empty title={`You don’t have access to ${what}`}>Ask whoever manages permissions if you need it.</Empty></Card>
);

/** Step 2: the office's time-card review. */
export async function reviewPanel(id: string, opts: { inStep?: boolean } = {}) {
  const sb = await supabaseServer();
  /* Read for whoever may see the time-card review, and said without the figures they may not
     see — each rule names what its wording reveals (lib/permissions/redact). The stored copy is
     made for exactly this person's payroll access, already stripped. */
  const reader = await payReader(sb, 'payroll.exceptions');
  if (reader.refused) return { x: null, node: noAccess('the time-card review') };
  const audience = await audienceOf(sb, 'payroll.exceptions');
  const work = async () => stripExceptions(await loadRunExceptions(reader.db, id), reader.perms);
  const x: any = audience ? await cached('exceptions', id, audience, work) : await work();
  if (!x) return { x: null, node: null };
  /* Notes in Spanish read in English, the original beneath (lib/payroll-note-english). Only for
     someone shown the notes as written; whoever may change the review sends new ones and keeps the
     answer, anyone else sees only what is kept. Added after the stored copy, on this person's own
     session, so the copy is the same as before and a kept answer shows at once. Not on Step 2's
     summary, which shows no notes. */
  if (x.snap && !opts.inStep && seesAllPay(reader.perms))
    x.noteTrouble = await addNoteEnglish(sb, id, x, holds(reader.perms, 'payroll.runs.hours', 'edit'));
  const node = !x.snap
    ? <Alert tone="warn" title="Nothing has been pulled from Fingercheck for this run yet."
        action={{ href: `/payroll/runs/${id}?step=start`, label: 'Pull from Fingercheck' }}>
        The time cards come in on the 7:00 AM weekday pull, or pull them now from Step 1.</Alert>
    : opts.inStep ? <ReviewSummary id={id} x={x} />
    : <ExceptionsView x={JSON.parse(JSON.stringify(stripServerOnly(x)))} inStep={opts.inStep} />;
  return { x, node };
}

/**
 * Step 2 of a run: where the time-card review stands, and one way to it. The whole list and the
 * 53-row sign-off used to be repeated here from the review's own page, which made the step a
 * 9,000px page beside a short step map (owner, Nov 18 2026): the work is done on that page.
 */
function ReviewSummary({ id, x }: { id: string; x: any }) {
  const flags = (x.rules ?? []).flatMap((r: any) => r.flags ?? []);
  const toDo = flags.filter((f: any) => ['open', 'sent', 'still_present'].includes(f.state)).length;
  const toAccept = flags.filter((f: any) => f.state === 'not_error_pending').length;
  const rows = x.confirmRows ?? [];
  const answered = rows.filter((r: any) => r.answer).length;
  /* The sign-off opens on the period's last working day, the Friday before payroll Monday
     (lib/payroll-exceptions-load: signOffDay); before then the loader names the day it opens. */
  const ends = x.period?.ends_on as string | undefined;
  const signOffDay = x.confirmOpensOn
    ?? (ends ? new Date(Date.parse(`${ends}T12:00:00Z`) - 86400000).toISOString().slice(0, 10) : null);
  const lastSend = (x.sends ?? []).find((s: any) => !s.is_test);
  return (
    <Card>
      <CardHead title="The time-card review"
        sub={lastSend ? `Sent to the reviewer ${fmtDateTime(lastSend.sent_at)}` : 'Not sent to the reviewer yet'}
        actions={<LinkButton href={`/payroll/runs/${id}/exceptions`}>Open the time-card review &rarr;</LinkButton>} />
      <Figures label="Where the time-card review stands" items={[
        /* Each figure opens the review showing just what it counts (owner, Nov 23 2026). */
        { label: 'To do', value: toDo, tone: toDo ? 'warn' : undefined, sub: 'with the reviewer or not sent yet',
          href: `/payroll/runs/${id}/exceptions?show=open` },
        { label: 'To accept', value: toAccept, tone: toAccept ? 'warn' : undefined, sub: 'the reviewer said “not an error”',
          href: `/payroll/runs/${id}/exceptions?show=pending` },
        { label: 'Defaults sign-off', word: true, value: x.confirmOpensOn ? `Opens ${fmtDate(signOffDay, { year: false, weekday: true })}`
            : rows.length ? `${answered} of ${rows.length} answered` : 'Nobody to confirm',
          sub: !x.confirmOpensOn && signOffDay ? `Open since ${fmtDate(signOffDay, { year: false, weekday: true })}` : undefined,
          href: `/payroll/runs/${id}/exceptions${rows.length > answered ? '?signoff=todo' : ''}#confirm` },
      ]} />
    </Card>
  );
}

/** Step 3: Rowan's tubs from AppWork. */
export async function tubsPanel(id: string, opts: { inStep?: boolean } = {}) {
  const sb = await supabaseServer();
  const perms = await myPermissions();
  /* The tub rates are setup rate values, read for whoever may see the Tubs step so every job
     is priced and billed; his pay and the pay rates are stripped below for anyone without
     contractor pay or rate values (Back-charges decides tubs but does not see his pay). */
  // The rates table holds typed notes too: readable with one's own session only with all pay.
  const rates = await payReader(sb, 'payroll.tubs');
  if (rates.refused) return { view: null, node: noAccess('the tubs') };
  /* The orders, decisions and translations hold what people typed: readable with one's own session
     only with every pay figure, so read for anyone else (after the Tubs check above), and the
     notes are hidden below (redactTubs). */
  const tubs = await tableReader(sb, 'appwork_tub_orders');
  if (tubs.refused) return { view: null, node: noAccess('the tubs') };
  /* Notes not translated yet are translated now and kept — by someone who may change the tubs. For
     anyone who may only view, looking sends nothing and keeps nothing: the kept translations are
     shown, and the rest as written (for them, typed notes are hidden whole anyway). */
  const mayKeep = holds(perms, 'payroll.tubs', 'edit');
  const whole = await loadTubs(tubs.db, id, { translate: mayKeep, ratesDb: rates.db });
  if (!whole) {
    // The run is there but its period can't be read: say so rather than a not-found page.
    const { data: run } = await tubs.db.from('payroll_runs').select('id').eq('id', id).maybeSingle();
    return { view: null, node: run ? <PeriodUnreadable /> : null };
  }
  const step = redactTubStep(tubStep(whole), perms);
  const view = redactTubs(whole, perms);
  const canEdit = holds(perms, 'payroll.tubs', 'edit') && holds(perms, 'payroll.decide_tubs', 'allow') && !view.closed;
  /* Where this sits in the run, from the run's own list of steps, so the numbers never drift. */
  const order = PHASES.flatMap((p) => p.steps);
  const phase = PHASES.find((p) => p.steps.includes('tubs'))!;
  const nav = { n: order.indexOf('tubs') + 1, of: order.length, phase: phase.title,
    next: { n: order.indexOf('entry') + 1, title: 'Payroll Entry in Fingercheck', href: `/payroll/runs/${id}?step=entry` } };
  return { view, node: <TubsView view={JSON.parse(JSON.stringify(stripServerOnly(view)))} step={step} nav={nav} canEdit={canEdit} inStep={opts.inStep} /> };
}

/** Step 7: what goes to the approver — the summary and the audit workbook. The approver gets the link; there is no email to copy (owner, Nov 24 2026). */
export async function packetPanel(id: string) {
  /* The packet is bills and totals only, the same for everyone who may see the run. */
  const reader = await payReader(await supabaseServer());
  if (reader.refused) return { full: null, node: noAccess('this run') };
  const full = await computeRunFull(reader.db, id);
  if (!full) return { full: null, node: null };
  const s = packetSummary(full as any);
  const blocked = (full.result.checks ?? []).some((c: any) => c.ok === false) || (full.result.problems ?? []).length > 0;
  const rows = s.rows.map((r: any, i: number) => ({ ...r, i, diff: r.actual != null && r.estimate != null ? r.actual - r.estimate : null }));
  const node = (
    <>
      {full.fc?.mode === 'preview' && (
        <Alert tone="warn" title="Preview: exact figures, payroll not yet processed.">
          {full.fc?.previewSource === 'register'
            ? 'These come from the Preview check register downloaded at Fingercheck’s Preview step, with contractors from their punches. They can still change until the payroll is processed.'
            : 'These come from the checks Fingercheck computed on its Preview step. They are exact as of the pull but can still change until the payroll is processed.'}
        </Alert>
      )}
      {full.fc?.mode === 'mixed' && (
        <Alert tone="stop" title="Blocked">Fingercheck returned processed and preview checks together. Pull again once processing has finished.</Alert>
      )}
      {full.fc?.mode === 'estimate' && (
        <Alert tone="warn" title="Estimated figures">From Fingercheck data as of {fmtDateTime(full.fc.pulledAt)}. The packet shows actual figures beside them once the checks exist.</Alert>
      )}
      {/* Which check and how many rows, each with the way to it (the gaps themselves can be one person's pay,
          so they are said on the run's steps, where they are hidden from whoever may not see them). */}
      {blocked && (
        <Issues title="Not ready to send">
          {(full.result.checks ?? []).filter((c: any) => c.ok === false).map((c: any) => (
            <Issue key={c.label} tone="stop" what={`${c.label}: doesn’t match`} item="It has to match to the penny before the approver sees the figures."
              fix={{ label: 'Find the gap', href: `/payroll/runs/${id}?step=figures` }} />
          ))}
          {(full.result.problems ?? []).length > 0 && (
            <Issue tone="stop" what={`${full.result.problems.length} row${full.result.problems.length === 1 ? '' : 's'} on the run still need${full.result.problems.length === 1 ? 's' : ''} a decision`}
              item="Step 9 names each one and where it is settled." fix={{ label: 'See each row', href: `/payroll/runs/${id}?step=post` }} />
          )}
        </Issues>
      )}
      <Card clip>
        <CardHead title="Approval packet" sub="The summary the approver sees on his link, and the audit workbook."
          actions={<><a className="n-btn sm" href={`/payroll/runs/${id}/packet/zip`}>Download the packet (.zip)</a>
            <a className="n-btn sm" href={`/payroll/runs/${id}/packet/workbook`}>Download the audit workbook</a></>} />
        <PacketSummary rows={rows} est={Boolean(s.est)} act={Boolean(s.act)} exactLabel={s.exactLabel} />
      </Card>
    </>
  );
  return { full, node };
}

/** Step 9: every document this run puts in Rent Manager, each with its lines, posted one at a time. */
export async function documentsPanel(id: string) {
  const sb = await supabaseServer();
  /* What is posted is bills and charges, the same for everyone who may see the run: the run is
     worked out in full (read for them where needed) and only the documents are handed on. */
  const reader = await payReader(sb);
  if (reader.refused) return { full: null, node: noAccess('this run') };
  const full = await computeRunFull(reader.db, id);
  if (!full) return { full: null, node: null };
  const [{ data: mappings }, { data: postings }, { data: overrides }, { data: job }] = await Promise.all([
    sb.from('payroll_rm_mappings').select('*'),
    sb.from('payroll_rm_postings').select('*').eq('run_id', id),
    sb.from('payroll_rm_gl_overrides').select('*').eq('run_id', id).is('cleared_at', null),
    sb.from('payroll_rm_jobs').select('*').eq('run_id', id).order('started_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const posting = job?.status === 'running';
  const gate = postingGate(full);
  let docs = buildDocuments(full, mappings ?? [], overrides ?? []);
  let glAccounts: Record<number, GlChoice[]> = {};
  let lookupError: string | null = null;
  if (rmConfigured()) {
    // While a post is running it holds the login: the page does not wait on it.
    try { ({ docs, glAccounts } = await withRm((rm) => resolveLive(rm, docs), { waitMs: posting ? 1500 : 20_000 })); }
    catch (e: any) {
      lookupError = posting ? 'Rent Manager is busy with the post running now; this page fills in its IDs once it finishes.'
        : String(e?.message ?? e);
    }
  } else {
    lookupError = 'Rent Manager is not connected, so units, accounts and charge types were not looked up.';
  }
  return {
    full,
    node: (
      <RmPostView
        runId={id}
        status={{ environment: rmEnvironment(), posting: rmPostingEnabled(), configured: rmConfigured() }}
        gate={gate}
        lookupError={lookupError}
        docs={docs.map(({ body, ...d }) => ({ ...d, ready: Boolean(body) }))}
        postings={postings ?? []}
        glAccounts={glAccounts}
        overrides={overrides ?? []}
        job={job ?? null}
      />
    ),
  };
}
