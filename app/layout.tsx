import './globals.css';
import { supabaseServer } from '@/lib/supabase/server';
import { signedIn } from '@/lib/supabase/who';
import { type RailPanels } from '@/components/Rail';
import Shell from '@/components/Shell';
import { ToastProvider } from '@/components/Toast';
import { SessionProvider } from '@/components/Session';
import AuthFragment from '@/components/AuthFragment';
import IdleGuard from '@/components/IdleGuard';
import LabelLinker from '@/components/LabelLinker';
import PressFeedback from '@/components/ui/PressFeedback';
import { MODULE_COLUMNS, type PortalModule } from '@/lib/modules';
import { myPermissions } from '@/lib/permissions/server';
import { modulePanels } from '@/lib/module-status';
import { openModules, tabModules } from '@/lib/access';

export const metadata = {
  title: 'Nova Management Portal',
  description: 'Insurance accruals and payroll runs for Nova Realty',
};

/**
 * Without this a phone assumes a desktop page and shows it zoomed out, which
 * is why the portal had to be opened in desktop mode to be usable at all.
 * `cover` lets the page run under the notch and the home bar, and the stylesheet
 * pads the parts that must clear them.
 */
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover' as const,
  themeColor: '#f7f5f1',
};
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const user = await signedIn(supabase);

  let profile: any = null;
  let allModules: PortalModule[] = [];
  let granted: string[] = [];
  let perms: Record<string, string> = {};
  let panels: RailPanels = {};

  if (user) {
    // Read together: none of the three waits on another.
    const [{ data: p }, { data: mods }, mine] = await Promise.all([
      supabase.from('profiles').select('full_name, email').eq('id', user.id).maybeSingle(),
      supabase.from('modules').select(MODULE_COLUMNS).eq('active', true).order('sort_order'),
      myPermissions(),
    ]);
    profile = p;
    allModules = (mods ?? []) as PortalModule[];
    perms = mine;
    // A module is open to someone who can see any page in it. If permissions can't be read,
    // nothing opens (the old role and module switch decide nothing any more).
    granted = tabModules(perms);

    /* Not waited for: the rail's status lines stream in beside the page (components/Rail), so
       neither a page nor the refresh after a save waits on every module's counts. Counted only for
       the modules they can open: the reviewer's Payroll tab holds no run to count. */
    panels = modulePanels(supabase, perms, openModules(perms)).catch(() => ({}));
  }

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&family=IBM+Plex+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <AuthFragment />
        <LabelLinker />
        {/* Every press shows it worked while the server answers, signed in or not. */}
        <PressFeedback />
        <SessionProvider value={user && profile ? {
          id: user.id, name: profile.full_name, email: profile.email,
          modules: granted, allModules, perms,
        } : null}>
        <ToastProvider>
          {user && <IdleGuard />}
          {user ? (
            <Shell panels={panels} name={profile?.full_name} email={profile?.email}>
              {children}
            </Shell>
          ) : (
            // Signed out, every page brings its own frame and its one <main> (AuthLayout,
            // Standalone); a second one around it was a nested landmark (SO-03).
            <>{children}</>
          )}
        </ToastProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
