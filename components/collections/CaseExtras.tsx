'use client';

import { useEffect, useState } from 'react';
import { journey, whatsNext, type Bench } from '@/lib/collections-journey';
import { useRun, type Res } from '@/lib/useRun';
import { fullLedgerFor, handOffToAttorney, sendCaseEmail } from '@/lib/collections-actions';
import type { RmLedger } from '@/lib/collections-ledger';
import { daysBetween } from '@/lib/collections';
import {
  Alert, Badge, Button, DataTable, Disclosure, DL, Drawer, Empty, Field, Journey, Skeleton, Mark, fmtDate, fmtMoney, type Column, type JourneyStep,
} from '@/components/ui';

/**
 * A case email as it will go, read through its own request (app/api/collections/cases/[id]/mail), not a
 * server action: the browser sends server actions one at a time, and the attorney's search through the
 * tenant's files can take a minute, so reading it that way held back every press on the case (owner's
 * collections lead, Dec 30 2026).
 */
async function readCaseMail(caseId: string, key: string): Promise<any> {
  try {
    const r = await fetch(`/api/collections/cases/${caseId}/mail?key=${key}`, { cache: 'no-store' });
    return await r.json();
  } catch { return { ok: false, error: 'The portal did not answer. Try again in a minute.' }; }
}

/** The one-press hand-off to the attorney (handOffToAttorney): what it does, and when it must say why. */
export type HandOff = {
  /** What the one press does, in order, as the person will see it happen; `done` for a step already done (the ledger prepared). */
  steps: Array<{ text: string; done?: boolean }>;
  /** Lines of the attorney file that will still be missing (an SSN, a date of birth): said before it goes. */
  missing: string[];
  /** Why a reason is needed (no signed NTQ, a paid balance), or null when none is. */
  reason: string | null;
  /** After it was handed over: on to the next case, or the page refreshed. */
  onDone: () => void;
};

/**
 * An email about this case, sent by the portal from Nova's address with its
 * documents attached: opens a preview (who, subject, attachments), then sends.
 */
