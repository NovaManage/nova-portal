'use client';

import { startInboxResearch, stopInboxResearch } from '@/lib/leasing-research-actions';
import { useRun } from '@/lib/useRun';
import { Alert, Badge, Button, Card, CardBody, CardHead, DL, LinkButton, PageSection, fmtDateTime, plural } from '@/components/ui';
import { RESEARCH_BUDGET_USD } from '@/lib/leasing-research-core';
import { plainError } from '@/lib/plain-error';
import { fmtMoney } from '@/components/ui/format';

export type ResearchRun = {
  status: 'running' | 'done' | 'stopped' | 'failed'; from_month: string; to_month: string; cursor: { month?: string; phase?: string; k?: number } | null;
  counts: { months?: number; threads?: number; prospects?: number; read?: number; facts?: number } | null; error: string | null;
  started_at: string; updated_at: string; finished_at: string | null; spent: number;
};

const monthWords = (d: string | undefined) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/**
 * Leasing setup › Learn from the inbox (owner, Dec 10 and 14 2026): reads the last 24 months of the leasing inbox
 * a little every five minutes, to learn how the team answers renters and what each building comes with. Keeps
 * counts, patterns and the facts the team stated about buildings, never anyone's words or details; the facts wait
 * on Units for a person to confirm. Start and stop need Edit and "Read everything now".
 */
export default function ResearchCard({ run, canRun }: { run: ResearchRun | null; canRun: boolean }) {
  const { run: act, busy } = useRun();
  const tone = !run ? 'neutral' : run.status === 'running' ? 'info' : run.status === 'done' ? 'ok' : 'warn';
  const label = !run ? 'Not read yet' : run.status === 'running' ? 'Reading' : run.status === 'done' ? 'Done' : 'Stopped';
  const c = run?.counts ?? {};
  return (
    <PageSection id="research" title="Learn from the inbox"
      sub="Reads the last 24 months of the leasing inbox, a month at a time every five minutes: how the team answers renters, and what the team told them about each building (heat, parking, laundry, how to apply). Those facts wait on Units for you to confirm before any reply says them. It keeps no names, phones, emails or renters’ words.">
      <Card>
        <CardHead title={<>The reading <Badge tone={tone as any}>{label}</Badge></>} level={3}
          actions={!canRun ? null : run?.status === 'running'
            ? <Button size="sm" busy={busy} onClick={() => act(() => stopInboxResearch())}>Stop</Button>
            : <Button size="sm" busy={busy} onClick={() => act(() => startInboxResearch())}>{run ? 'Read again' : 'Start reading'}</Button>} />
        <CardBody>
          {!run ? <p className="n-sub">Not started. It takes a few hours to read two years, a little at a time, and costs at most {fmtMoney(RESEARCH_BUDGET_USD, { whole: true })} of Claude.</p> : <div className="n-stack">
            {run.error && run.status !== 'done' && <Alert tone="warn" title={plainError(run.error)} />}
            <DL items={[
              { label: 'Months', value: `${monthWords(run.from_month)} to ${monthWords(run.to_month)}` },
              { label: 'Read so far', value: run.status === 'done' ? 'Every month' : run.cursor?.phase === 'knowledge' ? `Every month; now putting together what was said about each building (${run.cursor.k ?? 0} of ${c.facts ?? '…'})`
                : `${plural(c.months ?? 0, 'month')}${run.status === 'running' && run.cursor?.month ? `; now ${monthWords(run.cursor.month)}` : ''}` },
              { label: 'Conversations', value: `${(c.threads ?? 0).toLocaleString('en-US')} looked at; ${(c.read ?? 0).toLocaleString('en-US')} the team answered read; ${(c.prospects ?? 0).toLocaleString('en-US')} were renters` },
              c.facts ? { label: 'Learned', value: <>{plural(c.facts, 'fact')} about the buildings and renting with Nova. <LinkButton size="sm" href="/leasing/units#renters-told">Confirm them on Units</LinkButton></> } : null,
              { label: 'Claude', value: `${fmtMoney(run.spent)} of ${fmtMoney(RESEARCH_BUDGET_USD, { whole: true })}` },
              { label: run.status === 'running' ? 'Last read' : 'Finished', value: fmtDateTime(run.finished_at ?? run.updated_at) },
            ]} />
          </div>}
        </CardBody>
      </Card>
    </PageSection>
  );
}
