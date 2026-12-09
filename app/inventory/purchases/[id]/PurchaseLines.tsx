'use client';

import { DataTable, type Column } from '@/components/ui';

type Row = { id: string; description: string; item: string; qty: number; amount: number; share: number; total: number; each: string };

export default function PurchaseLines({ rows }: { rows: Row[] }) {
  const columns: Column<Row>[] = [
    { key: 'description', label: 'On the document' },
    { key: 'item', label: 'Item' },
    { key: 'qty', label: 'Qty', kind: 'num' },
    { key: 'amount', label: 'Amount', kind: 'money', total: 'sum', phoneHide: true },
    { key: 'share', label: 'Extras', kind: 'money', total: 'sum', phoneHide: true },
    { key: 'total', label: 'Cost', kind: 'money', total: 'sum' },
    { key: 'each', label: 'Each', noSort: true },
  ];
  return <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} caption="Lines" totalsLabel={() => 'Total'} cards />;
}
