import { dayWords } from '@/lib/dates';
import { dtf } from '@/lib/dates';
/**
 * How fresh a run's Fingercheck data is. Said the same way on the run, the
 * exceptions page and the reviewer's page, and the same 24 hours hold back
 * Sending the list: the reviewer is never sent one built from old punches.
 */

const NY = 'America/New_York';
export const STALE_HOURS = 24;

const dayOf = (d: Date) => dtf('en-CA', { timeZone: NY }).format(d);

/** "Tue 4:31 PM", in New York. */
export function nyWhen(at: string | Date) {
  const d = new Date(at);
  const wd = d.toLocaleDateString('en-US', { timeZone: NY, weekday: 'short' });
  const t = d.toLocaleTimeString('en-US', { timeZone: NY, hour: 'numeric', minute: '2-digit' });
  return `${wd} ${t}`;
}

export function freshness(at: string | null | undefined, now: Date = new Date()) {
  if (!at) return null;
  const d = new Date(at);
  const hours = (now.getTime() - d.getTime()) / 3600000;
  const yesterday = dayOf(new Date(now.getTime() - 86400000));
  const from = dayOf(d) === yesterday ? 'yesterday'
    : dayWords(dayOf(d), { weekday: true });
  const old = hours > STALE_HOURS;
  return {
    label: `Time cards as of ${nyWhen(d)}`,
    old,
    hours,
    /** The amber line, without the Refresh part. */
    warning: old ? `Data is from ${from}; the next pull is at 7:00 AM` : null,
    /** Why sending is held back. */
    blocked: old ? `The time cards are from ${nyWhen(d)}, more than ${STALE_HOURS} hours ago. Refresh them first, or wait for the 7:00 AM pull.` : null,
  };
}
