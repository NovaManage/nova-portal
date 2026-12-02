/**
 * The scheduler's log, read for the pages that show it.
 *
 * public.cron_calls is written by the database scheduler and read only here,
 * through the service client: row level security is on with no policy, so
 * nobody else sees it. (The payroll watcher also counts its own unanswered calls
 * in it, under the scheduler's secret, to never run twice at once.) Two one-row index reads, run together — the payroll run
 * and exceptions pages are hot, and this must not cost them anything.
 */

import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, refusalAll } from '@/lib/permissions/server';
import type { CronCall, SchedulerLook } from '@/lib/scheduler-health';

const COLS = 'path, called_at, status_code, error_msg';

/* A row settled with neither a status nor an error means pg_net had already
   dropped the answer: it says nothing either way, so it is not "the last
   answer". Silence shows up on its own, as the last answer growing old. */
const ANSWERED = 'status_code.not.is.null,error_msg.not.is.null';

/**
 * The two calls the line is worked out from, or null if the log cannot be read
 * — the pages then say nothing about the scheduler rather than fail over it.
 */
export async function schedulerLook(sb: any): Promise<SchedulerLook | null> {
  // Read with the service-role client, so whoever asks must be able to see the runs.
  if (await refusal(sb, 'payroll.runs', 'view')) return null;
  const admin = supabaseAdmin();
  if (!admin) return null;
  const [last, lastOk] = await Promise.all([
    admin.from('cron_calls').select(COLS).not('settled_at', 'is', null).or(ANSWERED)
      .order('called_at', { ascending: false }).limit(1).maybeSingle(),
    admin.from('cron_calls').select(COLS).gte('status_code', 200).lt('status_code', 300)
      .order('called_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (last.error) return null;
  return { last: (last.data as CronCall | null) ?? null, lastOk: (lastOk.data as CronCall | null) ?? null };
}

/** The last calls, newest first: the detail behind the line, for whoever may test the connection. */
export async function recentSchedulerCalls(sb: any, limit = 15): Promise<(CronCall & { settled_at: string | null })[]> {
  if (await refusalAll(sb, [['payroll.runs', 'view'], ['payroll.fingercheck_diagnostics', 'allow']])) return [];
  const admin = supabaseAdmin();
  if (!admin) return [];
  const { data } = await admin.from('cron_calls').select(`${COLS}, settled_at`)
    .order('called_at', { ascending: false }).limit(limit);
  return (data as any[]) ?? [];
}
