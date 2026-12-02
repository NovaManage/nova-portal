/**
 * Whether the database scheduler's calls are getting through, said in one line.
 *
 * For four days in October every scheduled call was answered 401 and the portal
 * showed nothing: pg_cron only records that its SQL ran, and pg_net drops the
 * answer after a few hours. public.cron_calls now keeps a row per call with the
 * status it came back with (see scripts/sql/2026-11-03-cron-call-log.sql), and
 * this turns the two rows worth reading into the line the payroll pages carry.
 *
 * Said the same way wherever it appears, like the time-card freshness line it
 * sits beside.
 */

import { nyWhen } from '@/lib/payroll-freshness';

/** One row of public.cron_calls, as the pages read it. */
export type CronCall = {
  path: string;
  called_at: string;
  status_code: number | null;
  error_msg: string | null;
};

/**
 * The two calls the line is worked out from: the newest one whose answer is
 * known, and the newest one that got through. Anything newer than `last` is
 * still in flight — pg_net answers after the call, so the freshest row has no
 * status yet and says nothing either way.
 */
export type SchedulerLook = {
  last: CronCall | null;
  lastOk: CronCall | null;
};

/**
 * Longer than this since the last answer and the scheduler itself has stopped.
 * The watcher calls every two minutes, so half an hour leaves room for a deploy
 * without crying wolf.
 */
export const SILENT_MINUTES = 30;

export type SchedulerHealth = {
  /** Amber: the scheduler is not doing its work, whatever the reason. */
  bad: boolean;
  /** "The scheduler’s calls have been refused since Thu 5:15 PM" — no full stop. */
  label: string;
  /** What is therefore not happening. */
  warning: string | null;
  /** The next thing to look at. Admins only: nobody else can act on it. */
  fix: string | null;
};

const got = (c: CronCall | null) => c != null && c.status_code != null && c.status_code >= 200 && c.status_code < 300;

/**
 * What the portal said, in the portal's own words. The status code and pg_net's
 * message are never shown: a 307 means the name has moved, and that is what the
 * line says.
 */
function describe(c: CronCall): { verb: string; fix: string } {
  const s = c.status_code;
  if (s === 401 || s === 403) {
    return { verb: 'refused', fix: 'The token the scheduler sends is not being accepted; it needs checking.' };
  }
  if (s != null && s >= 300 && s < 400) {
    return { verb: 'redirected',
      fix: 'The portal is answering somewhere else, and the scheduler has to call its new name: a redirect drops the token.' };
  }
  if (s === 404) {
    return { verb: 'sent somewhere the portal does not answer', fix: 'The scheduler is calling a path this portal does not have.' };
  }
  if (s != null && s >= 500) {
    return { verb: 'failing', fix: 'The portal is answering with an error of its own.' };
  }
  if (s == null) {
    return { verb: 'going unanswered', fix: 'The calls are not reaching the portal at all.' };
  }
  return { verb: 'not getting through', fix: 'The portal is answering the scheduler with something other than success.' };
}

/** What is not happening while the scheduler is not getting through. */
const IDLE = 'no morning time-card list, no exception notices, '
  + 'and the figures here are only as new as the last pull by hand.';

export function schedulerHealth({ last, lastOk }: SchedulerLook, now: Date = new Date()): SchedulerHealth {
  if (!last) {
    return { bad: false, label: 'No call from the scheduler has been answered yet', warning: null, fix: null };
  }

  if (got(last)) {
    const minutes = (now.getTime() - Date.parse(last.called_at)) / 60000;
    const label = `The scheduler was last answered ${nyWhen(last.called_at)}`;
    return minutes > SILENT_MINUTES
      ? { bad: true, label, warning: `It has asked the portal for nothing since then — ${IDLE}`,
          fix: 'The scheduler itself has stopped calling; it needs a look.' }
      : { bad: false, label, warning: null, fix: null };
  }

  const { verb, fix } = describe(last);
  return {
    bad: true,
    label: lastOk
      ? `The scheduler’s calls have been ${verb} since ${nyWhen(lastOk.called_at)}`
      : `The scheduler’s calls are being ${verb}, and none has got through`,
    warning: `Nothing is running on its own — ${IDLE}`,
    fix,
  };
}

/** One row of the log in a word, for the admin's list. Never pg_net's own words. */
export function callResult(c: CronCall & { settled_at?: string | null }): string {
  if (!c.settled_at) return 'waiting for the answer';
  if (got(c)) return 'answered';
  if (c.status_code == null && c.error_msg == null) return 'answer no longer known';
  return describe(c).verb;
}
