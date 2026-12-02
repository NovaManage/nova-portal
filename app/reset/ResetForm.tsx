'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { emailPasswordReset } from '@/lib/actions';
import PasswordField, { passwordProblem } from '@/components/PasswordField';
import { AuthLayout, Alert, Button, Field, Skeleton } from '@/components/ui';
import { newPasswordWhy } from '@/lib/auth-words';

/**
 * Two jobs in one page: ask for a reset link when signed out, and set the new
 * password once the link has been followed (Supabase puts a recovery session in
 * place, which is what `ready` detects).
 *
 * Both halves say where they are. Arriving with no session used to show the
 * "ask for a link" form again with nothing to explain it, which reads as the
 * link having failed silently; `?ready=1` is set by the handover page once it
 * has a session, so the two cases can be told apart and the browser that threw
 * the session away can be named as the problem.
 */
export default function ResetForm() {
  const router = useRouter();
  const params = useSearchParams();
  const cameFromLink = params.get('ready') === '1';
  const linkSpent = params.get('used') === '1';

  const [ready, setReady] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  // A recovery link can also arrive straight here (tokens in the fragment), not only via ?ready=1.
  const [recovered, setRecovered] = useState(false);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sb = supabaseBrowser();
    /* If the check itself fails (a network blip, a storage lock that times out), the page must
       not wait on "One moment…" for good: it shows the form for a new link and says why. */
    sb.auth.getSession().then(({ data }) => {
      setReady(!!data.session);
      setWho(data.session?.user?.email ?? null);
      setChecking(false);
    }).catch(() => {
      setChecking(false);
      setMsg({ ok: false, text: 'We couldn’t check your link just now. Ask for a new one below, or reload the page in a minute.' });
    });
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovered(true);
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        setReady(true);
        setWho(session?.user?.email ?? null);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    // Sent from Nova's own address rather than Supabase's shared mailer, which
    // only delivers to Supabase team members and caps at a couple an hour.
    const r = await emailPasswordReset(email, window.location.origin);
    setBusy(false);
    setMsg({ ok: r.ok, text: r.ok ? (r as any).message : (r as any).error });
  }

  async function setPassword(e: React.FormEvent) {
    e.preventDefault();
    /* The button stays pressable so that pressing it is what explains the
       problem. A button that will not go down says nothing at all. */
    setTried(true);
    const problem = passwordProblem(pw);
    if (problem) { setMsg({ ok: false, text: problem }); return; }
    // Said at the top when pressed; the line under the field steps aside meanwhile (one message, not two).
    if (pw !== pw2) { setMsg({ ok: false, text: 'The two passwords do not match. Retype the second one.' }); return; }
    setBusy(true); setMsg(null);
    const { error } = await supabaseBrowser().auth.updateUser({ password: pw });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: newPasswordWhy(error) }); return; }
    setMsg({ ok: true, text: 'Password changed. Taking you in…' });
    setTimeout(() => { router.push('/'); router.refresh(); }, 900);
  }

  if (checking) return <ResetChecking />;

  return (
    <AuthLayout>
      <div className="n-auth-intro">
        <h1 className="n-h1">{ready ? 'Choose a new password' : 'Reset your password'}</h1>
        {!ready && <p>We’ll email you a link. It lasts an hour and works once.</p>}
        {/* "The link worked" only when a link brought them here; a signed-in person can open this page directly. */}
        {ready && who && <p>{(cameFromLink || recovered) && 'The link worked. '}You are setting the password for <strong>{who}</strong>.</p>}
      </div>

      {/* The link worked and then the session was gone: the browser it was opened in is not
          keeping cookies, usually a mail app's own window rather than Safari or Chrome. */}
      {!ready && cameFromLink && (
        <Alert tone="stop">The link was accepted, but this browser didn’t keep you signed in. That happens when a link
          opens inside an email or messaging app. Ask for a fresh link below, then open it in Safari or Chrome.</Alert>
      )}
      {!ready && linkSpent && (
        <Alert tone="stop">That link was already used, and each one works only once. Ask for a fresh one below; it’s good for an hour.</Alert>
      )}
      {msg && <Alert tone={msg.ok ? 'ok' : 'stop'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</Alert>}

      {ready ? (
        <form onSubmit={setPassword} className="n-stack">
          {/* Whose password this is, so a password manager saves the new one against the right address. */}
          {who && <input type="email" name="username" autoComplete="username" value={who} readOnly hidden />}
          <PasswordField label="New password" value={pw} onChange={setPw} autoFocus showRules flagUnmet={tried} />
          <PasswordField label="Type it again" value={pw2} onChange={setPw2} />
          {pw2 && pw !== pw2 && !msg && <p className="n-error-line" role="alert">The two passwords don’t match.</p>}
          <Button type="submit" variant="primary" size="lg" block busy={busy}>{busy ? 'Saving…' : 'Set new password'}</Button>
        </form>
      ) : (
        <form onSubmit={sendLink} className="n-stack">
          <Field label="Your email" htmlFor="reset-email" hint="The address you sign in with.">
            <input id="reset-email" className="n-input" type="email" autoComplete="username" value={email} required autoFocus
              onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" size="lg" block busy={busy}>{busy ? 'Sending…' : 'Email me a reset link'}</Button>
          <p className="n-auth-aside"><a href="/login">Back to sign in</a></p>
        </form>
      )}
    </AuthLayout>
  );
}

/** While the page finds out whether a reset link left a session: the door, holding its shape. */
export function ResetChecking() {
  return (
    <AuthLayout>
      <div className="n-auth-intro" role="status">
        <h1 className="n-h1">One moment…</h1>
      </div>
      <Skeleton lines={2} />
    </AuthLayout>
  );
}
