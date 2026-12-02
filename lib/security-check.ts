/**
 * The weekly security check (owner, Nov 2026): what the database's private.security_check() found,
 * said in words for the email and for Home. Pure, so npm run test:security-check can check the
 * wording without sending anything (scripts/sql/2026-12-01-security-check-weekly.sql holds the rules).
 */
import { dayWords, todayNY } from '@/lib/dates';

export type RuleResult = { rule: number; title: string; ok: boolean; detail: string | null };
export type CheckRun = { ok: boolean; ran_at: string; results: RuleResult[] };

/** The New York day of a moment, in words: "Nov 23". */
export const ranOn = (iso: string) => dayWords(todayNY(new Date(iso)));

/**
 * The email's subject and lines. A run that read no rules at all is a failure, never a pass: an
 * empty answer must not read as "all clear".
 */
export function describeRun(run: CheckRun): { ok: boolean; subject: string; heading: string; lines: string[] } {
  const total = run.results.length;
  const failed = run.results.filter((r) => !r.ok);
  if (total === 0) {
    return { ok: false, subject: 'Security check: no rules were checked', heading: 'The security check checked nothing',
      lines: ['The database returned no rules, so nothing was checked. Run scripts/sql/check-security.sql by hand.'] };
  }
  if (run.ok && failed.length === 0) {
    return { ok: true, subject: `All ${total} security checks pass`, heading: `All ${total} security checks pass`,
      lines: [`The weekly check on ${ranOn(run.ran_at)} found nothing wrong.`] };
  }
  const n = failed.length;
  return {
    ok: false,
    subject: `Security check: ${n} of ${total} rule${total === 1 ? '' : 's'} failed`,
    heading: `${n} security check${n === 1 ? '' : 's'} failed`,
    lines: failed.map((r) => `Rule ${r.rule}, ${r.title}: ${r.detail ?? 'it failed without saying what it found.'}`),
  };
}

/** Home's warning, from the last run (public.security_check_status), or null when it passed. */
export function homeWarning(last: { ran_at: string; ok: boolean; failed: RuleResult[] } | null): { title: string; lines: string[] } | null {
  if (!last || last.ok) return null;
  const n = last.failed.length;
  if (n === 0) return { title: `The weekly security check on ${ranOn(last.ran_at)} checked nothing`,
    lines: ['Run scripts/sql/check-security.sql by hand to see why.'] };
  return {
    title: `The weekly security check on ${ranOn(last.ran_at)} found ${n === 1 ? 'a problem' : `${n} problems`}`,
    lines: last.failed.map((r) => `Rule ${r.rule}, ${r.title}: ${r.detail ?? 'it failed without saying what it found.'}`),
  };
}
