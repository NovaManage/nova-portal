'use client';

import { DataTable, type Column } from '@/components/ui';

/** The packet's summary: each line, the estimate and the exact figure beside it, and what moved. */
export default function PacketSummary({ rows, est, act, exactLabel }: { rows: any[]; est: boolean; act: boolean; exactLabel: string }) {
  const cols: Column<any>[] = [
    { key: 'label', label: 'Line', sortValue: (r) => r.i,
      render: (r) => (r.indent ? <span className="n-muted">{r.label}</span> : <span className="n-strong">{r.label}</span>) },
    ...(est ? [{ key: 'estimate', label: 'Estimate', kind: 'money' as const }] : []),
    ...(act ? [{ key: 'actual', label: exactLabel, kind: 'money' as const }] : []),
    ...(est && act ? [{ key: 'diff', label: 'Difference', kind: 'money' as const }] : []),
  ];
  return <DataTable caption="The packet summary" columns={cols} rows={rows} rowKey={(r) => String(r.i)} cards={false} stickyKey="packet" />;
}
