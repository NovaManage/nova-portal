import { supabaseServer } from '@/lib/supabase/server';
import ClaimsView from './ClaimsView';
import { Page } from '@/components/ui';
import { myPermissions } from '@/lib/permissions/server';
import { stripClaim } from '@/lib/permissions/redact';
import { tableReader } from '@/lib/permissions/pay-reader';
import { insurancePropertyChoices } from '@/lib/insurance-properties';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export const dynamic = 'force-dynamic';

export default async function Claims() {
  const sb = await supabaseServer();
  /* v_claims follows claims, which is readable with one's own session only with the adjuster's
     email and phone: read for anyone else who may see Claims, and stripped below. */
  const reader = await tableReader(sb, 'claims');

  const [claims, policies, foundation, carriers] = await Promise.all([
    reader.db.from('v_claims').select('*').order('date_of_loss', { ascending: false }),
    sb.from('policies_seen')
      .select('id, policy_number, effective_date, expiration_date, record_only, carriers(name), policy_types(code)')
      .order('expiration_date', { ascending: false }),
    loadPropertyFoundation(sb, { tree: true }),
    sb.from('carriers').select('id, name').eq('active', true).order('name'),
  ]);

  return (
    <Page template="list">
      <ClaimsView
        claims={await (async () => { const p = await myPermissions(); return (claims.data ?? []).map((c: any) => stripClaim(c, p)); })()}
        policies={policies.data ?? []}
        // What Insurance may cover, and every property a claim already names (lib/insurance-properties).
        properties={insurancePropertyChoices(foundation, (claims.data ?? []).flatMap((c: any) => c.property_ids ?? []))}
        foundation={foundation}
        carriers={carriers.data ?? []}
      />
    </Page>
  );
}
