import { supabaseServer } from '@/lib/supabase/server';
import { insurancePart } from '@/lib/insurance-part';
import PolicyTable from './PolicyTable';
import { Suspense } from 'react';
import { NewPolicyButton } from './PolicyDialogs';
import CanEdit from '@/components/CanEdit';
import { Alert, Page, Button } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Policies() {
  const sb = await supabaseServer();
  /* Someone limited to certain properties sees their part of each policy, read only (lib/insurance-part). */
  const part = await insurancePart(sb, 'insurance.policies');
  if (part) return (
    <Page template="list">
      <PolicyTable rows={part.policies as any} groups={[]} parentOf={{}}
        intro="You are limited to certain properties: each policy shows only your properties, and its premium is the share allocated to them."
        introShort="Only your properties, and their share of each premium." />
    </Page>
  );

  const [refs, list] = await Promise.all([
    Promise.all([
      sb.from('carriers').select('id, name').eq('active', true).order('name'),
      sb.from('policy_types').select('id, code, name, category').eq('active', true).order('sort_order').order('code'),
      sb.from('brokerages').select('id, name').eq('active', true).order('name'),
      sb.from('broker_contacts').select('id, name, brokerage_id').eq('active', true).order('name'),
      sb.from('properties').select('id, name, unit_count, parent_property_id').eq('active', true).order('name'),
      sb.from('property_groups')
        .select('name, property_group_members(properties(name))')
        .eq('active', true).order('name'),
    ]),
    sb.from('v_policy_list').select('*').order('effective_date', { ascending: false }),
  ]);

  const [carriers, ptypes, brokerages, contacts, properties, groupRows] = refs;

  // A sub-property rolls up to its Rent Manager parent, so filtering by the
  // parent should find the policies written on its associations.
  const propById = new Map((properties.data ?? []).map((p: any) => [p.id, p.name]));
  const parentOf: Record<string, string> = {};
  for (const p of properties.data ?? []) {
    const parent = p.parent_property_id ? propById.get(p.parent_property_id) : null;
    if (parent) parentOf[p.name] = parent as string;
  }
  const groups = (groupRows.data ?? []).map((g: any) => ({
    name: g.name,
    members: (g.property_group_members ?? [])
      .map((m: any) => m.properties?.name).filter(Boolean),
  }));
  const { data, error } = list;
  // The list view has no nested allocations, so bring the property names across
  // in one extra query rather than N.
  // An explicit ceiling: PostgREST caps a request at 1000 rows by default and
  // truncating this would quietly drop properties out of the filter.
  const { data: allocRows } = await sb.from('policy_allocations_seen')
    .select('policy_id, premium, properties(name), entities(name)')
    .limit(20000);
  const byPolicy = new Map<string, any[]>();
  for (const a of allocRows ?? []) {
    if (!byPolicy.has(a.policy_id)) byPolicy.set(a.policy_id, []);
    byPolicy.get(a.policy_id)!.push(a);
  }
  const rows = (data ?? []).map((p: any) => ({
    ...p, policy_allocations: byPolicy.get(p.id) ?? [],
  }));

  return (
    <Page template="list">
      <PolicyTable rows={rows as any} groups={groups} parentOf={parentOf}
        error={error ? <Alert tone="stop" title="The policies could not be read.">{error.message}</Alert> : null}
        intro="Drafts are incomplete by design: they hold what the old sheet knew and nothing more, and generate no accruals until completed."
        introShort="Drafts accrue nothing until they are finished."
        action={<CanEdit key="action" area="insurance.policies">
          <Suspense fallback={<Button variant="primary" disabled>New policy</Button>}>
            <NewPolicyButton
              carriers={carriers.data ?? []} ptypes={ptypes.data ?? []}
              brokerages={brokerages.data ?? []} contacts={contacts.data ?? []}
              properties={properties.data ?? []} />
          </Suspense>
        </CanEdit>} />
    </Page>
  );
}
