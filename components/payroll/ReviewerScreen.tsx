'use client';

/**
 * The reviewer's whole page: her work list (the office's board, with her actions), the run sign-off, and who covers
 * what. The same screen is the office's read-only "View as the reviewer".
 *
 * There is nothing to click when she finishes: the list empties as she works,
 * and the portal says when something needs the office. A period is a fortnight of
 * daily reviews, so "done" is not hers to declare on any one afternoon.
 */

import ExceptionsBoard from './ExceptionsBoard';
import ConfirmRows from './ConfirmRows';
import PortfolioReference from './PortfolioReference';
import Freshness from './Freshness';

export default function ReviewerScreen({ runId, v, pulledAt, preview = false, closed = false }: {
  runId: string; v: any; pulledAt: string | null; preview?: boolean; closed?: boolean;
}) {
  const items = v.rules.flatMap((r: any) => r.flags);
  const checking = items.filter((f: any) => f.state === 'fixed').length;
  const still = items.filter((f: any) => f.state === 'still_present').length;
  const rowsLeft = v.confirmRows.filter((r: any) => !r.answer).length;
  const toAnswer = items.filter((f: any) => ['open', 'sent', 'still_present'].includes(f.state)).length;
  const held = [checking ? `${checking} marked fixed ${checking === 1 ? 'is' : 'are'} being checked against Fingercheck` : '',
    still ? `${still} marked fixed ${still === 1 ? 'is' : 'are'} still showing in Fingercheck` : ''].filter(Boolean).join('; ');
  const mode = preview ? 'preview' : 'reviewer';
  /* The run sign-off goes first once it is open and not finished: it is due that day. Before
     then, and once it is done, it sits after the daily list. */
  const signOffFirst = !v.confirmOpensOn && rowsLeft > 0;
  /* With the sign-off first, her own list's count right under its head, so the 53 rows never hide
     that her list is waiting below them (owner, Nov 18 2026). */
  const yourList = signOffFirst ? (
    <div className="n-card-body n-band-row warn n-row">
      <span><span className="n-strong">Your list: {toAnswer ? `${toAnswer} to answer` : 'nothing to answer'}</span>, below the sign-off.</span>
      {toAnswer > 0 && <a className="n-link" href="#your-list">Go to your list</a>}
    </div>
  ) : null;
  const signOff = <ConfirmRows runId={runId} rows={v.confirmRows} mode={mode} closed={closed} opensOn={v.confirmOpensOn} under={yourList} />;

  return (
    <>
      <div className="n-row">
        <Freshness at={pulledAt} runId={runId} waiting={v.pull?.stale ? v.stillOnClock.length : 0} />
        <span className="n-sub">{held ? `${held}.` : 'Nothing to send when you finish: the office is told what is theirs.'}</span>
      </div>
      {signOffFirst && signOff}
      {/* The office's board with her actions only: the same two views, the same main button for each rule. */}
      <div id="your-list" className="n-stack">
      <ExceptionsBoard runId={runId} mode={mode} rules={v.rules} cards={v.cards} jobPlaces={v.jobPlaces} closed={closed}
        stillOnClock={v.stillOnClock} waitingForPull={Boolean(v.pull?.stale)} />
      </div>
      {!signOffFirst && signOff}
      <PortfolioReference people={v.reference ?? []} />
    </>
  );
}
