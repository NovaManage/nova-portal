import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { loadRunExceptions, reviewerView } from '@/lib/payroll-exceptions-load';
import { cached } from '@/lib/payroll-cache';
import { reviewerEmail } from '@/lib/payroll-reviewer-email';
import { portalUrl } from '@/lib/payroll-notify';
import { periodLabel } from '@/lib/payroll';
import { myPermissions, refusalAll } from '@/lib/permissions/server';
import { gasPlainFor, reviewerViewFor, seesAllPay, stripExceptions } from '@/lib/permissions/redact';
import ReviewerScreen from '@/components/payroll/ReviewerScreen';

import { Alert, Fold, Page, PageHead } from '@/components/ui';
import { backTo } from '@/components/payroll/backTo';

export const dynamic = 'force-dynamic';

/**
 * "View as the reviewer": exactly what the time-card reviewer sees for this
 * run, read with the same service-side path and cut down by the same
 * reviewerView — and her email as it would be sent. Needs View as the reviewer; read-only.
 */
export default async function AsReviewer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const back = backTo((await searchParams).back);
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth?.user) redirect('/login');
  // Read with the service client below, so the permission is checked here.
  if (await refusalAll(sb, [['payroll.exceptions', 'view'], ['payroll.view_as_reviewer', 'allow']])) notFound();
  const admin = supabaseAdmin();
  if (!admin) return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: 'View as the reviewer' }]}
        title="View as the reviewer" />
      <Alert tone="warn" title="The reviewer’s page cannot be shown on this server.">
        The portal is missing its service setting for reviewers. Ask whoever looks after the portal to add it.
      </Alert>
    </Page>
  );

  const x: any = await cached('exceptions', id, 'service', () => loadRunExceptions(admin, id));
  if (!x) notFound();
  /* Her page as she sees it, except what this viewer may not be told: who is marked to get
     gas, unless they hold that field (or answer the confirmations themselves). */
  const perms = await myPermissions(sb);
  // The notes: everyone's with every pay figure, otherwise only the viewer's own (reviewerView).
  const v = reviewerViewFor(reviewerView(x, { id: auth.user.id, perms }), perms);
  const to = x.reviewEmail ?? '(nobody is the exception reviewer)';
  /* Her email as a preview, for an office viewer: what it says goes through the same stripping as
     the review itself, so a flag's words without a money-free wording lose their amounts for
     anyone who does not see every pay figure. */
  const forMail = seesAllPay(perms) ? x : stripExceptions(x, perms);
  const mail = x.snap ? await reviewerEmail({ ...forMail, rules: gasPlainFor(forMail.rules, perms) }, `${portalUrl()}/review/${id}`, false, to) : null;

  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: periodLabel(x.period), href: `/payroll/runs/${id}` }, { label: 'View as the reviewer' }]} title={<>View as the reviewer, {periodLabel(x.period)}</>}
        lede={<>What the Payroll reviewer sees for this run, and the email they get. Read-only: nothing here is live.
          What the role can and cannot do is listed on <Link className="n-link" href="/users">People</Link>.</>}
        back={{ href: back?.href ?? `/payroll/runs/${id}/exceptions`, label: back?.label ?? 'Back to the time-card review' }} />
      <Alert tone="info" title="Preview">This is the reviewer’s page exactly as the reviewer sees it. Every button is switched off here.</Alert>
      <ReviewerScreen runId={id} v={JSON.parse(JSON.stringify(v))} pulledAt={x.snap?.pulled_at ?? null} preview />

      {mail && (
        <Fold title="The reviewer’s email" summary={`To ${to}\u00a0· ${mail.subject}`}>
          {/* The whole email, inline: built by the portal from its own template, every value escaped. */}
          {/* The logo is attached to the real email (cid:); here the page's own copy stands in. */}
          <div className="n-mailview" dangerouslySetInnerHTML={{ __html: mail.html.replace(/cid:novalogo/g, '/nova-logo-reversed.png') }} />
        </Fold>
      )}
    </Page>
  );
}
