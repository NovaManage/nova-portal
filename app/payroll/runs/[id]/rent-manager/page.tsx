import { notFound } from 'next/navigation';
import { periodLabel } from '@/lib/payroll';
import { LinkButton, Page, PageHead } from '@/components/ui';
import { documentsPanel } from '../panels';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * What this run would put in Rent Manager, document by document, with every ID looked up in
 * the location it goes to — and what has been posted so far — on a page of its own. The guided
 * run opens the same documents in place, from Step 9. Reading this page only reads Rent
 * Manager; posting is a click by someone who may post.
 */
export default async function ReviewRmPosting({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { full, node } = await documentsPanel(id);
  if (!node) notFound();
  const period = full ? periodLabel(full.run.payroll_periods) : 'This run';
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: period, href: `/payroll/runs/${id}` }, { label: 'Rent Manager posting' }]}
        title={`The documents to post, ${period}`}
        lede="The bills and invoice charges this run puts in Rent Manager, each in its own location, with the IDs it will use there. A document is posted once."
        actions={<><LinkButton size="sm" variant="ghost" href={`/payroll/setup?back=${encodeURIComponent(`/payroll/runs/${id}/rent-manager`)}`}>The mapping</LinkButton>
          <LinkButton size="sm" href={`/payroll/runs/${id}?step=post`}>&larr; Back to the run</LinkButton></>} />
      {node}
    </Page>
  );
}
