import { notFound } from 'next/navigation';
import { periodLabel } from '@/lib/payroll';
import { Page, PageHead } from '@/components/ui';
import { packetPanel } from '../panels';

export const dynamic = 'force-dynamic';

/**
 * What goes to the approver, on a page of its own (a run that is not guided, old links). The
 * guided run opens the same packet in place, from Step 7.
 */
export default async function Packet({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { full, node } = await packetPanel(id);
  if (!node) notFound();
  const period = full ? periodLabel(full.run.payroll_periods) : 'This run';
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: period, href: `/payroll/runs/${id}` }, { label: 'Approval packet' }]}
        title={`Approval packet, ${period}`}
        lede="The summary the approver sees on his approval link, and the audit workbook behind it."
        back={{ href: `/payroll/runs/${id}?step=tovi`, label: 'Back to the run' }} />
      {node}
    </Page>
  );
}
