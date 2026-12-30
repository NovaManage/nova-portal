import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { IDLE_COOKIE, IDLE_COOKIE_MAX_AGE, IDLE_MS, safeNext } from '@/lib/idle';
import { BROKER_HOME, brokerOnly, landingFor, pageOpen, reviewerOnly, type Perms } from '@/lib/access';
import { signedIn } from '@/lib/supabase/who';

export async function middleware(req: NextRequest) {
  /* A scheduled job arrives with no session, and this guard used to send it to
     the login page: the reminder endpoint answered every cron request with a
     redirect and never ran. It carries its own guard — CRON_SECRET — so it is
     let through here, before any session is looked up. */
  if (req.nextUrl.pathname.startsWith('/api/cron/')) return NextResponse.next();

  /* Report delivery is called by outside jobs with no session. It checks its own
     bearer token, REPORT_SEND_SECRET, so it is let through the same way. */
  if (req.nextUrl.pathname === '/api/reports/send') return NextResponse.next();

  /* Telebroad's webhooks arrive with no session and carry their own key, TELEBROAD_WEBHOOK_SECRET. */
  if (req.nextUrl.pathname === '/api/webhooks/telebroad') return NextResponse.next();

  /* AppWork's order webhook (Compliance › Violations and Section 8) likewise: its key is APPWORK_WEBHOOK_SECRET. */
  if (req.nextUrl.pathname === '/api/webhooks/appwork') return NextResponse.next();

  /* The company website reads unit numbers held back or pending from here, with no session: public on
     purpose, and it answers only what lib/leasing-website-core.ts lets out. */
  if (req.nextUrl.pathname === '/api/website/availability') return NextResponse.next();

  const res = NextResponse.next({ request: { headers: req.headers } });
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
  const path = req.nextUrl.pathname;

  // Supabase falls back to the project's Site URL when a redirect target is not
  // on the allow-list, which drops the auth code on the site root where nothing
  // handles it. Catch it wherever it lands and route it to the handler.
  const code = req.nextUrl.searchParams.get('code');
  if (code && !path.startsWith('/auth/')) {
    const to = new URL('/auth/complete', req.url);
    req.nextUrl.searchParams.forEach((v, k) => to.searchParams.set(k, v));
    return NextResponse.redirect(to);
  }

  /* Checked from the session's signed token (lib/supabase/who), not by asking the sign-in service:
     this runs for every page, refresh, action and prefetch. It still refreshes an expired session. */
  const user = await signedIn(supabase);

  // An invitation and a password reset are both followed while signed out, and so is
  // the payroll approval link: The approver has no account here, the token is the permission.
  const isPublic = path.startsWith('/login')
    || path.startsWith('/join')
    || path.startsWith('/reset')
    || path.startsWith('/approve')
    || path.startsWith('/welcome')
    || path.startsWith('/auth/');

  /* Signed out: any activity stamp left behind belongs to the last session, and
     would sign the next one out the moment it began. */
  if (!user && req.cookies.get(IDLE_COOKIE)) res.cookies.delete(IDLE_COOKIE);

  /* Signed in but idle past the limit — the tab was closed, or the computer
     slept, so the page's own timer never got to act. End the session here
     before anything renders. The callback paths are left alone: they are
     mid-way through a fresh sign-in. */
  if (user && !path.startsWith('/auth/')) {
    const seen = Number(req.cookies.get(IDLE_COOKIE)?.value);
    if (seen > 0 && Date.now() - seen > IDLE_MS) {
      // Local scope: this browser's session only, not their phone's.
      await supabase.auth.signOut({ scope: 'local' });
      const to = new URL('/login', req.url);
      to.searchParams.set('idle', '1');
      if (!isPublic && req.method === 'GET') to.searchParams.set('next', path + req.nextUrl.search);
      const out = NextResponse.redirect(to);
      for (const c of res.cookies.getAll()) out.cookies.set(c);
      out.cookies.delete(IDLE_COOKIE);
      return out;
    }
    /* Only a page someone opened counts as activity. Background fetches,
       prefetches and refreshes do not, or a page that polls would keep an
       empty desk signed in forever; the page itself stamps clicks and keys. */
    const opened = req.headers.get('sec-fetch-mode') === 'navigate' || !seen;
    if (opened) {
      res.cookies.set(IDLE_COOKIE, String(Date.now()), {
        path: '/', sameSite: 'lax', maxAge: IDLE_COOKIE_MAX_AGE,
        secure: req.nextUrl.protocol === 'https:',
      });
    }
  }

  if (!user && !isPublic) {
    const to = new URL('/login', req.url);
    if (req.method === 'GET' && path !== '/') to.searchParams.set('next', path + req.nextUrl.search);
    return NextResponse.redirect(to);
  }
  if (user && path.startsWith('/login')) {
    return NextResponse.redirect(new URL(safeNext(req.nextUrl.searchParams.get('next')), req.url));
  }

  if (user && !isPublic && !path.startsWith('/api/')) {
    // What this person holds (key → none/view/edit/allow), read at most every few seconds (below).
    const perms: Perms = await permsFor(supabase, user);
    const go = (to: string) => {
      const out = NextResponse.redirect(new URL(to, req.url));
      for (const c of res.cookies.getAll()) out.cookies.set(c);
      return out;
    };

    if (!Object.keys(perms).length) {
      /* Permissions couldn't be read: open nothing but their account (fails closed). The old
         role no longer decides anything (owner, Nov 2026). */
      if (req.method === 'GET' && !path.startsWith('/account')) return go('/account');
    } else if (reviewerOnly(perms)) {
      /* Someone whose only access is the time-card reviewer switch is let into the review pages
         and their own account, nothing else. With any page, they open pages as anyone does. */
      if (!path.startsWith('/review') && !path.startsWith('/account')) return go('/review');
    } else if (brokerOnly(perms)) {
      /* An outside broker opens their units and their account, nothing else: no Home (owner, Dec 30 2026). */
      if (req.method === 'GET' && !path.startsWith(BROKER_HOME) && !path.startsWith('/account')) return go(BROKER_HOME);
    } else if (req.method === 'GET' && !pageOpen(perms, path)) {
      /* A page whose area they can't see. Only page loads are turned away here: a
         server action posts to the page it came from and checks its own permission. */
      const to = landingFor(perms, path);
      if (to !== path) return go(to);
    }
  }
  return res;
}

