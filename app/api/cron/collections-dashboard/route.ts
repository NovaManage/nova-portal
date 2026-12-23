import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { runDashboardMorning } from '@/lib/collections-dashboard-run';
import { describeDashboardRun } from '@/lib/collections-dashboard-notify';
import { addDays, todayNY } from '@/lib/collections';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/portal-url';
import { recipients, sendOnce } from '@/lib/notify/send';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The Collections Dashboard, worked out each morning for yesterday by pg_cron
 * (public.trigger_collections_dashboard). Called twice; the second call finds
 * the day done and does nothing. Same guard as the other jobs: CRON_SECRET.
 *
 * After a run, the Overseer is emailed when it needs a look (owner, Dec 2026; it replaces the
 * email the old Claude-built dashboard sent): see lib/collections-dashboard-notify for when.
 * `?send=0` runs without emailing (for trying it on the test project).
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await runDashboardMorning(db);
  // A later good run replaces the failed one with its reason, so the reason is kept in the server's log too.
  if (!out.ok && !('skipped' in out && out.skipped)) console.error('collections-dashboard failed:', 'error' in out ? out.error : '');
  const status = out.ok || ('skipped' in out && out.skipped) ? 200 : 500;
  if ('skipped' in out && out.skipped) return NextResponse.json(out, { status });

  const told = req.nextUrl.searchParams.get('send') === '0' ? { sent: 0, why: 'send=0' } : await tell(db, out);
  return NextResponse.json({ ...out, told }, { status });
}

/** Works out whether the run needs a look and, if so, emails whoever holds the Overseer job. Never throws. */
async function tell(db: any, out: Awaited<ReturnType<typeof runDashboardMorning>>) {
  try {
    const asOf = out.ok ? out.asOf : addDays(todayNY(), -1);
    let notice;
    if (out.ok) {
      const [{ data: now }, { data: before }] = await Promise.all([
        db.from('collections_dashboard_runs').select('issues').eq('id', out.id).maybeSingle(),
        db.from('collections_dashboard_runs').select('issues').eq('status', 'done').lt('as_of', asOf)
          .order('as_of', { ascending: false }).order('finished_at', { ascending: false }).limit(1).maybeSingle(),
      ]);
      notice = describeDashboardRun({ asOf, ok: true, issues: now?.issues, before: before?.issues });
    } else {
      // The schedule tries twice a morning: only the second failure for the day is the last try.
      const { count } = await db.from('collections_dashboard_runs').select('id', { count: 'exact', head: true })
        .eq('as_of', asOf).eq('status', 'failed');
      notice = describeDashboardRun({ asOf, ok: false, error: out.ok === false ? out.error : null, lastTry: (count ?? 0) >= 2 });
    }
    if (!notice.send) return { sent: 0, why: 'nothing needs a look' };
    if (!mailerConfigured) return { sent: 0, why: 'Email is not configured.' };
    const who = await recipients(db, 'overseer');
    if (who.error || !who.to.length) return { sent: 0, why: who.error ?? 'Nobody holds the Overseer job.' };
    const mail = emails.collectionsDashboard(notice, `${portalUrl()}/collections/performance`);
    // Once per morning and outcome: the schedule calls twice, and a second call must not email again.
    const told = await sendOnce(db, `collections-dashboard:${asOf}:${out.ok ? 'done' : 'failed'}`, who.to, (address) => sendMail(address, mail.subject, mail.html));
    return { sent: told.sent.length, already: told.already.length, failed: told.failed.length };
  } catch (e: any) {
    return { sent: 0, why: String(e?.message ?? e) };
  }
}
