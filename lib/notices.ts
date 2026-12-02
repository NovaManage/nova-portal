/**
 * How loudly a notice is asking to be dealt with, counted in business days.
 *
 * A fortnight's warning is enough to start and useless on its own: what gets a
 * cancellation answered is being told again as the date closes in. So there is
 * a ladder — 14, 7, 3, 2, 1, the day itself, then every day it is late — and
 * every rung is counted in days the office is actually open. Fourteen days over
 * Thanksgiving week is not fourteen days of work.
 *
 * Pure, so the Overview (server), the policy panel (client) and the nightly
 * digest all say the same thing about the same notice.
 */

import { todayNY } from '@/lib/dates';

export const NOTICE_LABEL: Record<string, string> = {
  cancellation:          'Cancellation',
  non_renewal:           'Non-renewal',
  lender_letter:         'Lender letter',
  audit:                 'Audit',
  reservation_of_rights: 'Reservation of rights',
};

/* ------------------------------------------------------------ the calendar */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const parse = (s: string) => new Date(`${s}T00:00:00Z`);

/** The nth given weekday of a month, e.g. the 3rd Monday of January. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month, 1));
  const shift = (weekday - first.getUTCDay() + 7) % 7;
  return iso(new Date(Date.UTC(year, month, 1 + shift + (n - 1) * 7)));
}

/** The last given weekday of a month — Memorial Day. */
function lastWeekday(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month + 1, 0));
  const shift = (last.getUTCDay() - weekday + 7) % 7;
  return iso(new Date(Date.UTC(year, month + 1, 0 - shift)));
}

/** A fixed-date holiday as it is observed: Saturday back to Friday, Sunday on to Monday. */
function observed(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month, day));
  const dow = d.getUTCDay();
  if (dow === 6) d.setUTCDate(d.getUTCDate() - 1);
  if (dow === 0) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}

const holidayCache = new Map<number, Set<string>>();

/**
 * The eleven US federal holidays, as observed.
 *
 * Nova's office keeps them, so they are not business days. Computed rather
 * than listed, so nobody has to remember to extend a table in January.
 */
export function federalHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const days = new Set<string>([
    observed(year, 0, 1),                  // New Year's Day
    nthWeekday(year, 0, 1, 3),             // Martin Luther King Jr. Day
    nthWeekday(year, 1, 1, 3),             // Washington's Birthday
    lastWeekday(year, 4, 1),               // Memorial Day
    observed(year, 5, 19),                 // Juneteenth
    observed(year, 6, 4),                  // Independence Day
    nthWeekday(year, 8, 1, 1),             // Labor Day
    nthWeekday(year, 9, 1, 2),             // Columbus Day
    observed(year, 10, 11),                // Veterans Day
    nthWeekday(year, 10, 4, 4),            // Thanksgiving
    observed(year, 11, 25),                // Christmas Day
  ]);
  holidayCache.set(year, days);
  return days;
}

export function isBusinessDay(day: string): boolean {
  const d = parse(day);
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !federalHolidays(d.getUTCFullYear()).has(day);
}

/** The last business day on or before a date. */
export function businessDayOnOrBefore(day: string): string {
  let d = day;
  for (let i = 0; i < 14 && !isBusinessDay(d); i++) {
    const back = parse(d);
    back.setUTCDate(back.getUTCDate() - 1);
    d = iso(back);
  }
  return d;
}

/**
 * Business days from one date to another: how many working days are left.
 *
 * Counted forward from the day after `from` up to and including `to`, so a
 * deadline today is 0 and a deadline tomorrow — if tomorrow is a working day —
 * is 1. Negative once the date has passed, counting the working days since.
 */
export function businessDaysBetween(from: string, to: string): number {
  if (from === to) return 0;
  const forward = from < to;
  let count = 0;
  const cursor = parse(from);
  const target = parse(to);
  // A year of slack is far more than any notice deadline; it stops a bad date
  // from spinning here forever.
  for (let i = 0; i < 500; i++) {
    cursor.setUTCDate(cursor.getUTCDate() + (forward ? 1 : -1));
    if (isBusinessDay(iso(cursor))) count++;
    if (cursor.getTime() === target.getTime()) break;
  }
  return forward ? count : -count;
}