export function CaseEmailButton({ caseId, mailKey, label, primary, prefetch, onSent, handOff, disabled }: {
  caseId: string; mailKey: 'marshal' | 'attorney' | 'pm_reinstatement'; label: string; primary?: boolean; disabled?: boolean;
  /** The attorney's email as the one press that sends the case to the attorney (the ledger prep, the email and the record). */
  handOff?: HandOff;
  /** Start reading the email (and, for the attorney, the tenant's files for the lease) as the case opens, so it is ready when pressed. */
  prefetch?: boolean;
  /** After it went: `ready` when that made the attorney file complete. */
  onSent?: (r: { ready?: boolean }) => void;
}) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const [m, setM] = useState<any>(null);
  /* Read ahead (owner's collections lead, Dec 22 2026: sending a month's NTQs to legal, the minute the lease
     search took on each one made a huge difference). Kept as a promise, so pressing the button early waits for
     the same read instead of starting a second one. */
  const [ahead, setAhead] = useState<Promise<any> | null>(null);
  useEffect(() => {
    if (!prefetch) return;
    setAhead(readCaseMail(caseId, mailKey));
  }, [prefetch, caseId, mailKey]);
  const [pick, setPick] = useState<number[]>([]);
  const [noLease, setNoLease] = useState(false);
  const [note, setNote] = useState('');
  const [noteErr, setNoteErr] = useState<string | null>(null);
  // The file shown below the list, so a person can check it before it goes (owner, Nov 30 2026).
  const [view, setView] = useState<{ id: number; noteId: number; name: string } | null>(null);
  const open = async () => {
    setM({ loading: true }); setView(null);
    const early: any = ahead ? await ahead : null;
    setAhead(null);
    const r: any = early?.ok ? early : await readCaseMail(caseId, mailKey);
    // The likeliest file (the newest signed lease, or the reinstatement letter) is ticked; the person confirms it.
    const first = (r.rmFiles ?? []).find((f: any) => f.match);
    // The attorney gets the lease the portal found by reading the tenant's files, ticked for the person to confirm.
    setPick(mailKey === 'attorney' ? (r.ticked ?? []) : first ? [first.id] : []);
    // No lease or renewal found: the email says so unless the person changes it (owner, Nov 2026).
    setNoLease(mailKey === 'attorney' && r.lease?.status === 'none');
    setM(r);
  };
  const files = (m?.rmFiles ?? []) as { id: number; noteId: number; date: string; note: string; name: string; match: boolean }[];
  const chosen = files.filter((f) => pick.includes(f.id)).map((f) => ({ id: f.id, noteId: f.noteId, name: f.name }));
  const needFile = mailKey === 'attorney' || (mailKey === 'pm_reinstatement' && !(m?.attachments ?? []).some((x: string) => /reinstatement letter/i.test(x)));
  const what = mailKey === 'attorney' ? 'the signed lease and renewals' : 'the reinstatement letter';
  const sayNoLease = mailKey === 'attorney' && noLease && !chosen.length;
  /* Only the files to send are listed: the ones the portal picked by reading the tenant's files
     (the signed lease, the renewals after it). Every other file on the history is folded away, still
     there to add if the reading got it wrong (owner, Nov 30 2026: "it gives me every single attachment"). */
  const picked = files.filter((f) => f.match || pick.includes(f.id));
  const others = files.filter((f) => !picked.includes(f));
  const fileRow = (f: typeof files[number]) => (
    <label key={f.id} className="n-choice">
      <span className="n-row between">
        <span className="n-row"><input type="checkbox" checked={pick.includes(f.id)}
          onChange={(e) => setPick(e.target.checked ? [...pick, f.id] : pick.filter((x) => x !== f.id))} />
          <b>{f.name}</b>{f.match && <Badge tone="gold">{mailKey === 'attorney' ? 'To send' : 'Likely'}</Badge>}</span>
        <Button size="sm" variant={view?.id === f.id ? 'secondary' : 'ghost'} aria-pressed={view?.id === f.id}
          onClick={(e) => { e.preventDefault(); setView(view?.id === f.id ? null : { id: f.id, noteId: f.noteId, name: f.name }); }}>
          {view?.id === f.id ? 'Hide preview' : 'Preview'}</Button>
      </span>
      <small>{fmtDate(f.date)}{f.note ? `\u00a0· ${f.note}` : ''}</small>
    </label>);
  return <>
    <Button variant={primary ? 'primary' : 'secondary'} disabled={disabled} onClick={open}>{label}</Button>
    {m && <Drawer wide context={handOff ? 'Send to the attorney, in one press' : 'An email from Nova’s address'} title={handOff ? label : m.subject ?? label} onClose={() => setM(null)}
      note={handOff ? 'Runs on the server after you press: go on to the next case. The case shows when it is done, or where it stopped.' : 'Sent from the portal and logged on the case.'}
      footer={<><Button onClick={() => setM(null)}>Cancel</Button>
        {handOff
          ? <Button variant="primary" busy={busy} disabled={m.loading || m.ok === false}
              onClick={() => {
                if (handOff.reason && !note.trim()) { setNoteErr('Say why it goes anyway.'); return; }
                // No refresh: the page goes on to the next case (or refreshes) itself.
                runIt(() => handOffToAttorney(caseId, chosen, { noLease: sayNoLease, note }), false).then((r: any) => {
                  if (r.ok) { setM(null); handOff.onDone(); } else if (r.field === 'note') setNoteErr(r.error);
                });
              }}>{needFile && !chosen.length && !sayNoLease ? `Send without ${what}` : 'Send to the attorney'}</Button>
          : <Button variant="primary" busy={busy} disabled={m.loading || m.ok === false}
              onClick={() => runIt(() => sendCaseEmail(caseId, mailKey, chosen, { noLease: sayNoLease }), !onSent).then((r: any) => { if (r.ok) { setM(null); onSent?.(r); } })}>
              {needFile && !chosen.length && !sayNoLease ? `Send without ${what}` : 'Send the email'}</Button>}</>}>
      {m.loading ? <><p className="n-sub">{mailKey === 'attorney' ? 'Reading the tenant’s files in Rent Manager for the signed lease, newest first. This can take a minute.' : 'Getting the email ready…'}</p><Skeleton lines={4} /></>
        : m.ok === false ? <Alert tone="stop" title="This email can’t be sent.">{m.error}</Alert> : <>
        {handOff && <>
          <ol className="n-numbered" aria-label="What the one press does">
            {handOff.steps.map((x, i) => {
              const now = !x.done && handOff.steps.findIndex((y) => !y.done) === i;
              return <li key={x.text}><Mark state={x.done ? 'done' : now ? 'now' : 'todo'}>{x.done ? undefined : i + 1}</Mark><span>{x.text}</span></li>;
            })}
          </ol>
          {handOff.missing.length > 0 && <Alert tone="warn" title={`Not on the attorney file: ${handOff.missing.join(', ')}.`}>
            It still goes; the case records what was missing. Add it in Rent Manager when you can.</Alert>}
          {handOff.reason && <Field label="Why it goes anyway" htmlFor={`${caseId}-why`} error={noteErr ?? undefined} hint={handOff.reason}>
            <textarea id={`${caseId}-why`} className="n-textarea" rows={2} value={note} onChange={(e) => { setNote(e.target.value); setNoteErr(null); }} />
          </Field>}
          <h3 className="n-h3">The email to the attorney</h3>
        </>}
        <DL items={[
          { label: 'To', value: m.test ? <>{m.me} <span className="n-sub">(a test: in real use it goes to {m.to || 'nobody yet'})</span></> : (m.to || 'No address in Setup') },
          !m.test && (m.cc || m.me) ? { label: 'Copy', value: m.cc || m.me } : null,
          m.replyTo ? { label: 'Replies go to', value: m.replyTo } : null,
          { label: 'Attached', value: [...(m.attachments ?? []), ...chosen.map((f) => `${f.name} (from Rent Manager)`)].join('\u00a0· ') || 'Nothing' },
        ]} />
        {m.noServed && <Alert tone="stop" title="No served NTQ goes with this email.">
          There is no signed, served NTQ on the case or in Rent Manager, and the attorney cannot file without it. Upload it on the case first, unless the attorney already has it.</Alert>}
        {mailKey === 'attorney' && m.lease && (m.lease.status === 'none'
          ? <Alert tone="warn" title="No lease found for this tenant.">
              <p>{m.lease.text}{m.lease.partial ? ` ${m.lease.partial}` : ''}</p>
              <label className="n-check"><input type="checkbox" checked={noLease} onChange={(e) => setNoLease(e.target.checked)} /> Say in the email that we do not have a lease on file for this tenant</label>
            </Alert>
          : <p className="n-sub">{m.lease.text}{m.lease.partial ? ` ${m.lease.partial}` : ''}</p>)}
        {needFile && (
          <div className="n-stack tight" role="group" aria-label={`Add ${what} from Rent Manager`}>
            <h3 className="n-h3">Add {what} from Rent Manager</h3>
            <p className="n-sub">{mailKey === 'attorney'
              ? 'The portal read every file on the tenant’s history notes and picked these to send. Preview each to check it is the signed, current lease.'
              : 'The files on the tenant’s recent history notes. Tick the right one.'}</p>
            {m.rmError ? <Alert tone="stop" title="Rent Manager was not read.">{m.rmError}</Alert>
              : files.length === 0 ? <Alert tone="warn" title="No files on the tenant’s history in Rent Manager.">{mailKey === 'pm_reinstatement' ? 'Print the Recission Notice to the history first, then open this again.' : 'Add the lease to the tenant’s history in Rent Manager, then open this again.'}</Alert>
              : <>
                {picked.length ? picked.map(fileRow) : <p className="n-sub">None of the files was picked to send.</p>}
                {others.length > 0 && <Disclosure summary={`Other files on the tenant’s history (${others.length}), not sent`}>
                  <div className="n-stack tight">{others.map(fileRow)}</div>
                </Disclosure>}
              </>}
            {view && <div className="n-stack tight">
              <p className="n-row between"><b>{view.name}</b>
                <a href={`/api/collections/files?case=${caseId}&note=${view.noteId}&file=${view.id}`} target="_blank" rel="noreferrer">Open in a new tab</a></p>
              <iframe key={view.id} className="n-docframe" title={`Preview: ${view.name}`} src={`/api/collections/files?case=${caseId}&note=${view.noteId}&file=${view.id}`} />
            </div>}
          </div>
        )}
        <iframe className="n-docframe short" title="The email as it will arrive" sandbox="" srcDoc={String(sayNoLease && m.htmlNoLease ? m.htmlNoLease : m.html).replace(/cid:novalogo/g, '/nova-logo-reversed.png')} />
      </>}
    </Drawer>}
  </>;
}

