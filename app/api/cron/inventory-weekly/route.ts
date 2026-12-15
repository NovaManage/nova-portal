import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { prepareRun } from '@/lib/inventory-run';
import { postRun } from '@/lib/inventory-rm';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/portal-url';
import { dayWords, dtf } from '@/lib/dates';
import { fmtMoney } from '@/components/ui/format';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Inventory's weekly run (docs/inventory-plan.md 3.4), called by pg_cron on Mondays at 11:41 and 12:41 UTC
 * (public.trigger_inventory_weekly); only the call at 7:41 AM New York goes on, so it runs once in winter and
 * in summer. It prepares last week's run, posts it only if Setup says so (the first runs wait for the
 * Inventory lead's click), and emails the lead. Same guard as the other jobs: CRON_SECRET.
 * `?force=1` skips the hour check; `?send=0` runs without emailing (for the test project).
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const hour = Number(dtf('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  if (req.nextUrl.searchParams.get('force') !== '1' && hour !== 7) return NextResponse.json({ skipped: `It is ${hour}:00 in New York, not 7.` });
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });

  try {
    const run = await prepareRun(db);
    if (run.existed) return NextResponse.json({ ...run, note: 'This week was prepared already.' });
    const { data: settings } = await db.from('inventory_settings').select('auto_post').maybeSingle();
    const posted = settings?.auto_post && run.status === 'prepared' ? await postRun(db, run.runId) : null;
    const told = req.nextUrl.searchParams.get('send') === '0' ? 'send=0' : await tell(db, run, posted);
    return NextResponse.json({ ...run, posted, told });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
  }
}

async function tell(db: any, run: Awaited<ReturnType<typeof prepareRun>>, posted: Awaited<ReturnType<typeof postRun>> | null): Promise<string> {
  try {
    if (run.status === 'empty') return 'nothing to bill';
    if (!mailerConfigured) return 'Email is not configured.';
    const { data: to, error } = await db.rpc('inventory_lead_recipients');
    const list = ((to ?? []) as unknown[]).map(String).filter(Boolean);
    if (error || !list.length) return error?.message ?? 'Nobody holds the Inventory lead job.';
    const lines = [
      `${run.bills} bill${run.bills === 1 ? '' : 's'} for ${fmtMoney(run.totalCents / 100)}.`,
      ...(run.blocked ? [`${run.blocked} held back until Setup is fixed (see the run).`] : []),
      ...(posted ? [`Posted by itself: ${posted.posted} document(s).`, ...posted.stopped] : ['Waiting for you to look at it and press Post.']),
    ];
    const mail = emails.inventoryRun({ subject: `Inventory: the week of ${dayWords(run.weekStart)} is ${posted ? 'posted' : 'ready to post'}`,
      heading: posted ? 'The week’s inventory billing was posted' : 'The week’s inventory billing is ready', lines }, `${portalUrl()}/inventory/billing/${run.runId}`);
    /* Each recipient on their own (sweep, Dec 15 2026): one address the server refused used to stop the rest,
       and the answer said "not sent" even when some had gone out. */
    const sent: string[] = [], failed: string[] = [];
    for (const t of list) {
      try { await sendMail(t, mail.subject, mail.html); sent.push(t); }
      catch (e: any) { failed.push(`${t}: ${String(e?.message ?? e).slice(0, 200)}`); }
    }
    return failed.length ? `sent to ${sent.length} of ${list.length}; not sent to ${failed.join('; ')}` : `sent to ${sent.length}`;
  } catch (e: any) {
    return `not sent: ${String(e?.message ?? e)}`;
  }
}
