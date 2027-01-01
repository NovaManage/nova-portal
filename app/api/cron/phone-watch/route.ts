import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { handleSends, type SendsMail } from '@/lib/phone-sends';
import { handleRepairs, phoneSettings, shareVoicemails, type PhoneMail } from '@/lib/phone-watch';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Every two minutes (public.trigger_phone_watch): repairs the receptionist took become AppWork work
 * orders, what a resident asked her for is sent to the email on file (lib/phone-sends), and an All PM voicemail is emailed to the whole group (lib/phone-watch). Guarded by CRON_SECRET.
 * One part failing never stops the other; either failing answers 500, so the Overseer hears of it.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  if (!mailerConfigured) return NextResponse.json({ error: 'Email is not configured' }, { status: 500 });
  // Replies go to the whole group too, so "I've got this one" reaches everyone.
  const mail: PhoneMail = {
    repair: async (to, r, why) => { const m = emails.phoneRepair(r, why); await sendMail(to, m.subject, m.html, [], undefined, to); },
    voicemail: async (to, v, files) => { const m = emails.allPmVoicemail(v, files.length > 0); await sendMail(to, m.subject, m.html, files, undefined, to); },
  };
  const failed: string[] = [];
  const part = async <T,>(run: () => Promise<T & { failed: string[] }>) => {
    try { const r = await run(); failed.push(...r.failed); return r; } catch (e: any) { failed.push(String(e?.message ?? e).slice(0, 300)); return null; }
  };
  let settings;
  try { settings = await phoneSettings(db); } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  const repairs = await part(() => handleRepairs(db, settings, mail));
  const sendsMail: SendsMail = {
    resident: async (to, s, files, replyTo) => { const m = emails.phoneSend(s); await sendMail(to, m.subject, m.html, files, undefined, replyTo); },
    person: async (to, r, why) => { const m = emails.phoneSendPerson(r, why); await sendMail(to, m.subject, m.html, [], undefined, to); },
  };
  const sends = await part(() => handleSends(db, settings, sendsMail));
  const voicemails = await part(() => shareVoicemails(db, settings, mail));
  if (failed.length) console.error('phone-watch:', failed.join(' | '));
  return NextResponse.json({ repairs, sends, voicemails, failed }, { status: failed.length ? 500 : 200 });
}