export type LedgerRow = { kind: string; id: number | string; date: string; code?: string; text?: string; charge?: number | null; payment?: number | null; balance?: number | null };

/** A tenant's ledger as one table: brought forward, then every charge and payment with the running balance. */
export function LedgerTable({ data, describe, newestFirst, stickyKey }: {
  data: { since: string; opening: number; rows: LedgerRow[] }; describe?: (r: LedgerRow) => React.ReactNode; newestFirst?: boolean; stickyKey: string;
}) {
  const open: LedgerRow = { kind: 'open', id: 'open', date: data.since, text: 'Balance brought forward', balance: data.opening };
  const rows = newestFirst ? [...data.rows].reverse().concat(open) : [open, ...data.rows];
  const cols: Column<LedgerRow>[] = [
    { key: 'date', label: 'Date', render: (r) => fmtDate(r.date) },
    { key: 'code', label: 'Code', render: (r) => <span className="n-mono">{r.code ?? ''}</span> },
    { key: 'text', label: 'Description', render: (r) => describe ? describe(r) : r.text },
    { key: 'charge', label: 'Charge', kind: 'money', render: (r) => r.charge != null ? <MoneyCell v={r.charge} /> : '' },
    { key: 'payment', label: 'Payment', kind: 'money', render: (r) => r.payment != null ? <MoneyCell v={r.payment} /> : '' },
    { key: 'balance', label: 'Balance', kind: 'money', render: (r) => <MoneyCell v={r.balance ?? 0} /> },
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(r) => `${r.kind}${r.id}`} stickyKey={stickyKey} compact caption="Ledger" />;
}
function MoneyCell({ v }: { v: number }) { return <>{fmtMoney(v)}</>; }

