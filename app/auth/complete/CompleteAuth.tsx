'use client';

import { useEffect, useState } from 'react';
import { AuthLayout, Alert, LinkButton } from '@/components/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { linkWhy, linkErrorText } from '@/lib/auth-words';

/**
 * Where every auth link lands.
 *
 * Supabase returns a session one of two ways. A flow that began in this browser
 * comes back as `?code=` and is exchanged with the stored verifier. A link
 * minted on the server — a recovery link from generateLink — has no verifier to
 * pair with, so Supabase returns the tokens in the URL **fragment** instead.
 *
 * A fragment is never sent to the server, which is why the server-side callback
 * saw an empty request and reported a missing code while the session was
 * sitting right there in the address bar. This runs in the browser, so it can
 * read both.
 */
export default function CompleteAuth() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [cta, setCta] = useState<{ href: string; label: string }>(
    { href: '/reset', label: 'Request a new link' });

  useEffect(() => {
    const sb = supabaseBrowser();
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const next = params.get('next')
      ?? (hash.get('type') === 'recovery' ? '/reset' : '/welcome');

    const hashError = hash.get('error_description') ?? hash.get('error');
    if (hashError) {
      setError(hash.get('error_code') === 'otp_expired'
        ? 'That link has already been used or has expired.'
        : linkErrorText(hashError));
      return;
    }

    const access_token = hash.get('access_token');
    const refresh_token = hash.get('refresh_token');
    const code = params.get('code');

    (async () => {
      if (access_token && refresh_token) {
        const { error } = await sb.auth.setSession({ access_token, refresh_token });
        if (error) { setError(linkWhy(error)); return; }
      } else if (code) {
        const { error } = await sb.auth.exchangeCodeForSession(code);
        if (error) {
          // A verifier only exists in the browser that began the flow. An old
          // confirmation link opened elsewhere lands here, and the answer is
          // simply to sign in — not to reset anything.
          const stale = /verifier|expired|invalid/i.test(error.message);
          setError(stale
            ? 'This link cannot be used here — it was opened in a different browser, or it '
              + 'has already been used. Your account is fine; just sign in.'
            : error.message);
          setCta(stale
            ? { href: '/login', label: 'Go to sign in' }
            : { href: '/reset', label: 'Request a new link' });
          return;
        }
      } else {
        setError('That link is incomplete. Request a new one.');
        return;
      }
      // Drop the tokens out of the address bar before moving on.
      history.replaceState(null, '', window.location.pathname);
      /* Say that a session was handed over, so the reset page can tell "the
         link failed" apart from "this browser threw the session away". */
      router.replace(next.startsWith('/reset')
        ? `${next}${next.includes('?') ? '&' : '?'}ready=1` : next);
      router.refresh();
    })();
  }, [params, router]);

  if (!error) return <SigningIn />;
  return (
    <AuthLayout>
      <div className="n-auth-intro"><h1 className="n-h1">That link didn’t work</h1></div>
      <Alert tone="stop">{error}</Alert>
      <LinkButton href={cta.href} variant="primary" size="lg" block>{cta.label}</LinkButton>
    </AuthLayout>
  );
}

/** The door while a link's session is being handed over (also the server's fallback, so it is never blank). */
export function SigningIn() {
  return (
    <AuthLayout>
      <div className="n-auth-intro" role="status">
        <h1 className="n-h1">Signing you in…</h1>
        <p>This takes a moment.</p>
      </div>
    </AuthLayout>
  );
}
