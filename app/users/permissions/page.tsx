import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import PermissionEditor from './PermissionEditor';
import Jobs from './Jobs';
import WhoCan from './WhoCan';
import OurOwn from './OurOwn';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { exclusionsOf, pickerChoices, OUR_OWN } from '@/lib/property-foundation';
import { refusal } from '@/lib/permissions/server';
import { loadScopeChoices } from './scope-choices';
import { Page, PageHead, TabLinks } from '@/components/ui';

export const dynamic = 'force-dynamic';

/**
 * People and what each can see and do. Four tabs, and Roles beside them: By person (the list of
 * people beside the selected person: their role and a summary, then their access in sections of its
 * own: pages by module, the switches, the property limit, where they differ from the role, and the
 * history; changes are a draft until reviewed and applied), Who can see what (the reverse view: pick a
 * page, part or action, Pay and rates or the reviewer switch, and see everyone's level and why, read
 * only), Jobs, and The company's own. Roles is its own page
 * (/users/roles), reached from the same tabs.
 *
 * Everything here is read with the signed-in person's own client: the perm_*
 * policies already limit it to people who manage permissions. The redirect is
 * only so anyone else lands somewhere useful instead of on an empty page.
 */
export default async function Permissions({ searchParams }:
  { searchParams: Promise<{ p?: string; tab?: string }> }) {
  const { p, tab: rawTab } = await searchParams;
  const tab = rawTab === 'jobs' ? 'jobs' : rawTab === 'who' ? 'who' : rawTab === 'own' ? 'own' : 'people';
  const sb = await supabaseServer();
  const { data: canManage, error } = await sb.rpc('can_manage_permissions');
  if (error || !canManage) redirect('/account');

  // Property limits first, so the choices keep whatever a saved limit names (a property the picker would leave out).
  const scopesP = Promise.resolve(sb.from('perm_scope').select('profile_id, kind, ref'));
  const [{ data: { user } }, people, templates, grants, overrides, jobs, scopes, scopeChoices] = await Promise.all([
    sb.auth.getUser(),
    sb.from('profiles').select('id, full_name, email, active, perm_template, last_sign_in_at, time_card_reviewer').order('full_name'),
    sb.from('perm_templates').select('key, label, description, all_access, is_system, sort').order('sort'),
    sb.from('perm_template_grants').select('template_key, perm_key, level'),
    sb.from('perm_overrides').select('profile_id, perm_key, level, note, set_at'),
    sb.from('job_assignments').select('job_key, profile_id, external_name, external_email'),
    // Property limits, and what a limit can be made of (permissions part 4), the latter only where a limit is edited.
    scopesP,
    tab === 'people'
      ? scopesP.then((r: any) => loadScopeChoices(sb, (r.data ?? []).filter((x: any) => x.kind === 'property').map((x: any) => x.ref)))
      : null,
  ]);

  // Active people first, then anyone switched off, each alphabetical.
  const list = [...(people.data ?? [])].sort((a, b) =>
    Number(b.active) - Number(a.active) || a.full_name.localeCompare(b.full_name));
  const selected = list.find((x) => x.id === p) ?? list.find((x) => x.active) ?? list[0] ?? null;

  const { data: recent } = selected && tab === 'people'
    ? await sb.from('perm_audit').select('id, at, actor, what, perm_key, before, after')
        .eq('profile_id', selected.id).order('at', { ascending: false }).limit(8)
    : { data: [] };

  // The company's own (owner, Dec 15 2026): read only for its tab.
  const own = tab === 'own' ? await (async () => {
    const f = await loadPropertyFoundation(sb, { tree: true });
    return { canEdit: !(await refusal(sb, 'admin.permissions.ties', 'edit')), choices: pickerChoices(f, { inactive: true }),
      rows: exclusionsOf(f, OUR_OWN).map((e) => ({ key: `${e.property_id}|${e.rm_unit_id ?? ''}`, propertyId: e.property_id, label: e.label,
        rmUnitId: e.rm_unit_id, unitName: e.unit_name ?? null })) };
  })() : null;

  const tabs = [
    { href: `/users/permissions${selected ? `?p=${selected.id}` : ''}`, label: 'By person', key: 'people' },
    { href: '/users/permissions?tab=who', label: 'Who can see what', key: 'who' },
    { href: '/users/permissions?tab=jobs', label: 'Jobs', key: 'jobs' },
    { href: '/users/permissions?tab=own', label: 'The company’s own', key: 'own' },
    { href: '/users/roles', label: 'Roles', key: 'roles' },
  ];

  // Each tab is its own kind of page: a register beside a person, a list, a short form.
  return (
    <Page template={tab === 'people' ? 'beside' : tab === 'who' ? 'list' : 'form'}>
      <PageHead title="Permissions"
        lede="Each person starts from a role and can differ from it on any page. Changes are a draft until you review and apply them." />
      <TabLinks label="Permissions sections" current={tabs.find((t) => t.key === tab)!.href}
        items={tabs.map(({ href, label }) => ({ href, label }))} />
      {tab === 'own' && own ? (
        <OurOwn rows={own.rows} choices={own.choices} canEdit={own.canEdit} />
      ) : tab === 'jobs' ? (
        <Jobs jobs={(jobs.data ?? []) as any} people={list.filter((x: any) => x.active) as any} />
      ) : tab === 'who' ? (
        <WhoCan people={list as any} templates={(templates.data ?? []) as any} grants={(grants.data ?? []) as any}
          overrides={(overrides.data ?? []) as any} scopes={(scopes.data ?? []) as any} />
      ) : (
        <PermissionEditor
          meId={user?.id ?? ''}
          people={list as any}
          selectedId={selected?.id ?? null}
          templates={(templates.data ?? []) as any}
          grants={(grants.data ?? []) as any}
          overrides={(overrides.data ?? []) as any}
          recent={(recent ?? []) as any}
          scopes={(scopes.data ?? []) as any}
          scopeChoices={scopeChoices!}
          jobs={(jobs.data ?? []) as any}
        />
      )}
    </Page>
  );
}
