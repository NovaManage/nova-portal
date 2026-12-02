'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { AuthLayout, Alert, Button, Field, LinkButton } from '@/components/ui';
import PasswordField, { passwordProblem } from '@/components/PasswordField';
import { createInvitedUser } from '@/lib/actions';

export default function JoinForm({ token, invite }: {
  token: string; invite: { email: string; full_name: string | null; valid: boolean } | null;
}) {
  const router = useRouter();
  const [name, setName] = useState(invite?.full_name ?? '');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    const problem = passwordProblem(pw);
    if (problem) { setErr(problem); return; }
    // Pressing the button is what explains the problem, so a mismatch is said at the top; the
    // line under the field steps aside while it is, so one problem never shows as two messages.
    if (pw !== pw2) { setErr('The two passwords do not match. Retype the second one.'); return; }
    setBusy(true); setErr(null);

    // Created server-side and already confirmed, so Supabase sends nothing.
    const made = await createInvitedUser(token, pw, name);
    if (!made.ok) { setBusy(false); setErr((made as any).error); return; }

    const { error } = await supabaseBrowser().auth.signInWithPassword({
      email: invite!.email, password: pw,
    });
    if (error) {
      // The button stays busy until the redirect: pressing it again would spend the used invitation.
      // Not a failure: the account exists, only the automatic sign-in didn't take.
      setNotice('Your account is set up. Taking you to sign in with your new password…');
      setTimeout(() => router.push('/login'), 1500);
      return;
    }
    setBusy(false);
    router.push('/'); router.refresh();
  }

  return (
    <AuthLayout>
      {!invite || !invite.valid ? (
        <>
          <div className="n-auth-intro">
            <h1 className="n-h1">This invitation isn’t valid</h1>
            <p>It may have expired, been used already, or been withdrawn. If you have already set up your account,
              sign in. If not, ask whoever invited you to send a new link.</p>
          </div>
          <LinkButton href="/login" variant="primary" size="lg" block>Go to sign in</LinkButton>
          <p className="n-auth-aside">Forgot the password you chose? <a href="/reset">Reset it</a></p>
        </>
      ) : (
        <>
          <div className="n-auth-intro">
            <h1 className="n-h1">Set up your account</h1>
            <p>Invitation for <strong>{invite.email}</strong></p>
          </div>
          {notice && <Alert tone="ok" role="status">{notice}</Alert>}
          {err && <Alert tone="stop">{err}</Alert>}
          <form onSubmit={submit} className="n-stack">
            {/* The address the account is for, so a password manager saves the new password against it. */}
            <input type="email" name="username" autoComplete="username" value={invite.email} readOnly hidden />
            <Field label="Your name" htmlFor="join-name">
              <input id="join-name" className="n-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <PasswordField label="Choose a password" value={pw} onChange={setPw} showRules flagUnmet={tried} />
            <PasswordField label="Type it again" value={pw2} onChange={setPw2} />
            {pw2 && pw !== pw2 && !err && <p className="n-error-line" role="alert">The two passwords don’t match.</p>}
            <Button type="submit" variant="primary" size="lg" block busy={busy}>{busy ? 'Creating your account…' : 'Create my account'}</Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