/**
 * The date a notice is actually worked to.
 *
 * A carrier that grants more time has moved the deadline; counting down to the
 * original would nag about a date nobody is working to any more. The one it
 * replaced stays on the record and on the screen.
 */
export const noticeDeadline = (n: {
  deadline_date?: string | null; extended_to?: string | null;
}) => n.extended_to ?? n.deadline_date ?? null;

const today = () => todayNY();

/** Calendar days, for anything that is genuinely a calendar question. */
export function daysUntil(day: string, from = today()): number {
  return Math.round((parse(day).getTime() - parse(from).getTime()) / 86400000);
}

/* -------------------------------------------------------------- the ladder */

/** Where a notice sits against its deadline. */
export type NoticeLevel =
  | 'overdue'   // the date has passed and it is still open
  | 'final'     // three business days or fewer, including the day itself
  | 'soon'      // inside the fortnight
  | 'ahead'     // known about, not yet pressing
  | 'undated';  // no deadline recorded, so nothing to count down to

export type Urgency = {
  level: NoticeLevel;
  /** Business days until the deadline; negative once it has passed. */
  days: number | null;
  /** The deadline as it is worked to — pulled back off a weekend or holiday. */
  effective: string | null;
  /** "3 business days left", "due today", "2 business days late". */
  phrase: string;
  chip: 'stop' | 'warn' | 'info' | 'mute';
};

/** The first rung: a fortnight of working days. */
export const SOON_DAYS = 14;
/** From here it is said in red. */
export const FINAL_DAYS = 3;
/** The rungs a nudge goes out on, in business days before the deadline. */
export const LADDER = [14, 7, 3, 2, 1, 0];

const plural = (n: number) => `${n} business day${n === 1 ? '' : 's'}`;

export function noticeUrgency(deadline: string | null | undefined): Urgency {
  if (!deadline) {
    return { level: 'undated', days: null, effective: null,
             phrase: 'no date set', chip: 'info' };
  }
  /* A deadline on a Saturday is worked to on the Friday: the office is not
     open on the day itself, and finding out on Monday is finding out late. */
  const effective = businessDayOnOrBefore(deadline);
  const days = businessDaysBetween(today(), effective);

  if (days < 0) {
    return { level: 'overdue', days, effective,
             phrase: `${plural(Math.abs(days))} late`, chip: 'stop' };
  }
  if (days === 0) return { level: 'final', days, effective,
                           phrase: 'due today', chip: 'stop' };
  if (days === 1) return { level: 'final', days, effective,
                           phrase: 'due tomorrow', chip: 'stop' };
  if (days <= FINAL_DAYS) {
    return { level: 'final', days, effective, phrase: `${plural(days)} left`, chip: 'stop' };
  }
  if (days <= SOON_DAYS) {
    return { level: 'soon', days, effective, phrase: `${plural(days)} left`, chip: 'warn' };
  }
  return { level: 'ahead', days, effective, phrase: `${plural(days)} left`, chip: 'info' };
}

/**
 * Which rung of the ladder today is, if any.
 *
 * A notice is nudged on the marks and then every working day it is late. The
 * key is what the digest records as sent, so the same rung is never sent
 * twice: the marks by their number, lateness by the day it went out.
 */
export function nudgeMark(u: Urgency, on = today()): string | null {
  if (u.days == null) return null;
  if (u.days < 0) return `late:${on}`;
  return LADDER.includes(u.days) ? `d${u.days}` : null;
}

/** How the rung reads in the digest. */
export function markHeading(u: Urgency): string {
  if (u.days == null) return 'No deadline recorded';
  if (u.days < 0) return 'Overdue';
  if (u.days === 0) return 'Due today';
  if (u.days === 1) return 'Due tomorrow';
  return `${plural(u.days)} left`;
}

/** True while a notice belongs in the Overview band. */
export const isPressing = (u: Urgency) =>
  u.level === 'overdue' || u.level === 'final' || u.level === 'soon';

/** Loudest first: latest overdue, then the nearest deadline. */
export const byUrgency = (a: Urgency, b: Urgency) =>
  (a.days ?? 9999) - (b.days ?? 9999);
