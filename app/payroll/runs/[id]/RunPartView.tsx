'use client';

/*
 * One pay run for someone limited to certain properties (lib/payroll-part): the bills and
 * back-charges to their properties, read only. Every bill's total and the run's total are worked
 * out from their lines alone, so nothing here covers a property that isn't theirs.
 */
import { day, periodLabel } from '@/lib/payroll';
import type { PartBillLine, RunPart } from '@/lib/payroll-part';
import {
  Alert, Badge, Card, CardHead, DataTable, Empty, Figures, Footnote, Money, Page, PageHead, plural, type Column,
} from '@/components/ui';

type Line = PartBillLine & { id: string };

export default function RunPartView({ part }: { part: RunPart }) {
  const { run, groups } = part;
  const p = run.payroll_periods;
  const lines: Line[] = part.bills.map((b, i) => ({ ...b, id: `${b.group}:${i}` }));
  const props = new Set(lines.filter((l) => l.kind === 'D').map((l) => l.shortName ?? ''));
  const cols: Column<Line>[] = [
    { key: 'shortName', label: 'Property' },
    { key: 'unit', label: 'Unit', render: (l) => l.unit ?? <span className="n-muted">The property</span> },
    { key: 'comment', label: 'For', phoneHide: false },
    { key: 'gl', label: 'GL', phoneHide: true },
    { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
  ];
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: p ? periodLabel(p) : 'Run' }]}
        title={p ? periodLabel(p) : 'Pay run'} badge={<Badge tone={run.status === 'closed' ? 'neutral' : 'ok'}>{run.status === 'closed' ? 'Closed' : 'Open'}</Badge>}
        lede={`${run.label}${p ? `\u00a0· process by ${day(p.process_on)}` : ''}`}
        value={<Money value={part.total} />} term="Billed to your properties" />
      <Alert tone="info" title="You are limited to certain properties: this run shows only the bills and back-charges to your properties.">
        Each bill’s total is worked out from your properties’ lines alone.{part.estimate ? ' The actual figures aren’t in yet, so these are worked out from the estimate and can still change.' : ''}
      </Alert>
      <Figures label="This run at your properties" items={[
        { label: 'Bills', value: String(groups.length) },
        { label: 'Properties', value: String(props.size) },
      ]} />
      {groups.length === 0 ? (
        <Card><Empty title="Nothing on this run is billed to your properties" /></Card>
      ) : groups.map((g) => {
        const rows = lines.filter((l) => l.group === g.key && l.kind === 'D');
        return (
          <Card clip key={g.key} aria-labelledby={`bill-${g.key}`}>
            <CardHead id={`bill-${g.key}`} title={<>{g.label} {(g.kind === 'tubs' || g.kind === 'paint') && <Badge tone="warn">Back-charge</Badge>}</>}
              sub={`${plural(rows.length, 'line')} to your properties`} />
            <DataTable columns={cols} rows={rows} rowKey={(l) => l.id} caption={`${g.label}, your properties`}
              defaultSort={{ key: 'shortName', dir: 'asc' }} totalsLabel={(rs) => `Total, ${plural(rs.length, 'line')}`} />
          </Card>
        );
      })}
      <Footnote>Pay, time cards, people, checks and the run’s steps cover everyone on the run, so they aren’t shown to people limited to certain
        properties. A bill’s lines at other properties aren’t shown, and aren’t in any total here.</Footnote>
    </Page>
  );
}
