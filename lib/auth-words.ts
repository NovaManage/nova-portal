/**
 * Supabase Auth's own messages, said in words that tell someone what to do.
 *
 * The raw ones are written for whoever wrote the code: "Invalid login
 * credentials" on the sign-in page reads like the account is broken, when it
 * means the email and password do not match and the way out is the reset link
 * underneath. Anything not listed here is passed through rather than hidden —
 * a message nobody has seen before is still better than a shrug.
 */

type AuthErrorish = { code?: string; status?: number; message?: string } | null | undefined;

const has = (m: string, re: RegExp) => re.test(m);

/** Why a sign-in was refused. */
export function signInWhy(e: AuthErrorish): string {
  const code = e?.code ?? '';
  const m = String(e?.message ?? '');

  if (code === 'invalid_credentials' || has(m, /invalid login credentials/i)) {
    return 'That email and password do not go together. Check for a stray capital or '
      + 'space, or set a new password with the link below.';
  }
  if (code === 'email_not_confirmed' || has(m, /email not confirmed/i)) {
    return 'This address has not been confirmed yet. Ask an administrator to send the '
      + 'invitation again.';
  }
  if (code === 'user_banned') {
    return 'This account has been turned off. Ask an administrator.';
  }
  if (code === 'over_request_rate_limit' || e?.status === 429) {
    return 'Too many attempts in a row. Wait a minute, then try once more.';
  }
  return m || 'Something went wrong signing in. Try again.';
}

/**
 * Why a link could not be used. Mail programs break a long link across lines
 * and some of them re-encode it, and the tokens arrive half there — which
 * Supabase reports as a malformed JWT.
 */
export function linkWhy(e: AuthErrorish): string {
  const m = String(e?.message ?? '');
  if (has(m, /jwt|malformed|invalid claim|invalid token/i)) {
    return 'That link could not be read in full — email programs sometimes break a long '
      + 'link across two lines. Ask for a new one and open it in one piece.';
  }
  if (has(m, /expired|already used/i)) {
    return 'That link has already been used, or it has expired. Ask for a new one.';
  }
  return m || 'That link could not be used. Ask for a new one.';
}

/** Why a new password was refused. */
export function newPasswordWhy(e: AuthErrorish): string {
  const code = e?.code ?? '';
  const m = String(e?.message ?? '');

  if (code === 'same_password' || has(m, /different from the old password/i)) {
    return 'That is the password you already have. Choose a different one.';
  }
  if (code === 'weak_password' || has(m, /at least one character of each|password should/i)) {
    return 'That password does not meet the requirements below. A symbol has to be one '
      + 'of ! ? @ # $ % & * - + = . — a space or an accented letter does not count.';
  }
  if (code === 'over_request_rate_limit' || e?.status === 429) {
    return 'Too many attempts in a row. Wait a minute, then try once more.';
  }
  /* The recovery session is what the emailed link puts in place; without it
     there is nothing to change the password of. */
  if (code === 'session_not_found' || has(m, /auth session missing|session.*not found|jwt/i)
    || e?.status === 401) {
    return 'The link you came in on has expired. Ask for a new one and use it straight '
      + 'away — they last an hour.';
  }
  return m || 'The password could not be changed. Try again.';
}

/**
 * The words Supabase put in a link's #error_description, made readable. The value comes from
 * URLSearchParams, which has already decoded it once; decoding it again threw a URIError on any
 * "%" in the message ("100%25 used" arrives as "100% used") and took the whole sign-in page down.
 * So only "+" becomes a space, and if the text still looks percent-encoded it is decoded only
 * when that succeeds.
 */
export function linkErrorText(raw: string): string {
  const spaced = raw.replace(/\+/g, ' ');
  if (!/%[0-9A-Fa-f]{2}/.test(spaced)) return spaced;
  try { return decodeURIComponent(spaced); } catch { return spaced; }
}
