'use client';

import { useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/client';
import { AuthLayout, Alert, Button, LinkButton } from '@/components/ui';

export default function ResetHandoff({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function go() {
    setBusy(true); setErr(null);
    const { data, error } = await supabaseBrowser().rpc('claim_reset_link', { t: token });
    if (error || !data) {
      setBusy(false);
      setErr('This link has already been used, or it is more than an hour old.');
      return;
    }
    window.location.href = data as string;
  }

  return (
    <AuthLayout>
      <div className="n-auth-intro">
        <h1 className="n-h1">Reset your password</h1>
        {!err && <p>Press the button to go on. The link is used only at that point, so a mail scanner can’t use it up before you get here.</p>}
      </div>
      {err ? (
        <>
          <Alert tone="stop">{err}</Alert>
          {/* Opening it a second time is the common way to land here, and the first opening may well
              have signed this browser in, in which case the password can still be set without a new
              link. The reset page changes nobody's password but the signed-in person's own. */}
          <p className="n-sub">If you opened it once already in this browser, you may still be able to choose your password. If not, the next page lets you ask for a fresh one.</p>
          <LinkButton href="/reset?used=1" variant="primary" size="lg" block>Choose my password, or get a new link</LinkButton>
        </>
      ) : (
        <Button variant="primary" size="lg" block busy={busy} onClick={go}>{busy ? 'One moment…' : 'Continue to set my password'}</Button>
      )}
    </AuthLayout>
  );
}
