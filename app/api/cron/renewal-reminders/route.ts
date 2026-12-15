import { portalUrl } from '@/lib/portal-url';
import { NextResponse, after, type NextRequest } from 'next/server';
import { runRenewalReminders, closeFinishedRenewals } from '@/lib/renewal-run';
import { runNoticeNudges } from '@/lib/notice-run';
import { runRenewalBriefs } from '@/lib/brief-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Run each weekday by the scheduler in the database, and by Vercel Cron as well.
 *
 * Two triggers on purpose: Vercel's own cron never fired this job once in the
 * fortnight after it was written, and nothing said so. Postgres runs the same
 * request from pg_cron, which does not depend on the hosting plan. Both arriving
 * is harmless — a reminder already sent is recorded as sent and skipped.
 *
 * The caller must present CRON_SECRET. Vercel attaches it to its own cron
 * requests; the database job sends it as a bearer token too. Without the secret
 * set, anyone who found this URL could send real mail to the office.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get('authorization');
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const url = new URL(req.url);
  const dryRun = url.searchParams.get('dry') === '1';
  const source = url.searchParams.get('source') ?? 'cron';

  /* The briefs can be run on their own — they send nothing, so a run of them
     is safe at any hour, while a run of the reminders is not. */
  const only = url.searchParams.get('only');

  // Finished renewals leave the list before anything is worked out about the rest.
  const finished = dryRun ? { closed: [] } : await closeFinishedRenewals();

  const renewals = only === 'briefs'
    ? { skippedThisRun: 'reminders not run' }
    : await runRenewalReminders({ origin: portalUrl(), dryRun, source });
  // The same daily request carries the notice nudges: a cancellation with a
  // date on it needs chasing whether or not a renewal happens to be due.
  const notices = only === 'briefs'
    ? { skippedThisRun: 'nudges not run' }
    : await runNoticeNudges({ origin: portalUrl(), dryRun, source });

  /* And the briefs, which send nothing and only write. A renewal whose facts
     have not moved since yesterday is passed over, so most nights this costs
     nothing at all. They are written after the answer goes back: the database's
     scheduler waits 55 seconds for it, and the briefs alone can take longer.
     Asked for on their own (?only=briefs), they are written before answering. */
  if (only === 'briefs') {
    const briefs = await runRenewalBriefs({ dryRun });
    return NextResponse.json({ ...renewals, finished, notices, briefs });
  }
  after(async () => {
    try { await runRenewalBriefs({ dryRun }); }
    catch (e: any) { console.error('renewal briefs after the response:', e?.message ?? e); }
  });
  return NextResponse.json({ ...renewals, finished, notices, briefs: 'written after this response' });
}
