'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRun, type Res } from '@/lib/useRun';
import { useReason } from '@/components/collections/useReason';
import { useRmRead } from '@/components/collections/useRmRead';
import Calls from '@/components/collections/Calls';
import ReviewList from '@/components/collections/ReviewList';
import { REC } from '@/components/collections/TenantDetail';
import { pullReviewNow, decide, acceptSuggestions, leaveUnitOut } from '@/lib/collections-actions';
import { addDays, todayNY, type ReviewKind } from '@/lib/collections';
import { Alert, Badge, Button, CardFoot, Confirm, Footnote, LinkButton, Pills, useSticky, fmtDate, fmtMoney } from '@/components/ui';
import type { Foundation } from '@/lib/property-foundation';

type D = 'ntq' | 'intake' | 'wait' | 'skip';
type TabKey = 'todo' | D | 'left' | 'all';

/**
 * The month's decisions: NTQ, attorney intake, wait until a date, or skip, for each tenant
 * owing more than a month's rent. On the Section 8 run there is no NTQ: every one goes to the
 * attorney as an intake. The tenant is beside the list with the decision first; deciding
 * brings up the next tenant, so the review is one click per tenant when the suggestion is
 * right. Wait asks the date and why; Skip asks why (shown if the tenant is back next month).
 */
