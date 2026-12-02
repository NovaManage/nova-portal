import { dtf } from '@/lib/dates';
/**
 * The wire to Fingercheck (owner, Nov 23 2026).
 *
 * Processing the payroll in Fingercheck does not pay the direct deposits by itself: Nova sends
 * Fingercheck a wire for them, usually the day after the payroll is processed. It is Step 12 of the
 * run (the last before closing), ticked off by hand. From the business day after processing, until it is ticked, the notice
 * list is emailed twice a day: in the morning and again in the afternoon, every business day.
 *
 * Pure: the guide and the payroll watcher both read the same days and times from here.
 * Dates are New York business days (Monday to Friday); banks do not send wires at the weekend.
 */

/**
 * The step began on this day. A run processed before it had its wire sent the old way: the step
 * is passed as before its time, and nobody is emailed about it.
 */
export const WIRE_STEP_FROM = '2026-11-23';

/**
 * Whether Nova sends the wire at all (owner, Nov 24 2026: "we no longer send the wire to Fingercheck,
 * they will be auto drafting our account, but we might need it in the future"). A Payroll setup
 * setting, `wire_step` in payroll_settings: 'on' turns the step back on. Off — and unset — the step is
 * skipped on every run, the reminders set on it are off, and no wire email goes out.
 */
export const WIRE_SETTING = 'wire_step';
export const wireStepOn = (value: string | null | undefined) => String(value ?? '').trim() === 'on';
export const WIRE_OFF_TEXT = 'Off: Fingercheck drafts Nova’s account for the direct deposits, so no wire is sent. Turn it back on at Payroll setup › Reminders on pay runs.';

/** The tick that says the wire was sent (guide state `checklist.wire_sent`). */
export const WIRE_KEY = 'wire_sent';

/** New York hours the reminder goes out: 9:00 AM and 2:00 PM. */
export const WIRE_SLOTS = [{ key: 'am', hour: 9, label: '9:00 AM' }, { key: 'pm', hour: 14, label: '2:00 PM' }] as const;

const NY = 'America/New_York';
const isoDay = (d: Date) => dtf('en-CA', { timeZone: NY }).format(d);
const nyHour = (d: Date) => Number(dtf('en-US', { timeZone: NY, hour: 'numeric', hourCycle: 'h23' }).format(d));
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The next business day after a day ("2026-11-20", a Friday → "2026-11-23", the Monday). */
export function nextBusinessDay(day: string): string {
  let d = addDays(day, 1);
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1);
  return d;
}

/**
 * The New York day the payroll was processed in Fingercheck: when someone pressed "I've
 * processed it", or else when the portal first found the processed checks. Null before either.
 */
export function processedOn(state: any, checksIn: boolean): string | null {
  const at = state?.processed?.at ?? (checksIn ? state?.checksNotified ?? null : null);
  return at ? isoDay(new Date(at)) : null;
}

/** The day the wire is due: the business day after processing. */
export const wireDueOn = (processed: string | null) => (processed ? nextBusinessDay(processed) : null);

/**
 * The reminder that should have gone out by `now`, if any: the latest of today's two times that
 * has passed, on a business day from the due day on. A time missed (the scheduler was down) is not
 * sent late once the next one has come: one email per time, never two at once.
 */
export function wireReminderDue(dueOn: string | null, now: Date): { day: string; slot: 'am' | 'pm'; event: string } | null {
  if (!dueOn) return null;
  const today = isoDay(now);
  if (today < dueOn || weekday(today) === 0 || weekday(today) === 6) return null;
  const h = nyHour(now);
  const slot = [...WIRE_SLOTS].reverse().find((s) => h >= s.hour);
  if (!slot) return null;
  return { day: today, slot: slot.key, event: `wire:${today}:${slot.key}` };
}

/**
 * Whether a standing reminder is on a run: on chosen runs only (its pay periods), or else on every
 * run of its kind (regular, commission, or both). Pure.
 */
export function reminderOnRun(r: { run_type?: string | null; period_ids?: string[] | null },
  run: { run_type?: string | null; period_id?: string | null }): boolean {
  if (r.period_ids && r.period_ids.length) return Boolean(run.period_id && r.period_ids.includes(run.period_id));
  return r.run_type === 'both' || r.run_type === run.run_type;
}
