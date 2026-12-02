/**
 * Where an auth session has to be taken when Supabase leaves it on the wrong
 * page.
 *
 * A recovery link is minted with `redirectTo` pointing at /auth/complete, but
 * Supabase only honours a redirect that is on the project's allow-list; any
 * other one is dropped and the person is sent to the project's Site URL — here,
 * the sign-in page — with the tokens in the URL fragment. A fragment never
 * reaches the server, so middleware cannot see it and the receiving page does
 * not know it is holding a live session.
 *
 * Kept apart from the component so the decision can be tested.
 */
export function authFragmentTarget(hash: string, pathname: string): string | null {
  if (!hash || pathname.startsWith('/auth/')) return null;

  const p = new URLSearchParams(hash.replace(/^#/, ''));
  /* An error in the fragment is already said in plain words by the page that
     receives it. Only a usable session needs moving. */
  if (!p.get('access_token') || !p.get('refresh_token')) return null;

  const next = p.get('type') === 'recovery' ? '/reset' : '/welcome';
  return `/auth/complete?next=${encodeURIComponent(next)}${hash.startsWith('#') ? hash : `#${hash}`}`;
}
