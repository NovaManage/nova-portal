import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { outcomesDue, readCalls, readOutcomes } from '@/lib/leasing-sync';
import { readEmails, readTextHistory, textsDue } from '@/lib/leasing-contacts';
import { readCalendar } from '@/lib/leasing-calendar-import';
import { translateLeasing } from '@/lib/leasing-english';
import { beforeTime, OUT_OF_RUN_TIME, OUTCOMES_LAST_START_MS, stepTimes, SYNC_STOP_MS, type SyncStep } from '@/lib/leasing-sync-core';

export const dynamic = 'force-dynamic';
// SYNC_LIMIT_MS in lib/leasing-sync-core.ts is this, in milliseconds; the run's plan is kept inside it.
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
  /* Every step has its time (SYNC_PLAN in lib/leasing-sync-core.ts): it is told when to stop its slow part,
     and the run stops waiting for it a little after, so the run always answers by 262 s of Vercel's 280 and
     says what happened. A run Vercel cuts off records nothing (Dec 7 2026: the texts read ran past 280 s
     on every run for an hour, its reads left "running"). */
  const t0 = Date.now();
  const startedAt = new Date(t0).toISOString();
  const stopped: SyncStep[] = [];
  const step = async <T,>(name: SyncStep, run: (until: number) => Promise<T>): Promise<T | { ok: false; error: string }> => {
    const { until, hard } = stepTimes(t0, name);
    if (Date.now() >= hard) {
      stopped.push(name);
      return { ok: false, error: 'Not started: the run had no time left for it. The next run reads it.' };
    }
    let r: { done: true; value: T } | { done: false };
    try { r = await beforeTime(run(until), hard); }
    catch (e: any) { return { ok: false, error: String(e?.message ?? e).slice(0, 400) }; }
    if (r.done) return r.value;
    // Still going at its time: its read is written down as stopped (it counts as not done, so the next
    // read starts from the last finished one), and the run goes on.
    stopped.push(name);
    const error = OUT_OF_RUN_TIME;
    await db.from('leasing_job_runs').update({ status: 'failed', error, finished_at: new Date().toISOString() })
      .eq('job', name).eq('status', 'running').gte('started_at', startedAt);
    return { ok: false, error };
  };

  const phone = await step('phone', (until) => readCalls(db, { trigger: 'schedule', until }));
  const email = await step('email', (until) => readEmails(db, { trigger: 'schedule', until }));
  const calendar = await step('calendar', () => readCalendar(db, { trigger: 'schedule' }));
  const texts = (await textsDue(db)) ? await step('texts', (until) => readTextHistory(db, { trigger: 'schedule', until })) : null;
  // Rent Manager before the Spanish: its read hands the portal's one login back by its own time.
  const outcomes = Date.now() < t0 + OUTCOMES_LAST_START_MS && (await outcomesDue(db))
    ? await step('outcomes', (until) => readOutcomes(db, { trigger: 'schedule', until })) : null;
  // Spanish read in English (lib/leasing-english.ts): what came in since, and a backlog a little at a time.
  const english = await step('english', (until) => translateLeasing(db, { until }).catch((e) => ({ error: String(e?.message ?? e) })));
  const bad = (r: any) => r && r.ok === false && !r.setup;
  const ms = Date.now() - t0;
  // A refused texts read is shown on Leasing setup; it doesn't fail the run the calls and emails made.
  return NextResponse.json({ phone, email, calendar, texts, english, outcomes, stopped, ms, budgetMs: SYNC_STOP_MS },
    { status: bad(phone) || bad(email) || bad(calendar) || bad(outcomes) ? 500 : 200 });
}
