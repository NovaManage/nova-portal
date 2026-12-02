'use client';

import Link from 'next/link';
import { DataTable, Empty, fmtDate } from '@/components/ui';

/** The payrolls sent for review: newest first, one row per payroll, opening its review. */
export default function ReviewList({ rows }: { rows: { id: string; period: string; starts: string; sent: string; items: number }[] }) {
  return (
    <DataTable caption="Payrolls sent for review" rows={rows} rowKey={(r) => r.id} rowHref={(r) => `/review/${r.id}`}
      defaultSort={{ key: 'starts', dir: 'desc' }} stickyKey="review.list"
      empty={<Empty title="Nothing has been sent to you for review">When the office sends a payroll’s time cards, it shows here and you get an email.</Empty>}
      columns={[
        { key: 'starts', label: 'Payroll', render: (r) => <Link href={`/review/${r.id}`}>{r.period}</Link> },
        { key: 'sent', label: 'Sent', kind: 'date', render: (r) => fmtDate(r.sent) },
        { key: 'items', label: 'Items', kind: 'num' },
      ]} />
  );
}