/** A ledger line as Rent Manager has it; money in cents. */
type RmLine = RmLedger['lines'][number];
const usd = (cents: number) => fmtMoney(cents / 100);

/**
 * The tenant's whole ledger, read live from Rent Manager, in a drawer beside the case: every charge,
 * payment and credit, newest first, with Rent Manager's reference and comment, as Rent Manager prints
 * it (owner, Dec 2026). It used to be twelve months of charges and payments only, after an "opening
 * balance" that stood in for the credits it left out.
 */
export function LedgerDrawer({ c, onClose }: { c: any; onClose: () => void }) {
  const [l, setL] = useState<{ loading?: boolean; error?: string; data?: RmLedger }>({ loading: true });
  useEffect(() => { fullLedgerFor(c.location_id, c.tenant_id).then((x) => setL(x.ok ? { data: x.data } : { error: x.error })); }, [c.location_id, c.tenant_id]);
  const d = l.data;
  const cols: Column<RmLine>[] = [
    { key: 'date', label: 'Date', render: (r) => <span className="n-nowrap">{fmtDate(r.date)}</span> },
    { key: 'reference', label: 'Reference #', render: (r) => r.reference },
    { key: 'description', label: 'Description', render: (r) => r.description },
    { key: 'comment', label: 'Comment', render: (r) => r.comment },
    { key: 'amount', label: 'Amount', kind: 'money', sortValue: (r) => r.amount, render: (r) => usd(r.amount) },
    { key: 'balance', label: 'Balance', kind: 'money', sortValue: (r) => r.balance, render: (r) => usd(r.balance) },
  ];
  return (
    <Drawer wide context={`${c.name}\u00a0· read live from Rent Manager`} title="Ledger" onClose={onClose}
      note={l.loading ? 'Reading Rent Manager…' : d?.lines.length ? `Every transaction since ${fmtDate(d.lines[0].date)}. Newest first.` : undefined}>
      {l.loading ? <Skeleton lines={6} /> : l.error || !d ? <Alert tone="stop" title="Rent Manager was not read.">{l.error}</Alert> : <>
        <DL items={[{ label: 'Balance now', value: <span className="n-tabular n-strong">{usd(d.rmBalance ?? d.balance)}</span> },
          { label: 'Transactions', value: <span className="n-tabular">{d.lines.length}</span> }]} />
        {!d.ties && <Alert tone="warn" title="The lines don’t add up to Rent Manager’s balance.">
          Rent Manager’s balance is {usd(d.rmBalance ?? 0)}; the transactions add to {usd(d.balance)}. Check the account in Rent Manager.</Alert>}
        <DataTable columns={cols} rows={[...d.lines].reverse()} rowKey={(r) => r.key} stickyKey="coll.case.rmledger" compact caption="Ledger"
          empty={<Empty title="No transactions on this account in Rent Manager." />} />
      </>}
    </Drawer>
  );
}
const fmt = (n: number) => fmtMoney(n ?? 0);

const short = (d: string | null | undefined) => d ? fmtDate(d, { year: d.slice(0, 4) !== String(new Date().getFullYear()) }) : 'not yet';

/**
 * The case journey (the owner: "it is clean, it is modern, the animation makes sense"):
 * NTQ and Legal as one road. Every step taken, on its day, beside how long a typical case
 * takes; the step in hand; then the road ahead with what to expect and when.
 */