export default function ReviewTable({ rows, foundation, canEdit, months, month, calls = [], rmUrl, kind, ntqFee }: {
  rows: any[]; foundation: Foundation; canEdit: boolean; months: string[]; month: string | null; calls?: any[]; rmUrl?: string | null; kind: ReviewKind;
  /** The NTQ fee posted to Rent Manager when an NTQ is issued (Collections setup), said in the confirmation (COL-01). */
  ntqFee: number;
}) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  /* A decision is sent and the next tenant comes up at once, without waiting for the answer (owner, Dec 16
     2026: the review must be quick). The answer comes as a toast, and a refused one leaves the tenant in
     "To decide" with the reason; Rent Manager and the letter are done on the server after it answers. */
  const send = (fn: () => Promise<Res>) => { void run(fn); return true; };
  const { ask, dialog } = useReason();
  const router = useRouter();
  const reader = useRmRead(() => pullReviewNow(kind));
  const s8 = kind === 'section8';
  const tabs: Array<[TabKey, string]> = [['todo', 'To decide'], ...(s8 ? [] : [['ntq', 'NTQ']] as Array<[TabKey, string]>),
    ['intake', 'Attorney intake'], ['wait', 'Waiting'], ['skip', 'Skipped'], ['left', 'Left the list'], ['all', 'All']];
  const [tab0, setTab] = useSticky<TabKey>(`coll.review.${kind}.tab`, 'todo');
  const tab = tabs.some(([k]) => k === tab0) ? tab0 : 'todo';
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  // NTQ and Attorney intake write to Rent Manager (the eviction starts, the NTQ fee posts), so even
  // when they are the suggestion they are confirmed first: a slipped click on the busiest screen of
  // the month must not issue a legal notice (COL-01). The answer comes back through `sure`.
  const [sure, setSure] = useState<{ r: any; d: 'ntq' | 'intake'; done: (ok: boolean) => void } | null>(null);
  const confirmWrite = (r: any, d: 'ntq' | 'intake') => new Promise<boolean>((done) => setSure({ r, d, done }));
  const today = todayNY();

  const label = (d: string) => REC[d]?.label ?? d;
  /**
   * Wait asks the date and why; Skip asks why. NTQ and Attorney intake ask why when they are not
   * the suggestion, or over a PM's "do not"; either way they are confirmed before anything is written.
   */
  const choose = async (r: any, d: D) => {
    const against = r.recommendation && r.recommendation !== d;
    const sugg = against ? ` The suggestion is ${label(r.recommendation)}: ${r.rec_reason}.` : '';
    // Agreeing with the suggestion: its reason is written in already, to keep or change.
    const initial = !against && r.rec_reason ? `As suggested: ${r.rec_reason}` : undefined;
    if (d === 'wait') {
      const res = await ask(`Wait on ${r.name}`, `They come back to “To decide” on the date, with fresh figures from Rent Manager.${sugg}`,
        { cta: 'Wait', date: r.rec_wait_until ?? addDays(today, 7), dateLabel: 'Recheck on', initial });
      return res ? send(() => decide(r.id, 'wait', res.date ?? undefined, res.note)) : false;
    }
    if (d === 'skip') {
      const res = await ask(`Skip ${r.name} this month`, `If they still owe next month they are listed again, and this reason is shown beside them.${sugg}`, { cta: 'Skip', initial });
      return res ? send(() => decide(r.id, 'skip', undefined, res.note)) : false;
    }
    const dnq = r.do_not_ntq;
    if (!dnq && !against) return (await confirmWrite(r, d)) ? send(() => decide(r.id, d)) : false;
    const res = await ask(dnq ? `${label(d)} over a “Do NOT issue NTQ” note` : `${label(d)} instead of ${label(r.recommendation)}`,
      dnq ? `The PM wrote not to issue a NTQ for ${r.name}. Say why it goes ahead.` : `The suggestion for ${r.name} is ${label(r.recommendation)}: ${r.rec_reason}.`,
      { cta: 'Continue' });
    /* Against the suggestion too, nothing is written until the confirmation that says what happens
       in Rent Manager and the fee it posts (COL-01; until Nov 2026 this path skipped it). */
    if (!res || !(await confirmWrite(r, d))) return false;
    return send(() => decide(r.id, d, undefined, res.note));
  };
  /* A unit Nova can never NTQ (owner, Dec 21 2026: a condo unit where Nova only collects the HOA fee):
     left out of Collections for good, not skipped every month. */
  const leaveOut = async (r: any) => {
    const res = await ask(`Leave ${r.property_short ?? ''} ${r.unit ?? ''} out of Collections`.replace(/\s+/g, ' '),
      `${r.name} leaves this list and the unit is never listed for an NTQ again, whatever it owes. Use it for a unit the company does not own or manage. It can be brought back on Collections › Setup, under What is reviewed. Say why.`,
      { cta: 'Leave the unit out' });
    return res ? send(() => leaveUnitOut(r.id, res.note)) : false;
  };
  const undo = async (r: any) => {
    const res = await ask('Undo the decision', `${r.name} goes back to “To decide”.`, { cta: 'Undo' });
    if (res) return run(() => decide(r.id, 'undo', undefined, res.note));
  };
  const rewait = async (r: any) => {
    const res = await ask(`Change the date for ${r.name}`, `Waiting until ${fmtDate(r.wait_until)}. Pick the new date and say why it moves.`,
      { cta: 'Change the date', date: r.wait_until ?? addDays(today, 7), dateLabel: 'Recheck on' });
    if (res) return run(() => decide(r.id, 'rewait', res.date ?? undefined, res.note));
  };
  // A tenant who left the list (paid, a case, evicted) shows only under "Left the list".
  const inTab = (r: any, k: TabKey) => k === 'left' ? Boolean(r.left_on) : r.left_on ? false
    : k === 'all' ? true : k === 'todo' ? !r.decision && !r.in_case : r.decision === k;
  const shown = rows.filter((r) => inTab(r, tab));
  const pickedRows = rows.filter((r) => picked.has(r.id) && inTab(r, 'todo'));
  const dnqPicked = pickedRows.filter((r) => r.do_not_ntq).length;
  const intakePicked = pickedRows.filter((r) => r.recommendation === 'intake').length;

  const decided = (r: any) => <>{label(r.decision)}{r.decision === 'wait' && r.wait_until ? ` to ${fmtDate(r.wait_until, { year: false })}` : ''}</>;
  const decisionCell = (r: any) => r.left_on ? <span className="n-sub">Left {fmtDate(r.left_on, { year: false })}: {r.left_reason}</span>
    : r.in_case && !r.decision ? <Badge>Open case</Badge>
    : r.decision ? <span className="n-row"><Badge tone={REC[r.decision]?.tone}>{decided(r)}</Badge>
        {r.case_id && <Link href={`/collections/cases/${r.case_id}`}>The case</Link>}</span>
    : <span className="n-sub">To decide</span>;

  const decideArea = (r: any, next: () => void) => {
    if (r.left_on) return <Alert tone="info" title={`Left the list on ${fmtDate(r.left_on)}.`}>
      The read of Rent Manager on that day no longer listed {r.name}: {r.left_reason}.{r.decision ? ` It had been decided: ${label(r.decision)}.` : ''} Nothing to decide; a later read lists them again if they qualify.</Alert>;
    if (r.in_case && !r.decision) return <Alert tone="info" title="This tenant already has an open case.">Nothing to decide here.</Alert>;
    if (r.decision) return (
      <div className="n-stack tight">
        <div className="n-row between">
          <span className="n-row"><Badge tone={REC[r.decision]?.tone}>Decided: {label(r.decision)}{r.decision === 'wait' && r.wait_until ? ` until ${fmtDate(r.wait_until)}` : ''}</Badge>
            {r.case_id && <Link href={`/collections/cases/${r.case_id}`}>Open the case →</Link>}</span>
          {canEdit && <span className="n-row">
            {r.decision === 'wait' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => rewait(r)}>Change the date…</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => undo(r)}>Undo…</Button></span>}
        </div>
        {r.decision_note && <span className="n-sub">Why: {r.decision_note}</span>}
      </div>);
    if (!canEdit) return <p className="n-sub">To decide. You can see the review but not decide.</p>;
    const v = (d: string) => (r.recommendation === d ? 'primary' : 'secondary') as 'primary' | 'secondary';
    const go = async (d: D) => { if (await choose(r, d)) next(); };
    return (
      <div className="n-stack tight" role="group" aria-label={`Decide for ${r.name}`}>
        <div className="n-row">
          {/* Not held by the tenant before still answering: each decision is its own request. */}
          {!r.s8_tenant && <Button variant={v('ntq')} onClick={() => go('ntq')}>NTQ</Button>}
          <Button variant={v('intake')} onClick={() => go('intake')}>Attorney intake</Button>
          <Button variant={v('wait')} onClick={() => go('wait')}>Wait…</Button>
          <Button variant={v('skip')} onClick={() => go('skip')}>Skip…</Button>
          {r.rm_unit_id && <Button variant="ghost" onClick={async () => { if (await leaveOut(r)) next(); }}>Leave the unit out…</Button>}
        </div>
        <span className="n-sub">The suggested choice is gold. Choosing another asks why. {r.s8_tenant ? '' : 'NTQ asks you to confirm; the next tenant comes up while it is issued in Rent Manager and its letter made. '}
          Attorney intake starts the eviction in Rent Manager and leaves the NTQ and the case to the attorney; you fill out the intake from the case.</span>
      </div>
    );
  };

  return (
    <>
      {bulk && <Confirm title={`Accept the suggestion for ${pickedRows.length} tenant${pickedRows.length === 1 ? '' : 's'}`}
        confirmLabel={`Accept ${pickedRows.length} suggestion${pickedRows.length === 1 ? '' : 's'}`} busy={busy} onClose={() => setBulk(false)}
        onConfirm={() => run(() => acceptSuggestions(pickedRows.map((r) => r.id))).then(() => { setBulk(false); setPicked(new Set()); })}>
        <p>Each tenant gets their own suggestion. Every NTQ among them is issued in Rent Manager and its letter made just after, while you go on.
          {intakePicked > 0 && ` ${intakePicked} attorney intake${intakePicked === 1 ? ' starts its' : 's start their'} eviction in Rent Manager.`}
          {' '}A suggested wait or skip keeps the suggestion’s reason.</p>
        {dnqPicked > 0 && <p className="n-sub">{dnqPicked} with a PM’s “Do NOT issue NTQ” note {dnqPicked === 1 ? 'is' : 'are'} never sent to NTQ or intake in bulk.</p>}
      </Confirm>}
      <div className="n-row between">
        <Pills label="Show" value={tab} onChange={(k) => { setTab(k); setPicked(new Set()); }}
          items={tabs.map(([k, l]) => ({ key: k, label: l, count: rows.filter((r) => inTab(r, k)).length }))} />
        <div className="n-row">
          {months.length > 1 && <select className="n-select sm auto" aria-label="Month" value={month ?? ''}
            onChange={(e) => router.push(`/collections/review?month=${e.target.value}${s8 ? '&run=section8' : ''}`)}>
            {months.map((m) => <option key={m} value={m}>{new Date(`${m}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</option>)}
          </select>}
          <LinkButton size="sm" variant="ghost" href="/collections/review/preview">Preview the next review</LinkButton>
          {canEdit && <Button size="sm" busy={reader.reading} onClick={reader.read}>{month ? 'Read Rent Manager again' : 'Read Rent Manager'}</Button>}
        </div>
      </div>
      {reader.alert}
      <ReviewList rows={shown} foundation={foundation} stickyKey={`coll.review.${kind}`} decision={tab === 'todo' ? undefined : decisionCell}
        canPick={canEdit && tab === 'todo'} picked={picked} onPick={setPicked}
        record={(r, next) => ({ rmUrl, decide: decideArea(r, next),
          calls: <Calls calls={calls.filter((c) => c.location_id === r.location_id && c.tenant_id === r.tenant_id)} kind="review" rowId={r.id}
            canEdit={canEdit} syncedAt={r.calls_synced_at} compact /> })}
        footer={canEdit && tab === 'todo' && pickedRows.length > 0 ? <CardFoot>
          <span className="n-strong">{pickedRows.length} selected</span>
          <Button variant="primary" disabled={busy} onClick={() => setBulk(true)}>Accept the suggestion for these…</Button>
        </CardFoot> : undefined} />
      <Footnote>A wait comes back to “To decide” by itself on its date; its date can be changed from the tenant. Tenants with a PM’s “Do NOT issue NTQ” note are tinted and never sent to NTQ or intake in bulk. A tenant who paid down, was evicted or got a case since the last read leaves the list on the next one.</Footnote>
      {/* Last, after the tenant's drawer on a tablet or phone, so they are the top dialog. */}
      {dialog}
      {sure && <Confirm
        title={sure.d === 'ntq' ? `Issue the NTQ for ${sure.r.name}, ${fmtMoney(sure.r.owed)} owed` : `Sign ${sure.r.name} off to the attorney`}
        confirmLabel={sure.d === 'ntq' ? `Issue the NTQ and post ${fmtMoney(ntqFee)}` : 'Sign off to the attorney'} busy={busy}
        onClose={() => { sure.done(false); setSure(null); }}
        onConfirm={() => { sure.done(true); setSure(null); }}>
        <p>{sure.d === 'ntq'
          ? `This starts the eviction in Rent Manager at Notice To Quit, posts the ${fmtMoney(ntqFee)} NTQ fee and a note on the tenant, and makes the letter, ready to print.`
          : 'This starts the eviction in Rent Manager and leaves the NTQ and the case to the attorney. You fill out the intake from the case.'}</p>
        {sure.r.rec_reason && <p className="n-sub">The suggestion: {String(sure.r.rec_reason).replace(/\.$/, '')}.</p>}
      </Confirm>}
    </>
  );
}
