'use client';

/**
 * The unit paints of a run (owner, Dec 8 2026), as the tubs: the painters' finished Paint tasks from
 * the make-ready board, in piles by what is left to do with them. Each paint is priced from the unit
 * type and the coats its Cost says; anything that does not agree is flagged and accepted, or set
 * right, before it is paid.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Hidden, WithHidden } from '@/components/Hidden';
import { useToast } from '@/components/Toast';
import type { PaintView as View, PaintJob, PaintPhoto, paintStep } from '@/lib/appwork-paint';
import { UNIT_TYPE_LABEL, UNIT_TYPES, isWorkOrderPaint, paintRef, PaintRef, type UnitType } from '@/lib/appwork-paint-core';
import { appworkLink } from '@/lib/appwork-tubs-core';
import {
  includePaint, includeReadyPaints, leavePaint, acceptPaintFlag, reopenPaint, setPaintType, confirmPaintUnit, setPainters,
} from '@/lib/appwork-paint-actions';
import {
  Alert, Badge, Button, Card, CardBody, CardFoot, CardHead, DataTable, DL, Drawer, Empty, Field, Figures, Icon, LinkButton, Seg, Tabs, TextButton, Thumbs,
  fmtDate, fmtDateTime, fmtMoney, type Column, type Tone,
} from '@/components/ui';

type Act = () => Promise<{ ok: boolean; message?: string; error?: string }>;
type Step = ReturnType<typeof paintStep>;
type Pile = 'decide' | 'included' | 'other' | 'declined' | 'earlier';
type Person = { kind: 'tech' | 'vendor' | 'admin'; id: number; name: string; role: string | null };

const money = (n: number | null | undefined) => (n == null ? '—' : fmtMoney(n));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/* A task's photo, through the portal (app/api/appwork/mr-photo): AppWork's own address expires. */
/* A paint from a work order (a negative number) has its photos on the order (app/api/appwork/photo). */
const photoSrc = (itemId: number, p: PaintPhoto) => (isWorkOrderPaint(itemId)
  ? `/api/appwork/photo/${-itemId}/${encodeURIComponent(p.uuid)}`
  : `/api/appwork/mr-photo/${itemId}/${encodeURIComponent(p.uuid)}`);
const when = (iso: string | null) => (iso && !Number.isNaN(new Date(iso).getTime()) ? fmtDateTime(iso) : '');
const day = (iso: string) => (iso ? fmtDate(iso.slice(0, 10)) : '');
const pileOf = (j: PaintJob): Pile => j.status === 'open' ? 'decide' : j.status === 'included' ? 'included'
  : j.status === 'excluded' || j.status === 'elsewhere_run' ? 'other' : j.status === 'declined' ? 'declined' : 'earlier';
const STATUS_TONE: Record<string, Tone> = { open: 'warn', included: 'ok', excluded: 'neutral', paid: 'ok', elsewhere: 'neutral', elsewhere_run: 'info', declined: 'neutral' };
const typeWords = (j: PaintJob) => (j.type ? `${UNIT_TYPE_LABEL[j.type]}, ${j.coats === 2 ? 'two coats' : 'one coat'}` : 'Unit type not known');

