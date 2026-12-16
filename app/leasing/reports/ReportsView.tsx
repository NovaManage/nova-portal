'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Insight, Row } from '@/lib/leasing-reports-core';
import { pct, STAGE_LABEL } from '@/lib/leasing-reports-core';
import type { Stage } from '@/lib/leasing-core';
import {
  Alert, Card, CardBody, CardHead, DataTable, Empty, Figures, Footnote, Page, PageHead, PillLinks, PropertyFilter, RankList, TextButton, Toolbar, plural, type Column,
} from '@/components/ui';
import { NO_PICK, PICK_ADDRESS, pickIsEmpty, pickNames, type Foundation, type PropertyPick } from '@/lib/property-foundation';

const RANGE_LABEL = { '90': 'Last 90 days', '365': 'Last 12 months', all: 'Everything' } as const;

/** "12 min", "3 h 5 min", "2 days": how long a wait was, in words. */
function wait(min: number | null): string {
  if (min === null) return 'No answers yet';
  if (min < 60) return `${Math.round(min)} min`;
  if (min < 48 * 60) { const h = Math.floor(min / 60), m = Math.round(min % 60); return m ? `${h} h ${m} min` : `${h} h`; }
  return `${Math.round(min / 1440)} days`;
}

/** "Nov 2026" from "2026-11". */
function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

type Range = keyof typeof RANGE_LABEL;

/** The page's address for a period and a property pick (the pick by name, as every register keeps it). */
function addressOf(f: Foundation, range: Range, pick: PropertyPick): string {
  const u = new URLSearchParams({ range });
  for (const [k, d] of PICK_ADDRESS) { const v = pickNames(f, d, pick[d]); if (v) u.set(k, v); }
  return `/leasing/reports?${u.toString()}`;
}

const share = (n: number, d: number) => (d ? `${n} (${pct(n, d)}%)` : '0');

function columns(first: string, target: number, label?: (r: Row) => string): Column<Row>[] {
  return [
    { key: 'label', label: first, render: label, sortValue: (r) => (label ? r.key : r.label) },
    { key: 'leads', label: 'Leads', kind: 'num' },
    { key: 'medianAnswerMin', label: 'Typical answer', kind: 'num', render: (r) => wait(r.medianAnswerMin) },
    { key: 'inTarget', label: `Answered in ${target} min`, kind: 'num', render: (r) => share(r.inTarget, r.timed), sortValue: (r) => pct(r.inTarget, r.timed), phoneHide: true },
    { key: 'showed', label: 'Shown a unit', kind: 'num', render: (r) => share(r.showed, r.leads), sortValue: (r) => pct(r.showed, r.leads) },
    { key: 'applied', label: 'Applied', kind: 'num', render: (r) => share(r.applied, r.leads), sortValue: (r) => pct(r.applied, r.leads) },
    { key: 'moved', label: 'Moved in', kind: 'num', render: (r) => share(r.moved, r.leads), sortValue: (r) => pct(r.moved, r.leads) },
    { key: 'lost', label: 'Lost', kind: 'num', render: (r) => share(r.lost, r.leads), sortValue: (r) => pct(r.lost, r.leads), phoneHide: true },
  ];
}

/**
 * Leasing reports: what stands out first (each insight worked out from the counts, with its numbers),
 * then the funnel from lead to move-in, and the same numbers by month, source, property and agent.
 */