export function CaseJourney({ c, bench, today, now, closed, calendar }: {
  c: any; bench: Bench; today: string; now: { text: string; due: string | null; late?: boolean }; closed: boolean;
  /** Other dates ahead on the case (hold ends, NTQ good until) that are not steps. */
  calendar: { date: string; label: string }[];
}) {
  const j = journey(c, bench, today);
  const [showNtq, setShowNtq] = useState(false);
  const max = Math.max(j.typicalTotal, j.dayNow ?? 0, 1);
  const pos = (d: number | null) => ((d ?? 0) / max) * 100;
  const done = j.points.filter((p) => p.done);
  const ntqDone = done.filter((p) => p.phase === 'NTQ');
  // Past the NTQ, its steps fold into one line; a click opens them.
  const folded = Boolean(c.sent_attorney_on) && !showNtq && ntqDone.length > 1;
  const shown = folded ? done.filter((p) => p.phase !== 'NTQ') : done;
  const ahead = whatsNext(c, bench, today, now, closed);
  const lastTyp = j.last?.typical ?? null;
  const pace = j.last?.day != null && lastTyp != null ? j.last.day - lastTyp : null;
  const paceBadge = (d: number | null): JourneyStep['badge'] => d == null ? undefined
    : Math.abs(d) <= 7 ? { text: 'on pace' } : d > 0 ? { text: `${d}d behind`, tone: 'stop' } : { text: `${-d}d ahead`, tone: 'ok' };
  const until = (d: string | null) => {
    if (!d) return null;
    const n = daysBetween(today, d);
    // Past its date is late only once its grace is over (the case's own rule); before that it is just ago.
    return n < 0 ? `${-n} day${n === -1 ? '' : 's'} ${now.late ? 'late' : 'ago'}` : n === 0 ? 'today' : `in ${n} day${n === 1 ? '' : 's'}`;
  };

  const steps: JourneyStep[] = [];
  if (folded) steps.push({ key: 'ntq-fold', phase: 'NTQ', state: 'fold', label: `NTQ\u00a0· ${ntqDone.length} steps`,
    when: `${short(ntqDone[0]?.date)} – ${short(ntqDone[ntqDone.length - 1]?.date)}\u00a0· show them`, onClick: () => setShowNtq(true) });
  for (const p of shown) {
    steps.push({ key: p.key, phase: p.phase, state: 'done', label: p.label, when: short(p.date),
      day: p.day != null ? `day ${p.day}` : undefined, typical: p.typical != null ? `typical ${p.typical}` : undefined,
      badge: paceBadge(p.day != null && p.typical != null ? p.day - p.typical : null) });
  }
  ahead.forEach((x, i) => {
    const isNow = i === 0 && x.now;
    // The step in hand stays in the phase the case is in; the road ahead takes each milestone's own phase.
    const phase = c.sent_attorney_on ? 'Legal' : isNow ? undefined : j.points.find((p) => p.label === x.label)?.phase;
    steps.push({ key: `a-${i}`, phase,
      state: isNow ? 'now' : 'ahead', label: x.label,
      when: x.date ? (isNow ? <>{short(x.date)}&nbsp;· {until(x.date)}</> : x.known ? short(x.date) : `around ${short(x.date)}`) : (isNow ? 'No date yet' : undefined),
      badge: isNow ? { text: now.late ? 'late' : 'now', tone: now.late ? 'stop' : 'gold' } : undefined, about: x.about });
  });

  return (
    <Journey label="The case journey" day={j.dayNow ?? 0}
      headline={<>{closed ? 'Closed' : j.last ? j.last.label : 'Starting'}{j.last?.date ? `\u00a0· ${short(j.last.date)}` : ''}</>}
      sub={<>A typical case closes around day {j.typicalTotal}{pace != null ? <>; this one is <b>{Math.abs(pace) <= 7 ? 'on pace' : `${Math.abs(pace)} days ${pace > 0 ? 'behind' : 'ahead'}`}</b></> : null}.</>}
      track={{ now: pos(j.dayNow), ticks: j.points.filter((p) => p.typical != null && p.key !== 'noncomp').map((p) => ({ at: pos(p.typical), on: p.done, label: `${p.label}: typically day ${p.typical}` })),
        legend: [{ at: 0, label: 'NTQ' }, { at: pos(bench.ntqToAttorney), label: 'Attorney' }, { at: 100, label: `Day ${max}`, end: true }] }}
      steps={steps}
      foot={<>Typical days are the average of {bench.cases} cases in the portal, counted from the NTQ. Dates marked “around” are expected from those cases; they firm up as the case moves.
        {calendar.length > 0 && <> Also on the calendar: {calendar.map((x) => `${short(x.date)}, ${x.label.toLowerCase()}`).join('; ')}.</>}</>} />
  );
}

/** Nothing to show yet. */
export function NoneYet({ children }: { children: React.ReactNode }) {
  return <Empty title={children} />;
}