export default function PaintView({ view, step, canEdit, canSetup, people, back }: {
  view: View & { hidden?: { pay: boolean } }; step: Step; canEdit: boolean; canSetup: boolean; people: Person[]; back: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const run = useCallback((fn: Act) => start(async () => {
    const r = await fn();
    if (r.ok) toast(r.message ?? 'Saved.'); else toast(r.error ?? 'That did not work.', false);
    router.refresh();
  }), [router, toast]);
  // The painters' pay, or Hidden for someone not given it (the page sent none).
  const pay = (n: number | null | undefined) => (view.hidden?.pay ? <Hidden /> : money(n));

  const piles = useMemo(() => {
    const m: Record<Pile, PaintJob[]> = { decide: [], included: [], other: [], declined: [], earlier: [] };
    for (const j of view.jobs) m[pileOf(j)].push(j);
    return m;
  }, [view]);
  /* The first pile with something in it: to decide, then this run's, then the rest. */
  const firstPile: Pile = (['decide', 'included', 'other', 'earlier', 'declined'] as Pile[]).find((k) => piles[k].length) ?? 'decide';
  const [pile, setPile] = useState<Pile>(firstPile);
  /* Only when the pile you were on empties under you (its last paint decided) does the page move on;
     a tab chosen while empty stays open and says there is nothing in it (owner, Dec 8 2026: an empty
     tab used to jump straight back, as if it would not load). */
  const had = useRef({ pile, n: piles[pile].length });
  useEffect(() => {
    const was = had.current;
    if (was.pile === pile && was.n > 0 && !piles[pile].length && piles[firstPile].length) setPile(firstPile);
    had.current = { pile, n: piles[pile].length };
  }, [piles, pile, firstPile]);
  const [painters, setPaintersOpen] = useState(false);
  const t = view.totals;
  const lead = step.text.replace(/^(Done|Needs you|Up to date): /, '');

  return (
    <div className="n-stack">
      <Card>
        <CardHead title="Where the unit paints stand"
          sub="Paint tasks finished by the painters on AppWork’s make-ready board, read with the board every few minutes. The painter types the amount in the task’s Cost and the unit type in its description or a comment. They are paid the rate for the unit type, never the Cost as typed: the Cost only says one coat or two."
          actions={canSetup ? <Button size="sm" variant={view.painters.length ? 'secondary' : 'primary'} onClick={() => setPaintersOpen(true)}>
            {view.painters.length ? 'Change the painters' : 'Choose the painters'}</Button> : undefined} />
        <CardBody>
          <div className="n-stack tight">
            <div className="n-row">
              <Badge tone={step.done ? 'ok' : step.status === 'working' ? 'info' : 'warn'}>{step.done ? 'Done' : step.status === 'working' ? 'Portal working' : 'Needs you'}</Badge>
              <span>{lead}</span>
            </div>
            {!step.done && step.reasons.length > 1 && (
              <ul className="n-stack tight n-bullets">{step.reasons.map((r) => <li key={r}>{r.replace(/^./, (c) => c.toUpperCase())}.</li>)}</ul>
            )}
            <span className="n-sub">
              {view.painters.length ? <>Painters: {view.painters.map((p) => p.name).join(' and ')}</> : 'No painters chosen yet'}
              &nbsp;· paints finished from {day(view.since)}
              {view.readAt ? <>&nbsp;· the board was read {fmtDateTime(view.readAt)}</> : null}
            </span>
          </div>
        </CardBody>
      </Card>

      {!view.painters.length && (
        <Alert tone="info" title="No painters chosen, so no unit paints are read or paid.">
          {canSetup ? 'Choose the painters from AppWork’s assign list: their Paint tasks then show here.' : 'Someone with Edit on Payroll setup chooses them here.'}
        </Alert>
      )}
      {view.translateError && (
        <Alert tone="warn" title="Some notes are shown as written, in Spanish">{view.translateError} They are translated the next time the page is opened.</Alert>
      )}
      {view.readOk === false && (
        <Alert tone="warn" title="The make-ready board’s last read from AppWork failed"
          action={{ href: '/compliance/make-ready', label: 'Open the board' }}>
          Paints finished since may not show here yet. The board says why and reads again every five minutes.
        </Alert>
      )}

      {view.painters.length > 0 && <>
        <Figures label="The unit paints in this run" items={[
          { label: 'To decide', value: t.waiting, tone: t.waiting > 0 ? 'warn' : undefined, sub: t.waiting ? `${t.ready} ready · ${t.flagged} to look at` : 'Nothing left' },
          { label: 'Paints in this run', value: t.included, sub: piles.other.length ? `${piles.other.length} left out` : undefined },
          { label: 'The painters are paid', value: pay(t.pay), sub: 'typed in at Payroll Entry' },
          { label: 'Owners are billed', value: money(t.bill), sub: `pay plus ${money(view.rates.upcharge)} a unit, to 5203 with a PAINT charge` },
        ]} />

        {t.included > 0 && !view.hidden?.pay && (
          <Card clip>
            <CardHead title="For Payroll Entry" sub="Each painter’s pay for the paints included, to type in at Payroll Entry in Fingercheck." />
            <DataTable caption="Each painter’s pay" columns={[
              { key: 'name', label: 'Painter' },
              { key: 'fcNumber', label: 'Fingercheck number', render: (b) => b.fcNumber ?? <span className="n-muted">not set</span> },
              { key: 'jobs', label: 'Paints', kind: 'num' },
              { key: 'pay', label: 'Pay', kind: 'money', total: 'sum' },
            ]} rows={t.byPainter} rowKey={(b) => b.name} totalsLabel={() => 'Total'} />
          </Card>
        )}

        <Tabs label="Paints by what is left to do" idPrefix="paint" value={pile} onChange={setPile}
          items={([['decide', 'To decide'], ['included', 'In this run'], ['other', 'Left out'], ['declined', 'Not unit paints'], ['earlier', 'Paid before']] as [Pile, string][])
            .map(([key, label]) => ({ key, label, count: piles[key].length }))} />
        <div id={`paint-panel-${pile}`} role="tabpanel" aria-labelledby={`paint-${pile}`} className="n-stack">
          {pile === 'decide' && canEdit && t.ready > 0 && (
            <Alert tone="info" title={`${plural(t.ready, 'paint')} with nothing flagged.`}>
              The written unit type agrees with Rent Manager and the Cost is the rate. Include {t.ready === 1 ? 'it' : 'them'} in one go, or one by one below.
              <div className="n-mt-4"><Button size="sm" variant="primary" busy={busy} onClick={() => run(() => includeReadyPaints(view.runId))}>Include the {t.ready} ready</Button></div>
            </Alert>
          )}
          {/* As the tubs (owner, Dec 8 2026): each paint to decide is a card with its photos, what was
              written and its alerts; the decided ones are a list, each opening whole. */}
          {pile === 'decide'
            ? (piles.decide.length
              ? piles.decide.map((j) => <PaintCard key={j.itemId} job={j} view={view} pay={pay} canEdit={canEdit} canSetup={canSetup} busy={busy} run={run} />)
              : <Card><Empty ok title="Nothing left to decide" /></Card>)
            : <Rows jobs={piles[pile]} pile={pile} view={view} pay={pay} canEdit={canEdit} busy={busy} run={run} />}
        </div>
      </>}

      {painters && <PaintersDrawer view={view} people={people} busy={busy} onClose={() => setPaintersOpen(false)}
        onSave={(list) => { setPaintersOpen(false); run(() => setPainters(view.runId, list)); }} />}

      {/* The way on: the tubs are the other half of the step, and the step itself is where both are summed up. */}
      <Card><CardFoot><span className="n-sub">{step.done ? 'Every paint is decided.' : 'Done with the paints?'}</span>
        <div className="n-row">
          <LinkButton href={`/payroll/runs/${view.runId}/tubs`}>Open the tub jobs</LinkButton>
          <LinkButton variant={step.done ? 'primary' : undefined} href={back}>&larr; Back to Step 3 of the run</LinkButton>
        </div></CardFoot></Card>
    </div>
  );
}

/** Decided paints: a line each, with the way back. */
function Rows({ jobs, pile, view, pay, canEdit, busy, run }: {
  jobs: PaintJob[]; pile: Pile; view: View; pay: (n: number | null | undefined) => React.ReactNode; canEdit: boolean; busy: boolean; run: (fn: Act) => void;
}) {
  const included = pile === 'included';
  const [openId, setOpenId] = useState<number | null>(null);
  const opened = openId == null ? null : jobs.find((j) => j.itemId === openId) ?? null;
  const cols: Column<PaintJob>[] = [
    { key: 'unitNumber', label: 'Unit', render: (j) => <><strong className="n-strong">{j.unitNumber}</strong><div className="n-sub">{j.propertyName}</div></> },
    { key: 'painter', label: 'Painter' },
    { key: 'photos', label: 'Photos', kind: 'num', sortValue: (j) => j.photos.length, render: (j) => j.photos.length || <span className="n-muted">none</span> },
    { key: 'completedDay', label: 'Finished', kind: 'date', render: (j) => day(j.completedDay) },
    { key: 'type', label: included ? 'Paint' : 'Why', sortValue: (j) => (included ? j.type ?? '' : j.statusText), render: (j) => <>
      {included ? typeWords(j) : <><WithHidden text={j.statusText} />{j.decision?.note ? <div className="n-sub"><WithHidden text={j.decision.note} /></div> : null}</>}
      {j.decision?.by && <div className="n-sub">{j.decision.by}{j.decision.at ? `, ${fmtDateTime(j.decision.at)}` : ''}</div>}</> },
    ...(included ? [
      { key: 'pay', label: 'Pay', kind: 'money' as const, sortValue: (j: PaintJob) => j.price.pay, render: (j: PaintJob) => pay(j.price.pay),
        total: (view as any).hidden?.pay ? <Hidden /> : 'sum' as const },
      { key: 'bill', label: 'Bill', kind: 'money' as const, sortValue: (j: PaintJob) => j.price.bill, render: (j: PaintJob) => money(j.price.bill), total: 'sum' as const },
    ] : []),
    { key: 'undo', label: '', noSort: true, render: (j) => <div className="n-row">
      <TextButton onClick={() => setOpenId(j.itemId)} aria-label={`Details of ${paintRef(j.itemId)}`}>Details</TextButton>
      {canEdit && ['included', 'excluded', 'elsewhere', 'declined'].includes(j.status)
        && <TextButton disabled={busy} onClick={() => run(() => reopenPaint(view.runId, j.itemId))}>Undo</TextButton>}</div> },
  ];
  return (
    <Card clip>
      {opened && (
        <Drawer wide title={<>{opened.unitNumber} <span className="n-sub">{opened.propertyName}</span></>}
          context={`${PaintRef(opened.itemId)}\u00a0· ${opened.statusText || 'not decided'}`} onClose={() => setOpenId(null)}>
          <JobCard job={opened} view={view} pay={pay} canEdit={canEdit} canSetup={false} busy={busy} run={run} detail />
        </Drawer>
      )}
      <DataTable caption="The decided paints" columns={cols} rows={jobs} rowKey={(j) => String(j.itemId)} stickyKey={`paint.${pile}`}
        onRowClick={(j) => setOpenId(j.itemId)} totalsLabel={included ? (rs) => `Total, ${plural(rs.length, 'paint')}` : undefined}
        empty={<Empty title={pile === 'included' ? 'Nothing included in this run yet' : pile === 'other' ? 'Nothing left out' : pile === 'declined' ? 'Nothing marked as not a unit paint' : 'Nothing paid before'} />} />
    </Card>
  );
}

/** A paint to decide, on a card of its own as a tub job is: the unit, and whether it bills to a unit on the list. */
function PaintCard({ job, view, pay, canEdit, canSetup, busy, run }: {
  job: PaintJob; view: View; pay: (n: number | null | undefined) => React.ReactNode; canEdit: boolean; canSetup: boolean; busy: boolean; run: (fn: Act) => void;
}) {
  const [code, setCode] = useState(job.unit.code ?? job.unitNumber);
  const match = job.unit.confirmed
    ? <Badge tone="ok">Bills to {job.unit.code}{job.unit.shortName ? `\u00a0· ${job.unit.shortName}` : ''}</Badge>
    : canSetup && job.awUnitId != null
      ? <div className="n-row">
          <label htmlFor={`unit-${job.itemId}`} className="n-sub">AppWork’s unit is not on the list. Which unit is it?</label>
          <input id={`unit-${job.itemId}`} className="n-input narrow" value={code} onChange={(e) => setCode(e.target.value)} />
          <Button size="sm" busy={busy} onClick={() => run(() => confirmPaintUnit(view.runId, job.itemId, code))}>This unit</Button>
        </div>
      : <Badge tone="warn">{job.unit.code ? `${job.unit.code}? — not matched yet` : 'Unit not matched yet'}</Badge>;
  return (
    <Card clip>
      <CardHead title={<>{job.unitNumber} <span className="n-sub">{job.propertyName}</span></>} actions={match} />
      <JobCard job={job} view={view} pay={pay} canEdit={canEdit} canSetup={canSetup} busy={busy} run={run} />
    </Card>
  );
}

/**
 * One paint, laid out as a tub job (owner, Dec 8 2026): on the left the task, a Cost that is not the
 * rate said first as a warning, the photos (or a warning that there are none) and what was written; on
 * the right what it is priced as, paid and billed, then its alerts to accept, then what to do with it.
 */
function JobCard({ job, view, pay, canEdit, canSetup, busy, run, detail = false }: {
  job: PaintJob; view: View; pay: (n: number | null | undefined) => React.ReactNode; canEdit: boolean; canSetup: boolean; busy: boolean; run: (fn: Act) => void;
  /** Opened from a decided pile: shows the decision, and only the way back (Undo) as an action. */
  detail?: boolean;
}) {
  const [leave, setLeave] = useState<null | 'exclude' | 'paid_elsewhere' | 'decline'>(null);
  const [typeOpen, setTypeOpen] = useState(false);
  const [photo, setPhoto] = useState<number | null>(null);
  const images = job.photos.filter((p) => p.image), files = job.photos.filter((p) => !p.image);
  const open = job.status === 'open';
  // Open and left-out paints are worked on their cards; anything else decided only goes back with Undo.
  const workable = !detail && (open || job.status === 'excluded');
  /* The Cost against the rate is said at the top of the paint, where it is seen first, as the tubs say
     his note against the rate; the painter is paid the rate whatever the Cost says. */
  const costWarnings = job.flags.filter((f) => f.key === 'cost_off');
  const otherFlags = job.flags.filter((f) => !costWarnings.includes(f));
  const hiddenPay = Boolean((view as any).hidden?.pay);
  const label = open ? (job.flags.length || job.blocker ? 'Look at this first' : 'Ready to include') : job.statusText;
  return (
    <CardBody>
      <div className="n-detail">
        <div className="n-detail-main">
          <div className="n-row">
            <strong className="n-strong">{PaintRef(job.itemId)}</strong>
            <span className="n-sub">{job.painter}, finished {day(job.completedDay)}</span>
            <AppworkLink id={isWorkOrderPaint(job.itemId) ? -job.itemId : null} card={isWorkOrderPaint(job.itemId) ? null : job.cardId} unit={job.unitNumber} />
            <Badge tone={open && !job.flags.length && !job.blocker ? 'ok' : STATUS_TONE[job.status] ?? 'neutral'}>{label}</Badge>
            {open && job.statusText && <span className="n-sub"><WithHidden text={job.statusText} /></span>}
          </div>

          {open && costWarnings.map((f) => (
            <Alert key={f.key} tone="warn" title={hiddenPay ? 'The Cost typed is not the rate for this unit type.' : f.text}>
              The painter is paid the rate. Check the photos and the unit type before paying.
              {f.concern && (f.accepted
                ? <div className="n-sub">Accepted by {f.accepted.by ?? 'someone'}, {fmtDateTime(f.accepted.at)}
                    {canEdit && <> · <TextButton disabled={busy} onClick={() => run(() => acceptPaintFlag(view.runId, job.itemId, f.key, false))}>Take back</TextButton></>}</div>
                : canEdit && <div><TextButton disabled={busy} onClick={() => run(() => acceptPaintFlag(view.runId, job.itemId, f.key))}>Accept: pay anyway</TextButton></div>)}
            </Alert>
          ))}

          {images.length > 0 ? (
            <Thumbs onOpen={setPhoto} items={images.map((p) => ({ key: p.uuid, src: photoSrc(job.itemId, p),
              alt: `${PaintRef(job.itemId)}${p.at ? `, ${when(p.at)}` : ''}`, caption: `${when(p.at)}${p.by ? `\u00a0· ${p.by}` : ''}` }))} />
          ) : <Alert tone="warn" title="No photos on this task in AppWork." />}
          {files.length > 0 && (
            <div className="n-row">{files.map((f) => <a key={f.uuid} href={`${photoSrc(job.itemId, f)}?download=1`}>{f.type || 'File'}{f.at ? `\u00a0· ${when(f.at)}` : ''}</a>)}</div>
          )}
          {photo != null && images[photo] && (
            <Lightbox itemId={job.itemId} photos={images} index={photo} onIndex={setPhoto} onClose={() => setPhoto(null)} />
          )}

          <div className="n-stack tight">
            {job.description && <Said by={isWorkOrderPaint(job.itemId) ? 'The request' : 'The task’s description'} when="" text={job.description} english={job.descriptionEnglish} />}
            {job.notes.map((n, i) => <Said key={i} by={n.by ?? 'AppWork'} when={n.when} text={n.text} english={n.english} />)}
            {!job.description && !job.notes.length && <span className="n-sub">Nothing was written on the task.</span>}
          </div>
        </div>

        <div className="n-detail-side">
          <DL items={[
            { label: 'Priced as', value: <>{typeWords(job)}<div className="n-sub">{job.typeChosen || job.coatsChosen ? 'set by hand' : 'from the task and its Cost'}</div></> },
            { label: 'Written on the task', value: job.typesWritten.length ? job.typesWritten.map((x) => UNIT_TYPE_LABEL[x]).join(', ') : <span className="n-muted">no unit type</span> },
            { label: 'In Rent Manager', value: job.rmTypeText ?? <span className="n-muted">not known</span> },
            { label: 'The Cost typed', value: <>{hiddenPay ? <Hidden /> : job.cost != null ? money(job.cost) : <span className="n-muted">none</span>}
              {!hiddenPay && job.cost != null && job.cost === job.price.pay && <> <Badge tone="ok">The rate</Badge></>}
              {costWarnings.length > 0 && <> <Badge tone="warn">Not the rate</Badge></>}</>, mono: true },
            { label: 'The painter is paid', value: pay(job.price.pay), mono: true },
            { label: 'Owner is billed', value: money(job.price.bill), mono: true },
            detail && job.decision?.decision && { label: 'Decided', value: <>{job.statusText ? <WithHidden text={job.statusText} /> : null}
              {job.decision.note && <div className="n-sub"><WithHidden text={job.decision.note} /></div>}
              {job.decision.by && <div className="n-sub">{job.decision.by}{job.decision.at ? `, ${fmtDateTime(job.decision.at)}` : ''}</div>}</> },
          ]} />

          {otherFlags.length > 0 && open && (
            <ul className="n-marks">
              {otherFlags.map((f) => <li key={f.key}><span className={`n-mark ${f.concern ? 'attention' : 'todo'}`} aria-hidden="true">!</span>
                <span>{f.text}
                  {/* A concern is accepted on its own, and who did it is shown, as for the tubs. */}
                  {f.concern && f.accepted && <div className="n-sub">Accepted by {f.accepted.by ?? 'someone'}, {fmtDateTime(f.accepted.at)}
                    {canEdit && !detail && <> · <TextButton disabled={busy} onClick={() => run(() => acceptPaintFlag(view.runId, job.itemId, f.key, false))}>Take back</TextButton></>}</div>}
                  {f.concern && !f.accepted && canEdit && !detail && <div>
                    <TextButton disabled={busy} onClick={() => run(() => acceptPaintFlag(view.runId, job.itemId, f.key))}>Accept: pay anyway</TextButton></div>}
                </span><span /></li>)}
            </ul>
          )}
          {job.status === 'excluded' && job.decision?.note && <span className="n-sub">Why: <WithHidden text={job.decision.note} /></span>}

          {canEdit && !workable && ['included', 'excluded', 'elsewhere', 'declined'].includes(job.status) && (
            <div className="n-row"><TextButton disabled={busy} onClick={() => run(() => reopenPaint(view.runId, job.itemId))}>Undo</TextButton></div>
          )}
          {canEdit && workable && (
            <div className="n-stack tight">
              <Button variant="primary" block busy={busy} disabled={job.toAccept > 0 || Boolean(job.blocker)} onClick={() => run(() => includePaint(view.runId, job.itemId))}>Pay and bill</Button>
              {job.blocker ? <span className="n-sub">{job.blocker}</span>
                : job.toAccept > 0 ? <span className="n-sub">Accept {job.toAccept === 1 ? 'the alert' : `each of the ${job.toAccept} alerts`}, or set the unit type and coats, to pay it.</span> : null}
              <div className="n-row">
                {job.status !== 'excluded' && <Button size="sm" disabled={busy} onClick={() => setLeave('exclude')}>Leave for the next run</Button>}
                <Button size="sm" disabled={busy} onClick={() => setLeave('paid_elsewhere')}>Paid already</Button>
                <Button size="sm" disabled={busy} onClick={() => setLeave('decline')}>Not a unit paint</Button>
                <Button size="sm" disabled={busy} onClick={() => setTypeOpen(true)}>Change the unit type</Button>
                {job.status === 'excluded' && <TextButton disabled={busy} onClick={() => run(() => reopenPaint(view.runId, job.itemId))}>Undo</TextButton>}
              </div>
            </div>
          )}
        </div>
      </div>
      {leave && <NoteDrawer how={leave} job={job} busy={busy} onClose={() => setLeave(null)}
        onSave={(note) => { const how = leave; setLeave(null); run(() => leavePaint(view.runId, job.itemId, how, note)); }} />}
      {typeOpen && <TypeDrawer job={job} view={view} pay={pay} busy={busy} onClose={() => setTypeOpen(false)}
        onSave={(type, coats) => { setTypeOpen(false); run(() => setPaintType(view.runId, job.itemId, type, coats)); }} />}
    </CardBody>
  );
}

/** The paint in AppWork, in a new tab: the order itself, or the make-ready board and the unit to search for. */
function AppworkLink({ id, card, unit }: { id: number | null; card: number | null; unit: string }) {
  const l = appworkLink(id, card, unit);
  return (
    <span className="n-sub">
      <a className="n-link" href={l.href} target="_blank" rel="noreferrer">{l.label}<Icon name="external" size={14} /></a>
      {l.hint ? `\u00a0(${l.hint})` : null}
    </span>
  );
}

/** A note in English, with what was written right beneath it, whole (as on the tubs page). */
function Said({ by, when, text, english }: { by: string; when: string; text: string; english: string | null }) {
  return (
    <div className="n-quote">
      <span className="n-quote-by">{by}{when ? `\u00a0· ${when}` : ''}</span>
      <span className="n-quote-text"><WithHidden text={english ?? text} /></span>
      {english && <span className="n-quote-orig"><WithHidden text={text} /></span>}
    </div>
  );
}

function NoteDrawer({ how, job, busy, onClose, onSave }: { how: 'exclude' | 'paid_elsewhere' | 'decline'; job: PaintJob; busy: boolean; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Drawer title={how === 'exclude' ? `Leave ${job.unitNumber} for the next run` : how === 'decline' ? `${job.unitNumber}: not a unit paint` : `${job.unitNumber} was paid already`}
      context="Unit paints" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => onSave(note)}>Save</Button></>}>
      <p className="n-m0">{how === 'exclude' ? 'It comes back on the next run.' : how === 'decline' ? `${PaintRef(job.itemId)} comes off the list: it is not paid or billed and does not come back on any run. It is kept under Not unit paints, where Undo brings it back.`
        : 'It will not come back on any run. Say how it was paid, so nobody pays it twice.'} The reason is kept in the run’s history.</p>
      <Field label="Reason" htmlFor="paint-note" hint={how === 'exclude' ? 'e.g. the second coat is not finished' : how === 'decline' ? 'Optional, e.g. a touch-up, not a unit turn; or the same paint as another job' : 'e.g. paid by check of 12/05'}>
        <textarea id="paint-note" className="n-textarea" value={note} onChange={(e) => setNote(e.target.value)} rows={3} autoFocus />
      </Field>
    </Drawer>
  );
}

