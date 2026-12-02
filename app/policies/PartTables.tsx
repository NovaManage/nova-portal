'use client';

/*
 * The tables of Insurance for someone limited to certain properties (lib/insurance-part):
 * every row is theirs and every amount is worked out from their rows alone, so each money
 * column's total is their total. Built only from the design system.
 */
import Link from 'next/link';
import { Badge, DataTable, Empty, fmtDate, fmtMoney, type Column } from '@/components/ui';
import { STATUS_TONE } from './PolicyTable';
import { categoryTone } from './tones';
import { useCan } from '@/components/Session';

export type AllocRow = { id: string; property: string; units: number | null; premium: number | null; ended: string | null };
export function PartAllocations({ rows }: { rows: AllocRow[] }) {
  // Premiums are Policies › Money and accruals (security review H2).
  const seesMoney = useCan('insurance.policies.money');
  const cols: Column<AllocRow>[] = [
    { key: 'property', label: 'Property' },
    { key: 'units', label: 'Units', kind: 'num', render: (r) => r.units ?? <span className="n-muted">Not recorded</span> },
    ...(seesMoney ? [{ key: 'premium', label: 'Premium', kind: 'money', total: 'sum',
      render: (r: AllocRow) => (r.premium == null ? <Badge tone="warn">not recorded</Badge> : fmtMoney(r.premium)) } as Column<AllocRow>] : []),
    { key: 'ended', label: 'Left the policy', kind: 'date', render: (r) => (r.ended ? fmtDate(r.ended) : <span className="n-muted">On it</span>) },
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(r) => r.id} caption="Your properties on this policy"
    defaultSort={{ key: 'property', dir: 'asc' }} totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'property' : 'properties'}`}
    empty={<Empty title="None of your properties is on this policy" />} />;
}

export type MonthRow = { month: string; premium: number; other: number; total: number };
export function PartMonths({ rows, caption }: { rows: MonthRow[]; caption: string }) {
  const cols: Column<MonthRow>[] = [
    { key: 'month', label: 'Month', kind: 'date', render: (r) => new Date(`${r.month}T12:00:00Z`)
      .toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' }) },
    { key: 'premium', label: 'Premium', kind: 'money', total: 'sum' },
    { key: 'other', label: 'Finance charges and fees', kind: 'money', total: 'sum' },
    { key: 'total', label: 'Expense', kind: 'money', total: 'sum' },
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(r) => r.month} caption={caption} defaultSort={{ key: 'month', dir: 'asc' }}
    totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'month' : 'months'}`}
    empty={<Empty title="Nothing accrues at your properties in these months" />} />;
}

export type RenewalRow = {
  id: string; policy_number: string; policy_type: string; category: string; carrier: string | null; properties: string;
  expiration_date: string; days: number; stage: string | null; effective_status: string; has_successor: boolean; premium: number | null;
};
export function PartRenewals({ rows }: { rows: RenewalRow[] }) {
  const seesMoney = useCan('insurance.policies.money');
  const cols: Column<RenewalRow>[] = [
    { key: 'policy_number', label: 'Policy', className: 'n-nowrap', render: (r) => <Link href={`/policies/${r.id}`}>{r.policy_number}</Link> },
    { key: 'policy_type', label: 'Type', render: (r) => <Badge tone={categoryTone(r.category)}>{r.policy_type}</Badge> },
    { key: 'carrier', label: 'Carrier', phoneHide: true },
    { key: 'properties', label: 'Your properties' },
    { key: 'expiration_date', label: 'Expires', kind: 'date', render: (r) => (
      <><div className={r.days >= 0 && r.days <= 60 ? 'n-strong' : undefined}>{fmtDate(r.expiration_date)}</div>
        <div className="n-sub">{r.days >= 0 ? `in ${r.days} day${r.days === 1 ? '' : 's'}` : `${-r.days} day${r.days === -1 ? '' : 's'} ago`}</div></>
    ) },
    { key: 'stage', label: 'Renewal', render: (r) => (r.has_successor ? <Badge tone="ok">renewed</Badge>
      : r.stage ? <Badge>{r.stage}</Badge> : <span className="n-muted">Not started</span>) },
    ...(seesMoney ? [{ key: 'premium', label: 'Your premium', kind: 'money', total: 'sum' } as Column<RenewalRow>] : []),
    { key: 'effective_status', label: 'State', render: (r) => <Badge tone={STATUS_TONE[r.effective_status] ?? 'neutral'}>{r.effective_status}</Badge> },
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(r) => r.id} rowHref={(r) => `/policies/${r.id}`} stickyKey="ins.renewals.part"
    caption="Renewals at your properties" defaultSort={{ key: 'expiration_date', dir: 'asc' }}
    totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'policy' : 'policies'}`}
    empty={<Empty title="No live policy at your properties" />} />;
}

/** A premium by one or two keys (a year; a property and a year; a coverage). */
export type CostRow = { key: string; label: string; year?: string; policies: number; premium: number };
export function PartCost({ rows, first, caption, withYear }: { rows: CostRow[]; first: string; caption: string; withYear?: boolean }) {
  const cols: Column<CostRow>[] = [
    { key: 'label', label: first },
    ...(withYear ? [{ key: 'year', label: 'Policy year' } as Column<CostRow>] : []),
    { key: 'policies', label: 'Policies', kind: 'num' },
    { key: 'premium', label: 'Premium', kind: 'money', total: 'sum' },
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(r) => r.key} caption={caption}
    defaultSort={withYear ? { key: 'year', dir: 'desc' } : { key: 'premium', dir: 'desc' }}
    totalsLabel={() => 'Total'} empty={<Empty title="No premium recorded at your properties yet" />} />;
}
