import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { Page, PageHead, TabLinks } from '@/components/ui';
import RolesEditor from './RolesEditor';

export const dynamic = 'force-dynamic';

/**
 * Roles: the saved sets of pages, parts, actions and Pay and rates that people start from (owner,
 * Nov 2026). The roles beside the selected one, which can be renamed, changed, copied or (if it was
 * made here) deleted. Changing a role changes everyone on it, so the people on it are listed before
 * any save.
 *
 * Read with the signed-in person's own client: the perm_* policies limit it to people who manage
 * permissions. The redirect is only so anyone else lands somewhere useful instead of on an empty page.
 */
export default async function Roles({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const { r } = await searchParams;
  const sb = await supabaseServer();
  const { data: canManage, error } = await sb.rpc('can_manage_permissions');
  if (error || !canManage) redirect('/account');

  const [templates, grants, people] = await Promise.all([
    sb.from('perm_templates').select('key, label, description, all_access, is_system, sort').order('sort').order('label'),
    sb.from('perm_template_grants').select('template_key, perm_key, level'),
    sb.from('profiles').select('id, full_name, perm_template, active').order('full_name'),
  ]);
  const roles = (templates.data ?? []) as any[];
  const selected = roles.find((x) => x.key === r) ?? roles[0] ?? null;

  const tabs = [
    { href: '/users/permissions', label: 'By person' },
    { href: '/users/permissions?tab=who', label: 'Who can see what' },
    { href: '/users/permissions?tab=jobs', label: 'Jobs' },
    { href: '/users/roles', label: 'Roles' },
  ];

  return (
    <Page template="beside">
      <PageHead title="Roles"
        lede="Each person starts from a role and can differ from it. Changing a role changes everyone on it; their own differences stay." />
      <TabLinks label="Permissions sections" current="/users/roles" items={tabs} />
      <RolesEditor roles={roles} grants={(grants.data ?? []) as any} people={(people.data ?? []) as any}
        selectedKey={selected?.key ?? null} />
    </Page>
  );
}