function TypeDrawer({ job, view, pay, busy, onClose, onSave }: {
  job: PaintJob; view: View; pay: (n: number | null | undefined) => React.ReactNode; busy: boolean; onClose: () => void; onSave: (t: UnitType, coats: number) => void;
}) {
  const [type, setType] = useState<UnitType | null>(job.type);
  const [coats, setCoats] = useState<number>(job.coats);
  const r = view.rates;
  const p = type && r.pay[type] != null ? r.pay[type]! + (coats === 2 ? r.secondCoat ?? 0 : 0) : null;
  return (
    <Drawer title={`What was painted at ${job.unitNumber}?`} context={PaintRef(job.itemId)} onClose={onClose}
      note={type ? <>The painter is paid {(view as any).hidden?.pay ? <Hidden /> : money(p)}; the owner is billed {money(job.price.bill != null && p != null ? p + (r.upcharge ?? 0) : null)}.</> : 'Pick the unit type.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!type} onClick={() => type && onSave(type, coats)}>Save</Button></>}>
      <p className="n-m0">Rent Manager has the unit as {job.rmTypeText ?? 'unknown'}; the task says {job.typesWritten.length ? job.typesWritten.map((x) => UNIT_TYPE_LABEL[x].toLowerCase()).join(' and ') : 'no unit type'}.</p>
      <fieldset className="n-choices">
        <legend>The unit type</legend>
        {UNIT_TYPES.map((u) => (
          <label key={u} className="n-choice">
            <span><input type="radio" name={`type-${job.itemId}`} checked={type === u} onChange={() => setType(u)} />{UNIT_TYPE_LABEL[u]}</span>
            <small>{pay(r.pay[u])} for one coat</small>
          </label>
        ))}
      </fieldset>
      <Field label="Coats" hint={<>The second coat is {pay(r.secondCoat)} more</>}>
        <Seg label="Coats" value={String(coats)} onChange={(v) => setCoats(Number(v))} items={[{ key: '1', label: 'One coat' }, { key: '2', label: 'Two coats' }]} />
      </Field>
    </Drawer>
  );
}

function PaintersDrawer({ view, people, busy, onClose, onSave }: {
  view: View; people: Person[]; busy: boolean; onClose: () => void; onSave: (list: Array<{ kind: string; id: number; fcNumber: string | null }>) => void;
}) {
  const key = (p: { kind: string; id: number }) => `${p.kind}:${p.id}`;
  const [chosen, setChosen] = useState<Record<string, string>>(Object.fromEntries(view.painters.map((p) => [key(p), p.fcNumber ?? ''])));
  const toggle = (k: string) => setChosen((c) => { const n = { ...c }; if (k in n) delete n[k]; else n[k] = ''; return n; });
  const list = people.filter((p) => key(p) in chosen);
  return (
    <Drawer title="The painters" context="Unit paints" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy}
        onClick={() => onSave(list.map((p) => ({ kind: p.kind, id: p.id, fcNumber: chosen[key(p)] || null })))}>Save</Button></>}>
      <p className="n-m0">The Paint tasks assigned to these people on the make-ready board are read as unit paints and paid by the job. Their Fingercheck number lets the run check their pay against the paints included.</p>
      <fieldset className="n-choices">
        <legend>From AppWork’s assign list</legend>
        {people.length ? people.map((p) => (
          <label key={key(p)} className="n-choice">
            <span><input type="checkbox" checked={key(p) in chosen} onChange={() => toggle(key(p))} />{p.name}</span>
            <small>{p.role ?? p.kind}</small>
          </label>
        )) : <span className="n-sub">The make-ready board has not read AppWork’s assign list yet.</span>}
      </fieldset>
      {list.map((p) => (
        <Field key={key(p)} label={`${p.name}: Fingercheck number`} htmlFor={`fc-${p.id}`} optional>
          <input id={`fc-${p.id}`} className="n-input narrow" inputMode="numeric" value={chosen[key(p)]} onChange={(e) => setChosen((c) => ({ ...c, [key(p)]: e.target.value }))} />
        </Field>
      ))}
    </Drawer>
  );
}

function Lightbox({ itemId, photos, index, onIndex, onClose }: {
  itemId: number; photos: PaintPhoto[]; index: number; onIndex: (i: number) => void; onClose: () => void;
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
    <Drawer wide title={`Photo ${index + 1} of ${photos.length}`} context={`${PaintRef(itemId)}${p.at ? `\u00a0· ${when(p.at)}` : ''}${p.by ? `\u00a0· ${p.by}` : ''}`} onClose={onClose}
      footer={<>
        <Button onClick={() => onIndex((index - 1 + photos.length) % photos.length)}>&larr; Previous</Button>
        <Button onClick={() => onIndex((index + 1) % photos.length)}>Next &rarr;</Button>
      </>}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="n-photo" src={photoSrc(itemId, p)} alt={`${PaintRef(itemId)}, photo ${index + 1}`} />
    </Drawer>
  );
}
