/**
 * An error in words a person can act on (owner, Dec 8 2026: "fix the raw database errors in the toasts").
 *
 * Server actions across the portal hand back what the database or a service said when something fails
 * ("duplicate key value violates unique constraint …", "JWT expired", "fetch failed"). That text means
 * nothing to the person who pressed the button. Every failure the portal shows goes through here (the
 * toast, components/Toast; the run's problem lines), so a technical message is said as what happened and
 * what to do. A message the portal wrote itself is left exactly as it is.
 */

type Rule = { test: RegExp; say: string };

const RULES: Rule[] = [
  { test: /duplicate key value|unique constraint|23505/i,
    say: 'That is already saved: there is a record like it. Refresh the page to see it.' },
  { test: /foreign key constraint|violates foreign key|23503|is still referenced/i,
    say: 'That is tied to something that has changed or been removed. Refresh the page and try again.' },
  { test: /not-null constraint|null value in column|23502/i,
    say: 'Something needed is missing. Fill in every field the form asks for and try again.' },
  { test: /check constraint|23514/i,
    say: 'One of the values is not allowed here. Check what you entered and try again.' },
  { test: /row-level security|permission denied|42501|insufficient_privilege|not authori[sz]ed/i,
    say: 'You don’t have permission to change this. Ask an admin to give you access on Permissions.' },
  { test: /JWT expired|invalid JWT|refresh token|Auth session missing|not signed in|session.*expired/i,
    say: 'Your sign-in has expired. Sign in again, then try once more.' },
  { test: /JSON object requested, multiple \(or no\) rows|PGRST116|no rows returned|Results contain 0 rows/i,
    say: 'That record was not found. It may have been changed or removed: refresh the page.' },
  { test: /invalid input syntax|value too long|out of range|22P02|22001|22003|22007|22008/i,
    say: 'One of the values is not in the right form (a date, a number, or text that is too long). Check it and try again.' },
  { test: /deadlock|could not serialize|statement timeout|canceling statement|lock timeout|40001|40P01|57014/i,
    say: 'The database was busy and stopped before it finished. Nothing was half-saved: try again in a moment.' },
  { test: /fetch failed|Failed to fetch|NetworkError|network request failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|socket hang up|timed? ?out/i,
    say: 'The portal could not reach the server. Check your connection and try again in a minute.' },
  { test: /An error occurred in the Server Components render|Server Action|digest:|Unexpected token|is not a function|Cannot read propert|undefined is not/i,
    say: 'Something went wrong on the server, so nothing was saved. Try again; if it keeps happening, tell whoever looks after the portal what you pressed.' },
  { test: /relation ".*" does not exist|column ".*" does not exist|function .* does not exist|42P01|42703|42883|schema cache/i,
    say: 'The portal’s database is missing something this needs: a recent update may not be finished. Tell whoever looks after the portal.' },
];

/** True when the text reads like a database's or a library's own words rather than the portal's. */
export function isTechnical(text: string | null | undefined): boolean {
  return RULES.some((r) => r.test.test(String(text ?? '')));
}

/**
 * The message to show. `what` says what was being done ("Saving the reminder") so the plain words can lead
 * with it; a message the portal wrote itself comes back as it was.
 */
export function plainError(text: string | null | undefined, what?: string): string {
  const raw = String(text ?? '').trim();
  if (!raw) return what ? `${what} did not work. Try again.` : 'That did not work. Try again.';
  const rule = RULES.find((r) => r.test.test(raw));
  if (!rule) return raw;
  return what ? `${what} did not work. ${rule.say}` : rule.say;
}
