import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/portal-url';
import { recipients, sendOnce } from '@/lib/notify/send';
import { describeRun, type CheckRun } from '@/lib/security-check';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * The weekly security check, run by the portal itself (owner, Nov 2026). pg_cron calls it every
 * Monday morning (public.trigger_security_check, through cron_call's fixed list). It runs the
 * database's rules (public.run_security_check, which keeps the result for Home), then emails
 * whoever holds the Overseer job what it found (lib/notify recipients('overseer'), Permissions › Jobs;
 * never a fixed address), once per run (sendOnce). Guarded by CRON_SECRET.
 *
 * `?send=0` runs and keeps the result without emailing (for trying it on the test project).
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });

  const source = req.nextUrl.searchParams.get('source') === 'postgres' ? 'cron' : 'manual';
  const { data, error } = await db.rpc('run_security_check', { trigger: source });
  // A check that can't run is said as a failure, never as a pass.
  const run: CheckRun = error || !data ? { ok: false, ran_at: new Date().toISOString(), results: [] } : data as CheckRun;
  const said = error
    ? { ok: false, subject: 'Security check: it could not run', heading: 'The security check could not run',
        lines: [`The database answered: ${error.message}`] }
    : describeRun(run);

  if (req.nextUrl.searchParams.get('send') === '0') return NextResponse.json({ ...said, sent: [] });

  const who = await recipients(db, 'overseer');
  if (who.error || !who.to.length) {
    return NextResponse.json({ ...said, sent: [], error: who.error ?? 'Nobody holds the Overseer job (Permissions › Jobs), so there is no one to tell.' }, { status: 500 });
  }
  if (!mailerConfigured) return NextResponse.json({ ...said, sent: [], error: 'Email is not configured.' }, { status: 500 });
  const mail = emails.securityCheck(said, portalUrl());
  // Once per run: a second call for the same run (pg_cron retrying) finds each address claimed.
  const out = await sendOnce(db, `security-check:${run.ran_at}`, who.to, (address) => sendMail(address, mail.subject, mail.html));
  return NextResponse.json({ ok: said.ok, subject: said.subject, sent: out.sent.length, already: out.already.length, failed: out.failed.length },
    { status: out.failed.length ? 500 : 200 });
}
