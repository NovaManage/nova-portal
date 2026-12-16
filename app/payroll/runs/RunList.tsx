'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { createRun } from '@/lib/payroll-run-actions';
import { day, periodLabel, todayISO } from '@/lib/payroll';
import { daysPast } from '@/lib/next-processing';
import { todayNY } from '@/lib/dates';
import {
  Badge, Button, Card, DataTable, Drawer, Empty, Field, Figures, Page, PageHead, Pills, Toolbar, useSticky, type Column,
} from '@/components/ui';

/** Pay runs, every one: open and closed, each opening its own workspace. */
export default function RunList({ runs, types, periods, lede, readError = null }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.runs', 'edit');
  const canTest = useCan('payroll.test_runs', 'allow');
  const [opening, setOpening] = useState<boolean>(false);
  const [type, setType] = useState<string>(types[0]?.key ?? '');
  const [period, setPeriod] = useState<string>('');
  const [show, setShow] = useSticky<string>('payroll.runs.show', 'all');
  const today = todayISO();
  const used = new Set(runs.map((r: any) => `${r.run_type}|${r.period_id}`));
  const typeLabel = (k: string) => types.find((t: any) => t.key === k)?.label ?? k;
  /* Closed periods without a run, most recent first: only for testing against a run done by hand. */
  const free = (k: string) => periods.filter((p: any) => p.run_type === k && p.ends_on <= today && !used.has(`${k}|${p.id}`));

  /* Late as Home, the menu and the overview say it: an open run past its process date (lib/next-processing). */
  const lateBy = (r: any) => (r.status === 'closed' ? 0 : Math.max(0, daysPast(r.payroll_periods?.process_on, todayNY()) ?? 0));
  const rows = runs.map((r: any) => ({ ...r, late: lateBy(r), type: typeLabel(r.run_type), starts: r.payroll_periods?.starts_on ?? '',
    process: r.payroll_periods?.process_on ?? '', period: r.payroll_periods ? periodLabel(r.payroll_periods) : 'Period not readable' }));
  const shown = rows.filter((r: any) => show === 'all' || (show === 'open' ? r.status !== 'closed' : r.status === 'closed'));
  const openN = rows.filter((r: any) => r.status !== 'closed').length;

  const columns: Column<any>[] = [
    { key: 'starts', label: 'Period', render: (r) => <Link href={`/payroll/runs/${r.id}`}>{r.period}</Link> },
    { key: 'type', label: 'Run' },
    { key: 'process', label: 'Process date', kind: 'date', render: (r) => (r.process ? day(r.process) : 'Not set') },
    { key: 'status', label: 'Status', sortValue: (r) => (r.status === 'closed' ? -1 : r.late),
      render: (r) => r.status === 'closed' ? <Badge>Closed</Badge>
        : r.late > 0 ? <Badge tone="stop">{r.late} day{r.late === 1 ? '' : 's'} late</Badge> : <Badge>Open</Badge> },
  ];

  return (
    <Page template="list">
      <PageHead title={`${runs.length} pay ${runs.length === 1 ? 'run' : 'runs'}`}
        lede={lede ?? "Every run, open and closed. Each keeps its own figures and what they were read from. Runs open by themselves."}
        actions={canTest && canEdit ? <Button size="sm" onClick={() => { setOpening(true); setPeriod(''); }}>Start a test run for an old period…</Button> : undefined} />

      <Figures label="Open now" items={types.map((t: any) => {
        const current = rows.find((r: any) => r.run_type === t.key && r.status !== 'closed');
        return {
          label: t.label, word: true, value: current ? periodLabel(current.payroll_periods) : 'None open',
          sub: current ? (current.late > 0 ? `${current.late} day${current.late === 1 ? '' : 's'} past its process date, ${day(current.payroll_periods?.process_on)}`
            : `Process by ${day(current.payroll_periods?.process_on)}`) : t.key === 'regular' ? 'The next opens by itself when the last one closes' : t.blurb,
          href: current ? `/payroll/runs/${current.id}` : undefined,
        };
      })} />

      <Card clip>
        <Toolbar>
          <Pills label="Show" value={show} onChange={setShow} items={[
            { key: 'all', label: 'Every run', count: rows.length }, { key: 'open', label: 'Open', count: openN },
            { key: 'closed', label: 'Closed', count: rows.length - openN },
          ]} />
        </Toolbar>
        <DataTable caption="Pay runs" pageSize={50} columns={columns} rows={shown} rowKey={(r) => r.id} rowHref={(r) => `/payroll/runs/${r.id}`}
          /* Newest run date (the process date) first, not the period's start (owner, Dec 8 2026): runs of
             other types cover other periods, so by period they did not read in the order they were run.
             A new sticky key, so a sort remembered from the old default does not keep it. */
          defaultSort={{ key: 'process', dir: 'desc' }} stickyKey="payroll.runs.by-process"
          empty={readError ? <Empty title="The runs could not be read">{readError}</Empty>
            : <Empty title="No runs here">Runs open by themselves before payroll day.</Empty>} />
      </Card>

      {opening && (() => {
        const choices = free(type);
        const chosen = choices.find((p: any) => p.id === (period || choices[0]?.id));
        return (
          <Drawer title="Start a test run for an old period" context="Pay runs" onClose={() => setOpening(false)}
            note="A test run checks the portal against a period already done by hand. It can be deleted while it is open."
            footer={<><Button onClick={() => setOpening(false)}>Cancel</Button>
              <Button variant="primary" disabled={!chosen} busy={busy} onClick={async () => {
                const r = await run(() => createRun(type, chosen.id));
                if (r.ok) setOpening(false);
              }}>Open the run</Button></>}>
            <Field label="Run" htmlFor="tr-type">
              <select id="tr-type" className="n-select" value={type} onChange={(e) => { setType(e.target.value); setPeriod(''); }}>
                {types.map((t: any) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </Field>
            {choices.length ? (
              <Field label="Period" htmlFor="tr-period" hint="Closed periods without a run, most recent first. The real run opens by itself.">
                <select id="tr-period" className="n-select" value={chosen?.id ?? ''} onChange={(e) => setPeriod(e.target.value)}>
                  {choices.map((p: any) => <option key={p.id} value={p.id}>{periodLabel(p)} — processed {day(p.process_on)}</option>)}
                </select>
              </Field>
            ) : <p className="n-sub n-m0">Every closed period has a run.</p>}
          </Drawer>
        );
      })()}
    </Page>
  );
}