/**
 * What someone holds, for choosing where a page load goes: kept a few seconds per signed-in session.
 *
 * Every page opened prefetches each link it shows (about twenty), and every prefetch, page, refresh
 * and server action came through here with a permission read of its own. These reads only decide
 * redirects: each page and action checks its own permission in the database before it reads
 * anything, and that is never cached. So a few seconds' memory costs nothing but a change of
 * someone's access taking up to ten seconds to move their menus' redirects. An empty read (it
 * failed) is never kept: it fails closed this once and is read again next time.
 */
const PERMS_MS = 10_000;
const permsSeen = new Map<string, { at: number; perms: Perms }>();
async function permsFor(supabase: any, user: { id: string; session: string | null }): Promise<Perms> {
  const key = `${user.id}:${user.session ?? ''}`;
  const kept = permsSeen.get(key);
  if (kept && Date.now() - kept.at < PERMS_MS) return kept.perms;
  const { data: rows, error } = await supabase.rpc('my_permissions');
  const perms: Perms = error || !rows ? {}
    : Object.fromEntries((rows as Array<{ key: string; level: string }>).map((r) => [r.key, r.level]));
  if (Object.keys(perms).length) {
    if (permsSeen.size > 500) permsSeen.clear();
    permsSeen.set(key, { at: Date.now(), perms });
  } else permsSeen.delete(key);
  return perms;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|webp)$).*)'],
};
