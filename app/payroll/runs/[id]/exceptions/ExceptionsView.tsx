'use client';

import Link from 'next/link';
import { WithHidden } from '@/components/Hidden';
import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { sendExceptionsForReview } from '@/lib/payroll-review-actions';
import ExceptionsBoard from '@/components/payroll/ExceptionsBoard';
import ConfirmRows from '@/components/payroll/ConfirmRows';
import { fieldList } from '@/lib/payroll-signoff';
import Freshness from '@/components/payroll/Freshness';
import { freshness } from '@/lib/payroll-freshness';
import { isTimeCardRule, reviewCounts, timeCardRules } from '@/lib/payroll-review-counts';
import { Alert, Badge, Button, Card, CardBody, CardHead, Confirm, DataTable, Fold, LinkButton, fmtDateTime } from '@/components/ui';
import { dtf } from '@/lib/dates';

/**
 * The office's time-card review: everything the reviewer sees, plus pay, rates, MyCTSavings, and
 * her answers to settle. Under Step 2 of the run (`inStep`) the step's own head carries the
 * time cards' freshness and its foot "Send the list now", so they are not said twice here.
 */
export default function ExceptionsView({ x, inStep = false }: { x: any; inStep?: boolean }) {
  const { run: act, busy } = useRun();
  const canPull = useCan('payroll.pull_fingercheck', 'allow');
  const canSend = useCan('payroll.send_for_review', 'allow');
  const canViewAs = useCan('payroll.view_as_reviewer', 'allow');
  const canAccept = useCan('payroll.accept_answers', 'allow');
  const [asking, setAsking] = useState(false);
  const runId = x.run.id;
  const closed = x.run.status === 'closed';
  /* Counted once, in lib/payroll-review-counts: what the email sends is what is with the reviewer. */
  const reviewerOpen = reviewCounts(x.rules).withReviewer;
  const cardRules = timeCardRules(x.rules);
  /* MyCTSavings deductions are worked at Payroll Entry (Step 4), not in this review; listed here to read. */
  const ctsRules = x.rules.filter((r: any) => !isTimeCardRule(r) && r.flags.length);
  const toConfirm = x.confirmRows.filter((r: any) => !r.answer).length;
  // What the office has marked done is not waiting on anyone.
  const needsChange = x.confirmRows.filter((r: any) => r.answer === 'needs_change' && !r.fixedAt);
  const gas = x.rules.find((r: any) => r.key === 'gas');
  const origin = () => window.location.origin;
  const stale = freshness(x.snap?.pulled_at)?.blocked ?? null;
  const todayIso = () => dtf('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const lastSend = x.sends.filter((s: any) => !s.is_test)[0];
  const backHere = encodeURIComponent(inStep ? `/payroll/runs/${runId}?step=review` : `/payroll/runs/${runId}/exceptions`);

  return (
    <>
      {asking && (
        <Confirm title="Send to the reviewer?" confirmLabel={`Send ${reviewerOpen} item${reviewerOpen === 1 ? '' : 's'} for review`} busy={busy}
          onClose={() => { if (!busy) setAsking(false); }}
          onConfirm={async () => { await act(() => sendExceptionsForReview(runId, origin(), false)); setAsking(false); }}>
          <p className="n-m0">Email <strong>{reviewerOpen} open item{reviewerOpen === 1 ? '' : 's'}</strong> and{' '}
            <strong>{toConfirm} employee{toConfirm === 1 ? '' : 's'} to confirm</strong> to <strong>{x.reviewEmail}</strong>,
            with a link to the review page. The reviewer sees no pay, rates or amounts.</p>
        </Confirm>
      )}

      <Card>
        <CardHead title="The time-card review" sub={lastSend ? `Sent to ${lastSend.to_email}, ${fmtDateTime(lastSend.sent_at)}` : 'Not sent for review yet'}
          actions={(canViewAs || canSend) && !closed ? <>
            {canViewAs && <LinkButton size="sm" variant="ghost" href={`/payroll/runs/${runId}/as-reviewer?back=${backHere}`}>View as the reviewer</LinkButton>}
            {canSend && !inStep && <>
              <Button size="sm" disabled={busy || (!reviewerOpen && !toConfirm)}
                onClick={() => act(() => sendExceptionsForReview(runId, origin(), true))}>Send a test to me</Button>
              <Button size="sm" variant="primary" disabled={busy || (!reviewerOpen && !toConfirm) || !x.reviewEmail || Boolean(stale)}
                title={stale ?? (x.reviewEmail ? undefined : 'Set the reviewer’s address on Payroll setup → Employees')}
                onClick={() => setAsking(true)}>Send the list now</Button>
            </>}
          </> : undefined} />
        {(!inStep || (x.pull?.heldForLater ?? 0) > 0 || (canSend && !closed && stale) || (canSend && !closed && !x.reviewEmail)) && (
          <CardBody>
            <div className="n-stack tight">
              {!inStep && <Freshness at={x.snap.pulled_at} runId={runId} canRefresh={canPull && !closed}
                waiting={x.pull?.stale ? x.stillOnClock.length : 0} />}
              {canSend && !closed && stale && <span className="n-sub">Sending is held: {stale}</span>}
              {/* Said on the page, not only in the button's tooltip, which a touch screen never shows. */}
              {canSend && !closed && !x.reviewEmail && (
                <span className="n-sub">The list can’t be sent: no reviewer address is set.{' '}
                  <Link href={`/payroll/setup?back=${backHere}#notices`}>Set it on Payroll setup</Link>.</span>
              )}
              {(x.pull?.heldForLater ?? 0) > 0 && <span className="n-sub">
                {x.pull.heldForLater} item{x.pull.heldForLater === 1 ? '' : 's'} from {x.pull.day === todayIso() ? 'today' : 'the day of the pull'} wait
                until that day is over and pulled.</span>}
            </div>
          </CardBody>
        )}
      </Card>

      {/* The people the reviewer says need a change, said here in full: the old "Open the sign-off" only
          jumped down the page, which read as if it opened something (owner, Nov 23 2026). */}
      {needsChange.length > 0 && (
        <Alert tone="warn" title={`The reviewer says ${needsChange.length} ${needsChange.length === 1 ? 'person’s defaults need' : 'people’s defaults need'} a change`}>
          <ul className="n-bullets n-m0">
            {needsChange.map((r: any) => <li key={r.emp}><strong>{r.name}</strong>{(r.fields ?? []).length ? ` (${fieldList(r.fields)})` : ''}{r.note ? <>: “<WithHidden text={r.note} />”</> : ''}</li>)}
          </ul>
          <p className="n-sub n-mt-4">Fix each from the sign-off below: <em>Fix…</em> on the row changes the gas or always-bill-as setting, or opens Fingercheck, then marks the change done.</p>
        </Alert>
      )}

      {/* A note the translator could not read shows as written; it is tried again on the next load. */}
      {x.noteTrouble && <Alert tone="warn">{x.noteTrouble} Notes it missed show as written for now.</Alert>}

      {/* The office's board: full detail for anyone who can see the run, the buttons only for whoever accepts answers. */}
      <ExceptionsBoard runId={runId} mode="admin" rules={cardRules} cards={x.cards} jobPlaces={x.jobPlaces}
        stillOnClock={x.stillOnClock} waitingForPull={Boolean(x.pull?.stale)} excludedCount={x.excluded.length} closed={closed || !canAccept} />

      <ConfirmRows runId={runId} rows={x.confirmRows} mode={canAccept ? 'admin' : 'preview'} closed={closed} opensOn={x.confirmOpensOn}
        positionList={x.positionList ?? []} />

      {ctsRules.map((g: any) => (
        <Card key={g.key}>
          <CardHead title={String(g.title).replace(/^\d+\.\s*/, '')} sub="Fixed in Fingercheck at Payroll Entry (Step 4), where each is ticked off; not counted in this review."
            actions={<LinkButton size="sm" variant="ghost" href={`/payroll/runs/${runId}?step=entry`}>Open Step 4</LinkButton>} />
          <CardBody>
            <ul className="n-stack tight n-bullets">
              {g.flags.map((f: any) => <li key={f.key}><strong>{f.who}</strong>: <WithHidden text={f.detail} /></li>)}
            </ul>
          </CardBody>
        </Card>
      ))}

      {x.information.map((g: any) => (
        <Card key={g.key}>
          <CardHead title={g.title} actions={<Badge>For information</Badge>} />
          <CardBody>
            <ul className="n-stack tight n-bullets">
              {g.items.map((f: any) => <li key={f.key}><strong>{f.who}</strong>: <WithHidden text={f.detail} /></li>)}
            </ul>
          </CardBody>
        </Card>
      ))}

      {gas?.table?.rows.length > 0 && (
        <Fold title="Gas: everyone paid gas this period" summary={`${gas.table.rows.length} people`}>
          <DataTable caption="Everyone paid gas this period" stickyKey="payroll.gas" cards={false} compact rowKey={(r: any) => r.key}
            rows={gas.table.rows.map((row: any) => ({ ...row, ...Object.fromEntries(row.cells.map((c: string, i: number) => [`c${i}`, c])) }))}
            attention={(r: any) => Boolean(r.flagged)}
            columns={[
              ...gas.table.columns.map((c: string, i: number) => ({ key: `c${i}`, label: c, render: (r: any) => <WithHidden text={r[`c${i}`]} /> })),
              { key: 'result', label: 'Result', render: (r: any) => (r.flagged ? <strong className="n-strong"><WithHidden text={r.result} /></strong> : <WithHidden text={r.result} />) },
            ]} />
        </Fold>
      )}
    </>
  );
}
