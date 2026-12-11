'use client';

import Link from 'next/link';
import { DataTable, Badge, type Column } from '@/components/ui';
import { fmtDate } from '@/components/ui/format';

type Row = { id: string; vendor: string; number: string; date: string; total: number; status: string; posted: string | null };

const POSTED: Record<string, [string, 'ok' | 'warn' | 'stop' | 'neutral']> = {
  posted: ['In Rent Manager', 'ok'], posting: ['Posting', 'neutral'], unknown: ['Check Rent Manager', 'warn'],
  failed: ['Not posted', 'stop'], closed_period: ['Period closed', 'warn'], waiting_check: ['Waiting for the first check', 'neutral'],
};

export default function PurchasesTable({ rows }: { rows: Row[] }) {
  const columns: Column<Row>[] = [
    { key: 'date', label: 'Date', kind: 'date', render: (r) => fmtDate(r.date) },
    // A real link as well as the row click, so the keyboard (and the layout check) can open a purchase.
    { key: 'vendor', label: 'Vendor', render: (r) => <Link href={`/inventory/purchases/${r.id}`}>{r.vendor}</Link> },
    { key: 'number', label: 'Number', phoneHide: true },
    { key: 'total', label: 'Total', kind: 'money', total: 'sum' },
    { key: 'posted', label: 'Rent Manager', render: (r) => r.status === 'void' ? <Badge tone="neutral">Void</Badge>
      : r.posted ? <Badge tone={POSTED[r.posted]?.[1] ?? 'neutral'}>{POSTED[r.posted]?.[0] ?? r.posted}</Badge> : <Badge tone="neutral">Not yet</Badge> },
  ];
  return <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} rowHref={(r) => `/inventory/purchases/${r.id}`}
    defaultSort={{ key: 'date', dir: 'desc' }} stickyKey="inventory-purchases" caption="Purchases" totalsLabel={(rs) => `${rs.length} purchases`} />;
}
