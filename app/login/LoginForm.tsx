'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import PasswordField from '@/components/PasswordField';
import { AuthLayout, AuthNote, Alert, Button, Field } from '@/components/ui';
import { stampActivity } from '@/components/IdleGuard';
import { signInWhy, linkErrorText } from '@/lib/auth-words';
import { IDLE_MINUTES, safeNext } from '@/lib/idle';

/** The front door: Direction A's sign-in (components/ui AuthLayout). The page around it names the tab. */

function greeting(h: number) {
  if (h < 5) return 'Working late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hello, setHello] = useState('Welcome');
  const [next, setNext] = useState('/');

  useEffect(() => {
    // The hour is the reader's, not the server's, so it is only known here.
    setHello(greeting(new Date().getHours()));

    const q = new URLSearchParams(window.location.search);
    setNext(safeNext(q.get('next')));
    if (q.get('idle') === '1') {
      setNotice(`You were signed out after ${IDLE_MINUTES} minutes without activity, to keep the portal safe. `
        + 'Sign in again to pick up where you left off.');
    }

    // Supabase puts auth errors in the fragment, which the server never sees.
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const hashError = hash.get('error_description') ?? hash.get('error');
    if (hashError) {
      setErr(hash.get('error_code') === 'otp_expired'
        ? 'That link has already been used or has expired. If you know your password, sign in below; if not, choose “Forgot your password?” for a new link.'
        : linkErrorText(hashError));
    }
    if (hashError || q.has('idle')) {
      const keep = q.get('next') ? `?next=${encodeURIComponent(q.get('next')!)}` : '';
      history.replaceState(null, '', window.location.pathname + keep);
    }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const res = await supabaseBrowser().auth.signInWithPassword({ email, password: pw });
    if (res.error) { setBusy(false); setErr(signInWhy(res.error)); return; }
    // A fresh session starts its idle clock now, not from whatever came before.
    stampActivity();
    router.push(next); router.refresh();
  }

  return (
    <AuthLayout>
      <div className="n-auth-intro">
        <h1 className="n-h1">Sign in</h1>
        <p>{hello}. Use your Nova work email.</p>
      </div>
      {/* Information, not a problem: nothing went wrong, the portal did what it says it does. */}
      {notice && <Alert tone="info" role="status">{notice}</Alert>}
      {err && <Alert tone="stop">{err}</Alert>}
      <form onSubmit={submit} className="n-stack">
        <Field label="Email" htmlFor="login-email">
          <input id="login-email" className="n-input" type="email" value={email} autoComplete="username"
            placeholder="you@novamanage.com" autoFocus onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <PasswordField label="Password" value={pw} onChange={setPw} autoComplete="current-password" />
        <p className="n-auth-aside end"><a href="/reset">Forgot your password?</a></p>
        <Button type="submit" variant="primary" size="lg" block busy={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <AuthNote>
        Accounts are by invitation; ask whoever manages people for a link. For your security, you are signed out
        after {IDLE_MINUTES} minutes without activity.
      </AuthNote>
    </AuthLayout>
  );
}
