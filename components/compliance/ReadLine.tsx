'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Card, Disclosure, Empty, Freshness, Icon, fmtDate, fmtDateTime, fmtTime } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { refreshCompliance } from '@/lib/compliance-actions';

export type RunInfo = { as_of: string; status: string; trigger: string; started_at: string; finished_at: string | null; error: string | null } | null;

/**
 * How fresh the figures are, and Refresh for those who may (viewers too: it only reads): the
 * one block at the top right of every Compliance page. After a Refresh it says, on the page,
 * whether it worked and when. A failed read is not said here but by `ReadFailed`, above the
 * work: in this narrow block it ran to five ragged lines, half a phone's first screen.
 */
export default function ReadLine({ good, last, canRefresh }: { good: RunInfo; last: RunInfo; canRefresh: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [, start] = useTransition();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const running = last?.status === 'running' && Date.now() - Date.parse(last.started_at) < 6 * 60_000;

  const refresh = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await refreshCompliance();
      const at = fmtTime(new Date());
      if (r.ok) {
        setResult({ ok: true, text: `Refresh worked at ${at}. ${r.message}.` });
        toast(r.message);
        start(() => router.refresh());
      } else {
        const err = (r as { error: string }).error;
        setResult({ ok: false, text: `Refresh did not work (${at}): ${err}` });
        toast(err, false);
      }
    } catch (e: any) {
      setResult({ ok: false, text: `Refresh did not work: ${String(e?.message ?? e)}` });
    } finally { setBusy(false); }
  };

  return (
    <Freshness
      line={good
        ? <>Rent Manager and AppWork last read {fmtDateTime(good.finished_at ?? good.started_at)}{good.trigger === 'schedule' ? ' (morning read)' : ' (on request)'}</>
        : 'Rent Manager and AppWork not read yet'}
      result={result}
      action={canRefresh ? (
        <Button size="sm" onClick={refresh} busy={busy || running}>
          <Icon name="refresh" size={14} />{busy || running ? 'Reading Rent Manager and AppWork…' : 'Refresh now'}
        </Button>
      ) : null} />
  );
}

/**
 * The last read failed, but an earlier one worked: one line above the work, saying when and that
 * the page shows the last good read. What the error said is folded under it, for whoever looks
 * into it. `detail={false}` where the page already shows the error (Setup's list of reads).
 * With no good read at all, `NotYet` says it instead, so this says nothing.
 */
export function ReadFailed({ good, last, detail = true }: { good: RunInfo; last: RunInfo; detail?: boolean }) {
  if (!good || last?.status !== 'failed') return null;
  const at = fmtDate(last.started_at) === fmtDate(new Date()) ? `at ${fmtTime(last.started_at)}` : `on ${fmtDateTime(last.started_at)}`;
  const error = last.error ? String(last.error).trim() : '';
  return (
    <Alert tone="warn" title={`The last read failed ${at}; showing the last good one.`}>
      {detail && error && <Disclosure summary="What the error said"><p className="n-m0 n-pre">{error}</p></Disclosure>}
      {!detail && error && 'What the error said is under Reads of Rent Manager and AppWork, below.'}
    </Alert>
  );
}

/** Nothing read yet: what will happen, and what to press if they may. */
export function NotYet({ canRefresh, error }: { canRefresh: boolean; error?: string | null }) {
  return (
    <Card>
      <Empty title={error ? 'The last read failed' : 'Nothing read yet'}>
        {error && <>{error}. </>}
        {canRefresh ? 'Press Refresh now, above, to read Rent Manager and AppWork for the first time. It takes a few minutes: it reads every move-out since the start date.'
          : 'Compliance is read each morning for the day before; the figures show here after the first read.'}
      </Empty>
    </Card>
  );
}
