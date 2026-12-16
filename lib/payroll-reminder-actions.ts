'use server';

/**
 * Payroll setup › Reminders: the standing reminders every pay run shows (owner, Nov 23 2026) —
 * "Pay Arrive Taxi" and the like — added, changed, paused and removed here. Each is ticked off on
 * the run, on the step it is set to. Edit on Payroll setup › Emails and notices, checked here and
 * again by the database (scripts/sql/2026-12-02-payroll-reminders-and-settings-log.sql).
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { isReminderStep } from '@/lib/payroll-reminder-steps';

import type { Result } from '@/lib/actions'; // the portal's one action answer

/** `periodIds`: the pay periods whose runs show it (this run, or chosen runs to come); null is every run of `runType`. */
export type ReminderInput = { text: string; stepKey: string; runType: 'regular' | 'commission' | 'both'; active: boolean;
  periodIds?: string[] | null };


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const periodsOf = (r: ReminderInput) => (r.periodIds && r.periodIds.length ? [...new Set(r.periodIds)] : null);
const RUNS = new Set(['regular', 'commission', 'both']);

async function editor() {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['payroll.setup', 'edit'], ['payroll.setup.emails', 'edit']]);
  return { sb, refused };
}

const check = (r: ReminderInput): string | null => {
  const text = String(r?.text ?? '').trim();
  if (!text) return 'Write what the reminder says.';
  if (text.length > 300) return 'Keep it under 300 characters.';
  if (!isReminderStep(r.stepKey)) return 'Choose the step it is ticked on.';
  if (!RUNS.has(r.runType)) return 'Choose which payrolls it is on.';
  const ids = periodsOf(r);
  if (r.periodIds && !r.periodIds.length) return 'Choose at least one run.';
  if (ids && (ids.length > 60 || ids.some((x) => !UUID.test(x)))) return 'Those runs could not be read. Choose them again.';
  return null;
};

const done = (message: string): Result => {
  revalidatePath('/payroll/setup');
  return { ok: true, message };
};

/** Add a reminder, at the end of the list. */
export async function addReminder(r: ReminderInput): Promise<Result> {
  const { sb, refused } = await editor();
  if (refused) return { ok: false, error: refused };
  const bad = check(r);
  if (bad) return { ok: false, error: bad };
  const { data: last } = await sb.from('payroll_reminders').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
  const { data: took, error } = await sb.from('payroll_reminders').insert({ text: r.text.trim(), step_key: r.stepKey,
    run_type: r.runType, active: r.active !== false, period_ids: periodsOf(r), sort_order: Number(last?.sort_order ?? 0) + 1 }).select('id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'The reminder was not added. Nothing was changed.' };
  revalidatePath('/payroll/runs', 'layout');
  return done(periodsOf(r) ? `Added to ${periodsOf(r)!.length === 1 ? 'that run' : `those ${periodsOf(r)!.length} runs`}.` : 'Added. It shows on every open run of its kind.');
}

/** Change a reminder's words, step, payrolls or whether it is on. */
export async function updateReminder(id: string, r: ReminderInput): Promise<Result> {
  const { sb, refused } = await editor();
  if (refused) return { ok: false, error: refused };
  const bad = check(r);
  if (bad) return { ok: false, error: bad };
  const { data: took, error } = await sb.from('payroll_reminders').update({ text: r.text.trim(), step_key: r.stepKey,
    run_type: r.runType, active: r.active !== false, period_ids: periodsOf(r) }).eq('id', id).select('id');
  if (error) return { ok: false, error: error.message };
  if (!took?.length) return { ok: false, error: 'The reminder was not saved. Nothing was changed.' };
  return done(r.active === false ? 'Saved. It is paused: no run shows it.' : 'Saved.');
}

/**
 * Remove a reminder. A tick already given on a run stays in that run's history; the run simply
 * stops asking for it. A delete the database refuses returns no error, so it is read back.
 */
export async function deleteReminder(id: string): Promise<Result> {
  const { sb, refused } = await editor();
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_reminders').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  const { data: still } = await sb.from('payroll_reminders').select('id').eq('id', id).maybeSingle();
  if (still) return { ok: false, error: 'The reminder was not removed. Nothing was changed.' };
  return done('Removed.');
}

/**
 * The pay periods a reminder can be put on: the runs open now and the calendar's periods ahead,
 * each with its kind and dates. Dates only; read for whoever may change reminders.
 */
export async function reminderPeriods(): Promise<{ ok: true; periods: { id: string; runType: string; startsOn: string; endsOn: string; open: boolean }[] } | { ok: false; error: string }> {
  const { sb, refused } = await editor();
  if (refused) return { ok: false, error: refused };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const [{ data: runs }, { data: ahead }] = await Promise.all([
    sb.from('payroll_runs').select('period_id').neq('status', 'closed'),
    sb.from('payroll_periods').select('id, run_type, starts_on, ends_on').gte('ends_on', today).order('starts_on').limit(40),
  ]);
  const openIds = new Set(((runs ?? []) as any[]).map((r) => r.period_id));
  const { data: openPeriods } = openIds.size
    ? await sb.from('payroll_periods').select('id, run_type, starts_on, ends_on').in('id', [...openIds]) : { data: [] as any[] };
  const all = new Map<string, any>();
  for (const p of [...(openPeriods ?? []), ...(ahead ?? [])]) all.set(p.id, p);
  return { ok: true, periods: [...all.values()]
    .sort((a, b) => String(a.starts_on).localeCompare(String(b.starts_on)) || String(a.run_type).localeCompare(String(b.run_type)))
    .map((p) => ({ id: p.id, runType: p.run_type, startsOn: p.starts_on, endsOn: p.ends_on, open: openIds.has(p.id) })) };
}
