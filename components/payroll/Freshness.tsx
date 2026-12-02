'use client';

import { useRun } from '@/lib/useRun';
import { freshness } from '@/lib/payroll-freshness';
import { pullFromFingercheck } from '@/lib/fingercheck-run-actions';
import { Badge, Button } from '@/components/ui';

/**
 * "Time cards as of Tue 4:31 PM" — amber once the data is more than a day old,
 * with Refresh for an admin. The reviewer sees the line but cannot pull.
 */
export default function Freshness({ at, runId, canRefresh = false, waiting = 0 }: {
  at: string | null; runId: string; canRefresh?: boolean;
  /** People clocked in on the pull day with no clock-out yet in the data. */
  waiting?: number;
}) {
  const { run: act, busy } = useRun();
  const f = freshness(at);
  if (!f) return <span className="n-sub">No time cards pulled yet</span>;
  return (
    <span className="n-row">
      {f.old ? <Badge tone="warn">{f.label}</Badge> : <span className="n-strong">{f.label}</span>}
      {f.warning && <span className="n-sub">{f.warning}{canRefresh ? ', or press Refresh now' : ''}.</span>}
      {waiting > 0 && <span className="n-sub">{waiting} {waiting === 1 ? 'clock-in' : 'clock-ins'} from that day wait for the next pull.</span>}
      {canRefresh && (
        /* Always secondary: the run's step already has the screen's one gold button; the amber
           badge says the data is old. */
        <Button size="sm" busy={busy} onClick={() => act(() => pullFromFingercheck(runId))}>Refresh now</Button>
      )}
    </span>
  );
}
