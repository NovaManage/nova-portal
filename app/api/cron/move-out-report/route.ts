import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/portal-url';
import { dtf, todayNY } from '@/lib/dates';
import { monthDue, sendMoveOutReport } from '@/lib/compliance-move-out-report';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * The monthly move-out report (lib/compliance-move-out-report), called by pg_cron every hour from 12:25 to
 * 15:25 UTC on the 5th to the 11th (public.trigger_move_out_report). It goes from 8 AM New York on the 5th, or
 * the Monday after a weekend; once a month's report has gone, the later calls send nothing, and one that could
 * not go is tried again. A failure answers 500, which the Overseer is told. Guarded by CRON_SECRET.
 *
 * `?send=0` works it out and says who would get it, and sends nothing; with it, `?month=2026-11` asks for any month.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });

  const look = req.nextUrl.searchParams.get('send') === '0';
  const asked = req.nextUrl.searchParams.get('month');
  if (asked && !(look && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked))) return NextResponse.json({ error: 'month=YYYY-MM goes with send=0.' }, { status: 400 });
  const hour = Number(dtf('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  if (!look && hour < 8) return NextResponse.json({ skipped: 'It is not 8 AM in New York yet.' });
  const month = asked ?? monthDue(todayNY());
  if (!month) return NextResponse.json({ skipped: 'No report is due today.' });

  try {
    const out = await sendMoveOutReport(db, {
      month, send: !look,
      mail: async (to, report, pdf) => {
        if (!mailerConfigured) throw new Error('Email is not configured.');
        const m = emails.moveOutReport(report, `${portalUrl()}/compliance/move-outs`);
        await sendMail(to, m.subject, m.html, [{ filename: `${report.title}.pdf`, content: pdf }]);
      },
    });
    return NextResponse.json({ ...out, look }, { status: out.error || out.failed?.length ? 500 : 200 });
  } catch (e: any) {
    return NextResponse.json({ month, error: String(e?.message ?? e) }, { status: 500 });
  }
}
