import { redirect } from 'next/navigation';
import { holds, myPermissions } from '@/lib/permissions/server';
import { isReviewer, landingFor, moduleOpen, reviewsAsOffice } from '@/lib/access';
import { signedIn } from '@/lib/supabase/who';

/**
 * A module's layout, or a page, sends away someone who can't open it. Row level
 * security is what protects the data; this spares them a page of empty panels.
 * A layout is not re-run on every request, so it is not the guard for anything read
 * with the service-role client: those check their own permission.
 *
 * If permissions can't be read (my_permissions returns nothing), nothing opens: the old module
 * switch decides nothing any more.
 */
export async function requireModule(sb: any, module: string): Promise<void> {
  // From the session's signed token (lib/supabase/who), not a call to the sign-in service: a module's
  // layout runs on every page in it, and the database decides every permission from the same token.
  if (!(await signedIn(sb))) redirect('/login');
  const perms = await myPermissions();
  if (!Object.keys(perms).length) redirect('/account');
  if (!moduleOpen(perms, module)) redirect(landingFor(perms));
}

/**
 * Who may open the time-card review pages, which read with the service-role client and
 * so must check for themselves:
 *   - a time-card reviewer (the switch on their profile, owner Nov 2026) sees only the runs sent
 *     to their own email, whatever else they can open;
 *   - the office (Pay runs › Hours and time cards, and Accept the reviewer's answers) sees every run's.
 * Neither depends on Pay and rates: these pages only ever show reviewerView. An account that has
 * been switched off sees nothing. Returns null when they may not, after which the page sends them away.
 */
export async function reviewAccess(sb: any, admin: any): Promise<{ office: boolean; email: string | null } | null> {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect('/login');
  const [{ data: me }, perms] = await Promise.all([
    admin.from('profiles').select('email, active').eq('id', user.id).maybeSingle(),
    myPermissions(),
  ]);
  if (!me || me.active === false) return null;
  const office = reviewsAsOffice(perms);
  if (!office && !isReviewer(perms)) return null;
  return { office, email: (me.email ?? user.email ?? null) as string | null };
}

/** Somewhere to go that is not the page that just refused (so there is never a loop). */
export async function elsewhere(sb: any, from: string): Promise<never> {
  const to = landingFor(await myPermissions());
  redirect(to === from || to.startsWith('/review') ? '/account' : to);
}
