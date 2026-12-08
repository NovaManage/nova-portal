import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { outcomesDue, readCalls, readOutcomes } from '@/lib/leasing-sync';
import { readEmails, readTextHistory, textsDue } from '@/lib/leasing-contacts';
import { readCalendar } from '@/lib/leasing-calendar-import';
import { translateLeasing } from '@/lib/leasing-english';

export const dynamic = 'force-dynamic';
export const maxDuration = 280;

/**
 * Leasing: every five minutes by pg_cron (public.trigger_leasing_sync), Telebroad's new calls and the
 * leasing and agents' mailboxes' emails and voicemails with leads (and a few leads' earlier ones), the
 * showings put on the leasing calendar by hand (lib/leasing-calendar-import.ts), Telebroad's texts, and English for what
 * came in Spanish (lib/leasing-english.ts); every two hours in the office's day, Rent Manager's prospects
 * (lib/leasing-sync.ts, lib/leasing-contacts.ts). Guarded by CRON_SECRET.
 * A service not connected yet answers 200 and says so, so the schedule is harmless before go-live.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  /* Each read stops its slow part (summaries, earlier texts) at its own time, so every read gets its turn
     within the 280 seconds the server allows: a run cut off there never records that it stopped. */
  const t0 = Date.now();
  const phone = await readCalls(db, { trigger: 'schedule', until: t0 + 70_000 });
  const email = await readEmails(db, { trigger: 'schedule', until: t0 + 130_000 });
  const calendar = await readCalendar(db, { trigger: 'schedule' });
  const texts = (await textsDue(db)) ? await readTextHistory(db, { trigger: 'schedule', until: t0 + 210_000 }) : null;
  // Spanish read in English (lib/leasing-english.ts): what came in since, and a backlog a little at a time.
  const english = await translateLeasing(db, { until: t0 + 240_000 }).catch((e) => ({ error: String(e?.message ?? e) }));
  const outcomes = (await outcomesDue(db)) ? await readOutcomes(db, { trigger: 'schedule' }) : null;
  const bad = (r: any) => r && r.ok === false && !r.setup;
  // A refused texts read is shown on Leasing setup; it doesn't fail the run the calls and emails made.
  return NextResponse.json({ phone, email, calendar, texts, english, outcomes }, { status: bad(phone) || bad(email) || bad(calendar) || bad(outcomes) ? 500 : 200 });
}
