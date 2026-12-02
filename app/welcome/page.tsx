import { AuthLayout, LinkButton } from '@/components/ui';
import { supabaseServer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Welcome\u00a0· Nova' };

/** Confirmation used to end on a blank page. It now says what happened. */
export default async function Welcome() {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: profile } = user
    ? await sb.from('profiles').select('full_name').eq('id', user.id).maybeSingle()
    : { data: null };

  return (
    <AuthLayout>
      {user ? (
        <>
          <div className="n-auth-intro">
            <h1 className="n-h1">Your email is confirmed</h1>
            <p>You are signed in as <strong>{profile?.full_name ?? user.email}</strong>.</p>
          </div>
          <LinkButton href="/home" variant="primary" size="lg" block>Open the portal</LinkButton>
        </>
      ) : (
        <>
          <div className="n-auth-intro">
            <h1 className="n-h1">That link was already used</h1>
            <p>Confirmation links work once. If your email is confirmed, sign in. If not, ask whoever manages people to send a fresh invitation.</p>
          </div>
          <LinkButton href="/login" variant="primary" size="lg" block>Go to sign in</LinkButton>
        </>
      )}
    </AuthLayout>
  );
}
