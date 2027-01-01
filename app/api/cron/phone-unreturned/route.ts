import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { emailUnreturned, hourNY } from '@/lib/phone-unreturned';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Callers nobody has got back to, emailed about 3:27 PM New York on working days and only when somebody is waiting
 * (public.trigger_phone_unreturned, called at 19:27 and 20:27 UTC; the one that isn't 3 PM does nothing).
 * `?send=0` works it out and sends nothing; `&day=2027-01-04` asks for a day. Guarded by CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const look = req.nextUrl.searchParams.get('send') === '0', day = req.nextUrl.searchParams.get('day');
  if (day && !(look && /^\d{4}-\d{2}-\d{2}$/.test(day))) return NextResponse.json({ error: 'day=YYYY-MM-DD goes with send=0.' }, { status: 400 });
  if (!look && hourNY() !== 15) return NextResponse.json({ skipped: 'It is not 3 PM in New York.' });
  try {
    const out = await emailUnreturned(db, {
      send: !look, day: day ?? undefined,
      mail: async (to, people, slow, today) => {
        if (!mailerConfigured) throw new Error('Email is not configured.');
        const m = emails.unreturnedCallers(people, slow, today);
        await sendMail(to, m.subject, m.html);
      },
    });
    return NextResponse.json(look ? { waiting: out.waiting, skipped: out.skipped, calls: out.people?.map((p) => p.calls.length) } : out, { status: out.failed.length ? 500 : 200 });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
