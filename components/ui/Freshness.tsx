import Icon from './Icon';

/**
 * When the figures on a page were last read from an outside system, and the way to read
 * them again. It says whether the last Refresh worked (and when), and when a read failed,
 * that the page shows the last good one. Sits in the page head's actions.
 */
export default function Freshness({ line, warn, result, action }: {
  /** "Rent Manager and AppWork last read Nov 16, 6:20 AM (morning read)" */
  line: React.ReactNode;
  /** A read that failed, in words. */
  warn?: React.ReactNode;
  /** How the last Refresh pressed on this page went. */
  result?: { ok: boolean; text: React.ReactNode } | null;
  /** The Refresh button, for those who may. */
  action?: React.ReactNode;
}) {
  return (
    <div className="n-fresh">
      {action}
      <div className="n-fresh-line"><Icon name="clock" size={14} />{line}</div>
      {warn && <div className="n-fresh-warn">{warn}</div>}
      <div role="status" aria-live="polite">
        {result && <div className={`n-fresh-result ${result.ok ? 'ok' : 'err'}`}>{result.text}</div>}
      </div>
    </div>
  );
}
