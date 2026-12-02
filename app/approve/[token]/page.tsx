import { notFound } from 'next/navigation';
import { openApproval } from '@/lib/payroll-approval';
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
  const opened = await openApproval(token);
  if (!opened) notFound();
  return <ApproveView token={token} approval={opened.approval} view={opened.view} />;
}
