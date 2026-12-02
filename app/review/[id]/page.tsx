import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { loadRunExceptions, reviewerView } from '@/lib/payroll-exceptions-load';
import { cached } from '@/lib/payroll-cache';
import { periodLabel } from '@/lib/payroll';
import { elsewhere, reviewAccess } from '@/lib/access-server';
import { myPermissions } from '@/lib/permissions/server';
import { reviewerViewFor } from '@/lib/permissions/redact';
import { Alert, Page, PageHead } from '@/components/ui';
import ReviewerScreen from '@/components/payroll/ReviewerScreen';
import { exactIlike } from '@/lib/like';

export const dynamic = 'force-dynamic';

/**
 * One payroll's review, for the person fixing time cards in Fingercheck.
 *
 * A reviewer holds no grant on the payroll tables: the page checks her permission and
 * that this run was sent to her, then reads with the service client and passes on the
 * reviewer's share alone (reviewerView): who, which day, what is wrong, what
 * to fix, and the gas/position/department/properties rows — no pay, no rates,
 * no amounts, no bills, no Rent Manager, no settings.
 */
export default async function Review({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth?.user) redirect('/login');
  const admin = supabaseAdmin();
  if (!admin) return (
    <Page template="list">
      <PageHead title="Time-card review" />
      <Alert tone="warn" title="Reviews cannot be opened on this server.">
        The portal is missing its service setting for reviewers. Ask whoever looks after the portal to add it.
      </Alert>
    </Page>
  );

  // Read with the service client below, so the permission is checked here, every time.
  const me = await reviewAccess(sb, admin);
  if (!me) return elsewhere(sb, `/review/${id}`);
  if (!me.office) {
    const { data: sent } = await admin.from('payroll_exception_sends').select('id')
      .eq('run_id', id).eq('is_test', false).ilike('to_email', exactIlike(me.email)).limit(1);
    if (!sent?.length) notFound();
  }

  const x: any = await cached('exceptions', id, 'service', () => loadRunExceptions(admin, id));
  if (!x) notFound();
  /* The reviewer sees gas Yes/No (she confirms it); an office user opening her page sees it only
     with the gas eligibility field. */
  /* Without every pay figure — the reviewer above all — only the notes this person wrote are shown,
     by the stored rows' authors (reviewerView). */
  const perms = await myPermissions(sb);
  const v = reviewerViewFor(reviewerView(x, { id: auth.user.id, perms }), perms);

  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Your reviews', href: '/review' }, { label: periodLabel(x.period) }]}
        title="Answer each exception, one by one"
        lede={<>Time-card review, {periodLabel(x.period)}. Fixed in Fingercheck, or not an exception with a reason: the portal checks every fix.</>} />
      <ReviewerScreen runId={id} v={JSON.parse(JSON.stringify(v))} pulledAt={x.snap?.pulled_at ?? null} closed={x.run.status === 'closed'} />
    </Page>
  );
}
