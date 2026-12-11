'use client';

import { startInboxResearch, stopInboxResearch } from '@/lib/leasing-research-actions';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Badge, Button, Card, CardBody, CardHead, DL, PageSection, fmtDateTime, plural } from '@/components/ui';

export type ResearchRun = {
  status: 'running' | 'done' | 'stopped' | 'failed'; from_month: string; to_month: string; cursor: { month?: string } | null;
  counts: { months?: number; threads?: number; prospects?: number; read?: number } | null; error: string | null;
  started_at: string; updated_at: string; finished_at: string | null; spent: number;
};

const monthWords = (d: string | undefined) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/**
 * Leasing setup › Learn from the inbox (owner, Dec 10 2026): reads the last 24 months of the leasing inbox a
 * little every five minutes, to learn how the team answers renters for the automatic reply. Keeps counts and
 * patterns only, never anyone's words or details. Start and stop need Edit and "Read everything now".
 */
export default function ResearchCard({ run, canRun }: { run: ResearchRun | null; canRun: boolean }) {
  const { run: act, busy } = useAct();
  const tone = !run ? 'neutral' : run.status === 'running' ? 'info' : run.status === 'done' ? 'ok' : 'warn';
  const label = !run ? 'Not read yet' : run.status === 'running' ? 'Reading' : run.status === 'done' ? 'Done' : 'Stopped';
  const c = run?.counts ?? {};
  return (
    <PageSection id="research" title="Learn from the inbox"
      sub="Reads the last 24 months of the leasing inbox, a month at a time every five minutes, to learn how the team answers renters. It keeps counts and patterns only: no names, addresses, phones, emails or anyone’s words.">
      <Card>
        <CardHead title={<>The reading <Badge tone={tone as any}>{label}</Badge></>} level={3}
          actions={!canRun ? null : run?.status === 'running'
            ? <Button size="sm" busy={busy} onClick={() => act(() => stopInboxResearch())}>Stop</Button>
            : <Button size="sm" busy={busy} onClick={() => act(() => startInboxResearch())}>{run ? 'Read again' : 'Start reading'}</Button>} />
        <CardBody>
          {!run ? <p className="n-sub">Not started. It takes a few hours to read two years, a little at a time, and costs at most $15 of Claude.</p> : <div className="n-stack">
            {run.error && run.status !== 'done' && <Alert tone="warn" title={run.error} />}
            <DL items={[
              { label: 'Months', value: `${monthWords(run.from_month)} to ${monthWords(run.to_month)}` },
              { label: 'Read so far', value: run.status === 'done' ? 'Every month' : `${plural(c.months ?? 0, 'month')}${run.status === 'running' && run.cursor?.month ? `; now ${monthWords(run.cursor.month)}` : ''}` },
              { label: 'Conversations', value: `${(c.threads ?? 0).toLocaleString('en-US')} looked at; ${(c.read ?? 0).toLocaleString('en-US')} with a renter writing read; ${(c.prospects ?? 0).toLocaleString('en-US')} were renters` },
              { label: 'Claude', value: `$${run.spent.toFixed(2)} of $15` },
              { label: run.status === 'running' ? 'Last read' : 'Finished', value: fmtDateTime(run.finished_at ?? run.updated_at) },
            ]} />
          </div>}
        </CardBody>
      </Card>
    </PageSection>
  );
}
