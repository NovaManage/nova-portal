/**
 * Who is signed in, from the session's own signed token.
 *
 * `auth.getUser()` asks Supabase's sign-in service on every call, and the middleware, the root
 * layout and every refusal() each asked again for every page, refresh, server action and link
 * prefetch: about 10,000 calls a day, one more wait in front of every page. The tokens are signed
 * with the project's own asymmetric key (ES256), so `getClaims()` checks the signature and expiry
 * here, with the key fetched once and kept by the server. That is exactly what the database checks
 * before row level security decides anything (auth.uid() is read from the same token), so nothing
 * that was refused before is let through: whoever this says is signed in, the database already
 * treats as signed in, and every permission is still decided there.
 *
 * If the token cannot be checked here (the key could not be fetched, a token signed some other way),
 * it falls back to asking the sign-in service, as before. Server only.
 */
/** `session`: the sign-in session the token belongs to (one per browser). */
export type SignedIn = { id: string; email: string | null; session: string | null };

export async function signedIn(sb: any): Promise<SignedIn | null> {
  try {
    const { data, error } = await sb.auth.getClaims();
    const c = data?.claims;
    if (!error && c?.sub) return { id: String(c.sub), email: c.email ? String(c.email) : null, session: c.session_id ? String(c.session_id) : null };
    // No session at all is an answer, not a failure: nobody is signed in.
    if (!error && !c) return null;
  } catch { /* checked by the sign-in service below */ }
  const { data: { user } } = await sb.auth.getUser();
  return user ? { id: user.id, email: user.email ?? null, session: null } : null;
}
