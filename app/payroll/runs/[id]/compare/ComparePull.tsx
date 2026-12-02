'use client';

import { Button, Freshness, fmtDateTime } from '@/components/ui';
import { useCan } from '@/components/Session';
import { useRun } from '@/lib/useRun';
import { pullFromFingercheck } from '@/lib/fingercheck-run-actions';

/** When Fingercheck was last read for this run, and the way to read it again, in the page head. */
export default function ComparePull({ runId, pulledAt }: { runId: string; pulledAt: string | null }) {
  const canPull = useCan('payroll.pull_fingercheck', 'allow');
  const { run: act, busy } = useRun();
  return (
    <Freshness
      line={pulledAt ? <>Fingercheck read {fmtDateTime(pulledAt)}</> : 'Nothing pulled for this run yet'}
      action={canPull ? (
        <Button size="sm" busy={busy} onClick={() => act(() => pullFromFingercheck(runId))}>Pull from Fingercheck</Button>
      ) : undefined} />
  );
}
