import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import UserTable from './UserTable';
import { emailStatus } from '@/lib/actions';
import { redirect } from 'next/navigation';
import { INVITE_COLUMNS } from '@/lib/invite-columns';
import Link from 'next/link';
import { TEMPLATES } from '@/lib/permissions/templates';
import { loadScopeChoices } from './permissions/scope-choices';
import { portalUrl } from '@/lib/payroll-notify';
import type { Planner } from './InviteAccess';
import { Alert, Footnote, Page } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Users() {
  const sb = await supabaseServer();

  const { data: { user } } = await sb.auth.getUser();
  const perms = await myPermissions();
  // Who has an account is People (View). Everyone else has /account.
  if (!holds(perms, 'admin.people', 'view')) redirect('/account');

  const { data: users } = await sb.from('v_users')
    .select('*').order('created_at');

  // Never the join link's token: it alone lets someone create the account, so it reaches only
  // the person who may hand the link out, through inviteLink() (security review C3, Nov 2026).
  /* A read the database refuses (a column the signed-in session isn't granted) returns no rows and an
     error. It used to be read as "nobody invited", so Reid's invitation vanished from the list on live
     (Nov 25 2026, signup_invites.time_card_reviewer had no grant). Now the page says it. */
  const { data: invites, error: invitesErr } = await sb.from('signup_invites')
    .select(INVITE_COLUMNS).is('claimed_at', null).is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false });

  const mail = await emailStatus();
  const canPermissions = holds(perms, 'admin.permissions', 'view');

  // Each person's role, how many settings they have of their own, and the time-card reviewer switch:
  // their real access, set on Permissions. Only people who can open Permissions can read the roles,
  // so only they see the column.
  const access = new Map<string, { template: string | null; own: number; reviewer: boolean }>();
  // Role names for the invitations list: the built-in ones by default, the saved names where readable.
  const roleLabels: Record<string, string> = Object.fromEntries(TEMPLATES.map((t) => [t.key, t.label]));
  if (canPermissions) {
    const [{ data: profs }, { data: tpls }, { data: own }] = await Promise.all([
      sb.from('profiles').select('id, perm_template, time_card_reviewer'),
      sb.from('perm_templates').select('key, label'),
      sb.from('perm_overrides').select('profile_id'),
    ]);
    for (const t of tpls ?? []) roleLabels[t.key] = t.label;
    const count = new Map<string, number>();
    for (const o of own ?? []) count.set(o.profile_id, (count.get(o.profile_id) ?? 0) + 1);
    for (const p of profs ?? []) access.set(p.id, { template: roleLabels[p.perm_template] ?? null, own: count.get(p.id) ?? 0,
      reviewer: !!p.time_card_reviewer });
  }

  /* Someone who manages permissions sets a person's access on the invitation itself (ADM-10): the
     role, each page and part, Pay and rates, the property limit and the time-card reviewer switch,
     applied when they accept. */
  const { data: manages } = await sb.rpc('can_manage_permissions');
  let planner: Planner | null = null;
  if (manages && holds(perms, 'admin.invite', 'allow')) {
    const [{ data: tpls }, { data: grants }, scopeChoices] = await Promise.all([
      sb.from('perm_templates').select('key, label, description, all_access').order('sort'),
      sb.from('perm_template_grants').select('template_key, perm_key, level'),
      loadScopeChoices(sb),
    ]);
    planner = { templates: (tpls ?? []) as any, grants: (grants ?? []) as any, scopeChoices };
  }

  const active = (users ?? []).filter((u: any) => u.active).length;

  return (
    <Page template="list">
      {invitesErr && (
        <Alert tone="stop" title="Open invitations could not be loaded">
          The invitations are still there, but this page could not read them ({invitesErr.message}). Tell an
          administrator; until it is fixed, people you invite will not show here as waiting.
        </Alert>
      )}
      <UserTable users={(users ?? []).map((u: any) => ({ ...u, access: access.get(u.id) ?? null })) as any}
        invites={(invites ?? []) as any}
        title={`${active} ${active === 1 ? 'person' : 'people'} with access`}
        lede={<>Accounts are by invitation only. What each person can see and do is set on{' '}
          {/* The full stop kept with the link: alone, it fell to a line of its own. */}
          <span className="n-nowrap">{canPermissions ? <Link href="/users/permissions">Permissions</Link> : <>Permissions</>}.</span></>}
        canEdit={holds(perms, 'admin.people', 'edit')}
        canInvite={holds(perms, 'admin.invite', 'allow')}
        canDeactivate={holds(perms, 'admin.people', 'edit') && holds(perms, 'admin.deactivate', 'allow')}
        canPermissions={canPermissions}
        meId={user?.id ?? ''} mail={mail}
        roleLabels={roleLabels} planner={planner} portal={portalUrl()} />

      <Footnote>
        Nobody can create an account without an invitation, so the portal address is safe to share. Accounts are never
        deleted: removing access keeps the person&rsquo;s name on everything they recorded, which is the point of the change log.
      </Footnote>
    </Page>
  );
}
