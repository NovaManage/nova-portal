import { supabaseServer } from '@/lib/supabase/server';
import { insurancePart } from '@/lib/insurance-part';
import { readAll } from '@/lib/supabase/read-all';
import { insurancePropertyChoices } from '@/lib/insurance-properties';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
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
      <PolicyTable rows={part.policies as any} foundation={await loadPropertyFoundation(sb, { tree: true })}
        intro="You are limited to certain properties: each policy shows only your properties, and its premium is the share allocated to them."
        introShort="Only your properties, and their share of each premium." />
    </Page>
  );

  const [refs, foundation, list] = await Promise.all([
    Promise.all([
      sb.from('carriers').select('id, name').eq('active', true).order('name'),
      sb.from('policy_types').select('id, code, name, category').eq('active', true).order('sort_order').order('code'),
      sb.from('brokerages').select('id, name').eq('active', true).order('name'),
      sb.from('broker_contacts').select('id, name, brokerage_id').eq('active', true).order('name'),
      sb.from('entities').select('id, name').eq('active', true).order('name'),
    ]),
    loadPropertyFoundation(sb, { tree: true }),
    sb.from('v_policy_list').select('*').order('effective_date', { ascending: false }),
  ]);

  const [carriers, ptypes, brokerages, contacts, entities] = refs;
  // What Insurance may cover, for the new-policy picker: managed, Insurance-only and Nova's own (lib/insurance-properties).
  const properties = insurancePropertyChoices(foundation);
  const { data, error } = list;
  // The list view has no nested allocations, so bring the properties across in one extra query
  // rather than N. Read whole: PostgREST stops at 1,000 rows whatever .limit asks, and the rows past
  // it fell out of the property filter.
  const { data: allocRows } = await readAll(() => sb.from('policy_allocations_seen')
    .select('id, policy_id, premium, property_id, properties(name), entities(name)').order('id'));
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
      <PolicyTable rows={rows as any} foundation={foundation}
        error={error ? <Alert tone="stop" title="The policies could not be read.">{error.message}</Alert> : null}
        intro="Drafts are incomplete by design: they hold what the old sheet knew and nothing more, and generate no accruals until completed."
        introShort="Drafts accrue nothing until they are finished."
        action={<CanEdit key="action" area="insurance.policies">
          <Suspense fallback={<Button variant="primary" disabled>New policy</Button>}>
            <NewPolicyButton
              carriers={carriers.data ?? []} ptypes={ptypes.data ?? []}
              brokerages={brokerages.data ?? []} contacts={contacts.data ?? []}
              properties={properties} locations={foundation.locations} entities={entities.data ?? []} />
          </Suspense>
        </CanEdit>} />
    </Page>
  );
}