export default function ReportsView({ range, target, foundation, pick, placeRows, total, funnel, byMonth, bySource, byProperty, byAgent, lost, showings, calls, insights }: {
  range: Range; target: number; total: Row; funnel: { stage: Stage; n: number }[];
  foundation: Foundation; pick: PropertyPick;
  /** The property of every lead in the period, for the filter's counts. */
  placeRows: Array<string | null>;
  byMonth: Row[]; bySource: Row[]; byProperty: Row[]; byAgent: Row[]; lost: { reason: string; n: number }[];
  showings: { booked: number; showed: number; noShow: number };
  calls: { all: number; onLeads: number; line: number; lineMissed: number };
  insights: Insight[];
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const scoped = !pickIsEmpty(pick);
  // The numbers are worked out on the server, so a change of places is a new address (a link shows the same report).
  const go = (p: PropertyPick) => start(() => router.push(addressOf(foundation, range, p), { scroll: false }));
  const head = <>
    <PageHead title="Leasing reports" lede="How leads become move-ins: how fast they are answered, how far they get, and why they are lost."
      actions={<PillLinks label="Period" current={addressOf(foundation, range, pick)}
        items={(Object.keys(RANGE_LABEL) as Range[]).map((k) => ({ href: addressOf(foundation, k, pick), label: RANGE_LABEL[k] }))} />} />
    <Toolbar>
      <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={pick} onChange={go} />
      {scoped && <TextButton onClick={() => go(NO_PICK)}>Clear filters</TextButton>}
    </Toolbar>
  </>;
  if (!total.leads) {
    return <Page template="list">{head}<Card>{scoped
      ? <Empty title="No leads at the places picked">No lead in this period asked about a property in the filter. Pick other places, a longer period, or press Clear filters.</Empty>
      : <Empty title="No leads in this period">Pick a longer period, or come back once leads have come in.</Empty>}</Card></Page>;
  }
  const first = funnel[0]?.n ?? 0;
  return (
    <Page template="list">
      {head}
      <Figures label={RANGE_LABEL[range]} items={[
        { label: 'Leads', value: total.leads.toLocaleString('en-US') },
        { label: 'Typical first answer', value: wait(total.medianAnswerMin), sub: `${pct(total.inTarget, total.timed)}% within ${target} min` },
        { label: 'Shown a unit', value: `${pct(total.showed, total.leads)}%`, sub: plural(total.showed, 'lead') },
        { label: 'Moved in', value: `${pct(total.moved, total.leads)}%`, sub: plural(total.moved, 'lead') },
        { label: 'Lost', value: `${pct(total.lost, total.leads)}%`, sub: plural(total.lost, 'lead') },
      ]} />

      <Card aria-label="What stands out">
        <CardHead title="What stands out" sub={`Worked out from the numbers below. A group with fewer than 15 leads is left out of a comparison.`} />
        <CardBody>
          <div className="n-stack">
            {insights.map((i, k) => <Alert key={k} tone={i.tone} title={i.title}>{i.line}</Alert>)}
          </div>
        </CardBody>
      </Card>

      <Card aria-label="From lead to move-in">
        <CardHead title="From lead to move-in" sub="How many leads reached each step. A lost lead counts for the steps it reached before it was lost." />
        <CardBody>
          <RankList kind="num" title="Leads by step" max={funnel.length}
            data={funnel.map((f) => ({ label: STAGE_LABEL[f.stage], value: f.n, note: first ? `${pct(f.n, first)}%` : undefined }))} />
        </CardBody>
      </Card>

      <Card aria-label="Showings and calls">
        <CardHead title="Showings and calls" />
        <CardBody>
          <Figures items={[
            { label: 'Showings booked', value: showings.booked.toLocaleString('en-US') },
            { label: 'Came to the showing', value: showings.showed + showings.noShow ? `${pct(showings.showed, showings.showed + showings.noShow)}%` : '0%',
              sub: `${showings.noShow} didn’t come` },
            { label: 'Calls on leads', value: calls.onLeads.toLocaleString('en-US'), sub: `of ${plural(calls.all, 'call')} read from the phones${scoped ? ', with every call on no lead' : ''}` },
            { label: 'Leasing line calls not answered', value: calls.line ? `${pct(calls.lineMissed, calls.line)}%` : '0%', sub: `${calls.lineMissed} of ${calls.line}`,
              tone: calls.line && pct(calls.lineMissed, calls.line) >= 20 ? 'warn' : undefined },
          ]} />
        </CardBody>
      </Card>

      <Card clip aria-label="By month">
        <CardHead title="By month" sub="When the lead came in, New York time." />
        <DataTable rows={byMonth} rowKey={(r) => r.key} columns={columns('Month', target, (r) => monthLabel(r.key))} defaultSort={{ key: 'label', dir: 'desc' }} stickyKey="leasing-reports-month" />
      </Card>
      <Card clip aria-label="By source">
        <CardHead title="By source" sub="Where the lead first wrote or called from." />
        <DataTable rows={bySource} rowKey={(r) => r.key} columns={columns('Source', target)} defaultSort={{ key: 'leads', dir: 'desc' }} stickyKey="leasing-reports-source" />
      </Card>
      <Card clip aria-label="By property">
        <CardHead title="By property" sub="The property the lead asked about." />
        <DataTable rows={byProperty} rowKey={(r) => r.key} columns={columns('Property', target)} defaultSort={{ key: 'leads', dir: 'desc' }} stickyKey="leasing-reports-property" pageSize={15} />
      </Card>
      <Card clip aria-label="By agent">
        <CardHead title="By agent" sub="The agent the lead is with now." />
        <DataTable rows={byAgent} rowKey={(r) => r.key} columns={columns('Agent', target)} defaultSort={{ key: 'leads', dir: 'desc' }} stickyKey="leasing-reports-agent" />
      </Card>

      <Card aria-label="Why leads were lost">
        <CardHead title="Why leads were lost" sub={total.lost ? `${plural(total.lost, 'lead')} lost in this period.` : undefined} />
        <CardBody>
          {lost.length
            ? <RankList kind="num" title="Lost leads by reason" max={12} data={lost.map((l) => ({ label: l.reason, value: l.n, note: `${pct(l.n, total.lost)}%` }))} />
            : <p className="n-sub">No lead was marked lost in this period.</p>}
        </CardBody>
      </Card>

      {scoped && <Footnote>The leads, showings, calls on leads and units are those at the places picked (a building counts under its property).
        A call to the leasing line that belongs to no lead has no property, so the calls read from the phones and the leasing line’s
        unanswered calls, here and in What stands out, count every such call whatever is picked.</Footnote>}
    </Page>
  );
}
