import { notFound } from 'next/navigation';
import { Page, PageHead } from '@/components/ui';
import { tubsPanel } from '../panels';
import { backTo } from '@/components/payroll/backTo';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Step 3 of the run, Rowan's tubs from AppWork, on a page of its own: the run's Step 3 sums
 * them up and opens this page, as Step 2 does the time-card review.
 */
export default async function Tubs({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const { id } = await params;
  const { view, node } = await tubsPanel(id);
  if (!node) notFound();
  const period = view?.period.label ?? 'This run';
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: period, href: `/payroll/runs/${id}` }, { label: 'The tubs' }]}
        title={`The tubs, ${period}`} lede="Step 3 of the run: each finished tub job is paid in this run or left for the next, and billed to its owner."
        back={{ href: backTo((await searchParams).back)?.href ?? `/payroll/runs/${id}?step=tubs`, label: 'Back to Step 3 of the run' }} />
      {node}
    </Page>
  );
}
