import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { periodLabel } from '@/lib/payroll';
import { elsewhere, reviewAccess } from '@/lib/access-server';
import { Alert, Card, Page, PageHead } from '@/components/ui';
import ReviewList from './ReviewList';
import { exactIlike } from '@/lib/like';

export const dynamic = 'force-dynamic';

/** A reviewer's landing: the payrolls sent to them for review, newest first. */
export default async function ReviewHome() {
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
  if (!me) return elsewhere(sb, '/review');

  let q = admin.from('payroll_exception_sends')
    .select('run_id, sent_at, to_email, item_count, payroll_runs(payroll_periods(starts_on, ends_on))')
    .eq('is_test', false).order('sent_at', { ascending: false }).limit(50);
  if (!me.office) q = q.ilike('to_email', exactIlike(me.email));
  const { data: sends } = await q;
  const seen = new Set<string>();
  const runs = (sends ?? []).filter((s: any) => !seen.has(s.run_id) && seen.add(s.run_id));

  const rows = runs.map((s: any) => ({ id: s.run_id, period: periodLabel(s.payroll_runs?.payroll_periods),
    starts: s.payroll_runs?.payroll_periods?.starts_on ?? '', sent: s.sent_at, items: Number(s.item_count ?? 0) }));

  return (
    <Page template="list">
      <PageHead title={rows.length ? `${rows.length} ${rows.length === 1 ? 'payroll' : 'payrolls'} to review` : 'Time-card review'}
        lede="The payrolls sent to you. Fix each item in Fingercheck, mark it here, then confirm the run." />
      <Card clip>
        <ReviewList rows={rows} />
      </Card>
    </Page>
  );
}
