import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { proposeTies, rmKey } from '@/lib/property-links';
import RmTieUp, { type RmRow } from './RmTieUp';
import PropertyList from './PropertyList';
import ManagedList from './ManagedList';
import StructureEditor, { type GroupRow, type PartRow } from './StructureEditor';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf, pickerChoices, statusOf } from '@/lib/property-foundation';
import { readAll } from '@/lib/supabase/read-all';
import { refusal } from '@/lib/permissions/server';
import { Page, PageHead } from '@/components/ui';

export const dynamic = 'force-dynamic';

/**
 * The one property list. Rent Manager is the source: every property in the portal is a Rent
 * Manager property, or a part under one, and takes Rent Manager's name. AppWork and Payroll
 * names are linked to portal properties below, and property limits trust only confirmed ties.
 *
 * Read with the signed-in person's own client; the redirect is so anyone who doesn't manage
 * permissions lands somewhere useful.
 */
export default async function Properties() {
  const sb = await supabaseServer();
  const { data: canManage, error } = await sb.rpc('can_manage_permissions');
  if (error || !canManage) redirect('/account');
  // "No longer managed" needs Edit on the property list itself, as the database's rule on properties does.
  const canEditList = !(await refusal(sb, 'insurance.lists.properties', 'edit'));
  const canEditGroups = !(await refusal(sb, 'insurance.lists.groups', 'edit'));
  const canTies = !(await refusal(sb, 'admin.permissions.ties', 'edit'));

  const [links, props, rm, f, groupRows, memberRows] = await Promise.all([
    sb.from('property_links').select('id, system, location_id, location_name, ext_id, ext_code, ext_name, property_id, status, proposed_how, seen_at, confirmed_at')
      .order('system').order('ext_name'),
    // Every column: where each property comes from (source) is read once its migration is in.
    sb.from('properties').select('*').order('name'),
    sb.from('rm_properties').select('location_id, property_id, location_name, short_name, name, is_property, gone_at')
      .order('location_name').order('name'),
    loadPropertyFoundation(sb, { tree: true }),
    // The editor's own rows: every group (active or not) and its direct members, as stored.
    sb.from('property_groups').select('id, name, kind, note').order('name'),
    readAll(() => sb.from('property_group_members').select('group_id, property_id').order('group_id').order('property_id')),
  ]);
  const membersOf = new Map<string, string[]>();
  for (const m of (memberRows.data ?? []) as any[]) membersOf.set(m.group_id, [...(membersOf.get(m.group_id) ?? []), m.property_id]);
  const groups: GroupRow[] = ((groupRows.data ?? []) as any[]).map((g) => ({ id: g.id, name: g.name,
    kind: g.kind === 'portfolio' ? 'portfolio' : 'group', note: g.note, members: membersOf.get(g.id) ?? [] }));
  const partRows: PartRow[] = f.properties.filter((n) => n.isPart).map((n) => ({
    id: n.id, name: n.name, label: n.label, parentId: n.parentId!, topId: n.topId, topName: n.topName, where: n.locationName ?? 'Not tied yet',
    streets: n.streets, tied: n.rmPropertyId != null, parts: f.properties.filter((x) => x.parentId === n.id).length }));

  const all = props.data ?? [];
  const rmRows = (rm.data ?? []) as RmRow[];
  const tops = all.filter((p: any) => !p.parent_property_id);
  // Parts can be tied too (a part Rent Manager keeps as its own property): every tie counts.
  const tiedKeys = new Set(all.filter((p: any) => p.rm_property_id != null)
    .map((p: any) => rmKey({ location_id: p.rm_location_id, property_id: p.rm_property_id })));
  const untiedTops = tops.filter((p: any) => p.rm_property_id == null);
  const ties = proposeTies(untiedTops as any, rmRows, tiedKeys);
  const free = rmRows.filter((r) => r.is_property && !r.gone_at && !tiedKeys.has(rmKey(r)));
  const rmByKey = new Map(rmRows.map((r) => [rmKey(r), r]));
  const gone = tops.filter((p: any) => p.rm_property_id != null && rmByKey.get(rmKey({ location_id: p.rm_location_id, property_id: p.rm_property_id }))?.gone_at)
    .map((p: any) => ({ id: p.id, name: p.name,
      where: rmByKey.get(rmKey({ location_id: p.rm_location_id, property_id: p.rm_property_id }))?.location_name ?? '' }));

  return (
    <Page template="list">
      <PageHead title="Properties"
        lede={<>Every property in the portal is a Rent Manager property, or a part under one, and uses its Rent Manager name.
          New ones appear by themselves. Link AppWork&rsquo;s and Payroll&rsquo;s own names for them below.</>} />
      <RmTieUp
        untied={ties.map((t) => ({ id: t.property.id, name: t.property.name, insurance: (t.property as any).source === 'insurance',
          guess: t.guess ? rmKey(t.guess) : null, how: t.how,
          parts: all.filter((p: any) => p.parent_property_id === t.property.id).length }))}
        free={free}
        waiting={untiedTops.length ? free.filter((r) => !ties.some((t) => t.guess && rmKey(t.guess) === rmKey(r))) : free}
        notProperty={rmRows.filter((r) => !r.is_property)}
        gone={gone}
        counts={{ tied: tops.length - untiedTops.length, total: tops.length, rmRead: rmRows.length }}
        parts={all.filter((p: any) => p.parent_property_id && p.rm_property_id == null)
          .map((p: any) => ({ id: p.id, name: p.name, under: all.find((x: any) => x.id === p.parent_property_id)?.name ?? '' }))}
      >
        {/* The names to confirm are work, so they come before the reference list of entries kept out. */}
        <PropertyList links={links.data ?? []} properties={all.filter((p: any) => p.active !== false) as any} />
        {/* Every property of every Rent Manager location: the morning read (lib/rm-properties.ts) asks Rent
            Manager for its locations, never a list kept here, and adds each real property it finds. */}
        <ManagedList canEdit={canEditList} canTies={canTies} rows={tops.filter((p: any) => p.source !== 'insurance').map((p: any) => ({
          id: p.id, name: p.name, status: statusOf(f, p.id), countsUnder: nodeOf(f, p.id)?.countsUnder ?? null, locationId: p.rm_location_id ?? null,
          parts: all.filter((x: any) => x.parent_property_id === p.id).length,
          where: (p.rm_location_id != null ? rmRows.find((r) => r.location_id === p.rm_location_id)?.location_name : null) ?? 'Not tied yet' }))
          .sort((a: any, b: any) => a.where.localeCompare(b.where) || a.name.localeCompare(b.name, undefined, { numeric: true }))}
          locations={[...new Set(rmRows.map((r) => r.location_name ?? `Location ${r.location_id}`))].sort()} />
        <StructureEditor groups={groups} parts={partRows} choices={pickerChoices(f, { inactive: true })}
          memberChoices={pickerChoices(f, { inactive: true }).filter((c) => statusOf(f, c.id) !== 'insurance_only')}
          canGroups={canEditGroups} canParts={canEditList} />
      </RmTieUp>
    </Page>
  );
}
