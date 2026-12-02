'use client';

import Link from 'next/link';
import { Badge, DataTable, Footnote, fmtDate, fmtMoney, type Column } from '@/components/ui';
import { useCan } from '@/components/Session';

/** A status word from the database ("due soon") as it reads on a badge ("Due soon"). */
const sentence = (v: unknown) => { const t = String(v ?? ''); return t.charAt(0).toUpperCase() + t.slice(1); };

/** Properties lacking live liability cover: none at all, or cover only on an unfinished policy. */
export function CoverageTable({ rows, showDraftLink }: { rows: any[]; showDraftLink: boolean }) {
  const cols: Column<any>[] = [
    { key: 'property', label: 'Property' },
    { key: 'unit_count', label: 'Units', kind: 'num', render: (r) => r.unit_count ?? <span className="n-muted">Not recorded</span> },
    { key: 'cover', label: 'Liability cover', sortValue: (c) => (c.has_liability_draft ? 1 : 0),
      render: (c) => c.has_liability_draft
        ? <Badge tone="warn">Cover on file, not finished{c.draft_types ? `\u00a0· ${c.draft_types}` : ''}</Badge>
        // No cover at all is what this list is (its caption says so): blank, so the unfinished cover stands out.
        : null },
  ];
  return (
    <>
      <DataTable columns={cols} rows={rows} rowKey={(c) => c.property} stickyKey="ins.overview.coverage" caption="Properties without live liability cover" />
      {showDraftLink && <div className="n-card-foot"><Link href="#worklist" className="n-link arrow">Finish the drafts</Link></div>}
    </>
  );
}

/** Live policies coming up for renewal in the next 60 days, and any expired with none recorded. */
export function RenewalsTable({ rows, held }: { rows: any[]; held: string[] }) {
  const seesMoney = useCan('insurance.policies.money');
  const cols: Column<any>[] = [
    { key: 'policy_number', label: 'Policy', render: (r) => (
      <>
        <Link href={`/policies/${r.policy_id}`}>{r.policy_number}</Link>
        {held.includes(r.policy_id) && <> <Badge tone="stop">held for inspection work</Badge></>}
        <div className="n-sub">{[r.carrier, r.policy_type].filter(Boolean).join('\u00a0· ')}</div>
      </>
    ) },
    { key: 'expiration_date', label: 'Expires', render: (r) => fmtDate(r.expiration_date) },
    { key: 'renewal_status', label: 'Status', render: (r) => (
      <Badge tone={String(r.renewal_status).startsWith('EXPIRED') ? 'stop' : r.renewal_status === 'urgent' ? 'warn' : 'neutral'}>
        {String(r.renewal_status).startsWith('EXPIRED') ? 'Expired, no renewal' : sentence(r.renewal_status)}
      </Badge>
    ) },
    // Premiums are Policies › Money and accruals (security review H2).
    ...(seesMoney ? [{ key: 'total_premium', label: 'Premium', kind: 'money', sortValue: (r: any) => Number(r.total_premium), total: 'sum' } as Column<any>] : []),
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(r) => r.policy_id} rowHref={(r) => `/policies/${r.policy_id}`}
    stickyKey="ins.overview.renewals" caption="Renewals needing attention" totalsLabel={(rs) => `Total, ${rs.length}`} />;
}

/** Cancelled policies whose refund has not been agreed. */
export function RefundsTable({ rows }: { rows: any[] }) {
  const cols: Column<any>[] = [
    { key: 'policy_number', label: 'Policy', render: (r) => <Link href={`/policies/${r.policy_id}`}>{r.policy_number}</Link> },
    { key: 'cancellation_date', label: 'Cancelled', render: (r) => fmtDate(r.cancellation_date) },
    { key: 'cancellation_basis', label: 'Basis', render: (r) => String(r.cancellation_basis ?? '').replace('_', ' ') },
    { key: 'expected_refund', label: 'Expected', kind: 'money', sortValue: (r) => Number(r.expected_refund), total: 'sum' },
    { key: 'actual_refund_amount', label: 'Received', kind: 'money', render: (r) => fmtMoney(Number(r.actual_refund_amount ?? 0)), sortValue: (r) => Number(r.actual_refund_amount ?? 0), total: 'sum' },
    { key: 'refund_status', label: 'Status', render: (r) => <Badge tone={r.refund_status === 'query carrier' ? 'stop' : 'warn'}>{sentence(r.refund_status)}</Badge> },
  ];
  return (
    <>
      <DataTable columns={cols} rows={rows} rowKey={(r) => r.policy_id} rowHref={(r) => `/policies/${r.policy_id}`}
        stickyKey="ins.overview.refunds" caption="Refunds outstanding" totalsLabel={(rs) => `Total, ${rs.length}`} />
      <div className="n-card-body"><Footnote>Received is $0.00 until the carrier's refund arrives; the Status says where it stands.</Footnote></div>
    </>
  );
}
