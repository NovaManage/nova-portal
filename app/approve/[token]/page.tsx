import { notFound } from 'next/navigation';
import { Card, CardBody, Empty, Page, PageHead, Standalone } from '@/components/ui';
import { approvalServerReady, openApproval } from '@/lib/payroll-approval';
import ApproveView from './ApproveView';

export const dynamic = 'force-dynamic';

/**
 * The page the approver's email points at: this payroll in full, and one button.
 *
 * It needs no account — the token in the address is the whole of the permission, which
 * is why it sits outside the payroll pages and is listed as public in the middleware.
 * Nothing on it links anywhere else into the portal, and nothing but this one run is
 * readable through it.
 */
export const metadata = { title: 'Payroll for approval\u00a0· Nova', robots: { index: false, follow: false } };

export default async function Approve({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  /* The server cannot open any link (its service key is not set): that is the portal's fault, not the link's,
     so it is not said as "this link no longer works" (Dec 2026). */
  if (!approvalServerReady()) return (
    <Standalone label="Payroll for approval" reading>
      <Page template="reading">
        <PageHead title="This page can’t open right now" />
        <Card className="n-reading"><CardBody>
          <Empty title="The link is fine: the portal is not set up to open it at the moment">
            Try again in a little while. If it still doesn’t open, tell the office: whoever looks after the portal needs to fix its server settings.
          </Empty>
        </CardBody></Card>
      </Page>
    </Standalone>
  );
  const opened = await openApproval(token);
  if (!opened) notFound();
  return <ApproveView token={token} approval={opened.approval} view={opened.view} />;
}
