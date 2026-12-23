'use client';

/**
 * Step 3 of the run: Rowan's tubs.
 *
 * Under the step in the run's workspace (`inStep`) the step's own card says where it stands;
 * on its own page the head does. Below, his jobs sit in piles by what is left to do with them,
 * so the work is the pile you are on and nothing else: to decide, already billed by hand, in
 * this run, left out, and paid before.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Hidden, WithHidden } from '@/components/Hidden';
import { useToast } from '@/components/Toast';
import { plainError } from '@/lib/plain-error';
import type { TubsView as View, TubJob, tubStep } from '@/lib/appwork-tubs';
import { SCOPE_LABEL, isMakeReadyJob, tubRef, TubRef, appworkLink, type Scope, type Photo } from '@/lib/appwork-tubs-core';
import {
  pullTubsNow, includeTub, includeReadyTubs, leaveOutTub, reopenTub, setTubScope, confirmTubUnit, billedByHandPaid, acceptTubFlag,
} from '@/lib/appwork-tub-actions';
import {
  TextButton, Alert, Badge, Button, Card, CardBody, CardFoot, CardHead, DataTable, Disclosure, DL, Drawer, Empty, Field, Figures, Icon, LinkButton,
  Seg, Pills, Thumbs, fmtDate, fmtDateTime, fmtMoney, fmtTime, type Column, type Tone,
} from '@/components/ui';

const money = (n: number | null | undefined) => (n == null ? '—' : fmtMoney(n));
/* The portal's dates and times (Nov 16, 2026, 10:02 AM, New York), not AppWork's 11/16/2026. */
const nyWhen = (iso: string) => (!iso ? '' : Number.isNaN(new Date(iso).getTime()) ? iso : `${fmtDate(iso)}, ${fmtTime(iso)}`);
/* AppWork's stored day, read as the date it names (a timestamp's own day, not shifted to New York). */
const usDay = (iso: string) => (iso ? fmtDate(iso.slice(0, 10)) : '');
/* His pay, or Hidden for someone not given it (the server sent none: lib/permissions/redact redactTubs). */
const payOf = (view: View, n: number | null | undefined) => ((view as any).hidden?.pay ? <Hidden /> : money(n));
/* A job from the make-ready board (a negative number) has its photos on the board's task. */
const photoSrc = (p: Photo) => (isMakeReadyJob(p.orderId)
  ? `/api/appwork/mr-photo/${-p.orderId}/${encodeURIComponent(p.uuid)}`
  : `/api/appwork/photo/${p.orderId}/${encodeURIComponent(p.uuid)}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Act = () => Promise<{ ok: boolean; message?: string; error?: string }>;
type Step = ReturnType<typeof tubStep>;
type Pile = 'decide' | 'billed' | 'included' | 'other' | 'declined' | 'earlier';

const isBilled = (j: TubJob) => j.flags.some((f) => f.key.startsWith('billed:'));
const pileOf = (j: TubJob): Pile => j.status === 'open' ? (isBilled(j) ? 'billed' : 'decide')
  : j.status === 'included' ? 'included' : j.status === 'excluded' || j.status === 'elsewhere_run' ? 'other'
  : j.status === 'declined' ? 'declined' : 'earlier';

export default function TubsView({ view, step, canEdit, inStep = false }: { view: View; step: Step; canEdit: boolean; inStep?: boolean }) {
  const router = useRouter();
  // The step's line without its "Done:" prefix (the badge says that), and the reasons it doesn't already say.
  const stepLead = step.text.replace(/^(Done|Needs you|Up to date): /, '');
  const extraReasons = step.reasons.filter((r) => r.toLowerCase() !== stepLead.toLowerCase());
  const toast = useToast();
  const [busy, start] = useTransition();
  const run = useCallback((fn: Act) => start(async () => {
    const r = await fn();
    if (r.ok) toast(r.message ?? 'Saved.'); else toast(r.error ?? 'That did not work.', false);
    router.refresh();
  }), [router, toast]);

  const all = useMemo(() => [...view.cards.flatMap((c) => c.jobs), ...view.done], [view]);
  const piles = useMemo(() => {
    const m: Record<Pile, TubJob[]> = { decide: [], billed: [], included: [], other: [], declined: [], earlier: [] };
    for (const j of all) m[pileOf(j)].push(j);
    return m;
  }, [all]);
  const firstPile: Pile = piles.decide.length ? 'decide' : piles.billed.length ? 'billed' : piles.included.length ? 'included' : 'decide';
  const [pile, setPile] = useState<Pile>(firstPile);
  /* Only when the pile you were on empties under you (its last job decided) does the page move on;
     a tab chosen while empty stays open and says there is nothing in it (owner, Dec 8 2026: an empty
     tab used to jump straight back, as if it would not load). */
  const had = useRef({ pile, n: piles[pile].length });
  useEffect(() => {
    const was = had.current;
    if (was.pile === pile && was.n > 0 && !piles[pile].length && piles[firstPile].length) setPile(firstPile);
    had.current = { pile, n: piles[pile].length };
  }, [piles, pile, firstPile]);

  const t = view.totals;
  const PILES: { key: Pile; label: string }[] = [
    { key: 'decide', label: 'To decide' },
    { key: 'billed', label: 'Billed by hand already' },
    { key: 'included', label: 'In this run' },
    { key: 'other', label: 'Left out' },
    { key: 'declined', label: 'Declined' },
    { key: 'earlier', label: 'Paid before' },
  ];
  const shown = piles[pile];
  const pull = view.lastPull;

  return (
    <div className="n-stack">
      <Card>
        <CardHead title={`${view.tech.name.split(' ')[0]}’s tubs, ${view.period.label}`}
          sub="Every job finished in AppWork, with its photos and the contractor’s notes. A job is paid only with a before and an after photo: include it, leave it for the next run, mark it paid already, or decline it when it is not a tub job to pay."
          /* Reading AppWork can only fail while it is not connected, so the button shows only once it is;
             the alert below says what is missing and who can connect it. */
          actions={canEdit && !step.done && view.configured.appwork ? <Button size="sm" variant={step.status === 'working' ? 'secondary' : inStep ? 'secondary' : 'primary'} busy={busy}
            onClick={() => run(() => pullTubsNow(view.runId))}>Read AppWork now</Button> : undefined} />
        <CardBody>
          <div className="n-stack tight">
            {!inStep && (
              <div className="n-row">
                <Badge tone={step.done ? 'ok' : step.status === 'working' ? 'info' : 'warn'}>{step.done ? 'Done' : step.status === 'working' ? 'Portal working' : 'Needs you'}</Badge>
                <span>{stepLead}</span>
              </div>
            )}
            {/* The reasons, less the one the line above already says. */}
            {!inStep && !step.done && extraReasons.length > 0 && (
              <ul className="n-stack tight n-bullets">
                {extraReasons.map((r) => <li key={r}>{r.replace(/^./, (c) => c.toUpperCase())}.</li>)}</ul>
            )}
            <span className="n-sub">{pull ? <>Read {nyWhen(pull.at)}{pull.by ? ` by ${pull.by}` : ''}&nbsp;· the technician's {plural(pull.orders, 'job')}
              among {pull.scanned.toLocaleString('en-US')} orders</> : 'Not read from AppWork yet'}
              {!step.done && '\u00a0· the morning read runs each weekday at 7'}</span>
            {/* While AppWork is not connected the last read's error says only that, in a server's
                words: the alert below says it once, plainly. */}
            {/* What AppWork said, in words to act on (lib/plain-error); the jobs read before it still stand. */}
            {pull?.error && view.configured.appwork && (
              <Alert tone="warn" title="The last read of AppWork failed">
                {plainError(pull.error)} The jobs read before it are still here; the next morning read tries again.
              </Alert>
            )}
          </div>
        </CardBody>
        {!inStep && step.done && (
          /* The unit paints are the other half of the step, so the way on is the step itself, where both are summed up. */
          <CardFoot><span className="n-sub">Every tub job is decided.</span>
            <div className="n-row">
              <LinkButton href={`/payroll/runs/${view.runId}/paint`}>Open the unit paints</LinkButton>
              <LinkButton variant="primary" href={`/payroll/runs/${view.runId}?step=tubs`}>&larr; Back to Step 3 of the run</LinkButton>
            </div></CardFoot>
        )}
      </Card>

      {/* The unit paints are part of this step (owner, Dec 8 2026), decided on their own page. */}
      <Alert tone="info" title="The unit paints are part of this step too."
        action={{ href: `/payroll/runs/${view.runId}/paint`, label: 'Open the unit paints' }}>
        Paint tasks the painters finished on the make-ready board are paid and billed the same way, on their own page.
      </Alert>

      {/* Said once: the line above (on its own page) or the step's card (under the step) already says
          AppWork is not connected, so the alert says only who can fix it and what it holds up. */}
      {!view.configured.appwork && (
        <Alert tone="warn">
          Whoever looks after the portal can connect AppWork on this server; until then the tub jobs cannot be read.
          <Disclosure summary="Technical details">
            <p className="n-sub n-m0">The server needs AppWork&rsquo;s API token and client token (APPWORK_API_TOKEN and APPWORK_CLIENT_TOKEN in Vercel&rsquo;s Production environment), then a redeploy.</p>
          </Disclosure>
        </Alert>
      )}
      {view.configured.appwork && !view.configured.translate && (
        <Alert tone="warn" title="The translator is not set up, so notes show as they were written.">
          Whoever looks after the portal can set it up.
          <Disclosure summary="Technical details">
            <p className="n-sub n-m0">The steps are at the top of scripts/appwork-translate.gs; the server needs TRANSLATE_URL and TRANSLATE_SECRET.</p>
          </Disclosure>
        </Alert>
      )}
      {view.translateError && <Alert tone="warn">{view.translateError}</Alert>}

      <Figures label="The tubs in this run" items={[
        { label: 'To decide', value: t.waiting, tone: t.waiting > 0 ? 'warn' : undefined, sub: t.waiting ? `${t.ready} ready\u00a0· ${t.flagged} to look at` : 'Nothing left' },
        // A count like the other figures, at their size: the label says what it counts.
        { label: 'Jobs in this run', value: t.included, sub: piles.other.length ? `${piles.other.length} left out` : undefined },
        { label: 'The technician is paid', value: payOf(view, t.pay), sub: 'typed in at Payroll Entry' },
        { label: 'Owners are billed', value: money(t.bill), sub: (t as any).payOnly
          ? `with a TUBS charge each; ${plural((t as any).payOnly, 'job')} paid only, billed by hand already`
          : 'with a TUBS charge each' },
      ]} />

      <Pills label="Jobs by what is left to do" value={pile} onChange={setPile}
        items={PILES.map((p) => ({ key: p.key, label: p.label, count: piles[p.key].length }))} />

      <div className="n-stack">
        {pile === 'decide' && canEdit && t.ready > 0 && (
          <Alert tone="info" title={`${plural(t.ready, 'job')} with nothing flagged.`}>
            Look at the photos, then include {t.ready === 1 ? 'it' : 'them'} in one go.
            <div className="n-mt-4"><Button size="sm" variant="primary" busy={busy} onClick={() => run(() => includeReadyTubs(view.runId))}>
              Include the {t.ready} ready</Button></div>
          </Alert>
        )}
        {pile === 'billed' && piles.billed.length > 0 && (
          <BilledLead jobs={piles.billed} view={view} canEdit={canEdit} busy={busy} run={run} />
        )}

        {pile === 'included' || pile === 'other' || pile === 'declined' || pile === 'earlier'
          ? <Rows jobs={shown} pile={pile} view={view} canEdit={canEdit} busy={busy} run={run} />
          : shown.length
            ? byUnit(shown).map((g) => <UnitGroup key={g.key} jobs={g.jobs} all={all} view={view} canEdit={canEdit} busy={busy} run={run} />)
            : <Card><Empty ok={pile === 'decide' && Boolean(view.lastPull)} title={pile === 'decide'
                ? (view.lastPull ? 'Nothing left to decide' : 'Read AppWork to see the jobs')
                : 'No job here was billed by hand already'} /></Card>}
      </div>
    </div>
  );
}

function byUnit(jobs: TubJob[]) {
  const m = new Map<string, { key: string; jobs: TubJob[] }>();
  for (const j of jobs) {
    const key = `${j.awPropertyId}|${j.awUnitId ?? j.unitNumber}`;
    const g = m.get(key) ?? { key, jobs: [] };
    g.jobs.push(j);
    m.set(key, g);
  }
  return [...m.values()];
}

/** The jobs a tub charge was billed for after the technician finished: almost always paid already, by hand. */
function BilledLead({ jobs, view, canEdit, busy, run }: {
  jobs: TubJob[]; view: View; canEdit: boolean; busy: boolean; run: (fn: Act) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Alert tone="info" title="Billed by hand after the job was finished">
      The office billed {jobs.length === 1 ? 'this unit' : 'these units'} for a tub by hand after the technician finished, so these
      jobs were most likely paid outside the portal already. Check each one below, or mark them all paid with one note.
      If one was billed but not paid yet, include it with <strong>Pay only</strong>: he is paid in this run and the owner is not billed again.
      {canEdit && <div className="n-mt-4"><Button size="sm" disabled={busy} onClick={() => setOpen(true)}>
        Mark the {jobs.length} paid outside the portal…</Button></div>}
      {open && (
        <NoteDialog title={`${plural(jobs.length, 'job')} paid outside the portal`} busy={busy}
          lead={`They will not come back on any run. Say how they were paid, so nobody pays them twice: ${jobs.map((j) => j.unitNumber).join(', ')}.`}
          hint="e.g. billed by hand in Rent Manager; paid by check of 10/27"
          onClose={() => setOpen(false)}
          onSave={(note) => { setOpen(false); run(() => billedByHandPaid(view.runId, jobs.map((j) => j.orderId), note)); }} />
      )}
    </Alert>
  );
}

/** Decided jobs: a line each, with the way back. */
function Rows({ jobs, pile, view, canEdit, busy, run }: {
  jobs: TubJob[]; pile: Pile; view: View; canEdit: boolean; busy: boolean; run: (fn: Act) => void;
}) {
  const included = pile === 'included';
  /* Any decided job opens whole — its photos, notes, flags and the decision — as it looked on its
     card before it was decided (owner, Nov 24 2026). Kept by order, so it follows a refresh. */
  const [openId, setOpenId] = useState<number | null>(null);
  const opened = openId == null ? null : jobs.find((j) => j.orderId === openId) ?? null;
  const cols: Column<TubJob>[] = [
    { key: 'unitNumber', label: 'Unit', render: (j) => <><strong className="n-strong">{j.unitNumber}</strong><div className="n-sub">{j.propertyName}</div></> },
    { key: 'orderId', label: 'Job in AppWork', render: (j) => TubRef(j.orderId) },
    { key: 'completedDay', label: 'Finished', kind: 'date', render: (j) => usDay(j.completedDay) },
    { key: 'why', label: included ? 'Scope' : 'Why', sortValue: (j) => (included ? j.scope ?? '' : j.statusText), render: (j) => <>
      {included ? <>{`${j.count > 1 ? `${j.count} × ` : ''}${j.scope ? SCOPE_LABEL[j.scope] : '—'}${j.tile ? ' + tile' : ''}`}
        {!j.billOwner && <div className="n-sub">Paid only: billed by hand already</div>}</>
        : <><WithHidden text={j.statusText} />{j.decision?.note ? <div className="n-sub"><WithHidden text={j.decision.note} /></div> : null}</>}
      {j.decision?.by && <div className="n-sub">{j.decision.by}{j.decision.at ? `, ${nyWhen(j.decision.at)}` : ''}</div>}</> },
    ...(included ? [
      { key: 'pay', label: 'Pay', kind: 'money' as const, sortValue: (j: TubJob) => j.price.pay, render: (j: TubJob) => payOf(view, j.price.pay),
        total: (view as any).hidden?.pay ? <Hidden /> : 'sum' as const },
      // What this run bills: nothing for a job the office billed by hand already.
      { key: 'bill', label: 'Bill', kind: 'money' as const, sortValue: (j: TubJob) => j.billNow, render: (j: TubJob) => money(j.billNow), total: 'sum' as const },
    ] : []),
    { key: 'undo', label: '', noSort: true, render: (j) => <div className="n-row">
      <TextButton onClick={() => setOpenId(j.orderId)} aria-label={`Details of ${tubRef(j.orderId)}`}>Details</TextButton>
      {canEdit && ['included', 'excluded', 'elsewhere', 'declined'].includes(j.status)
        && <TextButton disabled={busy} onClick={() => run(() => reopenTub(view.runId, j.orderId))}>Undo</TextButton>}</div> },
  ];
  return (
    <Card clip>
      {opened && (
        <Drawer wide title={<>{opened.unitNumber} <span className="n-sub">{opened.propertyName}</span></>}
          context={`${TubRef(opened.orderId)}\u00a0· ${opened.status === 'open' ? 'not decided' : opened.statusText}`} onClose={() => setOpenId(null)}>
          <JobCard job={opened} view={view} canEdit={canEdit} busy={busy} run={run} detail
            onPhoto={(ph) => window.open(photoSrc(ph), '_blank', 'noopener')} />
        </Drawer>
      )}
      <DataTable caption="The decided jobs" columns={cols} rows={jobs} rowKey={(j) => String(j.orderId)} stickyKey={`tubs.${pile}`}
        onRowClick={(j) => setOpenId(j.orderId)}
        totalsLabel={included ? (rs) => `Total, ${plural(rs.length, 'job')}` : undefined}
        empty={<Empty title={pile === 'included' ? 'Nothing included in this run yet' : pile === 'other' ? 'Nothing left out'
          : pile === 'declined' ? 'Nothing declined' : 'Nothing paid before'} />} />
    </Card>
  );
}

function UnitGroup({ jobs, all, view, canEdit, busy, run }: {
  jobs: TubJob[]; all: TubJob[]; view: View; canEdit: boolean; busy: boolean; run: (fn: Act) => void;
}) {
  const first = jobs[0];
  const photos = jobs.flatMap((j) => j.photos);
  const [open, setOpen] = useState<number | null>(null);
  /* Other jobs in the same unit, wherever they are: a second tub is worth seeing beside the first. */
  const siblings = all.filter((x) => x.awPropertyId === first.awPropertyId && x.awUnitId === first.awUnitId
    && !jobs.some((j) => j.orderId === x.orderId));
  /* Two (or more) work orders for one unit are said up front, and each is numbered: usually only
     one is the tub job, and the other is declined. A declined one no longer counts. */
  const live = siblings.filter((x) => x.status !== 'declined');
  const orders = jobs.length + live.length;
  const many = orders > 1;
  return (
    <Card clip>
      <CardHead title={<>{first.unitNumber} <span className="n-sub">{first.propertyName}</span>
        {many && <> <Badge tone="warn">{orders} jobs</Badge></>}</>}
        actions={<UnitMatch job={first} view={view} canEdit={canEdit} busy={busy} run={run} />} />
      {many && (
        <CardBody>
          <Alert tone="warn" title={`${orders} jobs for this unit: ${[...jobs, ...live].map((j) => tubRef(j.orderId)).join(' and ')}.`}>
            Usually only one is the tub job. Compare the photos and notes, include the one that is the work, and decline the other.
          </Alert>
        </CardBody>
      )}
      {jobs.map((j, i) => (
        <JobCard key={j.orderId} job={j} view={view} canEdit={canEdit} busy={busy} run={run}
          of={many ? { n: i + 1, total: orders, others: [...jobs, ...live].filter((x) => x.orderId !== j.orderId).map((x) => x.orderId) } : null}
          onPhoto={(p) => setOpen(photos.findIndex((x) => x.uuid === p.uuid))} />
      ))}
      {siblings.length > 0 && (
        <CardFoot><span className="n-sub">
          Also in this unit: {siblings.map((s) => `${tubRef(s.orderId)}, ${usDay(s.completedDay)} (${s.status === 'open' ? 'not decided' : s.statusText.toLowerCase()})`).join('; ')}.
        </span></CardFoot>
      )}
      {open != null && photos[open] && (
        <Lightbox photos={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </Card>
  );
}

/**
 * Which of the portal's units this is. AppWork's own property and unit decide it when they name
 * exactly one unit on the list; only when they do not is a person asked.
 */
function UnitMatch({ job, view, canEdit, busy, run }: {
  job: TubJob; view: View; canEdit: boolean; busy: boolean; run: (fn: Act) => void;
}) {
  const [code, setCode] = useState(job.unit.code ?? job.unitNumber);
  if (job.unit.confirmed) {
    return <span title={job.unit.byPortal ? 'AppWork’s property and unit name exactly this unit' : 'Matched by hand'}>
      <Badge tone="ok">Bills to {job.unit.code}{job.unit.shortName ? `\u00a0· ${job.unit.shortName}` : ''}</Badge></span>;
  }
  if (!canEdit || job.awUnitId == null) {
    return <Badge tone="warn">{job.unit.code ? `${job.unit.code}? — not matched yet` : 'Unit not matched yet'}</Badge>;
  }
  const id = `unit-${job.orderId}`;
  return (
    <div className="n-row">
      <label htmlFor={id} className="n-sub">AppWork’s unit is not on the list. Which unit is it?</label>
      <input id={id} className="n-input narrow" value={code} onChange={(e) => setCode(e.target.value)} />
      <Button size="sm" busy={busy} onClick={() => run(() => confirmTubUnit(view.runId, job.awPropertyId, job.awUnitId!, code))}>This unit</Button>
    </div>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  open: 'warn', included: 'ok', excluded: 'neutral', paid: 'ok', elsewhere: 'neutral', elsewhere_run: 'info', declined: 'neutral',
};

function JobCard({ job, view, canEdit, busy, run, onPhoto, of = null, detail = false }: {
  job: TubJob; view: View; canEdit: boolean; busy: boolean; run: (fn: Act) => void; onPhoto: (p: Photo) => void;
  /** Where this order stands among the unit's work orders, when there is more than one. */
  of?: { n: number; total: number; others: number[] } | null;
  /** Opened from a decided pile: shows the decision, and only the way back (Undo) as an action. */
  detail?: boolean;
}) {
  const byHand = isBilled(job);
  // Open and included jobs are worked on their cards; anything else decided only goes back with Undo.
  const workable = ['open', 'included', 'excluded'].includes(job.status);
  const sameUnit = of?.others.length ? of.others.map((n) => tubRef(n)).join(' / ') : null;
  const [leave, setLeave] = useState<null | 'exclude' | 'paid_elsewhere' | 'decline'>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const noteAgrees = job.parsed.amount != null && job.price.pay != null && Math.abs(job.parsed.amount - job.price.pay) < 0.005;
  /* His note against the rate is a warning only — he is paid the rate — but it is said at the top of
     the job, where it is seen first, not among the other alerts (owner, Nov 24 2026). Its words are
     the flag's, already said without amounts for anyone who may not see his pay. */
  const noteWarnings = job.flags.filter((f) => f.key === 'amount_off' || f.key === 'amounts');
  const otherFlags = job.flags.filter((f) => !noteWarnings.includes(f));
  const label = job.status === 'open' ? (job.flags.length ? 'Look at this first' : 'Ready to include') : job.statusText;
  return (
    <CardBody>
      <div className="n-detail">
        <div className="n-detail-main">
          <div className="n-row">
            {of && <Badge tone="info">Job {of.n} of {of.total}</Badge>}
            <strong className="n-strong">{TubRef(job.orderId)}</strong>
            <span className="n-sub">finished {job.completedWhen}</span>
            <AppworkLink id={isMakeReadyJob(job.orderId) ? null : job.orderId} card={job.mrCardId} unit={job.unitNumber} />
            <Badge tone={job.status === 'open' && !job.flags.length ? 'ok' : STATUS_TONE[job.status] ?? 'neutral'}>{label}</Badge>
            {job.status === 'open' && job.statusText && <span className="n-sub"><WithHidden text={job.statusText} /></span>}
          </div>

          {noteWarnings.map((f) => (
            <Alert key={f.key} tone="warn" title={f.text}>He is paid the rate. Check the photos and the scope before paying.</Alert>
          ))}

          {job.photos.length > 0 ? (
            <Thumbs onOpen={(i) => onPhoto(job.photos[i])} items={job.photos.map((p) => ({ key: p.uuid, src: photoSrc(p),
              alt: `${TubRef(job.orderId)}, ${p.event} ${nyWhen(p.at)}`, caption: <>{fmtDateTime(p.at)}&nbsp;· {p.event}</> }))} />
          ) : <Alert tone="warn" title="No photos on this order." />}
          {job.files.length > 0 && (
            <div className="n-row">{job.files.map((f) => <a key={f.uuid} href={`${photoSrc(f)}?download=1`}>{f.type || 'File'}&nbsp;· {nyWhen(f.at)}</a>)}</div>
          )}

          <div className="n-stack tight">
            {job.description && <Said by="The request" when="" text={job.description} english={job.descriptionEnglish} />}
            {job.notes.map((n, i) => <Said key={i} by={n.by || n.event} when={n.when} text={n.text} english={n.english} />)}
            {!job.notes.length && <span className="n-sub">He left no note on this order.</span>}
            {job.ai.length > 0 && <AiNotes notes={job.ai} />}
          </div>
        </div>

        <div className="n-detail-side">
          <DL items={[
            { label: 'Scope', value: <>{job.scope ? `${SCOPE_LABEL[job.scope]}${job.tile ? ' + tile repair' : ''}` : <span className="n-muted">not in the notes</span>}
              <div className="n-sub">{job.scopeChosen ? 'set by hand' : 'from the note'}</div></> },
            (job.count > 1 || job.countChosen) && { label: 'Tubs in the unit', value: <><strong>{job.count}</strong>
              {job.scope && job.count > 1 && <div className="n-sub">{payOf(view, view.rates.pay[job.scope])} paid and {money(view.rates.bill[job.scope])} billed each</div>}
              <div className="n-sub">{job.countChosen ? 'set by hand' : 'from the note'}</div></> },
            job.tile && job.count > 1 && { label: 'Tile repair', value: job.tiles == null ? <Badge tone="warn">In how many bathrooms? Not said yet</Badge> : `in ${job.tiles} of ${job.count}` },
            { label: 'His note says', value: <>{job.parsed.amounts == null ? <Hidden /> : job.parsed.amounts.length ? job.parsed.amounts.map(money).join(', ') : <span className="n-muted">no amount</span>}
              {noteAgrees && <> <Badge tone="ok">The rate</Badge></>}
              {noteWarnings.length > 0 && <> <Badge tone="warn">Not the rate</Badge></>}</> },
            { label: 'The technician is paid', value: payOf(view, job.price.pay), mono: true },
            { label: 'Owner is billed', value: job.status === 'included' && !job.billOwner
              ? <>{money(0)}<div className="n-sub">Not billed again: billed by hand already</div></> : money(job.price.bill), mono: true },
            detail && job.decision?.decision && { label: 'Decided', value: <>{job.statusText ? <WithHidden text={job.statusText} /> : null}
              {job.decision.note && <div className="n-sub"><WithHidden text={job.decision.note} /></div>}
              {job.decision.by && <div className="n-sub">{job.decision.by}{job.decision.at ? `, ${nyWhen(job.decision.at)}` : ''}</div>}</> },
          ]} />

          {otherFlags.length > 0 && job.status !== 'included' && (
            <ul className="n-marks">
              {otherFlags.map((f) => <li key={f.key}><span className={`n-mark ${f.key.startsWith('billed:') ? 'todo' : 'attention'}`} aria-hidden="true">{f.key.startsWith('billed:') ? '$' : '!'}</span>
                <span>{f.text}
                  {/* A concern is accepted on its own, and who did it is shown (owner, Nov 24 2026). */}
                  {f.concern && f.accepted && <div className="n-sub">Accepted by {f.accepted.by ?? 'someone'}, {nyWhen(f.accepted.at)}
                    {canEdit && job.status === 'open' && <> · <TextButton disabled={busy} onClick={() => run(() => acceptTubFlag(view.runId, job.orderId, f.key, false))}>Take back</TextButton></>}</div>}
                  {f.concern && !f.accepted && canEdit && job.status === 'open' && <div>
                    <TextButton disabled={busy} onClick={() => run(() => acceptTubFlag(view.runId, job.orderId, f.key))}>Accept: pay anyway</TextButton></div>}
                </span><span /></li>)}
            </ul>
          )}
          {job.status === 'excluded' && job.decision?.note && <span className="n-sub">Why: <WithHidden text={job.decision.note} /></span>}

          {canEdit && !workable && ['elsewhere', 'declined'].includes(job.status) && (
            <div className="n-row"><TextButton disabled={busy} onClick={() => run(() => reopenTub(view.runId, job.orderId))}>Undo</TextButton></div>
          )}
          {canEdit && workable && (
            <div className="n-stack tight">
              {/* One way in for each case (owner, Nov 24 2026): billed in Rent Manager by hand already
                  is paid only; anything else is paid and billed. The server decides it the same way. */}
              {job.status !== 'included' && <>
                <Button variant="primary" block busy={busy} disabled={job.toAccept > 0} onClick={() => run(() => includeTub(view.runId, job.orderId))}>
                  {byHand ? 'Pay only: the owner was billed in Rent Manager already' : 'Pay and bill'}</Button>
                {job.toAccept > 0 && <span className="n-sub">Accept {job.toAccept === 1 ? 'the alert' : `each of the ${job.toAccept} alerts`} above to pay it anyway.</span>}
              </>}
              <div className="n-row">
                {job.status !== 'excluded' && <Button size="sm" disabled={busy} onClick={() => setLeave('exclude')}>Leave for the next run</Button>}
                <Button size="sm" disabled={busy} onClick={() => setLeave('paid_elsewhere')}>Paid already</Button>
                <Button size="sm" disabled={busy} onClick={() => setLeave('decline')}>Decline</Button>
                <Button size="sm" disabled={busy} onClick={() => setScopeOpen(true)}>Change the scope</Button>
                {(job.status === 'included' || job.status === 'excluded') && (
                  <TextButton disabled={busy} onClick={() => run(() => reopenTub(view.runId, job.orderId))}>Undo</TextButton>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {leave && (
        <NoteDialog busy={busy}
          title={leave === 'exclude' ? `Leave ${job.unitNumber} for the next run` : leave === 'decline' ? `Decline ${tubRef(job.orderId)} at ${job.unitNumber}`
            : `${job.unitNumber} was paid already`}
          lead={leave === 'exclude' ? 'It comes back on the next run, with this note beside it.'
            : leave === 'decline' ? 'It will not be paid or billed, and will not come back on any run. Say why, so nobody wonders later. Undo brings it back.'
            : 'It will not come back on any run. Say how it was paid, so nobody pays it twice.'}
          hint={leave === 'exclude' ? 'e.g. waiting on the after photo' : leave === 'decline'
            ? (sameUnit ? `e.g. same tub as ${sameUnit}` : 'e.g. not a tub job; he fixed the heat') : 'e.g. paid by check of 10/15'}
          onClose={() => setLeave(null)}
          onSave={(note) => { const how = leave; setLeave(null); run(() => leaveOutTub(view.runId, job.orderId, how, note)); }} />
      )}
      {scopeOpen && <ScopeDialog job={job} view={view} busy={busy} onClose={() => setScopeOpen(false)}
        onSave={(s, count, tiles) => { setScopeOpen(false); run(() => setTubScope(view.runId, job.orderId, s, count, tiles)); }} />}
    </CardBody>
  );
}

/** AppWork AI's guidance on the order: folded, and never read for money. */
function AiNotes({ notes }: { notes: TubJob['ai'] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="n-stack tight">
      <div><TextButton aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'Show'} AppWork AI’s guidance ({notes.length}) — never read for money</TextButton></div>
      {open && notes.map((n, i) => <Said key={i} by={n.by} when={n.when} text={n.text} english={n.english} />)}
    </div>
  );
}

/** The job in AppWork, in a new tab: the order itself, or the make-ready board and the unit to search for. */
function AppworkLink({ id, card, unit }: { id: number | null; card: number | null; unit: string }) {
  const l = appworkLink(id, card, unit);
  return (
    <span className="n-sub">
      <a className="n-link" href={l.href} target="_blank" rel="noreferrer">{l.label}<Icon name="external" size={14} /></a>
      {l.hint ? `\u00a0(${l.hint})` : null}
    </span>
  );
}

/** A note in English, with what he wrote right beneath it, whole. */
function Said({ by, when, text, english }: { by: string; when: string; text: string; english: string | null }) {
  return (
    <div className="n-quote">
      <span className="n-quote-by">{by}{when ? `\u00a0· ${when}` : ''}</span>
      <span className="n-quote-text"><WithHidden text={english ?? text} /></span>
      {english && <span className="n-quote-orig"><WithHidden text={text} /></span>}
    </div>
  );
}

function NoteDialog({ title, lead, hint, busy, onClose, onSave }: {
  title: string; lead: string; hint: string; busy: boolean; onClose: () => void; onSave: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <Drawer title={title} context="The tubs" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => onSave(note)}>Save</Button></>}>
      <p className="n-m0">{lead}</p>
      <Field label="Note" htmlFor="tub-note" hint={hint}>
        <textarea id="tub-note" className="n-textarea" value={note} onChange={(e) => setNote(e.target.value)} rows={3} autoFocus />
      </Field>
    </Drawer>
  );
}

/**
 * What was done: the work, how many bathrooms, and in how many of them the tile was — with
 * what the technician is paid and the owner billed worked out as it is chosen. Tile with two tubs is never
 * assumed: it is asked.
 */
function ScopeDialog({ job, view, busy, onClose, onSave }: {
  job: TubJob; view: View; busy: boolean; onClose: () => void; onSave: (s: Scope, count: number, tiles: number) => void;
}) {
  const [scope, setScope] = useState<Scope | null>(job.scope);
  const [count, setCount] = useState(job.count);
  const [tiles, setTiles] = useState<number | null>(job.tiles);
  const [why, setWhy] = useState<string | null>(null);
  const r = view.rates;
  const said = job.parsed.amountFrom ?? job.parsed.scopeFrom;
  const pickCount = (n: number) => { setCount(n); setWhy(null); if (tiles != null && tiles > n) setTiles(n); };
  const tileChoices: [number, string][] = count === 1 ? [[0, 'No tile'], [1, 'Tile repair']]
    : [[0, 'None'], ...Array.from({ length: count }, (_, i) => [i + 1, i + 1 === count ? (count === 2 ? 'Both' : `All ${count}`) : `In ${i + 1}`] as [number, string])];
  const base = scope ? { pay: (r.pay[scope] ?? 0) * count, bill: (r.bill[scope] ?? 0) * count } : null;
  const tile = tiles ? { pay: (r.pay.tile ?? 0) * tiles, bill: (r.bill.tile ?? 0) * tiles } : null;
  // Without his pay the rates came as null: the pay side says Hidden rather than $0.
  const pay = (n: number | null | undefined) => payOf(view, n);
  const save = () => {
    if (!scope) return setWhy('Pick what was done first: tub only, tub and surround, or full bathroom.');
    if (tiles == null) return setWhy(count > 1 ? `Say whether there was tile repair, and in how many of the ${count} bathrooms.` : 'Say whether there was tile repair.');
    onSave(scope, count, tiles);
  };
  const sumRows = [
    { k: 'base', what: scope ? `${count > 1 ? `${count} × ` : ''}${SCOPE_LABEL[scope]}` : 'Pick the work', pay: base?.pay ?? null, bill: base?.bill ?? null },
    ...(tile ? [{ k: 'tile', what: `Tile repair${count > 1 ? ` in ${tiles === count ? (count === 2 ? 'both' : `all ${count}`) : tiles}` : ''}`, pay: tile.pay, bill: tile.bill }] : []),
  ];
  return (
    <Drawer title={`What was done at ${job.unitNumber}?`} context={TubRef(job.orderId)} onClose={onClose}
      note={base && tiles != null ? <>The technician is paid {pay(base.pay + (tile?.pay ?? 0))}; the owner is billed {money(base.bill + (tile?.bill ?? 0))}.</> : 'Nothing is priced until the work and the tile are said.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save</Button></>}>
      {said && <div className="n-quote"><span className="n-quote-by">His note</span><span className="n-quote-text">“<WithHidden text={said} />”</span></div>}
      <fieldset className="n-choices">
        <legend>The work</legend>
        {(['tub', 'surround', 'full'] as Scope[]).map((s) => (
          <label key={s} className="n-choice">
            <span><input type="radio" name={`scope-${job.orderId}`} checked={scope === s} onChange={() => { setScope(s); setWhy(null); }} />{SCOPE_LABEL[s]}</span>
            <small>{pay(r.pay[s])} paid&nbsp;· {money(r.bill[s])} billed</small>
          </label>
        ))}
      </fieldset>
      <div className="n-form-grid">
        <Field label="Bathrooms in the unit">
          <Seg label="Bathrooms in the unit" value={String(count)} onChange={(v) => pickCount(Number(v))}
            items={[1, 2, 3, 4].map((n) => ({ key: String(n), label: String(n) }))} />
        </Field>
        <Field label={`Tile repair${count > 1 ? ', in how many' : ''}`} hint={<>+{pay(r.pay.tile)} paid, +{money(r.bill.tile)} billed for each bathroom with tile</>}>
          <Seg label="Tile repair" value={tiles == null ? '' : String(tiles)} onChange={(v) => { setTiles(Number(v)); setWhy(null); }}
            items={tileChoices.map(([n, label]) => ({ key: String(n), label }))} />
        </Field>
      </div>
      {tiles == null && <Alert tone="warn">His note mentions tile. Say whether it was in one bathroom or {count === 2 ? 'both' : 'more'}: nothing is priced until you do.</Alert>}
      <DataTable caption="What it comes to" cards={false} compact rows={sumRows} rowKey={(x) => x.k}
        totalsLabel={() => 'Total'}
        columns={[
          { key: 'what', label: 'The work' },
          { key: 'pay', label: 'The technician is paid', kind: 'money', render: (x) => (x.pay == null ? '—' : pay(x.pay)), total: (view as any).hidden?.pay ? <Hidden /> : 'sum' },
          { key: 'bill', label: 'Owner is billed', kind: 'money', total: 'sum' },
        ]} />
      {why && <Alert tone="warn" role="alert">{why}</Alert>}
    </Drawer>
  );
}

function Lightbox({ photos, index, onIndex, onClose }: {
  photos: Photo[]; index: number; onIndex: (i: number) => void; onClose: () => void;
}) {
  const p = photos[index];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') onIndex((index + 1) % photos.length);
      if (e.key === 'ArrowLeft') onIndex((index - 1 + photos.length) % photos.length);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [index, photos.length, onIndex]);
  return (
    <Drawer wide title={`Photo ${index + 1} of ${photos.length}`} context={`${TubRef(p.orderId)}\u00a0· ${nyWhen(p.at)}\u00a0· ${p.event}`} onClose={onClose}
      footer={<>
        <Button onClick={() => onIndex((index - 1 + photos.length) % photos.length)}>&larr; Previous</Button>
        <Button onClick={() => onIndex((index + 1) % photos.length)}>Next &rarr;</Button>
      </>}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="n-photo" src={photoSrc(p)} alt={`${TubRef(p.orderId)}, ${p.event}`} />
    </Drawer>
  );
}
