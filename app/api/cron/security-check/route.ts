import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/payroll-notify';
import { describeRun, type CheckRun } from '@/lib/security-check';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * The weekly security check, run by the portal itself (owner, Nov 2026). pg_cron calls it every
 * Monday morning (public.trigger_security_check, through cron_call's fixed list). It runs the
 * database's twelve rules (public.run_security_check, which keeps the result for Home), then emails
 * whoever holds the Overseer job what it found (public.security_check_recipients, Permissions › Jobs;
 * never a fixed address). Guarded by CRON_SECRET.
 *
 * `?send=0` runs and keeps the result without emailing (for trying it on the test project).
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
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

  const { data: to, error: whoError } = await db.rpc('security_check_recipients');
  const list = ((to ?? []) as unknown[]).map(String).filter(Boolean);
  if (whoError || !list.length) {
    return NextResponse.json({ ...said, sent: [], error: whoError?.message ?? 'Nobody holds the Overseer job (Permissions › Jobs), so there is no one to tell.' }, { status: 500 });
  }
  if (!mailerConfigured) return NextResponse.json({ ...said, sent: [], error: 'Email is not configured.' }, { status: 500 });
  const mail = emails.securityCheck(said, portalUrl());
  const sent: string[] = [], failed: string[] = [];
  for (const address of list) {
    try { await sendMail(address, mail.subject, mail.html); sent.push(address); } catch { failed.push(address); }
  }
  return NextResponse.json({ ok: said.ok, subject: said.subject, sent: sent.length, failed: failed.length },
    { status: failed.length ? 500 : 200 });
}
