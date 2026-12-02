import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

/**
 * Where every Supabase email link lands: confirmation, password recovery and
 * invitations all come back here with a one-time code.
 *
 * Without this route the link dropped the visitor on a page that did nothing
 * with the code — a blank screen and no session, which is exactly what it
 * looked like from the outside.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const type = url.searchParams.get('type');
  const authError = url.searchParams.get('error_description') ?? url.searchParams.get('error');

  // Recovery lands on the reset screen; everything else on a confirmation page.
  const destination = type === 'recovery' ? '/reset' : '/welcome';
  const res = NextResponse.redirect(new URL(destination, url.origin));

  if (authError) {
    return NextResponse.redirect(
      new URL(`/login?problem=${encodeURIComponent(authError)}`, url.origin));
  }
  if (!code) {
    // No code in the query means the tokens are in the fragment, which the
    // server cannot see. Hand over to the browser.
    const to = new URL('/auth/complete', url.origin);
    url.searchParams.forEach((v, k) => to.searchParams.set(k, v));
    return NextResponse.redirect(to);
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value, options } of list) res.cookies.set(name, value, options);
        },
      },
    }
  );

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(
      new URL(`/login?problem=${encodeURIComponent(error.message)}`, url.origin));
  }

  return res;
}
