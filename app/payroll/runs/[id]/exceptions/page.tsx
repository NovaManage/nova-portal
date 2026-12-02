import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { schedulerLook } from '@/lib/scheduler-calls';
import { periodLabel } from '@/lib/payroll';
import SchedulerLine from '@/components/payroll/SchedulerLine';
import { Page, PageHead } from '@/components/ui';
import { reviewPanel } from '../panels';

export const dynamic = 'force-dynamic';

/**
 * The time-card review for one pulled period, on a page of its own (old links, the Home queue).
 * The run's own workspace shows the same review under Step 2. Flags only; fixes happen in Fingercheck.
 */
export default async function Exceptions({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  /* Read beside the stored copy, not inside it: a refused call moves nothing in
     payroll, so a stored copy would never carry the news. */
  const [{ x, node }, scheduler] = await Promise.all([reviewPanel(id), schedulerLook(sb)]);
  if (!node) notFound();
  const period = x ? periodLabel(x.period) : 'This run';
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: period, href: `/payroll/runs/${id}` }, { label: 'Time-card review' }]}
        title={`Time-card review, ${period}`}
        lede="What on the time cards deserves a second look. Fixes are made in Fingercheck; the portal checks each one marked fixed at the next pull."
        back={{ label: 'Back to Step 2 of the run', href: `/payroll/runs/${id}?step=review` }} />
      {/* Above the review, because an empty review is exactly what a refused call looks like. */}
      <SchedulerLine look={scheduler} />
      {node}
    </Page>
  );
}
