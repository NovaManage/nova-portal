/**
 * What the morning Collections Performance run tells the Overseer (owner, Dec 2026). The old
 * Claude-built dashboard emailed when something needed a look; the portal now does it itself,
 * after its own morning run, and says nothing on a clean day.
 *
 * Told when:
 *  - the morning run failed on its last try (the schedule calls twice; the first failure is
 *    retried an hour later, so only the second one is worth an email), or
 *  - the run found problems (always said, every day they remain), or lines to check or left
 *    out that were not already in the day before's run (said once, not every morning).
 *
 * Pure: the route reads the runs and sends; this only decides and words it.
 */
import { fmtDate } from '@/components/ui/format';

export type DashIssues = { problems: string[]; investigate: string[]; left_out: string[] };
export type DashNotice = { send: boolean; subject: string; heading: string; intro: string; groups: { title: string; lines: string[] }[] };

const NONE: DashIssues = { problems: [], investigate: [], left_out: [] };
const clean = (i: Partial<DashIssues> | null | undefined): DashIssues =>
  ({ problems: [...(i?.problems ?? [])], investigate: [...(i?.investigate ?? [])], left_out: [...(i?.left_out ?? [])] });

/** 2026-12-08 as 12/8, for a subject line. */
const md = (day: string) => { const [, m, d] = day.split('-'); return `${Number(m)}/${Number(d)}`; };

/** Who a line is about: the text before its first ": " (lib/collections-dashboard words every line so). */
export const lineKey = (line: string) => { const i = line.indexOf(': '); return i < 0 ? line : line.slice(0, i); };

export function describeDashboardRun(r: {
  asOf: string;
  ok: boolean;
  /** The run's error, when it failed. */
  error?: string | null;
  /** True when this failure is the morning's last try (an earlier try for the same day already failed). */
  lastTry?: boolean;
  issues?: Partial<DashIssues> | null;
  /** The previous finished day's issues, so a line already reported isn't sent again. */
  before?: Partial<DashIssues> | null;
}): DashNotice {
  const day = fmtDate(r.asOf, { weekday: true });
  const subject = `Collections Performance – ${md(r.asOf)} needs a look`;
  if (!r.ok) {
    return {
      send: Boolean(r.lastTry), subject,
      heading: 'The morning run did not finish',
      intro: `The portal could not work out the figures for ${day} from Rent Manager, on either of this morning's tries. `
        + 'The page goes on showing the last good day until a run finishes; Refresh now tries again.',
      groups: [{ title: 'What went wrong', lines: [String(r.error ?? 'No reason was given.')] }],
    };
  }
  const now = clean(r.issues), was = clean(r.before ?? NONE);
  // A line is "already reported" when the same tenant or property was flagged the day before, not
  // when the whole line matches: a left-out line ends with the tenant's balance, which moves with
  // every payment or late fee, and would otherwise be sent again each morning it changed.
  const fresh = (a: string[], b: string[]) => { const seen = new Set(b.map(lineKey)); return a.filter((l) => !seen.has(lineKey(l))); };
  const groups = [
    { title: 'Problems', lines: now.problems },
    { title: 'To check', lines: fresh(now.investigate, was.investigate) },
    { title: 'Left out', lines: fresh(now.left_out, was.left_out) },
  ].filter((g) => g.lines.length);
  return {
    send: groups.length > 0, subject,
    heading: `${day} needs a look`,
    intro: `The figures for ${day} were worked out and are on the page. The run found the following.`,
    groups,
  };
}
