import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/portal-url';
import { lookForTrouble } from '@/lib/notify/overseer-watch';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Every half hour (public.trigger_overseer_watch, through cron_call's fixed list): what went wrong since
 * the last look, in any module, emailed to whoever holds the Overseer job, each thing once
 * (lib/notify/overseer-watch). Guarded by CRON_SECRET.
 *
 * `?send=0` works out the email and who would get it, and sends nothing (for trying it, and for the owner
 * to see before it is turned on).
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const send = req.nextUrl.searchParams.get('send') !== '0' && mailerConfigured;
  const out = await lookForTrouble(db, {
    send,
    mail: async (to, notice) => { const m = emails.overseerTrouble(notice, portalUrl()); await sendMail(to, m.subject, m.html); },
  });
  return NextResponse.json({ ...out, sent: send }, { status: out.failed?.length ? 500 : 200 });
}
